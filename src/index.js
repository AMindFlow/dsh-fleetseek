// dsh-fleetseek bundle 入口（DSH-001..003、DSH-005）。
// 只注册一个 WebSearchProvider（id=search-chain）；卸载时反注册并释放链资源。
// 生产装配（WP6）：搜索链由 search.js 的 createSearchChain 接线（适配器见 src/backends/*，传输见 transport.js）；
// 设置面板（WP12）不在本文件内实现。
import { createRequire } from "node:module";
// Issue #61：代理出站 dispatcher 由 undici 承载（规格 config-network.md 运输段「插件自己的 undici dispatcher」，
// 本版本交付可用代理：直连维持 globalThis.fetch，代理路由经 ProxyAgent 隧道；直连不另建 undici Agent 的
// 口径出入在规格文中注明，决策来源 = Issue #61 用户指令）。
import { lookup as dnsLookupAll } from "node:dns/promises";
import { fetch as undiciFetch, ProxyAgent, Agent } from "undici";
import { CONFIG_CODES, ENTRY_CODES, FETCH_TOOL_TYPES, HANDSHAKE_TIMEOUT_MS, OFFICIAL_ROUTE_ID, PROVIDER_ID, PROVIDER_TITLE, PROXY_PIN_VALUES, SEARCH_LOG_MAX, FETCH_LOG_MAX, TOOL_TYPES, markPostConnectPhase } from "./constants.js";
import { ConfigError, checkFetchWriteGate, readConfig } from "./config.js";
import { deriveHostLog, warnSearchLogFailure } from "./host-log.js";
import { createLazyHostOfficial } from "./official.js";
import { createSearchChain } from "./search.js";
import { cleanupWindowsPacSandbox, createEntryTransport } from "./transport.js";
import { createFetchProvider } from "./fetch/provider.js";
import { createHostFetchPinChecker } from "./fetch/host-pin.js"; // #245（Refs #221 DR-2）
import { sanitizeFetchLogUrl } from "./fetch/log-url.js"; // SRH-009 (#270)
import { bingBackend } from "./backends/bing.js";
import { braveBackend } from "./backends/brave.js";
import { deepseekBackends } from "./backends/deepseek.js";
import { exaBackend } from "./backends/exa.js";
import { firecrawlBackend } from "./backends/firecrawl.js"; // #247（Refs #221 DR-4）
import { createGeminiBackend } from "./backends/gemini.js";
import { openaiBackend } from "./backends/openai.js";
import { parallelBackend } from "./backends/parallel.js";
import { tavilyBackend } from "./backends/tavily.js";

// schemastery 经 require 取构建（与契约 C2 探针同一副本）：Config 原型须 === 包内 resolve 副本的 Schema.prototype。
// ESM `import z` 与 CJS require 是两份独立模块实例（两个 Schema.prototype），混用即跨副本分叉。
const z = createRequire(import.meta.url)("@deepseek-ai/schemastery");

export { PROVIDER_ID };

/** Host 依赖声明：web 用于注册，configEditor 用于读取本行与 web-search-deepseek 行的活配置。 */
export const inject = ["web", "configEditor", "credentials", "agents"];

/**
 * 读取本插件行的活配置（B1′）。匹配依据为 Entry 对象同一性：ctx.fiber.entry 与
 * configEditor.configuration() 返回的 r.entry 必为同一对象（宿主 Entry.id 带前缀，Fiber 无 id，
 * 按 id 匹配恒假）。行缺失或配置端口不可用时抛 CONFIG_ROW_UNAVAILABLE，禁止静默回退到装载快照——
 * 回退即恢复 B1（保存后下一次查询读不到新值）。
 */
export function liveOwnConfig(ctx) {
  const editor = ctx.configEditor;
  const entry = ctx.fiber?.entry;
  if (typeof editor?.configuration !== "function" || entry === undefined) {
    throw new ConfigError(CONFIG_CODES.ROW_UNAVAILABLE, "宿主配置端口不可用，无法读取本插件行的活配置");
  }
  let rows;
  try {
    rows = editor.configuration();
  } catch (cause) {
    throw new ConfigError(CONFIG_CODES.ROW_UNAVAILABLE, "读取宿主活配置失败", { cause });
  }
  if (!Array.isArray(rows)) {
    throw new ConfigError(CONFIG_CODES.ROW_UNAVAILABLE, "宿主活配置形态非法（configuration() 应返回行数组）");
  }
  const row = rows.find((r) => r?.entry === entry);
  if (!row) {
    throw new ConfigError(CONFIG_CODES.ROW_UNAVAILABLE, "本插件配置行不在宿主活行中（未挂载或已卸载）");
  }
  // 行形状实证（inspect Service 契约 configEditor 原文，0.2.2-rc.5）：
  //   configuration(): Array<{ entry: Entry; inherited: Record<string, unknown>; override: Record<string, unknown> }>
  //   ——"Read inherited and explicit profile values for the active entries"；消费端解构同形。
  //   有效配置 = inherited ⊕ override（override 覆盖同名键）。
  return { ...row.inherited, ...row.override };
}

/**
 * 行配置声明（#43：真实 @deepseek-ai/schemastery@3.19.x 节点，形状对齐官方 dsh-web-search-deepseek@0.2.2-rc.5）。
 *
 * 缺陷（#43 隔离 Host 实证）：旧手写 Config 无 meta。宿主 settings.describe 在 runtime.Config 原对象上
 * 直调 volatileForm，读 schema.meta.volatile 即 TypeError → gateway/internal，设置面打不开。宿主读取位
 * （0.2.2-rc.5 app.asar schema.js 实证）要求：根与每个 dict 子节点携带 meta 对象；可编辑字段
 * meta.volatile===true；toJSON 为 schemastery refs 序列化（{uid, refs}，宿主 new z(toJSON()) 重建）。
 * 契约钉在 test/config-schemastery-contract.test.js。
 *
 * 形状：根 z.object 且 required（拒 null 与数组根）；entries / timeoutMs / useOfficialDeepSeekSearch 为
 * 字段级 .volatile()（宿主每查询现读）；entries 项内子字段不再嵌 volatile，只标 role（credentialRef）。
 * 未知键：schemastery object resolver 非 strict（merge），接受并透传——严格拒绝即「保存永败」死锁（P2-2 定案）。
 * 缺省：schema 面不补默认值（默认归 normalizeConfig，FB-003/SET-005 分界不变）。
 *
 * 分界：本 schema 为同步 Standard Schema 写闸（宿主 resolveConfig：validate 不得返回 thenable），只做
 * 形状、类型、值域与 enum。深校验（代理形态、重复 id 等）归 config.js normalizeConfig，读路径与 writeConfig
 * 写前规范化共用。重复 id 不在 schema 面表达：schemastery 3.19 无 refine，而 transform 会把 entries 节点
 * 类型改为 transform，破坏宿主设置面的 array 类型注记；由 normalizeConfig 认定，文案含重复的 id。
 */
