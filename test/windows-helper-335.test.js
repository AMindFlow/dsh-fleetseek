// WP-D / #335 (Refs #153/#335) — Windows PAC 沙箱 helper 协议层与 JS 适配单测。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-006/007（契约 §D1/§D3/§D4/§D5，WP-D-335-PLAN）。
//
// 结构：
//   1) 跨平台协议层（全平台跑）：假 helper fixture（node 脚本：读 env 配置、stderr 写 ack（pid 用
//      自身 pid）、stdin 行 echo 成 {id,outcome} 到 stdout）经 spawnWindowsSandboxWorker 的
//      deps.spawnProcess 注入面验证——ack/pid getter、send→message、exit/close 事件序、无 ack→error、
//      kill 后流关闭、JSON 行分帧（跨 chunk 半行拼接、非 JSON 诊断行忽略）、stdout 半关闭。
//      这些用例在 darwin 即绿（不依赖 Windows）。
//   2) win32-only 真实 helper 单元（launch/wait/失败 ack/Job 句柄继承/profile 残留）——
//      文件头 WIN32_ONLY_SKIP 整段跳过，理由注明「#335 win32 专属，Server/真机 CI 跑格」。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  WINDOWS_ALL_APP_PACKAGES_SID,
  buildWindowsPacSandboxProfile,
  defaultWindowsProbe,
  encodeHelperConfig,
  ensureWindowsPacSandboxAcl,
  resolveWindowsSandboxHelperPath,
  revokeWindowsPacSandboxAcl,
  revokeWindowsPacSandboxAclIfGranted,
  spawnWindowsSandboxWorker,
} from "../src/windows-sandbox.js";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAC_WORKER_FILE = fileURLToPath(new URL("../src/pac-eval-worker.js", import.meta.url));
const HELPER_PATH_X64 = resolveWindowsSandboxHelperPath("x64");
const HELPER_READY = process.platform === "win32" && typeof HELPER_PATH_X64 === "string" && existsSync(HELPER_PATH_X64);

// #335 win32 专属段整段跳过口径（契约 §D6：非 win32 整文件/整段 SKIP 并注明理由）。
const WIN32_ONLY_SKIP =
  process.platform !== "win32"
    ? "#335 win32 专属，Server/真机 CI 跑格"
    : !HELPER_READY
      ? "#335 win32 helper 产物缺失（需 scripts/build-windows-helper.ps1 重建或 CI 产物）"
      : false;

