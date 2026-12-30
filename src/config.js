// 配置、凭据与代理形状（CFG-001..004，SET-005，FB-003 默认值）。
// 只做校验、快照和 key 解析；不发起网络请求，不写宿主全局代理。
//
// WP1 整合轮（feat/2-config-transport，与 main 93b99f4 取并集、以 main 语义为准绳）：
//   - normalizeConfig / readConfig / writeConfig 的校验严格度、错误码（CONFIG_INVALID /
//     CONFIG_SAVE_FAILED）、深冻结与快照不变全部对齐 main 终审语义。
//   - 保留 WP1 独有增量：导出 normalizeProxy（校验语义与 main 一致）、常量再导出面、
//     resolveEntryApiKey 的「停用条目直接 null、零凭据读取」护栏。
//   - 唯一刻意偏离 main 处：writeConfig 的 catch 不附宿主 cause——宿主报错可能回显被拒
//     负载（含明文 key），CFG-003 与 WP1 oracle（config-transport-gaps.test.js）断言
//     返回错误不可达任何秘密（含经 cause 属性）。错误码与文本仍取 main。
//   - 常量面改自主线 constants.js 再导出（移除旧本地镜像，值单一事实源）。
import {
  CONFIG_CODES,
  DEFAULT_HANDSHAKE_TIMEOUT,
  DEFAULT_TIMEOUT_MS,
  FETCH_CONFIG_KEYS,
  FETCH_CODES,
  FETCH_CAPABLE_SUPPLIERS,
  FETCH_TOOL_TYPES,
  FETCH_TYPE_BY_SUPPLIER,
  HANDSHAKE_TIMEOUT_MODES,
  KEY_ENV_BY_TYPE,
  KEYLESS_TYPES,
  LEGACY_YAML_SUPPLIERS,
  POOL_MAX,
  PROXY_PINS,
  PROXY_PIN_VALUES,
  TOOL_TYPES,
  TRUSTED_ENV_KEYS,
  isLegitGlobalProxyRef,
  isSecretClosureKey,
  WEB_CODES,
  supplierOfToolType,
  stripSecretClosure,
} from "./constants.js";

// WP1 导出增量：常量面（值以主线 constants.js 为单一事实源）。
// #87 增量：fetch 面常量族再导出（FETCH_TOOL_TYPES / FETCH_CONFIG_KEYS / FETCH_CODES / WEB_CODES）。
export {
  TOOL_TYPES,
  KEY_ENV_BY_TYPE,
  KEYLESS_TYPES,
  POOL_MAX,
  TRUSTED_ENV_KEYS,
  LEGACY_YAML_SUPPLIERS,
  CONFIG_CODES,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_HANDSHAKE_TIMEOUT,
  HANDSHAKE_TIMEOUT_MODES,
  PROXY_PINS,
  PROXY_PIN_VALUES,
  FETCH_TOOL_TYPES,
  FETCH_CONFIG_KEYS,
  FETCH_CODES,
  WEB_CODES,
};

/** 配置类错误：携带 CONFIG_CODES 之一的 code，message 不含任何凭据。 */
export class ConfigError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "ConfigError";
    this.code = code;
  }
}

const SECRET_FIELD = /^(apikey|api_key|key|secret|token|password|auth|authorization)$/i;
// §7 合同①键集并集（Refs #88 #86）：#86 credentialRefs 族 + #88 proxyPin 族并列；任一面板保存不得清他包字段。
// P2b（sol-87 同源钉）：未知字段透传谓词 = `HANDLED_ENTRY_FIELDS 含 k || SECRET_FIELD.test(k)`，与 client-entry.js 孪生面同一判据源——改本处字段集/正则须同步孪生面（search+fetch entry 未知字段透传零漂移）。
const POSIX_CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;
// #246→#248 孪生面协调注（已闭环）：useForFetch 已同步摘入两侧 HANDLED 清单（本读闸 Set + client-entry
// 面板数组），面板侧 draftFrom/toOps 已显式处理（缺省不实体化：省略=不写键），#246 时期的「未知布尔
// 透传」中间态已随 #248 落地转正（ft-248 字节钉、ft-246 反缺席钉承接）。改本字段集仍须同步孪生面。
const HANDLED_ENTRY_FIELDS = new Set(["id", "type", "name", "enabled", "credentialRef", "credentialRefs", "proxy", "proxyPin", "minBudgetMs", "useForFetch"]);
// sol-87b 案2/批3③（lead 裁决）：fetch 条目字段集（孪生 client-entry.js 同形；改一处须同步另一处）——
// HANDLED = fetch 条目接纳字段（D-FT1 冻结分离：不含搜索条目的池/pin）；
// SIBLING = 搜索条目专用（proxyPin/credentialRefs）——两闸显式拒（不得整键丢弃静默吞）。
const FETCH_ENTRY_HANDLED_FIELDS = new Set(["id", "type", "name", "enabled", "credentialRef", "proxy"]);
const FETCH_ENTRY_SIBLING_FIELDS = new Set(["proxyPin", "credentialRefs"]);

// #302 PARA-006：并行三键（parallel / parallelMaxProviders / parallelMinResults）读侧判据——
// lead 裁决冻结（2026-12-15，test/para-config-gate-302.test.js 头注同源）：parallel 三态枚举、
// maxProviders 正整数 1–CAP、minResults 正整数无上限；违规 = ConfigError(CONFIG_INVALID) 携
// fieldFamily="parallel"（**单一族名覆盖三键**）。判据在顶层键存在性不在值内容（反例格：
// 条目 id="parallel" 零触发，#88 反例同款）。面板孪生面 client-entry.js 为经典脚本零 import，
// 须镜像同值同文案（FETCH_TOOL_TYPES 镜像纪律同族——改此处须同步另一处）。
const PARALLEL_MODES = ["off", "auto", "always"];
// 并行渠道数上限 = 5（PARA-001 Elasticsearch max_concurrent_shard_requests=5 并发取证，#302 §7 取证纪律）。
const PARALLEL_MAX_PROVIDERS_CAP = 5;

