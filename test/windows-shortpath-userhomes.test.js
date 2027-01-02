// Issue: #<待补，P0-1 8.3 短路径绕过> —— Windows NTFS 8.3 短路径 userHomes 最小权限绕过回归锁定测试。
// 先红后绿（#176 纪律）：修复前红态实证见 docs/project/REGRESSION-EVIDENCE-8dot3-userhomes.md。
//
// 缺陷因果链（RELEASE-CHECK-carbon.md §一 P0-1，25–32 轮真机证据坐实）：
//   buildWindowsPacSandboxProfile 旧默认用 node:fs 的 **JS 版** realpathSync 归一化路径——JS 版在
//   Windows 上仅逐段 lstat 解析符号链接/重解析点，**不展开 NTFS 8.3 短文件名**（唯
//   realpathSync.native＝GetFinalPathNameByHandleW 语义才把 FSVIEW~1 归一化为 fsviewer2）。
//   真机实证：execRealpath=C:\Users\FSVIEW~1\...\node.exe 原样保留短名，userHomes 仅
//   ["C:\Users\fsviewer2"]；collectWinAncestorDirs 的 userHomes 排除（isWinPathWithin 纯字符串
//   比较）在短/长异形下双向失效 → 用户主目录（短路径形态）误入 traverse 授予集 → 真机 icacls
//   把 home 写成 (A;;0x1200a9;;;AC)（ALL APPLICATION PACKAGES RX）→ AC 沙箱 worker 可列举
//   home＝WS-W2 homeList=LISTED 六连败根因。触发条件＝用户名 >8 字符产生 8.3 短名。
//
// 修复契约（本测试台锁定）：
//   ① win32 默认归一化改用 realpathSync.native，覆盖 execPath、workerPath、userHomeDir 三处入参；
//   ② deps.realpathFn 注入面兼容保留；
//   ③ 防御纵深＝注入非展开语义（旧 JS realpath 行为）/native 不可用/归一化失败时 fail-closed
//     （build 返回 null → 调用方按 OSB-004 默认拒绝回退），绝不带未归一化路径进授予面。
//
// 矩阵（#176 全矩阵口径）：exec×home 长短四格（M1–M4）＋授予面正值对照（N0，防台架真空绿）
// ＋非展开语义 fail-closed 三格（R1–R3）＋真机格（W83-R1，win32-only：真实 realpathSync.native
// 生产缺省往返＋真实短名注入旧 JS 语义必须 fail-closed；darwin/linux SKIP，wp-d-windows-335 跑格）。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { win32 as winPath } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWindowsPacSandboxProfile } from "../src/windows-sandbox.js";

const PAC_WORKER_FILE = fileURLToPath(new URL("../src/pac-eval-worker.js", import.meta.url));
const WIN32_ONLY_SKIP =
  process.platform !== "win32" ? "win32 真机专属，Server/真机 CI（wp-d-windows-335）跑格" : false;

// ─── 真机形态 fixture（镜像 25 轮 C:\Users\FSVIEW~1 现场，脱敏改名为 fsviewer2/FSVIEW~1）──────
const HOME_LONG = "C:\\Users\\fsviewer2";
const HOME_SHORT = "C:\\Users\\FSVIEW~1"; // fsviewer2（9 字符）的 NTFS 8.3 短名
const REL_EXEC = "\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64\\node.exe";
const REL_WORKER = "\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js";
const EXEC_LONG = HOME_LONG + REL_EXEC;
const EXEC_SHORT = HOME_SHORT + REL_EXEC;
const WORKER_LONG = HOME_LONG + REL_WORKER;
const WORKER_SHORT = HOME_SHORT + REL_WORKER;
const HOME_ALIASES = [HOME_LONG, HOME_SHORT];

// 期望授予面（exec/worker 归一化后均落 home 内）：inherit＝runtime 目录＋包根（长形态）；
// traverse＝[]（home 及其祖先/中间目录全部排除）。
const EXEC_DIR_LONG = HOME_LONG + "\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64";
const PKG_ROOT_LONG = HOME_LONG + "\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek";
const GRANT_IN_HOME = { inherit: [EXEC_DIR_LONG, PKG_ROOT_LONG], traverse: [] };

// 忠实模拟 realpathSync.native（GetFinalPathNameByHandleW）语义：短名段展开为真名长路径，
// 其余路径原样返回（等价 native 对已长名/大小写既成事实的往返恒等）。旧 JS realpathSync 的
// 非展开行为＝identity，另见 R1–R3 假语义格。
function nativeRealpath(p) {
  if (p === HOME_SHORT || p.startsWith(HOME_SHORT + "\\")) return HOME_LONG + p.slice(HOME_SHORT.length);
  return p;
}