const ENTRY = z
  .object({
    id: z.string().required(),
    type: z.union(TOOL_TYPES.map((t) => z.const(t))).required(),
    name: z.string(),
    enabled: z.boolean(),
    credentialRef: z.string().role("credential-ref"),
    // #86 POOL：多 key 池引用数组（0–8 个凭据引用名；与 credentialRef 互斥归 normalizeConfig 深校验，
    // schema 面只做形状/类型/上限）。role 不设（沿用 credentialRef 单节点 role 约定，旧节点零改动）。
    // schemastery 数组节点内置 meta.default=[]（缺键 parse 会凭空注入 []）；.default(undefined)
    // 显式撤销该缺省——schema 面不补默认值（SET-005/FB-003 分界不变，缺省归 normalizeConfig）。
    credentialRefs: z.array(z.string()).max(8).default(undefined),
    proxy: z.union([z.string(), z.object({ pac: z.string() })]),
    // #120 PX-006：双态语义（开=省略键）；proxyOnly 为存量读兼容值（新写停用）。description 零「升级」。
    proxyPin: z
      .union(PROXY_PIN_VALUES.map((p) => z.const(p)))
      .description(
        "条目级「自动全局代理」开关（#142）：省略=开（建连失败自动经全局代理重试一次，含 PAC 形态条目）；directOnly=关闭（仅当前路径）。proxyOnly 为存量兼容值，面板不再写入。",
      ),
    // #246（Refs #221，DR-3）统一条目模型：「用于获取网页」开关（可选布尔；缺省不实体化=关，
    // 显式 false 与省略同构——normalizeConfig 归一化面）。仅 fetch-capable 供应商（tavily /
    // firecrawl，单源 FETCH_CAPABLE_SUPPLIERS）可开：深判归 normalizeConfig 读闸 +
    // checkFetchWriteGate 写闸（两闸同文），此处只做类型闸。开=该搜索条目同时进 web_fetch 提取
    // 腿执行序，与搜索共用凭据与网络路径。
    useForFetch: z.boolean().description(
      "「用于获取网页」：开启后 web_fetch 使用本条目获取网页（与搜索共用 key 与网络路径，按次计费）。当前支持供应商：tavily / firecrawl；关闭请省略本键。",
    ),
  })
  .required();

/** #87 fetch 面条目（legacy 只读兼容形态；FT-007 修订注后 type 封闭枚举 = FETCH_TOOL_TYPES 两家（tavily-extract / firecrawl-scrape），单源判据不在此复制；深校验归 config.js normalizeFetchEntry）。 */
const FETCH_ENTRY = z
  .object({
    id: z.string().required(),
    type: z.union(FETCH_TOOL_TYPES.map((t) => z.const(t))).required(),
    name: z.string(),
    enabled: z.boolean(),
    credentialRef: z.string().role("credential-ref"),
    proxy: z.union([z.string(), z.object({ pac: z.string() })]),
  })
  .required();

