// #87 fetch 提供方（D1 注入装配层 → 宿主 WebFetchProvider 接缝）。
// id=search-chain（FT-001#1 钉）；#245（DR-2/D-FT9，Refs #221）：available() 判据 = 宿主 web 行
// 钉死（getWebPin，src/fetch/host-pin.js），不再读 fetchTakeover——旧「开关开而未钉死」窗口实证
// 两向皆炸（#221 报告①③），未钉死隐身、AMBIGUOUS 不再由本插件触发（FT-003 修订注）。
// fetch(req, signal) = #245 重排：未钉死→防御性带码拒绝（宿主选择期已挡路由，仅防御面可达）；
// 钉死 ∧ fetchTakeover=false→官方 HTTP 直连直通（半开态行为=官方 http provider，供应商零出站）；
// 钉死 ∧ true→现行链路径：预闸（FT-005 R 链）→ fetch 链（FT-002/004/006/008）→ 官方兜底腿（lead 裁决：
// 链侧网络/失败类终态 + fetchOfficialFallback=true → 官方 http 腿重试原始 URL；政策拒绝族不兜底）。
// 官方腿测试面：注入 officialFetchProvider（同形 WebFetchProvider）；生产缺省 = 宿主公开类
// HttpFetchProvider 薄包装（official-leg.js，D-FT3 精确版本 dependency——lead PR #104 评论#3 批准；
// 限额/同源跳转/UA/超时语义随宿主类，腿超时取剩余 FB-003 预算；#245 直通格取全预算）。
import {
  CHAIN_CODES,
  FETCH_CODES,
  FETCH_MAX_BODY_CHARS,
  WEB_CODES,
  ENTRY_CODES,
  FETCH_ENTRY_CODES,
  FETCH_TOOL_TYPES,
  CONFIG_CODES,
  TRANSPORT_CODES,
} from "../constants.js";
import { createFetchChain, FetchWebError } from "./chain.js";
import { GATE_CATEGORY, gateFetchUrl, FetchGateError } from "./ssrf.js";
import { officialFetch } from "./official-leg.js";
import { sanitizeLogText } from "../host-log.js";

function nonblank(v) {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
}

/** #245（D-FT9/#221 报告⑤）：宿主只给 HarnessError 附结构化码——插件自有错误族（FetchGateError/
 * FetchWebError，name=WebError 非宿主子类）过宿主边界后 code 在展示面丢失。于 provider 出口
 * 统一把码嵌入 message 前缀 `CODE: `（ASCII 码 + 冒号空格）：类族与码值不动、details 不动，
 * 只增 message 前缀；幂等——已带前缀不重复嵌。OfficialLegError（码直通宿主 WebError 同形）不在此族，
 * 直通/兜底异常原样上抛语义不受影响。 */
function embedCodeMessage(err) {
  if (!(err instanceof FetchGateError) && !(err instanceof FetchWebError)) return err;
  const code = err?.code;
  if (typeof code !== "string" || code === "") return err;
  const prefix = `${code}: `;
  if (!String(err.message ?? "").startsWith(prefix)) {
    err.message = `${prefix}${err.message ?? ""}`;
  }
  return err;
}

/** 把提取商回报映射为宿主 WebFetchResult（FT-008：kind 恒 text、url=回报终址、100k 截断）。
 * P0⑥（sol-87b 终局裁）：url 只取回报终址——禁止以请求 URL 顶替；缺/空（不可达：链侧协议闸
 * 已拒）亦拒不顶（防御纵深，untrusted-input 原则；见 chain.js 回报段注释）。 */
function toWebFetchResult({ vendorStatus, item }) {
  const url = nonblank(item.url);
  if (url === undefined) {
    throw new FetchGateError(WEB_CODES.PROVIDER_ERROR, "提取商响应缺少最终 URL（协议违例）");
  }
  const statusCode =
    typeof item.response_code === "number" && Number.isFinite(item.response_code)
      ? item.response_code
      : vendorStatus;
  const content = typeof item.raw_content === "string" ? item.raw_content : "";
  const truncated = content.length > FETCH_MAX_BODY_CHARS;
  return {
    url,
    statusCode,
    body: { kind: "text", content: truncated ? content.slice(0, FETCH_MAX_BODY_CHARS) : content },
    truncated,
  };
}

