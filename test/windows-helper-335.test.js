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
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";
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
//     正常模式应答后退出、double-ack 模式应答后存活以保留 W335-14 对 kill 目标的判别力；
//     busy 忽略 stdin EOF 以锁定 W335-5b 补杀；chunked/half-close 保留原 fixture 的退出时序。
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
    "",
    "const WORKER_ROLE = fileURLToPath(new URL(\"./fake-worker.mjs\", import.meta.url));",
    "// helper 角色：worker 子进程（stdio inherit＝真实 helper GetStdHandle 复制形态——worker stdio",
    "// 即 helper 自身三件匿名管道句柄，直达父侧 shim）。",
    "// #335（真机判决 2026-12-19 detached-test）：detached:true —— Windows 环境级 Job（WT pseudoconsole/GHA）",
    "// KILL_ON_JOB_CLOSE 会在 fixture 门退时硬杀 worker；detached（CREATE_NEW_PROCESS_GROUP）破环境 Job，使 worker",
    "// 存活过门退（同构真 helper 的 D2 Job 句柄护身）。darwin setsid 新会话组，process.kill 直杀不受影响。",
    "const stderrOnly = mode === \"no-ack-worker\";",
    "const worker = mode === \"no-ack\" ? null : spawn(process.execPath, [WORKER_ROLE], { stdio: stderrOnly ? [\"ignore\", \"ignore\", \"inherit\"] : \"inherit\", detached: true });",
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
    "    process.stderr.write(ack + \"\\n\", () => {",
    "      if (cfg.ackFile) fs.writeFileSync(cfg.ackFile, ack);",
    "    });",
    "    startDeliveryGate();",
    "  }",
    "}",
    "",
    "if (mode === \"no-ack\") {",
    "  process.exit(0); // 无 ack：立即退出（配置类失败形态；无 worker 子进程、无交付门）",
    "}",
    "if (stderrOnly) {",
    "  fs.writeFileSync(cfg.pidFile, String(worker.pid));",
    "  if (cfg.exitWithoutAck) process.exit(0);",
    "  await new Promise((resolve) => setTimeout(resolve, 15000));",
    "  process.exit(0);",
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
    "process.stdout.on(\"error\", () => {});",
    "process.stdin.on(\"error\", () => {});",
    "",
    "if (mode === \"busy\" || mode === \"no-ack-worker\") {",
    "  // Busy worker deliberately ignores stdin EOF; only a real kill stops it promptly.",
    "  setTimeout(() => process.exit(0), 15000);",
    "} else if (mode === \"half-close\" || mode === \"half-close-partial\") {",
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
    "        process.stdout.write(msg.slice(half) + \"\\n\", () => process.exit(0));",
    "      }, 40);",
    "      return;",
    "    }",
    "    process.stdout.write(JSON.stringify({ id: req.id, outcome: \"S DIRECT\" }) + \"\\n\", () => {",
    "      // double-ack 特意模拟应答后仍存活的 worker，保证 W335-14 真正检验 kill 目标。",
    "      if (mode === \"double-ack\") setTimeout(() => process.exit(0), 15000);",
    "      else process.exit(0);",
    "    });",
    "  });",
    "  rl.on(\"close\", () => {",
    "    if (!sawLine) process.exit(0);",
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
function spawnFakeHelper(launchConfig, spawnProcess = (cmd, args, opts) => spawn(process.execPath, [cmd, ...args], opts)) {
  // #335 保真：解码 config 取 deliveryMarker 注入 shim（生产父侧形态——transport build 把标记
  // 同时放入 config 与 spec.win32；shim 在 send write 回调写标记 → helper 交付门见标记退出）。
  const cfg = JSON.parse(Buffer.from(launchConfig, "base64").toString("utf8"));
  return spawnWindowsSandboxWorker(
    { helperExe: FIXTURE_PATH, launchConfig, deliveryMarker: cfg.deliveryMarker },
    {
      spawnProcess,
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

/** Linux 容器 PID 1 可能不 reap 孤儿进程；Z/X 已退出，不应被 kill(pid, 0) 误判为存活。 */
function isProcessGone(pid) {
  try {
    process.kill(pid, 0);
  } catch (err) {
    if (err?.code === "ESRCH") return true;
    throw err;
  }
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const state = stat[stat.lastIndexOf(")") + 2];
      return state === "Z" || state === "X";
    } catch (err) {
      if (err?.code === "ENOENT") return true;
      throw err;
    }
  }
  return false;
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
 * 诊断打点已摘除（relay 背压假说：打点 relay 把测试进程 stdout 变成 shim 管道下游——慢
 * stdout 管道（CI log 转发/真机 Tee-Object）背压 → shim.stdout 内核缓冲满 → worker echo
 * 写阻塞 → message 不达；轮6 A/B 复验中）。retry 保留作环境迟滞容差。 */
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
  await waitFor(() => isProcessGone(workerPid));
});

test("W335-2 (#335): send→message——stdin 行经 fixture echo 回 {id,outcome} 并 emit message", () => withEnvStallRetry("W335-2", async () => {
  const shim = spawnFakeHelper(makeLaunchConfig("normal"));
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  shim.send({ id: 5, script: "function FindProxyForURL(){return \"DIRECT\";}", url: "https://a.invalid/", host: "a.invalid" });
  await waitFor(() => events.some((e) => e.kind === "message"));
  const msg = events.find((e) => e.kind === "message").msg;
  assert.deepEqual(msg, { id: 5, outcome: "S DIRECT" });
  shim.stdin?.end();
  await waitFor(() => events.some((e) => e.kind === "close"));
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "正常往返不得产生 error");
}));

