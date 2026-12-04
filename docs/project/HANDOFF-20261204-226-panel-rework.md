# 交接：#226 搜索记录面板返工（2026-12-04，Qwen4 新会话接手）

> 上一会话（Qwen3.8 路由）无法派 `Qwen4-35B-A3B`（本会话 provider 授权只有 masterbee/Qwen3.8 两型与 openai/luna、sol）。用户直令：新开会话（Qwen4-35B-A3B 实现通道）接手本包。

## 一句话任务

按 **#226**（GitHub issue 在案，含用户原话）把 v0.3.7 已实现的搜索记录面板从「表格逐条原地展开」改版为 **限高流水列表＋详情跳转两态**；规格与 Oracle 已修订并推送在分支上，实现未动。

## 当前事实位（新会话开工前先独立核验）

- 仓库 `AMindFlow/dsh-fleetseek`；main=`155f17a`（**v0.3.7 待发布态**：#218 面板 v1＋#224＋版本 bump＋升级文档节；CI 绿，全量 1599/1582/0/17）。
- 工作分支：`feat/226-search-log-ui`（**仅本地未推 origin**——用户直令本包暂不推 GitHub，本地新会话接手），worktree `../dsh-fleetseek-wt/226`（node_modules 软链已建）。该分支已含**规格/Oracle 修订提交 `c29397e`**：`docs/specs/draft/search-history.md` SRH-005 两要求段＋验收 2/2a/3 改版；`search-history-oracle.md` O-SRH-005-2 重写＋新增 O-SRH-005-10/11/12＋§2 修订注（「展开」全文=进详情视图）。**汇总数 9→12 与「100 用例」字样尚未同步**（汇总行在 oracle 尾部表 SRH-005 行；一并改）。
- 桌面正式 profile 现装 **0.3.7-rc**（tarball 直装覆盖，备份 `~/.dsh/profile-backups/desktop-037-pre/dsh-fleetseek-0.3.6`）。#226 合入后要重装新 rc 再目检（配方见下「合入后」）。
- 发布停在目检闸门：`artifacts/release-037-eyeball-checklist.md` 与目检树 `../dsh-fleetseek-visual-037-155f17a` 因 #226 即将作废——合入后按新 tip 重做（tarball、树哈希清单 275 行、checklist 三件套全重生成），旧授权不继承。

## 改版要点（规格为准，此处是导读）

- 流水区=**限高滚动容器**（max-height 内联样式，列册）；行=时刻、q 单行（CSS ellipsis）、**最终供应商**（末个 `code==="OK"` 跳的条目名闸后值；无 OK 跳显示「—」；三态各有钉）、终态徽标、「详情」按钮。
- 「详情」→ 区块内两态切换（非弹窗）：左上「返回」先于内容节点；详情=存储记录全貌逐字段等值（逐跳：名/type/code/reason 条件在场/ms/路径词/out/池位次）。**纯局部态**：详情全程零 describe、零 mutate、零 timer；三刷新时刻（打开/保存后/手动刷新）回列表态。
- 聚合卡保留但**废内联展开**（逐跳唯一入口=详情）；披露三句、开关行、刷新、清空确认（含 confirmDialogRef 焦点家族）零回退。
- 冻结正字面六→八：＋「详情」「返回」。
- 改动面预期集中 `src/client-entry.js` searchlog 区＋面板/聚合测试（`test/searchlog-panel-218.test.js`、`test/searchlog-agg-218.test.js` 展开锚部分、`test/helpers/settings-panel-v02.js` ROLE 增格）。**数据层 `search.js`/`index.js`/`constants.js`/`host-log.js`/`transport.js` 预期零 diff**（详情用的存储字段本就在 describe 投影里）；若实现声称需要动数据层，先停下问 lead 裁决。

## 实施派单（照 #218 先例）

1. 派单书仿 `artifacts/agy/218-dispatch.md` 写法（契约面=上面规格两文件最新原文＋实装要点＋红线）；实现代理用本会话放行的 Qwen4 路由（subagent，独立上下文，给全路径与规格原文引用）；审阅=净室另派（`openai/gpt-6.1-sol` high，brief 仿 `artifacts/agy/218-review-brief.md`，diff base=main..HEAD）。
2. 纪律：先红后绿（O-SRH-005-2 重写先红、10/11/12 新格先红）、锁文件零 diff（FB-002/PX-007/POOL-006/ft-209/logger-wiring 等）、隐私双层零回退、危险弹窗与焦点家族零回退、全量三计数入账、`#176` SKIP 口径。
3. PR：`Closes #226`，正文含六项矩阵与红绿计数；squash 合并（无 CI 破不能 `--admin`；gh 评论正文一律 `cat <<'EOF'`）。

## 合入后（同一会话或再交接）

1. `npm test` 三计数入账 → 装新 rc 到 desktop：`npm pack`（新 tip worktree）→ `rm -rf ~/.dsh/profiles/desktop/node_modules/dsh-fleetseek && tar xzf <新tgz>` 解包覆盖 → 请用户重启宿主目检。
2. 重做目检三件套：新目检树（worktree checkout 新 tip）＋275 文件哈希清单＋checklist（模板 `artifacts/release-037-eyeball-checklist.md`）；外发序四渠道**停等维护者本人对新树目检放行**（npm OTP 维护者本人跑；主会话不得代登录）。
3. roadmap 状态行与 releases/v0.3.7.md 在放行外发完成后补写。

## 通用坑（上一会话实测）

- 主仓 `pnpm install` 禁止（profile lockfile 滞后）；node≥24 直接跑 `npm test`（约 26s）。
- 主会话不亲自编码；规格文档改动由 lead 执笔；「实现后反向放宽测试」是审阅 P0 项。
- 宿主冲突 wire：RemoteError `details.{ns,expected,actual}`（已核验，勿再改 `errRevisionOf`）。
