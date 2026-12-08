// Issue #247（父需求 #221 DR-4）Firecrawl Search 适配器（A5 seam：{ type, search(ctx) }）。
//
// 票面事实基准（#247；正式规格 docs/specs/draft/firecrawl.md 由 #221 规格包落稿后回写条款号）：
//   POST https://api.firecrawl.dev/v2/search；Authorization: Bearer fc-…（与 scrape 同 key，
//   CAT-001 凭据 FIRECRAWL_API_KEY）；请求体 {query, limit}；
//   响应（实机形 #249 实测/#260 翻正）{success, data:{web:[{url,title,description,position}]}, id,
//   creditsUsed}——id/creditsUsed 在顶层，data 只含 web；images/news 与 web 项 markdown/html/metadata
//   为 API 文档可选位、实机缺位（映射只消费 data.web，形态不变）；错误
//   400/401/402（credits 烧完→额度类）/403/408/429（含 Retry-After）/5xx。
//   免费 1,000 credits/月（search 2 credits/10 结果），约 10 RPM；社媒 provider-routed URL
//   按目标站点类型与数据源计 2–50 credits/URL（如 LinkedIn 帖子/Pulse 2、X/Twitter 帖子与主页 5、
//   Instagram 主页通常 8（回退最高 50）、IG 帖子/reels 10、TikTok 视频 10–30、LinkedIn 人/公司主页
//   基础 5–10（高级数据源最高 40）；格式附加费如 JSON +4/页叠加；官方 billing 文档
//   docs.firecrawl.dev/billing，核日期 2026-12-08，#253 事实修正。README 披露义务在 #250 收口，
//   本文件不落披露文案）。
//
// 契约注记（严格对齐 src/backends/tavily.js / exa.js 惯例）：
//   - 截断归链：适配器返回全部映射来源，不按 maxResults 本地切片；truncated 由链层统一设置（FB-002）。
//     limit 仍写入请求体（上游参数；不本地钳制——Exa TODO-EXA-5 先例，上限语义归链/宿主；
//     未提供时整体省略该字段，用 Firecrawl 默认，不得写 null/0）。
//   - 纯来源适配器（FB-002）：web[].markdown/html/metadata、images/news、供应商 creditsUsed 一律
//     不搬移，结果永不带 content 字段（#249 实机形上述位缺位、creditsUsed 在顶层——不搬移纪律作为
//     文档位防御线保留）；正文不进错误/日志（CFG-003）。
//   - 预算/取消覆盖正文读取：正文 text() 在 fetch+body 全程受合并信号约束（FB-003）。
//   - key 先 trim 再判空与发送（CFG-002/CFG-003：key 只进鉴权头）。
//   - 失败分类无厂商特例码（Firecrawl 无 Tavily 432/433 之流的厂内码）：全部委托通用分类器
//     （FB-005：402→额度；429→限流，额度证据→额度优先；401/403→凭据或权限；其他 4xx→通道参数
//     限制；5xx→异常响应；传输层→网络；预算→超时），非 2xx 与 2xx 形态异常均落 ENTRY_* 既有码族，
//     零新增码（票面红线「禁随意新增」）。
//
// 规格来源：
//   docs/specs/draft/fallback.md         FB-001 缺 key 零出站 / FB-002 绝对 HTTP(S) 与顺序、纯来源 /
//                                        FB-003 预算与取消 / FB-004 空数组=明确无结果 / FB-005 失败分类
//   docs/specs/draft/config-network.md   CFG-002 条目 key 由链注入 / CFG-003 key 不得进入 URL、正文、错误、日志、堆栈
//   docs/specs/draft/providers.md        CAT-001 type=firecrawl（第九类型，#221 DR-4，用户 2026-12-08 直令），凭据 FIRECRAWL_API_KEY
//   test/helpers/contract.js             A5 适配器 seam { type, search(ctx) } / A4 classifyUpstreamFailure 归属
//
// ─── 常量本地镜像（同步义务）──────────────────────────────────────────────
// 运行时代码不得 import test/ 下任何文件（项目规则；做法同 src/constants.js 与 tavily/exa 适配器）。
// 以下值与 test/helpers/firecrawl-247.test.js（端点/键名口径）、test/helpers/contract.js
//（ENTRY_CODES / KEY_ENV_BY_TYPE.firecrawl）保持同值；改动任一值必须在同一 PR 同步 test/ 对应文件。
// ENTRY_CODES 单一权威为 src/constants.js（P1-3：本文件不导出镜像、不设第二权威）。
// ─────────────────────────────────────────────────────────────────────────

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ENTRY_CODES, carriesPassthroughCode, readBoundedText, bodyTooLargeMessage } from "../constants.js";