test("W335-3 (#335): 事件序不变量——三事件恰各一次，exit/message 均先于 close，close 携带 code（交付门拓扑：message/exit 并发无序）", () => withEnvStallRetry("W335-3", async () => {
  const shim = spawnFakeHelper(makeLaunchConfig("normal"));
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  shim.send({ id: 6, script: "", url: "", host: "" });
  await waitFor(() => events.some((e) => e.kind === "message"));
  shim.stdin?.end();
  await waitFor(() => events.some((e) => e.kind === "close"));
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
  shim.kill("SIGKILL"); // ack 未达：pendingKill＋child.kill；stderr 继续消费在途 ack 供补杀。
  assert.equal(shim.stdin?.writableEnded, true, "kill 必须关闭 stdin（end）");
  assert.equal(shim.stdout?.destroyed, true, "kill 必须销毁 stdout");
  assert.equal(shim.stderr?.destroyed, false, "ack 未达时须保留 stderr 以消费在途 ack");
  await waitFor(() => events.some((e) => e.kind === "close"));
  assert.equal(shim.stderr?.destroyed, true, "无 ack 时终态也必须销毁 stderr");
  const kinds = kindsOf(events);
  assert.ok(kinds.includes("error"), "helper 被杀且无 ack → 必须 error");
  assert.ok(kinds.indexOf("error") < kinds.indexOf("exit"));
  assert.ok(kinds.indexOf("exit") < kinds.indexOf("close"));
  assert.equal(shim.pid, null, "kill 先于 ack 时 pid 不得被填充");
});

test("W335-5b (#335): kill 先于已缓冲的 ack——补杀忽略 stdin EOF 的 worker，helper 和全部流收敛", async () => {
  const ackFile = path.join(FIXTURE_DIR, "ack-5b.json");
  let child;
  const shim = spawnFakeHelper(makeLaunchConfig("busy", { ackFile }), (cmd, args, opts) => {
    child = spawn(process.execPath, [cmd, ...args], opts);
    return child;
  });
  const events = collectEvents(shim);
  // 暂停 data 投递，但 helper 的真实 ack 已写入管道（写回调落 ackFile）。
  shim.stderr.pause();
  let workerPid;
  try {
    workerPid = await waitFor(() => JSON.parse(readFileSync(ackFile, "utf8")).pid);
    assert.equal(shim.pid, null, "ack 已写入管道，但尚未交给 shim");
    assert.equal(isProcessGone(workerPid), false, "前提：worker 仍存活且忽略 stdin EOF");
    assert.equal(isProcessGone(child.pid), false, "前提：helper 尚在等待交付标记");
    shim.kill("SIGKILL");
    shim.stderr.resume();
    await waitFor(() => events.some((e) => e.kind === "close"));
    assert.equal(shim.pid, workerPid, "kill 前已写出的 ack 必须仍可被解析");
    await waitFor(() => isProcessGone(workerPid), 3000, 20);
    assert.equal(isProcessGone(child.pid), true, "helper 也必须退出");
    assert.equal(shim.stderr.destroyed, true, "补杀后 stderr 必须关闭");
    assert.equal(events.filter((e) => e.kind === "error").length, 0);
  } finally {
    shim.kill("SIGKILL");
    if (workerPid && !isProcessGone(workerPid)) process.kill(workerPid, "SIGKILL");
    if (!isProcessGone(child.pid)) child.kill("SIGKILL");
  }
});

// #335 RC：无 ack 的 helper 已退，但 worker 继承了 stderr 写端，close 不能无限等待 EOF。
for (const exitWithoutAck of [false, true]) {
  test(`W335-5c (#335): helper ${exitWithoutAck ? "exit 后 kill" : "kill 后 exit"}，未获 ack 且 stderr 仍被 worker 持有时有界收敛`, async () => {
    const pidFile = path.join(FIXTURE_DIR, `pid-5c-${exitWithoutAck}`);
    const deliveryMarker = path.join(FIXTURE_DIR, `delivery-5c-${exitWithoutAck}`);
    let child;
    let finishWrite;
    let helperExited = false;
    const shim = spawnFakeHelper(makeLaunchConfig("no-ack-worker", { pidFile, deliveryMarker, exitWithoutAck }), (cmd, args, opts) => {
      child = spawn(process.execPath, [cmd, ...args], opts);
      // worker 不读取 stdin；控制成功写回调的投递时序，同时保留真实的 stderr 继承管道。
      child.stdin.write = (_payload, callback) => { finishWrite = callback; return true; };
      child.on("exit", () => { helperExited = true; });
      return child;
    });
    const events = collectEvents(shim);
    let workerPid;
    try {
      shim.send({ id: 5 });
      assert.equal(typeof finishWrite, "function");
      workerPid = await waitFor(() => Number(readFileSync(pidFile, "utf8")));
      if (exitWithoutAck) await waitFor(() => helperExited);
      assert.equal(helperExited, exitWithoutAck);
      assert.equal(shim.pid, null);
      assert.equal(isProcessGone(workerPid), false, "前提：未获 ack 的 worker 持有 stderr 写端");
      assert.equal(shim.stderr.destroyed, false);
      writeFileSync(deliveryMarker, "delivered");

      const startedAt = Date.now();
      shim.kill("SIGKILL");
      await waitFor(() => events.some((e) => e.kind === "close"), 1000);
      assert.ok(Date.now() - startedAt < 1000, "不得等待存活 worker 的 stderr EOF");
      assert.equal(isProcessGone(workerPid), false, "前提：close 发生时 worker 尚存活");
      assert.deepEqual(kindsOf(events), ["error", "exit", "close"]);
      assert.equal(shim.stderr.destroyed, true);
      assert.equal(existsSync(deliveryMarker), false, "交付标记须随终态回收");
      finishWrite();
      assert.equal(existsSync(deliveryMarker), false, "迟到的成功写回调不得重新创建交付标记");
    } finally {
      if (workerPid && !isProcessGone(workerPid)) process.kill(workerPid, "SIGKILL");
      if (!helperExited) child.kill("SIGKILL");
      await waitFor(() => events.some((e) => e.kind === "close"));
      rmSync(deliveryMarker, { force: true });
    }
  });
}

// #335 RC：延迟的成功写回调不得在 helper exit 后或 terminal 发出期间补写已回收标记。
for (const helperExited of [true, false]) {
  test(`W335-5d (#335): ${helperExited ? "helper exit 后" : "spawn 失败 terminal 中"}迟到的 stdin 写回调不落交付标记`, () => {
    const deliveryMarker = path.join(FIXTURE_DIR, `delivery-5d-${helperExited}`);
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const callbacks = [];
    child.stdin.write = (_payload, callback) => { callbacks.push(callback); return true; };
    const shim = spawnFakeHelper(makeLaunchConfig("no-ack", { deliveryMarker }), () => child);
    collectEvents(shim);
    shim.send({ id: 1 });
    shim.send({ id: 2 });
    try {
      if (helperExited) {
        child.emit("exit", 0);
        callbacks[0]();
        assert.equal(existsSync(deliveryMarker), false, "helper 已退但 close 未发出时不得落标记");
      } else {
        child.emit("error", new Error("spawn failed"));
      }
      writeFileSync(deliveryMarker, "delivered");
      shim.on("exit", () => callbacks[1]());
      child.emit("close", 0);
      assert.equal(existsSync(deliveryMarker), false, "terminal 回收后、close 发出前不得补写标记");
    } finally {
      rmSync(deliveryMarker, { force: true });
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
  });
}

for (const killBeforeAck of [false, true]) {
  test(`W335-5${killBeforeAck ? "f" : "e"} (#335): ${killBeforeAck ? "kill 后失败 ack 不得取消有界 stderr 排空" : "未 kill 时失败 ack 不强制关流"}，保留失败诊断`, async () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    const shim = spawnFakeHelper(makeLaunchConfig("no-ack"), () => child);
    const events = collectEvents(shim);
    try {
      child.emit("exit", 1);
      if (killBeforeAck) shim.kill("SIGKILL");
      child.stderr.write(`${JSON.stringify({ ok: false, stage: "create-process", win32Error: 5 })}\n`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(shim.stderr.destroyed, killBeforeAck, "仅已请求 kill 时须在排空窗口后强制关流，失败 ack 不得取消该窗口");
      child.emit("close", 1);
      assert.deepEqual(kindsOf(events), ["error", "exit", "close"]);
      assert.match(events[0].err.message, /stage=create-process win32Error=5/);
    } finally {
      child.emit("close", 1);
    }
  });
}

test("W335-6 (#335): kill 后 ack 已达——process.kill 直杀 worker，helper 终态经 close 收敛", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-6.txt`);
  const deliveryMarker = path.join(FIXTURE_DIR, "delivery-6");
  let child;
  const killCalls = [];
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { pidFile, deliveryMarker }), (cmd, args, opts) => {
    child = spawn(process.execPath, [cmd, ...args], opts);
    const kill = child.kill.bind(child);
    child.kill = (sig) => {
      killCalls.push(sig);
      return kill(sig);
    };
    // 模拟 helper 退出时尚未清理的交付标记；exit 先于 close，因此终态必须回收。
    child.on("exit", () => writeFileSync(deliveryMarker, "delivered"));
    return child;
  });
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  const workerPid = shim.pid; // #335 保真：ack pid＝worker 子进程 PID
  shim.kill("SIGKILL");
  await waitFor(() => events.some((e) => e.kind === "close"));
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "ack 已达时 kill 不得再产生 error");
  assert.ok(events.some((e) => e.kind === "exit") && events.some((e) => e.kind === "close"));
  await waitFor(() => isProcessGone(workerPid), 3000, 20, "kill 后 worker 进程必须已终止");
  assert.deepEqual(
    { killCalls, markerExists: existsSync(deliveryMarker) },
    { killCalls: ["SIGKILL"], markerExists: false },
    "ack 已达而 helper 尚在交付门时，必须立即 kill helper，且终态回收遗留的交付标记",
  );
});

test("W335-7 (#335): JSON 行分帧——stderr ack 跨 chunk 半行拼接、stdout 消息跨 chunk 拼接、非 JSON 诊断行忽略", () => withEnvStallRetry("W335-7", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-7.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("chunked", { pidFile }));
  const events = collectEvents(shim);
  // 请求先于 ack 写入（管道缓冲），fixture 启动后分块回 ack 与消息
  shim.send({ id: 7, script: "", url: "", host: "" });
  await waitFor(() => events.some((e) => e.kind === "message"), 8000);
  const msgs = events.filter((e) => e.kind === "message");
  assert.equal(msgs.length, 1, `分帧后必须恰好一条 message（garbage 行忽略），实际 ${msgs.length}`);
  assert.deepEqual(msgs[0].msg, { id: 7, outcome: "S DIRECT" });
  assert.equal(shim.pid, Number(readFileSync(pidFile, "utf8")), "跨 chunk 半行 ack 必须正确拼接");
  assert.equal(events.filter((e) => e.kind === "error").length, 0);
  await waitFor(() => events.some((e) => e.kind === "close"), 8000);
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

test("W335-10c (#335): ACL 最小权限面——用户目录及其祖先/中间目录不授 RX，卷根和用户目录不授继承权限", () => {
  const userHomeDir = "C:\\Users\\devbee";
  const runtime = "C:\\Users\\DevBee\\AppData\\Local\\Programs\\DeepSeek Harness";
  const pkg = "C:\\Users\\devbee\\.dsh\\profiles\\desktop\\node_modules\\dsh-fleetseek";
  const build = (execPath, workerPath, home = userHomeDir) => buildWindowsPacSandboxProfile({
    execPath,
    workerPath,
    userHomeDir: home,
    realpathFn: (p) => p,
    existsFn: () => true,
  });

  const installed = build(`${runtime}\\DeepSeek Harness.exe`, `${pkg}\\src\\pac-eval-worker.js`, "c:\\USERS\\devbee\\");
  assert.deepEqual(installed?.grantTargets, { inherit: [runtime, pkg], traverse: [] });
  const elsewhere = build("C:\\opt\\node-v24\\bin\\node.exe", "C:\\repo\\dsh-fleetseek\\src\\w.js");
  assert.deepEqual(elsewhere?.grantTargets, {
    inherit: ["C:\\opt\\node-v24\\bin", "C:\\repo\\dsh-fleetseek"],
    traverse: ["C:\\opt\\node-v24", "C:\\opt", "C:\\repo"],
  });
  // 相同前缀的兄弟目录不属于用户目录，仍按普通路径授非继承祖先权限。
  const sibling = build("C:\\Users\\devbee2\\runtime\\node.exe", `${pkg}\\src\\w.js`);
  assert.deepEqual(sibling?.grantTargets.traverse, ["C:\\Users\\devbee2"]);

  const safeExec = "C:\\opt\\node\\node.exe";
  const safeWorker = "C:\\repo\\pkg\\src\\w.js";
  for (const root of ["C:\\", "\\\\server\\share\\", "C:\\Users\\DEVbee\\", "C:\\Users\\"]) {
    assert.equal(build(`${root}node.exe`, safeWorker), null, `runtime 目录不得继承授予 ${root}`);
    assert.equal(build(safeExec, `${root}src\\w.js`), null, `包根不得继承授予 ${root}`);
  }

  const unc = build("\\\\server\\share\\Users\\dev\\runtime\\node.exe", safeWorker, "\\\\SERVER\\SHARE\\Users\\dev");
  assert.deepEqual(unc?.grantTargets.traverse, ["C:\\repo"], "UNC 用户目录也不得授祖先 RX");
});

test("W335-10c (#335): USERPROFILE 短路径/联接点及 realpath 目标同时参与最小权限判断", () => {
  const userHomeDir = "C:\\Users\\DEV~1";
  const realHome = "D:\\Homes\\dev";
  const safeExec = "C:\\opt\\node\\node.exe";
  const safeWorker = "C:\\repo\\pkg\\src\\w.js";
  const build = (execPath, workerPath, realpathFn = (p) => p === userHomeDir ? realHome : p, home = userHomeDir) =>
    buildWindowsPacSandboxProfile({ execPath, workerPath, userHomeDir: home, realpathFn });
  const runtime = `${realHome}\\AppData\\Runtime`;
  const pkg = `${realHome}\\plugins\\fleetseek`;
  for (const home of [userHomeDir, `  ${userHomeDir}  `]) {
    const installed = build(`${runtime}\\node.exe`, `${pkg}\\src\\w.js`, undefined, home);
    assert.deepEqual(installed?.grantTargets, { inherit: [runtime, pkg], traverse: [] });
    for (const root of [userHomeDir, "C:\\Users", realHome, "D:\\Homes"]) {
      assert.equal(build(`${root}\\node.exe`, safeWorker, undefined, home), null, `runtime 不得继承授予 ${root}`);
      assert.equal(build(safeExec, `${root}\\src\\w.js`, undefined, home), null, `包根不得继承授予 ${root}`);
    }
  }
  const fallback = build(`${userHomeDir}\\node.exe`, safeWorker, (p) => {
    if (p === userHomeDir) throw new Error("mock realpath unavailable");
    return p;
  });
  assert.equal(fallback, null, "realpath 不可用时仍须保护原始 USERPROFILE");
});

test("W335-10c (#335): extended 路径的 drive/UNC 用户目录排除及共享根保护", () => {
  const safeExec = "C:\\opt\\node\\node.exe";
  const safeWorker = "C:\\repo\\pkg\\src\\w.js";
  const build = (execPath, workerPath, userHomeDir) => buildWindowsPacSandboxProfile({
    execPath, workerPath, userHomeDir, realpathFn: (p) => p,
  });
  const driveHome = "C:\\Users\\dev";
  const extendedDrive = "\\\\?\\C:\\Users\\dev";
  const uncHome = "\\\\server\\share\\Users\\dev";
  const extendedUnc = "\\\\?\\uNc\\server\\share\\Users\\dev";
  for (const [home, extendedHome] of [[driveHome, extendedDrive], [uncHome, extendedUnc]]) {
    for (const [root, sameHome] of [[home, extendedHome], [extendedHome, home]]) {
      assert.equal(build(`${root}\\node.exe`, safeWorker, sameHome), null);
      assert.equal(build(safeExec, `${root}\\src\\w.js`, sameHome), null);
      const runtime = `${root}\\AppData\\Runtime`;
      const pkg = `${root}\\plugins\\fleetseek`;
      assert.deepEqual(build(`${runtime}\\node.exe`, `${pkg}\\src\\w.js`, sameHome)?.grantTargets,
        { inherit: [runtime, pkg], traverse: [] });
    }
  }
  for (const root of ["\\\\?\\C:\\", "\\\\?\\UNC\\server\\share\\", "\\\\?\\uNc\\server\\share\\"]) {
    assert.equal(build(`${root}node.exe`, safeWorker, driveHome), null);
    assert.equal(build(safeExec, `${root}src\\w.js`, driveHome), null);
  }
  const unrelatedUnc = build("\\\\?\\UNC\\server\\share\\tools\\node\\node.exe", safeWorker, driveHome);
  assert.deepEqual(unrelatedUnc?.grantTargets.traverse, ["\\\\?\\UNC\\server\\share\\tools", "C:\\repo"]);
});

test("W335-10c (#335): USERPROFILE 缺省/空白回退 homedir，显式空白参数安全处理", (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const profile = process.env.USERPROFILE;
  const build = (opts) => buildWindowsPacSandboxProfile({
    execPath: "D:\\Homes\\dev\\node.exe", workerPath: "C:\\repo\\pkg\\src\\w.js", realpathFn: (p) => p, ...opts,
  });
  try {
    Object.defineProperty(process, "platform", { value: "win32", configurable: true });
    t.mock.method(os, "homedir", () => "D:\\Homes\\dev");
    for (const userprofile of [undefined, "   ", " \t "]) {
      if (userprofile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = userprofile;
      assert.equal(build(), null, "无有效 USERPROFILE 时 homedir 仍不得继承授予");
    }
    const explicitWhitespace = build({ execPath: "C:\\opt\\node\\node.exe", userHomeDir: "   " });
    assert.ok(explicitWhitespace);
  } finally {
    Object.defineProperty(process, "platform", platform);
    if (profile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = profile;
  }
});

test("W335-10c (#335): 大小写与 extended 前缀差异不重复授权、继承祖先不入 traverse", () => {
  const build = (execPath, workerPath) => buildWindowsPacSandboxProfile({ execPath, workerPath, realpathFn: (p) => p });
  const same = build("c:\\opt\\pkg\\node.exe", "C:\\OPT\\PKG\\src\\w.js");
  assert.deepEqual(same?.grantTargets, { inherit: ["c:\\opt\\pkg"], traverse: ["c:\\opt"] });
  const nested = build("c:\\opt\\pkg\\node\\node.exe", "C:\\OPT\\PKG\\src\\w.js");
  assert.deepEqual(nested?.grantTargets, { inherit: ["c:\\opt\\pkg\\node", "C:\\OPT\\PKG"], traverse: ["c:\\opt"] });
  const extended = build("\\\\?\\C:\\opt\\pkg\\node.exe", "c:\\OPT\\PKG\\src\\w.js");
  assert.deepEqual(extended?.grantTargets, { inherit: ["\\\\?\\C:\\opt\\pkg"], traverse: ["\\\\?\\C:\\opt"] });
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

test("W335-13b (#335): ACL 回收部分失败——仅移除回收成功的目标，失败目标下次仍可重试", () => {
  const first = "C:\\rt-335-revoke-first";
  const second = "C:\\rt-335-revoke-second";
  const calls = [];
  const okRunner = (args) => {
    calls.push(args);
    return { status: 0, stdout: "", stderr: "" };
  };
  ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [first, second] }, icaclsRunner: okRunner });
  calls.length = 0;
  try {
    const summary = revokeWindowsPacSandboxAclIfGranted({
      icaclsRunner: (args) => args[0] === second
        ? { status: 1, stdout: "", stderr: "Access is denied." }
        : okRunner(args),
    });
    assert.deepEqual(summary.granted, [first]);
    assert.deepEqual(summary.failed.map(({ path }) => path), [second]);
    assert.deepEqual(calls, [[first, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
    calls.length = 0;
    const retry = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: okRunner });
    assert.deepEqual(retry.granted, [second]);
    assert.deepEqual(calls, [[second, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: okRunner }).granted, []);
    assert.equal(calls.length, 1, "全部成功回收后不得再尝试");
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: okRunner });
  }
});

test("W335-13c (#335): 已有 zh-CN ALL APPLICATION PACKAGES ACE 必须跳过且不回收", () => {
  const dir = "C:\\rt-335-zh-cn";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    return { status: 0, stdout: "APPLICATION PACKAGE AUTHORITY\\所有应用程序包:(OI)(CI)(RX)", stderr: "" };
  };
  try {
    assert.deepEqual(ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] }, icaclsRunner }),
      { granted: [], skipped: [dir], failed: [] });
    assert.deepEqual(calls, [[dir]], "不得覆盖已有的本地化 ACE");
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
    assert.deepEqual(calls, [[dir]], "不得回收预存在的本地化 ACE");
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner });
  }
});

test("W335-13d (#335): 已授 ACL 回收集按大小写与 extended 前缀去重，保留原始路径", () => {
  const dir = "C:\\rt-335-Cased";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    return { status: 0, stdout: "", stderr: "" };
  };
  try {
    for (const alias of [dir, dir.toLowerCase(), `\\\\?\\${dir}`]) {
      assert.deepEqual(ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [alias] }, icaclsRunner }).granted, [alias]);
    }
    calls.length = 0;
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, [dir]);
    assert.deepEqual(calls, [[dir, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner });
  }
});

test("W335-13e (#335): icacls 读取失败须 fail-closed——零 grant 零记账仅记 failed", () => {
  // 教训来源：0.6.1 RC 独立复核 P1（Refs #335）。读取失败 ≠ 无 ACE——icacls 无法区分授权归属，
  // 若读败仍授予，卸载时 /remove:g 会把目录上既有的 ALL APPLICATION PACKAGES ACE 连坐删除。
  // 语义三分：读成功含 SID→skipped／读成功不含→grant／读失败（error、status≠0、空结果）→零触碰仅记 failed。
  const errDir = "C:\\rt-335e-readerr";
  const failDir = "C:\\rt-335e-readfail";
  const okDir = "C:\\rt-335e-grantok";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) {
      if (args[0] === errDir) return { error: Object.assign(new Error("spawn icacls EBUSY"), { code: "EBUSY" }) };
      if (args[0] === failDir) return { status: 1, stdout: "", stderr: "Unexpected error processing ACLs." };
      return { status: 0, stdout: "BUILTIN\\Users:(RX)", stderr: "" }; // 正常目录：可读且无 ALL APPLICATION PACKAGES ACE
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  try {
    const summary = ensureWindowsPacSandboxAcl({
      grantTargets: { inherit: [errDir, failDir], traverse: [okDir] },
      icaclsRunner,
    });
    // 两读败目录：granted/skipped 均不含（零触碰），failed 含二者且携可操作原因
    assert.deepEqual(summary.granted, [okDir], "读取失败的目录不得被授予、不得进 granted 集");
    assert.deepEqual(summary.skipped, []);
    assert.deepEqual(summary.failed.map(({ path: p }) => p), [errDir, failDir], "读取失败目录须逐一记 failed");
    assert.match(summary.failed[0].reason, /EBUSY/, "spawn 失败原因须透传");
    assert.match(summary.failed[1].reason, /exit=1/, "非零退出原因须含状态码");
    // 读败目录的 /grant 调用必须零次；正常可读目录仍走 grant（traverse 面 (RX) 非继承）
    assert.deepEqual(
      calls.filter((args) => args.includes("/grant")),
      [[okDir, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(RX)`]],
      "读败目录零 grant 调用；仅读成功且无 SID 者授予",
    );
    // 记账口径：grantedAclTargets 不含读败目录——closeAll 回收集仅授予成功的正常目录
    calls.length = 0;
    const revoke = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner });
    assert.deepEqual(revoke.granted, [okDir], "grantedAclTargets 不得记账读失败的目录");
    assert.deepEqual(calls, [[okDir, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }); // 兜底清账，防污染后续格的回收断言
  }
});