export const Config = z
  .object({
    entries: z.array(ENTRY).volatile(),
    useOfficialDeepSeekSearch: z.boolean().volatile(),
    timeoutMs: z.number().step(1).min(1).max(Number.MAX_SAFE_INTEGER).volatile(),
    // #120 PX-001：形状零变化（volatile），description 按 #117 口径同步——「全局代理」「失败自动重试」表述，
    // 零「升级」字眼；无自建面板形态下本 description 是宿主可渲染的唯一开关旁面（#87 同款逻辑）。
    proxyEscalation: z.boolean().volatile().description(
      "全局代理重试（默认开；#142 起为存量兼容键）：直连或自有代理（含 PAC）条目建连失败后自动经全局代理重试一次，实际生效由各条目「自动全局代理」开关决定；面板不再提供本键开关、保存零写入。显式 false 仍全局生效：全池不再自动经全局代理重试。地址在设置「全局代理」区块配置（只写不回显）。",
    ),
    globalProxy: z.string().volatile(),

    // #87 fetch 接管三键（Refs #87）：volatile，与既有面同口径（默认归 normalizeConfig，不在此补值）。
    // meta.description = 无自建面板形态下唯一宿主可渲染的「开关旁」面（FT-004 披露，sol 终评口径）：
    // 四要素摘要 + 文档指引 + 钉死依赖一句话；文案纪律 NAM-003（口径见 naming-copy.md）。
    fetchTakeover: z
      .boolean()
      .volatile()
      .description(
        "开启后 web_fetch 经提取商出网（提取商候选=搜索条目中开启「用于获取网页」者：Tavily Extract / Firecrawl Scrape，与对应搜索条目共用 key，按次/额度计费；兼容存量 fetchEntries 配置）：URL 随该条目鉴权头与选定网络路径（直连/代理/PAC）发送，宿主凭据与 Cookie 不携带；重定向逐 hop 过闸，localhost/私网拒绝；提取商全链失败时回落宿主官方匿名抓取（默认开，可在下方开关关闭）。总预算复用 timeoutMs（默认 25s，宿主官方直连默认 30s）。生效前提是宿主 web.fetchProvider 钉为 search-chain：未钉死本插件不接管网页获取（宿主官方直连）；钉死+本开关关=官方直连（已选择但未接管）——回退关本开关一步即可，撤钉死是独立的另一件事。详见 docs/user/fetch-takeover.md。",
      ),
    fetchEntries: z.array(FETCH_ENTRY).volatile(),
    fetchOfficialFallback: z
      .boolean()
      .volatile()
      .description("提取路径失败时回落宿主官方匿名抓取（默认开；官方闸不含 localhost/私网限制，与官方「可访问内网和本机」语义一致）。"),
    // OSB-004（Refs #152）：无隔离远程 PAC 求值放行——缺省 false = 默认拒；懒持久（缺省不落盘）。
    allowUnsandboxedPac: z
      .boolean()
      .volatile()
      .description(
        "无 OS 级隔离时放行远程 PAC 求值（默认关）：Linux/Windows 或 macOS 系统沙箱不可用时，远程 PAC 脚本默认不下载、不求值，" +
          "相关条目显式失败并给出路（直连/固定代理）。开启 = 知情接受远程脚本仅受进程内防线约束（密封求值/24 MiB 内存上限/2 秒超时，" +
          "无 OS 级硬边界），条目卡片将常显「无 OS 隔离 · 经用户确认运行」徽标；macOS 系统沙箱可用时本开关不参与（始终走沙箱）。" +
          "语义见规格 OSB-004 与升级指南。",
      ),
    // #196（Refs #195/#196）：直连握手相位超时闸三态。缺省 relaxed 归 normalizeConfig/消费面，
    // 此处不补值（#120 口径）；懒持久（缺键不落盘）。description=无自建面板形态下宿主可渲染的
    // 「开关旁」唯一披露面（NAM-003 纪律，allowUnsandboxedPac/OSB-004 同款四要素）。
    handshakeTimeout: z
      .union(["off", "relaxed", "strict"].map((m) => z.const(m)))
      .volatile()
      .description(
        "直连握手超时闸（默认宽松）：直连与 PAC 判定直连在建连阶段获得独立计时（宽松=3 秒、紧张=1 秒、关闭=不启用独立计时）。" +
          "握手超时按直连失败归因，配置了全局代理的条目按各自「自动全局代理」开关自动经全局代理重试一次（判定快而幂等，" +
          "响应阶段的正常慢响应不受影响）。「关闭」维持既有行为（直连不设独立握手计时）。代理与 PAC 命中代理的条目不受本开关影响。",
      ),
    // SRH-007（Refs #218）：搜索记录留底与开关（挥发字段：宿主原地更新不重挂；缺省归 normalizeConfig 剥离）。
    searchLog: z.array(z.any()).default(undefined).volatile(),
    searchLogEnabled: z.boolean().volatile(),
    // SRH-008（#272, Refs #270）：独立 fetch 留底池，仅由既有 searchLogEnabled 控制。
    fetchLog: z.array(z.any()).default(undefined).volatile(),
    // #302 PARA-006（Refs #302；WP-E 实机验收回归锁定 test/para-schema-volatile-302.test.js）：
    // 并行三键 schema volatile 声明——宿主 dsh-settings.write 写面判据 isVolatilePath（dict[key].meta.
    // volatile）；缺声明＝面板提交被拒「Config field "parallel" is not volatile」（实跑实证）。
    // 三值枚举与上限判据同 PARA-006 冻结（读闸 config.js normalizeConfig 同形镜像）；缺省省略＝off
    // 归消费面默认（#120 口径，此处不补值）。
    parallel: z
      .union(["off", "auto", "always"].map((m) => z.const(m)))
      .volatile()
      .description(
        "并行搜索模式：关闭＝按保存顺序逐个尝试条目（现行行为）；智能判断＝简单查询走顺序尝试，复杂查询把所有可用条目同时发起；始终并行＝每次搜索把所有可用条目同时发起。并发请求会各自计入供应商用量，请留意配额。缺省关闭（键省略）。",
      ),
    parallelMaxProviders: z.number().step(1).min(1).max(5).volatile().description(
      "一次搜索最多同时发起几个条目（1–5，其余条目排队：只有并行渠道全部失败或没有结果时才依次尝试）；留空＝不封顶。一次网页搜索工具会查多个问题，供应商请求数＝问题数×并行条目数。",
    ),
    parallelMinResults: z.number().step(1).min(1).volatile().description(
      "快停门槛（可选）：部分渠道返回后，累计去重结果数达到该数量、且已有至少两个渠道返回（含失败或超时）时，取消其余渠道并合并已有结果。留空＝关闭＝等全部渠道返回后再合并。",
    ),
  })
  .required();

/**
 * 缺省不补值（SET-005/FB-003 分界：默认归 normalizeConfig）。schemastery 对 volatile 字段恒以 createVolatile
 * 包裹（含 undefined），且 entries 节点自带 default []；输入缺键时 validate 结果会凭空出现键。
 * 此处只保留输入中已存在的键，缺键不进入 value。仅改 validate 的输出对象，schema 节点本身不变。
 * 实现为节点上的不可枚举自有 ~standard（toJSON 的 refs 序列化不受影响）。
 */