/**
 * POOL-001/003/010（#86）凭据池双闸读侧：credentialRefs 形态裁决（写闸镜像在 client-entry
 * contract.normalizeEntry，文案与检查序必须逐字一致——两闸双向全等由 pool-oracle-gates 钉）。
 * 检查序：互斥 → 免 key → 数组 → 上限 → 元素 → trim 去重。
 * @returns {string[]|undefined} trim 后原序引用；空/缺省返回 undefined（省略该键）。
 */
function normalizeCredentialRefs(rawRefs, { where, type, hasCredentialRef }) {
  if (rawRefs === undefined) return undefined;
  const isArray = Array.isArray(rawRefs);
  if (hasCredentialRef && isArray && rawRefs.length > 0) {
    throw invalid(`${where}.credentialRef 与 credentialRefs 互斥（两字段不得共存，请保留其一）`, "credentialRefs");
  }
  if (KEYLESS_TYPES.includes(type) && isArray && rawRefs.length > 0) {
    throw invalid(`${where} ${type} 类型免 key，不得配置 credentialRefs`, "credentialRefs");
  }
  if (!isArray) {
    throw invalid(`${where}.credentialRefs 必须是数组（0–${POOL_MAX} 个凭据引用名）`, "credentialRefs");
  }
  if (rawRefs.length > POOL_MAX) {
    throw invalid(`${where}.credentialRefs 超出池上限：实际 ${rawRefs.length} 个，上限 ${POOL_MAX} 个`, "credentialRefs");
  }
  const refs = [];
  for (let j = 0; j < rawRefs.length; j += 1) {
    const el = rawRefs[j];
    if (typeof el !== "string" || el.trim() === "") {
      throw invalid(`${where}.credentialRefs[${j}] 必须是非空白字符串（凭据引用名）`, "credentialRefs");
    }
    refs.push(el.trim());
  }
  for (let j = 0; j < refs.length; j += 1) {
    for (let k = 0; k < j; k += 1) {
      if (refs[j] === refs[k]) {
        throw invalid(`${where}.credentialRefs[${j}] 与池内其他元素 trim 后重复（池内引用重复）`, "credentialRefs");
      }
    }
  }
  return refs.length > 0 ? refs : undefined;
}

// sol 第三轮（Refs #88）：新契约字段族违规的结构化标记（写闸分叉判据）——fieldFamily 为
// "credentialRefs" | "proxyEscalation" | "globalProxy" | "proxyPin" 之一；legacy 违规不带该属性。
// 分叉按结构化标记而非文案关键词（反例钉：合法条目 id="proxyPin" 撞 legacy 重复 id 文案不得误分叉）。
function invalid(message, family) {
  const e = new ConfigError(CONFIG_CODES.INVALID, message);
  if (family !== undefined) e.fieldFamily = family;
  return e;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/**
 * #246（#221，DR-3/DR-4）useForFetch × fetch-capable 判据（单一事实源 =
 * constants.js FETCH_CAPABLE_SUPPLIERS / KEYLESS_TYPES）。读闸（normalizeEntry）与写闸
 * （checkFetchWriteGate → zod validate 织入）共用，两闸同文案；调用方须先确认
 * useForFetch === true 且 type 为字符串。返回非法文案（不抛），由调用方决定 invalid 形态。
 */
function useForFetchIncapacity(type, where) {
  if (KEYLESS_TYPES.includes(type)) {
    return `${where}.useForFetch 不能用于免 key 类型 "${type}"——免 key 供应商无提取能力，不可用于获取网页`;
  }
  const supplier = supplierOfToolType(type);
  if (!FETCH_CAPABLE_SUPPLIERS.includes(supplier)) {
    return `${where}.useForFetch 不能用于类型 "${type}"（供应商 "${supplier}" 无提取能力）——当前可用于获取网页：${FETCH_CAPABLE_SUPPLIERS.join(" / ")}`;
  }
  return undefined;
}

function throwIfNotFetchCapable(type, where) {
  const msg = useForFetchIncapacity(type, where);
  if (msg !== undefined) throw invalid(msg, "useForFetch");
}

function assertHttpUrl(text, where, family) {
  let u;
  try {
    u = new URL(text);
  } catch {
    throw invalid(`${where} 必须是绝对 HTTP(S) URL`, family);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw invalid(`${where} 必须是 HTTP(S) URL`, family);
  }
}

/**
 * CFG-001：proxy 为 string（HTTP(S) 代理 URL）| { pac } | 省略/空白=直连。
 * WP1 导出面：where 为条目位置前缀（如 "entries[0]"，内部调用传入）；缺省时文案以 "proxy" 开头。
 */
/** CFG-001 代理三形态校验。family（可选）：违规打字段族标（sol-87b 批2②：fetch 条目
 * 传入 "fetch" → validate 分叉走新契约 throw 形；搜索面不传，行为零变化）。 */
export function normalizeProxy(raw, where, family) {
  const w = where ? `${where}.proxy` : "proxy";
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (s === "") return undefined;
    assertHttpUrl(s, w, family);
    return s;
  }
  if (isPlainObject(raw) && Object.keys(raw).length === 1 && typeof raw.pac === "string") {
    const pac = raw.pac.trim();
    if (pac === "") throw invalid(`${w}.pac 不得为空白`, family);
    assertHttpUrl(pac, `${w}.pac`, family);
    return { pac };
  }
  throw invalid(`${w} 形态非法（须为代理 URL 字符串或 { pac }）`, family);
}