/**
 * @param {object} deps
 * @param {() => boolean} deps.getSwitch 保留注入面兼容（#245 起不再作 available() 判据——
 *   判据源已迁宿主钉死；fetchTakeover 值经 getConfig 参与直通/全开分支）
 * @param {() => boolean} deps.getWebPin 宿主 web 行钉死判定（live 现读；生产接线 =
 *   createHostFetchPinChecker(ctx)，#245/DR-2 available 唯一判据源；缺席/抛错 = fail-closed false）
 * @param {() => object} deps.getConfig live 配置规范化快照（含 fetchTakeover/fetchEntries/fetchOfficialFallback/timeoutMs）
 * @param {object} deps.fetchDeps D1 注入面：{ transport, clock, credentials, env, log?, dns?, officialFetchProvider?, spawnProcess? }
 * @returns {{ provider: WebFetchProvider }}
 */
export function createFetchProvider({ getSwitch, getWebPin, getConfig, fetchDeps }) {
  const chain = createFetchChain(fetchDeps);
  const emit = makeEmit(fetchDeps.log);

  /** 宿主钉死判定统一入口：available() 与 fetch() 同源，读失败一律按未钉死（fail-closed）。 */
  function webPinned() {
    try {
      return getWebPin?.() === true;
    } catch {
      return false;
    }
  }

  /**
   * 官方兜底腿（timeoutMs=当下剩余预算，PR #104 预算窗口钉）。
   * 注入优先（deps.fetchDeps.officialFetchProvider，OQ-O1..O8 注入面）；缺省 = 宿主公开类
   * HttpFetchProvider 薄包装（src/fetch/official-leg.js，D-FT3 复用不复刻）。
   */
  async function officialLeg(url, remainingMs, signal, kind, trace) {
    const attempt = startLogAttempt(trace, { kind });
    try {
      const result = fetchDeps.officialFetchProvider
        ? await fetchDeps.officialFetchProvider.fetch({ url }, signal)
        : await officialFetch(url, { timeoutMs: remainingMs, signal });
      finishLogAttempt(trace, attempt, "OK");
      return result;
    } catch (err) {
      finishLogAttempt(trace, attempt, err?.code);
      throw err;
    }
  }

  async function runFetch(req, signal, trace, routePinned) {
    // #245（DR-2/D-FT9）fetch() 重排——宿主选择期已挡未钉死路由（宿主 resolveProvider 实证），
    // 本面未钉死仅防御面可达（直调/env 钉死残余形态）：抛既有 CHAIN_NOT_CONFIGURED 类码，
    // message 前缀嵌 `CODE: ` ASCII 码字样（#221 报告⑤：宿主只给 HarnessError 附结构化码，
    // 自定义错误自嵌码面）；env 钉死残余读不到按未钉死同形拒绝，绝不私自接管出站。
    if (!(routePinned ?? webPinned())) {
      throw new FetchGateError(
        CHAIN_CODES.NOT_CONFIGURED,
        `${CHAIN_CODES.NOT_CONFIGURED}: fetch 路由未钉死到 search-chain（宿主 web 行 fetchProvider 未钉死或未读到）——` +
          "启用须两步显式：宿主 web 行钉死 search-chain ＋ 插件 fetchTakeover 开关",
      );
    }
    const cfg = getConfig();
    if (cfg?.fetchTakeover !== true) {
      // 半开态（钉死 ∧ fetchTakeover=false）→ 官方 HTTP 直连直通（D-FT9，用户 2026-12-08 直令）：
      // 行为=官方 http provider——原始 url 原样交官方腿，不过提取商腿形态预闸/SSRF 全闸
      // （官方「可访问内网和本机」语义）；官方腿异常原样上抛；不写任何配置、不代开开关。
      const budgetMs =
        typeof cfg.timeoutMs === "number" && Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0
          ? cfg.timeoutMs
          : 25_000;
      return officialLeg(req?.url, budgetMs, signal, "official-direct", trace);
    }
    // ── 以下为钉死 ∧ fetchTakeover=true 的现行提取路径（#245 逐字节不动基线）──
    if (signal?.aborted) {
      throw new FetchGateError(WEB_CODES.ABORTED, "web fetch 已取消");
    }
    const url = req?.url;
    if (typeof url !== "string" || url.trim() === "") {
      throw new FetchGateError(WEB_CODES.INVALID_URL, "URL 为空");
    }
    const budgetMs =
      typeof cfg.timeoutMs === "number" && Number.isFinite(cfg.timeoutMs) && cfg.timeoutMs > 0
        ? cfg.timeoutMs
        : 25_000;
    const fallback = cfg.fetchOfficialFallback !== false;
    const entries = Array.isArray(cfg.fetchEntries) ? cfg.fetchEntries : [];
    // 预算起点在任何 await 之前捕获（FT-002#7 钉：宿主同步拨钟后，预闸微任务不得后移预算窗口）。
    const t0 = typeof fetchDeps.clock?.now === "function" ? fetchDeps.clock.now() : Date.now();

    // 形态预闸（FT-005 形态族：空/超长/解析/空 host/scheme/内嵌凭据）——
    // P0-5（sol-87 实锤）：字符串级非法形态**终态拒绝、绝不兜底**（「兜底不得冲销预闸」）。
    // 原设计让官方腿重试原始 URL（e③「腿侧同形拒绝」假设），但 WHATWG 归一化会把 S-19
    // `http:///secretpath` 复活成真实拨号 `http://secretpath/` = 该被拒的形态产生真实出站（出网红线违例）。
    // 字面段/dns 判定归链侧条目级闸（FT-005 e/R 行）；形态预闸是形态的最终裁决面，拒绝即终态。
    try {
      await gateFetchUrl(url, { formOnly: true });
    } catch (err) {
      if (!(err instanceof FetchGateError)) throw err; // 非闸错误直通（理论上不发生）
      emit("warn", "fetch 形态预闸拒绝（终态，不兜底）", { code: err.code });
      throw err;
    }

    try {
      const outcome = await chain.run({
        url,
        entries,
        budgetMs,
        deadline: t0 + budgetMs,
        signal,
        // OSB-004（Refs #152）：per-fetch 配置快照读取（链单例不固化），显式 true 才放行。
        allowUnsandboxedPac: cfg.allowUnsandboxedPac === true,
        onFetchAttempt: (event) => recordChainAttempt(trace, event),
      });
      return toWebFetchResult(outcome);
    } catch (err) {
      if (err?.code === WEB_CODES.ABORTED) throw err; // 取消直通，不兜底
      // P0-7（sol-87 实锤）：兜底裁决**独立跑条目级全闸**——不得只凭链侧二级旗标 gateStage
      // （链若漏置旗标，无 key 的私网目标会经兜底真实出站，私网 SSRF 实开）。此处对请求 URL
      // 独立重闸一次（与条目级同一全闸，含字面段/dns 全量）：
      let entryVerdict; // "loopback" | "block" | "pass"
      try {
        await gateFetchUrl(url, { dns: fetchDeps.dns });
        entryVerdict = "pass";
      } catch (gerr) {
        if (!(gerr instanceof FetchGateError)) throw gerr; // 非闸错误直通
        const loop =
          gerr.details?.source === "literal" &&
          (gerr.details?.word === GATE_CATEGORY.LOOPBACK || gerr.details?.word === GATE_CATEGORY.LOCALHOST);
        entryVerdict = loop ? "loopback" : "block";
      }
      // 条目级政策拒绝（私网/保留/链路本地/组播/广播/dns 命中）= 政策拒绝，不兜底（G 闸红线：官方腿真实 DNS 不受本机控制）。
      if (entryVerdict === "block") throw err;
      // 回报闸拒绝（供应商回报私网/环回）：请求 URL 干净但回报目标私网 → 不兜底。回报 URL 不在
      // provider 手中、无法独立重闸，故此处取链侧 gateStage 信号作输入——但它不是唯一输入，上面的
      // 条目级裁决才是独立闸（P0-7「不得只凭二级旗标」）。
      if (err?.details?.gateStage === "reported") throw err;
      // P0⑥：回报缺最终 URL = 协议违例（WEB_PROVIDER_ERROR）→ 直接终态，不兜底——
      // 官方腿不能替代提取商「首期必须回报最终 URL」的契约责任（FT-005/009）。
      if (err?.details?.gateStage === "protocol") throw err;
      // 条目级字面 loopback 族（e 行）：官方腿环回豁免，本地目标由官方腿服务（环回拨号允许）。
      // 其余链侧终态（网络/超时/全条目失败，c 行）：回退官方腿。
      if (!fallback) throw err;
      // P0-6（sol-87 实锤）：预算 clamp——原 Math.max(1,…) 在预算耗尽后仍拨官方腿。现取真实剩余
      // （独立重闸 await 之后重算）；≤0 → WEB_FETCH_TIMEOUT，绝不带零预算拨号。
      // 结算让出常量（裁1 定稿：20ms 为下限非优化项——load 态实测 setTimeout(0) flake（lead 复现×2），
      // 豁免的价值恰在确定性，调度抖动余量必须有；成本仅该终态路径一次 20ms）。仅 remaining≤0 终态早抛路径使用。
      const SETTLE_YIELD_MS = 20;
      const remaining = budgetMs - ((typeof fetchDeps.clock?.now === "function" ? fetchDeps.clock.now() : Date.now()) - t0);
      // P0-6（sol-87 实锤）：预算耗尽（remaining≤0）= 终态，绝不带零预算拨官方腿。
      if (remaining <= 0) {
        // 结算时序让出（FT-002#7 钉；lead 裁决 PR #104 备案，命名豁免实例）。
        // 骨架缺陷根因：FT-002#7 在 await flush()（3×setImmediate）之后才 attach reject handler；
        // 删让出即未处理拒绝判红（Node v26 实证）。/tmp 复现法：删本让出后 node --test test/ft-oracle-provider.test.js 即红。
        // 让出定稿 20ms（裁1：load 态实测 setTimeout(0) flake（lead 复现×2），20ms 为下限非优化项；豁免价值在确定性）。
        // 生产结算时序面（终态上抛前让出），非测试导向 sleep；真实定时器不受受控时钟支配，预算语义不受影响
        // （remaining 已算定、终态码已定）。**正常派发路径永不出现本让出**（remaining>0 直拨官方腿）。
        // 「生产码禁测试导向延时」规矩本体不变，此为点名豁免实例（裁1 条件①-④）。
        await new Promise((r) => setTimeout(r, SETTLE_YIELD_MS));
        throw new FetchGateError(WEB_CODES.FETCH_TIMEOUT, "fetch 预算耗尽（含独立重闸），官方兜底腿未发起");
      }
      // 日志面（FT-006#3）：链侧终态码 + 末条 attempt 的 ASCII 码（ENTRY_* 断言面）与原因。
      const lastAttempt = Array.isArray(err?.details?.attempts) && err.details.attempts.length > 0
        ? err.details.attempts[err.details.attempts.length - 1]
        : undefined;
      emit("warn", "fetch 提取路径失败，走官方兜底腿（fallback）", {
        code: err?.code,
        attemptId: lastAttempt?.id,
        attemptCode: lastAttempt?.code,
        reason: lastAttempt?.reason ?? attemptsLastReason(err),
      });
      if (signal?.aborted) throw new FetchWebError(WEB_CODES.ABORTED, "fetch 已取消（兜底腿发起前）", err?.details?.attempts ?? []);
      try {
        const res = await officialLeg(url, remaining, signal, "official-fallback", trace);
        emit("info", "官方兜底腿完成（fallback）", { ms: remaining });
        return res;
      } catch (officialErr) {
        // P1-1（sol-87 实锤）：兜底期取消必须映射 WEB_ABORTED——优先 signal.aborted / officialErr.code，
        // 不得以组合码（链侧终态码）降级掩盖「这是取消」的事实。
        const cancelled =
          signal?.aborted ||
          officialErr?.code === WEB_CODES.ABORTED ||
          officialErr?.name === "AbortError";
        if (cancelled) {
          throw new FetchWebError(
            WEB_CODES.ABORTED,
            `fetch 已取消：提取商侧失败（${err?.code ?? "未知"}）：${attemptsLastReason(err) ?? err?.message}；官方兜底腿取消（fallback）`,
            err?.details?.attempts ?? [],
          );
        }
        // #5 双败：侧原因 + 兜底原因合并（码取侧终态码；文案含「兜底腿」供断言面，
        // 侧因经 attempts 原码/原因并入——NAM-003：新文案禁「链」字，改提取商侧口径）。
        throw new FetchWebError(
          err?.code ?? WEB_CODES.ABORTED,
          `提取商侧失败（${err?.code ?? "未知"}）：${attemptsLastReason(err) ?? err?.message}；官方兜底腿亦失败（fallback）：${safeReason(officialErr)}`,
          err?.details?.attempts ?? [],
        );
      }
    }
  }

  /** #245（D-FT9/#221 报告⑤）：fetch 出口边界统一 message 嵌码——覆盖 runFetch 内部与
   * createFetchChain/ssrf 预闸自有 throw 站点（chain.js 属 #246 写域，边界嵌码零侵入且插件
   * 自有错误族全覆盖、零遗漏）。 */
  async function fetch(req, signal) {
    const pinned = webPinned();
    if (!pinned) {
      try {
        return await runFetch(req, signal, undefined, false);
      } catch (err) {
        throw embedCodeMessage(err);
      }
    }
    const startedAt = now(fetchDeps.clock);
    const trace = { attempts: [], pending: new Map() };
    let result;
    let failure;
    try {
      result = await runFetch(req, signal, trace, true);
      return result;
    } catch (err) {
      failure = err;
      throw embedCodeMessage(err);
    } finally {
      const record = {
        ts: startedAt,
        url: req?.url,
        end: failure ? trustedEnd(failure?.code) : "OK",
        leg: trace.attempts.at(-1)?.leg ?? null,
        attempts: trace.attempts.map(({ leg, end, ms }) => ({ leg, end, ms })),
        ms: Math.max(0, now(fetchDeps.clock) - startedAt),
        bodyBytes: failure ? 0 : Buffer.byteLength(typeof result?.body?.content === "string" ? result.body.content : "", "utf8"),
      };
      try { fetchDeps.onFetchLog?.(record); } catch { /* fetch logging is best effort and non-blocking */ }
    }
  }

  const provider = {
    id: "search-chain",
    title: "Fleetseek 提取路径（提取商/官方直通）",
    description: {
      // #245（Refs #221 DR-2/D-FT9）文案翻正：供应商无关（#246 起双供应商）+ 半开态官方直通语义；
      // NAM-003 合规（无「链」字）。无测试钉旧串（lead 审阅意见 2026-12-08）。
      zh: "经 Fleetseek fetch 条目（提取商，当前支持 Tavily Extract / Firecrawl Scrape）提取网页，可配代理与 PAC；宿主钉死本提供方且 fetchTakeover 开关未开时，原始 URL 直通宿主官方 HTTP 直连（不改写任何配置）；提取商全部失败时按兜底开关回退宿主官方 HTTP 直连。",
      en: "Extract via Fleetseek fetch entries (extraction vendors; currently Tavily Extract and Firecrawl Scrape) with proxy/PAC support; when this provider is pinned in the host and the fetchTakeover switch is off, the original URL passes straight through the host's official direct HTTP (no config is rewritten); on full extraction-vendor failure, falls back to official direct HTTP per the fallback switch.",
    },
    available() {
      // #245/DR-2（FT-003 修订注/D-FT9）：判据 = 宿主 web 行有效 fetchProvider 钉死（live 现读，
      // 零网络、零凭据读）；未钉死隐身（AMBIGUOUS 不再由本插件触发）；读失败按不可用降级 false
      // （fail-closed，零抛穿——宿主 list/select 不得被插件拖崩）。
      return webPinned();
    },
    fetch,
    release() {
      chain.release();
    },
  };
  return { provider, chain };
}

