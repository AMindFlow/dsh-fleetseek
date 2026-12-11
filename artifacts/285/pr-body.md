## Issue 与规格

Refs [#285](https://github.com/AMindFlow/dsh-fleetseek/issues/285)。范围仅为 Exa `/contents` fetch 准入最终结论；#286 调用记录辨识度方案不在本 PR。

规格：[EXA-003 当前公开契约复核与绕道矩阵](../../docs/specs/draft/exa.md#exa-003-当前公开契约复核与绕道矩阵2852026-12-12)、[EXA-004 结论与复核边界](../../docs/specs/draft/exa.md#exa-004-285-结论与复核边界)，以及 [FT-005](../../docs/specs/draft/fetch-takeover.md#ft-005-ssrf-边界与重定向逐-hop-过闸)、[FT-008](../../docs/specs/draft/fetch-takeover.md#ft-008-传输预算与结果映射)。

## 变更与验收

- 在 [exa.md](../../docs/specs/draft/exa.md) 记录结论：当前不接入 Exa fetch、不列为 0.4.2 实施项；公开契约无材料变化时不逐版重复重审或实调。
- EXA-003 绕道矩阵明确区分 `/contents` 单请求多 URL 与异步 Batch API；Batch 仅支持 `POST /search`、`POST /agent/runs`，不接受 `/contents`，其子项没有新增成功目标页最终 URL 或目标页 HTTP 状态。
- Snapshot、Answer、Agent 的比较基于其文档正文和 OpenAPI 响应 schema：分别核对 `snapshotAsOf` 存档语义、`AnswerResponse.answer`/`citations[]`、`AgentRun` 生命周期与 `AgentRunOutput`/`AgentCitation`，不是仅凭导航页 HTTP 200。
- OpenAPI 记录 Exa canonical schema `https://exa.ai/docs/exa-spec.yaml`，并钉固到 GitHub `exa-openapi-spec.yaml` commit `6c08aa3945437992d676abc04f5971c51923ef37`（2026-10-21；[永久链接](https://github.com/exa-labs/openapi-spec/blob/6c08aa3945437992d676abc04f5971c51923ef37/exa-openapi-spec.yaml)）。于 2026-12-12 查询其文件提交记录并核对 `ContentsResponse`、`ContentsOptions`、`SearchResultOutput`、`AnswerResponse`、`AgentRun`/`AgentRunOutput`/`AgentCitation`、`Batch` schema。
- EXA-004 未来复核触发允许供应商新增字段，或明确改变现有字段语义（例如文档保证已有 `results[].url` 表示成功目标页的实际最终 URL）；均须同时保证目标页 HTTP 状态，不要求必须新增字段。
- 在 [roadmap.md](../../docs/project/roadmap.md) 记录 #285 已得“不接入”最终结论和 #286 仍为候选，并链接 [EXA-004](../../docs/specs/draft/exa.md#exa-004-285-结论与复核边界)。
- **独立审查**：结论提交 `a7bc196` 无 P0/P1；P2 指出的 Batch 区分、既有字段语义触发、canonical schema/永久链接和 roadmap 收口均已在当前提交修订，现提交待复核。
- **实际验证**：`git diff --check` 通过；逐页阅读当前 Snapshot、Answer、Agent、Batch 官方 Markdown 文档正文，并检查上述钉固 OpenAPI schema。当前分支为 `spike/285-exa-conclusion`；变更限于本工作包文档与交付记录。
- 代码测试/运行时测试不适用：本 PR 仅改规格、路线图和交付记录，未改实现代码；没有调用 Exa API、使用凭据或新增目标站 HEAD/GET 探测。历史 #276 运行证据仅按规格原样保留，未作为本轮实测。

## 钉固测试/矩阵覆盖

不适用：文档/决策变更，不是 bug 修复或实现改动。

## 未验证项和风险

- 未进行 Exa 付费/实时 API 验证；当前判定边界是公开文档与已钉固 OpenAPI 契约，不声称已观测当前运行时响应。
- 若 Exa 后续公开契约材料性变化，并明确保证成功目标页的实际最终 URL 与目标页 HTTP 状态（可通过新字段或已有字段明确语义提供），应另立 Issue 复评；正常 release 不自动重开本结论。
- #286 仍是候选，未在本 PR 实施。
