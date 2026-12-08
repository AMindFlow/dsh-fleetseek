# HANDOFF 2026-12-07：v0.3.8 发布配方（发布预备）

发布预备 session 交接给发布执行 session。本文件随 bump PR 入册。**【发布落账注记 2026-12-07：本配方已执行完毕——维护者本人对候选树 `b164064` 直装安装态直令「可以，目检通过…准备发版」（16:41+08），发布树 tag `v0.3.8`（对象 `1ab89763`，解引用与放行树零差）四渠道 16:42–17:0x 外发实测：GitHub Release Latest、npm latest=0.3.8（维护者本人 publish，shasum `110813e7…`；EPRIVATE 教训＝cwd 仓库 package.json 被读入，正确路见台账 §4——剥皮目录内 publish）、索引 PUT commit `a230b198`（commit 级读回＋CDN 已刷新）、渠道两笔完成。四渠道终值、放行原话与全部实操备忘以 [releases/v0.3.8.md](releases/v0.3.8.md) 为准，本文件仅存档价值。本代 worktrees（233oracle/233impl/038prep/ledger038）已清理；回退备份保留于 `~/.dsh/profile-backups/desktop-038-pre/dsh-fleetseek-0.3.7`。】**

## 0. 放行闸门（发版必人工审阅，2026-11-30 用户直令）

- 四渠道（tag/GitHub Release/npm/市场索引）任何写操作前，必须有维护者本人对**将发布的那一棵树**的目检放行；口头放行归属当时所指的树，不跨树继承，笼统语句不得自证为授权。
- 自动化全绿是必要条件，永不是充分条件。CI test=success＋lead 独占全仓复跑（本包基线：main `c5aee19` 全量 1636 格 0 失败 18 显式 SKIP）已入账。

## 1. 本代增量（一行话）

`minBudgetMs` 语义翻正＝保底等待窗口＋总预算自动对齐 Σ 保底（#233，Oracle→agy/hydrogen-high 实现→净室审阅全链在册）＋同形全称句清扫三处（#236）。合入序列：#237（规格）、#238（全称句，Closes #236）、#239（实现＋测试＋用户文档，Closes #233）。

## 2. 目检流程（放行前）

1. bump PR 合入 main 后记录 bump 合入点 sha（下称**候选树**）。
2. 视觉安装态：`git worktree add ../dsh-fleetseek-visual-038-<sha7> <sha>`，目录安装进测试 profile（承 0.3.7 惯例），维护者桌面实机过一遍：重点面＝条目编辑器「最小预算（毫秒）」右侧「?」披露文案与开合、搜索记录 ≤0.3.7 历史流水徽标「跳过（无凭据/预算下限）」回放、正常搜索回归。
3. 放行记录：原话＋时间（+08）＋归属树 sha，入发布记录 §放行。

## 3. 四渠道步骤（放行后，逐项留证）

1. **tag**：`git tag -a v0.3.8 <候选树> -m "v0.3.8"`（annotated，与 0.3.5–0.3.7 同制）；`git push origin v0.3.8`；解引用双验（`git rev-parse v0.3.8^{}` == 候选树）。
2. **GitHub Release**：`gh release create v0.3.8 --latest -t "千帆 FleetSeek v0.3.8" -F <body>`；body 用升级指南 0.3.7→0.3.8 节原文（本 bump 已落）。
3. **npm publish**：**维护者本人终端执行**（历史：主会话 token 不稳/需交互式 OTP）；发布后验证 `npm view dsh-fleetseek version==0.3.8`、latest=0.3.8、文件数与 tarball 校验（本代相对 0.3.7 零新增/零删除文件，预期仍 41 文件；`dist.shasum` 记入发布记录）。
4. **市场索引**：`node scripts/make-market-index.mjs` 生成物料（**meta 新文案已随 #238 入物料源**，无需手改）；PUT `AMindFlow/dsh-plugin-index` 的 `market-index.json`（`0.3.8 → <候选树 sha>`，versions 前置 0.3.8 保留历史槽位含 0.3.3 RECALLED 注记现状）；读回 `parseMarketIndex` 验证输出 `index OK`，记 commit sha。
5. **渠道同步**：官方 Discussion `deepseek-ai/deepseek-harness#14418` 正文回写新版本段（GraphQL 不稳时 REST 兜底）；dshopen `polang233/dsh-plugin-index#830` 追评发布核对。

## 4. 发布后补账（独立 PR，承 #234/#235 先例）

`docs/project/releases/v0.3.8.md` 台账（放行原话、四渠道实测时间戳、shasum、索引 commit、渠道链接）＋ roadmap v0.3.8 行改写为已发布＋后续队列更新。

## 5. 环境纪律（承 HANDOFF-20261204-037 §7）

提交身份 `-c user.name=hongjunbiao -c user.email=hongjunbiao@hongjunbiaodeMacBook-Air.local`；禁 `pnpm install`（lockfile 陈旧）；全量测试 lead 独占跑（并行假红）；`scripts/oracle-style-50.mjs` 禁改禁 grep 全文；gh graphql 间歇 499/Bad Gateway——重试或改 REST。

## 6. 后续队列（发布后 v-next 评估面）

#153 OS 隔离实现版（草案在册）、#221 Firecrawl/fetch 方向、#216 命名议题（冻结待解冻）；#226 类 excel 筛选已按 2026-12-07 用户直令撤出队列（挂账注记在 #226）。
