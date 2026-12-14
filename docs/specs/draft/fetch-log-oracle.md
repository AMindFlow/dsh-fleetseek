# Fetch 调用记录与结果侧标注 · 测试 Oracle（Issue #271）

> 身份：**独立测试 Oracle**，描述未来实现可观察的前置、动作、通过条件及证据档位；本文仅规格，不是测试代码或执行报告。
> 日期：2026-12-09。主要契约：[search-history.md](search-history.md) SRH-008…010、[fetch-takeover.md](fetch-takeover.md) FT-003/#271 修订注与 FT-010、用户对 #270 的四项裁决。源事实只读核对 `src/constants.js`、`src/fetch/chain.js`、`src/fetch/official-leg.js`、`src/client-entry.js`；本轮不改实现。
> 范围：fetchLog 独立池、官方直通留底、URL 专闸、共享开关、分池容量/零迁移、FT-003 V12 关→落键 false、结果侧获取方式标注及 #273 改名回归盘点。明确不触碰 `docs/specs/draft/exa.md` 与 `fetch-takeover.md` 开放问题 6。
> 状态：所有 O-FLOG 编号是待实现/待执行断言；A 表示可自动化，B 表示需真实宿主/人工呈现复核；此文没有声称任何业务测试已执行或通过。

## 0. 观测面、来源事实与闭集纪律

| 代号 | 观测面 | 证据边界 |
| --- | --- | --- |
| C | fetch chain fake transport、注入 clock、fake official provider、calls/outbound 序列与结果/错误投影 | 需实现接入真实调用记录写 seam；不允许在测试中手工拼记录来代替链路。 |
| P | `settings-panel-v02.js` 类配置 host、describe/mutate ops、render tree、冻结文案/ROLE | 可自动断言分池、写域、toggle、呈现节点；fake render 不证明真实 React/宿主视觉。 |
| S | `assertNoSecrets`、`assertNoCredentialUserinfo`、完整 JSON 字符串负扫、记录 payload/describe/UI/log 捕获 | 字符串值与序列化对象都扫；合成凭据不能是真实用户资料。 |
| H | 独立真实宿主 profile、web provider 确实固定/未固定、工具结果画面与设置面板双语 | 屏幕截图、工具结果渲染与实际路由；无宿主支持的格显式 SKIP 并附替代证据，不能冒报 PASS。 |
| R | 静态源码/文档审阅、`git diff --check`、闭集与历史字节/hash 比较 | 用于确认未增加错误码、`type`、迁移或非文档写入。 |

### 源事实快照（并非实现承诺）

- `src/constants.js` 现有 `SEARCH_LOG_MAX=200` 只为 `searchLog`；`SEARCH_LOG_CONFIG_KEYS` 目前仅含 `searchLog`、`searchLogEnabled`。fetch 侧现有 `FETCH_CODES` 为 `FETCH_NO_ENTRIES`、`FETCH_KEY_MISSING`、`FETCH_CONFIG`；`FETCH_ENTRY_CODES` 为 `ENTRY_BLOCKED_URL`。现有 `ENTRY_CODES`、`CHAIN_CODES`、`CONFIG_CODES`、`WEB_CODES` 与 `TRANSPORT_CODES.RELEASED` 是真实码源；`FETCH_TIMEOUT` 的实值为 `WEB_FETCH_TIMEOUT`。本 Oracle 不为错误补任何新字串或短名。
- `src/fetch/chain.js` 保有 extractor 请求次序与失败/成功尝试事实，官方路径在 chain/fallback 真实执行；`src/fetch/official-leg.js` 将官方 HTTP provider 包装为薄包装层，转换失败沿用 host WebError 码。Oracle 断言获取方式与调用记录必须来自实际源，而不是仅凭配置推导。
- `src/client-entry.js` 当前 `searchLogEnabled` 有效值按 user→base→默认 true 读；`fetchTakeover` toggle 当前拨关有 `unset` 路径，且显式 base true 无法由 unset 覆盖。本轮裁决改为有效 true→false 时 user 层 `set false`。
- Oracle 使用 `OK` 作为「web_fetch 正常返回」显示值，不把它写进错误码常量；失败只保留可靠来源码，无可靠来源码用 `null`；非 2xx HTTP 返回只要 provider 正常交付，仍按成功结果处理，不把 HTTP 状态改造为错误码。

## 1. SRH-008 独立 fetchLog 形状、并发和写隔离