const ENTRY_CODE_VALUES = Object.freeze(Object.values(ENTRY_CODES));

/** CAT-001/V2：单查询 POST 端点（固定，无查询串；CFG-003：key 只进鉴权头，不进 URL）。 */
const FIRECRAWL_ENDPOINT = "https://api.firecrawl.dev/v2/search";

/** 无注入时钟时的回退（生产由链注入；缺省回落真实时钟，防装配外调用崩溃）。 */
const SYSTEM_CLOCK = Object.freeze({
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
});

// ─── 失败分类 ──────────────────────────────────────────────────────────────

/**
 * FB-005 通用分类函数归属 src/search.js（A4，与 tavily/exa/openai/brave/gemini/deepseek 同口径）：
 * - ../search.js 不存在 → 本地兜底（resolve null）；
 * - 文件存在但导入失败或未导出 classifyUpstreamFailure → 程序违约上抛（不带 ENTRY 码，不静默兜底）。
 * 加载失败（rejected）不得永久缓存；失败即重置，下一次调用重新探测（#12-25 同规则）。
 */
const SEARCH_JS_URL = new URL("../search.js", import.meta.url).href;
const SEARCH_MODULE_PATH = fileURLToPath(new URL("../search.js", import.meta.url));
let generalClassifierPromise = null;

function generalClassifier() {
  if (!generalClassifierPromise) {
    const pending = existsSync(SEARCH_MODULE_PATH)
      ? import(SEARCH_JS_URL).then((mod) => {
          if (typeof mod.classifyUpstreamFailure !== "function") {
            throw new Error("程序违约：src/search.js 未导出 classifyUpstreamFailure（A4 违约）");
          }
          return mod.classifyUpstreamFailure;
        })
      : Promise.resolve(null);
    generalClassifierPromise = pending;
    pending.catch(() => {
      if (generalClassifierPromise === pending) generalClassifierPromise = null;
    });
  }
  return generalClassifierPromise;
}

/**
 * FB-005 通用映射的本地兜底（仅 src/search.js 不可用的 staging 面使用；
 * 与 src/search.js classifyUpstreamFailure 现语义逐分支同值，不留漂移面）。
 */
function localGeneralCode({ status, upstreamCode, phase }) {
  if (phase === "timeout") return ENTRY_CODES.TIMEOUT;
  if (upstreamCode === "insufficient_quota" || upstreamCode === "resource_exhausted"
    || upstreamCode === "RESOURCE_EXHAUSTED" || upstreamCode === "QUOTA_LIMITED") {
    return ENTRY_CODES.QUOTA; // #12-5 额度证据优先于状态码
  }
  if (typeof status === "number") {
    if (status === 402) return ENTRY_CODES.QUOTA;
    if (status === 429) return ENTRY_CODES.RATE_LIMITED;
    if (status === 401 || status === 403) return ENTRY_CODES.CREDENTIALS;
    if (status >= 400 && status <= 499) return ENTRY_CODES.CHANNEL_LIMIT;
    return ENTRY_CODES.BAD_RESPONSE; // 5xx 等
  }
  if (phase === "transport") return ENTRY_CODES.NETWORK;
  if (phase === "response") return ENTRY_CODES.BAD_RESPONSE;
  return ENTRY_CODES.NETWORK; // 无阶段、无状态码的未知失败：直连网络兜底
}

/**
 * FB-005 条目级分类（票面口径：401/403→凭据、402→额度、429→限流、其他 4xx→通道参数限制、
 * 5xx/形态异常→异常响应；全部为既有 ENTRY_* 码，零新增）：
 *  1) 通用部分委托 src/search.js classifyUpstreamFailure（A4）；
 *  2) 分类器返回非 ENTRY 码 → 无码程序违约上抛（不回退本地兜底，A4 输出校验，四先例同构）；
 *  3) 仅 src/search.js 缺失时用本地兜底。
 */
async function classifyFailure(info) {
  const general = await generalClassifier();
  if (!general) return localGeneralCode(info);
  const code = general(info);
  if (!ENTRY_CODE_VALUES.includes(code)) {
    throw new Error(`程序违约：src/search.js 的 classifyUpstreamFailure 返回了未知分类码（A4 违约）：${String(code)}`);
  }
  return code;
}

// ─── 错误构造（CFG-003 脱敏）──────────────────────────────────────────────

