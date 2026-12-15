# 配置写闸对齐读闸

本规格定义设置面板在浏览器侧（`src/client-entry.js`）构造 `settings/mutate` 补丁前的配置写入校验预检（旧称「写闸预检」，题头与条款名沿用旧称）、空值形态矩阵、写路径明文密钥清理及配置写入校验被拒时的错误语义，确保通过设置面板保存成功的配置必然可通过启动与搜索期的配置读取校验（旧称「读闸」；[CFG-004](config-network.md#cfg-004-配置快照与连接释放)）。

## CFG-W-001 写闸预检等价性

- **要求** 设置面板在构造 `settings/mutate` 操作集合之前及离散落盘提交之前，必须以等价于服务端配置读取校验 `normalizeConfig`（`src/config.js`）的纯函数规则校验合并后的目标配置（含 `entries` 条目逐项类型与字段、`entries[].id` 去空白后唯一性、`useOfficialDeepSeekSearch` 与 `timeoutMs`、以及条目 `proxy` 三形态）。凡配置读取校验必拒的形态（如重复 `id`、非法类型、非法 `proxy`、非正整数 `timeoutMs`、越界 `null` 等），配置写入校验必须先拒绝，不得放行至 `settings/mutate`；配置写入校验亦不得额外收紧配置读取校验本就允许的合法形态（除面板编辑器既有的可见名称门与 `credentialRef` POSIX 语法输入校验外，纯配置写入校验侧的归一化判定必须与配置读取校验双向一致）。配置写入校验拒绝时的错误文案必须包含可定位到具体条目或字段的位置（如 `entries[0].name`、`entries 中 id 重复：<id>`）及可操作原因。
- **来源** [GitHub Issue #45](https://github.com/AMindFlow/dsh-fleetseek/issues/45)、[CFG-004](config-network.md#cfg-004-配置快照与连接释放)。
- **验收**
  1. 对同一组恶意与边角配置样本（涵盖重复 `id`、去空白后碰撞的重复 `id`、各字段 `null` 形态、非法 `credentialRef`、非法 `proxy`、非正整数或超安全整数上界 `timeoutMs`、非布尔 `useOfficialDeepSeekSearch`）同时调用 `Component.contract.validate` 与 `src/config.js` 的 `normalizeConfig`，断言两者通过/拒绝结果双向全等；同时断言 `Component.contract.toOps` 对非法目标形态直接抛出 `CONFIG_INVALID`。
  2. 在面板真实交互路径（编辑器保存、官方开关切换、超时提交、启用开关切换、条目重排、移除后仍有其他损坏条目）中注入含重复 `id` 或非法字段的投影或目标状态，验证均被配置写入校验拦截且错误文本包含条目定位与原因。

## CFG-W-002 null 形态矩阵

- **要求** 配置写入校验的纯函数归一化（`Component.contract.validate` 与 `Component.contract.toOps` 预检）对配置各字段出现 `null` 时的判定必须与配置读取校验 `normalizeConfig` 逐字段一致：
  - 顶层 `raw === null`：视同空对象 `{}` 接受；
  - `entries === null`：拒绝（`entries 必须是数组`）；
  - `entries[i] === null`：拒绝（`entries[i] 必须是对象`）；
  - `entries[i].id === null`：拒绝（`entries[i].id 必须是非空字符串`）；
  - `entries[i].type === null`：拒绝（`entries[i].type 不是已知工具类型`）；
  - `entries[i].name === null`：拒绝（`entries[i].name 必须是字符串`）；
  - `entries[i].enabled === null`：拒绝（`entries[i].enabled 必须是布尔值`）；
  - `entries[i].credentialRef === null`：接受（与 `undefined`、`""` 同义，归一化输出中省略该键）；
  - `entries[i].proxy === null`：接受（与 `undefined`、空白串同义，归一化为直连并省略该键）；`entries[i].proxy = { pac: null }` 拒绝（`entries[i].proxy 形态非法`）；
  - `useOfficialDeepSeekSearch === null`：拒绝（`useOfficialDeepSeekSearch 必须是布尔值`）；
  - `timeoutMs === null`：拒绝（`timeoutMs 必须是正整数毫秒`）。
- **来源** [GitHub Issue #45](https://github.com/AMindFlow/dsh-fleetseek/issues/45)、[CFG-001](config-network.md#cfg-001-每条工具的代理与直连)、[CFG-004](config-network.md#cfg-004-配置快照与连接释放)。
- **验收** 逐项构造上述矩阵中的每个 `null` 形态，分别输入 `Component.contract.validate` 与 `src/config.js` `normalizeConfig`，验证允许与拒绝结论逐项双向一致；并在设置面板保存路径上验证配置读取校验必拒的 `null` 形态均被配置写入校验在 `settings/mutate` 前拦下。

## CFG-W-003 写路径明文 key 清零

- **要求** 当宿主 `settings/describe` 返回的 `user` 层条目上残留任意命中 `SECRET_FIELD`（大小写不敏感匹配 `apikey`、`api_key`、`key`、`secret`、`token`、`password`、`auth`、`authorization`）的明文字段时，无论用户通过设置面板的哪条保存路径完成保存（编辑条目、新建条目、切换启用开关、调整顺序、移除其他条目、切换 DeepSeek 官方开关、修改超时），发出的 `settings/mutate` 操作集合在应用到持久化 `user` 层后，磁盘条目上不得再存在任何 `SECRET_FIELD` 命中字段，且所有请求体不得携带秘密明文值或以 `SECRET_FIELD` 作为对象键名的值载荷。
- **来源** [GitHub Issue #45](https://github.com/AMindFlow/dsh-fleetseek/issues/45)、[CFG-003](config-network.md#cfg-003-凭据隔离和脱敏)。
- **验收** 构造 `user` 层条目含 `apiKey`（及其他 `SECRET_FIELD` 变体）明文字段的 `settings/describe` 回包，分别走面板编辑保存（含未触碰该条目而保存其他条目、打开该条目直接点保存、重排、启用切换、官方开关/超时保存等路径），断言发出的 `settings/mutate` 请求体不含原明文值与秘密键名载荷，且将 `ops` 经权威 reducer 应用到 `user` 层后，全部条目上不再存在 `SECRET_FIELD` 命中字段。
- 修订注（草案，裁决日期 2026-12-08，用户直令 Refs [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)）：**新增写前拒格（fetch 能力门）**——① `entries[i].useForFetch === true` 且该条目供应商（`supplierOfToolType` 口径）∉ `FETCH_CAPABLE_SUPPLIERS`（`["tavily","firecrawl"]` 单源常量，与渲染门同判据）→ 配置写入校验在构造 `settings/mutate` 前拒绝，文案含条目定位与可操作原因（「该供应商不支持 fetch」义）；② 免 key 供应商条目（现目录仅 Bing RSS）置 `useForFetch: true` **恒拒**——免 key 提取条目形态被 [FT-009](fetch-takeover.md#ft-009-首期提取商范围与接口预留) 封闭枚举与配置写入校验双重禁止（原 ④ 格「免 key fetch 条目写前拒」延续，自 0.4.0 起落在统一条目字段上）。两格必须与配置读取校验 `normalizeConfig` 双向全等（CFG-W-001 等价性不变）；`useForFetch` 字段族违规走 #87 fetch 字段族分叉规则（新契约字段族＝配置写入校验预检抛错＝保存失败语义，`fieldFamily` 标记取值 `"useForFetch"`，面板按保存失败呈现；legacy 形态维持 `{ok:false}` 语义），零出站零凭据写（CFG-W-004 不变）。验收：读写双向校验全等矩阵（合法格 tavily/firecrawl×true、关态缺省/省略/false、无能力×true、免 key×true、非布尔脏值）逐格双向断言——[fetch-v040-oracle.md](fetch-v040-oracle.md) A1/A4 承接，回归锁定测试按 #176 全矩阵纪律。

## CFG-W-004 错误语义与零出站

- **要求** 当配置写入校验在任意保存路径拒绝请求时，设置面板必须向用户呈现可读、可操作的错误提示（沿用 `SET-004` / `SET-007` 既有的 `data-role="save-error"` 与 `role="alert"` 错误锚点：编辑器内提交优先呈现于编辑器动作行上方，离散动作呈现于节级顶部错误槽，并与成功提示互斥），保留用户未提交草稿与编辑器状态；同时必须做到零 `settings/mutate`、零 `credentials/set` 与零供应商/外部网络出站请求。
- **来源** [GitHub Issue #45](https://github.com/AMindFlow/dsh-fleetseek/issues/45)、[SET-004](settings-ui.md#set-004-保存与凭据状态)。
- **验收** 在面板触发配置写入校验拒绝（包括存在待写新 key 时因配置校验失败被配置写入校验拦截，以及离散开关/重排/超时保存命中既有损坏条目或重复 `id`），检查渲染树存在 `data-role="save-error"` 且 `role="alert"` 的可读错误文本、无 `data-role="save-status"` 成功提示、草稿输入保留；同时核对 `fetchStub.mutates()`、`fetchStub.credentialSets()` 与 `fetchStub.outbound` 计数均为零。

## 设计决定

- **CFG-W-001 / CFG-W-002（浏览器端内联等价规则）**：`src/client-entry.js` 运行于 DSH 浏览器沙箱，零外部 `import`、零 Node 依赖，因此不得直接 `import src/config.js`。配置写入校验在 `src/client-entry.js` 的 `Component.contract` 中内联维护与 `src/config.js` `normalizeConfig` 完全同构的纯函数归一化实现，并由测试套件中的读写双向校验等价断言（旧称引用「两闸等价钉」）锁定双方行为不得漂移。
- **CFG-W-003（面板写路径显式清理与 `toOps` 粒度保持）**：`contract.merge` / `contract.toOps` 的直接单测契约维持 D-1 字段级 diff 与「仅直接传入 stripped 目标时才产出 `unset`」语义，避免破坏已有单测锁定的纯函数接口；面板各保存路径在构建目标条目列表时对条目递归剥离 `SECRET_FIELD`（由 `toOps` 为位置不变的条目自动产出字段级 `unset`，对移动或新建条目随整条 `set` 自然剔除），离散顶层写路径与单行移除路径亦附带针对 `user.entries[*]` 残留 `SECRET_FIELD` 键的显式 `unset` 补丁。
- **CFG-W-004（先于凭据写入预检）**：编辑器提交流程在调用 `/api/credentials/set` 之前先用占位合法引用对目标有效配置执行 `singleEntryDiff` 与配置写入校验 `validate` 预检，确保配置本身不合法时不仅零 `settings/mutate`，也不产生孤儿凭据写入。

## #86 POOL 修订注（多 key 池写闸增量，Refs #86）

- **validate 分叉形态（成功形态相对 v0.2.0 为 BREAKING 变更，PR #105 交付记录须明示）**：`Component.contract.validate` 自 v0.2.1 起为三向分叉——
  - 成功：**直接返回归一化配置对象**（v0.2.0 返回 `{ ok: true, config }` 包装）；归一化输出 ≡ 配置读取校验 `normalizeConfig`（POOL-001 读写双向校验逐字段一致断言）；
  - 池字段族（`credentialRefs`）违规：**抛错**（配置写入校验预检面就地 catch 呈现；分叉规则同 #88 PX 修订注所立）；
  - legacy 字段违规：维持返回 `{ ok: false, code: "CONFIG_INVALID", issues }`。
  全部包装点（try/catch 将池抛错转为 legacy/可见错误面）四处：① 载入路径 effective 预检 ② `commitReorder` 预检 ③ `submitEditor` preCheck（外层 catch 呈现）④ `editorBlock` 渲染门（try/catch 转 issues）。#88 与 `client-entry.js` 的合并协调以此四处为锚点（代码已加锚点注释）。
- **CFG-W-002 null 形态矩阵增量（池字段族，读写双向校验一致）**：`entries[i].credentialRefs === null` 拒绝（`必须是数组`）；非数组拒绝；元素非字符串或 trim 后空白拒绝（`credentialRefs[j] 必须是非空白字符串`）；元素 trim 后归一（去首尾空白）；池内元素 trim 后重复拒绝；超出 `POOL_MAX`（8）拒绝；`bing` 类型配置非空 `credentialRefs` 拒绝；与非空 `credentialRef` 共存拒绝（互斥，两字段不得同现）。归一化输出仅当池非空时携带 `credentialRefs`（空数组省略该键）。
- **CFG-W-003 闭集不变、数组深度递归**：明文清理字段名闭集维持 `SECRET_FIELD` 八名（`apikey`/`api_key`/`key`/`secret`/`token`/`password`/`auth`/`authorization`，`/i`）；`stripSecrets` 对数组按元素递归，面板全部保存路径（含新增的池槽位提交）走同一闭集。**池只存引用名、明文凭据永入 credentials 服务不进配置 → 闭集无需新增字段名**。代码 `stripSecrets` 处已加 #88 闭集注册点注释：#88 收敛为共享「字段名闭集 + 递归」helper 时以此清单逐行对照。
- **新 key 顺序约束（CFG-W-004 预检语义增量）**：池内每个新 key 生成全新受控唯一引用（`SEARCH_CHAIN_CREDENTIAL_<id>_<ts>_<seq>`），绝不复用或覆盖在效引用；同值槽位共享同一新引用（重复引用由终态预检 validate 拒）。流程序：终态裁决（credFormOf）→ 配置写入校验 `validate` 预检 + `singleEntryDiff` 绑定守卫 → 全部新引用 `credentials/set` → `settings/mutate`；任一 `set` 失败即抛错：零 `settings/mutate`、旧池值/旧路由磁盘零变化（新引用未入效 = 无孤儿在效引用，无需孤儿清理备案）。

## PX 修订注（Issue #88，事后附录）

- **读写双向校验等价预检按字段族分岔（CFG-W-001 细化）**：`proxyEscalation` / `globalProxy` / `entries[i].proxyPin` 新字段族引入（见 [proxy-escalation.md](proxy-escalation.md) PX-001/003/006/012）后，配置写入校验预检（`Component.contract.validate` 内部**同一分叉函数**——§7 合同③ rebase 合并注：与 #86 池字段族分叉共用一个分叉点，不另设前置守卫）按字段族分岔：**新字段族违规抛错、legacy 族维持返回形态**（`{ ok: false, code: "CONFIG_INVALID", issues: [...] }` 形态逐字不变），Refs #88。分叉判据为**结构化标记** `e.fieldFamily`（两侧同构：配置读取校验侧 `ConfigError` 与配置写入校验侧内联镜像错误均挂 `fieldFamily` 属性，取值 `credentialRefs` / `proxyEscalation` / `globalProxy` / `proxyPin`；legacy 违规不挂该属性）——禁用文案关键词 includes 判族（反例断言：合法条目 `id: "proxyPin"` 使 legacy 重复 id 文案「entries 中 id 重复：proxyPin」撞族名而误分叉，`test/px-pool-combo.test.js` 案B反例断言）。抛错文案与配置读取校验侧字段定位文案同文，双向等价不变：配置读取校验归一化必拒则配置写入校验预检必拒（抛错或返回形任一），配置读取校验接受则配置写入校验接受；`settings-write-gate` 的 legacy 矩阵（无守卫直调 validate）保持全绿即为该分岔的回归锁定断言。
- **secret 字段名闭集递归清零（CFG-W-003 扩展；Refs #88 第二批）**：全局代理地址（含认证）只进宿主凭据服务（引用名前缀 `search_chain_global_proxy`（`DEFAULT_GLOBAL_PROXY_REF`，`src/constants.js`），实际值恒为新唯一随机名 `search_chain_global_proxy_<随机后缀>`（`makeUniqueGlobalProxyRef`，`src/client-entry.js`），只写不读回）。清理闭集 = legacy secret 字段名族（`SECRET_FIELD` 八名族）∪ globalProxy 字段名族（`/^globalproxy/i`），按**字段名闭集递归清零**（`user` 层任意深度、任意位置），不做值形态扫描（不按 URL/凭据形状猜值，避免误伤闭集外位置的用户数据——此边界为本注如实记录）；唯一豁免：精确键 `globalProxy` 持 POSIX 凭据引用名形态的合法值（refs-only 契约）。闭集以共享 helper 实现（`src/constants.js` `SECRET_KEY_CLOSURE` / `secretClosurePaths` / `stripSecretClosure`，`client-entry.js` 行内镜像）；八名族已并集注册（legacy 八名族与 globalProxy 族已入 `SECRET_KEY_CLOSURE` 并集；#87 fetch key 明文族仍为同名单元的预留扩展点）。**按 secret 字段名闭集递归清零；其余未知键按 PX-009 存续**——`writeConfig` 的 raw 保留面先递归剥离闭集命中字段再 spread 保留其余未知键，降级保留故事只对非 secret 未知键成立。任何有变更的保存路径（编辑/新建条目、启用切换、重排、移除其他条目、官方开关、超时、全局区块保存）的 ops 在**最终候选层**（结构变更应用后）上统一生成清理 `unset`（删除流不再按删除前下标），且请求体不携带闭集命中的明文字段。Refs #88。
- **读路径与拒绝呈现对抛错形态的转形**：配置读取校验（`src/config.js` `normalizeConfig` / `normalizeGlobalProxyRef`）对新字段族违规**抛错**（`ConfigError(CONFIG_INVALID)`）；面板读路径（describe 读回、渲染期实时校验）与离散/升级区块（含全局区块保存）的拒绝呈现，将抛错形态转为返回形呈现（错误锚点沿用 `data-role="save-error"` + `role="alert"`，与成功提示互斥、草稿保留、零 mutate、零 credentials/set）；写路径契约面（`validate` 预检对新字段族抛错）不受该转形影响。Refs #88。
- **空结果可见性（PX-007/008 呈现面补充；Refs #88 lead 明裁·二次整改）**：升级路径已实际出网但返回空结果时，`details.attempts` 码表为对外契约（不塞自造值，`ESCALATED_EMPTY` 已撤）；可见性走双通道——①后继成功场景：事实经 issues 通道进入成功结果 content 首行（「升级路径返回空结果」要素+脱敏目标）；②仅空终态场景（`failed===0 && anyExplicitEmpty`，空成功返回形由 FB-004 锁死不加键）：专用脱敏 warn 日志事件承载（entryId+脱敏 target+要素文本，对齐 #86 条目内重试归因模型的日志可见性先例）。Refs #88。
- **PX×POOL 组合语义（Refs #86 #88；sol 第三轮+末批 lead 裁决）**：多 key 池（#86 `credentialRefs`）× 全局代理（#88）交叉面两则裁决——
  - **R1 呈现共用**：固定 `proxyOnly` / 全局代理升级 / 普通直连三路由**共用同一成功/失败呈现 finalizer**（单一收敛点，不另设旁路呈现）。成功时 POOL-006 用量要素「已使用第 N/M 把 key」（仅池形态+换 key 命中+`poolSize>1` 时冠首行）与升级事实要素（PX-007 要求 content 首行）在**同一行**合并呈现——N/M 用量不得另起一行 prepend 在升级信息前（红线：单行双要素，二者同行）；直连命中成功（无升级）形态与 v0.2.0/POOL-006 逐位不变。失败呈现恒带池明细（`recordFailure` 恒传 `poolOf(outcome)`：固定代理路径失败、升级预算不足/不可解析/仍失败各态在池形态下 `attempts.pool` 不丢）。Refs #88 #86。
  - **R2 升级不重放**：池轮替中某 candidate 直连以 `NETWORK` 失败且升级武装（inherit+无自带 proxy+开关开+引用在）时，**自该失败 candidate 恢复**——升级 = 对该 candidate 经全局代理的一次改道重试（已用 key 状态保留；已拒 key 永不二提，POOL-004/005 至多一次）；升级成功 → 条目完成；升级失败 → **code2 结构化判据**（收敛轮 lead 裁决）：`code2`（升级重试请求的 raw 码）∈ `POOL_ROTATION_CODES`（CREDENTIALS/QUOTA/RATE_LIMITED）→ 剩余候选以 fresh direct 换池内下一个 key 继续重试（每 key 直连 ≤1 不变）；否则池语义停；**不全体重放**。出站序列 A,B,B,C（code2 可轮替且有剩余候选时）或 A,B,B（停）。每条目对供应商提交数 ≤ 池规模 + 升级重试数、每 key 直连 ≤1；码归因契约不变（升级仍失败记录码恒 `NETWORK`、中途升级预算超支记 `TIMEOUT`）；池明细仍按条目单条汇总（`attempts` 单条、`pool` 明细为直连阶段逐 key 码，升级重试不入 `tried` 序列）。Refs #88 #86。
  - **R2 细化：code2 判据 + 硬终结（Refs #88 #86；sol 收敛轮 lead 裁决 + sol 终局 P1 明裁）**：升级失败后是否换池内下一个 key 继续重试，按 **code2 结构化判据**——`code2`（升级重试请求的 raw 码）∈ `POOL_ROTATION_CODES` → 剩余候选以 fresh direct 换池内下一个 key 继续重试；否则池语义停。**code2 一次性消费（作用域收窄，sol 终局 P1-①）**：判定只用于升级重试**刚失败的那个 candidate** 的换 key 继续重试决定，状态即消费；**后续候选一律按本轮直连码**判轮替/硬终结——B 的旧 code2 不得使 C 的 `BAD_RESPONSE`/`CONTENT_POLICY` 换来对 D 的重试（四元池反例已在 fixture 中断言锁定）。**硬终结**：升级重试的 `res2.kind === "timeout"`（在途条目预算到期）= 硬终结，不可当作 code2 轮替去换池内下一个 key 继续重试（预算耗尽）；宿主取消 = 立即 `cancelled`（race 内即时收敛，无 await 后再发起请求）。**终局归因（sol 终局 P1-②，推进面≠记录面）**：code2 只作换 key 继续重试的**推进判据**；**升级阶段本身**归因记录恒 `NETWORK`+escMeta（升级重试失败即终局时）；**换 key 继续重试后的终局失败**记录 = **末次候选自身码**（如 QUOTA/BAD_RESPONSE/CONTENT_POLICY）+ escMeta 全披露，且安全 reason 附升级事实（脱敏 target+code2 失败阶段）——升级事实对外可见性不依赖链级消息/日志单通道。**escMeta 全路径传递禁静默**：升级事实（`esc`：state/target/code2/continued）在终局成功/失败/超时全路径传递——主循环携「已升级且到期」态时先认它，禁被纯 timeout 备态映射（「未执行全局代理升级」）压成「未升级」；升级失败后换池内下一个 key 继续重试并命中时，事实经脱敏日志承载（成功返回形 FB-004 固定形状不变、不加键）。Refs #88 #86。
  - **池耗尽措辞不豁免（案2；Refs #88 #86；sol 收敛轮 lead 裁决）**：固定 `proxyOnly` 路径池耗尽 reason 同样冠 POOL-006「全部 N 把 key 失败」前缀（N=tried），保留固定代理要素（强制代理事实+脱敏 target）——判据与普通路径逐字对齐（池形态+tried≥2+非 TIMEOUT）；单 key（tried=1）不得出现池字样。Refs #88 #86。
  - **safeMsg 兜底遮蔽补全（案3；Refs #88；sol 收敛轮 lead 裁决）**：统一错误边界（`commitEscalation` 内 `safeMsg`）两步遮蔽——**第一步**先对本次完整原始 `text` 整体遮蔽（字面 split/join：完整原值 → `maskedTarget`（`protocol//host`）；原值未解析成功 → `[redacted URL]`）——userinfo 含引号等原始字符的合法 URL（`new URL` 接受并编码）会把第二步的 token 正则劈断、残段泄 path/query/凭据片段，完整原值字面量替换不依赖正则语义兜住该面；**第二步**才通用 `https?://` token 归一 + fail-closed（疑似 URL token 解析失败必替 `[redacted URL]`、绝不返原文）+ 尾标点剥离回贴；**第三步** `model.keys` 值 `[redacted]`。return/throw 双分支共用同一 `safeMsg` 函数面（共享函数面再验）。Refs #88。
  - **联合 fixture 验收**：`test/px-pool-combo.test.js`——池×`proxyOnly` 成功/失败、池×升级 成功/失败四场景同一 harness 联合断言（禁两套各自绿）：单行双要素、A,B,B 出站序列、每 key 直连 ≤1、`attempts` 单条+`pool` 明细断言锁定于该文件；收敛轮（sol lead 裁决）追加三元池 code2 判据 fixture——code2∈轮替集时换池内下一个 key 继续重试并命中（A,B,B,C）、code2∉轮替集停（C 零执行）、esc 超时硬终结（升级 handle closed、**迟到 res2 手动拨钟真 resolve 后**终态不变零新出站）、宿主 abort 硬取消（升级重试在途瞬间 abort → 立即 cancelled、迟到零复活）、「已升级且到期」态主循环优先映射（禁压成「未升级」）、A,B,B,C 换池内下一个 key 继续重试命中后逐 call `ctx.key` 身份核对（防换 key 后路由数不变的假绿）、四元池 code2 一次性反例（C=`BAD_RESPONSE`/`CONTENT_POLICY` 各一：旧 code2 不得换来对 D 的重试，D 零执行、attempts 止于 C）、案2 池耗尽前缀（2-key 固定代理+单 key 对照）、案3 safeMsg 引号 userinfo×宿主原值回显（return/throw 双分支）。Refs #88 #86。

- **来源** [GitHub Issue #88](https://github.com/AMindFlow/dsh-fleetseek/issues/88)、[CFG-W-001](#cfg-w-001-写闸与读闸双向等价)、[CFG-W-003](#cfg-w-003-写路径明文-key-清零)、[CFG-W-004](#cfg-w-004-错误语义与零出站)。
- **验收** `test/settings-write-gate.test.js`（legacy 矩阵全绿）、`test/px-oracle-gates.test.js`（新字段族读写双向校验等价与定位文案）、`test/px-panel.test.js`（PX-001#3 明文清零并入、PX-002#1 拒绝路径零凭据、PX-012#4 读路径不崩溃）、`test/px-pool-combo.test.js`（PX×POOL 组合语义 R1/R2 联合 fixture + 收敛轮三元池 code2 判据/硬终结/宿主 abort/「已升级且到期」态 fixture + sol 终局四元池 code2 一次性反例/迟到 res2 动态兑现/逐 call key 身份 + 案2 池耗尽措辞 + 案A/案B 反例 + safeMsg fail-closed 三例 + 案3 引号 userinfo 整体遮蔽双分支）；`npm test` 全量离线绿。
- **#87 fetch 字段族分叉规则（lead 裁决 PR #104，同 #88 PX 修订注所立分叉规则；Refs #87）**：新契约字段族（`fetchTakeover`/`fetchEntries`/`fetchOfficialFallback`）违规 = 配置写入校验预检抛错（保存失败语义，错误带 `fetchFace` 标记，面板按保存失败呈现）；legacy 字段违规保持 `normalizeConfig` 返回 `CONFIG_INVALID` 的 `{ok:false}` 语义。`toOps` 对 fetch 三键豁免 unset（面板不管理其草稿值，防搜索面保存清掉 fetch 配置）；读写双向校验的归一化输出对未携带的 fetch 键同样条件化省略（CFG-004 落盘=输出 与 FT-007#3 未触碰零新键的合参解）。**`toOps` 作用域（sol-87b 批2③，lead 裁，非缺陷）**：三方对称约束（各面板保存路径对他包键豁免 unset）作用于**面板可达路径**；直接以合成部分文档调用 `toOps` 时，未携带键的 unset 语义遵循 v0.2.0 合同（「next 不含 = 声明删除」，FT-004#4 行已含锁定面板路径不清 fetch 键的独立断言）——合成部分文档的正确构造是调用方责任。

  - **勘误（2026-11-30，Refs #131）**：本条正文「错误带 `fetchFace` 标记」系字段族命名笔误，应为 **`fieldFamily`**（fetch 三键违规时取值 `"fetch"`）。实现与本节首条（CFG-W-001 细化）所立的分叉判据是同一个结构化标记——配置读取校验侧 `src/config.js` 的 `ConfigError.fieldFamily`、配置写入校验侧 `src/client-entry.js` 内联镜像 `invalid(message, family)` 同构打标（fetch 条目规范化处传 `"fetch"`），legacy 违规不挂该属性。分叉规则、抛错文案与验收条件零变化，本条仅正名，历史条文按原文保留。
- **#302 并行三键字段族分叉规则（裁决日期 2026-12-15，Refs [#302](https://github.com/AMindFlow/dsh-fleetseek/issues/302)）**：新契约字段族 `parallel`/`parallelMaxProviders`/`parallelMinResults` 违规 = 配置写入校验预检抛错（保存失败语义，错误带 `fieldFamily` 标记，该族取值 `"parallel"`——单一族名覆盖三键，判据在顶层键名不在值内容；legacy 违规保持 `normalizeConfig` 返回 `CONFIG_INVALID` 的 `{ok:false}` 语义逐字不变）——分叉规则逐字沿用上方 PX 修订注与 #87 规则，含反例形态（不得被值内容误分族：如条目 `id: "parallel"` 场景读写两侧判据一致）。`toOps` 对三键豁免 unset（面板不管理其草稿值之外，他表单保存不得清键；保护键集合并入既有 `FETCH_CONFIG_KEYS`/`GLOBAL_PROXY_KEYS` 同一单一来源）；读写双向校验的归一化输出对未携带的三键条件化省略（PARA-006：省略=沿用盘值、显式携带=覆写；三键不入 `OWN_CONFIG_KEYS`，#175 摘出裁决同族）。null 形态矩阵增量（CFG-W-002 同判据）：三键 `null` 各拒绝、定位文案含键名与「必须是」。验收：`test/para-config-gate-302.test.js`（读写双向校验等值矩阵＋分叉形态＋保存路径全矩阵不清键，#176）。