const TRUSTED_FETCH_ENDS = new Set([
  ...Object.values(ENTRY_CODES),
  ...Object.values(FETCH_ENTRY_CODES),
  ...Object.values(CHAIN_CODES),
  ...Object.values(FETCH_CODES),
  ...Object.values(WEB_CODES),
  ...Object.values(CONFIG_CODES),
  ...Object.values(TRANSPORT_CODES),
  "OK",
]);

function trustedEnd(code) {
  if (code === "OK") return "OK";
  return typeof code === "string" && TRUSTED_FETCH_ENDS.has(code) ? code : null;
}

function now(clock) {
  return typeof clock?.now === "function" ? clock.now() : Date.now();
}

function legFor(entry) {
  if (!FETCH_TOOL_TYPES.includes(entry?.type)) return null;
  const name = typeof entry?.name === "string" ? String(sanitizeLogText(entry.name)).slice(0, 120) : "";
  return { kind: "extractor", supplierType: entry.type, entryName: name };
}

function startLogAttempt(trace, legInput) {
  if (!trace) return null;
  const leg = legInput?.kind === "official-direct" || legInput?.kind === "official-fallback"
    ? { kind: legInput.kind }
    : legFor(legInput?.entry);
  const attempt = { leg, end: null, ms: 0 };
  trace.attempts.push(attempt);
  return attempt;
}