// ─── 假 helper fixture（协议面模拟：D3 ack 形态 / stderr 控制面 / stdin-stdout JSON-lines）──────
// 由 deps.spawnProcess 注入面以 `node <fixture>` 运行（全平台可跑）；fixtureMode 经 launchConfig
// 的自定义字段注入（真实 helper 只认契约字段，fixture 额外读 fixtureMode/pidFile/deliveryMarker）。
//
// #335 保真度修复（win32 CI run 50344030248 根因维度）：真实 helper CreateProcessW worker
// （worker stdio＝helper 自身继承的三件 stdio 句柄）后写 ack，随即退出（交付门：见标记或 3s
// 上限）；旧 fixture「ack 后驻留 echo」未覆盖「helper 退出、worker 经继承 stdio 应答」拓扑——
// Node 在 helper 退出瞬间关闭父侧 child.stdin 写流（丢弃未决写队列＋关写端），大于管道缓冲
// 的请求帧会在途被截断，W335-1~15 因此系统性未打中。新 fixture 双角色：
//   - fake-helper.mjs（helper 角色）：spawn worker 子进程（stdio inherit）＋ ack（pid＝worker
//     子进程 pid，对齐真实 helper）＋ 交付门（cfg.deliveryMarker 存在时 ack 后轮询标记 5ms/
//     3s 上限，见标记删标记退出；缺省即退——旧行为）＋ 退出；
//   - fake-worker.mjs（worker 角色）：继承 stdio 上行协议面——readline 分帧、echo {id,outcome}；
//     正常/double-ack 模式应答后存活（stdin EOF 退出），保留 kill 路径格（W335-1/6/14）对
//     kill 目标的判别力；chunked/half-close 保留原 fixture 的退出时序。
const FIXTURE_DIR = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-helper-"));
const FIXTURE_PATH = path.join(FIXTURE_DIR, "fake-helper.mjs");
writeFileSync(
  FIXTURE_PATH,
  [
    "import { spawn } from \"node:child_process\";",
    "import fs from \"node:fs\";",
    "import { fileURLToPath } from \"node:url\";",
    "",
    "const cfg = JSON.parse(Buffer.from(process.env.FLEETSEEK_WPD_CONFIG ?? \"\", \"base64\").toString(\"utf8\"));",
    "const mode = cfg.fixtureMode ?? \"normal\";",
    "process.stderr.on(\"error\", () => {}); // 卫生：kill 关流后 diag/ack 写出不再 EPIPE 崩溃",
    "process.stdout.on(\"error\", () => {}); // 卫生：半关闭形态 worker end() 共享 stdout 管道后，",
    "// fixture 打点写出可 EPIPE——stream error 为异步事件（try/catch 抓不住），未处理即崩溃 exit 1。",
    "// #335 CI 诊断轮：打点（纯日志，断言零改动；定案后可摘）——打点行走 fixture stdout",
    "// （shim stdout 解析器对非 JSON 行忽略 → 协议安全；stderr ack 通道保持原样——worker",
    "// stderr 打点实证会交错进 chunked ack 两段写缝隙污染 ack 行，W335-7 红教训，弃用）；",
    "// 经测试侧 shim.stdout 观察捕获中继到 CI 日志。T0＝测试侧 t0（cfg.t0）。",
    "const T0 = typeof cfg.t0 === \"number\" ? cfg.t0 : Date.now();",
    "const hmark = (s) => { try { process.stdout.write(\"[W335-helper] +\" + (Date.now() - T0) + \"ms \" + s + \"\\n\"); } catch {} };",
    "",
    "const WORKER_ROLE = fileURLToPath(new URL(\"./fake-worker.mjs\", import.meta.url));",
    "// helper 角色：worker 子进程（stdio inherit＝真实 helper GetStdHandle 复制形态——worker stdio",
    "// 即 helper 自身三件匿名管道句柄，直达父侧 shim）。",
    "// #335 CI 诊断轮：spawn 三点兜底——同步 throw try/catch＋异步 'error' 事件（ENOENT/EINVAL",
    "// 等静默失败头号嫌疑）＋exit 事件（code/signal）。worker-exit handler：交付门拓扑下 fixture",
    "// 先于 worker 经门退出，仅在 fixture 存活过 worker 的形态（无请求/kill 形态）触发；门拓扑下",
    "// worker 退出由 worker 侧 wexit 自标记（worker stdout＝继承管道写端，仍达 shim）。",
    "let worker = null;",
    "try {",
    "  worker = mode === \"no-ack\" ? null : spawn(process.execPath, [WORKER_ROLE], { stdio: \"inherit\" });",
    "} catch (e) {",
    "  hmark(\"spawn-throw \" + ((e && e.message) || String(e)));",
    "}",
    "if (worker) {",
    "  worker.on(\"error\", (e) => hmark(\"spawn-error \" + ((e && e.code) || \"?\") + \" \" + ((e && e.message) || String(e))));",
    "  hmark(\"spawn-worker pid=\" + worker.pid);",
    "  worker.on(\"exit\", (code, signal) => hmark(\"worker-exit code=\" + code + \" signal=\" + signal));",
    "}",
    "const ackPid = worker ? worker.pid : process.pid;",
    "",
    "// #335 交付门（忠实 helper.cpp awaitDeliveryMarker 契约）：cfg.deliveryMarker 存在 → ack 后",
    "// 5ms 轮询标记（3s 上限），见标记删标记退出；无标记（无请求/worker 坏/父侧磁盘错误）→ 上限退。",
    "// deliveryMarker 缺省 → 立即退出（旧行为，向后兼容）。",
    "function startDeliveryGate() {",
    "  if (!cfg.deliveryMarker) {",
    "    process.exit(0);",
    "  }",
    "  const deadline = Date.now() + 3000;",
    "  const poll = setInterval(() => {",
    "    if (fs.existsSync(cfg.deliveryMarker)) {",
    "      clearInterval(poll);",
    "      try { fs.rmSync(cfg.deliveryMarker, { force: true }); } catch {}",
    "      process.exit(0);",
    "    }",
    "    if (Date.now() >= deadline) {",
    "      clearInterval(poll);",
    "      process.exit(0);",
    "    }",
    "  }, 5);",
    "}",
    "",
    "function writeAck() {",
    "  if (cfg.pidFile) { try { fs.writeFileSync(cfg.pidFile, String(ackPid)); } catch {} }",
    "  process.stderr.write(\"fake-helper: diagnostic line (not json)\\n\");",
    "  const ack = JSON.stringify({ ok: true, mode: \"launch\", pid: ackPid, sid: \"S-1-15-2-1\", helper: \"fake-1.0.0\" });",
    "  if (mode === \"chunked\") {",
    "    const half = Math.floor(ack.length / 2);",
    "    process.stderr.write(ack.slice(0, half));",
    "    setTimeout(() => {",
    "      process.stderr.write(ack.slice(half) + \"\\n\");",
    "      startDeliveryGate(); // 交付门在 ack 完整写出后启动（与真实 helper 时序一致）",
    "    }, 40);",
    "  } else if (mode === \"slow-ack\") {",
    "    setTimeout(() => {",
    "      process.stderr.write(ack + \"\\n\");",
    "      startDeliveryGate();",
    "    }, 800);",
    "  } else {",
    "    process.stderr.write(ack + \"\\n\");",
    "    startDeliveryGate();",
    "  }",
    "}",
    "",
    "if (mode === \"no-ack\") {",
    "  process.exit(0); // 无 ack：立即退出（配置类失败形态；无 worker 子进程、无交付门）",
    "}",
    "writeAck();",
    "",
    "if (mode === \"double-ack\") {",
    "  // 最坏前提（Refs #335 深审加固）：worker 经继承的 stderr 管道在首 ack 后写伪造 ack",
    "  // （pid 指向诱饵进程）——shim 首 ack 即锁必须忽略：pid getter 不覆盖、kill 目标不变。",
    "  setTimeout(() => {",
    "    process.stderr.write(JSON.stringify({ ok: true, mode: \"launch\", pid: cfg.forgedPid, sid: \"S-1-15-2-1\", helper: \"fake-1.0.0\" }) + \"\\n\");",
    "  }, 60);",
    "}",
  ].join("\n"),
);
writeFileSync(
  path.join(FIXTURE_DIR, "fake-worker.mjs"),
  [
    "// #335 fixture worker 角色（测试工装，非入仓产物）：模拟 worker 协议面——继承 stdin 分帧、",
    "// 继承 stdout echo {id,outcome}。与真实 worker（src/pac-eval-worker.js）同形：应答后经",
    "// flush 回调退出（close 终态随应答收敛）。",
    "import readline from \"node:readline\";",
    "",
    "const cfg = JSON.parse(Buffer.from(process.env.FLEETSEEK_WPD_CONFIG ?? \"\", \"base64\").toString(\"utf8\"));",
    "const mode = cfg.fixtureMode ?? \"normal\";",
    "// #335 CI 诊断轮：打点（纯日志，断言零改动；定案后可摘）——打点行走 worker stdout（shim",
    "// stdout 解析器对非 JSON 行忽略 → 协议安全；worker stderr 打点实证会交错进 fixture 的",
    "// chunked ack 两段写缝隙污染 ack 行，W335-7 红教训，弃用），经测试侧 shim.stdout 观察",
    "// 捕获中继到 CI 日志。T0＝测试侧 t0（cfg.t0，经 makeLaunchConfig extra 透传），打点与",
    "// [W335-timing] 同一时间轴；缺省回退 worker 自身启动时刻。",
    "process.stderr.on(\"error\", () => {});",
    "const T0 = typeof cfg.t0 === \"number\" ? cfg.t0 : Date.now();",
    "const wmark = (s) => { try { process.stdout.write(\"[W335-worker] +\" + (Date.now() - T0) + \"ms \" + s + \"\\n\"); } catch {} };",
    "// worker 退出自标记（stdout＋flush 回调 → exit：写后立即 exit 可能因缓冲未刷而截断标记）；",
    "// 交付门拓扑下 fixture 先于 worker 经门退出，fixture 侧 exit handler 不触发——worker 退出",
    "// 由自身 wexit 标记（其 stdout＝继承管道写端，fixture 退出不影响达 shim）。",
    "const wexit = (code) => { process.stdout.write(\"[W335-worker] +\" + (Date.now() - T0) + \"ms worker-exit code=\" + code + \"\\n\", () => process.exit(code)); };",
    "process.stdout.on(\"error\", () => {});",
    "process.stdin.on(\"error\", () => {});",
    "wmark(\"entry pid=\" + process.pid + \" mode=\" + mode);",
    "",
    "if (mode === \"half-close\" || mode === \"half-close-partial\") {",
    "  // stdout 半关闭时序（helper 侧驱动，无需 stdin 请求）：写完整行/半行 → end → 60ms 后退出",
    "  setTimeout(() => {",
    "    if (mode === \"half-close\") {",
    "      process.stdout.write(JSON.stringify({ id: 11, outcome: \"S DIRECT\" }) + \"\\n\");",
    "    } else {",
    "      process.stdout.write(\"{\\\"id\\\":12,\\\"outc\");",
    "    }",
    "    process.stdout.end();",
    "    setTimeout(() => process.exit(0), 60);",
    "  }, 80);",
    "} else {",
    "  // #335 交付门拓扑：helper 退出（交付门/上限）→ Node 关父侧写流 → worker stdin 必达 EOF。",
    "  // EOF 语义分形：① 未读请求行即 EOF（kill 路径/无请求，W335-1/5/6）→ 立即退出（close 收敛）；",
    "  // ② 已读请求行、应答在途（chunked 40ms 窗口）→ EOF 不得打断——应答路径自持退出。",
    "  let sawLine = false;",
    "  const rl = readline.createInterface({ input: process.stdin });",
    "  rl.on(\"line\", (line) => {",
    "    if (!sawLine) wmark(\"first-line len=\" + line.length);",
    "    sawLine = true;",
    "    let req;",
    "    try { req = JSON.parse(line); } catch { return; }",
    "    if (mode === \"chunked\") {",
    "      process.stdout.write(\"garbage-not-json\\n\");",
    "      const msg = JSON.stringify({ id: req.id, outcome: \"S DIRECT\" });",
    "      const half = Math.floor(msg.length / 2);",
    "      process.stdout.write(msg.slice(0, half));",
    "      // 第二块写完后经 flush 回调退出（不 rl.close()：close 事件会抢先 exit 截断消息）",
    "      setTimeout(() => {",
    "        process.stdout.write(msg.slice(half) + \"\\n\", () => wexit(0));",
    "      }, 40);",
    "      return;",
    "    }",
    "    // 与真实 worker 同形：应答后经 flush 回调退出",
    "    process.stdout.write(JSON.stringify({ id: req.id, outcome: \"S DIRECT\" }) + \"\\n\", () => wexit(0));",
    "  });",
    "  rl.on(\"close\", () => {",
    "    if (!sawLine) wexit(0);",
    "  });",
    "}",
    "",
  ].join("\n"),
);
after(() => {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

// ─── 测试工具 ────────────────────────────────────────────────────────────────────

function makeLaunchConfig(fixtureMode, extra = {}) {
  const { profileName: explicitProfile, deliveryMarker: explicitMarker, ...rest } = extra;
  const profileName = explicitProfile ?? `fsk335testr${Math.random().toString(16).slice(2, 10)}`;
  // #335 保真：生产父侧恒携带 deliveryMarker（transport win32 build 生成，per-spawn 唯一）——
  // fixture 格同形（FIXTURE_DIR 下唯一路径），行使完整交付门拓扑（helper ack 后见标记即退）。
  const deliveryMarker = explicitMarker ?? path.join(FIXTURE_DIR, `fleetseek-335-dlv-${profileName}`);
  return encodeHelperConfig({
    mode: "launch",
    exe: process.execPath,
    argv: [],
    profileName,
    deliveryMarker,
    fixtureMode,
    ...rest,
  });
}

/** 以注入 spawnProcess 运行 fixture 的 shim（helperExe 占位，真实可执行体＝node+fixture）。 */
function spawnFakeHelper(launchConfig) {
  // #335 保真：解码 config 取 deliveryMarker 注入 shim（生产父侧形态——transport build 把标记
  // 同时放入 config 与 spec.win32；shim 在 send write 回调写标记 → helper 交付门见标记退出）。
  const cfg = JSON.parse(Buffer.from(launchConfig, "base64").toString("utf8"));
  return spawnWindowsSandboxWorker(
    { helperExe: FIXTURE_PATH, launchConfig, deliveryMarker: cfg.deliveryMarker },
    {
      spawnProcess: (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], opts),
    },
  );
}

function waitFor(predicate, timeoutMs = 5000, intervalMs = 10) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const tick = () => {
      let value;
      try {
        value = predicate();
      } catch {
        value = false;
      }
      if (value) {
        resolve(value);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error(`waitFor timeout after ${timeoutMs}ms`));
        return;
      }
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

function collectEvents(shim) {
  const events = [];
  shim.on("message", (msg) => events.push({ kind: "message", msg }));
  shim.on("error", (err) => events.push({ kind: "error", err }));
  shim.on("exit", (code) => events.push({ kind: "exit", code }));
  shim.on("close", (code) => events.push({ kind: "close", code }));
  return events;
}

function kindsOf(events) {
  return events.map((e) => e.kind);
}

/** #335 CI 诊断轮：打点观察捕获——shim stdout 解析器只收 {id,outcome} JSON（非 JSON 行
 * 忽略），[W335-worker]/[W335-helper] 打点行不经 shim 直达 CI 日志。此处对 shim 暴露的
 * child.stdout 流挂观察监听（同流多监听互不干扰，产品代码零改动），逐行中继打点行到
 * console.log → CI 日志（红run 亦可实时取到——打点在等待窗内到达）。
 * 注：打点必须走 stdout 通道——worker stderr 打点实证会交错进 fixture 的 chunked ack
 * 两段写缝隙污染 ack 行（W335-7 红教训），stderr ack 通道保持原样不动。 */
function attachDiagCapture(shim, tag) {
  let buf = "";
  shim.stdout?.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      if (line.includes("[W335-worker]") || line.includes("[W335-helper]")) {
        console.log(`[W335-diag-capture ${tag}] ${line}`);
      }
    }
  });
}

