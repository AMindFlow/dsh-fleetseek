// 共享常量（与 test/helpers/contract.js 保持同值；见 PR 交付记录的「常量复制」说明）。
// 运行时代码不得 import test/ 下的任何文件，故在此复制一份。

export const BUNDLE_NAME = "dsh-fleetseek";
export const PROVIDER_ID = "search-chain";

/**
 * #151：宿主 provider 选择器的注册 displayName（NAM-001「注册 displayName」治理面；组合展示名
 * 「千帆 FleetSeek」= naming-copy O-7 裁决）。宿主 WebSearchProvider 契约为 title 缺省显示 id，
 * 本字段缺省即退化为裸 id——id 是永久不变量（NAM-002），品牌承载只允许走 title。
 */
export const PROVIDER_TITLE = "千帆 FleetSeek";

/** dsh 宿主官方 DeepSeek Messages 搜索路由 id（inspect `web` 服务实证）。 */
export const OFFICIAL_ROUTE_ID = "deepseek-official";
/** 账号模式路由 id：DSH-005 要求走自定义链。 */
export const DEEPSEEK_ACCOUNT_ROUTE_ID = "deepseek-account";

/**
 * CAT-001 九个类型 id（DeepSeek 两模式各占一个）。
 * #247（#221 DR-4，用户 2026-12-08 直令批准）：firecrawl 为第九搜索类型，追加于尾部——
 * 渲染顺序=下拉序=本数组序（oracle A-044 钉序）；镜像面同步 test/helpers/contract.js、
 * src/client-entry.js TOOL_TYPES、src/settings/catalog.js TOOL_TYPES（三镜像同步义务）。
 */
export const TOOL_TYPES = Object.freeze([
  "openai",
  "tavily",
  "exa",
  "brave",
  "bing",
  "gemini",
  "deepseek-search",
  "deepseek-agentic-search",
  "firecrawl",
]);

/** 类型 → 目录供应商（deepseek-* 归并到 deepseek）。 */
export function supplierOfToolType(type) {
  return type.startsWith("deepseek") ? "deepseek" : type;
}

/** CAT-001 凭据环境变量名 / 托管记录名。 */
export const KEY_ENV_BY_TYPE = Object.freeze({
  openai: "OPENAI_API_KEY",
  tavily: "TAVILY_API_KEY",
  exa: "EXA_API_KEY",
  brave: "BRAVE_API_KEY",
  gemini: "GEMINI_API_KEY",
  "deepseek-search": "DEEPSEEK_API_KEY",
  "deepseek-agentic-search": "DEEPSEEK_API_KEY",
  // #247（#221 DR-4）：Firecrawl 搜索与 scrape 同 key（FIRECRAWL_API_KEY 经本表自动进
  // TRUSTED_ENV_KEYS 白名单；#246 fetch 侧若同键重复登记，由 merge 去重，Set 天然幂等）。
  firecrawl: "FIRECRAWL_API_KEY",
});

/** CFG-002：免 key 类型。 */
export const KEYLESS_TYPES = Object.freeze(["bing"]);

/**
 * CFG-002：允许读取的进程环境变量白名单。
 * #221（#246）单源核对：fetch 面所需 FIRECRAWL_API_KEY（FETCH_KEY_ENV_BY_TYPE）已随
 * KEY_ENV_BY_TYPE.firecrawl（#247 第九搜索类型）派生入白名单——同名同值，以派生为单源，
 * 不再显式追加登记（主会话直令 2026-12-08：显式登记与派生重复时删重复行，防双源漂移）。
 * Set 去重仍必要：deepseek 两类型共用 DEEPSEEK_API_KEY。
 */
export const TRUSTED_ENV_KEYS = Object.freeze([...new Set(Object.values(KEY_ENV_BY_TYPE))]);

/** CFG-002：仅这三个供应商有旧版 YAML 顶层兼容。 */
export const LEGACY_YAML_SUPPLIERS = Object.freeze(["openai", "tavily", "deepseek"]);