function normalizeEntry(raw, index) {
  const where = `entries[${index}]`;
  if (!isPlainObject(raw)) throw invalid(`${where} 必须是对象`);
  if (typeof raw.id !== "string" || raw.id.trim() === "") throw invalid(`${where}.id 必须是非空字符串`);
  if (typeof raw.type !== "string" || !TOOL_TYPES.includes(raw.type)) {
    throw invalid(`${where}.type 不是已知工具类型`);
  }
  const name = raw.name === undefined ? raw.type : raw.name;
  if (typeof name !== "string") throw invalid(`${where}.name 必须是字符串`);
  const enabled = raw.enabled === undefined ? true : raw.enabled;
  if (typeof enabled !== "boolean") throw invalid(`${where}.enabled 必须是布尔值`);

  const out = { id: raw.id.trim(), type: raw.type, name, enabled };

  if (raw.credentialRef !== undefined && raw.credentialRef !== null && raw.credentialRef !== "") {
    if (typeof raw.credentialRef !== "string" || raw.credentialRef.trim() === "") {
      throw invalid(`${where}.credentialRef 非法`);
    }
    out.credentialRef = raw.credentialRef.trim();
  }
  // POOL-001/003/010：credentialRefs 池形态（旧形态 credentialRef 单引用行为零变化；
  // 合法空数组等同省略——旧形态条目不得被注入 credentialRefs 键）。
  const refs = normalizeCredentialRefs(raw.credentialRefs, {
    where,
    type: raw.type,
    hasCredentialRef: out.credentialRef !== undefined,
  });
  if (refs !== undefined) out.credentialRefs = refs;
  const proxy = normalizeProxy(raw.proxy, where);
  if (proxy !== undefined) out.proxy = proxy;

  let proxyPin = PROXY_PINS.INHERIT;
  if (raw.proxyPin !== undefined) {
    if (typeof raw.proxyPin !== "string" || !PROXY_PIN_VALUES.includes(raw.proxyPin)) {
      throw invalid(`${where}.proxyPin 必须是 "inherit" | "directOnly" | "proxyOnly"`, "proxyPin");
    }
    proxyPin = raw.proxyPin;
  }
  // #120 PX-006 双态演化 + #142 修订注②：开=inherit/省略（输出省略该键）、关=directOnly；proxyOnly
  // 退役为读兼容存量值（不再由 UI 写入）。组合裁决：directOnly + 自有 proxy（固定字符串形与 PAC 对象形
  // 同域，#142 推翻「PAC 拒绝任何显式钉值」）合法化（关态=仅走自有路径）；proxyOnly + 自有 proxy
  // 维持互斥（强制全局与自有矛盾格，含 PAC）。
  if (proxy !== undefined && proxyPin !== PROXY_PINS.INHERIT) {
    const legal = proxyPin === PROXY_PINS.DIRECT_ONLY;
    if (!legal) {
      throw invalid(
        `${where}.proxyPin 与条目自有 proxy 互斥（自有代理条目（含 PAC 形）仅允许 inherit 或 directOnly；proxyOnly 强制全局与自有代理矛盾）`,
        "proxyPin",
      );
    }
  }
  // PX-006 验收4：默认值不实体化——显式 "inherit" 与省略归一化输出同构（均省略键）。
  if (proxyPin !== PROXY_PINS.INHERIT) out.proxyPin = proxyPin;

  // #197（Refs #195/#197）：条目级最小预算下限 minBudgetMs（可选正整数毫秒；缺省不实体化=禁用）。
  // 正整数校验与全局 timeoutMs 同纪律；违规为新契约字段族（fieldFamily 标记 → 面板 validate
  // throw 分叉，proxyPin/handshakeTimeout 同族）。消费面 FB-003 零出站门见 src/search.js。
  if (raw.minBudgetMs !== undefined) {
    if (!Number.isSafeInteger(raw.minBudgetMs) || raw.minBudgetMs <= 0) {
      throw invalid(`${where}.minBudgetMs 必须是正整数毫秒（缺省=禁用条目预算下限）`, "minBudgetMs");
    }
    out.minBudgetMs = raw.minBudgetMs;
  }

  // #246（#221，DR-3）统一条目模型：搜索条目「用于获取网页」开关 useForFetch（可选布尔）。
  // 缺省不实体化（proxyPin/minBudgetMs 同款纪律）：显式 false 与省略归一化输出同构（均省略键）。
  // 非布尔 = 新契约字段族（"useForFetch" 打标 → 面板 validate throw 分叉，minBudgetMs 同族）；
  // true × 非 fetch-capable 供应商（bing 等免 key 类型恒含内）拒绝——两闸同判据源：
  // 读闸此处（normalizeEntry）、写闸 checkFetchWriteGate，文案同源 helper 逐字一致（两闸同文钉）。
  if (raw.useForFetch !== undefined) {
    if (typeof raw.useForFetch !== "boolean") {
      throw invalid(`${where}.useForFetch 必须是布尔值（缺省=不用于获取网页）`, "useForFetch");
    }
    if (raw.useForFetch === true) {
      throwIfNotFetchCapable(raw.type, where);
      out.useForFetch = true;
    }
  }

  // 其余参数只保留原始标量；对象与明文 key 字段一律丢弃（CFG-003：明文 key 不落盘）。
  // §7 合同②（Refs #88 #86）：保留面跳过判定用统一闭集（legacy 八名族 ∪ globalProxy 族，合法引用豁免）——
  // 条目级 globalProxyUrl 等未知标量明文不再经 normalized 透传（readConfig→writeConfig round-trip 零留存）。
  // P2b 同源谓词（见 HANDLED_ENTRY_FIELDS 定义处注释）：与 client-entry 孪生面同一判据源。
  for (const [k, v] of Object.entries(raw)) {
    if (HANDLED_ENTRY_FIELDS.has(k) || (isSecretClosureKey(k) && !isLegitGlobalProxyRef(k, v))) continue;
    if (["string", "number", "boolean"].includes(typeof v)) out[k] = v;
  }
  return out;
}