/**
 * FB-005：错误须指出可核查的配置；文案为固定模板（只注入 HTTP 状态），
 * 永不包含 key、Authorization 头或上游原始体（CFG-003）。
 */
function entryMessage(code, status) {
  switch (code) {
    case ENTRY_CODES.CREDENTIALS:
      return status === undefined
        ? "Firecrawl 条目缺少 FIRECRAWL_API_KEY：请检查条目凭据配置（CFG-002）"
        : `Firecrawl 返回凭据或权限错误（HTTP ${status}）：请检查 FIRECRAWL_API_KEY 是否有效且有权限`;
    case ENTRY_CODES.QUOTA:
      return `Firecrawl 额度超限（HTTP ${status}）：请检查账户 credits 用量（免费额度按月计，FB-005）`;
    case ENTRY_CODES.RATE_LIMITED:
      return "Firecrawl 被限流（HTTP 429）：请降低查询频率后重试（FB-005）";
    case ENTRY_CODES.PROXY:
      return "Firecrawl 代理路由请求失败：请检查条目代理配置（CFG-001）";
    case ENTRY_CODES.NETWORK:
      return "Firecrawl 直连网络请求失败：请检查网络与代理连通性（FB-005）";
    case ENTRY_CODES.CHANNEL_LIMIT:
      return `Firecrawl 拒绝了请求参数（HTTP ${status}）：请核对该通道的参数限制（FB-005）`;
    case ENTRY_CODES.TIMEOUT:
      return "Firecrawl 请求超时：单项预算内未收到响应（FB-003）";
    case ENTRY_CODES.BAD_RESPONSE:
      return status === undefined
        ? "Firecrawl 返回无法解析的响应：请检查上游服务状态（FB-005）"
        : `Firecrawl 返回异常响应（HTTP ${status}）：请检查上游服务状态（FB-005）`;
    case ENTRY_CODES.CONTENT_POLICY:
      return "Firecrawl 被上游内容策略明确拒绝（FB-001）";
    default:
      return "Firecrawl 请求失败";
  }
}

function makeEntryError(code, { status } = {}) {
  const err = new Error(entryMessage(code, status));
  err.name = "FirecrawlEntryError";
  err.code = code;
  if (status !== undefined) err.status = status;
  // CFG-003：刻意不挂上游原始错误为 cause（其 message/stack 可能回显 key/Authorization）；
  // 上游原始体与原始错误文本不进入任何可观察位置（条目由链层 A7 补充，状态已附）。
  return err;
}

function makeHostCancelError() {
  const err = new Error("宿主取消了本次搜索：须终止，不得降级到后续条目（FB-001/FB-003）");
  // 映射既有取消语义：与 fetch 中止同名（AbortError），便于链层与原生取消一致识别。
  err.name = "AbortError";
  // 宿主取消的错误形状规格未定（tavily 待办 P3 同裁决）：不得携带可降级 ENTRY_* 码，
  // 此错误刻意不设 .code（属性不存在）。
  return err;
}

/**
 * 让 promise 在信号中止时以 AbortError 拒绝（正文读取可能不响应 init.signal 的实现也能被预算/取消终止）。
 * promise 迟到的结果被忽略；监听在任一结局后移除。
 */
