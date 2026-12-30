// 仓库卫生检查 · node_modules 不得入库（先红后绿；#176 回归锁定门禁）。
// 规则来源：Issue #378。根因＝`.gitignore` 尾斜杠形态 `node_modules/` 只匹配目录、不匹配符号链接，
// 于是 worktree 依赖共享约定（`node_modules -> ../dsh-fleetseek/node_modules`，见 docs/workflow/github.md
// 与本仓 #335 约定）那个链接在 `git add`/`git commit -a` 时被一并收入版本控制（引入提交 568d622）。
// 覆盖两格（同一缺陷的两面，缺一即回归）：
//   H-378-1  仓根 `git ls-files` 不得含等于 `node_modules` 的路径，也不得含 `node_modules/` 前缀子路径；
//            红形态＝该跟踪条目在场（本分支切出时的既有缺陷本身）⇒ 断言失败。
//   H-378-2  仓根 `.gitignore` 必须含一行恰好为 `node_modules`（无尾斜杠，目录与符号链接一并忽略）；
//            红形态＝现存行是 `node_modules/` ⇒ 断言失败。
// SKIP 纪律（#176 第 2 条）：安装态/打包态无 VCS（仓根向上找不到 `.git`）时两格如实 SKIP——
//   没有仓库就没有 `git ls-files` 与仓根 `.gitignore` 可判定，强行判定会假绿。与 WIN32_ONLY_SKIP 同纪律。
// 反查：注释标 #378。定位仓根用 existsSync 判 `.git` 在场——worktree 的 `.git` 是文件而非目录，故不能用 isDirectory。
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = fileURLToPath(new URL(".", import.meta.url));

// 自测试文件所在目录逐级上溯，找第一个含 `.git`（目录或文件皆可）的祖先作为仓根。
function findRepoRoot(startDir) {
  let dir = path.resolve(startDir);
  for (;;) {
    // existsSync 而非 isDirectory：git worktree 的 `.git` 是指向真实 gitdir 的文件。
    if (existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null; // 已到文件系统根，无 VCS
    dir = parent;
  }
}

const REPO_ROOT = findRepoRoot(TEST_DIR);

// 无 `.git`＝安装态/打包态无版本控制，无从判定 → 两格诚实 SKIP（WIN32_ONLY_SKIP 同款常量纪律）。
const NO_VCS_SKIP = REPO_ROOT
  ? false
  : "#378 显式 SKIP：本检出向上找不到 `.git`（安装态/打包态无 VCS），无 git ls-files 与仓根 .gitignore 可判定，强判会假绿（Refs #378）。";

test("H-378-1 (#378)：仓根 git ls-files 不得跟踪 node_modules（含其子路径）", { skip: NO_VCS_SKIP }, () => {
  const out = execFileSync("git", ["-C", REPO_ROOT, "ls-files", "-z"], { encoding: "utf8" });
  const tracked = out.split("\0").filter(Boolean);
  // 缺陷形态：符号链接条目＝路径恰为 `node_modules`；真实目录若被跟踪＝`node_modules/...` 子路径。
  const offending = tracked.filter((p) => p === "node_modules" || p.startsWith("node_modules/"));
  assert.deepEqual(
    offending,
    [],
    `node_modules 被纳入版本控制（#378：.gitignore 尾斜杠不匹配符号链接，worktree 共享链接被收入库）；违规条目=${JSON.stringify(offending)}`,
  );
});

test("H-378-2 (#378)：仓根 .gitignore 必须含无尾斜杠的 `node_modules` 行", { skip: NO_VCS_SKIP }, () => {
  const lines = readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8").split(/\r?\n/);
  // 恰好一行等于 `node_modules`（无尾斜杠）——无斜杠形态才同时命中真实目录与符号链接。
  assert.ok(
    lines.includes("node_modules"),
    `.gitignore 缺无尾斜杠的 \`node_modules\` 行（现存 \`node_modules/\` 只匹配目录、漏掉 worktree 共享符号链接，正是 #378 根因）`,
  );
});
