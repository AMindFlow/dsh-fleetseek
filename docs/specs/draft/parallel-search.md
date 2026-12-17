# 多渠道并行搜索

本规格定义 `search-chain` 的并行搜索形态：由插件内部（配置 + 查询启发式）决定是否把全部可用条目组成并行池同时发起，结果在插件内去重、融合、统一截断；不并行时行为与现行串行降级逐字节一致。需求来源与裁决口径见 [Issue #302](https://github.com/AMindFlow/dsh-fleetseek/issues/302)（2026-12-14 用户直令两条裁决收录于该 issue 第 0 节）。行文约定：「渠道」＝并行搜索中对一个条目的那次并发请求（一个条目＝一个渠道）；「并行池」＝本次搜索实际并发出去的全部渠道。

宿主契约硬约束（已核实，见 #302 §2）：provider 的 `search(request, signal)` 每调用恰好一个查询，模型无法传入自定义渠道参数——是否多路、走哪几路只能由本插件（配置＋查询启发式）决定；宿主 `web_search` 工具已对 `queries[]`（1–10 条）在工具层并发后再发给本 provider，因此一次工具调用的供应商请求数 = 查询数 × 每查询渠道数，该放大必须在面板披露（SET-005 家族「?」文案，见 settings-ui.md #302 修订注）。不新增「混合 provider」注册项，DSH-001 单注册项不变。

术语：本文「配置读取校验」（`src/config.js` `normalizeConfig`）与「配置写入校验」（`src/client-entry.js` `Component.contract.validate`）沿用既有称谓（NAM-009 通则：文件名与规格题名保留旧称，正文展开完整短语）。

## PARA-001 模式与并行池

- **要求** 新增顶层配置键 `parallel`，取值 `"off" | "auto" | "always"`（NAM-002：取值英文标识符）。**缺省不实体化＝`off`**；`off` 时搜索路径的出站顺序、预算分配、`attempts` 与返回形与现行版本**逐字节一致**（反向锁定面）。消费侧对旁路写入产生的脏值（非三值之一的盘上形态）视同 `off`（与 #197 消费侧脏值口径同族，绝不断链）。
- **要求** 并行池 = 全体 `enabled = true` 且（免 key 类型或凭据可解析）的条目，按拖动顺序排列；缺凭据条目沿 `SKIPPED_NO_KEY` 记录、零出站；停用条目不记录——判定与记录面逐字沿用 [FB-001/FB-004](fallback.md)。`always` 模式每次搜索整个池并发；池只有 1 个条目时直接走现行单条目执行流程（不建并行层、不留存 `par` 记录字段，记录与 `off` 态逐字节同形）；池为空走 FB-004 既有终态。
- **要求** `auto` 模式由 [PARA-002](#para-002-auto-启发式路由) 判定：判为简单查询 → 走现行串行降级路径（非并行，按用户顺序逐级 fallback，记录与返回形与 `off` 态逐字节同形）；判为多渠道 → 进并行池，形态与 `always` 一致。
- **要求** 可选顶层键 `parallelMaxProviders`（正整数，1–5）。缺省省略 = **不封顶，全部可用条目进池**（#302 裁决 1：并行池＝全部可用条目，「参与并行」开关退役、未来也不做）。设定 N 时池取拖动顺序前 N 个可用条目，其余可用条目组成**串行 fallback 尾巴**：仅当池内全部渠道均为失败或明确空结果时，才在剩余墙钟内按拖动顺序依次串行尝试尾巴条目；尾巴段沿用 [FB-003](fallback.md) 现行分配式，其中剩余预算取剩余墙钟、`r`/`R` 仅按尾巴自身剩余条目计算，`minBudgetMs` 保底语义不变。尾巴条目从未被尝试时不产生 hop、不计失败。配置读取校验与配置写入校验对 `> 5`、`≤ 0`、非整数形态**读写双向校验同拒**（[CFG-W-001](config-write-gate.md#cfg-w-001-写闸预检等价性) 等价性不变，分叉规则见 config-write-gate.md #302 修订注）。并发上限 5 的取证依据（Elasticsearch `max_concurrent_shard_requests` 默认 5）见 #302 §7。
- **来源** [Issue #302 §0 裁决 1、§3.1、§4](https://github.com/AMindFlow/dsh-fleetseek/issues/302)。
- **验收** 测试族 `test/para-mode-302.test.js`（受控时钟＋fake transport，来源标注 #302）：①反向锁定族——`parallel` 省略与显式 `off`：三条目链的出站顺序、逐条目预算分配、`attempts`、返回形与修复前基线逐字节等值；auto 判为简单查询的同一输入与 `off` 态逐字节等值（含记录面：无 `par` 键）。②池构成格——池 = 全可用条目（无「参与并行」概念）；缺 key 条目 `SKIPPED_NO_KEY`＋零出站；停用条目零记录；池 1 条目直通格（记录逐字节同形）；空池 FB-004 终态格。③上限格——`parallelMaxProviders` = 2（5 可用条目）：前 2 并发、后 3 为尾巴；尾巴仅在池全失败/全空时按拖动顺序串行出现；池任一渠道成功时尾巴零出站。④读写双向校验格：`6 / 0 / 1.5 / "3" / null` 两侧同拒、`1/3/5` 同受。

## PARA-002 auto 启发式路由

- **要求** `auto` 判定为**纯函数规则模块**（独立文件，零 IO、零网络、零随机、不受配置以外状态影响），产出决策对象 `{ mode, ruleId, poolSize, budgetMs, earlyStop, fusion }` 贯穿执行、日志与搜索记录；**不得改写查询串**（查询文本污染即违反 SRH-002 留底语义）。
- **要求** 单渠道快速路径（判为简单＝走现行串行）：极短查询（码点数 ≤ 阈值）、`site:` 或引号精确匹配、URL 形态、报错串/代码标识符形态、导航式查询（官方/下载/登录等意图词）。多渠道信号按计分（命中任一即并行，渠道数 = 池全量或 `parallelMaxProviders` 上限，**不做路数分级**——#302 裁决 1）：时效词（最新/最近/今天/新闻/release/changelog/价格/年份）、对比与广度（vs/对比/推荐/排名/综述/行业/有哪些）、复合多问（多子句/多问号）、交叉验证类（核实/求证/多方）、查询语言与首选引擎区域错配。方向词表为模块内常量，不进配置键，允许小版本迭代；每条规则有稳定 `ruleId`。快速路径与多渠道信号**均未命中时默认串行**（`ruleId = "default-serial"`——auto 的缺省方向取保守侧＝现行串行，省用量；要确定性并行由用户显式选 `always`）。判定顺序＝先快速路径族逐条（命中即串行短路），再多渠道信号族逐条（命中即并行短路），最后 default-serial——判定与规则表顺序均为纯函数确定性。
- **要求** 判定信息经宿主日志一条 `info` 事件承载（要素：`mode`、`ruleId`、池规模、`parallel` 配置值；**无查询词、无凭据**，与 FB-003 起点对齐事件同纪律），供实机评估命中率（#302 §6：命中率实证不足是 LLM 分类器路由的触发条件）。LLM 分类器路由不在本包范围。
- **来源** [Issue #302 §3.2、§6](https://github.com/AMindFlow/dsh-fleetseek/issues/302)。
- **验收** 测试族 `test/para-route-302.test.js`：规则表 fixture 全矩阵——每个快速路径类与每个多渠道信号类至少一正例一反例（同类型实现一律纳入测试台，#176；未覆盖格显式 SKIP 注理由）；决策对象逐字段等值；纯函数性（同输入两次调用深度等值）；查询串零改写（输入输出 `===`）；`info` 事件形状无查询词断言。中英混合样本入 fixture。

## PARA-003 预算与取消

- **要求** 并行模式下 `timeoutMs` 语义 = **整次搜索的墙钟上限**（预算不再在条目间切分累计，[FB-003](fallback.md) 预留优先分配式对并行池不适用——池在起点同时发出）。有效墙钟对齐式 = `max(timeoutMs, 池内条目 minBudgetMs 的最大值)`（对齐式在并行下取「各并行条目保底的最大值」而非串行的「Σ 启用条目保底」；抬升时链起点一条 `info` 事件，要素同 FB-003 #233 修订注②，无查询词无凭据）。每个渠道的预算 = 发出时刻的剩余墙钟。条目的 `minBudgetMs` 在并行下语义 = **保底等待窗口**：窗口未走完的渠道不得被快停取消；墙钟对齐式保证该窗口可达。`parallelMaxProviders` 尾巴段不改变池起点墙钟计算（尾巴预算见 PARA-001）。
- **要求** 可选顶层键 `parallelMinResults`（正整数）：缺省省略 = 关 = **等待全部渠道返回后合并**。设定时快停条件（双条件同时成立才取消，缺一不得取消）：①已有渠道返回且累计去重来源数 ≥ 阈值；②已返回（含失败/超时）的渠道数 ≥ 2。只有一路渠道够数时不得取消其余（多来源相互印证影响合并与去重质量）。被取消渠道按 [PARA-005](#para-005-终态与并行标注) 记 `PARA_CANCELLED`，**不计失败**。触发过快停的搜索在决策对象 `earlyStop = true` 并留存记录。配置读写双向校验：`≤ 0`、非整数两侧同拒。
- **要求** 保底窗口到期重判（#340）：快停双条件成立且仍有在途渠道处于 `minBudgetMs` 保底等待窗口内时不得取消；窗口到期且无新响应时必须重新判断快停——仍符合条件的在途渠道立即取消并记 [PARA-005](#para-005-终态与并行标注) 的 `PARA_CANCELLED`（快停取消、不计失败、不入 `attempts`），`par.earlyStop = true`，搜索在已有结果上立即收敛，不得等到整次 `timeoutMs` 才以 `ENTRY_TIMEOUT` 结束。多路在途渠道保底窗口不同时，按每个在途渠道的保底窗口逐一到期重判：已到期且符合条件的渠道取消、未到期的渠道仍受保护；`earlyStop = true` 是「发生过快停」的事实，不得作为停止后续重判的锁。窗口到期时快停双条件不成立（累计去重来源不足或已返回渠道数 < 2）不得取消；窗口到期前全部渠道已返回不得取消，`earlyStop = false`、零 `PARA_CANCELLED`，并清理相关保底窗口定时器，不得留下悬挂定时器。
- **要求** 宿主取消：即时取消全部在途渠道（`externalSignal` 广播；FB-003 取消纪律逐字——取消后出站请求数不再增加、迟到结果不得改变已收敛的搜索，与 #197 迟到费用记账同构）。墙钟耗尽：在途渠道按 `ENTRY_TIMEOUT` 收敛（真实超时归因，不记 `PARA_CANCELLED`）。
- **要求** 渠道内部行为不变：同一渠道的 key 池轮替（[POOL 族](key-pool.md)）与全局代理改道（[PX 族](proxy-escalation.md)）在渠道内原样生效；轮替/改道带来的额外出站计入请求放大披露口径。
- **来源** [Issue #302 §3.3](https://github.com/AMindFlow/dsh-fleetseek/issues/302)；#233 保底窗口精神见 [FB-003 修订注](fallback.md#fb-003-预算与取消)；#340 保底窗口到期重判与逐窗口到期重判见 [Issue #340](https://github.com/AMindFlow/dsh-fleetseek/issues/340)。
- **验收** 测试族 `test/para-budget-302.test.js`（受控时钟）：①预算族——每渠道预算 = 发出时剩余墙钟逐渠道推导值；墙钟对齐式抬升/不抬升两格＋`info` 事件格；保底窗口内不被快停取消格。②快停双条件格矩阵——单渠道够数不取消；≥2 渠道已返回但累计去重数不够不取消；双条件成立即取消且被取消渠道 `PARA_CANCELLED` 不计 failed；省略态等全部返回格。③取消族——宿主取消瞬间全部在途渠道收敛＋出站计数冻结；迟到结果零影响；墙钟耗尽格在途渠道 `ENTRY_TIMEOUT`。④交叉矩阵——并行 × key 池轮替 × 全局代理改道：结构相同的实现一并纳入测试台覆盖全矩阵（#176），未覆盖格显式 SKIP 注理由；渠道内轮替 `pool` 明细、改道 `escMeta` 呈现与现行逐字段等值。⑤#340 保底窗口到期重判族（#176 先红后绿）——核心红格：3 渠道、`parallelMinResults=6`、`timeoutMs=25000`、e3 `minBudgetMs=3000`，e1/e2 于 120ms 返回共 6 个不重复来源、e3 不回；120ms 与 2999ms 不得取消 e3，3000ms 重新判断快停并取消 e3（`gate.aborted`）、`par.earlyStop=true`、留底 `ms=3000`、e3 跳 `PARA_CANCELLED` 且 `reason` 为快停取消、无 `ENTRY_TIMEOUT`、终态成功、首行含「已取消」不含「失败」且 e1/e2 hop=OK。反向格：窗口到期但累计去重不足不取消；窗口到期但已返回渠道数 < 2 不取消；两者最终仍 `ENTRY_TIMEOUT`、`earlyStop=false`；窗口到期前全部返回不取消、`earlyStop=false`、零 `PARA_CANCELLED`、结束后 `clock.pending()` 长度为 0。多窗口逐到期格：4 渠道 e3 `minBudgetMs=3000`、e4 `minBudgetMs=5000`，3000ms 只取消 e3、e4 仍受保护，5000ms 再取消 e4、`earlyStop=true`、`ms=5000`、两跳 `PARA_CANCELLED`。0/3/5 秒多通道格：前两路 120ms 够数后 0 秒保底渠道立即取消、3 秒保底渠道 3000ms 取消、5 秒保底渠道第 4000ms 正常返回（hop=OK 不计取消）、整次 `ms=4000`，`earlyStop=true` 是已发生快停的事实而非阻止后续逐到期重判的锁。未覆盖格显式 SKIP 注理由。

## PARA-004 合并与去重

- **要求** 合并流水线（插件内统一执行，纯函数模块）：各渠道结果 → **渠道内去重**（同一渠道重复 URL 保首位）→ **canonical URL 跨渠道去重**：scheme 归 `https`、host 小写并去 `www.` 前缀、path 去尾部斜杠、剥离已知跟踪参数（`utm_*`、`gclid`、`fbclid`、`ref`），**保留 fragment 与其余 query**（文档锚点有语义）；背书事实（来源→命中渠道集合）由合并层内部承载（去重与排序的推导依据），v1 不入留底与返回形（勘误裁决 2026-12-15：与 [PARA-007](#para-007-留底与记录披露) `par` 形制对齐，记录面零新增）。
- **要求** **加权倒数排名融合（RRF）**排序：`score(source) = Σ 渠道 weight/(60 + 渠道内名次)`（k=60，RRF 原论文值，Cormack/Clarke/Büttcher SIGIR'09）；v1 权重 = 拖动顺序优先级：设池规模 n、该渠道在池内拖动序 r（1 起），`weight = n − r + 1`（线性整数；lead 裁决 2026-12-15——线性权重表达「靠前优先」但不压制多路共识，几何衰减留作调参备选，公式属可迭代面值、跨渠道名次仍由 RRF 承载）。不用各供应商原始分（口径不可比）。同分决胜：先比较「最早命中该来源的渠道的池内拖动序」，再比渠道内名次——排序整体确定性，与渠道返回的完成时序无关。
- **要求** 截断：合并后按 `request.maxResults` 执行，`truncated` 语义与 `buildSuccessResult` 统一截断不变（[FB-002](fallback.md#fb-002-成功结果与提示)）；宿主 seam 对 `request.maxResults` 的复裁与本截断兼容，顺序不变式保持。
- **要求** `content`：只取**池内拖动序最靠前的有正文渠道**的正文；其余渠道正文只入调用记录，不拼接（防上下文撑爆；宿主对多查询的 `###` 拼接不适用于单查询之内）。全部渠道无正文时 `content` 省略（FB-002「纯来源适配器不造正文」语义不变）。
- **来源** [Issue #302 §3.4](https://github.com/AMindFlow/dsh-fleetseek/issues/302)；同构参考（LangChain `EnsembleRetriever` 先渠道内去重再融合教训、SearXNG canonical 规则）取证见 #302 §7。
- **验收** 测试族 `test/para-merge-302.test.js`：①fixture 三渠道（重叠/独有 URL）手算锁定融合排序（权重式逐格推导表随测试注释）；②canonical 去重各格（scheme/www/尾斜杠/`utm_*`/`gclid`/`fbclid`/`ref` 剥除、fragment 保留、其余 query 保留、大小写 host）逐格断言；③渠道内去重保首位格；④`maxResults` 截断与 `truncated` 格；⑤`content` 仅取拖动序最前正文渠道格＋全渠道无正文省略格；⑥同分决胜确定性格（打乱渠道完成顺序输入，输出字节等值）。

## PARA-005 终态与并行标注

- **要求** 新增诊断标记 `PARA_CANCELLED`（`src/constants.js` 导出常量，值 `"PARA_CANCELLED"`；与 `SKIPPED_NO_KEY` 同族形态：**非失败分类**，不入 `ENTRY_CODES`，`failed` 不计数）。产生场景限定：快停取消的渠道（含发出前未出站与在途中止两种，出站事实由留底 `out` 字段如实承载）与宿主取消时在途/未出站的已计划渠道。**串行与 `off` 态零产生**（反向锁定面）。全败终态 `WebError.details.attempts` 按**拖动顺序**（非完成时序）列出各渠道原码，确定性；`PARA_CANCELLED` 渠道不出现在 `attempts`（与 `SKIPPED_*` 不入 attempts 的同族纪律一致，事实经留底承载）。
- **要求** 部分成功为默认（Elasticsearch `allow_partial_search_results` 同构）：任一渠道有有效来源即为成功终态；池内存在失败/取消渠道时 `content` 首行标注，**规范字面**（冻结串；替代并行模式下的 FB-002 条目提示行，条目级归因由调用记录 `par` 与逐跳承载——本句为 FB-002 的并行修订注，见 fallback.md #302 修订注）：
  - zh：`并行搜索：N/M 个渠道返回结果`，追加段依条件：有失败 → `，X 个渠道失败`；有取消 → `，Y 个渠道已取消`。
  - en：`Parallel search: N of M channels returned results`，追加 `", X failed"` / `", Y canceled"` 依同条件。
  - N = 有结果渠道数；M = 实际发出渠道数（不含 `SKIPPED_NO_KEY` 条目）；条件段顺序固定（失败在前、取消在后）。渠道归属行（POOL「已使用第 N 个 key」/PX 升级事实，单行双要素先例）仍由**正文渠道自身**的现行文本承载，与并行标注行各占一行。
- **要求** 全渠道明确空结果且无失败：`sources: []`、`truncated: false`（FB-004 语义不变，终态 `OK_EMPTY`）；存在失败且全链未获有效来源：`WebError`（`CHAIN_UPSTREAM_FAILURES`），全缺凭据终态判定不变。宿主取消终态 `CANCELLED` 现行形不变。
- **来源** [Issue #302 §3.5、§5](https://github.com/AMindFlow/dsh-fleetseek/issues/302)；`SKIPPED_*` 同族先例见 [src/constants.js](../../../src/constants.js) 与 [FB-001](fallback.md#fb-001-自定义顺序与降级条件)。
- **验收** 测试族 `test/para-terminal-302.test.js`：①首行标注矩阵——无失败无取消（不冠标注行）/有失败/有取消/两者兼有 × 中英双语，逐字断言冻结串；②全败 attempts 拖动顺序确定性格（完成时序打乱输入两次等值）；③`PARA_CANCELLED` 不入 attempts、不入 failed 断言＋串行零产生反向断言；④全空成功终态格；⑤正文渠道归属行与并行标注行分行共存格。NAM-008/NAM-009 枚举命令对新增文案零命中。

## PARA-006 配置持久化与面板写域

- **要求** `parallel`、`parallelMaxProviders`、`parallelMinResults` 三键均为**条件实体化键**：`normalizeConfig` 对缺省省略输出省略（缺省值不实体化，`parallel` 省略 = `off`）；三键**不加入** `OWN_CONFIG_KEYS`（沿用 #175 对 `proxyEscalation`/`globalProxy` 的摘出裁决——整体替换删除面会把「输入省略」误判为「删除盘值」），落盘/保留机制与 fetch 三键同族（省略 ≠ 删除、显式携带才覆写）。面板 `toOps` 对三键豁免 unset（沿用 `FETCH_CONFIG_KEYS`/`GLOBAL_PROXY_KEYS` 单一来源保护先例，保护键集合扩入同一单一来源；他表单保存零触碰三键，SRH-007 写域隔离矩阵随动）。
- **要求** 三键为**新契约字段族** `fieldFamily = "parallel"`（单一族名覆盖三键）：配置读取校验违规抛 `ConfigError` 携该标记、配置写入校验内联镜像同构抛错（保存失败语义），legacy 违规返回形逐字不变——分叉规则逐字沿用 [PX 修订注与 #87 规则](config-write-gate.md#px-修订注issue-88事后附录)。null 形态矩阵增量（读写双向校验一致）：`parallel === null` 拒绝；`parallelMaxProviders === null` 拒绝；`parallelMinResults === null` 拒绝（各自「必须是…」定位文案）；非法取值文案含可操作原因与取值范围。
- **来源** [Issue #302 §3.1、§4、§5](https://github.com/AMindFlow/dsh-fleetseek/issues/302)；分叉与保护先例见 [config-write-gate.md](config-write-gate.md) PX/#87 修订注、[settings-ui.md](settings-ui.md) #175/#87 先例。
- **验收** 测试族 `test/para-config-gate-302.test.js`：①懒持久格——省略不落键（normalizeConfig 输出无三键、mutate ops 无 unset 三键）；单键提交（拨一个只动一个）；他表单（条目保存/重排/超时/官方开关/清空/记录开关）保存零触碰三键（全保存路径矩阵，#176）；②读写双向校验等值矩阵（三键 × 合法/非法/null/脏值逐格两侧同判）；③分叉形态格（`fieldFamily="parallel"` 抛错、legacy 形态逐字不变、反例：条目 `id: "parallel"` 不误分族——PX 反例同形）。

## PARA-007 留底与记录披露

- **要求** 并行执行（池 ≥ 2 渠道实际并发）在既有查询级留底记录上新增**可选顶层字段 `par`**（[SRH-001 字段封闭集](search-history.md#srh-001-查询级留底记录与形状) 的 #302 修订扩展，见 search-history.md #302 修订注）：`par = { mode: "auto" | "always", pool: [entryId…]（拖动序）, tail?: [entryId…]（尾巴段，空则省略该键）, budgetMs（有效墙钟）, earlyStop（布尔，恒在场）, fusion: "rrf" }`。`entryId` 呈现与分组沿用 SRH-002 脱敏值纪律。**串行（含 auto 判为简单）与 `off` 态记录零 `par` 键、逐字节与修订前同形**（反向锁定面）。
- **要求** 并行模式 `hops` 纪律：每个实际发出的渠道恰一跳（成功跳 `code: "OK"`；失败跳既有归因码；`ENTRY_TIMEOUT`；被取消渠道 `PARA_CANCELLED`），**`hops` 按拖动顺序排列**（并发的完成时序不进入记录——确定性纪律；渠道内 `out`/`ms`/`key`/路径词字段语义逐字沿用 SRH-001）；未发出的渠道（尾巴未启用、快停未发出渠道中的未出站者按 `PARA_CANCELLED` 承载 `out: 0` 事实——并发池起点全部同时发出，此格仅宿主取消场景可达）不产生成功/失败跳。宿主取消时在途渠道产生 `PARA_CANCELLED` 跳（`reason`「宿主取消」、`out`/`ms` 如实），终态仍 `CANCELLED`。
- **要求** 聚合呈现：失败分桶矩阵新增一行——`PARA_CANCELLED` → 展示桶「已取消」（与「跳过（无凭据/预算下限）」同为非失败桶；`out` 仍计入出站请求数（估算）口径）。面板即时面零改动（并行标注行走 content 首行，SRH 面板行族不动）。
- **来源** [Issue #302 §3.2、§5](https://github.com/AMindFlow/dsh-fleetseek/issues/302)；记录形状纪律见 [SRH-001/SRH-002/SRH-004](search-history.md)。
- **验收** 测试族 `test/para-record-302.test.js`：①`par` 逐字段等值格（auto/always × tail 在场/省略 × earlyStop 两态）；②反向锁定——off/串行记录逐字节等值（深比较含键序）；③hops 拖动序确定性格（完成时序打乱两次等值）；④`PARA_CANCELLED` 跳格（快停在途/未出站、宿主取消在途）＋ `out` 事实格；⑤SRH-004 全码矩阵新增行入桶格＋「已取消」不入失败桶断言。

## 设计决定

- **模块拆分（write scope 不相交，承 #302 §8 DAG）**：`src/parallel-route.js`＝auto 启发式纯函数（PARA-002，决策对象与 `ruleId` 单源）；`src/parallel-merge.js`＝canonical 化＋去重＋RRF 合并纯函数（PARA-004）；`src/search.js` 扩并行调度器（PARA-001/003/005：复用单条目执行流程 `runEntryPool` 渠道化并发，不重写适配器）；`src/config.js` 与 `src/client-entry.js` 三键读写双向校验镜像与面板区块（PARA-006＋SET #302 修订注）。共享契约（决策对象形制、`par` 记录形制、`PARA_CANCELLED` 常量）先行提交后三包并行。
- **权重式裁决记录**（lead 裁 2026-12-15）：`weight = n − r + 1` 线性整数式；k=60 引 RRF 原论文；两候选中排除几何衰减（跨池规模行为差异大、v1 取可预测线性），公式迭代走小版本、不改本 issue 结构（名次信息已由 RRF 承载）。
- **取证与引用纪律**（承 #302 §7，未取证数字不得写入实现注释）：RRF k=60（SIGIR'09）；ES `max_concurrent_shard_requests`=5、`allow_partial_search_results`=true 默认；SearXNG canonical/去重规则；LangChain `EnsembleRetriever`「先渠道内去重再融合」教训；LobeChat `SearchDecision` 决策对象做法。**禁止引用**：arXiv 2407.10834 与 2401.10911（已证伪的错误编号）、Perplexity/Brave/You.com/Cohere 未取证数字（详见 #302 §7 禁引清单）。
- **单渠道超时校准参考值（非契约，P1 起点，仅文档指引）**：Bing 2.5s／Tavily·Exa·Brave 3s／OpenAI·Gemini·DeepSeek 6s／Firecrawl 8s；并行墙钟建议值以实机标定为准（v1 不设单渠道超时键，#302 §3.3）。
- **非目标登记**（承 #302 §6，各留触发条件）：LLM 分类器路由、cross-encoder/LLM rerank、跨会话配额与熔断冷却、单渠道超时键与逐供应商档位、credits 汇总面板、条目级「参与并行」开关（**裁决退役，不做**）、宿主侧任何改动。