function finishLogAttempt(trace, attempt, end, duration) {
  if (!trace || !attempt || attempt._closed) return;
  attempt._closed = true;
  attempt.end = trustedEnd(end);
  attempt.ms = Number.isFinite(duration) && duration >= 0 ? duration : 0;
  delete attempt._closed;
}

function recordChainAttempt(trace, event) {
  if (!trace || !event || !event.entry) return;
  if (event.phase === "start") {
    const attempt = startLogAttempt(trace, { entry: event.entry });
    if (attempt) trace.pending.set(event.entry, attempt);
  } else if (event.phase === "end") {
    const attempt = trace.pending.get(event.entry);
    if (!attempt) return;
    finishLogAttempt(trace, attempt, event.end, event.ms);
    trace.pending.delete(event.entry);
  }
}

function attemptsLastReason(err) {
  const attempts = err?.details?.attempts;
  if (!Array.isArray(attempts) || attempts.length === 0) return undefined;
  return attempts[attempts.length - 1]?.reason;
}

function safeReason(err) {
  const code = err?.code;
  const msg = typeof err?.message === "string" ? err.message : "";
  // 官方腿/链侧文案按设计零 URL、零 host 字面；含 URL 形态的原因一律不并入（防泄漏兜底）。
  if (/https?:\/\//i.test(msg)) {
    return typeof code === "string" && /^[A-Z_]{2,40}$/.test(code) ? code : "网络或响应异常";
  }
  if (typeof code === "string" && /^[A-Z_]{2,40}$/.test(code)) {
    return msg ? `${code}: ${msg.slice(0, 120)}` : code;
  }
  return msg ? msg.slice(0, 120) : "网络或响应异常";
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