/** dir 与 alias 任一等值或互为包含（win32 大小写不敏感、按目录边界）。 */
function winWithin(a, b) {
  const x = winPath.resolve(a.toLowerCase());
  const y = winPath.resolve(b.toLowerCase());
  const within = (rel) => rel === "" || (!winPath.isAbsolute(rel) && rel !== ".." && !rel.startsWith("..\\"));
  return within(winPath.relative(x, y)); // x 包含 y（含相等）
}

/**
 * 契约方向规则（OSB-006 §D4/裁决 2）：
 *  - traverse 绝不得触碰 home 领地：既不得是 home/其别名（含一切别名形态），也不得是 home 的
 *    祖先（互含双向判）；
 *  - inherit 合法落点在 home **之内**（runtime 目录/包根本就在 home 内），但绝不等于 home 本体
 *    或 home 的祖先（alias within target 单向判）。
 */
function assertGrantFreeOfHome(built, label, aliases = HOME_ALIASES) {
  for (const dir of built.grantTargets.traverse) {
    const hit = aliases.some((alias) => winWithin(alias, dir) || winWithin(dir, alias));
    assert.equal(hit, false, `${label}：traverse 不得含用户主目录及其任何别名形态/祖先：${dir}`);
  }
  for (const dir of built.grantTargets.inherit) {
    const hit = aliases.some((alias) => winWithin(dir, alias));
    assert.equal(hit, false, `${label}：inherit 不得是用户主目录本体或其祖先：${dir}`);
  }
}

const buildWith = (execPath, workerPath, userHomeDir, realpathFn) =>
  buildWindowsPacSandboxProfile({ execPath, workerPath, userHomeDir, realpathFn, existsFn: () => true });

// ─── 矩阵四格（M1–M4）：native 忠实 mock 注入（deps.realpathFn 兼容面），长短交叉 ─────────────
test("W83-M1：exec 短/home 长——native 展开后 home 排除生效，traverse=[]（真机 25 轮现场形）", () => {
  const built = buildWith(EXEC_SHORT, WORKER_SHORT, HOME_LONG, nativeRealpath);
  assert.ok(built, "native 展开成功时不得 fail-closed");
  assert.deepEqual(built.grantTargets, GRANT_IN_HOME);
  assert.equal(built.execRealpath, EXEC_LONG, "授予面必须承载归一化后的长路径");
  assertGrantFreeOfHome(built, "M1");
});

test("W83-M2：exec 长/home 短——USERPROFILE 呈短路径（W335-10c 明文防御场景）时 home 展开参与排除", () => {
  const built = buildWith(EXEC_LONG, WORKER_LONG, HOME_SHORT, nativeRealpath);
  assert.ok(built);
  assert.deepEqual(built.grantTargets, GRANT_IN_HOME);
  assertGrantFreeOfHome(built, "M2");
});

test("W83-M3：双方短——exec 与 USERPROFILE 同为短形态，展开后同落长路径", () => {
  const built = buildWith(EXEC_SHORT, WORKER_SHORT, HOME_SHORT, nativeRealpath);
  assert.ok(built);
  assert.deepEqual(built.grantTargets, GRANT_IN_HOME);
  assertGrantFreeOfHome(built, "M3");
});

test("W83-M4：双方长——无短名参与（devbee/maste 从未触发的既有形态），行为不变", () => {
  const built = buildWith(EXEC_LONG, WORKER_LONG, HOME_LONG, nativeRealpath);
  assert.ok(built);
  assert.deepEqual(built.grantTargets, GRANT_IN_HOME);
  assertGrantFreeOfHome(built, "M4");
});

// ─── N0 正值对照：home 外路径仍须正常授 traverse 祖先（防台架真空绿/全员 fail-closed 蒙混）───
test("W83-N0（正值对照）：exec/worker 均在 home 外时 traverse 正常收集祖先，且不牵连 home", () => {
  const built = buildWith("C:\\opt\\node-v24\\bin\\node.exe", "C:\\repo\\dsh-fleetseek\\src\\w.js", HOME_LONG, nativeRealpath);
  assert.ok(built, "home 外正常路径不得 fail-closed");
  assert.deepEqual(built.grantTargets, {
    inherit: ["C:\\opt\\node-v24\\bin", "C:\\repo\\dsh-fleetseek"],
    traverse: ["C:\\opt\\node-v24", "C:\\opt", "C:\\repo"],
  });
  assertGrantFreeOfHome(built, "N0");
});

// ─── R1–R3 防御纵深：注入非展开语义（旧 JS realpath 行为）必须 fail-closed ────────────────────
// 修复前本组红：旧实现原样放行未展开短路径，R1/R2 的授予面直接长出主目录（含别名）本体。
test("W83-R1（先红格）：identity mock（旧 JS realpath 语义）＋exec 短/home 长——必须 fail-closed 返回 null", () => {
  const built = buildWith(EXEC_SHORT, WORKER_SHORT, HOME_LONG, (p) => p);
  // 未归一化短名进授予面＝P0-1 根因本体；归一化不可证明时唯一安全出口是 null（OSB-004 回退）。
  assert.equal(built, null, "注入非展开语义（旧 JS realpath 行为）时不得带着 FSVIEW~1 形态进授予面");
});

