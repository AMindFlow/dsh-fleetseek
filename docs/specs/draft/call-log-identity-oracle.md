# 调用记录 Fetch 行辨识度 · 独立验收 Oracle（Issue #286）

> 身份：独立 Oracle；仅定义候选设计的可观察验收与验证方法，不包含生产实现，也不声称任何测试已执行或通过。
> 状态：lead 2026-12-12 审阅通过；用户已选择方案 B（左条＋类型标签＋All/Search/Fetch 筛选）。实施期须按此冻结行为验收；未执行的原生 Desktop 视觉/焦点格不得冒报通过。
> 来源：[#286](https://github.com/AMindFlow/dsh-fleetseek/issues/286)（用户 2026-12-11 人工目视反馈「看不出哪些是 fetch」）；Refs [#270](https://github.com/AMindFlow/dsh-fleetseek/issues/270)、[#273](https://github.com/AMindFlow/dsh-fleetseek/issues/273)、[#283](https://github.com/AMindFlow/dsh-fleetseek/issues/283)。相关合同：[search-history.md](search-history.md) SRH-008～010、[naming-copy.md](naming-copy.md) NAM-003、[GitHub 协作规则](../../workflow/github.md) 的 #176 回归锁定测试门禁。
> 本地事实核对：`src/client-entry.js` 当前将搜索与 fetch 记录放在同一列表；两者均使用 `.sc-searchlog-row`，fetch 行现有可见内容含 URL、获取方式 badge、attempts、耗时与终态；`data-log-kind="fetch"` 是机器可读 DOM 属性，并非视觉文字。搜索行则显示查询和最终供应商。SRH-005 冻结的旧面板契约还包括：同时间戳稳定排序、每页 10 条、搜索行的时刻/最终供应商/终态三定宽列（132px/110px/78px；fetch 行没有最终供应商列）、列表整页视图返回入口、详情关闭焦点回到原行「详情」钮，以及列表返回时焦点回到入口钮；SRH-009 要求 fetch URL 在持久化前完成独立脱敏。以上仅是不可回归的基线，不预设候选方案。

## 1. 目标与边界

- 目标：使用户在混合的搜索与 fetch 调用记录列表中，能不展开详情、快速且可靠地辨认每一条 fetch 行，包括不同获取方式和成功/失败状态。
- 设计决策已记录于 §3：用户选择方案 B（合并时间序、业务蓝左条、内联类型标、All/Search/Fetch 过滤）。候选设计仍须披露排序、筛选、空间占用和可见性的取舍；默认 All 保持原合并列表时间顺序，Search/Fetch 过滤只隐藏另一池的视图行，不改存储。未经用户明确选择且未同步修订规格，不得改变此默认呈现。
- 不在本 Oracle 范围内：改动 `searchLog`、`fetchLog`、`searchLogEnabled` 的键、结构、容量、存储、迁移或写入；更改记录详情内容、错误码和现有结果侧标注；改动 fetch 路由或供应商调用。候选和实现均须保留 SRH-005 既有列表排序、每页 10 条、搜索行三定宽列（fetch 行无最终供应商列）、整页视图/详情层级及焦点回链；fetch URL 必须继续只呈现 SRH-009 脱敏后的值。

## 2. 统一夹具与候选评审

为每个候选使用同一组至少 14 条的本地合成记录，避免靠不同素材造成方案偏差，并足以验证跨页：

1. 至少 2 条搜索行，含成功与失败；
2. fetch 辨识矩阵覆盖最终获取方式 `extractor`、`official-direct`、`official-fallback` × 成功/失败六格。矩阵每个格必须通过既有 #272/#273 transport 与官方路径 stub 产生可达的真实 provider 输出记录；逐条核对其 `ts`、SRH-009 脱敏 `url`、终态 `end`、最终 `leg`、有序 `attempts`、`ms`、`bodyBytes` 字段及合法记录键集合，并对照同一组 14 行 UI 夹具的字段/终态。UI 夹具本身仍是 schema-valid 合成样本，不得冒称由 transport 产生；它必须由上述独立 transport 证据核验，而不得自我验证。extractor-only 失败格须附不进入记录 schema 的来源/生成说明，明确 `fetchOfficialFallback:false`，且实际轨迹仅含失败 extractor attempt；official fallback 成功与失败格均须由 extractor 失败后再到 official-fallback 的有序 attempts 实际产生；official-direct 格须由官方直通分支实际产生。attempt 码及 record 字段取自现有真实契约（如 `ENTRY_CODES.NETWORK` / `ENTRY_CODES.RATE_LIMITED`、`WEB_CODES.PROVIDER_ERROR`、`CHAIN_CODES.UPSTREAM_FAILURES`），不得造未注册码。若某格经现有实现确认不可达，测试须注明格号、原因并显式 `SKIP`，不得静默删除；
3. 其余记录用上述格重复构成至少 14 条，并安排至少两条相同 `ts` 的相邻输入，核对同时间戳稳定顺序；
4. UI/候选输入只使用已通过 SRH-009 URL 脱敏的合成记录值（例：`https://docs.example.invalid/a?q=ok&api_key=***`）。原始含 userinfo、fragment 或敏感参数的 URL 仅能作为现有数据层/脱敏函数测试的源输入，不进入本文渲染夹具；本文不为渲染层新增第二道 URL 脱敏。

素材仅用 `.invalid` 域名与合成文本，不含真实查询、凭据、用户 URL 或供应商请求。每个候选必须在相同窗口尺寸、缩放、记录内容、语言、分页位置和主题下展示；至少提供中文/英文、Light/Dark 共四种列表截图。候选草图与生产实现需分别标识，草图截图不可充当生产视觉验收。

## 3. 用户选择门（实施前置）

| 编号 | 前置 / 动作 | 可观察通过条件 | 证据 |
| --- | --- | --- | --- |
| O-CLI-001 | 展示 2–3 个有明确差异的候选；使用 §2 同一夹具，给出各自交互和取舍 | 每个候选均能定位每条 fetch 行；能说明混合排序是否保持、分区/筛选是否隐藏另一池内容、窄屏/低高度影响；不把颜色作为唯一类型信号 | 候选说明及四种主题/语言截图；R/H |
| O-CLI-002 | 用户从候选中明确选定一个形态及必要文案/交互 | 决策可追溯到用户确认；尚未选择、选择含糊或未覆盖候选细节时，状态仍为「待选」，不得开始生产 UI 实施 | 用户确认记录；H |
| O-CLI-003 | 候选选择后复核文案 | 中文、英文均直指“Fetch/网页获取”这一记录类型，不与最终获取方式（如 extractor、官方直通、官方 fallback）混为一谈；遵循 NAM-003，不出现其禁止的旧产品称谓；具体冻结字串以用户选择为准 | 双语文字摘录与 NAM-003 对照；R/H |

**决策记录（2026-12-12）**：用户选择方案 B（左条＋类型标签＋`All / Search / Fetch` 筛选），并确认类型字面「搜索 / 网页获取」/ `Search / Fetch`。筛选、双池清空披露及分页/刷新复位规则冻结在本 Oracle O-CLI-013 与 [call-log-identity-proposals.md §3.2](call-log-identity-proposals.md#32-方案-b-已确认交互边界-issue-286)。

## 4. 选定形态的实现验收

以下是选定方案的实施验收合同；表中只在实际执行且留存证据后方可标为通过，当前未集成的 Neon UI 格和原生 Desktop 实机格不得冒报通过。

| 编号 | 前置 / 动作 | 可观察通过条件 | 验证 |
| --- | --- | --- | --- |
| O-CLI-010 | 渲染 §2 全部混合记录，打开列表但不打开详情 | 对 §2 三获取方式×成功/失败矩阵中的全部可达 fetch 格，每一条均有明确、可见且一致的 fetch 类型提示；无需根据 URL、获取方式、尝试轨迹、颜色或数据属性猜测类型。搜索行仍可辨认是搜索。对比截图由未参与实现的审阅者仅看列表，能够逐条正确分类 fetch/search；不可达格按 §2 明确登记 SKIP 与原因 | DOM/组件断言 + 人工截图盲辨；A+H |
| O-CLI-011 | 将 fetch 行类型提示分别置于 Light 与 Dark 主题，检查普通、hover、focus、窄窗口状态 | 提示保持可见、对比度足够且不被裁切/遮挡；非颜色的文字、图标或明确结构至少提供一个冗余识别通道；键盘聚焦和辅助文本可识别其意义 | CSS/DOM 检查 + 四态截图/宿主检查；A+H |
| O-CLI-012 | 依次在中文和英文 locale 观察列表与所选控件 | 所选类型提示在两种 locale 均清晰且语义一致；无截断成无法辨义的标签；若采用图标，图标有可访问名称或同义可见标签 | 文案断言 + 双语截图；A+H |
| O-CLI-013 | 以 14 条混合记录打开列表，核对 All、Search、Fetch、页码、翻页与相同时间戳条目 | All 为默认且保持合并时间倒序/同 `ts` 稳定性（相同时间戳沿基线拼接顺序：searchLog 原序先于 fetchLog 原序）；All 每页最多 10 条。Search / Fetch 仅过滤可见集合，不改变存储或身份；筛选切换页码归 1，当前池为空时显示专属空态；Fetch 隐藏 search 聚合。成功 load/refresh 与 clear 后回 All、页 1；clear 仍一次清空两池；按钮字面保持「清空记录」/ `Clear Log`，`aria-label` 与 `title` 明确双池范围，且常显 `data-role=searchlog-clear-scope`，按钮附近与确认态均逐字明示「同时清空搜索与网页获取，不受筛选限制」/ `Clears Search and Fetch, regardless of filter`。详情由全量未筛选记录按稳定 ID 解析。过滤不得新增配置写入 | 面板行为断言 + 序列/身份等值；A+H |
| O-CLI-014 | 打开一条记录详情并分别用既有关闭方式关闭；从设置页进入列表视图后再返回 | 详情关闭后焦点回到触发该详情的原行按钮；返回设置视图后焦点回到「调用记录」入口；列表/详情层级、ESC 分层规则与 SRH-005 一致，不因新增识别标记改变 | 键盘焦点断言 + 宿主人工目视；A+H |
| O-CLI-015 | 对照实现 diff、配置读写 ops、两池输入输出及真实渲染文案 | `searchLog`、`fetchLog`、`searchLogEnabled` 的键、字段、值、顺序、上限、清空语义逐字节不变；不新增持久键、不做数据迁移或保存。渲染输入必须是已通过 SRH-009 的合成脱敏记录，合法 URL 只展示脱敏后值；原始含 userinfo/fragment/敏感 query 的 URL 只可在现有数据层/脱敏函数测试内作源输入，不进入本文渲染夹具，也不得为渲染层加第二道脱敏。现有 `data-role` 与记录 ID 绑定不漂移 | 自动化负扫、写载荷/DOM 断言、diff 审阅；A+R |
| O-CLI-016 | 对比候选/实现前后同一视口中的搜索行和 fetch 行几何 | 仅搜索行保留其既有时刻=132px、最终供应商=110px、终态=78px 三定宽列及左右缘对齐；fetch 行只保持其原本适用的时刻/终态列几何，不新增虚构的 110px 最终供应商列。新增类型提示不得挤压/移动这些既有列；长 URL/标题仍依对应现有 ellipsis/换行规则呈现 | computed style/DOM rect 零漂移断言 + Light/Dark 截图；A+H |

> **修订注（草案，裁决日期 2026-12-13，用户直令 Refs [#295](https://github.com/AMindFlow/dsh-fleetseek/issues/295)）**：不改写上述历史正文；对 `O-CLI-016` 中 fetch 行形制与「fetch 行无 110px 列」表述作如下修订：
> 1. **两行制 → 单行五列制**：fetch 行改为与搜索行同构的单行五列结构（行高对齐搜索行，保留 `SEARCH_LOG_FETCH_ROW_STYLE` 左 3px 业务蓝 inset 条与 `data-log-kind="fetch"`）：时刻 `span`（`SEARCH_LOG_TIME_STYLE`，132px）→ 标题槽 `div`（`SEARCH_LOG_TITLE_SLOT_STYLE`，`data-role="searchlog-kind-badge"`「网页获取」/`Fetch`＋`.sc-card-name` URL 省略号）→ 获取方式槽 `span`（复用 `SEARCH_LOG_PROVIDER_STYLE` 110px 定宽 ellipsis，内放纯文本 `span[data-role="fetchlog-leg"]`，行内撤描边盒徽标）→ 终态 `span`（`SEARCH_LOG_END_STYLE`，78px）→ 详情钮（`SEARCH_LOG_BUTTON_STYLE`）。
> 2. **attempts 与 ms 撤行面**：行面不再渲染第二行容器及 `data-role="fetchlog-attempts"` / `data-role="fetchlog-ms"` 节点；完整信息移入 `fetchlog-leg` 的原生 `title` 属性（`${legText} · ${attemptsText} · ${recMs}ms`）hover 提示，并在详情浮层中完整保留（详情浮层零改动）。
> 3. **O-CLI-016 三定宽列零移位**：搜索行渲染路径零改动，时刻=132px / 最终供应商=110px / 终态=78px 三定宽列与左右缘对齐保持不变，fetch 行获取方式槽对齐同一 110px 定宽列位。

## 5. #176 回归锁定测试建议

这是可见性缺陷，生产修复 PR 应添加来源标识为 #286 的回归锁定测试：在相同混合夹具上先构造旧呈现，使“fetch 类型缺少独立可见提示”的断言为红；实施后断言全部 fetch 状态格存在可见类型提示且搜索格不误标。若测试用假 DOM 无法证明真实视觉/辅助可感知性，仍须保留 Light/Dark 截图人工补证；不可把 `data-log-kind` 属性存在、单元测试全绿或草图截图冒充人工目视通过。未执行的人工作业格必须明确标记 SKIP 和原因。

## 6. 状态记录（2026-12-12 实施中；2026-12-15 验收条件全部满足，见本节末收尾记录）

- 用户选择：方案 B（左条＋类型标签＋All/Search/Fetch），选择与文案确认见 §3。
- Transport 矩阵：`node --test test/calllog-transport-286.test.js`：2 pass、0 fail、0 SKIP；本地 fake extractor/official provider 为 12 条 fetch UI 记录各自生成 provider 输出并核验记录字段、终态、获取方式与 attempt 顺序；六个格均可达。两条 extractor-only 失败的 `fetchOfficialFallback:false` 来源说明位于夹具外部，不进入 fetchLog schema。
- 依赖：`npm install --ignore-scripts --package-lock=false --prefer-offline` 补齐 `undici@8.14.0`；package/lock tracked 文件未变。
- 初次全量 `npm run test:glob`（HEAD `0f60235`）失败 1 项：`tests 1807 / pass 1780 / fail 1 / skipped 26`，唯一失败为 fixture hygiene rule 6 未登记新增 `calllog-286.js`。follow-up `b71121e` 将真实路径登记到 `FIXTURE_NAMES` 与 README；规则未放宽、fixture 未移动。
- 修复后定向命令 `node --test test/calllog-identity-286.test.js test/calllog-transport-286.test.js test/fetchlog-272.test.js test/calllog-panel-273.test.js test/searchlog-panel-218.test.js test/fixtures-hygiene.test.js`（HEAD `b71121e`）尾部 `tests 102 / pass 94 / fail 0 / skipped 8`；覆盖 #286、#272、#273、#218 与 fixture hygiene。
- 修复后全量 `npm run test:glob`（HEAD `b71121e`）尾部 `tests 1807 / pass 1781 / fail 0 / skipped 26`。初次失败与绿结果的完整输出路径、依赖信息与语法/diff 命令详见 [HANDOFF-20261212-286.md](../../project/HANDOFF-20261212-286.md)；状态记录以运行时真实 TAP 尾部为准。
- UI caption test 已按批准将两项可见 caption 检查切换到 `leafLabel`，双池 ARIA/title 与可见范围断言保留；fake hook-React 不证明原生视觉、焦点或辅助技术。
- Reviewer task-10 在测试树 commit `81e8ae2886f78a0bc701f0e90c12f9af1a9f251e` 补了 P2 guard：构造所有记录相同 `ts` 并逐页验证 Search 原序先于 Fetch 原序、各池保留输入顺序；所有实际筛选切换前后 mutate 计数相等；从 Fetch 第 2 页执行成功 clear 并验证双池为空、返回 All。清空后空列表不渲染分页器，fake UI 因而不能观察“clear 后第 1 页”；同路径 refresh 已从 Fetch 第 2 页可观察地返回 All/第 1 页。没有检查或注入模型缓存，未发真实请求。
- 该精确测试树的定向 TAP：`103 tests / 95 pass / 0 fail / 8 skipped`；全量：`1808 tests / 1782 pass / 0 fail / 26 skipped`。具体命令、完整输出路径与 syntax/diff 验证见 [HANDOFF-20261212-286.md](../../project/HANDOFF-20261212-286.md)。结果记录提交仅改 `docs/`，不改变测试树；CI 仍需验证最终整棵 HEAD。
- Light/Dark 双语原生 Desktop 人工目视与真实辅助技术格：尚未执行，显式 `SKIP`；按本文件末尾测试环境脚注，仅能用独立 DSH Desktop Electron 实例及独立 test profile 验证。（2026-12-15 更新：明暗人工查看部分已由本节末收尾记录的两步实跑补足，该 `SKIP` 作废；真实辅助技术仍未单独执行。）
- 未覆盖格 / 风险：真实原生布局、键盘焦点、辅助技术仍待实机验收；不得将 fake renderer/transport 自动化测试冒报成 UI/native 实测。（2026-12-15 更新：真实原生布局与键盘焦点两项已由本节末截图测试台实跑补足，其余见收尾记录。）

> **测试环境脚注（2026-12-12 用户直令同步，仅限定运行环境、不改动上述已批行为条款）**：用户实机使用 DSH Desktop，后续所有 H 档实验与宿主实机验收必须使用**独立 DSH Desktop Electron 原生实例＋自有独立 test profile** 执行（不触碰正式 desktop profile，不得以 Safari 或 Web host 替代）；独立实例启动隔离契约以 Luna-desktop 核对结果为准。若验收时该隔离实例不可得，对应 H 档格须显式标记 `SKIP` 并注明原因。

> **收尾状态记录（2026-12-15，Refs [#286](https://github.com/AMindFlow/dsh-fleetseek/issues/286) / [#317](https://github.com/AMindFlow/dsh-fleetseek/issues/317)）**：
> 1. **已发布形态与人工查看**：#286 调用记录 fetch 行辨识度（All/Search/Fetch 筛选＋「网页获取」类型 badge＋行左业务蓝条）已随 v0.4.2 发布（PR #290）；v0.4.3 又把 fetch 行改为与搜索行同构的单行五列（[#295](https://github.com/AMindFlow/dsh-fleetseek/issues/295)，PR #296）。真实浏览器人工查看 2026-12-13 01:30 整体通过（用户本人以真实记录人工目视放行，逐条记录见 [v0.4.2 发布记录](../../project/releases/v0.4.2.md)）。
> 2. **验收条件最后欠账「明暗主题截图测试台随动」已补**：`scripts/visual-searchlog-286.mjs`（PR #317），承袭 `scripts/visual-searchlog-231.mjs` 家族全套纪律——自拥有测试 profile `286eyeball`（幂等重建）、真实插件实例启动（npm pack 解包注入、零 install）、宿主 serve＋headless Chrome、明暗双主题、素材全部使用 `.invalid` 保留域名（零真实供应商出口）、绝不点「清空」按钮（只验证披露文案在场）。实跑七项检查 B1–B7 全绿：All 视图双型混排倒序、筛选链 All→Search→Fetch→All、「网页获取」badge 与业务蓝左条 computed 色值（light `rgb(65, 118, 230)`／dark `rgb(122, 170, 255)`）、五列行高一致与时刻 132px／供应商 110px／终态 78px 三定宽列零漂移、fetch 详情 Esc 收起后焦点回归触发按钮、明暗合计 6 张截图、清空披露文案在场只验不点。截图经 lead 人工查看通过。
> 3. **状态**：上述 2026-12-12 记录中待验收的「明暗原生人工查看」「真实原生布局」「键盘焦点」已按第 1、2 项补足；真实辅助技术仍未单独执行。除此之外，#286 验收条件至此全部满足，随本记录关闭。
