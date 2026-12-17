// WP5 — 搜索链编排（docs/specs/draft/fallback.md FB-001…FB-005）。
//
// 导出（contract.js A4）：
//   createSearchChain(deps) → { search(request, signal) }
//     deps = { getConfig, backends, transport, credentials, env, clock, log, legacyYaml? }
//     clock = { now, setTimeout, clearTimeout, abortSignal }（A8，受控时钟；本模块只用 now/setTimeout/clearTimeout）
//   classifyUpstreamFailure(info) → ENTRY_CODES 之一（info = { status?, upstreamCode?, phase?, error? }）
//
// 行为边界（实现只覆盖冻结测试与规格）：
//   - 搜索开始取一次配置快照，执行中不重读（CFG-004/FB-001）；
//   - 串行、每条目最多一次提交、首个有效来源即停（FB-001）；
//   - 条目预算 = floor(剩余总预算 / 该条目及其之后启用条目数)，含尚未检查凭据的启用条目（FB-003）；
//   - 条目到期中止其 signal，剩余预算允许时继续；迟到结果不得改变已收敛的搜索（FB-003）；
//   - 宿主取消传播到在途条目并立即终止整链，之后不再出站（FB-003）；
//   - 空列表/全停用/全缺 key/明确无结果/全链失败/内容策略拒绝的终态（FB-004/FB-005）；
//   - 程序违约（适配器 throw 无条目可降级码的错误）原样暴露，不包装、不再发起新请求（FB-005）；
//   - 条目执行期带 ENTRY_*/CONFIG_*（含 PAC_*）码的适配器错误按条目级失败降级，原码进 attempts（PR#35 裁决补充）；
//     TRANSPORT_RELEASED（停机释放）与全局 CONFIG_*（链级配置读取失败）仍裸上抛；
//   - 输出脱敏：错误与日志只含链自产的条目级文本，不带上游原始报文（CFG-003）。
//   - #302 并行形态（行为单一来源＝docs/specs/draft/parallel-search.md PARA 族；Refs #302/#312）：
//     parallel=auto/always 且池 ≥2 → 墙钟=max(timeoutMs, 池内 minBudgetMs 最大值)、池同时发出
//     （runEntryPool 渠道化复用，轮替/改道渠道内零重写）、快停双条件（parallelMinResults）、
//     宿主取消 externalSignal 广播全渠道、PARA-004 RRF 合并＋PARA-005 标注行＋PARA-007 par 留底；
//     池 ≤1/off/脏值 → 全量直通上方串行路径（逐字节同形，反向锁定面）。
//
// 运行时代码不 import test/；常量来自 ./constants.js（运行时共享常量唯一来源，与 test/helpers/contract.js 同值）。

import {
  ENTRY_CODES,
  CONFIG_CODES,
  SKIPPED_NO_KEY,
  CHAIN_CODES,
  KEY_ENV_BY_TYPE,
  KEYLESS_TYPES,
  LEGACY_YAML_SUPPLIERS,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_HANDSHAKE_TIMEOUT,
  HANDSHAKE_TIMEOUT_MODES,
  PROXY_PINS,
  SEARCH_LOG_REJECT_CODES,
  SEARCH_LOG_QUERY_MAX,
  supplierOfToolType,
  isPostConnectPhase,
  PARA_CANCELLED,
} from "./constants.js";
import { sanitizeLogText, warnSearchLogFailure } from "./host-log.js";
// #302 WP-B（Refs #302/#312）：并行调度（PARA-001/003/005/007）接线本文件；
// auto 启发式路由（PARA-002）与合并层（PARA-004）为独立纯函数模块，单一来源不在本文件重写。
import { classifyAutoRoute } from "./parallel-route.js";
import { mergeChannelResults, canonicalizeUrl } from "./parallel-merge.js";

const ENTRY_CODE_VALUES = new Set(Object.values(ENTRY_CODES));

/**
 * 条目执行期可降级的带码错误（PR#35 lead 裁决补充）：ENTRY_* 与 CONFIG_*（含 PAC_*）。
 * 原码原样进 attempts，按条目级失败降级到下一条目；全败时终态 WebError.attempts 携各条原码。
 * 不在此集合内的带码错误走裸上抛（FB-005 程序违约原样暴露）：
 *   - TRANSPORT_RELEASED：停机释放语义，既有绿面（transport-passthrough P1-1 raw 行）要求裸上抛；
 *   - 全局 CONFIG_*（链级 getConfig 自身失败）：search() 入口同步上抛，无条目上下文，不经本路径。
 */
const ENTRY_PHASE_CODE_VALUES = new Set([...ENTRY_CODE_VALUES, ...Object.values(CONFIG_CODES)]);

/**
 * #86 POOL-004 轮替触发集（key-pool.md 设计决定 + lead 审阅批准）：仅凭据/额度/限流类上游失败
 * 指向「换一把 key 可能成功」，条目内在池序内换 key 重试；每把 key 至多一次提交（无二次轮转）。
 * 其余码（NETWORK/PROXY/TIMEOUT/CHANNEL_LIMIT/BAD_RESPONSE/CONTENT_POLICY/CONFIG_*）不轮替——
 * 换 key 不改变其归因，按 FB-001/FB-005 既有降级/终止语义处理（POOL-004④⑦）。
 */
const POOL_ROTATION_CODES = new Set([
  ENTRY_CODES.CREDENTIALS,
  ENTRY_CODES.QUOTA,
  ENTRY_CODES.RATE_LIMITED,
]);

// CONFIG_* 与 PAC_* 条目执行期码的诊断文案（仅链自产文本，不带上游原文，CFG-003）。
const CONFIG_PHASE_DESC = {
  [CONFIG_CODES.INVALID]: "配置违约",
  [CONFIG_CODES.CREDENTIALS_UNREADABLE]: "凭据配置不可读",
  [CONFIG_CODES.SAVE_FAILED]: "配置保存失败",
  [CONFIG_CODES.PAC_FETCH_FAILED]: "PAC 获取失败",
  [CONFIG_CODES.PAC_EVAL_FAILED]: "PAC 求值失败",
  [CONFIG_CODES.PAC_ROUTE_FAILED]: "PAC 路由/建连失败",
  [CONFIG_CODES.PAC_ISOLATION_REQUIRED]: "远程 PAC 未求值",
  [CONFIG_CODES.ROW_UNAVAILABLE]: "配置行不可用",
};

/**
 * FB-002 内容模式判定（oracle 假设③，裁决：规格沉默 → 链侧本地表）。
 * BING-001 和 PWEB-001 均为纯来源适配器；
 * 其供应商生成的正文不得作为通用 content（FB-002 第 15 行）。
 * 其余类型按各适配规格返回的 content 透传。
 */
const SOURCES_ONLY_TYPES = new Set(["bing", "parallel"]);

/** #88 第五批⑤（Refs #88）：全局引用 resolve 与预算截止竞速的耗尽哨兵（模块级——工厂体在 return 后全用提升函数声明，局部 const 不可达）。 */
const RESOLVE_EXPIRED = Symbol("global-proxy-resolve-expired");

/** 条目级失败 → 可核查的脱敏 reason（CFG-003：只写条目与配置项，不带上游原文）。 */
const FAILURE_REASON = {
  [ENTRY_CODES.CREDENTIALS]: (entry) =>
    KEYLESS_TYPES.includes(entry.type)
      ? `条目「${entry.name}」访问受限，请检查网络和代理设置`
      : `凭据或权限被上游拒绝：请检查条目「${entry.name}」的 key 是否有效、未过期且与该供应商匹配`,
  [ENTRY_CODES.QUOTA]: (entry) =>
    KEYLESS_TYPES.includes(entry.type)
      ? `条目「${entry.name}」额度不足，请稍后重试或改用其他搜索工具`
      : `额度不足（上游 402 或 insufficient_quota）：请检查条目「${entry.name}」对应服务的余额`,
  [ENTRY_CODES.RATE_LIMITED]: (entry) => `触发限流（上游 429）：请稍后重试或检查条目「${entry.name}」的限流策略`,
  [ENTRY_CODES.PROXY]: (entry) => `代理失败：请检查条目「${entry.name}」的 proxy 配置（该条目不会自动改走直连）`,
  [ENTRY_CODES.NETWORK]: (entry) => `直连网络失败：请检查条目「${entry.name}」所在网络的可达性`,
  [ENTRY_CODES.CHANNEL_LIMIT]: (entry) => `通道参数限制：请检查条目「${entry.name}」的类型参数（模型/模式等）`,
  [ENTRY_CODES.TIMEOUT]: (entry, budgetMs) =>
    `条目超时：未在其预算 ${budgetMs}ms 内返回（该条目请求已被取消）`,
  [ENTRY_CODES.BAD_RESPONSE]: (entry) => `上游响应异常：响应无法按该条目的适配规格解析`,
  [ENTRY_CODES.CONTENT_POLICY]: (entry) =>
    `上游内容策略明确拒绝（此类失败不降级，整次搜索已终止）：条目「${entry.name}」`,
};
for (const [code, desc] of Object.entries(CONFIG_PHASE_DESC)) {
  FAILURE_REASON[code] = (entry) =>
    `${desc}（${code}）：请检查条目「${entry.name}」的配置项（条目执行期失败，已降级到下一条目，原码保留于 attempts）`;
}
// OSB-004（Refs #152）：本码不走上方通用模板——条目配置本身没错，reason 必须同时含
// 拒绝原因（无 OS 级隔离）与出路（直连/固定代理/面板显式放行），OSB-004 验收 1。
FAILURE_REASON[CONFIG_CODES.PAC_ISOLATION_REQUIRED] = (entry) =>
  `远程 PAC 未求值（${CONFIG_CODES.PAC_ISOLATION_REQUIRED}）：当前运行环境无 OS 级隔离，` +
  `条目「${entry.name}」已降级到下一条目；可改用直连或固定代理，或在「千帆 FleetSeek」设置 → 全局区块显式放行无隔离求值（风险自负）`;

/** FB-002 接管提示里对前序条目的一字概括（脱敏）。 */
const ISSUE_DESC = {
  [ENTRY_CODES.CREDENTIALS]: "凭据或权限失败",
  [ENTRY_CODES.QUOTA]: "额度不足",
  [ENTRY_CODES.RATE_LIMITED]: "被限流",
  [ENTRY_CODES.PROXY]: "代理失败",
  [ENTRY_CODES.NETWORK]: "网络失败",
  [ENTRY_CODES.CHANNEL_LIMIT]: "通道参数受限",
  [ENTRY_CODES.TIMEOUT]: "超时",
  [ENTRY_CODES.BAD_RESPONSE]: "响应异常",
  [ENTRY_CODES.CONTENT_POLICY]: "内容策略拒绝",
};
for (const [code, desc] of Object.entries(CONFIG_PHASE_DESC)) ISSUE_DESC[code] = `${desc}（${code}）`;

/** 终态 WebError（A7 形状；宿主类的最终封装属宿主核对项 HOST-5，见文末待办）。 */
class WebError extends Error {
  constructor(code, message, attempts) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.details = { attempts: attempts.map((a) => ({ ...a })) };
  }
}

/** #12-5 额度证据码（upstreamCode）：出现即归 QUOTA，与状态码无关。 */
const QUOTA_EVIDENCE_CODES = new Set([
  "insufficient_quota",
  "resource_exhausted",
  "RESOURCE_EXHAUSTED",
  "QUOTA_LIMITED",
]);

/**
 * FB-005 上游结局 → 条目级分类码。
 * 判定顺序（优先级自上而下）：
 *   - phase "timeout" → TIMEOUT；
 *   - 响应解析失败（A4 解析失败信号 = phase "response" + error 为 SyntaxError）→ BAD_RESPONSE；
 *   - phase "transport"（无 HTTP 状态的网络层失败）→ NETWORK；
 *   - 上游 code ∈ QUOTA_EVIDENCE_CODES（insufficient_quota / resource_exhausted / QUOTA_LIMITED）→ QUOTA（#12-5，无论有无状态码，额度优先）；
 *   - HTTP 402 → QUOTA；
 *   - HTTP 429 → RATE_LIMITED；
 *   - HTTP 401/403 → CREDENTIALS；
 *   - 其他 HTTP 4xx（含 400、432、433 等厂商码，裁决：不做通用特例）→ CHANNEL_LIMIT；
 *   - 其余 HTTP 状态（5xx 等）→ BAD_RESPONSE；
 *   - 已到响应相位（phase "response"）但无状态码、无 error → BAD_RESPONSE；
 *   - 无阶段、无状态码的未知失败 → NETWORK（直连网络兜底，可定位到条目）。
 * PROXY / CONTENT_POLICY 的上游输入信号形态尚未定名，本分类器不产出；
 * 它们只能由适配器按各 backends 规格在抛出时直接赋码（A5），链按码消费。
 */
export function classifyUpstreamFailure(info = {}) {
  const { status, upstreamCode, phase, error } = info;
  if (phase === "timeout") return ENTRY_CODES.TIMEOUT;
  if (error instanceof SyntaxError) return ENTRY_CODES.BAD_RESPONSE;
  if (phase === "transport") return ENTRY_CODES.NETWORK;
  // #12-5 额度统一规则：任意状态码 + 额度证据 → QUOTA（证据优先于状态码，429 亦然）。
  if (QUOTA_EVIDENCE_CODES.has(upstreamCode)) return ENTRY_CODES.QUOTA;
  if (typeof status === "number") {
    if (status === 402) return ENTRY_CODES.QUOTA;
    if (status === 429) return ENTRY_CODES.RATE_LIMITED;
    if (status === 401 || status === 403) return ENTRY_CODES.CREDENTIALS;
    if (status >= 400 && status <= 499) return ENTRY_CODES.CHANNEL_LIMIT;
    return ENTRY_CODES.BAD_RESPONSE;
  }
  if (phase === "response") return ENTRY_CODES.BAD_RESPONSE;
  // 无阶段、无状态码的未知失败：按直连网络兜底（可定位到条目，FB-005）。
  return ENTRY_CODES.NETWORK;
}