const CONFIG_OWN_KEYS = [
  "entries",
  "useOfficialDeepSeekSearch",
  "timeoutMs",
  // #88（Refs #88）：全局代理自适应两键。
  "proxyEscalation",
  "globalProxy",
  // #87（Refs #87）：fetch 三键同受「缺键不进 value / null 拒绝」写闸约束，
  // 否则 dsh-config-schema 缺键回显断言（deepEqual plainValue(result.value), before）被 volatile 注入破坏。
  "fetchTakeover",
  "fetchEntries",
  "fetchOfficialFallback",
  // OSB-004（Refs #152）：同受缺键回显全等约束（volatile 注入防御面同族）。
  "allowUnsandboxedPac",
  // #196（Refs #195/#196）：handshakeTimeout 同受「缺键不进 value / null 拒绝」写闸约束
  //（懒持久键——在场才受管，缺省 relaxed 不实体化，#175 条件实体化口径）。
  "handshakeTimeout",
  // SRH-007（Refs #218）：searchLog / searchLogEnabled 同受缺键不实体化与 null 拒绝约束。
  "searchLog",
  "searchLogEnabled",
  "fetchLog",
  // #302 PARA-006（Refs #302；WP-E 实跑实证）：并行三键同受「缺键不进 value」约束——schemastery
  // 对 volatile 字段缺键注入 undefined（validate({entries:[]}) 实证三键凭空在场），不入本表则
  // 宿主 resolveConfig 的 value 携 undefined 键、破坏缺省省略口径。注意：本表为 index.js schema
  // validate 卫生表；config.js OWN_CONFIG_KEYS（writeConfig 省略=沿用盘值保护集，规格冻结三键不入）
  // 为另一单一来源，零触碰。
  "parallel",
  "parallelMaxProviders",
  "parallelMinResults",
];
const baseStandard = Config["~standard"];
Object.defineProperty(Config, "~standard", {
  configurable: true,
  enumerable: false,
  value: Object.freeze({
    version: baseStandard.version,
    vendor: baseStandard.vendor,
    validate(input) {
      if (input && typeof input === "object" && Object.hasOwn(input, "fetchLogEnabled")) {
        return { issues: [{ message: "fetchLogEnabled 不受支持；请使用 searchLogEnabled", path: ["fetchLogEnabled"] }] };
      }
      const result = baseStandard.validate(input);
      if (result.issues) return result;
      for (const key of CONFIG_OWN_KEYS) {
        if (!(key in input)) delete result.value[key];
        // schemastery 对非 required 字段放行 null（视为缺省）；旧手写面拒绝 null。写闸保持拒绝，
        // 否则 null 落盘后读路径 normalizeConfig 必拒（CONFIG_INVALID），形成保存成功即读不出的状态。
        else if (input[key] === null) {
          return { issues: [{ message: `${key} 不得为 null（缺省请省略该键）`, path: [key] }] };
        }
      }
      // P0-3（sol-87 实锤）：fetch 专属校验织入**真实 schema validate 缝**（写闸=读闸）。原仅 writeConfig
      // 跑 checkFetchWriteGate，宿主真实编辑路径 Config['~standard'].validate 不跑：明文 apiKey 字段经松散
      // schema 过闸落盘、credentialRef="" 的免 key 形态亦过（role≠gate）。现与 writeConfig 同一判据源
      // （SECRET_FIELD key 名 / 免 key 非法 / 深检），零漂移；明文/免 key 反例在此必须被拒。
      try {
        checkFetchWriteGate(input);
      } catch (err) {
        if (err instanceof ConfigError) {
          return { issues: [{ message: err.message, path: ["fetchEntries"] }] };
        }
        throw err;
      }
      return result;
    },
  }),
});

function webError(code, message) {
  const err = new Error(message);
  err.name = "WebError";
  err.code = code;
  err.details = { attempts: [] };
  return err;
}

/** 生产时钟（A8）：编排与适配器只用 now/setTimeout/clearTimeout；测试经 testDeps.clock 注入受控时钟。 */
const SYSTEM_CLOCK = Object.freeze({
  now: () => Date.now(),
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (id) => clearTimeout(id),
});

// 生产日志通道（DSH-006，Refs #114）：NOOP_LOG 回落面与 ctx.logger 派生适配归 src/host-log.js
//（分级映射 + 宿主通道前脱敏闸）。装配点单点接线（见 apply），禁止第二处派生。

/**
 * 创建生产出站 fetch（Issue #61：装配面代理出站落地，PROXY_UNSUPPORTED 退役）。
 * 路由标记 init.route 由 src/transport.js 产出（A4 接缝），此处只按 route.kind 选 dispatcher：
 *  - kind=direct（含 PAC 判定直连）且 init.route.handshake ∈ {relaxed,strict}（#196，Refs #195/#196）
 *    → undici fetch + 按模式独立的 undici Agent（connectTimeout=HANDSHAKE_TIMEOUT_MS 预算 3000/1000）。
 *    这是对 Issue #61「直连不另建 undici Agent」决策的【限定反转】：仅握手闸启用态的直连路由反转；
 *    route 无 handshake 标记（off / 面板未启用形态）逐字节维持 #61 口径——globalThis.fetch 照常出站。
 *    握手超时经 undici ConnectTimeoutError/UND_ERR_CONNECT_TIMEOUT cause 链交回 transport.mapFetchError
 *    归 ENTRY_NETWORK（provableConnectPhase 早含该族 → 可证连接相位 → PX-004 直连 armed 改道资格，
 *    零新增公开码）；规格运输段口径出入注记见 config-network.md 修订注；
 *  - kind=proxy/https-proxy（含 PAC 命中代理）→ undici fetch + ProxyAgent 隧道出站（proxyTunnel 强制
 *    CONNECT，明文 http 目标亦走隧道：行为统一、代理控制面只见 CONNECT）；ProxyAgent 按 proxyUrl
 *    缓存复用（多条目共用同一代理地址即共用一个连接池），不得静默改走直连（CFG-001）。
 *    undici 8 形态：dispatcher 经 init 传入（RequestInit 的 undici 特定项）；代理 URL 带 user:pass 时
 *    ProxyAgent 自动以 Proxy-Authorization: Basic 用于 CONNECT 控制面（凭据不进入日志/错误文本，
 *    endpointOf 脱敏）。
 * 代理连接故障不经本函数归因：undici 的原始错误交回 transport.mapFetchError，按 ENTRY_PROXY 阶段码
 * 落定（FB-005 区分代理/直连），编排按 FB-001 降级下一条。
 * 生命周期：closeAll 释放全部代理连接池（CFG-004 卸载不残留连接），幂等、单 agent 失败不阻塞其余。
 * closeAll 与在途搜索协调（PR #62 P2，codex 复审 discussion_r4709786331）：closeAll 只关闭当时已
 * 存在的 ProxyAgent 与握手 Agent；若在途搜索（await 凭据/准备降级条目）其后到达 fetchFn，agentFor
 * 会在已清空/已关闭的池上再造新 agent——唯一一次卸载清理已完成，该连接池永不被管理。故 closeAll
 * 同步置 closed 位（置位先于遍历关闭，幂等）；closed 后代理路由与【启用态直连路由】（#196——插件
 * 自有握手 Agent 池同病）fetch 在选择 dispatcher 前显式拒绝（agentFor/handshakeAgent 不再可达），
 * 拒绝错误复用既有阶段码经 mapFetchError 的 carriesPassthroughCode 透传（不新增公开码；代理路由
 * ENTRY_PROXY、启用态直连 ENTRY_NETWORK——直连归因，FB-005 区分面）；无标记 direct 路由维持放行
 * ——globalThis.fetch 无插件自有连接池，无池残留/清理问题，插件自有 agent 池（代理+启用态直连）
 * 才是拒绝对象。
 * 测试观察面（P2 断言）：返回值携带 non-enumerable 只读 agentCount（代理池内 agent 数 = map size）；
 * #196 增 handshakeAgentCount / handshakeAgentList（握手池计数与 [{mode, ms, agent}] 快照——
 * connectTimeout 装配与单例纪律的可观察面）。
 * @returns {Function & { closeAll: () => Promise<void>, readonly agentCount: number, readonly handshakeAgentCount: number, readonly handshakeAgentList: Array<{mode: string, ms: number, agent: Agent}> }} fetch(url, init)；init 形状同 transport 注入
 */