/** FB-005 条目级失败分类。 */
export const ENTRY_CODES = Object.freeze({
  CREDENTIALS: "ENTRY_CREDENTIALS",
  QUOTA: "ENTRY_QUOTA",
  RATE_LIMITED: "ENTRY_RATE_LIMITED",
  PROXY: "ENTRY_PROXY",
  NETWORK: "ENTRY_NETWORK",
  CHANNEL_LIMIT: "ENTRY_CHANNEL_LIMIT",
  TIMEOUT: "ENTRY_TIMEOUT",
  BAD_RESPONSE: "ENTRY_BAD_RESPONSE",
  CONTENT_POLICY: "ENTRY_CONTENT_POLICY",
});

/**
 * #87 fetch 面条目级码（不入 ENTRY_CODES：FB-005 钉搜索链条目级分类恰八类，P1-3 深比对同值面）。
 * 条目级预供应商闸拒绝（字面段/dns 命中；loopback 族允许官方腿兜底，其余不兜底）。
 */
export const FETCH_ENTRY_CODES = Object.freeze({
  BLOCKED_URL: "ENTRY_BLOCKED_URL",
});

/** FB-001 跳过诊断标记（非失败分类）。 */
export const SKIPPED_NO_KEY = "SKIPPED_NO_KEY";

/**
 * #197（Refs #195/#197）：条目预算下限（minBudgetMs）零出站跳过时的诊断标记，非失败分类
 * （FB-001 SKIPPED_NO_KEY 同款形态：跳过≠失败，不进 ENTRY_CODES，failed 不计数）。
 */
export const SKIPPED_MIN_BUDGET = "SKIPPED_MIN_BUDGET";

/** #302：并行取消渠道诊断标记，非失败分类，不入 ENTRY_CODES（SKIPPED_* 同族形态），Refs #302/#312。 */
export const PARA_CANCELLED = "PARA_CANCELLED";

/** FB-004 链级终态码。 */
export const CHAIN_CODES = Object.freeze({
  NOT_CONFIGURED: "CHAIN_NOT_CONFIGURED",
  ALL_KEYS_MISSING: "CHAIN_KEYS_MISSING",
  UPSTREAM_FAILURES: "CHAIN_UPSTREAM_FAILURES",
  BUDGET_EXHAUSTED: "CHAIN_BUDGET_EXHAUSTED",
  CONTENT_POLICY: "CHAIN_CONTENT_POLICY",
});

/** CFG 配置与 PAC 阶段码。 */
export const CONFIG_CODES = Object.freeze({
  INVALID: "CONFIG_INVALID",
  CREDENTIALS_UNREADABLE: "CONFIG_CREDENTIALS_UNREADABLE",
  SAVE_FAILED: "CONFIG_SAVE_FAILED",
  PAC_FETCH_FAILED: "PAC_FETCH_FAILED",
  PAC_EVAL_FAILED: "PAC_EVAL_FAILED",
  PAC_ROUTE_FAILED: "PAC_ROUTE_FAILED",
  // OSB-004（Refs #152）：无 OS 级隔离时远程 PAC 默认拒——零尝试码（零下载零 spawn），不入 PX triggerCodes。
  PAC_ISOLATION_REQUIRED: "PAC_ISOLATION_REQUIRED",
  // B1′：宿主配置端口不可用或本行不在活行中——显式失败，禁止回退装载快照（回退即恢复 B1）。
  ROW_UNAVAILABLE: "CONFIG_ROW_UNAVAILABLE",
});

// ─── fetch 接管面（#87，FT-001..FT-009）──────────────────────────────────────────────
// 常量三镜同步：本文件（运行时）↔ test/helpers/contract.js（oracle 镜像）↔ src/client-entry.js（浏览器镜像）。