export function createSearchChain(deps) {
  const { getConfig, backends, transport, credentials, clock, log } = deps;
  const env = deps.env ?? {};
  const legacyYaml = deps.legacyYaml;
  const onSearchLog = deps.onSearchLog;
  const sanitizeText = deps.sanitizeText ?? sanitizeLogText;

  return { search };

  /**
   * 执行一次搜索（一次搜索 = 一条查询，FB-003/DSH-002）。
   * @param {{ query: string, maxResults?: number }} request
   * @param {AbortSignal} [externalSignal] 宿主取消信号（FB-003）
   * @param {object} [configSnapshot] 装配层快照注入（#12 每操作契约）：由 provider 入口一次读取的规范化快照；
   *   缺省时链自读 getConfig()（独立使用的兼容默认）。
   */
  function search(request, externalSignal, configSnapshot) {
    // CFG-004/FB-001：搜索开始取一次快照（深拷贝——中途保存是同一对象的就地改写，
    // 快照必须独立），执行中不重读。
    const rawConfig = (configSnapshot !== undefined ? configSnapshot : getConfig()) ?? {};
    const snapshotEntries = deepClone(Array.isArray(rawConfig.entries) ? rawConfig.entries : []);
    const configuredBudget = normalizeBudget(rawConfig.timeoutMs);
    let minBudgetSum = 0;
    for (const e of snapshotEntries) {
      if (e?.enabled === true) minBudgetSum += entryMinBudget(e);
    }
    const totalBudget = Math.max(configuredBudget, minBudgetSum);
    // #120 PX-001（二轮）：省略即默认开——消费面把省略读作开；显式 false 为 kill-switch。
    const escalationEnabled = rawConfig.proxyEscalation !== false;
    const globalProxyRef = typeof rawConfig.globalProxy === "string" ? rawConfig.globalProxy.trim() : "";
    // OSB-004（Refs #152）：无隔离远程 PAC 求值放行开关——与路由派生同一份快照读取（每查询一次原则不变）；
    // 显式 true 才放行（缺省 = 默认拒），透传经 transport.open 第三参（不改 routeOpts 改道描述符语义）。
    const allowUnsandboxedPac = rawConfig.allowUnsandboxedPac === true;
    // #196（Refs #195/#196）：握手闸三态——同一份快照读取（每查询一次原则不变）；normalizeConfig
    // 缺省不实体化（#120 口径），消费面在此把缺键/异常值读作缺省 relaxed；经 open 第三参透传
    // （allowUnsandboxedPac 同族），仅 transport 直连最终请求缝附着标记。
    const handshakeTimeout = HANDSHAKE_TIMEOUT_MODES.includes(rawConfig.handshakeTimeout)
      ? rawConfig.handshakeTimeout
      : DEFAULT_HANDSHAKE_TIMEOUT;
    const startAt = clock.now();

    const query = request?.query;
    if (typeof query !== "string" || query.trim() === "") {
      // 参数违约（宿主判定查询无效的边界在 provider 层，DSH-002）：无出站请求，原样暴露（FB-005）。
      throw new TypeError("search(request): query 必须为非空字符串");
    }
    // 链层下限守则：整数 maxResults ≤0 钳到 1；非整数/缺省视为不限制（null）。
    const maxResults = Number.isInteger(request.maxResults) ? Math.max(1, request.maxResults) : null;

    if (externalSignal?.aborted) return rejectAborted(externalSignal);

    const state = { cancelled: false };
    // FB-003：宿主取消登记在本次搜索上；结算（成功/失败/取消）后摘除，不在宿主信号上留下悬挂监听（P2-3）。
    const onExternalAbort = () => { state.cancelled = true; };
    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const attempts = []; // A7/FB-004：跳过与失败条目，按尝试顺序
    const hops = []; // SRH-001：独立于 attempts 的留底跳记录（不改变公开 attempts/WebError/返回形）
    const issues = []; // FB-002：此前被跳过/失败的启用条目（接管提示素材）
    let failed = 0;
    let stoppedByBudget = false;
    let anyExplicitEmpty = false; // FB-004：是否有已尝试条目明确无结果
    let escalationFailed = false; // #88 第三批①：是否有全局代理升级实际出站且失败（终态 WebError 带「升级失败」要素；OFF 态不可达，逐字 legacy）
    // #88 二次整改（lead 明裁·空结果可见性双通道）：升级出网但空结果的事实载体——
    // 后继成功→issues（成功结果首行带出）；仅空成功终态（FB-004 固定返回形不加键）→专用 warn 日志事件。
    // attempts 码表对外契约，不塞自造值（ESCALATED_EMPTY 已撤）。
    const escalatedEmptyFacts = [];

    // ─── #302 PARA-001：并行模式判定（消费侧防御，WP-C 读写校验未合入时独立成立）──────────────
    // parallel 脏值（非 "off"|"auto"|"always" 三值之一的盘上形态）视同 off（#197 消费侧脏值口径同族，绝不断链）；
    // "auto" 由 classifyAutoRoute（PARA-002 纯函数）判定串行/并行；off/serial 路径零改动逐字节同形。
    const parallelMode = normalizeParallelMode(rawConfig.parallel);
    const parallelMaxProviders = normalizeParallelMaxProviders(rawConfig.parallelMaxProviders);
    const parallelMinResults = normalizeParallelMinResults(rawConfig.parallelMinResults);
    const autoDecision = parallelMode === "auto" ? classifyAutoRoute(query) : null;
    // auto/always 且池 ≥2 才真并行（runParallel 内判池规模：池 1 条目直通现行单条目流程、空池走现行 FB-004 终态）。
    const parallelWanted = parallelMode === "always" || (parallelMode === "auto" && autoDecision?.route === "parallel");

    // ─── #302 PARA-007：并行留底承载面（仅并行路径实体化；串行/off 零 par 逐字节同形）──────────
    let parRecord = null;
    // 并行路径 hop 记账（entryId → hop 数据）：收敛后按拖动序一次性装配（PARA-007 hops 确定性纪律）。
    const hopByEntry = new Map();
    // 并行墙钟（runParallelSearch ② 段实体化；渠道执行器/失败归因镜像读取——仅并行路径可达）。
    let parallelWallMs = 0;

    const run = async () => {
      // #302 PARA-001：auto/always 先做池准备（凭据解析零出站）；池 ≤1 返回 null → 全量直通现行串行流程
      // （不建并行层、记录与 off 态逐字节同形；跳过记录由串行循环自身完成，判定面逐字沿用 FB-001）。
      let prepared = null;
      if (parallelWanted) prepared = await prepareParallelPool();
      // PARA-002 决策 info 事件（无查询词、无凭据——与 FB-003 起点对齐事件同纪律）：
      // 池规模＝实际并行池（封顶后）；auto 判串行时未建池 = 0。
      if (parallelMode === "auto" && autoDecision) {
        log?.("info", "search-chain auto 路由判定", {
          parallel: "auto",
          mode: autoDecision.route,
          ruleId: autoDecision.ruleId,
          poolSize: prepared ? prepared.pool.length : 0,
        });
      }
      if (prepared !== null) return runParallelSearch(prepared);
      if (minBudgetSum > configuredBudget) {
        log?.("info", "search-chain 总预算已自动对齐启用条目最小预算之和", {
          timeoutMs: configuredBudget,
          minBudgetSum,
          effectiveBudgetMs: totalBudget,
        });
      }
      for (let i = 0; i < snapshotEntries.length; i++) {
        if (state.cancelled) break;
        const remaining = totalBudget - (clock.now() - startAt);
        if (remaining <= 0) {
          stoppedByBudget = true; // FB-003：总预算耗尽，不得再请求
          break;
        }
        const entry = snapshotEntries[i];
        if (entry?.enabled !== true) continue; // 停用条目：不解析凭据、不 open、不记录（FB-001/FB-002）

        // FB-003（#233 修订注）：预留优先——该条目及其之后启用条目（含尚未检查凭据的启用条目）
        // 全额预留 minBudgetMs 之和 remainingReserve，超出预留的余额按公平份额向下取整。
        let denominator = 0;
        let remainingReserve = 0;
        for (let j = i; j < snapshotEntries.length; j++) {
          const candidate = snapshotEntries[j];
          if (candidate?.enabled === true) {
            denominator += 1;
            remainingReserve += entryMinBudget(candidate);
          }
        }
        const minBudgetMs = entryMinBudget(entry);
        const budgetMs = minBudgetMs + Math.floor(Math.max(0, remaining - remainingReserve) / denominator);
        if (budgetMs <= 0) continue; // FB-003：无可用时间不得发出请求（不计入 attempts）

        const hasOwnProxy =
          typeof entry.proxy === "string"
            ? entry.proxy.trim() !== ""
            : Boolean(entry.proxy && typeof entry.proxy === "object");

        // CFG-002：只为实际准备尝试的启用条目解析 key；免 key 类型不读凭据。
        // #86 POOL-004/007：credentialRefs 池形态 = 唯一轮替候选集；池全 absent → 下层兜底单 key。
        const envName = KEY_ENV_BY_TYPE[entry.type];
        const credStartAt = clock.now();
        let plan = null;
        let credentialReadError = null;
        if (envName) {
          try {
            plan = await resolvePoolPlan(entry, envName);
          } catch (err) {
            credentialReadError = err;
          }
        }
        // FB-003 取消闸：await resolvePoolPlan 期间宿主可能已取消；此处复查，已取消则零出站、不进入 transport.open。
        if (externalSignal?.aborted || state.cancelled) throw abortError(externalSignal);
        if (credentialReadError) {
          // CFG-002「需要读取但无法访问或解析的凭据文件须报告配置错误」：
          // 链级映射为该条目凭据失败（可降级），原文不入错误/日志（CFG-003）。
          const reason = "凭据引用读取失败（凭据服务不可用或引用损坏，内容已脱敏）";
          recordFailure(entry, ENTRY_CODES.CREDENTIALS, reason);
          pushHop(entry, {
            code: ENTRY_CODES.CREDENTIALS,
            reason,
            out: 0,
            ms: Math.max(0, clock.now() - credStartAt),
            path: hasOwnProxy ? "自有代理" : "直连",
          });
          continue;
        }
        if (envName && plan === null) {
          const reason = `缺少凭据：${envName} 未配置（条目引用、环境变量与 DSH 托管记录均未提供）`;
          attempts.push(attemptOf(entry, SKIPPED_NO_KEY, reason));
          issues.push({ kind: "skip", name: entry.name, envName });
          pushHop(entry, {
            code: SKIPPED_NO_KEY,
            reason,
            out: 0,
            ms: Math.max(0, clock.now() - credStartAt),
            path: hasOwnProxy ? "自有代理" : "直连",
          });
          continue;
        }

        const entryStartAt = clock.now();
        // #120（PX-003/PX-004）+ #142（PX-003/PX-004 修订注）：自有代理两种形态（固定字符串代理与
        // PAC 对象形）均为可改道路由——固定代理触发族=ENTRY_PROXY（建连相位，查询未提交供应商）；
        // PAC 触发族=PAC_FETCH/PAC_EVAL/PAC_ROUTE（三者均先于查询提交供应商）。双态「关」= proxyPin
        // 显式 directOnly/proxyOnly（PX-006；#142 起 PAC+directOnly 合法、PAC+proxyOnly 仍拒）。
        const ownFixedProxy = typeof entry.proxy === "string" && entry.proxy.trim() !== "";
        const ownPacProxy = Boolean(entry.proxy && typeof entry.proxy === "object" && typeof entry.proxy.pac === "string" && entry.proxy.pac.trim() !== "");
        const entryRetryOn = entry.proxyPin !== PROXY_PINS.DIRECT_ONLY && entry.proxyPin !== PROXY_PINS.PROXY_ONLY;
        // #142：来源呈现口径统一——自有代理（含 PAC 形态）=「自有代理」，直连=「直连」。
        const sourceWord = hasOwnProxy ? "自有代理" : "直连";
        const pin =
          !hasOwnProxy && (entry.proxyPin === PROXY_PINS.DIRECT_ONLY || entry.proxyPin === PROXY_PINS.PROXY_ONLY)
            ? entry.proxyPin
            : PROXY_PINS.INHERIT;

        // PX-006（正交于全局升级开关）：未配置自有代理且钉死 proxyOnly 时，仅经 globalProxy 解析出的代理出站，绝不直连。
        if (pin === PROXY_PINS.PROXY_ONLY) {
          // PX #88 第五批⑤：钉死路径同受条目/总剩余预算与宿主取消约束（悬挂 resolve 不得越预算）。
          const gp = await resolveGlobalProxy(
            globalProxyRef,
            Math.min(budgetMs - (clock.now() - entryStartAt), totalBudget - (clock.now() - startAt)),
            externalSignal,
          );
          if (externalSignal?.aborted || state.cancelled) throw abortError(externalSignal);
          if (!gp.ok) {
            const reason = "条目钉死仅代理：全局代理不可用（未配置、不可读或地址无效），未直连出站";
            recordFailure(entry, ENTRY_CODES.NETWORK, reason);
            pushHop(entry, {
              code: ENTRY_CODES.NETWORK,
              reason,
              out: 0,
              ms: Math.max(0, clock.now() - entryStartAt),
              path: "经全局代理",
            });
            continue;
          }
          const pinBudget = Math.min(budgetMs - (clock.now() - entryStartAt), totalBudget - (clock.now() - startAt));
          if (pinBudget <= 0) {
            const reason = "条目钉死仅代理：剩余预算不足，未执行全局代理出站";
            recordFailure(entry, ENTRY_CODES.NETWORK, reason);
            pushHop(entry, {
              code: ENTRY_CODES.NETWORK,
              reason,
              out: 0,
              ms: Math.max(0, clock.now() - entryStartAt),
              path: "经全局代理",
            });
            continue;
          }
          // §7（Refs #88 #86）：钉死路径与 key 池轮替正交——同一池运行器、全局代理路由（plan 原样透传）。
          const outcome = await runEntryPool(entry, {
            query,
            maxResults,
            plan,
            budgetMs: pinBudget,
            externalSignal,
            state,
            routeOpts: { kind: gp.kind, proxyUrl: gp.url, viaGlobal: true },
            allowUnsandboxedPac,
            handshakeTimeout,
          });
          if (outcome.kind === "cancelled") throw abortError(externalSignal);
          if (outcome.kind === "timeout") {
            // R1（lead 裁决）：失败呈现恒带池明细（池形态 attempts.pool 不丢）；单 key 时 poolOf → undefined，形状不变。
            const reason = `条目钉死仅代理：全局代理失败（${gp.target}，在途超时已取消）`;
            recordFailure(entry, ENTRY_CODES.TIMEOUT, reason, poolOf(outcome));
            pushHop(entry, {
              code: ENTRY_CODES.TIMEOUT,
              reason,
              out: outcome.outboundCount,
              ms: Math.max(0, clock.now() - entryStartAt),
              path: "经全局代理",
              key: hopKeyOf(outcome),
            });
            continue;
          }
          if (outcome.kind === "error") {
            const rawCode = isEntryPhaseCode(outcome.error?.code) ? outcome.error.code : null;
            if (rawCode === null) throw outcome.error;
            const code = rawCode === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : rawCode;
            // #88 第三批③：非 NETWORK 相位失败同样保留原码，并带钉死要素（强制代理事实+脱敏目标+安全原因）。
            // sol 收敛轮案2（lead 裁决·不豁免）：钉死路径池耗尽同样冠 POOL-006「全部 N 把 key 失败」前缀
            // （池形态且实际尝试 ≥2 且非 TIMEOUT——判据与普通路径逐字对齐），保留钉死要素+脱敏 target。
            const poolWorded = outcome.fromPool && outcome.tried >= 2 && code !== ENTRY_CODES.TIMEOUT;
            const baseReason =
              code === ENTRY_CODES.NETWORK
                ? `条目钉死仅代理：全局代理失败（${gp.target}，失败阶段：${rawCode}）`
                : `条目钉死仅代理：全局代理失败（${gp.target}，${FAILURE_REASON[code](entry)}）`;
            const reason = poolWorded ? `全部 ${outcome.tried} 个 key 失败：${baseReason}` : baseReason;
            // R1（lead 裁决）：失败呈现恒带池明细。
            recordFailure(entry, code, reason, poolOf(outcome));
            pushHop(entry, {
              code,
              reason,
              out: outcome.outboundCount,
              ms: Math.max(0, clock.now() - entryStartAt),
              path: "经全局代理",
              key: hopKeyOf(outcome),
            });
            if (code === ENTRY_CODES.CONTENT_POLICY) break;
            continue;
          }
          // R1（lead 裁决·呈现共用）：钉死路由成功同走三路由共用 finalizer——POOL-006② 用量要素补上（此前钉死成功无注记）。
          const built = finalizeSuccess(entry, outcome, { maxResults, issues });
          pushHop(entry, {
            code: "OK",
            out: outcome.outboundCount,
            ms: Math.max(0, clock.now() - entryStartAt),
            path: "经全局代理",
            key: hopKeyOf(outcome),
          });
          if (built.sources.length > 0) {
            log?.("debug", "search-chain 条目命中", { entryId: entry.id, type: entry.type });
            return built;
          }
          anyExplicitEmpty = true;
          continue;
        }

        // R1/R2（lead 裁决）+ #120 二轮 PX-001/PX-003 + #142 修订注②：armed 四条件——条目开关开
        // （省略/inherit）、总闸未显式关、globalProxy 引用名字段在场、条目路由具备可改道形态（直连态、
        // 自有固定代理或 PAC——#142 推翻一轮「PAC 不置备」）。钉死路径（legacy proxyOnly）永不武装，
        // 与全局改道正交；解析竞速仍在原时点执行。
        const escalationArmed =
          entryRetryOn &&
          pin === PROXY_PINS.INHERIT &&
          escalationEnabled &&
          Boolean(globalProxyRef) &&
          (!hasOwnProxy || ownFixedProxy || ownPacProxy);
        const outcome = await runEntryPool(entry, {
          query,
          maxResults,
          plan,
          budgetMs,
          externalSignal,
          state,
          escalation: escalationArmed
            ? {
                // PX-004 触发码族分路由（#142 修订注②）：直连态 = ENTRY_NETWORK（含无阶段无码未知兜底，
                // 限直连态——自有代理条目的未知兜底 NETWORK 不改道，保守面）；自有固定代理 = ENTRY_PROXY
                // 建连族；PAC = PAC_FETCH/PAC_EVAL/PAC_ROUTE（脚本获取/求值/路由解析，均先于查询提交
                // 供应商）∪ ENTRY_PROXY（PAC 派生代理的建连失败在出口层归 ENTRY_PROXY——0.3.1 验收台架
                // 场景 C 实证，post-connect 相位证据门原样适用）。
                triggerCodes: ownPacProxy
                  ? [CONFIG_CODES.PAC_FETCH_FAILED, CONFIG_CODES.PAC_EVAL_FAILED, CONFIG_CODES.PAC_ROUTE_FAILED, ENTRY_CODES.PROXY]
                  : ownFixedProxy
                    ? [ENTRY_CODES.PROXY]
                    : [ENTRY_CODES.NETWORK],
                source: sourceWord,
                resolveRoute: (rem) => resolveGlobalProxy(globalProxyRef, rem, externalSignal),
              }
            : undefined,
        allowUnsandboxedPac,
        handshakeTimeout,
        });

        if (outcome.kind === "cancelled") {
          // FB-003：宿主取消须终止整链（拒绝），不得再请求。
          throw abortError(externalSignal);
        }
        if (outcome.kind === "timeout") {
          // PX-005（Refs #88，lead 裁决①）：直连失败恰在条目预算耗尽同 tick 落定时（race 胜负无关），
          // 剩余 ≤0 不得发出升级请求：以预算要素文案落定（零升级出站）；升级条件不满足时 v0.2.0 纯 TIMEOUT 呈现原样。
          const remAtTimeout = Math.min(
            budgetMs - (clock.now() - entryStartAt),
            totalBudget - (clock.now() - startAt),
          );
          if (escalationArmed && remAtTimeout <= 0) {
            // sol 收敛轮第四批（lead 硬约束）：escMeta 携「已升级且到期」态时主循环先认它——
            // 纯 timeout 备态映射（「未执行全局代理重试」）不得压掉已发生的改道事实；池明细不丢（R1）。
            if (outcome.esc) {
              const esc = outcome.esc;
              escalationFailed = true;
              recordFailure(
                entry,
                ENTRY_CODES.TIMEOUT,
                `${sourceWord}失败；经全局代理重试（${esc.target}）${esc.timeout ? "在途时条目预算到期" : `仍失败（失败阶段：${esc.code}）后剩余候选条目预算到期`}（已取消）`,
                poolOf(outcome),
                "重试失败",
              );
            } else {
              // R1（lead 裁决）：失败呈现恒带池明细（池形态 attempts.pool 不丢）。
              recordFailure(entry, ENTRY_CODES.NETWORK, `${sourceWord}失败；剩余预算不足，未执行全局代理重试`, poolOf(outcome));
            }
          } else if (outcome.latePhase === "post-connect") {
            // #197（Refs #195/#197）：在途超时计费归属——post-connect 相位证据成立（预算到期收敛后
            // 迟到的已分类标记拒绝回写 outcome.latePhase，见 raceEntry 注；受控时钟下证据先于归因、
            // 真实网络下未收敛=视同无证据=保守不注）→ 原 TIMEOUT 文案逐字 + 计费注记 + 追加布尔键。
            // 零新增公开码；无证据/可证 connect 面文案与事件形状逐字节不变（M4-b 钉）。
            recordFailure(
              entry,
              ENTRY_CODES.TIMEOUT,
              `${FAILURE_REASON[ENTRY_CODES.TIMEOUT](entry, budgetMs)}；${INFLIGHT_TIMEOUT_NOTE}`,
              poolOf(outcome),
              undefined,
              true,
            );
          } else {
            recordFailure(entry, ENTRY_CODES.TIMEOUT, FAILURE_REASON[ENTRY_CODES.TIMEOUT](entry, budgetMs), poolOf(outcome));
          }
          const hasEscOut = Boolean(outcome.escalated || outcome.escAttempted);
          pushAttemptHop(entry, {
            out: outcome.outboundCount,
            ms: Math.max(0, clock.now() - entryStartAt),
            path: hasEscOut ? "经全局代理" : sourceWord,
            key: hopKeyOf(outcome),
          });
          continue; // FB-003：剩余总预算允许时继续下一条
        }
        if (outcome.kind === "error") {
          const code = isEntryPhaseCode(outcome.error?.code) ? outcome.error.code : null;
          if (code === null) {
            // A5/FB-005：程序违约（无条目可降级的码，含 TRANSPORT_RELEASED）原样暴露，不包装、不再发起新上游请求。
            throw outcome.error;
          }
          // POOL-006①：池耗尽文案（「全部 N 把 key 失败」）仅限池形态且实际尝试 ≥2 把；
          // 单 key（含 1 元池、下层兜底单 key）维持 v0.2.0 基准文案，不得出现池字样。
          // sol P1：已分类 TIMEOUT（error.code=ENTRY_TIMEOUT，如预算在途到期上抛）永不池措辞——
          // TIMEOUT 不是轮替码，末次候选超时不代表「全部 key 失败」；race 分支另有判据，此处显式排除。
          const poolWorded = outcome.fromPool && outcome.tried >= 2 && code !== ENTRY_CODES.TIMEOUT;
          const reason = poolWorded
            ? `全部 ${outcome.tried} 个 key 失败：${FAILURE_REASON[code](entry, budgetMs)}`
            : FAILURE_REASON[code](entry, budgetMs);
          // PX-002..PX-008 + R2（lead 裁决·升级不重放）：升级已在池运行器内完成——网络族拒绝处对失败 candidate
          // 经全局代理改道重试一次（升级状态经 outcome.esc 上抛）；此处仅做终态归因。码归因契约不变：
          // 升级仍失败记录码恒 NETWORK（PROXY 相位仅文案面映射）、升级在途预算到期 = TIMEOUT。
          let shouldBreak = false;
          if (outcome.esc) {
            const esc = outcome.esc;
            if (esc.state === "no-budget") {
              // PX-005：剩余 ≤0 零改道出站（含 resolve 前/后两次预算复查的同一文案；来源路径字样=实际路由）。
              recordFailure(entry, ENTRY_CODES.NETWORK, `${sourceWord}失败；剩余预算不足，未执行全局代理重试`, poolOf(outcome));
            } else if (esc.state === "unresolved") {
              // PX-002b（#120 重钉）：引用缺失/空白/不可读/竞速过期——零改道出站，明示「失败后自动经全局代理
              // 重试已开启，但全局代理凭据未配置或不可读，不会执行重试」+可操作指引（#117 无「升级」口径）。
              const escReason =
                esc.kind === "expired"
                  ? `${sourceWord}失败；剩余预算不足，未执行全局代理重试`
                  : `${sourceWord}失败；「失败后自动经全局代理重试」已开启，但全局代理凭据${esc.kind === "unreadable" ? "不可读" : "未配置或不可读"}，不会执行重试（请在设置中重新保存全局代理地址）`;
              recordFailure(entry, ENTRY_CODES.NETWORK, escReason, poolOf(outcome));
            } else if (esc.timeout) {
              // PX-005 验收3：改道在途条目预算到期 → TIMEOUT 归因 +「重试失败」要素（issues 通道），池明细不丢（R1）。
              escalationFailed = true;
              recordFailure(
                entry,
                ENTRY_CODES.TIMEOUT,
                `${sourceWord}失败；经全局代理重试（${esc.target}）在途时条目预算到期（已取消）`,
                poolOf(outcome),
                "重试失败",
              );
            } else if (esc.continued) {
              // sol 收敛轮案1（lead 裁决）+ sol 终局 P1-②（终局归因明裁）：升级失败 code2 ∈ 轮替集 → 池已
              // 续轮并耗尽——终局记录 = **末次候选自身码**（如 QUOTA/BAD_RESPONSE/CONTENT_POLICY）+ 池耗尽
              // 措辞（「全部 N 把 key 失败」前缀，判据同普通路径）+ escMeta 全披露（推进面≠记录面：code2
              // 只作一次性续轮推进判据；升级阶段归因记录恒 NETWORK+escMeta，不在此复述）。
              // sol 终局追加（lead 收紧新裁）：对外可见性补齐——安全 reason 附升级事实（脱敏 target+code2
              // 失败阶段），升级事实对外不再仅存于链级消息/日志通道。
              escalationFailed = true;
              const escPhase = esc.code === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : esc.code;
              const poolWorded = outcome.fromPool && outcome.tried >= 2 && code !== ENTRY_CODES.TIMEOUT;
              const baseReason = FAILURE_REASON[code](entry, budgetMs);
              const poolPart = poolWorded ? `全部 ${outcome.tried} 个 key 失败：${baseReason}` : baseReason;
              // #120 PX-008 双段扩面 + #142：自有代理条目（固定代理与 PAC 形态，hasOwnProxy 面）的续轮
              // 终局记录冠来源路径字样（直连态维持 v0.3.0 形态逐位不变——池前缀+baseReason 为 #88 钉面）；
              // 重试段（脱敏 target+code2）沿 sol 终局追加钉。
              const srcPrefix = hasOwnProxy ? `${sourceWord}失败；` : "";
              recordFailure(
                entry,
                code,
                `${srcPrefix}${poolPart}；经全局代理重试（${esc.target}）仍失败（失败阶段：${escPhase}）`,
                poolOf(outcome),
                "重试失败",
              );
            } else {
              // PX-008（#120 双段扩面）：改道仍失败 → NETWORK 归因 + 来源路径（直连/自有代理）失败事实
              // + 「经全局代理重试仍失败」段（脱敏目标+失败阶段）；池明细不丢（R1）。
              const reportedPhase = esc.code === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : esc.code;
              escalationFailed = true;
              recordFailure(
                entry,
                ENTRY_CODES.NETWORK,
                `${sourceWord}失败；经全局代理重试仍失败（${esc.target}，失败阶段：${reportedPhase}）`,
                poolOf(outcome),
                "重试失败",
              );
            }
            // FB-001/FB-005：终止类不降级——升级腿 code2 或（续轮分支的）末次候选码任一为 CONTENT_POLICY 即断链。
            shouldBreak = esc.code === ENTRY_CODES.CONTENT_POLICY || (esc.continued && code === ENTRY_CODES.CONTENT_POLICY);
          } else {
            // §7（Refs #88 #86）：升级块不命中（条件不满足/升级已终记）才落主失败——池明细随 recordFailure 透传（POOL-006①）。
            // #197（Refs #195/#197）：TIMEOUT 且 post-connect 标记（带内证据：请求已写出后进入响应相位，
            // 如正文读取在途到期）→ 同注记；可证 connect（transport 归因层不标记 ConnectTimeoutError 族）
            // 或无标记=零变化（保守假阴性）。非 TIMEOUT 码零变化。
            const inFlightBill = code === ENTRY_CODES.TIMEOUT && isPostConnectPhase(outcome.error);
            recordFailure(
              entry,
              code,
              inFlightBill ? `${reason}；${INFLIGHT_TIMEOUT_NOTE}` : reason,
              poolOf(outcome),
              undefined,
              inFlightBill || undefined,
            );
            shouldBreak = code === ENTRY_CODES.CONTENT_POLICY; // FB-001/FB-005：终止类，不降级（POOL-004⑦ 零轮替）
          }
          const hasEscOut = Boolean(outcome.escalated || outcome.escAttempted);
          pushAttemptHop(entry, {
            out: outcome.outboundCount,
            ms: Math.max(0, clock.now() - entryStartAt),
            path: hasEscOut ? "经全局代理" : sourceWord,
            key: hopKeyOf(outcome),
          });
          if (shouldBreak) break;
          continue;
        }
        // 成功结果（A5 resolve）：非空有效来源 → 首个返回有效来源的条目结束搜索（FB-001）；
        // 空数组 = 明确无结果 → 总预算内继续下一条（FB-001/FB-004，POOL-004⑤ 空结果停止轮次）。
        if (outcome.esc) {
          // sol 收敛轮（lead 裁决）：escMeta 全路径传递禁静默——升级失败后续轮候选命中时，
          // 「升级失败→续轮命中」事实经脱敏日志承载（成功返回形 FB-004 固定形状不变、不加键）。
          log?.("warn", "search-chain 重试失败后续轮命中", { entryId: entry.id, type: entry.type, target: outcome.esc.target, code: outcome.esc.code });
        }
        // R1（lead 裁决·呈现共用）：普通直连/全局代理升级两路由同走三路由共用 finalizer。
        const built = finalizeSuccess(entry, outcome, {
          maxResults,
          issues,
          escalationTarget: outcome.escalationTarget,
          escalationSource: outcome.escalationSource,
        });
        const hasEscOut = Boolean(outcome.escalated || outcome.escAttempted);
        pushHop(entry, {
          code: "OK",
          out: outcome.outboundCount,
          ms: Math.max(0, clock.now() - entryStartAt),
          path: hasEscOut ? "经全局代理" : sourceWord,
          key: hopKeyOf(outcome),
        });
        if (built.sources.length > 0) {
          log?.("debug", "search-chain 条目命中", { entryId: entry.id, type: entry.type });
          return built;
        }
        // #88 二次整改（lead 明裁·空结果可见性双通道）+ R2：升级路径已实际出网但返回空——
        // attempts 码表是对外契约，不塞自造值（ESCALATED_EMPTY 已撤）。可见性走双通道：
        //   ① 后继成功场景：事实入 issues（buildSuccessResult 读 issues → 成功结果首行带出「升级路径返回空结果」要素）；
        //   ② 仅空终态场景（failed===0&&anyExplicitEmpty，FB-004 固定返回形不得加键）：专用脱敏 warn 日志事件承载（见 terminalResult）。
        if (outcome.escalated) {
          issues.push({
            kind: "escalated-empty",
            name: entry.name,
            issueSummary: `重试路径返回空结果（经全局代理 ${outcome.escalationTarget} 出站未返回来源）`,
          });
          escalatedEmptyFacts.push({ entryId: entry.id, type: entry.type, target: outcome.escalationTarget });
        }
        anyExplicitEmpty = true;
        continue;
      }
      if (state.cancelled) {
        // FB-003：宿主取消发生在条目间隙时同样须以拒绝终止，不得落入终态判定。
        throw abortError(externalSignal);
      }
      if (totalBudget - (clock.now() - startAt) <= 0) stoppedByBudget = true;
      return terminalResult();
    };

    function pushHop(entry, { code, reason, out, ms, path, key }) {
      const hop = {
        entryId: entry.id,
        name: entry.name,
        type: entry.type,
        code,
        ...(code !== "OK" ? { reason } : {}),
        out,
        ms,
        path,
        ...(key ? { key } : {}),
      };
      hops.push(hop);
    }

    function pushAttemptHop(entry, { out, ms, path, key }) {
      const last = attempts[attempts.length - 1];
      pushHop(entry, { code: last.code, reason: last.reason, out, ms, path, key });
    }

    /**
     * #302 PARA-001 池准备：启用条目按拖动序逐条解析凭据（零出站），分类为并行池/尾巴候选与跳过记录素材。
     * 本函数**不写** attempts/hops/issues——池 ≤1 时返回 null 全量直通现行串行流程（串行循环自行记录，
     * 记录与 off 态逐字节同形）；池 ≥2 时由 runParallelSearch 落判定面（FB-001 跳过纪律逐字）。
     * @returns {Promise<{pool: object[], tail: object[], credErrors: object[], noKeys: object[]}|null>}
     */
    async function prepareParallelPool() {
      const pool = []; // { entry, plan } 可用条目（拖动序）；免 key 类型 plan=null（runEntryPool 单候选兜底）
      const credErrors = []; // { entry, ms } 凭据引用读取失败（CFG-002 条目凭据失败，可降级）
      const noKeys = []; // { entry, ms } 缺凭据（SKIPPED_NO_KEY，零出站）
      for (const entry of snapshotEntries) {
        if (entry?.enabled !== true) continue; // 停用条目：不解析凭据、不记录（FB-001/FB-002）
        const envName = KEY_ENV_BY_TYPE[entry.type];
        const credStartAt = clock.now();
        let plan = null;
        let credentialReadError = null;
        if (envName) {
          try {
            plan = await resolvePoolPlan(entry, envName);
          } catch (err) {
            credentialReadError = err;
          }
        }
        const ms = Math.max(0, clock.now() - credStartAt);
        if (credentialReadError) credErrors.push({ entry, ms });
        else if (envName && plan === null) noKeys.push({ entry, ms });
        else pool.push({ entry, plan });
      }
      // PARA-001：池 ≤1（含空池）不建并行层——池 1 直通现行单条目流程、空池走现行 FB-004 终态。
      if (pool.length <= 1) return null;
      let head = pool;
      let tail = [];
      // PARA-001：parallelMaxProviders 截前 N 为池，其余可用条目组成串行 fallback 尾巴。
      if (parallelMaxProviders !== null && pool.length > parallelMaxProviders) {
        head = pool.slice(0, parallelMaxProviders);
        tail = pool.slice(parallelMaxProviders);
      }
      return { pool: head, tail, credErrors, noKeys };
    }

    /**
     * #302 PARA-001/003/005/007 并行主路径（池 ≥2 已定）：
     * 墙钟 = max(timeoutMs, 池内 minBudgetMs 最大值)；池同时发出（runEntryPool 渠道化复用，
     * 适配器/key 轮替/全局代理改道渠道内零重写）；快停双条件；宿主取消 externalSignal 广播全渠道；
     * 合并 = PARA-004 RRF；标注 = PARA-005 冻结串；par = PARA-007。
     * 串行/off 反向锁定面：本函数及其被调函数在串行路径零产生。
     */
    async function runParallelSearch(prepared) {
      const { pool, tail, credErrors, noKeys } = prepared;

      // ① 判定面记录（FB-001 跳过纪律逐字：SKIPPED_NO_KEY / 凭据读取失败——零出站、不入池）。
      for (const rec of credErrors) {
        const reason = "凭据引用读取失败（凭据服务不可用或引用损坏，内容已脱敏）";
        recordFailure(rec.entry, ENTRY_CODES.CREDENTIALS, reason);
        hopByEntry.set(rec.entry.id, { code: ENTRY_CODES.CREDENTIALS, reason, out: 0, ms: rec.ms, path: pathWordOf(rec.entry) });
      }
      for (const rec of noKeys) {
        const envName = KEY_ENV_BY_TYPE[rec.entry.type];
        const reason = `缺少凭据：${envName} 未配置（条目引用、环境变量与 DSH 托管记录均未提供）`;
        attempts.push(attemptOf(rec.entry, SKIPPED_NO_KEY, reason));
        issues.push({ kind: "skip", name: rec.entry.name, envName });
        hopByEntry.set(rec.entry.id, { code: SKIPPED_NO_KEY, reason, out: 0, ms: rec.ms, path: pathWordOf(rec.entry) });
      }

      // ② PARA-003 墙钟：timeoutMs = 整次搜索墙钟上限；对齐式 = max(timeoutMs, 池内 minBudgetMs 最大值)。
      // 抬升时链起点一条 info 事件（要素同 FB-003 #233 修订注②，无查询词无凭据）。
      let poolMinMax = 0;
      for (const m of pool) poolMinMax = Math.max(poolMinMax, entryMinBudget(m.entry));
      const wallMs = Math.max(configuredBudget, poolMinMax);
      parallelWallMs = wallMs;
      if (poolMinMax > configuredBudget) {
        log?.("info", "search-chain 并行墙钟已自动对齐池内条目最小预算最大值", {
          timeoutMs: configuredBudget,
          poolMinBudgetMax: poolMinMax,
          effectiveBudgetMs: wallMs,
        });
      }

      // ③ PARA-007 par 留底面（earlyStop 恒在场；tail 空则省略该键；fusion 恒 rrf）。
      parRecord = {
        mode: parallelMode,
        pool: pool.map((m) => m.entry.id),
        ...(tail.length > 0 ? { tail: tail.map((m) => m.entry.id) } : {}),
        budgetMs: wallMs,
        earlyStop: false,
        fusion: "rrf",
      };

      // ④ 取消检查点（PARA-007：池起点前宿主取消 → 已计划渠道全部承载 PARA_CANCELLED out:0）。
      if (state.cancelled || externalSignal?.aborted) {
        for (const m of pool) {
          hopByEntry.set(m.entry.id, {
            code: PARA_CANCELLED,
            reason: "宿主取消（未出站）",
            out: 0,
            ms: 0,
            path: pathWordOf(m.entry),
          });
        }
        assembleParallelHops();
        throw abortError(externalSignal);
      }

      // ⑤ 池同时发出（PARA-001/003）：每渠道预算 = 发出时剩余墙钟；
      // 宿主取消 externalSignal 广播全渠道（FB-003 取消纪律逐字：冻结出站、迟到不改已收敛终态）。
      const chanAbs = pool.map(() => new AbortController());
      const onHostAbort = () => {
        for (const ac of chanAbs) {
          if (!ac.signal.aborted) ac.abort(externalSignal?.reason);
        }
      };
      if (externalSignal) externalSignal.addEventListener("abort", onHostAbort, { once: true });
      let earlyStopTimer = null;
      const clearEarlyStopTimer = () => {
        if (earlyStopTimer !== null) {
          clock.clearTimeout(earlyStopTimer);
          earlyStopTimer = null;
        }
      };
      try {
        const startedAt = [];
        const channelBudgets = [];
        const channelRouting = [];
        const chanSources = []; // idx → 有效来源（快停条件①累计去重计数面）
        const convergedFlags = pool.map(() => false);
        let converged = 0;

        // PARA-003 快停（#340；双条件同时成立才取消，缺一不得取消）：
        // ①已有渠道返回且累计去重来源数 ≥ parallelMinResults；②已返回（含失败/超时）渠道数 ≥ 2。
        // minBudgetMs 窗口未完的渠道不得被快停取消（墙钟对齐式保证窗口可达）；窗口到期且
        // 无新响应时按各自到期点重新判断。`earlyStop=true` 只是发生过快停的事实，不是锁。
        const evaluateEarlyStop = () => {
          clearEarlyStopTimer();
          if (parallelMinResults === null) return;
          if (converged < 2) return;
          const keys = new Set();
          for (const sources of chanSources) {
            if (!Array.isArray(sources)) continue;
            for (const s of sources) keys.add(dedupSourceKey(s.url));
          }
          if (keys.size < parallelMinResults) return;
          const now = clock.now();
          let abortedAny = false;
          let nextDueAt = null;
          for (let i = 0; i < pool.length; i++) {
            if (convergedFlags[i] || chanAbs[i].signal.aborted) continue;
            const minW = entryMinBudget(pool[i].entry);
            const expiryAt = startedAt[i] + minW;
            if (minW > 0 && now < expiryAt) {
              // 保底等待窗口保护：记下最早到期点，取消其余已到期渠道后继续逐到期重判。
              if (nextDueAt === null || expiryAt < nextDueAt) nextDueAt = expiryAt;
              continue;
            }
            chanAbs[i].abort(new Error("并行快停：parallelMinResults 已达"));
            abortedAny = true;
          }
          if (abortedAny) parRecord.earlyStop = true;
          if (nextDueAt !== null) {
            earlyStopTimer = clock.setTimeout(() => {
              earlyStopTimer = null;
              evaluateEarlyStop();
            }, nextDueAt - now);
          }
        };

        const runChannel = async (m, i) => {
          const entryStartAt = clock.now();
          startedAt[i] = entryStartAt;
          // PARA-003：每渠道预算 = 发出时剩余墙钟（池起点同发 → 同 tick 同值）。
          const budgetMs = Math.max(0, wallMs - (entryStartAt - startAt));
          channelBudgets[i] = budgetMs;
          // 渠道内行为不变（PARA-003）：key 池轮替与全局代理改道在渠道内原样生效——
          // 路由/武装判定镜像串行主循环（#120/#142 PX 面），runEntryPool 渠道化复用。
          const routing = channelRoutingOf(m.entry);
          channelRouting[i] = routing;
          let outcome;
          try {
            outcome = await runPinnedAware(m.entry, {
              plan: m.plan,
              budgetMs,
              signal: chanAbs[i].signal, // 渠道级合成信号：宿主广播 + 快停 abort
              routing,
              entryStartAt,
            });
          } catch (err) {
            // A5/FB-005 程序违约（无条目可降级码）：捕获后随池收敛原样上抛（不再新出站）。
            return { kind: "program-error", error: err };
          }
          convergedFlags[i] = true;
          converged += 1;
          if (outcome.kind === "success") {
            chanSources[i] = validSourcesOf(outcome.value);
          } else if (outcome.kind === "cancelled") {
            // PARA-005/007：取消渠道承载 PARA_CANCELLED（out/ms 如实；未出站 out:0）——
            // 非失败分类，不入 attempts、不计 failed。
            const hostCancelled = state.cancelled || Boolean(externalSignal?.aborted);
            hopByEntry.set(m.entry.id, {
              code: PARA_CANCELLED,
              reason: hostCancelled ? "宿主取消" : "快停取消（parallelMinResults 已达）",
              out: outcome.outboundCount ?? 0,
              ms: Math.max(0, clock.now() - entryStartAt),
              path: routing.sourceWord,
            });
          }
          evaluateEarlyStop();
          return outcome;
        };

        const outcomes = await Promise.all(pool.map((m, i) => runChannel(m, i)));
        const violation = outcomes.find((o) => o.kind === "program-error");
        if (violation) {
          // FB-005：程序违约原样暴露，不包装、不再发起新上游请求。
          assembleParallelHops();
          throw violation.error;
        }
        // ⑥ 宿主取消优先（FB-003）：取消渠道已在收敛面承载 PARA_CANCELLED 跳，
        // 自然收敛渠道保留事实跳；终态 CANCELLED 现行形不变。
        if (state.cancelled || externalSignal?.aborted) {
          assembleParallelHops();
          throw abortError(externalSignal);
        }

        // ⑦ 逐渠道归因（拖动序；PARA_CANCELLED 不入 failed/attempts）。
        const withSources = [];
        let failedCount = 0;
        let cancelledCount = 0;
        for (let i = 0; i < pool.length; i++) {
          const o = outcomes[i];
          const m = pool[i];
          const routing = channelRouting[i];
          if (o.kind === "success") {
            const hasEscOut = Boolean(o.escalated || o.escAttempted);
            hopByEntry.set(m.entry.id, {
              code: "OK",
              out: o.outboundCount,
              ms: Math.max(0, clock.now() - startedAt[i]),
              // #302 记录面：钉死腿经全局代理事实（runPinnedAware 随 outcome 上抛）——path 词源同串行钉死成功支。
              path: hasEscOut || o.pinnedViaGlobal ? "经全局代理" : routing.sourceWord,
              ...(hopKeyOf(o) ? { key: hopKeyOf(o) } : {}),
            });
            const valid = chanSources[i] ?? [];
            if (valid.length > 0) {
              withSources.push({ entry: m.entry, rank: i + 1, value: o.value, sources: valid, outcome: o });
            } else {
              anyExplicitEmpty = true;
              // #88 二次整改 + R2（并行面）：升级出网但空结果——issues/escalatedEmptyFacts 双通道沿用。
              if (o.escalated) {
                issues.push({
                  kind: "escalated-empty",
                  name: m.entry.name,
                  issueSummary: `重试路径返回空结果（经全局代理 ${o.escalationTarget} 出站未返回来源）`,
                });
                escalatedEmptyFacts.push({ entryId: m.entry.id, type: m.entry.type, target: o.escalationTarget });
              }
            }
            continue;
          }
          if (o.kind === "cancelled") {
            cancelledCount += 1; // PARA_CANCELLED：非失败（PARA-005），跳已在收敛面承载。
            continue;
          }
          if (o.kind === "pinned-unavailable") {
            // PX-006（并行面）：钉死仅代理零出站边缘——判定文案与串行钉死路径同形。
            recordFailure(m.entry, ENTRY_CODES.NETWORK, o.reason, undefined);
            hopByEntry.set(m.entry.id, {
              code: ENTRY_CODES.NETWORK,
              reason: o.reason,
              out: 0,
              ms: Math.max(0, clock.now() - startedAt[i]),
              path: "经全局代理",
            });
            failedCount += 1;
            continue;
          }
          renderChannelFailure(m.entry, o, {
            budgetMs: channelBudgets[i],
            entryStartAt: startedAt[i],
            sourceWord: routing.sourceWord,
            hasOwnProxy: routing.hasOwnProxy,
            escalationArmed: routing.escalationArmed,
          });
          failedCount += 1;
        }

        // ⑧ 成功终态（PARA-005 部分成功默认）：任一渠道有有效来源即成功。
        if (withSources.length > 0) {
          log?.("debug", "search-chain 并行命中", { poolSize: pool.length, returned: withSources.length });
          const built = buildParallelSuccess(withSources, pool, failedCount, cancelledCount, { maxResults });
          assembleParallelHops();
          return built;
        }

        // ⑨ 尾巴段（PARA-001）：仅池全部失败/明确空——FB-003 现行分配式，
        // 剩余预算取剩余墙钟、r/R 仅按尾巴自身剩余条目计算，minBudgetMs 保底语义不变。
        if (tail.length > 0) {
          const tailResult = await runTail(tail, { failedCount, cancelledCount, wallMs, poolLength: pool.length });
          if (tailResult.kind === "success") {
            assembleParallelHops();
            return tailResult.built;
          }
          if (tailResult.kind === "cancelled") {
            assembleParallelHops();
            throw tailResult.error;
          }
          // 尾巴全败/全空 → 落终态判定（FB-004 零改动；并行面不设 stoppedByBudget——
          // 墙钟耗尽的在途渠道已按 ENTRY_TIMEOUT 真实归因，para-budget 墙钟耗尽显面钉）。
        }
        assembleParallelHops();
        return terminalResult();
      } finally {
        clearEarlyStopTimer();
        if (externalSignal) externalSignal.removeEventListener("abort", onHostAbort);
      }
    }

    /**
     * PARA-001 尾巴段执行器：池全败/全空后按拖动序串行尝试（首个有结果即停）。
     * FB-003 现行分配式（r/R 仅按尾巴自身、剩余预算取剩余墙钟）；未尝试的尾巴条目不产生跳、
     * 不计失败；宿主取消/超时/取消纪律逐字同串行（取消条目不记跳）。
     */
    async function runTail(tailEntries, poolFacts) {
      let remaining = poolFacts.wallMs - (clock.now() - startAt);
      for (let i = 0; i < tailEntries.length; i++) {
        if (state.cancelled || externalSignal?.aborted) {
          return { kind: "cancelled", error: abortError(externalSignal) };
        }
        if (remaining <= 0) break; // FB-003：无可用时间不得发出请求。
        const m = tailEntries[i];
        const entry = m.entry;
        // FB-003 分配式（尾巴面）：r/R 仅按尾巴自身剩余条目计算。
        let r = 0;
        let reserve = 0;
        for (let j = i; j < tailEntries.length; j++) {
          r += 1;
          reserve += entryMinBudget(tailEntries[j].entry);
        }
        const minBudgetMs = entryMinBudget(entry);
        const budgetMs = minBudgetMs + Math.floor(Math.max(0, remaining - reserve) / r);
        if (budgetMs <= 0) continue; // FB-003：无可用时间不得发出请求（不计入 attempts）。
        const routing = channelRoutingOf(entry);
        const entryStartAt = clock.now();
        const outcome = await runPinnedAware(entry, {
          plan: m.plan,
          budgetMs,
          signal: externalSignal, // 尾巴段 = 宿主信号直接（无快停面）
          routing,
          entryStartAt,
        });
        remaining = poolFacts.wallMs - (clock.now() - startAt);
        if (outcome.kind === "cancelled") {
          // FB-003：宿主取消须终止整链（拒绝），不得再请求；取消的尾巴条目不记跳（串行纪律逐字）。
          return { kind: "cancelled", error: abortError(externalSignal) };
        }
        if (outcome.kind === "pinned-unavailable") {
          recordFailure(entry, ENTRY_CODES.NETWORK, outcome.reason, undefined);
          hopByEntry.set(entry.id, {
            code: ENTRY_CODES.NETWORK,
            reason: outcome.reason,
            out: 0,
            ms: Math.max(0, clock.now() - entryStartAt),
            path: "经全局代理",
          });
          continue;
        }
        if (outcome.kind === "timeout" || outcome.kind === "error") {
          renderChannelFailure(entry, outcome, {
            budgetMs,
            entryStartAt,
            sourceWord: routing.sourceWord,
            hasOwnProxy: routing.hasOwnProxy,
            escalationArmed: routing.escalationArmed,
          });
          continue; // FB-003：剩余墙钟允许时继续下一条（耗尽在循环头停发）。
        }
        // 成功：有效来源 → 首个有结果即停（FB-001）；空结果 → 继续（FB-004）。
        const hasEscOut = Boolean(outcome.escalated || outcome.escAttempted);
        hopByEntry.set(entry.id, {
          code: "OK",
          out: outcome.outboundCount,
          ms: Math.max(0, clock.now() - entryStartAt),
          // #302 记录面：钉死腿经全局代理事实（同池面成功跳——尾巴段与池面共用 runPinnedAware）。
          path: hasEscOut || outcome.pinnedViaGlobal ? "经全局代理" : routing.sourceWord,
          ...(hopKeyOf(outcome) ? { key: hopKeyOf(outcome) } : {}),
        });
        const valid = validSourcesOf(outcome.value);
        if (valid.length > 0) {
          const built = finalizeSuccess(entry, outcome, {
            maxResults,
            issues: [],
            escalationTarget: outcome.escalationTarget,
            escalationSource: outcome.escalationSource,
          });
          // PARA-005 标注面（尾巴命中）：M = 实际发出渠道数（池 + 尾巴已发出段）；
          // 池有失败/取消才冠标注行（无异常不冠行）。
          if (poolFacts.failedCount > 0 || poolFacts.cancelledCount > 0) {
            const dispatched = poolFacts.poolLength + (i + 1);
            let line = `并行搜索：1/${dispatched} 个渠道返回结果`;
            if (poolFacts.failedCount > 0) line += `，${poolFacts.failedCount} 个渠道失败`;
            if (poolFacts.cancelledCount > 0) line += `，${poolFacts.cancelledCount} 个渠道已取消`;
            built.content = built.content !== undefined ? `${line}\n${built.content}` : line;
          }
          return { kind: "success", built };
        }
        anyExplicitEmpty = true;
        continue;
      }
      return { kind: "terminal" };
    }

    /** #302 并行面：条目来源路径字样（串行主循环同口径：自有代理/直连）。 */
    function pathWordOf(entry) {
      const hasOwnProxy =
        typeof entry.proxy === "string" ? entry.proxy.trim() !== "" : Boolean(entry.proxy && typeof entry.proxy === "object");
      return hasOwnProxy ? "自有代理" : "直连";
    }

    /**
     * #302 并行面：条目路由判定（串行主循环 #120/#142 PX 面镜像——串行热路径零改动，
     * 并行渠道/尾巴段共用；判据逐字同串行：自有代理双形态、pin 状态、武装四条件）。
     */
    function channelRoutingOf(entry) {
      const hasOwnProxy =
        typeof entry.proxy === "string" ? entry.proxy.trim() !== "" : Boolean(entry.proxy && typeof entry.proxy === "object");
      const ownFixedProxy = typeof entry.proxy === "string" && entry.proxy.trim() !== "";
      const ownPacProxy = Boolean(
        entry.proxy && typeof entry.proxy === "object" && typeof entry.proxy.pac === "string" && entry.proxy.pac.trim() !== "",
      );
      const entryRetryOn = entry.proxyPin !== PROXY_PINS.DIRECT_ONLY && entry.proxyPin !== PROXY_PINS.PROXY_ONLY;
      const sourceWord = hasOwnProxy ? "自有代理" : "直连";
      const pin =
        !hasOwnProxy && (entry.proxyPin === PROXY_PINS.DIRECT_ONLY || entry.proxyPin === PROXY_PINS.PROXY_ONLY)
          ? entry.proxyPin
          : PROXY_PINS.INHERIT;
      const escalationArmed =
        entryRetryOn &&
        pin === PROXY_PINS.INHERIT &&
        escalationEnabled &&
        Boolean(globalProxyRef) &&
        (!hasOwnProxy || ownFixedProxy || ownPacProxy);
      return { hasOwnProxy, ownFixedProxy, ownPacProxy, sourceWord, pin, escalationArmed };
    }

    /**
     * #302 并行面渠道执行器：proxyOnly 钉死条目先经全局代理解析（PX-006 绝不直连），
     * 普通/钉死两路均走 runEntryPool 渠道化执行（key 轮替/改道渠道内零重写）。
     * @returns runEntryPool 原生形 outcome，或 { kind: "pinned-unavailable", reason }（钉死路径零出站边缘）。
     */
    async function runPinnedAware(entry, { plan, budgetMs, signal, routing, entryStartAt }) {
      const escalation = routing.escalationArmed
        ? {
            // PX-004 触发码族分路由（镜像串行主循环，#142 修订注②）。
            triggerCodes: routing.ownPacProxy
              ? [CONFIG_CODES.PAC_FETCH_FAILED, CONFIG_CODES.PAC_EVAL_FAILED, CONFIG_CODES.PAC_ROUTE_FAILED, ENTRY_CODES.PROXY]
              : routing.ownFixedProxy
                ? [ENTRY_CODES.PROXY]
                : [ENTRY_CODES.NETWORK],
            source: routing.sourceWord,
            resolveRoute: (rem) => resolveGlobalProxy(globalProxyRef, rem, signal),
          }
        : undefined;
      if (routing.pin !== PROXY_PINS.PROXY_ONLY) {
        return runEntryPool(entry, {
          query,
          maxResults,
          plan,
          budgetMs,
          externalSignal: signal,
          state,
          escalation,
          allowUnsandboxedPac,
          handshakeTimeout,
        });
      }
      // PX-006（并行面）：钉死仅代理——仅经 globalProxy 解析出的代理出站，绝不直连；判定文案同串行钉死路径。
      const gpBudget = Math.min(budgetMs - (clock.now() - entryStartAt), parallelWallMs - (clock.now() - startAt));
      const gp = await resolveGlobalProxy(globalProxyRef, gpBudget, signal);
      // #302：尾巴段宿主信号可缺席（runTail 直传 externalSignal）——signal 面与 externalSignal 同可选守卫。
      if (state.cancelled || externalSignal?.aborted || signal?.aborted) {
        return { kind: "cancelled", outboundCount: 0 }; // 宿主/快停取消：取消面承载 PARA_CANCELLED（未出站 out:0）。
      }
      if (!gp.ok) {
        return { kind: "pinned-unavailable", reason: "条目钉死仅代理：全局代理不可用（未配置、不可读或地址无效），未直连出站" };
      }
      const pinBudget = Math.min(budgetMs - (clock.now() - entryStartAt), parallelWallMs - (clock.now() - startAt));
      if (pinBudget <= 0) {
        return { kind: "pinned-unavailable", reason: "条目钉死仅代理：剩余预算不足，未执行全局代理出站" };
      }
      const outcome = await runEntryPool(entry, {
        query,
        maxResults,
        plan,
        budgetMs: pinBudget,
        externalSignal: signal,
        state,
        routeOpts: { kind: gp.kind, proxyUrl: gp.url, viaGlobal: true },
        allowUnsandboxedPac,
        handshakeTimeout,
      });
      // #302 记录面镜像（串行钉死路径 pushHop 面）：钉死腿经全局代理出站事实随 outcome 上抛——
      // 收敛面（池/尾巴成功跳、失败归因）复用既有「经全局代理」词源，不新造词（PARA-007/SRH-001）。
      // cancelled 面不附（PARA-005 非失败分类，收敛面另行承载）。
      if (outcome && outcome.kind !== "cancelled") outcome.pinnedViaGlobal = { target: gp.target };
      return outcome;
    }

    /**
     * #302 渠道失败归因（并行池面与尾巴段共用同源）：镜像串行主循环判定表——
     * 原码面（ENTRY_* 与 CONFIG_* 不压平）、池耗尽文案（POOL-006①）、PX 升级状态面（#120/#142）、
     * #197 在途超时计费归属。reason 确定性与串行同源（FAILURE_REASON 家族）；
     * PARA_CANCELLED 不经本函数（非失败分类，PARA-005）。
     */
    function renderChannelFailure(entry, outcome, { budgetMs, entryStartAt, sourceWord, hasOwnProxy, escalationArmed }) {
      // #302 记录面镜像（串行钉死路径失败支逐字）：钉死腿上游失败——归因文案恒
      // 「条目钉死仅代理：全局代理失败（脱敏 target，…）」族＋path「经全局代理」；
      // 非钉死腿走下方通用判定表。钉死事实 pinnedViaGlobal 由 runPinnedAware 随 outcome 上抛。
      const pinned = outcome.pinnedViaGlobal;
      if (pinned) {
        if (outcome.kind === "timeout") {
          // 串行钉死 timeout 支同文（在途超时已取消要素；码恒 TIMEOUT）。
          const reason = `条目钉死仅代理：全局代理失败（${pinned.target}，在途超时已取消）`;
          recordFailure(entry, ENTRY_CODES.TIMEOUT, reason, poolOf(outcome));
          hopByEntry.set(entry.id, {
            code: ENTRY_CODES.TIMEOUT,
            reason,
            out: outcome.outboundCount ?? 0,
            ms: Math.max(0, clock.now() - entryStartAt),
            path: "经全局代理",
            ...(hopKeyOf(outcome) ? { key: hopKeyOf(outcome) } : {}),
          });
          return;
        }
        // kind === "error"：码映射/池耗尽判据/文案逐字同串行钉死失败支（含 A5/FB-005 程序违约原样上抛）。
        const rawCode = isEntryPhaseCode(outcome.error?.code) ? outcome.error.code : null;
        if (rawCode === null) throw outcome.error;
        const code = rawCode === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : rawCode;
        const poolWorded = outcome.fromPool && outcome.tried >= 2 && code !== ENTRY_CODES.TIMEOUT;
        const baseReason =
          code === ENTRY_CODES.NETWORK
            ? `条目钉死仅代理：全局代理失败（${pinned.target}，失败阶段：${rawCode}）`
            : `条目钉死仅代理：全局代理失败（${pinned.target}，${FAILURE_REASON[code](entry)}）`;
        const reason = poolWorded ? `全部 ${outcome.tried} 个 key 失败：${baseReason}` : baseReason;
        recordFailure(entry, code, reason, poolOf(outcome));
        hopByEntry.set(entry.id, {
          code,
          reason,
          out: outcome.outboundCount ?? 0,
          ms: Math.max(0, clock.now() - entryStartAt),
          path: "经全局代理",
          ...(hopKeyOf(outcome) ? { key: hopKeyOf(outcome) } : {}),
        });
        return;
      }
      let code;
      let reason;
      let issueSummary;
      let billing;
      if (outcome.kind === "timeout") {
        const remAtTimeout = Math.min(budgetMs - (clock.now() - entryStartAt), parallelWallMs - (clock.now() - startAt));
        if (escalationArmed && remAtTimeout <= 0) {
          // PX-005：剩余 ≤0 零改道出站（并行面：墙钟耗尽可能未执行升级请求，文案同串行）。
          if (outcome.esc) {
            const esc = outcome.esc;
            escalationFailed = true;
            code = ENTRY_CODES.TIMEOUT;
            reason = `${sourceWord}失败；经全局代理重试（${esc.target}）${
              esc.timeout ? "在途时条目预算到期" : `仍失败（失败阶段：${esc.code}）后剩余候选条目预算到期`
            }（已取消）`;
            issueSummary = "重试失败";
          } else {
            code = ENTRY_CODES.NETWORK;
            reason = `${sourceWord}失败；剩余预算不足，未执行全局代理重试`;
          }
        } else if (outcome.latePhase === "post-connect") {
          // #197：post-connect 相位证据成立 → 计费归属注记（保守面同串行）。
          code = ENTRY_CODES.TIMEOUT;
          reason = `${FAILURE_REASON[ENTRY_CODES.TIMEOUT](entry, budgetMs)}；${INFLIGHT_TIMEOUT_NOTE}`;
          billing = true;
        } else {
          code = ENTRY_CODES.TIMEOUT;
          reason = FAILURE_REASON[ENTRY_CODES.TIMEOUT](entry, budgetMs);
        }
      } else {
        const rawCode = outcome.error?.code; // 调用方已判 isEntryPhaseCode（程序违约不经本函数）
        const poolWorded = outcome.fromPool && outcome.tried >= 2 && rawCode !== ENTRY_CODES.TIMEOUT;
        const baseReason = FAILURE_REASON[rawCode](entry, budgetMs);
        const esc = outcome.esc;
        if (esc) {
          if (esc.state === "no-budget") {
            code = ENTRY_CODES.NETWORK;
            reason = `${sourceWord}失败；剩余预算不足，未执行全局代理重试`;
          } else if (esc.state === "unresolved") {
            // PX-002b：零改道出站 + 可操作指引（文案同串行）。
            code = ENTRY_CODES.NETWORK;
            reason =
              esc.kind === "expired"
                ? `${sourceWord}失败；剩余预算不足，未执行全局代理重试`
                : `${sourceWord}失败；「失败后自动经全局代理重试」已开启，但全局代理凭据${
                    esc.kind === "unreadable" ? "不可读" : "未配置或不可读"
                  }，不会执行重试（请在设置中重新保存全局代理地址）`;
          } else if (esc.timeout) {
            escalationFailed = true;
            code = ENTRY_CODES.TIMEOUT;
            reason = `${sourceWord}失败；经全局代理重试（${esc.target}）在途时条目预算到期（已取消）`;
            issueSummary = "重试失败";
          } else if (esc.continued) {
            escalationFailed = true;
            const escPhase = esc.code === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : esc.code;
            const poolPart = poolWorded ? `全部 ${outcome.tried} 个 key 失败：${baseReason}` : baseReason;
            const srcPrefix = hasOwnProxy ? `${sourceWord}失败；` : "";
            code = rawCode;
            reason = `${srcPrefix}${poolPart}；经全局代理重试（${esc.target}）仍失败（失败阶段：${escPhase}）`;
            issueSummary = "重试失败";
          } else {
            // PX-008：改道仍失败 → NETWORK 归因 + 改道事实段（文案同串行）。
            escalationFailed = true;
            const reportedPhase = esc.code === ENTRY_CODES.PROXY ? ENTRY_CODES.NETWORK : esc.code;
            code = ENTRY_CODES.NETWORK;
            reason = `${sourceWord}失败；经全局代理重试仍失败（${esc.target}，失败阶段：${reportedPhase}）`;
            issueSummary = "重试失败";
          }
        } else {
          const inFlightBill = rawCode === ENTRY_CODES.TIMEOUT && isPostConnectPhase(outcome.error);
          code = rawCode;
          reason = poolWorded ? `全部 ${outcome.tried} 个 key 失败：${baseReason}` : baseReason;
          if (inFlightBill) {
            reason = `${reason}；${INFLIGHT_TIMEOUT_NOTE}`;
            billing = true;
          }
        }
      }
      recordFailure(entry, code, reason, poolOf(outcome), issueSummary, billing);
      const hasEscOut = Boolean(outcome.escalated || outcome.escAttempted);
      hopByEntry.set(entry.id, {
        code,
        reason,
        out: outcome.outboundCount ?? 0,
        ms: Math.max(0, clock.now() - entryStartAt),
        path: hasEscOut ? "经全局代理" : sourceWord,
        ...(hopKeyOf(outcome) ? { key: hopKeyOf(outcome) } : {}),
      });
    }

    /**
     * #302 PARA-007：hops 按拖动序装配（快照拖动序全行走——跳过/池渠道/尾巴一跳齐）。
     * 并发完成时序不进入记录（确定性纪律）；尾巴未启用/程序违约渠道无跳。
     * 幂等重建：各收敛点（成功返回/终态拒绝/取消拒绝）前装配一次。
     */
    function assembleParallelHops() {
      hops.length = 0;
      for (const entry of snapshotEntries) {
        if (entry?.enabled !== true) continue; // 停用：零记录（FB-001）。
        const hop = hopByEntry.get(entry.id);
        if (!hop) continue; // 尾巴未启用/程序违约渠道：不产生跳。
        hops.push({
          entryId: entry.id,
          name: entry.name,
          type: entry.type,
          code: hop.code,
          ...(hop.code !== "OK" ? { reason: hop.reason } : {}),
          out: hop.out,
          ms: hop.ms,
          path: hop.path,
          ...(hop.key ? { key: { index: hop.key.index, size: hop.key.size } } : {}),
        });
      }
    }

    /**
     * #302 PARA-004/005 并行成功终态：合并（RRF，rank=池内拖动序）→ 合并后截断（FB-002 统一面）；
     * content = PARA-005 标注行（有失败/取消时）＋池内拖动序最前有正文渠道正文
     * （渠道归属行 POOL key 位次由其自身现行文本承载，FB-002 #302 修订注）。
     */
    function buildParallelSuccess(withSources, pool, failedCount, cancelledCount, { maxResults }) {
      const merged = mergeChannelResults(
        withSources.map((ch) => ({ entryId: ch.entry.id, rank: ch.rank, sources: ch.sources })),
      );
      let outSources = merged.sources;
      let truncated = false;
      if (maxResults !== null && outSources.length > maxResults) {
        outSources = outSources.slice(0, maxResults);
        truncated = true;
      }
      // PARA-004：content 只取池内拖动序最靠前有正文渠道的正文（纯来源适配器不造正文；
      // 空结果渠道的正文随串行「明确无结果」纪律一并丢弃——串行同口径）。
      let bodyContent;
      for (const ch of withSources) {
        if (SOURCES_ONLY_TYPES.has(ch.entry.type)) continue;
        const c = ch.value?.content;
        if (typeof c !== "string" || c === "") continue;
        bodyContent = c;
        if (ch.outcome?.fromPool && ch.outcome?.switched && ch.outcome?.poolSize > 1) {
          // 渠道归属行（POOL-006②）：正文渠道自身现行文本承载（finalizeSuccess 同式）。
          bodyContent = `已使用第 ${ch.outcome.usedIndex}/${ch.outcome.poolSize} 个 key\n${bodyContent}`;
        }
        break;
      }
      // PARA-005 标注行：无异常不冠行；条件段顺序固定（失败在前、取消在后）。冻结串见 PARA-005。
      let content;
      if (failedCount > 0 || cancelledCount > 0) {
        let line = `并行搜索：${withSources.length}/${pool.length} 个渠道返回结果`;
        if (failedCount > 0) line += `，${failedCount} 个渠道失败`;
        if (cancelledCount > 0) line += `，${cancelledCount} 个渠道已取消`;
        content = bodyContent !== undefined ? `${line}\n${bodyContent}` : line;
      } else {
        content = bodyContent;
      }
      const result = { sources: outSources, truncated };
      if (content !== undefined) result.content = content;
      return result;
    }

    // §7 合同合并（Refs #88 #86）：第 4 参 pool = #86 池明细（attemptOf 透传）；第 5 参 issueSummary = #88 升级失败要素（issues 通道）。
    // #197（Refs #195/#197）：第 6 参 billing = 在途超时计费归属注记——attempts 追加 billingNote 布尔键
    // （既有消费面对追加键容忍）+ warn 事件带注记文本；reason 本体由调用方拼接注记。
    function recordFailure(entry, code, reason, pool, issueSummary, billing) {
      const attempt = attemptOf(entry, code, reason, pool);
      if (billing === true) attempt.billingNote = true;
      attempts.push(attempt);
      issues.push(issueSummary ? { kind: "fail", name: entry.name, code, issueSummary } : { kind: "fail", name: entry.name, code });
      failed += 1;
      log?.(
        "warn",
        "search-chain 条目失败",
        billing === true
          ? { entryId: entry.id, type: entry.type, code, billingNote: INFLIGHT_TIMEOUT_NOTE }
          : { entryId: entry.id, type: entry.type, code },
      );
    }

    // FB-004 终态判定（成功/取消已在 run 内收敛）。
    function terminalResult() {
      const enabledCount = snapshotEntries.filter((e) => e?.enabled === true).length;
      if (enabledCount === 0) {
        // 空列表或全停用：未配置可用工具（attempts 必为空）。
        return Promise.reject(
          new WebError(CHAIN_CODES.NOT_CONFIGURED, "未配置可用搜索工具：列表为空或全部条目已停用", []),
        );
      }
      if (failed === 0) {
        if (anyExplicitEmpty) {
          // FB-004：已尝试条目中至少一条明确无结果且没有失败 → 空成功终态（跳过不是失败）。
          // #88 二次整改（lead 明裁）：仅空终态返回形锁死（不加键）；升级空结果事实由专用脱敏
          // warn 日志事件承载（entryId+脱敏 target+要素文本；对齐 #86 条目内重试归因模型的日志可见性先例）。
          for (const f of escalatedEmptyFacts) {
            log?.("warn", "search-chain 全局代理重试空结果", {
              entryId: f.entryId,
              type: f.type,
              target: f.target,
              note: "重试路径返回空结果",
            });
          }
          return { sources: [], truncated: false };
        }
        if (attempts.length > 0) {
          // 全部启用条目均因缺必要凭据跳过（没有任何条目被尝试）：说明缺失项（凭据名）。
          const missingNames = [
            ...new Set(
              attempts.map((a) => a.reason.match(/缺少凭据：(\S+)/)?.[1]).filter(Boolean),
            ),
          ];
          return Promise.reject(
            new WebError(
              CHAIN_CODES.ALL_KEYS_MISSING,
              `全部启用条目因缺少必要凭据被跳过：${missingNames.join("、")}`,
              attempts,
            ),
          );
        }
        // 规格沉默项：启用条目全部「预算为 0 未出站」（无尝试、无失败、无空结果）时
        // 同样收敛为空成功终态——无失败可言，FB-004 无其他适用终态。
        return { sources: [], truncated: false };
      }
      if (attempts.some((a) => a.code === ENTRY_CODES.CONTENT_POLICY)) {
        const culprit = attempts.find((a) => a.code === ENTRY_CODES.CONTENT_POLICY);
        return Promise.reject(
          new WebError(
            CHAIN_CODES.CONTENT_POLICY,
            `上游内容策略明确拒绝（条目「${culprit.entryName}」），整次搜索已终止`,
            attempts,
          ),
        );
      }
      // #88 第三批①：升级实际出站且失败终态带「升级失败」要素（仅呈现面）；OFF 态 escalationFailed 恒 false，逐字 legacy。
      const escNote = escalationFailed ? "，含经全局代理重试仍失败条目" : "";
      if (stoppedByBudget) {
        return Promise.reject(
          new WebError(
            CHAIN_CODES.BUDGET_EXHAUSTED,
            `总预算 ${totalBudget}ms 已耗尽且未获得有效来源${escNote}（见 details.attempts 的逐条原因）`,
            attempts,
          ),
        );
      }
      return Promise.reject(
        new WebError(
          CHAIN_CODES.UPSTREAM_FAILURES,
          `整次搜索未获得有效来源：尝试过的条目均失败或被跳过${escNote}（见 details.attempts 的逐条原因）`,
          attempts,
        ),
      );
    }

    /**
     * 实际尝试一个条目（A6：transport.open → 适配器 ctx.fetch → close）。
     * #86 POOL-004 池轮替：候选集内按池序逐 key 尝试——每把 key 至多一次提交；每把 key 独立
     * open→search→close 生命周期；条目预算为全部 key 共享（分母不因池 >1 改变，POOL-005），
     * 逐次 race = min(名义预算, 本次尝试开始时剩余)；触发集外（POOL_ROTATION_CODES）不轮替；
     * 单 key / 单引用 / 下层兜底 = 单候选，行为与 v0.2.0 逐位一致。
      * @returns {Promise<{kind:"success", value, switched, usedIndex, fromPool, poolSize}
      *                  |{kind:"error", error, tried, fromPool, poolSize, triedList}
      *                  |{kind:"timeout", tried, fromPool, poolSize, triedList}
      *                  |{kind:"cancelled", outboundCount}>}
      *   #302 WP-B：cancelled 附 outboundCount（加性字段——串行消费面只判 kind 即抛 abortError，零行为变化；
      *   并行快停/宿主取消渠道的 hop `out` 事实承载需要，PARA-007）。
      */
    async function runEntryPool(entry, { query, maxResults, plan, budgetMs, externalSignal, state, routeOpts, escalation, allowUnsandboxedPac, handshakeTimeout }) {
      // §7（Refs #88 #86）：routeOpts 与 key 轮替正交——钉死 PROXY_ONLY 路由下每把 key 复用同一全局代理路由出站（缺省 undefined = 直连）。
      // sol 第三轮 R2（lead 裁决·升级不重放）：escalation = { resolveRoute(remainingMs) }——候选直连被网络族拒绝时，
      // 从失败 candidate 处经全局代理对该 candidate 改道重试**一次**（已用 key 状态保留，A 已拒永不二提）；
      // 升级失败 → 剩余候选继续原直连语义（轮替判定按原码）；升级成功 → 条目完成。每条目至多一次升级、
      // 每把 key 直连恰好一次（POOL-004/005 至多一次），总提交 ≤ 池规模 + 升级重试数。
      const backend = backends.get?.(entry.type);
      if (!backend || typeof backend.search !== "function") {
        // 目录与后端不一致属内部程序违约：无 code，原样暴露（FB-005）。
        throw new TypeError(`[search-chain] 条目 ${entry.id}（${entry.type}）没有可用的后端适配器（程序违约）`);
      }
      const candidates = Array.isArray(plan?.candidates) && plan.candidates.length > 0
        ? plan.candidates
        : [{ ref: null, key: null, index: 0 }];
      const fromPool = Boolean(plan?.fromPool);
      const poolSize = Number.isInteger(plan?.poolSize) ? plan.poolSize : 0;
      const entryStartAt = clock.now();
      const triedList = []; // 逐 key 脱敏明细 { index, code }：index 为池内序号（1 起），下层兜底单 key 为 0
      let outboundCount = 0;
      let escAttempted = false;
      const meta = () => ({ tried: triedList.length, fromPool, poolSize, triedList, outboundCount, escAttempted });
      let escMeta = null; // R2：升级状态单槽（每条目至多一次升级）
      const rotateOrEnd = (code, prevCand, nextCand) => {
        // POOL-004 脱敏轮替事件：每次换 key 恰一条（事件数 = 换 key 次数）；只含条目 id 与池内序号，
        // 不得携带引用名/key 明文（CFG-003/POOL-006③）。
        log?.("warn", "search-chain key 轮替", { entryId: entry.id, type: entry.type, fromIndex: prevCand.index, toIndex: nextCand.index, code });
      };
      // 单候选一次出站（open + race + close）。route 缺省 = 直连；nominalMs = ctx 名义预算
      // （直连 = FB-003 公式值，POOL-005①a 钉；升级重试 = 该时点条目剩余，PX-005 硬限）。
      const attemptCandidate = async (cand, route, nominalMs, isEscalation = false) => {
        const entryAc = new AbortController();
        let handle;
        try {
          // OSB-004（Refs #152）：第三参 = PAC 闸门放行旗标（open 契约的可选扩展，桩实现向后兼容——
          // 缺省不收旗标即默认拒）。route 分支形态与既有钉逐字保持。
          handle = route !== undefined
            ? transport.open(entry, route, { allowUnsandboxedPac, handshakeTimeout })
            : transport.open(entry, undefined, { allowUnsandboxedPac, handshakeTimeout });
        } catch (error) {
          // A6 seam 前：open 失败时尚无句柄、适配器未触及。open 错误不是换 key 的触发集
          // （传输/代理/配置问题与 key 无关）——带码按本 key 失败归因后整条终结，
          // 无码/TRANSPORT_RELEASED 裸上抛（A5/FB-005）。
          return { kind: "open-error", error };
        }
        const hasTransportCounter = typeof handle?.outboundCount === "number";
        const beforeOutbound = hasTransportCounter ? handle.outboundCount : 0;
        let wrappedFetchCalls = 0;
        const ctxFetch =
          !hasTransportCounter && typeof handle.fetch === "function"
            ? (...args) => {
                wrappedFetchCalls += 1;
                return handle.fetch(...args);
              }
            : handle.fetch;
        const ctx = {
          entry,
          query,
          maxResults,
          key: cand.key,
          fetch: ctxFetch,
          budgetMs: nominalMs, // 名义预算（直连恒为 FB-003 公式值，POOL-005①a 钉）
          signal: entryAc.signal,
          clock,
          log,
        };
        let outcome;
        try {
          outcome = await raceEntry(backend, ctx, {
            // 共享预算：race 只取本次尝试开始时剩余的时间（POOL-005①a 在途取消钉）。直连 nominalMs=条目预算
            // → min 即共享剩余；升级重试 nominalMs 本身就是该时点共享剩余（PX-005 硬限）→ 不再减已耗。
            budgetMs: Math.min(nominalMs, budgetMs - (clock.now() - entryStartAt)),
            externalSignal,
            state,
            onTimeout: () => {
              // FB-003：条目到期须取消当前请求。
              const reason = new Error(`条目预算 ${budgetMs}ms 到期`);
              reason.name = "TimeoutError";
              entryAc.abort(reason);
            },
            onExternalAbort: () => {
              // FB-003：宿主取消须取消在途操作。
              entryAc.abort(externalSignal.reason);
            },
          });
        } finally {
          const attemptOut = hasTransportCounter
            ? Math.max(0, handle.outboundCount - beforeOutbound)
            : wrappedFetchCalls;
          outboundCount += attemptOut;
          if (isEscalation && attemptOut > 0) escAttempted = true;
          handle.close(); // A6/CFG-004：每把 key 结束（成功/失败/超时/取消）后释放传输句柄
        }
        if (outcome.kind === "cancelled") return { kind: "cancelled", outboundCount };
        // #197（Refs #195/#197）：latePhase 惰性转发——迟到标记拒绝可能在 race 收敛之后、主循环归因
        // 之前才落定（微任务序：转换先于迟到 reject 处理），归因时读取 getter 取当时最新证据；
        // 无证据恒 undefined（零注记）。受控时钟下主循环归因必在 reject 处理后（await 层数差），确定性可钉。
        if (outcome.kind === "timeout") return { kind: "timeout", get latePhase() { return outcome.latePhase; } };
        if (outcome.kind === "success") return { kind: "success", value: outcome.value };
        return { kind: "request-error", error: outcome.error };
      };
      for (let ci = 0; ci < candidates.length; ci++) {
        if (state.cancelled) return { kind: "cancelled", outboundCount };
        const cand = candidates[ci];
        const remaining = budgetMs - (clock.now() - entryStartAt);
        if (remaining <= 0) {
          // 条目预算（全 key 共享）耗尽：不得再出站，ENTRY_TIMEOUT 归因（POOL-005①a）。
          // escMeta 全路径传递（收敛轮 lead 裁决）：升级失败续轮后预算耗尽同样携「已升级」态。
          return { kind: "timeout", ...meta(), ...(escMeta ? { esc: escMeta } : {}) };
        }
        const res = await attemptCandidate(cand, routeOpts, budgetMs);
        if (res.kind === "cancelled") return { kind: "cancelled", outboundCount };
        if (res.kind === "timeout") {
          // 预算到期取消在途：已出站者计为已尝试（POOL-005①b tried 口径），ENTRY_TIMEOUT 归因。
          // sol 收敛轮（lead 裁决）：escMeta 全路径（终局成功/失败/超时）传递，禁静默——
          // 升级已发生后的到期/超支不得丢「已升级」态（主循环先认它，禁被纯 timeout 备态压成「未升级」）。
          triedList.push({ index: cand.index, code: ENTRY_CODES.TIMEOUT });
          // #197（Refs #195/#197）：latePhase 惰性转发（同 attemptCandidate 面；证据可能在归因前才落定）。
          return { kind: "timeout", ...meta(), ...(escMeta ? { esc: escMeta } : {}), get latePhase() { return res.latePhase; } };
        }
        if (res.kind === "success") {
          // 成功即止（含空结果：停止轮次、非池耗尽，POOL-004⑤）——usedIndex 供「已使用第 N/M 把 key」。
          return { kind: "success", value: res.value, switched: ci > 0, usedIndex: cand.index, fromPool, poolSize, outboundCount, escAttempted, ...(escMeta ? { esc: escMeta } : {}) };
        }
        const code = isEntryPhaseCode(res.error?.code) ? res.error.code : null;
        if (code === null) {
          // A5/FB-005：程序违约（无条目可降级的码，含 TRANSPORT_RELEASED）原样暴露。
          return { kind: "error", error: res.error, ...(escMeta ? { esc: escMeta } : {}) };
        }
        triedList.push({ index: cand.index, code });
        // R2（lead 裁决）+ #120 PX-004 + #142 修订注②：触发码族分路由——直连态 = [NETWORK]（raw 码，
        // 归因契约与 v0.2.0 触发逐位相同）；自有固定代理条 = [PROXY] 建连族（PX-003；响应相位 4xx/5xx
        // 永不触发）；PAC 条 = [PAC_FETCH/PAC_EVAL/PAC_ROUTE]（均先于查询提交供应商，#142 推翻一轮
        // 「PAC 整体不置备」）。已武装（armed 四条件见主循环，钉死路径无钩子）→ 从本 candidate 处经
        // 全局代理改道重试一次。
        // #120 P1-1（sol 终评）：码判定之外加相位证据门——post-connect/不可证相位（transport 归因层、
        // exa/bing 正文读取处标记）永不触发：改道语义=「查询未提交供应商时的备路」，
        // 已提交查询绝不重复提交（PX-003/004 + FB-001/POOL-004 上位红线）。
        if (
          escalation
          && escalation.triggerCodes.includes(code)
          && !isPostConnectPhase(res.error)
          && escMeta === null
          && routeOpts === undefined
        ) {
          const remNow = budgetMs - (clock.now() - entryStartAt);
          if (remNow <= 0) {
            escMeta = { state: "no-budget" };
          } else {
            let gp;
            try {
              gp = await escalation.resolveRoute(remNow);
            } catch {
              gp = { ok: false, kind: "unreadable" };
            }
            // #302 WP-B：取消收敛点同附 outboundCount（与 runEntryPool 其余取消面一致，加性字段零行为变化）。
            if (externalSignal?.aborted || state.cancelled) return { kind: "cancelled", outboundCount };
            if (!gp.ok) {
              escMeta = { state: "unresolved", kind: gp.kind };
            } else {
              const rem2 = budgetMs - (clock.now() - entryStartAt);
              if (rem2 <= 0) {
                escMeta = { state: "no-budget" };
              } else {
                log?.("debug", "search-chain 全局代理重试", { entryId: entry.id, type: entry.type, target: gp.target });
                const res2 = await attemptCandidate(cand, { kind: gp.kind, proxyUrl: gp.url, viaGlobal: true }, rem2, true);
                if (res2.kind === "cancelled") return { kind: "cancelled", outboundCount };
                if (res2.kind === "success") {
                  // 改道成功 → 条目完成（空结果与否由主循环统一判定）；来源路径字样随 outcome 上抛
                  // （PX-007 首行「直连失败后/自有代理失败后」要素）。
                  return {
                    kind: "success",
                    value: res2.value,
                    switched: ci > 0,
                    usedIndex: cand.index,
                    fromPool,
                    poolSize,
                    outboundCount,
                    escAttempted,
                    escalated: true,
                    escalationTarget: gp.target,
                    escalationSource: escalation.source,
                  };
                }
                if (res2.kind === "timeout") {
                  escMeta = { state: "failed", timeout: true, target: gp.target };
                } else {
                  const code2 = isEntryPhaseCode(res2.error?.code) ? res2.error.code : null;
                  if (code2 === null) throw res2.error; // A5/FB-005：程序违约原样暴露（既有行为）
                  escMeta = { state: "failed", code: code2, target: gp.target }; // raw 码（记录码恒 NETWORK，文案面映射同旧）
                }
                // R2：升级失败 → 继续原直连语义——轮替判定按直连码，本 candidate 不重提。
              }
            }
          }
        }
        const nextCand = candidates[ci + 1];
        if (escMeta && escMeta.state === "failed") {
          // sol 收敛轮案1（lead 裁决）+ 第四批硬约束 + sol 终局 P1-①（作用域收窄）：升级失败后的续轮
          // 判定按 **code2 一次性判据**——code2（升级腿 raw 码）判定只用于升级腿**刚失败的那个
          // candidate** 的续轮决定，状态即消费（state→consumed，无论本判续轮与否）；**后续候选一律按
          // 本轮直连码**判轮替/硬终结——B 的旧 code2=CREDENTIALS 不得使 C 的 BAD_RESPONSE/CONTENT_POLICY
          // 续 D（四元池反例钉于 fixture）。res2 timeout = **硬终结**（预算耗尽，不可当 code2 轮替续轮）；
          // 宿主取消 = 立即 cancelled（race 内即时收敛，无 await 后再拨，每 await 检查点前状态已定）。
          // 推进面≠记录面：code2 只作续轮**推进判据**；升级阶段归因记录恒 NETWORK+escMeta（该分支
          // 硬终结时），续轮后终局记录 = 末次候选自身码+escMeta 全披露（主循环 continued 分支）。
          const failedEsc = escMeta;
          failedEsc.state = "consumed"; // 一次性消费：后续候选不再进入本分支（改按本轮直连码判据）
          if (!failedEsc.timeout && POOL_ROTATION_CODES.has(failedEsc.code) && nextCand) {
            failedEsc.continued = true; // 升级失败后池已续轮——主循环先认「已升级」态，禁被纯 timeout 备态压成「未升级」
            rotateOrEnd(failedEsc.code, cand, nextCand);
            continue;
          }
          return { kind: "error", error: res.error, ...meta(), esc: failedEsc };
        }
        if (nextCand && POOL_ROTATION_CODES.has(code)) {
          rotateOrEnd(code, cand, nextCand);
          continue;
        }
        return { kind: "error", error: res.error, ...meta(), ...(escMeta ? { esc: escMeta } : {}) };
      }
      return { kind: "cancelled", outboundCount }; // 防御性：循环内所有路径均已收敛
    }
    /**
     * 适配器结果与「条目超时」「宿主取消」竞速（只走受控时钟，FB-003 验收）。
     * 适配器 promise 无论何时落定都有处理分支，不产生未处理拒绝；
     * 超时/取消已收敛后，迟到的 resolve/reject 一律忽略（FB-003 迟到结果）。
     */
    function raceEntry(backend, ctx, { budgetMs, externalSignal, state, onTimeout, onExternalAbort }) {
      return new Promise((resolve) => {
        let done = false;
        let timerId = null;
        let abortListener = null;
        let settled = null; // #197：已收敛 outcome 引用——迟到标记拒绝只回写其相位归属（见下 reject 支）
        const finish = (outcome) => {
          if (done) return;
          done = true;
          settled = outcome;
          if (timerId !== null) clock.clearTimeout(timerId);
          if (abortListener && externalSignal) externalSignal.removeEventListener("abort", abortListener);
          resolve(outcome);
        };
        // A5：resolve { sources, content? }（空数组=明确无结果，FB-004）；
        // 失败 throw 携带 .code ∈ ENTRY_CODES；程序违约 throw 无 code 错误。
        backend.search(ctx).then(
          (value) => finish({ kind: "success", value }),
          (error) => {
            // #197（Refs #195/#197）：已按 timeout 收敛后迟到的 post-connect 标记拒绝 = 请求确已
            // 写出并进入响应相位（在途计费证据）。仅向已收敛 timeout outcome 回写 latePhase 归属，
            // 结果本体一律忽略（FB-003 迟到结果纪律不变）；无标记/非 timeout 收敛零动作。
            if (done) {
              if (settled && settled.kind === "timeout" && isPostConnectPhase(error)) {
                settled.latePhase = "post-connect";
              }
              return;
            }
            finish({ kind: "error", error });
          },
        );
        timerId = clock.setTimeout(() => {
          if (state.cancelled) {
            finish({ kind: "cancelled" });
            return;
          }
          onTimeout();
          finish({ kind: "timeout" });
        }, budgetMs);
        if (externalSignal) {
          if (externalSignal.aborted || state.cancelled) {
            finish({ kind: "cancelled" });
            return;
          }
          abortListener = () => {
            onExternalAbort();
            finish({ kind: "cancelled" });
          };
          externalSignal.addEventListener("abort", abortListener, { once: true });
        }
      });
    }

    function emitSearchLog(end) {
      if (typeof onSearchLog !== "function") return;
      let record;
      try {
        const ms = Math.max(0, clock.now() - startAt);
        const q = Array.from(String(sanitizeText(query))).slice(0, SEARCH_LOG_QUERY_MAX).join("");
        const sanitizedHops = hops.map((h) => ({
          entryId: String(sanitizeText(h.entryId ?? "")),
          name: String(sanitizeText(h.name ?? "")),
          type: h.type,
          code: h.code,
          ...(h.code !== "OK" ? { reason: String(sanitizeText(h.reason ?? "")) } : {}),
          out: h.out,
          ms: h.ms,
          path: h.path,
          ...(h.key ? { key: { index: h.key.index, size: h.key.size } } : {}),
        }));
        // #302 PARA-007：par 为可选顶层字段（SRH-001 封闭字段集的 #302 修订扩展）——
        // 仅并行路径实体化；串行/off 记录零 par 键、逐字节同形（反向锁定面）。
        record = { ts: startAt, q, end, ms, hops: sanitizedHops, ...(parRecord ? { par: parRecord } : {}) };
      } catch (err) {
        warnSearchLogFailure(log, "sanitize", err);
        return;
      }
      try {
        const ret = onSearchLog(record);
        if (ret && typeof ret.then === "function") {
          ret.catch((err) => {
            warnSearchLogFailure(log, "persist", err);
          });
        }
      } catch (err) {
        warnSearchLogFailure(log, "persist", err);
      }
    }

    // 结算即摘除外部信号监听（成功、终态拒绝、取消均经此路径）。
    // SRH-001/006：在 .finally() 之前通过 .then(onResolve, onReject) 触发非阻塞留底。
    const settled = run()
      .then(
        (value) => {
          const end = Array.isArray(value?.sources) && value.sources.length > 0 ? "OK" : "OK_EMPTY";
          emitSearchLog(end);
          return value;
        },
        (err) => {
          const end =
            err?.name === "AbortError"
              ? "CANCELLED"
              : typeof err?.code === "string" && SEARCH_LOG_REJECT_CODES.has(err.code)
                ? err.code
                : null;
          if (end !== null) emitSearchLog(end);
          throw err;
        },
      )
      .finally(() => {
        if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
      });
    // #302 WP-B 拒绝面锚（no-op）：并行路径的终态拒绝可能落在受控时钟放门窗口内、调用方挂
    // handler 之前（台架先 search 后放门再挂 runUntilSettled）——锚保证拒绝永不瞬时未处理
    // （多 handler 并存，拒绝语义零变化，调用方照常收到拒绝；串行为既有同步挂载面，零感知）。
    settled.catch(() => {});
    return settled;
  }

  /** #88 第五批⑤（Refs #88）：全局引用 resolve 不得越过条目/总剩余预算，也不得逃脱宿主取消——
   * 与预算截止（受控时钟定时器）及宿主 abort 信号竞速；耗尽即按不可读收敛（零出站）。 */
  async function raceWithinBudget(promise, budgetLeftMs, signal) {
    if (!promise || typeof promise.then !== "function") return promise;
    let timerId;
    const deadline = new Promise((resolve) => {
      if (typeof budgetLeftMs === "number" && budgetLeftMs > 0) {
        timerId = clock.setTimeout(() => resolve(RESOLVE_EXPIRED), budgetLeftMs);
      } else {
        resolve(RESOLVE_EXPIRED); // 剩余 ≤ 0：不等待任何 resolve
      }
    });
    let abortListener;
    const abortP = signal
      ? new Promise((resolve) => {
          if (signal.aborted) return resolve(RESOLVE_EXPIRED);
          abortListener = () => resolve(RESOLVE_EXPIRED);
          signal.addEventListener("abort", abortListener, { once: true });
        })
      : null;
    let winner;
    try {
      winner = await Promise.race([promise, deadline, ...(abortP ? [abortP] : [])]);
    } finally {
      if (timerId !== undefined) clock.clearTimeout(timerId);
      if (abortListener) signal.removeEventListener("abort", abortListener);
    }
    return winner;
  }

  async function resolveGlobalProxy(ref, budgetLeftMs, signal) {
    if (!ref || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref)) return { ok: false, kind: "missing" };
    let hit;
    try {
      hit = await raceWithinBudget(credentials?.resolve?.(ref), budgetLeftMs, signal);
    } catch {
      return { ok: false, kind: "unreadable" };
    }
    if (hit === RESOLVE_EXPIRED) return { ok: false, kind: "expired" };
    const raw = typeof hit?.value === "string" ? hit.value.trim() : "";
    if (!raw) return { ok: false, kind: "missing" };
    let u;
    try {
      u = new URL(raw);
    } catch {
      return { ok: false, kind: "invalid" };
    }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, kind: "invalid" };
    return {
      ok: true,
      url: raw,
      kind: u.protocol === "https:" ? "https-proxy" : "proxy",
      target: `${u.protocol}//${u.host}`,
    };
  }

  /**
   * #86 POOL-004/007：条目凭据候选计划（v0.2.0 单 key resolveKey 的池化替代）：
   *   - 池形态（credentialRefs 数组，1..8 个引用）= 唯一轮替候选集：选取期逐 ref resolve 各一次
   *     （absent 项跳过、零「空 key 提交」）；池内命中 → 下层（env/托管/YAML）零参与、零重读
   *     （POOL-007②：池耗尽不得引发凭据层重新读取）；
   *   - 池全 absent → 下层兜底恰好一个单 key（POOL-007①/②b），index 0、无池明细、非轮替候选；
   *   - legacy 形态（单 credentialRef）：v0.2.0 逐层解析链原样（条目引用 → env → 托管 → YAML，
   *     POOL-007④ 回归钉）；
   *   - 免 key 类型（envName undefined）：零凭据读取（POOL-007③/CFG-002），key null。
   * R-1 镜像：宿主对超语法引用抛 TypeError 时按本层未命中处理；合法名的其他凭据服务故障
   * 保留 hard-failure（上抛 → 条目凭据失败降级，CFG-002）。
   * @returns {Promise<{candidates: Array<{ref: string|null, key: string|null, index: number}>, poolSize: number, fromPool: boolean}|null>}
   *   null = 各层均无 key（调用方按 v0.2.0 语义记 SKIPPED_NO_KEY 并继续）。
   */
  async function resolvePoolPlan(entry, envName) {
    if (!envName) return { candidates: [{ ref: null, key: null, index: 0 }], poolSize: 0, fromPool: false };
    const resolveRef = async (ref) => {
      let hit;
      try {
        hit = await credentials.resolve(ref);
      } catch (error) {
        // dsh-credentials 以 POSIX 标识符校验引用；R-1 约定语法错误只是本层未命中。
        // 对于合法名的其他凭据服务故障仍保留原有 hard-failure 行为。
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(ref) || !(error instanceof TypeError)) throw error;
        return null;
      }
      const value = typeof hit?.value === "string" ? hit.value.trim() : "";
      return value === "" ? null : value;
    };
    const refs = Array.isArray(entry.credentialRefs)
      ? entry.credentialRefs.filter((r) => typeof r === "string" && r.trim() !== "").map((r) => r.trim())
      : [];
    if (refs.length > 0) {
      // POOL-007：池 = 唯一候选集；选取期各 ref 读一次，失败/未命中不重读层。
      const candidates = [];
      for (let i = 0; i < refs.length; i++) {
        const key = await resolveRef(refs[i]);
        if (key !== null) candidates.push({ ref: refs[i], key, index: i + 1 });
      }
      if (candidates.length > 0) return { candidates, poolSize: refs.length, fromPool: true };
      const fallback = await lowerLayerKey(entry, envName);
      return fallback === null ? null : { candidates: [{ ref: null, key: fallback, index: 0 }], poolSize: 0, fromPool: false };
    }
    // legacy 单引用：v0.2.0 逐层链逐位不变（POOL-007④）。
    const ref = typeof entry.credentialRef === "string" ? entry.credentialRef.trim() : "";
    if (ref) {
      const value = await resolveRef(ref);
      if (value !== null) return { candidates: [{ ref, key: value, index: 1 }], poolSize: 0, fromPool: false };
    }
    const fallback = await lowerLayerKey(entry, envName);
    return fallback === null ? null : { candidates: [{ ref: null, key: fallback, index: 0 }], poolSize: 0, fromPool: false };
  }

  /** 下层兜底（进程环境变量 → DSH 托管记录 → 旧版 YAML 顶层）：只参与选取期降级，不进轮替候选集（POOL-007）。 */
  async function lowerLayerKey(entry, envName) {
    if (Object.hasOwn(env, envName)) {
      const value = typeof env[envName] === "string" ? env[envName].trim() : "";
      if (value !== "") return value;
    }
    const hosted = await credentials.resolve(envName);
    const hostedValue = typeof hosted?.value === "string" ? hosted.value.trim() : "";
    if (hostedValue !== "") return hostedValue;
    if (legacyYaml) {
      const supplier = supplierOfToolType(entry.type);
      if (LEGACY_YAML_SUPPLIERS.includes(supplier)) {
        const value = typeof legacyYaml[supplier] === "string" ? legacyYaml[supplier].trim() : "";
        if (value !== "") return value;
      }
    }
    return null;
  }
}

