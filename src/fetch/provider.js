// #87 fetch 提供方（D1 注入装配层 → 宿主 WebFetchProvider 接缝）。
// id=search-chain（FT-001#1 钉）；available() 同步只读 live 开关（FT-003#5/6 选择语义）；
// fetch(req, signal) = 预闸（FT-005 R 链）→ fetch 链（FT-002/004/006/008）→ 官方兜底腿（lead 裁决：
// 链侧网络/失败类终态 + fetchOfficialFallback=true → 官方 http 腿重试原始 URL；政策拒绝族不兜底）。
// 官方腿测试面：注入 officialFetchProvider（同形 WebFetchProvider）；生产缺省 = 宿主公开类
// HttpFetchProvider 薄包装（official-leg.js，D-FT3 精确版本 dependency——lead PR #104 评论#3 批准；
// 限额/同源跳转/UA/超时语义随宿主类，腿超时取剩余 FB-003 预算）。
import {
  CHAIN_CODES,
  FETCH_CODES,
  FETCH_MAX_BODY_CHARS,
  WEB_CODES,
} from "../constants.js";
import { createFetchChain, FetchWebError } from "./chain.js";
import { GATE_CATEGORY, gateFetchUrl, FetchGateError } from "./ssrf.js";
import { officialFetch } from "./official-leg.js";

function nonblank(v) {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t === "" ? undefined : t;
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
 * @param {() => boolean} deps.getSwitch live 开关 raw 读（不经 normalizeConfig：FT-002 钉——
 *   非法 fetch 条目配置下 available() 仍为 true，fetch 时才以 CONFIG_INVALID 字符串码终态）
 * @param {() => object} deps.getConfig live 配置规范化快照（含 fetchTakeover/fetchEntries/fetchOfficialFallback/timeoutMs）
 * @param {object} deps.fetchDeps D1 注入面：{ transport, clock, credentials, env, log?, dns?, officialFetchProvider?, spawnProcess? }
 * @returns {{ provider: WebFetchProvider }}
 */
export function createFetchProvider({ getSwitch, getConfig, fetchDeps }) {
  const chain = createFetchChain(fetchDeps);
  const emit = makeEmit(fetchDeps.log);

  /**
   * 官方兜底腿（timeoutMs=当下剩余预算，PR #104 预算窗口钉）。
   * 注入优先（deps.fetchDeps.officialFetchProvider，OQ-O1..O8 注入面）；缺省 = 宿主公开类
   * HttpFetchProvider 薄包装（src/fetch/official-leg.js，D-FT3 复用不复刻）。
   */
  async function officialLeg(url, remainingMs, signal) {
    if (fetchDeps.officialFetchProvider) {
      return fetchDeps.officialFetchProvider.fetch({ url }, signal);
    }
    return officialFetch(url, { timeoutMs: remainingMs, signal });
  }

  async function fetch(req, signal) {
    if (signal?.aborted) {
      throw new FetchGateError(WEB_CODES.ABORTED, "web fetch 已取消");
    }
    const cfg = getConfig();
    if (cfg?.fetchTakeover !== true) {
      throw new FetchGateError(CHAIN_CODES.NOT_CONFIGURED, "fetch 接管未开启（fetchTakeover=false）");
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
        const res = await officialLeg(url, remaining, signal);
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

  const provider = {
    id: "search-chain",
    title: "Fleetseek 提取路径（官方兜底）",
    description: {
      zh: "经 Fleetseek fetch 条目（tavily-extract）提取，可配代理与 PAC；失败时按配置回退官方 HTTP 直连。",
      en: "Extract via Fleetseek fetch entries (tavily-extract) with proxy/PAC support; falls back to official direct HTTP per config.",
    },
    available() {
      // 同步只读 raw 开关（零网络、零规范化）：FT-003#5 默认 false 自动选中 http；
      // 配置面故障按不可用降级（宿主选择器回 http 腿），不得抛穿 list/select。
      try {
        return getSwitch() === true;
      } catch {
        return false;
      }
    },
    fetch,
    release() {
      chain.release();
    },
  };
  return { provider, chain };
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