function rejectOnAbort(promise, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const err = new Error("Firecrawl 正文读取已中止");
      err.name = "AbortError";
      reject(err);
    };
    if (signal.aborted) {
      onAbort();
      promise.catch(() => {});
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

// ─── 请求成形（#247 票面 {query, limit}）──────────────────────────────────

function buildRequestBody(query, maxResults) {
  // 正文发送单个原查询（逐字不改写，插件只发单查询红线）；limit 仅在宿主提供正数上限时发送，
  // 未提供整体省略（Firecrawl 默认）；不本地钳制（Exa TODO-EXA-5 先例：上限语义归链/宿主）。
  const body = { query };
  if (typeof maxResults === "number" && Number.isFinite(maxResults) && maxResults > 0) {
    body.limit = Math.floor(maxResults);
  }
  return body;
}

// ─── 结果映射（FB-002 纯来源）─────────────────────────────────────────────

/** FB-002：可解析的绝对 HTTP(S) URL 才有效；否则返回 null（该条被剔除）。 */
function validHttpUrl(value) {
  if (typeof value !== "string" || value.length === 0) return null;
  try {
    const u = new URL(value);
    return u.protocol === "http:" || u.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * 按 data.web 数组顺序把有效项的 url / 可用的 title / description 映射为链接、标题、snippet。
 * 只产出 url/title/snippet 三个字段（markdown/html/metadata/creditsUsed 等不搬移，FB-002 纯来源）；
 * 缺 title 或缺 description 时不产生对应字段（不编造占位文本）；空字符串视为不可用。
 */
function mapResults(web) {
  const sources = [];
  for (const item of web) {
    const url = validHttpUrl(item && item.url);
    if (url === null) continue;
    const source = { url };
    if (typeof item.title === "string" && item.title.length > 0) source.title = item.title;
    if (typeof item.description === "string" && item.description.length > 0) source.snippet = item.description;
    sources.push(source);
  }
  return sources;
}

/**
 * FB-005：提取上游错误码（供通用分类器区分额度/限流；与 tavily 同规则，只看 code 字段，
 * 不依赖正文文本）。Firecrawl 错误体形态 {success:false, error:"…"}：error.code/code 字符串优先；
 * 非 JSON 体退化为 insufficient_quota 标记扫描。
 */
function extractUpstreamCode(text) {
  let code;
  try {
    const data = JSON.parse(text);
    const c = (data && typeof data === "object" ? (data.error && data.error.code) ?? data.code : undefined);
    if (typeof c === "string" && c.length > 0) code = c;
  } catch {
    // 非 JSON 体：退化为标记扫描
  }
  if (code === undefined && typeof text === "string" && text.includes("insufficient_quota")) {
    code = "insufficient_quota";
  }
  return code;
}

// ─── 适配器主流程 ──────────────────────────────────────────────────────────

async function searchFirecrawl(ctx) {
  const { entry, query, maxResults, key, fetch, budgetMs, signal, log } = ctx;
  const clock = ctx.clock ?? SYSTEM_CLOCK;
  const logWarn =
    typeof log === "function"
      ? (message, meta) => {
          try {
            log("warn", message, meta); // 日志只含固定文案与 entryId/码/状态（CFG-003）
          } catch {
            /* 日志失败不影响主流程 */
          }
        }
      : null;

  // FB-001/CFG-002：缺 key（undefined/非字符串/纯空白）条目由链跳过，适配器不得发无鉴权请求。
  const apiKey = typeof key === "string" ? key.trim() : "";
  if (apiKey.length === 0) {
    logWarn?.("firecrawl 条目缺 key，零出站", { entryId: entry && entry.id });
    throw makeEntryError(ENTRY_CODES.CREDENTIALS);
  }

  // FB-003：预算计时只用 ctx.clock；无可用时间（≤0/非数值）不得发出请求。
  const deadlineMs =
    typeof budgetMs === "number" && Number.isFinite(budgetMs) ? Math.floor(budgetMs) : 0;
  if (deadlineMs <= 0) {
    throw makeEntryError(ENTRY_CODES.TIMEOUT);
  }

  // FB-003：调用前宿主信号已中止 → 不得有请求抵达网络。
  if (signal && signal.aborted) throw makeHostCancelError();

  // 宿主取消与预算到期合并为一个信号，作为 init.signal 传给 ctx.fetch（A8/FB-003）。
  const merged = new AbortController();
  let hostCancelled = false;
  let budgetExpired = false;
  const onHostAbort = () => {
    hostCancelled = true;
    merged.abort(signal ? signal.reason : undefined);
  };
  if (signal) signal.addEventListener("abort", onHostAbort, { once: true });
  const budgetTimer = clock.setTimeout(() => {
    budgetExpired = true;
    merged.abort(new Error("Firecrawl 条目预算耗尽"));
  }, deadlineMs);

  const cleanup = () => {
    clock.clearTimeout(budgetTimer);
    if (signal) signal.removeEventListener("abort", onHostAbort);
  };

  let response;
  try {
    response = await fetch(FIRECRAWL_ENDPOINT, {
      method: "POST", // 票面：POST + JSON 体
      headers: {
        authorization: `Bearer ${apiKey}`, // Bearer 鉴权（与 scrape 同 key；key 只进鉴权头，CFG-003）
        "content-type": "application/json",
      },
      body: JSON.stringify(buildRequestBody(query, maxResults)),
      signal: merged.signal,
    });
  } catch (error) {
    cleanup();
    // FB-001/FB-003：宿主取消须终止（不得降级）；预算到期 = 单项超时。
    if (hostCancelled) throw makeHostCancelError();
    if (budgetExpired) {
      logWarn?.("firecrawl 单项预算到期", { entryId: entry && entry.id });
      throw makeEntryError(ENTRY_CODES.TIMEOUT);
    }
    // P1-1：已带码的错误原样上抛（ENTRY_PROXY/CONFIG 码/TRANSPORT_RELEASED），不压成 ENTRY_NETWORK。
    if (carriesPassthroughCode(error)) throw error;
    // 传输层故障（无 HTTP 状态）→ FB-005 直连网络。原始错误（可能含 key 回显）不读取、不挂 cause。
    const code = await classifyFailure({ phase: "transport" });
    logWarn?.("firecrawl 请求失败（传输层）", { entryId: entry && entry.id, code });
    throw makeEntryError(code);
  }
  // 正文读取同样处于预算与宿主取消之下（FB-003）：cleanup 推迟到 text() 完成或合并信号中止之后，
  // 正文挂起时预算到期 → TIMEOUT；宿主取消 → 无码 AbortError 上抛（不降级）。
  // 响应体只读一次；原始文本永不进入错误/日志（CFG-003），仅用于解析与额度标记检测。
  let text = "";
  let bodyTooLargeLimit = null;
  try {
    // 字节上限（MAX_RESPONSE_BYTES，流式早停）：超限时 text 为空，2xx 见下方判定，非 2xx 仍按状态分类。
    const body = await rejectOnAbort(readBoundedText(response), merged.signal);
    text = body.text;
    if (body.tooLarge) bodyTooLargeLimit = body.limit;
  } catch {
    if (hostCancelled) throw makeHostCancelError();
    if (budgetExpired) {
      logWarn?.("firecrawl 单项预算到期（正文读取）", { entryId: entry && entry.id });
      throw makeEntryError(ENTRY_CODES.TIMEOUT);
    }
    // 非中止类读取失败：沿用既有语义，视为空体（下游按 ok/解析规则判定）。
    text = "";
  } finally {
    cleanup();
  }

  // 2xx 正文超上限 → ENTRY_BAD_RESPONSE，诊断含尺寸线索。
  if (bodyTooLargeLimit !== null && response.ok) {
    logWarn?.("firecrawl 响应体超上限", { entryId: entry && entry.id, status: response.status, limit: bodyTooLargeLimit });
    const err = new Error(`Firecrawl ${bodyTooLargeMessage(bodyTooLargeLimit)}（HTTP ${response.status}）`);
    err.name = "FirecrawlEntryError";
    err.code = ENTRY_CODES.BAD_RESPONSE;
    err.status = response.status;
    throw err;
  }

  if (!response.ok) {
    const code = await classifyFailure({
      status: response.status,
      upstreamCode: extractUpstreamCode(text),
      phase: "response",
    });
    logWarn?.("firecrawl 请求失败（上游）", { entryId: entry && entry.id, code, status: response.status });
    throw makeEntryError(code, { status: response.status });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    // FB-005：200 但正文非 JSON → 异常响应
    throw makeEntryError(ENTRY_CODES.BAD_RESPONSE, { status: response.status });
  }

  // 形态异常（票面「形态异常→BAD_RESPONSE 族」）：体非对象、success 显式 false、data 非对象、
  // data.web 缺失或非数组 → 响应失败（images/news 在场不能替代 web 键）。
  if (
    data === null ||
    typeof data !== "object" ||
    data.success === false ||
    data.data === null ||
    typeof data.data !== "object" ||
    !Array.isArray(data.data.web)
  ) {
    throw makeEntryError(ENTRY_CODES.BAD_RESPONSE, { status: response.status });
  }

  const web = data.data.web;
  const sources = mapResults(web);
  if (web.length > 0 && sources.length === 0) {
    // 非空数组但没有有效来源 → 响应失败（不是正常空结果，tavily TAV-002 同口径）
    throw makeEntryError(ENTRY_CODES.BAD_RESPONSE, { status: response.status });
  }

  // 截断归链（FB-002）：适配器不按 maxResults 本地切片，返回全部映射来源；
  // 截断与 truncated 置位由链层统一执行。纯来源：结果永不带 content（FB-002）。
  return { sources };
}

/** A5 后端形状：{ type, search(ctx) }。type 与 CAT-001 目录 id 一致（第九类型，#221 DR-4）。 */
export function createFirecrawlBackend() {
  return { type: "firecrawl", search: searchFirecrawl };
}

/** 导出形态对齐 tavily（tavilyBackend / default / create…Backend() 三形态先例）。 */
export const firecrawlBackend = createFirecrawlBackend();
export default firecrawlBackend;
