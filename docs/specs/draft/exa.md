# Exa Search API

## EXA-001 请求与来源

- **要求** Exa 条目被尝试时须向 `https://api.exa.ai/search` 发一次 POST，使用 `x-api-key` 鉴权。请求发送当前查询，采用 `type: "auto"` 和 highlights。宿主提供结果上限时在该类型支持范围内发送 `numResults`。按 `results` 顺序映射 `url`、`title` 和可用的高亮文本。
- **要求** 有效 `results: []` 为无结果。缺失、不合法或全部无效来源的结果为响应失败，认证、额度、限流和取消遵守[降级规格](fallback.md)。设置选项须注明费用随 Exa 搜索和内容用量计算。
- **来源** [用户补充的 Exa 要求 R11](../../project/requirements.md)。 [Exa Search API](https://exa.ai/docs/reference/search)
- **验收** 用替身核对单次请求的鉴权、查询、结果数和内容参数。用有序结果、空数组、报错和坏结构样本验证来源和降级。

## Contents 实测量（#276，核日期 2026-12-09）

本节记录是否具备作为新增 fetch 提取商的准入证据；不改变搜索适配器行为。门槛原文见 [fetch-takeover.md FT-009 修订注](fetch-takeover.md#ft-009-首期提取商范围与接口预留)：终址能力须同时回报实际落点 URL 与页面 HTTP 状态，供 [FT-005](fetch-takeover.md#ft-005-ssrf-边界与重定向逐-hop-过闸) 终闸与 FT-008 映射使用。

### EXA-002 /contents 回报字段与门槛②裁决

- **要求** 新增 Exa fetch 腿前必须重新验证供应商当前 `/contents` 响应：成功页面须可获得实际落点 URL 与页面状态；不得把请求 URL 的回显当成最终 URL，也不得把 Exa API 自身 HTTP 状态当成目标页面状态。本次证据未满足门槛②，故关闭当前引入方向，0.4.1 不含 Exa fetch 腿。
- **来源** [Issue #276](https://github.com/AMindFlow/dsh-fleetseek/issues/276)（2026-12-09 实机批准与裁决）；官方 [Contents API](https://docs.exa.ai/reference/contents)、[Get Contents API reference](https://docs.exa.ai/reference/get-contents) 与 [Error Codes](https://docs.exa.ai/reference/errors)，核日期 2026-12-09。
- **验收** 对照官方 schema 和脱敏实测样本逐字段核验：`results[].url` 是否为真实落点、是否有 `finalUrl`、页面状态码字段是否出现在成功页回报；只有两项能力均可实证时才判门槛②通过。

官方文档读数与本次实测量：

| 字段/语义 | 官方文档读数（核日期 2026-12-09） | 实测量（`POST /contents`） | 可作 FT-005 终闸依据？ |
| --- | --- | --- | --- |
| `results[].url` | 示例中与请求 URL 相同；文档未定义其为最终落点 | 两次单 URL 成功调用均逐字回显输入 URL（`http://github.com/`、`http://www.github.com/`）；第二目标另经无凭据 HEAD 确认为 HTTP 301→HTTPS，第一目标 HEAD 探测为 503、未据此主张其跳转行为 | 否；观测为请求 URL 回显，不能证明最终落点 |
| `finalUrl` / 等价终址字段 | Contents 响应示例与字段说明均未列出 | 成功响应中无此字段 | 否 |
| `statuses[]` | 示例字段为 `id`、`status`、`source`；成功示例无页面码 | 成功响应字段为 `id`、`status`、`source`，`status` 为 `success` | 否；状态只说明提取任务结果 |
| `responseCode` / `statusCode` / 页面码 | 未定义成功页的通用页面状态码。错误文档只在 `statuses[].error.httpStatusCode` 的页面失败示例中给出目标 HTTP 码 | 两次成功响应均无 `responseCode`、`statusCode`、`httpStatusCode` 字段；HTTP 200 是 Exa API 响应码，不是目标页状态 | 否；失败专属字段不能覆盖成功页面 |
| API/页面错误 | API 错误响应示例为 `requestId`、`error`、`tag`；页面抓取失败位于 `statuses[].error`，示例含 `tag` 与 `httpStatusCode` | 本次未额外触发失败响应；文档形合成 fixture 见 `exa-contents-doc-error.json` | 否；不构成对成功页的终址或页面码保证 |

**实调记录。** 两次 Exa API 调用均返回 HTTP 200、未重试；每次仅请求一个 URL，body 为 `urls`、`text: { maxCharacters: 80 }`、`maxAgeHours: 0`（按官方当前请求 schema 强制实时抓取）。目标分别是 `http://github.com/` 与 `http://www.github.com/`，用于观察 HTTP 重定向语义；无凭据 HEAD 探测确认第二目标返回 301 并指向 `https://www.github.com/`（首目标 HEAD 探测返回 503，故不用于论证跳转）。Exa 对第二个已确认重定向的目标仍将 `results[].url` 原样回显输入 URL；两次成功响应都没有实际终址字段或目标页面状态码。字段形状样本为合成文档样本及人工脱敏的实测样本：[成功文档形](../../../test/fixtures/exa-contents-doc-success.json)、[页面错误文档形](../../../test/fixtures/exa-contents-doc-error.json)、[实测脱敏形](../../../test/fixtures/exa-contents-live-redacted.json)。原始响应留在本机 `/tmp`，没有进入仓库；脱敏样本剔除 `requestId`、`costDollars`、搜索耗时与页面正文/真实 URL，仅保留字段形状和 URL 回显关系。

**门槛②结论：不达标。** `results[].url` 的实测行为是请求 URL 回显，不是可验证的最终落点；成功页面没有可用的页面 HTTP 状态字段。失败态 `statuses[].error.httpStatusCode` 是局部失败信息，不能替代成功页状态。因此不能用于 FT-005 的最终 URL 终闸，也不能满足 FT-008 页面码映射；该方向留痕关闭，0.4.1 不含 Exa fetch 腿。若未来供应商提供并验证成功页的真实落点与页面状态，另立实现票按四件扩展：fetch 类型常量 `exa-contents`、适配文件、供应商规格文档行、提取商适配层适配器；公共注册、SSRF 闸、预算/取消、终闸与凭据面不因 Exa 单独改写。

**OQ6 Exa 分支结案注记建议（由 lead 合口；本文件不修改 `fetch-takeover.md`）：**「#276 已完成 Exa `/contents` 实测（核日期 2026-12-09，2 次成功调用）：`results[].url` 在 HTTP→HTTPS 重定向目标上仍回显请求 URL；成功响应不含最终落点字段或页面状态码，错误态 `statuses[].error.httpStatusCode` 仅覆盖失败页面。门槛②不达标，Exa fetch 方向关闭，0.4.1 不含 Exa fetch 腿。Jina Reader 仍按各自实测结案，不由本次结果代决。」