/**
 * FT-009 fetch 类型（OQ-O8 命名由 oracle 骨架锁定：FETCH_TOOL_TYPES）。
 * 0.4.0（#221，DR-1）扩至两类型：tavily-extract（保留）+ firecrawl-scrape（新增，免费额度门槛达标）。
 * 本枚举仍是 **fetch 腿类型**（legacy fetchEntries 读兼容 + 派生视图 type 的取值域）；
 * 搜索目录口径见 FETCH_CAPABLE_SUPPLIERS。
 */
export const FETCH_TOOL_TYPES = Object.freeze(["tavily-extract", "firecrawl-scrape"]);

/** CFG-002 fetch 面：类型 → 凭据环境变量（tavily 与搜索共用 TAVILY_API_KEY；
 * firecrawl-scrape 用 FIRECRAWL_API_KEY，已在 TRUSTED_ENV_KEYS 白名单内，共 key 零新命名空间）。 */
export const FETCH_KEY_ENV_BY_TYPE = Object.freeze({
  "tavily-extract": "TAVILY_API_KEY",
  "firecrawl-scrape": "FIRECRAWL_API_KEY",
});

/**
 * DR-3/DR-4 单源：可「用于获取网页」（useForFetch）的**搜索类型口径**供应商名单——
 * 写闸（checkFetchWriteGate）/渲染门（#E 包）/派生视图（normalizeConfig）三处共用，零漂移。
 * 准入 = DR-1 免费额度门槛 + FT-005 回报最终 URL + FT-008 页面码语义可达（Firecrawl 有、
 * Tavily 恒回落自身状态）。firecrawl 搜索类型已入目录（#247，CAT-001 九类型）——搜索/提取
 * 双能力同供应商，本表与 KEY_ENV_BY_TYPE 共 FIRECRAWL_API_KEY 单源。
 */
export const FETCH_CAPABLE_SUPPLIERS = Object.freeze(["tavily", "firecrawl"]);

/** 派生视图映射（DR-3）：搜索条目供应商 → fetch 腿类型（供应商口径经 supplierOfToolType 归并）。 */
export const FETCH_TYPE_BY_SUPPLIER = Object.freeze({ tavily: "tavily-extract", firecrawl: "firecrawl-scrape" });

/** FT-003 三键：缺省即默认（normalizeConfig 内存补齐；writeConfig 懒持久化，仅输入触碰 fetch 面才落盘）。 */
export const FETCH_CONFIG_KEYS = Object.freeze(["fetchTakeover", "fetchEntries", "fetchOfficialFallback"]);

/** FT-002#4/FT-004 面终码（OQ-O5；「全部条目禁用」按 FB-004 口径复用 CHAIN_CODES.NOT_CONFIGURED，不另设码）。 */
export const FETCH_CODES = Object.freeze({
  NO_ENTRIES: "FETCH_NO_ENTRIES", // fetchEntries 为空（开关开但无任何条目）
  KEY_MISSING: "FETCH_KEY_MISSING", // 存在启用条目但全链无可解析 key
  CONFIG: "FETCH_CONFIG", // 执行期发现 fetch 面形状非法
});

/** 宿主 WebError 终码族（PR #104 gate2 分族；先例 = dsh-web / dsh-web-fetch-http policy 实证）。 */
export const WEB_CODES = Object.freeze({
  INVALID_URL: "WEB_INVALID_URL", // 形态错误族：空 host / parse 失败 / 超长 >2048
  BLOCKED_URL: "WEB_BLOCKED_URL", // 策略拒绝族：非 http(s) scheme / SSRF 段 / 内嵌凭据
  FETCH_TIMEOUT: "WEB_FETCH_TIMEOUT", // 总预算超时唯一码（OQ-O4 裁决 = 宿主先例码）
  ABORTED: "WEB_ABORTED", // 宿主取消
  PROVIDER_ERROR: "WEB_PROVIDER_ERROR", // 官方腿网络/协议失败（asar provider.ts 实证码）
});

/** 宿主首 URL 预闸（dsh-web-fetch-http policy 实证 WEB_FETCH_MAX_URL_LENGTH）。 */
export const FETCH_URL_MAX_LENGTH = 2048;

