// #87 fetch 链（FT-002/FT-004/FT-006/FT-008）：提取商按条目降级 + 预算 + 取消 + 回报逐 hop 过闸。
// 需求来源：docs/specs/draft/fetch-takeover-oracle.md §1/§4/§5 + PR #104 裁决（超时终码 WEB_FETCH_TIMEOUT；
// 新契约字段族违规=预检抛错，同 #88 PX 修订注所立分叉规则）。
// #246（#221，DR-6）：厂商语义抽入 src/fetch/vendors/<type>.js 适配层（FT-009 第四扩展物；
// 注册表 FETCH_ADAPTERS，type ∈ FETCH_TOOL_TYPES 一一对应）——编排/预算/abort/SSRF/回报闸保持
// 厂商无关的骨架原样；新提取商 = 新适配层文件 + 注册表一行，链零改动。
// 路由/PAC/代理归因复用 src/transport.js createEntryTransport（与搜索链同构：init.route 标记、
// 子进程 PAC worker、endpointOf 脱敏）；本链只负责 key 解析、预算、提取商适配与回报闸。
// 红线：零真实出站由测试注入面保证（transport 工厂/受控时钟/假凭据）；日志与错误只含条目名与脱敏原因。
import { spawn } from "node:child_process";
import {
  bodyTooLargeMessage,
  carriesPassthroughCode,
  CHAIN_CODES,
  ENTRY_CODES,
  FETCH_CODES,
  FETCH_ENTRY_CODES,
  FETCH_KEY_ENV_BY_TYPE,
  MAX_RESPONSE_BYTES,
  readBoundedText,
  SKIPPED_NO_KEY,
  TRUSTED_ENV_KEYS,
  WEB_CODES,
} from "../constants.js";
import { TransportError, createEntryTransport } from "../transport.js";
import { FetchGateError, gateFetchUrl } from "./ssrf.js";
import { EntryFailure } from "./vendors/entry-failure.js";
import * as tavilyExtract from "./vendors/tavily-extract.js";
import * as firecrawlScrape from "./vendors/firecrawl-scrape.js";

/**
 * 适配层注册表（DR-6；键 = FETCH_TOOL_TYPES 成员）：
 *   buildRequest(entry, url, key) → { url, method, headers, body }
 *   mapResponse(parsed, requestedUrl) → { finalUrl, pageStatus?, content, hops[] }（失败抛 EntryFailure）
 */
const FETCH_ADAPTERS = Object.freeze({
  "tavily-extract": tavilyExtract,
  "firecrawl-scrape": firecrawlScrape,
});

/** 终态 WebError（与 search 链 A7 同形：code + details.attempts）。 */
export class FetchWebError extends Error {
  constructor(code, message, attempts, extra) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.details = { attempts: attempts.map((a) => ({ ...a })), ...(extra ?? {}) };
  }
}

function abortError() {
  const err = new Error("fetch 已取消");
  err.name = "AbortError";
  return err;
}

function isAbort(err, signal) {
  return (
    (typeof signal?.aborted === "boolean" && signal.aborted) ||
    err?.name === "AbortError" ||
    (err instanceof DOMException && err.name === "AbortError")
  );
}