test("W335-13f (#335): icacls 读结果为 null/undefined 亦须 fail-closed——双目录零 grant 零记账", () => {
  // 教训来源：0.6.1 RC 交叉复核（Refs #335）。runner 返回空结果（null/undefined）同样是"读不可辨认"，
  // 与读失败同等处理：零触碰、零授予、零记账，仅记 failed——防误授予后卸载 /remove:g 连坐删既有 ACE。
  // 本格锁定 13e 语义三分中「空结果防御」分支对 null 与 undefined 两种形态均生效。
  const nullDir = "C:\\rt-335f-readnull";
  const undefDir = "C:\\rt-335f-readundef";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) return args[0] === nullDir ? null : undefined;
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [nullDir], traverse: [undefDir] },
    icaclsRunner,
  });
  assert.deepEqual(summary.granted, [], "空读结果目录不得被授予");
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [nullDir, undefDir], "空读结果须逐一记 failed");
  assert.ok(summary.failed.every(({ reason }) => typeof reason === "string" && reason.length > 0),
    "failed 须携非空原因");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "空读结果目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, [],
    "grantedAclTargets 不得记账空读结果的目录");
});

test("W335-13g (#335): icacls 读进程被 signal 杀死（status=null）须 fail-closed 且 reason 带 signal", () => {
  // 教训来源：0.6.1 RC 交叉复核（Refs #335）。status===null 即被 signal 杀死：读不可辨认 → fail-closed；
  // reason 必须携带 signal 信息（exit=null 本身对排障无操作性，交叉复核要求诊断留痕）。
  const dir = "C:\\rt-335g-killed";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    return { status: null, signal: "SIGKILL", stdout: "", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] }, icaclsRunner });
  assert.deepEqual(summary.granted, []);
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [dir]);
  assert.match(summary.failed[0].reason, /signal=SIGKILL/, "被杀原因须带 signal 诊断");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "被杀读目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
});

