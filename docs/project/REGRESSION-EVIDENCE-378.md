# Issue #378 交付记录 — 仓库卫生：node_modules 符号链接脱管＋.gitignore 无尾斜杠匹配

> 反查：`test/repo-hygiene-378.test.js`（头行与两格标 `#378`，#176 登记格式）；先例 [REGRESSION-EVIDENCE-372.md](REGRESSION-EVIDENCE-372.md)／[REGRESSION-EVIDENCE-373.md](REGRESSION-EVIDENCE-373.md)。
> 工作包：#378（仓库卫生，承 Refs #335 worktree 依赖共享约定的文档面）。
> write scope：`test/repo-hygiene-378.test.js`、`.gitignore`（仅 `node_modules/`→`node_modules` 一行）、`git rm --cached node_modules`（只脱管、保留磁盘链接）、本记录。`docs/workflow/github.md` 未动（见 §6）。零触碰 `src/**`、其他测试、`package.json`、`SHA256SUMS`、版本号；零改写历史。
> **规格面：无规格编辑。** 本改动不改任何对外契约／runtime 行为（`files` 白名单、装载接口、凭据边界均不变），仅清版本控制条目与忽略规则形态，按 [docs/specs/AGENTS.md](../specs/AGENTS.md)「实质改动先在 draft/ 确定行为和验收条件」的门槛不适用——无行为/验收变更需固化。

## 1. 现象与根因（一段话）

`main` 里 `node_modules` 被当作**符号链接条目**纳入版本控制（`git ls-files -s node_modules` → mode `120000` blob，内容 `../dsh-fleetseek/node_modules`）。根因＝`.gitignore` 第 5 行原为 **`node_modules/`——尾斜杠只匹配目录，不匹配符号链接**。并行工作包约定在 worktree 根建 `node_modules -> ../dsh-fleetseek/node_modules` 软链共享主检出依赖 store，该链接因尾斜杠不受忽略，`git add`／`git commit -a` 时被一并收入库；引入提交＝v0.6.1 备料轮 `568d622`（该轮即在 worktree 内操作）。克隆出的主检出里会出现一个指向不存在目录的 `node_modules` 链接，破坏 `npm install` 与真实依赖 store 的形态。修复口径与 Issue 期望一致：①从版本控制移除该条目（保留本地真实依赖）；②`.gitignore` 改**无尾斜杠**形态，使目录与符号链接一并被忽略；③回归锁定先红后绿（#176）。

## 2. 变更（分支 `fix/378-gitignore-symlink`，基线 `8c2b5ef`＝origin/main）

| 变更 | 前 | 后 |
| --- | --- | --- |
| `git ls-files` 跟踪项（仓根） | 含 `node_modules`（mode `120000` 符号链接 blob） | 不含 `node_modules`（`git rm --cached node_modules` 只脱管；磁盘上链接文件**保留**，本地依赖入口不删） |
| `.gitignore` 第 5 行 | `node_modules/` | `node_modules`（无尾斜杠；`.gitignore` 无其他 `node_modules` 行，无同类并行处理） |
| `git check-ignore -v node_modules` | （修复前该链接不受忽略） | `.gitignore:5:node_modules  node_modules`（链接现被忽略） |

## 3. 回归锁定测试/矩阵覆盖（#176 登记）

同一缺陷的两面各一格，缺一即回归；仓根自测试文件目录上溯用 `existsSync` 判 `.git` 在场（worktree 的 `.git` 是文件而非目录，不能用 `isDirectory`）：

| 格 | 断言面 | 红形态（本分支切出时＝缺陷本身） | 绿形态 |
| --- | --- | --- | --- |
| H-378-1 | 仓根 `git ls-files -z` 不得含恰为 `node_modules` 的路径，也不得含 `node_modules/` 前缀子路径 | 跟踪条目 `["node_modules"]` 在场 ⇒ 失败 | 违规集为空 ⇒ 通过 |
| H-378-2 | 仓根 `.gitignore` 必须含一行**恰好**为 `node_modules`（无尾斜杠） | 现存行是 `node_modules/`，无裸 `node_modules` 行 ⇒ 失败 | 含裸 `node_modules` 行 ⇒ 通过 |

### 先红后绿实证（mac，Node v26.13.0，`node --test test/repo-hygiene-378.test.js`）

**红态全文**（修复前；测试文件已就位、`.gitignore` 仍旧形态、`node_modules` 仍被跟踪）：

```text
✖ H-378-1 (#378)：仓根 git ls-files 不得跟踪 node_modules（含其子路径） (14.109375ms)
✖ H-378-2 (#378)：仓根 .gitignore 必须含无尾斜杠的 `node_modules` 行 (0.349667ms)
ℹ tests 2 / pass 0 / fail 2 / skipped 0（exit=1）

✖ failing tests:
· H-378-1（test/repo-hygiene-378.test.js:41）— AssertionError [ERR_ASSERTION]: node_modules 被纳入版本控制
  （#378：.gitignore 尾斜杠不匹配符号链接，worktree 共享链接被收入库）；违规条目=["node_modules"]
    actual: [ 'node_modules' ] / expected: [] / operator: 'deepStrictEqual'
· H-378-2（test/repo-hygiene-378.test.js:53）— AssertionError [ERR_ASSERTION]: .gitignore 缺无尾斜杠的
  `node_modules` 行（现存 `node_modules/` 只匹配目录、漏掉 worktree 共享符号链接，正是 #378 根因）
    actual: false / expected: true / operator: '=='
```