function nonblank(v) {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

/**
 * CFG-002 fetch 面 key 解析（条目引用 → 环境变量 → 托管引用）：
 *  - 引用命中 → 带 key；
 *  - 引用为受信 env 名（真宿主「引用即环境名」语义）→ env 层，空则无 key 继续（提取商自决 401）；
 *  - 托管路径引用未命中 → FB-001 跳过零出站（SKIPPED_NO_KEY）；
 *  - 无引用 → 类型 env 名层 → 托管层 → 无 key 继续。
 * @returns {Promise<{ key: string | null, skip: boolean }>}
 */
async function resolveFetchKey(entry, { env, credentials }) {
  const savedRef = entry.credentialRef;
  // 层序（CFG-002 修订注 #244 正式口径 + FT-007 修订注共 key；fake 命名空间兼容层保留原文）：
  //   ① legacy 视图条目的 sharedSearchRefs（config normalizeConfig 派生视图挂载）＝同供应商
  //      （搜索 type 口径）搜索条目池首把引用——CFG-002 修订注「legacy 追加首层探测同供应商
  //      搜索条目引用后仍按原层序」；canonical（useForFetch）条目无此字段：其共 key 首层即
  //      条目自身引用（②，视图直通搜索条目 credentialRef，统一条目模型天然共 key）；
  //   ② 条目落盘 credentialRef（write-gate 保证非空）；
  //   ③ 插件命名空间 ref `fleetseek/fetch/<entry.id>`——设置面板为该条目保存 key 的宿主引用
  //      （FT-004#3 钉：条目 fe-1 的 key 出自该命名空间；鉴权头只含本条目 key，其他条目零携带）。
  //      实证注记（credential-ref-grammar + CFG-002 修订注）：真宿主引用语法 POSIX-only，含斜杠
  //      形态恒语法未命中 = 真宿主永 miss，此层为 fake 测试面兼容层保留（R-1 层内未命中语义）；
  //   ④ 类型对应受信环境变量（FETCH_KEY_ENV_BY_TYPE）；⑤ 同名 DSH 托管 ref。
  // 超语法值（R-1）视为该层未命中；合法引用读取故障 = 配置错误。
  const refLayers = [
    ...(Array.isArray(entry.sharedSearchRefs) ? entry.sharedSearchRefs : []),
    savedRef,
    entry.id ? `fleetseek/fetch/${entry.id}` : undefined,
  ].filter(Boolean);
  for (const ref of refLayers) {
    let hit;
    try {
      hit = await credentials.resolve(ref);
    } catch (cause) {
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref) || !(cause instanceof TypeError)) {
        const err = new Error(`条目「${entry.name ?? entry.id}」的凭据引用无法读取，请在设置中重新保存该条目的 API key`);
        err.code = "CONFIG_CREDENTIALS_UNREADABLE";
        err.cause = cause;
        throw err;
      }
      hit = undefined;
    }
    const key = nonblank(hit?.value);
    if (key) return { key, skip: false };
  }
  const envNames = [FETCH_KEY_ENV_BY_TYPE[entry.type], savedRef].filter(
    (name) => name && TRUSTED_ENV_KEYS.includes(name),
  );
  for (const name of envNames) {
    const key = nonblank(env?.[name]);
    if (key) return { key, skip: false };
  }
  const envName = FETCH_KEY_ENV_BY_TYPE[entry.type];
  if (envName && typeof credentials?.resolve === "function") {
    let hosted;
    try {
      hosted = await credentials.resolve(envName);
    } catch {
      hosted = undefined;
    }
    const hostedKey = nonblank(hosted?.value);
    if (hostedKey) return { key: hostedKey, skip: false };
  }
  // 全层 miss：落盘 ref 为受信环境变量名 = 免 key 形态（keyless 放行，FT-002#5）；
  // 否则 = 该条目缺 key → SKIPPED_NO_KEY（零出站，FB-001 / FT-006#11）。
  if (savedRef && TRUSTED_ENV_KEYS.includes(savedRef)) return { key: null, skip: false };
  return { key: null, skip: true };
}

// P0-2（sol-87 实锤）：删除「字符串面缩水版」回报闸——原 gateReportedUrl 只判字面段与形态、
// 不做 dns：原请求 public.example 过闸、提取商回报 private.example（DNS 注入/重绑定）时本地
// 兜底腿照拨（LEAK-MARKER 原样入结果）。现回报 hop/终址与直连跳**共用同一全闸**
// gateFetchUrl({dns})（含 resolver/私网/环回全量，零豁免），见 attemptEntry 的 R 链段。

/**
 * 受控时钟竞速：perEntry 毫秒到点即以 ENTRY_TIMEOUT 落定；signal 中止即 AbortError。
 * P0-1（sol-87 实锤）：超时到点必须同步经 onTimeout 中止本条目的 AbortController——
 * 只 reject 不 abort 会让慢 credentials.resolve / DNS 的 continuation 在终态后仍 transport.open+POST
 * （带 key 与 URL 的迟到拨号，FT-002/FB-003「超时后零新出站」红线违例）。
 */
