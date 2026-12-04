# 搜索记录（留底与面板）

本规格定义搜索链运行留底与设置页「搜索记录」面板：每次经自定义链的搜索调用留一条查询级记录（时间、查询文本、终态、逐跳尝试序列含耗时与出站路径），面板展示历史流水与按供应商聚合的出站请求数、路径形态计数与失败归因分布，供用户自查并据此调整代理与预算配置。留底与面板数据全部留在本机；面板是用户主动查看的静默面，即时用户面（结果首行状态行、接管标注、池用量注记等）零改动。本规格只作用于自定义链的条目循环；官方 DeepSeek 分支（[DSH-005](dsh-integration.md#dsh-005-deepseek-官方-api-路由)）不经本链、不产生记录（呈现面必须如实说明该口径）；fetch 接管（FT 系列）不在本规格范围。全部新配置键存于既有 `search-chain` 行 id / 配置命名空间 / provider id 之下，该标识符永久不变（[HANDOFF-20261128 红线](../../project/HANDOFF-20261128.md)）。

归因语义零新增：本规格不造第二套码表，留底与分桶全部以既有码表为单一来源——条目码 [FB-005 归因码集](fallback.md)（`ENTRY_CODES`，src/constants.js）、跳过码（`SKIPPED_NO_KEY`/`SKIPPED_MIN_BUDGET`）、终态码集（`CHAIN_CODES`）与池明细（[POOL-006](key-pool.md)）。

## SRH-001 查询级留底记录与形状

- **要求** 每次经自定义链的搜索调用**自链启动起**（进入 `search()` 闭包）到一切终局（成功、全链失败、终止类失败、宿主取消一律含），链必须落一条查询级记录，字段恰为：`ts`（本次调用起始时刻，epoch ms）、`q`（查询文本，截断规则见 SRH-002）、`end`（终态：成功有结果 `OK` / 成功空结果 `OK_EMPTY` / 宿主取消 `CANCELLED` / 其余五态**字面透传 `CHAIN_CODES` 常量实值**（NOT_CONFIGURED/ALL_KEYS_MISSING/UPSTREAM_FAILURES/BUDGET_EXHAUSTED/CONTENT_POLICY 五键，实值以 src/constants.js 现值为准——如 ALL_KEYS_MISSING 实值为 `CHAIN_KEYS_MISSING`，不得凭键名臆造串面，钉法=常量引用而非手写字符串），`CHAIN_CODES` 本体不改写；真新枚举仅 `OK`/`OK_EMPTY`/`CANCELLED` 三个展示层字面）、`ms`（总耗时，受控时钟差值）、`hops`（逐跳数组，按尝试顺序；每跳字段**封闭集**恰为：条目 `entryId`、条目名 `name`、厂商类型词 `type`（如 `brave`/`tavily`，非敏感配置词）、`code`（既有归因码逐字透传；成功跳用字面 `OK`）、该跳既有 `reason` 文本**原样透传**（**失败/跳过跳必有；成功跳省略该键**——既有成功不造 reason，留底不新造）、**`out`（该跳出站请求数，闭包事实计数：跳过=0；单发尝试=1；池跳=实际发出请求数（失败跳取池明细 tried、成功跳取 key.index，均 1 起同数值源）；发生全局代理改道的跳再 +1（改道腿各自一次出站，escMeta 事实）**）、该跳耗时 `ms`、出站路径词（`直连`/`自有代理`/`经全局代理`——与 PX-007 呈现同源词表）；池条目跳另含 `key`={index, size}——`index` **从 1 起**，与池明细 `outcomes[].index` 及首行「已使用第 N/M 把」的 N 同源同值（search.js `i+1` 实装钉；成功跳的 N/M 取 finalizeSuccess 同数值源，闭包内可得），面板显示零换算；`size`=池规模。`end` 判法=链终局落点直通（resolve：`sources.length===0`→`OK_EMPTY` 否则 `OK`；reject：`WebError.code` 常量透传），**不自造第二套判定**——terminalResult 全部既有分界（含 #197 预算下限零误报护栏、沉默项空成功同族）逐字生效。逐跳耗时为本规格新增的内部计时，取自既有条目级计时刻量；**公共返回形与对外 `attempts` 数组的形状必须零变化**（FB-002/PX-007/POOL-006 钉形不动，记录独立构造，不从返回形反推）。**链未启动的失败零记录**：getConfig/装配/预取消等在进入闭包前抛错的调用无查询级事实可记，其可观测性由既有 warn 事件承担；程序违约类裸上抛同样零记录。
- **要求** 记录经配置的持久面承载，必须满足：(a) 设置面板经 `settings/describe` 可读到（面板唯一读路，见 SRH-005）；(b) 宿主重启/插件重载后存量记录仍可读（容量上限内）；(c) 记录的写入不得改动既有配置键的任何值（SRH-007 写域隔离）；(d) 记录不得进入宿主日志以外任何外发面。具体承载底座为实现选择，见设计决定 DD-1。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 行为要求「数据层」。
- **验收** 1. 受控时钟 chain-harness：三条目链（直连失败→池条目经全局代理改道成功），断言记录逐字段等值——`hops` 两条的 code/耗时（=注入的时钟差值）/路径词/`key`={位次,规模}，`end`=成功有结果，`ms`=总差值。2. 全链失败（全条目 `ENTRY_NETWORK`）：记录完整落底，`end`=`UPSTREAM_FAILURES`，hops 数=尝试条目数。3. 同场景断言搜索返回形与失败错误的 `details.attempts` 形状与修复前逐键一致（公共形状零变化钉，FB-002 既有钉复跑全绿）。4. 官方分支态（官方路由在+开关开）执行搜索：链不出场，持久面记录数零增长（口径钉）。5. 写入两条记录后模拟插件重载，`describe` 投影仍含两条。

## SRH-002 留底隐私闸与截断

- **要求** 留底隐私为**双层**实现，两层各自钉死：
  - **(a) 字段封闭集零凭证面**：凭据**值**（API key 明文）、带认证信息代理 URL、key 池任何 secret 面**零入留底**——由形状构造保证（池跳只记位次与规模；无凭据类字段），不以过滤兜底。**引用名（凭据/代理 ref 名）与脱敏端点形态属合法留存面**：设置面板用户面本就展示引用名，留底同面不构成新暴露——`reason` 透传中「缺少凭据：<引用名>」类文本允许在场。任何实现若给记录增补字段、或让凭据值/带认证 URL 本体进入任何字段，即违例。
  - **(b) 自由文本 sanitize 闸**：三个自由文本字段——`q`、条目 `name`、跳 `reason`——写入前逐字段过 `sanitizeLogText` 最后闸（`reason` 程序生成文案本就全量过闸，URL 形态统一脱敏无损失）（沿用 [CFG-003](config-network.md#cfg-003-凭据隔离和脱敏) 纪律与 host-log 实现，**闸后存储**，不是闸后展示）。闸的能力如实=URL 形态处理（带认证 URL→`scheme://host` 端点形态、query/fragment 剥除）；**不承诺裸 key / 自由文本秘密识别**——用户把任何字符串打进查询文本，按其自有数据原样留存（截断后）。`q` 过闸后再按 **160 个 Unicode 码点**截断（`Array.from` 语义，不得切开代理对；次序钉=先闸后截；存储侧即截，面板「全貌」展示存储文本，不得暗示可还原）。 sanitize 输出的 `scheme://host` 端点形态出现在 `q` 中属允许（既定行为）。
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

- **要求** 设置页 settings.section 末尾新增「搜索记录」区块（条目列表之后，零动既有行），含：区块标题与披露行（口径近似＋官方分支不记录＋上限 200，三句各配 `helpTip` 问号族，#209 单一来源复用）；「记录搜索历史」开关行（全局开关行家族）；聚合卡列表（SRH-004，每供应商一行，版式复刻既有卡片行徽标族，不新造行组件）；历史流水列表（时间倒序；行=时间＋查询截断＋终态徽标＋跳数徽标，点击展开逐跳明细——复用既有可展开内联说明家族；空态提示行）；「刷新」按钮——重新拉取投影（既有 `load(true)` 通道），刷新只发生在打开面板、本面板保存后与手动点击三处，**不得**引入轮询或事件订阅。「全貌」=展开该记录存储字段的完整展示。既有即时用户面（结果首行、接管标注、池用量注记）文案与形状一字不动（FB-002/PX-007/POOL-006 测试钉不动）。
- **要求** 新区块每个控件携 `data-role` 入面板测试 ROLE 表；危险按钮走既有确认弹窗族；dark/浅色双主题零自定义新 CSS 优先（复用既有类名，复用优先直令）。
- **来源** [GitHub Issue #218](https://github.com/AMindFlow/dsh-fleetseek/issues/218) 行为要求「呈现层」与「不在本票范围」；刷新语义为本规格裁决（无订阅通道为宿主事实）。
- **验收** 1. openPanel 装架：新区块 data-role 齐备、DOM 展平序在条目列表之后（DOM 序钉法）。2. 有记录态：流水行按时间倒序渲染、展开见逐跳（含耗时与路径词）；空态提示在场。3. 刷新按钮恰触发一次 describe（fetchStub 计数）；fake timers 下静置 10 分钟零自动重拉（无轮询钉）。4. 双态主题类名扫查：新区块 select/button/badge 全部命中既有类名（两件套家族），零新选择器（若确需新 CSS 逐条列册并经 lead 签核——复用优先）。5. FB-002/PX-007/POOL-006 既有测试文件零 diff 全绿（即时面零改动钉）。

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
