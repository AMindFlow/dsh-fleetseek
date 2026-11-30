# web_fetch 接管（首期）

默认情况下本插件**不接管** `web_fetch`——抓取由宿主官方直连服务，行为与未安装本插件逐位一致。接管是两步显式开启的功能，开启后你的抓取 URL 会经第三方提取商，属重披露面；本页把「发到哪、发什么、拒绝什么、失败去哪」写清楚。

## 1. 开启与回退（两步）

1. 在本插件设置里打开 `fetchTakeover` 开关，并添加至少一个启用中的 fetch 条目（首期提取类型 `tavily-extract`，必须有 key）。
2. 把宿主 `web` 行的 `fetchProvider` **钉为 `search-chain`**。插件不代写 `web` 行；钉死有两条路：
   - 宿主设置面板的提供方选择器（若宿主版本提供）；
   - 手工编辑 profile：改前**先备份整个 profile 文件**；改 `web` 行时**保留原行其余键与 `!!js` 自定义标签**，只增改 `fetchProvider` 一个值。

**未钉死的显性状态**：开关已开而 `fetchProvider` 未钉为 `search-chain` 时，宿主自动选择会在「官方 `http` 与本插件 `search-chain` 同时可用」时返回 `WEB_PROVIDER_AMBIGUOUS` 错误（提示文案可见）——这是故意的显性失败，不是静默回落到官方。

回退：把开关关掉，**且**撤销钉死（`fetchProvider` 改回 `http` / 删掉该键）。两步都回退后，`web_fetch` 回到宿主官方直连，行为回到未安装插件的基线。只关开关不撤钉死时，宿主 `web.fetchProvider` 仍钉在已不可用的 `search-chain`，行为未回基线（显性状态，非静默回落）。

## 2. 每一次出网发了什么（披露要素）

启用后，每次经提取商的出网按 FT-004 四要素披露（提取商名 / 随发内容 / SSRF 边界 / 兜底语义）：

| 要素 | 内容 |
| --- | --- |
| 提取商 | 首期仅 **Tavily Extract**（`tavily-extract`，需 key；其余提取商不在首期） |
| 随 URL 并发的内容 | 该 fetch 条目的**鉴权头**（Bearer key）与该条目**选定的网络路径**（直连 / `host:port` 代理 / `pac:` PAC，与搜索条目同形；无 OS 级隔离且未显式放行时，`pac:` 路由在零下载零出站即败于 `PAC_ISOLATION_REQUIRED`，见[升级指南](upgrade.md)）；**宿主凭据、宿主 Cookie 一律不携带**，key 只经宿主凭据服务按引用解析，GUI 不回显明文 |
| SSRF 边界 | 发出前过闸，**重定向每一跳都过闸**（含回报 hop 与最终 URL）；`localhost`/私网/环回/link-local/组播/保留段拒绝，原因脱敏可见，被拒路径零出站（详见第 3 节） |
| 兜底语义 | 提取路径终态失败时回落宿主官方匿名抓取（`fetchOfficialFallback` 默认开）；官方闸不含内网限制，与官方「可访问内网和本机」一致（详见第 4 节） |

结果映射：正文一律按 `text` 呈现，100k 字符截断并置 `truncated`；非 2xx 页面状态是结果而非异常。

## 3. SSRF 边界（拒绝什么）

- 发出前 URL 先过闸，**重定向每一跳都过闸**：请求 URL、提取商回报的重定向 hop、回报的最终 URL——任一命中整份结果作废、内容为零，不得先回传内容再警告。
- 拒绝面：`file://`/`gopher://`/`data:`/`javascript:` 等非 http(s) scheme（含大小写与空白变体）、内嵌凭据（`user:pass@`）、超过 2048 字符的 URL、空 host、`localhost` 与 `*.localhost`、环回 / 私网 / link-local（`fe80::/10` 本机接口地址段）/ 组播 / 保留地址段（含十进制、十六进制、八进制、IPv6 压缩与映射形态等等价写法）、以及尽力预解析（DNS）命中上述段的域名。
- 拒绝原因**可见且脱敏**：只呈现规则类别与 scheme，不含 query、fragment、用户名密码或完整路径；被拒路径零网络出站。
- 残余风险披露：提取商侧的解析与重定向不受本机逐 hop 控制（尽力预解析为辅助而非强制），此残余风险按规格保留披露、列入后续强化项。

## 4. 兜底语义（失败去哪）

提取商路径终态失败（全部启用条目失败 / 超时 / 预算耗尽）时，`fetchOfficialFallback`（**默认开**）让抓取改由**宿主官方匿名 fetch** 服务：

- 官方闸只管 http/https、无内嵌凭据、2048 长度——**不含 localhost/私网限制**，与官方「可访问内网和本机」的产品语义一致；
- 目标为**字面环回/localhost** 时：兜底开 → 由兜底服务（环回拨号允许），**零向提取商披露**；兜底关 → 以 `WEB_BLOCKED_URL` 拒绝。其他政策命中（私网/CGNAT/保留/链路本地/组播/广播，字面或 DNS 解析命中）= **政策拒绝，不兜底**（兜底开亦以 `WEB_BLOCKED_URL` 拒绝——官方腿真实 DNS 不受本机控制，兜底不得成为私网出站旁路）；
- URL 干净而提取商侧终态失败（全部启用条目失败/超时）：兜底开 → 由官方腿服务；预算耗尽（`WEB_FETCH_TIMEOUT`）不以零预算拨官方腿；
- 回报闸命中（提取商回报的 hop 或最终 URL 命中私网/环回等）**不兜底**；回报缺最终 URL（协议违例，`WEB_PROVIDER_ERROR`）**不兜底**；
- 非 http(s)（如 `file://`）两路都拒；
- 兜底也失败时报告复合终态，两侧原因同时可见，不隐藏任一侧。

## 5. 你会看到的错误码

| 码 | 含义 |
| --- | --- |
| `WEB_PROVIDER_AMBIGUOUS` | 开关已开但宿主未钉死 `fetchProvider`（官方与本插件同时可用） |
| `WEB_INVALID_URL` | 字符串级非法形态终态拒绝（**空 URL / 解析失败 / 空 host / 超 2048 字符**），**不兜底**——形态是最终裁决面，拒绝即终态 |
| `WEB_BLOCKED_URL` | 命中 SSRF/政策闸（原因脱敏呈现）；**非 http(s) scheme（`file://`/`gopher://` 等，含大小写变体）与内嵌凭据（`user:pass@`）亦为此码**；字面环回/localhost 目标 + 兜底关亦为此码 |
| `WEB_FETCH_TIMEOUT` | 总预算耗尽（含零 attempt 快终态；预算耗尽时官方兜底腿不发起） |
| `WEB_ABORTED` | 任务被取消（提取路径取消直通 / 兜底发起前取消 / 兜底腿在途取消） |
| `WEB_PROVIDER_ERROR` | 提取商响应缺最终 URL（协议违例，**不兜底**）/ 官方兜底腿网络、协议失败 |
| `FETCH_KEY_MISSING` | fetch 条目全无可用 key（零出站） |
| `CHAIN_UPSTREAM_FAILURES` / `CHAIN_NOT_CONFIGURED` | 提取商路径全失败 / 无启用条目 |

## 6. 相关页面

- [快速开始](getting-started.md)：安装与凭据来源。
- [排错指南](troubleshooting.md)：`details.attempts` 读法。
- [升级指南](upgrade.md)：版本间变化。