（红判别点逐格可反查：H-378-1 的 `违规条目=["node_modules"]`＝跟踪的符号链接本身；H-378-2 的 `false`＝`.gitignore` 无裸 `node_modules` 行。）

**绿态**（同命令，修复后）：

```text
✔ H-378-1 (#378)：仓根 git ls-files 不得跟踪 node_modules（含其子路径） (15.029959ms)
✔ H-378-2 (#378)：仓根 .gitignore 必须含无尾斜杠的 `node_modules` 行 (0.275916ms)
ℹ tests 2 / pass 2 / fail 0 / skipped 0（exit=0）
```

**全量回归**：`npm test` → **tests 2189 / pass 2134 / fail 0 / skipped 55**（本机 mac/Node v26.13.0 实测；skipped 全为既有 #176 注因格＝win32 专属真机格与人工目视格，本包两格均执行不入 skip）。

## 4. 影响面（如实：发布产物零影响，已复验）

- **发布产物与 runtime＝零影响**。`package.json` 的 `files` 白名单＝`README.md`/`docs/user/`/`locale/*.json`/`src/`，不含 `node_modules`；npm 打包只收录白名单＋ npm 恒定项（`package.json`/`LICENSE`），跟踪的符号链接条目根本不进 tarball。
- **复验命令与结果**（对已发布 `v0.6.1` 标签提交 `1b05d13` 全新构建，非沿用旧数）：

  ```console
  $ git worktree add --detach /tmp/wt-378-verify v0.6.1
  $ cd /tmp/wt-378-verify
  $ ls -la node_modules            # 该标签也跟踪符号链接，checkout 照样materialize：
  # lrwxr-xr-x ... node_modules -> ../dsh-fleetseek/node_modules
  $ npm pack --dry-run             # 尽管磁盘上有该链接，白名单不含它 → tarball 零 node_modules 条目
  npm notice total files: 59
  ```

  `npm pack --dry-run` 列出的 59 个文件条目逐一为 `LICENSE`/`README.md`/`docs/`/`locale/*.json`/`src/`，`grep node_modules` 命中 0 条——**59 文件、零 `node_modules` 条目**，与 Issue 所载面值逐字吻合，坐实「跟踪的符号链接对发布产物零影响」。（临时校验 worktree 跑完即 `git worktree remove` 清理，不残留。）
- **仓库卫生与后续轮次风险＝真实且本包消除**：修复后任何在 worktree 中做的备料/发布提交不再可能带上该链接；克隆出的主检出不再出现指向不存在目录的 `node_modules` 链接，`npm install` 与真实依赖 store 形态不被破坏。

## 5. SKIP 口径（#176 第 2 条）

安装态/打包态无版本控制（自测试文件目录上溯找不到 `.git`）时，两格如实 SKIP，理由常量 `NO_VCS_SKIP`（WIN32_ONLY_SKIP 同款纪律）：「本检出向上找不到 `.git`（安装态/打包态无 VCS），无 git ls-files 与仓根 .gitignore 可判定，强判会假绿（Refs #378）」。已实证：把测试文件拷至无 `.git` 祖先的临时目录跑 → **tests 2 / skipped 2 / fail 0**。本仓（worktree/主检出）`.git` 在场，两格均执行不入 skip。

## 6. 未验证项与剩余风险

- **他人本地已有的跟踪条目需各自脱管**：本 PR 只从仓库版本控制移除该条目并修 `.gitignore`；已在各自本地跟踪了 `node_modules` 的协作者，合并后仍需各自 `git rm --cached node_modules` 一次方可清干净工作树（不改历史提交、不做 filter-branch——红线禁止）。`.gitignore` 新形态生效后再 `git add -A` 不会再收入该链接，风险窗口此后再不复开。
- **不改历史提交**：引入提交 `568d622` 里的 blob 仍在历史中（红线禁止改写历史／filter-branch）；本包锁定的是「当前与未来的跟踪面」，历史存档按 #372 同款「如实存档不延伸」口径处理。
- **`docs/workflow/github.md` worktree 依赖共享注记未动**：`origin/main` 尚无该注记；该注记正由 wp5-prep 在 `prep/0.6.2` 分支新增（本包已核其内容：写了 `ln -s ../dsh-fleetseek/node_modules node_modules` 与「主 checkout 的 node_modules 必须是真实目录」，**但未提醒「该链接不得入库」**）。为避免与 wp5-prep 在同一文件同一位置新增重复小节造成合并冲突、且 `.gitignore` 现形已在本记录 §2 与测试头注登记，本包**不自行补写**该注记；建议 lead 把下面这句折进 wp5-prep 的注记（含 `.gitignore` 现形与 #378 引用）：
  > 「此 `node_modules` 符号链接不得入库：`.gitignore` 采无尾斜杠 `node_modules`（同时忽略目录与符号链接，#378），提交前勿 `git add` 该链接。」
- 无配置／凭据／权限边界变动；回退＝revert 本提交（`.gitignore` 回 `node_modules/`＋`git add` 该链接回到跟踪态）。
