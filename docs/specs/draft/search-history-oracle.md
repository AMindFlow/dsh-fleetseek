# 搜索记录 · 测试 Oracle（Issue #218）

> 身份：**独立测试 Oracle**（oracle-218），仅定义「可观察预期＋前置/注入＋动作＋验证方法」，不写实现、不改测试；本文不是已执行测试报告。
> 日期：2026-12-04（Asia/Shanghai）。工作树：`feat/218-search-log`；初读依据提交：`619a8fd0913f2528327ae2da52abe3c3e3a8461d`；终稿复核 `git rev-parse HEAD`：`d9f771f92c637652faf067c67bdcb3350d81963d`（并已重读同工作树后续裁决文本）。
> 主要契约：[search-history.md](<search-history.md>) SRH-001…007、DD-1…5、测试与镜像触点及 [规格规则](<../AGENTS.md>)；已重读 lead 同步后的终裁版（2026-12-04：补全分桶、隐私双层、hop封闭集、取消/启动边界、逐查询即落、volatile必推revision、即时保存冲突同ops自动重放恰一次）。宿主事实引用 lead/scout 实证裁决，Oracle 本轮没有自行运行宿主探针。Oracle 仅写本文，不改其他文件。
> 形态参考：[proxy-escalation-oracle.md](<proxy-escalation-oracle.md>)、[key-pool-oracle.md](<key-pool-oracle.md>)、[fetch-takeover-oracle.md](<fetch-takeover-oracle.md>)。二义项列于 §9，Oracle 不擅自定码、补桶或修改返回形。

## 0. 观察方式、测试台与红/绿纪律

| 代号 | 测试台/断言工具 | 可观察面与边界 |
| --- | --- | --- |
| C | [chain-harness.js](<../../../test/helpers/chain-harness.js>)，`createChainHarness`、`createProviderHarness`、脚本后端、受控 `clock`、`fetchFn.calls` | 查询结果/错误、实际条目/路由顺序、受控耗时、官方/自定义链计数。现有 deps **无留底写端口**，实施者须接到真实装配或提出可注入观察 seam；不能用测试自造记录代替链路基线断言。 |
| H | [fake-host.js](<../../../test/helpers/fake-host.js>)，`createHostShapeFakeHost({inject:mod.inject})`、真实 `apply`、`editor.calls/configuration/settingsPort`、`disposeAll` | `search-chain` 本行 raw/inherited/override 与他行隔离、生产接线、宿主 `logger.records`。替身不模拟补丁文件、volatile 重载/revision，相关格须实机补证。 |
| P | [settings-panel-v02.js](<../../../test/helpers/settings-panel-v02.js>)，`makeSettingsState/withEnv/loadSection/settle/act/fire/one/byRole/allNodes/textOf/opsOf/applyOps` | `fetchStub.describes()/mutates()/credentialSets()/outbound`、渲染树、ops、revision；`openPanel` 是测试本地便捷封装 `loadSection(tag)`＋`settle(view)`，**不是 helper 现有导出**。 |
| S | [redact.js](<../../../test/helpers/redact.js>)，`assertNoSecrets/assertNoCredentialUserinfo/collectStrings/createLogCapture` | 对记录对象、序列化字符串、持久写入载荷、describe 回包、渲染树 props＋文本、日志分别扫描；`assertNoSecrets` 只扫描字符串值，**另扫 JSON 字符串才覆盖对象键名**。 |
| T | [clock.js](<../../../test/helpers/clock.js>)；面板独立 fake timers/注册计数器 | C 的注入时钟不控制浏览器全局 timer。P 的 `settle` 用真实 `setImmediate`，mock 时不得一并冻结它；详见 §5.2。 |
| R | `node:assert/strict`、静态 diff/键集/hash；真实独立测试 profile | `deepEqual`/`equal`/`doesNotMatch`/计数闭集；实际落盘持久性、CSS computed style、真实 React 生命周期只由实机补证。 |

- 依据测试台惯例已通读 [ft-196-handshake-timeout.test.js](<../../../test/ft-196-handshake-timeout.test.js>)（全矩阵/显式 SKIP/DOM 序/volatile 镜像）与 [logger-wiring-114.test.js](<../../../test/logger-wiring-114.test.js>)（宿主日志真实接线/降级/最后校验）。
- 分档：**A**=可纳入测试台自动化；**H/SKIP**=当前 node 测试台不可实证，须给宿主证据；**D**=待 lead 裁决，断言占位不得冒报 PASS；**R**=审阅。A 是建议可达性，**不表示本轮已实现或已通过**。
- 未来新增测试按规格建议分链/面板/聚合三族，注释含 `Refs #218`。加载缺失沿 [impl.js](<../../../test/helpers/impl.js>)：`tryImportSrc`＋`failIfUnimplemented` 记红，**不是 SKIP**。仅不可构造的测试台格可按 #176 显式 SKIP＋原因＋替代证据。
- 统一合成素材：key=`sk-TEST-218-A/B`，引用=`SRH218_KEY_A/B`，代理引用=`SRH218_PROXY_REF`，代理=`http://srh-user:srh-pass@proxy218.invalid:8080/secret-path?token=srh-token#srh-frag`。零真实凭据/付费调用，出站仅 fake-fetch 或本地桩；历史不得额外回流给供应商。
- `L` 表示 `searchLog`，`E` 表示 `searchLogEnabled`（DD-1 已定键名）；`readL()` 是**观察记号而非承诺新 API**：经 `settings/describe` 读取有效 `base ⊕ user` 中的 L。持久写证据须另捕捉 raw 写入载荷，不能仅检查展示结果。每个启用留底的终局恰一次持久写，无2秒批写、无留底timer。
- 已裁封闭集：记录恰`{ts,q,end,ms,hops}`；成功hop恰`{entryId,name,type,code,out,ms,path}`，失败/跳过hop另必有`reason`（既有attempt.reason原样再sanitize）；池hop再多`key:{index,size}`；index与既有池outcomes同源同值，不重定义基数。end恰`OK/OK_EMPTY/CANCELLED`及`Object.values(CHAIN_CODES)`五个实值（例如`CHAIN_UPSTREAM_FAILURES`）；失败/终止码**实值透传、不新造短名**，不把三个展示枚举写回公开码表。key.index从1起，与outcomes[].index/成功候选usedIndex同源，面板N=index原值、零换算。自由文本q/name/reason均先sanitizeLogText，只有q再按Unicode码点截160。成功code='OK'且reason键省略，失败/跳过code和reason与既有attempt同源。hop是条目尝试粒度，out是估算出站数：skip=0、非池单发=1、池失败=tried、池成功=key.index、实际改道再+1；尝试次数=Σhops，出站请求数（估算）=Σout。
- 新 ROLE 为提议：`searchlog-section/title/enabled/disabled/clear/confirm-clear/refresh/empty/row/expand/hop/aggregate` 及三组 `searchlog-{billing,official,limit}-help/disclosure`；行须有稳定定位属性（待定）。实施仅增补 ROLE 不改旧键；新角色与实际控件一一对账。现有 ROLE 并未覆盖所有后增角色，不得假定字符串查找等于已入表。

## 1. SRH-001 查询级留底记录与形状