export function createProductionFetch() {
  const proxyAgents = new Map(); // proxyUrl → undici ProxyAgent（按地址缓存复用）
  // #196（Refs #195/#196）：握手闸直连池——mode(relaxed|strict) → undici Agent（connectTimeout=
  // 常量预算）。按模式懒建单例（至多两员）；off 与无标记路由零接触本池（#61 逐字节口径保持）。
  const handshakeAgents = new Map();
  // P2（discussion_r4709786331）：卸载协调位。closeAll 同步置位后，任何其后到达的代理路由 fetch
  // 在选择 dispatcher 前被拒绝，卸载后不得再有新建 agent 逃逸于关闭之外。
  let closed = false;
  function handshakeAgent(mode) {
    let agent = handshakeAgents.get(mode);
    if (!agent) {
      agent = new Agent({ connectTimeout: HANDSHAKE_TIMEOUT_MS[mode] });
      handshakeAgents.set(mode, agent);
    }
    return agent;
  }
  function agentFor(proxyUrl) {
    let agent = proxyAgents.get(proxyUrl);
    if (!agent) {
      // proxyTunnel:true 强制 CONNECT 隧道（含明文 http 目标），使 http/https 目标出站行为一致、
      // 代理控制面只见 CONNECT（供应商 key 只随隧道内转发请求出现，绝不进 CONNECT 头）——
      // Issue #61 判据「本地 CONNECT fixture 数到真实隧道请求」所要求的行为。
      agent = new ProxyAgent({ uri: proxyUrl, proxyTunnel: true });
      proxyAgents.set(proxyUrl, agent);
    }
    return agent;
  }
  const fetchFn = (url, init = {}) => {
    const { route, ...rest } = init ?? {};
    if (route && (route.kind === "proxy" || route.kind === "https-proxy")) {
      // P2（discussion_r4709786331）：closed 后代理路由在选择 dispatcher（agentFor）前显式拒绝——
      // 不得在已清空/已关闭的池上再造新 agent 逃逸于管理之外。CFG-001 红线：绝不静默改走直连。
      if (closed) {
        const err = new Error("插件已卸载，代理出站不可用");
        // #120 P1-1：池已释放——请求确未写出，但改道重试走同一已关闭的 agent 池无意义且
        // 逃逸于卸载清理，标记剥夺改道资格（fail-closed，不新增公开码）。
        markPostConnectPhase(err);
        // 复用既有 ENTRY_PROXY 阶段码（不新增公开码）：mapFetchError 经 carriesPassthroughCode
        // 原样透传，编排按 FB-005 归代理阶段（attempts 原码 ENTRY_PROXY）。
        err.code = ENTRY_CODES.PROXY;
        return Promise.reject(err);
      }
      // undici 8：dispatcher 是 RequestInit 的 undici 特定项（经 init 传入；旧版第三参形态已移除，
      // 第三参会被静默忽略并退回直连全局 dispatcher——不得回归）。
      return undiciFetch(url, { ...rest, dispatcher: agentFor(route.proxyUrl) });
    }
    // #196（Refs #195/#196）：启用态直连（含 PAC 判定直连）——按模式独立 Agent 的 connectTimeout
    // 握手闸（relaxed=3000/strict=1000）。closed 闸门同代理路由姿态：不得在已释放的握手池上
    // 新建 agent（拒绝复用既有 ENTRY_NETWORK 阶段码经 carriesPassthroughCode 透传，零新增公开码；
    // markPostConnectPhase 剥夺改道资格——重试走同一已关闭池无意义，fail-closed）。
    if (route && route.kind === "direct" && (route.handshake === "relaxed" || route.handshake === "strict")) {
      if (closed) {
        const err = new Error("插件已卸载，握手闸直连不可用");
        markPostConnectPhase(err);
        err.code = ENTRY_CODES.NETWORK;
        return Promise.reject(err);
      }
      return undiciFetch(url, { ...rest, dispatcher: handshakeAgent(route.handshake) });
    }
    // closed 后【无标记】direct 路由维持放行（#61 决策，#196 保留 off 半边）：globalThis.fetch 是
    // 宿主全局出站，无插件自有连接池，不存在池残留/无人管理问题；插件自有资源仅代理 ProxyAgent 池
    // 与启用态直连握手 Agent 池，故卸载后仅这两类路由拒绝。
    return globalThis.fetch(url, rest);
  };
  fetchFn.closeAll = async () => {
    if (closed) return; // 幂等：重复调用安全（唯一一次卸载清理只完成一次，不二次遍历已关闭 agent）。
    closed = true;
    const agents = [...proxyAgents.values(), ...handshakeAgents.values()];
    proxyAgents.clear(); // 先清空池：其后 agentFor 不再可能从池命中，代理路由 fetch 亦已被 closed 位拒绝。
    handshakeAgents.clear(); // #196：握手池同治——先清空再关（其后启用态直连已被 closed 位拒绝）。
    // agent.close 等待其在途请求结算后关闭池（在途请求沿用原配置完成或取消，不随卸载中断）；
    // 单 agent 失败不阻塞其余（CFG-004）。
    await Promise.all(agents.map((agent) => agent.close().catch(() => {})));
  };
  // 测试观察面（P2 断言，non-enumerable 不污染函数自身）：当前池内 agent 数（map size）。
  Object.defineProperty(fetchFn, "agentCount", {
    configurable: true,
    enumerable: false,
    get: () => proxyAgents.size,
  });
  // #196 测试观察面：握手池计数 + [{mode, ms, agent}] 快照（ms=实际装配的 connectTimeout 常量，
  // 装配纪律可直接断言；同 non-enumerable 姿态）。
  Object.defineProperty(fetchFn, "handshakeAgentCount", {
    configurable: true,
    enumerable: false,
    get: () => handshakeAgents.size,
  });
  Object.defineProperty(fetchFn, "handshakeAgentList", {
    configurable: true,
    enumerable: false,
    get: () => [...handshakeAgents.entries()].map(([mode, agent]) => ({ mode, ms: HANDSHAKE_TIMEOUT_MS[mode], agent })),
  });
  return fetchFn;
}