function hopKeyOf(outcome) {
  if (!outcome?.fromPool || !(outcome.poolSize > 0)) return undefined;
  const index =
    outcome.kind === "success"
      ? outcome.usedIndex
      : outcome.triedList?.length > 0
        ? outcome.triedList[outcome.triedList.length - 1].index
        : 1;
  return { index, size: outcome.poolSize };
}

/** #86 POOL-005①b/POOL-006①：条目终态 pool 明细（仅池形态；单 key/legacy 不带，v0.2.0 形状零变化）。 */
function poolOf(outcome) {
  if (!outcome?.fromPool) return undefined;
  const triedList = Array.isArray(outcome.triedList) ? outcome.triedList : [];
  return {
    size: Number.isInteger(outcome.poolSize) ? outcome.poolSize : 0,
    tried: triedList.length,
    outcomes: triedList.map((t) => ({ index: t.index, code: t.code })),
  };
}

// ─── 纯函数工具 ───────────────────────────────────────────────────────────────

/** FB-002：有效来源必须是可解析的绝对 HTTP(S) URL。 */
function isAbsoluteHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

const SOURCE_FIELDS = ["title", "snippet", "summary", "publishedAt"];

/**
 * #197（Refs #195/#197）：在途超时计费归属注记文本（呈现文案，同 FAILURE_REASON 家族——
 * 非公开码）。仅在 post-connect 相位证据成立时追加；无证据/可证 connect 零注记。
 */