test("W335-13h (#335): icacls 读 status=0 但 stdout 全空白须 fail-closed——零 grant 零记账", () => {
  // 教训来源：0.6.1 RC 交叉复核（Refs #335）缺口 (b)。status 0 + 全空白 stdout 同样是"读不可辨认"
  // （真实 icacls 成功输出必携路径头与 ACE 行，空/全白输出意味着解析面拿不到任何事实）：
  // 与读失败同等 fail-closed，不得据此判定"无 ACE"而继续 grant。
  const dir = "C:\\rt-335h-blank";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    return { status: 0, stdout: "   ", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] }, icaclsRunner });
  assert.deepEqual(summary.granted, [], "空白读输出不得被判为可辨认的『无 ACE』");
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [dir]);
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "空白读输出目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
});

test("W335-13i (#335): 本地化 ACE 名——字符串形态与 GBK Buffer 无损读回形态均须 fail-closed", () => {
  // 教训来源：0.6.1 RC 交叉复核（Refs #335）缺口 (a)；判定面由 fix/335-icacls-locale 语义迁移——
  // 原格 ②「CP936 字节经 UTF-8 乱码（U+FFFD）→ 指纹 2」随该误判指纹退役，**迁移**（非删除）为
  // 「真实 CP936 字节 Buffer 在无损 latin1 读回下的正确判定」：
  //   ① 字符串形态本地化/乱码 ACE 名（原格 ①，行为不变）：非 ASCII 且无 marker → 指纹 3 fail-closed；
  //   ② GBK Buffer 形态本地化 ACE 名（原格 ②迁移，"所有用户"=CP936 真实字节 CBF9 D3D0 D3C3 BBBB）：
  //     旧 encoding:"utf8" 时代这些字节呈 U+FFFD，指纹 2 借此把**正常中文输出**也误判不可读
  //     （winpc 实机定罪面）；无损读回后字节保真——中文 ACE 名仍是非 ASCII 非 marker 名，
  //     由指纹 3 继续 fail-closed。护栏结论逐格不变：「marker 未命中」≠「无 ACE」，
  //     继续 grant 会让卸载 /remove:g 连坐误删既有 ACE。
  // 对照锁定（防过宽）：GBK 字节只出现在摘要行（非 ACE 行）时输出可辨认、正常授予——见 W335-13k。
  const nameDir = "C:\\rt-335i-localized";
  const gbkDir = "C:\\rt-335i-gbkbuf";
  const localizedOut =
    "C:\\dir\\aaa\r\n" +
    "    BUILTIN\\Administrators:(OI)(CI)(F)\r\n" +
    "    ËùÓÐÓÃ»§:(OI)(CI)(RX)\r\n" +
    "³É¹¦´¦ÀíÁË 1 ¸öÎÄ¼þ\r\n";
  const gbkZhAllUsers = Buffer.from([0xcb, 0xf9, 0xd3, 0xd0, 0xd3, 0xc3, 0xbb, 0xbb]); // 「所有用户」CP936
  assert.match(gbkZhAllUsers.toString("utf8"), /\uFFFD/, "前提：CP936 字节经 UTF-8 解码呈 U+FFFD（旧指纹 2 无法区分正常中文输出的根源）");
  const gbkOut = Buffer.concat([
    Buffer.from("C:\\dir\\bbb\r\n    BUILTIN\\Administrators:(OI)(CI)(F)\r\n    ", "latin1"),
    gbkZhAllUsers,
    Buffer.from(":(OI)(CI)(RX)\r\n", "latin1"),
  ]);
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) {
      return args[0] === nameDir
        ? { status: 0, stdout: localizedOut, stderr: "" }
        : { status: 0, stdout: gbkOut, stderr: Buffer.alloc(0) };
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [nameDir], traverse: [gbkDir] },
    icaclsRunner,
  });
  assert.deepEqual(summary.granted, [], "本地化名（串/Buffer 两形态）读输出不得被判为可辨认的『无 ACE』");
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [nameDir, gbkDir]);
  assert.ok(summary.failed.every(({ reason }) => typeof reason === "string" && reason.length > 0));
  assert.match(summary.failed[1].reason, /ace-names-localized/, "GBK Buffer 形态须命中指纹 3（无损读回下护栏不丢）");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "两指纹目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
});