/** #335 GHA 冷 runner 环境迟滞容差重试（窄域：仅 W335-2/3/7；lead 裁决 2026-12-19）。
 * 根因与证据：GHA 冷 runner node#2（worker）间歇性 OS 级迟滞——两签名：① entry 永缺
 * （进程已创建、无 spawn error，主入口 >5s 不可达）；② echo 断流（first-line 有，第二段
 * 写/exit 标记/message 均 >8s 缺）。真机同二进制全绿；暖机 8× node --version 无效（轮4
 * 50375828752 全红）；诊断轮 50365584993/50372289515 打点数据：helper 侧全链路 ≤105ms
 * 正常、断流在 worker 段、轮间随机漂移。[Refs #335]
 * 语义（lead 裁决）：首跑绿＝过（快路径零额外成本）；首跑红→就地整格重跑，重试上限 2
 * （至多 3 次尝试）；重试后仍红＝格红，失败报告含每次尝试错误摘要＋attempts 标注。
 * 不吞错、不静默；红格只影响自身，不影响其余格聚合。
 * 幂等（自查）：profileName 含随机段（makeLaunchConfig 每次调用唯一）、deliveryMarker 由
 * profileName 派生唯一、pidFile 每尝试覆写——整格重跑天然幂等；失败尝试的残余进程经 EOF
 * 路径自终或无害驻留（与现行单次超时行为相同；重试 spawn 全新隔离进程）。
 * 打点保留：每尝试照常跑整格体（[W335-timing]/[W335-worker]/[W335-helper] 均在），retry
 * 全绿后 CI 日志仍可取证。 */
async function withEnvStallRetry(tag, fn) {
  const attempts = [];
  for (let n = 1; n <= 3; n++) {
    try {
      await fn();
      if (attempts.length > 0) {
        console.log(`[W335-retry ${tag}] attempt ${n} green after ${attempts.length} failed attempt(s) — pass`);
      }
      return;
    } catch (err) {
      attempts.push({ n, err });
      console.log(`[W335-retry ${tag}] attempt ${n}/3 failed — ${err?.name ?? "Error"}: ${err?.message ?? String(err)}`);
    }
  }
  const last = attempts[attempts.length - 1];
  throw new Error(
    `[W335-retry ${tag}] attempts=3 — all attempts failed: ${attempts
      .map((a) => `attempt ${a.n}: ${a.err?.message ?? String(a.err)}`)
      .join(" | ")}`,
    { cause: last.err },
  );
}

// ─── 1. 跨平台协议层（全平台跑；darwin 即绿）────────────────────────────────────

test("W335-1 (#335): shim ack/pid getter——ack 前 null，ack 后为 worker 子进程 PID（对齐真实 helper：ack pid＝CreateProcessW 产物）", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-1.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { pidFile }));
  assert.equal(shim.pid, null, "ack 前 pid getter 必须为 null");
  await waitFor(() => shim.pid !== null);
  const workerPid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(Number.isInteger(workerPid) && workerPid > 0);
  assert.equal(shim.pid, workerPid, "pid getter 必须等于 ack 携带的 worker 子进程 PID");
  shim.kill("SIGKILL");
  await waitFor(() => {
    try {
      process.kill(workerPid, 0);
      return false;
    } catch (err) {
      return err?.code === "ESRCH";
    }
  });
});

test("W335-2 (#335): send→message——stdin 行经 fixture echo 回 {id,outcome} 并 emit message", () => withEnvStallRetry("W335-2", async () => {
  const t0 = Date.now(); // #335 CI 诊断轮：send 链路计时（断言零改动；定案后可摘）
  const mark = (s) => console.log(`[W335-timing W335-2] +${Date.now() - t0}ms ${s}`);
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { t0 }));
  attachDiagCapture(shim, "W335-2");
  mark("spawn");
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  mark("ack");
  shim.send({ id: 5, script: "function FindProxyForURL(){return \"DIRECT\";}", url: "https://a.invalid/", host: "a.invalid" });
  mark("send");
  await waitFor(() => events.some((e) => e.kind === "message"));
  mark("message");
  const msg = events.find((e) => e.kind === "message").msg;
  assert.deepEqual(msg, { id: 5, outcome: "S DIRECT" });
  shim.stdin?.end();
  await waitFor(() => events.some((e) => e.kind === "close"));
  mark("close");
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "正常往返不得产生 error");
}));