/** 宿主官方 WEB_FETCH_MAX_BODY_CHARS 实证值：正文字符上限（截断，truncated 置位）。 */
export const FETCH_MAX_BODY_CHARS = 100_000;

/**
 * 响应体字节上限（PAC 下载、六家供应商正文与 fetch 面提取商响应的跨模块单源；BING-002 先例同值 2MiB）。
 * 超限即 reader.cancel 早停，不读满全量（见下方 readBoundedText）。修改须同步 test/body-size-cap.test.js 的 MAX_EXPECTED。
 */
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

/** FB-003 默认总预算（毫秒）。 */
export const DEFAULT_TIMEOUT_MS = 25000;

/** SRH-003/002/007 搜索记录保留上限、查询码点截断上限与挥发配置键（Refs #218）。 */
export const SEARCH_LOG_MAX = 200;
export const SEARCH_LOG_QUERY_MAX = 160;
export const SEARCH_LOG_CONFIG_KEYS = Object.freeze(["searchLog", "searchLogEnabled", "fetchLog"]);
/** SRH-008 fetch 留底独立容量，与 searchLog 保持同限额、不同池。 */
export const FETCH_LOG_MAX = 200;

/**
 * #196（Refs #195/#196）handshakeTimeout 三态：直连（含 PAC 判定直连）握手相位超时闸。
 * - off = Issue #61 原口径：直连不建独立握手计时器，globalThis.fetch 照常出站（零变化）；
 * - relaxed / strict = 直连改走 undici fetch + 按模式独立的 undici Agent（connectTimeout=下表预算），
 *   握手超时经 ConnectTimeoutError cause 链归 ENTRY_NETWORK（可证连接相位）→ 具备 PX-004 改道资格。
 * 代理与 PAC 命中代理路由不受本键影响（ProxyAgent 池口径零变化）。
 * 缺省 = relaxed：normalizeConfig 缺键不实体化，消费面（search 快照读取）把缺键读作缺省常量
 * （#120 proxyEscalation「默认值不落盘不实体化」同款口径）。off 的 0 为哨兵值（装配不参与）。
 * 三镜像同步义务：src/client-entry.js（面板闸内联镜像）。
 */
export const HANDSHAKE_TIMEOUT_MODES = Object.freeze(["off", "relaxed", "strict"]);
export const HANDSHAKE_TIMEOUT_MS = Object.freeze({ off: 0, relaxed: 3000, strict: 1000 });
export const DEFAULT_HANDSHAKE_TIMEOUT = "relaxed";

/**
 * POOL-001/003（#86 多 key 池轮替）：单条目凭据池（credentialRefs）上限（lead 审阅批准）。
 * 镜像同步义务：src/settings/catalog.js、src/client-entry.js 内联镜像、test/helpers/contract.js。
 */
export const POOL_MAX = 8;

/** PX-006 条目级 proxyPin 三态枚举（与 test/helpers/contract.js、src/settings/catalog.js 同步）。 */
export const PROXY_PINS = Object.freeze({
  INHERIT: "inherit",
  DIRECT_ONLY: "directOnly",
  PROXY_ONLY: "proxyOnly",
});
export const PROXY_PIN_VALUES = Object.freeze(Object.values(PROXY_PINS));
/** PX-001 默认全局代理凭据引用名（POSIX 标识符）。 */
export const DEFAULT_GLOBAL_PROXY_REF = "search_chain_global_proxy";

/** 传输层释放语义码（src/transport.js fetch() 的 closed 分支）。 */
export const TRANSPORT_CODES = Object.freeze({
  RELEASED: "TRANSPORT_RELEASED",
});

/** SRH-001 仅用于搜索成功/取消展示与存储的终态词（非 reject 错误码，Refs #218）。 */
const SEARCH_LOG_DISPLAY_ENDS = new Set(["OK", "OK_EMPTY", "CANCELLED"]);