function normalizeGlobalProxyRef(raw) {
  if (raw === undefined || raw === "") return undefined;
  if (typeof raw !== "string") {
    throw invalid("globalProxy 只允许保存凭据引用名（禁止非字符串或 null），请改由设置面板保存全局代理地址", "globalProxy");
  }
  const s = raw.trim();
  if (s === "") {
    throw invalid("globalProxy 不得为空白字符串（未配置请省略，或在设置面板保存）", "globalProxy");
  }
  if (s.includes("://") || s.includes("@")) {
    throw invalid("globalProxy 只允许保存凭据引用名（禁止明文代理 URL），请改由设置面板保存全局代理地址", "globalProxy");
  }
  if (!POSIX_CREDENTIAL_REF.test(s)) {
    throw invalid("globalProxy 只允许保存 POSIX 凭据引用名（禁止明文地址或非法字符），请改由设置面板保存全局代理地址", "globalProxy");
  }
  return s;
}

/**
 * #87 FT-009 fetch 条目规范化（读闸/写闸共用）。
 * 读闸 credentialRef 可缺省（执行期按 FB-001 跳过）；写闸的 keyless 拒绝在 writeConfig 预检
 * （FT-009#2：免 key 形态不得落盘，文案含 key/凭据）。proxy 复用 CFG-001 三形态
 * （sol-87b 批2②：fetch 面传入 family="fetch"，违规走 validate 新契约 throw 形）。
 * 未知字段面（sol-87b 案2/批3③ lead 裁决）：兄弟族键（proxyPin/credentialRefs = 搜索条目
 * 专用）显式拒；其余未知字段整键丢弃（两闸同形，不建第三形态）；合法引用豁免族不受影响。
 */
function normalizeFetchEntry(raw, index) {
  const where = `fetchEntries[${index}]`;
  if (!isPlainObject(raw)) throw invalid(`${where} 必须是对象`, "fetch");
  if (typeof raw.id !== "string" || raw.id.trim() === "") throw invalid(`${where}.id 必须是非空字符串`, "fetch");
  if (typeof raw.type !== "string" || !FETCH_TOOL_TYPES.includes(raw.type)) {
    throw invalid(`${where}.type 不是已知 fetch 类型（当前支持 ${FETCH_TOOL_TYPES.join(" / ")}）`, "fetch");
  }
  const name = raw.name === undefined ? raw.type : raw.name;
  if (typeof name !== "string") throw invalid(`${where}.name 必须是字符串`, "fetch");
  const enabled = raw.enabled === undefined ? true : raw.enabled;
  if (typeof enabled !== "boolean") throw invalid(`${where}.enabled 必须是布尔值`, "fetch");

  const out = { id: raw.id.trim(), type: raw.type, name, enabled };

  if (raw.credentialRef !== undefined && raw.credentialRef !== null && raw.credentialRef !== "") {
    if (typeof raw.credentialRef !== "string" || raw.credentialRef.trim() === "") {
      throw invalid(`${where}.credentialRef 非法`, "fetch");
    }
    out.credentialRef = raw.credentialRef.trim();
  }
  const proxy = normalizeProxy(raw.proxy, where, "fetch");
  if (proxy !== undefined) out.proxy = proxy;
  // sol-87b 批3③（lead 裁决）：兄弟族键（搜索条目专用，D-FT1 冻结分离——fetch 条目不收
  // pin/pool，④ 非缺陷仅显式化）显式拒——安全意图字段永不静默吞（不得整键丢弃）。
  for (const k of FETCH_ENTRY_SIBLING_FIELDS) {
    if (Object.hasOwn(raw, k)) {
      throw invalid(`${where}.${k} 是搜索条目专用字段，fetch 条目不接受（D-FT1：fetch 条目不收 pin/pool 键）`, "fetch");
    }
  }
  // sol-87b 案2（lead 裁决）：未知字段整键丢弃（scalar/对象/数组均不透传，两闸同形，不建第三
  // 形态）；合法引用豁免族不受影响（唯一合法形态 = 精确键 globalProxy 持 POSIX 凭据引用名——
  // 引用是数据非明文，round-trip 零留存）；明文 key 字段读闸静默丢弃（CFG-003 同源），
  // 写闸预检先行拒绝（FT-007#2）。
  for (const [k, v] of Object.entries(raw)) {
    if (FETCH_ENTRY_HANDLED_FIELDS.has(k)) continue;
    if (isSecretClosureKey(k) && isLegitGlobalProxyRef(k, v)) out[k] = v;
  }
  return out;
}

/** fetch 腿类型 → 供应商（FETCH_TYPE_BY_SUPPLIER 反向；派生视图与 legacy 归并的同供应商判据）。 */
const SUPPLIER_BY_FETCH_TYPE = Object.freeze(
  Object.fromEntries(Object.entries(FETCH_TYPE_BY_SUPPLIER).map(([supplier, type]) => [type, supplier])),
);

/**
 * legacy fetchEntries（raw.fetchEntries）规范化 + 重复 id 深检（FT-007#1b）。
 * #246（#221）抽出单源：normalizeConfig 归并面与 writeConfig **盘形态**共用——写路面盘上恒为
 * 本形态（legacy-only），派生视图永不回写。undefined → []（键缺失=无 legacy 条目）。
 */
function normalizeLegacyFetchEntries(rawFetchEntries) {
  if (rawFetchEntries === undefined) return [];
  if (!Array.isArray(rawFetchEntries)) throw invalid("fetchEntries 必须是数组", "fetch");
  const out = rawFetchEntries.map((e, i) => normalizeFetchEntry(e, i));
  const seen = new Set();
  for (const e of out) {
    if (seen.has(e.id)) throw invalid(`fetchEntries 中 id 重复：${e.id}`, "fetch");
    seen.add(e.id);
  }
  return out;
}

