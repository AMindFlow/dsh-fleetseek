# 网页搜索链设置

本规格定义 DSH 设置面板中的搜索工具配置区域。布局参考模型设置的列表和编辑入口，使用宿主主题和设置控件。

## SET-001 设置入口与列表

- **要求** 安装并启用插件后，DSH「设置」必须出现「网页搜索链」区域。区域顶端显示 [SET-005](#set-005-deepseek-官方搜索开关) 的开关。下方由上到下显示可拖动的工具卡片，卡片显示名称、类型、配置状态及启用开关，并提供编辑和移除入口。列表末尾提供「添加搜索工具」。新配置的工具列表为空，空状态引导添加。
- **来源** [用户提供的模型设置截图和新版设置面板要求 R9](../../project/requirements.md)。
- **验收** 从 DSH 设置进入「网页搜索链」。验证空状态、添加入口和首张卡片。切换宿主主题，核对标签、开关和状态可读，且能辨别缺少 key 与已关闭。
- 修订注（草案，裁决日期 2026-11-29）：本区域的显示名（`src/settings/catalog.js` 的 `SECTION_TITLE`）经 #102 gate-1 用户裁决（PR #106 审阅评论，用户三裁＋lead 五裁）由「网页搜索链」改为「千帆 FleetSeek」（组合展示口径，以通顺取舍并留痕；见 [naming-copy.md](naming-copy.md) NAM-003 术语统一与 NAM-005 冲突裁决记录，O-7）。区域 `id`、配置命名空间与槽名原样不动（NAM-002 红线）；oracle 导航匹配串仅按该裁决最小同步豁免，逐处 diff 见实施 PR（Refs #102）。原条文保持原文可读，本注为该区域现行显示名的唯一解释；验证见 test/settings-panel-v02.test.js 与 test/settings-client-wire.test.js 的 SET-001 用例。
- 修订注②（草案，日期 2026-11-29，用户反馈 Refs #118）：sidebar 导航条目位的品牌按宿主语言分语言——设置抽屉左侧本区条目（`settings.section` 的 `label`）中文环境显示「千帆」、非中文显示「FleetSeek」（条目位窄空间，组合名挤占行宽）；**面板内标题位仍为组合名「千帆 FleetSeek」不动**（O-2 组合展示裁决继续有效）。区域 `id`/命名空间/槽名原样（NAM-002 红线）；语言源＝宿主语言面 `ctx.locale`（`inject: ["slots","locale"]`，`@deepseek-ai/dsh-client-locale`，live 服务目录在列、随 client tree 恒挂载），不造第二套语言状态，语言面缺席退化组合名。契约：语言切换由 registrant 携新文本重注册产生 ledger bump（宿主 ui-settings `contract/slots.ts` 原文）。oracle 导航匹配串按 O-7 同域再豁免最小同步（五处 `navClick` 串三形态顺序尝试＋锚定正则加「千帆|FleetSeek」两精确字面分支、不新增 `\s`；逐处 diff 见实施 PR，FT-009#6 哈希重新计算并锁定）；验证见 test/settings-brand-locale-118.test.js 两语言分支锁定断言。

## SET-002 增加、编辑与停用

- **要求** 添加工具时必须可选[首期目录](providers.md#cat-001-首期类型)，保存后该条目追加到末尾并启用。用户可单独编辑条目的名称、凭据、适用的模型或模式及网络设置。每个条目有稳定身份，同一种类型可添加多个独立实例。关闭条目须保留它的配置和位置，重新开启后在原位置参与搜索。移除条目只移除此处配置，复用的宿主凭据不得被移除。
- **来源** [用户补充的多条目与停用要求 R9](../../project/requirements.md)。
- **验收** 添加两个相同类型和一个不同类型的工具。编辑其中一条，验证另外两条配置未改变。关闭、重开、移除并重新打开设置，核对对应条目的位置、开关及其余条目。选择 Bing RSS 时编辑器无需填写 key。
- 修订注（草案，裁决日期 2026-12-02，Refs #194）：「稳定身份」的呈现面显性化（issue 正文记录的痛点＝用户把父级行 id `search-chain` 误当条目 ID，卡片与 YAML `entries[].id` 对不上号）。面板两级区分：卡列表正上方父级提示行（`data-role="provider-identity-hint"`，复用 `sc-official-hint` 家族形，持久卡片在场才渲染、空态形状不动）＋每卡条目 ID 徽标（`data-role="card-entry-id"`，复用 `sc-type-badge` 家族形——池规模徽标复用先例；子序＝既有徽标组后、状态点前，pac-unsandboxed-badge 同形先例，oracle A-061「name→badges→status dot」兼容）。标识符（行 id/ns `search-chain`、条目 id 值）英文原样、解释中文（NAM-002）。**行为零改动硬约束**：describe/mutate 请求键集、键序、ns 值、ops 与配置写入校验语义逐字节不变（哨兵格锁定基线 7e04cb6 金样）；零新增持久化键，呈现纯读，旧配置零迁移。**裁决**：「条目 ID 与配置行 ID 统一」不可行——行 id＝设置命名空间＝Provider id 唯一 `search-chain`（NAM-002 红线永久），条目是行内 `entries[]` 数组元素非独立行，两级身份不可合一（详见 [naming-copy.md](naming-copy.md) NAM-002 同日期修订注）；本条以层级显性化替代统一。验收映射：两条同类型条目在面板（徽标文本）、YAML（`entries[].id`）、文档（[entry-identity.md](../../user/entry-identity.md) 映射示例）三表面均可凭条目 ID 无歧义对应。验证见 test/ft-194-identity-presentation.test.js（A 呈现格/B 零改动哨兵/C 文档格）。
- 修订注②（草案，裁决日期 2026-12-03，用户直令 Refs #208 #210）：注①同题的呈现面收缩（非推翻 #194 的裁决——其「澄清呈现＋文档、零迁移」结论仍成立）。用户实机目检裁决＝内部配置 ID 不该向用户暴露：① 每卡条目 ID 徽标（`data-role="card-entry-id"`）已于 #210 撤出用户面（用户直令：内部 ID 撤出面板），整元素连同 title 删除；徽标组其余成员（池规模「N 把」/固定代理徽标/PAC 披露）零改动、仍仅状态相关在场；卡行子序回 #194 前形态（把手→名称→类型徽标→状态点；oracle A-061 审计回 #194 前实测形态）。② 父级提示行文案按品牌优先口径重写（#208）：商标「千帆 FleetSeek」主语在前，`search-chain` 定性为宿主配置行契约 ID（NAM-002 值原样，历史契约值不随显示名变化），不再提及徽标，开发者黑话「Provider id 与设置命名空间同值」撤出；元素 className/`data-role="provider-identity-hint"` 保持在场非空（oracle B-014 家族形态兼容）。③ 条目↔YAML 对应改持顺序：设置页列表顺序即 `entries[]` 数组顺序（拖拽排序即重写顺序），排错诊断 `details.attempts` 按同序列出，细节见 [entry-identity.md](../../user/entry-identity.md)。**本条呈现描述以修订注时序为准：注②为现行呈现形态，注①保留为历史可读。**行为零改动硬约束（describe/mutate 键集键序/ns 值/ops 与配置写入校验语义逐字节不变、零新增持久化键、旧配置零迁移）继续有效。验证见 test/ft-194-identity-presentation.test.js 重新锁定版（A2 反向哨兵＝`card-entry-id` 全 DOM 零在场＋卡上无常驻 ID 文本、A3 定稿文案逐字锁定、A4 徽标组仅状态相关子序哨兵；B1–B3 金样哨兵不动；C3 本注锁定）。
- 修订注③（草案，裁决日期 2026-12-08，用户直令 Refs [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)）：条目编辑器新增可选布尔字段**「用于 fetch」**（`data-field="useForFetch"`）——统一条目模型的 fetch 路径开关（[FT-007](fetch-takeover.md#ft-007-fetch-条目模型与凭据边界) 修订注；`fetchEntries` 独立条目数组退役，编辑器不出现第二个 fetch 条目形态）。**行制式沿 minBudgetMs #197 先例**：同三段式行家族位、同「留空=缺省=不实体化」懒持久纪律（缺省省略＝关；清空提交＝键省略；编辑他字段不清本键；单条目最小 diff）；开关旁「?」披露沿 #209 `helpTip` 单一来源家族，文案按 [FT-004](fetch-takeover.md#ft-004-url-外发披露与按条目关闭) 修订注逐供应商四要素＋计费口径（Tavily/Firecrawl 各自免费额度与社媒 URL 计费，FC-003）。**渲染门**＝`FETCH_CAPABLE_SUPPLIERS.includes(type)` 三元隐藏（现值 tavily/firecrawl；与配置写入校验共用单源判据，[CFG-W-003](config-write-gate.md#cfg-w-003-写路径明文-key-清零) 修订注）——无能力类型（含免 key 的 Bing RSS）控件不在场，强写 `true` 读写双向校验均拒绝。**正交红线**：本开关与 SET-002 卡片「启用」停用开关语义正交（停用＝搜索路径关，`useForFetch`＝fetch 路径关，互不覆盖，四态各自持久）；拨动本开关不写凭据、不改宿主 `web` 行、零供应商请求；提交语义并入 SET-006 条目级全量提交（单键 mutate 排他格验证归 #249 WP-E 面板矩阵）。验证：面板开关在场（tavily/firecrawl）/缺席（其余七类）格、关态不落键格、打开/关闭编辑器零出站格——[fetch-v040-oracle.md](fetch-v040-oracle.md) A1/A2/A3 承接。

## SET-003 拖动调整优先级

- **要求** 用户可用卡片的拖动把手改变列表顺序，键盘也能完成等价的上移和下移。保存后，搜索必须按列表从上到下尝试启用条目。被停用的条目可排序，在网络请求中跳过。结束设置或重启 DSH 后，列表与实际搜索顺序必须一致。
- **来源** [用户补充的拖动排序和自定义 fallback 要求 R6、R9](../../project/requirements.md)。
- **验收** 添加 A、B、C 并停用 B，用拖动保存 `C、B、A`，让 C 的搜索失败，观察请求按 C、A 发送。用键盘把 A 移至第一，复核视觉顺序及后续请求顺序。重启后复查顺序和 B 的停用状态。

## SET-004 保存与凭据状态

- **要求** 设置页必须读写 [CFG-004](config-network.md#cfg-004-配置快照与连接释放) 约定的同一份宿主配置。保存成功后才确认生效。保存失败或配置已被其他界面改动时，保留未提交编辑，向用户显示可操作的错误。条目状态只表示本地配置与启用情况。打开面板、切换开关、排序和保存均不得自动发出供应商请求。
- **来源** [原始需求 R4、R7及新版设置面板要求 R9](../../project/requirements.md)。
- **验收** 用合成 key 修改条目，检查列表只显示凭据状态。注入保存失败或版本冲突，核对错误可见且宿主继续使用已保存快照。对面板操作逐一记录出站请求，供应商请求数须为零。

## SET-005 DeepSeek 官方搜索开关

- **要求** 设置页必须提供「DeepSeek 官方 API 使用官方搜索」开关，默认开启。开关旁写明适用会话、关闭后使用下方工具链，以及官方搜索工具不另按次收费、模型用量仍按 token 计费。开关的路由效果由 [DSH-005](dsh-integration.md#dsh-005-deepseek-官方-api-路由)定义。
- **来源** [用户补充的 DeepSeek 官方 API 搜索开关 R10](../../project/requirements.md)。 [DeepSeek 官方计费](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
- **验收** 未设开关时显示为开启，切换并保存后重新打开确认状态持久化。用官方 API 和其他模型会话各发一条测试查询，按 DSH-005 核对实际路径。切换期间自定义列表的配置和位置应随保存保持一致。
- 修订注（草案，裁决日期 2026-12-03，Refs #209）：「开关旁写明」的**呈现载体**显性化——由常驻 12/18 提示档 p（`data-role="official-hint"`，退役）改为标签文本右侧「?」悬浮 tooltip 披露（hover/focus 呈现全文；用户实机目检直令＝常驻大块喧宾夺主，改「全局代理」行同款）。要素文本**字符零改动**（剥 `**` 加粗标记后与原文案逐字恒等，[getting-started](../../user/getting-started.md) §3.1/§5 引文原文不变，其措辞随之由「旁侧提示」随动为「?」披露）；气泡条件挂载未开不渲染（#145/#161 定版定位：行 relative＋锚点 static，`pointer-events:none` 零布局位移）；键盘经 focus 同达（aria-describedby 开态挂 bubble id）。六处「?」点位（本行／「全局代理」标题／「信任所有 PAC」／编辑器 retry／超时行／握手行）收敛 `src/client-entry.js` 单一来源 `helpTip`（#176 零模板复刻，L4 源码静默锁定）。两处分列同步义务：client-entry 经典脚本零 import，`OFFICIAL_HELP_TEXT` 与 `src/settings/catalog.js` `OFFICIAL_HINT` 以跨文件字符级恒等格锁定防单侧漂移。「?」家族文案的分行/强/开发记号面承 #185 注册册纪律（`TOOLTIP_HELP_TEXTS` 六条全覆盖，test/tooltip-copy-185.test.js 源码抽面）。验证见 test/ft-209-global-help-tooltip.test.js 六点位矩阵格、test/tooltip-copy-185.test.js 既有三泡零回退、test/settings-panel-v02.test.js SET-005 提示文案格断言翻转（tooltip 开态关键词＋常驻退役反向断言）。超时行「回退超时（毫秒）」与「直连握手超时」两行行为说明同法改「?」tooltip（措辞字符零改动）——落 SET-006 修正案，见 [settings-ui-save-granularity-amendment.md](settings-ui-save-granularity-amendment.md) #209 修订注。

## SET-009 详情页页面策略声明

- **要求** 插件装载时必须经宿主子级注入声明详情页页面策略 `configure({ auto: false }, fiber)`（不自动生成配置页）：声明对本插件装载 fiber 恰执行一次，其 disposer 随装载生命周期在卸载时释放；宿主无子级注入能力或无 settings 服务面时必须静默跳过，注册流程与设置区不受影响。插件不得注册详情页三槽（`plugins.bundle.config` / `plugins.row.config` / `plugins.item`）中的任何一个；配置入口唯一归 `settings.section` 设置区（#80 结论延伸）。
- **来源** [Issue #119](https://github.com/AMindFlow/dsh-fleetseek/issues/119)（前向合规：宿主详情页不通用投影 Config schema 的调研定案，lead 2026-11-29）。编号跳位说明：SET-006/007 属[保存粒度修正案](settings-ui-save-granularity-amendment.md)、SET-008 属 V5 交互修订，同维度已占用。
- **验收** 装载后检查 settings 服务替身：`configure` 调用恰 1 次、参数为 `{ auto: false }` 与本插件 fiber；卸载后 disposer 调用恰 1 次。以无 settings 面形状装载：不抛、搜索 provider 注册数不变。装载面任何时点三槽注入记录为零。
- 现状注（如实，2026-11-29 调研）：宿主 `0.2.2-rc.5` 的 `autoGenerate`/`configure` 声明面**已声明未消费**——宿主接收声明但详情页渲染路径尚未读取该策略；本条款为零画面风险的前向合规，宿主消费该声明的版本次日起即刻生效，无本插件侧变更。

## 设计决定

- 本机 dsh `0.2.2-rc.5` 的模型页使用 `settings.section` 注册设置区。插件优先通过该插槽挂载自己的区域和原生主题控件。第三方插件亦有以 `plugins.bundle.config` 在内置插件页放置设置区域的先例。WP0 在隔离 profile 实证本包 `settings.section` 注册及保存能力后定案：本包唯一配置入口为设置页区域；详情页 bundle 配置表单已于 #80 退役（历史见 Git）。
- 沿用宿主现有设置表单及其修订检查，以及模型页的凭据保存入口。页面组件只负责编辑和呈现，路由决策归宿主插件。
- 修订注（草案，裁决日期 2026-12-02，Refs #195/#196）：全局区新增「直连握手超时」三态 select 控件条目（SET-006 全局超时行与全局代理区块之间的家族位）：选项标签中文「关闭 / 宽松 3 秒 / 紧张 1 秒」、取值英文标识符 `off`/`relaxed`/`strict`（NAM-002）；回显优先序 user 显式合法值 > base 合法值 > 缺省 `relaxed`（`allowUnsandboxedPac` 同款投影，盘上脏值回显兜到缺省不抛不空值）；拨动即单键离散落盘（`commitPacUnsandboxed` 同款骨架：mutate 闭集单键 + `expectedRevision` + busy 锁门 + 乐观位回滚，同值零写、枚举门外值零落盘）；懒持久——`toOps` 对 `handshakeTimeout` 永不 unset（`GLOBAL_PROXY_KEYS` 同族护栏，他表单保存不清键）。键语义、默认值不实体化口径与误伤口径见 [config-network.md](config-network.md) #196 修订注；面板零连通性探测。验证见 test/ft-196-handshake-timeout.test.js M9 五格（在场/回显优先序/单键落盘/locked 门/unset 保护）。
- 修订注（草案，裁决日期 2026-12-02，Refs #195/#197）：条目编辑器新增可选数值字段「最小预算（毫秒）」（`data-role="field"` `data-field="minBudgetMs"`；名称/凭据字段同款三段式行，凭据槽位组与高级代理区之间的家族位；placeholder「留空 = 禁用」）：留空=禁用=缺省不实体化（#120/#196 默认值不落盘口径，清空提交=键省略，与 `proxyPin` 清空即解除锁定的纪律相同）；纯数字输入数值化落盘（number 非字符串）；编辑他字段不清本键（单条目最小 diff）。实时提交门复用既有 editorBlock 判据面（配置写入校验镜像 `normalizeEntry` 抛 `fieldFamily="minBudgetMs"` → throw 分叉转「无法提交：配置校验未通过」issues，正整数毫秒文案与全局 `timeoutMs` 同纪律）；`locked`（`busy||editorBusy`）整行禁用为既有家族位，零新增写语义。键消费面（FB-003 零出站门与在途超时计费归属）见 [fallback.md](fallback.md) #197 修订注。验证见 test/ft-197-min-budget.test.js M5 五格（在场/数值化落盘/回显+清空省略+他字段不清/非法值禁提交/busy 门）。
- 修订注（草案，裁决日期 2026-12-07，Refs [#233](https://github.com/AMindFlow/dsh-fleetseek/issues/233)）：本字段语义翻正为**保底等待窗口**（消费面见 [fallback.md](fallback.md) FB-003 #233 修订注）后，帮助面补位——「最小预算（毫秒）」标签右侧增挂「?」悬停/聚焦披露，载体复用 #209 既有单一来源 `helpTip` 家族（复用优先直令，禁另造轮子），文案逐字：「至少保证这段等待时间：轮到该条目时先预留此窗口，余额再均分；总预算自动抬升到不低于各启用条目最小预算之和。留空 = 禁用。」三段式行结构、placeholder「留空 = 禁用」、提交门与 `locked` 位零改动。验证：披露在场＋文案逐字锁定（panel-disclosure-copy 同形家族，#176 全矩阵原则）。
- 修订注（草案，裁决日期 2026-12-15，Refs [#302](https://github.com/AMindFlow/dsh-fleetseek/issues/302)）：全局区新增**并行搜索区块**（「直连握手超时」行所在全局超时行区与全局代理区块之间的家族位，三行连续，行结构复用三段式行与离散控件单键落盘纪律；键契约与校验见 [PARA-006](parallel-search.md#para-006-配置持久化与面板写域)）。控件与规范字面（NAM-002 取值英文、NAM-008 无黑话；「?」披露复用 #209 `helpTip` 单一来源家族，第 6/7/8 处）：
  1. **「多渠道并行搜索」**（`data-field="parallel"`）三态 select：标签「关闭 / 智能判断 / 始终并行」，取值 `off`/`auto`/`always`；回显优先序 user 显式合法值 > base 合法值 > 缺省 `off`；**拨回「关闭」= 键省略**（缺省不实体化，清空即解除，`proxyPin` 清空解除锁定同纪律；其余两值单键离散落盘）。「?」逐字：「关闭＝按保存顺序逐个尝试条目（现行行为）。智能判断＝简单查询走顺序尝试，复杂查询把所有可用条目同时发起。始终并行＝每次搜索把所有可用条目同时发起。并发请求会各自计入供应商用量，请留意配额。」
  2. **「并行渠道上限（1–5）」**（`data-field="parallelMaxProviders"`）数字输入：留空 = 不实体化 = 不封顶（placeholder「留空 = 不封顶」）；纯数字输入数值化落盘；配置写入校验对 `> 5`、`≤ 0`、非整数实时拒绝（「无法提交」issues 形态，`timeoutMs` 同纪律）。「?」逐字：「一次搜索最多同时发起几个条目，其余条目排队：只有并行渠道全部失败或没有结果时才依次尝试。一次网页搜索工具会查多个问题，供应商请求数＝问题数×并行条目数，并行越多用量越大。」
  3. **「快停来源数（可选）」**（`data-field="parallelMinResults"`）数字输入：留空 = 不实体化 = 关 = 等待全部渠道返回（placeholder「留空 = 关闭」）；正整数落盘；非法值同上实时拒绝。「?」逐字：「部分渠道返回后，累计去重结果数达到该数量、且已有至少两个渠道返回（含失败或超时）时，取消其余渠道并合并已有结果。留空 = 关闭 = 等全部渠道返回后再合并。」
  - 行为零改动硬约束承先例：三键条件实体化、`toOps` 豁免 unset、他表单保存零触碰（PARA-006；SRH-007 写域隔离全保存路径矩阵随动）；面板不新增「混合 provider」条目概念（条目列表与编辑器零改动）；「搜索仍只有 search-chain 一个注册项」不变量哨兵格复跑。验证：`test/para-panel-302.test.js`（控件在场/回显优先序/单键落盘/拨回关闭落键省略/他表单不清键/「?」文案字符级恒等锁定，#176 全矩阵；未覆盖格显式 SKIP 注理由）。