/** 宿主凭据服务（ctx.get("credentials")）：服务缺失时解析即失败（条目级 CREDENTIALS），不静默视作无 key。 */
function hostCredentials(ctx) {
  const svc = typeof ctx.get === "function" ? ctx.get("credentials") : undefined;
  const unavailable = () => {
    throw new Error("宿主凭据服务不可用");
  };
  return {
    resolve: (ref) => (typeof svc?.resolve === "function" ? svc.resolve(ref) : unavailable()),
    readRecord: (name) => (typeof svc?.readRecord === "function" ? svc.readRecord(name) : unavailable()),
  };
}

/** CAT-001 后端适配器（按 entry.type 索引）。 */
function productionBackends() {
  const list = [
    bingBackend,
    braveBackend,
    exaBackend,
    openaiBackend,
    parallelBackend,
    tavilyBackend,
    firecrawlBackend,
    createGeminiBackend(),
    ...Object.values(deepseekBackends),
  ];
  return new Map(list.map((b) => [b.type, b]));
}

/** 生产搜索编排（search.js createSearchChain）：每条目经 transport 路由、凭据经宿主服务解析。 */
function createProductionChain(ctx, { getConfig, fetchFn, clock, log, onSearchLog, sanitizeText, sandbox }) {
  const activeTransports = new Set();
  let released = false;
  const searchChain = createSearchChain({
    getConfig,
    backends: productionBackends(),
    transport: {
      // OSB-004（Refs #152）：第三参 gateOpts = { allowUnsandboxedPac, handshakeTimeout }
      //（search.js 每查询快照读取，本门面不再读配置行——读一次原则不破）；allowUnsandboxedPac
      // 缺省未收 = 默认拒；handshakeTimeout 原样透传（transport 仅认 relaxed/strict，缺省语义已归
      // 消费面快照读取，门面零二次判定——#196，Refs #195/#196）。
      open(entry, routeOpts, gateOpts) {
        const t = createEntryTransport(entry, {
          fetch: fetchFn,
          clock,
          log,
          sandbox,
          routeOverride: routeOpts,
          allowUnsandboxedPac: gateOpts?.allowUnsandboxedPac === true,
          handshakeTimeout: gateOpts?.handshakeTimeout,
        });
        const { close, closeAll } = t;
        t.close = () => {
          activeTransports.delete(t);
          return close();
        };
        t.closeAll = () => {
          activeTransports.delete(t);
          return closeAll();
        };
        // #335：卸载后迟到的 open 立即关闭，阻止新的 PAC 探测/授权。
        if (released) t.close();
        else activeTransports.add(t);
        return t;
      },
    },
    credentials: hostCredentials(ctx),
    env: globalThis.process?.env ?? {},
    clock,
    log,
    onSearchLog,
    ...(sanitizeText !== undefined ? { sanitizeText } : {}),
  });
  return {
    ...searchChain,
    release() {
      released = true;
      // #335：apply 的回收 ACL 前同步封闭全部在飞传输。
      for (const t of [...activeTransports]) {
        try {
          t.close();
        } catch {}
      }
      activeTransports.clear();
    },
  };
}

/** 生产 DNS 预解析面（FT-005 R4）：best-effort，ENOTFOUND 等错误由闸内吞掉放行（S-42 口径）。 */
function productionDns() {
  return {
    lookup: async (host) => {
      const res = await dnsLookupAll(host, { all: true });
      return (Array.isArray(res) ? res : [res]).map((r) => r?.address).filter(Boolean);
    },
  };
}

/** B1′ 装配映射：配置端口的行不可用（ConfigError ROW_UNAVAILABLE）上抛为 WebError 终态，code 保留。 */
function mapRowUnavailable(err) {
  if (err instanceof ConfigError && err.code === CONFIG_CODES.ROW_UNAVAILABLE) {
    return webError(CONFIG_CODES.ROW_UNAVAILABLE, err.message);
  }
  return err;
}

/**
 * 创建 search-chain provider。
 * deps = { getConfig, getRouteConfig?, chain, official?, routeOf?, officialRouteId? }
 *   - getConfig：链路径的规范化快照（readConfig），非法条目在此抛 CONFIG_INVALID，仅作链终态。
 *   - getRouteConfig：路由判定的浅读活配置（不经 normalizeConfig），缺省回落 getConfig（测试替身）。
 *   - official：宿主 DeepSeek 官方搜索 provider（须暴露 search(request, signal)），或返回它的惰性函数；
 *     为 null 时官方路由回落自定义搜索路径（测试替身语义）。
 *   - routeOf：从请求取路由 id，默认 request.llmProvider。
 */