function raceEntry(promise, perEntry, clock, signal, onTimeout) {
  if (signal?.aborted) {
    promise.catch(() => {});
    return Promise.reject(abortError());
  }
  if (typeof clock?.setTimeout !== "function" || perEntry <= 0) return promise;
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (timer) clock.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(abortError());
    };
    const done = (fn) => (value) => {
      if (settled) return;
      settled = true;
      if (timer) clock.clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn(value);
    };
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    timer = clock.setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      onTimeout?.(); // P0-1：超时即 abort 条目控制器（见 run 的 attemptCtl 装配）
      reject(new EntryFailure(ENTRY_CODES.TIMEOUT, "条目请求超时（预算内未响应）"));
    }, perEntry);
    promise.then(
      done(resolve),
      done(reject),
    );
  });
}

function makeEmit(log) {
  return (level, message, extra) => {
    try {
      if (typeof log === "function") log(level, message, extra);
      else if (log && typeof log.log === "function") log.log(level, message, extra);
    } catch {
      // 日志失败不阻链
    }
  };
}

/**
 * 创建 fetch 链。deps = { transport, clock, log?, env, credentials, dns?, spawnProcess?, officialFetchProvider? }
 * （D1 注入面：transport 工厂 open(entry, opts) → handle.{fetch, close}；测试注入面与生产同形）。
 * @returns {{ run: (req) => Promise<{ vendorStatus, item }>, release: () => void }}
 */