const INFLIGHT_TIMEOUT_NOTE = "在途超时：请求已写出，本次调用可能已产生供应商费用";

/**
 * FB-002 成功结果：按成功条目的供应商顺序保留有效来源；超过 maxResults 截断并置 truncated；
 * 此前有启用条目被跳过/失败时 content 首行标明实际使用的条目；纯来源适配器的供应商正文不透出。
 */
/**
 * R1（lead 裁决·呈现共用，Refs #88 #86）：钉死 PROXY_ONLY / 全局代理升级 / 普通直连三路由共用的
 * 成功呈现 finalizer。成功首行双要素单行呈现：POOL-006② 用量要素「已使用第 N/M 把 key」
 * （措辞钉、冠首行）与升级事实要素（PX-007 接管标注，content 首行）合并为**同一行**——
 * 不得另起一行 prepend（第四批红线：PX-007 要求升级信息在 content 首行，与 POOL-006 同一行）。
 * 未升级直连命中 = v0.2.0/POOL-006 既有形状逐位不变；单 key（无池）无用量要素。
 */
function finalizeSuccess(entry, outcome, { maxResults, issues, escalationTarget, escalationSource }) {
  const built = buildSuccessResult(entry, outcome.value, { maxResults, issues, escalationTarget, escalationSource });
  if (built.sources.length > 0 && outcome.fromPool && outcome.switched && outcome.poolSize > 1) {
    const note = `已使用第 ${outcome.usedIndex}/${outcome.poolSize} 个 key`;
    if (escalationTarget !== undefined && typeof built.content === "string") {
      // 单行双要素：用量要素 + 接管标注（含升级要素与脱敏目标）合并为一条首行。
      const nl = built.content.indexOf("\n");
      const first = nl === -1 ? built.content : built.content.slice(0, nl);
      const rest = nl === -1 ? "" : built.content.slice(nl + 1);
      const merged = `${note}，${first}`;
      built.content = rest !== "" ? `${merged}\n${rest}` : merged;
    } else {
      // POOL-006②：换 key 命中成功 → content 首行冠「已使用第 N/M 把 key」（FB-002 同一渠道）。
      built.content = built.content ? `${note}\n${built.content}` : note;
    }
  }
  return built;
}