所有格共同使用合成 URL `https://docs.example.test/a?q=ok&api_key=synthetic-A#frag` 与合成配置；存储值、原错误/正文和凭据不互相复用。执行动作均是实际 `web_fetch` 调用后经 settings 回读，不以构造对象代替服务路径。

| 稳定编号 | 前置 / 注入 | 动作 | 可观察预期 | 工具 / 档 |
| --- | --- | --- | --- | --- |
| O-FLOG-001-1 | web provider 已路由进插件；提取商成功，入口时刻 T0，正文 UTF-8 bytes 已知 | 调用一次并读取持久写、describe、工具返回 | 只有一条 fetchLog；键集恰 `{ts,url,end,leg,attempts,ms,bodyBytes}`；ts=T0、url 脱敏后值、end=`OK`、leg 字段为实际供应商类型＋条目名、attempts 原序、ms 为受控耗时、bodyBytes 为实际 UTF-8 字节数；无 `type`、正文、headers、credentials、原错误文本 | C/S；A |
| O-FLOG-001-2 | 提取商请求失败后官方 fallback 成功 | 调用并读取全部轨迹 | 一条记录；尝试序列先 extractor 失败码后 official-fallback `OK`；`leg.kind=official-fallback`，end=`OK`；轨迹顺序/实码与 fake transport 完全一致；未把失败提取商误标为最终获取方式 | C；A |
| O-FLOG-001-3 | 半开态官方直通成功；extractor outbound counter 归零 | `web_fetch` 并读取记录与 outbound | 恰一条 `official-direct` 记录，轨迹只含官方直通路径，服务文案/记录表述「官方直通·零提取商出网」；供应商出站请求为 0 | C/H；A＋B |
| O-FLOG-001-4 | 提取失败全链失败、官方路径失败、取消、总预算耗尽分别注入可靠既有码 | 各调用一次并回读 | 每个已路由调用恰一行；end/最后实际 leg/attempts 沿用源事实，毫秒不越总预算；源 error 投影逐字段保持不变；无新增 error code、英文别名或从 message 猜码 | C/S；A |
| O-FLOG-001-5 | 注入未选定获取方式即启动的 `FETCH_NO_ENTRIES`/`FETCH_KEY_MISSING`/可信 `CONFIG_*` 与一个无可信 code 的程序错误 | 各触发一次 | 恰一条记录；没有 attempt 时 attempts=[]、leg=null；可信码原样保留，未知无码 end=null；error 消息/stack 永不落盘，原错误给调用方完全不变 | C/S；A |
| O-FLOG-001-6 | 输入中同时有真实配置 key、认证头、错误消息 URL 和 secret marker | 成功、失败各跑一次并扫描写载荷、describe、UI、宿主日志 | 程序自有 secret 在完整序列化中零命中；只允许 SRH-009 脱敏后 URL 与既有经审查的条目显示名；原始 error、body、headers、credentialRef 值无复制 | C/S；A |
| O-FLOG-001-7 | 预置 searchLog 的任意内容、顺序、存在性；以 fetch 成功/失败各调一次 | 比较写前后两池和每个持久 ops | `searchLog` 值及 user/base 键存在性逐字节不变；fetch 调用只写 `fetchLog`，不能附带 searchLog 或其他键；旧搜索查询的搜索写路径仍只动 `searchLog` | C/P/R；A |
| O-FLOG-001-8 | 同时开启10个调用，故意反序释放 10 个终局；第 5 次写延迟/拒绝另测 | 等待所有工具调用 settle 后回读 | 成功写按已定终局顺序串行且不丢/不重；每终局恰一条写；write pending/拒绝均不延迟、不改写任何工具结果/错误；拒绝按 SRH-006 安全静默规则处理 | C/P；A |
| O-FLOG-001-9 | 初始 profile 不含 fetchLog；无调用、仅 reload/describe、保存无关条目 | 检查 patch/describe 与 raw ops | 无调用时 fetchLog 仍不实体化，既有 searchLog 零迁移；存量条目不新增 `type` 字段，不复制为 fetchLog | P/R；A |

## 2. SRH-008 容量、LRU 与 search/fetch 分池闭矩阵