// ─── #335 GBK/CP936 读回回归锁定（Refs #335，fix/335-icacls-locale）───────────────
// 缺陷终审（winpc 中文 Windows Server 2025 实机 byte 级坐实）：93be830 引入的 icacls 读回以
// encoding:"utf8" 解码——非英文控制台（中文 CP936/GBK）的摘要行（「已成功处理 1 个文件; 处理 0 个
// 文件时失败」）是 GBK 字节，utf8 解码必现 U+FFFD，指纹 2 据此把**正常中文输出**误判为不可读 →
// fail-closed 拒授予 → AppContainer worker 读不了包根 → 探针 false → OSB-004 默认拒绝。
// 修复裁决：defaultIcaclsRunner 改 encoding:null（Buffer 原样读出），消费侧统一 latin1 无损归一化
// （字节↔字符一一对应、零信息丢失），指纹 2（U+FFFD）退役；指纹 1/3 原样保留。
// fixture 纪律：以下均为**真实 CP936 字节**（node Buffer 无 gbk 编码名、iconv-lite 不在依赖，
// 本机 python3 `'…'.encode('gbk')` 生成后内联字节数组——确保是 GBK 字节而非 JS 中文串）。
const GBK_ZH_SUMMARY = Buffer.from([
  // 「已成功处理 1 个文件; 处理 0 个文件时失败」的 CP936 字节（D2D1 B3C9 B9A6 B4A6 C0ED 20 31 …）
  210, 209, 179, 201, 185, 166, 180, 166, 192, 237, 32, 49, 32, 184, 246, 206, 196, 188, 254, 59,
  32, 180, 166, 192, 237, 32, 48, 32, 184, 246, 206, 196, 188, 254, 202, 177, 202, 167, 176, 220,
]);
// 「所有用户」的 CP936 字节（CBF9 D3D0 D3C3BBBB）——本地化 ACE 显示名，非 ACL_MARKER_NAMES。
const GBK_ZH_ACE_NAME = Buffer.from([0xcb, 0xf9, 0xd3, 0xd0, 0xd3, 0xc3, 0xbb, 0xbb]);
// 恒等编码：fixture 中的 ASCII 片段按字节原样入 Buffer（latin1 字节↔字符一一对应）。
const winAscii = (s) => Buffer.from(s, "latin1");
// winpc 实机同款读回形态：ASCII 路径头行 + ACE 行（调用方给字节）+ GBK 摘要行。
function gbkReadBackBuf(aceBufs, summaryBuf = GBK_ZH_SUMMARY) {
  return Buffer.concat([winAscii("C:\\wpd\\rcfull\r\n"), ...aceBufs, summaryBuf, winAscii("\r\n")]);
}
const ACE_ASCII = winAscii("    BUILTIN\\Administrators:(OI)(CI)(F)\r\n");
const ACE_EN_PAC = winAscii("    NT AUTHORITY\\ALL APPLICATION PACKAGES:(OI)(CI)(RX)\r\n");
const ACE_GBK_ZH = Buffer.concat([winAscii("    "), GBK_ZH_ACE_NAME, winAscii(":(OI)(CI)(RX)\r\n")]);