function buildSuccessResult(entry, value, { maxResults, issues, escalationTarget, escalationSource }) {
  const rawSources = Array.isArray(value?.sources) ? value.sources : [];
  const sources = [];
  for (const s of rawSources) {
    if (!s || typeof s.url !== "string" || !isAbsoluteHttpUrl(s.url)) continue;
    const out = { url: s.url };
    for (const f of SOURCE_FIELDS) {
      if (typeof s[f] === "string") out[f] = s[f];
    }
    sources.push(out);
  }
  let outSources = sources;
  let truncated = false;
  if (maxResults !== null && outSources.length > maxResults) {
    outSources = outSources.slice(0, maxResults);
    truncated = true;
  }

  const isSourcesOnly = SOURCES_ONLY_TYPES.has(entry.type);
  const adapterContent =
    !isSourcesOnly && typeof value?.content === "string" && value.content !== "" ? value.content : undefined;
  let content;
  if (escalationTarget || issues.length > 0) {
    const parts = issues.map((it) =>
      it.kind === "skip"
        ? `「${it.name}」缺少凭据（${it.envName}）`
        : `「${it.name}」${it.issueSummary ?? ISSUE_DESC[it.code]}`,
    );
    // PX-007（#120 修订）：首行来源路径可辨——直连失败后 / 自有代理失败后 + 脱敏目标。
    const viaClause = escalationTarget
      ? `经全局代理重试出站（${escalationSource ?? "直连"}失败后，${escalationTarget}）`
      : "";
    const issueClause = parts.length > 0 ? `（此前${parts.join("；")}）` : "";
    const marker = `已由「${entry.name}」${viaClause}返回结果${issueClause}`;
    content = adapterContent ? `${marker}\n${adapterContent}` : marker;
  } else {
    content = adapterContent;
  }

  const result = { sources: outSources, truncated };
  if (content !== undefined) result.content = content;
  return result;
}

