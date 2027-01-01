# GitHub 协作

## 分支与 PR

远程地址为 `https://github.com/AMindFlow/dsh-fleetseek.git`，默认分支为 `main`。空远程建立初始 `main` 后，所有变更从最新 `main` 切短分支，如 `feat/123-openai`，通过 PR 回到 `main`。在仓库中保护 `main`，启用 PR 审阅及已落地的相关检查，限制直接推送和强推。 [GitHub Flow](https://docs.github.com/en/get-started/using-github/github-flow)

每个工作包对应一个 Issue、一个分支、一个 PR。打开 PR 时关联 Issue、规格编号和前置依赖，记录实际验证及缺口。评审基于当前提交，处理阻塞意见后默认 squash 合并，随后删除主题分支。完整兑现 Issue 时使用 `Closes #编号`，只完成部分时引用 Issue 并保留其后续工作。tag 和 Release 来自已验收的 `main` 提交。

### 并行 worktree 与 node_modules 共享（仓内约定）

并行工作包使用独立 worktree；worktree 的 `node_modules` 以符号链接共享主 checkout——在 worktree 根执行 `ln -s ../dsh-fleetseek/node_modules node_modules`。主 checkout 的 `node_modules` 必须是真实目录：曾出现自指符号链接环导致 `require` 全挂，以 `npm install` 修复。本地 `main` 分支被其他 worktree 占用时，先在该 worktree 释放：`git -C <占用worktree> checkout --detach`。此约定用的符号链接**不得入库**：#378 起 `.gitignore` 以无尾斜杠 `node_modules` 形态忽略（目录与链接一并命中；根因＝`568d622` 曾把符号链接带入版本控制，当时 `.gitignore` 尾斜杠目录形态不命中链接）。本条只述约定，`.gitignore` 改动本体由 #378 承载。

## 回归锁定测试（bug 修复 PR 门禁）

本条由 [#176](https://github.com/AMindFlow/dsh-fleetseek/issues/176) 立，实证教训为 #120：当时只修被抓住的 bing/exa 两家，测试台 `test/px-phase-attribution.test.js` 只纳入了当时已修好的三家，此后两轮全量测试全绿加专项复核均未发现 openai/gemini/deepseek 上结构相同的实现所带的同类缺陷，直到 2026-12-01 才由不了解实现的独立复审发现并立为 [#174](https://github.com/AMindFlow/dsh-fleetseek/issues/174)。自动化全绿只覆盖被纳入测试台的实现，「修过＝没测到的都不存在」不成立。

1. bug 修复 PR 必须新增**先红后绿的回归锁定测试**：修复前先让测试以修复前的行为复现缺陷（红）并留下红态记录，修复后转绿；或在交付记录附红绿两态实证。只改实现不加测试的 bug 修复不得合入。
2. 缺陷属「规则应对全体实现／写路／入口一致适用，实际部分缺失」类（如适配器矩阵、保存写路矩阵、触发码×路由矩阵）时，回归锁定测试必须把所有结构相同的实现一并纳入测试台，覆盖**全矩阵**；未覆盖格显式 SKIP 并注明理由，不得在测试台默默缺席。
3. 回归锁定测试的命名或文件头注释标注来源 Issue 号（现行实例：`test/px-phase-attribution.test.js` 头行标 #120），使「哪条缺陷由哪个测试格锁定」可反查。
4. bug 修复 PR 在交付记录模板（[.github/pull_request_template.md](../../.github/pull_request_template.md)）的「回归锁定测试/矩阵覆盖」栏写明：测试文件与反查编号、矩阵覆盖格清单、SKIP 理由、红绿实证；非 bug 修复 PR 该栏注明「不适用」。

本条第一个执行案例为 [#174](https://github.com/AMindFlow/dsh-fleetseek/issues/174) 的修复（在 `px-phase-attribution` 测试台补上 openai/gemini/deepseek-search/deepseek-agentic-search 四个矩阵格，并加反向断言防止过度收紧），红绿实证见其交付记录。此句是一次性存量自查记录，不对其他 PR 构成持续义务。

## Agent 协作

1. 由 Qwen3.8 Flash High 担任 lead 并启动 agent 团队。Lead 只负责分工、审阅、跟踪阻塞和汇总交付。Oracle、实现和验证由所分派的 subagent 完成。
2. 先由独立的 GPT-6 Luna High subagent 编制测试 Oracle，依据规格明确可观察的预期和验证方法。Lead 审阅并通过 Oracle 后才分派开发。如果工作无需测试或测试无法执行，Lead 记录理由和验证缺口后可以跳过 Oracle。
3. 由 Haiku 5.5 High subagent 按已审阅的 Oracle 和规格实施，并记录自测结果。
4. 开发完成后，Lead 跟踪 GitHub 上的自动 GPT 审阅及其对应提交。审阅整改限于 P0 和影响主体功能的 P1，由开发 subagent 修复后复验。其余审阅意见在交付时列出影响并交由用户裁决。自动审阅未返回时标记为待审，继续遵守仓库已有的 PR 门禁。

## GitHub Projects

AMindFlow 组织的 [dsh-fleetseek Project #1](https://github.com/orgs/AMindFlow/projects/1/views/1) 已关联此仓库。用仓库 Issue 承载工作包，Issue 的 `Blocked by` 表示执行依赖。工作包按 [DAG](../project/development-dag.md)登记。之后负责人、进度、优先级和运行中的依赖在 GitHub 维护，仓库文档保留技术契约与里程碑。 [GitHub Issue dependencies](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-issue-dependencies)

| 字段或视图 | 用途 |
| --- | --- |
| `Status` | `Inbox` 待分诊 → `Ready` 已定义范围并且可以开工 → `In progress` → `In review` → `Done` 已结案 |
| `Priority` | `P0` 当前里程碑门槛，`P1` 后续；待分诊可以留空 |
| `Assignees`、`Milestone` | 当前负责人和目标里程碑，首版使用路线图指定的里程碑 |
| `Board` | 按 `Status` 分列的看板 |
| `Triage`、`Roadmap` | 登记工作包时配置筛选 `Inbox` 的表格和按 `Milestone` 分组的表格 |

用 Projects 内置自动化从本仓库 auto-add `is:issue is:open`，新加入项默认 `Inbox`，Issue 关闭后转 `Done`。首次启用时导入已有的待处理 Issues。重新打开的 Issue 回到 `Inbox` 重新分诊。以一个测试项核对自动入板、状态迁移和依赖显示。 [自动添加 Items](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/adding-items-automatically) · [内置自动化](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-built-in-automations)

## 用户 Issues

1. 用户在 GitHub 的 `Issues` → `New issue` 页面填写缺陷或功能建议表单，也可以选 `Blank issue`，直接用普通文本或 Markdown 描述。仓库维护者在 [.github/ISSUE_TEMPLATE](../../.github/ISSUE_TEMPLATE/) 用 YAML 配置表单和空白入口，两种方式提交的 Issue 都进入分诊。缺陷可附 dsh 和插件版本、代理模式、可公开的复现步骤、预期及结果，诊断信息需脱敏。 [GitHub 创建 Issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-repository)
2. 分诊时核对重复项和已有规格，确认是否可复现及是否需要用户补充。重复项关联原 Issue 后关闭。行为变更先写规格和验收条件，再排优先级。阻塞任务留在约定的依赖上，前置完成后进入 `Ready`。
3. 问题若需多个可独立合并的工作包，保留用户 Issue 与对应工作包 Issue 的关系，各工作包在自己的 PR 记录验收。用户 Issue 在承诺的行为可验证后结案，并关联修复 PR 或可用版本。