/** SRH-001 搜索记录合法终态白名单单源（Refs #218）。 */
export const SEARCH_LOG_ENDS = Object.freeze([
  ...SEARCH_LOG_DISPLAY_ENDS,
  ...Object.values(CHAIN_CODES),
  TRANSPORT_CODES.RELEASED,
  ...Object.values(CONFIG_CODES),
]);

/** SRH-001 reject 分支允许透传写入 end 的错误码白名单（从 SEARCH_LOG_ENDS 扣除三展示词派生，Refs #218）。 */
export const SEARCH_LOG_REJECT_CODES = Object.freeze(
  new Set(SEARCH_LOG_ENDS.filter((code) => !SEARCH_LOG_DISPLAY_ENDS.has(code))),
);

/**
 * SRH-006/007 warn 降级日志安全错误码封闭枚举白名单（Refs #218）。
 * 仅允许既定结构化错误码透传至宿主 warn.code，拒绝任意大写字符串或凭据/注入载荷。
 */
export const WARN_SAFE_CODES = Object.freeze(new Set([
  ...Object.values(ENTRY_CODES), // 条目级失败分类
  ...Object.values(FETCH_ENTRY_CODES), // fetch 预检拒绝码
  SKIPPED_NO_KEY, // 条目零出站跳过诊断标记（无凭据）
  SKIPPED_MIN_BUDGET, // 条目零出站跳过诊断标记（预算下限）
  ...Object.values(CHAIN_CODES), // 链级终态码
  ...Object.values(CONFIG_CODES), // 配置与 PAC 阶段码
  ...Object.values(FETCH_CODES), // fetch 接管终码
  ...Object.values(WEB_CODES), // WebError 终码
  ...Object.values(TRANSPORT_CODES), // 传输释放码
  "PAC_FETCH_FAILED", // 来源：src/transport.js PAC_CODES 本地导出错码
  "PAC_EVAL_FAILED", // 来源：src/transport.js PAC_CODES 本地导出错码
  "PAC_ROUTE_FAILED", // 来源：src/transport.js PAC_CODES 本地导出错码
  "PAC_ISOLATION_REQUIRED", // 来源：src/transport.js PAC_CODES 本地导出错码
  "SETTINGS_CONFLICT", // 来源：宿主 dsh-settings 乐观锁版本冲突错误码
  "CONFIG_CONFLICT", // 来源：src/settings/catalog.js CONFLICT_CODE
  "settings/conflict", // 来源：宿主 dsh-settings RPC 乐观锁冲突 wire 错误码
  "settings/invalid", // 来源：宿主 dsh-settings RPC 配置校验拒绝 wire 错误码
]));

const PASSTHROUGH_CODE_VALUES = new Set([
  ...Object.values(ENTRY_CODES),
  ...Object.values(CONFIG_CODES),
  TRANSPORT_CODES.RELEASED,
]);

/**
 * P1-1 透传判定：err 已带 ENTRY_CODES / CONFIG_CODES / TRANSPORT_RELEASED 之一的 code 时，
 * 传输层与适配器 fetch-catch 必须原样上抛，不得压成 ENTRY_NETWORK（FB-005 代理/直连归因与程序违约暴露）。
 * 无码错误（含宿主取消的无码 AbortError）返回 false，仍按既有分类走。
 */
export function carriesPassthroughCode(err) {
  return typeof err?.code === "string" && PASSTHROUGH_CODE_VALUES.has(err.code);
}

// #120 P1-1（sol 终评 · PR #126）：相位归属标记——PX-004「仅建连相位可改道」在真实网络面
// fail-closed：无「可证请求未写出」证据的 fetch 拒绝/正文读取失败，一律标记 post-connect
// （不可改道）。带显式码的合成台架/后端建连族错误保持无标记=沿用既有可改道码契约。
// 触发收敛面 src/search.js；标记来源=transport.mapFetchError、exa/bing 与 openai/gemini/deepseek
// 正文读取处、createProductionFetch 卸载拒绝处。Brave 将已定相正文失败归 BAD_RESPONSE、Tavily 归 BAD_RESPONSE，
// 均非改道触发码。Symbol.for：跨模块单例（零新增运行时 import 环）。
export const POST_CONNECT_PHASE = Symbol.for("dsh-fleetseek.postConnectPhase");