/**
 * 校验并规范化已保存形状（CFG-004）。非法输入抛 ConfigError(CONFIG_INVALID)。
 * 缺省：entries=[]、useOfficialDeepSeekSearch=true（SET-005）、timeoutMs=25000（FB-003）、
 * proxyEscalation 省略（PX-001 #120：省略=默认开，输出不实体化）、globalProxy 省略；
 * #87：fetch 三键校验恒执行（非法即 CONFIG_INVALID，FT-007#1b），输出条件化——输入未携带的键
 * 不进输出（CFG-004 落盘=输出 ∩ FT-007#3 未触碰零新键）；缺键默认由消费面承担（FT-003#1）。
 * #302：并行三键（parallel/parallelMaxProviders/parallelMinResults）条件实体化——缺省省略输出
 * 省略（parallel 省略=off 归消费面默认，#120 默认值不落盘同款口径）；显式合法值原样实体化
 * （显式 "off" 亦可审计）；非法（含 null）抛 fieldFamily="parallel"（PARA-006，handshakeTimeout
 * 同族纪律）。三键不入 OWN_CONFIG_KEYS（#175 摘出裁决同族：省略≠删除、显式携带才覆写）。
 */
export function normalizeConfig(raw) {
  if (raw === undefined || raw === null) raw = {};
  if (!isPlainObject(raw)) throw invalid("配置必须是对象");

  const rawEntries = raw.entries === undefined ? [] : raw.entries;
  if (!Array.isArray(rawEntries)) throw invalid("entries 必须是数组");
  const entries = rawEntries.map((e, i) => normalizeEntry(e, i));
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) throw invalid(`entries 中 id 重复：${e.id}`);
    seen.add(e.id);
  }

  const useOfficial = raw.useOfficialDeepSeekSearch === undefined ? true : raw.useOfficialDeepSeekSearch;
  if (typeof useOfficial !== "boolean") throw invalid("useOfficialDeepSeekSearch 必须是布尔值");

  const timeoutMs = raw.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : raw.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw invalid("timeoutMs 必须是正整数毫秒");
  }

  // #120 PX-001（二轮）：默认翻转——省略=默认开且输出省略该键（默认值不落盘不实体化）；
  // 显式布尔原样保留（kill-switch 意图可审计）；类型判定不变（非布尔含 null 仍 CONFIG_INVALID）。
  let proxyEscalation;
  if (raw.proxyEscalation !== undefined) {
    if (typeof raw.proxyEscalation !== "boolean") {
      throw invalid("proxyEscalation 必须是布尔值", "proxyEscalation");
    }
    proxyEscalation = raw.proxyEscalation;
  }

  const globalProxy = normalizeGlobalProxyRef(raw.globalProxy);
  // #120 PX-001 验收2/3：组合拒绝废止——「显式 true+无引用」合法化（PX-009 矩阵第 5 行=PX-002a 零改道）；
  // 「无键+无引用」a 态静默合法（能力未置备）。

  // #87 fetch 面三键（FT-003#1 缺省即默认；FT-002#3/FT-007#1b 非法形态 CONFIG_INVALID）。
  const fetchTakeover = raw.fetchTakeover === undefined ? false : raw.fetchTakeover;
  if (typeof fetchTakeover !== "boolean") throw invalid("fetchTakeover 必须是布尔值", "fetch");
  const legacyFetchEntries = normalizeLegacyFetchEntries(raw.fetchEntries);
  // #246（#221，DR-3；正式契约 = FT-007 修订注 / fetch-v040-oracle §3，2026-12-08 规格包）
  // fetchEntries 输出 = **运行期派生视图**（消费面 provider/chain 只读此面；盘形态恒 legacy-only，
  // 写路只写 entries[].useForFetch、永不回写 fetchEntries——零迁移、未操作前后逐字节不变）：
  //   ① canonical：entries 原序筛 useForFetch===true（**不看搜索 enabled**——FT-004 修订注：enabled
  //     是搜索腿总开关、与 fetch 腿正交互不覆盖，A2「搜索关/fetch 开仍可 fetch」；type =
  //     FETCH_TYPE_BY_SUPPLIER[供应商]；credentialRef 直通搜索条目引用——池形态取**池首把、0.4.0
  //     不轮替**（CFG-002 修订注：统一条目下共 key 首层 = 条目自身引用，零新凭据命名空间）；
  //     proxy/proxyPin 随条目透传 = 同条目同网络路径）；
  //   ② legacy：raw.fetchEntries 原序**逐条并入视图尾部**——同 id 跨数组独立、**不按 type/ref
  //     隐性去重**（fetch-v040-oracle §3「确定顺序」；enabled!==false 的筛除在链尝试面执行，视图
  //     面保持与盘形态逐位一致，sol87 案2/批3③ 两闸 deepEqual 钉与 FT-004#4 钉持续成立）；
  //   ③ 共 key 探测层（CFG-002 修订注「legacy 追加首层探测同供应商搜索条目引用后仍按原层序」）：
  //     legacy 视图条目挂 sharedSearchRefs = 同供应商（搜索 type 口径）首个搜索条目的池首把引用，
  //     chain resolveFetchKey 在 savedRef **之前**探测该层——真宿主 legacy 斜杠引用恒语法未命中，
  //     账户 key 经此层与搜索侧自然汇合；canonical 条目该层即自身 credentialRef（视图已直通）。
  // 实体化 = 输入携带 legacy 键 或 canonical 派生非空（CFG-004 输出面语义不变，缺键消费面默认）。
  const fetchView = [];
  let canonicalFetchCount = 0;
  for (const e of entries) {
    if (e.useForFetch !== true) continue;
    canonicalFetchCount += 1;
    const ve = {
      id: e.id,
      type: FETCH_TYPE_BY_SUPPLIER[supplierOfToolType(e.type)],
      name: e.name,
      enabled: true, // fetch 腿在位判据 = useForFetch 开关本身（与搜索 enabled 正交，FT-004 修订注）
    };
    const ref = e.credentialRef ?? (Array.isArray(e.credentialRefs) ? e.credentialRefs[0] : undefined);
    if (ref !== undefined) ve.credentialRef = ref;
    if (e.proxy !== undefined) ve.proxy = e.proxy;
    if (e.proxyPin !== undefined) ve.proxyPin = e.proxyPin;
    fetchView.push(ve);
  }
  // 同供应商池首把表（③ 共 key 探测层判据；原序首个带引用搜索条目，搜索 enabled 亦不参判）。
  const poolHeadBySupplier = new Map();
  for (const e of entries) {
    const sup = supplierOfToolType(e.type);
    if (poolHeadBySupplier.has(sup)) continue;
    const ref = e.credentialRef ?? (Array.isArray(e.credentialRefs) ? e.credentialRefs[0] : undefined);
    if (ref !== undefined) poolHeadBySupplier.set(sup, ref);
  }
  for (const le of legacyFetchEntries) {
    const shared = poolHeadBySupplier.get(SUPPLIER_BY_FETCH_TYPE[le.type]);
    if (shared !== undefined && shared !== le.credentialRef) {
      le.sharedSearchRefs = [shared]; // 内存视图追加解析层——永不落盘（writeConfig 盘形态走 normalizeLegacyFetchEntries 原形）
    }
    fetchView.push(le); // legacy 逐条原样并入（不去重、不合并——§3 确定顺序）
  }
  const fetchOfficialFallback = raw.fetchOfficialFallback === undefined ? true : raw.fetchOfficialFallback;
  if (typeof fetchOfficialFallback !== "boolean") throw invalid("fetchOfficialFallback 必须是布尔值", "fetch");
  // OSB-004（Refs #152）：无隔离远程 PAC 求值放行——fetchTakeover 同族懒持久（缺省不落盘，存量配置形状
  // 不变）；内存缺省 = false（默认拒），显式布尔才进输出，非布尔 CONFIG_INVALID。
  if (raw.allowUnsandboxedPac !== undefined && typeof raw.allowUnsandboxedPac !== "boolean") {
    throw invalid("allowUnsandboxedPac 必须是布尔值", "allowUnsandboxedPac");
  }
  // #196（Refs #195/#196）：handshakeTimeout 三态——显式合法值原样保留（配置意图可审计，
  // proxyEscalation「显式值即意图」同款纪律）；缺键不实体化（缺省 relaxed 归消费面读取，
  // 见 search.js 快照消费——#120 默认值不落盘纪律）；枚举外值（含 null/数字/大小写）→
  // CONFIG_INVALID，新契约字段族 "handshakeTimeout" 打标（面板 validate 走 throw 分叉）。
  if (raw.handshakeTimeout !== undefined) {
    if (typeof raw.handshakeTimeout !== "string" || !HANDSHAKE_TIMEOUT_MODES.includes(raw.handshakeTimeout)) {
      throw invalid('handshakeTimeout 必须是 "off" | "relaxed" | "strict" 之一', "handshakeTimeout");
    }
  }
  // #302 PARA-006：并行三键条件实体化（handshakeTimeout/proxyEscalation 同款纪律）——缺省=不
  // 实体化（parallel 省略=off，消费面默认）；显式合法值原样保留（渠道意图可审计，显式 "off"
  // 与缺省省略是两个不同状态）；枚举外/非正整数/超界（含 null）→ CONFIG_INVALID 携
  // fieldFamily="parallel"（单一族名覆盖三键 → 面板 validate throw 分叉，#196 同族纪律）。
  // 判据在顶层键存在性不在值内容：条目 id="parallel" 撞族名零触发（反例格 M1-e 钉）。
  if (raw.parallel !== undefined) {
    if (typeof raw.parallel !== "string" || !PARALLEL_MODES.includes(raw.parallel)) {
      throw invalid('parallel 必须是 "off" | "auto" | "always" 之一（省略=off）', "parallel");
    }
  }
  if (raw.parallelMaxProviders !== undefined) {
    if (!Number.isInteger(raw.parallelMaxProviders) || raw.parallelMaxProviders < 1 || raw.parallelMaxProviders > PARALLEL_MAX_PROVIDERS_CAP) {
      throw invalid(`parallelMaxProviders 必须是 1–${PARALLEL_MAX_PROVIDERS_CAP} 的正整数（并行渠道数上限）`, "parallel");
    }
  }
  if (raw.parallelMinResults !== undefined) {
    if (!Number.isInteger(raw.parallelMinResults) || raw.parallelMinResults < 1) {
      throw invalid("parallelMinResults 必须是正整数（快停门槛，无上限）", "parallel");
    }
  }
  const out = {
    entries,
    useOfficialDeepSeekSearch: useOfficial,
    timeoutMs,
  };
  if (proxyEscalation !== undefined) out.proxyEscalation = proxyEscalation;
  if (globalProxy !== undefined) out.globalProxy = globalProxy;
  if (Object.hasOwn(raw, "fetchTakeover")) out.fetchTakeover = fetchTakeover;
  if (Object.hasOwn(raw, "fetchEntries") || canonicalFetchCount > 0) out.fetchEntries = fetchView;
  if (Object.hasOwn(raw, "fetchOfficialFallback")) out.fetchOfficialFallback = fetchOfficialFallback;
  if (Object.hasOwn(raw, "allowUnsandboxedPac")) out.allowUnsandboxedPac = raw.allowUnsandboxedPac;
  if (Object.hasOwn(raw, "handshakeTimeout")) out.handshakeTimeout = raw.handshakeTimeout;
  // #302 条件实体化输出：输入携带才进输出（缺省省略输出省略——M1-d 反向哨兵；显式 "off" 实体化可审计）。
  if (Object.hasOwn(raw, "parallel")) out.parallel = raw.parallel;
  if (Object.hasOwn(raw, "parallelMaxProviders")) out.parallelMaxProviders = raw.parallelMaxProviders;
  if (Object.hasOwn(raw, "parallelMinResults")) out.parallelMinResults = raw.parallelMinResults;
  return out;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/**
 * 读取冻结快照（CFG-004）。settings = { editor, entry, current() }。
 * 快照与宿主当前对象脱钩；后续保存不改变已读出的快照。
 */
