# 搜索记录 · 测试 Oracle（Issue #218）

> 身份：**独立测试 Oracle**（oracle-218），仅定义「可观察预期＋前置/注入＋动作＋验证方法」，不写实现、不改测试；本文不是已执行测试报告。
> 日期：2026-12-04（Asia/Shanghai）。工作树：`feat/218-search-log`；依据提交（`git rev-parse HEAD`）：`619a8fd0913f2528327ae2da52abe3c3e3a8461d`。
> 主要契约：[search-history.md](<search-history.md>) SRH-001…007、DD-1…5、测试与镜像触点；该规格及 [规格规则](<../AGENTS.md>) 在编制时为工作树未提交输入，**不能把上述 HEAD 冒称为已包含该规格的提交**。Oracle 仅新增本文，保留既存改动。
> 形态参考：[proxy-escalation-oracle.md](<proxy-escalation-oracle.md>)、[key-pool-oracle.md](<key-pool-oracle.md>)、[fetch-takeover-oracle.md](<fetch-takeover-oracle.md>)。二义项列于 §9，Oracle 不擅自定码、补桶或修改返回形。

## 0. 观测面、台架与红/绿纪律

| 代号 | 台架/断言工具 | 可观察面与边界 |
| --- | --- | --- |
| C | [chain-harness.js](<../../../test/helpers/chain-harness.js>)，`createChainHarness`、`createProviderHarness`、脚本后端、受控 `clock`、`fetchFn.calls` | 查询结果/错误、实际条目/路由顺序、受控耗时、官方/自定义链计数。现有 deps **无留底写端口**，实施者须接到真实装配或提出可注入观察 seam；不能用测试自造记录代替链钉。 |
| H | [fake-host.js](<../../../test/helpers/fake-host.js>)，`createHostShapeFakeHost({inject:mod.inject})`、真实 `apply`、`editor.calls/configuration/settingsPort`、`disposeAll` | `search-chain` 本行 raw/inherited/override 与他行隔离、生产接线、宿主 `logger.records`。替身不模拟补丁文件、volatile 重载/revision，相关格须实机补证。 |
| P | [settings-panel-v02.js](<../../../test/helpers/settings-panel-v02.js>)，`makeSettingsState/withEnv/loadSection/settle/act/fire/one/byRole/allNodes/textOf/opsOf/applyOps` | `fetchStub.describes()/mutates()/credentialSets()/outbound`、渲染树、ops、revision；`openPanel` 是测试本地便捷封装 `loadSection(tag)`＋`settle(view)`，**不是 helper 现有导出**。 |
| S | [redact.js](<../../../test/helpers/redact.js>)，`assertNoSecrets/assertNoCredentialUserinfo/collectStrings/createLogCapture` | 对记录对象、序列化字符串、持久写入载荷、describe 回包、渲染树 props＋文本、日志分别扫描；`assertNoSecrets` 只扫描字符串值，**另扫 JSON 字符串才覆盖对象键名**。 |
| T | [clock.js](<../../../test/helpers/clock.js>)；面板独立 fake timers/注册计数器 | C 的注入时钟不控制浏览器全局 timer。P 的 `settle` 用真实 `setImmediate`，mock 时不得一并冻结它；详见 §5.2。 |
| R | `node:assert/strict`、静态 diff/键集/hash；真实独立测试 profile | `deepEqual`/`equal`/`doesNotMatch`/计数闭集；实际落盘持久性、CSS computed style、真实 React 生命周期只由实机补证。 |

- 依据台架惯例已通读 [ft-196-handshake-timeout.test.js](<../../../test/ft-196-handshake-timeout.test.js>)（全矩阵/显式 SKIP/DOM 序/volatile 镜像）与 [logger-wiring-114.test.js](<../../../test/logger-wiring-114.test.js>)（宿主日志真实接线/降级/最后闸）。
- 分档：**A**=可装架自动化；**H/SKIP**=当前 node 台架不可实证，须给宿主证据；**D**=待 lead 裁决，断言占位不得冒报 PASS；**R**=审阅。A 是建议可达性，**不表示本轮已实现或已通过**。
- 未来新增测试按规格建议分链/面板/聚合三族，注释含 `Refs #218`。加载缺失沿 [impl.js](<../../../test/helpers/impl.js>)：`tryImportSrc`＋`failIfUnimplemented` 记红，**不是 SKIP**。仅不可构造的台架格可按 #176 显式 SKIP＋原因＋替代证据。
- 统一合成素材：key=`sk-TEST-218-A/B`，引用=`SRH218_KEY_A/B`，代理引用=`SRH218_PROXY_REF`，代理=`http://srh-user:srh-pass@proxy218.invalid:8080/secret-path?token=srh-token#srh-frag`。零真实凭据/付费调用，出站仅 fake-fetch 或本地桩；历史不得额外回流给供应商。
- `L` 表示 `searchLog`，`E` 表示 `searchLogEnabled`（DD-1 暂定键名，裁决更名后机械替换）；`readL()` 是**观察记号而非承诺新 API**：经 `settings/describe` 读取有效 `base ⊕ user` 中的 L。持久写证据须另捕捉 raw 写入载荷，不能仅检查展示结果。
- 新 ROLE 为提议：`searchlog-section/title/enabled/disabled/clear/confirm-clear/refresh/empty/row/expand/hop/aggregate` 及三组 `searchlog-{billing,official,limit}-help/disclosure`；行须有稳定定位属性（待定）。实施仅增补 ROLE 不改旧键；新角色与实际控件一一对账。现有 ROLE 并未覆盖所有后增角色，不得假定字符串查找等于已入表。

## 1. SRH-001 查询级留底记录与形状