/** 标记错误为「建连相位之后/不可证相位」——失败归因不变，仅剥夺改道资格。 */
export function markPostConnectPhase(err) {
  if (err && typeof err === "object") {
    try {
      Object.defineProperty(err, POST_CONNECT_PHASE, { value: true, configurable: true });
    } catch {
      /* 冻结对象无法标记：上层按「拿不准=不升级」的 fail-closed 判定由标记缺失方默认放行，
         本仓库受控抛错面不存在冻结错误对象；出现即为程序违约，交由既有测试面暴露。 */
    }
  }
  return err;
}

export function isPostConnectPhase(err) {
  return Boolean(err) && typeof err === "object" && err[POST_CONNECT_PHASE] === true;
}

// ─── 响应体有界读取（PAC 与六家正文共用；BING-002 先例）────────────────────────────────────
// 流式主路超限即 reader.cancel 早停（tooLarge），退化路只能读后判长。超限不是异常：调用方据 tooLarge 归类。
// 放在 constants.js 而非独立模块：staging 测试只复制 backends/<name>.js 与 constants.js（见 classifier-*.test.js）。

/**
 * @param {unknown} response 含 body 流或 text() 的响应对象
 * @param {{ maxBytes?: number }} [opts]
 * @returns {Promise<{ text: string, tooLarge: boolean, limit: number, observedBytes: number }>}
 *   tooLarge=false：text 为完整正文；tooLarge=true：text 为空串，observedBytes 为已观测字节数（流式为下界）。
 */
export async function readBoundedText(response, { maxBytes = MAX_RESPONSE_BYTES } = {}) {
  const stream = response?.body;
  if (stream && typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const decoder = new TextDecoder("utf-8");
    let total = 0;
    let out = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
        total += bytes.byteLength;
        if (total > maxBytes) {
          await reader.cancel("body too large").catch(() => {});
          return { text: "", tooLarge: true, limit: maxBytes, observedBytes: total };
        }
        out += decoder.decode(bytes, { stream: true });
      }
      out += decoder.decode();
      return { text: out, tooLarge: false, limit: maxBytes, observedBytes: total };
    } catch (err) {
      // 读取异常：尽力终止底层流后原样上抛（cancel 失败不覆盖原因）。
      await reader.cancel(err).catch(() => {});
      throw err;
    }
  }

  const text = await response.text();
  // UTF-8 字节数 ≥ UTF-16 长度，故长度已超限即可直接判定，免去编码开销。
  if (text.length > maxBytes || utf8ByteLength(text) > maxBytes) {
    return { text: "", tooLarge: true, limit: maxBytes, observedBytes: utf8ByteLength(text) };
  }
  return { text, tooLarge: false, limit: maxBytes, observedBytes: utf8ByteLength(text) };
}

/** 超限诊断文本（不含正文内容，仅尺寸线索；CFG-003）。 */
export function bodyTooLargeMessage(limit) {
  return `响应体超出大小上限（${limit} 字节），已中止读取，按异常响应处理`;
}

function utf8ByteLength(text) {
  return new TextEncoder().encode(text).byteLength;
}

