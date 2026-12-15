# 搜索顺序、预算与错误

本规格适用于自定义搜索链。是否进入自定义链由 [DSH-005](dsh-integration.md#dsh-005-deepseek-官方-api-路由)决定。

## FB-001 自定义顺序与降级条件

- **要求** 每次搜索以当前已保存列表为准，从上到下串行尝试。已停用及缺少所需 key 的条目须跳过，出站请求数为零。每个条目最多向其供应商提交一次查询。列表中同型条目以各自 ID 区分。
- **要求** 第一个返回有效来源的条目结束搜索。当前条目确认无结果、通道超时或出现 [FB-005](#fb-005-失败分类与排查提示)的可降级失败时，在总预算内继续下一条。宿主取消、总预算耗尽或明确的上游内容策略拒绝须分别终止。宿主判定查询无效时无出站请求。
- **来源** [原始需求 R5、R6及新版可排序和停用需求 R9](../../project/requirements.md)。
- **验收** 配置三个不同结果的条目，置换任意供应商的顺序并关闭中间项。核对实际请求与已保存列表一致，首个有效结果停止后续调用。另用同型条目、缺 key、网络失败和拒绝响应验证分支。

## FB-002 成功结果与提示

- **要求** 有效来源必须有可解析的绝对 HTTP(S) URL，标题和摘要按适配规格提供。适配器返回全量映射来源，不得按 `maxResults` 本地切片；截断与 `truncated` 置位由插件边界（搜索链）对成功条目的结果统一执行。链须按成功条目的结果顺序返回 `sources`。若超过 `request.maxResults`，保留前若干条并置 `truncated: true`，其余情况为 `false`。宿主提供整数 `maxResults ≤ 0` 时，链层钳为 1；非整数或未提供视为不限。
- **要求** 当此前有启用条目被跳过或失败时，`content` 首行须标明实际使用的条目。对于提供纯来源的适配器，供应商生成的正文不得作为通用 `content`。有单独呈现条件的适配器遵循对应规格。
- **来源** [原始需求 R2、R6及新版自定义链要求 R9](../../project/requirements.md)。
- **验收** 设 `maxResults` 为 3，令替身返回 2、3、4 条，核对分别返回 2、3、3 条，只有第三次标为截断。让首个条目成功及后续条目接管，分别核对来源只来自成功条目，并核对接管时的提示。

## FB-003 预算与取消

- **要求** 插件总预算 `timeoutMs` 为正整数毫秒，默认 `25000`。预算从单次搜索开始计算，涵盖凭据、代理、请求和解析。自定义链**预留优先**分配（[#233 修订注](#fb-003-预算与取消)）：条目的可选字段 `minBudgetMs` 是**保底等待窗口**——链起点有效总预算自动对齐 `max(timeoutMs, Σ 启用条目的 minBudgetMs)`（配置对齐不变式，抬升时链起点一条 `info` 事件）；轮到条目 i 时（含其自身还有 r 个启用条目待轮到、含尚未检查凭据的启用条目；这些条目保底之和为 R；当前剩余为 remaining）分配预算 = `minBudgetMs_i + floor(max(0, remaining − R) / r)`，向下取整——各剩余条目的保底全额预留，超出预留的余额按公平份额分给各条目。跳过或提前结束带来的余量分配给后续条目。无可用时间时不得发出请求。官方分支使用整体预算，受同一宿主取消信号约束。
- **要求** 条目到期须取消当前请求，剩余总预算允许时可继续，迟到结果不得改变本次搜索。宿主取消或总超时须取消在途操作且不得再请求。
- **来源** [原始需求 R3、R5、R6及新版任意长度链要求 R9](../../project/requirements.md)。
- **验收** 用受控时钟覆盖单项和多项、禁用项、缺 key、前项提前出结果、条目超时和总超时。核对分配不超总预算、状态转换有依据、取消后出站请求数不再增加。#233 新契约的验收（保底式推导值、总预算抬升、全缺省均衡兼容三族矩阵）见 #233 修订注第⑦条。

### FB-003 修订注（#233：minBudgetMs 重定义为保底等待窗口）

- **修订注（草案，裁决日期 2026-12-07，Refs [#233](https://github.com/AMindFlow/dsh-fleetseek/issues/233)，用户直令）**：v0.3.6（#197）曾把 `minBudgetMs` 做成「门槛＋零出站跳过」门；人工目视放行轮维护者直令判定该语义**需求未对齐**——原话：「实际上最小预算应该是指这个条目最少要等多久，因为有的 provider 是尽力搜索最好的资料，要的时间很久，不要因为稍微晚一点就浪费额度。所以总预算也会跟着所有最小预算而变动，总预算要自动对齐不低于条目的最小预算。」本注将其重定义为**保底等待窗口**（先预留、余额均分），预算不足不再产生跳过。逐条：
  - **① 勘误**：#233 issue 正文所写 `totalBudgetMs`、默认 `12000ms` 为口误，单一事实源 = 顶层键 `timeoutMs`、默认 `25000`（本文原句为准），契约以实装键面登记。
  - **② 总预算对齐**：有效总预算 = `max(timeoutMs, Σ 启用条目的 minBudgetMs)`（缺省/脏值 = 0，判据沿 #197 消费侧口径）；仅当 Σ 保底 > `timeoutMs` 时抬升，链起点一条 `info` 日志事件（要素：`timeoutMs` 值、Σ 保底值、本轮有效值；无查询词、无凭据）。不抬升不发此事件，零新增配置键。
  - **③ 分配式**（「要求」段已改写）：`budgetMs_i = minBudgetMs_i + floor(max(0, remaining − R) / r)`，其中 R = 剩余启用条目（含自身）保底之和。推论不变式（矩阵推导基准）：条目实得 ≥ 自身 `minBudgetMs`（保底）；实得 ≤ remaining（`budgetMs_i ≤ remaining` 由 `min_i ≤ R ≤ remaining` 与 `floor((remaining−R)/r) ≤ remaining−R` 保证）；`remaining ≥ R` 为归纳不变式——只要条目实耗不超其分得预算，后续条目保底恒可行。脏值条目按缺省（0）参与 Σ 与 R。
  - **④ 全缺省逐字兼容（反向断言面）**：全体启用条目无 `minBudgetMs` 时 `R = 0`、分配式退化为 `floor(remaining / r)`——与 v0.3.7 前公式**逐字等值**，存量配置行为零变化；`remaining ≤ 0` 停发、`budgetMs <= 0` 静默 continue 先判面逐字不变（预留全挤占致 0 时形同此形，如实登记：如 `total=10000, min=[0,10000]` 时首条目分得 0、静默跳过本轮，全部预算兑现给保底条目）。
  - **⑤ 跳过面收缩**：`SKIPPED_MIN_BUDGET` **新链零生成**（反向断言在链输出码表面）；原门槛门全形态退役——跳过 `attempts` 行、reason「分配预算 Xms < 条目下限 Yms」、逐条目 warn「search-chain 条目零出站跳过」、`CHAIN_BUDGET_EXHAUSTED` 汇总注「另有 N 条目因条目预算下限零出站跳过」、全下限跳过空成功终态（护栏随之不可用，退役）。`SKIPPED_NO_KEY` 全形态零改动。
  - **⑥ 呈现面裁决（lead 裁，对 #233 issue 正文的收窄）**：归因码常量与搜索记录徽标映射「跳过（无凭据/预算下限）」**保持零改动**——历史流水（本地至多 200 条）是历史事实，呈现面不回改、只生成面清零；面板帮助面按 [settings-ui.md](settings-ui.md) #233 修订注落新披露（「?」载体）。用户文档（getting-started §6、troubleshooting、upgrade 0.3.7→0.3.8 节）同步改写，历史编年节不回改。
  - **⑦ 零改动清单**：条目到期/宿主取消「要求」段、`ctx.budgetMs` 接线语义与适配器契约、池内共享（POOL-004 名义 `ctx.budgetMs` 锁定形态：全缺省场景公式等值故名义值不变）、在途超时计费归属（FB-003 呈现面增量）、官方分支整体预算——全部逐字不动。
  - **⑧ 测试纪律（#176）**：先红后绿；矩阵三族 =「慢 provider 获保底窗口」「总预算自动抬升/不抬升」「全缺省均衡兼容（含 `budgetMs === minBudgetMs` 边界发出形）」；#197 旧矩阵的同类型矩阵格一并纳入测试台翻正（`test/ft-197-min-budget.test.js` 不得留外，无凭据族保留），新测试族名带 233 供反查；红绿两态实证入交付记录。

## FB-004 正常无结果和终态错误

- **要求** 空列表或全停用时须报告未配置可用工具。所有启用条目均因缺必要凭据跳过时，须说明缺失项。已尝试的条目中至少一条明确无结果且没有失败时，返回 `sources: []` 和 `truncated: false`。若存在失败且全链未获有效来源，须抛出 `WebError`，按尝试顺序附条目与脱敏原因。
- **来源** [原始需求 R5、R6及新版可停用要求 R9](../../project/requirements.md)。
- **验收** 分别令列表为空、全停用、全缺 key、一个明确空结果和混合上游失败与空结果，验证各终态。前项失败、最后一项正常空时仍须返回包含失败原因的错误。

## FB-005 失败分类与排查提示

- **要求** 必须区分凭据或权限、额度、限流、代理、直连网络、通道参数限制、单项超时和异常响应。HTTP `401`/`403` 属凭据或权限。额度问题为 HTTP `402`，或上游码 `insufficient_quota`、`QUOTA_LIMITED`（后者来自第三方文档，实机样本待证认），无论有无状态码均按额度优先判定。其他 `429` 属限流。其他 HTTP `4xx`（含 `400`、`432`、`433` 等厂商码）由链统一归类为通道参数限制；具体接口的厂商码可由适配器按适配规格在本地重分类（Tavily 用量超限码 `432`/`433` 属适配器本地额度特例，见 [TAV-002](tavily.md#tav-002-结果映射与正常空结果)），链按适配器抛出的码消费。针对具体接口的错误细分由适配规格定义。错误须指出对应条目和可核查的配置，遵守 [CFG-003](config-network.md#cfg-003-凭据隔离和脱敏)。内部程序违约（不带条目分类码的错误）原样向调用方暴露，不包装、不再发起新的上游请求。本句「不带条目分类码」不含条目执行期的 `ENTRY_*` 与 `CONFIG_*`（含 `PAC_*`）带码错误：这些按 [FB-006](#fb-006-条目执行期带码错误的降级与裸上抛)降级，不属本句裸上抛面。`TRANSPORT_RELEASED` 与全局 `CONFIG_*` 两类带码错误的裸上抛去向同经此面，措辞见 FB-006，本条不重述。
- **来源** [原始需求 R5、R6](../../project/requirements.md)。
- **验收** 对不同上游注入鉴权、额度、限流、代理、异常格式及程序错误。核对正常降级条件、终态原因与脱敏信息，程序错误后不得发起新的上游请求。

## FB-006 条目执行期带码错误的降级与裸上抛

- **要求** 条目执行期适配器上抛携带 `ENTRY_*` 或 `CONFIG_*`（含 `PAC_*`，见 [CFG-005](config-network.md#cfg-005-pac-代理路由)）码的错误时，链必须按条目级失败处理：以原码记入 `attempts`（沿用 FB-004 的尝试顺序），该条目计为失败并在总预算内继续下一条目；不得整链终止，也不得把原码压平为 `ENTRY_*` 归因码。`transport.open` 与代理建立期的 `CONFIG_*` 同属条目执行期，同样降级适用（[lead 裁决27](https://github.com/AMindFlow/dsh-fleetseek/issues/13#issuecomment-7141533377)）。全链未获有效来源进入终态时，`WebError` 的 `details.attempts` 必须按尝试顺序携各条目的原码，不改写、不压平。
- **要求** 两类带码错误不受本条降级，必须裸上抛——原错误对象原样暴露，不包装、不改码，且不产生条目级 `attempts` 记录、无出站请求：全局 `CONFIG_*`（链级配置快照读取自身失败，发生在条目循环之前，无条目上下文）；`TRANSPORT_RELEASED`（停机释放后拒发，属 FB-005 程序违约暴露面，不是条目分类）。
- **来源** [lead 裁决27（Issue #13 评论）](https://github.com/AMindFlow/dsh-fleetseek/issues/13#issuecomment-7141533377)。
- **验收** 用条目替身分别抛 `ENTRY_PROXY`、`CONFIG_INVALID`、`PAC_ROUTE_FAILED`，核对降级到下一条目、成功结果照常返回、成功路径的尝试记录保留原码。构造两条目全败（一条目执行期 `CONFIG_INVALID` 加一条目网络失败），核对终态 `WebError.details.attempts` 按尝试顺序分别携两条原码。令链级配置读取自身抛 `CONFIG_INVALID`，核对原错误对象原样上抛、零条目执行、无 `attempts`。注入 `TRANSPORT_RELEASED`，核对同样裸上抛、不降级。令 `transport.open` 抛 `CONFIG_INVALID`（代理无效），核对降级到下一条目且成功路径的 `attempts` 保留原码。

## 设计决定

- （draft，裁决日期 2026-11-25；本节汇总 WP0–WP12 交付期间已落地的链与适配器横向契约，裁决记录见各适配器交付记录及源码 TODO-P/TODO-BRV/TODO-EXA 条目；WP7 发布验收通过后随条款一并生效）
- **适配器形状（A5）** `Backend = { type, search(ctx) }`，`ctx = { entry, query, maxResults, key, fetch, budgetMs, signal, clock, log }`。链经 `transport.open(entry)` 取得 `ctx.fetch` 后再调用适配器（A6），适配器不得自行建立连接。
- **maxResults 下限守则** 宿主提供整数 `maxResults ≤ 0` 时，链钳为 1；非整数或未提供按不限处理（适配器收到的是 ≥ 1 的整数或无有效整数）。适配器不做钳制；向供应商发送请求参数（Tavily `max_results` 封顶 20、DeepSeek Search `count` 封顶 50、Brave `count` 封顶 20、Exa `numResults` 原值）按各适配规格执行。
- **结果契约** 成功 `resolve { sources, content? }`，`sources` 为按供应商顺序的全量有效来源，适配器不本地切片；截断与 `truncated` 由链的 `buildSuccessResult` 统一执行（FB-002）。空数组表示明确无结果（FB-004）。
- **错误契约** 可降级失败 `throw` 携带 `.code ∈ ENTRY_CODES` 的错误；条目执行期 `CONFIG_*`（含 `PAC_*`）带码错误同属可降级条目级失败（FB-006），故 `attempts` 码 ∈ `ENTRY_CODES ∪ CONFIG_CODES`；`TRANSPORT_RELEASED` 与全局 `CONFIG_*` 为裸上抛面（FB-006），不记 `attempts`；宿主取消 `throw` `name = "AbortError"` 且不带 `.code` 的错误（不属条目分类），链据此终止整链并拒绝，不降级（FB-001/FB-003）；预算到期 `throw` 携带 `.code = "ENTRY_TIMEOUT"` 的错误（FB-003 条目到期，可继续后续条目）；内部程序违约 `throw` 无码错误，原样暴露（FB-005）。
- **预算与取消接线** `ctx.budgetMs` 为条目预算（正整数毫秒，FB-003 分配式实得值——#233 修订注「预留＋余额均分」式，全体缺省 `minBudgetMs` 时即原均衡公式）；适配器须经 `ctx.clock` 调度预算并在 `ctx.signal` 与预算到期合并的中止下完成请求与读体，响应读取同样在预算之内；宿主取消与预算到期两种原因必须按错误契约区分，迟到结果不得改变已收敛的搜索（FB-003）。
- **FB-006 裁决与生效**（draft，裁决日期 2026-11-25；lead 裁决27，源于 PR#35 审阅 P2-b）。本条待 WP7（#13）发布验收通过后随条款生效。
- **FB-006 测试与代码路径** 条目执行期降级 oracle：`test/chain-coded-failure-policy.test.js` P2-b①–④；全局 `CONFIG_*` 裸上抛 oracle：同文件 P2-b⑤；`TRANSPORT_RELEASED` 裸上抛既有绿见 `test/transport-passthrough.test.js` P1-1 `raw` 行（该行现仅覆盖 `TRANSPORT_RELEASED`）。条目执行期可降级码集：`src/search.js` 的 `isEntryPhaseCode`（`ENTRY_PHASE_CODE_VALUES` = `ENTRY_CODES ∪ CONFIG_CODES`）。
- **FB-006 open 期现状** `src/transport.js:125-134` 的 `classifyProxy` 分支抛 `CONFIG_INVALID`；`src/search.js:360` 的 `transport.open(entry)` 位于条目 `try` 之外，当前实现尚未按本条降级。修复在 `feat/open-degrade` 并行落地，本规格先行。CFG-005 只规定报阶段，条目执行期弹性归 FB 家族，本条为该补位。

## #86 POOL 修订注（多 key 池与顺序/预算交互，Refs #86）

- **FB-001 单查询语义细化**：条目池（`credentialRefs` 非空）时，「每个条目最多向其供应商提交一次查询」细化为**每个凭据候选（key）最多一次查询**——同一查询串按槽序轮转，条目整体仍计一条目（`attempts` 一行，失败明细携 `pool` 对象）；轮替码限凭据/权限、额度、限流三类（`CREDENTIALS`/`QUOTA`/`RATE_LIMITED`），其他可降级失败不轮替直接计条目失败；每次切换恰一条 `warn`「轮替」日志事件（含 `entryId`/`fromIndex`/`toIndex`/`code`）。
- **FB-003 预算与池共享**：池内候选共享条目总预算，逐候选传入**剩余**预算（`race budgetMs = remaining`）；适配器收到的名义 `ctx.budgetMs` 不变（POOL-004① 锁定为 3000）。预算耗尽时刻的超时：发出前发现耗尽 → 该候选**不计** tried；在途超时 → **计** tried（`code: TIMEOUT`）后条目超时终态。池全缺席（所有引用解析不到）时回落既有下层解析链（环境变量/托管记录/legacy YAML），各读一次；池命中时零下层读取（POOL-007）。
- **FB-004 失败明细增量**：条目级 `attempts` 失败记录在池条目上附加 `pool = { size, tried, outcomes: [{ index, code }] }`（A1/A2：`size`=池规模，`tried`=已试候选数，`outcomes` 按轮转序携各候选原码）；单凭据链（legacy 形态）零感知、记录逐字节不变。
- **FB-005 原因文案增量**：池条目多 key 全部失败（`fromPool` 且 `tried ≥ 2`）时排查原因前置「全部 N 把 key 失败：」，其余条目（含单凭据、含 TIMEOUT）文案不变（TIMEOUT 永不池措辞）。
- **FB-002 接管提示增量**：池条目发生 key 切换后成功（`fromPool` 且 `switched` 且 `poolSize > 1`）时，`content` 首行前置「已使用第 N/M 把 key」（N=实际生效槽位 1 基序号，M=池规模；既有提示在其后一行）。

## #197 修订注（条目最小预算下限与在途超时计费归属，Refs #195/#197；裁决日期 2026-12-02）

- **FB-003 消费面增量（minBudgetMs 保底等待窗口，#233 语义翻正）**：条目可选字段 `minBudgetMs`（正整数毫秒；缺省不实体化=禁用；读写双向校验的 `normalizeEntry` 同判据，非法值 `CONFIG_INVALID` + `fieldFamily="minBudgetMs"`；脏快照（旁路配置写入校验、直改盘）非正整数形态消费侧视同缺省、按 0 参与 Σ 与 R，绝不断链——字段面判据逐字沿 #197 原句）。**语义 = 该条目的保底等待窗口**，消费全量并入 [FB-003 预算与取消](#fb-003-预算与取消) 改写后「要求」段＋#233 修订注：链起点 Σ 预留与有效总预算对齐、条目分配式 `minBudgetMs_i + floor(max(0, remaining − R) / r)`、预算不足零跳过（`SKIPPED_MIN_BUDGET` 新链零生成，原门槛门形态全退役，见修订注⑤）。零新增配置键、零新增公开码、零新增返回形。~~零出站跳过门（v0.3.6/#197 形）~~ 自 0.3.8 起作废；历史搜索记录中的既有 `SKIPPED_MIN_BUDGET` 行按 SRH 呈现面原样回看（呈现映射零改动，修订注⑥）。
- **在途超时计费归属（FB-003 呈现面增量，零新增公开码）**：条目 `TIMEOUT` 且 post-connect 相位证据成立——带内（后端/传输以 `markPostConnectPhase` 标记的分类超时错误）或迟到（预算到期按 timeout 收敛后，携标记的分类拒绝回写 `latePhase` 归属；迟到结果本体仍按 FB-003 迟到结果纪律一律忽略，不重发不重归因）——`attempts.reason` 在原 TIMEOUT 文案后以「；」追加「在途超时：请求已写出，本次调用可能已产生供应商费用」并带 `billingNote: true` 追加键，`warn`「search-chain 条目失败」事件同携注记。无证据（真实网络下证据未收敛=拿不准）、可证 connect（`ConnectTimeoutError`/`UND_ERR_CONNECT_TIMEOUT` 族，PX-004 查询未提交供应商语义）→ 零注记，文案与事件形状逐字节不变（保守假阴性：绝不误计费恐吓）。升级（全局代理改道）请求与被锁定为仅代理的请求，其超时归因文案零变化（其证据面不在本增量的接线范围，#120/#88 既有锁定面原样）。

## #302 修订注（并行形态对 FB-001/002/003/004 的增量；行为主体见 [parallel-search.md](parallel-search.md) PARA 族；裁决日期 2026-12-15，Refs [#302](https://github.com/AMindFlow/dsh-fleetseek/issues/302)）

- 本注只登记并行对既有条款的**增量与让位**，不改写上述历史正文；未列面逐字不变。并行的完整行为、默认值与验收以 PARA 族为单一来源。
- **FB-001（并行让位注）**：`parallel = off`（缺省）或非并行路径逐字节沿用本条现行全部要求；`auto`/`always` 判入并行时「从上到下串行尝试、首个有效结果停止」让位于 [PARA-001](parallel-search.md#para-001-模式与并行池) 并行池语义——跳过判定（停用/缺 key）、零出站纪律、条目身份与「同型条目以各自 ID 区分」逐字沿用。「参与并行」开关经 #302 裁决 1 退役不做。
- **FB-002（成功结果首行替代注）**：并行模式的成功首行提示 = [PARA-005](parallel-search.md#para-005-终态与并行标注) 并行标注行（规范字面冻结在该条），**替代**本条「`content` 首行须标明实际使用的条目」的条目提示行；条目级归因由调用记录 `par` 与逐跳承载（[PARA-007](parallel-search.md#para-007-留底与记录披露)）。渠道归属行（POOL key 位次/PX 升级事实）由正文渠道现行文本承载、与并行标注行各占一行。截断与 `truncated` 统一执行面不变，但截断输入改为 PARA-004 合并融合后的来源序列（合并后截断、顺序不变式见 PARA-004）。
- **FB-003（并行修订注）**：并行模式预算语义整体替换本条分配式——`timeoutMs` = 整次搜索墙钟、有效墙钟对齐式 `max(timeoutMs, 池内条目 minBudgetMs 最大值)`、每渠道预算 = 发出时剩余墙钟、「预留优先分配式（保底＋余额均分）」**只作用于串行路径与 `parallelMaxProviders` 尾巴段**；`minBudgetMs` 在并行池内语义 = 不被快停取消的保底等待窗口（PARA-003）。取消纪律（宿主取消冻结出站、迟到结果不改已收敛搜索、到期取消当前请求）对每渠道逐字沿用，取消面扩展为 `externalSignal` 广播全部在途渠道。`CHAIN_BUDGET_EXHAUSTED` 终态判定与呈现不变。
- **FB-004（并行注）**：终态判定逻辑零改动；并行模式补充——任一渠道有有效来源即成功终态（部分成功默认，[PARA-005](parallel-search.md#para-005-终态与并行标注)）；全败 `WebError` 的 `details.attempts` 按拖动顺序（非完成时序）确定性列出；`PARA_CANCELLED` 为非失败诊断标记（`SKIPPED_*` 同族形态），不入 attempts、不计 failed。
- **FB-005（零改动确认）**：归因码集与分类规则零改动；`PARA_CANCELLED` 不是失败分类、不入 `ENTRY_CODES`（FB-005 八类封闭集不动，先例 = `SKIPPED_MIN_BUDGET` 不入码集形态）。