| 稳定编号 | 前置 / 注入 | 动作 | 可观察预期 | 工具 / 档 |
| --- | --- | --- | --- | --- |
| O-FLOG-002-1 | fetchLog 空；按完成序号生成 199 次不同 URL 调用 | 每次完成后回读尾部长度 | 记录长度依次到 199；初始空时不产生空池持久值，首条完成才设置新池 | C/P；A |
| O-FLOG-002-2 | fetchLog 有 199 条、随后加第 200 条 | 完成调用并读取 | 总数 200，所有 200 条保持新到旧顺序；字段与插入时完全一致 | C/P；A |
| O-FLOG-002-3 | fetchLog 有 200 条，按序插入第 201 项 | 回读数组与旧值 | 仍恰 200 条；第 1 条最旧记录淘汰，第 2…201 条按规定顺序留存；条款实现 recency 为终局插入次序，不因读/展开/刷新变动 | C/P；A |
| O-FLOG-002-4 | searchLog 与 fetchLog 各 200 项，记录内容/相同 ts 混合；每侧独立多写 1 项 | 分别执行各池写操作 | 各自只淘汰本池最旧项，另一池逐字节不变；任何跨池 sort/concat/共用数组均失败 | C/P/R；A |
| O-FLOG-002-5 | searchLog 199 条、fetchLog 200 条，再分别写各一条 | 对照各自的新旧尾部和计数 | `searchLog` 保持 SRH-001～007 既有规则；fetchLog 仍只有 200，不受 searchLog 新增与否影响 | C/P；A |
| O-FLOG-002-6 | `searchLogEnabled=false`，两池均有存量 | 分别发搜索成功、搜索失败、fetch 成功、fetch 失败 | 四种调用均零新写；两数组及开关键逐字节保留、可正常读取；不得误以清空代替关闭 | C/P；A |
| O-FLOG-002-7 | searchLogEnabled 缺省/ user/base 覆盖三型 | 读取、再分别触发搜索/fetch | 缺省有效值 true、不因读而实体化；user 优先 base，false 时两池关写、true 时两池可写；只改开关时唯一 op 为 searchLogEnabled | P；A |
| O-FLOG-002-8 | `fetchLog` 存在，同时运行每一种现有设置即时保存与草稿保存路径 | 收集每条 ops，之后比较 fetchLog | 所有非 fetchLog 操作都禁止碰 fetchLog/searchLog/searchLogEnabled；fetchLog 专属写只改它自身；既有 SRH-007 路径矩阵继续全绿 | P/R；A |

## 3. SRH-009 URL 脱敏闸矩阵

共同动作：实际 fetch 通过插件开始后捕获「最终持久化写入 payload」而非只读净化后的 UI；对原始凭据、写载荷、describe、序列化对象、渲染树、logger 分别负扫。每格将写 payload `url` 与期望精确比较。

| 稳定编号 | 输入 URL / 参数名形态 | 可观察通过条件 | 工具 / 档 |
| --- | --- | --- | --- |
| O-FLOG-003-1 | `https://u:p@fetch.example.test/a/b?x=1#frag` | 保存 `https://fetch.example.test/a/b?x=1`；userinfo 和 fragment 零命中 | C/S；A |
| O-FLOG-003-2 | `https://fetch.example.test/a?q=hello&api_key=A&access_token=B&session-id=C&tab=2` | `api_key/access_token/session-id` 的值分别为字面 `***`，其它键值、scheme/host/path、顺序保留；秘密不入任何其它面 | C/S；A |
| O-FLOG-003-3 | 名称大写混合/camelCase、下划线/连字符/点分隔、常见复合词：`KEY`、`apiKey`、`accessToken`、`x-api-key`、`refresh_token`、`client-secret`、`id.token`、`password`、`authorization`、`sig`、`signature`、`ticket`、`credential` | 敏感词大小写不敏感；按分隔符解析后含独立敏感词的值全变 `***`；参数名保留原字面 | C/S；A |
| O-FLOG-003-4 | 百分号编码参数名（如 `%61pi%5Fkey`）、重复同名敏感/非敏感参数、空值、值内含 `&` 编码 | 每个敏感项逐个替换，不重排或合并重复项；空值/其他值原样；不误把编码值边界当 query 分隔 | C/S；A |
| O-FLOG-003-5 | 易误报的 `monkey`、`tokenize`、`authentic`、`keynote` 与普通参数 `q` | 未出现作为独立词的敏感键不误改值；与 003-3 真匹配对照一并验证 | C/S；A |
| O-FLOG-003-6 | 非默认端口、IPv6 host、编码 path、空 query、查询顺序与重复项 | scheme、host、端口、path、全部非敏感 query 保持；不由 `sanitizeLogText` 把 URL 截成 host；URL query 的原始非敏感信息可回查 | C/S；A |
| O-FLOG-003-7 | `http://[bad` 等不可解析地址、空值、非 URL 原始文本 | `url=null`，任何持久化副本/日志都不出现输入原串；错误沿原 fetch 源码透传，不造 URL 错码 | C/S；A |
| O-FLOG-003-8 | 对比专用 URL 脱敏链与 `sanitizeLogText` 单独处理 URL | 专用脱敏链结果仍有 path/query；单用 `sanitizeLogText` 丢路径/参数的负向断言保持；不得以 URL 脱敏链为由弱化其它字段凭据清理 | C/S/R；A |
| O-FLOG-003-9 | 读取、刷新、显示记录详情及关闭开关 | UI 只展示已脱敏的 URL；关开关只禁新写，不能清洗失败后退写原 URL 或删除旧记录 | P/S；A |

