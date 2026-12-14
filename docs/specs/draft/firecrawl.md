# Firecrawl 适配（搜索与提取）

本规格定义 Firecrawl 条目的双能力适配：搜索（Search API v2）与网页提取（Scrape API v2，即 fetch 侧 `firecrawl-scrape` 类型）。尝试顺序与统一结果合同见[降级规格](fallback.md)；fetch 接管的公共契约——SSRF 校验与终址校验、预算/取消、`WebFetchResult` 映射、三层外发开关——一律以 [fetch-takeover.md](fetch-takeover.md) 为准（FC 条款只写供应商侧增量）。Firecrawl 经用户 2026-12-08 直令入选搜索目录第九类型（[CAT-001](providers.md#cat-001-首期类型) 修订注）与 fetch 封闭枚举（[FT-009](fetch-takeover.md#ft-009-首期提取商范围与接口预留) 修订注）；「用于 fetch」开关与渲染门见 [SET-002](settings-ui.md#set-002-增加编辑与停用) 修订注。

## FC-001 搜索 /v2/search 请求与映射

- **要求** Firecrawl 搜索条目被尝试时，必须向 `https://api.firecrawl.dev/v2/search` 发一次 POST，使用条目的 Firecrawl key（Bearer，`fc-` 前缀）做鉴权；请求正文必须发送单个原查询。成功响应须含 `data.web[]`，插件按数组顺序把有效项的 `url`、可用的 `title` 与 `description` 映射为 `WebSource` 的链接、标题和 `snippet`。空数组必须报告正常无结果；`data.web` 缺失或类型错误、或非空数组中没有有效来源时，必须报告响应失败。错误按 [FB-005](fallback.md#fb-005-失败分类与排查提示) 归类：`401`/`403` 凭据、`402` 额度、`429` 限流、`5xx` 与 malformed 按网络/异常响应，可降级失败按 [FB-001](fallback.md#fb-001-自定义顺序与降级条件) 进入下一条。计费口径见 FC-003。
- **来源** [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)（DR-4，用户 2026-12-08 直令）。 [Firecrawl Search API](https://docs.firecrawl.dev/api-reference/endpoint/search)
- **验收** 用本地替身捕获配置了代理及直连的 Firecrawl 请求，各有一次请求，核对路由、请求体和鉴权头。分别以有序结果、空数组、缺失或类型错误的 `data.web`、全为无效 URL 的结果样本调用适配器，观察有序来源、正常无结果及响应失败。以 401、402、429、5xx 各验分类一次，额度超限后尝试下一启用工具。

## FC-002 提取 /v2/scrape 请求与映射（firecrawl-scrape）

- **要求** fetch 路径尝试 Firecrawl 提取时，必须向 `https://api.firecrawl.dev/v2/scrape` 发一次 POST，使用与搜索侧同一条目、同一 key（[FT-007](fetch-takeover.md#ft-007-fetch-条目模型与凭据边界) 修订注共 key，零新凭据命名空间）；每次调用一个 URL、单 URL 预算与取消语义按 [FT-002](fetch-takeover.md#ft-002-可用性和调用边界)/[FT-008](fetch-takeover.md#ft-008-传输预算与结果映射)。请求经条目网络设置（[FT-006](fetch-takeover.md#ft-006-官方-fetch-兜底开关联动) 要求段）；`fetchTakeover` 开时提取商端点零探测纪律不变。
- **要求** 响应映射（增量于 FT-008，`statusCode` 回落次序从 FT-008 #244 修订注）：`success === true` 且有正文时映射 `body.kind: "text"`（D-FT5），超 100,000 字符截断置 `truncated`；**`data.metadata.url` 为实际落点终址，是 `WebFetchResult.url` 的回报来源并必须先过 [FT-005](fetch-takeover.md#ft-005-ssrf-边界与重定向逐-hop-过闸) 终址校验**——终址校验命中整份作废、正文零回传，不得先回传再警告；`data.metadata.sourceURL` 为原始请求 URL，仅供逐行核对与诊断，不得顶替终址回报；`data.metadata.statusCode` 为页面 HTTP 状态主位、`data.statusCode` 为兼容回落位（读取次序 data→metadata 保持，行为零改动）——**#260 实机翻正注（Refs [#249](https://github.com/AMindFlow/dsh-fleetseek/issues/249)，2026-12-08）**：实机响应仅 metadata 位在场；按「非 2xx 是结果」回落次序映射 `statusCode`（页面 404 带正文 = 整体成功解析，404 进结果）。`success === false`、HTTP `402` 或回报错误信息命中额度/限流时按 FB-005 归类：额度类终态（含 `402`）→ 额度、`429` → 限流、`401`/`403` → 凭据、超时 → `ENTRY_TIMEOUT`、`5xx` 与 malformed → 网络/异常响应；空正文不得产出伪造成功。缺 `data.metadata.url` 回报 = 协议违例直接拒（FT-008 P0⑥ 同判据，无回落）。
- **要求** 披露义务：provider-routed 社媒 URL（LinkedIn、Instagram、TikTok、X 等）按目标站点**依类型与数据源**计 **2–50 credits/URL**（非固定一口价，逐类简表见 FC-003；#253 事实修正，核日期 2026-12-08），必须在 README、docs/user 与条目编辑器「用于 fetch」开关旁的逐供应商披露（[FT-004](fetch-takeover.md#ft-004-url-外发披露与按条目关闭) 修订注）中列出；FC-003 口径同处标注。
- **来源** [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)（DR-4/DR-6，用户 2026-12-08 直令）。 [Firecrawl Scrape API](https://docs.firecrawl.dev/api-reference/endpoint/scrape)
- **验收** ① 替身：公网成功、终址≠请求 URL——`url` 取 `metadata.url`、终址校验通过、`statusCode` 取页面码。② 替身：`metadata.url` 指向 localhost/私网等价形态——`WEB_BLOCKED_URL`、正文零回传、码与文案脱敏同 FT-005 矩阵口径。③ 替身：页面 404 带正文——整体成功、`statusCode: 404`。④ 替身：`success: false`、402、429、5xx、malformed、缺 `metadata.url` 各验归类一次。⑤ 替身：正文 >100,000 字符截断置 `truncated`。真实调用归 #221 WP-G（用户批准次数内）。

## FC-003 计费与免费额度口径

- **要求** 用户配置说明必须写明：免费额度 **1,000 credits/月**（持续月度口径，非一次性试用金）；scrape 计 1 credit/页；search 按 2 credits/10 结果；社媒 provider-routed URL 按目标站点类型与数据源 **2–50 credits/URL**（FC-002；#253 事实修正，非固定 5–50 一口价，逐类见下表）；格式附加费（JSON 等结构化输出 +4/页）在基础价上叠加；`402` = 额度烧完的额度类终态。上述口径为**核日期 2026-12-08 时点口径**（官方 billing 文档 docs.firecrawl.dev/billing），计费信息可能随供应商政策变化：与供应商站点不一致时以站点为准并按评审流程更新文档与核日期；不得把免费额度写成永久免费，不得省略超额计费披露。
- **来源** [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221) DR-1 供应商调研（2026-12-08）；社媒逐类价目为 [#253](https://github.com/AMindFlow/dsh-fleetseek/issues/253) 事实修正（官方 billing 文档，核日期 2026-12-08）。 [Firecrawl 定价](https://www.firecrawl.dev/pricing)
- **验收** README、docs/user 与编辑器「用于 fetch」开关旁三处披露逐行对照一致（[fetch-v040-oracle.md](fetch-v040-oracle.md) A12 口径）；核日期在场可见；「永久免费」类措辞零出现。

社媒 provider-routed URL 逐类价目简表（#253 事实修正，核日期 2026-12-08）：

| 目标类型 | credits/URL |
| --- | --- |
| LinkedIn 帖子 / Pulse 文章 | 2（回退最高 4） |
| X/Twitter 帖子与主页 | 5 |
| LinkedIn 人/公司主页 | 基础 5–10（高级数据源最高 40） |
| Instagram 主页 | 通常 8（回退最高 50） |
| Instagram 帖子 / reels | 10 |
| TikTok 视频 | 10–30 |

## FC-004 fixtures 卫生

- **要求** 测试 fixture 与样本一律脱敏（合成 key、零真实凭据）；真实端点域 `api.firecrawl.dev` 仅允许出现在生产常量与提取适配层源码，不得出现在 fixture、测试断言表与日志中；fixture 主机名按卫生规则取 `api.firecrawl.invalid`，新样本入 `fixtures.js` `FIXTURE_NAMES` 登记。CI 零真实出网断言（回环锁定断言）不受新增供应商影响。
- **来源** 项目规则（[AGENTS.md](../../../AGENTS.md) 凭据卫生）；#221 WP-C fixtures 登记义务（对照 FT-009#2 账实差教训）。
- **验收** 静态扫描 fixture/test 目录零命中真实端点域（ft-oracle-no-outbound 域名纪律白名单校验通过）；`FIXTURE_NAMES` 含新样本；`npm test` 离线全绿。

## 设计决定

- 同 key 双能力：一把 `fc-` key 同覆盖搜索与提取；搜索目录凭据映射（`KEY_ENV_BY_TYPE`）新增 `firecrawl → FIRECRAWL_API_KEY`，fetch 类型映射（`FETCH_KEY_ENV_BY_TYPE`）新增 `firecrawl-scrape → FIRECRAWL_API_KEY`，同名环境变量、零新凭据命名空间（FT-007 共 key 口径；`FIRECRAWL_API_KEY` 入 `TRUSTED_ENV_KEYS` 白名单随三镜像同步）。
- v2 端点为 2026-12-08 核实时点的版本路径（`/v2/search`、`/v2/scrape`）；端点与请求体、回报映射的演进由提取商适配层吸收（DR-6、FT-009 修订注「第四件」），`chain.js` 不再出现供应商端点硬编码。
- Firecrawl 条目同时具有搜索与提取资格，「用于 fetch」是条目上的开关而非独立面板条目类型；`firecrawl-scrape` 只是提取链内部枚举值，不出现在「添加搜索工具」选择器中。
- 免费额度准入（FT-009 门槛①）与终址回报（门槛②）的入选论证记录于 #221 DR-1 调研；Exa Contents/Jina Reader 暂缓的对照结论见 [fetch-takeover.md](fetch-takeover.md) 开放问题 6。