test("W335-3 (#335): 事件序不变量——三事件恰各一次，exit/message 均先于 close，close 携带 code（交付门拓扑：message/exit 并发无序）", () => withEnvStallRetry("W335-3", async () => {
  const t0 = Date.now(); // #335 CI 诊断轮：send 链路计时（断言零改动；定案后可摘）
  const mark = (s) => console.log(`[W335-timing W335-3] +${Date.now() - t0}ms ${s}`);
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { t0 }));
  attachDiagCapture(shim, "W335-3");
  mark("spawn");
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  mark("ack");
  shim.send({ id: 6, script: "", url: "", host: "" });
  mark("send");
  await waitFor(() => events.some((e) => e.kind === "message"));
  mark("message");
  shim.stdin?.end();
  await waitFor(() => events.some((e) => e.kind === "close"));
  mark("close");
  const kinds = kindsOf(events);
  // #335 保真度修复（run 50344030248）：交付门拓扑下 helper 于交付确认（标记出现）即退——
  // worker 应答经继承 stdout 送达，可晚于 helper exit；旧断言 message→exit→close 是不保真
  // 拓扑（fixture 驻留不退）的产物。shim 契约实际保证的不变量：① 三事件恰各一次；
  // ② exit 先于 close（close＝helper exit＋stdout EOF，结构保证）；③ message 先于 close
  // （worker 应答后才退出，close 等其 stdout EOF）；④ message 与 exit 并发无序（不 assert）。
  assert.deepEqual([...kinds].sort(), ["close", "exit", "message"], `三事件必须恰各一次，实际：${JSON.stringify(kinds)}`);
  assert.ok(kinds.indexOf("exit") < kinds.indexOf("close"), `exit 必须先于 close，实际：${JSON.stringify(kinds)}`);
  assert.ok(kinds.indexOf("message") < kinds.indexOf("close"), `message 必须先于 close，实际：${JSON.stringify(kinds)}`);
  assert.equal(events.find((e) => e.kind === "exit").code, 0);
  assert.equal(events.find((e) => e.kind === "close").code, 0);
}));

test("W335-4 (#335): 无 ack→error 终态——helper 立即退出时先 error 后 exit/close，pid 恒 null", async () => {
  const shim = spawnFakeHelper(makeLaunchConfig("no-ack"));
  const events = collectEvents(shim);
  await waitFor(() => events.some((e) => e.kind === "close"));
  const kinds = kindsOf(events);
  assert.deepEqual(kinds, ["error", "exit", "close"], `无 ack 终态序必须为 error→exit→close，实际：${JSON.stringify(kinds)}`);
  const errEvent = events.find((e) => e.kind === "error");
  assert.ok(errEvent.err instanceof Error);
  assert.match(errEvent.err.message, /without ack|failed/);
  assert.equal(shim.pid, null, "无 ack 时 pid 必须恒为 null");
});

test("W335-5 (#335): kill 先于 ack——待补杀记录＋立即杀 helper 子进程＋三条流关闭", async () => {
  const shim = spawnFakeHelper(makeLaunchConfig("slow-ack")); // ack 延迟 800ms
  const events = collectEvents(shim);
  assert.equal(shim.pid, null);
  shim.kill("SIGKILL"); // ack 未达：pendingKill＋child.kill＋关流
  assert.equal(shim.stdin?.writableEnded, true, "kill 必须关闭 stdin（end）");
  assert.equal(shim.stdout?.destroyed, true, "kill 必须销毁 stdout");
  assert.equal(shim.stderr?.destroyed, true, "kill 必须销毁 stderr");
  await waitFor(() => events.some((e) => e.kind === "close"));
  const kinds = kindsOf(events);
  assert.ok(kinds.includes("error"), "helper 被杀且无 ack → 必须 error");
  assert.ok(kinds.indexOf("error") < kinds.indexOf("exit"));
  assert.ok(kinds.indexOf("exit") < kinds.indexOf("close"));
  assert.equal(shim.pid, null, "kill 先于 ack 时 pid 不得被填充");
});

test("W335-6 (#335): kill 后 ack 已达——process.kill 直杀 worker，helper 终态经 close 收敛", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-6.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { pidFile }));
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  const workerPid = shim.pid; // #335 保真：ack pid＝worker 子进程 PID
  shim.kill("SIGKILL");
  await waitFor(() => events.some((e) => e.kind === "close"));
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "ack 已达时 kill 不得再产生 error");
  assert.ok(events.some((e) => e.kind === "exit") && events.some((e) => e.kind === "close"));
  await waitFor(() => {
    try {
      process.kill(workerPid, 0);
      return false;
    } catch (err) {
      return err?.code === "ESRCH";
    }
  }, 3000, 20, "kill 后 worker 进程必须已终止");
});

test("W335-7 (#335): JSON 行分帧——stderr ack 跨 chunk 半行拼接、stdout 消息跨 chunk 拼接、非 JSON 诊断行忽略", () => withEnvStallRetry("W335-7", async () => {
  const t0 = Date.now(); // #335 CI 诊断轮：send 链路计时（断言零改动；定案后可摘）
  const mark = (s) => console.log(`[W335-timing W335-7] +${Date.now() - t0}ms ${s}`);
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-7.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("chunked", { pidFile, t0 }));
  attachDiagCapture(shim, "W335-7");
  mark("spawn");
  const events = collectEvents(shim);
  // 请求先于 ack 写入（管道缓冲），fixture 启动后分块回 ack 与消息
  shim.send({ id: 7, script: "", url: "", host: "" });
  mark("send"); // 本格 send 先于 ack 等待（无 ack mark——与 W335-2/3 边界差异）
  await waitFor(() => events.some((e) => e.kind === "message"), 8000);
  mark("message");
  const msgs = events.filter((e) => e.kind === "message");
  assert.equal(msgs.length, 1, `分帧后必须恰好一条 message（garbage 行忽略），实际 ${msgs.length}`);
  assert.deepEqual(msgs[0].msg, { id: 7, outcome: "S DIRECT" });
  assert.equal(shim.pid, Number(readFileSync(pidFile, "utf8")), "跨 chunk 半行 ack 必须正确拼接");
  assert.equal(events.filter((e) => e.kind === "error").length, 0);
  await waitFor(() => events.some((e) => e.kind === "close"), 8000);
  mark("close");
}));

test("W335-8 (#335): stdout 半关闭——完整行后 end 正常送达；半行后 end 防御性冲刷且不产生 message/崩溃", async () => {
  {
    const shim = spawnFakeHelper(makeLaunchConfig("half-close"));
    const events = collectEvents(shim);
    await waitFor(() => events.some((e) => e.kind === "close"), 8000);
    const msgs = events.filter((e) => e.kind === "message");
    assert.equal(msgs.length, 1);
    assert.deepEqual(msgs[0].msg, { id: 11, outcome: "S DIRECT" });
    assert.equal(events.filter((e) => e.kind === "error").length, 0);
    assert.equal(events.find((e) => e.kind === "close").code, 0);
  }
  {
    const shim = spawnFakeHelper(makeLaunchConfig("half-close-partial"));
    const events = collectEvents(shim);
    await waitFor(() => events.some((e) => e.kind === "close"), 8000);
    await new Promise((r) => setTimeout(r, 150)); // 给迟到 message 留观测窗
    assert.equal(events.filter((e) => e.kind === "message").length, 0, "半行残尾不得构造成 message");
    assert.equal(events.filter((e) => e.kind === "error").length, 0, "stdout 半关闭不得产生 error");
    assert.equal(events.find((e) => e.kind === "close").code, 0);
  }
});

// ─── 2. JS 适配单元（全平台跑；win32 路径语义经 node:path win32 实现确定性验证）─────────────

test("W335-9 (#335): encodeHelperConfig——base64(UTF-8 JSON) 往返", () => {
  const cfg = {
    mode: "launch",
    exe: "C:\\nodejs\\node.exe",
    argv: ["--preserve-symlinks-main", "--preserve-symlinks", "--max-old-space-size=24", "C:\\pkg\\src\\w.js"],
    profileName: "fsk1734567890123rabcd1234",
  };
  const encoded = encodeHelperConfig(cfg);
  assert.equal(typeof encoded, "string");
  const decoded = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  assert.deepEqual(decoded, cfg);
  // 非 ASCII（UTF-8 编码面）
  const cfg2 = { mode: "wait", exe: "C:\\工具\\node.exe", argv: ["-e", "探针"], profileName: "fsk1r2", timeoutMs: 2000 };
  assert.deepEqual(JSON.parse(Buffer.from(encodeHelperConfig(cfg2), "base64").toString("utf8")), cfg2);
});