function attemptOf(entry, code, reason, pool) {
  const out = { entryId: entry.id, entryType: entry.type, entryName: entry.name, code, reason };
  // #86 POOL-005①b/POOL-006①：池条目终态附逐 key 脱敏明细（size/tried/outcomes）；
  // 单 key（含 legacy 单引用、下层兜底）不带该键——v0.2.0 attempts 形状逐位不变。
  if (pool && typeof pool === "object") out.pool = { size: pool.size, tried: pool.tried, outcomes: pool.outcomes.map((o) => ({ index: o.index, code: o.code })) };
  return out;
}

function isEntryPhaseCode(code) {
  return typeof code === "string" && ENTRY_PHASE_CODE_VALUES.has(code);
}

/** FB-003（#233）：条目最小保底等待窗口（正整数毫秒，缺省/脏值按 0 处理）。 */
const entryMinBudget = (entry) => (Number.isSafeInteger(entry?.minBudgetMs) && entry.minBudgetMs > 0 ? entry.minBudgetMs : 0);

/** FB-003：总预算须为正整数毫秒，默认 25000（非法快照值防御性回退默认）。 */
function normalizeBudget(raw) {
  return Number.isInteger(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS;
}

/**
 * #302 PARA-001：并行模式消费侧归一——非 "off"|"auto"|"always" 三值之一的盘上形态（旁路写入脏值）
 * 视同 off（#197 消费侧脏值口径同族，绝不断链；WP-C 读写校验合入前消费侧防御独立成立）。
 */
function normalizeParallelMode(raw) {
  return raw === "off" || raw === "auto" || raw === "always" ? raw : "off";
}

/**
 * #302 PARA-001：parallelMaxProviders 消费侧归一——正整数 1–5；脏值/越界视同缺省（不封顶）。
 * 读写双向校验（>5/≤0/非整数同拒）属 WP-C（para-config-gate-302），本面只做消费侧防御。
 */
function normalizeParallelMaxProviders(raw) {
  return Number.isInteger(raw) && raw >= 1 && raw <= 5 ? raw : null;
}

/**
 * #302 PARA-003：parallelMinResults 消费侧归一——正整数；脏值/非正视同缺省（关＝等全部渠道返回后合并）。
 * 读写双向校验（≤0/非整数同拒）属 WP-C，本面只做消费侧防御。
 */
function normalizeParallelMinResults(raw) {
  return Number.isInteger(raw) && raw >= 1 ? raw : null;
}

/**
 * #302 PARA-004/002：有效来源过滤（并行面合并前置——与 buildSuccessResult 同口径：
 * 可解析绝对 HTTP(S) URL ＋ SOURCE_FIELDS 字符串字段透传）。适配器返回全量映射来源，
 * 过滤与截断由链统一执行（FB-002）。
 */
function validSourcesOf(value) {
  const rawSources = Array.isArray(value?.sources) ? value.sources : [];
  const sources = [];
  for (const s of rawSources) {
    if (!s || typeof s.url !== "string" || !isAbsoluteHttpUrl(s.url)) continue;
    const out = { url: s.url };
    for (const f of SOURCE_FIELDS) {
      if (typeof s[f] === "string") out[f] = s[f];
    }
    sources.push(out);
  }
  return sources;
}

/** #302 PARA-003：快停条件①累计去重键——canonical 化（与合并层同口径）；不可解析 URL 原串兜底。 */
function dedupSourceKey(url) {
  try {
    return canonicalizeUrl(url);
  } catch {
    return typeof url === "string" ? url : "";
  }
}

/** 深拷贝配置快照（纯数据）：执行期与活配置对象隔离（CFG-004）。 */
function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepClone(v);
    return out;
  }
  return value;
}

function abortError(externalSignal) {
  const reason = externalSignal?.reason;
  const err = new Error(typeof reason === "string" ? reason : "搜索被宿主取消");
  err.name = "AbortError";
  err.reason = reason;
  return err;
}

function rejectAborted(externalSignal) {
  return Promise.reject(abortError(externalSignal));
}