export function createFetchChain(deps) {
  const { transport, clock, env = {}, credentials, dns, spawnProcess = spawn } = deps;
  if (typeof transport?.open !== "function") throw new TypeError("createFetchChain 需要注入 transport 工厂");
  const emit = makeEmit(deps.log);
  const now = () => (typeof clock?.now === "function" ? clock.now() : Date.now());
  let released = false;
  const openHandles = new Set();
  const closeOpenHandles = () => {
    for (const h of [...openHandles]) {
      try {
        h.close();
      } catch {}
      openHandles.delete(h);
    }
  };
  // P0-1 三源统一 abort 面：每 attempt 一个 AbortController，注册于此；release() 时统一中止
  // （释放也是取消源之一——在途慢 continuation 不得在释放后迟到拨号）。
  const activeCtls = new Set();
  const abortActiveAttempts = () => {
    for (const c of [...activeCtls]) {
      try {
        c.abort();
      } catch {}
      activeCtls.delete(c);
    }
  };

  /**
   * P0-1 教训级注释（sol-87 实锤）：**每个 await 即检查点**——任何 pending continuation（慢
   * credentials.resolve / DNS 预解析 / 供应商响应 / 回报闸 dns）在终态后落定时，恢复处必须先重验
   * signal.aborted 与剩余预算，才允许继续到下一次同步出站（拨号）。abort 事件与 continuation 的
   * 竞态同样在此拦截（abort 已置位但 continuation 尚未恢复的窗口）。
   */
  const ensureLive = (sig, deadlineMs) => {
    if (sig?.aborted) throw abortError();
    if (typeof deadlineMs === "number" && Number.isFinite(deadlineMs) && now() >= deadlineMs) {
      throw new EntryFailure(ENTRY_CODES.TIMEOUT, "条目预算耗尽（含凭据/闸门 await 面）");
    }
  };

  async function attemptEntry(entry, { url, signal, enabledLeft, attempts, budgetMs, deadline, allowUnsandboxedPac, onFetchAttempt }) {
    let fetchAttemptStarted = false;
    let fetchAttemptClosed = false;
    let fetchAttemptAt = 0;
    const notifyFetchAttempt = (event) => {
      try { onFetchAttempt?.(event); } catch { /* telemetry must never alter the fetch path */ }
    };
    const finishFetchAttempt = (end) => {
      if (!fetchAttemptStarted || fetchAttemptClosed) return;
      fetchAttemptClosed = true;
      notifyFetchAttempt({
        phase: "end",
        entry,
        end,
        ms: Math.max(0, now() - fetchAttemptAt),
      });
    };
    // P0-7（sol-87 实锤）：条目 URL 政策裁决**先于** key 遍历——原序 key-skip 先于闸，无 key 时
    // 10.0.0.1 竟以「缺 key 跳过」绕过闸、终态无 gateStage 旗标 → 兜底腿真实拨号（私网 SSRF 实开）。
    // 现无论有无 key 都先过政策闸；条目级拒绝零出站。loopback 族（环回/localhost）允许官方腿兜底
    // （官方腿环回豁免），私网族/dns 命中 = 政策拒绝不兜底（G 闸红线：官方腿真实 DNS 不受本机控制）。
    try {
      await gateFetchUrl(url, { dns });
    } catch (err) {
      if (!(err instanceof FetchGateError)) throw err;
      attempts.push({ id: entry.id, code: FETCH_ENTRY_CODES.BLOCKED_URL, reason: err.message });
      return {
        failed: err.code,
        gateBlocked: true,
        reason: err.message,
        gateSource: err.details?.source,
        gateWord: err.details?.word,
      };
    }
    ensureLive(signal, deadline); // P0-1 检查点（闸门 await 后）
    let keyInfo;
    try {
      keyInfo = await resolveFetchKey(entry, { env, credentials });
    } catch (err) {
      throw err; // 配置错误（凭据服务故障）直通上抛，非条目级降级
    }
    ensureLive(signal, deadline); // P0-1 检查点（凭据 await 后）
    if (keyInfo.skip) {
      attempts.push({ id: entry.id, code: SKIPPED_NO_KEY, reason: "条目 key 未解析（引用未命中，零出站跳过）" });
      return "skipped";
    }
    // DR-6 适配层选择（type ∈ FETCH_TOOL_TYPES，normalizeConfig 读闸保证；查表零厂商分支）。
    const adapter = FETCH_ADAPTERS[entry.type];
    let handle;
    let t;
    try {
      if (adapter === undefined) {
        throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "条目类型无提取商适配层（配置异常）");
      }
      ensureLive(signal, deadline); // P0-1 拨号前同步双校验（与拨号间无 await，拦截 abort/continuation 竞态窗口）
      handle = transport.open(entry, { url, budgetMs });
      openHandles.add(handle);
      t = createEntryTransport(entry, {
        fetch: handle.fetch,
        clock,
        log: (level, message) => emit(level, message),
        spawnProcess,
        // OSB-004（Refs #152）：与搜索面同闸——逐尝试透传（链单例不得固化，读旧值即违闸语义）。
        allowUnsandboxedPac,
      });
      // 请求构造 = 适配层职责（Tavily：{urls:[url]}；Firecrawl：{url, formats:["markdown"]}；
      // headers 含 Bearer key 的构造纪律在两适配层内同形）。
      const req = adapter.buildRequest(entry, url, keyInfo.key);
      // 预算竞速由 run() 层统一包裹（含 key 解析面）；此处不再二次竞速。
      fetchAttemptStarted = true;
      fetchAttemptAt = now();
      notifyFetchAttempt({ phase: "start", entry, ts: fetchAttemptAt });
      const resp = await t.fetch(req.url, { method: req.method, headers: req.headers, body: req.body, signal });
      if (isAbort(resp, signal)) throw abortError();
      const status = resp?.status;
      if (status === 401) throw new EntryFailure(ENTRY_CODES.CREDENTIALS, "提取商鉴权失败（HTTP 401）");
      if (status === 429) throw new EntryFailure(ENTRY_CODES.RATE_LIMITED, "提取商限流（HTTP 429）");
      // #246（#221，DR-1；FT-008 修订注补充归类）：402 = 额度不足（Firecrawl v2 scrape 实义：
      // 1 credit/页，耗尽即 402→FC-002 额度类终态）；432/433 = Tavily Extract 限额码（FT-008
      // 修订注，与 TAV-002 搜索侧同码值面）——三者归 ENTRY_QUOTA（FB-005 搜索面「402 或
      // insufficient_quota → 额度」先例同族）。
      if (status === 402 || status === 432 || status === 433) {
        throw new EntryFailure(ENTRY_CODES.QUOTA, `提取商额度不足（HTTP ${status}）`);
      }
      if (typeof status !== "number" || status < 200 || status >= 300) {
        throw new EntryFailure(
          typeof status === "number" && status >= 500 ? ENTRY_CODES.NETWORK : ENTRY_CODES.BAD_RESPONSE,
          `提取商异常响应（HTTP ${typeof status === "number" ? status : "未知"}）`,
        );
      }
      const bounded = await readBoundedText(resp, { maxBytes: MAX_RESPONSE_BYTES });
      if (bounded.tooLarge) throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, bodyTooLargeMessage(bounded.limit));
      let parsed;
      try {
        parsed = JSON.parse(bounded.text);
      } catch {
        throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商响应不是合法 JSON");
      }
      // DR-6：厂商响应语义（results/failed_results/success/data.error）全部收敛在适配层；
      // 从这里起只剩厂商无关的通用提取结果面 { finalUrl, pageStatus?, content, hops }。
      const outcome = adapter.mapResponse(parsed, url);
      // FT-005 R 链 + P0-2（sol-87 实锤）：回报逐 hop + 终址**共用与直连跳同一全闸** gateFetchUrl({dns})
      //（含 resolver/私网/环回/组播/形态全量，零豁免，预算/取消内）——「回报」的 URL 一律视同不可信输入：
      // 原请求 public.example 过闸、回报 private.example（DNS 注入/重绑定）时在此拒绝，正文零透传、
      // 本地兜底腿零拨号。非法回报 fail-closed（解析失败/非 http(s) 亦拒，不再按脏数据透传）。
      // P0⑥（sol-87b 终局裁）：最终 URL 为协议必备字段——响应项缺最终 URL = 协议违例直接拒
      //（禁变空 finals、provider 侧禁 reqUrl 顶替）；空串/非法形态由下方回报闸同拒
      //（WEB_INVALID_URL，正文零透传）。FT-005/009：首期必须回报最终 URL，内容真实来源
      // 未审即入违例（untrusted-input 原则；「真实供应商未必返回该形态」的诚实注记保留在 PR 备案，
      // 防御纵深按不可信输入原则）。#246 适配层改造注：判据源从 item.url 移入通用面 finalUrl，
      // 消息与 protocol 旗标逐字不变（Tavily 回显形态 = 同值重过闸，零豁免语义不变）。
      if (typeof outcome.finalUrl !== "string" || outcome.finalUrl.trim() === "") {
        throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商响应缺少最终 URL（协议违例）", true);
      }
      const finals = [outcome.finalUrl];
      for (const h of [...outcome.hops, ...finals]) {
        ensureLive(signal, deadline); // P0-1 检查点（每 hop 闸 await 前）
        await gateFetchUrl(h, { dns });
      }
      // provider 兼容面（provider.js 零改动，#245 集成前 toWebFetchResult 消费形不变）：
      //   item = 通用面回投 legacy 形 { url, raw_content, response_code?, redirect_hops? }——
      //   statusCode = item.response_code ?? vendorStatus 的既有映射链自然得出
      //   pageStatus（厂商页面码，FT-008）优先、缺省回落提取商自身 HTTP 状态 的回落序。
      //   通用面四字段同时挂 outcome 顶层 = 适配层输出交接面（#245 handoff，见交付报告）。
      const item = { url: outcome.finalUrl, raw_content: outcome.content };
      if (outcome.pageStatus !== undefined) item.response_code = outcome.pageStatus;
      if (outcome.hops.length > 0) item.redirect_hops = outcome.hops;
      finishFetchAttempt("OK");
      return {
        vendorStatus: status,
        item,
        finalUrl: outcome.finalUrl,
        pageStatus: outcome.pageStatus,
        content: outcome.content,
        hops: outcome.hops,
      };
    } catch (err) {
      if (isAbort(err, signal)) {
        finishFetchAttempt(WEB_CODES.ABORTED);
        return { __aborted: true };
      }
      let code;
      let reason;
      if (err instanceof EntryFailure) {
        code = err.code;
        reason = err.message;
      } else if (err instanceof FetchGateError) {
        code = err.code;
        reason = err.message;
      } else if (err instanceof TransportError || carriesPassthroughCode(err)) {
        code = err.code;
        reason = err.message;
      } else if (err?.name === "AbortError") {
        return { __aborted: true };
      } else {
        code = entry.proxy ? ENTRY_CODES.PROXY : ENTRY_CODES.NETWORK;
        reason = "条目请求失败（网络或响应异常）";
      }
      finishFetchAttempt(code);
      attempts.push({
        id: entry.id,
        code,
        reason,
        ...(err instanceof EntryFailure && err.protocol === true ? { protocol: true } : {}),
      });
      return { failed: code };
    } finally {
      openHandles.delete(handle);
      try {
        t?.close();
      } catch {}
      try {
        handle?.close();
      } catch {}
    }
  }

  async function run({ url, entries, budgetMs, deadline, signal, allowUnsandboxedPac, onFetchAttempt }) {
    if (released) throw new FetchWebError(CHAIN_CODES.NOT_CONFIGURED, "fetch 已释放，提取路径不可用", []);
    if (signal?.aborted) throw new FetchWebError(WEB_CODES.ABORTED, "fetch 已取消", []);
    const enabled = entries.filter((e) => e.enabled !== false);
    if (enabled.length === 0) {
      throw new FetchWebError(CHAIN_CODES.NOT_CONFIGURED, "未配置可用提取商：列表为空或全部条目已停用", []);
    }
    // deadline 绝对窗口（provider 在首个 await 前捕获起点，FT-002#7 钉）；缺省 = 本调用起算 budgetMs。
    const totalDeadline = typeof deadline === "number" && Number.isFinite(deadline) ? deadline : now() + budgetMs;
    const attempts = [];
    let aborted = false;
    let gateBlock = null; // 条目级闸拒绝现场（{reason, source, word}）

    for (let i = 0; i < enabled.length; i += 1) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }
      const entry = enabled[i];
      const enabledLeft = enabled.length - i;
      const remaining = totalDeadline - now();
      const perEntry = Math.floor(remaining / enabledLeft);
      if (perEntry <= 0) break; // FB-003：无可用时间不得发出请求
      emit("debug", "fetch 尝试条目", { entryId: entry.id, type: entry.type });
      // 条目全程（key 解析 + PAC 求值 + 供应商请求 + 回报闸）纳入预算竞速：
      // 异步凭据读悬挂不占死链（#88 教训：resolve 悬挂须在预算/取消内竞速，勿裸 await）。
      // P0-1 三源统一 abort（超时 / 宿主取消 / release）：每 attempt 一个 AbortController；
      // attemptEntry 收到的是本 attempt 的 signal（宿主取消经下方监听器传导），raceEntry 超时经
      // onTimeout 同步 abort 本控制器——慢 continuation 恢复处必见 signal.aborted=true，迟到拨号被拦。
      const attemptCtl = new AbortController();
      activeCtls.add(attemptCtl);
      const onHostAbort = () => attemptCtl.abort(signal?.reason);
      if (signal) {
        if (signal.aborted) attemptCtl.abort(signal.reason);
        else signal.addEventListener("abort", onHostAbort, { once: true });
      }
      let outcome;
      let raceErr = null;
      try {
        outcome = await raceEntry(
          attemptEntry(entry, {
            url,
            signal: attemptCtl.signal,
            enabledLeft,
            attempts,
            budgetMs: perEntry * enabledLeft,
            deadline: totalDeadline,
            allowUnsandboxedPac,
            onFetchAttempt,
          }),
          perEntry,
          clock,
          attemptCtl.signal,
          () => attemptCtl.abort(new Error("fetch 条目预算到期")),
        );
      } catch (e) {
        raceErr = e;
      } finally {
        activeCtls.delete(attemptCtl);
        if (signal) signal.removeEventListener("abort", onHostAbort);
      }
      if (raceErr) {
        try {
          onFetchAttempt?.({ phase: "end", entry, end: raceErr.code ?? (signal?.aborted ? WEB_CODES.ABORTED : ENTRY_CODES.TIMEOUT), ms: perEntry });
        } catch { /* telemetry must never alter the fetch path */ }
        if (raceErr.name === "AbortError" || signal?.aborted) {
          aborted = true;
          attempts.push({ id: entry.id, code: WEB_CODES.ABORTED, reason: "宿主取消" });
          break;
        }
        if (raceErr.code === ENTRY_CODES.TIMEOUT) {
          attempts.push({ id: entry.id, code: ENTRY_CODES.TIMEOUT, reason: "条目预算内未完成（含凭据解析）" });
          continue;
        }
        throw raceErr; // 配置错误（CONFIG_CREDENTIALS_UNREADABLE 等）直通
      }
      if (outcome === "skipped") continue;
      if (outcome && outcome.__aborted) {
        aborted = true;
        attempts.push({ id: entry.id, code: WEB_CODES.ABORTED, reason: "宿主取消" });
        break;
      }
      if (outcome && outcome.vendorStatus !== undefined) {
        emit("debug", "fetch 条目命中", { entryId: entry.id, type: entry.type });
        return outcome;
      }
      if (outcome && outcome.gateBlocked) {
        // 条目级预供应商闸拒绝：目标对所有条目同一，不再尝试后续条目（零出站已保证）。
        gateBlock = { reason: outcome.reason, source: outcome.gateSource, word: outcome.gateWord };
        break;
      }
      if (outcome && outcome.failed === WEB_CODES.BLOCKED_URL) {
        // 政策拒绝终态（回报闸命中）：不再降级，直接终态（FT-005 R 链：正文零透传、零兜底）。
        break;
      }
      if (signal?.aborted) {
        aborted = true;
        break;
      }
    }

    closeOpenHandles(); // 终态后清理滞留句柄（挂起条目：悬挂 fetch 永不落定时 close 兜底，防泄漏钉）
    if (aborted) throw new FetchWebError(WEB_CODES.ABORTED, "fetch 已取消", attempts);
    if (now() >= totalDeadline - 1 && attempts.length === 0) {
      // 预算窗口在首条尝试前即耗尽（provider 预闸微任务 + 宿主拨钟）：零尝试亦是超时终态（FT-002#7）。
      throw new FetchWebError(
        WEB_CODES.FETCH_TIMEOUT,
        `总预算 ${budgetMs}ms 已耗尽且未获得有效来源（见 details.attempts 的逐条原因）`,
        attempts,
      );
    }
    if (gateBlock) {
      // 条目级预供应商闸拒绝：码 = WEB_BLOCKED_URL（宿主契约），gateStage/source/word 供 provider
      // 兜底裁决（loopback 字面族允许官方腿；私网族/dns 命中不兜底）。
      throw new FetchWebError(WEB_CODES.BLOCKED_URL, gateBlock.reason, attempts, {
        gateStage: "entry",
        source: gateBlock.source,
        word: gateBlock.word,
      });
    }
    if (attempts.some((a) => a.code === WEB_CODES.BLOCKED_URL || a.code === WEB_CODES.INVALID_URL)) {
      const culprit = attempts.find((a) => a.code === WEB_CODES.BLOCKED_URL || a.code === WEB_CODES.INVALID_URL);
      throw new FetchWebError(
        culprit.code,
        `提取商回报未通过 URL 闸：${culprit.reason}（见 details.attempts 的逐条原因）`,
        attempts,
        { gateStage: "reported" },
      );
    }
    if (attempts.some((a) => a.protocol === true)) {
      // P0⑥：回报缺最终 URL = 协议违例 → 终态直接拒（WEB_PROVIDER_ERROR 族、脱敏——
      // reason 零内容回带）；官方兜底腿不能替代提取商回报终址的契约责任
      //（gateStage: "protocol" 供 provider 兜底裁决 = 不兜底）。
      const culprit = attempts.find((a) => a.protocol === true);
      throw new FetchWebError(
        WEB_CODES.PROVIDER_ERROR,
        `${culprit.reason}（见 details.attempts 的逐条原因）`,
        attempts,
        { gateStage: "protocol" },
      );
    }
    const anyRealFailure = attempts.some((a) => a.code !== SKIPPED_NO_KEY);
    if (!anyRealFailure) {
      throw new FetchWebError(FETCH_CODES.KEY_MISSING, "fetch 条目均未解析到 key（见 details.attempts）", attempts);
    }
    const timedOut = attempts.some((a) => a.code === ENTRY_CODES.TIMEOUT);
    const budgetExhausted = now() >= totalDeadline - 1;
    if (timedOut && budgetExhausted && attempts.every((a) => a.code === ENTRY_CODES.TIMEOUT || a.code === SKIPPED_NO_KEY)) {
      // PR #104 OQ-O4 裁决：总预算超时唯一终码 = WEB_FETCH_TIMEOUT。
      throw new FetchWebError(
        WEB_CODES.FETCH_TIMEOUT,
        `总预算 ${budgetMs}ms 已耗尽且未获得有效来源（见 details.attempts 的逐条原因）`,
        attempts,
      );
    }
    throw new FetchWebError(
      CHAIN_CODES.UPSTREAM_FAILURES,
      "全部提取路径未获得有效来源：尝试过的条目均失败或被跳过（见 details.attempts 的逐条原因）",
      attempts,
    );
  }

  return {
    run,
    release() {
      released = true;
      abortActiveAttempts(); // P0-1：release 是取消源之一——中止在途 attempt，防释放后迟到拨号
      closeOpenHandles();
    },
  };
}

export { gateFetchUrl, FetchGateError };