## 4. FT-003 全关/半开/接管态 × 获取方式成功失败全矩阵

闭合维度：路由态 `OFF`（插件未被 web 行选中/隐身）、`HALF`（宿主已固定插件但 fetchTakeover=false）、`ON`（宿主已固定且 fetchTakeover=true）；获取方式 `DIRECT`、`FALLBACK`、`EXTRACT`；结果 `SUCCESS`、`FAIL`。以下 18 格均须有断言：不可达格是负断言，不可删格或报为测试 SKIP。

| 路由态 | 获取方式 / 结果 | 前置与动作 | 期望调用/记录/出站 | 档 |
| --- | --- | --- | --- | --- |
| OFF | DIRECT success | 未固定插件、web_fetch 由宿主官方 provider 处理 | 插件调用0、fetchLog新写0；不冒领官方请求 | C/H；A＋B |
| OFF | DIRECT fail | 同上，宿主官方请求失败 | 插件调用0、fetchLog新写0；宿主错误照常 | C/H；A＋B |
| OFF | FALLBACK success | 未固定插件，无插件 fallback 入口 | 不可达；插件 official fallback 次数0、记录0 | C/H；A＋B |
| OFF | FALLBACK fail | 未固定插件，无插件 fallback 入口 | 不可达；插件 official fallback 次数0、记录0 | C/H；A＋B |
| OFF | EXTRACT success | 未固定插件，无插件 extractor 入口 | 不可达；供应商 URL/凭据/出站均0、记录0 | C/H；A＋B |
| OFF | EXTRACT fail | 未固定插件，无插件 extractor 入口 | 不可达；供应商 URL/凭据/出站均0、记录0 | C/H；A＋B |
| HALF | DIRECT success | 宿主已固定插件、fetchTakeover=false；官方 provider 成功 | 插件调用1、记录1，获取方式 `official-direct`；提取商出站0 | C/H；A＋B |
| HALF | DIRECT fail | 同上，官方 provider 返回原错误 | 插件调用1、记录1，原有 WebError code；提取商出站0 | C/H；A＋B |
| HALF | FALLBACK success | 通过 seam 强制要求官方 fallback | 不可达；不可将 direct 改叫 fallback；记录的实际获取方式只能是 direct | C；A |
| HALF | FALLBACK fail | 同上，强制失败 | 不可达；不得调用 fallback 接口，不得产 fallback 标记 | C；A |
| HALF | EXTRACT success | 企图构造 extractor 入口 | 不可达；takeover gate 阻断 extractor URL/凭据；不得生成 extractor-success 记录 | C；A |
| HALF | EXTRACT fail | 同上，模拟 extractor error | 不可达；因未发尝试不记录伪失败路径，不得有供应商出站 | C；A |
| ON | DIRECT success | 接管已开；尝试强行直连分支 | 正常业务路径不可达；如配置选择成功应为 extractor 或被明确裁定的官方 fallback，不得伪装半开直连 | C/R；A |
| ON | DIRECT fail | 同上，强制官方 direct error | 不可达；官方错误不能被标为 direct 以规避接管路径；保持真实路由事实 | C/R；A |
| ON | FALLBACK success | extractor 确实失败且官方兜底开 | 插件调用1/记录1；attempts=`extract fail→official-fallback OK`，最终获取方式 official-fallback，供应商失败有真实出站 | C；A |
| ON | FALLBACK fail | extractor 失败且官方兜底已开、官方路径失败 | 一条记录，失败码/次序沿既有码及真实 attempt；错误对象不被服务标记覆盖 | C；A |
| ON | EXTRACT success | 条目 useForFetch 可用/key 有效、extractor 成功 | 一条记录，最终获取方式为真实供应商类型＋entryName；无官方路径；host 结果对象不变 | C；A |
| ON | EXTRACT fail | 条目有效但 extractor 出错，兜底关闭 | 一条记录，真实 entry failure code 与尝试轨迹；官方出站0；原错误透传 | C；A |

