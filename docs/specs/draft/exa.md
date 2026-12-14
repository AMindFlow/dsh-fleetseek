# Exa Search API

## EXA-001 请求与来源

- **要求** Exa 条目被尝试时须向 `https://api.exa.ai/search` 发一次 POST，使用 `x-api-key` 鉴权。请求发送当前查询，采用 `type: "auto"` 和 highlights。宿主提供结果上限时在该类型支持范围内发送 `numResults`。按 `results` 顺序映射 `url`、`title` 和可用的高亮文本。
- **要求** 有效 `results: []` 为无结果。缺失、不合法或全部无效来源的结果为响应失败，认证、额度、限流和取消遵守[降级规格](fallback.md)。设置选项须注明费用随 Exa 搜索和内容用量计算。
- **来源** [用户补充的 Exa 要求 R11](../../project/requirements.md)。 [Exa Search API](https://exa.ai/docs/reference/search)
- **验收** 用替身核对单次请求的鉴权、查询、结果数和内容参数。用有序结果、空数组、报错和坏结构样本验证来源和降级。

## Contents 实测量（#276，核日期 2026-12-09）

本节记录是否具备作为新增 fetch 提取商的准入证据；不改变搜索适配器行为。门槛原文见 [fetch-takeover.md FT-009 修订注](fetch-takeover.md#ft-009-首期提取商范围与接口预留)：终址能力须同时回报实际落点 URL 与页面 HTTP 状态，供 [FT-005](fetch-takeover.md#ft-005-ssrf-边界与重定向逐-hop-过闸) 终址校验与 FT-008 映射使用。

### EXA-002 /contents 回报字段与门槛②裁决

- **要求** 新增 Exa fetch 路径前必须重新验证供应商当前 `/contents` 响应：成功页面须可获得实际落点 URL 与页面状态；不得把请求 URL 的回显当成最终 URL，也不得把 Exa API 自身 HTTP 状态当成目标页面状态。本次证据未满足门槛②，故关闭当前引入方向，0.4.1 不含 Exa fetch 路径。
- **来源** [Issue #276](https://github.com/AMindFlow/dsh-fleetseek/issues/276)（2026-12-09 实机批准与裁决）；官方 [Contents API](https://docs.exa.ai/reference/contents)、[Get Contents API reference](https://docs.exa.ai/reference/get-contents) 与 [Error Codes](https://docs.exa.ai/reference/errors)，核日期 2026-12-09。
- **验收** 对照官方 schema 和脱敏实测样本逐字段核验：`results[].url` 是否为真实落点、是否有 `finalUrl`、页面状态码字段是否出现在成功页回报；只有两项能力均可实证时才判门槛②通过。

官方文档读数与本次实测量：

| 字段/语义 | 官方文档读数（核日期 2026-12-09） | 实测量（`POST /contents`） | 可作 FT-005 终址校验依据？ |
| --- | --- | --- | --- |
| `results[].url` | 示例中与请求 URL 相同；文档未定义其为最终落点 | 两次单 URL 成功调用均逐字回显输入 URL（`http://github.com/`、`http://www.github.com/`）；第二目标另经无凭据 HEAD 确认为 HTTP 301→HTTPS，第一目标 HEAD 探测为 503、未据此主张其跳转行为 | 否；观测为请求 URL 回显，不能证明最终落点 |
| `finalUrl` / 等价终址字段 | Contents 响应示例与字段说明均未列出 | 成功响应中无此字段 | 否 |
| `statuses[]` | 示例字段为 `id`、`status`、`source`；成功示例无页面码 | 成功响应字段为 `id`、`status`、`source`，`status` 为 `success` | 否；状态只说明提取任务结果 |
| `responseCode` / `statusCode` / 页面码 | 未定义成功页的通用页面状态码。错误文档只在 `statuses[].error.httpStatusCode` 的页面失败示例中给出目标 HTTP 码 | 两次成功响应均无 `responseCode`、`statusCode`、`httpStatusCode` 字段；HTTP 200 是 Exa API 响应码，不是目标页状态 | 否；失败专属字段不能覆盖成功页面 |
| API/页面错误 | API 错误响应示例为 `requestId`、`error`、`tag`；页面抓取失败位于 `statuses[].error`，示例含 `tag` 与 `httpStatusCode` | 本次未额外触发失败响应；文档形合成 fixture 见 `exa-contents-doc-error.json` | 否；不构成对成功页的终址或页面码保证 |

**实调记录。** 两次 Exa API 调用均返回 HTTP 200、未重试；每次仅请求一个 URL，body 为 `urls`、`text: { maxCharacters: 80 }`、`maxAgeHours: 0`（按官方当前请求 schema 强制实时抓取）。目标分别是 `http://github.com/` 与 `http://www.github.com/`，用于观察 HTTP 重定向语义；无凭据 HEAD 探测确认第二目标返回 301 并指向 `https://www.github.com/`（首目标 HEAD 探测返回 503，故不用于论证跳转）。Exa 对第二个已确认重定向的目标仍将 `results[].url` 原样回显输入 URL；两次成功响应都没有实际终址字段或目标页面状态码。字段形状样本为合成文档样本及人工脱敏的实测样本：[成功文档形](../../../test/fixtures/exa-contents-doc-success.json)、[页面错误文档形](../../../test/fixtures/exa-contents-doc-error.json)、[实测脱敏形](../../../test/fixtures/exa-contents-live-redacted.json)。原始响应留在本机 `/tmp`，没有进入仓库；脱敏样本剔除 `requestId`、`costDollars`、搜索耗时与页面正文/真实 URL，仅保留字段形状和 URL 回显关系。

**门槛②结论：不达标。** `results[].url` 的实测行为是请求 URL 回显，不是可验证的最终落点；成功页面没有可用的页面 HTTP 状态字段。失败态 `statuses[].error.httpStatusCode` 是局部失败信息，不能替代成功页状态。因此不能用于 FT-005 的最终 URL 终址校验，也不能满足 FT-008 页面码映射；该方向留痕关闭，0.4.1 不含 Exa fetch 路径。若未来供应商提供并验证成功页的真实落点与页面状态，另开实现 issue 按四件扩展：fetch 类型常量 `exa-contents`、适配文件、供应商规格文档行、提取商适配层适配器；公共注册、SSRF 校验、预算/取消、终址校验与凭据边界不因 Exa 单独改写。

**OQ6 Exa 分支结案注记建议（由 lead 合口；本文件不修改 `fetch-takeover.md`）：**「#276 已完成 Exa `/contents` 实测（核日期 2026-12-09，2 次成功调用）：`results[].url` 在 HTTP→HTTPS 重定向目标上仍回显请求 URL；成功响应不含最终落点字段或页面状态码，错误态 `statuses[].error.httpStatusCode` 仅覆盖失败页面。门槛②不达标，Exa fetch 方向关闭，0.4.1 不含 Exa fetch 路径。Jina Reader 仍按各自实测结案，不由本次结果代决。」

## EXA-003 当前公开契约复核与绕道矩阵（#285，2026-12-12）

- **要求** Exa fetch 只有在供应商可证明地提供「目标页成功后的实际最终 URL」与「目标页 HTTP 状态」两项时才可过 [FT-005](fetch-takeover.md#ft-005-ssrf-边界与重定向逐-hop-过闸) 终址校验及 [FT-008](fetch-takeover.md#ft-008-传输预算与结果映射)。本条仅以当前公开文档和 OpenAPI 契约判断路径可否满足，不将 Exa API 响应码、`statuses[].status` 或错误态专属字段当作成功目标页的证据。
- **来源** [Issue #285](https://github.com/AMindFlow/dsh-fleetseek/issues/285)（2026-12-11 直令）；Exa [Contents API reference](https://exa.ai/docs/reference/get-contents)、[Search API reference](https://exa.ai/docs/reference/search)、[Error Codes](https://exa.ai/docs/admin/error-codes)、[API Deprecations](https://exa.ai/docs/reference/deprecations)、[Changelog](https://exa.ai/docs/changelog#may-22-2025)、[Snapshot guide](https://exa.ai/docs/search/snapshot.md)、[Answer reference](https://exa.ai/docs/reference/answer.md)、[Agent guide](https://exa.ai/docs/agent/quickstart.md)、[Create Agent run](https://exa.ai/docs/reference/agent-api/create-a-run.md)、[Get Agent run](https://exa.ai/docs/reference/agent-api/get-a-run.md)、[Batch API](https://exa.ai/docs/reference/batches/create-a-batch.md)。文档内容核对日：2026-12-12。
- **OpenAPI 版本锁定** Exa 文档指定的 canonical OpenAPI schema 为 [`https://exa.ai/docs/exa-spec.yaml`](https://exa.ai/docs/exa-spec.yaml)；本次 revision pin 为 GitHub mirror `exa-openapi-spec.yaml` 的 Exa Public API 2.0.0 commit `6c08aa3945437992d676abc04f5971c51923ef37`（提交日 2026-10-21，[永久链接](https://github.com/exa-labs/openapi-spec/blob/6c08aa3945437992d676abc04f5971c51923ef37/exa-openapi-spec.yaml)）。2026-12-12 以 GitHub API 查询该文件最新提交记录，固定本次所审 revision；核对 schema：`ContentsResponse`（`statuses[].status` 与仅在 error 状态出现的 `statuses[].error.httpStatusCode`）、`ContentsOptions`、`SearchResultOutput`、`AnswerResponse`、`AgentRun`/`AgentRunOutput`/`AgentCitation`、`Batch`。
- **验收** 逐条检查直接 `/contents`、Search 内嵌 contents、Search→Contents、批量 URL、缓存/实时抓取控制及其他 Exa API 形态；只在当前契约显式具备两项门槛时判为绕过成功，并将历史实调与本次文档核对分开记账。

截至 2026-12-12，当前公开契约仍未给 `results[].url` 下「已跟随重定向的实际落点」定义；Contents 的 per-URL `statuses` 只给 `success`/`error` 等任务结果，且目标 `httpStatusCode` 仅在 `statuses[].error` 中定义。Exa 的 changelog 说明 `/contents` 改为逐 URL status、接口 HTTP error 只用于内部问题；因此 HTTP 200 与某 URL `status: "success"` 都不是源页面状态码。Search 可嵌套 contents，但响应仍未承诺终址/目标页码。新鲜度选项能影响用缓存还是 livecrawl，不能补出上述字段。与 #276 的公开契约相比，这些字段/语义否决点未见实质改变。

| 候选路线 | 当前公开契约 / 可见证据 | 对两项硬门槛的判定 |
| --- | --- | --- |
| 直接 `POST /contents`，给 `urls[]` 或 Exa `ids[]` | `results[]` 文档化 `url`，但未定义为重定向终址或保证回报实际落点；`statuses[]` 以请求项 `id` 逐项给任务状态。仅失败项的 `statuses[].error.httpStatusCode` 是抓取源错误码；成功项没有目标页面状态字段。历史 #276 另实证：带已确认 HTTP→HTTPS 重定向的输入仍在 `results[].url` 回显请求 URL。 | **不通过**：无成功终址契约、无成功页面码。用 `ids[]` 代替 `urls[]` 不改变响应合同。 |
| `POST /search`，将 contents 参数内嵌 | Search 返回搜索结果的 `url`，contents 能附带抽取正文/高亮；没有实际重定向落点或目标页 HTTP 状态字段。Search endpoint 自身的 2xx/错误码仍只描述 API 请求。 | **不通过**：结果 URL 是搜索来源地址，不是已验证的 fetch 终址；不回报目标页面状态。 |
| `POST /search` → `POST /contents`（把 search 的 `url` 或 `id` 送入 contents） | 两个 API 响应串接可补内容读取，不会产生独立的 redirect/final-URL 或成功页 status 字段；Search 的 `id` 是 Exa 文档标识，不是终址证明。 | **不通过**：两次调用不等于 HTTP 重定向链证据。 |
| `/contents` 多 URL 批量提交，按 `statuses[]` 拆分/重试 | 文档支持 `urls[]`/`ids[]` 一组最多 100 项及 per-URL 状态；`statuses[].id` 用于对应请求项。分批、并发、重试只改善调度/错误隔离，不扩展单 URL 结果字段。 | **不通过**：这是单次 `/contents` 请求内多 URL，不是异步 Batch API；批量提交不增加成功终址或目标页 HTTP 状态。 |
| 异步 `POST /batches` | 官方 Batch guide 限定每个子项为 `POST /search` 或 `POST /agent/runs`，不接受 `POST /contents`；`Batch` schema 返回批次生命周期状态、计数及完成后结果文件 URL，子项继续使用其 Search/Agent 响应合同。 | **不通过/非等价替代**：Batch 包装不创建 `/contents` 路线，也不为子项增加成功目标页终址或 HTTP 状态。 |
| `maxAgeHours: 0`、`livecrawlTimeout` 等 freshness/livecrawl 控制 | 控制缓存时效、是否实时抓取和等待时间；文档没有承诺这些选项会返回 redirect hops、最终 URL 或成功源页码。历史 #276 的 `maxAgeHours: 0` 成功响应同样没有这些字段。 | **不通过**：抓取新鲜度不等于结果元数据。 |
| Snapshot、Answer、Agent | 已核对各自契约而非仅导航页：Snapshot 的 `snapshotAsOf` 只从指定时点前的已存版本返回、不抓 live page；`AnswerResponse` 是 `answer`＋`citations[]`（含搜索来源 `url`）；Agent 是异步 `AgentRun`（`status` 描述 run 生命周期），输出 `AgentRunOutput` 的 `text`/`structured`/`grounding` 与 `AgentCitation.url`。这些 schema 描述存档内容、来源引用或任务结果，没有为成功目标页定义实际最终 URL 和目标 HTTP 状态。 | **不通过/非等价替代**：run/task 成功状态、Snapshot 存档 URL 或引用 URL 不能冒充目标 fetch 证据。 |
| Exa 返回正文后由本插件另行对原 URL 发 HEAD/GET、手动跟随 | 不属于 Exa 响应契约；目标页若由本地 HTTP 客户端另抓，才可能获得由该客户端观察的跳转与状态。 | **不作为 Exa 绕道**：将引入独立网络/凭据、SSRF 逐 hop、代理、预算、取消及内容一致性问题，须另立架构需求，不能记为 Exa 已满足门槛。 |

### EXA-004 #285 结论与复核边界

- **要求** 在 Exa 公开契约没有实质变化的版本中，不得每个 release 重复重审或发起实调；只有 Exa 发布材料性的公开契约变更，明确保证每个成功目标页的实际最终 URL 与目标页 HTTP 状态（不是 Exa API 状态，也不是失败专属码），才另立 Issue 重新评估。两项能力可由新增字段提供，也可由公开契约明确改变现有字段的语义提供（例如明文保证现有 `results[].url` 是跟随重定向后的最终 URL）；不要求必须新增字段。该关闭只针对当前 Exa `/contents` fetch 引入路径，不代表对未来新契约作永久否定。
- **来源** [Issue #285](https://github.com/AMindFlow/dsh-fleetseek/issues/285) 与 lead 2026-12-12 裁决；见 EXA-003 当前公开文档链接。
- **验收** 审阅者可从 EXA-003 的矩阵逐路复核没有任何 Exa-only 路径同时满足两项门槛，并能区分历史实测、当前文档读数及未验证事实；若未来公开契约明确保证现有字段（无需新增字段）或新增字段同时提供成功目标页的实际最终 URL 和目标页 HTTP 状态，则另立 Issue 重新评估；正常 release 不再重复启动本研究。

**最终结论（2026-12-12）：不接入 Exa fetch，不列为 0.4.2 实施项；按当前公开契约将此方向关闭，不做逐版重问。** EXA-003 是公开文档复核，不是新的 API 实调：本轮没有调用 Exa API、没有用凭据、没有新增目标站 HEAD/GET 探测，也没有产生新的运行时响应证据。#276 的 2026-12-09 两次成功 `/contents` 调用及当时对 `http://www.github.com/` 301→HTTPS 的无凭据验证仅属历史证据；不可描述成 2026-12-12 实测。若 Exa 日后公开合同明确保证两项能力（通过新增字段或既有字段语义均可），另立 Issue 并按当时授权做隔离验证；不自动重开本 Issue、不回填当前 release 实调预算。