export function createSearchProvider(deps) {
  const {
    getConfig,
    getRouteConfig = getConfig,
    chain,
    official = null,
    routeOf = (request) => request?.llmProvider,
    officialRouteId = OFFICIAL_ROUTE_ID,
  } = deps;

  // 每次查询的路由与搜索路径选择（CFG-004 / #12 每操作契约）：活配置在入口只读一次（raw），
  // 路由判定与搜索快照由同一份 raw 派生，一次查询 configuration() 行读恰为 1，路由与搜索路径不跨保存撕裂。
  async function dispatchSearch(request, signal) {
    const raw = getRouteConfig(); // 装配层快照：本操作唯一一次活配置读取
    const useOfficial = raw?.useOfficialDeepSeekSearch !== false;
    if (official && useOfficial && routeOf(request) === officialRouteId) {
      // 官方分支不经 ctx.web.search（会因配置 id=search-chain 选回本插件）。
      const target = typeof official === "function" ? await official() : official;
      if (target) return target.search(request, signal);
    }
    // 搜索路径：由同一份 raw 派生规范化快照（非法条目在此以 CONFIG_INVALID 终态止步，零条目执行）。
    // 装配层快照注入（#12 每操作契约）：快照经编排入口参数传入，编排不再自读。
    const snapshot = getConfig(raw);
    return chain.search(request, signal, snapshot);
  }

  return {
    id: PROVIDER_ID,
    // #151（Refs #151）：宿主「搜索提供方」选择器显示 title ?? id（dsh-web types 契约）；
    // 缺省 title 即回退裸 id。id 永久 = search-chain（NAM-002 红线），品牌只挂 title（NAM-001/O-7）。
    title: PROVIDER_TITLE,
    // DSH-002：同步布尔，无网络。初始化完成即接受搜索；空配置由编排以 FB-004 终态报告。
    available() {
      return true;
    },
    // DSH-002/DSH-005：每次调用一个查询；官方分支仅在「开关开 + 官方路由 + 官方可用」时选择。
    // 每次查询重读活配置（CFG-004）；路由判定先于规范化，搜索路径才进 readConfig/normalizeConfig。
    async search(request, signal) {
      try {
        return await dispatchSearch(request, signal);
      } catch (err) {
        // B1′/#12-3：行不可用 → WebError 终态（code 保留 CONFIG_ROW_UNAVAILABLE），不静默回落快照。
        throw mapRowUnavailable(err);
      }
    },
    release() {
      if (typeof chain?.release === "function") chain.release();
    },
  };
}

/**
 * bundle 入口。在 ctx.effect 内注册 provider；cleanup 反注册并释放搜索编排与代理出站连接池（DSH-001/CFG-004）。
 * testDeps 仅供测试注入（A4/A8）：{ chain, official, officialRouteId, routeOf, clock, fetch, log, sandbox }。
 * 生产调用只有两参：编排为 createSearchChain 生产接线，clock 为系统时钟，fetch 为 createProductionFetch
 * 的生产出站（直连 globalThis.fetch + 代理 undici ProxyAgent，Issue #61）。
 */
/**
 * 配置端口（readConfig / writeConfig 的 settings 参数），纯接线、可单独测试。
 * - current()：每次查询实时读取活配置（B1′，CFG-004：保存成功后下一次查询生效）。
 * - entry：写入目标必须是宿主 Entry（ctx.fiber.entry）；传 Fiber 会被宿主 edit() 拒绝（B3）。
 */
export function createSettingsPort(ctx) {
  return {
    editor: ctx.configEditor,
    entry: ctx.fiber?.entry,
    current: () => liveOwnConfig(ctx),
  };
}

/**
 * SRH-003/006/007（Refs #218）：搜索留底串行持久化存储。
 * 使用 promise queue 串行化写入（零 timer），只修改本 search-chain 行的 searchLog 键。
 */
function createSearchLogStore({ settings, log }) {
  let queue = Promise.resolve();
  return {
    append(record) {
      const task = queue.then(async () => {
        let cur;
        try {
          cur = settings.current();
        } catch (err) {
          warnSearchLogFailure(log, "read", err);
          return;
        }
        if (cur?.searchLogEnabled === false) return;
        try {
          await settings.editor.edit(settings.entry, (raw, inherited) => {
            const enabled = Object.hasOwn(raw ?? {}, "searchLogEnabled")
              ? raw.searchLogEnabled
              : inherited?.searchLogEnabled;
            if (enabled === false) return { ...(raw ?? {}) };
            const prev = Array.isArray(raw?.searchLog)
              ? raw.searchLog
              : Array.isArray(inherited?.searchLog)
                ? inherited.searchLog
                : [];
            const next = [record, ...prev]
              .sort((a, b) => (b?.ts ?? 0) - (a?.ts ?? 0))
              .slice(0, SEARCH_LOG_MAX);
            return { ...(raw ?? {}), searchLog: next };
          });
        } catch (err) {
          warnSearchLogFailure(log, "persist", err);
        }
      });
      queue = task.catch(() => {});
      return task;
    },
  };
}

/** SRH-008 (#272, Refs #270): independent FIFO fetchLog pool; no searchLog key is ever rewritten. */
function createFetchLogStore({ settings }) {
  let queue = Promise.resolve();
  return {
    append(input) {
      // Project into the closed SRH-008 schema before enqueueing; sanitize URL before any storage closure.
      const record = {
        ts: input.ts,
        url: sanitizeFetchLogUrl(input.url),
        end: input.end,
        leg: input.leg,
        attempts: input.attempts,
        ms: input.ms,
        bodyBytes: input.bodyBytes,
      };
      const task = queue.then(async () => {
        try {
          const cur = settings.current();
          if (cur?.searchLogEnabled === false) return;
          await settings.editor.edit(settings.entry, (raw, inherited) => {
            const enabled = Object.hasOwn(raw ?? {}, "searchLogEnabled")
              ? raw.searchLogEnabled
              : inherited?.searchLogEnabled;
            if (enabled === false) return { ...(raw ?? {}) };
            const prev = Array.isArray(raw?.fetchLog)
              ? raw.fetchLog
              : Array.isArray(inherited?.fetchLog)
                ? inherited.fetchLog
                : [];
            return { ...(raw ?? {}), fetchLog: [record, ...prev].slice(0, FETCH_LOG_MAX) };
          });
        } catch {
          // 留底的持久化失败不得改变 fetch 的结果、错误或耗时；不记录错误对象/消息。
        }
      });
      queue = task.catch(() => {});
      return task;
    },
  };
}