**状态守卫/三开关反向闭合**：ON 还必须 `useForFetch=true` 且有效 key；宿主行固定、fetchTakeover、条目 useForFetch 三个开关任一关闭时供应商出站均为0。DNS/SSRF 拒绝、预算耗尽、取消在已路由时不生成超额尝试、不改变 FT-005 原校验。`fetchOfficialFallback=false` 时 extractor fail 后兜底两格变为“不可达/兜底0”，记录仍保留真实 extractor 终态。以上负格与 18 格合并为 closed matrix guard，任何未声明路由/获取方式/结果组合均使守卫失败。

## 5. FT-003 V12 toggle-off 写入矩阵

| 稳定编号 | user/base 初态 | 动作 | 可观察 ops/readback | 档 |
| --- | --- | --- | --- | --- |
| O-FLOG-005-1 | user 无 `fetchTakeover`，base=`true`，当前有效开 | 拨关并回读 | 恰一个 user 层 `set fetchTakeover=false`；effective false；不会被 base 复活；其它键与宿主 web 行不变 | P；A |
| O-FLOG-005-2 | user=`true`、base 任意 | 拨关 | 恰一个 `set false`，不 `unset`，回读 false | P；A |
| O-FLOG-005-3 | user 无键、base false 或缺省，effective false | 再拨关/初次点击未变控件 | 零 ops；不物化 false；保持既有懒持久化 | P；A |
| O-FLOG-005-4 | user false 覆盖 base true | 重复拨关 | 零 ops；保存后的显式 false 仍在 user 层 | P；A |
| O-FLOG-005-5 | 有效 false，任意 base/user | 拨开 | 仅当状态变化时 `set fetchTakeover=true` 一次；重复开零写 | P；A |
| O-FLOG-005-6 | 切换开/关并带 fetchEntries、fetchOfficialFallback、其他键、`web` provider marker | 循环后对比所有快照 | 只有开关自身值变化；从 true 关落 false；绝不改 web 行或自动修改条目/兜底键；未触碰保存零新键 | P/R；A |

## 6. FT-010 结果侧获取方式标注闭矩阵（0.4.1 缓做；#274 裁决）

| 稳定编号 | 结果/真实路径 | 可观察通过条件 | 档 |
| --- | --- | --- | --- |
| O-FLOG-006-1 | Tavily extractor 成功 | 结果附近独立状态元数据显示 `tavily-extract`＋条目展示名，名字按既有安全扫描规则处理 | P/H；A＋B；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-2 | Firecrawl scraper 成功 | 显示 `firecrawl-scrape`＋正确条目名，不能显示 legacy/当前另一条目名 | P/H；A＋B；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-3 | Extractor 失败→官方兜底成功 | 只显示「官方兜底」，完整 attempt 只在调用记录；不误标失败 extractor | C/P/H；A＋B；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-4 | Half-open 官方直通成功 | 只显示「官方直通·零提取商出网」，供应商出站计数0 | C/P/H；A＋B；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-5 | 任何 error/取消/timeout/全链失败 | 原错误结构、消息/可操作原因与基线相同，成功获取方式状态标记不存在 | C/P；A；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-6 | 对上述四种成功结果捕获宿主 `WebFetchResult` | `url/statusCode/body.kind/body.content/truncated` 与无标注版本逐字段等值；封闭对象无新增键；解析器收到的正文完全一样，状态行在正文外 | C/P；A；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-7 | 标注开/关两态 | 请求计数、外发 URL、凭据访问、SSRF/预算/取消路径均与无标注基线相同；三个开关任一禁用时仍无 extractor 出站 | C；A；0.4.1 缓做（#274 裁决） |
| O-FLOG-006-8 | DOM 结果面双主题、窄视口/超长条目名 | 复用搜索状态行的既有样式与语义；中英可读，不遮住正文/工具错误，无新控件家族或内联正文前缀 | H；B；0.4.1 缓做（#274 裁决） |

