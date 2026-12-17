// WP13 客户端挂载线：Client 产物入口（SET-001 / DSH-001）+ Issue #48 设置面板（SET-001..005）。
// Issue #80：详情页 bundle 配置表单（历史 BCF-001..006）已退役——配置入口唯一归设置页面板。
//
// 装载链（DSH 0.2.2-rc.5 app.asar 模板，权威）：
//   本文件顶层经 window.__ModuleLoader__.load({ id, factory }) 自注册；id 恒为包名。
//   宿主以 factory(require) 取得产物 { inject, apply }；React 只经 factory 入参 require("react")。
//
// 约束：
//   - 模块顶层零副作用；无 window 或无模块表时整体短路（node import / 测试不抛、零 DOM 接触）。
//   - inject 恰 ["slots"]（[C3]：client 静态 ctx 无 host 服务；声明 host → 包不激活）。apply 与组件
//     全程不读 ctx.host（读即抛 cannot get property "host" without inject）。
//   - 经典脚本、零 import、零构建、无 JSX：自包含，仅经 globalThis 探测宿主。
//   - 顶层零声明（Refs #336）：除装载链自注册语句所在闭包（整文件封入一个顶层 IIFE，本行以下
//     全部声明与自注册都在闭包内）外，不得向全局词法环境/全局对象写入任何名字。原因＝经典脚本
//     顶层绑定残留于页面，同页重复求值（升级页内同步、停用再启用、内容有变重装）必撞
//     Identifier already declared 致注册缺席（宿主报 loaded without registering）；同步义务＝
//     新增顶层名字即红（test/client-entry-reeval-336.test.js）。
//   - 幂等：同一 ctx.slots 重复 apply 只挂载一次；卸载 cleanup 经 ctx.effect 登记并清空幂等键。
//   - React 缺失（require 抛出或返回非 React 值）时组件安全降级为 null。
//
// 通道（同源 settings RPC；历史规格 bundle-config-ui [C8] 退役后由 settings-ui.md 与
// helpers/settings-panel-v02.js C-5 钉继续承担）：
//   读 = 同源 POST /api/settings/describe（args={}），取 namespaces 中 ns=search-chain 的 user 层与
//         revision（投影）；缺 revision 即禁止保存。
//   写 = 同源 POST /api/settings/mutate，args={ns, ops, expectedRevision}；凭据只写 = /api/credentials/set，args={ref,value}；
//         新 key 先写凭据、再写配置；toOps 对 moved/new entries 整条 set 并递归剥离秘密字段，稳定位置仍字段级 diff（D-1）。
//   合并/校验 = Component.contract（内联纯函数，与 src/config.js normalizeConfig 全等，对比钉见 test）。
//
// 本文件的常量为 src/constants.js 的本地镜像（TOOL_TYPES / 默认超时 / 凭据字段），变更须同步。

(function () {
const PROVIDER_ID = "search-chain";
const SEARCH_NS = "search-chain"; // settings namespace（行 id 同值）
const SECTION_SLOT = "settings.section";
const SECTION_TITLE = "千帆 FleetSeek";

/** 区域排序：live [L2] 既有 occupants 之后。 */
const SECTION_ORDER = 30;

/** CAT-001 类型（与 src/constants.js TOOL_TYPES 同值）。 */
const TOOL_TYPES = [
  "openai",
  "tavily",
  "exa",
  "brave",
  "bing",
  "gemini",
  "deepseek-search",
  "deepseek-agentic-search",
  "firecrawl",
  "parallel",
];
const DEFAULT_TIMEOUT_MS = 25000;
// #86 POOL-001/003：单条目凭据池（credentialRefs）上限（单一事实源 src/constants.js POOL_MAX；
// 本文件为客户端内联镜像——client-entry 不 import src/，同步义务见 config-write-gate.md 修订注）。
const POOL_MAX = 8;
const SECRET_FIELD = /^(apikey|api_key|key|secret|token|password|auth|authorization)$/i;
// PX-001/006/012（Refs #88）：与 src/constants.js / src/config.js 同形镜像（常量镜像义务）。
const PROXY_PINS = Object.freeze({ INHERIT: "inherit", DIRECT_ONLY: "directOnly", PROXY_ONLY: "proxyOnly" });
const PROXY_PIN_VALUES = Object.freeze(Object.values(PROXY_PINS));
const POSIX_CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;
// PX-001：全局代理明文字段族（top/entry 任意层出现即按 CFG-W-003 同规则清零并入清理闭集）。
const GLOBAL_PROXY_FIELD = /^globalproxy/i;
// PX-001（Refs #88）：全局代理默认凭据引用名（镜像 src/constants.js，自包含文件不得 import）——
// 仅作唯一名**前缀**（可识别出身）；不再作为任何写入值（二次整改 P0-B）。
const DEFAULT_GLOBAL_PROXY_REF = "search_chain_global_proxy";
// #88 第四批 P0 + 二次整改 P0-B（Refs #88）：每一次新 secret（**含首存**）恒生成真唯一 ref
// （crypto.randomUUID 去连字符 32hex，POSIX 合法；无 crypto 环境降级 时间戳+随机+序号，碰撞概率可忽略）。
// 首存不再写默认名：双面板并发首存会在默认名上撞名（A 生效后 B 覆盖、mutate 冲突 → 半成品改路由重现）。
// mutate 失败不静默改活路由：ref 随 mutate 原子切换，失败只留孤儿新 ref（文档化），绝不读旧 secret 回滚。
let gpRefSeq = 0;
function makeUniqueGlobalProxyRef() {
  let hex = "";
  try { hex = String(crypto.randomUUID()).replace(/-/g, ""); } catch { hex = ""; }
  if (!/^[a-f0-9]{32}$/.test(hex)) hex = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}${(++gpRefSeq).toString(36)}`;
  return `${DEFAULT_GLOBAL_PROXY_REF}_${hex}`;
}
// PX-012（Refs #88）：编辑器钉死单选选项（值/文案/data-role）。
// #120 PX-012：三态「继承/仅直连/仅代理」控件与字样整体退役（双态开关 + 问号 tooltip）。
// proxyOnly 仅存读兼容（进不出）；「继承」字样零呈现。帮助四要素（#142 起 hover/focus 呈现）=触发面/仅一次/关闭=仅当前路径/前提=全局代理已配置。
// #120 PX-012 四要素（sol 终评非阻塞①补全）：自有代理优先（建连成功后业务失败绝不改道，
// 与 P1-1 相位收敛一致）／建连失败按开关重试一次／置备前提=全局代理已配置／逐事件可见。
// #175 条目5 lead 追加裁决（同步收窄，Refs #175）：与 GLOBAL_PROXY_HELP_TEXT 同口径——全称承诺
// 「每一次改道…可见」与 FB-004 固定形裁决（改道腿失败后池内续轮命中：成功不携改道事实、仅脱敏
// 日志可见，sol 收敛轮 lead 裁决）存在矩阵落差，同形面一致适用（#176 原则），零行为改动。
// #185（用户目检直令）：文案呈现改版——①每句「。」「；」在渲染层分行（常量仍单行，分行面见
// splitHelpLines）；②关键业务承诺用 **加粗** 标记（render 经 parseHelpInline → <strong>，渲染只产节点、
// 零 HTML 字符串注入）；
// ③用户面零开发记号。内容事实逐字保义：#175 收窄的例外句、四要素、默认开/可关语义未动，只改呈现。
const RETRY_HELP_TEXT = "条目自有代理（含 PAC）或直连优先；**仅建连失败（查询尚未发给供应商）时**，按本开关自动经全局代理重试一次；"
  + "建连成功后的供应商侧业务失败**绝不改道**；全局代理需已配置，未配置不改道；"
  + "改道在结果与诊断可见——**例外：经全局代理重试失败后，池内下一个可用 key 命中时，该成功结果不携改道事实、仅脱敏日志可见**；关闭=仅当前路径。";
// #145 修订注二②（Refs #145）：PX-013 常驻披露全文迁入全局代理标题 tooltip——文本逐字保留，仅载体换层。
// #175 条目5（lead 裁决选 A·收窄文案，Refs #175）：原「每一次改道在结果首行与诊断中可见」为过度
// 承诺——sol 收敛轮 lead 裁决（src/search.js escMeta 全路径传递注）明定改道腿失败后池内续轮命中时，
// 成功返回形为 FB-004 固定形状不加键、该事实仅脱敏日志可见。文案如实反映该已裁决例外，零行为改动。
// #185（用户目检直令）：同 RETRY_HELP_TEXT 口径——渲染层分行、**加粗** 标关键承诺、用户面零开发记号；
// 事实（默认开启、#175 收窄例外句、可关语义）逐字保义。
const GLOBAL_PROXY_HELP_TEXT = "全局代理重试**默认开启**：条目自有代理（含 PAC）或直连优先；"
  + "**仅建连失败（查询尚未发给供应商）时**，按条目「自动全局代理」开关自动经全局代理重试一次，建连成功后的供应商侧业务失败**绝不改道**；"
  + "改道以全局代理地址已配置为前提——**未配置不改道**、失败原因会明示；"
  + "改道在结果首行与诊断中可见——**例外：经全局代理重试失败后，池内下一个可用 key 命中时，该成功结果不携改道事实、仅脱敏日志可见**。条目可在编辑器单独关闭。";
// §7 合同①键集并集（Refs #88 #86）：#86 credentialRefs 族 + #88 proxyPin 族并列；任一面板保存不得清他包字段。
// P2b（sol-87 同源钉）：未知字段透传谓词 = `HANDLED_ENTRY_FIELDS 含 k || SECRET_FIELD.test(k)`，
// 与 src/config.js 孪生面（L54 常量 + L126 过滤）同一判据源——改本处字段集/正则须同步 config 面
// （零 import 约束下镜像单表达式；search entry L133 与 fetch entry L167 两闸共用本谓词、零漂移）。
// #248（Refs #221，SET-002 修订注③）：useForFetch 摘入本清单＝#246 协调注预告的显式化落地——面板
// 不再走「未知布尔透传」interim（透传面下草稿经 normalizeEntry 透传原值、不判族不物化），改为
// normalizeEntry 显式处理（判族 throw 分叉＝minBudgetMs 同族）＋draftFrom 显式进草稿＋提交显式
// 物化/省略。config 孪生面（src/config.js L76）已含本键，两清单恢复逐键全等。
const HANDLED_ENTRY_FIELDS = ["id", "type", "name", "enabled", "credentialRef", "credentialRefs", "proxy", "proxyPin", "minBudgetMs", "useForFetch"];
// sol-87b 案2/批3③（lead 裁决）：fetch 条目字段集（镜像 src/config.js 同形；改一处须同步另一处）——
// HANDLED = fetch 条目接纳字段（D-FT1：不含搜索条目的池/pin）；
// SIBLING = 搜索条目专用（proxyPin/credentialRefs）——两闸显式拒（不得整键丢弃静默吞）。
const FETCH_ENTRY_HANDLED_FIELDS = ["id", "type", "name", "enabled", "credentialRef", "proxy"];
const FETCH_ENTRY_SIBLING_FIELDS = ["proxyPin", "credentialRefs"];
// #175 条目4（Refs #175）：MANAGED_ENTRY_KEYS 随 merge/mergeEntry 死面同退（唯一调用方即 mergeEntry；
// 测试等价面自带该常量于 test/helpers/panel-form-merge.js）。
/** 表单管理的顶层键：保存时恒产出 set（即便值未变）。 */
const MANAGED_TOP_KEYS = ["useOfficialDeepSeekSearch", "timeoutMs"];
// #87（Refs #87）：fetch 面常量镜像（与 src/constants.js 同值；同步义务见 transport.js 头注口径）。
// 0.4.0（Refs #221 #246，DR-1）：fetch 类型扩至两类型（tavily-extract + firecrawl-scrape）——
// legacy fetchEntries 读兼容与面板 fetch 类型判据随 src/constants.js FETCH_TOOL_TYPES 同步。
const FETCH_TOOL_TYPES = ["tavily-extract", "firecrawl-scrape"];
/** fetch 面三键（本面板不管理其草稿值；toOps 不得对其 unset，防搜索面保存清掉 fetch 配置）。 */
const FETCH_CONFIG_KEYS = ["fetchTakeover", "fetchEntries", "fetchOfficialFallback"];
// #248（Refs #221，DR-3/DR-4；SET-002 修订注③渲染门＝CFG-W-003 修订注写闸门，同一判据）：
// fetch 能力单源判据的浏览器镜像（零 import 经典脚本，同步义务见本文件头注常量镜像纪律；
// 字节恒等由 test/ft-248 static-twin 格对 src/constants.js 逐值钉）。
const FETCH_CAPABLE_SUPPLIERS = Object.freeze(["tavily", "firecrawl"]);
/** CFG-002 免 key 类型镜像（constants.js KEYLESS_TYPES）。 */
const KEYLESS_TYPES = Object.freeze(["bing", "parallel"]);
/** 类型 → 目录供应商镜像（constants.js supplierOfToolType：deepseek-* 归并 deepseek）。 */
const supplierOfToolType = (type) => (type.startsWith("deepseek") ? "deepseek" : type);
// §7 合同③（Refs #87）：全局代理面板三键（懒持久化）——搜索面板草稿不含它们，
// toOps 不得对其 unset，防搜索面保存清掉已保存的全局代理配置（与 fetch 三键对称）。
// OSB-004（Refs #152）：allowUnsandboxedPac 同族并入——本面板全局区块单键管理、懒持久，搜索草稿不含。
// #196（Refs #195/#196）：handshakeTimeout 同族并入——全局区块三态 select 单键管理、懒持久。
const GLOBAL_PROXY_KEYS = ["globalProxy", "proxyEscalation", "allowUnsandboxedPac", "handshakeTimeout"];
// SRH-003/004/007/008（Refs #218/#273）：调用记录配置键（双池+共用开关）与聚合分桶常量（镜像 src/constants.js，经典脚本零 import 约束）。
const SEARCH_LOG_KEYS = ["searchLog", "searchLogEnabled", "fetchLog"];
const SEARCH_LOG_MAX = 200;
const FETCH_LOG_MAX = 200;
const SEARCH_LOG_PAGE_SIZE = 10;
// #228（Refs #228，视觉返工·目检二驳）：流水行族去卡片化——紧凑单行五列。行容器内联样式列册
// ③④⑤⑥⑦（display/alignItems/flexWrap/minWidth/gap）；flex-wrap:nowrap 声明逐行钉（测试
// O-SRH-005-2 视觉钉）。族选择器 .sc-searchlog-row 承载基础档（PANEL_CSS，预批白名单扩格）。
const SEARCH_LOG_ROW_STYLE = Object.freeze({
  display: "flex",
  alignItems: "center",
  flexWrap: "nowrap",
  gap: "8px",
  minWidth: "0",
});
// #286（方案 B）：fetch 行左 3px 业务蓝 inset 竖条——不占列宽、贴合圆角、不写行内联 background、零新增 PANEL_CSS 选择器。
const SEARCH_LOG_FETCH_ROW_STYLE = Object.freeze({
  ...SEARCH_LOG_ROW_STYLE,
  boxShadow: "inset 3px 0 0 var(--dsw-alias-state-business-primary)",
});
// #286（方案 B）：调用类型标签样式——复用 .sc-type-badge 几何（已带 flex:none; white-space:nowrap），
// 显式保留 flex:"none" 防长查询/长 URL 挤扁；fetch 态仅覆写已证业务蓝描边与字色（不碰终态红绿）。
const SEARCH_LOG_KIND_SEARCH_BADGE_STYLE = Object.freeze({
  flex: "none",
});
const SEARCH_LOG_KIND_FETCH_BADGE_STYLE = Object.freeze({
  flex: "none",
  borderColor: "var(--dsw-alias-state-business-primary)",
  color: "var(--dsw-alias-state-business-primary)",
  fontWeight: 500,
});
const SEARCH_LOG_FILTER_BAR_STYLE = Object.freeze({
  display: "flex",
  alignItems: "center",
  gap: "6px",
  flexWrap: "wrap",
});
const SEARCH_LOG_CLEAR_SCOPE_ZH = "同时清空搜索与网页获取，不受筛选限制";
const SEARCH_LOG_CLEAR_SCOPE_EN = "Clears Search and Fetch, regardless of filter";
// #228：标题列内联样式列册⑧…⑬（flex/minWidth/maxWidth/overflow/textOverflow/whiteSpace）——
// 替换 #226 的 260px 写死；maxWidth＝28 汉字等效（14px 字号×28＝392px，字数等效上限，超出省略号；
// 用户直令：标题限制最长显示字数，免得变形）。
const SEARCH_LOG_TITLE_STYLE = Object.freeze({
  flex: "1 1 auto",
  minWidth: "0",
  maxWidth: "392px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
// #286（方案 B，O-CLI-016）：搜索行「类型标签 + 查询标题」整列槽位——保留原标题列 flex:1 1 auto / minWidth:0 / maxWidth:392px
// 外层约束，宽视口下不将 110px 供应商列与 78px 终态列右推；内层标题 span 继续 ellipsis/收缩，标签 flex:none 保持完整可见。
const SEARCH_LOG_TITLE_SLOT_STYLE = Object.freeze({
  flex: SEARCH_LOG_TITLE_STYLE.flex,
  minWidth: SEARCH_LOG_TITLE_STYLE.minWidth,
  maxWidth: SEARCH_LOG_TITLE_STYLE.maxWidth,
  display: "flex",
  alignItems: "center",
  gap: "6px",
});
// #228：最终供应商列内联样式列册⑭…⑲——lead 裁 2026-12-04 定宽：flex:0 0 auto＋width:110px
// 定宽（10 汉字等效＝列宽；box-sizing:border-box 使 110px＝列外宽），ellipsis 四件套保持
//（超长名省略号、短名/「—」留白占位）——各行供应商列左右缘对齐（excel 列感），根除窄列
// shrink 短桩与尾组漂移。#231（Refs #231）：行内撤 sc-type-badge 改纯文本 12px/18px＋label-secondary。
const SEARCH_LOG_PROVIDER_STYLE = Object.freeze({
  flex: "0 0 auto",
  width: "110px",
  boxSizing: "border-box",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "12px",
  lineHeight: "18px",
  color: "var(--dsw-alias-label-secondary)",
});
// #228：终态列内联样式列册——lead 二次裁 2026-12-04 定宽：width:78px（6 字「内容策略拒绝」
// 等效＝列宽；box-sizing:border-box 使 78px＝列外宽）＋文字左排＋ellipsis 四件套（冻结字面最长
// 6 字＝72px 入 padding box 不触省略）——全行左缘随供应商列刚性对齐。#231（Refs #231）：行内撤
// sc-type-badge 改纯文本（12px/18px，显式 flex:0 0 auto 锁宽，三档语义色由列册㉚㉛㉜承载）。
// 详情浮层元信息徽标行保持 auto（详情＝完整信息面，非列对齐面）。
const SEARCH_LOG_END_STYLE = Object.freeze({
  flex: "0 0 auto",
  width: "78px",
  boxSizing: "border-box",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  textAlign: "left",
  fontSize: "12px",
  lineHeight: "18px",
});
// #231（Refs #231）：流水行时刻纯文本样式（12px/18px＋label-tertiary，撤 sc-type-badge 描边盒）。
const SEARCH_LOG_TIME_STYLE = Object.freeze({
  flex: "none",
  width: "132px",
  fontSize: "12px",
  lineHeight: "18px",
  color: "var(--dsw-alias-label-tertiary)",
  whiteSpace: "nowrap",
});
// #228 + #231（Refs #231，SRH-005 ⑧）：同族按钮同形声明集列册⑳…㉖——「← 返回/搜索记录/详情/刷新/清空记录/翻页」
// 同形（flex:none＋nowrap＋28px/0 10px/12px/18px/sm 圆角）。
const SEARCH_LOG_BUTTON_STYLE = Object.freeze({
  flex: "none",
  whiteSpace: "nowrap",
  height: "28px",
  padding: "0 10px",
  fontSize: "12px",
  lineHeight: "18px",
  borderRadius: "var(--dsw-radius-sm)",
});
// #231（Refs #231，SRH-005 ⑦/⑧）：详情浮层面板内联样式列册㉗㉘㉙——
// width/maxHeight/overflowY（复用 .sc-dialog 主题感知表面，仅补浮层尺寸与长内容滚动）；列表视图化后列表 dialog 样式退役。
const SEARCH_LOG_DETAIL_DIALOG_STYLE = Object.freeze({
  width: "min(920px, calc(100vw - 32px))",
  maxHeight: "calc(100vh - 64px)",
  overflowY: "auto",
});
const SEARCH_LOG_TABLE_HEADERS = Object.freeze([
  "条目名",
  "entryId",
  "类型",
  "归因码",
  "路径",
  "耗时",
  "出站",
  "key",
  "reason",
]);
const SEARCH_LOG_TABLE_HEADERS_EN = Object.freeze([
  "Entry",
  "entryId",
  "Type",
  "Code",
  "Path",
  "Duration",
  "Outbound",
  "key",
  "reason",
]);
const FETCH_LOG_TABLE_HEADERS = Object.freeze([
  "序号",
  "获取方式",
  "供应商类型",
  "条目名",
  "结果码",
  "耗时",
]);
const FETCH_LOG_TABLE_HEADERS_EN = Object.freeze([
  "#",
  "Fetch mode",
  "Supplier Type",
  "Entry Name",
  "Result",
  "Duration",
]);
const SEARCH_LOG_TABLE_STYLE = Object.freeze({
  width: "100%",
  borderCollapse: "separate",
  borderSpacing: 0,
  borderTop: "1px solid var(--dsw-alias-settings-card-stroke)",
  borderLeft: "1px solid var(--dsw-alias-settings-card-stroke)",
  fontSize: "12px",
  lineHeight: "18px",
});
const SEARCH_LOG_TH_STYLE = Object.freeze({
  position: "sticky",
  top: 0,
  zIndex: 1,
  background: "var(--dsw-alias-bg-module-platform)",
  padding: "6px 8px",
  textAlign: "left",
  fontWeight: 500,
  color: "var(--dsw-alias-label-secondary)",
  whiteSpace: "nowrap",
  borderBottom: "1px solid var(--dsw-alias-settings-card-stroke)",
  borderRight: "1px solid var(--dsw-alias-settings-card-stroke)",
});
const SEARCH_LOG_TD_STYLE = Object.freeze({
  padding: "6px 8px",
  verticalAlign: "top",
  color: "var(--dsw-alias-label-primary)",
  whiteSpace: "nowrap",
  overflowWrap: "anywhere",
  borderBottom: "1px solid var(--dsw-alias-settings-card-stroke)",
  borderRight: "1px solid var(--dsw-alias-settings-card-stroke)",
});
const SEARCH_LOG_HOP_NAME_STYLE = Object.freeze({
  display: "block",
  flex: "0 1 auto",
  minWidth: 0,
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  fontSize: "12px",
  lineHeight: "18px",
});
const SEARCH_LOG_DETAIL_QUERY_BASE_STYLE = Object.freeze({
  display: "inline-block",
  maxWidth: "360px",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  fontSize: "12px",
  lineHeight: "18px",
  color: "var(--dsw-alias-label-secondary)",
  verticalAlign: "bottom",
});
// #231（Refs #231，SRH-005 目检三驳）：终态纯文本三档语义色列册㉚㉛㉜——SEARCH_LOG_END_LABELS
// 值域闭集全矩阵映射：OK→success、OK_EMPTY/CANCELLED→secondary、其余含未知/空码→error。
const SEARCH_LOG_END_COLORS = Object.freeze({
  OK: "var(--dsw-alias-state-success-primary)",
  OK_EMPTY: "var(--dsw-alias-label-secondary)",
  CANCELLED: "var(--dsw-alias-label-secondary)",
});
const SEARCH_LOG_END_ERROR_COLOR = "var(--dsw-alias-state-error-primary)";
const searchLogEndColorOf = (endCode) => (
  typeof endCode === "string" && Object.prototype.hasOwnProperty.call(SEARCH_LOG_END_COLORS, endCode)
    ? SEARCH_LOG_END_COLORS[endCode]
    : SEARCH_LOG_END_ERROR_COLOR
);
const SEARCH_LOG_BUCKET_ORDER = Object.freeze([
  "超时",
  "网络失败",
  "代理失败",
  "凭据或权限失败",
  "额度不足",
  "被限流",
  "通道限制",
  "响应异常",
  "内容策略拒绝",
  "配置异常",
  "跳过（无凭据/预算下限）",
  // #302（Refs #302/#218，SRH-004 #302 修订注「新增行」追加表尾）：十失败桶在前、非失败家族压尾
  //（#218 桶序语义）——「已取消」与「跳过」同为非失败桶，紧随其后居末位；既有 11 桶前缀零漂移。
  "已取消",
]);
const SEARCH_LOG_BUCKET_MAP = Object.freeze({
  ENTRY_TIMEOUT: "超时",
  ENTRY_NETWORK: "网络失败",
  ENTRY_PROXY: "代理失败",
  ENTRY_CREDENTIALS: "凭据或权限失败",
  ENTRY_QUOTA: "额度不足",
  ENTRY_RATE_LIMITED: "被限流",
  ENTRY_CHANNEL_LIMIT: "通道限制",
  ENTRY_BAD_RESPONSE: "响应异常",
  ENTRY_CONTENT_POLICY: "内容策略拒绝",
  CONFIG_INVALID: "配置异常",
  CONFIG_CREDENTIALS_UNREADABLE: "配置异常",
  CONFIG_SAVE_FAILED: "配置异常",
  PAC_FETCH_FAILED: "配置异常",
  PAC_EVAL_FAILED: "配置异常",
  PAC_ROUTE_FAILED: "配置异常",
  PAC_ISOLATION_REQUIRED: "配置异常",
  CONFIG_ROW_UNAVAILABLE: "配置异常",
  SKIPPED_NO_KEY: "跳过（无凭据/预算下限）",
  SKIPPED_MIN_BUDGET: "跳过（无凭据/预算下限）",
  // #302 PARA-007（Refs #302）：快停取消渠道 → 「已取消」桶（与「跳过」同为非失败桶；取消≠失败，
  // 不进任何失败桶）。桶列账已落：SEARCH_LOG_BUCKET_ORDER 同步扩列至十二桶（「已取消」紧随「跳过」
  // 之后居末位，#302 修订注新增行追加表尾），徽标列与聚合形随动，见 test/para-bucket-order-302。
  PARA_CANCELLED: "已取消",
});
const SEARCH_LOG_END_LABELS = Object.freeze({
  OK: "成功",
  OK_EMPTY: "空结果",
  CANCELLED: "已取消",
  CHAIN_NOT_CONFIGURED: "未配置",
  CHAIN_KEYS_MISSING: "缺少凭据",
  CHAIN_UPSTREAM_FAILURES: "全部失败",
  CHAIN_BUDGET_EXHAUSTED: "总预算耗尽",
  CHAIN_CONTENT_POLICY: "内容策略拒绝",
});
const SEARCH_LOG_END_LABELS_EN = Object.freeze({
  OK: "OK",
  OK_EMPTY: "Empty",
  CANCELLED: "Cancelled",
  CHAIN_NOT_CONFIGURED: "Not Configured",
  CHAIN_KEYS_MISSING: "Missing Credentials",
  CHAIN_UPSTREAM_FAILURES: "All Failed",
  CHAIN_BUDGET_EXHAUSTED: "Budget Exhausted",
  CHAIN_CONTENT_POLICY: "Content Policy",
});
/** OSB-004 有效值读面：user 层显式键优先（懒持久语义），否则 base；缺省 = false（默认拒）。
 * 自足判形（模块级先于 isPlainObject 定义点使用，零 TDZ 依赖）。 */
const effAllowUnsandboxedPac = (proj) => {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const u = plain(proj && proj.user) ? proj.user : {};
  const b = plain(proj && proj.base) ? proj.base : {};
  return (Object.hasOwn(u, "allowUnsandboxedPac") ? u.allowUnsandboxedPac : b.allowUnsandboxedPac) === true;
};
/** #196（Refs #195/#196）握手闸三态常量（镜像 src/constants.js HANDSHAKE_TIMEOUT_*，三镜像同步义务：
 *  constants.js ↔ config.js 文案 ↔ 本浏览器内联镜像）。effHandshakeModeOf 回显投影与 effAllowUnsandboxedPac
 *  同款优先序：user 显式合法值 > base 合法值 > 缺省 relaxed（盘上脏值回显兜到缺省——回显面不抛不空值，
 *  脏值由读闸纠正，面板零写脏值）。 */
const HANDSHAKE_TIMEOUT_MODES = ["off", "relaxed", "strict"];
const DEFAULT_HANDSHAKE_TIMEOUT = "relaxed";
const effHandshakeModeOf = (proj) => {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const u = plain(proj && proj.user) ? proj.user : {};
  const b = plain(proj && proj.base) ? proj.base : {};
  const v = Object.hasOwn(u, "handshakeTimeout") ? u.handshakeTimeout : b.handshakeTimeout;
  return HANDSHAKE_TIMEOUT_MODES.includes(v) ? v : DEFAULT_HANDSHAKE_TIMEOUT;
};
/** #302（Refs #302）并行三键面板镜像（HANDSHAKE_TIMEOUT_MODES/FETCH_TOOL_TYPES 镜像纪律同族——
 *  经典脚本零 import；同步义务：改此处须同步 src/config.js 读侧判据，para-config-gate M2-①
 *  两闸等值钉：校验判据与定位文案与读侧逐字节等值，fieldFamily="parallel" 单一族名覆盖三键）。 */
const PARALLEL_MODES = ["off", "auto", "always"];
const PARALLEL_MAX_PROVIDERS_CAP = 5;
const DEFAULT_PARALLEL_MODE = "off"; // off=缺省不实体化（PARA-006：parallel 省略=off 归消费面默认）
/** #302 toOps unset 豁免判据键集（lead 裁决 2026-12-15）：max/min 无条件保护；parallel 走
 *  「唯一差异」判据（paraSoleOmission，见 toOps）——三格 ③a/③b/③c 唯一同时满足的纯函数判据。 */
const PARA_CONFIG_KEYS = Object.freeze(["parallel", "parallelMaxProviders", "parallelMinResults"]);
const PARA_PROTECTED_KEYS = Object.freeze(["parallelMaxProviders", "parallelMinResults"]);
/** #302 并行三态回显投影（effHandshakeModeOf 同款优先序）：user 显式合法值＞base 合法值＞缺省 off
 *  （盘上脏值回显兜到缺省——回显面不抛不空值，脏值由读闸纠正，面板零写脏值）。 */
const effParallelModeOf = (proj) => {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const u = plain(proj && proj.user) ? proj.user : {};
  const b = plain(proj && proj.base) ? proj.base : {};
  const v = Object.hasOwn(u, "parallel") ? u.parallel : b.parallel;
  return PARALLEL_MODES.includes(v) ? v : DEFAULT_PARALLEL_MODE;
};
/** #302 并行数字键有效值读面（effParallelModeOf 同款优先序）：user＞base＞undefined（无键）；
 *  脏值（非正整数，含 null）兜「无值」（回显空=留空态；上限判归写闸，此处只判形）。 */
const effParallelNumOf = (proj, key) => {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const u = plain(proj && proj.user) ? proj.user : {};
  const b = plain(proj && proj.base) ? proj.base : {};
  const v = Object.hasOwn(u, key) ? u[key] : b[key];
  return Number.isInteger(v) && v >= 1 ? v : undefined;
};
/** #302 数字键留空态回显（无值/脏值=空串=留空；有值=数值化字符串——placeholder 家族「留空」语义）。 */
const effParallelNumTextOf = (proj, key) => {
  const n = effParallelNumOf(proj, key);
  return n === undefined ? "" : String(n);
};
/** #302 二改（Refs #302，SET#302 二改注③，2026-12-16 维护者目检拍板）：并行上限下拉——
 *  「不封顶」选项值=空串（键省略等值面：缺省回显选中「不封顶」，选回即单键 unset op，
 *  与原「留空＝不实体化＝不封顶」写路完全等价）；数字选项值=纯数字 1–5（数值化落盘）。 */
const PARALLEL_MAX_NO_CAP_VALUE = "";
/** #302 二改注③：并行上限下拉选项集与选中值判据（纯函数，渲染零写）。
 *  n＝启用且有凭据的条目数（组件面 entryStatusState==="ready" 与 prepareParallelPool 池计数面
 *  同源：启用 ∩（免 key ∨ 凭据可读），调用方传入）；saved＝盘上已存有效值（effParallelNumOf
 *  读面，undefined=无键）。选项＝「不封顶」＋1…min(5,n) 升序；已存值 v∉基础选项且 1≤v≤5 →
 *  额外列出 v（不偷改配置：该枚入列并回显选中）；选中值＝saved 在列即用，否则「不封顶」
 *  （缺省回显「不封顶」=原「留空」缺省投影；脏值兜不封顶——回显面不抛不空值）。 */
const parallelMaxOptionsOf = (n, saved) => {
  const count = Number.isInteger(n) && n > 0 ? Math.min(n, PARALLEL_MAX_PROVIDERS_CAP) : 0;
  const vals = [];
  for (let i = 1; i <= count; i++) vals.push(i);
  const savedOk = Number.isInteger(saved) && saved >= 1 && saved <= PARALLEL_MAX_PROVIDERS_CAP;
  if (savedOk && !vals.includes(saved)) vals.push(saved);
  vals.sort((a, b) => a - b);
  return {
    options: [PARALLEL_MAX_NO_CAP_VALUE, ...vals.map((v) => String(v))],
    value: savedOk ? String(saved) : PARALLEL_MAX_NO_CAP_VALUE,
  };
};
/** #262（Refs #221，FT-003）「接管网页获取」有效值读面：判据逐字段照抄 effAllowUnsandboxedPac——
 *  user 显式键优先（懒持久语义）＞ base ＞ 缺省 false（缺省不补值，FT-003）。脏值（非布尔）经 === true
 *  投关（回显面不抛不空值，脏值由读闸纠正，面板零写脏值——与 pacUnlocked/handshakeMode 投影同款）。 */
const effFetchTakeover = (proj) => {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const u = plain(proj && proj.user) ? proj.user : {};
  const b = plain(proj && proj.base) ? proj.base : {};
  return (Object.hasOwn(u, "fetchTakeover") ? u.fetchTakeover : b.fetchTakeover) === true;
};
/** OSB-004 徽标平台旗标（仅披露面，裁决权在宿主探测）：客户端 navigator 形似 darwin 则不显徽标；
 *  navigator 缺席（测试 harness/远程浏览器）保守读作非 darwin——多显徽标不缺显。 */
const clientPlatformLooksDarwin = () => {
  try {
    const n = typeof navigator !== "undefined" ? navigator : null;
    const p = (n && ((n.userAgentData && n.userAgentData.platform) || n.platform)) || "";
    return /mac|iphone|ipad/i.test(String(p));
  } catch {
    return false;
  }
};
/** OSB-004（Refs #152）+ #156：「信任所有 PAC」? 悬浮 tooltip 全文（NAM-003 纪律；常驻段落退役入气泡）。
 *  #185（用户目检直令）：渲染层分行、**加粗** 标关键承诺；「语义见规格 OSB-004」开发记号句删除（用户面
 *  只讲业务）；风险事实（不下载不求值给出路、进程内防线三数值、无 OS 级硬边界、macOS 沙箱不参与）逐字保义。 */
const PAC_UNSANDBOXED_HELP_TEXT =
  "默认关闭：无 OS 级隔离的环境（Linux/Windows，或 macOS 系统沙箱不可用）下，远程 PAC 脚本**不下载、不求值**，" +
  "相关条目显式失败并给出路（直连/固定代理）。开启 = 知情接受远程 PAC 仅受进程内防线约束" +
  "（密封求值、24 MiB 内存上限、2 秒超时），**无 OS 级硬边界**；此时 PAC 条目卡片常显徽标。" +
  "macOS 系统沙箱可用时始终走沙箱、本开关不参与。";

// #209（Refs #209，用户实机目检直令 2026-12-03）：全局区三处常驻说明迁入「?」悬浮 tooltip——措辞字符
// 逐字承原常驻 p 块（#204 对齐版，test/ft-209 L2 对账迁移前原文）；**加粗** 仅标关键业务承诺（lead 裁决 A：
// #185 家族形，渲染剥标记后 DOM textContent/aria-label 与原文逐字恒等，strong 字重色为气泡既有家族样式）。
// official 段同步义务（两处分列，非单一来源——本文件经典脚本零 import 约束，无法 import catalog.js）：
// 与 src/settings/catalog.js OFFICIAL_HINT 剥标记后须逐字恒等，由 test/ft-209 跨文件字符级钉防单侧漂移。
const OFFICIAL_HELP_TEXT = "仅对 DeepSeek 官方 API 会话生效；关闭后相关会话改用下方搜索工具。**官方搜索不另按次收费**，**模型用量仍按 token 计费**。";
const TIMEOUT_HELP_TEXT = "**单次搜索的共享总预算**；按剩余时间与剩余启用工具数均分给各次尝试，单条超时或失败后在剩余总预算内回退到下一个工具。";
const HANDSHAKE_HELP_TEXT = "直连与 PAC 判定直连在建连阶段独立计时：超时按直连失败归因，配置了全局代理的条目**按各自开关自动经全局代理重试一次**；**响应阶段的正常慢响应不受影响**，代理条目不受本开关影响。";
// #302（Refs #302，SET#302 修订注＋二改注）：并行搜索区块三「?」披露文案（二改：三控件同一行，
// 披露正文逐字不变）——spec 修订注正字逐字承
// （settings-ui.md #302 修订注第 1/2/3 条；全角＝/×与半角 " = " 混排形态原样，para-panel-302 ⑦ 字符级钉）。
// ** 加粗为 #185 家族纪律（tooltip-copy-185 ③-2 成对钉）：渲染层剥标记（aria-label）/转 strong（气泡
// DOM 文本）后与 spec 正字逐字恒等（ft-209「剥标记恒等」同款比较口径）。
const PARALLEL_HELP_TEXT = "**关闭**＝按保存顺序逐个尝试条目（现行行为）。**智能判断**＝简单查询走顺序尝试，复杂查询把所有可用条目同时发起。**始终并行**＝每次搜索把所有可用条目同时发起。并发请求会**各自计入供应商用量**，请留意配额。";
const PARALLEL_MAX_HELP_TEXT = "一次搜索最多同时发起几个条目，其余条目排队：**只有并行渠道全部失败或没有结果时才依次尝试**。一次网页搜索工具会查多个问题，**供应商请求数＝问题数×并行条目数**，并行越多用量越大。";
const PARALLEL_MIN_HELP_TEXT = "部分渠道返回后，累计去重结果数达到该数量、且已有至少两个渠道返回（含失败或超时）时，**取消其余渠道并合并已有结果**。**留空 = 关闭 = 等全部渠道返回后再合并**。";
const SEARCH_LOG_BILLING_HELP_TEXT = "出站请求数（估算）按本地发起次数估算，与尝试次数不等：凭据轮换或经全局代理改道会让单次尝试发出多笔出站请求；" + "**供应商计费不可见**，本地统计仅供排查参考。";
const SEARCH_LOG_OFFICIAL_HELP_TEXT = "搜索仅记录经自定义搜索链发起的查询，**官方 DeepSeek 分支不记录**；" + "实际路由进本插件的 **fetch 官方直通会记一条**，但**提取商出网为零**，调用记录仅保存在本地配置中。";
const SEARCH_LOG_LIMIT_HELP_TEXT = "本地按搜索池与 fetch 池**各自最多保留最近 200 条**记录（不是合并 200 条），并非全量历史；" + "超出上限后各池按最旧记录淘汰，共用开关关闭后搜索与 fetch 均不再写入，已有记录仍可查看或一并清空。";
const SEARCH_LOG_HELP_EN = Object.freeze({
  billing: "Outbound requests (est.) counts local requests and differs from attempts: key rotation or global proxy escalation sends multiple outbound requests per attempt; **vendor billing is not visible**, so local stats are for troubleshooting only.",
  official: "Search logs only custom search queries, and **official DeepSeek search is not logged**; **official direct fetch routed through this plugin logs one entry** with **zero extractor outbound**, and records are saved locally only.",
  limit: "Locally retains **up to 200 recent records each** for search and fetch pools (not 200 combined), not full history; older entries in each pool are evicted first, and disabling the shared toggle stops both search and fetch writes while keeping existing records viewable or clearable together.",
});
// #233（Refs #233）：条目最小预算「?」披露文案（保底等待窗口 + 总预算自动抬升；剥 ** 后与 settings-ui.md 逐字恒等）。
const MIN_BUDGET_HELP_TEXT = "至少保证这段等待时间：**轮到该条目时先预留此窗口，余额再均分**；**总预算自动抬升到不低于各启用条目最小预算之和**。留空 = 禁用。";
// #248（Refs #221，FT-004 修订注/FT-007 修订注 披露责任）：「用于获取网页」开关「?」气泡分供应商四要素
// （提取商／URL 随发什么／SSRF 边界／兜底行为）＋计费与免费额度；共同门控句（取货三闸未齐＝官方直通，
// A12 口径：不得把未接管写成静默——#245 合入语义：fetchTakeover 未开＝官方直通，URL 不发提取商；＋
// 与卡面启用互不影响红线）单一来源拆条，按供应商组成全文（USE_FOR_FETCH_HELP_BY_SUPPLIER）——组件内
// 散落字面量=禁止；剥 ** 后全文由 test/ft-248 逐字钉（计费事实源：docs/user billing 卡 tavily/firecrawl）。
const USE_FOR_FETCH_TAVILY_HELP_TEXT =
  "打开后：被获取的 URL 发给 **Tavily Extract**，本条目 key 作为鉴权随发（与搜索段同一 key）；宿主凭据与 Cookie 不随发。" +
  "localhost 与私网地址本机拒绝，重定向逐跳复检；提取商全链失败时回落宿主官方匿名抓取（默认开，可在兜底开关关闭）。" +
  "计费口径：Basic 提取**每成功提取 5 个 URL 计 1 credit**，免费额度**每月 1,000 credits**（按月额度），超出按账号套餐计费。" +
  "Basic 档不回报重定向落点地址，终址存在残余风险（逐跳复检为本机闸门口径，供应商侧不回报落点）。";
const USE_FOR_FETCH_FIRECRAWL_HELP_TEXT =
  "打开后：被获取的 URL 发给 **Firecrawl Scrape**，本条目 key 作为鉴权随发（与搜索段同一 key）；宿主凭据与 Cookie 不随发。" +
  "localhost 与私网地址本机拒绝，重定向逐跳复检；提取商全链失败时回落宿主官方匿名抓取（默认开，可在兜底开关关闭）。" +
  "计费口径：**每页返回文档即计 1 credit**，免费额度**每月 1,000 credits**（按月额度），超出按账号套餐计费；" +
  "社媒 URL 按类型与数据源另行计 **2–50 credits**。";
const USE_FOR_FETCH_PRECONDITION_HELP_TEXT =
  "本开关与卡面「启用」互不影响，各自独立生效；" +
  "「接管网页获取」与宿主选择本插件未同时开启时，网页获取按**宿主官方直通**进行，URL 不发给提取商，本开关不产生任何提取商请求。";
/** 渲染面全文组成（单一来源拼装；test/ft-248 helpTip 字节钉同式复算）。 */
const USE_FOR_FETCH_HELP_BY_SUPPLIER = Object.freeze({
  tavily: USE_FOR_FETCH_TAVILY_HELP_TEXT + USE_FOR_FETCH_PRECONDITION_HELP_TEXT,
  firecrawl: USE_FOR_FETCH_FIRECRAWL_HELP_TEXT + USE_FOR_FETCH_PRECONDITION_HELP_TEXT,
});
// #262（Refs #221，FT-003/FT-003 修订注/D-FT9；口径=docs/user/fetch-takeover.md §1 行为表）：卡面
// 「接管网页获取」主开关「?」气泡——三层门关系（本开关 ∧ 宿主 web 获取选择 ∧ 条目「用于获取网页」
// 全真才外发提取商）＋半开态＝官方直通非报错（#245 合入语义；A12 纪律：不得把未接管写成静默——
// 每格假态均写明「官方直通／零提取商请求」去向）＋供应商无关（具体提取商/鉴权/计费在条目
// 「用于获取网页」气泡 USE_FOR_FETCH_*，卡面不重复）。「打开它不会替你改宿主的选择」承 FT-003
// 「插件不得代写 web 行」与 §1 第 2 步原文口径；「宿主官方直通」「URL 不发给提取商」承
// USE_FOR_FETCH_PRECONDITION 同句族（两气泡同源措辞，test/ft-262 字节钉）。
const TAKEOVER_HELP_TEXT =
  "打开它不会替你改宿主的选择：本开关、宿主「网页获取」选择本插件、条目「用于获取网页」三层全真，被获取的 URL 才会**经第三方提取商出网**。" +
  "任一层未开＝零提取商请求；宿主已选择本插件而本开关未开（已选择但未接管）时，网页获取**按宿主官方直通继续服务**——URL 不发给提取商，也不报错。" +
  "本开关不区分供应商：用哪家提取商、随发的鉴权 key 与计费口径，在条目「用于获取网页」的气泡里披露；拨关本开关，网页获取即回到官方直通。";

// #185（用户目检直令）：tooltip 文案注册册（防矩阵缺席）——全部「?」悬浮气泡文案必须入册；
// test/tooltip-copy-185.test.js 对源码抽面：*_HELP_TEXT 常量声明面与注册面一一对应（新 tooltip 不入册=红）。
// #209：全矩阵随迁六条（retry/global-proxy/pac/official/timeout/handshake）。
// #248：「用于获取网页」分供应商两条＋共同门控句入册（USE_FOR_FETCH_HELP_BY_SUPPLIER 为拼装面不入册，
// 其组成成员均已入册）。
// #262：卡面「接管网页获取」主开关气泡入册（第 14 条）。
const TOOLTIP_HELP_TEXTS = [RETRY_HELP_TEXT, GLOBAL_PROXY_HELP_TEXT, PAC_UNSANDBOXED_HELP_TEXT, OFFICIAL_HELP_TEXT, TIMEOUT_HELP_TEXT, HANDSHAKE_HELP_TEXT, PARALLEL_HELP_TEXT, PARALLEL_MAX_HELP_TEXT, PARALLEL_MIN_HELP_TEXT, SEARCH_LOG_BILLING_HELP_TEXT, SEARCH_LOG_OFFICIAL_HELP_TEXT, SEARCH_LOG_LIMIT_HELP_TEXT, MIN_BUDGET_HELP_TEXT, USE_FOR_FETCH_TAVILY_HELP_TEXT, USE_FOR_FETCH_FIRECRAWL_HELP_TEXT, USE_FOR_FETCH_PRECONDITION_HELP_TEXT, TAKEOVER_HELP_TEXT];
/** #185 无障碍名/纯文本承载（aria-label 用）：仅剥 ** 加粗标记为纯文本——单行串，与渲染 textContent 拼接同串
 *  （编辑器标签钉 #142②「disclosure 内容=无障碍名同串」判据随迁零破坏）。 */
const helpPlainText = (text) => String(text).split("**").join("");
/** #185 分行：每个句号「。」、分号「；」后换行（句末标点保留在本行尾）；句内逗号不拆。
 *  行=block 行元素（.sc-tip-line）；textContent 拼接无缝零换行——oracle DOM 文本探测面零差异。 */
const splitHelpLines = (text) => {
  const lines = [];
  let buf = "";
  for (const ch of String(text)) {
    buf += ch;
    if (ch === "。" || ch === "；") { lines.push(buf); buf = ""; }
  }
  if (buf !== "") lines.push(buf); // 尾段无句末标点也成行（防御：文案演化不吞句）
  return lines;
};
/** #185 轻量 markdown 极简解析：**只支持 **加粗****——段序列 [{bold,text}]，标记本身不出文本。
 *  不产含标记的字符串、全程 DOM 节点构建、零 HTML 字符串注入（注入面零）；奇数个 ** 的孤标记按原文落段。 */
const parseHelpInline = (line) => {
  const segs = [];
  let bold = false;
  let rest = String(line);
  for (;;) {
    const i = rest.indexOf("**");
    if (i === -1) {
      if (rest !== "") segs.push({ bold, text: rest });
      return segs;
    }
    if (i > 0) segs.push({ bold, text: rest.slice(0, i) });
    bold = !bold;
    rest = rest.slice(i + 2);
  }
};

// #118（用户反馈）：sidebar 条目位窄空间品牌分语言——中文「千帆」/其余「FleetSeek」；
// 面板内标题位仍用组合名 SECTION_TITLE（O-2 决议有效，本行只影响 settings.section label）。
// 语言源 = 宿主语言面 ctx.locale（@deepseek-ai/dsh-client-locale：getSnapshot().active 为
// 已解析偏好；不造第二套语言状态）。语言面缺席（旧装载面/测试 harness）退化组合名——
// 与既有钉「label=千帆 FleetSeek」的无 locale 语义一致。
const BRAND_ZH = "千帆";
const BRAND_OTHER = "FleetSeek";
const sectionLabel = (ctx) => {
  const face = ctx && ctx.locale;
  if (!face || typeof face.getSnapshot !== "function") return SECTION_TITLE;
  const snapshot = face.getSnapshot() || {};
  const active = String(snapshot.active == null ? "" : snapshot.active).toLowerCase();
  return active.startsWith("zh") ? BRAND_ZH : BRAND_OTHER;
};
const isEnglishLocale = (localeFace) => {
  if (!localeFace) return false;
  let active = "";
  if (typeof localeFace === "string") active = localeFace;
  else if (typeof localeFace.getSnapshot === "function") {
    const snapshot = localeFace.getSnapshot() || {};
    active = snapshot.active == null ? "" : String(snapshot.active);
  }
  const lower = active.trim().toLowerCase();
  return lower !== "" && !lower.startsWith("zh");
};

/** 已挂载的 ctx.slots 幂等键；卸载 cleanup 清除。 */
const mounted = new WeakMap();

globalThis.window?.__ModuleLoader__?.load({
  id: "dsh-fleetseek",
  factory(require) {
    // React 经宿主模块表注入的 require 取得；缺失或异常时降级为 null（组件渲染 null）。
    let React = null;
    try {
      const candidate = require("react");
      React = candidate && typeof candidate.createElement === "function" ? candidate : null;
    } catch {
      React = null;
    }

    // ───────────────────────── 内联纯函数面（Component.contract）─────────────────────────
    // 与 src/config.js 同形裁决：validate ≡ normalizeConfig（对比钉在测试内）。不依赖 DOM/fetch/react。

    const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
    // sol 第三轮（Refs #88）：新契约字段族违规的结构化标记（写闸分叉判据）——镜像 src/config.js
    // ConfigError.fieldFamily；legacy 违规不带该属性。分叉按结构化标记而非文案关键词
    // （反例钉：合法条目 id="proxyPin" 撞 legacy 重复 id 文案不得误分叉）。
    const invalid = (message, family) => {
      const e = new Error(message);
      e.code = "CONFIG_INVALID";
      if (family !== undefined) e.fieldFamily = family;
      return e;
    };

    function assertHttpUrl(text, where, family) {
      let u;
      try {
        u = new URL(text);
      } catch {
        throw invalid(`${where} 必须是绝对 HTTP(S) URL`, family);
      }
      if (u.protocol !== "http:" && u.protocol !== "https:") throw invalid(`${where} 必须是 HTTP(S) URL`, family);
    }

    /** 镜像 src/config.js normalizeProxy。family（可选）：违规打字段族标（sol-87b 批2②：
     * fetch 条目传 "fetch" → validate 分叉走新契约 throw 形）。 */
    function normalizeProxy(raw, where, family) {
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

    // POOL-001/003/010（#86）凭据池双闸写侧：与 src/config.js normalizeCredentialRefs 逐字同形
    // （文案与检查序一致；两闸双向全等由 pool-oracle-gates 钉）。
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
      // POOL-001/003/010：credentialRefs 池形态（旧形态单引用零变化；合法空数组省略该键）。
      const refs = normalizeCredentialRefs(raw.credentialRefs, {
        where,
        type: raw.type,
        hasCredentialRef: out.credentialRef !== undefined,
      });
      if (refs !== undefined) out.credentialRefs = refs;
      const proxy = normalizeProxy(raw.proxy, where);
      if (proxy !== undefined) out.proxy = proxy;
      // PX-012（Refs #88）+ #120 PX-006 双态演化（与读闸 src/config.js 同形镜像，CFG-W-001 等价钉）：
      // 开=inherit/省略（输出省略键）、关=directOnly；proxyOnly 读兼容存量值。directOnly+自有 proxy
      // （固定形与 PAC 形同域，#142）合法化；proxyOnly+自有 proxy 维持互斥（含 PAC）。
      let proxyPin = PROXY_PINS.INHERIT;
      if (raw.proxyPin !== undefined) {
        if (typeof raw.proxyPin !== "string" || !PROXY_PIN_VALUES.includes(raw.proxyPin)) {
          throw invalid(`${where}.proxyPin 必须是 "inherit" | "directOnly" | "proxyOnly"`, "proxyPin");
        }
        proxyPin = raw.proxyPin;
      }
      if (proxy !== undefined && proxyPin !== PROXY_PINS.INHERIT) {
        const legal = proxyPin === PROXY_PINS.DIRECT_ONLY;
        if (!legal) {
          throw invalid(
            `${where}.proxyPin 与条目自有 proxy 互斥（自有代理条目（含 PAC 形）仅允许 inherit 或 directOnly；proxyOnly 强制全局与自有代理矛盾）`,
            "proxyPin",
          );
        }
      }
      if (proxyPin !== PROXY_PINS.INHERIT) out.proxyPin = proxyPin;
      // #197（Refs #195/#197）：条目级最小预算下限（镜像读闸 src/config.js normalizeEntry 同判据：
      // 可选正整数毫秒、缺省不实体化；fieldFamily="minBudgetMs" → validate throw 分叉）。
      if (raw.minBudgetMs !== undefined) {
        if (!Number.isSafeInteger(raw.minBudgetMs) || raw.minBudgetMs <= 0) {
          throw invalid(`${where}.minBudgetMs 必须是正整数毫秒（缺省=禁用条目预算下限）`, "minBudgetMs");
        }
        out.minBudgetMs = raw.minBudgetMs;
      }
      // #248（Refs #221，CFG-W-003 修订注②/SET-002 修订注③）：条目级「用于获取网页」开关（镜像读闸
      // src/config.js normalizeEntry 的 useForFetch 块，同判据顺序/同文案逐字：可选布尔、缺省与显式
      // false 均不实体化（proxyPin/minBudgetMs 同款缺省不实体化纪律）；true × 免 key/非 fetch-capable
      // 供应商拒绝（helper 判据=constants.js FETCH_CAPABLE_SUPPLIERS/KEYLESS_TYPES 镜像，免 key 检查
      // 先于供应商判据，两闸同序）；fieldFamily="useForFetch" → validate throw 分叉（minBudgetMs 同族）。
      if (raw.useForFetch !== undefined) {
        if (typeof raw.useForFetch !== "boolean") {
          throw invalid(`${where}.useForFetch 必须是布尔值（缺省=不用于获取网页）`, "useForFetch");
        }
        if (raw.useForFetch === true) {
          if (KEYLESS_TYPES.includes(raw.type)) {
            throw invalid(`${where}.useForFetch 不能用于免 key 类型 "${raw.type}"——免 key 供应商无提取能力，不可用于获取网页`, "useForFetch");
          }
          const supplier = supplierOfToolType(raw.type);
          if (!FETCH_CAPABLE_SUPPLIERS.includes(supplier)) {
            throw invalid(`${where}.useForFetch 不能用于类型 "${raw.type}"（供应商 "${supplier}" 无提取能力）——当前可用于获取网页：${FETCH_CAPABLE_SUPPLIERS.join(" / ")}`, "useForFetch");
          }
          out.useForFetch = true;
        }
      }
      // sol 第三轮（Refs #88）：保留面跳过判定并入统一闭集（legacy 八名族 ∪ globalProxy 族，合法引用豁免）——
      // 与读闸 src/config.js normalizeEntry 同判据（两闸 deepEqual 反例钉：条目级 globalProxyUrl 等
      // globalProxy 族名明文标量写闸不得透传，读闸丢弃）。
      for (const [k, v] of Object.entries(raw)) {
        if (HANDLED_ENTRY_FIELDS.includes(k) || (isSecretClosureKey(k) && !isLegitGlobalProxyRefValue(k, v))) continue;
        if (["string", "number", "boolean"].includes(typeof v)) out[k] = v;
      }
      return out;
    }

    /** #87 FT-009 fetch 条目规范化（与 src/config.js normalizeFetchEntry 同形；fieldFamily="fetch" 标记供
     * validate 分叉）。未知字段面（sol-87b 案2/批3③ lead 裁决）：兄弟族键（搜索条目专用）显式拒；
     * 其余未知字段整键丢弃（两闸同形，不建第三形态）；合法引用豁免族不受影响。 */
    function normalizeFetchEntry(raw, index) {
      const where = `fetchEntries[${index}]`;
      const fail = (message) => { throw invalid(message, "fetch"); };
      if (!isPlainObject(raw)) fail(`${where} 必须是对象`);
      if (typeof raw.id !== "string" || raw.id.trim() === "") fail(`${where}.id 必须是非空字符串`);
      if (typeof raw.type !== "string" || !FETCH_TOOL_TYPES.includes(raw.type)) {
        fail(`${where}.type 不是已知 fetch 类型（当前支持 ${FETCH_TOOL_TYPES.join(" / ")}）`);
      }
      const name = raw.name === undefined ? raw.type : raw.name;
      if (typeof name !== "string") fail(`${where}.name 必须是字符串`);
      const enabled = raw.enabled === undefined ? true : raw.enabled;
      if (typeof enabled !== "boolean") fail(`${where}.enabled 必须是布尔值`);
      const out = { id: raw.id.trim(), type: raw.type, name, enabled };
      if (raw.credentialRef !== undefined && raw.credentialRef !== null && raw.credentialRef !== "") {
        if (typeof raw.credentialRef !== "string" || raw.credentialRef.trim() === "") {
          fail(`${where}.credentialRef 非法`);
        }
        out.credentialRef = raw.credentialRef.trim();
      }
      const proxy = normalizeProxy(raw.proxy, where, "fetch");
      if (proxy !== undefined) out.proxy = proxy;
      // sol-87b 批3③（lead 裁决）：兄弟族键（搜索条目专用，D-FT1 冻结分离——fetch 条目不收
      // pin/pool，非缺陷仅显式化）显式拒——安全意图字段永不静默吞（不得整键丢弃）。
      for (const k of FETCH_ENTRY_SIBLING_FIELDS) {
        if (Object.hasOwn(raw, k)) {
          fail(`${where}.${k} 是搜索条目专用字段，fetch 条目不接受（D-FT1：fetch 条目不收 pin/pool 键）`);
        }
      }
      // sol-87b 案2（lead 裁决）：未知字段整键丢弃（scalar/对象/数组均不透传，与读闸同形，
      // 不建第三形态）；合法引用豁免族不受影响（唯一合法形态 = 精确键 globalProxy 持 POSIX
      // 凭据引用名——引用是数据非明文，round-trip 零留存）。
      for (const [k, v] of Object.entries(raw)) {
        if (FETCH_ENTRY_HANDLED_FIELDS.includes(k)) continue;
        if (isSecretClosureKey(k) && isLegitGlobalProxyRefValue(k, v)) out[k] = v;
      }
      return out;
    }

    function normalizeConfig(raw) {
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
      if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw invalid("timeoutMs 必须是正整数毫秒");

      // PX-001/002（Refs #88）+ #120 二轮（与 src/config.js 读闸同形，两闸等价钉 CFG-W-001）：
      // 省略=默认开且输出省略键（默认值不实体化）；显式布尔原样保留；组合拒绝废止（PX-001 验收2/3）。
      let proxyEscalation;
      if (raw.proxyEscalation !== undefined) {
        if (typeof raw.proxyEscalation !== "boolean") {
          throw invalid("proxyEscalation 必须是布尔值", "proxyEscalation");
        }
        proxyEscalation = raw.proxyEscalation;
      }
      const globalProxy = normalizeGlobalProxyRef(raw.globalProxy);
      // #87（Refs #87）：fetch 面三键默认补齐（与 src/config.js 同形——两闸等价钉要求输出键集一致）。
      const fetchTakeover = raw.fetchTakeover === undefined ? false : raw.fetchTakeover;
      if (typeof fetchTakeover !== "boolean") throw invalid("fetchTakeover 必须是布尔值", "fetch");
      const rawFetchEntries = raw.fetchEntries === undefined ? [] : raw.fetchEntries;
      if (!Array.isArray(rawFetchEntries)) throw invalid("fetchEntries 必须是数组", "fetch");
      const fetchEntries = rawFetchEntries.map((e, i) => normalizeFetchEntry(e, i));
      const seenFetch = new Set();
      for (const e of fetchEntries) {
        if (seenFetch.has(e.id)) throw invalid(`fetchEntries 中 id 重复：${e.id}`, "fetch");
        seenFetch.add(e.id);
      }
      const fetchOfficialFallback = raw.fetchOfficialFallback === undefined ? true : raw.fetchOfficialFallback;
      if (typeof fetchOfficialFallback !== "boolean") throw invalid("fetchOfficialFallback 必须是布尔值", "fetch");
      // OSB-004（Refs #152）：与 src/config.js 同形镜像（两闸等价钉）——非布尔拒绝、显式布尔才进输出。
      if (raw.allowUnsandboxedPac !== undefined && typeof raw.allowUnsandboxedPac !== "boolean") {
        throw invalid("allowUnsandboxedPac 必须是布尔值", "allowUnsandboxedPac");
      }
      // #196（Refs #195/#196）：与 src/config.js 同形镜像（两闸等价钉）——三态枚举外拒绝（打
      // fieldFamily="handshakeTimeout" → validate throw 分叉），显式合法值才进输出（缺键不实体化）。
      if (raw.handshakeTimeout !== undefined) {
        if (typeof raw.handshakeTimeout !== "string" || !HANDSHAKE_TIMEOUT_MODES.includes(raw.handshakeTimeout)) {
          throw invalid('handshakeTimeout 必须是 "off" | "relaxed" | "strict" 之一', "handshakeTimeout");
        }
      }
      // #302 PARA-006：并行三键同形镜像（两闸等价钉 = para-config-gate M2-①：判据/文案/fieldFamily
      // 与 src/config.js 读侧逐字节等值；判据在顶层键存在性不在值内容——条目 id="parallel" 零触发）。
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
      // #87 条件输出（与 src/config.js 同形——两闸等价钉要求输出键集一致）：输入未携带的 fetch 键
      // 不进输出（CFG-004 落盘=输出 ∩ FT-007#3 未触碰零新键）；缺键默认由消费面承担（FT-003#1）。
      const out = {
        entries,
        useOfficialDeepSeekSearch: useOfficial,
        timeoutMs,
      };
      if (proxyEscalation !== undefined) out.proxyEscalation = proxyEscalation;
      if (globalProxy !== undefined) out.globalProxy = globalProxy;
      if (Object.hasOwn(raw, "fetchTakeover")) out.fetchTakeover = fetchTakeover;
      if (Object.hasOwn(raw, "fetchEntries")) out.fetchEntries = fetchEntries;
      if (Object.hasOwn(raw, "fetchOfficialFallback")) out.fetchOfficialFallback = fetchOfficialFallback;
      if (Object.hasOwn(raw, "allowUnsandboxedPac")) out.allowUnsandboxedPac = raw.allowUnsandboxedPac;
      if (Object.hasOwn(raw, "handshakeTimeout")) out.handshakeTimeout = raw.handshakeTimeout;
      // #302 条件实体化输出（与读侧同形——两闸等价钉要求输出键集一致）：输入携带才进输出。
      if (Object.hasOwn(raw, "parallel")) out.parallel = raw.parallel;
      if (Object.hasOwn(raw, "parallelMaxProviders")) out.parallelMaxProviders = raw.parallelMaxProviders;
      if (Object.hasOwn(raw, "parallelMinResults")) out.parallelMinResults = raw.parallelMinResults;
      return out;
    }

    /** PX-006（Refs #88）：globalProxy 只存凭据引用名，永不存明文 URL（与读闸同文）。 */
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


    // §7 合同③（Refs #88 #86）：写闸分叉字段族——#86 credentialRefs 池族与 #88 全局代理族
    // （proxyEscalation / globalProxy / entries[i].proxyPin）并入**同一分叉函数**，不得出现两套 validate 行为。

    function validate(raw) {
      let normalized;
      try {
        normalized = normalizeConfig(raw);
      } catch (e) {
        // #86/#88/#87 统一分叉规则（§7 合同②③，以 #86 包装为底）：新契约字段族违规 = 预检抛错，
        // 写闸预检面（preCheck/commit 预检）直接 catch 呈现；legacy 字段违规维持返回形态 { ok:false, code, issues }。
        // 抛错文案逐字来自读闸（normalizeCredentialRefs / normalizeConfig 全局代理族）——双向等价由
        // pool-oracle-gates / px-oracle-gates 两闸钉。
        // sol 第三轮（Refs #88）：分叉判据 = 结构化标记 e.fieldFamily（invalid(message, family) 打标，
        // 镜像 src/config.js ConfigError.fieldFamily）——禁用文案关键词 includes（反例：合法条目
        // id="proxyPin" 使 legacy 重复 id 文案撞族名而误分叉）。
        // #87 fetch 字段族（fetchTakeover/fetchEntries/fetchOfficialFallback）违规同走该分叉（invalid(..., "fetch") 打标 fieldFamily="fetch"）。
        if (e && typeof e.fieldFamily === "string") throw e;
        return {
          ok: false,
          code: "CONFIG_INVALID",
          issues: [{ message: String((e && e.message) || "配置未通过校验") }],
        };
      }
      // #86 Oracle 钉（POOL-001 两闸双向逐字段一致）：成功直接返回归一化配置（≡ 读闸 normalizeConfig 输出）。
      // #86/#88 合并注（PR #105 交付记录同步）：本函数成功形态相对 v0.2.0 有 BREAKING 变更——
      // 成功 = 直返归一化配置对象（v0.2.0 为 { ok:true, config } 包装），池字段族违规 = throw，
      // legacy 违规 = { ok:false, code, issues }。全部包装点（try/catch 转 legacy/可见错误面）：
      // ① 载入路径 effective 预检（load）② commitReorder 预检 ③ submitEditor preCheck（外层 catch 呈现）
      // ④ editorBlock 渲染门（try/catch 转 issues）。#88 合并 client-entry.js 时以此四处为协调锚点。
      return normalized;
    }

    // #175 条目4（Refs #175）：merge()/mergeEntry 死面删除——v0.2 编辑器「整单合并」遗面，现行
    // 三写路全部以 toOps 路径补丁直落、生产零调用方；其头注释「未知键与既有 apiKey 原样保留」
    // 把保留明文的合并语义固化在生产契约面，与 constants.js SECRET_KEY_CLOSURE 明文闭集单一
    // 事实源直接矛盾（生产写路秘密剥离权威唯一：stripSecrets/secretClosureCleanupOps）。测试侧
    // 等价面迁至 test/helpers/panel-form-merge.js（SET-003 toOps 编码格语义零漂移）。
    // 历史语义（供测试侧 helper 对照）：表单管理字段覆盖 current；未知键与既有 apiKey 原样保留
    // （merged 面）；表单明文字段忽略——仅测试可见，明文键必须剥，禁止再接入生产写路。

    function deepEq(a, b) {
      if (a === b) return true;
      if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
      if (Array.isArray(a) !== Array.isArray(b)) return false;
      const ka = Object.keys(a);
      const kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEq(a[k], b[k]));
    }

    // PX-001（Refs #88）：全局代理明文判形——字段族名 + 值含 "://" 或 "@"（引用名恒为 POSIX，不含二者）。
    const isGlobalProxyPlaintext = (v) => typeof v === "string" && (v.includes("://") || v.includes("@"));

    // §7 合同②统一闭集（Refs #88 #86，单一事实源 src/constants.js SECRET_KEY_CLOSURE；本文件为零 import
    // 内联镜像）：注册单元 ① legacy secret 八名族（#86 stripSecrets 注册点，CFG-W-003；POOL 侧确认闭集无需
    // 新增字段名——credentialRefs 只存引用名、明文凭据永入 credentials 服务不进配置）② globalProxy 字段名族
    // （#88 全局代理明文）。递归按字段名匹配、数组按元素递归，不做值形态扫描（避免误伤用户数据，边界记录于
    // config-write-gate.md 修订注）；扩展点：#87 fetch key 明文族以追加正则注册同名单元。
    const isSecretClosureKey = (k) => SECRET_FIELD.test(k) || GLOBAL_PROXY_FIELD.test(k);
    /** 合法形态豁免：唯一合法键 globalProxy（精确名）持 POSIX 凭据引用名（引用存放合法、明文不合法）。 */
    const isLegitGlobalProxyRefValue = (k, v) =>
      String(k).toLowerCase() === "globalproxy" &&
      typeof v === "string" &&
      v.trim() !== "" &&
      POSIX_CREDENTIAL_REF.test(v.trim());
    /** 合法形态豁免（Refs #218）：searchLog[i].hops[j].key 为脱敏池序号对象 { index, size }，非明文凭据。 */
    const isLegitSearchLogKey = (path, k, v) =>
      Array.isArray(path) &&
      path.length === 4 &&
      path[0] === "searchLog" &&
      path[2] === "hops" &&
      k === "key" &&
      isPlainObject(v) &&
      Number.isInteger(v.index) &&
      Number.isInteger(v.size) &&
      Object.keys(v).length === 2;

    /** 递归收集命中 secret 闭集的字段路径（任意深度、任意位置；数组下标字符串化与 ops path 同形）。
     * 第六批（Refs #88）：命中即将删除的父键→只输出父路径、不扫后代——父+子双 unset 会让 apply
     * 在子条上重建已删父键（extra/password 清不掉；globalProxy={password:…} 先删后建 {} 致终检抛错堵死保存）。
     * 与 stripSecretClosure 同口径（命中即整子树跳过），保证 ops 应用结果与剥离结果完全相等。 */
    function secretClosurePaths(value, path, out) {
      if (value === null || typeof value !== "object") return out;
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) secretClosurePaths(value[i], [...path, String(i)], out);
        return out;
      }
      for (const [k, v] of Object.entries(value)) {
        const p = [...path, k];
        if (isSecretClosureKey(k) && !isLegitGlobalProxyRefValue(k, v) && !isLegitSearchLogKey(path, k, v)) {
          out.push(p);
          continue;
        }
        if (v !== null && typeof v === "object") secretClosurePaths(v, p, out);
      }
      return out;
    }

    /** 统一清理闭集 → unset ops（第一批 P0：legacy secret 族 + globalProxy 族一次跑全；第三批④：对最终候选层调用，删除流索引正确）。 */
    function secretClosureCleanupOps(userLayer) {
      return secretClosurePaths(isPlainObject(userLayer) ? userLayer : {}, [], []).map((path) => ({ op: "unset", path }));
    }

    /** 递归剥离明文字段（secret 闭集）：ops 的 set 值绝不携带既有/表单的闭集命中 key（P2-1 + #88 第二批①）；
     * globalProxy 键的合法引用形态豁免（refs-only 契约），searchLog[i].hops[j].key 池序号豁免。 */
    function stripSecrets(v, path = []) {
      if (Array.isArray(v)) return v.map((el, i) => stripSecrets(el, [...path, String(i)]));
      if (v !== null && typeof v === "object") {
        const out = {};
        for (const [k, child] of Object.entries(v)) {
          if (isSecretClosureKey(k) && !isLegitGlobalProxyRefValue(k, child) && !isLegitSearchLogKey(path, k, child)) continue;
          out[k] = stripSecrets(child, [...path, k]);
        }
        return out;
      }
      return v;
    }

    /** 读闸等价预检的 scrub：base+user 合并目标中的全局代理明文不得让预检误抛（清零由清理 ops 承载）。 */
    function scrubGlobalProxyPlaintext(obj) {
      if (!isPlainObject(obj)) return obj;
      const out = {};
      for (const [k, v] of Object.entries(obj)) {
        if (k === "entries") {
          out.entries = Array.isArray(v) ? v.map((e) => (isPlainObject(e) ? scrubGlobalProxyPlaintext(e) : e)) : v;
          continue;
        }
        if (GLOBAL_PROXY_FIELD.test(k) && isGlobalProxyPlaintext(v)) continue;
        out[k] = v;
      }
      return out;
    }

    /** 路径补丁 reducer（与 settings 宿主 mutate 语义同形：数值段=数组下标；unset 数组段=splice）。 */
    function applyOne(state, op) {
      const segs = op.path.map((s) => (/^\d+$/.test(s) ? Number(s) : s));
      let node = state;
      for (let i = 0; i < segs.length - 1; i++) {
        const k = segs[i];
        if (node[k] === undefined || node[k] === null) node[k] = typeof segs[i + 1] === "number" ? [] : {};
        node = node[k];
      }
      const last = segs[segs.length - 1];
      if (op.op === "set") node[last] = structuredClone(op.value);
      else if (Array.isArray(node) && typeof last === "number") node.splice(last, 1);
      else delete node[last];
    }

    /** #302 裁决判据（toOps 内部用，lead 裁 2026-12-15）：并行「唯一差异」形态——state 的全体
     *  非并行族顶层键（含 entries）均在 nxt 且值 deepEq；并行族键（含 parallel 自身）的省略
     *  不参与判据（其豁免/产出由 toOps 单键单判）。三格钉（para-config-gate M2-③）：③a entries
     *  异 → false（他表单保护）；③b timeoutMs 异 → false（保护）；③c 其余全等 → true（产出
     *  [{unset parallel}]＝SET#302「拨回关闭=键省略」面板路径）。 */
    function paraSoleOmission(state, nxt) {
      return Object.keys(state)
        .filter((k) => !PARA_CONFIG_KEYS.includes(k))
        .every((k) => Object.hasOwn(nxt, k) && deepEq(state[k], nxt[k]));
    }

    /**
     * 产出路径补丁（set/unset），作用于 current 后 ≡ next（剥离明文后）。
     * 位置不变的条目维持字段级 diff；仅位置变化/新追加条目以整条 set，且 set 值递归剥离秘密键。
     * 删除通过从尾部 unset 收尾，避免重排引入无关列表覆写（D-1）。
     */
    function toOps(next, current) {
      // 写闸等价预检（CFG-W-001 / CFG-W-002）：凡读闸必拒的形态，产出补丁前先以 CONFIG_INVALID 拒绝。
      // 仅作预检，保留 nxt 原始键集以避免注入缺省顶层键引发额外 diff（D-1）。
      normalizeConfig(next);
      const ops = [];
      const state = structuredClone(isPlainObject(current) ? current : {});
      const emit = (op) => {
        const o = op.op === "set" ? { op: "set", path: op.path, value: stripSecrets(op.value, op.path) } : op;
        ops.push(o);
        applyOne(state, o);
      };
      const nxt = isPlainObject(next) ? next : {};
      for (const key of Object.keys(state)) {
        // §7 合同③（Refs #87）：三方对称——fetch 三键归 fetch 面、全局代理三键归全局代理面板
        //（均懒持久化），搜索面板草稿不含它们——不得 unset，否则搜索面保存会清掉
        // 已保存的 fetch/全局代理配置（CFG-W-003 同族数据保护）。
        // SRH-007（Refs #218）：searchLog / searchLogEnabled 同受保护，避免常规配置保存清空搜索历史或开关。
        // #302（Refs #302）lead 裁决（2026-12-15）：并行三键 unset 豁免——parallelMaxProviders/
        // parallelMinResults 无条件保护（并入 FETCH/GLOBAL_PROXY/SEARCH_LOG 同一单一来源保护键集，
        // 他表单保存零触碰）；parallel 仅当「其省略为唯一差异」时产出 unset（parallel∈state ∧ ∉nxt ∧
        // state 其余非并行族顶层键（含 entries）均在 nxt 且 deepEq）＝SET#302「拨回关闭=键省略」
        // 面板路径，其余省略形态零触碰。裁决理由：三格 ③a/③b/③c 唯一同时满足的纯函数判据；
        // 备选「三键全保护＋专用单键 mutate」被否——SET#302 修订注冻结面要求 toOps 直接承载拨回关闭。
        // 生产安全边界：他表单草稿须携三键或自有键有差异（条目编辑器只传 {entries} → 非并行差异 → 保护成立）。
        if (key !== "entries" && !(key in nxt) && !FETCH_CONFIG_KEYS.includes(key) && !GLOBAL_PROXY_KEYS.includes(key) && !SEARCH_LOG_KEYS.includes(key)) {
          if (PARA_PROTECTED_KEYS.includes(key)) continue;
          if (key === "parallel" && !paraSoleOmission(state, nxt)) continue;
          emit({ op: "unset", path: [key] });
        }
      }
      for (const key of Object.keys(nxt)) {
        if (key === "entries") continue;
        if (MANAGED_TOP_KEYS.includes(key) || !deepEq(state[key], nxt[key])) emit({ op: "set", path: [key], value: nxt[key] });
      }
      const target = nxt.entries;
      if (target === undefined) {
        if (state.entries !== undefined) emit({ op: "unset", path: ["entries"] });
        return ops;
      }
      if (!Array.isArray(target)) {
        emit({ op: "set", path: ["entries"], value: target });
        return ops;
      }
      if (!Array.isArray(state.entries)) emit({ op: "set", path: ["entries"], value: [] });
      for (const t of target) if (!isPlainObject(t)) throw invalid("entries 含非对象项");
      for (let i = 0; i < target.length; i++) {
        const t = target[i];
        const cur = state.entries[i];
        if (isPlainObject(cur) && cur.id === t.id) {
          for (const k of Object.keys(t)) {
            if (!deepEq(cur[k], t[k])) emit({ op: "set", path: ["entries", String(i), k], value: t[k] });
          }
          for (const k of Object.keys(cur)) {
            if (!(k in t)) emit({ op: "unset", path: ["entries", String(i), k] });
          }
        } else {
          emit({ op: "set", path: ["entries", String(i)], value: t });
        }
      }
      for (let i = state.entries.length - 1; i >= target.length; i--) {
        emit({ op: "unset", path: ["entries", String(i)] });
      }
      return ops;
    }

    // Issue #55 最小面归一化助手：持久层条目 id 可能带首尾空白——读入仅经 normalizeEntry trim 进草稿/校验面，
    // 写回不得改写原持久 id（保留 raw、最小字段级 diff）。草稿 id 为 trim 形态，故「草稿/编辑身份 ↔ 持久行」
    // 的比对一律按 trim 后身份进行；非字符串 id 保持原严格相等语义（正常 id 行为逐位不变）。
    function normEntryId(id) {
      return typeof id === "string" ? id.trim() : id;
    }
    function sameEntryId(a, b) {
      return typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : a === b;
    }

    /**
     * 二轮修复（B-007/009）：编辑器绑定守卫——候选列表与「最新持久化列表」只允许在绑定条目一行上不同。
     * 新建：长度 +1、前段逐行相同、新条目恰在末尾；编辑：长度与位置不变、其余行逐行相同。
     * 任一不符 = 持久快照与编辑器绑定漂移（stale 竞态）→ 拒发（宁可可见报错，不得静默覆盖他条目）。
     */
    function singleEntryDiff(user, candidate, boundId) {
      const list = isPlainObject(user) && Array.isArray(user.entries) ? user.entries : [];
      if (!Array.isArray(candidate)) return false;
      const isBound = (e) => isPlainObject(e) && sameEntryId(e.id, boundId); // #55：绑定 id 为草稿（trim）形态，持久行可能带首尾空白
      if (candidate.filter(isBound).length !== 1) return false; // 绑定条目须在候选中恰出现一次
      const boundIdx = candidate.findIndex(isBound);
      const curIdx = list.findIndex(isBound);
      const sameRow = (a, b) => isPlainObject(a) && isPlainObject(b) && a.id === b.id && a.type === b.type
        && a.name === b.name
        && (a.enabled !== false) === (b.enabled !== false)
        && (a.credentialRef ?? "") === (b.credentialRef ?? "");
      if (curIdx < 0) {
        if (candidate.length !== list.length + 1 || boundIdx !== candidate.length - 1) return false;
        for (let i = 0; i < list.length; i++) if (!sameRow(list[i], candidate[i])) return false;
        return true;
      }
      if (candidate.length !== list.length || boundIdx !== curIdx) return false;
      for (let i = 0; i < list.length; i++) if (i !== curIdx && !sameRow(list[i], candidate[i])) return false;
      return true;
    }

    // §7 合同①（Refs #87）：fetchEntries 明文密钥清理已由 #88 单源闭集 secretClosureCleanupOps 承担
    // （secretClosurePaths 递归整层 userLayer，含 fetchEntries；判据 = isSecretClosureKey 统一闭集）。
    // 原 sol-87 P0-4 本地复刻清单（secretCleanupOps，判据 SECRET_FIELD）已删——fetch key 明文族
    // 与 legacy 八名族同名单元（constants.js SECRET_KEY_CLOSURE 单源），无新增正则、无本地清单。

    /** 二轮修复：权威快照乐观更新——把本轮成功 ops 应用到 user 层克隆（与宿主 mutate 同形；随后读回仍为权威）。 */
    function applyOpsToLayer(layer, ops) {
      const out = structuredClone(isPlainObject(layer) ? layer : {});
      for (const op of ops) applyOne(out, op);
      return out;
    }

    /**
     * 三轮修复（B-012 键盘重排焦点断链）：重排渲染提交后的回焦目标裁决——键盘焦点须跟随被移动条目。
     * 仅当被移动条目仍在新列表中才回焦（条目已被移除等 → 放弃意图）；入参非字符串/空、列表非法 → null。
     */
    function reorderFocusTarget(movedId, nextEntries) {
      if (typeof movedId !== "string" || movedId === "") return null;
      if (!Array.isArray(nextEntries)) return null;
      return nextEntries.some((e) => isPlainObject(e) && e.id === movedId) ? movedId : null;
    }

    /**
     * 四轮修复（B-007/009/019 污染源）：SET-006 新建/编辑提交名称门裁决（SPC-023「新建=完整校验」）。
     * name 须 trim 后非空——空名/纯空白名不得落库（落库后界面占位「（未命名条目）」，
     * 并污染下游校验面）。合法 → null；不合法 → 编辑器动作行上方 role=alert 呈现的错误文本。
     * 仅本面板提交面收紧：运行时 normalizeConfig（src/config.js）保持对 legacy 空名行宽容
     * （name 只用于展示/文案，运行时不因空名拒载整份配置）。
     */
    function entryNameGate(name) {
      return (typeof name === "string" && name.trim() !== "") ? null : "名称不能为空（纯空白无效）：请输入名称后再提交。";
    }

    // ─────────────────────── SET-008 跨分区草稿保全：纯函数面（Component.contract） ───────────────────────
    // cache: Map；key = 条目 id（新建条目为稳定临时 id）| 全局键 draftCacheGlobalKey（超时草稿）。
    // 条目记录 = { mode:"edit"|"create", type, fields:{ name, credentialRef }, key, baseRevision }；
    // 全局记录 = { timeoutText, baseRevision }。
    // draftCacheApply 语义（重挂校验）：
    //   版本一致 → 回填字段/key/超时，并给出自动重开的 editingId（新建=重新入列+重开）；
    //   版本冲突 → 草稿保留（仍回填）+ conflicts(kind=version)——提交=按最新版本重放、取消=显式丢弃；
    //   外部删除 → conflicts(kind=deleted) 且自 cache 移除该记录（带因显式丢弃）；
    //   投影无 revision 或 cache 为空 → null（跳过校验）。不静默丢弃、不自动重放。
    const DRAFT_CACHE_GLOBAL_KEY = "__global__";
    function draftCacheApply(cache, proj, draft) {
      if (!cache || !proj || typeof proj.revision !== "number" || cache.size === 0) return null;
      let entries = draft.entries;
      const keys = {};
      const poolKeys = {}; // #86 POOL-009 + sol P0：槽位缓冲复原（entryId → 带身份槽位数组，只写不回显）
      const credDirty = {}; // sol P1：显式触碰/增删标志复原（删槽/清空意图不靠明文非空反推）
      // 槽位记录归一：对象 {value, keptRef} 原样（身份保留）；旧形态字符串值 → 无身份新槽
      // （历史缓存降级语义：留空=丢弃、填入=新 ref，不做身份臆测）。
      const normSlots = (raw) => {
        if (!Array.isArray(raw) || raw.length === 0) return undefined;
        return raw.map((s) => (isPlainObject(s)
          ? { value: typeof s.value === "string" ? s.value : "", keptRef: typeof s.keptRef === "string" && s.keptRef !== "" ? s.keptRef : null }
          : { value: typeof s === "string" ? s : "", keptRef: null }));
      };
      let editingId = null;
      const conflicts = [];
      for (const [id, rec] of cache) {
        if (id === DRAFT_CACHE_GLOBAL_KEY) {
          if (typeof rec.baseRevision !== "number" || rec.baseRevision !== proj.revision) {
            conflicts.push({ text: "回退超时：起草后设置版本已变化，草稿已保留", kind: "version" });
          }
          continue;
        }
        const label = (rec.fields && rec.fields.name) || rec.type || id;
        const existing = entries.find((e) => e.id === id);
        if (rec.mode === "create") {
          if (existing) { conflicts.push({ text: `新条目「${label}」：当前设置已存在同 id 条目，按版本冲突处理`, kind: "version" }); continue; }
          // #88 第三批②：新建草稿的 proxyPin 一并复原。
          entries = [...entries, { id, type: rec.type, name: (rec.fields && rec.fields.name) ?? "", enabled: true, credentialRef: (rec.fields && rec.fields.credentialRef) ?? "", proxyPin: (rec.fields && rec.fields.proxyPin) || PROXY_PINS.INHERIT }];
          keys[id] = rec.key ?? "";
          const createdSlots = normSlots(rec.poolKeys) ?? [{ value: rec.key ?? "", keptRef: null }];
          poolKeys[id] = createdSlots;
          if (rec.credDirty) credDirty[id] = true;
          if (!editingId) editingId = id;
          continue;
        }
        if (!existing) {
          conflicts.push({ text: `条目「${label}」已被外部删除：其草稿无法重放，已随本提示丢弃`, kind: "deleted" });
          cache.delete(id);
          continue;
        }
        // #88 第三批②（Refs #88）：proxyPin 随条目草稿缓存全量复原（重开/重挂回填，不静默丢）。
        entries = entries.map((e) => (e.id === id
          ? (() => {
              const out = { ...e, name: (rec.fields && rec.fields.name) ?? e.name, credentialRef: (rec.fields && rec.fields.credentialRef) ?? (e.credentialRef ?? "") };
              // #86 POOL-008②：池条目草稿复原 credentialRefs（重挂后保存不得丢失池形态）。
              if (rec.fields && Array.isArray(rec.fields.credentialRefs)) out.credentialRefs = rec.fields.credentialRefs.slice();
              // §7 合同④（Refs #88 #86）：池槽位形态与条目 pin 同帧复原——两能力字段互不覆盖。
              out.proxyPin = (rec.fields && rec.fields.proxyPin) || e.proxyPin || PROXY_PINS.INHERIT;
              return out;
            })()
          : e));
        if (rec.key) keys[id] = rec.key;
        const editedSlots = normSlots(rec.poolKeys) ?? (rec.key ? [{ value: rec.key, keptRef: null }] : undefined);
        if (editedSlots) poolKeys[id] = editedSlots;
        if (rec.credDirty) credDirty[id] = true;
        if (!editingId) editingId = id;
        if (typeof rec.baseRevision !== "number" || rec.baseRevision !== proj.revision) {
          conflicts.push({ text: `条目「${label}」：起草后设置版本已变化；提交即按最新版本写入，或点击取消丢弃草稿`, kind: "version" });
        }
      }
      const globalRec = cache.get(DRAFT_CACHE_GLOBAL_KEY);
      return {
        draft: { ...draft, entries, timeoutText: globalRec ? globalRec.timeoutText : draft.timeoutText },
        keys,
        poolKeys,
        credDirty,
        editingId,
        conflicts,
      };
    }
    /** SRH-004（Refs #218/#302）：条目级码 → 12 个规范展示桶映射（十失败桶＋跳过/已取消非失败桶；非桶码返回 null）。 */
    function searchLogBucketOf(code) {
      return Object.prototype.hasOwnProperty.call(SEARCH_LOG_BUCKET_MAP, code) ? SEARCH_LOG_BUCKET_MAP[code] : null;
    }

    /** SRH-004（Refs #218）：搜索记录纯聚合函数——零变异输入，按 ts 降序后按 hop.entryId 分组统计。 */
    function aggregateSearchLog(records) {
      if (!Array.isArray(records)) return [];
      const sorted = [...records].sort((a, b) => ((b && typeof b.ts === "number" ? b.ts : 0) - (a && typeof a.ts === "number" ? a.ts : 0)));
      const groups = new Map();
      for (const rec of sorted) {
        if (!rec || typeof rec !== "object" || !Array.isArray(rec.hops)) continue;
        for (const hop of rec.hops) {
          if (!hop || typeof hop !== "object" || typeof hop.entryId !== "string" || hop.entryId === "") continue;
          let g = groups.get(hop.entryId);
          if (!g) {
            g = {
              entryId: hop.entryId,
              name: typeof hop.name === "string" && hop.name !== "" ? hop.name : hop.entryId,
              type: typeof hop.type === "string" ? hop.type : "",
              attempts: 0,
              outbound: 0,
              paths: { "直连": 0, "自有代理": 0, "经全局代理": 0 },
              keyDist: {},
              buckets: Object.fromEntries(SEARCH_LOG_BUCKET_ORDER.map((b) => [b, 0])),
            };
            groups.set(hop.entryId, g);
          }
          g.attempts += 1;
          g.outbound += typeof hop.out === "number" && !Number.isNaN(hop.out) ? hop.out : 0;
          if (typeof hop.path === "string" && Object.hasOwn(g.paths, hop.path)) g.paths[hop.path] += 1;
          if (hop.key && typeof hop.key === "object" && Number.isInteger(hop.key.index)) {
            const k = String(hop.key.index);
            g.keyDist[k] = (g.keyDist[k] || 0) + 1;
          }
          const bucket = searchLogBucketOf(hop.code);
          // #302 PARA-007：?? 0 缺键卫兵保留——桶列已同步扩至十二桶（「已取消」在场，见
          // SEARCH_LOG_BUCKET_ORDER 注），卫兵防未来码表/桶列漂移再产 NaN；既有 19 码计数零漂移。
          if (bucket !== null) g.buckets[bucket] = (g.buckets[bucket] ?? 0) + 1;
        }
      }
      return Array.from(groups.values());
    }

    /**
     * #226（Refs #226，SRH-005 改版；净室审阅整改 P0-1）：流水行「最终供应商」——定义=最后一个
     * code==="OK" 跳的条目名〔闸后值原样〕；无任何 OK 跳才显示占位「—」。**列与终态解耦**（lead 裁
     * 2026-12-04）：end=OK_EMPTY 记录可携空返回 OK 跳（链事实：升级成功空返回后续轮至空 sources
     * 终局→OK_EMPTY，search.js 可达），本列不得以 end 作门（违「零新判定」句）；终态差异由终态徽标
     * 承载。纯展示判形，零换算零新判定——字段全部取自存储记录。
     */
    function searchLogFinalProviderOf(rec) {
      const FALLBACK = "—";
      if (!rec || typeof rec !== "object") return FALLBACK;
      const hops = Array.isArray(rec.hops) ? rec.hops : [];
      for (let i = hops.length - 1; i >= 0; i--) {
        const hop = hops[i];
        if (hop && hop.code === "OK") {
          return typeof hop.name === "string" && hop.name !== "" ? hop.name : FALLBACK;
        }
      }
      return FALLBACK;
    }

    /**
     * #302（Refs #302，SRH-005 聚合行渠道列并行徽标追加注 2026-12-16）：`par` 在场判据——
     * `Object.hasOwn` 判存在＋值域合法判脏（par 为对象且 mode ∈ {auto, always}）；值域外脏 par
     * 视同无 par 照旧渲染（与 PARA-006 消费侧脏值口径同族，呈现层零新判定零第三形态）。判据逐字
     * 引用 SRH-001 #302 修订扩展与 PARA-007，不引入第二判据（禁止按 hops 数、PARA_CANCELLED 码、
     * 首行标注等旁证推断）。返回 zh 冻结规范字面（auto→「智能并行」/always→「并行」，无第二候选串）
     * 或 null（无 par——含 auto 判串行直通、parallel 省略/off 态、历史旧记录——渠道名照旧渲染）。
     * en 面：本轮不冻结——随 FB-002/para 族既有语言 seam 遗留登记（PARA-005 en 矩阵同款 SKIP 先例；
     * en 语言面统一落地时两串 en 候选并入同一矩阵补格）。
     */
    function searchLogParBadgeOf(rec) {
      if (!rec || typeof rec !== "object" || !Object.hasOwn(rec, "par")) return null;
      const par = rec.par;
      if (!par || typeof par !== "object") return null;
      if (par.mode === "auto") return "智能并行";
      if (par.mode === "always") return "并行";
      return null;
    }

    function fetchLegKindOf(leg) {
      if (!leg || typeof leg !== "object") return "none";
      if (leg.kind === "extractor") return "extractor";
      if (leg.kind === "official-fallback") return "official-fallback";
      if (leg.kind === "official-direct") return "official-direct";
      return "none";
    }

    function fetchLegBadgeText(leg, en = false) {
      const kind = fetchLegKindOf(leg);
      if (kind === "extractor") {
        const sup = typeof leg.supplierType === "string" ? leg.supplierType : "";
        const name = typeof leg.entryName === "string" ? leg.entryName : "";
        if (sup && name) return `${sup} · ${name}`;
        return sup || name || (en ? "Extractor" : "提取商");
      }
      if (kind === "official-fallback") return en ? "Local fetch" : "本机获取";
      if (kind === "official-direct") return en ? "Official Direct · 0 Extractor Outbound" : "官方直通·零提取商出网";
      return en ? "Not fetched" : "未获取";
    }

    function fetchAttemptLegText(leg, en = false) {
      const kind = fetchLegKindOf(leg);
      if (kind === "extractor") {
        const sup = typeof leg.supplierType === "string" && leg.supplierType !== "" ? leg.supplierType : (en ? "Extractor" : "提取商");
        const name = typeof leg.entryName === "string" && leg.entryName !== "" ? leg.entryName : "";
        return name ? `${sup} (${name})` : sup;
      }
      if (kind === "official-fallback") return en ? "Local fetch" : "本机获取";
      if (kind === "official-direct") return en ? "Official Direct" : "官方直通";
      return en ? "Not fetched" : "未获取";
    }

    function formatFetchAttemptsSummary(attempts, en = false) {
      if (!Array.isArray(attempts) || attempts.length === 0) return en ? "No attempts" : "无尝试";
      return attempts.map((att) => {
        const legText = fetchAttemptLegText(att && att.leg, en);
        const end = att && typeof att.end === "string" ? att.end : "";
        const mark = end === "OK" ? "✓" : (end ? `✗(${end})` : "✗");
        return `${legText}${mark}`;
      }).join(" → ");
    }

    const contract = Object.freeze({
      // #175 条目4（Refs #175）：merge 死面摘除（生产零调用方 + 与 constants.js 明文闭集矛盾，
      // 定义上方注）；测试等价面 = test/helpers/panel-form-merge.js。
      validate,
      toOps,
      draftCacheApply,
      draftCacheGlobalKey: DRAFT_CACHE_GLOBAL_KEY,
      // 二轮修复（B-007/009/B-012）：编辑器绑定守卫与权威快照乐观更新（纯函数面，测试直测）。
      singleEntryDiff,
      applyOpsToLayer,
      // 三轮修复（B-012 键盘重排焦点断链）：重排渲染提交后的回焦目标裁决（纯函数面，测试直测）。
      reorderFocusTarget,
      // 四轮修复（B-007/009/019 污染源）：新建/编辑提交名称门（纯函数面，测试直测）。
      entryNameGate,
      // sol P0/P1：凭据形态纯函数面（槽位稳定身份映射 + 显式触碰）：重挂复原→提交链直测
      // （组件内「卸载→重挂」不可达，SET-008 复原提交语义按此面单测，同 draftCacheApply 先例）。
      credFormOf,
      searchLogBucketOf,
      aggregateSearchLog,
    });

    // ───────────────────────────── 组件 ─────────────────────────────

    /** settings RPC 信封（[C8]）：payload 恒为 {args}。 */
    let rpcSeq = 0;
    function rpc(method, args) {
      const body = {
        type: "client-request",
        rpcId: `bcf-${Date.now().toString(36)}-${++rpcSeq}`,
        method: `settings/${method}`,
        payload: { args },
      };
      return fetch(`/api/settings/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    }

    /** 兼容两种回包形：{result:{ok,value|error}}（宿主线格式）与 {ok, result}（投影样本）。 */
    const errRevisionOf = (err) => {
      if (!err || typeof err !== "object") return undefined;
      const candidates = [
        err.actual,
        err.actualRevision,
        err.details && err.details.actual,
        err.details && err.details.actualRevision,
        err.data && err.data.actual,
      ];
      return candidates.find((n) => Number.isInteger(n));
    };
    function unwrap(res) {
      if (!res || typeof res !== "object") return { ok: false, message: "宿主回包为空" };
      if (res.result && typeof res.result === "object" && "ok" in res.result) {
        if (res.result.ok === true) return { ok: true, value: res.result.value };
        const err = res.result.error || res.error;
        return {
          ok: false,
          code: err && err.code,
          actualRevision: errRevisionOf(err),
          message: (err && err.message) || "宿主拒绝该请求",
        };
      }
      if (res.ok === true) return { ok: true, value: res.result };
      const err = res.error;
      return {
        ok: false,
        code: err && err.code,
        actualRevision: errRevisionOf(err),
        message: (err && err.message) || "宿主拒绝该请求",
      };
    }

    /** 投影：describe 值中 search-chain 的 base/user 与 revision（user = 宿主 mutate 作用的层）。 */
    function projectionOf(value) {
      if (!value || !Array.isArray(value.namespaces)) return null;
      const item = value.namespaces.find((n) => n && n.ns === SEARCH_NS);
      if (!item) return null;
      return {
        base: isPlainObject(item.base) ? item.base : {},
        user: isPlainObject(item.user) ? item.user : {},
        revision: typeof item.revision === "number" ? item.revision : undefined,
      };
    }

    // #86 POOL-008②/008④：离散提交（开关/重排/移除）的落盘行整形——
    // 草稿默认占位 credentialRef:"" 不得复活成持久行键（POOL-008②「共存零落盘」）；
    // credentialRefs 盘上形态原样携带（含损坏形态——写闸预检按盘上形态整单裁决，草稿层不得规整/丢弃）。
    function persistCleanRow(e) {
      const row = stripSecrets(isPlainObject(e) ? { ...e } : e);
      if (row.credentialRef === "") delete row.credentialRef;
      return row;
    }

    function draftFrom(config) {
      const entries = Array.isArray(config.entries) ? config.entries.filter(isPlainObject) : [];
      return {
        entries: entries.map((e) => {
          const passthrough = {};
          for (const [k, value] of Object.entries(e)) {
            if (HANDLED_ENTRY_FIELDS.includes(k) || SECRET_FIELD.test(k)) continue;
            if (["string", "number", "boolean"].includes(typeof value)) passthrough[k] = value;
          }
          // proxy is a supported structured field; strip secret-shaped nested keys defensively.
          if (Object.prototype.hasOwnProperty.call(e, "proxy")) passthrough.proxy = stripSecrets(e.proxy);
          const row = {
            ...passthrough,
            id: String(e.id),
            type: typeof e.type === "string" ? e.type : TOOL_TYPES[0],
            name: typeof e.name === "string" ? e.name : "",
            enabled: e.enabled !== false,
            credentialRef: typeof e.credentialRef === "string" ? e.credentialRef : "",
            // PX-012（Refs #88）：钉死态回读（缺省 inherit）。
            proxyPin: typeof e.proxyPin === "string" && PROXY_PIN_VALUES.includes(e.proxyPin) ? e.proxyPin : PROXY_PINS.INHERIT,
          };
          // #86 POOL-001/008④：credentialRefs 盘上形态显式进草稿（不经标量透传——数组会被丢，损坏形态即漏过写闸）。
          if (e.credentialRefs !== undefined) row.credentialRefs = e.credentialRefs;
          // #197（Refs #195/#197）：minBudgetMs 盘上形态显式进草稿（脏值原样进、由写闸拦——不实体化缺省）。
          if (Object.hasOwn(e, "minBudgetMs")) row.minBudgetMs = e.minBudgetMs;
          // #248（Refs #221，SET-002 修订注③）：useForFetch 盘上形态显式进草稿（minBudgetMs 同款纪律：
          // 缺省不进=未触碰；脏值（非布尔）原样进、由写闸拦下并呈现字段族错误——不静默改写脏数据）。
          if (Object.hasOwn(e, "useForFetch")) row.useForFetch = e.useForFetch;
          return row;
        }),
        useOfficial: config.useOfficialDeepSeekSearch !== false,
        // #262（Refs #221）：接管开关盘上形态显式进草稿（既有「未知顶层键」面对 fetchTakeover 的显式化
        // 落地——草稿此前不投影该键、控件无在场面）：缺省=关（FT-003 缺省不补值）、脏值（非布尔）与
        // 缺键统一 === true 投关——与 effFetchTakeover 提交侧判据同源，脏值由读闸纠正、面板零写脏值。
        takeover: config.fetchTakeover === true,
        timeoutText: config.timeoutMs === undefined ? "" : String(config.timeoutMs),
        // PX-011/#120（Refs #88）+ #142 修订注③（#175 条目3 清洁）：全局代理引用名（引用名非机密，
        // 可回读呈现；明文永不回显）。总闸开关态随 #142 总闸退役——草稿不再投影 proxyEscalation。
        globalProxyRef: typeof config.globalProxy === "string" ? config.globalProxy : "",
      };
    }

    const EMPTY_DRAFT = Object.freeze({ entries: [], useOfficial: true, timeoutText: "", globalProxyRef: "", takeover: false });
    const IDLE = Object.freeze({ kind: "idle", text: "", issues: [] });

    /** settings.section 完整设置面板（第二参）。所有配置读写均经同源 Remote API。 */
    let entryIdSeq = 0;
    let credentialRefSeq = 0;
    // SET-008：跨分区草稿保全缓存——模块工厂级（每 import 实例一份）：
    // key = 条目 id（新建条目为稳定临时 id）| "__global__"（超时草稿）；
    // 记录 = { mode:"edit"|"create", type, fields:{ name, credentialRef }, key, baseRevision }。
    // 仅在成功提交或显式取消时清对应记录；卸载与后台快照刷新不清缓存、不静默覆盖在编字段。
    // selfCommitPending：本实例自身成功提交待读回 → 读回后把存活记录的 baseRevision 自对齐到新修订
    // （自身写不触发假冲突；外部版本推进仍冲突）。
    const draftCache = new Map();
    let selfCommitPending = false;
    const KEYED_TYPES = TOOL_TYPES.filter((type) => !KEYLESS_TYPES.includes(type));
    const CATALOG_UI = [
      ["openai", "OpenAI", "按 OpenAI API 账户用量计费。"],
      ["tavily", "Tavily", "Basic 查询消耗一个 credit。"],
      ["exa", "Exa", "费用随 Exa 搜索和内容用量计算。"],
      ["brave", "Brave", "按 Brave Web Search API 账户用量计费。"],
      ["bing", "Bing RSS", "公开 RSS 通道，免 key，不产生供应商计费。"],
      ["gemini", "Gemini", "计费受所选模型和账户影响。"],
      ["deepseek-search", "DeepSeek Search API", "有结果的成功请求按次计费。"],
      ["deepseek-agentic-search", "DeepSeek Agentic Search", "不另收搜索次数费用，模型用量仍按 token 计费。"],
      ["firecrawl", "Firecrawl", "搜索按每 10 条结果 2 credits 计费，社媒 URL 按类型与数据源 2–50 credits 另计。"],
      ["parallel", "Parallel", "免 key，使用 Parallel 的匿名搜索额度，可能受限流影响。"],
    ];
    const PANEL_CSS = `
      .sc-panel { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 720px; color: var(--dsw-alias-label-primary, inherit); font-family: inherit; }
      .sc-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .sc-description { margin: 0; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-tertiary); }
      .sc-official-row { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
      .sc-official-row .sc-switch { color: var(--dsw-alias-label-primary); }
      .sc-official-row .sc-switch-label { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
      .sc-official-hint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
      .sc-card-list { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      .sc-card { box-sizing: border-box; position: relative; border: 0.5px solid var(--dsw-alias-settings-card-stroke); background: var(--dsw-alias-settings-card-fill); border-radius: var(--dsw-radius-xl); padding: 12px 14px 12px 10px; display: flex; flex-direction: column; gap: 12px; } /* v3 用户反馈（V3-2）：左内衬 14→10px，把手左靠（定值 12px 14px 12px 10px） */
      .sc-card::before, .sc-card::after { content: ''; position: absolute; z-index: 1; left: 0; right: 0; height: 4px; }
      .sc-card::before { top: -4px; }
      .sc-card::after { bottom: -4px; }
      .sc-card[data-dragging] { opacity: 0.5; }
      .sc-card[data-drop-target] { z-index: 1; }
      .sc-card[data-drop-target='before']::before,
      .sc-card[data-drop-target='after']::after {
        height: 12px;
        background:
          linear-gradient(55deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 0 / 5px 7px no-repeat,
          linear-gradient(125deg, transparent calc(50% - 1px), var(--dsw-alias-state-business-primary) calc(50% - 1px) calc(50% + 1px), transparent calc(50% + 1px)) 0 5px / 5px 7px no-repeat,
          linear-gradient(var(--dsw-alias-state-business-primary) 0 0) 4px 5px / calc(100% - 4px) 2px no-repeat;
      }
      .sc-card[data-drop-target='before']::before { top: -10px; }
      .sc-card[data-drop-target='after']::after { bottom: -10px; }
      .sc-card-drag-preview { background: var(--dsw-alias-bg-module-platform); }
      .sc-card-row { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .sc-card-info { display: inline-flex; align-items: center; gap: 4px; min-width: 0; } /* v3 用户反馈（V3-2）：info 间隙 6→4px（名称随把手左靠，定值 4px） */
      .sc-card-actions { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; flex-wrap: wrap; justify-content: flex-end; }
      /* #228 + #231（Refs #231，SRH-005 目检三驳）：流水行族——填充圆角整体行。既有白名单两选择器
         扩展规则（零新增选择器）；行距 gap 4→8px；hover 背景仅 @media (hover: hover) 生效。 */
      .sc-searchlog-list { display: flex; flex-direction: column; gap: 8px; margin: 12px 0 0; }
      .sc-searchlog-row { box-sizing: border-box; display: flex; align-items: center; flex-wrap: nowrap; gap: 8px; min-width: 0; background: var(--dsw-alias-settings-card-fill); border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-md); padding: 10px 12px; }
      @media (hover: hover) {
        .sc-searchlog-row:hover { background: var(--dsw-alias-interactive-bg-hover-solid); }
      }
      .sc-card-name { font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
      .sc-card-name-placeholder { color: var(--dsw-alias-label-secondary, inherit); }
      .sc-type-badge { flex: none; padding: 1px 6px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-xs); font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      /* #116 巡检：钉死徽标原为零规则裸文本，与 type 徽标族群并排时黏连且简陋——沿用 .sc-type-badge 同一档数值（不发明新数值）。 */
      .sc-pin-badge { flex: none; padding: 1px 6px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-xs); font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
      .sc-type-duplicate { display: none; }
      /* R2：徽标纯点——.sc-status wrapper 废止；语义（role=img/aria-label/title/data-state）落在点自身。 */
      .sc-status-dot { box-sizing: border-box; display: inline-block; flex: none; width: 8px; height: 8px; border-radius: 50%; corner-shape: round; }
      .sc-status-dot[data-state="ready"] { background: var(--dsw-alias-state-success-primary); }
      .sc-status-dot[data-state="missing"] { background: var(--dsw-alias-state-error-primary); }
      .sc-status-dot[data-state="disabled"] { background: var(--dsw-alias-state-idle-primary); }
      .sc-button, .sc-button-primary, .sc-button-secondary {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 36px;
        padding: 0 14px;
        border: none;
        border-radius: var(--dsw-radius-md);
        font: inherit;
        font-size: 14px;
        line-height: 22px;
        cursor: pointer;
      }
      .sc-button-primary { background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
      @media (hover: hover) {
        .sc-button-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
      }
      .sc-button-secondary { border: 0.5px solid var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-primary); }
      @media (hover: hover) {
        .sc-button-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid); }
      }
      .sc-button-danger {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 36px;
        padding: 0 14px;
        border: none;
        border-radius: var(--dsw-radius-md);
        background: transparent;
        color: var(--dsw-alias-state-error-primary);
        font: inherit;
        font-size: 14px;
        line-height: 22px;
        cursor: pointer;
      }
      @media (hover: hover) {
        .sc-button-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); }
      }
      .sc-card-actions .sc-button-secondary {
        box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
        gap: 4px; height: 28px; padding: 0 10px;
        border: 0.5px solid var(--dsw-alias-border-l3);
        border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 12px; line-height: 18px; cursor: pointer;
      }
      @media (hover: hover) {
        .sc-card-actions .sc-button-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid); }
      }
      .sc-card-actions .sc-button-danger {
        box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center;
        height: 28px; padding: 0 10px;
        border: none; border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-state-error-primary);
        font: inherit; font-size: 12px; line-height: 18px; text-decoration: none; cursor: pointer;
      }
      @media (hover: hover) {
        .sc-card-actions .sc-button-danger:hover:not(:disabled) {
          background: var(--dsw-alias-interactive-bg-hover-danger);
          text-decoration: none;
        }
      }
      .sc-delete-confirm:not(:disabled) {
        --dsh-button-outline-color: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-state-error-primary);
      }
      @media (hover: hover) {
        .sc-delete-confirm:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); }
      }
      /* SET-006/R1-3：全局保存钮（.sc-save-button）与 compact 修饰（.sc-button-primary-small）整体废止；
         编辑器动作行两钮为 SPC-014 standard 档，主按钮视觉由 .sc-button-primary 承接。 */
      .sc-button:disabled, .sc-button-primary:disabled, .sc-button-secondary:disabled,
      .sc-button-danger:disabled, .sc-add-button:disabled, .sc-drag-handle:disabled { opacity: 0.4; cursor: default; }
      .sc-input:disabled { opacity: 0.6; cursor: default; }
      .sc-button:focus-visible, .sc-button-primary:focus-visible, .sc-button-secondary:focus-visible, .sc-button-danger:focus-visible,
      .sc-confirm-close:focus-visible, .sc-drag-handle:focus-visible,
      .sc-add-button:focus-visible {
        outline: none;
        box-shadow: 0 0 0 var(--dsw-focus-ring-width, 2px) var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
      }
      /* R3：display 用 flex 而非 inline-flex（flex 子项被块级化，视觉等价；且禁 display 隐藏机制审查按字面匹配）。 */
      .sc-drag-handle {
        box-sizing: border-box; display: flex; align-items: center; justify-content: center;
        width: 21px; height: 28px; padding: 0; border: none; /* v3 用户反馈（V3-2）：把手宽 28→21px（−25%），纵向触控区 28px 不减；字形经 flex 双轴居中，21px 内仍居中 */
        border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-tertiary);
        font-family: inherit; font-size: 14px; line-height: 1; cursor: pointer;
        flex: none;
        /* R3：opacity 过渡为基线层声明（hover:none 常显环境亦须 0.12s ease）；显隐值由 hover 层接管。 */
        transition: opacity 0.12s ease;
      }
      .sc-drag-handle:not(:disabled) { cursor: grab; }
      .sc-drag-handle:active:not(:disabled) { cursor: grabbing; }
      /* R3 v2 显隐层（仅 hover:hover 环境）：静息 opacity 0 常隐（含静息 disabled，SPC-027 v2 裁决）；
         卡片 hover 或把手 focus-visible 显现 1；disabled 仅 hover/focus-visible 叠加态 .4。
         baseline（hover:none）端常显 1、disabled 恒 .4 由顶层 :disabled 组保持。禁用 display/visibility 机制。 */
      @media (hover: hover) {
        .sc-drag-handle { opacity: 0; }
        .sc-drag-handle:disabled { opacity: 0; }
        .sc-card:hover .sc-drag-handle, .sc-drag-handle:focus-visible { opacity: 1; }
        .sc-card:hover .sc-drag-handle:disabled, .sc-drag-handle:disabled:focus-visible { opacity: .4; }
        .sc-drag-handle:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      }
      .sc-switch, .sc-pin-retry-switch { position: relative; display: inline-flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); cursor: pointer; white-space: nowrap; }
      .sc-switch:has(.sc-switch-input:disabled) { cursor: default; }
      .sc-switch-label { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-secondary); }
      .sc-switch-input:disabled ~ .sc-switch-label { opacity: .5; }
      .sc-hidden-label,
      .sc-switch-input {
        position: absolute;
        width: 1px;
        height: 1px;
        margin: -1px;
        overflow: hidden;
        clip: rect(0 0 0 0);
        clip-path: inset(50%);
        white-space: nowrap;
      }
      .sc-switch-track {
        box-sizing: border-box;
        position: relative;
        display: block;
        flex: 0 0 auto;
        width: 36px;
        height: 20px;
        padding: 2px;
        border: 0;
        border-radius: 999px;
        corner-shape: round;
        background: var(--dsw-alias-border-l3);
        cursor: pointer;
      }
      .sc-switch-track::after {
        content: "";
        display: block;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        corner-shape: round;
        background: var(--dsw-alias-switch-thumb);
        transition: transform .12s ease;
      }
      .sc-switch-input:checked + .sc-switch-track { background: var(--dsw-alias-brand-primary); }
      .sc-switch-input:checked + .sc-switch-track::after {
        background: var(--dsw-alias-label-primary-foreground);
        transform: translate(16px);
      }
      .sc-switch-input:disabled + .sc-switch-track { cursor: default; opacity: .5; }
      .sc-switch-input:focus-visible + .sc-switch-track {
        outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 2px;
      }
      html[data-input-modality='pointer'] .sc-switch-input:focus-visible + .sc-switch-track { outline-color: transparent; }
      @media (prefers-reduced-motion: reduce) {
        .sc-switch-track { transition: none; }
        .sc-switch-track::after { transition: none; }
        .sc-drag-handle { transition: none; }
      }
      .sc-add-block { display: flex; flex-direction: column; gap: 12px; }
      .sc-add-actions { display: flex; }
      .sc-add-button {
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 1 1 0;
        min-width: 180px;
        height: 44px;
        padding: 0 14px;
        gap: 6px;
        border: 1px dashed var(--dsw-alias-border-l3);
        border-radius: var(--dsw-radius-lg);
        background: transparent;
        color: var(--dsw-alias-label-primary);
        font: inherit;
        font-size: 14px;
        line-height: 22px;
        cursor: pointer;
      }
      @media (hover: hover) {
        .sc-add-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
      }
      .sc-editor, .sc-dialog {
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 14px 16px;
        border-radius: var(--dsw-radius-lg);
        background: var(--dsw-alias-bg-module-platform);
        color: var(--dsw-alias-label-primary);
      }
      .sc-editor { gap: 14px; }
      .sc-card .sc-editor, .sc-card .sc-dialog { background: none; padding: 0; }
      /* V4-2：删除确认模态（居中遮罩 alertdialog；×/取消/Escape 关闭均零变更；旧内联 sc-confirm 表单废止）。
         表面双主题固定近白（A-068：不透明近白、圆角>0、视口中心）；危险钮沿用 SPC-023 outline token（A-046）。 */
      .sc-confirm-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: rgba(15, 16, 19, 0.45); }
      .sc-confirm { position: relative; width: min(380px, calc(100vw - 32px)); background: #ffffff; color: #1f2329; border-radius: var(--dsw-radius-panel, 12px); padding: 20px 20px 16px; box-shadow: 0 12px 40px rgba(0, 0, 0, 0.28); outline: none; }
      .sc-confirm-close { position: absolute; top: 10px; right: 10px; display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: #596069; font-size: 18px; line-height: 1; cursor: pointer; }
      @media (hover: hover) { .sc-confirm-close:hover:not(:disabled) { background: rgba(31, 35, 41, 0.08); color: #1f2329; } }
      .sc-confirm-title { margin: 0 24px 0 0; font-size: 15px; line-height: 22px; font-weight: 600; color: #1f2329; }
      .sc-confirm-desc { margin: 0; font-size: 13px; line-height: 20px; color: #454c55; }
      /* V5-2：原 .sc-picker/.sc-picker-item/-title/-billing 规则随 picker 控件废止整体移除（SPC-025 目标面废止）。 */
      .sc-editor-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .sc-editor-actions, .sc-confirm-actions { display: flex; justify-content: flex-end; gap: 8px; }
      /* #110：编辑器（flex column）内启用开关按内容收敛——label 包裹区不随 align stretch 铺满整行。 */
      .sc-editor .sc-switch, .sc-editor .sc-pin-retry-switch { align-self: flex-start; }
      .sc-field { display: flex; flex-direction: column; gap: 6px; margin-block: 0; }
      .sc-field-label { display: inline-flex; align-items: center; gap: 10px; font-size: 12px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
      .sc-error { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
      .sc-input {
        box-sizing: border-box;
        width: 100%;
        height: 32px;
        padding: 0 10px;
        border: 0.5px solid var(--dsw-alias-border-l4);
        border-radius: var(--dsw-radius-md);
        font: inherit;
        font-size: 14px;
        line-height: 22px;
        background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary);
      }
      .sc-input::placeholder { color: var(--dsw-alias-label-dimmed); }
      .sc-input:focus { outline: none; border-color: var(--dsw-alias-state-business-primary); }
      select.sc-input { max-width: 240px; cursor: pointer; }
      /* #116（用户实机反馈：键位槽区黏连）：.sc-key-slots/.sc-key-slot-row/.sc-key-slot-status 此前零规则
         ——槽位字段间无间距、行内输入（width:100%）把状态标与移除钮挤到下行且无间隙。版式全部复用既有档：
         行间 10px（.sc-card-row 同值，介于列表 8 与卡片 12 之间）、行内 8px（.sc-proxy-input-row 同档，
         输入伸展/动作钮按内容收敛同该模式）、状态标 12/18 + state-success token（.sc-status-node 同族）。
         纯版式：零行为语义、零新增文案、零 DOM 结构改动。 */
      .sc-key-slots { display: flex; flex-direction: column; gap: 10px; }
      .sc-key-slots > .sc-button { align-self: flex-start; }
      .sc-key-slot-row { display: flex; align-items: center; gap: 8px; }
      .sc-key-slot-row .sc-input { flex: 1 1 auto; min-width: 0; }
      .sc-key-slot-row .sc-button { flex: none; }
      .sc-key-slot-status { flex: none; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-success-primary); white-space: nowrap; }
      .sc-select-input {
        appearance: none;
        padding-right: 32px;
        /* Data-URI SVGs cannot resolve CSS variables; #81858C is the caption gray
           shared by both themes. */
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
        background-repeat: no-repeat;
        background-position: right 12px center;
        background-size: 12px 12px;
      }
      .sc-billing-hint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
      /* V5-7（Issue #58）+ #145 修订注二③（Refs #145）：编辑器高级区=常开普通容器（details/summary 折叠退役；复用既有字号档 12/18）。
         说明行专用 .sc-proxy-hint（不复用 .sc-billing-hint——V5-6 判据钉「编辑路径零 sc-billing-hint 节点」，
         换类即零迁移；视觉同档 12/18 tertiary）。 */
      .sc-advanced { margin: 0; }
      .sc-advanced > .sc-field { margin-top: 8px; }
      .sc-proxy-input-row { display: flex; align-items: center; gap: 8px; }
      .sc-proxy-input-row .sc-input { flex: 1 1 auto; min-width: 0; }
      .sc-proxy-input-row .sc-button-secondary { flex: none; }
      .sc-proxy-hint { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
      /* #116 巡检：出网路径钉死单选组零规则——标签/选项/提示行距为 0、三选项横排无间隙且单选钮与文字相贴。
         补节奏：行内列距 6px（.sc-field 同档）、选项间 16px（横）/4px（换行行距）、钮与文字 6px；
         选项文字 12/18 次级色沿用字段标签字阶。纯版式，零行为零文案。 */
      /* #145 修订注二④：重试行并排=开关→标题→tooltip（列改行）；.sc-pin-options 承载层注销（零选择器残留）。 */
      .sc-pin-row { display: flex; flex-direction: row; align-items: center; gap: 8px; }
      .sc-pin-option { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); cursor: pointer; }
      .sc-status-node { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
      .sc-status-node[data-state="saved"] { color: var(--dsw-alias-state-success-primary); }
      .sc-status-node[data-state="error"] { color: var(--dsw-alias-state-error-primary); }
      /* SET-007：节级顶部成功提示启用 SPC-004 预留位（12/18 + state token，不发明新数值）。 */
      .sc-saved-notice { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-success-primary); }
      /* SET-006 超时输入行：版式沿用官方开关行（列布局 gap 8），标签 14/22 label-primary、提示 12/18（复用既有档）。 */
      .sc-timeout-row { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
      .sc-timeout-label { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
      .sc-timeout-row .sc-input { width: 240px; max-width: 100%; }
      /* #116 巡检（全局代理区块）：重试区块零规则——开关长文案 nowrap 横向溢出、地址输入（width:100%）
         把保存钮与状态行挤作一团。列布局 gap 8 沿用超时行同款；地址行沿用 .sc-proxy-input-row 模式
         （输入伸展、保存钮按内容收敛、状态行 flex-basis:100% 独占一行、12/18 沿用状态字档）。纯版式。 */
      .sc-escalation-row { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
      .sc-escalation-switch { max-width: 100%; white-space: normal; }
      .sc-escalation-proxy { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; width: 100%; }
      .sc-escalation-proxy .sc-input { flex: 1 1 240px; min-width: 0; }
      .sc-escalation-proxy .sc-button { flex: none; }
      .sc-escalation-status { margin: 0; flex-basis: 100%; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
      .sc-escalation-title { display: flex; align-items: center; gap: 8px; }
      .sc-pin-retry-switch { max-width: 100%; white-space: normal; }
      .sc-retry-help { flex: none; width: 18px; height: 18px; padding: 0; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-full, 50%); background: none; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; cursor: help; }
      /* #145 修订注二①/②（Refs #145）：悬浮 tooltip——absolute 挂 .sc-tip-anchor，展开/收起零布局位移
         （消除内联披露致按钮跳动，用户复验直令）；pointer-events:none 防悬浮窗抢焦点/hover 抖动。 */
      .sc-tip-anchor { position: relative; display: inline-flex; }
      .sc-tip-bubble { position: absolute; left: 0; top: calc(100% + 6px); z-index: 30; box-sizing: border-box; width: max-content; max-width: 340px; padding: 8px 10px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-l, 12px); background: var(--dsw-alias-settings-card-fill); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12); font-size: 12px; line-height: 18px; font-weight: 400; color: var(--dsw-alias-label-secondary); white-space: normal; text-align: left; pointer-events: none; }
      /* #185（用户目检直令）：气泡文案每句一行（.sc-tip-line=block 行元素，句末标点留行尾）；
         关键业务承诺 <strong> 强调（500 档=label-primary 字阶同款，label-secondary 底上以主色区分）。
         版式承 #161 定版——锚定/宽度/内联零动，只增行高；行距沿用气泡 12px/18px 档，零新数值。 */
      .sc-tip-line { display: block; }
      .sc-tip-bubble strong { color: var(--dsw-alias-label-primary); font-weight: 500; }
      /* #266（Refs #262/#264，用户 2026-12-09 真机截图两例）：卡面右半位点（network-timing-rows 双列
         第二列 handshake／official-takeover-rows 右半行 takeover）气泡改右锚——左锚 left:0 起向右展开
         在行右半整块越过卡片右缘被裁。右锚=家族气泡类唯一分侧修饰（命名随 .sc-tip-* 家族；helpTip
         单一来源按 align 追加），左/顶定位承 .sc-tip-bubble 定版零动，只换横向锚边；缺省左锚其余位点
         零变化。max-width 夹持复用 .sc-confirm min/calc(100vw−32px) 既有数值风格（340px 承气泡定版宽），
         超窄容器气泡不再越窗缘；零测量面（#161 定版纪律，getBoundingClientRect/ResizeObserver 禁入本家族）。 */
      .sc-tip-bubble-right { left: auto; right: 0; max-width: min(340px, calc(100vw - 32px)); }
      /* #142：编辑器启用行退役——其专属样式规则随之注销（零选择器残留，钉在 139④ 翻钉测试）。 */
      @media (max-width: 720px) {
        .sc-card { padding: 18px 16px; }
        .sc-card-row { align-items: flex-start; flex-direction: column; }
        .sc-card-actions { justify-content: flex-start; }
        .sc-dialog { padding: 18px; }
      }
      @keyframes sc-marquee { from { transform: translateX(0); } to { transform: translateX(calc(-1 * var(--sc-marquee-shift, 0px))); } }
    `;
    const POSIX_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;
    const theme = (token, fallback = "inherit") => `var(--dsw-alias-${token}, ${fallback})`;
    const primaryTextStyle = { color: theme("label-primary") };
    const secondaryTextStyle = { color: theme("label-secondary") };

    // #185（用户目检直令）：气泡渲染面——tooltip 文案按「。；」分句、每句一行 block 行元素（.sc-tip-line，
    // span 嵌套合法、textContent 拼接无缝零换行），句内 **bold** 走 <strong>；全程 createElement 产节点、零 HTML 字符串注入。
    // 气泡定位/几何承 #161 定版（贴列不越位、零内联跳动）——只增行高不改锚定，触发面/零内联样式约定零动。
    const helpBubbleLines = (text) => splitHelpLines(text).map((line, i) => React.createElement(
      "span", { className: "sc-tip-line", key: `L${i}` },
      ...parseHelpInline(line).map((seg, j) => (seg.bold
        ? React.createElement("strong", { key: `B${j}` }, seg.text)
        : seg.text)),
    ));

    // #209（Refs #209，lead 裁决 A 定案）：「?」悬浮披露家族**单一来源**辅助——模板逐字承 #142/#145/#161/#185
    // 定版形态：span.sc-tip-anchor > button.sc-retry-help（type=button、tabIndex=0、aria-label=剥标记纯文本、
    // aria-describedby 仅开态挂 bubble id、hover/focus 开 leave/blur 关、零 click 语义）＋开时 span.sc-tip-bubble
    // （role=tooltip、id、helpBubbleLines 分行+strong 渲染；未开不渲染=条件挂载既有形态）。
    // 既有三处（编辑器「自动全局代理」retry／「全局代理」标题／「信任所有 PAC」）与 #209 新三处
    // （official／timeout／handshake）六点恒经此调用——行为零回退，禁止各写各的（票面复用纪律＋#176）。
    // anchorStyle 仅供 #161 定版的行锚定位（行 position:relative、锚点转 static→气泡恒挂列内）；
    // buttonProps 仅重试点位携 data-entry-id 的家族位扩展。
    // #266（Refs #262/#264，用户 2026-12-09 真机截图两例）：align 分侧锚定——卡面右半位点（#262
    // network-timing-rows 双列第二列 handshake、#264 official-takeover-rows 右半行 takeover）行右移后
    // 左锚气泡越过卡片右缘被裁；判据=渲染期已知列位（确定性、零 getBoundingClientRect/ResizeObserver
    // 测量），右半位点传 align=right→气泡类追加右锚修饰（PANEL_CSS .sc-tip-bubble-right）；缺省=左锚
    // 其余位点类面零变化。修饰走类面拼接，气泡零内联纪律（#145/#161）零动。
    const helpTip = ({ text, buttonRole, bubbleRole, bubbleId, open, setOpen, anchorStyle, buttonProps, align }) =>
      React.createElement("span", { className: "sc-tip-anchor", ...(anchorStyle ? { style: anchorStyle } : null) },
        React.createElement("button", {
          className: "sc-retry-help", type: "button",
          "data-role": buttonRole,
          ...(buttonProps ?? null),
          "aria-label": helpPlainText(text), tabIndex: 0, // #185：无障碍名=剥标记纯文本（与渲染 textContent 同串）
          "aria-describedby": open ? bubbleId : undefined,
          // #142：hover/focus 展开、mouseleave/blur 收起（键盘经 focus 同达）；零 click 语义。
          // #145 修订注二①：载体=悬浮 tooltip（.sc-tip-bubble，absolute 零布局位移），触发面零动。
          onMouseEnter: () => setOpen(true),
          onMouseLeave: () => setOpen(false),
          onFocus: () => setOpen(true),
          onBlur: () => setOpen(false),
        }, "?"),
        open ? React.createElement("span", {
          className: "sc-tip-bubble" + (align === "right" ? " sc-tip-bubble-right" : ""), role: "tooltip", // #266：右半位点右锚修饰（缺省左锚零变化）
          "data-role": bubbleRole, id: bubbleId,
        }, ...helpBubbleLines(text)) : null, // #185：每句一行 block 行 + **加粗**→strong（零 HTML 字符串注入）
      );

    function credentialRpc(method, args) {
      const body = {
        type: "client-request",
        rpcId: `sc-cred-${Date.now().toString(36)}-${++rpcSeq}`,
        method: `credentials/${method}`,
        payload: { args },
      };
      return fetch(`/api/credentials/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }).then((r) => r.json());
    }

    function credentialRefFor(entryId) {
      const safeId = String(entryId).replace(/[^A-Za-z0-9_]/g, "_") || "entry";
      return `SEARCH_CHAIN_CREDENTIAL_${safeId}_${Date.now().toString(36)}_${++credentialRefSeq}`;
    }

    /**
     * #86 POOL-002③/POOL-009：编辑器凭据目标形态裁决（纯函数，渲染门与提交共用同一判据）：
     *   返回 { kind:"single", ref }（legacy 单引用）| { kind:"pool", refs }（池数组）| null（无凭据字段）。
     * - credentialRef 输入相对持久值被改动 且 key 区未触碰 → single(新值)（v0.2.0：ref 输入=显式 legacy 形态）；
     * - key 区未触碰 且 有存量引用 → pool(existingRefs)：legacy 单引用 = 1 元池惰性迁移（POOL-002③，
     *   同提交附带旧键 unset）；池条目 = 池原样（零 diff）；
     * - key 区触碰 → 按槽位录入序（sol P0 稳定身份）：非空槽位 = 新 ref（同值槽位共享同一 ref，
     *   POOL-009⑤ 去重语义，重复 ref 由写闸 preCheck 拒；新值顶替该槽位身份）；空槽位 = 保留槽位
     *   自带身份 keptRef（原引用），无身份（新槽）= 丢弃该槽——不再按删除后的新下标回绑存量序；
     *   持久池条目恒 pool 形态（删槽后单留存仍为 1 元池，POOL-009②）；legacy/新建：
     *   1 引用 = single（v0.2.0 单 key 形态不变）、≥2 = pool、0 = 无字段。
     * @param {object} entry 草稿行（credentialRef 输入现值）
     * @param {object|null} persisted 持久行（引用存量真值源；新建=null）
     * @param {Array<string|{value:string, keptRef:string|null}>} slotVals 槽位缓冲（只写；对象带身份）
     * @param {boolean} keyTouched key 区是否被触碰（显式标志：输入/增槽/删槽/SET-008 复原 credDirty）
     * @param {(value: string, ord: number) => string} newRefOf 新值→ref 生成器（提交=受控唯一；渲染门=占位符）
     */
    function credFormOf(entry, persisted, slotVals, keyTouched, newRefOf) {
      if (!entry || !KEYED_TYPES.includes(entry.type)) return null;
      const persistedRef = persisted && typeof persisted.credentialRef === "string" ? persisted.credentialRef : "";
      const persistedRefs = persisted && Array.isArray(persisted.credentialRefs) ? persisted.credentialRefs.filter((r) => typeof r === "string" && r !== "") : [];
      const persistedIsPool = persistedRefs.length > 0;
      const refTouched = (typeof entry.credentialRef === "string" ? entry.credentialRef : "") !== persistedRef;
      if (refTouched && !keyTouched) return { kind: "single", ref: (entry.credentialRef ?? "").trim() };
      const existingRefs = persistedIsPool ? persistedRefs : (persistedRef ? [persistedRef] : []);
      if (!keyTouched) return existingRefs.length > 0 ? { kind: "pool", refs: existingRefs } : null;
      const refs = [];
      const valueRef = new Map();
      (Array.isArray(slotVals) ? slotVals : []).forEach((raw) => {
        // sol P0：按稳定身份映射——空槽位保留槽位自带的 keptRef（原引用），不再按删除后的
        // 新下标回绑 existingRefs[i]（旧 bug：池 [A,B,C] 删头保存掉的是 C 而非 A）。
        const s = isPlainObject(raw) ? raw : null;
        const v = (s ? (typeof s.value === "string" ? s.value : "") : (typeof raw === "string" ? raw : "")).trim();
        if (v === "") {
          const kept = s && typeof s.keptRef === "string" ? s.keptRef.trim() : "";
          if (kept !== "") refs.push(kept); // 空槽位=保留原引用身份；无身份（新槽）=丢弃该槽
          return;
        }
        let r = valueRef.get(v);
        if (r === undefined) { r = newRefOf(v, refs.length); valueRef.set(v, r); }
        refs.push(r); // 非空值=新受控 ref（同值槽位共享；新值顶替该槽位身份）
      });
      if (persistedIsPool) return refs.length > 0 ? { kind: "pool", refs } : null;
      if (refs.length === 1) return { kind: "single", ref: refs[0] };
      if (refs.length >= 2) return { kind: "pool", refs };
      return null;
    }

    function SettingsPanel(_props) {
      if (!React) return null;
      // 组件工厂的轻量测试/预览适配：完整 DSH React 提供 hooks；仅 createElement 的宿主探针显示静态标题与添加入口。
      if (typeof React.useState !== "function" || typeof React.useEffect !== "function" || typeof React.useRef !== "function") {
        return React.createElement("section", { "data-plugin-id": PROVIDER_ID, "data-slot": SECTION_SLOT },
          React.createElement("h3", null, SECTION_TITLE),
          React.createElement("p", { "data-role": "empty-state" }, "还没有配置搜索工具。"),
          React.createElement("button", { type: "button", "data-role": "add-tool" }, "添加搜索工具"),
        );
      }
      const en = isEnglishLocale(_props && _props.locale);
      // SET-006 状态面：busy=任一提交在途（面板全局锁）；editorBusy=编辑器提交在途（编辑器输入/提交/取消禁用）；
      // savedNotice=节级顶部成功槽（SET-007 role=status）；sectionError=节级顶部错误槽（role=alert，与成功互斥）；
      // editorError=编辑器动作行上方错误（role=alert）。面板底部零状态节点（SET-007）。
      const [model, setModel] = React.useState({
        phase: "loading",
        base: {},
        user: {},
        revision: undefined,
        draft: { entries: [], useOfficial: true, timeoutText: String(DEFAULT_TIMEOUT_MS), globalProxyRef: "", takeover: false },
        keys: {},
        // #86 POOL-009：池槽位 key 缓冲（entryId → 槽位值数组）——仅在编辑 keyed 条目且触碰
        // key 区（输入/增槽/删槽）后建档；成功提交/显式取消清除。只写不回显（CFG-002 同政策）。
        poolKeys: {},
        // #86 POOL-002③/POOL-009：凭据区触碰标记（entryId → true）——区分「key 未触碰（惰性迁移
        // 1 元池）」与「触碰后留空（保留旧形态）」；SET-008 复原出非空 key 缓冲时同样置位。
        credTouched: {},
        // PX-011（Refs #88）：全局代理地址输入明文缓冲——只写不回显；成功保存即清（重开输入框为空）。
        globalProxyText: "",
        // PX-011：全局代理重试区块内错误槽（role=alert；与节级成功提示互斥）。
        escalationError: null,
        // OSB-004（Refs #152）：无隔离远程 PAC 放行态（每次读回自 base∪user 重导出；缺省 false）。
        pacUnlocked: false,
        // #196（Refs #195/#196）：握手闸三态回显值（每次读回自 base∪user 重导出；缺省 relaxed）。
        handshakeMode: "relaxed",
        // #302（Refs #302）：并行三键回显态（每次读回自 base∪user 重导出；parallel 缺省 off、
        // 数字键缺省空串=留空态——条件实体化的回显投影，para-panel-302 ③⑤ 钉）。
        // #302 二改：parallelMaxProviders 数字输入退役→下拉——parallelMaxSel=选项集判据投影
        // （「不封顶」↔键省略等值回显，缺省选中「不封顶」；已存值∉选项集且 1–5→追加枚回显选中）。
        parallelMode: "off",
        parallelMaxSel: "",
        parallelMinText: "",
        // V5-7（Issue #58）：代理输入明文缓冲（entryId → 文本），与 keys 同生命周期——
        // 仅用户触碰输入后建档（键存在=已触碰）；成功提交/显式取消清除。
        // 只写不回显：渲染 value 只读本缓冲；条目已持久 proxy 绝不写入任何 DOM。
        proxyTexts: {},
        editingId: null,
        confirmId: null,
        busy: false,
        editorBusy: false,
        savedNotice: null,
        sectionError: null,
        editorError: null,
        // #139（Refs #139）：retry-help 问号内联说明的编辑器局部草稿态（true=展开）。
        // 不持久、零配置键；editingId 的任一变化（切条目/收起/取消/提交成功/移除/新建）即重置 false，
        // 面板卸载随组件态自然销毁——重开编辑器恒收起初态。
        editorHelpOpen: false,
        // #233（Refs #233）：条目最小预算「?」披露局部态（与 editorHelpOpen 同款生命周期：editingId 变化即重置收起）。
        minBudgetHelpOpen: false,
        // #248（Refs #221）：「用于获取网页」? 披露局部态（与 minBudgetHelpOpen 同款生命周期镜像）。
        useForFetchHelpOpen: false,
        // #145 修订注二②：全局代理标题 tooltip 悬浮态（hover/focus 呈现，零持久零配置键，随组件态销毁）。
        globalHelpOpen: false,
        // #156（Refs #156）：「信任所有 PAC」? 气泡独立状态位（与编辑器/全局代理气泡互不串台）。
        pacHelpOpen: false,
        // #209（Refs #209）：全局区三处说明入「?」tooltip——official/timeout/handshake 各自独立悬浮态
        //（与 globalHelpOpen/pacHelpOpen 同款：hover/focus 呈现，零持久零配置键，随组件态销毁，互不串台）。
        officialHelpOpen: false,
        timeoutHelpOpen: false,
        handshakeHelpOpen: false,
        // #302（Refs #302）：并行搜索区块三「?」披露独立悬浮态（二改同行后仍各自独立；officialHelpOpen 同款家族：
        // hover/focus 呈现，零持久零配置键，随组件态销毁，互不串台）。
        parallelHelpOpen: false,
        parallelMaxHelpOpen: false,
        parallelMinHelpOpen: false,
        // #262（Refs #221）：卡面「接管网页获取」? 气泡独立状态位（officialHelpOpen 同款家族：hover/focus
        // 呈现，零持久零配置键，随组件态销毁，互不串台）。
        takeoverHelpOpen: false,
        // SRH-003/005/008（Refs #218/#273）：调用记录双池视图与瞬时交互态（不入 draftCache）。
        searchLog: [],
        fetchLog: [],
        searchLogEnabled: true,
        // #226 + #231（Refs #231，SRH-005 ⑧）：搜索记录视图在场标志与详情浮层态（面板局部态，不持久化）——
        // searchLogListOpen=true 时整页替换为搜索记录视图；searchLogDetailId 非 null=独立遮罩详情弹层开启。
        // 三刷新时刻（打开面板/本面板成功保存/手动刷新）经 load() 统一复位页码与详情（视图态不持久化）。
        searchLogListOpen: false,
        searchLogFilter: "all",
        searchLogPage: 1,
        searchLogDetailId: null,
        searchLogConfirmClear: false,
        searchLogHelpOpen: {},
        // 三轮修复（B-012）：重排回焦意图——被移动条目 id；渲染提交后 effect 据此回焦（焦点跟随条目）。
        pendingHandleFocus: null,
      });
      const [searchLogMarquee, setSearchLogMarquee] = React.useState(null);
      const alive = React.useRef(true);
      // #302（Refs #302）：并行快停门槛数字输入活文本镜像（ref 跨渲染稳定——onBlur/Enter 陈旧闭包
      // 亦能取到最新值，B-017 家族双通道纪律；model 字段只承载显示回显，提交读取以本镜像兜底）。
      // #302 二改：并行上限数字输入随下拉化退役——本镜像收敛为快停门槛单键。
      const parallelNumRef = React.useRef({ min: "" });
      const restoreFocus = React.useRef(null);
      // V4-2：删除模态——触发移除按钮（关闭时焦点回归）与弹窗容器节点（打开时焦点入框）；
      // confirmRef 渲染期镜像模态开启态（编辑器 Escape 处理器据此让位顶层模态）。
      const removeTriggerRef = React.useRef(null);
      // #231（Refs #231，SRH-005 ⑧）：搜索记录视图（触发入口按钮/返回按钮/曾开启标志）与详情遮罩浮层
      //（触发「详情」按钮/浮层 dialog 节点）；searchLogDetailRef 渲染期镜像详情开启态（让位顶层模态）。
      const searchLogListTriggerRef = React.useRef(null);
      const searchLogBackButtonRef = React.useRef(null);
      const searchLogListWasOpen = React.useRef(false);
      const searchLogDetailTriggerRef = React.useRef(null);
      const searchLogDetailDialogRef = React.useRef(null);
      // V5-2/V5-3：添加入口原位成表单——新增表单打开期间添加按钮不渲染，表单关闭（取消/Escape）后
      // 按钮重新挂载；触发时的按钮节点已卸载，回焦经该 ref 指向重新挂载后的按钮。
      const addButtonRef = React.useRef(null);
      const confirmDialogRef = React.useRef(null);
      const confirmRef = React.useRef(null);
      confirmRef.current = model.confirmId;
      const searchLogConfirmRef = React.useRef(false);
      searchLogConfirmRef.current = Boolean(model.searchLogConfirmClear);
      const searchLogDetailRef = React.useRef(false);
      // 事件处理器经本 ref 读最新在途标志（避免 async 提交间的陈旧闭包）；渲染期镜像。
      const lockRef = React.useRef(false);
      lockRef.current = model.busy || model.editorBusy;
      const locked = model.busy || model.editorBusy;
      // ─────────────── 二轮修复（B-007/009/B-012）：单写者提交管线 ───────────────
      // 根因：各离散/条目级提交以渲染闭包 model 构造 ops 与 expectedRevision；上一提交成功后的读回（load）
      // 未落定时闭包 user/revision 陈旧 → toOps 把「他人已持久化的状态」当「我要提交的差异」以 LWW 覆盖
      // 他条目（B-007/009 名序错乱、run 间非确定性），重排构建器因成员漂移静默返回 []（B-012 零 mutate），
      // 删除 unset 落错下标残留幽灵条目（世界分叉 _6）。
      // (1) latestRef：权威最新持久快照 {user, base, revision}——load() 读回成功同 tick 写入（先于 setModel）；
      //     所有提交路径的基线只从这里取，绝不取闭包 model 的 user/revision。
      // (2) readChain：读回按发起顺序 FIFO 入链——describe 回包即使乱序到达，也按发起序写入 latestRef
      //     （后发起者最后写入=最新视图）；提交构建 ops 前必须 await 链尾（drainReads）。
      // (3) commitChain：单写者——两提交绝不并发；第 N+1 次提交在第 N 次的读回落进 latestRef 之后才执行
      //     （读回与下一次提交严格串行，每条离散路径都从最新持久投影起算 next）。
      const latestRef = React.useRef({ user: null, base: null, revision: undefined });
      const readChainRef = React.useRef(Promise.resolve());
      const commitChainRef = React.useRef(Promise.resolve());
      // 三轮修复（B-012 键盘重排焦点断链）：把手按钮 DOM 节点登记（ref 回调 entryId→节点）——
      // 重排渲染提交后按被移动条目 id 找回新位把手；focusIntentLockedRef 记录回焦意图挂起期间
      // 是否经历过锁定渲染（busy→把手 disabled→浏览器 blur），解锁后据此回焦并消费意图。
      const handleRefs = React.useRef(new Map());
      const focusIntentLockedRef = React.useRef(false);
      const drainReads = () => readChainRef.current;
      const enqueueCommit = (fn) => {
        const run = commitChainRef.current.then(fn);
        commitChainRef.current = run.then(() => {}, () => {});
        return run;
      };

      // 刷新不得静默覆盖在编字段（SET-008 语义）：
      // keepStatus=提交成功后的后台刷新时，正在编辑的条目字段与明文 key 缓冲保留现值。
      const overlayEditingDraft = (m, draft) => {
        if (!m.editingId) return draft;
        const prev = m.draft.entries.find((e) => e.id === m.editingId);
        if (!prev) return draft;
        if (draft.entries.some((e) => e.id === m.editingId)) {
          return {
            ...draft,
            entries: draft.entries.map((e) => (e.id === m.editingId ? { ...e, name: prev.name, credentialRef: prev.credentialRef, enabled: prev.enabled, proxyPin: prev.proxyPin } : e)),
          };
        }
        // v3 用户反馈（V3-1 无占位行）：v2「未提交新建重追加尾部」分支废止——在编新建条目（不在新投影中）
        // 不再由本函数重追加。幽灵行的存续改由 SET-008 全量复原（draftCacheApply create 分支，重挂自动重开
        // 编辑器）+ 列表渲染按持久视图过滤（无占位行）承载：复原语义=编辑器字段复原+自动重开，不进列表。
        return draft;
      };

      // ─────────────────────── SET-008：跨分区草稿保全（模块级缓存读写与重挂校验） ───────────────────────
      // 字段/key/超时变更同步进缓存（首改建档，baseRevision=建档时当前宿主修订）；
      // 成功提交/显式取消清对应记录；卸载与后台刷新不清缓存、不覆盖。
      // 二轮修复：优先取权威快照 revision——读回在途时闭包 m.revision 可能陈旧（陈旧 baseRevision 会在重挂校验里制造假版本冲突）。
      const cacheBaseRevision = (m) => (typeof latestRef.current.revision === "number"
        ? latestRef.current.revision
        : (typeof m.revision === "number" ? m.revision : undefined));
      const syncEntryCache = (m, id, entry, keyVal, poolSlots, credDirty) => {
        if (!entry) return;
        const rec = draftCache.get(id) || {
          mode: entryIsPersisted(m, entry) ? "edit" : "create",
          type: entry.type,
          fields: {},
          key: "",
          baseRevision: cacheBaseRevision(m),
        };
        rec.type = entry.type; // §7 合同④（Refs #88 #86）：缓存记录厂商随草稿同口径更新（新建重放不得用旧厂商）
        // #86 POOL-008② + #88 第三批②（§7 合同④，Refs #88 #86）：条目草稿记录同帧保留池形态（credentialRefs）
        // 与条目 pin（proxyPin）——重挂复原两能力字段互不丢；legacy 条目 fields 形态不变（proxyPin 恒默认 inherit）。
        rec.fields = { name: entry.name, credentialRef: entry.credentialRef ?? "", proxyPin: entry.proxyPin ?? PROXY_PINS.INHERIT };
        if (Array.isArray(entry.credentialRefs) && entry.credentialRefs.length > 0) rec.fields.credentialRefs = entry.credentialRefs.slice();
        rec.key = keyVal ?? "";
        if (Array.isArray(poolSlots) && poolSlots.length > 0) rec.poolKeys = poolSlots.slice();
        // sol P1：显式触碰/增删标志随缓存存——复原提交的删槽/清空意图不依赖明文是否非空反推。
        if (credDirty) rec.credDirty = true;
        draftCache.set(id, rec);
      };
      const syncGlobalCache = (m, timeoutText) => {
        const rec = draftCache.get(DRAFT_CACHE_GLOBAL_KEY) || { timeoutText: String(DEFAULT_TIMEOUT_MS), baseRevision: cacheBaseRevision(m) };
        rec.timeoutText = timeoutText;
        draftCache.set(DRAFT_CACHE_GLOBAL_KEY, rec);
      };

      const load = (keepStatus = false) => {
        setModel((m) => ({ ...m, phase: "loading" }));
        let pending;
        try { pending = rpc("describe", {}); } catch (err) { pending = Promise.reject(err); }
        const done = Promise.resolve(pending).then((res) => {
          if (!alive.current) return;
          const got = unwrap(res);
          const proj = got.ok ? projectionOf(got.value) : null;
          if (!proj) {
            // #211（Refs #211）：用户可见串商标优先＋可操作指引——主语「千帆 FleetSeek」，
            // search-chain 契约值原样保留（NAM-002，用户据此在宿主配置核对配置行）；
            // 「宿主投影／命名空间」开发者黑话撤出。ft-211 套件逐字钉（先红后绿）。
            const text = got.ok ? "千帆 FleetSeek 未在宿主注册（宿主配置缺少 search-chain 配置行）——请在插件页确认已启用或重新安装；仍不行见排错指南 docs/user/troubleshooting.md" : `读取配置失败：${got.message}`;
            setModel((m) => ({ ...m, phase: "unavailable", revision: undefined, savedNotice: null, sectionError: { text, issues: [] }, editorError: null }));
            return;
          }
          const effective = { ...proj.base, ...proj.user };
          // #86 分叉规则（§7 合同③包装点①，Refs #88 #86）：新契约字段族（credentialRefs / proxyEscalation /
          // globalProxy / proxyPin）违规 validate 抛错——读回面就地转 legacy 返回形态（面板可见校验告警，
          // 渲染链不得被拒绝对象击穿）；legacy 违规本就是返回形态。成功直返归一化配置。
          // （PX-012#4 读路径不崩溃语义由本 try/catch 承载——与 #86 包装同形，单一锚点。）
          let check;
          try {
            check = validate(effective);
          } catch (e) {
            check = { ok: false, code: "CONFIG_INVALID", issues: [{ message: String((e && e.message) || "配置未通过校验") }] };
          }
          const normalized = check && check.ok === false ? effective : check;
          // 二轮修复：权威快照同 tick 写入（先于 setModel）——任何 await 本 done 链尾的路径，读 latestRef 必为最新已读回视图。
          latestRef.current = { user: proj.user, base: proj.base, revision: proj.revision };
          setModel((m) => {
            let draft = draftFrom(normalized);
            let nextKeys = m.keys;
            let nextPoolKeys = m.poolKeys;
            let nextCredTouched = m.credTouched;
            // #86 POOL-009：SET-008 槽位缓冲复原——复原出非空槽位值即视为凭据区已触碰
            // （否则重放保存会误走「未触碰=惰性迁移」分支，丢弃复原的 key 意图）。
            const mergeOverlayBuffers = (overlay) => {
              const poolKeys = { ...m.poolKeys };
              const credTouched = { ...m.credTouched };
              for (const [id, slots] of Object.entries(overlay.poolKeys || {})) poolKeys[id] = slots;
              // sol P1：触碰复原只认显式标志（rec.credDirty）——删槽后全空保存不得被「明文为空」
              // 反推成未触碰（否则删槽意图在重挂后静默丢失，保存零 mutate）。
              for (const id of Object.keys(overlay.credDirty || {})) credTouched[id] = true;
              return { poolKeys, credTouched };
            };
            let editingId = keepStatus ? m.editingId : null;
            let sectionError;
            if (keepStatus) {
              // 后台快照刷新：不清缓存、不覆盖在编字段与在编超时草稿（SET-008）。
              // 五轮修复（codex 复审 P2·SET-008 完整语义）：所有在场草稿都要复原，不只活动编辑器的行——
              // 旧版仅 overlayEditingDraft 回覆盖活动编辑器行：编辑 A（未提交）→开 B→保存 B→读回重建后
              // A 的未提交字段从页内消失；重开 A 只读（已回退的）草稿行、不查 draftCache，再保存把
              // 缓存永久删掉，草稿丢失。次序：(1) 自身提交读回先自对齐 baseRevision（自身写不得制造
              // 假版本冲突）；(2) draftCacheApply 对重建草稿执行全量复原（被切换走条目的编辑字段回填、
              // 未提交新建重追加、全局超时草稿，与初始挂载重挂校验同判据）；(3) 活动编辑器在编字段仍由
              // overlayEditingDraft 护住（现值优先于缓存回填）；活动编辑器不受后台刷新影响（不取 overlay.editingId）。
              if (selfCommitPending && typeof proj.revision === "number") {
                for (const rec of draftCache.values()) rec.baseRevision = proj.revision;
                selfCommitPending = false;
              }
              const overlay = draftCacheApply(draftCache, proj, draft);
              if (overlay) {
                draft = overlay.draft;
                nextKeys = { ...m.keys, ...overlay.keys };
                const merged = mergeOverlayBuffers(overlay);
                nextPoolKeys = merged.poolKeys;
                nextCredTouched = merged.credTouched;
                draft = overlayEditingDraft(m, draft);
                if (draftCache.has(DRAFT_CACHE_GLOBAL_KEY)) draft = { ...draft, timeoutText: m.draft.timeoutText };
                sectionError = overlay.conflicts.length > 0
                  ? { text: "设置已被外部变更：未提交草稿已保留（未静默丢弃、未自动重放）", issues: overlay.conflicts.map((c) => c.text) }
                  : m.sectionError;
              } else {
                // 无缓存记录（或投影缺 revision）：旧路径——仅护在编字段/在编超时草稿。
                draft = overlayEditingDraft(m, draft);
                if (draftCache.has(DRAFT_CACHE_GLOBAL_KEY)) draft = { ...draft, timeoutText: m.draft.timeoutText };
                sectionError = m.sectionError;
              }
            } else {
              // 初始挂载：SET-008 重挂校验（版本一致→回填+自动重开；冲突/外部删除→顶部告警，保留草稿，不静默丢弃/重放）。
              // #86 分叉规则：仅 legacy 返回形态 { ok:false } 走校验告警分支（成功直返归一化对象）。
              // #211（Refs #211）：revision 黑话家族人话化——商标主语＋「配置版本号」＋动作指引；
              // 同串共 5 格（此处＋全局代理/PAC 开关/握手开关/编辑器保存四写路二道防线），
              // ft-211 套件逐字＋静态全矩阵钉（先红后绿）。
              sectionError = typeof proj.revision !== "number"
                ? { text: "千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试", issues: [] }
                : check && check.ok === false
                  ? { text: "当前配置未通过校验，请修正后保存", issues: check.issues.map((i) => i.message) }
                  : null;
              const overlay = draftCacheApply(draftCache, proj, draft);
              if (overlay) {
                draft = overlay.draft;
                nextKeys = { ...m.keys, ...overlay.keys };
                const merged = mergeOverlayBuffers(overlay);
                nextPoolKeys = merged.poolKeys;
                nextCredTouched = merged.credTouched;
                editingId = overlay.editingId;
                if (overlay.conflicts.length > 0) {
                  sectionError = { text: "设置已被外部变更：未提交草稿已保留（未静默丢弃、未自动重放）", issues: overlay.conflicts.map((c) => c.text) };
                }
              }
            }
            // editorError 不在此重置（经 ...m 保留，与 ① 行为一致）；
            // keys/editingId 为 SET-008 重挂校验产物（keepStatus 时即 m.keys / m.editingId）。
            // V5-2：addOpen 标志已废止——「新增表单打开」由「编辑器条目为未持久（幽灵）条目」派生，
            // 读回/重挂重建 editingId 后派生态自动一致（含 SET-008 重挂自动重开新建表单的情形）。
            return {
              ...m,
              phase: typeof proj.revision === "number" ? "ready" : "unavailable",
              base: proj.base,
              user: proj.user,
              revision: proj.revision,
              pacUnlocked: effAllowUnsandboxedPac(proj),
              handshakeMode: effHandshakeModeOf(proj),
              // #302（Refs #302）：并行三键回显投影（user 显式合法值＞base 合法值＞缺省；脏值兜缺省/留空）。
              // #302 二改：parallelMaxProviders 下拉化——parallelMaxSel=选项集判据投影（N=池计数面
              // 同源判据；「不封顶」↔键省略等值回显；已存值∉选项集且 1–5→追加枚回显选中，渲染零写）。
              parallelMode: effParallelModeOf(proj),
              parallelMaxSel: parallelMaxSelOf(proj),
              parallelMinText: effParallelNumTextOf(proj, "parallelMinResults"),
              searchLog: effectiveSearchLogOf(proj),
              fetchLog: effectiveFetchLogOf(proj),
              searchLogEnabled: effectiveSearchLogEnabledOf(proj),
              // #226（Refs #226，SRH-005 改版）：三刷新时刻（打开面板初始 load/本面板成功保存后
              // load(true)/手动「刷新」load(true)）全部经本收口点复位详情视图态与页码——回列表首页，
              // 视图态不持久化、无残留双视图并存节点（O-SRH-005-12）。
              searchLogFilter: "all",
              searchLogPage: 1,
              searchLogDetailId: null,
              draft,
              keys: nextKeys,
              poolKeys: nextPoolKeys,
              credTouched: nextCredTouched,
              editingId,
              savedNotice: keepStatus ? m.savedNotice : null,
              sectionError,
            };
          });
        }, (err) => {
          if (!alive.current) return;
          setModel((m) => ({ ...m, phase: "unavailable", revision: undefined, savedNotice: null, sectionError: { text: `读取配置失败：${String((err && err.message) || err)}`, issues: [] }, editorError: null }));
        });
        // 二轮修复：读回按发起序 FIFO 入链——回包乱序到达也不破坏「后发起者最后写入 latestRef」。
        readChainRef.current = readChainRef.current.then(() => done, () => done);
        return done;
      };

      React.useEffect(() => {
        alive.current = true;
        load();
        return () => { alive.current = false; };
      }, []);

      // 三轮修复（B-012 键盘重排焦点断链）：重排渲染提交时 React 键控列表把卡片 DOM 节点物理挪位，
      // 浏览器按规范 blur 原聚焦把手（run-5 探针实锤：首次 ArrowUp 生效、其后 activeElement=空、第二下落空）；
      // 且提交在途 busy→locked 把手 disabled 会二次 blur、解锁后浏览器不自动回焦。
      // 焦点须跟随被移动条目：effect 于渲染提交后运行（新位 DOM 就绪），经 handleRefs 按 entryId 取节点 focus()。
      // 意图生命周期：moveEntry 写入 pendingHandleFocus；首焦（未锁定渲染）聚焦但不消费——reorder 提交必然
      // 引发锁定周期（busy→disabled→blur），意图须存活到解锁渲染；解锁后若焦点仍在「空位」（body）= 失焦
      // 源于我们的 disabled → 回焦并消费；用户期间已把焦点移到别处 → 只消费不抢焦（尊重用户）。
      React.useEffect(() => {
        const intent = model.pendingHandleFocus;
        if (!intent) return;
        const target = reorderFocusTarget(intent, model.draft.entries);
        if (!target) {
          setModel((m) => (m.pendingHandleFocus === intent ? { ...m, pendingHandleFocus: null } : m));
          return;
        }
        const el = handleRefs.current.get(target);
        if (locked) {
          focusIntentLockedRef.current = true; // 提交在途：把手 disabled（浏览器已 blur）——保留意图待解锁渲染
          return;
        }
        if (!el || el.disabled) return;
        if (focusIntentLockedRef.current) {
          focusIntentLockedRef.current = false;
          const doc = typeof document === "undefined" ? null : document;
          const blank = !doc || !doc.activeElement || doc.activeElement === doc.body;
          if (blank) el.focus(); // 失焦源于提交锁定的 disabled——回焦；用户已移走焦点则尊重用户
          setModel((m) => (m.pendingHandleFocus === intent ? { ...m, pendingHandleFocus: null } : m));
          return;
        }
        el.focus(); // 首焦（未锁定）：聚焦但不消费——锁定周期必然到来，解锁后本 effect 再聚焦并消费
      }, [model.pendingHandleFocus, locked]);

      // ─────────────────────── SET-006：条目级提交与离散落盘 ───────────────────────
      // 所有落盘以“最新持久化快照”为基线构造，载荷只含该处变更；
      // 其他条目或全局字段的未提交草稿一律不得混入（O-4：expectedRevision 互斥提交）。
      // 五轮修复（codex 复审 P1/P2 同根·宿主层模型）：数组是整段遮蔽（user.entries 存在即整体取代
      // base.entries，无行级合并）——有效持久列表 = user 层有 entries ? user 层 : base 层（保序保兄弟）。
      // 全部 op 构造器改以有效列表起算：首次 user 层写入即整单具化有效列表（toOps 对空 user 层逐行整条
      // set），不得只写 user 层而丢继承兄弟行（= 静默遮蔽整个继承数组）。
      const userEntriesOf = (m) => (Array.isArray(m.user.entries) ? m.user.entries : []);
      const baseEntriesOf = (m) => (Array.isArray(m.base.entries) ? m.base.entries : []);
      const effectiveEntriesOf = (m) => {
        const user = isPlainObject(m && m.user) ? m.user : {};
        if (Array.isArray(user.entries)) return user.entries;
        const base = isPlainObject(m && m.base) ? m.base : {};
        return Array.isArray(base.entries) ? base.entries : [];
      };
      // P2 official 开关：「变没变」从合并后有效配置取值再判（base=false 且 user 无覆盖 → 有效值 false；
      // 旧版只读 user 层 `!== false`，误判「已是 true」→ 打开开关零 mutate：UI 显示开、实际关）。
      // 缺省 true = SET-005 schema 默认（与 draftFrom 投影同判据）。
      const effectiveOfficialOf = (m) => {
        const user = isPlainObject(m && m.user) ? m.user : {};
        if (typeof user.useOfficialDeepSeekSearch === "boolean") return user.useOfficialDeepSeekSearch;
        const base = isPlainObject(m && m.base) ? m.base : {};
        return typeof base.useOfficialDeepSeekSearch === "boolean" ? base.useOfficialDeepSeekSearch : true;
      };
      // 五轮补充（codex 同族残留收口，lead (z) 点头）：timeout「值未变化」对照合并后有效值（user 显式数值
      // 优先 → base → schema 默认 25000，与 draftFrom 投影同判据）；旧版只读 user 层，base 有值且无覆盖时
      // 重输当前有效值会写冗余 user override（同 P2#2 错层族）。
      const effectiveTimeoutMsOf = (m) => {
        const user = isPlainObject(m && m.user) ? m.user : {};
        if (typeof user.timeoutMs === "number") return user.timeoutMs;
        const base = isPlainObject(m && m.base) ? m.base : {};
        return typeof base.timeoutMs === "number" ? base.timeoutMs : DEFAULT_TIMEOUT_MS;
      };
      const effectiveSearchLogOf = (proj) => {
        const u = isPlainObject(proj && proj.user) ? proj.user : {};
        if (Array.isArray(u.searchLog)) return u.searchLog;
        const b = isPlainObject(proj && proj.base) ? proj.base : {};
        return Array.isArray(b.searchLog) ? b.searchLog : [];
      };
      const effectiveFetchLogOf = (proj) => {
        const u = isPlainObject(proj && proj.user) ? proj.user : {};
        if (Array.isArray(u.fetchLog)) return u.fetchLog;
        const b = isPlainObject(proj && proj.base) ? proj.base : {};
        return Array.isArray(b.fetchLog) ? b.fetchLog : [];
      };
      const effectiveSearchLogEnabledOf = (proj) => {
        const u = isPlainObject(proj && proj.user) ? proj.user : {};
        if (typeof u.searchLogEnabled === "boolean") return u.searchLogEnabled;
        const b = isPlainObject(proj && proj.base) ? proj.base : {};
        return typeof b.searchLogEnabled === "boolean" ? b.searchLogEnabled : true;
      };
      const CONFLICT_CODES = new Set(["settings/conflict", "SETTINGS_CONFLICT", "CONFIG_CONFLICT"]);
      /** SRH-007（Refs #218）：即时保存遇版本冲突时按最新修订自动重放至多 1 次（同 ops，绝不发第 3 次）。 */
      const mutateWithConflictReplay = async (ops, expectedRevision) => {
        const first = unwrap(await rpc("mutate", { ns: SEARCH_NS, ops, expectedRevision }));
        if (first.ok || !CONFLICT_CODES.has(first.code)) return first;
        // 仅对宿主 settings/conflict / SETTINGS_CONFLICT 或明确携带 actualRevision 的冲突回包自动重放；
        // 无 actualRevision 的旧式 CONFIG_CONFLICT（如双客户端并发冲突钉）保留拒绝语义，不静默覆写他人写入。
        if (first.code === "CONFIG_CONFLICT" && !Number.isInteger(first.actualRevision)) return first;
        let nextRevision = Number.isInteger(first.actualRevision) ? first.actualRevision : undefined;
        if (nextRevision === undefined) {
          try {
            const desc = unwrap(await rpc("describe", {}));
            const proj = desc.ok ? projectionOf(desc.value) : null;
            if (proj && typeof proj.revision === "number") nextRevision = proj.revision;
          } catch {
            return first;
          }
        }
        if (typeof nextRevision !== "number" || nextRevision === expectedRevision) return first;
        return unwrap(await rpc("mutate", { ns: SEARCH_NS, ops, expectedRevision: nextRevision }));
      };

      // 离散动作立即落盘：成功=生效确认（重新读取投影）；失败=保留意图（草稿保留目标值）+ 节级顶部可操作错误。
      // 二轮修复（单写者）：提交整体在 commitChain 队列内执行——(a) 先 await 全部在途读回落进 latestRef；
      // (b) ops 从权威快照起算（buildOps(snap)，snap=最新持久投影）；(c) expectedRevision 取同一 snap（乐观锁）；
      // (d) 成功后乐观更新 latestRef 并 await load(true) 读回——队列内下一次提交必然从本轮之后的最新投影起算。
      // ─────────────── #88 首批 P0 统一 ops builder（Refs #88，sol-review 同根因修） ───────────────
      // 所有保存动作（离散/编辑器/全局代理重试区块）收敛同一终态语义：
      // (1) baseOps = 意图 diff（含删除/重排等结构变更）；
      // (2) 终层清理：对应用 baseOps 后的候选层跑 secret 闭集（legacy secret 族 + globalProxy 族，递归、按字段名）——
      //     合法 set 已在候选层（引用值不命中闭集），后位 unset 永不会覆盖前位合法 op；
      //     结构变更后在最终候选层上生成清理路径（第三批④：删除行不再按删除前下标清错行）；
      // (3) 终态预检：对 ops 应用后的实际终态 validate（抛错形态转返回形）；
      // (4) 调用方预检通过后才写凭据/mutate（第四批 P0 次序）。
      const finalizeOps = (snap, baseOps) => {
        const candidateUser = applyOpsToLayer(snap.user, baseOps);
        const cleanup = secretClosureCleanupOps(candidateUser);
        const ops = cleanup.length > 0 ? [...baseOps, ...cleanup] : baseOps;
        const finalUser = cleanup.length > 0 ? applyOpsToLayer(candidateUser, cleanup) : candidateUser;
        let check;
        try {
          const res = validate({ ...(isPlainObject(snap.base) ? snap.base : {}), ...finalUser });
          // §7 合同③（Refs #88 #86）：#86 包装契约——成功直返归一化配置（无 .ok 字段）、legacy 违规返回形、
          // 新族违规抛错。本抽象对调用方恒定输出 { ok, issues }：成功 → { ok:true }，其余两形态原样透传。
          check = res && res.ok === false ? res : { ok: true };
        } catch (err) {
          check = { ok: false, issues: [{ message: String((err && err.message) || err) }] };
        }
        return { ops, check };
      };

      // ─────────────── #175 条目2（Refs #175）：同形写路共用错误呈现脱敏边界 ───────────────
      // safeMsg 原只住在 commitEscalation（#88 第五批⑥），现提为同形写路共用：commitDiscrete /
      // submitEditor / commitEscalation / commitPacUnsandboxed 四条写路的失败呈现入 role=alert 前
      // 一律过本函数。红线同款：凭据与代理明文只写不回显——宿主拒绝消息可能原样回显被拒负载
      // （全局代理 URL / 条目 proxy 明文含 userinfo）；commitDiscrete 路 ops 本就含条目 proxy
      // 明文（继承条目整单具化 / 重排 / 移除），submitEditor 旧面只遮 key/pool 缓冲缺 URL-userinfo
      // 与条目代理覆盖，commitDiscrete 旧面全无脱敏。
      // 遮蔽次序（#88 批三案3 同根因）：先对本会话已知明文做整体字面遮蔽——userinfo 含引号等
      // 原始字符时（合法 URL，new URL 接受）token 正则会劈断、残段泄 host/凭据片段；字面
      // split/join 不依赖正则语义，完整原值先整段落定。再做通用 http(s) URL token 归一
      // （scheme 大小写不敏感；解析成功仅留 protocol//host，userinfo/path/query/fragment 全剥；
      // fail-closed：解析失败替换 [redacted URL]，绝不返回原文）——覆盖非本会话缓冲的 URL 回显。
      // 不匹配 URL 前缀的普通文本不动，可操作原因面不受损。本地校验闸文案（invalid() 禁嵌值回显）
      // 同样过境：统一接线不分叉。
      const safeMsg = (msg) => {
        let out = String((msg && msg.message) || msg || "");
        // URL 形明文 → scheme://host 脱敏形（与状态面 globalProxyRedacted 同形，保留可操作性）；
        // 解析失败 → [redacted URL]（fail-closed）。"pac:" 前缀缓冲去前缀后同判。
        const maskUrlText = (raw) => {
          const s = String(raw).startsWith("pac:") ? String(raw).slice(4) : String(raw);
          try {
            const u = new URL(s);
            return u.protocol === "http:" || u.protocol === "https:" ? `${u.protocol}//${u.host}` : "[redacted]";
          } catch {
            return "[redacted URL]";
          }
        };
        // key 形明文（key 缓冲 + 池槽位缓冲）→ [redacted]（#86 既有用语不变）。
        const maskPairs = [];
        const seenPlain = new Set();
        const pushMask = (raw, masked) => {
          const s = typeof raw === "string" ? raw.trim() : "";
          if (s !== "" && !seenPlain.has(s)) {
            seenPlain.add(s);
            maskPairs.push([s, masked]);
          }
        };
        pushMask(model.globalProxyText, maskUrlText(model.globalProxyText ?? "")); // PX-011 本次输入（原 safeMsg 第一步同款）
        for (const v of Object.values(model.proxyTexts || {})) pushMask(v, maskUrlText(v ?? "")); // V5-7 条目代理只写缓冲
        for (const v of Object.values(model.keys || {})) pushMask(v, "[redacted]"); // #86 legacy key 缓冲
        for (const slots of Object.values(model.poolKeys || {})) {
          if (!Array.isArray(slots)) continue;
          // 槽位形状双态（string | {keptRef,value}）——旧 submitEditor 面漏裸 string 槽，本界补齐。
          for (const slot of slots) {
            if (typeof slot === "string") pushMask(slot, "[redacted]");
            else if (slot && typeof slot.value === "string") pushMask(slot.value, "[redacted]");
          }
        }
        // 持久配置中他条目 proxy 明文（回显面 = 负载面：整单具化/重排 ops 携带原值；本会话未
        // 触碰过该条目时缓冲里没有它，必须从草稿/权威快照取原值做字面遮蔽）。
        const collectPersistedProxy = (list) => {
          if (!Array.isArray(list)) return;
          for (const e of list) {
            if (!isPlainObject(e)) continue;
            const p = e.proxy;
            if (typeof p === "string") pushMask(p, maskUrlText(p));
            else if (isPlainObject(p) && typeof p.pac === "string") pushMask(p.pac, maskUrlText(p.pac));
          }
        };
        collectPersistedProxy(model.draft && model.draft.entries);
        const snapL = latestRef.current;
        if (isPlainObject(snapL)) {
          collectPersistedProxy(isPlainObject(snapL.user) ? snapL.user.entries : undefined);
          collectPersistedProxy(isPlainObject(snapL.base) ? snapL.base.entries : undefined);
        }
        // 长值先遮：避免子串原值先替换把长原值劈开（同源残段教训）。
        maskPairs.sort((a, b) => b[0].length - a[0].length);
        for (const [plain, masked] of maskPairs) out = out.split(plain).join(masked);
        // 通用 URL token 归一 + fail-closed（与 #88 二次整改 P1-③/sol 第三批逐字同款）。
        out = out.replace(/https?:\/\/[^\s"'<>]+/gi, (token) => {
          const m = token.match(/^(.*?)([\)\)】\]}>.,;:!?]*)$/);
          const core = m[1];
          const trail = m[2];
          if (core === "") return "[redacted URL]" + trail;
          try {
            const u = new URL(core);
            return (u.protocol === "http:" || u.protocol === "https:" ? `${u.protocol}//${u.host}` : "[redacted URL]") + trail;
          } catch {
            return "[redacted URL]" + trail;
          }
        });
        return out;
      };

      const commitDiscrete = (buildOps, successText, onGateReject) => {
        const m0 = model;
        if (lockRef.current || m0.phase !== "ready" || typeof m0.revision !== "number") return Promise.resolve(false);
        return enqueueCommit(async () => {
          if (!alive.current) return false;
          await drainReads(); // (a) 无陈旧读回：latestRef 基线新于任何在途 describe
          if (!alive.current) return false;
          const snap = latestRef.current;
          if (!snap || typeof snap.revision !== "number") return false;
          let ops = null;
          try {
            ops = buildOps(snap);
          } catch (err) {
            if (!alive.current) return false;
            if (onGateReject) onGateReject(snap);
            setModel((m) => ({
              ...m,
              savedNotice: null,
              // #175 条目2：buildOps throw 支过境共用边界（本支文案来自本地校验闸，统一接线不分叉）。
              sectionError: { text: `无法保存：${safeMsg(String((err && err.message) || err || "配置未通过校验"))}`, issues: [] },
            }));
            return false;
          }
          if (!ops || ops.length === 0) return true; // 意图未变化：无需写
          // #88 首批 P0（Refs #88）：统一 ops builder——终层清理闭集（统一闭集两族，§7 合同②）+ 终态预检。
          // CFG-W-001 / CFG-W-002 + #86 分叉规则（§7 合同③包装点②，Refs #88 #86）：终态预检锚点收进 finalizeOps
          // 内部（try/catch：新契约字段族违规抛错 → 转返回形呈现；legacy 违规本就是返回形态）——
          // 离散/编辑器/全局代理重试区块三条保存路径共用同一预检面，不得各自复制。
          const fin = finalizeOps(snap, ops);
          if (!fin.check.ok) {
            if (!alive.current) return false;
            if (onGateReject) onGateReject(snap);
            setModel((m) => ({
              ...m,
              savedNotice: null,
              // #175 条目2：终态闸 issues 过境共用边界（统一接线；闸文案禁嵌值回显，防未来文案漂移）。
              sectionError: { text: "无法保存：配置未通过校验", issues: fin.check.issues.map((i) => safeMsg(i.message)) },
            }));
            return false;
          }
          ops = fin.ops;
          if (lockRef.current) return false; // 队列排空后复核在途标志（排队期间可能已有新操作先行）
          setModel((m) => ({ ...m, busy: true, savedNotice: null, sectionError: null }));
          let result;
          try {
            result = await mutateWithConflictReplay(ops, snap.revision);
          } catch (err) {
            if (!alive.current) return false;
            // #175 条目2：RPC 抛异常面过境共用边界（宿主异常消息可回显被拒负载=条目 proxy 明文）。
            setModel((m) => ({ ...m, busy: false, sectionError: { text: `保存失败：${safeMsg(String((err && err.message) || err))}`, issues: [] } }));
            return false;
          }
          if (!alive.current) return false;
          if (!result.ok) {
            // #175 条目2：宿主拒绝回包过境共用边界（该路 ops 含继承条目整单具化的 proxy 明文）。
            setModel((m) => ({ ...m, busy: false, sectionError: { text: `保存失败：${safeMsg(String(result.message || "宿主拒绝该请求"))}`, issues: [] } }));
            return false;
          }
          // (d) 乐观更新权威快照（读回失败时下一提交仍可按 op 后状态起算；读回最终为权威）。
          try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
          // v3 用户反馈（V3-3 开关免提示）：successText 为 null 时不设 savedNotice（开关状态呈现即反馈）；
          // 编辑器保存/超时/删除/重排维持成功文案（SET-007 槽位规范不变，仅收敛触发集）。
          setModel((m) => ({ ...m, busy: false, savedNotice: successText ? { text: successText } : null }));
          selfCommitPending = true; // SET-008：自身成功提交 → 读回后把存活草稿记录的 baseRevision 自对齐
          await load(true); // (d) 单写者：本次读回必须在队列内下一提交构建 ops 前落定
          return true;
        });
      };

      // 编辑器字段变更：写入草稿、清除该编辑器错误态，并同步模块级缓存（SET-008）。
      const updateEditorField = (id, field, value) => {
        if (lockRef.current) return;
        const entry = model.draft.entries.find((e) => e.id === id);
        setModel((m) => ({ ...m, editorError: null, draft: { ...m.draft, entries: m.draft.entries.map((e) => (e.id === id ? { ...e, [field]: value } : e)) } }));
        if (entry) {
          // #86 POOL-009：非 key 字段变更同样同步槽位缓冲（SET-008 记录不丢 key 草稿）。
          const nextEntry = { ...entry, [field]: value };
          const slots = poolSlotsOf(nextEntry);
          const keyVal = slots.map((s) => (s && typeof s.value === "string" ? s.value : "")).find((v) => v.trim() !== "") ?? "";
          syncEntryCache(model, id, nextEntry, keyVal, slots);
        }
      };
      // #86 POOL-009 + sol P0（稳定身份）：槽位 = { value: 只写明文, keptRef: 既有引用身份 | null }。
      // keptRef 把槽位与持久引用绑定：删槽=连身份一起删、保存按身份映射 ref 序列（不再按删除后
      // 的新下标重绑）；新槽/新建条目 keptRef=null（留空=丢弃、填入=新受控 ref）。
      // 默认数——keyed 类型 = 持久池规模（≥1，逐引用带身份），无池时 1（legacy 单槽带 credentialRef
      // 身份；新建条目=null）；免 key 类型 = 0 槽（POOL-010① 面板面）。
      const defaultPoolSlots = (entry) => {
        if (!entry || !KEYED_TYPES.includes(entry.type)) return [];
        const refs = Array.isArray(entry.credentialRefs) ? entry.credentialRefs.filter((r) => typeof r === "string" && r !== "") : [];
        if (refs.length > 0) return refs.slice(0, POOL_MAX).map((ref) => ({ value: "", keptRef: ref }));
        const legacyRef = typeof entry.credentialRef === "string" && entry.credentialRef !== "" ? entry.credentialRef : null;
        return [{ value: "", keptRef: legacyRef }];
      };
      const poolSlotsOf = (entry) => {
        if (!entry) return [];
        const rec = model.poolKeys[entry.id];
        return Array.isArray(rec) && rec.length > 0 && isPlainObject(rec[0]) ? rec : defaultPoolSlots(entry);
      };
      // SET-008 同步：key 记录保留首非空槽位值（legacy 兼容面）；poolKeys 存带身份槽位；
      // credDirty=显式触碰/增删标志（sol P1：复原提交须保留删槽语义，不得从明文是否非空反推）。
      const syncPoolCache = (entry, id, slots, credDirty) => {
        const keyVal = slots.map((s) => (s && typeof s.value === "string" ? s.value : "")).find((v) => v.trim() !== "") ?? "";
        syncEntryCache(model, id, entry, keyVal, slots, credDirty);
      };
      const updatePoolKey = (id, idx, value) => {
        if (lockRef.current) return;
        const entry = model.draft.entries.find((e) => e.id === id);
        if (!entry) return;
        const cur = poolSlotsOf(entry);
        if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return;
        const next = cur.slice();
        next[idx] = { ...next[idx], value: typeof value === "string" ? value : "" }; // 身份不动，只写值
        setModel((m) => ({ ...m, editorError: null, poolKeys: { ...m.poolKeys, [id]: next }, credTouched: { ...m.credTouched, [id]: true } }));
        syncPoolCache(entry, id, next, true);
      };
      const addPoolSlot = (id) => {
        if (lockRef.current) return;
        const entry = model.draft.entries.find((e) => e.id === id);
        if (!entry) return;
        const cur = poolSlotsOf(entry);
        if (cur.length >= POOL_MAX) return; // POOL-009⑤b：8 槽为上限（按钮同判据禁用）
        const next = [...cur, { value: "", keptRef: null }]; // 新槽无身份：留空=丢弃、填入=新 ref
        setModel((m) => ({ ...m, editorError: null, poolKeys: { ...m.poolKeys, [id]: next }, credTouched: { ...m.credTouched, [id]: true } }));
        syncPoolCache(entry, id, next, true);
      };
      const removePoolSlot = (id, idx) => {
        if (lockRef.current) return;
        const entry = model.draft.entries.find((e) => e.id === id);
        if (!entry) return;
        const cur = poolSlotsOf(entry);
        if (cur.length <= 1 || !Number.isInteger(idx)) return; // keyed 条目恒保留至少 1 槽
        const next = cur.filter((_, i) => i !== idx); // sol P0：身份随槽位删除，剩余槽位身份不重绑
        setModel((m) => ({ ...m, editorError: null, poolKeys: { ...m.poolKeys, [id]: next }, credTouched: { ...m.credTouched, [id]: true } }));
        syncPoolCache(entry, id, next, true);
      };
      // V5-7（Issue #58）：代理输入变更——只更新明文缓冲并清除该编辑器错误态。
      // 缓冲不进 SET-008 草稿缓存（缓存记录 shape 不变）；后台读回/切换条目不清缓冲（与 keys 同）。
      const updateProxyText = (id, value) => {
        if (lockRef.current) return;
        setModel((m) => ({ ...m, editorError: null, proxyTexts: { ...m.proxyTexts, [id]: value } }));
      };
      // V5-7：代理输入三态意图裁决——缓冲无记录（未触碰）→ null（条目原 proxy 原样保留：
      // undefined 保留 undefined、原值保留原值）；已触碰 → 空串/纯空白 = 删除 proxy 字段；
      // "pac:" 前缀 = { pac: 去前缀后文本 }；其余非空 = URL 字符串。normalizeProxy 是唯一校验权威
      // （形态合法性由候选面 validate 裁决，错误文案经既有保存错误面原样透出）。
      const proxyIntentOf = (id) => {
        const text = model.proxyTexts[id];
        if (typeof text !== "string") return null;
        const s = text.trim();
        if (s === "") return { removeProxy: true };
        if (s.startsWith("pac:")) return { proxy: { pac: s.slice(4) } };
        return { proxy: s };
      };

      // 顶部官方开关：onChange 即离散提交（仅自身键）。
      // 五轮修复（codex 复审 P2）：比对「变没变」从合并后有效配置取值——继承 base=false 且 user 无覆盖时
      // 打开开关必须落盘（user 层写 override=true），不得零 mutate（UI 显示开、实际关）。
      const officialToggleChange = (ev) => {
        const target = Boolean(ev.target && ev.target.checked);
        if (lockRef.current) return;
        setModel((m) => ({ ...m, sectionError: null, savedNotice: null, draft: { ...m.draft, useOfficial: target } }));
        commitDiscrete((m) => (effectiveOfficialOf(m) === target
          ? []
          : [{ op: "set", path: ["useOfficialDeepSeekSearch"], value: target }]), null); // v3 用户反馈（V3-3）：开关免提示——开关状态呈现即反馈（落盘语义不变；清理闭集由 finalizeOps 终层统一附加，#88 首批 P0）
      };

      // #275/候选②（Refs #270/#262，FT-003/D-FT9）：卡面「接管网页获取」主开关——提交骨架与
      // officialToggleChange / commitSearchLogEnabled 完全同形（离散单键提交＋有效值对照防
      // 重复写＋V3-3 开关免提示＋草稿先落）：
      //   有效值与 target 相同（含缺省关态拨关防御格）→[]（零 ops 零写盘，缺省不补值）；
      //   有效值与 target 不同 → set fetchTakeover: target（拨开落 true、拨关一律落 false，
      //   以显式 false 覆盖 base 层显式 true，沿 searchLogEnabled「拨关写 false」先例）。
      // 写域仅 fetchTakeover 一键；宿主 web 获取选择归宿主 web 行（FT-003「插件不得代写」），本键零连带。
      const takeoverToggleChange = (ev) => {
        const target = Boolean(ev.target && ev.target.checked);
        if (lockRef.current) return;
        setModel((m) => ({ ...m, sectionError: null, savedNotice: null, draft: { ...m.draft, takeover: target } }));
        commitDiscrete((m) => (effFetchTakeover(m) === target
          ? []
          : [{ op: "set", path: ["fetchTakeover"], value: target }]), null);
      };

      // 超时输入：失焦/回车 且 值有变化且合法 才提交（仅 timeoutMs 键）；成功后清 __global__ 草稿记录（SET-008）。
      // 二轮修复（B-017）：提交值以实时 DOM（ev.currentTarget.value）为准——onChange→state 回写与 blur 同帧时，
      // 闭包 state 是旧值（会把旧 25000 当「值未变化」静默不写、非法值永不到达校验分支→无 alert）；
      // 输入框当前值恒为用户实际所输。harness 直调回调无 currentTarget 时回退闭包 state（既有用例语义不变）。
      const timeoutCommit = (ev) => {
        if (lockRef.current) return;
        const live = ev && ev.currentTarget && typeof ev.currentTarget.value === "string" ? ev.currentTarget.value : null;
        const text = (live !== null ? live : String(model.draft.timeoutText ?? "")).trim();
        const parsed = Number(text);
        if (!Number.isSafeInteger(parsed) || parsed <= 0) {
          if (live !== null) syncGlobalCache(model, live); // 非法草稿也入缓存（重挂可复原，不静默丢弃）
          setModel((m) => ({ ...m, sectionError: { text: "超时须为正整数（毫秒）", issues: [] }, savedNotice: null }));
          return;
        }
        setModel((m) => ({ ...m, sectionError: null, draft: { ...m.draft, timeoutText: String(parsed) } }));
        // 「值未变化」判定同样对照最新持久快照（闭包 user 可能陈旧）→ 移入提交链内，ops 为空即不写。
        // 五轮补充（codex 同族残留收口，lead (z) 点头）：对照合并后有效值（user 显式数值 → base → 默认 25000）
        // 判「变没变」——继承 world（base 有 timeoutMs、user 无覆盖）重输当前有效值零 mutate，
        // 新值落 user 层单键 override（与 official 开关同形，不连带具化条目列表）。
        const run = commitDiscrete((snap) => (effectiveTimeoutMsOf(snap) === parsed
          ? []
          : [{ op: "set", path: ["timeoutMs"], value: parsed }]), "已保存设置。"); // 清理闭集由 finalizeOps 终层统一附加（#88 首批 P0）
        run.then((ok) => { if (ok) draftCache.delete(DRAFT_CACHE_GLOBAL_KEY); }, () => {});
      };

      // ─────────────── PX-011/PX-002（Refs #88）：全局代理重试区块 ───────────────
      // 地址输入为草稿字段（onChange 不落盘——避免非法态零 mutate 或孤儿凭据写入；#175 条目3：
      // 原文「开关为草稿字段」随 #142 总闸开关 UI 退役改写，见下方修订注③）；区块内「保存」按钮为唯一保存路径：
      // 语法门（SET-004 违规零出站）→ 写闸预检（CFG-W-004，先于凭据写）→ credentials/set（仅录入新址时，先写凭据）→ settings/mutate。
      // 全局代理明文只写不回显：输入缓冲不进配置、任何 DOM 值永不含已存地址；状态面只呈脱敏 scheme://host:port。
      const globalProxyRedacted = React.useRef({}); // 引用名 → 脱敏目标（会话内记忆，不落盘不读回）
      // #142（PX-011 修订注③）：总闸开关 UI 退役——updateEscalation 随之退役；面板对 proxyEscalation
      // 零写（保存 ops 恒零该键），存量显式 false 为隐藏兼容读面、仍全局生效。
      const updateGlobalProxyText = (ev) => {
        if (lockRef.current) return;
        setModel((m) => ({ ...m, escalationError: null, sectionError: null, globalProxyText: String(ev.target?.value ?? "") }));
      };
      const commitEscalation = () => {
        const m0 = model;
        if (lockRef.current || m0.phase !== "ready" || typeof m0.revision !== "number") return Promise.resolve(false);
        return enqueueCommit(async () => {
          const fail = (message) => {
            setModel((m) => ({ ...m, busy: false, escalationError: { text: message }, savedNotice: null, sectionError: null }));
            return false;
          };
          // #88 第五批⑥（Refs #88）+ #175 条目2（Refs #175）：统一错误边界已提为组件级共用 safeMsg
          // （定义见 finalizeOps 下方——遮蔽次序、fail-closed 与本次 URL 整体遮蔽语义逐字保留，
          // 并扩展条目代理明文覆盖）。text/target/maskedTarget 仍声明于 try 之外：catch 面
          // （凭据/宿主 RPC 抛异常）必须可达，否则 try 内块级 const 在 catch 中 ReferenceError
          // 被提交链吞掉，busy 恒置位、错误永不呈现。
          const text = String(model.globalProxyText ?? "").trim();
          let target = null;
          let maskedTarget = "";
          try {
            if (!alive.current) return false;
            await drainReads();
            if (!alive.current) return false;
            const snap = latestRef.current;
            if (!snap || typeof snap.revision !== "number") return fail("千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试");
            const eff = { ...(isPlainObject(snap.base) ? snap.base : {}), ...(isPlainObject(snap.user) ? snap.user : {}) };
            if (text !== "") {
              try { target = new URL(text); } catch { return fail("全局代理地址须为绝对 HTTP(S) URL（如 http://host:port）"); }
              if (target.protocol !== "http:" && target.protocol !== "https:") return fail("全局代理地址须为 HTTP(S) URL");
              maskedTarget = `${target.protocol}//${target.host}`;
            }
            const prevRef = typeof eff.globalProxy === "string" && eff.globalProxy !== "" ? eff.globalProxy : undefined;
            // #88 第四批 P0 + 二次整改 P0-B（Refs #88）：新地址（含首存）恒生成真唯一 ref（UUID hex，见
            // makeUniqueGlobalProxyRef）——凭据成功而 mutate 冲突/拒绝时，配置层旧 ref/value/活路由全部不变
            // （ref 随 mutate 原子切换），失败只留孤儿新 ref（宿主凭据服务可清理），绝不读旧 secret 回滚。
            const nextRef = text !== "" ? makeUniqueGlobalProxyRef() : prevRef;
            // 统一 ops builder（#88 首批 P0）：baseOps 意图 diff → 终层清理闭集（两族）→ 实际终态预检——
            // 构造/清理/终态 validate 全部先于 credentials/set（第四批 P0 次序；CFG-W-004 先于凭据写预检）。
            const baseOps = [];
            // #142（PX-011 修订注③）：本区块对 proxyEscalation 零写——ops 恒零该键（既不实体化 true
            // 也不抹除 false）；存量显式 false 保留为隐藏兼容读面，仍全局生效。
            if (nextRef !== undefined && nextRef !== prevRef) baseOps.push({ op: "set", path: ["globalProxy"], value: nextRef });
                        const fin = finalizeOps(snap, baseOps);
            if (!fin.check.ok) return fail(`无法保存：${fin.check.issues.map((i) => safeMsg(i.message)).join("；")}`);
            const ops = fin.ops;
            setModel((m) => ({ ...m, busy: true, savedNotice: null, sectionError: null, escalationError: null }));
            const persist = async () => {
              if (ops.length === 0) return true;
              const result = await mutateWithConflictReplay(ops, snap.revision);
              if (!alive.current) return false;
              if (!result.ok) return fail(safeMsg(`保存失败：${result.message || "宿主拒绝该请求"}`));
              try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
              return true;
            };
            if (text !== "") {
              // 新地址：凭据服务先写（只写不读，只写新 ref），随后 mutate 原子切 ref（次序断言：credentials/set 先于 settings/mutate）。
              const credResponse = await credentialRpc("set", { ref: nextRef, value: text });
              const credResult = unwrap(credResponse);
              if (!alive.current) return false;
              if (!credResult.ok) return fail(safeMsg(`无法保存：${credResult.message || "凭据服务拒绝写入"}`));
              const ok = await persist();
              if (!ok) return false;
              globalProxyRedacted.current[nextRef] = maskedTarget;
              setModel((m) => ({ ...m, busy: false, savedNotice: { text: "已保存设置。" }, globalProxyText: "", draft: { ...m.draft, globalProxyRef: nextRef } }));
              selfCommitPending = true;
              await load(true); // 单写者：读回必须在队列内下一提交构建 ops 前落定
              return true;
            }
            const ok = await persist();
            if (!ok) return false;
            if (ops.length > 0) {
              setModel((m) => ({ ...m, busy: false, savedNotice: { text: "已保存设置。" } }));
              selfCommitPending = true;
              await load(true);
            } else {
              setModel((m) => ({ ...m, busy: false, savedNotice: null }));
            }
            return true;
          } catch (err) {
            if (!alive.current) return false;
            const message = safeMsg(String((err && err.message) || err || "配置未通过校验"));
            return fail(`保存失败：${message}`);
          }
        });
      };
      // OSB-004（Refs #152）：全局区块双态开关——拨动即单键落盘（globalProxy 凭据族零触碰；
      // finalizeOps 终态校验与乐观位回滚复用 escalation 同款骨架：drainReads→snap→mutate→读回）。
      const commitPacUnsandboxed = (next) => {
        const m0 = model;
        if (lockRef.current || m0.phase !== "ready" || typeof m0.revision !== "number") return Promise.resolve(false);
        const value = next === true;
        return enqueueCommit(async () => {
          const fail = (message) => {
            setModel((m) => ({ ...m, busy: false, pacUnlocked: !value, escalationError: { text: message }, savedNotice: null, sectionError: null }));
            return false;
          };
          try {
            if (!alive.current) return false;
            await drainReads();
            if (!alive.current) return false;
            const snap = latestRef.current;
            if (!snap || typeof snap.revision !== "number") return fail("千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试");
            const baseOps = [{ op: "set", path: ["allowUnsandboxedPac"], value }];
            const fin = finalizeOps(snap, baseOps);
            // #175 条目2（Refs #175）：OSB 同形第四写路——三处失败呈现全部过境共用 safeMsg（与
            // commitEscalation 同款骨架同款边界；宿主拒绝消息可回显负载含条目 proxy 明文）。
            if (!fin.check.ok) return fail(`无法保存：${fin.check.issues.map((i) => safeMsg(i.message)).join("；")}`);
            const ops = fin.ops;
            setModel((m) => ({ ...m, busy: true, pacUnlocked: value, savedNotice: null, sectionError: null, escalationError: null }));
            if (ops.length === 0) {
              setModel((m) => ({ ...m, busy: false, savedNotice: null }));
              return true;
            }
            const result = await mutateWithConflictReplay(ops, snap.revision);
            if (!alive.current) return false;
            if (!result.ok) return fail(safeMsg(`保存失败：${result.message || "宿主拒绝该请求"}`));
            try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
            setModel((m) => ({ ...m, busy: false, savedNotice: { text: "已保存设置。" } }));
            selfCommitPending = true;
            await load(true);
            return true;
          } catch (err) {
            if (!alive.current) return false;
            return fail(`保存失败：${safeMsg(String((err && err.message) || err || "配置未通过校验"))}`);
          }
        });
      };
      // #196（Refs #195/#196）：全局区块握手闸三态 select——拨动即单键落盘（与 commitPacUnsandboxed
      // 同款骨架同款边界：drainReads→snap→finalizeOps→mutate→乐观位回滚→读回；globalProxy 凭据族
      // 零触碰）。枚举门外值零落盘；同值零写（idle 拨动不触盘，timeoutCommit「值变化才落盘」同款纪律）。
      const commitHandshake = (next) => {
        const m0 = model;
        if (lockRef.current || m0.phase !== "ready" || typeof m0.revision !== "number") return Promise.resolve(false);
        if (!HANDSHAKE_TIMEOUT_MODES.includes(next)) return Promise.resolve(false);
        const mode = next;
        if (mode === m0.handshakeMode) return Promise.resolve(false);
        const prev = m0.handshakeMode;
        return enqueueCommit(async () => {
          const fail = (message) => {
            setModel((m) => ({ ...m, busy: false, handshakeMode: prev, escalationError: { text: message }, savedNotice: null, sectionError: null }));
            return false;
          };
          try {
            if (!alive.current) return false;
            await drainReads();
            if (!alive.current) return false;
            const snap = latestRef.current;
            if (!snap || typeof snap.revision !== "number") return fail("千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试");
            const baseOps = [{ op: "set", path: ["handshakeTimeout"], value: mode }];
            const fin = finalizeOps(snap, baseOps);
            // #175 条目2 同款纪律：失败呈现全部过境 safeMsg（宿主拒绝消息可回显负载，零明文外泄）。
            if (!fin.check.ok) return fail(`无法保存：${fin.check.issues.map((i) => safeMsg(i.message)).join("；")}`);
            const ops = fin.ops;
            setModel((m) => ({ ...m, busy: true, handshakeMode: mode, savedNotice: null, sectionError: null, escalationError: null }));
            if (ops.length === 0) {
              setModel((m) => ({ ...m, busy: false, savedNotice: null }));
              return true;
            }
            const result = await mutateWithConflictReplay(ops, snap.revision);
            if (!alive.current) return false;
            if (!result.ok) return fail(safeMsg(`保存失败：${result.message || "宿主拒绝该请求"}`));
            try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
            setModel((m) => ({ ...m, busy: false, savedNotice: { text: "已保存设置。" } }));
            selfCommitPending = true;
            await load(true);
            return true;
          } catch (err) {
            if (!alive.current) return false;
            return fail(`保存失败：${safeMsg(String((err && err.message) || err || "配置未通过校验"))}`);
          }
        });
      };
      // #302（Refs #302，SET#302 修订注）：并行搜索区块提交——三态 select＝拨动即单键离散落盘
      // （commitHandshake 同款骨架同款边界：drainReads→snap→finalizeOps→mutate→乐观位回滚→读回）。
      // 「off」=键省略=单键 unset（面板冻结面，非 set("off")）；auto/always=单键 set；同值零写、
      // 枚举门外值零落盘。失败呈现走 sectionError（全局区离散提交=timeoutCommit 同款槽位）。
      const commitParallel = (next) => {
        const m0 = model;
        if (lockRef.current || m0.phase !== "ready" || typeof m0.revision !== "number") return Promise.resolve(false);
        if (!PARALLEL_MODES.includes(next)) return Promise.resolve(false);
        const mode = next;
        if (mode === m0.parallelMode) return Promise.resolve(false);
        const prev = m0.parallelMode;
        return enqueueCommit(async () => {
          const fail = (message) => {
            setModel((m) => ({ ...m, busy: false, parallelMode: prev, sectionError: { text: message }, savedNotice: null }));
            return false;
          };
          try {
            if (!alive.current) return false;
            await drainReads();
            if (!alive.current) return false;
            const snap = latestRef.current;
            if (!snap || typeof snap.revision !== "number") return fail("千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试");
            // drain 后复核有效值（timeoutCommit「值变化才落盘」同款纪律）：有效值已是目标=零写。
            const baseOps = effParallelModeOf(snap) === mode
              ? []
              : mode === "off"
                ? [{ op: "unset", path: ["parallel"] }]
                : [{ op: "set", path: ["parallel"], value: mode }];
            const fin = finalizeOps(snap, baseOps);
            // #175 条目2 同款纪律：失败呈现全部过境 safeMsg（宿主拒绝消息可回显负载，零明文外泄）。
            if (!fin.check.ok) return fail(`无法保存：${fin.check.issues.map((i) => safeMsg(i.message)).join("；")}`);
            const ops = fin.ops;
            setModel((m) => ({ ...m, busy: true, parallelMode: mode, savedNotice: null, sectionError: null }));
            if (ops.length === 0) {
              setModel((m) => ({ ...m, busy: false, savedNotice: null }));
              return true;
            }
            const result = await mutateWithConflictReplay(ops, snap.revision);
            if (!alive.current) return false;
            if (!result.ok) return fail(safeMsg(`保存失败：${result.message || "宿主拒绝该请求"}`));
            try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
            setModel((m) => ({ ...m, busy: false, savedNotice: { text: "已保存设置。" } }));
            selfCommitPending = true;
            await load(true);
            return true;
          } catch (err) {
            if (!alive.current) return false;
            return fail(`保存失败：${safeMsg(String((err && err.message) || err || "配置未通过校验"))}`);
          }
        });
      };
      // #302 二改（Refs #302，SET#302 二改注③）：并行上限下拉提交——select 语义=onChange 即提交
      // （commitParallel 同款骨架边界；此处复用 commitDiscrete 同款单键离散路——与快停门槛数字输入
      // 同骨架，失败呈现 sectionError 同槽位）。「不封顶」（值=空串）=键省略=单键 unset（与原「留空」
      // 写路完全等价）；数字=单键 set 数值化落盘（PARA-006 数值化——非字符串）；选项集按判据结构化
      // 生成（>5/≤0/非整数无自由输入面，⑥b 反向哨兵），下方闸为双保险镜像（写闸 validate 终态预检
      // 仍统一拒绝，issues 形态携键名）。乐观位回显＋失败回滚（commitSearchLogEnabled 同款家族）。
      const commitParallelMax = (raw) => {
        if (lockRef.current) return;
        const text = String(raw ?? "").trim();
        const parsed = text === "" ? null : Number(text); // null=「不封顶」（键省略）；越界/非整数双保险拒
        if (parsed !== null && (!Number.isInteger(parsed) || parsed < 1 || parsed > PARALLEL_MAX_PROVIDERS_CAP)) return;
        const prev = model.parallelMaxSel;
        setModel((m) => ({ ...m, sectionError: null, parallelMaxSel: parsed === null ? PARALLEL_MAX_NO_CAP_VALUE : String(parsed) }));
        commitDiscrete((snap) => {
          const eff = effParallelNumOf(snap, "parallelMaxProviders");
          if (parsed === null) return eff !== undefined ? [{ op: "unset", path: ["parallelMaxProviders"] }] : [];
          if (eff === parsed) return []; // 同值零写
          return [{ op: "set", path: ["parallelMaxProviders"], value: parsed }];
        }, "已保存设置。").then((ok) => {
          // 失败回滚：回到原选中（sectionError 已携可操作原因；成功读回经 load 重导出，无需手动对齐）。
          if (!ok && alive.current) setModel((m) => ({ ...m, parallelMaxSel: prev }));
        }, () => {});
      };
      // #302：并行快停门槛数字输入提交（#302 二改：并行上限下拉化退役，本路只剩快停门槛；
      // timeoutCommit 家族纪律：onBlur/Enter 且 值变化才落盘；留空=键省略
      // =unset 意图（不封顶/关闭），正整数数值化落盘；非法值（超界/≤0/非整数/非数字）不设本地闸——
      // 写闸镜像 validate（fieldFamily="parallel"）终态预检统一拒绝，sectionError issues 形态携键名
      // 定位（para-panel-302 ⑥：零 mutate＋「无法保存」＋键名）。活值双通道：ev.currentTarget 优先
      // （真实 DOM），parallelNumRef 兜底（陈旧闭包通道，B-017 家族）。
      const parallelNumCommit = (key, refKey, ev) => {
        if (lockRef.current) return;
        const live = ev && ev.currentTarget && typeof ev.currentTarget.value === "string" ? ev.currentTarget.value : null;
        const text = (live !== null ? live : String(parallelNumRef.current[refKey] ?? "")).trim();
        const parsed = text === "" ? null : Number(text); // null=留空意图（键省略）；NaN/Infinity 交写闸拒
        const run = commitDiscrete((snap) => {
          const eff = effParallelNumOf(snap, key);
          if (parsed === null) return eff !== undefined ? [{ op: "unset", path: [key] }] : [];
          if (eff === parsed) return []; // 同值零写
          return [{ op: "set", path: [key], value: parsed }];
        }, "已保存设置。");
        run.then((ok) => {
          if (ok) parallelNumRef.current[refKey] = parsed === null ? "" : String(parsed); // 成功数值化回显对齐
        }, () => {});
      };
      // SRH-003/005（Refs #218）：搜索记录区块读写处理器（开关、手动刷新、清空记录）。
      const commitSearchLogEnabled = (target) => {
        if (lockRef.current) return;
        const next = Boolean(target);
        setModel((m) => ({ ...m, sectionError: null, savedNotice: null, searchLogEnabled: next }));
        commitDiscrete(
          (snap) => (effectiveSearchLogEnabledOf(snap) === next ? [] : [{ op: "set", path: ["searchLogEnabled"], value: next }]),
          null,
          () => {},
        ).then((ok) => {
          if (!ok && alive.current && latestRef.current && typeof latestRef.current.revision === "number") {
            setModel((m) => ({ ...m, searchLogEnabled: effectiveSearchLogEnabledOf(latestRef.current) }));
          }
        }, () => {});
      };
      const refreshSearchLog = () => {
        if (lockRef.current) return;
        load(true);
      };
      // #286: the filter is local presentation state only; switching pools resets paging and closes stale detail.
      const setSearchLogFilter = (filter) => {
        if (!new Set(["all", "search", "fetch"]).has(filter)) return;
        setModel((m) => m.searchLogFilter === filter && m.searchLogPage === 1 && m.searchLogDetailId === null
          ? m
          : { ...m, searchLogFilter: filter, searchLogPage: 1, searchLogDetailId: null });
      };
      const clearSearchLog = () => {
        if (lockRef.current) return;
        commitDiscrete(
          () => [
            { op: "set", path: ["searchLog"], value: [] },
            { op: "set", path: ["fetchLog"], value: [] },
          ],
          "已保存设置。",
        ).finally(() => {
          if (alive.current) {
            setModel((m) => (m.searchLogConfirmClear ? { ...m, searchLogConfirmClear: false } : m));
          }
        });
      };
      const closeSearchLogConfirm = () => {
        if (lockRef.current) return;
        setModel((m) => (m.searchLogConfirmClear ? { ...m, searchLogConfirmClear: false } : m));
      };
      const trapModalTabKey = (ev) => {
        if (ev.key !== "Tab" || !ev.currentTarget?.querySelectorAll) return;
        const items = [...ev.currentTarget.querySelectorAll("button, input, select, textarea, [tabindex]:not([tabindex='-1'])")].filter((n) => !n.disabled);
        if (items.length) {
          const first = items[0], last = items[items.length - 1], active = ev.currentTarget.ownerDocument?.activeElement;
          if (ev.shiftKey && active === first) { ev.preventDefault(); last.focus(); }
          else if (!ev.shiftKey && active === last) { ev.preventDefault(); first.focus(); }
        }
      };
      const onSearchLogConfirmKeyDown = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault?.(); ev.stopPropagation?.(); closeSearchLogConfirm(); return; }
        trapModalTabKey(ev);
      };
      // #231（Refs #231，SRH-005 ⑧b）：搜索记录视图返回设置视图（同步清理详情 ID；Esc 不触发返回）。
      const backToSettings = () => {
        setModel((m) => (m.searchLogListOpen || m.searchLogDetailId !== null ? { ...m, searchLogListOpen: false, searchLogDetailId: null } : m));
      };
      // #231（Refs #231，SRH-005 目检三驳）：详情浮层关闭——纯局部态复位 searchLogDetailId=null，
      // 三条关闭路（× 钮/遮罩点击/Esc）共用此句柄，零 describe/mutate/timer。
      const closeSearchLogDetail = () => {
        setModel((m) => (m.searchLogDetailId === null ? m : { ...m, searchLogDetailId: null }));
      };
      const onSearchLogDetailKeyDown = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault?.(); ev.stopPropagation?.(); closeSearchLogDetail(); return; }
        trapModalTabKey(ev);
      };
      // PX-012（Refs #88）+ #120 二轮（#175 条目3 清洁）：编辑器钉死双态开关变更（草稿字段；
      // 提交经条目级保存落盘）。原「三态」字样随 #120 三态控件退役（见文件头 :71 注）。
      const updateEditorPin = (id, value) => {
        if (lockRef.current) return;
        const entry = model.draft.entries.find((e) => e.id === id);
        setModel((m) => ({ ...m, editorError: null, draft: { ...m.draft, entries: m.draft.entries.map((e) => (e.id === id ? { ...e, proxyPin: value } : e)) } }));
        // #88 第三批②（Refs #88）：钉死变更同步进 SET-008 缓存（成功提交/显式取消时随条目记录清除）。
        if (entry) syncEntryCache(model, id, { ...entry, proxyPin: value }, (model.keys && model.keys[id]) ?? "");
      };
      const hasOwnProxyValue = (p) => (typeof p === "string" ? p.trim() !== "" : Boolean(p && typeof p === "object"));
      // #142：isPacProxyForm 退役——PAC 与其他路由形态同域，编辑器/写闸零形态特判（原 #120 验收4
      // 「PAC 自治零 proxyPin」判据随用户复验裁决废止）。

      // 卡片启用开关：onChange 即离散提交（仅自身 enabled 键；未提交的新条目无持久化变更）。
      // 五轮修复（codex 复审 P2·继承条目的离散动作不落盘）：以有效持久列表起算——继承条目（base 层、
      // user 层无同 id 行）的开关同样落盘：把有效列表（含变更行）整单具化进 user 层（数组整段遮蔽语义
      // 下，只写单字段会丢全部继承兄弟行）。user 层世界有效列表==user 层，toOps 仍产出单字段 op（载荷不变）。
      const enabledToggleChange = (entryId, ev) => {
        const target = Boolean(ev.target && ev.target.checked);
        if (lockRef.current) return;
        setModel((m) => ({ ...m, sectionError: null, savedNotice: null, draft: { ...m.draft, entries: m.draft.entries.map((e) => (e.id === entryId ? { ...e, enabled: target } : e)) } }));
        commitDiscrete((m) => {
          const list = effectiveEntriesOf(m);
          const idx = list.findIndex((e) => isPlainObject(e) && sameEntryId(e.id, entryId)); // #55：entryId 为草稿（trim）形态，持久行可能带首尾空白
          if (idx < 0) return []; // 未提交新条目无持久化变更
          if ((list[idx].enabled !== false) === target) return []; // 意图未变化：无需写（对照有效值）
          const cleanList = list.map((e) => persistCleanRow(isPlainObject(e) && sameEntryId(e.id, entryId) ? { ...e, enabled: target } : e));
          return toOps({ entries: cleanList }, { entries: userEntriesOf(m) });
        }, null); // v3 用户反馈（V3-3）：开关免提示——开关状态呈现即反馈（落盘语义不变）
      };

      // 移除确认：清草稿（含 SET-008 缓存记录：条目已不存在，其草稿作废）+ 落盘 unset（仅该条目键）。
      // 五轮修复（codex 复审 P2）：继承条目的移除同样落盘——user 层行按原路径单行 unset（载荷不变）；
      // 继承行（base 层）则把移除后的有效列表整单具化进 user 层（遮蔽 base，该行从有效视图消失）；
      // 旧版对继承行 idx===-1 静默零 ops（页内删卡后读回条目复活=数据不一致）。
      // 六轮修复（codex P2）：当 base 仅剩单条且 user.entries 缺失时，不能把缺失传成 { entries: [] } 给 toOps，
      // 否则 toOps({ entries: [] }, { entries: [] }) 产出零 ops；须以实际 user 层（缺失传 {}）起算，显式写入
      // user.entries = []（{ op: "set", path: ["entries"], value: [] }）遮蔽 base。
      const confirmRemoveClick = (entryId) => {
        if (lockRef.current) return;
        draftCache.delete(entryId);
        setModel((m) => ({
          ...m,
          confirmId: null,
          editingId: m.editingId === entryId ? null : m.editingId,
          editorHelpOpen: m.editingId === entryId ? false : m.editorHelpOpen, // #139：被移除条目即在编→编辑器关闭，展开态同清；他条目移除不动在编态
          minBudgetHelpOpen: m.editingId === entryId ? false : m.minBudgetHelpOpen,
          useForFetchHelpOpen: m.editingId === entryId ? false : m.useForFetchHelpOpen, // #248 同款镜像
          savedNotice: null,
          sectionError: null,
          draft: { ...m.draft, entries: m.draft.entries.filter((e) => e.id !== entryId) },
        }));
        commitDiscrete((m) => {
          const user = userEntriesOf(m);
          const uIdx = user.findIndex((e) => isPlainObject(e) && sameEntryId(e.id, entryId)); // #55：持久行 id 可能带首尾空白
          // #88 第三批④（Refs #88）：清理闭集不再在 builder 内按删除前下标生成（数组位移后清错行/宿主拒删风险）——
          // 只产出结构 unset；余条目的清理由 finalizeOps 对删除后的最终候选层统一生成。
          if (uIdx >= 0) return [{ op: "unset", path: ["entries", String(uIdx)] }];
          const list = effectiveEntriesOf(m);
          const idx = list.findIndex((e) => isPlainObject(e) && sameEntryId(e.id, entryId)); // #55
          if (idx < 0) return [];
          const hasUserEntries = isPlainObject(m && m.user) && Array.isArray(m.user.entries);
          const remaining = list.filter((e) => !(isPlainObject(e) && sameEntryId(e.id, entryId))).map(persistCleanRow);
          return toOps({ entries: remaining }, hasUserEntries ? { entries: user } : {});
        }, "已保存设置。", (snap) => {
          const restored = draftFrom({ entries: effectiveEntriesOf(snap) }).entries;
          setModel((m) => ({
            ...m,
            draft: {
              ...m.draft,
              entries: [
                ...restored.map((r) => m.draft.entries.find((d) => sameEntryId(d.id, r.id)) || r),
                ...m.draft.entries.filter((d) => !restored.some((r) => sameEntryId(r.id, d.id))),
              ],
            },
          }));
        });
      };

      // 拖拽/键盘重排：草稿先行（视觉即时），随后以持久化快照的相对顺序落盘（D-1 整条编码，仅 entries 键）。
      // 五轮修复（codex 复审 P2）：以有效持久列表起算——纯继承世界（user 层无 entries）的重排同样落盘：
      // 把重排后的有效列表整单具化进 user 层；旧版 user 层空列表 → 目标 id 全被过滤 → 静默零 ops。
      // user 层世界有效列表==user 层，载荷与旧版逐字节一致。
      const commitReorder = (orderIds) => {
        const ids = orderIds || model.draft.entries.map((e) => e.id);
        commitDiscrete((m) => {
          const user = userEntriesOf(m);
          const list = effectiveEntriesOf(m);
          const cleanList = list.map(persistCleanRow);
          // 先跑读闸等价校验（捕捉重复 id / null 字段 / 非对象项、#86 损坏池形态），防止在非法配置上静默吞错返回 []。
          normalizeConfig({ entries: cleanList });
          const present = new Set(cleanList.map((e) => normEntryId(e.id))); // #55：持久行 id 可能带首尾空白，草稿 id 为 trim 形态
          const targetIds = ids.filter((id) => present.has(normEntryId(id)));
          if (targetIds.length !== cleanList.length) return []; // 草稿含未提交新条目（不在有效列表）：持久化顺序不受影响
          if (targetIds.every((id, i) => sameEntryId(id, cleanList[i].id))) return [];
          const byId = new Map(cleanList.map((e) => [normEntryId(e.id), e]));
          return toOps({ entries: targetIds.map((id) => byId.get(normEntryId(id))) }, { entries: user });
        }, "已保存设置。");
      };
      const moveEntry = (id, delta) => {
        if (lockRef.current) return;
        const list = [...model.draft.entries];
        const from = list.findIndex((e) => e.id === id);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= list.length) return;
        [list[from], list[to]] = [list[to], list[from]];
        // 三轮修复（B-012）：记录回焦意图——重排渲染挪位 DOM 会 blur 原聚焦把手，
        // 渲染提交后 effect 按被移动条目 id 回焦（键盘焦点跟随条目，连续按键可持续排序）。
        setModel((m) => ({ ...m, draft: { ...m.draft, entries: list }, pendingHandleFocus: id }));
        commitReorder(list.map((e) => e.id));
      };
      // V5-2：点「添加搜索工具」即原位开新增表单——不再经 picker 选厂商独立步骤（该步骤废止）。
      // 复用既有幽灵条目链：草稿末尾追加幽灵（不入列表，V3-1）、编辑表单内下拉选厂商、
      // SET-006 条目级提交（提交成功才持久化）、SET-008 草稿缓存。默认厂商 = CATALOG_UI 顺序第一种。
      const addEntry = (trigger) => {
        if (lockRef.current) return;
        // V5-5：存在未保存的新增（幽灵）草稿时，重开新增入口必须恢复同一待保存草稿——
        // editingId 切回幽灵 id（id 不变，名称/厂商类型/credentialRef 随草稿行回填，key 明文
        // 缓冲在 model.keys，厂商下拉选中值 = 切走前厂商），不新分配 id、不重置字段；
        // SET-008 create 缓存记录不动（重挂复原路径不受影响）。判定面 = 内存草稿列表中
        // 未持久行（与 editorIsCreate / V5-3 互斥 / 卡片幽灵过滤同一幽灵判定）。
        const pending = model.draft.entries.find((e) => !entryIsPersisted(model, e));
        if (pending) {
          restoreFocus.current = trigger ?? null;
          setModel((m) => ({ ...m, editingId: pending.id, editorError: null, editorHelpOpen: false, minBudgetHelpOpen: false, useForFetchHelpOpen: false }));
          return;
        }
        const [type, label] = CATALOG_UI[0];
        const id = `search_chain_${Date.now().toString(36)}_${++entryIdSeq}`;
        // 触发节点（添加按钮）在表单期间不渲染（V5-3 互斥）——回焦改由 addButtonRef 承接（见 cancelEditor）。
        restoreFocus.current = trigger ?? null;
        setModel((m) => ({
          ...m,
          editingId: id,
          editorError: null,
          editorHelpOpen: false, // #139：新建=在编条目变化，展开态重置初态
          minBudgetHelpOpen: false,
          useForFetchHelpOpen: false,
          draft: { ...m.draft, entries: [...m.draft.entries, { id, type, name: label, enabled: true, credentialRef: "" }] },
        }));
        // SET-008：新建草稿入缓存（稳定临时 id 为键；未提交即卸载，重挂须能复原）。
        // 二轮修复：baseRevision 取权威快照（读回在途时闭包 model.revision 陈旧 → 重挂校验假版本冲突）。
        draftCache.set(id, { mode: "create", type, fields: { name: label, credentialRef: "" }, key: "", baseRevision: typeof latestRef.current.revision === "number" ? latestRef.current.revision : undefined });
      };

      // V5-2：新增表单内切换厂商——字段集与凭据规则与编辑表单完全一致（keyed = credentialRef + key；bing 皆无）。
      // 草稿字段迁移规则（规格 V5-2 设计决定）：名称仍等于旧厂商默认名（用户未修改）→ 跟随新厂商默认名；
      // 用户已修改的名称原样保留；credentialRef 与 key 明文缓冲原样保留（免 key 厂商下隐藏、切回恢复）；
      // SET-008 缓存记录 type 同步更新（重挂复原按切换后的厂商重建幽灵）。
      const changeAddType = (id, type) => {
        if (lockRef.current) return;
        const row = CATALOG_UI.find((x) => x[0] === type);
        if (!row) return; // 未知厂商值：忽略（受控 select 不会产生，防外部异常事件）
        const entry = model.draft.entries.find((e) => e.id === id);
        if (!entry || entryIsPersisted(model, entry)) return; // 仅新增（幽灵）表单提供厂商切换
        const newLabel = row[1];
        const oldRow = CATALOG_UI.find((x) => x[0] === entry.type);
        const oldLabel = oldRow ? oldRow[1] : entry.type;
        const name = entry.name === oldLabel ? newLabel : entry.name;
        // #86 POOL-009：厂商切换时槽位缓冲同保（缓存记录 key 面取首非空槽位值，legacy 兼容）。
        const curSlots = Array.isArray(model.poolKeys[id]) && model.poolKeys[id].length > 0 ? model.poolKeys[id] : [];
        const keyVal = curSlots.map((s) => (s && typeof s.value === "string" ? s.value : "")).find((v) => v.trim() !== "") ?? (typeof model.keys[id] === "string" ? model.keys[id] : "");
        setModel((m) => ({
          ...m,
          editorError: null,
          draft: { ...m.draft, entries: m.draft.entries.map((e) => (e.id === id ? { ...e, type, name } : e)) },
        }));
        // #88 二次整改 P1-② + #86 POOL-009（§7 合同④，Refs #88 #86）：字段集重建走 syncEntryCache 同一口径
        // （name+credentialRef+credentialRefs+proxyPin，整替 rec.fields 不得丢 pin）；厂商切换不清槽位缓冲
        // （与 keys 同生命周期）——槽位数组入参，两能力字段互不吞。
        syncEntryCache(model, id, { ...entry, type, name }, keyVal, model.poolKeys[id]);
      };

      // 二轮修复：同时查权威快照——创建提交成功但读回未落定时闭包 user 缺该条目，误判 create 会使重挂校验误报版本冲突。
      // 五轮修复（codex 复审 P1/P2 同根）：继承条目（base 层已持久）同样判为已持久——驱动编辑器编辑/新建
      // 语义、取消时恢复持久值（而非当作新条目删行）、SET-008 缓存记录 mode（edit 而非 create）。
      const entryIsPersisted = (m, entry) => effectiveEntriesOf(m).some((e) => isPlainObject(e) && sameEntryId(e.id, entry.id))
        || (latestRef.current && effectiveEntriesOf(latestRef.current).some((e) => isPlainObject(e) && sameEntryId(e.id, entry.id))); // #55：持久行 id 可能带首尾空白

      // 编辑器提交的候选条目列表：按稳定条目 id 合并该条目全部托管字段，
      // 其余条目取持久化快照值；载荷不含其他条目/全局字段草稿（SET-006）。
      // 五轮修复（codex 复审 P1·继承列表遮蔽——必拦）：候选从有效持久列表（继承合并视图，保序保兄弟）
      // 起算——编辑继承条目原位只改该行；新建追加有效列表末尾。旧版只以 user 层起算：继承条目不可见
      // → 编辑继承条目被误走「新建追加」分支、落盘只含该条 → user 层遮蔽整个继承数组（改名 → 只剩它；
      // 新建 → 继承兄弟行全没）。toOps 底仍为 user 层：对空 user 层逐行整条 set = 有效列表整单具化。
      // V5-7（Issue #58）：proxyIntent（见 proxyIntentOf）——null=未触碰（proxy 原样保留）；
      // {proxy}=覆盖写入；{removeProxy}=删除该字段。与 editorCredInputs 凭据逻辑正交（keyless 条目同样适用）。
      // CFG-W-003：对返回条目统一剥离 SECRET_FIELD，由 toOps 对未移动条目自动产出字段级 unset 清理残留明文。
      // #86 POOL-002③/POOL-009：credForm（见 credFormOf）= null | {kind:"single",ref} | {kind:"pool",refs}。
      // 形态互斥落盘：single → 只写 credentialRef（目标行 credentialRefs 键删除，同一提交 toOps 产出 unset）；
      // pool → 只写 credentialRefs（credentialRef 键删除 = 惰性迁移旧键移除，POOL-002③）；null → 两键皆删。
      const candidateEntriesFor = (m, entry, credForm, proxyIntent) => {
        const list = effectiveEntriesOf(m);
        const matched = list.find((e) => isPlainObject(e) && sameEntryId(e.id, entry.id)); // #55：持久行 id 可能带首尾空白
        // #55：命中持久行时 patch.id 取原持久行 raw id——trim 后草稿 id 不得改写原持久 id（写回最小字段级 diff）。
        const patch = { id: matched ? matched.id : entry.id, type: entry.type, name: entry.name, enabled: entry.enabled };
        if (credForm && credForm.kind === "single" && typeof credForm.ref === "string" && credForm.ref !== "") patch.credentialRef = credForm.ref;
        if (credForm && credForm.kind === "pool" && Array.isArray(credForm.refs) && credForm.refs.length > 0) patch.credentialRefs = credForm.refs.slice();
        if (proxyIntent && proxyIntent.proxy !== undefined) patch.proxy = proxyIntent.proxy;
        // #120 PX-006/PX-012 双态落盘（三态显式 inherit 键废止）+ #142 修订注②：开=inherit=默认值不落盘
        // ——存量显式值拨回开时显式退钉（键 unset）；关=directOnly 落盘（自有代理两种形态——固定 proxy 与
        // PAC——同域合法）；proxyOnly 存量读兼容原样保留（新写停用）。#142 推翻「PAC 保存恒零 proxyPin
        // 产出」：PAC 条目与其余形态同写域（directOnly 合法写、拨回开显式 unset）。
        const patchRetryDraft = entry.proxyPin ?? PROXY_PINS.INHERIT;
        if (patchRetryDraft !== PROXY_PINS.INHERIT) patch.proxyPin = entry.proxyPin;
        const patchUnpin = patchRetryDraft === PROXY_PINS.INHERIT;
        // #197（Refs #195/#197）：minBudgetMs 三态（同 proxyIntent/proxyPin 纪律）——草稿未触碰
        // （undefined/缺省）=持久行原样保留；触碰清空（空串）=显式删键（禁用，默认值不落盘）；
        // 纯数字串=数值化；其余非空形态原样进候选，由 validate（写闸镜像）拦下并呈现字段族错误。
        const mbDraft = entry.minBudgetMs;
        let mbRemove = false;
        if (typeof mbDraft === "string" && mbDraft.trim() === "") mbRemove = true;
        else if (typeof mbDraft === "string" && /^\d+$/.test(mbDraft.trim())) patch.minBudgetMs = Number(mbDraft.trim());
        else if (mbDraft !== undefined && mbDraft !== null) patch.minBudgetMs = mbDraft;
        // #248（Refs #221，SET-002 修订注③）：useForFetch 三态（proxyPin/minBudgetMs 缺省不实体化同款
        // 纪律）——草稿未触碰（缺键）=持久行原样保留；true=物化落键（仅 true 实体化，CFG-W-003 物化
        // 判据）；false=键省略（两闸归一化显式 false 与省略同构，拨关=显式退键）；脏值（非布尔）原样
        // 进候选，由 validate（写闸镜像）拦下并呈现 fieldFamily="useForFetch" 字段族错误。
        const ufcDraft = entry.useForFetch;
        let ufcRemove = false;
        if (ufcDraft === true) patch.useForFetch = true;
        else if (ufcDraft === false) ufcRemove = true;
        else if (ufcDraft !== undefined) patch.useForFetch = ufcDraft;
        const dropCredentialKeys = (out) => {
          const keepRef = !!(credForm && credForm.kind === "single" && out.credentialRef);
          const keepPool = !!(credForm && credForm.kind === "pool" && out.credentialRefs);
          if (!keepRef) delete out.credentialRef;
          if (!keepPool) delete out.credentialRefs;
        };
        if (matched) {
          return list.map((e) => {
            if (!isPlainObject(e) || !sameEntryId(e.id, entry.id)) return stripSecrets(e);
            const out = stripSecrets({ ...e, ...patch });
            dropCredentialKeys(out);
            if (proxyIntent && proxyIntent.removeProxy) delete out.proxy; // 触碰并清空 = 删除字段（未触碰不动）
            if (patchUnpin) delete out.proxyPin; // 拨回开=退钉：显式移除存量键（默认值不落盘）
            if (mbRemove) delete out.minBudgetMs; // #197：触碰并清空=移除预算下限键（未触碰不动）
            if (ufcRemove) delete out.useForFetch; // #248：拨关=省略键（显式 false 与缺省同构，盘上键退位；未触碰不动）
            return out;
          });
        }
        const created = stripSecrets({ ...patch });
        dropCredentialKeys(created);
        return [...list.map((e) => stripSecrets(e)), created];
      };

      // 条目级提交（新建=创建 / 编辑=更新）：先凭据后配置；成功=该条目整体生效并关闭编辑器；
      // 失败=编辑器原地保留（字段与 key 缓冲不丢）+ 动作行上方 role=alert 错误。
      // 二轮修复（单写者 + 绑定守卫）：提交在 commitChain 队列内执行——先 await 在途读回落进 latestRef，
      // 再自权威快照 snap 起算：candidate = candidateEntriesFor(snap, entry, credRef)、expectedRevision = snap.revision；
      // 且必须通过 singleEntryDiff({entries: 有效持久列表}, candidate, boundId)——候选与最新持久列表（继承合并
      // 视图，五轮修复起算有效列表：守卫意图「他行零改动」对继承底板同样成立）若不在绑定条目一行上
      // 存在漂移（stale 快照竞态）则拒发（B-007/009：旧代码以陈旧 user 列表为底，toOps 把他条目当「我的差异」LWW 覆盖）。
      // 免 key 厂商（如 bing）隐藏凭据字段但仍保留 V5-2 缓存值以便切回 keyed 厂商时回填；
      // 校验与提交路径须按当前厂商决定是否采信缓存的 credentialRef 与明文 key。
      const submitEditor = () => {
        const entry = model.draft.entries.find((e) => e.id === model.editingId);
        if (!entry || lockRef.current) return;
        if (model.phase !== "ready" || typeof model.revision !== "number") return;
        const boundId = entry.id; // 编辑器绑定：本次提交只允许触及该 id 一行
        // #86 POOL-009：槽位值（只写缓冲）与触碰标记——渲染门（editorBlock）与本提交共用同一判据面。
        const slotVals = Array.isArray(model.poolKeys[boundId]) && model.poolKeys[boundId].length > 0
          ? model.poolKeys[boundId]
          : (typeof model.keys[boundId] === "string" && model.keys[boundId] !== "" ? [model.keys[boundId]] : []);
        // sol P1：触碰判定只认显式标志 credTouched（输入/增槽/删槽/SET-008 复原置位），
        // 不从明文是否非空反推——删槽后全空仍须按「已触碰」重放删除意图。
        const keyTouched = Boolean(model.credTouched?.[boundId]);
        // V5-7（Issue #58）：代理三态意图（未触碰=原样保留/清空=删除/非空=写入）；非法形态由下方
        // validate（normalizeProxy 权威）拦截，错误文案经 catch 落到既有保存错误面。
        const proxyIntent = proxyIntentOf(boundId);
        // 四轮修复（B-007/009/019 污染源）：名称门（与实时 editorBlock 同判据；真实 DOM 中禁用钮不可点，
        // 此守卫兜底测试侧直接触发）：空名/纯空白名 → 零出站、编辑器不关、输入不丢（SET-004 失败保留面），
        // 错误于动作行上方 role=alert 呈现（SPC-023/SPC-030）。新建与编辑同一路径同判据。
        const nameProblem = entryNameGate(entry.name);
        if (nameProblem) {
          setModel((m) => ({ ...m, editorError: { text: nameProblem, issues: [] } }));
          return;
        }
        // 代码级阻断（与实时 editorBlock 同判据；真实 DOM 中禁用钮不可点，此守卫兜底测试侧直接触发）：
        // 超语法 ref 且 key 区未触碰（ref 输入生效）→ 零出站（R-1 / P2-3 留空变体）。
        // 免 key 类型不渲染 ref 输入 → 缓存 ref 不阻塞（v5 切厂商面，与 v0.2.0 同语义）。
        const refInput = KEYED_TYPES.includes(entry.type) ? (entry.credentialRef ?? "").trim() : "";
        if (!keyTouched && refInput && !POSIX_REF.test(refInput)) {
          setModel((m) => ({ ...m, editorError: { text: "凭据引用格式无效：仅允许以字母或下划线开头，后续使用字母、数字或下划线。", issues: [] } }));
          return;
        }
        setModel((m) => ({ ...m, editorBusy: true, editorError: null, savedNotice: null, sectionError: null }));
        enqueueCommit(async () => {
          try {
            if (!alive.current) return;
            await drainReads(); // 写前等待在途读回落进 latestRef（单写者串行）
            if (!alive.current) return;
            const snap = latestRef.current;
            if (!snap || typeof snap.revision !== "number") throw new Error("千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试");
            // #86 POOL-009/lead P0⑤：终态裁决与写闸预检先于任何 credentials/set——
            // 每个新 key 生成全新受控唯一 ref（绝不复用/覆盖在效引用，P0④）；同值槽位共享同一新 ref
            // （POOL-009⑤ 去重 → 重复 ref 由下方 validate 终态预检拒，零凭据写入、零 mutate）。
            const persistedEntry = effectiveEntriesOf(snap).find((e) => isPlainObject(e) && sameEntryId(e.id, boundId)) ?? null;
            const newRefs = new Map(); // 新值 → 受控唯一 ref
            const credForm = credFormOf(entry, persistedEntry, slotVals, keyTouched, (v) => {
              let r = newRefs.get(v);
              if (!r) { r = credentialRefFor(boundId); newRefs.set(v, r); }
              return r;
            });
            // CFG-W-004：先于 credentials/set 执行写闸预检与绑定守卫，避免配置校验失败时留下孤儿凭据写入。
            // #86 分叉规则：池字段族违规 validate 直接抛错（本 try 的 catch 面呈现，零凭据写入）；
            // legacy 违规返回 { ok:false } 走既有文案分支。
            const preCandidate = candidateEntriesFor(snap, entry, credForm, proxyIntent);
            const baseObj = isPlainObject(snap.base) ? snap.base : {};
            const userObj = isPlainObject(snap.user) ? snap.user : {};
            // CFG-W-004 + #86 分叉规则（§7 合同③包装点③，Refs #88 #86）：先于 credentials/set 执行写闸预检与绑定守卫。
            // 抛错形态（新契约字段族）由外层 catch 转编辑器错误呈现（零凭据写入）；legacy 违规返回形 → 显式 throw 同面。
            // PX-001（Refs #88）：user 层既有全局代理明文不令预检误抛（清零由清理 ops 承载，与 CFG-W-003 同规则）。
            const preCheck = validate(scrubGlobalProxyPlaintext({ ...baseObj, ...{ ...userObj, entries: preCandidate } }));
            if (preCheck && preCheck.ok === false) throw new Error(`校验未通过：${preCheck.issues.map((i) => i.message).join("；")}`);
            if (!singleEntryDiff({ entries: effectiveEntriesOf(snap) }, preCandidate, boundId)) {
              throw new Error("提交目标与编辑器绑定条目不一致（持久快照漂移），本次写入已拒绝；请重新保存");
            }
            // #88 首批 P0 + 二次整改 P1-④（§7 合同④，Refs #88 #86）：统一 ops builder——终层清理闭集
            // （统一闭集两族）+ 实际终态预检（finalizeOps 内部 validate try/catch）。终态裁决先于任何
            // credentials/set：新形态 ref 已在 preCandidate（credFormOf 生成），ops 应用后终态即凭据写后终态——
            // 失败路径零凭据写（不留孤儿 key）、零 mutate。
            const candidate = preCandidate;
            const baseOps = toOps({ entries: candidate }, { entries: userEntriesOf(snap) });
            const preFin = baseOps.length > 0 ? finalizeOps(snap, baseOps) : null;
            if (preFin && !preFin.check.ok) throw new Error(`校验未通过：${preFin.check.issues.map((i) => i.message).join("；")}`);
            // #86 POOL-009：终态校验通过后才写凭据；全部新 ref set 成功才允许 mutate（任一拒绝 → 抛错，
            // 旧池值/旧路由在磁盘上零变化——失败面断言锚点；新 ref 未入效 = 无孤儿在用引用）。
            for (const [value, ref] of newRefs) {
              const credResponse = await credentialRpc("set", { ref, value });
              const credResult = unwrap(credResponse);
              if (!credResult.ok) throw new Error(credResult.message || "凭据服务拒绝写入");
            }
            const ops = preFin ? preFin.ops : [];
            if (ops.length > 0) {
              const result = await mutateWithConflictReplay(ops, snap.revision);
              if (!result.ok) throw new Error(result.message || "宿主拒绝该请求");
              try { latestRef.current = { ...snap, user: applyOpsToLayer(snap.user, ops) }; } catch { /* 失败由读回纠正 */ }
            }
            const name = (entry.name || "").trim() || entry.type;
            draftCache.delete(boundId); // SET-008：成功提交 → 清该条目草稿记录
            selfCommitPending = true; // SET-008：存活的其他草稿记录 baseRevision 自对齐
            setModel((m) => {
              const keys = { ...m.keys };
              delete keys[boundId];
              const poolKeys = { ...m.poolKeys };
              delete poolKeys[boundId]; // #86：成功提交清槽位明文缓冲（重开只写不回显）
              const credTouched = { ...m.credTouched };
              delete credTouched[boundId];
              const proxyTexts = { ...m.proxyTexts };
              delete proxyTexts[boundId]; // V5-7：成功提交清代理明文缓冲（重开回到「未触碰 + 已配置态」）
              return { ...m, editorBusy: false, editingId: null, editorHelpOpen: false, minBudgetHelpOpen: false, useForFetchHelpOpen: false, keys, poolKeys, credTouched, proxyTexts, editorError: null, savedNotice: { text: `已保存 ${name}。` } };
            });
            await load(true); // 单写者：读回必须在队列内下一提交构建 ops 前落定
          } catch (err) {
            if (!alive.current) return;
            // #86（Refs #86）+ #175 条目2（Refs #175）：错误文案脱敏改过境组件级共用 safeMsg——
            // 旧面只遮 key/pool 缓冲明文，缺 URL-userinfo 剥离与条目代理明文覆盖（本次代理缓冲 +
            // 持久条目 proxy 原值）；共用边界全遮后仍走 http(s) URL token 归一 + fail-closed。
            // 失败不触碰任何已持久路由/池值。
            const message = safeMsg(String((err && err.message) || err || "保存失败"));
            setModel((m) => ({ ...m, editorBusy: false, editorError: { text: `保存失败：${message}`, issues: [] } }));
          }
        });
      };

      // SET-006/O-5：取消 ≡ 放弃——不写配置；清除该条目字段草稿与明文 key 缓冲；关闭编辑器；焦点回触发控件。
      // 取消仅在提交在途时禁用；只读/缺 revision/校验未过/前次报错均须可点。
      const cancelEditor = () => {
        if (model.editorBusy) return;
        const entry = model.draft.entries.find((e) => e.id === model.editingId);
        if (model.editingId) draftCache.delete(model.editingId); // SET-008：显式取消 → 清该条目草稿记录
        const trigger = restoreFocus.current;
        setModel((m) => {
          const keys = { ...m.keys };
          const poolKeys = { ...m.poolKeys };
          const credTouched = { ...m.credTouched };
          const proxyTexts = { ...m.proxyTexts };
          let entries = m.draft.entries;
          if (entry) {
            delete keys[entry.id];
            delete poolKeys[entry.id]; // #86：取消 ≡ 丢弃——槽位明文缓冲同清
            delete credTouched[entry.id];
            delete proxyTexts[entry.id]; // V5-7：取消 ≡ 丢弃——代理明文缓冲同清（与 key 缓冲同语义）
            if (entryIsPersisted(m, entry)) {
              // 五轮修复（codex 复审 P1/P2 配套）：持久值取有效行——继承条目的取消恢复到 base 值；
              // 旧版 entryIsPersisted 对继承条目误判新建（删行=页内丢失继承条目）且此处查不到持久行。
              const persisted = effectiveEntriesOf(m).find((e) => isPlainObject(e) && sameEntryId(e.id, entry.id)); // #55：持久行 id 可能带首尾空白
              entries = entries.map((e) => (e.id === entry.id
                ? {
                    ...e,
                    name: persisted ? (persisted.name ?? "") : e.name,
                    credentialRef: persisted && typeof persisted.credentialRef === "string" ? persisted.credentialRef : "",
                    // #88 二次整改 P1-①（Refs #88）：钉死态随取消恢复 persisted（持久行无该字段 = 默认 inherit）——
                    // 否则取消后的草稿 pin 会被稍后任何保存路径原样落盘（取消意图静默写穿）。
                    proxyPin: persisted ? (persisted.proxyPin ?? PROXY_PINS.INHERIT) : e.proxyPin,
                  }
                : e));
            } else {
              entries = entries.filter((e) => e.id !== entry.id); // 新条目：移出草稿即清草稿
            }
          }
          return { ...m, editingId: null, editorHelpOpen: false, minBudgetHelpOpen: false, useForFetchHelpOpen: false, keys, poolKeys, credTouched, proxyTexts, editorError: null, draft: { ...m.draft, entries } };
        });
        restoreFocus.current = null;
        if (trigger && typeof trigger.focus === "function") Promise.resolve().then(() => trigger.focus());
        // V5-2/V5-3：新增表单的触发控件（添加按钮）在表单期间不渲染、取消时已卸载，上述回焦为空操作——
        // 实际的添加按钮回焦由渲染提交后的 effect 承接（见 editorIsCreate 下方的 addFormWasOpen effect）。
      };
      // V5-1：同一条「编辑」再点 = 收起——开/收全程零写入；草稿字段与 SET-008 缓存记录保留
      // （收起 ≠ 丢弃；「丢弃」语义仍仅由取消 / Escape 承载）。重开同一编辑器时草稿字段随
      // model.draft 原样回到编辑器（与切换条目在编语义一致）。
      const openEditorFor = (entryId, trigger) => {
        if (lockRef.current) return;
        restoreFocus.current = trigger ?? null;
        // #139（Refs #139）：问号内联说明为编辑器局部草稿态——开/收/切条目一律重置收起（零写入语义零动）。
        if (model.editingId === entryId) {
          setModel((m) => ({ ...m, editingId: null, editorError: null, editorHelpOpen: false, minBudgetHelpOpen: false, useForFetchHelpOpen: false }));
          return;
        }
        setModel((m) => ({ ...m, editingId: entryId, editorError: null, editorHelpOpen: false, minBudgetHelpOpen: false, useForFetchHelpOpen: false }));
      };
      const onDialogKeyDown = (ev) => {
        if (ev.key === "Escape") {
          if (confirmRef.current || searchLogConfirmRef.current || searchLogDetailRef.current) return; // V4-2 / #231：顶层模态开启时 Escape 属顶层模态，编辑器不动
          ev.preventDefault?.();
          cancelEditor(); // O-5：Escape ≡ 点击取消（同清草稿、同焦点回退）
          return;
        }
        trapModalTabKey(ev);
      };
      // ─────────────── V4-2：删除确认模态（居中 alertdialog，替代旧内联确认） ───────────────
      // 关闭路径（×/取消/Escape）均只清 confirmId——零数据变更（SET-002 无写路径）；
      // 确认走既有 confirmRemoveClick（条目级 unset 单键提交 + SET-007「已保存设置。」，语义不变）。
      const closeConfirm = () => {
        setModel((m) => (m.confirmId ? { ...m, confirmId: null } : m));
      };
      const onConfirmKeyDown = (ev) => {
        if (ev.key === "Escape") { ev.preventDefault?.(); closeConfirm(); return; }
        trapModalTabKey(ev);
      };

      // #86 POOL-009：池条目（credentialRefs 非空）与单引用等效「已就绪」；卡片另以可见
      // 「N 把」标注池规模（仅池条目渲染该节点，legacy 卡片结构零变化）。
      const credPoolSize = (e) => (Array.isArray(e.credentialRefs) ? e.credentialRefs.filter((r) => typeof r === "string" && r !== "").length : 0);
      const entryStatusText = (e) => {
        if (!e.enabled) return "已关闭";
        if (KEYED_TYPES.includes(e.type) && !e.credentialRef && credPoolSize(e) === 0) return "缺少凭据引用";
        return "已就绪";
      };
      const entryStatusState = (e) => (!e.enabled ? "disabled" : KEYED_TYPES.includes(e.type) && !e.credentialRef && credPoolSize(e) === 0 ? "missing" : "ready");
      // #302 二改注③（Refs #302）：并行上限下拉 N＝启用且有凭据的条目数——与 prepareParallelPool
      // 池计数面同源（启用 ∩（免 key ∨ 凭据可读））：组件面判据函数 entryStatusState==="ready"
      // （卡面状态点同判据，#86 POOL-009 家族）复用零重写；条目取 effectiveEntriesOf（持久有效列表
      // ——池在搜索时点由快照构建，未保存的草稿编辑不进池计数）。null/非对象脏条目不入池计数
      // （prepareParallelPool entry?.enabled 守卫同款——CFG-W null 形态拦截矩阵 entries[null] 格随动）。
      const parallelPoolReadyCount = (proj) => effectiveEntriesOf(proj).filter((e) => isPlainObject(e) && entryStatusState(e) === "ready").length;
      /** #302 二改：parallelMaxSel 回显投影（选项集判据 .value——缺省「不封顶」=原「留空」缺省投影）。 */
      const parallelMaxSelOf = (proj) => parallelMaxOptionsOf(parallelPoolReadyCount(proj), effParallelNumOf(proj, "parallelMaxProviders")).value;
      const dragList = (node) => node?.closest?.(".sc-card-list") ?? null;
      const clearDragMarks = (node) => {
        const list = dragList(node);
        if (!list?.querySelectorAll) return;
        for (const el of list.querySelectorAll("[data-drop-target],[data-dragging]")) {
          el.removeAttribute("data-drop-target");
          el.removeAttribute("data-dragging");
        }
      };
      // 落点语义（指示线与实际插入共用）：指针在目标卡上半部 → before（插到目标之前），下半部 → after（插到目标之后）。
      const dropSide = (ev) => {
        const card = ev.currentTarget;
        if (!card?.getBoundingClientRect || typeof ev.clientY !== "number") return "after";
        const r = card.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2 ? "before" : "after";
      };
      const markDropTarget = (ev) => {
        const card = ev.currentTarget;
        if (!card?.getBoundingClientRect || !card.setAttribute) return;
        const pos = dropSide(ev);
        for (const el of dragList(card)?.querySelectorAll?.("[data-drop-target]") ?? []) if (el !== card) el.removeAttribute("data-drop-target");
        if (card.getAttribute("data-drop-target") !== pos) card.setAttribute("data-drop-target", pos);
      };
      // v3 用户反馈（V3-1 无占位行）：未提交新建条目（幽灵）只存在于编辑器——列表恒等于已持久条目
      // 视图（有效持久列表）。草稿仍保留幽灵行（编辑器取值/提交候选/SET-008 缓存链不改），渲染按
      // 持久 id 过滤：打开新建/后台读回/O-6 重开任何时机，页内列表都不出现占位行。
      const editorEntry = model.draft.entries.find((e) => e.id === model.editingId);
      // V5-7（Issue #58）：条目已持久 proxy 判定（草稿行经 draftFrom 承载 proxy）——驱动
      // data-configured 与「已配置」placeholder；判定只看存在性，绝不读取/渲染其值（只写不回显）。
      const entryHasProxy = editorEntry ? (editorEntry.proxy !== undefined && editorEntry.proxy !== null && editorEntry.proxy !== "") : false;
      const proxyCleared = Boolean(editorEntry && entryHasProxy && model.proxyTexts[editorEntry.id] === "");
      // 工单 11b（用户裁定纠正·远程 PAC 风险提示）：仅对当前输入缓冲中可判定的「非回环 PAC URL」
      // （pac:http(s)://<non-loopback>/…，scheme 为 http 或 https 均提示；回环限 localhost/127.0.0.1/::1）
      // 给出纯文本警示，不禁用不拦截。
      // 用户裁定语义：回环=用户本机自装工具属自担信任（不提示）；公网/域名式=提示脚本内容可被远程服务器随时更改，
      // TLS（https）仅保护传输层，不改变脚本内容可变风险。
      // 限制说明：只写不回显策略下，既配置态仅有存在性（data-configured + placeholder），无法在不破坏
      // 「绝不读取/渲染已存 proxy 值」的前提下判定既有配置的 scheme/host，故此处仅判定当前输入缓冲。
      const isRemotePacInput = (text) => {
        if (typeof text !== "string") return false;
        const s = text.trim();
        if (!s.startsWith("pac:")) return false;
        const rawUrl = s.slice(4).trim();
        if (!rawUrl) return false;
        let u;
        try {
          u = new URL(rawUrl);
        } catch {
          return false;
        }
        if (u.protocol !== "http:" && u.protocol !== "https:") return false;
        const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
        return host !== "localhost" && host !== "127.0.0.1" && host !== "::1";
      };
      const remotePacWarn = editorEntry && !proxyCleared && isRemotePacInput(model.proxyTexts[editorEntry.id])
        ? " 提示：该 PAC 来自远程地址，脚本内容可被其服务器随时更改；请仅配置您信任的来源。"
        : "";
      // V4-1：编辑器就地展开——编辑器树先于卡片节点构建；持久条目渲染进其归属卡片（cardNodes 内），
      // 新建（未持久）条目无外层卡片，编辑器继续置于新建块之后（不入列表，V3-1 判据不变）。
      // #55：持久行 id 可能带首尾空白，草稿 id 为 trim 形态——身份集合按 trim 后构建，
      // 带空白 id 的有效条目卡片不再被过滤隐藏（cardNodes/幽灵过滤的 .has(草稿id) 判据不变）。
      const persistedIdSet = new Set(effectiveEntriesOf(model).filter(isPlainObject).map((e) => normEntryId(e.id)));
      // SET-006：提交钮实时校验（在途/只读/缺 revision/校验失败 → 禁用）；新 ref 由受控生成、恒合法，校验用占位 ref 投影。
      const editorIsCreate = editorEntry ? !entryIsPersisted(model, editorEntry) : false;
      // V5-2/V5-3：新增表单关闭（取消/Escape/保存成功 → editingId 落空）且未改开其他编辑器
      // （editingId 非空 = 从新增表单切到编辑持久条目，走编辑按钮触发回焦，不抢焦）时，
      // 焦点回到重新挂载后的添加按钮。effect 在渲染提交后运行，按钮节点必已登记——
      // 触发时的按钮节点在表单期间不渲染（已卸载），微任务无法保证重挂载提交时点。
      const addFormWasOpen = React.useRef(false);
      React.useEffect(() => {
        if (addFormWasOpen.current && !editorIsCreate && model.editingId === null) {
          const btn = addButtonRef.current;
          if (btn && typeof btn.focus === "function") btn.focus();
        }
        addFormWasOpen.current = editorIsCreate;
      });
      const editorBlock = (() => {
        if (!editorEntry) return null;
        // 四轮修复（B-007/009/019 污染源）：名称门实时呈现——空名/纯空白名即时禁用提交钮并在动作行
        // 上方 role=alert 报错（SPC-023「新建=完整校验」/SPC-030），不必等提交才暴露。
        const nameProblem = entryNameGate(editorEntry.name);
        if (nameProblem) return { text: nameProblem, issues: [] };
        // #86 POOL-009：凭据门与提交共用 credFormOf 判据（渲染门新 ref 用占位符，零副作用）；
        // 同值槽位占位符去重后呈重复 ref → validate 池违规禁提交（POOL-009⑤ 实时面）。
        const rSlotVals = poolSlotsOf(editorEntry);
        // sol P1：与提交同判据——触碰只认显式标志，不从明文非空反推（删槽后全空仍禁不得按未触碰放行）。
        const rKeyTouched = Boolean(model.credTouched?.[editorEntry.id]);
        // 免 key 类型不渲染 ref 输入 → 缓存 ref 不阻塞（v5 切厂商面，与 v0.2.0 同语义）。
        const rRefInput = KEYED_TYPES.includes(editorEntry.type) ? (editorEntry.credentialRef ?? "").trim() : "";
        if (!rKeyTouched && rRefInput && !POSIX_REF.test(rRefInput)) {
          return { text: "凭据引用格式无效：仅允许以字母或下划线开头，后续使用字母、数字或下划线。", issues: [] };
        }
        // V5-7（Issue #58）：触碰后的代理值同样进实时校验门（与名称门/凭据门同判据）——
        // normalizeProxy 文案经 issues 原样呈现，非法值期间提交钮禁用（提交时兜底同判据）。
        const proxyIntent = proxyIntentOf(editorEntry.id);
        const rForm = credFormOf(editorEntry, effectiveEntriesOf(model).find((e) => isPlainObject(e) && sameEntryId(e.id, editorEntry.id)) ?? null, rSlotVals, rKeyTouched, (v, ord) => `SEARCH_CHAIN_CREDENTIAL_REF_${ord}`);
        // #86 分叉规则 + PX-012#4（§7 合同③包装点④，Refs #88 #86）：新契约字段族违规 validate 抛错
        // 渲染期不得外逃——就地转 issues 呈现；legacy 违规本就是返回形态。
        // PX-001（Refs #88）：user 层既有全局代理明文不令实时门误抛（与提交 preCheck 同判据；清零由清理 ops 承载）。
        let check;
        try {
          check = validate(scrubGlobalProxyPlaintext({ ...model.base, ...{ ...model.user, entries: candidateEntriesFor(model, editorEntry, rForm, proxyIntent) } }));
        } catch (e) {
          return { text: "无法提交：配置校验未通过", issues: [String((e && e.message) || "配置未通过校验")] };
        }
        if (check && check.ok === false) return { text: "无法提交：配置校验未通过", issues: check.issues.map((i) => i.message) };
        return null;
      })();
      const editorProblem = model.editorError || editorBlock;
      const editorSubmitDisabled = model.busy || model.editorBusy || model.phase !== "ready" || typeof model.revision !== "number" || !!editorBlock;
      // v3 用户反馈（V3-1 文案统一）：提交钮编辑/新建一律「取消|保存」，busy「保存中…」——
      // 废止「创建工具/创建中…」（任何编辑器动作标签中不得出现）。
      const submitLabel = model.editorBusy ? "保存中…" : "保存";
      // PX-012（Refs #88）：自有代理在场判定（输入中意图优先于草稿/持久值）→ 钉死控件禁用；钉死当前值（缺省 inherit）。
      const editorPinOwnProxy = editorEntry ? (() => {
        const intent = proxyIntentOf(editorEntry.id);
        if (intent && intent.proxy !== undefined) return hasOwnProxyValue(intent.proxy);
        if (intent && intent.removeProxy) return false;
        return hasOwnProxyValue(editorEntry.proxy);
      })() : false;
      const editorPinValue = editorEntry && typeof editorEntry.proxyPin === "string" && PROXY_PIN_VALUES.includes(editorEntry.proxyPin)
        ? editorEntry.proxyPin
        : PROXY_PINS.INHERIT;
      // #120 PX-012 + #142 修订注②：双态开关呈现——开=inherit 或 legacy proxyOnly（读兼容呈开）；
      // 关=directOnly。PAC 与其他路由形态同域可用（推翻一轮「PAC 禁用+自治注记」）。
      const editorRetryOn = editorPinValue !== PROXY_PINS.DIRECT_ONLY;
      // #248（Refs #221，SET-002 修订注③）：「用于获取网页」行渲染门——与写闸 normalizeEntry 判族
      // 同一单源判据（FETCH_CAPABLE_SUPPLIERS ∘ supplierOfToolType 镜像常量，无字面量复制）；
      // 开关呈现态=草稿显式 true（脏非布尔值呈关，写闸拦提交——#197 同款脏值纪律）。
      const editorFetchCapable = editorEntry ? FETCH_CAPABLE_SUPPLIERS.includes(supplierOfToolType(editorEntry.type)) : false;
      const editorUseForFetchOn = editorEntry ? editorEntry.useForFetch === true : false;
      // #139（Refs #139）：问号内联说明展开态（编辑器局部草稿态，见 model 注释）——button 与
      // disclosure 同源读取；ESC 不做（用户裁定），button 原生 Enter/Space 即键盘可达。
      const editorHelpOpen = model.editorHelpOpen === true;
      const editor = editorEntry ? React.createElement("div", {
        role: "dialog", "aria-modal": "true", "aria-labelledby": "sc-editor-title",
        "data-role": "editor", onKeyDown: onDialogKeyDown, className: "sc-dialog sc-editor",
      },
        React.createElement("h4", { id: "sc-editor-title", className: "sc-editor-title" }, `${editorIsCreate ? "新建" : "编辑"} ${editorEntry.name || editorEntry.type}`),
        // V5-2 / V5-6：厂商下拉框仅出现在新增表单（原 sc-picker 独立选厂商步骤废止）——选项文本为纯厂商名；
        // 下拉正下方 .sc-billing-hint 随所选厂商联动显示 CATALOG_UI[2] 计费提示原文（仅新建显示）。
        editorIsCreate ? React.createElement("label", { className: "sc-field" }, React.createElement("span", { className: "sc-field-label" }, "厂商"), React.createElement("select", {
          className: "sc-input sc-select-input", "data-entry-id": editorEntry.id, disabled: locked,
          value: editorEntry.type, onChange: (ev) => changeAddType(editorEntry.id, ev.target.value),
        }, ...CATALOG_UI.map(([type, label]) => React.createElement("option", { key: type, value: type }, label)))) : null,
        editorIsCreate ? React.createElement("p", {
          className: "sc-billing-hint", "data-role": "billing-hint",
        }, CATALOG_UI.find(([type]) => type === editorEntry.type)?.[2] ?? "") : null,
        React.createElement("label", { className: "sc-field" }, React.createElement("span", { className: "sc-field-label" }, "名称"), React.createElement("input", {
          className: "sc-input", type: "text", "data-role": "field", "data-field": "name", "data-entry-id": editorEntry.id, disabled: locked,
          value: editorEntry.name ?? "", onChange: (ev) => updateEditorField(editorEntry.id, "name", ev.target.value), autoFocus: true,
        })),
        KEYED_TYPES.includes(editorEntry.type) ? React.createElement("label", { className: "sc-field" }, React.createElement("span", { className: "sc-field-label" }, "凭据引用"), React.createElement("input", {
          className: "sc-input", type: "text", "data-role": "field", "data-field": "credentialRef", "data-entry-id": editorEntry.id, disabled: locked,
          value: editorEntry.credentialRef ?? "", placeholder: "例如 TAVILY_API_KEY",
          onChange: (ev) => updateEditorField(editorEntry.id, "credentialRef", ev.target.value),
        })) : null,
        // #86 POOL-009/POOL-010：keyed 类型 = 槽位组（每槽一个 data-field="key" 只写输入 + 槽位移除钮）
        // + 「新增一把 key」（data-role="key-add"，8 槽上限同判据禁用）；免 key 类型零 key 节点。
        // 槽位值只写不回显（CFG-002 同政策）：重开/渲染值恒来自只写缓冲，存量引用名不进任何槽位 value。
        KEYED_TYPES.includes(editorEntry.type) ? (() => {
          const slots = poolSlotsOf(editorEntry);
          return React.createElement("div", { className: "sc-key-slots" },
            slots.map((s, i) => {
              // sol P0/P2：逐槽状态——已存槽（带引用身份 keptRef）显示「已保存（只写）」状态标
              // 且 placeholder 提示留空保留；新槽（无身份）placeholder 提示留空丢弃。值恒只写不回显。
              const sv = isPlainObject(s) ? (typeof s.value === "string" ? s.value : "") : (typeof s === "string" ? s : "");
              const kept = !!(isPlainObject(s) && typeof s.keptRef === "string" && s.keptRef !== "");
              return React.createElement("label", { className: "sc-field", key: `key-slot-${i}` },
                React.createElement("span", { className: "sc-field-label" }, i === 0 ? "API key（仅写入，不会回显）" : `key ${i + 1}（仅写入，不会回显）`),
                React.createElement("div", { className: "sc-key-slot-row" },
                  React.createElement("input", {
                    className: "sc-input", type: "password", autoComplete: "new-password",
                    "data-role": "field", "data-field": "key", "data-slot": String(i), "data-entry-id": editorEntry.id, disabled: locked,
                    value: sv,
                    placeholder: kept ? "已有槽：留空保留" : "新槽：留空丢弃",
                    onChange: (ev) => updatePoolKey(editorEntry.id, i, ev.target.value),
                  }),
                  kept ? React.createElement("span", {
                    className: "sc-key-slot-status", "data-role": "key-slot-status", "data-state": "saved",
                    "data-entry-id": editorEntry.id, "data-slot": String(i),
                  }, "已保存（只写）") : null,
                  slots.length > 1 ? React.createElement("button", {
                    className: "sc-button sc-button-secondary", type: "button",
                    "data-role": "key-remove", "data-entry-id": editorEntry.id, "data-slot": String(i),
                    disabled: locked || model.busy || model.editorBusy,
                    onClick: () => removePoolSlot(editorEntry.id, i),
                  }, "移除") : null,
                ),
              );
            }),
            React.createElement("button", {
              className: "sc-button sc-button-secondary", type: "button",
              "data-role": "key-add", "data-entry-id": editorEntry.id,
              disabled: locked || model.busy || model.editorBusy || slots.length >= POOL_MAX,
              onClick: () => addPoolSlot(editorEntry.id),
            }, `新增 key（${slots.length}/${POOL_MAX}）`),
          );
        })() : null,
        // #197（Refs #195/#197）：条目级最小预算下限——可选数值字段（SET-006 编辑器既有字段行同款
        // 三段式；留空=禁用=缺省不实体化）。非法输入经 editorBlock 实时门（写闸镜像 throw 分叉）禁提交。
        // #233（Refs #233）：标签右侧增挂「?」披露（复用单一来源 helpTip，同 timeout/handshake 包裹行形态）。
        React.createElement("div", { className: "sc-field" },
          React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
            React.createElement("label", { className: "sc-field-label", htmlFor: "sc-minbudget-input" }, "最小预算（毫秒）"),
            helpTip({
              text: MIN_BUDGET_HELP_TEXT,
              buttonRole: "minbudget-help", bubbleRole: "minbudget-help-disclosure", bubbleId: "sc-minbudget-help-disclosure",
              buttonProps: { "data-entry-id": editorEntry.id },
              open: model.minBudgetHelpOpen,
              setOpen: (v) => setModel((m) => ({ ...m, minBudgetHelpOpen: v })),
            }),
          ),
          React.createElement("input", {
            id: "sc-minbudget-input",
            className: "sc-input", type: "text", inputMode: "numeric", "data-role": "field", "data-field": "minBudgetMs", "data-entry-id": editorEntry.id, disabled: locked,
            value: editorEntry.minBudgetMs === undefined || editorEntry.minBudgetMs === null ? "" : String(editorEntry.minBudgetMs),
            placeholder: "留空 = 禁用", onChange: (ev) => updateEditorField(editorEntry.id, "minBudgetMs", ev.target.value),
          }),
        ),
        // #248（Refs #221，SET-002 修订注③）：条目级「用于获取网页」开关行——minBudgetMs #197 先例的
        // 行家族位（凭据槽位组与高级代理区之间）；开关族逐字段照抄 #120「自动全局代理」行（sc-pin-row/
        // sc-switch 家族，零新 CSS 规则、零新视觉 token）；渲染门=FETCH_CAPABLE_SUPPLIERS ∘
        // supplierOfToolType 单源判据（与写闸判族恒等，无能力类型零控件、免 key 类型恒缺席，
        // CFG-W-003 修订注②「UI 不产出＋写闸拒写」双保险）；新建/编辑两态在场；计费与残余风险经
        // 「?」气泡单一来源披露（FT-004 修订注分供应商四要素），常驻 .sc-billing-hint 纪律不管辖气泡族。
        editorFetchCapable ? React.createElement("div", { className: "sc-pin-row", "data-role": "use-fetch-row" },
          React.createElement("label", { className: "sc-pin-retry-switch" },
            React.createElement("input", {
              className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": editorUseForFetchOn,
              "aria-label": `用于获取网页 ${editorEntry.name || editorEntry.type}`,
              "data-role": "use-fetch-toggle", "data-field": "useForFetch", "data-entry-id": editorEntry.id,
              checked: editorUseForFetchOn, disabled: locked || model.busy || model.editorBusy,
              onChange: (ev) => updateEditorField(editorEntry.id, "useForFetch", ev.target.checked),
            }),
            React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
          ),
          React.createElement("span", { className: "sc-field-label" }, "用于获取网页"),
          // #209 单一来源 helpTip 家族位：计费口径/SSRF 边界/兜底行为/重定向落点残余披露（剥 ** 全文
          // =无障碍名同串；A12 口径：未接管态写明官方直通进行，不写成静默）。
          helpTip({
            text: USE_FOR_FETCH_HELP_BY_SUPPLIER[supplierOfToolType(editorEntry.type)],
            buttonRole: "use-fetch-help", bubbleRole: "use-fetch-help-disclosure", bubbleId: "sc-use-fetch-help-disclosure",
            buttonProps: { "data-entry-id": editorEntry.id },
            open: model.useForFetchHelpOpen,
            setOpen: (v) => setModel((m) => ({ ...m, useForFetchHelpOpen: v })),
          }),
        ) : null,
        // V5-7（Issue #58）：高级区——条目级网络代理三态输入（新建/编辑两条路径同一形态，折叠 details）。
        // 只写不回显（CFG-002 类 key 政策）：value 恒为明文缓冲（未触碰=空串），已配置时 placeholder 提示
        // 已配置态；既有 proxy 值（含 user:pass 认证参数）绝不写入任何 DOM 文本/属性。
        React.createElement("div", { className: "sc-advanced", "data-role": "proxy-advanced" },
          React.createElement("div", { className: "sc-field" },
            React.createElement("label", { className: "sc-field-label", htmlFor: "sc-proxy-input" }, "代理"),
            React.createElement("div", { className: "sc-proxy-input-row" },
              React.createElement("input", {
                id: "sc-proxy-input",
                className: "sc-input", type: "text", "data-role": "proxy-field", "data-field": "proxy", "data-entry-id": editorEntry.id, disabled: locked,
                "data-configured": entryHasProxy ? "true" : undefined,
                value: typeof model.proxyTexts[editorEntry.id] === "string" ? model.proxyTexts[editorEntry.id] : "",
                placeholder: proxyCleared ? "已清除（保存后删除代理）" : entryHasProxy ? "已配置（输入新值覆盖，清空并提交=删除）" : "留空=直连",
                autoComplete: "off",
                onChange: (ev) => updateProxyText(editorEntry.id, ev.target.value),
              }),
              entryHasProxy && !proxyCleared ? React.createElement("button", {
                className: "sc-button sc-button-secondary",
                type: "button",
                "data-role": "proxy-clear",
                "data-entry-id": editorEntry.id,
                disabled: locked || model.busy || model.editorBusy,
                onClick: () => updateProxyText(editorEntry.id, ""),
              }, "清除代理") : null,
            ),
          ),
          React.createElement("p", { className: "sc-proxy-hint", "data-role": "proxy-hint" },
            (proxyCleared
              ? "留空=直连；填 http(s)://host:port；PAC 填 pac:http(s)://…（已清除，保存后删除代理；输入新值可覆盖）"
              : "留空=直连；填 http(s)://host:port；PAC 填 pac:http(s)://…") + remotePacWarn,
          ),
        ),
        // #120 PX-012 + #142 修订注①（用户复验裁决 Refs #142）：条目级「自动全局代理」双态开关
        // （新建默认开=省略）；自有代理（含 PAC）与直连条目同域可用。问号帮助三代表演进：title-only
        // （#120）→ 点击展开（#139）→ 悬停/聚焦展开（#142 用户裁定 hover 非 click）——
        // mouseenter/focus 展开、mouseleave/blur 收起；button 不再携 aria-expanded/aria-controls
        // （按需 disclosure 非受控折叠态）；aria-label=RETRY_HELP_TEXT 全句。
        // #148（round-3，用户复验实见）：原生 title 悬浮窗与自定义 tooltip 重叠——title 退役，全文唯一
        // 呈现承载=悬浮气泡+aria-label（无障碍名不变）；读屏与键盘面零损失。
        // 判定/默认/写语义零变化。
        React.createElement("div", { className: "sc-pin-row" },
          React.createElement("label", { className: "sc-pin-retry-switch" },
            React.createElement("input", {
              className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": editorRetryOn,
              "aria-label": `自动全局代理 ${editorEntry.name || editorEntry.type}`,
              "data-role": "retry-toggle", "data-entry-id": editorEntry.id,
              checked: editorRetryOn, disabled: locked || model.busy || model.editorBusy,
              onChange: (ev) => updateEditorPin(editorEntry.id, ev.target.checked ? PROXY_PINS.INHERIT : PROXY_PINS.DIRECT_ONLY),
            }),
            React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
          ),
          React.createElement("span", { className: "sc-field-label" }, "自动全局代理"),
          // #209（Refs #209）：家族形逐点零动迁入单一来源 helpTip（原内联模板复刻删除；行为、data-role/id 零变）。
          helpTip({
            text: RETRY_HELP_TEXT,
            buttonRole: "retry-help", bubbleRole: "retry-help-disclosure", bubbleId: "sc-retry-help-disclosure",
            buttonProps: { "data-entry-id": editorEntry.id },
            open: model.editorHelpOpen,
            setOpen: (v) => setModel((m) => ({ ...m, editorHelpOpen: v })),
          }),
        ),
        // #142（PX-012/SPC-011/SPC-017 修订注，用户复验裁决）：编辑器「启用本条目」开关行退役——
        // 与卡片行启用开关重复，enabled 唯一写面=卡片行开关（离散提交路径唯一化，SPC-011/017 承载
        // 收敛卡片行域）。#110 由本行承担的「编辑器提交窗 disabled 开关档」（A-025：
        // .sc-switch-input:disabled + .sc-switch-track）职责迁移到上方「自动全局代理」开关——窗内
        // disabled=locked，同 CSS 族零新增规则。patch 恒透传 enabled：卡片行 enabledToggleChange
        // 仍为唯一写者，零新增写语义。
        editorProblem ? React.createElement("p", {
          className: "sc-status-node", "data-role": "save-error", "data-state": "error", role: "alert",
        }, editorProblem.text, ...(editorProblem.issues ?? []).map((issue, i) => React.createElement("span", { key: `issue-${i}`, style: secondaryTextStyle }, ` ${issue}`))) : null,
        React.createElement("div", { className: "sc-editor-actions" },
          React.createElement("button", { className: "sc-button sc-button-secondary", type: "button", "data-role": "editor-cancel", disabled: model.editorBusy, onClick: cancelEditor }, "取消"),
          React.createElement("button", { className: "sc-button sc-button-primary", type: "button", "data-role": "editor-submit", disabled: editorSubmitDisabled, onClick: submitEditor }, submitLabel),
        ),
      ) : null;
      const cardNodes = model.draft.entries.filter((entry) => persistedIdSet.has(entry.id)).map((entry) => {
        const row = CATALOG_UI.find((x) => x[0] === entry.type);
        const displayName = entry.name || "（未命名条目）";
        const displayType = row?.[1] ?? entry.type;
        const duplicateTypeLabel = displayName === displayType;
        return React.createElement("article", {
          key: entry.id, "data-role": "card", "data-entry-id": entry.id, className: "sc-card",
          onDragOver: (ev) => { if (!locked) { ev.preventDefault?.(); markDropTarget(ev); } },
          onDrop: (ev) => {
            if (locked) return;
            ev.preventDefault?.();
            // 先读取落点侧（与指示线同一判定），再清理拖拽标记。
            const side = dropSide(ev);
            clearDragMarks(ev.currentTarget);
            const moving = ev.dataTransfer?.getData?.("text/plain");
            if (!moving || moving === entry.id) return;
            const list = [...model.draft.entries];
            const from = list.findIndex((e) => e.id === moving), to = list.findIndex((e) => e.id === entry.id);
            if (from < 0 || to < 0) return;
            // 目标插入位：before=目标原索引 to，after=to+1（均按移除前的原列表计）。
            // 先移除被拖项：若插入位在其之后，移除后索引左移一位。
            const pos = side === "after" ? to + 1 : to;
            const finalIndex = from < pos ? pos - 1 : pos;
            if (finalIndex === from) return;
            const [item] = list.splice(from, 1); list.splice(finalIndex, 0, item);
            setModel((m) => ({ ...m, draft: { ...m.draft, entries: list } }));
            commitReorder(list.map((e) => e.id)); // SET-006：重排即落盘
          },
        },
          React.createElement("div", { className: "sc-card-row" },
            // R3：把手左移——.sc-card-info 首子节点（button）；骨架 把手→名称→徽标→状态点。
            React.createElement("div", { className: "sc-card-info" },
              React.createElement("button", {
                className: "sc-drag-handle", type: "button", "data-role": "drag-handle", "data-entry-id": entry.id, disabled: locked,
                draggable: !locked, "aria-label": `拖动排序：${entry.name || row?.[1] || entry.type}`,
                title: "拖动排序；也可按方向键调整位置",
                // 三轮修复（B-012）：登记把手节点（entryId→node）——重排渲染提交后回焦 effect 按被移动条目 id 取新位节点。
                ref: (el) => {
                  if (el) handleRefs.current.set(entry.id, el);
                  else handleRefs.current.delete(entry.id);
                },
                onDragStart: (ev) => { if (locked) return; ev.dataTransfer?.setData?.("text/plain", entry.id); ev.currentTarget?.closest?.('[data-role="card"]')?.setAttribute?.("data-dragging", ""); },
                onDragEnd: (ev) => { clearDragMarks(ev.currentTarget); },
                onKeyDown: (ev) => {
                  if (locked) return;
                  if (ev.key === "ArrowUp") { ev.preventDefault?.(); moveEntry(entry.id, -1); }
                  else if (ev.key === "ArrowDown") { ev.preventDefault?.(); moveEntry(entry.id, 1); }
                },
              }, "⠿"),
              React.createElement("span", { "data-role": "card-name", "data-entry-id": entry.id, className: entry.name ? "sc-card-name" : "sc-card-name sc-card-name-placeholder" }, displayName),
              React.createElement("span", { "data-role": "card-type", "data-entry-id": entry.id, className: duplicateTypeLabel ? "sc-type-duplicate" : "sc-type-badge" }, displayType),
              // #86 POOL-009①：卡片凭据状态含池规模「N 把」（仅池条目渲染；legacy 卡片零结构变化）。
              // §7 合同④（Refs #88 #86）：池规模徽标与钉死徽标同排共存——池条目也可被钉死，两徽标互不吞。
              credPoolSize(entry) > 0 ? React.createElement("span", { "data-role": "card-pool-size", "data-entry-id": entry.id, className: "sc-type-badge" }, `${credPoolSize(entry)} keys`) : null,
              // #120 PX-012 要求5：双态徽标——关=「不全局重试」、legacy proxyOnly 读兼容=「经全局代理」；默认态（开/省略）零徽标。
              (entry.proxyPin === PROXY_PINS.DIRECT_ONLY || entry.proxyPin === PROXY_PINS.PROXY_ONLY)
                ? React.createElement("span", { className: "sc-pin-badge", "data-role": "pin-badge", "data-entry-id": entry.id }, entry.proxyPin === PROXY_PINS.DIRECT_ONLY ? "不全局重试" : "经全局代理")
                : null,
              // OSB-004（Refs #152）：放行态 × 条目远程 PAC × 客户端平台形似非 darwin → 常显徽标
              // （子序：既有徽标之后、状态点之前，oracle A-061 兼容）；裁决权在宿主探测，本徽标纯披露。
              model.pacUnlocked && !clientPlatformLooksDarwin() && entry.proxy && typeof entry.proxy === "object" && entry.proxy.pac
                ? React.createElement("span", { className: "sc-pin-badge", "data-role": "pac-unsandboxed-badge", "data-entry-id": entry.id }, "无 OS 隔离 · 经用户确认运行")
                : null,
              // R2：徽标纯点——data-role/data-state/role=img/aria-label/title 全部落在点自身；空文本、无 aria-live、无 wrapper。
              React.createElement("span", {
                className: "sc-status-dot", "data-role": "card-status", "data-entry-id": entry.id,
                role: "img", "aria-label": entryStatusText(entry), title: entryStatusText(entry),
                "data-state": entryStatusState(entry),
              }),
            ),
            React.createElement("div", { className: "sc-card-actions" },
              React.createElement("label", { className: "sc-switch" },
                React.createElement("input", {
                  className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": entry.enabled,
                  "aria-label": `启用 ${entry.name || row?.[1] || entry.type}`,
                  "data-role": "enabled-toggle", "data-entry-id": entry.id, checked: entry.enabled, disabled: locked,
                  onChange: (ev) => enabledToggleChange(entry.id, ev),
                }),
                // V5-4：卡片开关可见「启用」文字移除（无障碍名称仍在 input aria-label；官方行标签不受本条影响）。
                React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
              ),
              React.createElement("button", {
                className: "sc-button-secondary", type: "button", "data-role": "card-edit", "data-entry-id": entry.id, disabled: locked,
                onClick: (ev) => openEditorFor(entry.id, ev.currentTarget ?? null),
              }, "编辑"),
              React.createElement("button", {
                className: "sc-button-danger", type: "button", "data-role": "card-remove", "data-entry-id": entry.id, disabled: locked,
                onClick: (ev) => { if (!locked) { removeTriggerRef.current = ev.currentTarget ?? null; setModel((m) => ({ ...m, confirmId: entry.id })); } },
              }, "移除"),
            ),
          ),
            // V4-1：编辑器归属其卡片（卡片直接子节点、条目行 nextElementSibling）；目标切换时唯一编辑器整体移动，无尾部残影。
            entry.id === model.editingId ? editor : null,
        );
      });
      // 二轮修复（B-017）：超时输入非法态——非空且非正整数 → aria-invalid（与节级 alert 双通道）。
      const timeoutDraftText = String(model.draft.timeoutText ?? "").trim();
      const timeoutInvalid = timeoutDraftText !== "" && (!Number.isSafeInteger(Number(timeoutDraftText)) || Number(timeoutDraftText) <= 0);
      // SET-007：节级顶部槽——成功（role=status）与错误/冲突（role=alert）互斥，位于首个卡片之前
      // （#231 SRH-005 ⑧b 修注：搜索记录视图态位于返回钮行之下、section 之上，跨视图共用）；面板底部零状态节点。
      const savedNode = model.savedNotice ? React.createElement("p", {
        className: "sc-saved-notice", "data-role": "save-status", "data-state": "saved", role: "status", "aria-live": "polite",
      }, model.savedNotice.text) : null;
      const sectionErrorNode = model.sectionError ? React.createElement("p", {
        className: "sc-status-node", "data-role": "save-error", "data-state": "error", role: "alert",
      }, model.sectionError.text, ...(model.sectionError.issues ?? []).map((issue, i) => React.createElement("span", { key: `issue-${i}`, style: secondaryTextStyle }, ` ${issue}`))) : null;
      // PX-011（Refs #88）：全局代理状态面——只写不回读；仅会话内记忆的脱敏目标（scheme://host:port，无 userinfo）。
      const gpRef = typeof model.draft.globalProxyRef === "string" ? model.draft.globalProxyRef : "";
      const gpRedacted = gpRef ? globalProxyRedacted.current[gpRef] : undefined;
      const gpStatusText = gpRef ? (gpRedacted ? `已配置：${gpRedacted}` : "已配置") : "未配置";
      // V5-2/V5-3：旧「点添加 → sc-picker 选厂商」独立步骤废止（picker 控件整体移除）。
      // 「新增表单打开」由「当前编辑器条目为未持久（幽灵）条目」派生（editorIsCreate，非独立标志）：
      // 幽灵编辑器渲染于添加块入口原位，期间添加按钮不渲染（互斥）；表单关闭（取消/Escape/保存成功）
      // 后 editingId 落空 → 派生态自动恢复入口。
      // V4-2：删除确认模态（取代旧内联确认）——居中遮罩 alertdialog，标题/正文按规格精确文案，
      // 右上 ×、取消（secondary）、危险「删除 {名称}」（SPC-023 outline token，保留 confirm-remove 锚点）。
      const confirm = model.confirmId ? (() => {
        const cEntry = model.draft.entries.find((e) => e.id === model.confirmId);
        if (!cEntry) return null;
        const cRow = CATALOG_UI.find((x) => x[0] === cEntry.type);
        const cName = cEntry.name || (cRow?.[1] ?? cEntry.type) || "条目";
        return React.createElement("div", { className: "sc-confirm-backdrop" },
          React.createElement("div", {
            role: "alertdialog", "aria-modal": "true", "aria-labelledby": "sc-confirm-title", "aria-describedby": "sc-confirm-desc",
            className: "sc-dialog sc-confirm", tabIndex: -1, ref: confirmDialogRef, onKeyDown: onConfirmKeyDown,
          },
            React.createElement("h2", { id: "sc-confirm-title", className: "sc-confirm-title" }, `删除 ${cName}?`),
            React.createElement("p", { id: "sc-confirm-desc", className: "sc-confirm-desc" }, `删除 ${cName} 会移除其配置；其使用的凭证（如有）由其他位置管理，将会保留。`),
            React.createElement("button", { className: "sc-confirm-close", type: "button", "aria-label": "关闭", onClick: closeConfirm }, "×"),
            React.createElement("div", { className: "sc-confirm-actions" },
              React.createElement("button", { className: "sc-button sc-button-secondary", type: "button", disabled: locked, onClick: closeConfirm }, "取消"),
              React.createElement("button", {
                className: "sc-button-danger sc-delete-confirm", type: "button", "data-role": "confirm-remove", "data-entry-id": model.confirmId,
                disabled: locked, onClick: () => confirmRemoveClick(model.confirmId),
              }, `删除 ${cName}`),
            ),
          ),
        );
      })() : null;
      // V4-2：模态焦点与键盘后备——打开时焦点入弹窗容器（真实 Tab 首轮即落在框内控件）；
      // Escape 走 document 级后备（覆盖焦点不在框内的场景）；关闭后焦点回归触发移除钮。
      const confirmModalOpen = Boolean(model.confirmId || model.searchLogConfirmClear);
      // #231 + #273（Refs #231/#273，SRH-005/008/010）：searchLog ∪ fetchLog 时间倒序合并（不写 type、不变异存储对象）、
      // 详情记录解析与浮层开启态（与清空确认互斥，保证 role=dialog 遮罩同时 ≤1）。
      const searchLogRecords = Array.isArray(model.searchLog) ? model.searchLog : [];
      const fetchLogRecords = Array.isArray(model.fetchLog) ? model.fetchLog : [];
      const callLogRecordIdAt = (item, idx) => `${item.kind}-${item.rec && item.rec.ts !== undefined ? item.rec.ts : "0"}-${idx}`;
      // #286: assign identity on the full, stable merged timeline before any filter or page slice.
      const callLogEntries = [
        ...searchLogRecords.map((rec, sourceIdx) => ({ kind: "search", rec, sourceIdx })),
        ...fetchLogRecords.map((rec, sourceIdx) => ({ kind: "fetch", rec, sourceIdx })),
      ].sort((a, b) => {
        const bTs = b.rec && typeof b.rec.ts === "number" ? b.rec.ts : 0;
        const aTs = a.rec && typeof a.rec.ts === "number" ? a.rec.ts : 0;
        return bTs - aTs;
      }).map((item, globalIndex) => ({
        ...item,
        globalIndex,
        recordId: callLogRecordIdAt(item, globalIndex),
      }));
      const searchLogFilter = ["all", "search", "fetch"].includes(model.searchLogFilter) ? model.searchLogFilter : "all";
      const callLogFilteredEntries = searchLogFilter === "all"
        ? callLogEntries
        : callLogEntries.filter((item) => item.kind === searchLogFilter);
      const formatSearchLogTime = (ts) => {
        if (typeof ts !== "number" || !Number.isFinite(ts)) return "";
        try {
          const d = new Date(ts);
          if (Number.isNaN(d.getTime())) return "";
          return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
        } catch {
          return "";
        }
      };
      const searchLogEndLabelOf = (endCode) => {
        const table = en ? SEARCH_LOG_END_LABELS_EN : SEARCH_LOG_END_LABELS;
        return Object.prototype.hasOwnProperty.call(table, endCode)
          ? table[endCode]
          : (endCode || (en ? "Unknown" : "未知"));
      };
      const searchLogDetailRecordId = typeof model.searchLogDetailId === "string" ? model.searchLogDetailId : null;
      let searchLogDetailEntry = null;
      let searchLogDetailRecId = null;
      if (searchLogDetailRecordId !== null) {
        for (let i = 0; i < callLogEntries.length; i++) {
          if (callLogEntries[i].recordId === searchLogDetailRecordId) {
            searchLogDetailEntry = callLogEntries[i];
            searchLogDetailRecId = searchLogDetailRecordId;
            break;
          }
        }
      }
      const searchLogListOpen = Boolean(model.searchLogListOpen);
      const searchLogDetailModalOpen = Boolean(searchLogDetailEntry && !confirmModalOpen);
      searchLogDetailRef.current = searchLogDetailModalOpen;
      React.useEffect(() => {
        if (!confirmModalOpen) return undefined;
        const el = confirmDialogRef.current;
        if (el && typeof el.focus === "function") el.focus({ preventScroll: true });
        return undefined;
      }, [model.confirmId, model.searchLogConfirmClear]);
      React.useEffect(() => {
        if (!model.confirmId) return undefined;
        const onDocKey = (ev) => {
          if (ev.key === "Escape") { ev.stopPropagation?.(); setModel((m) => (m.confirmId ? { ...m, confirmId: null } : m)); }
        };
        document.addEventListener("keydown", onDocKey);
        return () => document.removeEventListener("keydown", onDocKey);
      }, [model.confirmId]);
      React.useEffect(() => {
        if (!model.searchLogConfirmClear) return undefined;
        const onDocKey = (ev) => {
          if (ev.key === "Escape" && !lockRef.current) {
            ev.stopPropagation?.();
            setModel((m) => (m.searchLogConfirmClear ? { ...m, searchLogConfirmClear: false } : m));
          }
        };
        document.addEventListener("keydown", onDocKey);
        return () => document.removeEventListener("keydown", onDocKey);
      }, [model.searchLogConfirmClear]);
      React.useEffect(() => {
        if (confirmModalOpen) return undefined;
        const t = removeTriggerRef.current;
        removeTriggerRef.current = null;
        if (t && typeof t.focus === "function") Promise.resolve().then(() => { if (typeof document !== "undefined" && document.contains(t)) t.focus(); });
        return undefined;
      }, [model.confirmId, model.searchLogConfirmClear]);
      // #231（Refs #231，SRH-005 ⑧b）：搜索记录视图焦点管理——进视图聚焦「← 返回」钮；
      // 退视图回焦标题行「搜索记录」入口钮（仅此前进入过视图时触发，初次挂载不抢焦）；Esc 不退出视图。
      React.useEffect(() => {
        if (searchLogListOpen) {
          searchLogListWasOpen.current = true;
          searchLogBackButtonRef.current?.focus?.({ preventScroll: true });
          return undefined;
        }
        if (searchLogListWasOpen.current) {
          searchLogListWasOpen.current = false;
          const t = searchLogListTriggerRef.current;
          searchLogListTriggerRef.current = null;
          if (t && typeof t.focus === "function") Promise.resolve().then(() => { if (typeof document !== "undefined" && document.contains(t)) t.focus(); });
        }
        return undefined;
      }, [searchLogListOpen]);
      // #231（Refs #231）：详情浮层焦点与 Escape 后备——打开即聚焦浮层 dialog，关闭（×/遮罩/Esc）
      // 回焦触发该浮层的行「详情」按钮（沿 confirmDialogRef / removeTriggerRef 先例）。
      React.useEffect(() => {
        if (!searchLogDetailModalOpen) return undefined;
        const el = searchLogDetailDialogRef.current;
        if (el && typeof el.focus === "function") el.focus({ preventScroll: true });
        return undefined;
      }, [searchLogDetailModalOpen, searchLogDetailRecId]);
      React.useEffect(() => {
        setSearchLogMarquee(null);
      }, [searchLogDetailModalOpen, searchLogDetailRecId]);
      React.useEffect(() => {
        if (!searchLogDetailModalOpen || typeof document === "undefined") return undefined;
        const onDocKey = (ev) => {
          if (ev.key === "Escape") {
            ev.preventDefault?.();
            ev.stopPropagation?.();
            setModel((m) => (m.searchLogDetailId === null ? m : { ...m, searchLogDetailId: null }));
          }
        };
        document.addEventListener("keydown", onDocKey);
        return () => document.removeEventListener("keydown", onDocKey);
      }, [searchLogDetailModalOpen]);
      React.useEffect(() => {
        if (searchLogDetailModalOpen) return undefined;
        const t = searchLogDetailTriggerRef.current;
        searchLogDetailTriggerRef.current = null;
        if (t && typeof t.focus === "function") Promise.resolve().then(() => { if (typeof document !== "undefined" && document.contains(t)) t.focus(); });
        return undefined;
      }, [searchLogDetailModalOpen]);
      const searchLogView = searchLogListOpen ? (() => {
        const aggregates = aggregateSearchLog(searchLogRecords);
        const disclosureRow = (key, label, tip) =>
          React.createElement("div", {
            key,
            style: { position: "relative", display: "flex", alignItems: "center", gap: "6px" },
          },
            React.createElement("span", { className: "sc-proxy-hint" }, label),
            tip,
          );
        const isSearchLogHelpOpen = (key) => Boolean(model.searchLogHelpOpen && model.searchLogHelpOpen[key]);
        const setSearchLogHelp = (key) => (v) =>
          setModel((m) => ({ ...m, searchLogHelpOpen: { ...(m.searchLogHelpOpen || {}), [key]: v } }));
        const searchLogFilteredTotalPages = Math.max(1, Math.ceil(callLogFilteredEntries.length / SEARCH_LOG_PAGE_SIZE));
        const searchLogCurrentPage = Math.min(Math.max(1, Number.isInteger(model.searchLogPage) ? model.searchLogPage : 1), searchLogFilteredTotalPages);
        const searchLogPageStart = (searchLogCurrentPage - 1) * SEARCH_LOG_PAGE_SIZE;
        const searchLogFilteredPagedEntries = callLogFilteredEntries.slice(searchLogPageStart, searchLogPageStart + SEARCH_LOG_PAGE_SIZE);
        return React.createElement("div", {
          "data-role": "searchlog-view",
          style: { display: "flex", flexDirection: "column", gap: "12px" },
        },
          React.createElement("div", { style: { display: "flex", alignItems: "center" } },
            React.createElement("button", {
              className: "sc-button sc-button-secondary",
              type: "button",
              "data-role": "searchlog-back",
              ref: searchLogBackButtonRef,
              style: SEARCH_LOG_BUTTON_STYLE,
              onClick: backToSettings,
            }, en ? "← Back" : "← 返回"),
          ),
          // #231（Refs #231，SRH-005 ⑧b 修注）：反馈槽跨视图共用——渲染于返回钮行之下、section 之上，避免清空/开关/刷新的报错与成功提示被吞。
          savedNode,
          sectionErrorNode,
          React.createElement("div", { className: "sc-field", "data-role": "searchlog-section" },
            React.createElement("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" } },
              React.createElement("h4", { className: "sc-title", "data-role": "searchlog-title" }, en ? "Call Log" : "调用记录"),
              React.createElement("div", { className: "sc-card-actions" },
                // #228 + #231（Refs #231）：同族按钮同形——「详情/刷新/清空记录」三钮同声明集（列册⑳…㉖）。
                React.createElement("button", {
                  className: "sc-button sc-button-secondary",
                  type: "button",
                  "data-role": "searchlog-refresh",
                  style: SEARCH_LOG_BUTTON_STYLE,
                  disabled: locked,
                  onClick: refreshSearchLog,
                }, en ? "Refresh" : "刷新"),
                React.createElement("button", {
                  className: "sc-button sc-button-danger",
                  type: "button",
                  "data-role": "searchlog-clear",
                  "aria-label": en ? `Clear Log (${SEARCH_LOG_CLEAR_SCOPE_EN})` : `清空记录（${SEARCH_LOG_CLEAR_SCOPE_ZH}）`,
                  title: en ? SEARCH_LOG_CLEAR_SCOPE_EN : SEARCH_LOG_CLEAR_SCOPE_ZH,
                  style: SEARCH_LOG_BUTTON_STYLE,
                  disabled: locked || callLogEntries.length === 0,
                  onClick: (ev) => { if (!locked && callLogEntries.length > 0) { removeTriggerRef.current = ev?.currentTarget ?? null; setModel((m) => ({ ...m, searchLogConfirmClear: true })); } },
                }, en ? "Clear Log" : "清空记录"),
              ),
            ),
            React.createElement("p", {
              className: "sc-proxy-hint",
              "data-role": "searchlog-clear-scope",
            }, en ? SEARCH_LOG_CLEAR_SCOPE_EN : SEARCH_LOG_CLEAR_SCOPE_ZH),
            React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: "4px" } },
              disclosureRow("billing", en ? "Outbound requests (est.) ≠ attempts; vendor billing is not visible" : "出站请求数（估算）≠ 尝试次数，供应商计费不可见", helpTip({
                text: en ? SEARCH_LOG_HELP_EN.billing : SEARCH_LOG_BILLING_HELP_TEXT,
                buttonRole: "searchlog-billing-help",
                bubbleRole: "searchlog-billing-disclosure",
                bubbleId: "sc-searchlog-billing-disclosure",
                anchorStyle: { position: "static" },
                open: isSearchLogHelpOpen("billing"),
                setOpen: setSearchLogHelp("billing"),
              })),
              disclosureRow("official", en ? "Official DeepSeek search is not logged; routed official direct fetch is logged (0 extractor outbound)" : "搜索官方分支不记录；路由进本插件的 fetch 官方直通会记录且提取商出网为零", helpTip({
                text: en ? SEARCH_LOG_HELP_EN.official : SEARCH_LOG_OFFICIAL_HELP_TEXT,
                buttonRole: "searchlog-official-help",
                bubbleRole: "searchlog-official-disclosure",
                bubbleId: "sc-searchlog-official-disclosure",
                anchorStyle: { position: "static" },
                open: isSearchLogHelpOpen("official"),
                setOpen: setSearchLogHelp("official"),
              })),
              disclosureRow("limit", en ? `Up to ${SEARCH_LOG_MAX} recent records each for search and fetch pools (shared toggle & clear)` : `搜索与 fetch 两池各自最多保留最近 ${SEARCH_LOG_MAX} 条记录，共用开关与清空`, helpTip({
                text: en ? SEARCH_LOG_HELP_EN.limit : SEARCH_LOG_LIMIT_HELP_TEXT,
                buttonRole: "searchlog-limit-help",
                bubbleRole: "searchlog-limit-disclosure",
                bubbleId: "sc-searchlog-limit-disclosure",
                anchorStyle: { position: "static" },
                open: isSearchLogHelpOpen("limit"),
                setOpen: setSearchLogHelp("limit"),
              })),
            ),
            React.createElement("label", { className: "sc-switch" },
              React.createElement("input", {
                className: "sc-switch-input",
                type: "checkbox",
                role: "switch",
                "aria-checked": model.searchLogEnabled,
                "aria-label": en ? "Record Call History" : "记录调用历史",
                "data-role": "searchlog-enabled",
                disabled: locked,
                checked: model.searchLogEnabled,
                onChange: (ev) => commitSearchLogEnabled(Boolean(ev.target && ev.target.checked)),
              }),
              React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
              React.createElement("span", { className: "sc-switch-label" }, en ? "Record Call History" : "记录调用历史"),
            ),
            !model.searchLogEnabled
              ? React.createElement("p", { className: "sc-status-node", "data-role": "searchlog-disabled" },
                  en
                    ? "Logging disabled: new search and fetch calls will not be logged; existing records remain viewable or clearable."
                    : "记录已关闭：新搜索与 fetch 调用不会写入历史，已有记录仍可查看或清空。")
              : null,
            React.createElement("div", {
              role: "group",
              "aria-label": en ? "Filter call log by type" : "按调用类型筛选",
              "data-role": "searchlog-filter",
              style: SEARCH_LOG_FILTER_BAR_STYLE,
            },
              React.createElement("button", {
                className: searchLogFilter === "all" ? "sc-button sc-button-primary" : "sc-button sc-button-secondary",
                type: "button",
                "data-role": "searchlog-filter-all",
                "aria-pressed": searchLogFilter === "all",
                style: SEARCH_LOG_BUTTON_STYLE,
                onClick: () => setSearchLogFilter("all"),
              }, en ? "All" : "全部"),
              React.createElement("button", {
                className: searchLogFilter === "search" ? "sc-button sc-button-primary" : "sc-button sc-button-secondary",
                type: "button",
                "data-role": "searchlog-filter-search",
                "aria-pressed": searchLogFilter === "search",
                style: SEARCH_LOG_BUTTON_STYLE,
                onClick: () => setSearchLogFilter("search"),
              }, en ? "Search" : "搜索"),
              React.createElement("button", {
                className: searchLogFilter === "fetch" ? "sc-button sc-button-primary" : "sc-button sc-button-secondary",
                type: "button",
                "data-role": "searchlog-filter-fetch",
                "aria-pressed": searchLogFilter === "fetch",
                style: SEARCH_LOG_BUTTON_STYLE,
                onClick: () => setSearchLogFilter("fetch"),
              }, en ? "Fetch" : "网页获取"),
            ),
            searchLogFilter !== "fetch" && aggregates.length > 0
              ? React.createElement("div", { className: "sc-card-list" },
                  ...aggregates.map((agg) => {
                    const pathBadges = Object.entries(agg.paths)
                      .filter(([, count]) => count > 0)
                      .map(([pathName, count]) => React.createElement("span", { key: `path-${pathName}`, className: "sc-type-badge" }, `${pathName} ${count}`));
                    const keyBadges = Object.entries(agg.keyDist)
                      .sort((a, b) => Number(a[0]) - Number(b[0]))
                      .filter(([, count]) => count > 0)
                      .map(([idxStr, count]) => React.createElement("span", { key: `key-${idxStr}`, className: "sc-type-badge" }, en ? `Key #${idxStr} ×${count}` : `key ${idxStr} ×${count}`));
                    const bucketBadges = SEARCH_LOG_BUCKET_ORDER
                      .filter((bucketName) => (agg.buckets[bucketName] || 0) > 0)
                      .map((bucketName) => React.createElement("span", { key: `bucket-${bucketName}`, className: "sc-type-badge" }, `${bucketName} ${agg.buckets[bucketName]}`));
                    return React.createElement("div", {
                      key: `agg-${agg.entryId}`,
                      className: "sc-card",
                      "data-role": "searchlog-aggregate",
                      "data-entry-id": agg.entryId,
                    },
                      React.createElement("div", { className: "sc-card-row" },
                        React.createElement("div", { className: "sc-card-info", style: { flexWrap: "wrap" } },
                          React.createElement("span", { className: "sc-card-name" }, agg.name),
                          agg.type ? React.createElement("span", { className: "sc-type-badge" }, agg.type) : null,
                          React.createElement("span", { className: "sc-type-badge" }, en ? `Attempts ${agg.attempts}` : `尝试次数 ${agg.attempts}`),
                          React.createElement("span", { className: "sc-type-badge" }, en ? `Outbound (est.) ${agg.outbound}` : `出站请求数（估算） ${agg.outbound}`),
                          ...pathBadges,
                          ...keyBadges,
                          ...bucketBadges,
                        ),
                      ),
                    );
                  }),
                )
              : null,
            callLogFilteredEntries.length === 0
              ? (searchLogFilter === "all"
                ? React.createElement("p", { className: "sc-proxy-hint", "data-role": "searchlog-empty", "data-empty-scope": "all" },
                    en
                      ? `No call records yet (up to ${SEARCH_LOG_MAX} recent records each for search and fetch pools; official DeepSeek search is not logged, while routed official direct fetch is logged).`
                      : `暂无调用记录（搜索与 fetch 两池各自最多保留最近 ${SEARCH_LOG_MAX} 条记录；搜索官方 DeepSeek 分支不记录，路由进本插件的 fetch 官方直通会记录）。`)
                : React.createElement("div", {
                    className: "sc-searchlog-list",
                    "data-role": "searchlog-list",
                  },
                    React.createElement("p", { className: "sc-proxy-hint", "data-role": "searchlog-empty", "data-empty-scope": searchLogFilter },
                      en
                        ? `No ${searchLogFilter === "search" ? "Search" : "Fetch"} records match this filter.`
                        : `当前筛选的${searchLogFilter === "search" ? "搜索" : "网页获取"}记录暂无。`),
                  ))
              : React.createElement("div", {
                  className: "sc-searchlog-list",
                  "data-role": "searchlog-list",
                },
                ...searchLogFilteredPagedEntries.map((item) => {
                  const rec = item.rec;
                  const rowId = item.recordId;
                  const endCode = rec && typeof rec.end === "string" ? rec.end : "";
                  const endLabel = searchLogEndLabelOf(endCode);
                  const tsLabel = formatSearchLogTime(rec && rec.ts);
                  if (item.kind === "fetch") {
                    const urlText = rec && typeof rec.url === "string" && rec.url !== "" ? rec.url : (en ? "(Invalid or empty URL)" : "（空/无效 URL）");
                    const legText = fetchLegBadgeText(rec && rec.leg, en);
                    const legKind = fetchLegKindOf(rec && rec.leg);
                    const attemptsText = formatFetchAttemptsSummary(rec && rec.attempts, en);
                    const recMs = rec && typeof rec.ms === "number" && Number.isFinite(rec.ms) ? rec.ms : 0;
                    // #295：fetch 行改单行五列制（复用搜索行既有常量），attempts+ms 撤行面移入 leg title hover 与详情浮层。
                    return React.createElement("div", {
                      key: `log-${rowId}`,
                      className: "sc-searchlog-row",
                      "data-role": "searchlog-row",
                      "data-log-kind": "fetch",
                      "data-record-id": rowId,
                      "data-ts": rec && rec.ts,
                      style: SEARCH_LOG_FETCH_ROW_STYLE,
                    },
                      tsLabel ? React.createElement("span", { style: SEARCH_LOG_TIME_STYLE }, tsLabel) : null,
                      React.createElement("div", {
                        style: SEARCH_LOG_TITLE_SLOT_STYLE,
                      },
                        React.createElement("span", {
                          className: "sc-type-badge",
                          "data-role": "searchlog-kind-badge",
                          "data-log-kind": "fetch",
                          style: SEARCH_LOG_KIND_FETCH_BADGE_STYLE,
                        }, en ? "Fetch" : "网页获取"),
                        React.createElement("span", { className: "sc-card-name", style: { ...SEARCH_LOG_TITLE_STYLE, maxWidth: "100%" } }, urlText),
                      ),
                      React.createElement("span", { style: SEARCH_LOG_PROVIDER_STYLE },
                        React.createElement("span", {
                          "data-role": "fetchlog-leg",
                          "data-leg-kind": legKind,
                          title: `${legText} · ${attemptsText} · ${recMs}ms`,
                          style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-secondary)" },
                        }, legText),
                      ),
                      React.createElement("span", { "data-end": endCode, style: { ...SEARCH_LOG_END_STYLE, color: searchLogEndColorOf(endCode) } }, endLabel),
                      React.createElement("button", {
                        className: "sc-button sc-button-secondary",
                        type: "button",
                        "data-role": "searchlog-detail",
                        "data-record-id": rowId,
                        style: SEARCH_LOG_BUTTON_STYLE,
                        onClick: (ev) => {
                          searchLogDetailTriggerRef.current = ev?.currentTarget ?? null;
                          setModel((m) => ({ ...m, searchLogDetailId: rowId }));
                        },
                      }, en ? "Details" : "详情"),
                    );
                  }
                  const queryText = rec && typeof rec.q === "string" ? rec.q : "";
                  // #226：最终供应商=最后一个 code==="OK" 跳的条目名〔闸后值〕；无任何 OK 跳→「—」
                  const finalProvider = searchLogFinalProviderOf(rec);
                  // #302（Refs #302，SRH-005 聚合行渠道列并行徽标追加注）：par 在场记录渠道列替换为徽标
                  // （auto→「智能并行」/always→「并行」zh 冻结字面；徽标节点复用 .sc-type-badge 家族——与
                  // searchlog-kind-badge 同款 className 声明面，零新选择器零新列）；徽标态此列不设
                  // data-final-provider（裁决：渠道明细一律以详情浮层逐跳表为准，详情卡零改动）；
                  // 无 par（含脏 par 视同无）渲染路径零改动。
                  const parBadge = searchLogParBadgeOf(rec);
                  // #231（Refs #231，目检三驳）：填充圆角整体行（.sc-searchlog-row 承接填充/边框/圆角/内衬/hover）；
                  // 时刻/供应商/终态三列撤 sc-type-badge 描边盒改纯文本（12px/18px），双定宽列宽契约不动；
                  // #286（方案 B）：标题列前置中性 searchlog-kind-badge，零挤占三定宽列。
                  return React.createElement("div", {
                    key: `log-${rowId}`,
                    className: "sc-searchlog-row",
                    "data-role": "searchlog-row",
                    "data-log-kind": "search",
                    "data-record-id": rowId,
                    "data-ts": rec && rec.ts,
                    style: SEARCH_LOG_ROW_STYLE,
                  },
                    tsLabel ? React.createElement("span", { style: SEARCH_LOG_TIME_STYLE }, tsLabel) : null,
                    React.createElement("div", {
                      style: SEARCH_LOG_TITLE_SLOT_STYLE,
                    },
                      React.createElement("span", {
                        className: "sc-type-badge",
                        "data-role": "searchlog-kind-badge",
                        "data-log-kind": "search",
                        style: SEARCH_LOG_KIND_SEARCH_BADGE_STYLE,
                      }, en ? "Search" : "搜索"),
                      React.createElement("span", { className: "sc-card-name", style: SEARCH_LOG_TITLE_STYLE }, queryText || (en ? "(Empty query)" : "（空查询）")),
                    ),
                    parBadge === null
                      ? React.createElement("span", { "data-final-provider": finalProvider, style: SEARCH_LOG_PROVIDER_STYLE }, finalProvider)
                      : React.createElement("span", { style: SEARCH_LOG_PROVIDER_STYLE },
                          React.createElement("span", { className: "sc-type-badge" }, parBadge),
                        ),
                    React.createElement("span", { "data-end": endCode, style: { ...SEARCH_LOG_END_STYLE, color: searchLogEndColorOf(endCode) } }, endLabel),
                    React.createElement("button", {
                      className: "sc-button sc-button-secondary",
                      type: "button",
                      "data-role": "searchlog-detail",
                      "data-record-id": rowId,
                      style: SEARCH_LOG_BUTTON_STYLE,
                      onClick: (ev) => {
                        searchLogDetailTriggerRef.current = ev?.currentTarget ?? null;
                        setModel((m) => ({ ...m, searchLogDetailId: rowId }));
                      },
                    }, en ? "Details" : "详情"),
                  );
                }),
              ),
            callLogFilteredEntries.length > 0
              ? React.createElement("div", {
                  style: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "8px", marginTop: "8px" },
                },
                  React.createElement("button", {
                    className: "sc-button sc-button-secondary",
                    type: "button",
                    "data-role": "searchlog-page-prev",
                    style: SEARCH_LOG_BUTTON_STYLE,
                    disabled: searchLogCurrentPage <= 1,
                    onClick: () => setModel((m) => ({ ...m, searchLogPage: Math.max(1, searchLogCurrentPage - 1) })),
                  }, en ? "Previous" : "上一页"),
                  React.createElement("span", {
                    "data-role": "searchlog-page-indicator",
                    style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-secondary)", whiteSpace: "nowrap" },
                  }, en ? `Page ${searchLogCurrentPage} / ${searchLogFilteredTotalPages}` : `第 ${searchLogCurrentPage} / ${searchLogFilteredTotalPages} 页`),
                  React.createElement("button", {
                    className: "sc-button sc-button-secondary",
                    type: "button",
                    "data-role": "searchlog-page-next",
                    style: SEARCH_LOG_BUTTON_STYLE,
                    disabled: searchLogCurrentPage >= searchLogFilteredTotalPages,
                    onClick: () => setModel((m) => ({ ...m, searchLogPage: Math.min(searchLogFilteredTotalPages, searchLogCurrentPage + 1) })),
                  }, en ? "Next" : "下一页"),
                )
              : null,
          ),
        );
      })() : null;
      // #231（Refs #231，SRH-005 目检三驳 / ⑧b）：独立遮罩详情弹层（列表视图化后回归默认 z-1000，
      // 复用 .sc-confirm-backdrop / .sc-dialog / .sc-confirm-close；三条关闭路：×/遮罩/Esc；面板内点击阻断冒泡）。
      const searchLogDetailModal = searchLogDetailModalOpen ? (() => {
        const isFetchDetail = searchLogDetailEntry.kind === "fetch";
        const rec = searchLogDetailEntry.rec;
        const hops = Array.isArray(rec && rec.hops) ? rec.hops : [];
        const attempts = Array.isArray(rec && rec.attempts) ? rec.attempts : [];
        const endCode = rec && typeof rec.end === "string" ? rec.end : "";
        const endLabel = searchLogEndLabelOf(endCode);
        const recMs = rec && typeof rec.ms === "number" && Number.isFinite(rec.ms) ? rec.ms : 0;
        const tsLabel = formatSearchLogTime(rec && rec.ts);
        const titleQueryText = isFetchDetail
          ? (rec && typeof rec.url === "string" && rec.url !== "" ? rec.url : (en ? "(Invalid or empty URL)" : "（空/无效 URL）"))
          : ((rec && typeof rec.q === "string" ? rec.q : "") || (en ? "(Empty query)" : "（空查询）"));
        const bodyBytes = rec && typeof rec.bodyBytes === "number" && Number.isFinite(rec.bodyBytes) ? rec.bodyBytes : 0;
        const searchHeaders = en ? SEARCH_LOG_TABLE_HEADERS_EN : SEARCH_LOG_TABLE_HEADERS;
        const fetchHeaders = en ? FETCH_LOG_TABLE_HEADERS_EN : FETCH_LOG_TABLE_HEADERS;
        return React.createElement("div", {
          className: "sc-confirm-backdrop",
          "data-role": "searchlog-detail-backdrop",
          onClick: closeSearchLogDetail,
        },
          React.createElement("div", {
            role: "dialog",
            "aria-modal": "true",
            "aria-labelledby": "sc-searchlog-detail-title",
            className: "sc-dialog",
            "data-role": "searchlog-detail-panel",
            "data-log-kind": searchLogDetailEntry.kind,
            "data-record-id": searchLogDetailRecId,
            tabIndex: -1,
            ref: searchLogDetailDialogRef,
            onKeyDown: onSearchLogDetailKeyDown,
            onClick: (ev) => { ev?.stopPropagation?.(); },
            style: { ...SEARCH_LOG_DETAIL_DIALOG_STYLE, position: "relative", outline: "none", boxShadow: "0 12px 40px rgba(0, 0, 0, 0.28)" },
          },
            React.createElement("div", {
              style: { display: "flex", alignItems: "center", gap: "12px", paddingRight: "28px", minWidth: 0 },
            },
              React.createElement("h2", { id: "sc-searchlog-detail-title", className: "sc-title", style: { flex: "none" } }, en ? "Call Log Details" : "调用记录详情"),
              React.createElement("span", {
                className: "sc-type-badge",
                "data-role": "searchlog-detail-kind-badge",
                "data-log-kind": searchLogDetailEntry.kind,
                style: isFetchDetail ? SEARCH_LOG_KIND_FETCH_BADGE_STYLE : SEARCH_LOG_KIND_SEARCH_BADGE_STYLE,
              }, isFetchDetail ? (en ? "Fetch" : "网页获取") : (en ? "Search" : "搜索")),
              React.createElement("div", {
                style: { maxWidth: "360px", overflow: "hidden", minWidth: 0, flex: "0 1 auto" },
              },
                React.createElement("span", {
                  "data-role": "searchlog-detail-query",
                  style: searchLogMarquee
                    ? {
                        ...SEARCH_LOG_DETAIL_QUERY_BASE_STYLE,
                        maxWidth: "none",
                        width: searchLogMarquee.fullWidth ? `${searchLogMarquee.fullWidth}px` : undefined,
                        overflow: "visible",
                        textOverflow: "clip",
                        "--sc-marquee-shift": `${searchLogMarquee.shift}px`,
                        animationName: "sc-marquee",
                        animationDuration: searchLogMarquee.duration,
                        animationTimingFunction: "linear",
                        animationIterationCount: "infinite",
                        animationDirection: "alternate",
                      }
                    : SEARCH_LOG_DETAIL_QUERY_BASE_STYLE,
                  onMouseEnter: (ev) => {
                    if (searchLogMarquee) return;
                    const el = ev?.currentTarget;
                    if (!el) return;
                    const overflow = (el.scrollWidth || 0) - (el.clientWidth || 0);
                    if (overflow > 0) {
                      const duration = `${Math.max(1, overflow / 60).toFixed(2)}s`;
                      if (el.style && typeof el.style.setProperty === "function") {
                        el.style.setProperty("--sc-marquee-shift", `${overflow}px`);
                        el.style.setProperty("animation-name", "sc-marquee");
                        el.style.setProperty("animation-duration", duration);
                        el.style.setProperty("animation-timing-function", "linear");
                        el.style.setProperty("animation-iteration-count", "infinite");
                        el.style.setProperty("animation-direction", "alternate");
                      } else if (el.style) {
                        el.style["--sc-marquee-shift"] = `${overflow}px`;
                        el.style.animationName = "sc-marquee";
                        el.style.animationDuration = duration;
                        el.style.animationTimingFunction = "linear";
                        el.style.animationIterationCount = "infinite";
                        el.style.animationDirection = "alternate";
                      }
                      setSearchLogMarquee({ shift: overflow, duration, fullWidth: el.scrollWidth });
                    } else {
                      setSearchLogMarquee(null);
                    }
                  },
                  onMouseLeave: (ev) => {
                    const el = ev?.currentTarget;
                    if (el && el.style) {
                      if (typeof el.style.removeProperty === "function") {
                        el.style.removeProperty("--sc-marquee-shift");
                        el.style.removeProperty("animation-name");
                        el.style.removeProperty("animation-duration");
                        el.style.removeProperty("animation-timing-function");
                        el.style.removeProperty("animation-iteration-count");
                        el.style.removeProperty("animation-direction");
                        el.style.removeProperty("transform");
                      } else {
                        el.style["--sc-marquee-shift"] = "";
                        el.style.animationName = "";
                        el.style.animationDuration = "";
                        el.style.animationTimingFunction = "";
                        el.style.animationIterationCount = "";
                        el.style.animationDirection = "";
                        el.style.transform = "";
                      }
                    }
                    setSearchLogMarquee(null);
                  },
                }, titleQueryText),
              ),
            ),
            React.createElement("button", {
              className: "sc-confirm-close",
              type: "button",
              "aria-label": en ? "Close" : "关闭",
              "data-role": "searchlog-detail-close",
              style: { color: "var(--dsw-alias-label-secondary)" },
              onClick: closeSearchLogDetail,
            }, "×"),
            React.createElement("div", { className: "sc-card-info", style: { flexWrap: "wrap" } },
              tsLabel ? React.createElement("span", { className: "sc-type-badge" }, tsLabel) : null,
              React.createElement("span", { className: "sc-type-badge", "data-end": endCode }, endLabel),
              React.createElement("span", { className: "sc-type-badge" }, en ? `Total ${recMs}ms` : `总耗时 ${recMs}ms`),
              isFetchDetail
                ? React.createElement("span", { className: "sc-type-badge", "data-role": "fetchlog-detail-leg" }, fetchLegBadgeText(rec && rec.leg, en))
                : null,
              isFetchDetail
                ? React.createElement("span", { className: "sc-type-badge" }, en ? `Body ${bodyBytes} B` : `正文 ${bodyBytes} 字节`)
                : null,
            ),
            isFetchDetail
              ? React.createElement("table", { "data-role": "searchlog-table", style: SEARCH_LOG_TABLE_STYLE },
                  React.createElement("thead", null,
                    React.createElement("tr", null,
                      ...fetchHeaders.map((hdr) => React.createElement("th", { key: hdr, style: SEARCH_LOG_TH_STYLE }, hdr)),
                    ),
                  ),
                  React.createElement("tbody", null,
                    attempts.length === 0
                      ? React.createElement("tr", null,
                          React.createElement("td", { colSpan: fetchHeaders.length, style: { ...SEARCH_LOG_TD_STYLE, color: "var(--dsw-alias-label-secondary)" } },
                            en ? "No fetch attempts recorded" : "未发起任何获取尝试"),
                        )
                      : attempts.map((att, aIdx) => {
                          const leg = att && att.leg;
                          const kind = fetchLegKindOf(leg);
                          const legRoleLabel = kind === "extractor"
                            ? (en ? "Extractor" : "提取商")
                            : kind === "official-fallback"
                              ? (en ? "Local fetch" : "本机获取")
                              : kind === "official-direct"
                                ? (en ? "Official Direct · 0 Extractor Outbound" : "官方直通·零提取商出网")
                                : (en ? "Not fetched" : "未获取");
                          const supplierType = kind === "extractor" && typeof leg.supplierType === "string" && leg.supplierType !== "" ? leg.supplierType : "—";
                          const entryName = kind === "extractor" && typeof leg.entryName === "string" && leg.entryName !== "" ? leg.entryName : "—";
                          const attEnd = att && typeof att.end === "string" && att.end !== "" ? att.end : "—";
                          const attMs = att && typeof att.ms === "number" && Number.isFinite(att.ms) ? att.ms : 0;
                          return React.createElement("tr", {
                            key: `att-${searchLogDetailRecId}-${aIdx}`,
                            "data-role": "searchlog-hop",
                          },
                            React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, String(aIdx + 1)),
                            React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, legRoleLabel),
                            React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, supplierType),
                            React.createElement("td", { style: { ...SEARCH_LOG_TD_STYLE, maxWidth: "180px" } },
                              React.createElement("span", { className: "sc-card-name", style: SEARCH_LOG_HOP_NAME_STYLE }, entryName),
                            ),
                            React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, attEnd),
                            React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, `${attMs}ms`),
                          );
                        }),
                  ),
                )
              : React.createElement("table", { "data-role": "searchlog-table", style: SEARCH_LOG_TABLE_STYLE },
                  React.createElement("thead", null,
                    React.createElement("tr", null,
                      ...searchHeaders.map((hdr) => React.createElement("th", { key: hdr, style: SEARCH_LOG_TH_STYLE }, hdr)),
                    ),
                  ),
                  React.createElement("tbody", null,
                    ...hops.map((hop, hIdx) => {
                      const hopOut = hop && typeof hop.out === "number" && Number.isFinite(hop.out) ? hop.out : 0;
                      const hopMs = hop && typeof hop.ms === "number" && Number.isFinite(hop.ms) ? hop.ms : 0;
                      const hasKey = hop && isPlainObject(hop.key) && Number.isInteger(hop.key.index) && Number.isInteger(hop.key.size);
                      return React.createElement("tr", {
                        key: `hop-${searchLogDetailRecId}-${hIdx}`,
                        "data-role": "searchlog-hop",
                        "data-entry-id": hop && hop.entryId,
                      },
                        React.createElement("td", { style: { ...SEARCH_LOG_TD_STYLE, maxWidth: "140px" } },
                          React.createElement("span", { className: "sc-card-name", style: SEARCH_LOG_HOP_NAME_STYLE }, (hop && hop.name) || (hop && hop.entryId) || (en ? "Unknown entry" : "未知条目")),
                        ),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, (hop && hop.entryId) ? hop.entryId : "—"),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, (hop && hop.type) ? hop.type : "—"),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, (hop && hop.code) ? hop.code : "—"),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, (hop && hop.path) ? hop.path : "—"),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, `${hopMs}ms`),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, en ? `Outbound ${hopOut}` : `出站 ${hopOut}`),
                        React.createElement("td", { style: SEARCH_LOG_TD_STYLE }, hasKey ? (en ? `Key ${hop.key.index}/${hop.key.size}` : `key ${hop.key.index}/${hop.key.size}`) : "—"),
                        React.createElement("td", { style: { ...SEARCH_LOG_TD_STYLE, whiteSpace: "normal" } }, (hop && hop.reason) ? hop.reason : "—"),
                      );
                    }),
                  ),
                ),
          ),
        );
      })() : null;
      const searchLogConfirmModal = model.searchLogConfirmClear ? React.createElement("div", { className: "sc-confirm-backdrop" },
        React.createElement("div", {
          role: "alertdialog",
          "aria-modal": "true",
          "aria-labelledby": "sc-searchlog-confirm-title",
          "aria-describedby": "sc-searchlog-confirm-desc",
          className: "sc-dialog sc-confirm",
          tabIndex: -1,
          ref: confirmDialogRef,
          onKeyDown: onSearchLogConfirmKeyDown,
        },
          React.createElement("h2", { id: "sc-searchlog-confirm-title", className: "sc-confirm-title" }, en ? "Clear Call Log?" : "清空调用记录?"),
          React.createElement("p", { id: "sc-searchlog-confirm-desc", className: "sc-confirm-desc" },
            en
              ? `${SEARCH_LOG_CLEAR_SCOPE_EN}; this only removes locally saved call history and does not affect tool configurations or credentials.`
              : `${SEARCH_LOG_CLEAR_SCOPE_ZH}；此操作仅清理本地保存的历史记录，不影响搜索与网页获取配置及凭据。`),
          React.createElement("button", { className: "sc-confirm-close", type: "button", "aria-label": en ? "Close" : "关闭", disabled: locked, onClick: closeSearchLogConfirm }, "×"),
          React.createElement("div", { className: "sc-confirm-actions" },
            React.createElement("button", { className: "sc-button sc-button-secondary", type: "button", disabled: locked, onClick: closeSearchLogConfirm }, en ? "Cancel" : "取消"),
            React.createElement("button", {
              className: "sc-button-danger sc-delete-confirm",
              type: "button",
              "data-role": "searchlog-confirm-clear",
              disabled: locked,
              onClick: clearSearchLog,
            }, en ? "Confirm Clear" : "确认清空"),
          ),
        ),
      ) : null;
      return React.createElement("div", { "data-plugin-id": PROVIDER_ID, "data-slot": SECTION_SLOT },
      React.createElement("section", {
        className: "sc-panel",
        style: { ...primaryTextStyle, fontFamily: "inherit" },
      },
        React.createElement("style", { "data-sc-style": "panel" }, PANEL_CSS),
        ...(searchLogListOpen
          ? [searchLogView, searchLogDetailModal, searchLogConfirmModal]
          : [
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
          React.createElement("h3", { className: "sc-title" }, SECTION_TITLE),
          React.createElement("button", {
            className: "sc-button sc-button-secondary",
            type: "button",
            "data-role": "searchlog-open",
            ref: (el) => { if (el) searchLogListTriggerRef.current = el; },
            style: SEARCH_LOG_BUTTON_STYLE,
            onClick: (ev) => {
              searchLogListTriggerRef.current = ev?.currentTarget ?? null;
              setModel((m) => ({ ...m, searchLogListOpen: true }));
            },
          }, en ? "Call Log" : "调用记录"),
        ),
        React.createElement("p", { className: "sc-description" }, "搜索工具按列表顺序依次尝试，前一个失败时回退到下一个。"),
        // SET-007：节级反馈槽（成功/错误/冲突互斥），位于标题与描述之后、卡片列表之前；面板底部零状态节点。
        savedNode,
        sectionErrorNode,
        // #264（Refs #221/#262，用户 2026-12-09 目检直令）：「DeepSeek 官方 API 使用官方搜索」开关行与
        // 「接管网页获取」开关行并为一行——两主开关同行左右并排（官方搜索在左、接管在右），接管行整体
        // 迁移腾出的一行高度回收。复用 #262 network-timing-rows 合并行同款家族最小 wrapper（inline-style
        // flex+gap 12px+flexWrap，窄容器换行=同既有纪律；零新 CSS 规则/选择器/token，PANEL_CSS 白名单
        // 红线零触碰）；两行内部逐字段零动——行类/标签/开关/「?」helpTip 原位原状不合并。
        React.createElement("div", { "data-role": "official-takeover-rows", style: { display: "flex", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" } },
        // #209（Refs #209，用户实机目检直令）：常驻 hint p 退役→「?」tooltip（仅载体换层，措辞字符逐字
        // 承 OFFICIAL_HELP_TEXT=原文，注册册+ft-209 L2 对账）。定位承 #161「信任所有 PAC」行定版：行 inline
        // position:relative、锚点 inline static → 气泡恒挂列内零越位；三段式序=开关、文案、tooltip（用户口径）。
        // .sc-official-row 版式零动（oracle A-027 computed flex/column/gap 8 钉）——column 流下「?」须与 label
        // 同包裹行才居标签文本右侧（inline flex 三件套，零新 CSS 规则，lead 裁决 timeout 行同法；label 包开关
        // 结构零动，「?」在 label 元素之外）。
        React.createElement("div", { className: "sc-official-row", style: { position: "relative" } },
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
        React.createElement("label", { className: "sc-switch sc-official-switch" },
          React.createElement("input", {
            className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": model.draft.useOfficial,
            "aria-label": "DeepSeek 官方 API 使用官方搜索", "data-role": "official-toggle", disabled: locked,
            checked: model.draft.useOfficial,
            onChange: (ev) => officialToggleChange(ev),
          }),
          React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
          React.createElement("span", { className: "sc-switch-label" }, "DeepSeek 官方 API 使用官方搜索"),
        ),
        helpTip({
          text: OFFICIAL_HELP_TEXT,
          buttonRole: "official-help", bubbleRole: "official-help-disclosure", bubbleId: "sc-official-help-disclosure",
          anchorStyle: { position: "static" },
          open: model.officialHelpOpen,
          setOpen: (v) => setModel((m) => ({ ...m, officialHelpOpen: v })),
        }),
        )),
        // #262（Refs #221，用户 2026-12-08 截图直令；#264 移装，用户 2026-12-09 目检直令）：卡面
        // 「接管网页获取」主开关行——位置=「DeepSeek 官方 API 使用官方搜索」行右边同行（两主开关一行
        // 左右并排，同容器见上方 #264 wrapper；原 #262 居官方行正下方，本包整体迁移、腾位回收）。
        // 行制式逐字段照搬上方 SET-005 官方开关行家族（.sc-official-row
        // 行类复用零新 CSS 规则/零新 token、行 relative＋锚点 static 定版、开关/文案/tooltip 三段序、
        // aria-label=可见标签字节）；标签字节=「接管网页获取」与 docs/user/fetch-takeover.md §1 逐字一致
        // （文档先按此口径写好，本控件兑现文档，零返工）。渲染门=常显：FT-003 缺省不接管是全局行为、
        // 不依赖条目形态（零条目/无能力类型在场时开关照在，拨开无条目=半开直通链未配置，§1 行为表②③
        // 纸面格），主门不设条目判据；供应商相关披露在条目「用于获取网页」气泡，本行气泡供应商无关。
        React.createElement("div", { className: "sc-official-row", style: { position: "relative" } },
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
        React.createElement("label", { className: "sc-switch sc-official-switch" },
          React.createElement("input", {
            className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": model.draft.takeover,
            "aria-label": "接管网页获取", "data-role": "takeover-toggle", disabled: locked,
            checked: model.draft.takeover,
            onChange: (ev) => takeoverToggleChange(ev),
          }),
          React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
          React.createElement("span", { className: "sc-switch-label" }, "接管网页获取"),
        ),
        helpTip({
          text: TAKEOVER_HELP_TEXT,
          buttonRole: "takeover-help", bubbleRole: "takeover-help-disclosure", bubbleId: "sc-takeover-help-disclosure",
          anchorStyle: { position: "static" },
          // #266（Refs #262/#264）：本位点=official-takeover-rows 双开关行右半行（#264 移装，渲染期
          // 列位静态已知）——气泡右锚，左锚展开越卡片右缘被裁（用户真机截图例二）。
          align: "right",
          open: model.takeoverHelpOpen,
          setOpen: (v) => setModel((m) => ({ ...m, takeoverHelpOpen: v })),
        }),
        )),
        ), // #264 official-takeover-rows wrapper 收尾（官方搜索行＋接管行同容器同行）
        // #262（Refs #221，用户 2026-12-08 截图直令·lead C 裁决）：「回退超时（毫秒）」输入行与
        // 「直连握手超时」select 行并为一行——两行同为网络计时配置（搜索总预算/建连独立计时），
        // 一行双字段腾出上方「接管网页获取」开关行高度（卡面总行数不增）。复用排查与差异理由
        // （#161 复用优先纪律）：卡面/编辑器无「一行双字段」现成家族——编辑器恒 .sc-field 一字段
        // 一行纵排；卡面 .sc-timeout-row/.sc-official-row 为 column 行栈；.sc-pin-row 与
        // .sc-escalation-proxy 是「开关+标签」「输入+按钮」同行非双字段容器——确无可逐字段照搬者，
        // 采最小 wrapper：inline-style flex 行（承 #209/#161 inline flex 三件套家族、gap 12px 承
        // .sc-panel 纵向 gap 既有数值、flexWrap 窄容器自动换行），零新 CSS 规则/选择器/token
        // （searchlog-panel-218 PANEL_CSS 白名单红线零触碰）。两行内部逐字段零动（行类/标签/输入
        // 控件/「?」helpTip 原位原状不合并，ft-209 timeout/handshake 位点与 B-017 提交语义零变）；
        // 全局代理四行区块零触碰。
        React.createElement("div", { "data-role": "network-timing-rows", style: { display: "flex", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" } },
        // SET-006：超时输入（B-017）——失焦/回车 且 值变化且合法 才落盘（仅 timeoutMs 键）。
        // #209（Refs #209）：常驻 hint p 退役→「?」tooltip（措辞字符逐字承 TIMEOUT_HELP_TEXT，ft-209 L2 对账）；
        // 承「全局代理」区块标题行形态：label 与「?」同包裹行（inline flex 三件套 gap 8，零新 CSS 规则），
        // 锚点沿用家族默认 position:relative（气泡贴「?」下方=标题行同款定位），label htmlFor 结构零动。
        React.createElement("div", { className: "sc-timeout-row", "data-role": "timeout" },
          React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
            React.createElement("label", { className: "sc-timeout-label", htmlFor: "sc-timeout-input" }, "回退超时（毫秒）"),
            helpTip({
              text: TIMEOUT_HELP_TEXT,
              buttonRole: "timeout-help", bubbleRole: "timeout-help-disclosure", bubbleId: "sc-timeout-help-disclosure",
              open: model.timeoutHelpOpen,
              setOpen: (v) => setModel((m) => ({ ...m, timeoutHelpOpen: v })),
            }),
          ),
          React.createElement("input", {
            id: "sc-timeout-input", className: "sc-input", type: "number", min: "1", step: "1", inputMode: "numeric",
            "data-role": "field", "data-field": "timeoutMs", disabled: locked,
            "aria-invalid": timeoutInvalid || undefined, // 二轮修复（B-017）：非法值输入框自证（与节级 alert 并行）
            value: model.draft.timeoutText,
            onChange: (ev) => {
              if (lockRef.current) return;
              setModel((m) => ({ ...m, sectionError: null, draft: { ...m.draft, timeoutText: ev.target.value } }));
              syncGlobalCache(model, ev.target.value); // SET-008：超时草稿入缓存
            },
            onBlur: timeoutCommit,
            onKeyDown: (ev) => { if (ev.key === "Enter") { ev.preventDefault?.(); timeoutCommit(ev); } }, // 二轮修复：回车提交同样取实时 DOM 值
          }),
        ),
        // #196（Refs #195/#196）：握手闸三态 select（SET-006 家族位=全局超时行与全局代理区块之间）——
        // 拨动即单键离散提交（官方开关/PAC 开关同款）；选项标签中文、取值英文标识符（NAM-002）。
        // #209（Refs #209）：常驻 hint p 退役→「?」tooltip（措辞字符逐字承 HANDSHAKE_HELP_TEXT，ft-209 L2 对账）；
        // label 与「?」同包裹行，形态承超时行（同款 inline flex 三件套，零新 CSS 规则）。
        React.createElement("div", { className: "sc-timeout-row sc-handshake-row", "data-role": "handshake-timeout-row" },
          React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
            React.createElement("label", { className: "sc-timeout-label", htmlFor: "sc-handshake-select" }, "直连握手超时"),
            helpTip({
              text: HANDSHAKE_HELP_TEXT,
              buttonRole: "handshake-help", bubbleRole: "handshake-help-disclosure", bubbleId: "sc-handshake-help-disclosure",
              // #266（Refs #262/#264）：本位点=network-timing-rows 双列第二列（渲染期列位静态已知）——
              // 气泡右锚，左锚展开越卡片右缘被裁（用户真机截图例一）。
              align: "right",
              open: model.handshakeHelpOpen,
              setOpen: (v) => setModel((m) => ({ ...m, handshakeHelpOpen: v })),
            }),
          ),
          React.createElement("select", {
            id: "sc-handshake-select", className: "sc-input sc-select-input",
            "data-role": "handshake-timeout", disabled: locked,
            "aria-label": "直连握手超时闸",
            value: model.handshakeMode,
            onChange: (ev) => { commitHandshake(String(ev.target.value)); },
          },
            ...HANDSHAKE_TIMEOUT_MODES.map((mode) => React.createElement("option", {
              key: mode, value: mode, "data-role": "handshake-option",
            }, mode === "off" ? "关闭" : mode === "relaxed" ? "宽松 3 秒" : "紧张 1 秒")),
          ),
        ),
        ), // #262 network-timing-rows wrapper 收尾（两网络计时行同容器同行）
        // #302（Refs #302，SET#302 修订注＋二改注）：全局区「并行搜索区块」三控件——家族位=全局超时
        // 行区（network-timing-rows）与全局代理区块（PX-011）之间。二改（2026-12-16 维护者目检拍板）：
        // 三控件合并同一行——复用 #262 network-timing-rows 合并行最小 wrapper 同款（inline-style flex＋
        // gap 12px＋flexWrap 窄容器换行；零新 CSS 规则/选择器/token，PANEL_CSS 白名单红线零触碰）；
        // 文档序不变（模式 select→并行上限→快停门槛）。行结构复用三段式行与离散控件单键落盘纪律
        // （select=commitHandshake/commitParallel 同款骨架、数字输入=timeoutCommit 同款 onBlur 提交）；
        // 键契约与校验=PARA-006（src/config.js 读闸同形镜像，fieldFamily="parallel"）。数字键草稿
        // 文本不入 draftCache（SET-008 全局记录=timeoutText 单键——本包零触碰，活值经 parallelNumRef）。
        // 真机几何修复（lead 裁决 2026-12-16，run1 实测 spread=74px 第三控件换行）：.sc-panel
        // max-width:720px（实容器≈559px）＋.sc-timeout-row .sc-input 固定 240px ⇒ 三列最小需求宽
        // 3×240+2×12=744px＞容器——二改注②「宽度收窄」缺位。修＝行内 inline-style 收窄（零新 CSS
        // 规则，PANEL_CSS 白名单零触碰；只动并行区块，#262 家族本体零触碰）：三子项 flex:1 1 auto＋
        // minWidth:0（破内容最小宽，flex 收缩至三列≈178px 可行）；控件本体 width:100%＋maxWidth:240
        // （select 与 input 同款——行内样式压过 .sc-timeout-row .sc-input 的 240px 定宽）。
        React.createElement("div", { "data-role": "parallel-rows", style: { display: "flex", alignItems: "flex-start", gap: "12px", flexWrap: "wrap" } },
          React.createElement("div", { className: "sc-timeout-row", "data-role": "parallel-row", style: { flex: "1 1 auto", minWidth: 0 } },
            React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
              React.createElement("label", { className: "sc-timeout-label", htmlFor: "sc-parallel-select" }, "并行搜索"),
              helpTip({
                text: PARALLEL_HELP_TEXT,
                buttonRole: "parallel-help", bubbleRole: "parallel-help-disclosure", bubbleId: "sc-parallel-help-disclosure",
                open: model.parallelHelpOpen,
                setOpen: (v) => setModel((m) => ({ ...m, parallelHelpOpen: v })),
              }),
            ),
            React.createElement("select", {
              id: "sc-parallel-select", className: "sc-input sc-select-input",
              "data-role": "parallel", "data-field": "parallel", disabled: locked,
              "aria-label": "并行搜索",
              value: model.parallelMode,
              onChange: (ev) => { commitParallel(String(ev.target.value)); },
              style: { width: "100%", maxWidth: 240 },
            },
              ...PARALLEL_MODES.map((mode) => React.createElement("option", {
                key: mode, value: mode, "data-role": "parallel-option",
              }, mode === "off" ? "关闭" : mode === "auto" ? "智能判断" : "始终并行")),
            ),
          ),
          // #302 二改注③：并行上限＝下拉 select（数字输入退役，data-field 寻址面不变）——选项集渲染期
          // 派生（渲染零写）：N=池计数面同源判据（parallelPoolReadyCount，entryStatusState "ready" 同判据）；
          // 盘上已存值∉选项集且 1–5→追加枚回显选中（不偷改配置）；选中值取 model.parallelMaxSel
          // （load 投影/乐观位/失败回滚位——commitParallelMax 提交路）。
          React.createElement("div", { className: "sc-timeout-row", "data-role": "parallel-max-row", style: { flex: "1 1 auto", minWidth: 0 } },
            React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
              React.createElement("label", { className: "sc-timeout-label", htmlFor: "sc-parallel-max-select" }, "并行上限"),
              helpTip({
                text: PARALLEL_MAX_HELP_TEXT,
                buttonRole: "parallel-max-help", bubbleRole: "parallel-max-help-disclosure", bubbleId: "sc-parallel-max-help-disclosure",
                open: model.parallelMaxHelpOpen,
                setOpen: (v) => setModel((m) => ({ ...m, parallelMaxHelpOpen: v })),
              }),
            ),
            React.createElement("select", {
              id: "sc-parallel-max-select", className: "sc-input sc-select-input",
              "data-role": "field", "data-field": "parallelMaxProviders", disabled: locked,
              value: model.parallelMaxSel,
              onChange: (ev) => { commitParallelMax(String(ev.target.value ?? "")); },
              style: { width: "100%", maxWidth: 240 },
            },
              ...parallelMaxOptionsOf(parallelPoolReadyCount(model), effParallelNumOf(model, "parallelMaxProviders")).options.map((v) =>
                React.createElement("option", {
                  key: v === PARALLEL_MAX_NO_CAP_VALUE ? "parallel-max-nocap" : v, value: v, "data-role": "parallel-max-option",
                }, v === PARALLEL_MAX_NO_CAP_VALUE ? "不封顶" : v),
              ),
            ),
          ),
          React.createElement("div", { className: "sc-timeout-row", "data-role": "parallel-min-row", style: { flex: "1 1 auto", minWidth: 0 } },
            React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
              React.createElement("label", { className: "sc-timeout-label", htmlFor: "sc-parallel-min-input" }, "快停门槛（可选）"),
              helpTip({
                text: PARALLEL_MIN_HELP_TEXT,
                buttonRole: "parallel-min-help", bubbleRole: "parallel-min-help-disclosure", bubbleId: "sc-parallel-min-help-disclosure",
                // #313（Refs #302，SET#302 二改注④子注）：本位点=parallel-rows 第三列（右列位点，
                // 渲染期列位静态已知）——气泡右锚，左锚展开越面板可视界被裁（维护者真机目检
                // 2026-12-16；#266 右侧对齐家族同款，与 #262 handshake/#264 takeover 字面字节同）。
                align: "right",
                open: model.parallelMinHelpOpen,
                setOpen: (v) => setModel((m) => ({ ...m, parallelMinHelpOpen: v })),
              }),
            ),
            React.createElement("input", {
              id: "sc-parallel-min-input", className: "sc-input", type: "number", min: "1", step: "1", inputMode: "numeric",
              "data-role": "field", "data-field": "parallelMinResults", disabled: locked,
              placeholder: "留空 = 关闭",
              value: model.parallelMinText,
              style: { width: "100%", maxWidth: 240 },
              onChange: (ev) => {
                if (lockRef.current) return;
                const v = String(ev.target.value ?? "");
                parallelNumRef.current.min = v;
                setModel((m) => ({ ...m, sectionError: null, parallelMinText: v }));
              },
              onBlur: (ev) => parallelNumCommit("parallelMinResults", "min", ev),
              onKeyDown: (ev) => { if (ev.key === "Enter") { ev.preventDefault?.(); parallelNumCommit("parallelMinResults", "min", ev); } },
            }),
          ),
        ),
        // PX-011（Refs #88）+ #142 修订注③（用户复验裁决）：全局代理区块=地址输入（只写不回显）+
        // 「保存」唯一路径（语法门→写闸预检→凭据先写→mutate）+ 状态面（仅脱敏 scheme://host:port）+
        // PX-013 常驻披露文本。总闸开关退役：面板对 proxyEscalation 零写；存量显式 false 为隐藏兼容
        // 读面、仍全局生效（PR 记录在册风险）。面板对代理零连通性探测。
        React.createElement("div", { className: "sc-escalation-row" },
          // #120 PX-013 + #142 + #145 修订注二②：区块首行=「全局代理」标题+「?」；披露全文逐字迁入
          // 悬浮 tooltip（hover/focus 呈现，零布局位移），列位内长文取消；其余零动。
          React.createElement("div", { className: "sc-escalation-title" },
            React.createElement("span", { className: "sc-field-label" }, "全局代理"),
            // #209（Refs #209）：家族形逐点零动迁入单一来源 helpTip（原内联模板复刻删除；行为、data-role/id 零变）。
            helpTip({
              text: GLOBAL_PROXY_HELP_TEXT,
              buttonRole: "global-proxy-help", bubbleRole: "escalation-disclosure", bubbleId: "sc-global-proxy-disclosure",
              open: model.globalHelpOpen,
              setOpen: (v) => setModel((m) => ({ ...m, globalHelpOpen: v })),
            }),
          ),
          React.createElement("div", { className: "sc-escalation-proxy" },
            React.createElement("input", {
              className: "sc-input", type: "text", inputMode: "url", autoComplete: "off", spellCheck: false,
              "data-role": "global-proxy-input", disabled: locked,
              "aria-label": "全局代理地址（只写不回显）",
              placeholder: "全局代理地址（http(s)://host:port，凭据只写不回显）",
              value: model.globalProxyText ?? "",
              onChange: updateGlobalProxyText,
            }),
            React.createElement("button", {
              className: "sc-button sc-button-secondary", type: "button", "data-role": "escalation-save",
              disabled: locked, onClick: commitEscalation,
            }, "保存"),
            React.createElement("p", { className: "sc-escalation-status", "data-role": "global-proxy-status", role: "status" },
            gpRef ? gpStatusText : "未配置（保存全局代理地址后，失败的条目才会自动经全局代理重试）"),
          ),
          model.escalationError ? React.createElement("p", {
            className: "sc-status-node", "data-role": "save-error", "data-state": "error", role: "alert",
          }, model.escalationError.text) : null,
          // OSB-004（Refs #152）+ #156 + #161 四轮（Refs #161，用户直令定版）：逐字复刻编辑器「自动全局
          // 代理」行同款三段式=开关·短标签·?；气泡零内联（类默认 left:0/top:100%+6px），定位面提升到整行
          // （行 position:relative、锚点转 static）→ 气泡恒挂 [列左缘, 列左缘+340]、顶边贴行下方 6px：
          // 永不越列（下限 340px，优于官方标题气泡的 396px 下限）、不飘、不被遮（z-index 30 同官方）。
          // 三轮弯路账：一版内容宽行锚点距列缘 147px 右展越列；二版 ? 甩列右缘气泡飘离标签；三版擅改
          // 开关位序被否。顺序 = 用户口径：开关、文案、tooltip。
          React.createElement("div", { className: "sc-pin-row", style: { position: "relative" } },
            React.createElement("label", { className: "sc-pin-retry-switch" },
              React.createElement("input", {
                className: "sc-switch-input", type: "checkbox", role: "switch", "aria-checked": model.pacUnlocked,
                "aria-label": "信任所有 PAC：无 OS 级隔离时也求值远程 PAC 脚本", "data-role": "pac-unsandboxed-toggle", disabled: locked,
                checked: model.pacUnlocked,
                onChange: (ev) => commitPacUnsandboxed(ev.target.checked),
              }),
              React.createElement("span", { className: "sc-switch-track", "aria-hidden": "true" }),
            ),
            React.createElement("span", { className: "sc-field-label" }, "信任所有 PAC"),
            // #209（Refs #209）：家族形逐点零动迁入单一来源 helpTip；#161 定版定位面保留=行 inline
            // position:relative（上方）＋锚点 inline position:static（下方 anchorStyle）——气泡恒挂列内。
            helpTip({
              text: PAC_UNSANDBOXED_HELP_TEXT,
              buttonRole: "pac-help", bubbleRole: "pac-unsandboxed-help", bubbleId: "sc-pac-unsandboxed-disclosure",
              anchorStyle: { position: "static" },
              open: model.pacHelpOpen,
              setOpen: (v) => setModel((m) => ({ ...m, pacHelpOpen: v })),
            }),
          ),
        ),
        // #208＋#210（Refs #208 #210）：父级身份提示行·品牌优先重写——用户裁决（2026-12-03）呈现收缩：
        // 内部 ID 撤出用户面（#210：card-entry-id 徽标已整元素删除，本行不再提及徽标）；「search-chain
        // 被当改名漏网」误解（#208）由文案正面消除——商标「千帆 FleetSeek」主语在前，search-chain
        // 定性为宿主配置行契约 ID（NAM-002 红线值原样、历史契约值），不随显示名变化；条目↔YAML
        // 映射细节收进 docs/user/entry-identity.md。元素/className/data-role 保持在场非空
        //（oracle B-014 家族形态兼容依赖提示行在场非空）。持久卡片在场才渲染（空列表零输出，
        // 空态既有形状/V3-1 钉不回归），复用 sc-official-hint 家族形（零新 CSS 规则、零新组件族）。
        // 纯读呈现，零写路径、零新增持久化键。
        cardNodes.length ? React.createElement("p", { className: "sc-official-hint", "data-role": "provider-identity-hint" },
          "千帆 FleetSeek 的搜索工具统一注册在宿主：宿主配置行的契约 ID 是 search-chain——历史契约值，不会随显示名变化。条目与 cordis.patch.yml 的对应关系见 docs/user/entry-identity.md。") : null,
        // v3 用户反馈（V3-1 无占位行）：空状态判据=已持久条目视图（有效列表）——新建编辑器开启期间
        // 草稿含幽灵行，但持久视图仍空 → 空状态与新建编辑器同屏呈现（列表恒等于持久视图）。
        effectiveEntriesOf(model).length === 0 ? React.createElement("p", { "data-role": "empty-state", style: secondaryTextStyle }, "还没有配置搜索工具，点击下方「添加搜索工具」添加第一条。") : null,
        cardNodes.length ? React.createElement("div", { className: "sc-card-list" }, ...cardNodes) : null,
        // V5-2：添加入口原位成表单——新增表单（幽灵编辑器）渲染于入口原位，替换入口本身；
        // V5-3：表单打开期间添加按钮不渲染（互斥），关闭后恢复。持久条目编辑器仍在归属卡片内（cardNodes），零重复。
        React.createElement("div", { className: "sc-add-block" },
          editorIsCreate
            ? editor
            : React.createElement("div", { className: "sc-add-actions" },
                React.createElement("button", {
                  className: "sc-add-button", type: "button", "data-role": "add-tool", disabled: locked,
                  ref: (el) => { addButtonRef.current = el; },
                  onClick: (ev) => { if (!locked) addEntry(ev.currentTarget ?? null); },
                }, "＋ 添加搜索工具"),
              ),
        ),
        confirm,
        ]),
      ));
    }

    // 内联纯函数面（validate/toOps + SET-008 缓存纯函数 draftCacheApply），测试经此访问。
    // #175 条目4：merge 已摘除（见 contract 定义注）。
    SettingsPanel.contract = contract;


    return {
      inject: ["slots", "locale"], // #118：locale 为宿主语言面（live 服务目录在列，README 例证 inject ['locale']）
      /**
       * 挂载「千帆 FleetSeek」设置区（SET-001）——配置入口唯一。
       * sidebar 导航行品牌分语言（#118）：label 经 ctx.locale 取当前语言。
       * @param {{
       *   slots: {
       *     inject(slot: string, factory: () => (() => void)): () => void,
       *     register(registration: object, Component: (props: object) => unknown): () => void,
       *   },
       *   locale?: {
       *     getSnapshot(): { active: string },
       *     subscribe(fn: () => void): () => void,
       *   },
       *   effect(fn: () => (() => void)): void,
       * }} ctx
       */
      apply(ctx) {
        const key = ctx.slots;
        if (mounted.has(key)) return; // 幂等：重复 apply 不双 inject
        mounted.set(key, true);

        // #118 契约（ui-settings contract/slots.ts 原文）：label 是 registrant-local 显示文本，
        // 「the registrant re-registers with fresh text on locale change, so the shell never
        // subscribes locale state; the ledger bump doubles as the shell's re-render trigger」
        // ——语言切换时注销+重注册制造 ledger bump；label 同时保持函数形读当前值，双通道幂等。
        const registerSection = () => {
          const PanelComponent = (props) => SettingsPanel({ ...(props || {}), locale: (props && props.locale) !== undefined ? props.locale : (ctx && ctx.locale) });
          PanelComponent.contract = contract;
          return ctx.slots.register(
            { name: SECTION_SLOT, id: PROVIDER_ID, order: SECTION_ORDER, label: () => sectionLabel(ctx) },
            PanelComponent,
          );
        };
        const offSection = ctx.slots.inject(SECTION_SLOT, () => {
          let offRegister = registerSection();
          const offLocale =
            ctx.locale && typeof ctx.locale.subscribe === "function"
              ? ctx.locale.subscribe(() => {
                  offRegister();
                  offRegister = registerSection();
                })
              : null;
          return () => {
            if (offLocale) offLocale();
            offRegister();
          };
        });

        // 卸载语义（DSH-001）：撤销懒挂载并清除幂等键；重复调用无副作用。
        ctx.effect(() => () => {
          offSection();
          mounted.delete(key);
        });
      },
    };
  },
});
})();