// ─────────────── 统一 secret 字段名闭集（读写闸/清理/保留面共享；Refs #88 #86；§7 合并合同②单源） ───────────────
// 递归清零依据：按字段名闭集匹配，不做值形态扫描（不按 URL/凭据形状猜值，避免误伤用户数据；
// 边界如实记录于 docs/specs/draft/config-write-gate.md PX 修订注）。
// 注册单元（单一事实源 = 本闭集，writeConfig / normalizeEntry 保留面 / finalizeOps / client-entry
// 两镜像 stripSecrets 全部引用同一判定）：
//  ① legacy secret 八名族（#86 stripSecrets 注册点，CFG-W-003，POOL 侧确认「闭集无需新增字段名」）；
//  ② globalProxy 字段名族（#88 全局代理明文；唯一豁免 = 精确键 globalProxy 持 POSIX 引用名）。
// #87 fetch key 明文族（§7-①）：fetchEntries 条目的 apiKey/api_key/key/secret/token/password/auth/authorization 字段与 legacy 八名族正则完全同形——注册为单位①的同名单元，无需追加正则；client-entry 两镜像 isSecretClosureKey 同步判定（零 import 约束下的镜像义务）。
const SECRET_KEY_LEGACY = /^(apikey|api_key|key|secret|token|password|auth|authorization)$/i;
const GLOBAL_PROXY_KEY = /^globalproxy/i;
const POSIX_CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const SECRET_KEY_CLOSURE = Object.freeze([SECRET_KEY_LEGACY, GLOBAL_PROXY_KEY]);

export function isSecretClosureKey(key) {
  return SECRET_KEY_CLOSURE.some((re) => re.test(String(key)));
}

/** 合法形态豁免：唯一合法键 globalProxy（精确名）持 POSIX 凭据引用名（引用存放合法、明文不合法）。
 * 导出：闭集豁免语义是共享 helper 契约面（#86/#87 注册同名单元时同口径引用）。 */
export function isLegitGlobalProxyRef(key, value) {
  return (
    String(key).toLowerCase() === "globalproxy" &&
    typeof value === "string" &&
    value.trim() !== "" &&
    POSIX_CREDENTIAL_REF.test(value.trim())
  );
}

/** 合法形态豁免（Refs #218）：searchLog[i].hops[j].key 为脱敏池序号对象 { index, size }，非明文凭据。 */
export function isLegitSearchLogKey(path, key, value) {
  return (
    Array.isArray(path) &&
    path.length === 4 &&
    path[0] === "searchLog" &&
    path[2] === "hops" &&
    key === "key" &&
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Number.isInteger(value.index) &&
    Number.isInteger(value.size) &&
    Object.keys(value).length === 2
  );
}

/**
 * 递归收集 user 层（任意深度、任意位置）命中 secret 闭集的字段路径。
 * 路径段：对象键原样、数组下标字符串化（与 ops path 形态一致）。
 * 数组元素本身不作键匹配（下标不是字段名）；仅递归进入嵌套对象/数组。
 */
export function secretClosurePaths(value, path = [], out = []) {
  if (value === null || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) secretClosurePaths(value[i], [...path, String(i)], out);
    return out;
  }
  for (const [k, v] of Object.entries(value)) {
    const p = [...path, k];
    if (isSecretClosureKey(k) && !isLegitGlobalProxyRef(k, v) && !isLegitSearchLogKey(path, k, v)) {
      // 第六批（Refs #88）：命中即将删除的父键→只输出父路径、不扫后代——父+子双 unset 会让
      // apply 在子条上重建已删父键（extra/password 清不掉；globalProxy={password:…} 先删后建 {}
      // 致终检抛错堵死保存）。与 stripSecretClosure 同口径，保证 ops 应用结果与剥离结果相等。
      out.push(p);
      continue;
    }
    if (v !== null && typeof v === "object") secretClosurePaths(v, p, out);
  }
  return out;
}

/** 递归剥离 secret 闭集命中字段（任意深度），返回新结构（writeConfig 保留面；Refs #88 第二批②）。 */
export function stripSecretClosure(value, path = []) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v, i) => stripSecretClosure(v, [...path, String(i)]));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (isSecretClosureKey(k) && !isLegitGlobalProxyRef(k, v) && !isLegitSearchLogKey(path, k, v)) continue;
    out[k] = stripSecretClosure(v, [...path, k]);
  }
  return out;
}