export function readConfig(settings) {
  const current = settings.current();
  return deepFreeze(normalizeConfig(structuredClone(current ?? {})));
}

/**
 * 本插件在 override 层自有的顶层配置键——normalizeConfig **恒实体化**输出的键集；写入时整体替换
 * （删除-覆写等价），其余键（未知/他插件）保留。
 * #175 条目1（Refs #175）：proxyEscalation/globalProxy 摘出本面——两者是条件实体化键（省略=不
 * 进输出），留在删除面即「输入省略即从 override 层删除盘上既有值」，与 fetch 三键「省略≠删除」
 * （sol-87b 批2① lead 裁决，见 writeConfig 内注释）不对称，并与 #142 裁决③（存量显式 false 仍
 * 生效）相悖。摘出后与 fetch 三键同机制：merged 盘值天然留存、normalized 显式携带才覆写；
 * 盘上无键且输入省略 = 零新键（FT-007#3 对称面）。键级删除不经 writeConfig（宿主 editor raw 层面）。
 */
export const OWN_CONFIG_KEYS = Object.freeze([
  "entries",
  "useOfficialDeepSeekSearch",
  "timeoutMs",
]);

/**
 * #87 FT-007#2/FT-009#2 写闸预检（新契约字段族=预检抛错，lead 裁决 PR #104；
 * 同 #88 PX 修订注所立分叉规则——legacy 字段违规仍走 normalizeConfig 返回 CONFIG_INVALID）。
 * 在 editor.edit 之前执行：拒绝时磁盘零变化。文案不含任何 key 值（CFG-003）。
 */