function assertRealGbkFixture() {
  // 前提锁：GBK 字节经 utf8 解码必现 U+FFFD（旧指纹 2 的触发面），经 latin1 无损解码零信息丢失。
  assert.ok(GBK_ZH_SUMMARY.toString("utf8").includes("\uFFFD"), "fixture 必须是真实 GBK 字节（utf8 解码呈 U+FFFD）");
  assert.ok(!GBK_ZH_SUMMARY.toString("latin1").includes("\uFFFD"), "latin1 无损解码不得出现 U+FFFD");
  assert.equal(GBK_ZH_SUMMARY.toString("latin1").includes(" 1 "), true, "latin1 保留 ASCII 片段（字节级一一对应）");
}

test("W335-13j (#335 回归): GBK(CP936) Buffer 读回＋英文显示名 ACE——幂等 skipped，GBK 摘要行不得影响 marker 判定", () => {
  // 矩阵格 a（Refs #335）：ACE 行含 ALL APPLICATION PACKAGES 英文显示名 → skipped。
  // Buffer 形态在旧代码也绿——icaclsOutputHasSid 经模板串化拿 ASCII 字节不受 GBK 摘要影响，且
  // marker 检查先于可辨认性检查；本格的锁定价值＝修复后该短路语义不回退（与格 b 构成互补）。
  // utf8-string 形态（winpc 生产 pre-fix 输出形状）同格断言：marker 命中路径不受 U+FFFD 影响。
  assertRealGbkFixture();
  const dirBuf = "C:\\rt-335j-buf";
  const dirStr = "C:\\rt-335j-utf8str";
  const gbkBuf = gbkReadBackBuf([ACE_EN_PAC, ACE_ASCII]);
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) {
      return args[0] === dirBuf
        ? { status: 0, stdout: gbkBuf, stderr: Buffer.alloc(0) }
        : { status: 0, stdout: gbkBuf.toString("utf8"), stderr: "" };
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [dirBuf], traverse: [dirStr] },
    icaclsRunner,
  });
  assert.deepEqual(summary.skipped, [dirBuf, dirStr], "GBK 摘要行不得影响『已含 SID → skipped』幂等判定");
  assert.deepEqual(summary.granted, []);
  assert.deepEqual(summary.failed, [], "正常中文输出不得记 failed");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "skipped 目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
});