export function apply(ctx, _loadSnapshot, testDeps = {}) {
  // 测试注入面（A4/A8）：clock / fetch / log 缺省即生产实现；生产调用只有两参。
  const clock = testDeps.clock ?? SYSTEM_CLOCK;
  // 每装载实例一份生产出站（代理连接池随本实例释放，不跨实例共享，CFG-004）。
  const fetchFn = testDeps.fetch ?? createProductionFetch();
  // 生产日志通道（DSH-006，Refs #114；lead 裁决 = 此前 P1-2「待另裁」项的落地）：
  // 装配点单点从 cordis ctx.logger 派生 log（debug/info/warn/error 同名分级映射，结构化字段
  // 随消息透传），进宿主通道前过 host-log.js 脱敏闸（代理 URL userinfo / 带查询原始 URL 禁现，
  // 沿用 endpointOf/pacSourceOf 语义）。ctx.logger 缺席或形态不含分级方法（降级宿主形状）
  // 回落 NOOP_LOG——装载与搜索路径不抛。此前「插件 ctx 无日志服务」的 checkout 实证针对
  // ctx.log 面；cordis 根上下文内置 ctx.logger（子上下文原型继承可达，不经 inject 名单），
  // #88 warn 事件面与 POOL-006 轮替事件、FT-006c 兜底诊断事件自本包起真实送达宿主。
  // 注入日志面（testDeps.log / fetchDeps.log）优先级不变，仍为可观测/测试面（FT-006#3 先例）。
  const log = testDeps.log ?? deriveHostLog(ctx);
  const settings = createSettingsPort(ctx);
  const searchLogStore = createSearchLogStore({ settings, log });
  const fetchLogStore = createFetchLogStore({ settings });
  const onSearchLog = "onSearchLog" in testDeps ? testDeps.onSearchLog : (rec) => searchLogStore.append(rec);
  // getConfig(raw)：raw 缺省时自读（编排独立使用的默认行为）；传入 raw 时只从该份活配置规范化，不再读宿主。
  const getConfig = (raw) => readConfig(raw === undefined ? settings : { current: () => raw });
  const chain = testDeps.chain ?? createProductionChain(ctx, {
    getConfig,
    fetchFn,
    clock,
    log,
    onSearchLog,
    sanitizeText: testDeps.searchLogSanitize,
    sandbox: testDeps.sandbox,
  });
  const official = "official" in testDeps ? testDeps.official : createLazyHostOfficial(ctx);
  const provider = createSearchProvider({
    getConfig,
    getRouteConfig: () => settings.current(), // 每操作唯一一次 configuration() 读（见 dispatchSearch）
    chain,
    official,
    routeOf: testDeps.routeOf,
    officialRouteId: testDeps.officialRouteId,
  });

  // #87（Refs #87）：fetch provider 装配（D1 注入面 testDeps.fetchDeps；生产缺省全生产实现）。
  // dns 语义：显式注入优先；fetchDeps 整体缺省（生产）= 生产 DNS 预解析（FT-005 R4）；
  // fetchDeps 在场而 dns 省略（测试面）= 无预解析能力 —— CI 零真实 DNS 红线（G 闸口径）。
  const fd = testDeps.fetchDeps;
  const fetchDeps = {
    transport: fd?.transport ?? { open: (entry, opts) => ({ opts, fetch: fetchFn, close() {} }) },
    clock: fd?.clock ?? clock,
    credentials: fd?.credentials ?? hostCredentials(ctx),
    env: fd?.env ?? (globalThis.process?.env ?? {}),
    log: fd?.log ?? log,
    dns: fd?.dns ?? (fd ? undefined : productionDns()),
    officialFetchProvider: fd?.officialFetchProvider,
    onFetchLog: fd?.onFetchLog ?? ((record) => { void fetchLogStore.append(record); }),
  };
  const fetchRef = createFetchProvider({
    getSwitch: () => liveOwnConfig(ctx).fetchTakeover,
    // #245（Refs #221 DR-2）：available() 判据接线——宿主 web 行钉死（判定器 live 现读
    // ctx.configEditor.configuration()，异常降级 false；FT-003 修订注/D-FT9）。
    getWebPin: createHostFetchPinChecker(ctx),
    getConfig,
    fetchDeps,
  });

  // #119（Refs #119）：前向合规声明——详情页「页面策略」子级注入（宿主官方样板形态）。
  // 宿主 0.2.2-rc.5 实证：详情页不通用投影 Config schema（三槽注册制，本插件零注册），
  // 故此声明现状零画面变化；configure({ auto: false }) 声明「本插件不自配自动生成」，
  // 宿主消费该声明的将来版本落地前即为合规占位。约束：configure 对同 fiber 重复注册抛
  // → 子级恰一次；经 child.effect 挂 disposer 随卸载释放。能力探测：child.settings 缺席
  // （旧宿主/无该面）静默跳过，零副作用。顶层 export const inject 为装载包列表（[M4]），
  // 与本声明无关，原样零动。
  if (typeof ctx.inject === "function") {
    ctx.inject(["settings"], (child) => {
      if (child.settings?.configure === undefined) return;
      child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
    });
  }

  return ctx.effect(() => {
    const unregisters = [ctx.web.registerSearchProvider(provider)];
    // 能力探测注册：宿主 fetch 缝（registerFetchProvider）在场才注册 fetch provider；
    // 旧宿主静默跳过（search 侧不受影响）。重复 id 由宿主抛 WEB_DUPLICATE_PROVIDER（FT-001 钉）。
    if (typeof ctx.web.registerFetchProvider === "function") {
      unregisters.push(ctx.web.registerFetchProvider(fetchRef.provider));
    }
    return () => {
      for (const u of unregisters) {
        try {
          u();
        } catch {
          // 单个反注册失败不阻塞其余释放
        }
      }
      try {
        provider.release();
      } catch {}
      try {
        fetchRef.chain.release();
      } catch {}
      // CFG-004：卸载随释放代理出站连接池（closeAll 幂等；测试替身 fetch 无 closeAll 时安全跳过）。
      const closeOut = fetchFn.closeAll?.();
      if (process.platform === "win32") {
        const cleanup = testDeps.cleanupWindowsPacSandbox ?? cleanupWindowsPacSandbox;
        // #335：连接池结算后回收 PAC 授予的 ACL，并使能力探测缓存失效。
        if (typeof closeOut?.then === "function") return Promise.resolve(closeOut).finally(cleanup);
        cleanup();
      }
      return closeOut;
    };
  });
}