export function checkFetchWriteGate(input) {
  if (input === undefined || input === null || typeof input !== "object" || Array.isArray(input)) return;
  // #246（#221，DR-3）写闸新拒格：搜索条目 useForFetch × fetch-capable（本函数织入真实 zod
  // validate 缝 = 写闸；读闸 normalizeEntry 同判据源同文案，helper 单源）。形态面（useForFetch
  // 非布尔 / type 非法 / 条目非对象）归 schema 类型面与读闸深检，本闸只裁明确拒绝形态。
  const rawEntries = input.entries;
  if (Array.isArray(rawEntries)) {
    for (let i = 0; i < rawEntries.length; i += 1) {
      const e = rawEntries[i];
      if (e === null || typeof e !== "object" || Array.isArray(e)) continue;
      // schemastery null 放行面（P0-3 同类缺陷防线）：useForFetch:null 在 zod 缝按缺省放行，但落盘
      // 后读闸 normalizeEntry 必按非布尔拒 = 「保存成功即读不出」。写闸预检先行拒绝，文案与读闸
      // 字节一致（两闸全等，CFG-W-003 修订注非布尔格；字符串/数字 zod 已拒，此处双保险同判据源）。
      if (e.useForFetch !== undefined && typeof e.useForFetch !== "boolean") {
        throw invalid(`entries[${i}].useForFetch 必须是布尔值（缺省=不用于获取网页）`, "useForFetch");
      }
      if (e.useForFetch !== true) continue;
      if (typeof e.type !== "string") continue;
      const msg = useForFetchIncapacity(e.type, `entries[${i}]`);
      // CFG-W-003 修订注：写闸预检同样打 fieldFamily="useForFetch"（新契约字段族结构化标记，
      // 禁文案关键词判族，#196/#197 同族纪律）；织入面转 issues = 宿主保存拒绝语义不变。
      if (msg !== undefined) throw invalid(msg, "useForFetch");
    }
  }
  const rawFetch = input.fetchEntries;
  if (rawFetch === undefined) return;
  if (!Array.isArray(rawFetch)) return; // 形状错误归 normalizeConfig 判
  rawFetch.forEach((e, i) => {
    if (e === null || typeof e !== "object" || Array.isArray(e)) return; // 形状错误归 normalizeConfig 判
    for (const k of Object.keys(e)) {
      if (SECRET_FIELD.test(k)) {
        throw invalid(
          `fetch 条目 fetchEntries[${i}] 含明文 key 字段：key 必须经 credentialRef 引用（write-only），不得明文落盘`,
        );
      }
    }
    const ref = typeof e.credentialRef === "string" ? e.credentialRef.trim() : "";
    if (ref === "") {
      const label = typeof e.id === "string" && e.id.trim() !== "" ? e.id.trim() : `fetchEntries[${i}]`;
      throw invalid(`fetch 条目「${label}」必须配置 key：credentialRef 需为非空凭据引用（免 key 形态不得落盘）`);
    }
  });
}

/**
 * 校验后经 configEditor 写入（CFG-004）。非法输入在写入前即抛错；
 * 宿主保存失败抛 ConfigError(CONFIG_SAVE_FAILED)，已生效快照不变。
 * editor.edit 第二参为变异函数 (raw, inherited) => newRawLayer，返回新 raw 整体对象落该行 override 层。
 * 注意：SAVE_FAILED 错误不附宿主 cause（宿主报错可能回显被拒负载，含明文 key，CFG-003）。
 * #87：fetch 三键懒持久化（FT-003#4/FT-007#3）——输入未触碰 fetch 面时不落三新键、保留既有盘值；
 * 触碰则以规范化值覆写（secret 已剥）。
 */