test("W335-13k (#335 回归): GBK(CP936) 读回＋无 marker 英文 ACE 必须授予——utf8 有损读回的 U+FFFD 误判指纹退役", () => {
  // 矩阵格 b（Refs #335）＝winpc 实机定罪格：无 marker 的英文 ACE＋GBK 摘要行。
  // 旧代码（encoding:"utf8"）：正常中文摘要被解码为 U+FFFD → 指纹 2「stdout-utf8-replacement」
  //   误判不可读 → fail-closed 拒授予 → 沙箱整体失效（实机 reason 逐字：
  //   read-unreadable: stdout-utf8-replacement (CP936/GBK 字节被 UTF-8 解码为 U+FFFD)）。
  // 修复后：Buffer→latin1 无损归一化，GBK 摘要行非 ACE 行、无指纹命中 → 正常授予。
  // 双形态：Buffer＝修复后 defaultIcaclsRunner（encoding:null）的真实产出形状；
  //   utf8-string＝winpc pre-fix 生产形状，锁「字符串里出现 U+FFFD 不再触发 fail-closed」。
  assertRealGbkFixture();
  const dirBuf = "C:\\rt-335k-buf";
  const dirStr = "C:\\rt-335k-utf8str";
  const gbkBuf = gbkReadBackBuf([ACE_ASCII]);
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) {
      return args[0] === dirBuf
        ? { status: 0, stdout: gbkBuf, stderr: Buffer.alloc(0) }
        : { status: 0, stdout: gbkBuf.toString("utf8"), stderr: "" };
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  try {
    const summary = ensureWindowsPacSandboxAcl({
      grantTargets: { inherit: [dirBuf], traverse: [dirStr] },
      icaclsRunner,
    });
    assert.deepEqual(summary.granted, [dirBuf, dirStr], "GBK 摘要行不得令正常读回误判不可读（两形态都必须授予）");
    assert.deepEqual(summary.skipped, []);
    assert.deepEqual(summary.failed, []);
    assert.deepEqual(
      calls.filter((args) => args.includes("/grant")),
      [
        [dirBuf, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(OI)(CI)(RX)`],
        [dirStr, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(RX)`],
      ],
      "两形态各一次 grant（inherit (OI)(CI)(RX)／traverse (RX)）",
    );
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }); // 清账防污染后续格的回收断言
  }
});

test("W335-13l (#335 回归): GBK(CP936) 中文 ACE 名读回必须继续 fail-closed——无损 latin1 读回下指纹 3 护栏不丢", () => {
  // 矩阵格 c（Refs #335）：ACE 行为 GBK 中文显示名（「所有用户」）且无 marker。
  // GBK 中文名在 latin1 无损解码下仍是非 ASCII 字符（护栏效力与 utf8 时代等价），且 latin1 串中
  // 不含 marker（GBK 字节 ≠ UTF-8 字节，「所有应用程序包」marker 不命中）→ 指纹 3 继续 fail-closed。
  // 锁定的是「退役指纹 2 ≠ 放宽指纹 3」：Buffer 形态旧代码走 `typeof stdout === "string"` 落空、
  // 解析面失明，此格旧实现在 encoding:null 语义下会被误授予——本用例即防「归一化遗漏 Buffer」回退。
  assertRealGbkFixture();
  const dir = "C:\\rt-335l-gbkace";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) return { status: 0, stdout: gbkReadBackBuf([ACE_ASCII, ACE_GBK_ZH]), stderr: Buffer.alloc(0) };
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] }, icaclsRunner });
  assert.deepEqual(summary.granted, [], "GBK 本地化 ACE 名（无 marker）不得被授予");
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [dir]);
  assert.match(summary.failed[0].reason, /ace-names-localized/, "Buffer 形态必须命中指纹 3（本地化 ACE 名护栏）");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "指纹 3 目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, [], "指纹 3 目录不得记账");
});

test("W335-13m (#335 回归): 全空白 stdout 双形态（Buffer/字符串）均 fail-closed——指纹 1 不因 Buffer 形态失明", () => {
  // 矩阵格 d（Refs #335）：status 0＋全空白。字符串形态由既有 W335-13h 锁定（本用例引用其语义，
  // 不重复造轮）；Buffer 形态是 defaultIcaclsRunner encoding:null 后的真实形状——旧代码
  // `typeof stdout === "string"` 落空即解析面失明，会被误授予，本格锁归一化覆盖指纹 1。
  const dirBuf = "C:\\rt-335m-buf";
  const dirStr = "C:\\rt-335m-str"; // 同 W335-13h 字符串语义的显式双形态断言
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    return args[0] === dirBuf
      ? { status: 0, stdout: Buffer.from("   ", "latin1"), stderr: Buffer.alloc(0) }
      : { status: 0, stdout: "   ", stderr: "" };
  };
  const summary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dirBuf], traverse: [dirStr] }, icaclsRunner });
  assert.deepEqual(summary.granted, [], "全空白读回（两形态）不得被判为可辨认的『无 ACE』");
  assert.deepEqual(summary.skipped, []);
  assert.deepEqual(summary.failed.map(({ path: p }) => p), [dirBuf, dirStr]);
  assert.match(summary.failed[0].reason, /stdout-blank/, "Buffer 形态必须命中指纹 1");
  assert.deepEqual(calls.filter((args) => args.includes("/grant")), [], "空白读回目录零 grant 调用");
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
});