test("W83-R2：identity mock＋exec 长/home 短——home 候选停留短形态，双向失效必须 fail-closed", () => {
  const built = buildWith(EXEC_LONG, WORKER_LONG, HOME_SHORT, (p) => p);
  // 修复前现场：exec 祖先链收集时 userHomes 仅含 C:\Users\FSVIEW~1，字符串比较双向失效，
  // 真实主目录（长形态 C:\Users\fsviewer2）以「可遍历祖先」身份入 traverse。
  assert.equal(built, null, "home 候选全部停留 8.3 短形态（展开不可证明）时必须 fail-closed");
});

test("W83-R3：identity mock＋双方短——至少保证「null 或授予面不含 home 别名」不变量", () => {
  const built = buildWith(EXEC_SHORT, WORKER_SHORT, HOME_SHORT, (p) => p);
  // 双方同为短形态时纯字符串比较恰好生效（修复前 traverse=[]）；修复后 fail-closed 返回 null。
  // 两态都允许，但授予面绝不允许出现 home 别名。
  if (built !== null) assertGrantFreeOfHome(built, "R3");
});

// ─── W83-R1 真机格（win32-only，mac/linux SKIP）：真实 native 生产缺省＋真实短名 ─────────────
// Server/真机（wp-d-windows-335）跑格：①生产缺省（无注入）归一化产出零 8.3 残留、授予面与 home
// 别名零交集；②以 cmd %~sA 取得 home 子树真实短路径后注入真实 JS realpathSync（非展开语义），
// build 必须 fail-closed——这是对 P0-1 绕过链在真机上的端到端锁。卷禁用 8.3 时 SKIP 注明。
function has8Dot3Segment(p) {
  return String(p).split(/[\\/]+/).some((seg) => /~\d+$/.test(seg));
}

test("W83-RW1（真机格）：生产缺省 native 归一化零短名残留；真实短名＋JS realpath 注入必须 null", { skip: WIN32_ONLY_SKIP }, (t) => {
  const home = os.homedir();
  // ① 生产缺省路径（不注入 realpathFn）：win32 默认必须走 realpathSync.native。
  const built = buildWindowsPacSandboxProfile({ userHomeDir: home });
  assert.ok(built, "真机生产缺省 build 不得 fail-closed（winpc execPath/workerPath 均存在）");
  for (const p of [built.execRealpath, built.workerRealpath, ...built.grantTargets.inherit, ...built.grantTargets.traverse]) {
    assert.equal(has8Dot3Segment(p), false, `native 归一化输出不得残留 8.3 短名段：${p}`);
  }
  // ② 真实短名获取（cmd %~sA）＋home 下模拟 fsviewer2 现场（>8 字符目录名→短名形如 XXXX~1）。
  const sim = mkdtempSync(`${home}\\fsk8dot3sim`); // home 内 9+ 字符目录，8dot3 开启时必生短名
  try {
    const nodeDir = `${sim}\\node-v24.24.0-win-x64`;
    const pkgSrc = `${sim}\\pkg\\node_modules\\dsh-fleetseek\\src`;
    mkdirSync(nodeDir, { recursive: true });
    mkdirSync(pkgSrc, { recursive: true });
    writeFileSync(`${nodeDir}\\node.exe`, "");
    writeFileSync(`${pkgSrc}\\w.js`, "");
    const shortPathOf = (p) => {
      const r = spawnSync(`for %A in ("${p}") do @echo %~sA`, { shell: true, encoding: "utf8" });
      const out = typeof r.stdout === "string" ? r.stdout.trim() : "";
      // 必须真拿到短名异形（含 ~N 段且与长路径不同、目录真实存在）才算本格适用。
      return out && out !== p && has8Dot3Segment(out) && existsSync(out) ? out : null;
    };
    const simShort = shortPathOf(sim);
    if (simShort === null) {
      t.skip("该卷 8dot3＝禁用或短名不可查询（NtfsDisable8dot3NameCreation），真机短名格不适用");
      return;
    }
    // ③ 真实 JS realpathSync（旧默认，非展开）＋真实短路径注入：修复前 traverse 会真实长出
    // home 短形态本体（icacls 误授现场），修复后必须 null。短名段仅替换 sim 根，子段保持
    // 长名——与 fsviewer2 真机形态（FSVIEW~1\AppData\...）同构。
    const bypass = buildWindowsPacSandboxProfile({
      execPath: `${simShort}\\node-v24.24.0-win-x64\\node.exe`,
      workerPath: `${simShort}\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js`,
      userHomeDir: home,
      realpathFn: realpathSync,
    });
    assert.equal(bypass, null, "真实短名＋真实 JS realpath（非展开语义）必须 fail-closed 返回 null");
  } finally {
    rmSync(sim, { recursive: true, force: true });
  }
});
