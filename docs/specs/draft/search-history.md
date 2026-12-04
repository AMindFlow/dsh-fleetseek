# 搜索记录（留底与面板）

本规格定义搜索链运行留底与设置页「搜索记录」面板：每次经自定义链的搜索调用留一条查询级记录（时间、查询文本、终态、逐跳尝试序列含耗时与出站路径），面板展示历史流水与按供应商聚合的出站请求数、路径形态计数与失败归因分布，供用户自查并据此调整代理与预算配置。留底与面板数据全部留在本机；面板是用户主动查看的静默面，即时用户面（结果首行状态行、接管标注、池用量注记等）零改动。本规格只作用于自定义链的条目循环；官方 DeepSeek 分支（[DSH-005](dsh-integration.md#dsh-005-deepseek-官方-api-路由)）不经本链、不产生记录（呈现面必须如实说明该口径）；fetch 接管（FT 系列）不在本规格范围。全部新配置键存于既有 `search-chain` 行 id / 配置命名空间 / provider id 之下，该标识符永久不变（[HANDOFF-20261128 红线](../../project/HANDOFF-20261128.md)）。

归因语义零新增：本规格不造第二套码表，留底与分桶全部以既有码表为单一来源——条目码 [FB-005 归因码集](fallback.md)（`ENTRY_CODES`，src/constants.js）、跳过码（`SKIPPED_NO_KEY`/`SKIPPED_MIN_BUDGET`）、终态码集（`CHAIN_CODES`）与池明细（[POOL-006](key-pool.md)）。

## SRH-001 查询级留底记录与形状

- **要求** 每次经自定义链的搜索调用**自链启动起**（进入 `search()` 闭包）到一切终局（成功、全链失败、终止类失败、宿主取消一律含），链必须落一条查询级记录，字段恰为：`ts`（本次调用起始时刻，epoch ms）、`q`（查询文本，截断规则见 SRH-002）、`end`（终态：成功有结果 `OK` / 成功空结果 `OK_EMPTY` / 宿主取消 `CANCELLED` / 其余五态**字面透传 `CHAIN_CODES` 常量实值**（NOT_CONFIGURED/ALL_KEYS_MISSING/UPSTREAM_FAILURES/BUDGET_EXHAUSTED/CONTENT_POLICY 五键，实值以 src/constants.js 现值为准——如 ALL_KEYS_MISSING 实值为 `CHAIN_KEYS_MISSING`，不得凭键名臆造串面，钉法=常量引用而非手写字符串），`CHAIN_CODES` 本体不改写；真新枚举仅 `OK`/`OK_EMPTY`/`CANCELLED` 三个展示层字面）、`ms`（总耗时，受控时钟差值）、`hops`（逐跳数组，按尝试顺序；每跳字段**封闭集**恰为：条目 `entryId`、条目名 `name`、厂商类型词 `type`（如 `brave`/`tavily`，非敏感配置词）、`code`（既有归因码逐字透传；成功跳用字面 `OK`）、该跳既有 `reason` 文本**原样透传**（**失败/跳过跳必有；成功跳省略该键**——既有成功不造 reason，留底不新造）、**`out`（该跳出站请求数，闭包事实计数：跳过=0；单发尝试=1；池跳=实际发出请求数（失败跳取池明细 tried、成功跳取 key.index，均 1 起同数值源）；发生全局代理改道的跳再 +1（改道腿各自一次出站，escMeta 事实）**）、该跳耗时 `ms`、出站路径词（`直连`/`自有代理`/`经全局代理`——与 PX-007 呈现同源词表）；池条目跳另含 `key`={index, size}——`index` **从 1 起**，与池明细 `outcomes[].index` 及首行「已使用第 N/M 把」的 N 同源同值（search.js `i+1` 实装钉；成功跳的 N/M 取 finalizeSuccess 同数值源，闭包内可得），面板显示零换算；`size`=池规模。`end` 判法=链终局落点直通（resolve：`sources.length===0`→`OK_EMPTY` 否则 `OK`；reject：`WebError.code` 常量透传），**不自造第二套判定**——terminalResult 全部既有分界（含 #197 预算下限零误报护栏、沉默项空成功同族）逐字生效。逐跳耗时为本规格新增的内部计时，取自既有条目级计时刻量；**公共返回形与对外 `attempts` 数组的形状必须零变化**（FB-002/PX-007/POOL-006 钉形不动，记录独立构造，不从返回形反推）。**边界收口（lead 裁 2026-12-04）**：①起点=`search()` 闭包进入，此点之后的一切终局一律经统一收口；**留痕判据（修订注 2026-12-04①′，消解与 end 值域闭集的措辞冲突）=「终态可映射 end 值域必留，不可映射零记录且原样暴露」**——成功/空成功/`CHAIN_*` 五态/带码链级码（`TRANSPORT_RELEASED` 整态记 `hops:[]`、`CONFIG_*` 执行期）/宿主取消均有值可映射→必留；**无码程序违约与同步预抛**（query 非法 TypeError、getConfig 宿主同步抛、分派层失败、无码 invariant 错）零记录——end 值域闭集不为崩溃路径造第 4 枚举，其可观测性=调用方原样收到错误（O-SRH-001-11 六对照钉实证此语义）。②在途取消且无任何条目尝试时 `hops` 为空数组、`end`=`CANCELLED`。③`out` 语义锚=**实际发出的出站请求数**（transport 面事实）：预出站失败（PAC 求值/transport.open/凭据解析/池槽 absent）=0；legacy `proxyOnly` 钉死按同一锚计。④持久写**不被搜索路径 await**——搜索耗时与返回不因留底写改变，「即落耐久」仅对写完成后的 reload 断言（悬挂属宿主异常面，落 SRH-006 warn）。⑤同 `ts` 记录排序=维持存储数组序（写入序，稳定）。⑥开关判定时点=**终局写入时**（开→写，关→零写）。⑦清空与在途查询交错：清空即数组置空，其后在途记录正常 append 于清空之后（读-改-写天然序，不加锁）。⑧同 entryId 历史改名：聚合卡标题=该 entryId **最新记录**的 `name`，流水各行显示各自当时 `name`。⑨冲突重放的 ops 为键级差异（无数组索引寻址），并发面=留底写只动留底两键，重放语义错位风险由「恰一次＋既有错误面」封顶，不新增机制。
- **要求** 记录经配置的持久面承载，必须满足：(a) 设置面板经 `settings/describe` 可读到（面板唯一读路，见 SRH-005）；(b) 宿主重启/插件重载后存量记录仍可读（容量上限内）；(c) 记录的写入不得改动既有配置键的任何值（SRH-007 写域隔离）；(d) 记录不得进入宿主日志以外任何外发面。具体承载底座为实现选择，见设计决定 DD-1。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 行为要求「数据层」。
- **验收** 1. 受控时钟 chain-harness：三条目链（直连失败→池条目经全局代理改道成功），断言记录逐字段等值——`hops` 两条的 code/耗时（=注入的时钟差值）/路径词/`key`={位次,规模}，`end`=成功有结果，`ms`=总差值。2. 全链失败（全条目 `ENTRY_NETWORK`）：记录完整落底，`end`=`UPSTREAM_FAILURES`，hops 数=尝试条目数。3. 同场景断言搜索返回形与失败错误的 `details.attempts` 形状与修复前逐键一致（公共形状零变化钉，FB-002 既有钉复跑全绿）。4. 官方分支态（官方路由在+开关开）执行搜索：链不出场，持久面记录数零增长（口径钉）。5. 写入两条记录后模拟插件重载，`describe` 投影仍含两条。

## SRH-002 留底隐私闸与截断

- **要求** 留底隐私为**双层**实现，两层各自钉死：
  - **(a) 字段封闭集零凭证面**：凭据**值**（API key 明文）、带认证信息代理 URL、key 池任何 secret 面**零入留底**——由形状构造保证（池跳只记位次与规模；无凭据类字段），不以过滤兜底。**引用名（凭据/代理 ref 名）与脱敏端点形态属合法留存面**：设置面板用户面本就展示引用名，留底同面不构成新暴露——`reason` 透传中「缺少凭据：<引用名>」类文本允许在场。任何实现若给记录增补字段、或让凭据值/带认证 URL 本体进入任何字段，即违例。**`entryId` 非豁免字段**（修订注 2026-12-04：`normalizeEntry` 对 id 仅要求非空=id 实为自由文本，认证 URL 可住其中；留底侧必须过闸，见 (b)）：聚合分组键与面板显示一律用闸后值（存储/渲染同值无 join 不还原）；已裁接受的边界=id 仅在 userinfo/path 段不同的病态条目聚合卡合并（比泄露可接受）。公共面 `attempts[].entryId` 与配置行 id 零触碰——闸只发生在留底构造处。
  - **(b) 自由文本 sanitize 闸**：**四个**自由文本字段——`q`、条目 `name`、跳 `reason`、跳 `entryId`（修订注 2026-12-04：id 形状仅「非空」即自由文本，只过闸**不截断**，截断仅 `q`）——写入前逐字段过 `sanitizeLogText` 最后闸（`reason` 程序生成文案本就全量过闸，URL 形态统一脱敏无损失）（沿用 [CFG-003](config-network.md#cfg-003-凭据隔离和脱敏) 纪律与 host-log 实现，**闸后存储**，不是闸后展示）。闸的能力如实=URL 形态处理（带认证 URL→`scheme://host` 端点形态、query/fragment 剥除）；**不承诺裸 key / 自由文本秘密识别**——用户把任何字符串打进查询文本，按其自有数据原样留存（截断后）。`q` 过闸后再按 **160 个 Unicode 码点**截断（`Array.from` 语义，不得切开代理对；次序钉=先闸后截；存储侧即截，面板「全貌」展示存储文本，不得暗示可还原）。 sanitize 输出的 `scheme://host` 端点形态出现在 `q` 中属允许（既定行为）。
- **要求** 「记录搜索历史」开关（SRH-003）为关时，新搜索零写入；存量记录保留并可继续查看与清空。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 红线；查询文本留存与截断为本规格裁决（本机、用户自有数据、默认开启、截断 160 字符）。
- **验收** 1. 查询文本内嵌带 userinfo 的 URL 与 query 参数：记录 `q` 中该 URL 只剩 `scheme://host` 端点形态、query 剥除。2. 161+ 字符查询：存储文本恰 160 字符截断；面板全貌显示同一存储文本。3. **结构钉（(a) 层）**：记录形状深比较=封闭集（无多余键）；池条目记录 JSON 全文过 `assertNoSecrets`——程序自有面（池明细、路由、凭据装配）零入必过。4. 开关关：新搜索后记录数与逐条内容不变，面板可见「记录已关闭」状态。5. **q 面能力钉（(b) 层）**：查询文本内嵌 key 明文裸串→原样留存（不承诺识别）；内嵌带认证代理 URL→仅剩端点形态；内嵌无 userinfo 干净 URL→原样留存。三例按 (b) 层判据验收，不得以 (a) 层结构钉替代，反之亦然。

## SRH-003 容量上限、清理与开关

- **要求** 留底上限固定 **200 条**、按时间倒序 LRU 裁剪（第 201 条写入时最旧一条出局）；无天数维度。设置页「搜索记录」区必须提供：(a)「清空记录」危险按钮——走既有确认弹窗族，确认后清空全部留底且经 `mutate` 落盘，其余配置键零扰动；(b)「记录搜索历史」开关——默认开（省略=开，默认值不实体化，沿用 PX-001 模式），写域仅此一键。持久面与呈现必须如实披露上限口径（聚合范围=留底内至多最近 200 条，非全量史）。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218)「范围/上限与清理策略见设计裁决点」——裁决：200 条 LRU＋一键清空＋默认开可关。
- **验收** 1. 灌入 201 条：持久面恰 200 条且最旧已出局、顺序钉。2. 清空：确认后 `mutate` ops 仅含留底键一个 op（fetchStub 断言），重读记录数=0、条目/代理/开关等其余键逐字节不变。3. 开关拨关再拨开各一次：两次保存各仅动开关键；默认省略态不实体化该键。4. 面板上限披露文案在场（字串钉）。

## SRH-004 聚合口径与失败分桶（措辞诚实）

- **要求** 面板聚合视图从留底实时计算（纯展示层函数，不新增后台进程、不落盘聚合结果），口径措辞诚实：每供应商卡展示**「尝试次数」**（=该供应商 hops 数）与**「出站请求数（估算）」**（=该供应商 Σ`out`；口径披露句必须明说：尝试≠出站——池轮换与改道腿使一跳可多次出站，且供应商侧真实计费客户端不可见，本数非「额度」/「消耗」）、按路径计数（直连/自有代理/经全局代理改道）、池条目 key 位次分布（第 N 把各几次）、失败分桶计数。聚合分组键=`entryId`、展示名=记录内 `name`——**不与现行配置 join**：条目删除后其历史记录仍可聚合展示。失败分桶为既有码表→展示桶的**显示映射，不改写存储码**；矩阵域=hops 可出现的码全集（`ENTRY_*` 九码＋`SKIPPED_*` 二码＋条目执行期 `CONFIG_*`/`PAC_*`）。映射表（全码穷举，每码恰一桶；显示桶名钉字面）：

  | 既有码 | 展示桶 |
  | --- | --- |
  | `ENTRY_TIMEOUT` | 超时 |
  | `ENTRY_NETWORK` | 网络失败 |
  | `ENTRY_PROXY` | 代理失败 |
  | `ENTRY_CREDENTIALS` | 凭据或权限失败 |
  | `ENTRY_QUOTA` | 额度不足 |
  | `ENTRY_RATE_LIMITED` | 被限流 |
  | `ENTRY_CHANNEL_LIMIT` | 通道限制 |
  | `ENTRY_BAD_RESPONSE` | 响应异常 |
  | `ENTRY_CONTENT_POLICY` | 内容策略拒绝 |
  | `CONFIG_*` / `PAC_*`（条目执行期，FB-006 可降级族） | 配置异常 |
  | `SKIPPED_NO_KEY` / `SKIPPED_MIN_BUDGET` | 跳过（无凭据/预算下限） |

  「代理失败」与「网络失败」分桶理由：按代理调优正是本票目的——自有代理条目几乎全「代理失败」指向代理本身，与直连网络失败是两种处置。「无桶反向钉」：`TRANSPORT_RELEASED` 与裸上抛 `CONFIG_*`（无条目上下文，PX-004 已钉不构成 hop）注入时链终态记录仍完整、hops 无该格（防过度收紧）。成功跳与改道腿不入失败桶，入路径计数。终态码（`CHAIN_CODES`）只作流水行终态徽标，不入桶。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 行为要求「呈现层」第 2/3 点与「额度口径措辞」裁决点；分桶穷举面为对 issue 列举的补全（`ENTRY_CHANNEL_LIMIT`/`ENTRY_PROXY`/`ENTRY_CONTENT_POLICY`/条目执行期 `CONFIG_*`/`PAC_*` 补桶，防静默丢码，#176 全矩阵原则；oracle 复核轮 lead 裁决）。
- **验收** 1. 全码矩阵：hops 域全码每码一条合成记录，聚合输出恰命中映射表一桶，无码落桶外（穷举断言=码表长度与桶计数和相等）。2. **无桶反向钉**：注入 `TRANSPORT_RELEASED` 与裸上抛 `CONFIG_*` 各一例——记录终态完整、hops 无该码格、聚合无该桶增量（不构成 hop 面）。3. 混合场景手算核对：尝试数=Σhops、**出站数=Σ`out`**——格型穷举核对：跳过跳 out=0、非池失败跳 out=1、池失败跳 out=tried、池成功跳 out=key.index、改道跳 out 含改道腿 +1（多 key 池＋改道组合例至少一）、非池改道成功跳 out=2。4. 「尝试次数」「出站请求数（估算）」两口径字面与「供应商计费不可见」披露句字面钉；面板任何位置不出现「额度消耗/已消耗额度」字样（负字面钉）。

## SRH-005 设置页「搜索记录」区（呈现与刷新语义）

- **要求**（2026-12-04 目检返工改版，Refs #226：废「逐条原地全展开」流水，改**限高列表＋详情跳转**两态）设置页 settings.section 末尾新增「搜索记录」区块（条目列表之后，零动既有行），含：区块标题与披露行（口径近似＋官方分支不记录＋上限 200，三句各配 `helpTip` 问号族，#209 单一来源复用）；「记录搜索历史」开关行（全局开关行家族）；聚合卡列表（SRH-004，每供应商一行，版式复刻既有卡片行徽标族，不新造行组件——**聚合卡不再内联展开逐跳**，逐跳唯一入口=流水详情）；**流水列表=限高滚动容器**（max-height 内联样式列册，容器内一次浏览全部记录；行内**不得**原地展开），每行至多显示：时刻、查询标题（存储文本，CSS ellipsis 单行截断）、**最终供应商**（定义=最后一个 `code==="OK"` 跳的条目名〔闸后值〕；无任何 OK 跳才显示占位「—」——**列与终态解耦，零新判定**。修订注（lead 裁 2026-12-04，Refs #226）：「空成功」终态可携空返回 OK 跳（链事实：升级成功空返回后续轮至空 sources 终局→`end=OK_EMPTY`，search.js 可达），该行此列仍显示末 OK 跳名；终态差异由终态徽标承载，本列不得以 end 作门）、终态徽标、「详情」按钮；空态提示行。**详情两态**：点「详情」→ 流水列表整块切换为**该记录的详情视图**（非新窗口非弹层）：左上角「返回」按钮回列表态；详情视图完整展示该记录存储字段全貌（时刻、查询全文、终态、总耗时＋逐跳列表：条目名、厂商类型、归因码、reason〔失败/跳过跳〕、耗时、路径词、出站数、池位次「第 N/M 把」——全部取自存储记录，零新判定零换算）。**视图态为面板局部态**：刷新三时刻（打开面板、本面板保存后、手动「刷新」）回到列表态；不持久化。刷新语义不变——恰一次 `load(true)`，**不得**引入轮询或事件订阅。既有即时用户面（结果首行、接管标注、池用量注记）文案与形状一字不动（FB-002/PX-007/POOL-006 测试钉不动）。
- **要求** 新区块每个控件携 `data-role` 入面板测试 ROLE 表（详情按钮、浮层遮罩容器、浮层关闭钮与浮层面板新增 ROLE 格；修订注（Refs #231 目检三驳）：「返回」按钮 ROLE 格随之注销）；危险按钮走既有确认弹窗族；dark/浅色双主题零样式表新选择器（复用既有类名；限高/截断用内联样式并逐条列册，复用优先直令）。区块位置钉：条目卡片列表与「添加」按钮之后、section 末尾。**冻结正字面**（钉字串，八条）：「搜索记录」「记录搜索历史」「尝试次数」「出站请求数（估算）」「刷新」「清空记录」「详情」「返回」；修订注（Refs #231 目检三驳）：「返回」随两态废止退役，「搜索记录详情」入册补位（仍八条）。其余披露句、空态与详情字段标签文案按 #185 文案纪律由实施措辞，不设字面钉（负字面钉不受影响）。
- **要求**（2026-12-04 目检二驳视觉返工，Refs #228：现实现复用条目卡家族致每行套大卡片、「详情」钮窄处竖排形变、行内 flexWrap 换行无列对齐——用户直令「标题可以限制最长显示字数，多了就用省略号，免得变形」）**流水行=去卡片化紧凑行族，五列固定单行**：限高容器内行族新选择器 `.sc-searchlog-list`／`.sc-searchlog-row` **仅此两枚，lead 逐条签核入册**（O-SRH-005-7 零新选择器例外白名单）；行容器 `flex-wrap:nowrap`，行内**禁** `flexWrap:"wrap"`；五列＝时刻徽标（flex:none）、标题（`flex:1 1 auto; min-width:0`＋ellipsis 四件套＋**maxWidth 392px＝28 汉字等效最长显示**，废 260px 写死值）、最终供应商（`flex:0 0 auto`＋**width:110px 定宽**＝10 汉字等效，ellipsis 四件套兜超长名，短名/「—」留白占位——各行此列左右缘对齐）、终态徽标（`flex:0 0 auto`＋**width:78px 定宽**＝冻结字面最长「内容策略拒绝」6 字等效，文字左排＋ellipsis 兜超长——与供应商列同闸，全行两列左右缘 rect 极差=0 硬验；详情视图徽标行保持 auto＝完整信息面）、详情按钮（flex:none）。「详情/返回/刷新/清空记录」四钮同两件套声明集（同 padding/line-height/圆角＋`white-space:nowrap; flex:none`，#176 同形格），不得落入带 flex-wrap 的父族。详情视图同步去卡片化（逐跳行紧凑单行；查询全文不截断可换行）。**视觉验证口径＝真实例编排＋CDP 截图**（`scripts/visual-searchlog-228.mjs`：独立测试 profile＋宿主 serve 形态 web 实例＋headless Chrome 可信输入事件；首启闸门与「web 设置列固定 ~575px 与窗宽无关」环境事实见脚本头注）；mock 页截图不算验证（宿主 verification.md 明令）。
- **要求**（2026-12-04 目检三驳改版，Refs [#231](https://github.com/AMindFlow/dsh-fleetseek/issues/231)：用户直令——「点击`详情`最好能直接弹出一个独立的遮罩面板，而不是在现有的面板里做元素替换」「每个搜索记录条目不够美观，要有完整的 UI 设计体现条目是一个整体，不要出现原生样式」。本条**显式取代**上两条中以下句面：「详情两态：点『详情』→流水列表整块切换为该记录视图（非新窗口非弹层）」「左上角『返回』按钮」「终态徽标/时刻徽标」的描边徽标样式观感、「『详情/返回/刷新/清空记录』四钮同形家族」（收缩为三钮）。其余字段契约、列宽契约、刷新语义、纯局部态钉**全部继承**。）
  **① 详情＝独立遮罩弹层**：点「详情」→ 遮罩＋居中浮层弹出，**底层流水列表不被替换（列表容器与行数在场原样断言——旧两态『列表隐藏』正钉翻转为负钉）**；弹层骨架全复用既有模态族（复用优先直令，#161 教训）：遮罩复用 `.sc-confirm-backdrop`（同族 token `inset:0`/`z-index:1000`/`rgba(15,16,19,0.45)`），面板面复用 `.sc-dialog`（主题感知 `--dsw-alias-bg-module-platform` 表面；**不得**复用 `.sc-confirm` 的 A-068 双主题固定近白表面——浮层内为徽标/文本主题感知面），关闭钮复用 `.sc-confirm-close`。零新选择器（三族均既有；行族两选择器白名单不变）。浮层面板=`div role="dialog" aria-modal="true" aria-labelledby`＋内联样式列册㉗㉘㉙（width `min(560px, calc(100vw - 32px))`、maxHeight `calc(100vh - 64px)`、overflowY `auto`）；DOM 挂载位=「搜索记录」区块末、与清空确认模态同槽邻接。浮层内容序（DOM 序钉）：标题 `<h2 id>` 冻结正字面「搜索记录详情」→ 元信息徽标行（时刻/终态/总耗时，auto 宽，保持徽标族=完整信息面）→ 查询全文（存储文本原样可换行）→ 逐跳行（markup 与 #226 版详情视图**逐字段等值**：条目名/entryId/type/code/path/ms/出站/池「第 N/M 把 key」/reason〔失败/跳过跳在场，成功跳省略〕，零新判定零换算，O-SRH-005-10 等值语义继承）。
  **② 三条关闭路全须**：×（`data-role="searchlog-detail-close"`）、点遮罩（onClick 挂遮罩容器自身，浮层面板节点点击**必须** stopPropagation 不外溢）、Esc（dialog 节点 onKeyDown，preventDefault＋stopPropagation，沿 `onSearchLogConfirmKeyDown` 先例；浮层打开即 dialog `tabIndex:-1` ref 聚焦——沿确认弹窗先例）。任一路关闭：浮层消失、列表原样、**键盘焦点回到该行「详情」按钮**（沿 `removeTriggerRef` 先例）。`data-role` 新增两格入 ROLE 表：`searchlog-detail-backdrop`（遮罩容器）、`searchlog-detail-close`；`searchlog-detail-panel` 格保留（语义面由面板内视图迁移至浮层面板，`data-record-id` 稳定定位不变）；`searchlog-back` 格注销。
  **③ 状态语义不变**：`searchLogDetailId` 仍为面板局部态（不持久化）；三刷新时刻经既有 `load()` 收口点复位＝浮层必然消失回列表态（O-SRH-005-12 语义继承，含「清空成功后」）；浮层打开期间零 describe、零 mutate、零新 timer（O-SRH-005-11 继承）；与清空确认模态不叠合（清空钮在遮罩之下不可达；负钉：searchlog 区 `role=dialog` 遮罩同时 ≤1）。
  **④ 流水行＝填充圆角整体行（原生观感清除）**：时刻/供应商/终态三列**撤 `sc-type-badge` 描边徽标改纯文本**（描边盒＝输入框观感，用户直令根除）；`.sc-searchlog-row` 在**已白名单选择器上扩展规则**（白名单两选择器不变、零新增选择器）：`background: var(--dsw-alias-settings-card-fill)`＋`border: 0.5px solid var(--dsw-alias-settings-card-stroke)`＋`border-radius: var(--dsw-radius-md)`＋`padding: 10px 12px`，`@media (hover:hover)` 下 hover 背景 `var(--dsw-alias-interactive-bg-hover-solid)`；`.sc-searchlog-list` 行距 gap 4→8px。三列文字档 12px/18px：时刻=`label-tertiary`（flex:none）、供应商=`label-secondary`（**110px 定宽与 ellipsis 四件套内联册继承——双定宽列 rect 极差=0 台架硬闸不动**）、终态=三档语义色（内联 color 列册㉚㉛㉜，`SEARCH_LOG_END_LABELS` 值域闭集全矩阵）：`OK`→`state-success-primary`、`OK_EMPTY`/`CANCELLED`→`label-secondary`、其余 `CHAIN_*` 与未知码→`state-error-primary`。查询标题（`sc-card-name`＋28 字等效截断）与「详情」钮（两件套＋声明集）继承；同形家族收缩为「详情/刷新/清空记录」三钮同声明集（#176 同形格随动）。
  **⑤ 台架换代**：`scripts/visual-searchlog-231.mjs` 承接 v228 全部编排纪律（独立自拥有 profile、宿主 serve＋CDP 可信输入、明暗双主题、SIGTERM→3s→SIGKILL await 清理、失败如实报「视觉验证不可得」），新增硬闸＝浮层四边对 viewport 居中（误差 0）、遮罩 computed background 在场、**行 computed background ≠ transparent 且 border-radius>0 且 padding>0**、浮层在场态列表行数与打开前等值、Esc/× 关闭后焦点回「详情」钮；双定宽列 rect 极差=0 闸保留；`scripts/visual-searchlog-228.mjs` 随本票删除（死台架勿复活）。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 行为要求「呈现层」与「不在本票范围」；刷新语义为本规格裁决（无订阅通道为宿主事实）；呈现层细节契约来源 [#228](https://github.com/AMindFlow/dsh-fleetseek/issues/228) 目检二驳、[#231](https://github.com/AMindFlow/dsh-fleetseek/issues/231) 目检三驳（用户直令两条见上）。
- **验收** 1. openPanel 装架：新区块 data-role 齐备、DOM 展平序在条目列表之后（DOM 序钉法）。2. 有记录态：流水行按时间倒序渲染于限高容器（容器 style 含 max-height 断言；行内无原地展开面——聚合卡与流水行均无内联逐跳展开，逐跳唯一入口=详情）；行字段=时刻/标题/最终供应商（OK 跳名或「—」四态各钉：成功=末 OK 跳名、失败「—」、空成功无 OK 跳「—」、空成功携 OK 跳=末 OK 跳名〔链事实可复现 fixture〕；供应商列以精确定位单元格钉**精确值**——整行子串 includes 不算钉；Refs #226 lead 裁 2026-12-04）/终态徽标/详情按钮；空态提示在场。2a. （2026-12-04 目检三驳改版，Refs #231）点某行「详情」→ 浮层在场且**底层列表不被替换**：`searchlog-list` 容器与行集与打开前等值（旧「列表态隐藏」正钉翻转）；浮层=`role=dialog`＋`aria-modal`＋`aria-labelledby` 指向冻结标题「搜索记录详情」，浮层内逐跳全量含耗时/路径词/位次**逐字段值等值钉继承**（O-SRH-005-10 语义）；三条关闭路×/点遮罩/Esc 逐一触发：浮层消失、列表原样、焦点回该行「详情」钮；遮罩点击须实证**面板内点击不关闭**（面板区点击后浮层仍在——stopPropagation 钉）。2b. 行整体设计装架钉：行内**零** `sc-type-badge` 描边徽标（时刻/供应商/终态三列纯文本），终态色三档值域闭集全矩阵各钉（OK→success／OK_EMPTY、CANCELLED→secondary／其余+未知码→error，#176 矩阵）；「返回」钮全树缺席（负钉）。2c. 浮层打开期间零新增 describe/mutate/timer（纯局部态钉继承）；三刷新时刻（打开面板/本面板成功保存/手动「刷新」）各一次：浮层消失回列表态且各恰 describe+1、无残留遮罩节点（O-SRH-005-12 改版）。3. 刷新按钮恰触发一次 describe（fetchStub 计数）；fake timers 下静置 10 分钟零自动重拉（无轮询钉）。4. 双态主题类名扫查：新区块 select/button/badge 全部命中既有类名（两件套家族），零新选择器（若确需新 CSS 逐条列册并经 lead 签核——复用优先）。5. FB-002/PX-007/POOL-006 既有测试文件零 diff 全绿（即时面零改动钉）。6. 视觉证据链（2026-12-04 目检三驳改版，Refs #231）：`scripts/visual-searchlog-231.mjs` 真实例出图≥4 张（列表/详情浮层 × 明/暗）＋浮层在场列表在场佐证图——浮层对 viewport 居中（误差 0）、遮罩 background 在场、行 computed background≠transparent 且 radius>0 且 padding>0、双定宽列 rect 极差=0、浮层在场行数与打开前等值、关闭后焦点回钮；无竖排钮、限高容器内滚动条在场、长标题 28 字等效省略号在场；交付记录附 PNG 路径。

## SRH-006 留底失败不中断与静默纪律

- **要求** 留底的任何环节（取数、过闸、持久化写）抛错时：搜索路径的返回、错误与耗时必须与无留底时逐字节一致；同时经宿主日志记一条 `warn` 单行事件（经 host-log 装配与 `sanitizeLogText`/`sanitizeArg` 闸，事件内零秘密），每次失败恰一条，不得重试风暴（同一次调用至多一条）。日志缺席（降级宿主形态）时同样零抛出。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 红线「留底失败不得中断搜索路径」；吞异常纪律先例=host-log 装配与 logger-wiring-114 台架。
- **验收** 1. 持久化写 stub 注入抛错：搜索结果/错误与基线逐字节一致；logCapture 中「留底失败」warn 恰一条且 `assertNoSecrets` 过。2. `logger:false` 降级宿主形：同场景零抛出、搜索行为不变。3. 留底成功路径宿主日志零新增事件噪音（既有事件计数不变钉）。

## SRH-007 写域隔离与保存保护（双向）

- **要求** 双向隔离：**服务端**留底写入只动留底承载键自身，既有配置键一律零触碰（含 revision 语义见 DD-1 的约束）；**面板**全部既有保存路径（条目新增/编辑/启停/重排/移除、官方开关、全局超时、握手三态、全局代理区块）的 `toOps` 不得新增、删除或改写留底键与记录开关键——沿用 `FETCH_CONFIG_KEYS`/`GLOBAL_PROXY_KEYS` unset 保护先例，保护键集合入同一单一来源。记录开关键的写域仅「搜索记录」区块自身。
- **要求** **冲突自动重放（即时保存路）**：每次留底写推 settings revision 为宿主事实（DD-1），并发搜索可撞用户保存的乐观锁。面板即时保存路（离散控件与表单提交）收到 `settings/conflict` 拒绝时，必须自动以最新 revision 重放**同一 ops 集合**恰一次（ops 为键级差异，重放语义安全）；重放成功=用户零感知（无错误呈现、既有 savedNotice 正常）；重放再撞或遇非 conflict 拒绝=走既有错误呈现面。**草稿重放路径的既有「不静默丢弃、不自动重放」政策逐字不变**——自动重放仅限当次提交的即时保存路，不涉及跨提交草稿缓存。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 红线「即时用户面零改动」的写面半边；先例=src/client-entry.js `FETCH_CONFIG_KEYS`/`GLOBAL_PROXY_KEYS`；冲突自动重放=DD-1 revision churn 代价的裁决处置（宿主 `SETTINGS_CONFLICT` 硬拒绝语义实测在案）。
- **验收** 1. 全保存路径矩阵：每条既有保存路径重放一次（fetchStub 取 ops），断言 ops 不含留底两键、磁盘留底逐字节不变（全矩阵装架，#176 口径；未覆盖路径显式 SKIP 注因）。2. **冲突重放台架**：fetchStub 对首次 mutate 返回 `settings/conflict`（携 expected/actual）、第二次成功——即时保存恰发出两次 mutate（第二次携最新 revision 的同 ops）、零错误呈现、savedNotice 正常；三连拒绝例（两次均 conflict）→ 既有错误呈现面在场、ops 不第三次发出。3. 草稿重放路径既有测试文件（`779` 区冲突政策钉）零 diff 全绿——「不自动重放」域不受本条影响（反向钉）。

## 设计决定

- **DD-1 承载底座（lead 终裁 2026-12-04，宿主语义实测在案）**：留底持久面=配置行内专用 **volatile 键对** `searchLog`（留底数组）＋`searchLogEnabled`（开关），**必须在本插件 Config schema 声明为 `.volatile()`**——宿主事实三条钉底：①`settings/describe` 只投影 schema 声明字段（dsh-settings/src/schema.ts:60-72），未声明键对面板不可见；②非 volatile 字段经写路变更会触发插件重挂载，volatile 差异走 `_commitVolatile` 原地更新不重挂（cordis-plugin-loader）；③非 volatile 路径面板写直接拒绝（dsh-settings/src/index.ts:388-390）。面板经 `describe` 唯一读路可见，重启存活由补丁文件持久性天然保证。写入为**自然粒度**——每次搜索终局=恰一次持久化写（同 tick 微任务内合并该次并发 append，无计时器、无批量窗口），即落即耐久，宿主崩溃至多丢失在途未终局的搜索。
  已裁弃路线与理由：**方案 B**（插件经 typert SRC 声明回退自建 `<ns>/<method>` remote——零落盘零 revision 但属宿主未文档化内部机制、无入参校闸、无版本稳定承诺、第三方零先例）——违反「先找宿主或项目已有契约」，未文档化机制随时静默断裂，v1 拒用，待宿主文档化插件 remote 契约后另票重评；**方案 C**（storage domain 全量留底＋有界镜像）——本票留底总量=上限 200 条，镜像即全量，双写复杂度无对应收益，不取。**不订阅 `settings/document-updated` 做自动刷新**：通道存在（remote 转发 allowlist 在列）但每搜一广播，订阅=面板在用户编辑中被持续重拉干扰，违背静默面定位；刷新维持三时刻（SRH-005）。
  **revision churn 的已知代价与处置**：每次留底写重写 patch 文档、推 revision、广播 document-updated（dsh-settings/src/index.ts:311-318）；`settings/mutate` 的 expectedRevision 过期为硬拒绝（`SETTINGS_CONFLICT` 携 expected/actual，无 last-write-wins，dsh-settings/src/index.ts:392-396）——即并发搜索可撞用户保存。处置归 **SRH-007 冲突自动重放条**（新立），不接受「用户保存常撞冲突」为终态。文档体积披露：200 条全量≈数十 KB，patch 文件可读性轻微让步，换取全官方契约。
- **DD-2 挂钩点**：留底在 `search()` 闭包内统一收口（`run().finally` 一处覆盖成功/失败/取消），此处 query/startAt/attempts 同现；成功返回形不携带 attempts，故不得把留底挂在 provider 返回处。逐跳耗时在条目循环内以既有时刻量补记到留底专用结构，公共 `attempts` 形状契约（「逐位不变」纪律）零触碰。
- **DD-3 记录不进 Config 规范化读面**：`normalizeConfig` 不透传未知键的先例即隔离面——服务端自读 raw，搜索行为对留底键零感知；schema 仅加 `.volatile()` 声明使面板投影形状稳定。
- **DD-4 官方分支与 fetch**：官方 DeepSeek 路由不经 `createSearchChain`，v1 不记（口径入披露句）；fetch 留底另列未来票。
- **DD-5 无后台进程**：聚合是面板渲染期纯函数；刷新三时刻（打开/保存后/手动）之外面板不拉数据——宿主 settings 通道对面板无常驻订阅为既有事实。

## 测试与镜像触点

- 新台架（`test/` 内，命名含来源票号供反查，#176 口径）：`searchlog-chain-218.test.js`（SRH-001/002/006，chain-harness＋logCapture＋redact 矩阵）、`searchlog-panel-218.test.js`（SRH-003/005/007，openPanel＋fetchStub＋DOM 序钉＋全保存路径矩阵）、`searchlog-agg-218.test.js`（SRH-004 全码映射矩阵）。
- 既有钉复跑零 diff：FB-002/PX-007/POOL-006 家族、logger-wiring-114、fetchStub 保存保护族。
- 文档联动：`docs/specs/AGENTS.md` 草案索引行、`docs/user/` 面板说明、`docs/user/upgrade.md` 版本节（随发布）、README 功能句（如列）。