test("W335-10 (#335): buildWindowsPacSandboxProfile——grantTargets（继承/祖先、不含卷根）与 worker argv 工件", () => {
  const map = new Map([
    ["C:\\opt\\node\\node.exe", "C:\\opt\\node-v24\\bin\\node.exe"],
    ["C:\\opt\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js", "C:\\repo\\dsh-fleetseek\\src\\pac-eval-worker.js"],
  ]);
  const built = buildWindowsPacSandboxProfile({
    execPath: "C:\\opt\\node\\node.exe",
    workerPath: "C:\\opt\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js",
    realpathFn: (p) => {
      if (!map.has(p)) throw new Error(`ENOENT: ${p}`);
      return map.get(p);
    },
    existsFn: () => true,
    platformHelperExe: "C:\\fleetseek\\helper-win32-x64.exe",
  });
  assert.ok(built);
  assert.equal(built.execRealpath, "C:\\opt\\node-v24\\bin\\node.exe");
  assert.equal(built.workerRealpath, "C:\\repo\\dsh-fleetseek\\src\\pac-eval-worker.js");
  assert.equal(built.packageRootRealpath, "C:\\repo\\dsh-fleetseek");
  assert.equal(built.isElectronForm, false, "basename node.exe（大小写不敏感）→ node 形态");
  // 继承面：runtime 目录＋插件包根
  assert.deepEqual(built.grantTargets.inherit, ["C:\\opt\\node-v24\\bin", "C:\\repo\\dsh-fleetseek"]);
  // 祖先链：到盘根为止不含卷根（C:\\ 不得出现）
  assert.deepEqual(built.grantTargets.traverse, ["C:\\opt\\node-v24", "C:\\opt", "C:\\repo"]);
  assert.equal(built.grantTargets.traverse.includes("C:\\"), false, "卷根不得入授予集");
  // node 形态 argv：无 --no-stdio-init；公共 preserve-symlinks 两件＋堆帽＋worker 实路径
  assert.deepEqual(built.workerArgv, [
    "--preserve-symlinks-main",
    "--preserve-symlinks",
    "--max-old-space-size=24",
    "C:\\repo\\dsh-fleetseek\\src\\pac-eval-worker.js",
  ]);
  assert.match(built.profileName, /^fsk\d+r[0-9a-f]+$/);

  // electron 形态（basename ≠ node.exe，大小写不敏感）→ 前置 --no-stdio-init
  const electronBuilt = buildWindowsPacSandboxProfile({
    execPath: "C:\\dsh\\dsh.exe",
    workerPath: "C:\\opt\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js",
    realpathFn: (p) => p,
    existsFn: () => true,
  });
  assert.equal(electronBuilt.isElectronForm, true);
  assert.equal(electronBuilt.workerArgv[0], "--no-stdio-init");
  // 大小写不敏感：NODE.EXE 仍为 node 形态
  const upperBuilt = buildWindowsPacSandboxProfile({
    execPath: "C:\\opt\\node\\NODE.EXE",
    workerPath: "C:\\opt\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js",
    realpathFn: (p) => p,
    existsFn: () => true,
  });
  assert.equal(upperBuilt.isElectronForm, false);
  assert.equal(upperBuilt.workerArgv[0], "--preserve-symlinks-main");

  // 祖先链与继承面去重：packageRoot 是 execDir 的祖先时不得重复入 traverse
  const dedupBuilt = buildWindowsPacSandboxProfile({
    execPath: "C:\\repo\\dsh-fleetseek\\node\\node.exe",
    workerPath: "C:\\repo\\dsh-fleetseek\\src\\pac-eval-worker.js",
    realpathFn: (p) => p,
    existsFn: () => true,
  });
  assert.deepEqual(dedupBuilt.grantTargets.inherit, ["C:\\repo\\dsh-fleetseek\\node", "C:\\repo\\dsh-fleetseek"]);
  assert.deepEqual(dedupBuilt.grantTargets.traverse, ["C:\\repo"], "packageRoot 已在继承面 → 祖先链去重，卷根仍排除");
});