## 7. 改名与 #273 实施影响清单（grep 实盘）

以下只读 grep 在 `test/` 对冻结可见词、ROLE、关闭语义与 helpTip 调用计数执行；列出本轮复核到的代表性命中及行号。未命中「搜索记录」旧标题的测试也列出，作为邻接兼容回归，并不声称它们冻结了该字面。

| 文件/行 | 当前可观察冻结面（grep） | #273 实施义务 / 兼容锁定 |
| --- | --- | --- |
| `test/searchlog-panel-218.test.js:437,763-789,1015` | 入口／详情头「搜索记录」与「搜索记录详情」冻结规范字面；`ROLE.searchLogTitle`；第 1015 行搜索记录区 HELP_TEXT 注册册最少 9 条断言 | 改为「调用记录」/`Call Log`；更新标题/详情冻结断言和文案快照。保留 `searchLog*` ROLE、section 与技术键名，不做 schema rename；更新清空双池用例。 |
| `test/searchlog-overlay-231.test.js:103-149` | `aria-labelledby` 详情标题恰「搜索记录详情」；遮罩、DOM/ARIA 和关闭焦点契约 | 只改用户可见详情标题断言；遮罩/ARIA/焦点/底层行等值照旧。 |
| `test/searchlog-agg-218.test.js:934-974` | 聚合区三披露 tooltip 与旧搜索记录结果行字面/禁用字面串检查 | 更新帮助文案并保持聚合数值、旧搜索行与 `searchLog` 原形；不得把 fetch 错误码塞入搜索失败桶。 |
| `test/searchlog-chain-218.test.js:776-794,2586-2704` | 明确锁定「官方搜索路由不得写 searchLog」及 SRH-007 的只写 `searchLog`/schema 旧闭集 | 保留官方搜索分支零记规则与旧搜索字节/结构；增 fetch 契约时不得改写既有断言，新增 fetchLog 专属格。 |
| `test/ft-248-use-for-fetch-ui.test.js:175,440` | `useForFetch` 编辑器不得触碰宿主 `fetchTakeover/fetchEntries/fetchOfficialFallback` 三键；grep 未命中「搜索记录」标题 | 改名不得改变条目出网门、宿主 web 行或编辑器写域。 |
| `test/ft-262-takeover-switch-ui.test.js:185-210,233-255,347` | 多个旧 `unset fetchTakeover` 期望；line 347 覆盖 base=`true`、user 无键的 V12 反例；grep 未命中旧标题字面 | 按 FT-011 将有效 true→false 断言改为 user 层 `set false`；重复关仍零写，保留其它开关/窄布局格。 |
| `test/ft-209-global-help-tooltip.test.js:197,266` | 全局 `helpTip({` 调用数精确锁定为 12，含 #218/#248/#262 的具体披露槽 | 新增 Call Log 披露若引入 helpTip，须同步单一来源注册册、槽名和精确计数；不得用放宽阈值掩盖缺文案。 |
| `test/fb-233-budget-reserve.test.js:623-678` | 最小预算 tooltip 帮助文案与家族复用/键盘行为 | 非直接改名面；作为跨设置 tooltip 家族兼容回归，确认新增记录提示不破坏相邻帮助槽。 |
| `test/ft-197-min-budget.test.js:519-537` | 最小预算条目标签/表单行冻结 | 非直接改名面；回归确认 Call Log 改名不影响条目编辑器既有字段。 |

| 稳定编号 | 静态/自动动作 | 通过条件 | 档 |
| --- | --- | --- | --- |
| O-FLOG-007-1 | grep `test/` 所有中英文可见名、详情名、冻结字面、`ROLE`；运行以上九份回归测试台 | 有字面变更的文件逐项登记；无遗漏旧 UI 字串；技术 `searchLog*` 键名不被误当成文案改写；上述行号在实施基线重跑后更新 | R/A |
| O-FLOG-007-2 | 对规格与真实面板文案执行 NAM-003 禁词/双语审阅 | 中文主标题／入口／详情标题分别冻结「调用记录」／「调用记录」／「调用记录详情」，英文分别冻结 `Call Log`／`Call Log`／`Call Log Details`；`Activity Log`、`Request History` 仅作落选史，不出现在用户面；所有英文均不含 `Chain` | R；A＋lead |
| O-FLOG-007-3 | 比较所有相关旧测试文件 diff 并执行回归矩阵 | panel/overlay 只改名相关可见冻结断言；`searchlog-chain` 旧官方分支规则/结构断言保留；FT-248/262/209 与邻接 SRH regression 均执行并有报告 | R/A |