export async function writeConfig(settings, next) {
  const input = structuredClone(next ?? {});
  checkFetchWriteGate(input);
  const normalized = normalizeConfig(input);
  // #246（#221，DR-3）写路不回写：normalized.fetchEntries 是**运行期派生视图**（搜索条目映射形），
  // 落盘形态恒为 legacy-only——输入携带 fetchEntries 键 → 盘值 = legacy 输入原样规范化（行为与
  // 批2① 完全一致）；未携带 → 省略键（沿用盘值，输入省略 ≠ 删除，FT-007#3 零新键）。
  // 写路面表达 fetch 能力的唯一新键 = entries[].useForFetch（随 entries 自有键整体覆写落盘）。
  const normalizedForDisk = { ...normalized };
  if (Object.hasOwn(input, "fetchEntries")) {
    normalizedForDisk.fetchEntries = normalizeLegacyFetchEntries(input.fetchEntries);
  } else {
    delete normalizedForDisk.fetchEntries;
  }
  try {
    await settings.editor.edit(settings.entry, (raw) => {
      const merged = { ...(raw ?? {}) };
      for (const k of OWN_CONFIG_KEYS) delete merged[k];
      // #88 第二批② + 二次整改 P0-A（Refs #88）：清理必须作用于**最终待写结构**（含 normalized 面）——
      // normalizeEntry 只跳 legacy SECRET_FIELD，条目未知标量（globalProxyUrl 等）会经 normalized.entries
      // 透传写回（readConfig→writeConfig round-trip 保留明文）；故对 merged∪normalized 的最终文档整体
      // 递归剥离闭集（合法顶层 globalProxy 引用形态豁免），再对清理后最终有效态过读闸（违规即抛、
      // 宿主拒绝、已生效配置不变）。PX-009 的降级保留故事只对非 secret 未知键成立。
      // #87：输入未携带的 fetch 键不写回（FT-007#3 未触碰零新键落盘）。
      // #87（sol-87b 批2① lead 裁决）：输入省略 ≠ 删除——输入未携带的 fetch 键 = 沿用既有盘值
      // （CFG-004「未携带键条件化省略是输出面语义，不是删除指令」；对齐 #88 globalProxy 键的
      // 合并面先例）。normalize 输出条件化（未携带键不进输出）与合并面解耦：finalDoc =
      // merged∪normalized，输入未触碰 fetch 面 → normalized 无三键 → merged 的盘值天然留存；
      // FT-007#3 未触碰零新键落盘仍成立（盘上无既有值且输入未携带 → 不产生新键）；
      // 输入显式携带值 → 以规范化值覆写。键级删除不经 writeConfig（宿主 editor raw 层面）。
      // #175 条目1（Refs #175）：同款语义扩展到全局代理族——proxyEscalation/globalProxy 已摘出
      // OWN_CONFIG_KEYS，与本段 fetch 三键同机制（省略=沿用盘值、显式携带=覆写、#142 裁决③存活）。
      // #302 PARA-006：并行三键（parallel/parallelMaxProviders/parallelMinResults）同款摘出——
      // 不入 OWN_CONFIG_KEYS＋normalizeConfig 条件输出（未携带=不进输出）→ merged 盘值天然留存
      // （省略≠删除、显式携带=覆写，机制自动成立零新增代码）；键级删除（面板「拨回关闭」=
      // parallel 键省略）不经 writeConfig（宿主 editor raw 层面，同 #175 口径）。
      const finalDoc = { ...merged, ...structuredClone(normalizedForDisk) };
      const cleaned = stripSecretClosure(finalDoc);
      normalizeConfig(structuredClone(cleaned));
      return cleaned;
    });
  } catch {
    throw new ConfigError(CONFIG_CODES.SAVE_FAILED, "保存搜索配置失败，已生效配置保持不变");
  }
  return readConfig(settings);
}

function nonblank(value) {
  if (typeof value !== "string") return undefined;
  const t = value.trim();
  return t === "" ? undefined : t;
}

/**
 * CFG-002 key 解析（只解析实际准备尝试的条目；上层命中即停止）：
 *   条目 credentialRef → 白名单环境变量 → DSH 托管记录 → 旧版 YAML（仅 openai/tavily/deepseek）。
 * 返回 { key } 或 null（缺失，由链按 SKIPPED_NO_KEY 处理）。免 key 类型直接返回 null，零读取。
 * WP1 增量：停用条目（enabled=false）直接返回 null，不读取任何凭据层。
 */
export async function resolveEntryApiKey(entry, { env, credentials, legacyYaml } = {}) {
  if (entry.enabled === false) return null;
  if (KEYLESS_TYPES.includes(entry.type)) return null;
  const envName = KEY_ENV_BY_TYPE[entry.type];
  if (!envName) return null;

  if (entry.credentialRef) {
    let hit;
    try {
      hit = await credentials.resolve(entry.credentialRef);
    } catch (cause) {
      // dsh-credentials REF_PATTERN 是 POSIX identifier；R-1 将超语法值视为该层未命中。
      // 合法引用的其他读取故障仍是配置错误，不会静默降级。
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(entry.credentialRef) || !(cause instanceof TypeError)) {
        throw new ConfigError(
          CONFIG_CODES.CREDENTIALS_UNREADABLE,
          `条目「${entry.name}」的凭据引用无法读取，请在设置中重新保存该条目的 API key`,
          { cause },
        );
      }
    }
    const key = nonblank(hit?.value);
    if (key) return { key };
  }

  if (TRUSTED_ENV_KEYS.includes(envName)) {
    const key = nonblank(env?.[envName]);
    if (key) return { key };
  }

  let hosted;
  try {
    hosted = await credentials.resolve(envName);
  } catch (cause) {
    throw new ConfigError(CONFIG_CODES.CREDENTIALS_UNREADABLE, `DSH 托管凭据 ${envName} 无法读取`, { cause });
  }
  const hostedKey = nonblank(hosted?.value);
  if (hostedKey) return { key: hostedKey };

  const supplier = supplierOfToolType(entry.type);
  if (legacyYaml && LEGACY_YAML_SUPPLIERS.includes(supplier)) {
    let legacy;
    try {
      legacy = legacyYaml[supplier];
    } catch (cause) {
      throw new ConfigError(CONFIG_CODES.CREDENTIALS_UNREADABLE, `旧版凭据文件无法解析（供应商 ${supplier}）`, { cause });
    }
    const legacyKey = nonblank(legacy);
    if (legacyKey) return { key: legacyKey };
  }

  return null;
}