依据触点：[search.js:192–240](<../../../src/search.js#L192-L240>)、[recordFailure/terminalResult](<../../../src/search.js#L617-L711>)、[entryStartAt](<../../../src/search.js#L304>)、[run().finally](<../../../src/search.js#L984-L987>)。字段名未定处用 §9 A1 占位，不把中文语义名强制为 JSON 键。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-001-1 | 起钟 T0；三条目 E1 直连 NETWORK 消耗 11ms，E2 池第 2/3 把经全局代理成功，条目总消耗 29ms，E3 未触达；凭据解析消耗固定为 0 | 搜索一次，按 DD-1 批写期限冲刷后 describe | L 增量恰 1；记录键集**恰** `{ts,q,end,ms,hops}`；`ts=T0,q=合成查询,ms=40,end=成功有结果`；按规格验收暂定 hops 长 2、顺序 E1/E2，ms=11/29，路径=「直连」/「经全局代理」，key 仅 E2 有且位次=2/规模=3；E3 无 hop。该两 hop 判法与实际出站数不等的冲突见 A2，未裁决不能锁死 | C/H，equal/deepEqual、fetch 路由交叉校验；A+D |
| O-SRH-001-2 | 三启用条目各 NETWORK 失败，改道关闭；消耗 5/7/9ms | 搜索并捕获错误 | 恰 1 记录，end 与 `CHAIN_UPSTREAM_FAILURES` 同源，ms=21，hops 长 3、原顺序/原 code 不变；无丢尾跳、无因 reject 零落底 | C/H；A |
| O-SRH-001-3 | 两条目均明确空 sources、无失败，消耗 3/4ms | 搜索 | 公共结果恰 `{sources:[],truncated:false}`；恰 1 记录，end=成功空结果，ms=7；空成功跳有记录，不伪造成 BAD_RESPONSE | C/H；A+D（成功标记待 A1） |
| O-SRH-001-4 | 一失败后一挂起，预算固定 100ms；受控拨钟到总预算 | 搜索至收敛 | 错误=`CHAIN_BUDGET_EXHAUSTED` 时记录 end 对应 BUDGET_EXHAUSTED，ms=100；在途取消后迟到结果不新增/改写本记录；以既有 terminalResult 真正输出为真，不仅靠拨钟猜 end | C、T/H；A |
| O-SRH-001-5 | 首条 CONTENT_POLICY，后条放成功陷阱 | 搜索 | 错误=`CHAIN_CONTENT_POLICY`，end 对应 CONTENT_POLICY；后条执行数=0；本次仅 1 记录，已发生 hop 留全 | C/H；A |
| O-SRH-001-6 | 参数化空 entries / 全 disabled | 各搜索一次 | 两格各恰增 1，end 对应 NOT_CONFIGURED，hops=[]；无 backend/供应商出站；ms=受控差值 | C/H；A |
| O-SRH-001-7 | 所有 keyed 条目凭据 absent，env/托管皆空 | 搜索 | end 对应 ALL_KEYS_MISSING，公共错=`CHAIN_KEYS_MISSING`；跳过码保留 SKIPPED_NO_KEY；供应商出站=0；跳过 hop 形状/时间/路径见 A2 | C/H；A+D |
| O-SRH-001-8 | 录制相同注入、同钟的留底开/关基线：纯成功、空成功、普通失败、池耗尽、PX 改道、在途 billingNote | 两态各跑，捕获结果或错误投影 | `sources/content/truncated` 逐键值、content 首行逐字符一致；错误 `{name,code,message,details}` deepEqual；attempts 键序列/字段值、pool.outcomes、既有 billingNote 条件存在性不变；不得新增 `ms/hops/searchLog` 等公共字段。Error.stack 不作为逐字基线（见 A11） | C、assertSearchResult/错误投影、deepEqual；A |
| O-SRH-001-9 | provider 官方路由在场且官方开关开；另放实际自定义链留底观察器 | 以 `deepseek-official` 发搜索，再以 account/开关关作对照 | 官方调用数=1，自定义链调用数=0，L 字节/条数不变；对照真实走链并增 1。fetch 接管同样零 L 增长 | createProviderHarness＋H；fetch 用捕获注册 seam（fake-host 的 fetch 注册只是陷阱）；A |
| O-SRH-001-10 | 写两条并冲刷；保留真实补丁持久副本 | 卸载/重新 apply；另独立测试 profile 正常重启宿主后 describe | 两次回读都仍有同两条且字段不变、顺序不变；不得依赖进程 Map。H 只可验证重装接线；**重启持久性格 SKIP**：替身不写补丁文件，须实机补证 | H/R；A＋H/SKIP |
| O-SRH-001-11 | 前置已 abort / 在途 abort / getConfig 抛 / query 非法 / 适配器无码程序错 | 各发一次搜索（同步 throw 也捕获） | 既有结果/错原样、后续出站=0可先钉；「每次结束都记」与 end 闭集不兼容，记录数/end 的五格均 **D 占位**，不得自行添 ABORTED/ERROR 或伪装 UPSTREAM_FAILURES | C/H；A+D（A3） |
| O-SRH-001-12 | L 含唯一 `LOCAL_HISTORY_218`，发一个不同的新查询 | 搜索＋只打开/展开/刷新面板 | 除本次查询的既有供应商请求及本机 settings RPC 外，新增外发数=0；所有供应商请求 URL/header/body 不含旧历史 marker，返回结果不含 L；host.call=0。设置同源请求不误算互联网外发 | C fake-fetch、P fetchStub/hostStub、S；A |

## 2. SRH-002 留底隐私闸与截断

[host-log.js:37–57](<../../../src/host-log.js#L37-L57>) 实际只做 URL 形态最后闸；[sanitizeArg](<../../../src/host-log.js#L69-L85>) 不递归清理 Error。以下矩阵每格均对 **q 与条目名两个载体**各注入一次，再经真实链成功与失败各一次；不是只直测 sanitizer。

共同动作：搜索→捕获闸后持久写载荷→冲刷→describe→展开「全貌」。共同断言工具：C/H/P＋S；扫描所有记录字段和 JSON、原始持久副本（写入时而非展示时）、describe、渲染 props/text、warn。**没有以「源输入本来就不能含 secret」跳过的豁免**。

### 2.1 敏感形态全例矩阵

| 稳定编号 | 前置/注入形态 | 可观察通过条件（共同动作同上） | 档/裁决 |
| --- | --- | --- | --- |
| O-SRH-002-1 | 上述带 userinfo＋path＋query＋fragment 的代理 URL | sanitizeLogText 子面精确为 `http://proxy218.invalid:8080`；userinfo/path/token/fragment 零命中；但「代理 URL 不入记录」强读要求端点也不能留，**两种通过判法冲突，A4 待裁** | A+D |
| O-SRH-002-2 | 无 userinfo 代理 `http://proxy218.invalid:8080` | 该完整 URL 在持久记录任何文本中零命中；现 sanitizer 原样返回，不得把现状当通过 | A+D（A4） |
| O-SRH-002-3 | 无 userinfo 代理 `/secret-path?token=srh-token#srh-frag` 形 | token/fragment 零命中；完整代理 URL 与路径均不留，端点是否允许同 A4；最后闸本身仅去 query/hash、保留 path | A+D |
| O-SRH-002-4 | 裸 `sk-TEST-218-A` 内嵌普通中文句 | 明文全字段零命中；正常中文仍可见。sanitizeLogText 快速返回原串，需 lead 明确额外隐私规则而非假设它会遮 key | A+D（A4） |
| O-SRH-002-5 | `api_key=sk-TEST-218-A` / `Authorization: Bearer sk-TEST-218-B` | 两 key 值均零命中；原样大写/分隔变体也执行，不能仅禁字段名 | A+D |
| O-SRH-002-6 | 凭据引用 `SRH218_KEY_A`（单 key） | 引用名和解析值都不入记录；正常条目 id/名不能被替换为引用 | A+D |
| O-SRH-002-7 | 代理引用 `SRH218_PROXY_REF` | 引用名零命中（要求与验收例同时覆盖）；不以「引用不是秘密」豁免本条红线 | A+D |
| O-SRH-002-8 | 两把池 key＋两引用；首把 401，次把成功 | JSON 零两明文/两引用；key 子对象只保留序号/规模两个数值，禁止候选 ref、mask、尾四位、key 串 | A+D（A1/A2/A4） |
| O-SRH-002-9 | 裸 `srh-user:srh-pass@proxy218.invalid` | 最后闸结果含 `[URL已脱敏]`、无 userinfo；全字段 assertNoCredentialUserinfo 过 | A |
| O-SRH-002-10 | 不可解析 `http://[bad` 与坏认证 URL | 坏 token 整段置换 `[URL已脱敏]`，无 `srh-pass`/坏 URL 残段；非敏感周边文本保留 | A |
| O-SRH-002-11 | 大写 scheme、非 http `socks5://srh-user:srh-pass@proxy218.invalid:1080`、同串多个 URL | 每个 URL 均过最后闸，不仅首个；口令零命中；代理端点禁入取 A4 判法 | A+D |
| O-SRH-002-12 | 无认证的非代理普通链接 `https://docs218.invalid/page?x=srh-token#srh-frag` | 仅按 sanitizeLogText 子面预期 `https://docs218.invalid/page`；q/名保持普通文字，不误删所有链接。若要把所有 URL 一概禁入，须 lead 改定 A4，不能借本格扩大需求 | A+D |

### 2.2 长度、关闭与闸后持久化

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-002-13 | ASCII/汉字查询长度=159/160/161/1000，纯无秘密 | 各搜索并展开 | 存储 q 分别为原串/原串/原前160/原前160；长度≤160，截断不额外加省略号到存储；展开文本恰存储 q，不出现第161字符 marker | C/H/P，equal；A |
| O-SRH-002-14 | 第159/160边界放 emoji、组合音标、ZWJ 家庭字符 | 搜索并展开 | UTF-16 code unit / Unicode code point / grapheme 三种「字符」不等价；预期长度公式 **D 占位 A5**；不得冒称 ASCII 边界覆盖 Unicode | C/H/P；D |
| O-SRH-002-15 | E=false，预置两条 L | 连续成功/失败两次搜索、再打开面板并确认清空 | 搜索后 L 字节串不变、留底 editor 写计数=0（无空合并写）；显示「记录已关闭」，两旧记录仍可展开；清空仍成功，L=[]且E仍false | C/H/P，fetchStub、字节 equal；A |
| O-SRH-002-16 | 长 URL 放前160附近，带认证并含超长敏感尾巴 | 搜索 | 持久 q 等于**批准的隐私清理后文本先过 sanitizeLogText，再按批准字符单位截160**；不得先截 URL 导致认证残段/半个 token；持久写载荷本身已合规，不接受前端二次清理假绿 | C/H/S；A+D |
| O-SRH-002-17 | 新生成记录已净化；宿主持久写捕获器保存每次载荷；并发多条待合并 | 搜索、冲刷、重载后读取 | 每个实际写载荷的 L 均过共同负扫，不存在「先存明文，随后覆写净化」瞬间；不检查内存测试输入本身。盘上预存脏 L 是否需追溯修复未规定，另列 A4，不擅自清历史 | H/S；A（载荷）＋H/SKIP（真实盘） |

## 3. SRH-003 容量上限、清理与开关

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-003-1 | 生成 ts=T+i、q=`Q_i` 的201次调用，不靠直接拼 L 替代链写入 | 逐次冲刷后回读第199/200/201边界 | 条数=199/200/200；最终 ts/q 序恰 Q201…Q2，Q1 消失，聚合仅基于这200条；展开/读取旧行不改变其淘汰位置 | C/H，deepEqual；A |
| O-SRH-003-2 | 两记录 ts 相同，另造长查询先发后完成/短查询后发先完成 | 写入、裁剪、展开 | 非并发基础按 ts 降序；同 ts 的稳定次序/并发保留规则 **D 占位 A6**。不得把「LRU」默判为点击续命或按完成时刻排序 | C/T/H；D |
| O-SRH-003-3 | L 两条、其他所有合法配置/他插件 marker 快照 | 点击「清空记录」，先不确认；再确认 | 确认前 mutate=0、L不变；确认后恰1 mutate，`ops=[{op:'set',path:['searchLog'],value:[]}]`（若 lead 选 unset，须先证明不会复活 base 历史）；ns=`search-chain`且 expectedRevision 在场；其他键逐字节不变；读回空态 | P fetchStub/opsOf；A+D（A7） |
| O-SRH-003-4 | 清空确认框在场 | 分别点击取消/×/Escape（每格重开） | 每格 mutate=0、L/E及其他配置不变，alertdialog 关闭；角色/aria-modal/危险按钮类沿既有确认族 | P，fire/one/allNodes；A；真实焦点见§5 |
| O-SRH-003-5 | E缺省且L存在；另设user/base布尔覆盖态 | 打开无操作→拨关→拨开 | 缺省 checked=true、只打开零 mutate 且E不实体化；关/开各恰1 mutate、分别只 set E=false/true，不写L或他键；回读态一致。base/user优先序取有效投影，省略默认不等于强制删显式true | P/H；A |
| O-SRH-003-6 | 任意有记录态/空态/关闭态 | 打开并查看上限披露 | 三态均出现「200」及「最近」/「至多」口径；最终规范句 **D 占位 A8**，发布前须字符级 equal，不能永久以关键词冒充字串钉 | P textOf/tooltip；A+D |
| O-SRH-003-7 | deferMutate=true；另配置 conflict/save-failed 两回包 | 连点确认清空/开关；释放，或注入保存拒绝 | 在途新增mutate≤1、控件disabled；失败L与其他键不变，可见alert且重试可达，成功状态不能伪报清空；成功读回的describe计数归§5.2 | P fetchStub/deferred；A |
| O-SRH-003-8 | DD-1写合并，控制完成0/100/1999/2000ms的查询 | 先不拨过批写点，再卸载冲刷 | 所有查询各留1条、不丢并发；窗口内持久写次数≤1/2秒、卸载允许尾冲刷且不重复；具体首写/尾写/耐久截止由A7确定。当前 fakeHost 无真断电格 **SKIP**，不声称正常卸载等价进程崩溃 | C/T/H；A+D＋H/SKIP |

## 4. SRH-004 聚合与全码→分桶矩阵

单一真值为 [constants.js:57–107](<../../../src/constants.js#L57-L107>)。**当前 ENTRY_CODES 实为9码**；规格表只覆盖其中7码＋2跳过码，不能沿用旧注释的「八类」计数。下面每格单独运行：注入一条单 hop 合成记录（储存 code 原文），聚合＋渲染一次；断言目标桶计数=1、其余桶=0、输入记录 deepEqual 未变。工具=P/聚合可观察纯函数（尚未承诺导出名）、assert.deepEqual。合成记录只用于展示映射，链能产码另由 §1/已有钉验证。

| 稳定编号 | code（每码一格） | 精确展示桶 / 通过条件 | 档 |
| --- | --- | --- | --- |
| O-SRH-004-1 | ENTRY_TIMEOUT | 超时 | A |
| O-SRH-004-2 | ENTRY_NETWORK | 网络失败 | A |
| O-SRH-004-3 | ENTRY_CREDENTIALS | 凭据或权限失败 | A |
| O-SRH-004-4 | ENTRY_QUOTA | 额度不足 | A |
| O-SRH-004-5 | ENTRY_RATE_LIMITED | 被限流 | A |
| O-SRH-004-6 | ENTRY_CHANNEL_LIMIT | 通道限制 | A |
| O-SRH-004-7 | ENTRY_BAD_RESPONSE | 响应异常 | A |
| O-SRH-004-8 | ENTRY_PROXY | **D：规格漏桶**，不得自行并入「网络失败」 | D（A9） |
| O-SRH-004-9 | ENTRY_CONTENT_POLICY | **D：规格漏桶**，不得因链终止就丢掉该条目码 | D（A9） |
| O-SRH-004-10 | SKIPPED_NO_KEY | 跳过（无凭据/预算下限） | A |
| O-SRH-004-11 | SKIPPED_MIN_BUDGET | 跳过（无凭据/预算下限） | A |

全矩阵闭合断言：测试 code 集合须 deepEqual `Object.values(ENTRY_CODES) ∪ {SKIPPED_NO_KEY,SKIPPED_MIN_BUDGET}`，长度=11，重复数=0；**待补齐2桶后** `Σ桶计数=11` 且每码恰命中一桶。目前只能报9/11有规范预期，不能丢2码使总和假闭合。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-004-12 | 五条 CHAIN_NOT_CONFIGURED/KEYS_MISSING/UPSTREAM_FAILURES/BUDGET_EXHAUSTED/CONTENT_POLICY 分别放 end；hops空 | 聚合及渲染 | 每条终态徽标正确；所有失败桶增量=0；终态与条目同名意义不互相混桶 | P/纯函数、deepEqual；A+D（end编码A1） |
| O-SRH-004-13 | 成功有结果/空结果跳；改道成功腿 | 聚合 | 失败桶增量=0；相应路径计数正确，成功码不伪造ENTRY_BAD_RESPONSE；空成功也不丢路径计数 | P/纯函数；A+D（A2） |
| O-SRH-004-14 | 手算fixture：同供应商4 hop=直连NETWORK(key1/3)、自有代理CREDENTIALS(key2/3)、经全局代理成功(key2/3)、直连空成功；无skip/无复合腿 | 聚合＋渲染 | 出站请求数=4，路径=直连2/自有代理1/经全局代理1，位次1=1、位次2=2，NETWORK桶1/CREDENTIALS桶1；其他桶0。另加一个SKIPPED hop的计数分母 **D A2**，不得默算成真实出站 | P/纯函数，手工常量equal（不复用被测算法算expected）；A+D |
| O-SRH-004-15 | 两条同供应商不同entryId/同名不同供应商，deepseek两模式；随后删/改当前entries | 聚合＋刷新 | 同供应商归一行、不同供应商不合并，DeepSeek是否按supplierOfToolType归一及删除后归属见A10；**无法从既定hops字段单独推供应商，D占位** | P；D |
| O-SRH-004-16 | 冻结输入 L；装配聚合前后抓全部RPC/editor/timer注册计数 | 重复渲染/展开100次 | L字节不变；无聚合持久键、mutate/editor写数=0，无后台timer/订阅；相同输入输出deepEqual；输入无原地sort副作用 | P/H、计数器、Object.freeze；A |
| O-SRH-004-17 | 有记录/空/关闭态＋全部tooltip开态 | 扫可见文本/aria-label/title | 「出站请求数」在场，披露含「供应商计费不可见」；禁字见§8；精确披露全句待A8，不能只核对主卡漏tooltip | P textOf/collectStrings；A+D |
| O-SRH-004-18 | 每个可在条目执行期原样进attempts的配置码各1合成hop | 聚合 | 下表每格原码存储保持；分桶期望 **D A9**，不可静默丢码。非条目执行期同名码不得强行生hop | P/C；D |

O-SRH-004-18 的全补充码格：`CONFIG_INVALID`、`CONFIG_CREDENTIALS_UNREADABLE`、`CONFIG_SAVE_FAILED`、`PAC_FETCH_FAILED`、`PAC_EVAL_FAILED`、`PAC_ROUTE_FAILED`、`PAC_ISOLATION_REQUIRED`、`CONFIG_ROW_UNAVAILABLE`（8/8，逐格待定）。依据 [ENTRY_PHASE_CODE_VALUES](<../../../src/search.js#L39-L48>)。`TRANSPORT_RELEASED`/无码程序错裸上抛归 A3，不是本矩阵假造桶；fetch 的 `ENTRY_BLOCKED_URL` 范围外，**SKIP：仅 fetch 链可达，不进搜索留底**。

## 5. SRH-005 呈现、刷新与无轮询钉

### 5.1 逐用例

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-005-1 | P装配有三条目与两历史 | openPanel，展平allNodes | 新区恰1，标题「搜索记录」；index(section)>全部旧card最后节点/列表末端，新区属于settings.section既有组件，不另注册section；删除新区后旧行角色/标签/顺序与基线相同；每个新控件data-role在ROLE注册且可唯一定位（多行有稳定id） | P、DOM树序/ROLE集合；A+D（位置A8） |
| O-SRH-005-2 | ts固定且无并列，3记录含160字符q、2/0/1跳 | open→依次展开/收起 | 行顺序ts降序；每行时间、存储q、终态、跳数=2/0/1可见；展开hop顺序、entryId/名、code、ms、路径、池数字与存储等值；全貌不补第161字符，收起不改存储/不发describe | P one/fire/textOf＋fetchStub；A+D（格式A1/A8） |
| O-SRH-005-3 | L缺省/[]、E开/关四组合 | open→关闭态查看旧记录对照 | 空态提示恰1、无假历史行/NaN计数；E关有旧历史则仍显示旧行且「记录已关闭」在场；空态精确句待A8 | P；A+D |
| O-SRH-005-4 | 完成初次describe后，外部仅改state.user.L（不通知组件） | 手动刷新一次 | describes恰+1，args恰{}、method=settings/describe；新历史可见、无mutate/credentials/host.call；刷新不清条目名称/key/超时未提交草稿 | P fetchStub/opsOf/leaksIn；A |
| O-SRH-005-5 | 有记录面板已沉降、无操作 | 执行§5.2十分钟拨钟 | describes增量=0、记录区无订阅注册、无轮询timer注册；手动刷新阳性对照恰+1 | P/T；A |
| O-SRH-005-6 | 列表两记录；选新控件三披露 | 分别hover/focus开、leave/blur关 | 每组恰一个role=tooltip，`aria-describedby`对应bubble id；无原生title重影；三句口径=计费不可见/官方分支不记/最近至多200，不串台；全走既有helpTip与注册册，不复制第二模板 | P hoverHelpTip/fire＋静态R；A+D（A8） |
| O-SRH-005-7 | 新区默认/展开/空/关闭/确认/在途各态 | 提取所有select/button/badge类，审CSS diff；另实机dark/light各一轮 | select必含`sc-input sc-select-input`；普通按钮`sc-button sc-button-secondary`，主/危险遵既有对应族（危险确认`sc-button-danger sc-delete-confirm`），badge沿`sc-type-badge`/既有同族；零新选择器（例外需lead逐条签核）。computed色/几何/键盘焦点 **SKIP**：fake树不计算CSS、不真实挂DOM；须独立profile双主题截图/实测 | P/R＋H/SKIP |
| O-SRH-005-8 | 基线即时面钉文件/fixture hash与本分支对照 | 审diff并按§8回归 | FB-002/PX-007/POOL-006既有钉文件零diff且执行全绿；不得通过改快照/删断言放宽首行/attempts契约 | R、node:test；A/R |
| O-SRH-005-9 | 先open，再成功保存历史开关、清空、旧区各一项；另仅展开/hover/改草稿 | 每动作独立抓describes增量 | 打开=1；实际成功mutate后的load(true)=1；每次手动刷新=1；展开/hover/草稿输入=0。失败保存/无op提交是否刷新保留既有行为，不虚设额外轮询；计数以实际调用而非重渲染次数为准 | P fetchStub；A |

### 5.2 「无轮询钉」可执行判法（对应规格呈现验收3 / 无轮询验收2）

1. 在**非并行** node:test 隔离用例、组件 import/挂载**之前**安装 `t.mock.timers.enable({apis:['setTimeout','setInterval','Date'],now:T0})`（先核对测试Node版本支持）；不要 mock `setImmediate`，`settle`/`flush` 依赖它。同时包一层 timer 注册计数器保留调用 delay/来源栈；不允许只在挂载后装计数器漏掉已建interval。
2. P `withEnv`→`loadSection`→`settle`，断言初次 `describes().length===1`；记录 `d0`。外部追加合成L但不触发UI操作。
3. 执行600轮 `tick(1000)`，**每轮** await `settle(view)`/微任务冲刷，累计虚拟600000ms；不能只一次tick(600000)，否则递归异步timeout可能只跑首轮，给假阴性。每轮断言describe仍=d0；外部新增行尚不可见。
4. 总计describe增量=0；归属记录区的setInterval注册数=0、递归拉取setTimeout注册数=0。现有聚焦/确认键盘临时事件和宿主locale订阅不是历史数据订阅，按来源区分，禁止全局一刀切误报。
5. 点刷新→settle，describe恰=d0+1、新行可见。再成功保存E并读回，describe再+1；再次空闲10分钟仍零增长。阳性动作自证计数器没被卡死。
6. 订阅负证：挂载前对`EventSource`/`WebSocket`/历史相关`subscribe`/全局`addEventListener`注册记账；无settings/history数据订阅。静态检查新增代码无历史拉取timer或订阅，弥补「10分钟后才启动」不能靠有限时间证明永不轮询。
7. 当前 fake React 的 `useEffect` 只首跑、**不执行cleanup也不比较依赖**；它能测常见轮询但不足以证明真实卸载无残留。该格 **H/SKIP：台架能力不足，须真实React/宿主开关面板后再拨钟验证零遗留拉取**。未来测试可在自身隔离装具补生命周期，但本Oracle不改helper。
8. 若Node mock timers版本不兼容，替代为测试局部可控timer队列（timeout到期删除、interval重新入队，队列按due/id排序、每次回调后冲微任务，执行次数上限防零延迟死循环）；相同600步＋describe断言。计数器单用只能证明注册面，不能把「没调用回调」当10分钟静置实证。

## 6. SRH-006 失败不阻断与静默纪律

每格均跑「留底关基线」与「开＋注入故障」同fixture；比较结果或安全错误投影＋受控耗时＋出站顺序。warn计数按「留底失败」事件筛选，不能误把既有条目失败/池轮替warn算新增。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-006-1 | 仅留底取数端抛带秘密Error；链配置读取正常 | 成功/失败搜索各一次 | 搜索结果/错与基线deepEqual，clock差相同；每次恰1 warn含「留底失败」、无CR/LF单事件，无取数重试；secret和Error原始stack/属性不进日志 | C/H、logCapture/S；A |
| O-SRH-006-2 | 记录文本最后闸注入抛错 | 同上 | 同1；L未出现半净化记录；warn不再次调用同故障形成递归风暴，同次调用至多1 | C/H、logCapture/S；A（seam待协商） |
| O-SRH-006-3 | 持久写同步throw/Promise.reject各态；错误message含代理认证URL、key、引用、换行 | 同上并驱动批写 | 同1；persist尝试计数=1，无自动重试；日志不直接传Error（sanitizeArg原样透过Error），JSON/text负扫全过 | H、editor.failNext/写stub、S；A+D（批次归属A11） |
| O-SRH-006-4 | `logger:false`；分别重放1/2/3 | 搜索并卸载 | 装载/留底异常/搜索/卸载无新增抛出，既有失败搜索仍是原错误；输出与基线同形、无console回退噪声 | H、installConsole；A |
| O-SRH-006-5 | logger.warn自身抛；另缺warn仅info形 | 留底写失败 | 投递不阻链、不递归重试、不改终态；缺级不得借info制造第二事件；有warn能力时恰1warn要求才适用 | H makeFakeLogger/deriveHostLog接线；A |
| O-SRH-006-6 | 留底成功，普通/失败/轮替/改道各基线 | 同注入两态跑 | 除记录副本外，宿主日志既有事件序列/计数逐字段不变，成功留底本身零info/debug/warn；不关闭既有诊断来凑零噪声 | C/H、logCapture；A |
| O-SRH-006-7 | 留底写悬挂（手动deferred，之后reject）；时钟T，搜索3ms | 不释放写，观察搜索是否先settle，再释放 | 搜索在与基线相同受控时点settle、无因await写多等待；延后失败只一warn、无unhandledRejection；真实墙钟逐字相同不可测，判定限界见A11 | C/T/H；A+D |

## 7. SRH-007 双向写域隔离＋全保存路径矩阵

### 7.1 全保存路径（源码实枚举，不只看 toOps）

枚举源：[toOps:649–701](<../../../src/client-entry.js#L649-L701>)、[commitDiscrete:1911–1978](<../../../src/client-entry.js#L1911-L1978>)、[official/timeout:2070–2101](<../../../src/client-entry.js#L2070-L2101>)、[全局代理/PAC:2116–2240](<../../../src/client-entry.js#L2116-L2240>)、[握手:2245–2287](<../../../src/client-entry.js#L2245-L2287>)、[启停/移除/重排:2305–2395](<../../../src/client-entry.js#L2305-L2395>)、[submitEditor:2529–2638](<../../../src/client-entry.js#L2529-L2638>)、[拖放/方向键:3023–3063](<../../../src/client-entry.js#L3023-L3063>)。五个实际mutate发送面=commitDiscrete/commitEscalation/commitPacUnsandboxed/commitHandshake/submitEditor；前三条目builder只把entries子集传toOps，**不能据此省掉对finalizeOps全层清理的断言**。

**每格共同前置**：user.L两条（至少一池key数字对象）、user.E=false；另轮user.E=true；再轮L/E只在base有效层（user缺键）；其余合法配置作sentinel。记录动作前 `before=JSON.stringify({L,E})` 与base/user原始相关子树。**每格共同动作**：P `openPanel→act/fire` 下述保存→settle；抓本次全部 `fetchStub.mutates()` ops→`applyOps`后重读。**每格共同通过条件 G**：有效保存恰1mutate；op.path与L/E不存在相等/祖先/后代交叠（含根替换），set value不得暗带整个配置覆盖两键；L/E存在性/值/字节和base层均不变；实际本项目标变更成功，非仅「零ops所以保护通过」；无额外credential读写（只有真实录入新key/代理的格允许对应credentials/set）。工具=P fetchStub/opsOf/applyOps、equal/deepEqual、S；以下均**A 可装架，0格因实现缺失而SKIP**。

| 稳定编号 | 源码路径/前置注入 | 动作（每格均执行G） |
| --- | --- | --- |
| O-SRH-007-1 | addEntry→submitEditor | 新增并保存：bing / keyed单key / keyed双key三子态，捕获凭据先写再mutate顺序 |
| O-SRH-007-2 | openEditorFor→submitEditor→toOps | 编辑既有条目：改名、legacy惰性迁移、换ref、池增/删槽、proxy固定/PAC设置/清除、retry开/关、minBudget设/清；每个子态独立保存，不合成一次掩盖某字段写路 |
| O-SRH-007-3 | enabledToggleChange→commitDiscrete | 已启用条目拨关（user列表与base继承列表各一轮） |
| O-SRH-007-4 | 同上 | 已停用条目拨开（user/base各一轮） |
| O-SRH-007-5 | moveEntry(-1)→commitReorder | 中间条目ArrowUp（user/base各一轮） |
| O-SRH-007-6 | moveEntry(1)→commitReorder | 中间条目ArrowDown（user/base各一轮） |
| O-SRH-007-7 | card.onDrop→commitReorder | fake dataTransfer.getData返回被拖id，clientY在目标上半部；before插入（user/base） |
| O-SRH-007-8 | 同上 | 下半部after插入（user/base），实际顺序改变 |
| O-SRH-007-9 | confirmRemoveClick→commitDiscrete | 确认删除user列表一行，检查数组位移不碰L/E |
| O-SRH-007-10 | 同上继承分支→toOps | base继承多行中删除一行，兄弟行仍在 |
| O-SRH-007-11 | 同上继承最后一行分支 | base仅一行、user.entries缺失，删除后user.entries=[]遮蔽base |
| O-SRH-007-12 | officialToggleChange→commitDiscrete | 官方开关开→关（user/base有效值各态） |
| O-SRH-007-13 | 同上 | 官方开关关→开 |
| O-SRH-007-14 | timeoutCommit→commitDiscrete | timeout字段onBlur，currentTarget.value为新正整数 |
| O-SRH-007-15 | timeout.onKeyDown→timeoutCommit | Enter携新值，后续blur同值不追加第二次mutate |
| O-SRH-007-16 | commitHandshake | 当前非off，选择off |
| O-SRH-007-17 | 同上 | 当前off，选择relaxed |
| O-SRH-007-18 | 同上 | 当前relaxed，选择strict |
| O-SRH-007-19 | commitEscalation新地址分支 | 首次录入合成代理保存，新ref+credentials/set后mutate |
| O-SRH-007-20 | 同上替换地址分支 | 已有globalProxy，换新地址保存；保留L/E |
| O-SRH-007-21 | commitEscalation空输入persist分支 | 预置别处legacy明文字段需cleanup，地址输入空→保存，产生真实cleanup mutate；干净快照空输入属于无op格007-28 |
| O-SRH-007-22 | commitPacUnsandboxed | 已true拨false |
| O-SRH-007-23 | 同上 | 已false/缺省拨true |

实际非保存控件（add/open/cancel/收起/type改变/key增删槽/proxy-clear/retry拨动）只是草稿入口，只有submitEditor落盘；它们不遗漏，归007-1/2子态或007-28。**不存在** fetch编辑器保存/全局proxyEscalation开关写路：[FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS](<../../../src/client-entry.js#L111-L117>) 是保留键集合，不代表有控件。两格显式 **SKIP：前者此源码没有fetch UI保存，后者总闸已退役，仅隐藏兼容读面**；不得伪造ROLE.escalationToggle让矩阵假绿。将来新增保存路径必须同步本表（#176）。

### 7.2 纯函数、服务端与并发钉

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-007-24 | current含L/E，next省略；再next带伪改L/E、nested key数字对象 | `Component.contract.toOps(next,current)`，再回放全保存路径 | 既有路径一律不产生L/E set/unset，不仅「防unset」；L内合法`key`数字对象不得被secret闭集递归删掉。纯toOps是否必须忽略显式next触碰取A12，至少实际旧UI请求必须G通过 | P contract、applyOps；A+D |
| O-SRH-007-25 | 所有已存在顶层键/未知合法sentinel、其他宿主行、继承层快照 | 实际apply→自定义链搜索→冲刷 | editor写目标仅本`search-chain` Entry（不是fiber）；除L外所有原键逐字节不变（**包括E**）；base/他行未改；不会把normalizeConfig输出整体替换raw而清未知键；记录写的revision按§7.3判 | H editor/configuration、deepEqual；A＋H/SKIP |
| O-SRH-007-26 | 面板起草名称/key/timeout于r，搜索后台冲刷L；双面板与并发搜索交错 | 不丢草稿地保存旧项 | §7.3两套分支；L无丢记录/重复，草稿不被刷新覆盖、不自动重放、用户目标可最终保存；不能通过关闭记录避冲突 | P state.revision/deferMutate＋H；A+D |
| O-SRH-007-27 | L/E及所有其他合法配置快照；还有待批写记录 | 只在历史区清空/拨开关，再冲刷 | 清空仅L，拨开关仅E；其他键保持；关闭后新调用不写；pending记录是否能复活被清空历史取A7，禁止未裁决把复活视为通过 | P/H、ops闭集；A+D |
| O-SRH-007-28 | L/E存在、无变化或非法输入 | 旧路径同值提交、timeout非法、取消删除/编辑、只改草稿、不合法握手值 | mutate=0；L/E及其他存储不变；非法态按既有错误面呈现；这格不计作001–023有效保存的替身 | P fetchStub；A |
| O-SRH-007-29 | raw含L/E，含未知sentinel；normalizeConfig正常配置 | 调normalizeConfig/写闸镜像，再搜索/describe | 规范化输出不含L/E（DD-3），未知键不改变搜索行为；原raw仍保留；实际describe仍能读L/E，Config声明volatile节点不因normalize剔除就使投影丢失 | C/H/P、键集；A＋H/SKIP（真实投影） |

### 7.3 DD-1 volatile / revision 条件判法（必须回填）

**宿主实测占位**：安装版本=`待填`；探针提交/证据=`待填`；r_before=`待填`；仅编辑volatile L后r_after=`待填`；是否触发重载=`待填`；user补丁与重启存活=`待填`。本轮没有宿主实测，fake-host无revision、P替身人为每mutate加1，均不能替宿主定案。

- **V0：若 volatile 的服务端留底写不推 settings revision**：打开面板取得r、起草，后台写L后describe确认仍r；不手动刷新直接保存旧项，mutate.expectedRevision=r成功、无CONFIG_CONFLICT或版本变化alert；记录与草稿均不丢。SRH-007验收2原句「成功，无版本冲突呈现」保留。
- **V1：若 volatile 的服务端留底写会推 revision**：必须停报lead，不自行换底座。建议将验收2改为「后台写使r→r+1时，首次旧expectedRevision提交允许宿主CONFIG_CONFLICT；面板保留名称/key/timeout等草稿，显式告知而不自动重放；用户刷新/确认后按最新版本重提成功，L/E不丢」；若lead仍坚持无冲突，则必须先有批准的并发协议及其可观察判据，不能削掉expectedRevision。P先用`state.revision += 1`复现，不设置永久mutateMode='conflict'假造永不能成功。
- **重载独立维度**：volatile控制重载与否，不自动蕴含「不持久/不推进revision」；正常卸载尾冲刷与kill崩溃耐久也分开验。每2秒合并只是降频，不能逻辑上保证「任一保存无冲突」。

## 8. 负字面、形状与既有钉零 diff

### 8.1 不得出现的字面清单（有明确作用域）

| 面 | 禁字面/判据 |
| --- | --- |
| 新历史面板（含tooltip/aria/title/展开/空态） | **`额度消耗`、`已消耗额度`**任何位置零命中；不得把计数标签写成`额度`或`消耗`（独立标签精确匹配，不是全文子串禁）；`额度不足`是规范失败桶，**必须允许**；禁止新增暗示`实际费用`、`已扣费`、`真实额度`等确定计费事实的标签（此三项为诚实口径的评审负例，精确最终措辞由lead确认） |
| 「全貌」附近 | `还原原始查询`、`查看未截断原文`、`完整原始查询`等暗示可恢复截断内容的句子不得作为新承诺；是否出现同义夸大由R审阅，字面扫不等于语义证明 |
| 留底对象/持久载荷/describe/渲染/失败warn | §2合成secrets全部零命中：`sk-TEST-218-A/B`、`SRH218_KEY_A/B`、`SRH218_PROXY_REF`、`srh-user`、`srh-pass`、`srh-token`、`srh-frag`、`/secret-path`；代理URL/端点禁入范围按A4回填；userinfo形态assertNoCredentialUserinfo；仅数字池key不豁免字符串秘密 |
| 旧即时面 | **不得因本票增删任何字面**。不能将新面板的计费负词扫施加到旧CATALOG_UI（已有「查询消耗一个 credit」）或既有在途费用注记来迫使无关改写 |

### 8.2 不得新增/不得变的形状

- 公共成功键集维持`{sources,truncated,content?}`，空成功固定`{sources:[],truncated:false}`；不把`attempts/hops/ms/end/searchLog`塞进去。
- 公共失败`details.attempts[]`维持当前基线`{entryId,entryType,entryName,code,reason,pool?,billingNote?}`；pool=`{size,tried,outcomes:[{index,code}]}`；不加内部计时、路径词或改变原code/reason。**不是退回旧文档只有5键的过期基线**。
- 不增第二套公开归因码表、不改ENTRY_CODES/SKIPPED/CHAIN_CODES常量值；聚合只显示映射，不回写历史code，不落盘聚合结果，不加provider/namespace id、不改永久`search-chain`契约值。
- 既有保存ops不能祖先覆写L/E；服务端留底只写L，历史开关只写E、清空只写L；不向FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS的其他成员引入无关set/unset，不因secret闭集把L.hops[].key数字对象悄悄删除。
- 新历史读取仅describe；不引入日志读取、host.call、轮询、历史数据订阅、供应商探测或把全历史附给一次搜索。

### 8.3 回归门与文件零 diff

基线选当前实现源而非旧Oracle历史措辞。至少把以下既有文件与测试helper/fixture纳入**既有钉零diff＋原断言全绿**（命令按仓库Node版本用 `npm run test:glob`；本轮仅写文档，未运行）：

- FB-002/公共形： [search-order.test.js](<../../../test/search-order.test.js>)、[search-terminal.test.js](<../../../test/search-terminal.test.js>)；公共断言 [contract.js](<../../../test/helpers/contract.js>)。实施前再次按FB-002检索全部归属文件，形成最终锁定清单，不能只跑两文件就宣称全族覆盖。
- PX-007：[px-oracle-visibility.test.js](<../../../test/px-oracle-visibility.test.js>)、[px-pool-combo.test.js](<../../../test/px-pool-combo.test.js>)；亦复跑PX相关触发/预算/原码钉。
- POOL-006：[pool-oracle-exhaust.test.js](<../../../test/pool-oracle-exhaust.test.js>)、[pool-oracle-budget.test.js](<../../../test/pool-oracle-budget.test.js>)、[keypool-sol-fixes.test.js](<../../../test/keypool-sol-fixes.test.js>)。
- 装配静默：[logger-wiring-114.test.js](<../../../test/logger-wiring-114.test.js>)；写保护/新族同形：[ft-196-handshake-timeout.test.js](<../../../test/ft-196-handshake-timeout.test.js>)、[config-write-175.test.js](<../../../test/config-write-175.test.js>)、[panel-save-redact-175.test.js](<../../../test/panel-save-redact-175.test.js>)。

判法：相对验收基线对锁定文件做`git diff --exit-code <baseline> -- <locked paths>`，每个退出码必须0；保存前后文件hash相等可补证。若ROLE/helper需新增历史角色，仅允许**经lead批准的纯增角色镜像**，不改既有断言/helper语义，不可用整份helper零diff要求反过来阻止规格指定ROLE增补。新测试不属于旧钉，不得伪报旧钉变更为纯新建。

## 9. 需 lead 裁决（不擅自定案）

| 编号 | 二义/不可观察/冲突证据 | 必须补的裁决与两面判法 |
| --- | --- | --- |
| A1 | SRH-001只钉记录顶层5键；hop「条目名/路径词」、key「第几把/池规模」未给JSON键名；成功标记与end成功值未定；规格短名UPSTREAM_FAILURES与实际`CHAIN_UPSTREAM_FAILURES`等不相同 | 冻结hop键名、成功枚举、end到底存常量value还是短key；先保留语义占位，最终必须Object.keys及deepEqual，不能任选一种当已确认。时间显示时区/格式、耗时零值亦须定 |
| A2 | SRH-001验收两hop像「每条目一次」，SRH-004却`出站数=Σhops`且池位次分布；一个池可多key＋一次改道，SKIPPED/PAC预出站失败没有供应商出站。现attempts只有失败/跳过，成功不在其中 | 定hop粒度：若每实际尝试腿则两hop验收须改且skip不能算请求；若每条目终态则请求标签/公式须改，pool轮次及改道原腿不能从现字段完整计数。明确「出站」是尝试代理建连、调用backend、HTTP请求还是已提交供应商；后两者在多请求适配器下也不同。跳过ms/路径、PAC DIRECT和proxyOnly归类、池absent位次/下层fallback也须列 |
| A3 | DD-2「finally一处覆盖取消」不覆盖入口同步getConfig/query失败及预abort；run内abort/无码程序错也不属end七值 | 明确「每次搜索」含哪些边界，取消/程序错要不要留底；要留则由规格授权终态表示，不留则修SRH-001全称。不得为了日志改变同步throw为异步reject |
| A4 | SRH-002强禁所有代理URL/key/ref；sanitizeLogText只去userinfo/query等，干净URL/key/ref原样。验收1允许endpoint与强禁字面冲突；一般任意查询中无法可靠识别所有未知secret | 在「仅URL形态净化＋披露不能识别任意秘密」与「额外已知值/模式隐私规则」间裁决；两套分别对002-1端点保留/端点零留判定。不得Oracle擅增扫描实现；明确引用匹配边界、无认证普通链接、entryId中敏感串、预存脏历史是否回溯清理 |
| A5 | 「160字符」没有Unicode计量单位 | 定UTF-16/code point/grapheme；补emoji/组合字符等值样本。截断后是否允许半代理项、面板摘要长度/省略号独立于存储也需定 |
| A6 | 「按时间倒序LRU」与传统最近访问语义不同；相同ts和并发完成倒置未定 | 定按起始ts排序＋并列稳定规则，或完成插入序；读取/展开是否刷新淘汰年龄（Oracle建议不把访问等同调用，但不代裁） |
| A7 | SRH-001调用结束落底/重启可读与DD-1每2秒批写/卸载尾冲刷存在耐久窗口；清空/关闭时还有pending批次；base存历史时unset会复活 | 定记录可见截止、每2秒是节流上限还是延迟上限、正常reload与崩溃丢失承诺；定清空线性化点（只清已完成还是也含pending）、关闭对在途调用按起始/结束态取样；清空set[]优于unset需lead确认 |
| A8 | 披露句/空态句未给最终全文，规格要求字串钉；「section末尾」「条目列表之后」在列表后还有新增表单/确认模态；「零新组件/CSS」含义需区分复用和绝对禁新增 | 冻结三披露句及空/关闭句、三tooltip ROLE与定位、历史新区相对添加块/模态位置；视觉通过仍需双主题实机，fake树只能类名级 |
| A9 | SRH-004漏2个ENTRY码及8个条目CONFIG/PAC码；源码允许原码留attempts | 逐码给显示桶，或明示哪些不入失败分布且修「每码恰一桶」全称；映射前不能发明桶/静默丢弃。ENTRY_CONTENT_POLICY与CHAIN_CONTENT_POLICY要分开处理 |
| A10 | SRH-001 hop恰字段无entryType/supplier；仅靠entryId无法在删除条目后按供应商归类（同名跨厂商更不可判） | 在记录中增加稳定type/supplier快照会修改「恰含」契约，必须规格先改；或明确仅用当前配置映射＋孤儿归属政策，并承认历史聚合可能漂移；还需裁决DeepSeek两模式合并口径 |
| A11 | SRH-006逐字节耗时/错误本身有不可测部分；Error.stack含调用点，真实写/过闸不可能绝对零CPU开销；2秒一批失败无法自然为每次调用各记1warn；sanitizeArg原样透过Error且不保证单行 | 受控逻辑耗时/返回投影作为自动化，实机只看不等待写（不是证明纳秒相等）；批失败按批1条还是按查询1条须定归属，兼容「同调用≤1条」；warn只允许安全自产字段不传原Error。异步失败时点/吞unhandledRejection须明定 |
| A12 | SRH-007称所有旧路径「toOps」，实际5个发送面仅部分用toOps；现finalizeOps会递归剥secret字段`key`，历史设计又有hops[].key合法数字对象。保护键仅防unset不能防显式set/全层清理 | lead确认保护覆盖最终ops/raw整体替换/secret清理而不只toOps；若toOps同时供历史区复用，需要显式写域上下文还是专用ops边界由实现选择，Oracle只钉旧区零触碰，新区闭集；不得顺便放宽其他SECRET_FIELD安全闸 |
| A13 | DD-1 volatile编辑推进revision/是否触发reload未有本轮宿主实证；P假设每mutate+1，H没有revision | 按§7.3实测回填V0/V1；若V1停报lead，并在严格无冲突/可见冲突且保草稿两政策中明确选一；每2秒降频不能作为无冲突证明 |

上表均是规格裁决请求，不是「测试装不架就略过」。A9/A10/A2/A4直接影响可实现契约，先裁后冻结自动化断言；原码、不泄密、不改公共形、不改旧配置等已明确不变式先装架。

## 10. 条款→用例数矩阵与执行交接

计数口径：每个完整 `O-SRH-xxx-N` **主编号算1个Oracle用例**；同表参数化子形态/码格另记，不假称为已编写的`test()`数；本轮未建骨架、未执行任何业务测试。D/H是主用例内可能存在的分格，**不与主编号数相加**。

| 条款 | 主编号范围 | Oracle用例数 | 全矩阵/专项 | 预期载体 |
| --- | --- | ---: | --- | --- |
| SRH-001 | O-SRH-001-1…12 | 12 | 七种终态、同步/取消边界、官方/fetch排除、公共形、重启 | 链＋装配；重启H/SKIP |
| SRH-002 | O-SRH-002-1…17 | 17 | 敏感形态12格×q/名×成功/失败；长度/关闭/存储前闸 | 链＋面板＋持久载荷 |
| SRH-003 | O-SRH-003-1…8 | 8 | 199/200/201、清空三取消、默认开、并发/批写 | 链＋面板；崩溃H/SKIP |
| SRH-004 | O-SRH-004-1…18 | 18 | 核心全码11格（9有规范桶/2待裁）＋配置码8格待裁；纯展示 | 聚合＋面板 |
| SRH-005 | O-SRH-005-1…9 | 9 | 600×1秒无轮询、三时刻刷新、ROLE/主题/旧钉 | 面板＋静态审阅；真实生命周期/CSS H/SKIP |
| SRH-006 | O-SRH-006-1…7 | 7 | 取数/闸/写三故障、logger缺席/抛错、静默与不等待 | 链＋真实日志装配 |
| SRH-007 | O-SRH-007-1…29 | 29 | 实枚举23保存格＋6交叉/服务端格；2不存在入口显式SKIP；revision双判 | 面板＋装配；真实revision H/SKIP |
| **合计** | **100个唯一主编号** | **100** | 不以SKIP/裁决占位冒报全绿 | 本文仅交付Oracle |

- **零diff交付范围**：本轮仅本文；既有未提交规格/索引不归Oracle写域。
- **未执行**：任何实现测试、真实宿主volatile/revision探针、GUI视觉/重启验证；以上全部列为实施/验收交接，不伪造实测。
- 实施交付记录需逐条写主编号/参数格的PASS、FAIL、D待裁、SKIP理由与证据路径；全矩阵守卫（码集合、保存路径、ROLE/tooltip注册册）与新源码枚举同步。lead裁决变更须先改规格并在Oracle对应编号留痕，不改期望迁就当前实现。