依据触点：[search.js:192–240](<../../../src/search.js#L192-L240>)、[recordFailure/terminalResult](<../../../src/search.js#L617-L711>)、[entryStartAt](<../../../src/search.js#L304>)、[run().finally](<../../../src/search.js#L984-L987>)。字段封闭集与终态值见§0；不改公共attempts。分桶/隐私/持久化/revision终裁已落实，剩余矛盾仅列§9，不再把已决事项标成待决。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-001-1 | 起钟T0；E1直连NETWORK耗11ms，E2池第2/3把经全局代理成功、总29ms，E3未触达；解析耗0 | 搜索一次、回读describe | 记录恰增1且持久写恰1；`ts=T0,q=合成查询,ms=40,end='OK'`；hops恰2按E1/E2，ms=11/29，path=直连/经全局代理；E1 code=ENTRY_CODES.NETWORK、reason=sanitizeLogText(既有attempt.reason)、out=1；E2 code='OK'、reason键不存在、out=3、key={index:2,size:3}；各hop的entryId/name/type等值且键集符合§0；E3无hop。尝试次数2，出站估算4 | C/H，equal/deepEqual、fetch路由；A |
| O-SRH-001-2 | 三条目各NETWORK失败、关改道；耗5/7/9ms | 搜索捕错 | 恰1记录，`end===err.code===CHAIN_CODES.UPSTREAM_FAILURES`、ms=21、hops长3原序原码、out各1、reason逐字校验通过等值 | C/H；A |
| O-SRH-001-3 | 两条目明确空sources无失败，耗3/4ms | 搜索 | 公共结果恰`{sources:[],truncated:false}`；1记录，end='OK_EMPTY'、ms=7、成功hop code='OK'、reason键不存在。另以全SKIPPED_MIN_BUDGET及预算为0沉默分支各一对照：凡resolve空sources一律OK_EMPTY，不错误报ALL_KEYS_MISSING | C/H；A |
| O-SRH-001-4 | 一失败后一挂起，总预算100ms | 拨钟搜索收敛 | 既有落点若`err.code===CHAIN_CODES.BUDGET_EXHAUSTED`则`end===err.code`、ms=100；迟到结果不新增/改写记录；以terminalResult真实落点为真，不自造预算判定 | C/T/H；A |
| O-SRH-001-5 | 首条CONTENT_POLICY，后条成功陷阱 | 搜索 | `end===err.code===CHAIN_CODES.CONTENT_POLICY`，后条执行0；只1记录，原code/reason逐字校验通过留全 | C/H；A |
| O-SRH-001-6 | 空entries / 全disabled | 各搜索一次 | 各增1且`end===err.code===CHAIN_CODES.NOT_CONFIGURED`、hops=[]、无backend/出站、ms=受控差值 | C/H；A |
| O-SRH-001-7 | 所有keyed凭据absent，env/托管空 | 搜索，与001-3预算下限沉默分支成对 | `end===err.code===CHAIN_CODES.ALL_KEYS_MISSING`（实际常量非按ALL拼字符串）；hop code=SKIPPED_NO_KEY、out=0、reason=sanitizeLogText(原reason)，引用名允许；出站0。#197仅预算下限跳过不得误报此终态 | C/H；A |
| O-SRH-001-8 | 录制相同注入、同钟的留底开/关基线：纯成功、空成功、普通失败、池耗尽、PX 改道、在途 billingNote | 两态各跑，捕获结果或错误投影 | `sources/content/truncated` 逐键值、content 首行逐字符一致；错误 `{name,code,message,details}` deepEqual；attempts 键序列/字段值、pool.outcomes、既有 billingNote 条件存在性不变；不得新增 `ms/hops/searchLog` 等公共字段。Error.stack 不作为逐字基线（见 A11） | C、assertSearchResult/错误投影、deepEqual；A |
| O-SRH-001-9 | provider 官方路由在场且官方开关开；另放实际自定义链留底观察器 | 以 `deepseek-official` 发搜索，再以 account/开关关作对照 | 官方调用数=1，自定义链调用数=0，L 字节/条数不变；对照真实走链并增 1。fetch 接管同样零 L 增长 | createProviderHarness＋H；fetch 用捕获注册 seam（fake-host 的 fetch 注册只是陷阱）；A |
| O-SRH-001-10 | 写两条并冲刷；保留真实补丁持久副本 | 卸载/重新 apply；另独立测试 profile 正常重启宿主后 describe | 两次回读都仍有同两条且字段不变、顺序不变；不得依赖进程 Map。H 只可验证重装接线；**重启持久性格 SKIP**：替身不写补丁文件，须实机补证 | H/R；A＋H/SKIP |
| O-SRH-001-11 | 已abort / 在途abort / getConfig抛 / query非法 / 无码程序错 / TRANSPORT_RELEASED | 各发一次搜索，同步throw也捕获 | 在途AbortError→1记录end='CANCELLED'、后续出站0；未启动预取消/getConfig/装配失败→L零增长且既有warn不劣化；无码程序违约→零记录、原错不变。query非法启动边界、裸TRANSPORT_RELEASED是否属程序违约见A3；无hop原码反向断言由004-18承接，不能伪造CHAIN码 | C/H、logCapture；A+D（A3） |
| O-SRH-001-12 | L 含唯一 `LOCAL_HISTORY_218`，发一个不同的新查询 | 搜索＋只打开/展开/刷新面板 | 除本次查询的既有供应商请求及本机 settings RPC 外，新增外发数=0；所有供应商请求 URL/header/body 不含旧历史 marker，返回结果不含 L；host.call=0。设置同源请求不误算互联网外发 | C fake-fetch、P fetchStub/hostStub、S；A |

## 2. SRH-002 留底隐私校验与截断

[host-log.js:37–57](<../../../src/host-log.js#L37-L57>) 实际只做 URL 形态最后校验；[sanitizeArg](<../../../src/host-log.js#L69-L85>) 不递归清理 Error。以下矩阵每格对q与条目名各注入一次、经真实链成功/失败；另在已有reason自产文本能携URL的路径（改道/缺凭据）对reason同族逐字段作反向断言，reason期望=sanitizeLogText(公共attempt.reason)，成功不造reason。若某任意字符串不能由真实reason生成，**SKIP该链注入子格：源侧不生成此reason文本**，以sanitizeLogText直接单元面补证，不伪装为链覆盖。

共同动作：搜索→捕获校验通过后持久写载荷→describe→展开「全貌」。**修订注（Refs #226 呈现返工 2026-12-04）**：本 Oracle 全文「展开/全貌」动作=**点该行「详情」进入详情视图**（SRH-005 改版：限高列表＋详情两态，原地展开废止）；冻结正字面六条扩为八条（＋「详情」「返回」）；O-SRH-005-2 按下行改版重写。共同断言工具：C/H/P＋S。**双层断言必须隔离**：(a)结构用例以无秘密q/name运行，深比较§0封闭集，并对记录JSON/持久载荷/describe/渲染面assertNoSecrets，证明程序自有credentials/route/池明细不被复制；(b)自由文本用例向q/name注入下表，逐字段equal(sanitizeLogText(input))（q再按码点截断），不能用全对象禁止同一裸串而误报。自由文本裸key/ref/干净URL原样保留是lead已裁能力边界，不是安全漏测。warn仍不得回显任何秘密/查询原文。

### 2.1 敏感形态全例矩阵

| 稳定编号 | 前置/注入形态 | 可观察通过条件（共同动作同上） | 档/裁决 |
| --- | --- | --- | --- |
| O-SRH-002-1 | 带userinfo＋path＋query＋fragment的代理URL | 自由文本精确为`http://proxy218.invalid:8080`，端点允许；userinfo/path/token/fragment零命中。结构对照：路由URL不得作为hop字段值，hop仅path词 | A |
| O-SRH-002-2 | 无userinfo干净代理`http://proxy218.invalid:8080` | q/name原样（允许）；同URL仅在transport配置而未输入自由文本的对照，整份记录零命中 | A |
| O-SRH-002-3 | 无userinfo代理`http://proxy218.invalid:8080/secret-path?token=srh-token#srh-frag` | q/name精确保留`http://proxy218.invalid:8080/secret-path`，仅剥query/hash；结构对照不复制proxy字段/URL | A |
| O-SRH-002-4 | 裸`sk-TEST-218-A`内嵌普通中文句 | q/name原样（不承诺裸秘密识别）；对照仅凭据服务持有该值、q/name干净时，assertNoSecrets全对象通过 | A |
| O-SRH-002-5 | `api_key=sk-TEST-218-A` / `Authorization: Bearer sk-TEST-218-B` | q/name原样；记录不得额外新增api_key/Authorization字段，不新增模式猜测清洗 | A |
| O-SRH-002-6 | 凭据引用`SRH218_KEY_A`（单key） | q/name/reason中引用名合法；reason若既有缺凭据文本含引用则过sanitize后原样，不注册为secret。解析出的凭据值零复制，且无credentialRef新字段 | A |
| O-SRH-002-7 | 代理引用`SRH218_PROXY_REF` | 自由文本引用名合法，不注册为secret；程序globalProxy/route对象不复制，hop只存path词，无代理认证值 | A |
| O-SRH-002-8 | 三槽池，两把可解析，首把401次把成功；q/name无秘密 | JSON零两key明文，ref不作为secret负扫；池hop恰key:{index,size}两个数值（size=3，index沿原槽位），无新ref/mask/尾四位字段；reason仅失败/skip有 | A |
| O-SRH-002-9 | 裸`srh-user:srh-pass@proxy218.invalid` | 最后校验精确`[URL已脱敏]`，无userinfo，assertNoCredentialUserinfo过 | A |
| O-SRH-002-10 | 不可解析`http://[bad`与坏认证URL | 坏token置换`[URL已脱敏]`，无认证残段；正常周边文字保留（方括号token边界按现sanitize实现锁定，不自造URL解析规则） | A |
| O-SRH-002-11 | 大写scheme、非http`socks5://srh-user:srh-pass@proxy218.invalid:1080`、同串多URL | 每URL均校验通过；非http精确`socks5://proxy218.invalid:1080`，口令零命中；不只清首个 | A |
| O-SRH-002-12 | 普通链接`https://docs218.invalid/page?x=srh-token#srh-frag` | q/name精确`https://docs218.invalid/page`；原干净链接原样；与代理判别无关（形态校验不识别URL用途） | A |

### 2.2 长度、关闭与校验通过后持久化

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-002-13 | ASCII/汉字查询长度=159/160/161/1000，纯无秘密 | 各搜索并展开 | 存储 q 分别为原串/原串/原前160/原前160；长度≤160，截断不额外加省略号到存储；展开文本恰存储 q，不出现第161字符 marker | C/H/P，equal；A |
| O-SRH-002-14 | 第159/160边界放emoji、组合音标、ZWJ家庭字符 | 搜索并展开 | q恰`Array.from(sanitizeLogText(input)).slice(0,160).join('')`、`Array.from(q).length<=160`；159个汉字＋emoji＋尾标时保留完整emoji、尾标消失；组合音标/ZWJ按码点非grapheme计，允许在grapheme内部边界截断但不得切代理对 | C/H/P，equal；A |
| O-SRH-002-15 | E=false，预置两条 L | 连续成功/失败两次搜索、再打开面板并确认清空 | 搜索后 L 字节串不变、留底 editor 写计数=0（无空合并写）；显示「记录已关闭」，两旧记录仍可展开；清空仍成功，L=[]且E仍false | C/H/P，fetchStub、字节 equal；A |
| O-SRH-002-16 | 长URL放前160附近，带认证并含超长尾巴 | 搜索 | 持久q恰`Array.from(sanitizeLogText(input)).slice(0,160).join('')`；先sanitize后截断（逆序须能转红）；不得前端二次清理假绿 | C/H/S，equal；A |
| O-SRH-002-17 | 宿主持久写捕获器保存每次载荷，q/name无秘密，并发查询 | 搜索、重载后读取 | 每次终局恰1写、每载荷均过结构层负扫，无「先存明文再覆写净化」；自由文本按各自输入规则扫描。预存脏历史是否回溯修复仍待裁，不擅自清历史 | H/S；A（载荷）＋H/SKIP（真实盘） |

## 3. SRH-003 容量上限、清理与开关

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-003-1 | 生成 ts=T+i、q=`Q_i` 的201次调用，不靠直接拼 L 替代链写入 | 逐次冲刷后回读第199/200/201边界 | 条数=199/200/200；最终 ts/q 序恰 Q201…Q2，Q1 消失，聚合仅基于这200条；展开/读取旧行不改变其淘汰位置 | C/H，deepEqual；A |
| O-SRH-003-2 | 两记录 ts 相同，另造长查询先发后完成/短查询后发先完成 | 写入、裁剪、展开 | 非并发基础按 ts 降序；同 ts 的稳定次序/并发保留规则 **D 占位 A6**。不得把「LRU」默判为点击续命或按完成时刻排序 | C/T/H；D |
| O-SRH-003-3 | L 两条、其他所有合法配置/他插件 marker 快照 | 点击「清空记录」，先不确认；再确认 | 确认前 mutate=0、L不变；确认后恰1 mutate，`ops=[{op:'set',path:['searchLog'],value:[]}]`（若 lead 选 unset，须先证明不会复活 base 历史）；ns=`search-chain`且 expectedRevision 在场；其他键逐字节不变；读回空态 | P fetchStub/opsOf；A+D（A7） |
| O-SRH-003-4 | 清空确认框在场 | 分别点击取消/×/Escape（每格重开） | 每格 mutate=0、L/E及其他配置不变，alertdialog 关闭；角色/aria-modal/危险按钮类沿既有确认族 | P，fire/one/allNodes；A；真实焦点见§5 |
| O-SRH-003-5 | E缺省且L存在；另设user/base布尔覆盖态 | 打开无操作→拨关→拨开 | 缺省 checked=true、只打开零 mutate 且E不实体化；关/开各恰1 mutate、分别只 set E=false/true，不写L或他键；回读态一致。base/user优先序取有效投影，省略默认不等于强制删显式true | P/H；A |
| O-SRH-003-6 | 任意有记录态/空态/关闭态 | 打开并查看上限披露 | 三态均出现「200」及「最近」/「至多」口径；最终规范句 **D 占位 A8**，发布前须字符级 equal，不能永久以关键词冒充逐字锁定 | P textOf/tooltip；A+D |
| O-SRH-003-7 | deferMutate=true；另配置 conflict/save-failed 两回包 | 连点确认清空/开关；释放，或注入保存拒绝 | 在途新增mutate≤1、控件disabled；失败L与其他键不变，可见alert且重试可达，成功状态不能伪报清空；成功读回的describe计数归§5.2 | P fetchStub/deferred；A |
| O-SRH-003-8 | 同tick并发完成3查询，另相隔0/100/1999/2000ms完成4查询 | 逐终局回读、卸载重载 | 每查询恰1持久写/1记录，7查询合计7次写7记录；无2秒timer/批写窗口，串行append不丢并发、不因卸载重复。真实kill后已终局记录耐久 **SKIP**：fakeHost不写补丁/不模拟断电，需独立profile补证 | C/T/H；A＋H/SKIP |

## 4. SRH-004 聚合与全码→分桶矩阵

单一真值为 [constants.js:57–107](<../../../src/constants.js#L57-L107>)。**当前 ENTRY_CODES 实为9码**；终裁补齐全部9码＋2跳过码＋8配置码，不能沿用旧注释的「八类」计数。下面每格单独运行：注入一条单 hop 合成记录（储存 code 原文），聚合＋渲染一次；断言目标桶计数=1、其余桶=0、输入记录 deepEqual 未变。工具=P/聚合可观察纯函数（尚未承诺导出名）、assert.deepEqual。合成记录只用于展示映射，链能产码另由 §1/已有锁定验证。

| 稳定编号 | code（每码一格） | 精确展示桶 / 通过条件 | 档 |
| --- | --- | --- | --- |
| O-SRH-004-1 | ENTRY_TIMEOUT | 超时 | A |
| O-SRH-004-2 | ENTRY_NETWORK | 网络失败 | A |
| O-SRH-004-3 | ENTRY_CREDENTIALS | 凭据或权限失败 | A |
| O-SRH-004-4 | ENTRY_QUOTA | 额度不足 | A |
| O-SRH-004-5 | ENTRY_RATE_LIMITED | 被限流 | A |
| O-SRH-004-6 | ENTRY_CHANNEL_LIMIT | 通道限制 | A |
| O-SRH-004-7 | ENTRY_BAD_RESPONSE | 响应异常 | A |
| O-SRH-004-8 | ENTRY_PROXY | 代理失败（不得混网络失败） | A |
| O-SRH-004-9 | ENTRY_CONTENT_POLICY | 内容策略拒绝（条目码入桶，CHAIN码不入） | A |
| O-SRH-004-10 | SKIPPED_NO_KEY | 跳过（无凭据/预算下限） | A |
| O-SRH-004-11 | SKIPPED_MIN_BUDGET | 跳过（无凭据/预算下限） | A |

全矩阵闭合断言：测试code集合须deepEqual `Object.values(ENTRY_CODES) ∪ {SKIPPED_NO_KEY,SKIPPED_MIN_BUDGET} ∪ Object.values(CONFIG_CODES)`，当前长度=19、重复数=0；Σ桶计数=19、每码恰一桶；配置码8格如下004-18逐格。常量将来新增时，集合深比必须红，不得遗漏新增码。成功code='OK'不在失败域。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-004-12 | `Object.values(CHAIN_CODES)`五实值分别放end、hops空；另OK/OK_EMPTY/CANCELLED | 聚合渲染 | 终态徽标语义正确；失败桶增量全0；用常量引用不手拼CHAIN_KEYS_MISSING；CANCELLED不是新ENTRY失败码 | P/纯函数、deepEqual；A |
| O-SRH-004-13 | 成功有结果/空结果，code='OK'；非池改道成功out=2 | 聚合 | 失败桶0；每成功hop无reason键；相应路径计数正确；尝试1/出站估算2，不凭out新增改道失败桶 | P/纯函数；A |
| O-SRH-004-14 | 下表六型由真实链产生，另同entryId混合合成列表手算 | 搜索→聚合渲染 | 六型out逐格等值；尝试次数=hop数、出站请求数（估算）=out之和；路径按hop终态path计数，不把out当失败次数；key位次分布按存储index计数，非每个key各一hop | C/H/P、独立手算equal；A |
| O-SRH-004-15 | 同type不同entryId、同名不同id、DeepSeek两模式；随后删除/改当前entries | 聚合刷新 | 严格按entryId分组：不同id各一行，即使type相同也不合并；显示记录内name/type；删除当前条目后历史仍在，禁止join当前entries。相同id跨记录改名标题选择仍见A10 | P，deepEqual；A+D |
| O-SRH-004-16 | 冻结输入 L；装配聚合前后抓全部RPC/editor/timer注册计数 | 重复渲染/展开100次 | L字节不变；无聚合持久键、mutate/editor写数=0，无后台timer/订阅；相同输入输出deepEqual；输入无原地sort副作用 | P/H、计数器、Object.freeze；A |
| O-SRH-004-17 | 有/空/关闭态＋全部tooltip | 扫文本/aria/title | **「尝试次数」「出站请求数（估算）」**双标签精确在场，披露明说尝试≠出站、池轮换与改道请求放大出站、供应商计费不可见；禁字§8；完整句待A8，不漏tooltip | P textOf/collectStrings；A+D |
| O-SRH-004-18 | 下表配置码各1条目执行期hop；另无条目上下文CONFIG/TRANSPORT_RELEASED | 聚合＋链反向注入 | 8码逐格原code存储、仅「配置异常」桶=1；无条目上下文CONFIG/TRANSPORT_RELEASED一律无同码hop/无桶增长，已有终局可记录者终态保持完整；未启动/程序违约零记录按001-11，交界A3不得假造end | P/C/H；A+D（A3） |

**O-SRH-004-18配置码矩阵（每码一格，全为「配置异常」）**：

| code | 桶 | code | 桶 |
| --- | --- | --- | --- |
| CONFIG_INVALID | 配置异常 | CONFIG_CREDENTIALS_UNREADABLE | 配置异常 |
| CONFIG_SAVE_FAILED | 配置异常 | PAC_FETCH_FAILED | 配置异常 |
| PAC_EVAL_FAILED | 配置异常 | PAC_ROUTE_FAILED | 配置异常 |
| PAC_ISOLATION_REQUIRED | 配置异常 | CONFIG_ROW_UNAVAILABLE | 配置异常 |

依据[ENTRY_PHASE_CODE_VALUES](<../../../src/search.js#L39-L48>)，8/8规范预期齐备。无桶反向矩阵=TRANSPORT_RELEASED、全局CONFIG_*八码（参数化分别注入），不构成hop；程序错无码亦无hop。fetch的ENTRY_BLOCKED_URL **SKIP：仅fetch链可达，不进搜索留底**。

**O-SRH-004-14 out格型矩阵（条目尝试粒度，真实链＋手算）**：

| 格型/注入 | 期望hop/out | 其他锁定 |
| --- | --- | --- |
| 缺key/预算下限跳过各一 | 每条目1hop，out=0 | reason必有，尝试1/出站0 |
| 非池单发失败 | 1hop，out=1 | 原失败码/reason |
| 池失败，3把均发出 | 1hop，out=3=pool.tried | 不是3个hop；key.size=3 |
| 池成功，第2把命中 | 1hop，out=2=key.index | key={index:2,size:3}、无reason |
| 池＋改道，第2把改道命中 | 1hop，out=3=key.index+1 | path=经全局代理、无reason |
| 非池改道成功 | 1hop，out=2 | 尝试1/出站2 |

混合六型每型各一条（skip取一子格）总尝试6、出站估算11；路径/key/失败桶按输入逐格手算，不复用被测聚合函数算expected。**剩余边界**：池候选存在absent时index可能大于实际提交数，但规格已裁out=成功index，Oracle照公式锁定；其「估算」偏差在§9 A2显式披露，不当成真实请求精确计数。

## 5. SRH-005 呈现、刷新与无轮询锁定

修订注（2026-12-04 人工目视检查中三度驳回，Refs #231，lead 执笔）：本节下列各格中「详情两态/列表态隐藏/返回」语义**改版**为——点「详情」弹出**独立遮罩浮层**（复用 `.sc-confirm-backdrop`＋`.sc-dialog`＋`.sc-confirm-close` 族，零新选择器；浮层内标题冻结「搜索记录详情」），底层列表**不被替换**：

- O-SRH-005-2：负向断言「列表态逐跳明细节点数=0」保留（列表行内仍无展开面）；**「列表态隐藏」正向断言翻转为「列表在场」**。
- O-SRH-005-10：详情数据源不变（逐字段值等值断言照旧）；容器改锁定浮层三关闭路＝×／点遮罩／Esc，面板内点击不关闭（stopPropagation 锁定），关闭后焦点回该行「详情」钮；「返回」钮全树缺席（负向断言）。
- O-SRH-005-11：浮层打开期间零 describe/mutate/timer 继承。
- O-SRH-005-12：三刷新时刻浮层消失（旧「详情容器不在场」改锁定「浮层与遮罩节点不在场」）＋各恰 describe+1。
- O-SRH-005-7：行族三列（时刻/供应商/终态）**撤徽标描边改纯文本**；行整体容器 computed 背景≠transparent＋radius>0＋padding>0；终态色三档值域闭集全矩阵（OK→success／OK_EMPTY、CANCELLED→secondary／其余+未知码→error）；同形家族收缩为「详情/刷新/清空记录」三钮。
- 冻结正字面八条换代：「返回」退役，「搜索记录详情」入册。
- 测试台换代：`scripts/visual-searchlog-231.mjs`（v228 删除勿复活）；新增强制校验见规格 SRH-005 ⑤。

### 5.1 逐用例

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-005-1 | P装配有三条目与两历史 | openPanel，展平allNodes | 新区恰1，标题「搜索记录」；index(section)>全部旧card最后节点/列表末端，新区属于settings.section既有组件，不另注册section；删除新区后旧行角色/标签/顺序与基线相同；每个新控件data-role在ROLE注册且可唯一定位（多行有稳定id） | P、DOM树序/ROLE集合；A+D（位置A8） |
| O-SRH-005-2 | ts固定且无并列，4记录=成功2跳(末OK跳有名，两跳皆OK以别首个末个)/失败0跳/空成功1跳(无OK跳)/空成功2跳(两个异名OK空返回跳——真实链形态：首跳成功空返回后换池内下一个 key 继续重试仍空，failed=0→OK_EMPTY；失败跳与OK_EMPTY互斥，terminalResult failed===0 分界)，含160字符q | open→审列表容器与行 | 流水渲染于限高滚动容器（容器style含max-height断言）；行序ts降序；每行=时间、存储q单行、终态、详情按钮；最终供应商四态各锁定（lead 裁 2026-12-04：列与终态解耦）：成功行=末OK跳条目名、失败行「—」、空成功无OK跳行「—」、空成功携OK跳行=末OK跳条目名；供应商列以精确定位单元格锁定**精确值**（整行 includes 不足以锁定，变异写死须杀死；Refs #226 审阅补强）；行内与聚合卡均无原地逐跳展开面（负向断言：列表态hop明细节点数=0）；空态提示在场 | P one/fire/textOf＋fetchStub；A+D |
| O-SRH-005-10 | 列表有2记录（第1条3跳=成功跳＋失败跳＋跳过跳三型齐备，含池位次与改道请求） | 点第1行「详情」 | 列表态隐藏；详情视图在场=「返回」按钮（左上，先于内容节点）＋时刻/查询全文（=存储q无补齐）/终态/总耗时＋逐跳3行（成功/失败/跳过三型各一）：name、type、code、reason（失败/跳过跳在场，成功跳省略）、ms、路径词、out、池「第 N/M 把」——与存储记录**逐字段值等值**：每型跳的每个字段值各自断言，任一字段注入错值须杀死本用例（Refs #226 审阅补强：漏型或漏字段不算锁定），零换算 | P one/fire/textOf；A |
| O-SRH-005-11 | 详情态开启中 | 审 describe/订阅增量→点「返回」 | 详情打开全程 describe 增量=0、mutate=0、无新 timer（纯局部态锁定）；返回后列表态恢复、行集与返回前一致 | P fetchStub/timers；A |
| O-SRH-005-12 | 详情态开启中 | 手动「刷新」/模拟打开面板/本面板成功保存各一次 | 三刷新时刻均回列表态（详情容器不在场）且各恰 describe+1；无残留双视图并存节点 | P fetchStub；A+D |
| O-SRH-005-3 | L缺省/[]、E开/关四组合 | open→关闭态查看旧记录对照 | 空态提示恰1、无假历史行/NaN计数；E关有旧历史则仍显示旧行且「记录已关闭」在场；空态精确句待A8 | P；A+D |
| O-SRH-005-4 | 完成初次describe后，外部仅改state.user.L（不通知组件） | 手动刷新一次 | describes恰+1，args恰{}、method=settings/describe；新历史可见、无mutate/credentials/host.call；刷新不清条目名称/key/超时未提交草稿 | P fetchStub/opsOf/leaksIn；A |
| O-SRH-005-5 | 有记录面板已沉降、无操作 | 执行§5.2十分钟拨钟 | describes增量=0、记录区无订阅注册、无轮询timer注册；手动刷新阳性对照恰+1 | P/T；A |
| O-SRH-005-6 | 列表两记录；选新控件三披露 | 分别hover/focus开、leave/blur关 | 每组恰一个role=tooltip，`aria-describedby`对应bubble id；无原生title重影；三句口径=计费不可见/官方分支不记/最近至多200，不串台；全走既有helpTip与注册册，不复制第二模板 | P hoverHelpTip/fire＋静态R；A+D（A8） |
| O-SRH-005-7 | 新区默认/展开/空/关闭/确认/在途各态 | 提取所有select/button/badge类，审CSS diff；另实机dark/light各一轮 | select必含`sc-input sc-select-input`；普通按钮`sc-button sc-button-secondary`，主/危险遵既有对应族（危险确认`sc-button-danger sc-delete-confirm`），badge沿`sc-type-badge`/既有同族；零新选择器（例外需lead逐条签核）。computed 色/几何 fake 树不算——视觉验证已升级＝真实例编排＋CDP 截图测试台 `scripts/visual-searchlog-228.mjs`（独立 profile＋宿主 serve web 实例＋双主题四态出图，Refs #228；`.sc-searchlog-list`/`.sc-searchlog-row` 两选择器 lead 签核入白名单）；桌面 app 真实形态的键盘焦点与配色终验仍 **SKIP**（归发布前人工目视检查轮） | P/R＋H/SKIP |
| O-SRH-005-8 | 基线即时面锁定文件/fixture hash与本分支对照 | 审diff并按§8回归 | FB-002/PX-007/POOL-006既有锁定文件零diff且执行全绿；不得通过改快照/删断言放宽首行/attempts契约 | R、node:test；A/R |
| O-SRH-005-9 | 先open，再成功保存历史开关、清空、旧区各一项；另仅展开/hover/改草稿 | 每动作独立抓describes增量 | 打开=1；实际成功mutate后的load(true)=1；每次手动刷新=1；展开/hover/草稿输入=0。失败保存/无op提交是否刷新保留既有行为，不虚设额外轮询；计数以实际调用而非重渲染次数为准 | P fetchStub；A |

### 5.2 「无轮询锁定」可执行判法（对应规格呈现验收3 / 无轮询验收2）

1. 在**非并行** node:test 隔离用例、组件 import/挂载**之前**安装 `t.mock.timers.enable({apis:['setTimeout','setInterval','Date'],now:T0})`（先核对测试Node版本支持）；不要 mock `setImmediate`，`settle`/`flush` 依赖它。同时包一层 timer 注册计数器保留调用 delay/来源栈；不允许只在挂载后装计数器漏掉已建interval。
2. P `withEnv`→`loadSection`→`settle`，断言初次 `describes().length===1`；记录 `d0`。外部追加合成L但不触发UI操作。
3. 执行600轮 `tick(1000)`，**每轮** await `settle(view)`/微任务冲刷，累计虚拟600000ms；不能只一次tick(600000)，否则递归异步timeout可能只跑首轮，给假阴性。每轮断言describe仍=d0；外部新增行尚不可见。
4. 总计describe增量=0；归属记录区的setInterval注册数=0、递归拉取setTimeout注册数=0。现有聚焦/确认键盘临时事件和宿主locale订阅不是历史数据订阅，按来源区分，禁止全局一刀切误报。
5. 点刷新→settle，describe恰=d0+1、新行可见。再成功保存E并读回，describe再+1；再次空闲10分钟仍零增长。阳性动作自证计数器没被卡死。
6. 订阅负证：挂载前对`EventSource`/`WebSocket`/历史相关`subscribe`/全局`addEventListener`注册记账；**客户端无任何`$on('settings/document-updated')`挂点**（字符串双引号/常量拼接同查），实际广播该事件也不触发describe。通道确实存在但本 issue 明确不订阅，不以「宿主没有通道」解释负证。静态检查无历史timer/订阅，弥补有限时间不能证明永不轮询。
7. 当前 fake React 的 `useEffect` 只首跑、**不执行cleanup也不比较依赖**；它能测常见轮询但不足以证明真实卸载无残留。该格 **H/SKIP：测试台能力不足，须真实React/宿主开关面板后再拨钟验证零遗留拉取**。未来测试可在自身隔离装具补生命周期，但本Oracle不改helper。
8. 若Node mock timers版本不兼容，替代为测试局部可控timer队列（timeout到期删除、interval重新入队，队列按due/id排序、每次回调后冲微任务，执行次数上限防零延迟死循环）；相同600步＋describe断言。计数器单用只能证明注册面，不能把「没调用回调」当10分钟静置实证。

## 6. SRH-006 失败不阻断与静默纪律

每格均跑「留底关基线」与「开＋注入故障」同fixture；比较结果或安全错误投影＋受控耗时＋出站顺序。warn计数按「留底失败」事件筛选，不能误把既有条目失败/池轮替warn算新增。

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-006-1 | 仅留底取数端抛带秘密Error；链配置读取正常 | 成功/失败搜索各一次 | 搜索结果/错与基线deepEqual，clock差相同；每次恰1 warn含「留底失败」、无CR/LF单事件，无取数重试；secret和Error原始stack/属性不进日志 | C/H、logCapture/S；A |
| O-SRH-006-2 | 记录文本最后校验注入抛错 | 同上 | 同1；L未出现半净化记录；warn不再次调用同故障形成递归风暴，同次调用至多1 | C/H、logCapture/S；A（seam待协商） |
| O-SRH-006-3 | 持久写同步throw/Promise.reject；Error含代理认证URL、key、引用、换行 | 同上并等待该次写失败处理 | 同1；每查询persist尝试=1，不重试留底写（不要与即时UI的冲突重放混淆）；warn不直接传Error，JSON/text负扫过，单行/每调用≤1 | H、editor.failNext/写stub、S；A |
| O-SRH-006-4 | `logger:false`；分别重放1/2/3 | 搜索并卸载 | 装载/留底异常/搜索/卸载无新增抛出，既有失败搜索仍是原错误；输出与基线同形、无console回退噪声 | H、installConsole；A |
| O-SRH-006-5 | logger.warn自身抛；另缺warn仅info形 | 留底写失败 | 投递不阻链、不递归重试、不改终态；缺级不得借info制造第二事件；有warn能力时恰1warn要求才适用 | H makeFakeLogger/deriveHostLog接线；A |
| O-SRH-006-6 | 留底成功，普通/失败/轮替/改道各基线 | 同注入两态跑 | 除记录副本外，宿主日志既有事件序列/计数逐字段不变，成功留底本身零info/debug/warn；不关闭既有诊断来凑零噪声 | C/H、logCapture；A |
| O-SRH-006-7 | 留底写悬挂（手动deferred，之后reject）；时钟T，搜索3ms | 不释放写，观察搜索是否先settle，再释放 | 搜索在与基线相同受控时点settle、无因await写多等待；延后失败只一warn、无unhandledRejection；真实墙钟逐字相同不可测，判定限界见A11 | C/T/H；A+D |

## 7. SRH-007 双向写域隔离＋全保存路径矩阵

### 7.1 全保存路径（源码实枚举，不只看 toOps）

枚举源：[toOps:649–701](<../../../src/client-entry.js#L649-L701>)、[commitDiscrete:1911–1978](<../../../src/client-entry.js#L1911-L1978>)、[official/timeout:2070–2101](<../../../src/client-entry.js#L2070-L2101>)、[全局代理/PAC:2116–2240](<../../../src/client-entry.js#L2116-L2240>)、[握手:2245–2287](<../../../src/client-entry.js#L2245-L2287>)、[启停/移除/重排:2305–2395](<../../../src/client-entry.js#L2305-L2395>)、[submitEditor:2529–2638](<../../../src/client-entry.js#L2529-L2638>)、[拖放/方向键:3023–3063](<../../../src/client-entry.js#L3023-L3063>)。五个实际mutate发送面=commitDiscrete/commitEscalation/commitPacUnsandboxed/commitHandshake/submitEditor；前三条目builder只把entries子集传toOps，**不能据此省掉对finalizeOps全层清理的断言**。

**每格共同前置**：user.L两条（至少一池key数字对象）、user.E=false；另轮user.E=true；再轮L/E只在base有效层（user缺键）；其余合法配置作sentinel。记录动作前 `before=JSON.stringify({L,E})` 与base/user原始相关子树。**每格共同动作**：P `openPanel→act/fire` 下述保存→settle；抓本次全部 `fetchStub.mutates()` ops→`applyOps`后重读。**每格共同通过条件 G**（此矩阵无冲突基线；冲突恰2次见§7.3）：有效保存恰1mutate；op.path与L/E不存在相等/祖先/后代交叠（含根替换），set value不得暗带整个配置覆盖两键；L/E存在性/值/字节和base层均不变；实际本项目标变更成功，非仅「零ops所以保护通过」；无额外credential读写（只有真实录入新key/代理的格允许对应credentials/set）。工具=P fetchStub/opsOf/applyOps、equal/deepEqual、S；以下均**A 可纳入测试台，0格因实现缺失而SKIP**。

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

实际非保存控件（add/open/cancel/收起/type改变/key增删槽/proxy-clear/retry拨动）只是草稿入口，只有submitEditor落盘；它们不遗漏，归007-1/2子态或007-28。**不存在** fetch编辑器保存/全局proxyEscalation开关写路：[FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS](<../../../src/client-entry.js#L111-L117>) 是保留键集合，不代表有控件。两格显式 **SKIP：前者此源码没有fetch UI保存，后者总开关已退役，仅隐藏兼容读面**；不得伪造ROLE.escalationToggle让矩阵假绿。将来新增保存路径必须同步本表（#176）。

### 7.2 纯函数、服务端与并发锁定

| 稳定编号 | 前置/注入 | 动作 | 可观察通过条件 | 工具/档 |
| --- | --- | --- | --- | --- |
| O-SRH-007-24 | current含L/E，next省略；再next带伪改L/E、nested key数字对象 | `Component.contract.toOps(next,current)`，再回放全保存路径 | 既有路径一律不产生L/E set/unset，不仅「防unset」；L内合法`key`数字对象不得被secret闭集递归删掉。纯toOps是否必须忽略显式next触碰取A12，至少实际旧UI请求必须G通过 | P contract、applyOps；A+D |
| O-SRH-007-25 | 所有已存在顶层键/未知合法sentinel、其他宿主行、继承层快照 | 实际apply→自定义链搜索→冲刷 | editor写目标仅本`search-chain` Entry（不是fiber）；除L外所有原键逐字节不变（**包括E**）；base/他行未改；不会把normalizeConfig输出整体替换raw而清未知键；记录写的revision按§7.3判 | H editor/configuration、deepEqual；A＋H/SKIP |
| O-SRH-007-26 | 名称/key/timeout草稿于r，后台写L推进revision；双面板并发 | 保存旧项，按§7.3六分格注入 | 即时路首冲突同ops重放恰一次、成功无错误、再撞不第三次；草稿缓存路径不自动重放；L不丢不重，不能关闭记录避冲突。五个发送面全跑，不仅commitDiscrete | P可编程fetchStub＋H；A |
| O-SRH-007-27 | L/E/其他配置快照；另有在途未终局查询 | 历史区清空/拨开关，与终局交错 | 无冲突时清空仅L/拨开关仅E、各1mutate；冲突计数按§7.3；其他键不变。无pending批次；在途终局与清空/关闭线性化点仍A7，不冒报旧历史复活为过 | P/H、ops闭集；A+D |
| O-SRH-007-28 | L/E存在、无变化或非法输入 | 旧路径同值提交、timeout非法、取消删除/编辑、只改草稿、不合法握手值 | mutate=0；L/E及其他存储不变；非法态按既有错误面呈现；这格不计作001–023有效保存的替身 | P fetchStub；A |
| O-SRH-007-29 | raw含L/E及未知sentinel；正常配置 | 调normalizeConfig/配置写入校验镜像，扫描Config schema，再搜索/describe | 规范化不含L/E（DD-3）、raw保留；`Config.dict.searchLog.meta.volatile===true`且searchLogEnabled同为true、两节点存在；不声明schema不能拿fake fetch手造投影冒充通过；describe真实可读，volatile写不重挂。宿主投影/重挂证据沿DD-1实证，实施接线再核 | C/H/P、schema结构；A＋H/SKIP（真实接线） |

### 7.3 DD-1 已裁事实与即时冲突自动重放（V0作废，仅V1）

lead/scout宿主实证终裁：L/E必须schema声明`.volatile()`，未声明字段describe不可见；volatile写原地更新不重挂，但**每次重写patch、推进revision、广播document-updated**；旧expectedRevision硬拒绝、无LWW。Oracle不再保留「若不推revision」分支；不是待定假设。证据归档引用由lead在交付记录填入（Oracle本轮未跑宿主探针）。

**O-SRH-007-26扩展矩阵**（不另增主编号；五个实际发送面各运行全部格，历史区新增发送面亦适用）：

| 分格 | 注入/动作 | 可观察通过条件 |
| --- | --- | --- |
| V1-a 首撞成功 | 首mutate expected=7，桩回`settings/conflict`携expected=7/actual=9，第二次成功；同时后台追加L | mutate恰2；第二次expectedRevision=9、ops与第一次逐字节同值/顺序；ns仍search-chain；零错误呈现（包含瞬时alert的setModel轨迹），savedNotice沿该路既有政策（开关本来无notice则仍无）；L/E保留，凭据set不重复，第二次成功后只正常load(true)一次 |
| V1-b 再撞硬止 | 第一次7→9冲突，第二次9→10再冲突；桩备好第三次若来仍拒 | mutate恰2，不发第三次；既有错误槽alert在场，busy解除，编辑器名称/key/timeout草稿保留；无伪成功，L/E不变 |
| V1-c 重放遇其他拒绝 | 第一次冲突，第二次save-failed/网络抛出各态 | 两次且终止，既有错误面在场；无第三次、无重复credentials/set |
| V1-d 首次非冲突拒绝 | 首次save-failed/网络抛出/校验拒绝 | mutate分别1/1/0，不重放；错误/草稿语义沿既有政策 |
| V1-e 无冲突正常保存 | 一次成功 | 恰1mutate、一次成功读回；不预读/不循环describe以绕过乐观锁，不省expectedRevision |
| V1-f 草稿缓存反向断言 | draftCacheApply版本变化，重挂/显式刷新但不点击保存 | 不自动mutate；「不静默丢弃、不自动重放」文案/行为与既有政策同；旧草稿测试零diff全绿。即时重放不得扩大到跨提交草稿缓存 |

测试台细节：现fetchStub的`mutateMode='conflict'`只回`CONFIG_CONFLICT`且没有actual，不能直接声称覆盖宿主`settings/conflict`；未来新测试在本地包裹fetch替身，按第N次回真实冲突线格式并同步state.revision，或经批准纯增可编程能力；禁止改旧helper语义迁就实现。必须捕获宿主真实wire封套（`settings/conflict`与底层`SETTINGS_CONFLICT`对应层）作为fixture再锁定，不靠message正则猜冲突。

**重要剩余风险A13**：同一ops中entries数组下标/整行替换并非天然在外部编辑下安全；本条已裁要求「同ops一次重放」，Oracle照锁定，同时另加并发外部重排/删除反例上报lead（不擅自改为重算ops）。自然粒度每查询恰1持久写、零计时窗口；正常重启与崩溃耐久依旧需要真实profile证据，不能拿内存替身代替。

## 8. 负字面、形状与既有锁定零 diff

### 8.1 不得出现的字面清单（有明确作用域）

| 面 | 禁字面/判据 |
| --- | --- |
| 新历史面板（含tooltip/aria/title/展开/空态） | **`额度消耗`、`已消耗额度`**任何位置零命中；不得把计数标签写成`额度`或`消耗`（独立标签精确匹配，不是全文子串禁）；`额度不足`是规范失败桶，**必须允许**；禁止新增暗示`实际费用`、`已扣费`、`真实额度`等确定计费事实的标签（此三项为诚实口径的评审负例，精确最终措辞由lead确认） |
| 「全貌」附近 | `还原原始查询`、`查看未截断原文`、`完整原始查询`等暗示可恢复截断内容的句子不得作为新承诺；是否出现同义夸大由R审阅，字面扫不等于语义证明 |
| 结构层记录/持久载荷/describe/渲染（q/name不含主动输入秘密的fixture） | 程序自有凭据值`sk-TEST-218-A/B`、代理认证`srh-user/srh-pass`与带认证URL本体零命中；assertNoSecrets全对象＋JSON、assertNoCredentialUserinfo。引用名`SRH218_KEY_A/B/SRH218_PROXY_REF`及脱敏端点**不是禁字**。自由文本q/name主动输入裸key允许原样，不套全对象同值负扫；带query/hash URL按sanitize精确比，干净path允许保留。reason源侧不注入凭据值，逐字段校验通过 |
| 失败warn | 无凭据值/认证URL本体/换行/原查询回显；不直接传原Error。不得借自由文本允许留存扩大到宿主日志泄漏 |
| 旧即时面 | **不得因本 issue 增删任何字面**。不能将新面板的计费负词扫施加到旧CATALOG_UI（已有「查询消耗一个 credit」）或既有在途费用注记来迫使无关改写 |

### 8.2 不得新增/不得变的形状

- 公共成功键集维持`{sources,truncated,content?}`，空成功固定`{sources:[],truncated:false}`；不把`attempts/hops/ms/end/searchLog`塞进去。
- 公共失败`details.attempts[]`维持当前基线`{entryId,entryType,entryName,code,reason,pool?,billingNote?}`；pool=`{size,tried,outcomes:[{index,code}]}`；不加内部计时、path/out或改变原code/reason；out只属于留底专用hop，不扩展公开attempts。**不是退回旧文档只有5键的过期基线**。
- 不增第二套公开归因码表、不改ENTRY_CODES/SKIPPED/CHAIN_CODES常量值；聚合只显示映射，不回写历史code，不落盘聚合结果，不加provider/namespace id、不改永久`search-chain`契约值。
- 既有保存ops不能祖先覆写L/E；服务端留底只写L，历史开关只写E、清空只写L；不向FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS的其他成员引入无关set/unset，不因secret闭集把L.hops[].key数字对象悄悄删除。
- 新历史读取仅describe；不引入日志读取、host.call、轮询、历史数据订阅、供应商探测或把全历史附给一次搜索。

### 8.3 回归门与文件零 diff

基线选当前实现源而非旧Oracle历史措辞。至少把以下既有文件与测试helper/fixture纳入**既有锁定零diff＋原断言全绿**（命令按仓库Node版本用 `npm run test:glob`；本轮仅写文档，未运行）：

- FB-002/公共形： [search-order.test.js](<../../../test/search-order.test.js>)、[search-terminal.test.js](<../../../test/search-terminal.test.js>)；公共断言 [contract.js](<../../../test/helpers/contract.js>)。实施前再次按FB-002检索全部归属文件，形成最终锁定清单，不能只跑两文件就宣称全族覆盖。
- PX-007：[px-oracle-visibility.test.js](<../../../test/px-oracle-visibility.test.js>)、[px-pool-combo.test.js](<../../../test/px-pool-combo.test.js>)；亦复跑PX相关触发/预算/原码锁定。
- POOL-006：[pool-oracle-exhaust.test.js](<../../../test/pool-oracle-exhaust.test.js>)、[pool-oracle-budget.test.js](<../../../test/pool-oracle-budget.test.js>)、[keypool-sol-fixes.test.js](<../../../test/keypool-sol-fixes.test.js>)。
- 草稿反向锁定：[settings-panel-v02.test.js:1294–1385](<../../../test/settings-panel-v02.test.js#L1294-L1385>)、[keypool-sol-fixes.test.js:186–225](<../../../test/keypool-sol-fixes.test.js#L186-L225>)：版本变化仅提示/保草稿、不自动mutate；即时冲突重放不得修改这些既有断言。
- 装配静默：[logger-wiring-114.test.js](<../../../test/logger-wiring-114.test.js>)；写保护/新族同形：[ft-196-handshake-timeout.test.js](<../../../test/ft-196-handshake-timeout.test.js>)、[config-write-175.test.js](<../../../test/config-write-175.test.js>)、[panel-save-redact-175.test.js](<../../../test/panel-save-redact-175.test.js>)。

判法：相对验收基线对锁定文件做`git diff --exit-code <baseline> -- <locked paths>`，每个退出码必须0；保存前后文件hash相等可补证。若ROLE/helper需新增历史角色，仅允许**经lead批准的纯增角色镜像**，不改既有断言/helper语义，不可用整份helper零diff要求反过来阻止规格指定ROLE增补。新测试不属于旧锁定，不得伪报旧锁定变更为纯新建。

## 9. 需 lead 裁决（不擅自定案）

| 编号 | 二义/不可观察/冲突证据 | 必须补的裁决与两面判法 |
| --- | --- | --- |
| A1 | **已裁**：hop补out；reason失败/跳过必有且sanitize(既有reason)，成功键省略；code成功'OK'；end三展示枚举＋CHAIN_CODES五实值，key.index=1起零换算 | 已改§0/1/2/4。剩余在途取消hop如何收口（既无失败attempt亦非成功）、跳过零耗时/路径词及时间显示格式需说明；不擅自给成功写空reason |
| A2 | **已裁粒度**：hop=条目尝试；尝试次数=Σhops、出站请求数（估算）=Σout；skip0/单发1/池败tried/池成index/改道+1 | 004-14六型全锁定。**剩余估算边界**：池前槽absent时index不等实际提交数；transport.open/PAC拒绝/凭据读取失败没有出站而不属SKIPPED，out是否仍单发1；legacy proxyOnly 首个出站请求即全局代理不应误+1。按既定公式可测，但须披露/裁清何为「改道事实」，不伪称精确物理请求数 |
| A3 | **已裁**：链启动后取消记CANCELLED；未启动getConfig/装配/预取消零记录；程序违约裸错零记录 | **剩余边界**：当前getConfig与预abort代码事实上已在search闭包内，须以可观察启动点为准而非词面「进入闭包」；保留同步throw/reject形。裸CONFIG/TRANSPORT_RELEASED「终态完整记录」与程序违约零记录相交处须定分类，004-18反向断言不擅自添加end |
| A4 | **已裁双层并收窄**：结构无凭据值/带认证URL本体；引用名和脱敏端点合法；q/name（最后补reason）只做 URL 形态校验，裸串不识别 | 不再禁ref名、不误报用户自有查询裸key；程序自有凭据值须负扫。剩余entryId任意用户字符串、预存脏历史是否回溯清理、reason含裸秘密时源侧纪律边界须说明 |
| A5 | **已裁**：160为Unicode码点，Array.from→slice→join；sanitize在先 | 002-14已改正向与反向断言；面板摘要长度/时间格式不属存储160约束，最终文案/UI可观察形式待协调 |
| A6 | **仍待裁**：时间倒序LRU、同ts和并发完成倒置规则未定 | 定并列稳定顺序/按起始ts还是完成插入；读取/展开是否影响淘汰（不得以传统LRU自行解释） |
| A7 | **已裁**：撤销2秒合并，逐终局恰一次持久写、无timer、即落；没有pending批次 | **剩余**：清空与在途搜索终局交错的线性化点、开关按查询起始/终局取样、持久写悬挂时搜索要即返回还是等待耐久；继承L清空必须防unset复活 |
| A8 | **仍待协调**：披露/空态完整文案未给，规格要求逐字锁定；section末尾相对添加块/模态位置未定 | 冻结三披露与空态/ROLE、位置；双主题实机补证。中文成功/空/取消徽标lead允许Oracle语义锁定，不扩大为硬编码整句 |
| A9 | **已裁**：19码全桶，代理失败/内容策略拒绝/配置异常补齐；CHAIN只徽标 | 004全码集与总和=19；TRANSPORT_RELEASED/无条目CONFIG无hop反向断言，终态是否留底与A3分类边界仍须统一 |
| A10 | **已裁**：hop带type，聚合键entryId、显示记录name，不join现配置 | **剩余**：同entryId历史改名多name时标题取最新还是按行；「每供应商一行」已按显式entryId规则收窄，同type不同entryId必须两行，不擅合并DeepSeek两模式 |
| A11 | **仍待裁/限界**：逐字节耗时与Error.stack不能按真实纳秒验证；sanitizeArg透过Error不保证单行 | 自动化比较受控时钟差与错误安全投影；日志只取自产安全字段、不传原Error；每查询写失败1warn已消除批次归属问题，但写悬挂/拒绝的settle时点仍与即落耐久A7有关 |
| A12 | **已明确Oracle覆盖**：最终ops/raw整体替换/secret清理都属写域，不能只防toOps unset；L.hops[].key是合法数字对象 | 禁止finalizeOps清掉L.key；仅保护历史承载子树，不顺手放宽其他SECRET_FIELD 安全校验。纯toOps显式next写历史是否专供新区使用仍属实现API协调，实际旧UI零触碰是硬性锁定 |
| A13 | **已裁宿主事实**：volatile必推revision/重写patch/广播；即时保存收到settings/conflict同ops自动重放一次，草稿缓存不自动重放 | V0删除，§7.3 V1全格执行。**新风险**：数组下标ops遇外部重排/删除，latestRevision并不保证同ops语义安全；actual若已落后又会再撞，两次后既有错误符合已裁。须lead决定是否限制自动重放冲突来源/额外保护，Oracle不擅自改协议 |

上表区分「已裁记录」与「剩余风险」，不是把已决事项重新挂起。分桶/隐私双层/字段/Unicode/聚合entryId/逐查询写/revision及一次重放已按终裁冻结；仅A1/A2/A3/A6/A7/A8/A10/A11/A13所述边界仍需协调或补证，不以SKIP掩盖规格矛盾。

### 9.1 显式 SKIP 清单（#176，对应格留痕）

| 格/关联编号 | SKIP原因 | 必需替代/补证 |
| --- | --- | --- |
| 真实重启/磁盘副本（001-10、002-17） | fake-host不写真实patch文件，重新new对象不能证明磁盘耐久 | 独立profile写两条→正常重启→describe逐字段同值；捕捉持久副本校验通过后的内容 |
| kill/断电耐久（003-8） | node替身不模拟宿主写盘/进程崩溃 | 仅已完成终局后的kill探针；不能用正常dispose尾冲刷等价替代 |
| 真实React卸载后零拉取（005-5、§5.2-7） | fake hook不比较effect依赖/不执行cleanup | 真React/宿主反复开关面板、观察10分钟；自动化仍须600步无轮询和静态零订阅锁定 |
| computed CSS/焦点/主题（005-7） | fake树不计算CSS、不挂真实DOM | 明暗主题/默认展开空关闭在途态截图与键盘焦点；类名与DOM顺序自动化不跳 |
| 宿主volatile真实接线（007-25/29） | H无patch/revision/broadcast实现，P revision是模拟 | DD-1已裁实证归档＋实际apply/describe回读；schema两键volatile结构锁定不跳 |
| fetch ENTRY_BLOCKED_URL（004-18） | 非搜索链可达，本规格排除fetch | 反向fetch调用L零增长；不将其加入搜索ENTRY_CODES |
| fetch UI保存入口（007保存表后） | 现client源码没有该保存路径 | 静态枚举证明入口不存在；将来增加必须补全矩阵 |
| 已退役proxyEscalation总开关保存入口（同上） | 只有兼容读面，没有现行控件写路 | 不用旧ROLE造不存在入口；commitEscalation地址保存仍全测 |
| 任意reason字符串真实链注入（§2） | 部分字符串根本不由现有自产reason生成 | 能生成的缺凭据/改道reason全链锁定；其余仅sanitize直接单元面，显式注明非链覆盖 |

上述SKIP不是本轮测试执行状态；本轮只写Oracle。未实现、尚未加seam、规格未决均不得拿SKIP冒充通过。D格单列§9，与不可达测试台格区别管理。

## 10. 条款→用例数矩阵与执行交接

计数口径：每个完整 `O-SRH-xxx-N` **主编号算1个Oracle用例**；同表参数化子形态/码格另记，不假称为已编写的`test()`数；本轮未建骨架、未执行任何业务测试。D/H是主用例内可能存在的分格，**不与主编号数相加**。

| 条款 | 主编号范围 | Oracle用例数 | 全矩阵/专项 | 预期载体 |
| --- | --- | ---: | --- | --- |
| SRH-001 | O-SRH-001-1…12 | 12 | 八种终态、同步/取消边界、官方/fetch排除、公共形、重启 | 链＋装配；重启H/SKIP |
| SRH-002 | O-SRH-002-1…17 | 17 | 敏感形态12格×q/名×成功/失败；长度/关闭/存储前校验 | 链＋面板＋持久载荷 |
| SRH-003 | O-SRH-003-1…8 | 8 | 199/200/201、清空三取消、默认开、并发逐查询即落 | 链＋面板；崩溃H/SKIP |
| SRH-004 | O-SRH-004-1…18 | 18 | 全码19格全部定桶；out六型＋无桶反向矩阵；纯展示 | 聚合＋面板 |
| SRH-005 | O-SRH-005-1…12 | 12 | 600×1秒无轮询、三时刻刷新、ROLE/主题/旧锁定；限高容器＋详情两态/纯局部态（Refs #226） | 面板＋静态审阅；真实生命周期/CSS H/SKIP |
| SRH-006 | O-SRH-006-1…7 | 7 | 取数/校验/写三环节故障、logger缺席/抛错、静默与不等待 | 链＋真实日志装配 |
| SRH-007 | O-SRH-007-1…29 | 29 | 实枚举23保存格＋6交叉/服务端格；2不存在入口显式SKIP；五发送面×即时冲突一次重放正向与反向断言，草稿域不重放 | 面板＋装配；宿主接线H/SKIP |
| **合计** | **103个唯一主编号** | **103** | 不以SKIP/裁决占位冒报全绿 | 本文仅交付Oracle（SRH-005 9→12，Refs #226） |

- **零diff交付范围**：本轮仅本文；既有未提交规格/索引不归Oracle写域。
- **未执行**：任何实现测试、真实宿主volatile/revision探针、GUI视觉/重启验证；以上全部列为实施/验收交接，不伪造实测。
- 实施交付记录需逐条写主编号/参数格的PASS、FAIL、D待裁、SKIP理由与证据路径；全矩阵守卫（码集合、保存路径、ROLE/tooltip注册册）与新源码枚举同步。lead裁决变更须先改规格并在Oracle对应编号留痕，不改期望迁就当前实现。