## 8. Oracle 总矩阵、执行与交接纪律

### 条款 × 用例闭合总表

| 条款 / 闭集 | 用例数 | A 自动断言 | B 宿主／人工补证格 |
| --- | ---: | ---: | ---: |
| SRH-008 每次调用留底（O-FLOG-001） | 9 | 9 | 1（半开官方直通实机核验） |
| SRH-008 分池、上限、共享开关与写隔离（O-FLOG-002） | 8 | 8 | 0 |
| SRH-009 URL 专闸（O-FLOG-003） | 9 | 9 | 0 |
| FT-003 OFF/HALF/ON × DIRECT/FALLBACK/EXTRACT × SUCCESS/FAIL 闭矩阵 | 18 | 18 | 8（路由选择与半开直通实机补证） |
| FT-003 V12 toggle 持久化闭矩阵（O-FLOG-005） | 6 | 6 | 0 |
| FT-010 结果侧 service-leg 标注（O-FLOG-006；0.4.1 缓做，#274 裁决） | 8 | 8 | 5（真实工具结果／面板呈现）；0.4.1 缓做（#274 裁决） |
| SRH-010 / #273 改名回归（O-FLOG-007） | 3 | 3 | 1（冻结双语文案签核） |
| **总计（唯一格）** | **61** | **61** | **15 个 A 格另有 B 补证** |

- 闭合守卫：18 路由格必须完整覆盖三个路由态各自六格；18 格是 `3 × 3 × 2` 笛卡尔积，所有不可达格仍有负断言，不删格、不记作 SKIP。FT-003 V12 矩阵另有 6 格，涵盖 user/base 缺省、user true、有效值 false、user false 覆盖 base true、开关反复动作及其它键/宿主 web 行零扰动。
- 证据档纪律：A = fake transport/settings、静态 diff、JSON 秘密负扫、闭集断言，可自动化；B = 宿主 provider 实际路由、真实 WebFetch 结果呈现、双语界面或 lead 文案签核。A=61 指未来实现验收所需的 61 个格均须有自动断言；B 格是这 61 格的人工补证子集，不额外增加主断言数。B 未实跑必须标 SKIP 并附真实补证动作，不得用 fake tree 冒充。
- **本轮状态声明**：本文是待实现 Oracle；本轮文档自检/项目测试不执行这 61 个业务断言。因此不得写 61/61 PASS，也不得把下方 `oracle-style-50 --selfcheck` 的成功等同本 Oracle 业务格已通过。实现交接时须按上表报告 A 61 格自动结果与 B 15 格人工补证结果，缺项显式 SKIP。
- 既有锁定断言范围按 #273 基线执行：`searchlog-chain-218` 的 SRH 历史形状与旧搜索 searchLog 字节、`searchlog-panel-218` 的标题/开关/清空/保存隔离、`searchlog-agg-218` 原映射、`searchlog-overlay-231` 详情结构、`ft-248`/`ft-262`/`ft-209` fetch controls/helpTip；并重跑 `fb-233-budget-reserve` 与 `ft-197-min-budget` 相邻 tooltip/条目回归。除面板可见文案与 #271 明确要求的 FT-262 false 覆盖用例外，未获准修改既有测试语义；不得以“仅新 Oracle”掩盖改变老断言。
- 范围自证：检查 `git diff --name-only` 全部在 `docs/specs/`；`docs/specs/draft/exa.md`、`docs/specs/draft/fetch-takeover.md` 开放问题 6 原段及其余非目标文件相对基线零 diff；本 Oracle 不更改 `scripts/oracle-style-50.mjs` 的 `CATALOG_TEXT` 或执行语义。
- 每次实现交接须逐编号记录 PASS/FAIL/D/SKIP、输入合成素材、证据文件/行、Node 版本与调用命令；失败先修规格/实现，不能调低 Oracle 期望值迁就代码。文档自检与 `oracle-style-50 --selfcheck` 结果和全量 `npm run test:glob` 必须分开记，Oracle 自检通过不等于业务测试通过。
