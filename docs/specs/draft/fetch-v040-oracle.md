# 0.4.0 fetch 独立测试 Oracle（#221）

本 Oracle 的预期来自 [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)、[R12](../../project/requirements.md)、lead 于 2026-12-08 审阅通过的 Luna 独立 A1–A12 及 [fetch 契约](fetch-takeover.md)，不从实现输出反推。本文是实施前门禁，不表示测试已编写或通过；旧 [#87 Oracle](fetch-takeover-oracle.md) 仅作历史和安全矩阵来源，冲突处以本次编号条款为准。

> 入库注记（#244，2026-12-08）：本文件系并行会话草案（Luna A1–A12 框架）经 lead 审阅保留；2026-12-08 按用户直令以 **DR-2 接管语义翻正**（§1 五格表三格预期＋env 固定值残余格注记＋半开红线措辞，A1/A2/A5/A12 措辞随 DR-2/DR-3 改写，字段全文统一为 `useForFetch`、曾用名括注）后随 #244 规格包入库，成为 0.4.0/#221 的验收 Oracle；§2 其余行、§3 legacy 矩阵、§4 交付纪律维持草案原样（A7 同账户凭据口径与 DR-3 共 key 天然一致，未改）。规格面判据见 [fetch-takeover.md](fetch-takeover.md) FT-003/FT-007 修订注与 D-FT9。

## 0. 宿主基线与观测面

- 实际安装：DSH `0.2.2-rc.5`，Electron `44.7.0` / Node `24.21.0`。已加载 `dsh-doc`；静态核对实际安装 `@deepseek-ai/dsh-web` 的 `src/types.ts`、`src/index.ts`，以及 `@deepseek-ai/dsh-tool-web` 的 `src/fetch.ts`。
- `WebFetchResult = {url, statusCode, body:{kind:'html'|'text', content:string}, truncated:boolean}`；工具 output schema 要求 `statusCode` 为 integer，正文不是 `body.text`，`markdown` 不是合法 kind。非 2xx 页面响应为结果，供应商 API 的认证/配额/网络故障另行分类。
- 用真实 Client 导出入口的渲染与事件、settings describe/mutate 及凭据服务端口、已保存活配置、真实 WebRuntime、真实工具 execute/output schema/render/presentationMeta 作为贯通观测面。不以旧逻辑面板或只读 `SettingsPanel.contract` 代替用户实际入口。
- 供应商/PAC/代理/兜底均使用合成秘密、受控 DNS/时钟、拒绝未声明出站的 transport 和本地监听；测试默认不调用真实供应商或消耗免费/付费额度。真实 API 调用另行申请预算。
- 矩阵行必须有供应商、能力、凭据来源、路由、输入、预期码/结果、出站目标/次数和秘密禁现断言。未支持或环境无法构造的格显式 `SKIP`/`N/A` 并写理由，不得从测试台清单消失。

## 1. 故障基线与先红后绿

需求来源：#221 以及用户现场「选择 FleetSeek fetch 不能工作」。2026-12-08 lead 与调研 agent 在正式宿主实际 `web_fetch` 观察到 `configured web provider "search-chain" is registered but unavailable`；未修改正式 profile。源码基线 `3c7eb64` 的真实 Client 没有 fetch 草稿/控件，provider 只有 `fetchTakeover === true` 才 available。宿主选择失败早于插件 fetch 与兜底，不是正文格式或供应商 API 已失败的证据。

只读离线实证：从运行安装 resolve 真实 Cordis/WebRuntime，注册内存 `http` 与 `search-chain`，执行下表；供应商模拟执行计数为 1，零真实出网。此实证不是新功能全套测试通过记录。

| 宿主 fetchProvider | 插件 available 开关 | 预期（2026-12-08 DR-2 翻正后） |
| --- | --- | --- |
| `search-chain` | false | **半开态：官方 HTTP 直连直通，供应商零出站（localhost/私网按官方语义）**——修复前该格为 `WEB_PROVIDER_CONFIGURED_UNAVAILABLE` 硬错，即 #221 现场故障，修复后转绿为本预期 |
| 自动 | false | `http` |
| 自动 | true | `http`——插件 `available()` 判据改为宿主固定值，未固定隐身，`WEB_PROVIDER_AMBIGUOUS` 不再由本插件触发 |
| `http` | true | `http`，供应商零调用 |
| `search-chain` | true | `search-chain`（选中；提取商请求另须条目 `useForFetch`＋凭据，见 A5 三开关许可） |

残余格注记：以上判据读宿主 configEditor `web` 行（inherited ⊕ override）；经环境变量 `DSH_WEB_FETCH_PROVIDER` 固定值的形态插件读不到，该部署下插件隐身、宿主可能仍报 `WEB_PROVIDER_CONFIGURED_UNAVAILABLE`——不属本表可构造格，文档披露义务见 [fetch-takeover.md](fetch-takeover.md) 开放问题 7。

必须先在修复前提交测试台：① 真 UI 完成 fetch 配置的测试因缺控件/持久化能力变红；② 缺少官方终址保证仍返回正文的 adapter 回归锁定安全缺陷（只对受影响实现搭测试台，其他实现补同类矩阵格）；③ 缺失同账户凭据引用/池复用的测试变红。修复后原断言不变转绿。**半开态（宿主已固定 ∧ `fetchTakeover=false`）由 DR-2 官方直通兜底（用户 2026-12-08 直令），但直通 ≠ 自动开接管**：`fetchTakeover` 必须保持 false、跟随用户显式设置，测试不得以替用户开开关造绿；「打开开关＋固定值」两步显式启用纪律不变。测试头注标 `#221`，交付记录列基线 SHA、命令、红绿结果及矩阵格。

## 2. A1–A12 可观察验收

| 编号 | 可观察预期 | 验证方法与全矩阵要求 |
| --- | --- | --- |
| A1 能力与默认 | 仅支持 fetch 配置的 canonical 类型显示「用于 fetch」；缺省 off 且不落盘。打开/关闭编辑器、设置页、帮助与凭据状态均零供应商请求；打开页面零写入 | 能力清单对齐 `FETCH_CAPABLE_SUPPLIERS` 单源＝**tavily / firecrawl**（现值；开关在场格仅此两行）；九种搜索类型逐行挂测试台断言其余七类控件不在场、强写 true 被配置写入校验拒；每个获批准新候选加入后同类矩阵格补装；能力受安全门阻塞者显示明确不可执行原因，不能宣称可用 |
| A2 正交状态 | `enabled`（搜索）与 `useForFetch`（草案曾用名 fetchEnabled）四态独立持久化；搜索关/fetch开仍可 fetch，反之不得 fetch。缺省 useForFetch 省略＝false | 每个 canonical fetch 类型 × 四态；保存/读回/重启后，分别调用 search 和 fetch，断言两种出站互不覆盖 |
| A3 真实写路 | 真 Client 控件事件 → settings/mutate 精确所属键/条目路径与 expectedRevision → describe/reload → 下一次调用生效；拨 fetch 开关不写凭据、不改宿主路由 | 覆盖增加、编辑、独立开关、排序、移除、无关设置保存、旧配置操作；不能只测试归一化纯函数或内存拼装配置；未触碰值和其他条目保持 |
| A4 配置写入校验失败 | 冲突/写拒绝不覆盖已生效态，保留草稿/可操作错误；非法配置在任何凭据写入之前失败，零孤儿凭据 | 各写路 × revision冲突/配置非法/mutate失败/凭据失败；检查配置前后快照、草稿、credentialSets、mutates 与错误秘密禁现 |
| A5 外发许可 | 三开关许可（DR-2）：**宿主行已固定 ∧ `fetchTakeover` ∧ 条目 `useForFetch` 全真且有凭据**才允许提取商请求；任一层假＝零供应商出站——半开态（pinned ∧ `fetchTakeover=false`）走官方直通、供应商零；未固定隐身、官方直通兜底（≠接管）；总关（`fetchTakeover=false`）时条目开关无论何值均零外发。无 key、关闭条目、全关均零供应商请求 | 全局缺省/false/true × `useForFetch` 缺省/false/true × 搜索两态 × 宿主 auto/http/search-chain；半开格断言行为逐位＝官方直通且提取商监听恒零；关闭态连凭据解析/PAC下载亦不得触发；不得以官方兜底成功误判提取商命中 |
| A6 真宿主合同 | 执行上述真实 WebRuntime 五格，通过真实工具 execute/output schema/render 验证 content、整数状态、截断与卡片 meta | 不复刻 resolveProvider 为唯一 Oracle；使用声明支持版本的真实包。错误 body.text、非法 kind、小数 status 的负例必须被测试台拒绝；至少隔离测试 profile 复验实际 UI→路由→工具主路径 |
| A7 同账户凭据 | canonical search/fetch 使用同 credentialRef 或同 credentialRefs 池与既有池策略，不复制秘密值；开关无额外 key 提交。key 只到对应供应商鉴权头 | 单ref/池/env/托管/缺失/失效引用 × 每个供应商 × 直连/代理/PAC；异供应商对照、PAC与Cookie禁现。搜索停用/fetch启用仍能按该账户解析；搜索与fetch禁用均零无谓读 |
| A8 adapter 映射 | 所有 fetch adapter 适用的成功、空正文、非2xx页面、超限、401/403、配额、429、5xx、malformed、timeout、abort 分类一致且有据 | 各 adapter 用官方语义的脱敏fixture；API状态与页面状态分离；100000/100001字符、2MiB边界与早停、缺字段、JSON错误、流读取取消逐格断言。Firecrawl Search 另验证 sources 映射 |
| A9 全校验与终址 | 请求、所有已知/报告 hop、必备 final 均过同一全套校验。无 final 保证/缺 final/非法 final 为协议错误、零正文、不能借请求 URL 顶替 | 复用旧Oracle完整SSRF矩阵：scheme/凭据/长度/localhost/IPv4IPv6保留私网与等价形态/DNS任一命中；每个 adapter 挂测试台，无能力保证的实现不得通过正常fixture绕过准入 |
| A10 重定向正文零回流 | 公网→私网hop→公网final、公网→私网final，哪怕附带完整正文也整份拒绝；不得只检查 final | 每 adapter × 两种链 × 兜底两态，正文含LEAK marker；结果、异常、日志、诊断均零marker，政策/协议拒绝零官方兜底。全公网正对照防过拦 |
| A11 预算/取消/释放 | 默认共享25s包含凭据/DNS/PAC/HTTP/体读取/回报校验；所有await continuation在过期/取消后零后续拨号；兜底只用剩余预算 | 每adapter × 慢凭据/慢DNS/慢PAC/慢响应/读体/终址校验 × abort/timeout/release；带延后resolve确保不会终态后迟到请求；零预算不启动兜底，注销恰一次 |
| A12 免费及隐私披露 | 免费准入证据、search与fetch消耗分别列出；不得把赠额写成永久免费。URL外发对象、随发内容、SSRF/重定向残余风险、兜底四项在UI帮助和用户文档齐备 | 免费准入证据行：Tavily 1,000 credits/月、Firecrawl 1,000 credits/月（核日期 2026-12-08），对照官方链接逐行审阅——CAT-002 条款未立前的现行口径以 [providers.md](providers.md) CAT-001 修订注、[firecrawl.md](firecrawl.md) FC-003 与 [fetch-takeover.md](fetch-takeover.md) FT-004 修订注（逐供应商四要素）承接；key复用不代表费用合并或免费；未获final保证者阻塞状态必须诚实显示；打开说明不触发试用请求 |

## 3. legacy 兼容专项矩阵

- 输入：仅 `entries`、仅 `fetchEntries`、两者都有、跨数组同 id、同供应商不同账户、同引用重复条目、legacy未知/现已安全阻塞类型。
- 未操作设置前后配置不变：无开屏迁移、无按 type/name/id 猜测合并、无自动开启 canonical `useForFetch`（草案曾用名 fetchEnabled）；不要求重输旧 key。
- 确定顺序：先 canonical `entries` 原序筛 `useForFetch === true`（草案曾用名 fetchEnabled），不看搜索 enabled；再 legacy `fetchEntries` 原序筛 `enabled !== false`。同id跨数组独立，诊断须区分来源，不按type/ref偷偷去重。拒绝级别按FT-005/006执行，协议/政策拒绝不能靠后项成功冲销。
- UI能看到legacy状态并明确关闭；关闭一项后该项供应商尝试为零，其余状态和位置不变；被安全阻塞的旧配置可读、可保存、可关，但执行fail-closed且原因明确。
- 排序只改变所属数组；保存canonical条目不清legacy，保存legacy不改canonical；移除账户不得误删仍由其他条目共享的凭据。

## 4. 交付证明与不冒认项

执行前由lead审阅Oracle；实现不得删断言、改SKIP绕过。依[#176门禁](../../workflow/github.md#回归锁定测试bug-修复-pr-门禁)记录回归锁定测试文件、#221反查、全矩阵、红绿实证。只有fixture通过不等于真实provider接口保证；只有注册成功不等于用户看见控件；只有直接provider.fetch通过不等于实际宿主工具可用。独立测试profile主路径、实际页面人工目视和真实供应商预算试验均分别标明已测/未测。本文当前未宣称以上A1–A12已通过。