test("W335-13n (#335 回归): 字符串 stdout 旧 mock 兼容——普通字符串原样使用，不得要求 Buffer", () => {
  // 矩阵格 e（Refs #335）：既有测试 mock（W335-13/13b/13c/13e/13h/13i）全部传普通字符串——
  // 消费侧归一化必须「string 原样、Buffer 则 latin1」双兼容。既有串形态判定不重复造轮
  // （skipped 见 W335-13、zh-CN 名 skipped 见 W335-13c、读败串见 W335-13e、全空白串见 W335-13h、
  // 本地化串名见 W335-13i）；本格补锁最基础的串形态正反双路，防归一化改造把 mock 面打挂。
  const grantDir = "C:\\rt-335n-strgrant";
  const skipDir = "C:\\rt-335n-strskip";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 1) {
      return args[0] === skipDir
        ? { status: 0, stdout: "C:\\dir\r\n    NT AUTHORITY\\ALL APPLICATION PACKAGES:(OI)(CI)(RX)\r\n", stderr: "" }
        : { status: 0, stdout: "C:\\dir\r\n    BUILTIN\\Users:(RX)\r\n", stderr: "" };
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  try {
    const summary = ensureWindowsPacSandboxAcl({
      grantTargets: { inherit: [grantDir], traverse: [skipDir] },
      icaclsRunner,
    });
    assert.deepEqual(summary.granted, [grantDir], "无 marker 的 ASCII 字符串读回仍走 grant");
    assert.deepEqual(summary.skipped, [skipDir], "含 marker 的 ASCII 字符串读回仍 skipped");
    assert.deepEqual(summary.failed, []);
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner });
  }
});

test(
  "W335-13o (#335 回归): defaultIcaclsRunner 无损读回端到端锁定——PATH 注入假 icacls 吐真实 GBK 字节",
  {
    skip:
      process.platform === "win32"
        ? "#335 win32：真实 System32\\icacls.exe 无法被 PATH 前插稳定遮蔽，无损读回真机格由 WS-W1（winpc 实机已坐实）覆盖"
        : false,
  },
  () => {
    // runner 形态锁定（Refs #335）：行为级等价锁「encoding:null 无损读回不回退」——
    // node:test（本仓 Node 26）无 mock.module，直接改 process.env.PATH 让**真实** defaultIcaclsRunner
    // （经 ensureWindowsPacSandboxAcl 默认参）spawn 到吐 GBK 字节的假 icacls：
    //   旧 runner（encoding:"utf8"）→ stdout 串含 U+FFFD → 指纹 2 误判 → failed（先红）；
    //   新 runner（encoding:null）→ Buffer → latin1 → 无指纹命中 → granted（后绿）。
    // 摘要行由假 icacls 按字节原样吐出（cat fixture），fixture 与 winpc 实机同款。
    const binDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-fake-icacls-"));
    const fixtureDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-gbk-fix-"));
    const fixtureFile = path.join(fixtureDir, "readback.bin");
    writeFileSync(fixtureFile, gbkReadBackBuf([ACE_ASCII])); // 无 marker 英文 ACE + GBK 摘要行
    const grantMarker = path.join(fixtureDir, "granted");
    writeFileSync(
      path.join(binDir, "icacls"),
      [
        "#!/bin/sh",
        `if [ $# -eq 1 ]; then cat ${JSON.stringify(fixtureFile)}; exit 0; fi`,
        `case "$*" in *"/grant"*) touch ${JSON.stringify(grantMarker)}; printf 'Successfully processed 1 files\\r\\n'; exit 0;; esac`,
        "printf 'processed\\r\\n'; exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    chmodSync(path.join(binDir, "icacls"), 0o755);
    const dir = path.join(fixtureDir, "target");
    const savedPath = process.env.PATH;
    process.env.PATH = `${binDir}:${savedPath}`;
    try {
      const summary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] } }); // 默认 runner＝真实 spawnSync
      assert.deepEqual(summary.failed, [], `真实 runner 读回 GBK 输出不得误判不可读（got ${JSON.stringify(summary.failed)}）`);
      assert.deepEqual(summary.granted, [dir], "GBK 摘要行＋无 marker ACE：无损读回下必须授予（U+FFFD 指纹已退役）");
      assert.ok(existsSync(grantMarker), "grant 必须真实 spawn 到假 icacls（端到端链路前提）");
    } finally {
      process.env.PATH = savedPath;
      revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) });
      rmSync(binDir, { recursive: true, force: true });
      rmSync(fixtureDir, { recursive: true, force: true });
    }
  },
);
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
    assert.equal(isProcessGone(workerPid), false, "kill 前首个 ack 的 worker 必须仍存活");
    shim.kill("SIGKILL");
    await waitFor(
      () => isProcessGone(workerPid),
      3000,
      20,
      "kill 必须命中首个 ack 的 worker PID",
    );
    assert.equal(isProcessGone(decoyPid), false, "kill 不得命中伪造 ack 的 pid（诱饵进程必须存活）");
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

test("W335-15b (#335): worker stdio 形态——收到请求行后 stdin EOF 不得打断在途 stdout 应答", async () => {
  const preload = path.join(FIXTURE_DIR, "delay-stdout.mjs");
  // 模拟管道背压：延迟实际写入及其回调。只延迟回调而让数据立即进入管道可能掩盖截断。
  writeFileSync(preload, [
    "const write = process.stdout.write.bind(process.stdout);",
    "process.stdout.write = (...args) => {",
    "  setTimeout(() => write(...args), 50);",
    "  return true;",
    "};",
  ].join("\n"));
  const worker = spawn(process.execPath, ["--import", pathToFileURL(preload).href, PAC_WORKER_FILE], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, FLEETSEEK_PAC_STDIO_IPC: "1" },
  });
  try {
    let output = "";
    let terminal;
    worker.stdout.setEncoding("utf8");
    worker.stdout.on("data", (chunk) => { output += chunk; });
    worker.on("close", (code, signal) => { terminal = { code, signal }; });
    const request = {
      id: 15,
      script: "function FindProxyForURL() { return 'DIRECT'; }",
      url: "https://x.invalid/",
      host: "x.invalid",
    };
    worker.stdin.write(`${JSON.stringify(request)}\n`);
    worker.stdin.end();
    await waitFor(() => terminal, 8000);
    assert.deepEqual(terminal, { code: 0, signal: null });
    assert.equal(output, `${JSON.stringify({ id: 15, outcome: "SDIRECT" })}\n`, "stdin EOF 不得使未完成的 stdout 写入丢失");
  } finally {
    worker.kill("SIGKILL");
  }
});

test("W335-15c (#335): worker stdio 形态——无请求即 stdin EOF 仍须及时退出", async () => {
  const worker = spawn(process.execPath, [PAC_WORKER_FILE], {
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, FLEETSEEK_PAC_STDIO_IPC: "1" },
  });
  try {
    let terminal;
    let output = "";
    worker.stdout.setEncoding("utf8");
    worker.stdout.on("data", (chunk) => { output += chunk; });
    worker.on("close", (code, signal) => { terminal = { code, signal }; });
    worker.stdin.end();
    await waitFor(() => terminal, 3000);
    assert.deepEqual(terminal, { code: 0, signal: null });
    assert.equal(output, "");
  } finally {
    worker.kill("SIGKILL");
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