test("W335-10b (#335): buildWindowsPacSandboxProfile——控制字符/realpath 失败/空串一律 null", () => {
  assert.equal(buildWindowsPacSandboxProfile({ execPath: "C:\\bad\nnode.exe", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildWindowsPacSandboxProfile({ execPath: "C:\\bad\rnode.exe", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildWindowsPacSandboxProfile({ execPath: "C:\\bad\0node.exe", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildWindowsPacSandboxProfile({ execPath: " C:\\node.exe", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildWindowsPacSandboxProfile({ execPath: "", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(
    buildWindowsPacSandboxProfile({
      execPath: process.execPath,
      workerPath: PAC_WORKER_FILE,
      realpathFn: () => {
        throw new Error("ENOENT");
      },
    }),
    null,
  );
  assert.equal(
    buildWindowsPacSandboxProfile({
      execPath: "C:\\ok\\node.exe",
      workerPath: "C:\\ok\\pkg\\src\\w.js",
      realpathFn: (p) => (p === "C:\\ok\\node.exe" ? "C:\\bad\node.exe" : p),
    }),
    null,
  );
});

test("W335-11 (#335): resolveWindowsSandboxHelperPath——仅 x64 有产物，arm64/其余架构 null", () => {
  const x64 = resolveWindowsSandboxHelperPath("x64");
  assert.equal(typeof x64, "string");
  assert.ok(x64.endsWith(path.join("src", "windows-sandbox", "helper-win32-x64.exe")));
  assert.equal(resolveWindowsSandboxHelperPath("arm64"), null, "win32+arm64 无产物 → null → 默认拒绝");
  assert.equal(resolveWindowsSandboxHelperPath("ia32"), null);
  assert.equal(resolveWindowsSandboxHelperPath(""), null);
  assert.equal(resolveWindowsSandboxHelperPath(null), null);
  assert.equal(resolveWindowsSandboxHelperPath(), resolveWindowsSandboxHelperPath(process.arch));
});

test("W335-12 (#335): defaultWindowsProbe——非法/缺失输入与 helper 缺失一律 false（永不抛）", () => {
  assert.equal(defaultWindowsProbe(), false);
  assert.equal(defaultWindowsProbe({}), false);
  assert.equal(
    defaultWindowsProbe({
      sandboxExecPath: path.join(FIXTURE_DIR, "nonexistent-helper-335.exe"),
      execRealpath: "C:\\opt\\node.exe",
      workerRealpath: "C:\\repo\\pkg\\src\\w.js",
    }),
    false,
    "helper 缺失 → false（OSB-004 默认拒绝）",
  );
  assert.equal(
    defaultWindowsProbe({
      sandboxExecPath: "C:\\bad\nhelper.exe",
      execRealpath: "C:\\opt\\node.exe",
      workerRealpath: "C:\\repo\\pkg\\src\\w.js",
    }),
    false,
  );
  assert.equal(
    defaultWindowsProbe({ sandboxExecPath: path.join(FIXTURE_DIR, "x.exe"), execRealpath: "", workerRealpath: "" }),
    false,
  );
});

test("W335-13 (#335): ACL 授予/回收——icacls 注入面、幂等跳过、失败不抛、closeAll 回收口径", () => {
  const calls = [];
  const makeRunner = (behavior) => (args) => {
    calls.push(args);
    return behavior(args);
  };
  const okRunner = () => ({ status: 0, stdout: "successfully processed", stderr: "" });

  // 授予：已含 SID → 跳过；未含 → /grant（目标 (OI)(CI)(RX)，祖先 (RX) 非继承）
  calls.length = 0;
  const runner1 = makeRunner((args) => {
    if (args.length === 1) {
      // 读现状：C:\\rt-335 已含 SID（全大写＝英文 Windows icacls 实际输出形态）；C:\\anc-335 不含
      return { status: 0, stdout: args[0] === "C:\\rt-335" ? "ALL APPLICATION PACKAGES:(OI)(CI)(RX)" : "BUILTIN\\Users:(RX)", stderr: "" };
    }
    return okRunner();
  });
  const grantSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-335"], traverse: ["C:\\anc-335"] },
    icaclsRunner: runner1,
  });
  assert.deepEqual(grantSummary, { granted: ["C:\\anc-335"], skipped: ["C:\\rt-335"], failed: [] });
  assert.deepEqual(calls, [
    ["C:\\rt-335"],
    ["C:\\anc-335"],
    ["C:\\anc-335", "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(RX)`],
  ], "icacls 调用面必须逐参数精确（读现状→仅未含者授予，SID 字面防本地化）");

  // closeAll 回收入口：仅回收本进程实际授予（granted）集——此刻为 C:\\anc-335（rt-335 预存在跳过不回收）
  calls.length = 0;
  const revoke1 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke1, { granted: ["C:\\anc-335"], skipped: [], failed: [] });
  assert.deepEqual(calls, [["C:\\anc-335", "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
  // 已回收后再调用必须零成本 no-op（不再调 icacls）
  calls.length = 0;
  const revoke2 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke2, { granted: [], skipped: [], failed: [] });
  assert.equal(calls.length, 0);

  // 再次授予 → 回收口径跟随新的 granted 集
  const fakePath = `C:\\granted-335-${Date.now()}`;
  ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [fakePath], traverse: [] }, icaclsRunner: makeRunner(okRunner) });
  calls.length = 0;
  const revoke3 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke3.granted, [fakePath]);
  assert.deepEqual(calls, [[fakePath, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);

  // 授予失败（无权/DACL）→ failed 汇总，不抛
  calls.length = 0;
  const runner2 = makeRunner((args) => {
    if (args.length === 1) return { status: 0, stdout: "", stderr: "" };
    return { status: 1, stdout: "", stderr: "Access is denied." };
  });
  const failSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\deny-335"], traverse: [] },
    icaclsRunner: runner2,
  });
  assert.equal(failSummary.granted.length, 0);
  assert.equal(failSummary.failed.length, 1);
  assert.equal(failSummary.failed[0].path, "C:\\deny-335");
  assert.match(failSummary.failed[0].reason, /exit=1|Access is denied/);

  // spawn 失败（icacls 不存在）→ failed，不抛
  const runner3 = makeRunner(() => ({ error: Object.assign(new Error("spawn icacls ENOENT"), { code: "ENOENT" }) }));
  const errSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\x-335"], traverse: [] },
    icaclsRunner: runner3,
  });
  assert.equal(errSummary.failed.length, 1);
  assert.match(errSummary.failed[0].reason, /ENOENT/);

  // 显式回收：/remove:g *S-1-15-2-1 逐目录（继承面与祖先面同口径）
  calls.length = 0;
  revokeWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-335"], traverse: ["C:\\anc-335"] },
    icaclsRunner: makeRunner(okRunner),
  });
  assert.deepEqual(calls, [
    ["C:\\rt-335", "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID],
    ["C:\\anc-335", "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID],
  ]);
});

test("W335-14 (#335): 首 ack 即锁——首个 ack 后的伪造 ack（不同 pid）不覆盖 pid getter，kill 目标仍为首个 ack 的 pid", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-14.txt`);
  // 诱饵进程：伪造 ack 的 pid 指向它——若 shim 被劫持误杀伪造 pid，本进程死亡（测试红）；
  // 正常路径下它必须存活到断言完成（15s 自退兜底，finally 立即回收）。
  const decoy = spawn(process.execPath, ["-e", "setTimeout(() => process.exit(0), 15000);"], { stdio: "ignore" });
  const decoyPid = decoy.pid;
  const shim = spawnFakeHelper(makeLaunchConfig("double-ack", { pidFile, forgedPid: decoyPid }));
  const events = collectEvents(shim);
  try {
    await waitFor(() => shim.pid !== null);
    const workerPid = Number(readFileSync(pidFile, "utf8")); // #335 保真：ack pid＝worker 子进程 PID
    assert.equal(shim.pid, workerPid, "首个 ack 后 pid getter 必须为 helper 报告的 worker PID");

    // 伪造 ack 在首 ack 后 ~60ms 落达；越过其窗口后观察零覆盖
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(shim.pid, workerPid, "伪造 ack 不得覆盖 pid getter（首 ack 即锁）");
    assert.notEqual(shim.pid, decoyPid, "pid getter 不得被伪造 ack 劫持为诱饵 PID");

    // 伪造行之后协议流仍可用（伪造 ack 仅按诊断行忽略，不破坏 stdout/stdin 通道）
    shim.send({ id: 14, script: "", url: "", host: "" });
    await waitFor(() => events.some((e) => e.kind === "message"));
    assert.deepEqual(events.find((e) => e.kind === "message").msg, { id: 14, outcome: "S DIRECT" });

    // kill 目标仍为首个 ack 的 pid：worker 子进程（首 ack）必须死，诱饵（伪造 pid）必须活
    shim.kill("SIGKILL");
    await waitFor(
      () => {
        try {
          process.kill(workerPid, 0);
          return false;
        } catch (err) {
          return err?.code === "ESRCH";
        }
      },
      3000,
      20,
      "kill 必须命中首个 ack 的 worker PID",
    );
    assert.doesNotThrow(() => process.kill(decoyPid, 0), "kill 不得命中伪造 ack 的 pid（诱饵进程必须存活）");
    assert.equal(events.filter((e) => e.kind === "error").length, 0, "伪造 ack 不得产生 error 事件");
    await waitFor(() => events.some((e) => e.kind === "close"));
  } finally {
    try {
      shim.kill("SIGKILL");
    } catch {}
    try {
      decoy.kill("SIGKILL");
    } catch {}
  }
});

test("W335-15 (#335): worker stdio 形态——请求行含原始 U+2028/U+2029 仍单帧求值（readline 假性切分回归锁定）", async () => {
  // 机制（win32 CI run 50340908446 P2 表驱动格实证）：JSON-superset——JSON.stringify 不转义
  // U+2028/U+2029，而 readline 把二者当行终止符。worker stdio 形态若以 readline 分帧，含原始
  // U+2028 的请求行被假性切分 → 首段 JSON.parse 失败 → worker 无应答退出 → 父侧 EVAL_FAILED
  // （「FindProxyForURL 运行出错」）。本格以真实 worker 直接锁定 "\n" 单终止符分帧
  // （全平台跑；darwin 直 spawn IPC 形态不经此路径，win32 沙箱形态即此路径）。
  const script = [
    "var msg = \"a\u2028b\u2029c\";",
    "function FindProxyForURL(url, host) {",
    "  if (msg === \"a\u2028b\u2029c\") return \"DIRECT\";",
    "  return \"PROXY 9.9.9.9:8080\";",
    "}",
  ].join("\n");
  assert.ok(script.includes("\u2028") && script.includes("\u2029"), "前提：脚本字符串字面量含原始 U+2028/U+2029");
  const request = JSON.stringify({ id: 15, script, url: "https://x.invalid/", host: "x.invalid" });
  assert.ok(request.includes("\u2028") && request.includes("\u2029"), "前提：请求行含原始 U+2028/U+2029（JSON.stringify 不转义）");

  const worker = spawn(process.execPath, [PAC_WORKER_FILE], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, FLEETSEEK_PAC_STDIO_IPC: "1" },
  });
  try {
    const lines = [];
    let exited = false;
    worker.stdout.setEncoding("utf8");
    let buf = "";
    worker.stdout.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        lines.push(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
      }
    });
    worker.on("exit", () => {
      exited = true;
    });
    worker.stdin.write(`${request}\n`);
    await waitFor(() => lines.length > 0, 8000);
    assert.deepEqual(JSON.parse(lines[0]), { id: 15, outcome: "SDIRECT" }, "含原始 U+2028/U+2029 的请求行必须单帧求值并正常应答");
    await waitFor(() => exited, 3000);
  } finally {
    try {
      worker.kill("SIGKILL");
    } catch {}
  }
});

test("W335-16 (#335): 管道级交付门锁定——大帧（64KB+30B，超管道缓冲）＋helper ack 后退：全量送达应答＋标记路径及时释放（驻留<300ms）", async () => {
  // 根因锁定（win32 CI run 50344030248，P2 LCG 3000 行格 108.5ms/outcome-null 签名）：
  // Node ChildProcess 在子进程退出瞬间关闭父侧 child.stdin 写流（丢弃未决写队列＋关写端）。
  // helper「ack 后即退」必然早于 worker 首次读（node 启动 ~75ms+）→ 任何大于管道缓冲的请求帧
  // 超出缓冲的部分在 helper 退出瞬间被截断——worker 收半帧 fail-closed，父侧退化为 EVAL_FAILED。
  // 交付门（launch-and-delivery-gated-exit）：父侧 send write 回调（＝帧全部字节推入内核管道；
  // 内核缓冲字节在写端关闭后仍可被 worker 读取——截断实验反证）后写交付标记；helper ack 后
  // 有界轮询（5ms/3s 上限）见标记即退。正确性不依赖管道缓冲值。
  //
  // 本格＝管道级锁定（保真 fixture：helper ack 后交付门退＋worker 子进程继承 stdio 应答）：
  // ① 大帧全量送达并应答（截断锁——无交付门时本断言红：半帧 JSON.parse 失败无应答）；
  // ② helper 驻留及时（<300ms 量级）——证明标记路径释放，而非 3s 上限退出的误伤
  //    （父侧标记写回归时本断言红：helper 等满上限 ~3s）。
  // 帧尺寸：65566B＝64KB+30B——超 darwin 64KB 管道缓冲（实测恰 65536B 入缓冲）；win32 缓冲
  // 值未知但 CI 证据 ∈ [2.5KB, 109KB)，4KB/64KB 常见默认值下同样超出。
  const shim = spawnFakeHelper(makeLaunchConfig("normal"));
  const events = collectEvents(shim);
  let exitAt = null;
  shim.on("exit", () => {
    if (exitAt === null) exitAt = Date.now();
  });
  await waitFor(() => shim.pid !== null);

  // 构造恰 65566B 单行请求帧（script 字段填充至边界尺寸）
  const baseReq = { id: 16, script: "", url: "https://a.invalid/", host: "a.invalid" };
  const overhead = Buffer.byteLength(JSON.stringify(baseReq) + "\n");
  const padLen = 65566 - overhead;
  assert.ok(padLen > 0, "前提：填充长度必须为正");
  const frameReq = { ...baseReq, script: "x".repeat(padLen) };
  const frameBytes = Buffer.byteLength(JSON.stringify(frameReq) + "\n");
  assert.equal(frameBytes, 65566, "前提：请求帧必须恰为 64KB+30B（超 darwin 64KB 管道缓冲 30B）");

  const tSend = Date.now();
  shim.send(frameReq);
  await waitFor(() => events.some((e) => e.kind === "message"), 10000);
  assert.deepEqual(
    events.find((e) => e.kind === "message").msg,
    { id: 16, outcome: "S DIRECT" },
    "大帧（64KB+30B，超管道缓冲）必须全量送达并应答——截断锁定",
  );
  await waitFor(() => exitAt !== null, 10000);
  assert.ok(
    exitAt - tSend < 300,
    `helper 驻留（交付门）必须及时：<300ms 量级（标记路径释放，非 3s 上限误伤）；实际 ${exitAt - tSend}ms`,
  );

  // 终态收敛＋零 error（helper 已交付门退；kill 收尾 worker 子进程）
  shim.kill("SIGKILL");
  await waitFor(() => events.some((e) => e.kind === "close"), 10000);
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "交付门路径不得产生 error");
  assert.equal(events.find((e) => e.kind === "close").code, 0);
});

// ─── 3. win32-only 真实 helper 单元（#335 win32 专属，Server/真机 CI 跑格）──────────────────

// #335 防回退（WH-W4 假红根因，2026-12-19 真机终裁）：必须异步 spawn＋在 'exit' 事件 resolve
// （＝helper 真实退出时刻 ≈50ms）；不得回退 spawnSync、不得在 'close' 事件 resolve（＝管道 EOF＝worker 退出时刻）。
// 机制：worker 继承 helper 的 stdout/stderr 写端（dupOut/dupErr）并活到 worker 自然退出；spawnSync/close
// 同步等待管道 EOF → 返回时刻被拖到 worker 死时 →「helper 退后立刻查存活」实际查在 worker 死后 → 假红
// （helper／job 继承／worker 存活全部无罪）。helper 在退出前写全所有输出（ack）；node 语义下退出前数据的
// data 事件先于 exit 投递（实测 data@35ms < exit@37ms，见 /tmp/event-order-test2.mjs），故 exit 时刻 stderr
// 已收全、ack 可解析、存活检查在此时刻做（worker 此刻仍存活）。
// 证据链：/tmp/wpd335-w4probe-samespawn.mjs（spawnSync 同拓扑真机三遍红＋耗时 1590ms≈worker 死时）＋
// /tmp/wpd335-w4probe.mjs（异步 w4probe 真机绿：worker 活过 helper 退出、1500ms 自然到期）＋POSIX 机制预验证。
function spawnRealHelper(cfg, { timeoutMs = 10000 } = {}) {
  const promise = new Promise((resolve) => {
    const child = spawn(HELPER_PATH_X64, [], {
      windowsHide: true,
      env: { ...process.env, FLEETSEEK_WPD_CONFIG: encodeHelperConfig(cfg) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    let timedOut = false;
    const timer =
      Number.isFinite(timeoutMs) && timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            try {
              child.kill();
            } catch {
              /* 已退出 */
            }
          }, timeoutMs)
        : null;
    const settle = (result) => {
      if (timer !== null) clearTimeout(timer);
      resolve(result);
    };
    child.on("error", (err) => settle({ status: null, signal: null, error: err, stdout, stderr, timedOut }));
    child.on("exit", (code, signal) => settle({ status: code, signal, error: null, stdout, stderr, timedOut }));
  });
  // 结构性防呆（#335 run4 WH-W2 exit256 漏 await 教训）：调用方漏 await 直接读 res.status/res.stderr 时，
  // Promise 本体无这些属性→静默 undefined→难排查的断言假红（undefined !== 1、181ms 瞬败）。Proxy 拦截
  // 非 thenable 属性访问并抛清晰「漏 await」错；await/.then/.catch/.finally 走绑定原生方法（已本地验证
  // 不破坏解析）。守卫为运行期——任何调用点（含未来新增）漏 await 都会在属性访问点即抛，杜绝该类回归
  // （call-site assert 防不住「新调用点在旧同步 API 上写、未带 await」这类，正是本次根因）。
  return new Proxy(promise, {
    get(target, prop) {
      if (prop === "then" || prop === "catch" || prop === "finally") {
        const fn = Reflect.get(target, prop, target);
        return typeof fn === "function" ? fn.bind(target) : fn;
      }
      if (typeof prop === "symbol") return Reflect.get(target, prop, target);
      throw new Error(
        `spawnRealHelper: 漏 await？直接读取 Promise 属性 "${String(prop)}"（应先 await）——改为 const res = await spawnRealHelper(...)`,
      );
    },
  });
}

function parseAckLines(stderr) {
  return String(stderr ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter((x) => x && typeof x === "object");
}

test(
  "WH-W1 (#335 win32): helper launch 模式——ack {ok:true,mode:launch,pid>0,sid} 且 helper exit 0",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const res = await spawnRealHelper({
      mode: "launch",
      exe: process.execPath,
      argv: ["--input-type=module", "-e", "process.exit(0);"],
      profileName: `fsk335wh1r${Date.now().toString(16)}`,
    });
    assert.equal(res.status, 0, `launch helper 必须 exit 0：${res.stderr}`);
    const acks = parseAckLines(res.stderr).filter((x) => x.ok === true);
    assert.equal(acks.length, 1, `stderr 必须恰有一条成功 ack：${res.stderr}`);
    assert.equal(acks[0].mode, "launch");
    assert.ok(Number.isInteger(acks[0].pid) && acks[0].pid > 0);
    assert.match(String(acks[0].sid ?? ""), /^S-1-15-2-/, "ack sid 必须为 AppContainer 容器 SID 族");
  },
);

test(
  "WH-W2 (#335 win32): helper wait 模式——exitCode 透传与 0/1 映射；超时杀 worker",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    // worker exit 0 → ack exitCode 0，helper exit 0
    const okRes = await spawnRealHelper({
      mode: "wait",
      exe: process.execPath,
      argv: ["-e", "process.exit(0);"],
      profileName: `fsk335wh2ar${Date.now().toString(16)}`,
      timeoutMs: 2000,
    });
    assert.equal(okRes.status, 0, `wait(exit 0) helper 必须 exit 0：${okRes.stderr}`);
    const okAcks = parseAckLines(okRes.stderr).filter((x) => x.ok === true);
    assert.equal(okAcks.length, 1);
    assert.equal(okAcks[0].mode, "wait");
    assert.equal(okAcks[0].exitCode, 0);

    // worker exit 3 → ack exitCode 3，helper exit 1（映射）
    const threeRes = await spawnRealHelper({
      mode: "wait",
      exe: process.execPath,
      argv: ["-e", "process.exit(3);"],
      profileName: `fsk335wh2br${Date.now().toString(16)}`,
      timeoutMs: 2000,
    });
    assert.equal(threeRes.status, 1, `wait(exit 3) helper 必须 exit 1（映射）：${threeRes.stderr}`);
    const threeAcks = parseAckLines(threeRes.stderr).filter((x) => x.ok === true);
    assert.equal(threeAcks.length, 1);
    assert.equal(threeAcks[0].exitCode, 3);

    // worker exit 256 → ack exitCode 256（真值透传），helper exit 1（映射）
    // [Refs #335] exit256 假阳性锁定（低字节保留根因的另一表现）：256 & 0xFF = 0——
    // 无 0/1 映射时 helper 误 exit 0，D5 探针把假 exit 0 当成功＝假阳性形态。
    const e256Res = await spawnRealHelper({
      mode: "wait",
      exe: process.execPath,
      argv: ["-e", "process.exit(256);"],
      profileName: `fsk335wh2dr${Date.now().toString(16)}`,
      timeoutMs: 2000,
    });
    assert.equal(e256Res.status, 1, `wait(exit 256) helper 必须 exit 1（映射）：${e256Res.stderr}`);
    const e256Acks = parseAckLines(e256Res.stderr).filter((x) => x.ok === true);
    assert.equal(e256Acks.length, 1);
    assert.equal(e256Acks[0].exitCode, 256, "ack exitCode 必须透传真值 256（非低字节 0）");

    // 超时：worker 常驻 → helper 超时杀 worker ＋ 失败 ack（stage=timeout）
    const hangRes = await spawnRealHelper(
      {
        mode: "wait",
        exe: process.execPath,
        argv: ["-e", "setInterval(() => {}, 1000);"],
        profileName: `fsk335wh2cr${Date.now().toString(16)}`,
        timeoutMs: 600,
      },
      { timeoutMs: 8000 },
    );
    assert.notEqual(hangRes.status, 0, "超时 helper 必须非零退出");
    const failAcks = parseAckLines(hangRes.stderr).filter((x) => x.ok === false);
    assert.ok(failAcks.length >= 1, `超时必须失败 ack：${hangRes.stderr}`);
    assert.equal(failAcks[0].stage, "timeout");
  },
);

test(
  "WH-W3 (#335 win32): helper 失败 ack——假 exe → {ok:false,stage,win32Error} 且 exit 1",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const res = await spawnRealHelper({
      mode: "launch",
      exe: "C:\\nonexistent\\fleetseek-335-fake-exe.exe",
      argv: [],
      profileName: `fsk335wh3r${Date.now().toString(16)}`,
    });
    assert.equal(res.status, 1, `失败 helper 必须 exit 1：${res.stderr}`);
    const failAcks = parseAckLines(res.stderr).filter((x) => x.ok === false);
    assert.ok(failAcks.length >= 1, `必须有失败 ack：${res.stderr}`);
    const stages = ["config", "profile", "job", "create", "assign", "resume", "timeout"];
    assert.ok(stages.includes(failAcks[0].stage), `stage 必须在契约枚举内：${failAcks[0].stage}`);
    assert.equal(typeof failAcks[0].win32Error, "number");
  },
);

test(
  "WH-W4 (#335 win32): Job 句柄随 worker——helper exit 后 worker 仍存活（继承句柄），worker 自然退出后句柄随进程销毁",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const profileName = `fsk335wh4r${Date.now().toString(16)}`;
    const res = await spawnRealHelper({
      mode: "launch",
      exe: process.execPath,
      // worker 常驻 1500ms：helper ack 后立即退出，worker 必须继续存活（Job 句柄已随 handle list 进入 worker）
      argv: ["-e", "setTimeout(() => process.exit(0), 1500);"],
      profileName,
    });
    assert.equal(res.status, 0, `launch helper 必须 exit 0：${res.stderr}`);
    const acks = parseAckLines(res.stderr).filter((x) => x.ok === true);
    assert.equal(acks.length, 1);
    const workerPid = acks[0].pid;
    // helper 已退出（spawnRealHelper 在 'exit' 事件 resolve＝helper 真实退出时刻 ≈50ms，非管道 EOF），worker 此刻必须仍存活
    let aliveAfterHelperExit = false;
    try {
      process.kill(workerPid, 0);
      aliveAfterHelperExit = true;
    } catch {
      /* ESRCH */
    }
    assert.ok(aliveAfterHelperExit, "helper exit 后 worker 必须仍存活（Job 句柄继承，KILL_ON_JOB_CLOSE 不得误杀）");
    // worker 1500ms 自然退出 → 句柄随进程销毁 → Job 散
    // （异步 reap：轮询 worker pid 至 ESRCH；worker 1500ms 自然到期语义不变，cleanup 不提前杀）
    const deadline = Date.now() + 5000;
    let dead = false;
    while (Date.now() < deadline) {
      try {
        process.kill(workerPid, 0);
      } catch (err) {
        if (err?.code === "ESRCH") {
          dead = true;
          break;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(dead, "worker 必须自然退出（Job 最后持有者退出 → 句柄销毁 → Job 散）");
  },
);

test(
  "WH-W5 (#335 win32): launch profile 残留——worker 退出后 profile 保留（由后续启动的 stale 清理按 >1h 回收）",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const profileName = `fsk335wh5r${Date.now().toString(16)}`;
    const res = await spawnRealHelper({
      mode: "launch",
      exe: process.execPath,
      argv: ["-e", "process.exit(0);"],
      profileName,
    });
    assert.equal(res.status, 0, `launch helper 必须 exit 0：${res.stderr}`);
    // 契约 §D3：launch 模式不在 ack 前删自己 profile；worker 退出后的残留由后续启动的 stale
    // 清理（前缀 fsk＋时间戳早于 1 小时）回收。本测试锁定「残留存在」面；>1h 回收为真机/长跑格。
    const pkgDir = path.join(process.env.LOCALAPPDATA ?? "", "Packages", profileName);
    assert.ok(existsSync(pkgDir), `launch 后 profile 目录必须存在（残留待 stale 清理）：${pkgDir}`);
    // 清理注记：本测试产生的残留 profile 由 helper stale 清理自然回收（CI 为临时机，无副作用累积）。
  },
);
