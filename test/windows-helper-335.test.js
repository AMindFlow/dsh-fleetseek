// WP-D / #335 (Refs #153/#335) — Windows PAC 沙箱 helper 协议层与 JS 适配单测。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-006/007（契约 §D1/§D3/§D4/§D5，WP-D-335-PLAN）。
//
// #372（CreateProcessW 挂起态竞态回归锁定，2026-12，先红后绿）：v0.6.1 §2 末条「挂起态极窄竞态」修复锁定。
//   修复契约＝helper 于 CreateProcessW 成功、ResumeThread 之前向 stderr 写 pre-resume note
//   {"preResume":true,"mode":"launch","pid":<worker PID>,"helper":…}（非 ack，无 ok/sid 字段）；
//   父侧 shim 消费（first-wins 记录）并在三处回收：① kill() 先于成功 ack 且 note 已达→直杀 worker；
//   ② note 到达时 helper 已退且无成功 ack→即收；③ helper 无成功 ack 终态（exit/close）→自动回收
//   （挂起 worker 无 stdin EOF 自救，父侧 TerminateProcess 是唯一收尸人）。
//   格：跨平台 W372-17/18/19（fixture 镜像新契约→修复前 src 整包红；红证据 /tmp/red-evidence-372.txt）；
//   win32 真二进制面 WH-W6（note 形态/恒先于 ack/wait 模式零 note）与 WH-W7（note 即杀残留竞态真机格）
//   以 WIN32_ONLY_SKIP 于 Server/真机 CI 跑格（#335 同口径；非 win32 无法触达真实 CreateProcessW/Job 语义）。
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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    "// #372 pre-resume note 镜像契约（fixture 保真，#335 §3.3 教训）：真实 helper 于 CreateProcessW 成功、",
    "// ResumeThread 之前写 {preResume:true,mode:launch,pid,helper}——此刻 worker 仍挂起、FIFO 管道保证",
    "// 该行必先于任何 worker 字节由 helper 写出。写出点＝下方「writeAck() 前」（worker 已创建、ack 路径",
    "// 可达的同位点）；no-ack（配置类失败，无 worker）与 no-ack-worker（stderrOnly 形态，ack 永不可达）",
    "// 两模式天然不写＝与真实 helper「ack 前无 note 通道可达」同构。cfg.ackDelayMs 延迟成功 ack（构造",
    "// pre-ack 观察窗）；cfg.exitAfterNote note 后即退（＝helper 在 note 后被强杀、无 ack 形态）；",
    "// cfg.noPreResumeNote＝修复前形态（无该行），仅供红态实证运行，不入用例。",
    "const ackDelayMs = Number(cfg.ackDelayMs ?? 0);",
    "const writePreResumeNote = () => {",
    "  if (cfg.noPreResumeNote) return;",
    "  process.stderr.write(JSON.stringify({ preResume: true, mode: \"launch\", pid: ackPid, helper: \"fake-1.0.0\" }) + \"\\n\");",
    "};",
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
    "  } else if (ackDelayMs > 0) {",
    "    // #372 观察窗：成功 ack 延迟 ackDelayMs 写出（note 已在更早处点写出——pre-ack 窗可控）。",
    "    setTimeout(() => {",
    "      process.stderr.write(ack + \"\\n\", () => {",
    "        if (cfg.ackFile) fs.writeFileSync(cfg.ackFile, ack);",
    "      });",
    "      startDeliveryGate();",
    "    }, ackDelayMs);",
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
    "// #372：pre-resume note——「worker 已创建、成功 ack 未写」同位点写 pid；exitAfterNote 模拟 note 后强杀。",
    "writePreResumeNote();",
    "if (cfg.exitAfterNote) {",
    "  if (cfg.pidFile) { try { fs.writeFileSync(cfg.pidFile, String(ackPid)); } catch {} }",
    "  process.exit(1); // helper 在 note 后被强杀形态：pid 已在 stderr 上发布，ack 永不写出",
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

// Issue: #<待补，P0-1 8.3 短路径绕过> —— W335-10c 假 mock 盲区修正（先红后绿，#176；
// RELEASE-CHECK-carbon.md §一 P0-1）：上方旧格的 mock `(p) => p === userHomeDir ? realHome : p`
// 只展开 home 自身、不展开 execPath/workerPath 里的短名段，虚构了 native 展开行为，造成真机
// 形态（exec 短/home 长）跨平台假绿。本格锁真实语义矩阵两侧：忠实 native mock（短名段全展开，
// 台架详见 test/windows-shortpath-userhomes.test.js）下授予面清零 home；非展开语义（旧 JS
// realpathSync 行为＝identity）下必须 fail-closed 返回 null，绝不带未归一化短路径进授予面。
test("W335-10c (#335, P0-1 8.3 加强): native 忠实展开矩阵＋非展开语义必须 fail-closed", () => {
  const homeLong = "C:\\Users\\fsviewer2";
  const homeShort = "C:\\Users\\FSVIEW~1";
  const execShort = `${homeShort}\\AppData\\Local\\Temp\\fs062\\node\\node.exe`;
  const workerShort = `${homeShort}\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js`;
  // 忠实 native 语义：短名段前缀展开为真名（GetFinalPathNameByHandleW 对全路径生效，不只 home）。
  const nativeMock = (p) => (p === homeShort || p.startsWith(`${homeShort}\\`) ? homeLong + p.slice(homeShort.length) : p);

  const expanded = buildWindowsPacSandboxProfile({
    execPath: execShort, workerPath: workerShort, userHomeDir: homeLong, realpathFn: nativeMock, existsFn: () => true,
  });
  assert.ok(expanded, "native 展开成功不得 fail-closed");
  assert.deepEqual(expanded.grantTargets.traverse, [], "native 展开后 home 及其祖先/中间目录不得入 traverse");
  assert.equal(expanded.execRealpath, `${homeLong}\\AppData\\Local\\Temp\\fs062\\node\\node.exe`);

  // 假语义格（本条即 P0-1 绕过本体，修复前红）：非展开 mock 下授予面会长出 C:\Users\FSVIEW~1
  // 本体（真机 icacls (A;;0x1200a9;;;AC) 误授现场）——唯一安全出口＝null（OSB-004 回退）。
  assert.equal(
    buildWindowsPacSandboxProfile({
      execPath: execShort, workerPath: workerShort, userHomeDir: homeLong, realpathFn: (p) => p, existsFn: () => true,
    }),
    null,
    "注入非展开语义（旧 JS realpath 行为）必须 fail-closed，不得带短名异形进授予面",
  );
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

// ─── #368 ACL 存在性读路＝locale 无关 icacls /save SDDL 通道（0.6.1 发布前复核修复包）────────────
// 三个已实证运行时缺陷（Refs #368，全部在旧「icacls <dir> 显示名子串匹配」读路）：
//   P1  真实 icacls 首行是 `<path> <显示名>:(perm)`（首条 ACE 与路径同行），旧显示名读路只把缩进
//       续行当 ACE 行；且 latin1 归一化下中文 marker「所有应用程序包」对 CP936/GBK 字节永不命中
//       → 首行本地化既有 ACE 判「无 ACE」→ 误 grant → 卸载 /remove:g 连坐删原有 ACE。
//   P2a 指纹 3（ACE 行含非 ASCII 且无 marker → fail-closed）把 `HOST\张三:(OI)(CI)(F)`（GBK）
//       这类合法中文主体目录整体误拒。
//   P2b 对 stdout+stderr 整串小写子串匹配：路径含 S-1-15-2-1、stderr 提及该串、或仅有长前缀 SID
//       S-1-15-2-100 都误判 skipped 零授予。
// 修复裁决（Refs #368）＝ACL 存在性读取改 locale 无关 SDDL 通道：`icacls <dir> /save <tmpfile>`
// 输出 UTF-16LE 文本文件（r4 真机终证：无 BOM；见下方 fixture 纪律三面口径），trustee 恒为 SDDL
// 缩写（AC）或 SID 字面，零显示名零控制台编码
// （先例＝stablyai/orca PR #22490；已确认 `AC` 是 SDDL_ALL_APP_PACKAGES 即 S-1-15-2-1 的标准缩写）。
// fixture 纪律（#368 r4 真机终证改口径）：真实 /save 产物＝无 BOM UTF-16LE（realCiSaveBuf 逐字节
// 复刻真机捕获）；utf16le+BOM（旧版/文档记载兼容形）与无 BOM latin1（简单 mock/fixture 兼容形）
// 均为保留的兼容面夹具，三面并存全锁。
// 回归编号反查：RT-P1/RT-P2a/RT-P2b（#368）与迁移格 W335-13 系列新注全部标 #368。

/** /save 夹具（兼容面，非已证真实形态）：UTF-16LE BOM + 单行 `<path> D:(ace)(ace)…`。
 *  单行＝解析器兼容面之一（#368 r3 起判据为 SDDL 段语法锚，与行形态无关，`src` 内注释登记）；
 *  r4 真机终证：真实形态＝无 BOM UTF-16LE 两行一组（见 realCiSaveBuf）；本夹具降为 BOM 兼容形＋
 *  单行形兼容面保留（WS-W7 真机往返格仍为最强锁）。aces 项＝ACE 段字符串（不含外层括号），或原样拼入的
 *  Buffer（字节级 fixture 用）。 */
function sddlSaveBuf(header, aces) {
  const sddl = `D:${aces.map((ace) => `(${ace})`).join("")}`;
  return Buffer.from(`\uFEFF${header}${sddl}\r\n`, "utf16le");
}

/** /save 两行夹具（r2 外部一手证据指向的兼容形态之一）：UTF-16LE BOM +
 *  路径行 `<pathLine>\r\n` + SDDL 行 `D:(ace)(ace)…\r\n`（SDDL 行行首列 0 起 `D:`）。
 *  #368 r3：真机 CI（WS-W7@a39ed9f）已证伪「双锚必命中」——真实产物即非本形态；本格与
 *  sddlSaveBuf 同降级为兼容面，段语法锚下照常解析。 */
function twoLineSaveBuf(pathLine, aces) {
  const sddl = `D:${aces.map((ace) => `(${ace})`).join("")}`;
  return Buffer.from(`\uFEFF${pathLine}\r\n${sddl}\r\n`, "utf16le");
}

/** /save 拼接段夹具（r3 主假想真实形态，r4 终证证伪后降为锚兼容面）：UTF-16LE BOM + 路径行 +
 *  拼接 SD 行。sd＝完整 SD 段串（SDDL 段间无分隔符 `O:BAG:SYD:P(A;…`——`D:` 前是上一段值字符
 *  `Y`，无空白无换行）。r4 终证（WS-W7 原始字节）：真产物＝无 BOM UTF-16LE 两行一组（SD 行独立
 *  行首 `D:`），非拼接形；段语法锚不对行形态设前提，拼接兼容面仍照常解析，本格保留。 */
function concatSaveBuf(pathLine, sd) {
  return Buffer.from(`\uFEFF${pathLine}\r\n${sd}\r\n`, "utf16le");
}

/** #368 r4 真机字节夹具（终证＝WS-W7 诊断轮 Server 2025 CI 捕获的真实 `icacls /save` 产物原始
 *  字节）：逐字节复刻真机样本——**无 BOM UTF-16LE**（无 FF FE，起手 `66 00`＝'f'+NUL；三代 src
 *  无 BOM 走 latin1 兜底 → 文本 `f\x00l\x00…D\x00:\x00` 交错 NUL → 任何 `D:` 锚必不命中 →
 *  no-sddl，三轮红的根因）＋**两行一组**：路径行（本次 icacls 按叶名写，`fleetseek-335-sddl-*`
 *  相对形）＋行首 `D:[大写flags](` 的 SD 行（flags 恒大写，如 `D:PAI(`；无 `S:` 段；trustee 大写
 *  缩写形 SY/BA/AC）。变体只换叶名与 SD 行 ACE 内容，编码与行结构与真机样本字节一致。 */
function realCiSaveBuf(pathLine, sdLine) {
  return Buffer.from(`${pathLine}\r\n${sdLine}`, "utf16le");
}

/** 读调用三参 [dir, "/save", saveFile] 形态的 mock runner：仅当 argv 为 /save 形态才把
 *  SDDL 字节写入 argv[2] 指向的文件——旧单参读不会落盘，配合新实现 fail-closed，
 *  「读路已彻底退役为 /save 三参」的断言才有判别力（#368）。
 *  acesByPath: Map<dir, {header?, aces: string[]|Buffer[]}>；未登记目录落 defaultAces（默认
 *  「可读且无包 ACE」＝走 grant），extra.defaultAces=null 时不落盘（save-missing 形态）。 */
function makeSaveRunner(acesByPath, extra = {}) {
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    // legacyStdout（仅 #368 先红实证用）：模拟旧单参读路看到的真实 stdout/GBK 字节形态，
    // 使 RT-P2a/RT-P2b 缺陷在旧 src 上真实复现（红）；新 src 零消费 stdout，该分支不影响判定。
    if (args.length === 1 && extra.legacyStdout !== undefined) {
      return { status: 0, stdout: extra.legacyStdout, stderr: extra.legacyStderr ?? "" };
    }
    if (args.length === 3 && args[1] === "/save") {
      if (extra.saveFails) return { status: 1, stdout: "", stderr: extra.saveFails };
      const entry = acesByPath.get(args[0]);
      const aces = entry !== undefined ? entry.aces : extra.defaultAces ?? ["A;;GA;;;BA"];
      if (aces !== undefined && aces !== null) {
        writeFileSync(args[2], sddlSaveBuf(entry?.header ?? `${args[0]} `, aces));
      }
      return { status: 0, stdout: "", stderr: "" };
    }
    if (args[1] === "/grant" && extra.grantFails !== undefined) {
      // grantFails 字符串按 latin1 出 Buffer——无损透传 fixture 字节，不做任何解码猜测。
      return { status: 1, stdout: Buffer.from(extra.grantFails, "latin1"), stderr: "" };
    }
    return { status: 0, stdout: "successfully processed", stderr: "" };
  };
  runner.calls = calls;
  return runner;
}

/** #368 临时文件零残留：saveFile 必须落 os.tmpdir() 且 ensure 返回后不存在（finally rmSync）。 */
function assertSaveFileCleaned(calls) {
  for (const args of calls) {
    if (args.length === 3 && args[1] === "/save") {
      assert.ok(path.resolve(args[2]).startsWith(path.resolve(os.tmpdir())), `saveFile 必须在 os.tmpdir() 内：${args[2]}`);
      assert.equal(existsSync(args[2]), false, `saveFile 处理后必须删除零残留：${args[2]}`);
    }
  }
}

test("W335-13 (#335/#368): ACL 授予/回收——/save 读路三参 argv 锁、SDDL AC 幂等跳过、失败不抛、回收口径", () => {
  // #368 迁移：读现状调用从单参 `icacls <dir>` 退役为三参 `icacls <dir> /save <tmpfile>`；
  // 「已含 SID → 跳过」的判定从显示名 stdout 改为 SDDL trustee＝AC 精确匹配（RT-P1 面）。
  const calls = [];
  const makeRunner = (behavior) => (args) => {
    calls.push(args);
    return behavior(args);
  };
  const okRunner = () => ({ status: 0, stdout: "successfully processed", stderr: "" });

  // 授予：SDDL 含 AC allow ACE → 跳过；未含 → /grant（目标 (OI)(CI)(RX)，祖先 (RX) 非继承）
  calls.length = 0;
  const runner1 = makeSaveRunner(
    new Map([
      ["C:\\rt-335", { aces: ["A;OICI;GRGX;;;AC"] }], // 已显式授予包（SDDL 缩写形态）
      ["C:\\anc-335", { aces: ["A;;GA;;;BA", "A;;GA;;;SY"] }], // 仅 SYSTEM/Administrators → 需授予
    ]),
  );
  const grantSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-335"], traverse: ["C:\\anc-335"] },
    icaclsRunner: runner1,
  });
  assert.deepEqual(grantSummary, { granted: ["C:\\anc-335"], skipped: ["C:\\rt-335"], failed: [] });
  assert.deepEqual(
    runner1.calls.map((a) => (a.length === 3 && a[1] === "/save" ? [a[0], "/save"] : a)),
    [
      ["C:\\rt-335", "/save"],
      ["C:\\anc-335", "/save"],
      ["C:\\anc-335", "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(RX)`],
    ],
    "icacls 调用面逐参数精确：读现状＝/save 三参（saveFile 为随机名仅锁形态）、仅未含者授予、SID 字面防本地化（#368）",
  );
  assertSaveFileCleaned(runner1.calls);

  // closeAll 回收入口：仅回收本进程实际授予（granted）集——此刻为 C:\\anc-335（rt-335 预存在跳过不回收）
  calls.length = 0;
  const revoke1 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke1, { granted: ["C:\\anc-335"], skipped: [], failed: [] });
  assert.deepEqual(calls, [["C:\\anc-335", "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]], "#368 argv 锁：回收逐字不变");
  // 已回收后再调用必须零成本 no-op（不再调 icacls）
  calls.length = 0;
  const revoke2 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke2, { granted: [], skipped: [], failed: [] });
  assert.equal(calls.length, 0);

  // 再次授予 → 回收口径跟随新的 granted 集
  const fakePath = `C:\\granted-335-${Date.now()}`;
  ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [fakePath], traverse: [] }, icaclsRunner: makeSaveRunner(new Map()) });
  calls.length = 0;
  const revoke3 = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });
  assert.deepEqual(revoke3.granted, [fakePath]);
  assert.deepEqual(calls, [[fakePath, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);

  // 授予失败（无权/DACL）→ failed 汇总，不抛
  calls.length = 0;
  const runner2 = makeSaveRunner(new Map([["C:\\deny-335", { aces: ["A;;GA;;;BA"] }]]), { grantFails: "Access is denied." });
  const failSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\deny-335"], traverse: [] },
    icaclsRunner: runner2,
  });
  assert.equal(failSummary.granted.length, 0);
  assert.equal(failSummary.failed.length, 1);
  assert.equal(failSummary.failed[0].path, "C:\\deny-335");
  assert.match(failSummary.failed[0].reason, /Access is denied/);
  // #368：目标路径（含 S-1-15-2-1 字样）只出现在 grant argv，不再经由 stdout 参与任何判定。
  const denyPath = "C:\\deploy\\S-1-15-2-1-relay\\pkg";
  const runnerDenyPath = makeSaveRunner(new Map([[denyPath, { aces: ["A;;GA;;;BA"] }]]));
  const denyPathSummary = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [denyPath], traverse: [] },
    icaclsRunner: runnerDenyPath,
  });
  assert.deepEqual(denyPathSummary, { granted: [denyPath], skipped: [], failed: [] }, "#368：目录名含 SID 字样不再误判 skipped（旧 P2b 整串子串匹配已退役）");
  assertSaveFileCleaned(runnerDenyPath.calls);
  // 兜底清账：denyPath 已记账，回收后本格不留残留（防污染后续格的回收断言）。
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(okRunner) });

  // 显式 revoke API（手动授予集，不经记账）
  const revokeManual = revokeWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\x"], traverse: ["C:\\y"] },
    icaclsRunner: makeRunner((args) => (args[0] === "C:\\y" ? { status: 1, stdout: "", stderr: "Access is denied" } : okRunner())),
  });
  assert.deepEqual(revokeManual.granted, ["C:\\x"]);
  assert.deepEqual(revokeManual.failed.map(({ path: p }) => p), ["C:\\y"]);
  assert.match(revokeManual.failed[0].reason, /exit=1 Access is denied/);

  // 空/缺省 grantTargets → 三空、零 icacls 调用
  const emptyCalls = [];
  const emptySummary = ensureWindowsPacSandboxAcl({
    grantTargets: null,
    icaclsRunner: (args) => {
      emptyCalls.push(args);
      return okRunner();
    },
  });
  assert.deepEqual(emptySummary, { granted: [], skipped: [], failed: [] });
  assert.equal(emptyCalls.length, 0);
});

test("W335-13b (#335/#368): ACL 回收部分失败——仅移除回收成功的目标，失败目标下次仍可重试", () => {
  const t1 = "C:\\rt-335b-1";
  const t2 = "C:\\rt-335b-2";
  const grantRunner = makeSaveRunner(new Map());
  const g = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [t1, t2], traverse: [] }, icaclsRunner: grantRunner });
  assert.deepEqual(g.granted, [t1, t2]);
  assertSaveFileCleaned(grantRunner.calls);

  const revokeCalls = [];
  const r1 = revokeWindowsPacSandboxAclIfGranted({
    icaclsRunner: (args) => {
      revokeCalls.push(args);
      if (args[0] === t1 && args[1] === "/remove:g") return { status: 0, stdout: "successfully processed", stderr: "" };
      return { status: 1, stdout: "", stderr: "Access is denied." };
    },
  });
  assert.deepEqual(r1.granted, [t1]);
  assert.deepEqual(r1.failed.map(({ path: p }) => p), [t2]);
  assert.match(r1.failed[0].reason, /exit=1 Access is denied\./);
  assert.deepEqual(
    revokeCalls.map((a) => [a[0], a[1], a[2]]),
    [
      [t1, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID],
      [t2, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID],
    ],
    "#368 argv 锁：回收逐字不变",
  );

  const r2Calls = [];
  const r2 = revokeWindowsPacSandboxAclIfGranted({
    icaclsRunner: (args) => {
      r2Calls.push(args);
      return { status: 0, stdout: "successfully processed", stderr: "" };
    },
  });
  assert.deepEqual(r2, { granted: [t2], skipped: [], failed: [] }, "t1 已成功回收不得重复回收；失败 t2 必须保留待重试");
  assert.deepEqual(r2Calls, [[t2, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]]);
});

// #368 退役注：本格旧锁对象「zh-CN 显示名 marker（所有应用程序包）」随显示名启发式整体退役——
// 真实 icacls 首行 `<path> 所有应用程序包:(OI)(CI)(RX)` 的 GBK 字节在 latin1 归一化下永不命中
// marker（＝P1 根因），旧格实际由「stdout 含 S-1-15-2-1 字面（SID 形态 stdout fixture）」打绿，
// 并未锁住中文形态。幂等跳过语义迁移为 SDDL trustee＝AC 判定：正向格＝W335-13 主格 +
// W335-13p（RT-P1），回收联动格＝W335-13d（/save 版）。

test("W335-13d (#335/#368): 已授 ACL 回收集按大小写与 extended 前缀去重，保留原始路径", () => {
  // #368 迁移：读路 mock 随 /save 落盘改造；去重/记账/回收口径逐字保留（不依赖读路形态）。
  const dir = "C:\\rt-335-Cased";
  const calls = [];
  const icaclsRunner = (args) => {
    calls.push(args);
    if (args.length === 3 && args[1] === "/save") {
      writeFileSync(args[2], sddlSaveBuf(`${args[0]} `, ["A;;GA;;;BA"])); // 可读、无包 ACE → grant
      return { status: 0, stdout: "", stderr: "" };
    }
    return { status: 0, stdout: "", stderr: "" };
  };
  try {
    for (const alias of [dir, dir.toLowerCase(), `\\\\?\\${dir}`]) {
      assert.deepEqual(ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [alias], traverse: [] }, icaclsRunner }).granted, [alias]);
    }
    assertSaveFileCleaned(calls);
    calls.length = 0;
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, [dir]);
    assert.deepEqual(calls, [[dir, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]], "#368 argv 锁：回收逐字不变");
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner }).granted, []);
  } finally {
    revokeWindowsPacSandboxAclIfGranted({ icaclsRunner });
  }
});

test("W335-13e (#335/#368): /save 读取失败须 fail-closed——零 grant 零记账仅记 failed", () => {
  const calls = [];
  const makeRunner = (behavior) => (args) => {
    calls.push(args);
    return behavior(args);
  };
  // /save 非零退出（模拟 Access Denied / 目录不存在）：旧 stdout 空串 fail-closed 语义迁移至 save 失败
  const runner1 = makeRunner((args) =>
    args[1] === "/save" ? { status: 1, stdout: "", stderr: "No mapping between index code and Unicode char" } : { status: 0 },
  );
  const s1 = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-335e"], traverse: [] }, icaclsRunner: runner1 });
  assert.deepEqual(s1.granted, []);
  assert.deepEqual(s1.skipped, []);
  assert.deepEqual(s1.failed.map(({ path: p }) => p), ["C:\\rt-335e"], "读败目录须记 failed（零触碰）");
  assert.match(s1.failed[0].reason, /exit=1 No mapping/, "非零退出原因须含状态码与诊断（icaclsFailureReason 口径与现状一致）");

  // /save error 字段（ENOENT / EBUSY）
  const runner2 = makeRunner((args) => (args[1] === "/save" ? { error: new Error("ENOENT: no such file or directory, uv_spawn 'icacls'") } : { status: 0 }));
  const s2 = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-335e2"], traverse: [] }, icaclsRunner: runner2 });
  assert.equal(s2.granted.length, 0);
  assert.equal(s2.skipped.length, 0);
  assert.equal(s2.failed.length, 1);
  assert.match(s2.failed[0].reason, /ENOENT/, "spawn 失败原因须透传");

  const runner3 = makeRunner((args) => (args[1] === "/save" ? { error: new Error("spawnSync icacls EBUSY"), status: null, stdout: "", stderr: "" } : { status: 0 }));
  const s3 = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-335e3"], traverse: [] }, icaclsRunner: runner3 });
  assert.equal(s3.granted.length, 0);
  assert.equal(s3.skipped.length, 0);
  assert.equal(s3.failed.length, 1);
  assert.match(s3.failed[0].reason, /spawnSync icacls EBUSY/);

  // save 后 grant 失败：failed reason 取 grant 自身输出（诊断不混入读路）
  const runner4 = makeRunner((args) => {
    if (args[1] === "/save") {
      writeFileSync(args[2], sddlSaveBuf("C:\\rt-335e4 ", ["A;;GA;;;BA"])); // 无 AC → 走 grant
      return { status: 0 };
    }
    return { status: 1, stdout: "Successfully processed 0 files; Failed processing 1 files", stderr: "" };
  });
  const s4 = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-335e4"], traverse: [] }, icaclsRunner: runner4 });
  assert.equal(s4.granted.length, 0);
  assert.equal(s4.failed.length, 1);
  assert.match(s4.failed[0].reason, /^exit=1 Successfully processed 0 files/, "grant 失败 reason 取 grant 自身输出（icaclsFailureReason 口径）");
  assertSaveFileCleaned(calls);
  assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: makeRunner(() => ({ status: 0, stdout: "", stderr: "" })) }).granted, [],
    "grantedAclTargets 不得记账任何读败/授予失败目录");
});

test("W335-13f (#335/#368): icacls 读结果为 null/undefined 亦须 fail-closed——双目录零 grant 零记账", () => {
  // 本格锁定 13e 语义三分中「空结果防御」分支对 null 与 undefined 两种形态均生效。
  // #368 迁移：防御语义与读通道无关，原样保留（仅读调用形态随 /save 变三参）。
  for (const emptyResult of [null, undefined]) {
    const calls = [];
    const runner = (args) => {
      calls.push(args);
      return emptyResult;
    };
    const s = ensureWindowsPacSandboxAcl({
      grantTargets: { inherit: ["C:\\rt-335f-1"], traverse: ["C:\\rt-335f-2"] },
      icaclsRunner: runner,
    });
    assert.deepEqual(s.granted, [], "空读结果目录不得被授予");
    assert.deepEqual(s.skipped, []);
    assert.deepEqual(s.failed.map(({ path: p }) => p), ["C:\\rt-335f-1", "C:\\rt-335f-2"], `读结果为 ${String(emptyResult)} 时两目录均须逐一记 failed`);
    assert.ok(s.failed.every(({ reason }) => typeof reason === "string" && reason.length > 0), "failed 须携非空原因");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls.map((c) => c[1]), ["/save", "/save"], "#368：读现状恒为 /save 三参调用");
    assert.deepEqual(revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) }).granted, [],
      "grantedAclTargets 不得记账空读结果的目录");
  }
});

test("W335-13g (#335/#368): icacls 读进程被 signal 杀死（status=null）须 fail-closed 且 reason 带 signal", () => {
  // #368 迁移：读调用改 /save 三参后，spawnSync signal 形态防御语义零变化。
  const calls = [];
  const runner = (args) => {
    calls.push(args);
    if (args[1] === "/save") return { status: null, signal: "SIGKILL", stdout: "", stderr: "" };
    return { status: 0, stdout: "", stderr: "" };
  };
  const s = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-335g"], traverse: [] }, icaclsRunner: runner });
  assert.deepEqual(s.granted, []);
  assert.deepEqual(s.skipped, []);
  assert.deepEqual(s.failed.map(({ path: p }) => p), ["C:\\rt-335g"]);
  assert.match(s.failed[0].reason, /signal=SIGKILL/, "被杀原因须带 signal 诊断（口径与现状一致）");
  assert.equal(calls.length, 1, "signal 终止读取后不得进入 grant");
});

// #368 退役注：以下旧格随显示名 stdout 启发式整体退役，理由就近登记——
//   · 旧 13h（stdout 全空白 fail-closed）：判据改为「/save 文件无 D: 锚 → no-sddl fail-closed」，
//     语义由 W335-13t（no-sddl 格）接管；
//   · 旧 13i（中文 ACE 显示名 marker 双形态 fail-closed）＝P1 根因本身：真实中文 marker 在
//     latin1 归一化下不可辨认，「可辨认即 fail-closed」与「中文主体须放行」（P2a）互斥，显示名
//     路线无解——由 SDDL trustee 判定整体取代（W335-13p/13q/13s）；
//   · 旧 13j/13k（GBK 摘要行 + 英文/中文显示名 ACE 的 stdout 指纹判定）：新读路零消费 stdout
//     （stdout 仅用于失败诊断），判据由 SDDL 承担（W335-13r 锁 stdout/stderr 污染零影响）；
//   · 旧 13l（GBK 中文 ACE 名 fail-closed 指纹 3）＝P2a 根因本身：合法中文主体目录被整体误拒，
//     裁决为放行（W335-13q RT-P2a）；
//   · 旧 13m（全空白 stdout 双形态）：同 13h，stdout 已不参与判定（见 W335-13r）；
//   · 旧 13n（字符串 stdout mock 兼容）：读路 mock 形态变为 /save 落盘文件（W335-13/13b/13e）；
//     「返回值 stdout 可为字符串」的兼容面由 W335-13e/13b 的 grant/回收失败 reason 断言保留。
// 无损 Buffer 读回的编码面不随显示名退役：诊断文本 latin1 无损由 W335-13o 第③格真锁。

test("W335-13p (#368 RT-P1): /save SDDL 幂等判据——AC 缩写与 S-1-15-2-1 字面双形态等价 skipped，零 grant 零残留", () => {
  // RT-P1：旧显示名读路把首行 `<path> <principal>:(perm)` 当非 ACE 行＋中文 marker 永不命中
  // → 误 grant → 卸载连坐删原有 ACE。SDDL 通道下 trustee 恒为 AC/SID 字面，首行即判。
  const acDir = "C:\\rt-p1-ac";
  const sidDir = "C:\\rt-p1-sid";
  const freshDir = "C:\\rt-p1-fresh";
  const runner = makeSaveRunner(
    new Map([
      [acDir, { aces: ["A;OICI;GRGX;;;AC"] }],
      [sidDir, { aces: ["A;OICI;GRGX;;;S-1-15-2-1"] }],
    ]),
  );
  const s = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [acDir], traverse: [sidDir, freshDir] },
    icaclsRunner: runner,
  });
  assert.deepEqual(s, { granted: [freshDir], skipped: [acDir, sidDir], failed: [] }, "trustee 缩写/字面双形态 skipped 必须等价，其余照常 grant");
  // argv 锁（读）：所有读调用必须三参 /save；saveFile 唯一且落 tmpdir（旧单参读路彻底退役）。
  const reads = runner.calls.filter((a) => a[1] === "/save");
  assert.equal(reads.length, 3);
  for (const r of reads) assert.equal(r.length, 3);
  assert.equal(new Set(reads.map((r) => r[2])).size, 3, "saveFile 必须每目录唯一（pid+random 命名）");
  // argv 锁（grant）：traverse (RX) 逐字不变；继承目标形态见 W335-13t。
  assert.deepEqual(runner.calls.filter((a) => a[1] === "/grant"), [[freshDir, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(RX)`]]);
  // skipped 目标绝不回收（连坐删除回归锁，P1 面）：
  const rev = revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) });
  assert.deepEqual(rev.granted, [freshDir], "skipped 的既有 ACE 目录不得进入回收集（卸载连坐删除回归锁 #368 P1）");
  assertSaveFileCleaned(runner.calls);
});

test("W335-13q (#368 RT-P2a): SDDL 仅含中文主体目录（非包 trustee）必须正常授予——指纹 3 整体误拒退役", () => {
  // RT-P2a：旧「ACE 行含非 ASCII 且无 marker → fail-closed」把 `HOST\张三:(OI)(CI)(F)`（GBK）
  // 这类合法中文主体目录整体误拒。legacyStdout＝真实旧 icacls 在该目录的单参读输出（GBK 字节，
  // 张=D5C5 三=C8FD）——旧 src 在该形态上 fail-closed（先红）；新读路零消费 stdout，判定＝
  // /save SDDL：trustee 恒为 SID 字面（中文主体映射为 S-1-5-21-…），ASCII、locale 无关 → 放行。
  const dir = "C:\\proj\\node_modules\\dsh-fleetseek";
  const gbkAceStdout = Buffer.concat([
    Buffer.from(` ${dir} HOST\\`, "latin1"),
    Buffer.from([0xd5, 0xc5, 0xc8, 0xfd]), // GBK「张三」
    Buffer.from(":(OI)(CI)(F)\r\n", "latin1"),
  ]);
  const runner = makeSaveRunner(
    new Map([[dir, { aces: ["A;OICI;GA;;;S-1-5-21-1-2-3-1001", "A;;GA;;;BA"] }]]),
    { legacyStdout: gbkAceStdout },
  );
  const s = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir], traverse: [] }, icaclsRunner: runner });
  assert.deepEqual(s, { granted: [dir], skipped: [], failed: [] }, "他主体 SID（含真实中文用户映射）不得触发 fail-closed（旧指纹 3 已退役）");
  assert.equal(s.failed.length, 0, "中文主体不得再落入任何 read-unreadable 分类");
  assert.deepEqual(runner.calls.filter((a) => a[1] === "/grant"), [[dir, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(OI)(CI)(RX)`]]);
  assertSaveFileCleaned(runner.calls);
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) }); // 兜底清账
});

test("W335-13r (#368 RT-P2b): 长前缀 SID 不误判 skipped；stdout/stderr 注入 SID 字样零影响——新读路零消费 stdout", () => {
  // RT-P2b：旧实现对 stdout+stderr 整串小写子串匹配——trustee `S-1-15-2-100`（S-1-15-2-1 的
  // 长前缀陷阱）与 stderr 提及 SID 字样都被误判 skipped 零授予（legacyStdout/legacyStderr＝真实
  // 旧形态，旧 src 先红）。新判定＝SDDL trustee trim 后大小写不敏感**精确**相等，stdout/stderr
  // 完全不参与（SDDL 无 AC 照常 grant）。
  const dir = "C:\\rt-p2b";
  const noisyRunner = makeSaveRunner(
    new Map([[dir, { aces: ["A;OICI;GA;;;S-1-15-2-100"] }]]),
    {
      legacyStdout: " C:\\rt-p2b BUILTIN\\Administrators:(OI)(CI)(F)\r\n C:\\rt-p2b S-1-15-2-100:(OI)(CI)(GENERIC_READ)\r\n",
      legacyStderr: "mention of S-1-15-2-1 on stderr\r\n",
    },
  );
  const s = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir], traverse: [] }, icaclsRunner: noisyRunner });
  assert.deepEqual(s, { granted: [dir], skipped: [], failed: [] }, "长前缀 SID trustee 不得误判 skipped；stdout/stderr 字样不得参与判定");
  assert.equal(noisyRunner.calls.filter((a) => a[1] === "/grant").length, 1, "SDDL 无 AC 必须走 grant（stdout 污染零影响）");
  assertSaveFileCleaned(noisyRunner.calls);
  // deny 型显式拒绝包 → fail-closed（安全侧：不覆盖用户显式 deny，不 grant）。
  const denyDir = "C:\\rt-deny-ac";
  const denyRunner = makeSaveRunner(new Map([[denyDir, { aces: ["D;OICI;GRGX;;;AC"] }]]));
  const sd = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [denyDir], traverse: [] }, icaclsRunner: denyRunner });
  assert.deepEqual(sd.granted, [], "deny AC 必须零 grant");
  assert.equal(sd.failed.length, 1);
  assert.match(sd.failed[0].reason, /explicit-deny/);
  assert.equal(denyRunner.calls.filter((a) => a[1] === "/grant").length, 0);
  assertSaveFileCleaned(denyRunner.calls);
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) }); // 兜底清账
});

test("W335-13s (#368): 空 DACL 授予；多 ACE 混合（先他主体后 AC）skipped——trustee 精确匹配不限位置", () => {
  // 空 DACL `D:`（/save 后无括号段）＝合法「无 ACE」→ 走 grant。
  const emptyDir = "C:\\rt-emptydacl";
  const emptyRunner = makeSaveRunner(new Map([[emptyDir, { aces: [] }]]));
  const se = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [emptyDir], traverse: [] }, icaclsRunner: emptyRunner });
  assert.deepEqual(se, { granted: [emptyDir], skipped: [], failed: [] });
  // 多 ACE：非包主体在前、AC allow 在后 → 恒 skipped（零触碰零 grant 零记账）。
  const mixedDir = "C:\\rt-mixed";
  const mixedRunner = makeSaveRunner(new Map([[mixedDir, { aces: ["A;;GA;;;BA", "A;OICI;GRGX;;;AC"] }]]));
  const sm = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [mixedDir], traverse: [] }, icaclsRunner: mixedRunner });
  assert.deepEqual(sm, { granted: [], skipped: [mixedDir], failed: [] });
  assert.equal(mixedRunner.calls.filter((a) => a[1] === "/grant").length, 0);
  assertSaveFileCleaned(emptyRunner.calls);
  assertSaveFileCleaned(mixedRunner.calls);
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) }); // 兜底清账
});

test("W335-13t (#368): 不可辨认矩阵——no-sddl / sddl-malformed / save-missing 全部 failed 零触碰；无 BOM latin1 兜底可解析", () => {
  // ① 无 D: 锚（stdout 全空白旧语义的 SDDL 侧接管：文件无 SDDL → no-sddl fail-closed）
  const anchor = makeSaveRunner(new Map([["C:\\rt-noanchor", { aces: [] }]]));
  const sAnchor = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-noanchor"], traverse: [] },
    icaclsRunner: (args) => {
      anchor.calls.push(args);
      if (args[1] === "/save") {
        writeFileSync(args[2], Buffer.from("\uFEFFC:\\rt-noanchor (nothing here)\r\n", "utf16le"));
        return { status: 0 };
      }
      return { status: 0 };
    },
  });
  assert.equal(sAnchor.failed.length, 1);
  assert.match(sAnchor.failed[0].reason, /no-sddl/);
  assert.deepEqual(sAnchor.granted, []);

  // ② ACE 段字段 <6 → sddl-malformed（trustee f[5] 无从谈起，fail-closed）
  const sMalf = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-malf"], traverse: [] },
    icaclsRunner: (args) => {
      if (args[1] === "/save") {
        writeFileSync(args[2], sddlSaveBuf("C:\\rt-malf ", ["A;GRGX;;;BA"])); // 5 字段，trustee 位缺失
        return { status: 0 };
      }
      return { status: 0 };
    },
  });
  assert.equal(sMalf.failed.length, 1);
  assert.match(sMalf.failed[0].reason, /sddl-malformed/);
  assert.deepEqual(sMalf.granted, []);

  // ③ save 文件未被 mock 创建（模拟 /save 报 0 但无产物）→ save-missing
  const sMissing = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: ["C:\\rt-nosave"], traverse: [] },
    icaclsRunner: (args) => (args[1] === "/save" ? { status: 0, stdout: "", stderr: "" } : { status: 0 }),
  });
  assert.equal(sMissing.failed.length, 1);
  assert.match(sMissing.failed[0].reason, /save-missing/);
  assert.deepEqual(sMissing.granted, []);

  // ④ BOM 缺失但含 SDDL：latin1 兜底可解析 → 正常判定（锁简单 fixture/mock 兼容形态）
  const latinDir = "C:\\rt-latin1";
  const sLatin = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [latinDir], traverse: [] },
    icaclsRunner: (args) => {
      if (args[1] === "/save") {
        writeFileSync(args[2], Buffer.from(`${latinDir} D:(A;OICI;GRGX;;;AC)\r\n`, "latin1")); // 无 BOM 无 \0
        return { status: 0 };
      }
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  assert.deepEqual(sLatin, { granted: [], skipped: [latinDir], failed: [] }, "无 BOM latin1 兜底：AC 仍须正确 skipped");
  // ⑤ 继承目标 grant argv 锁：(OI)(CI)(RX) 逐字不变（#368 argv 锁）。
  const inh = makeSaveRunner(new Map());
  const sInh = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: ["C:\\rt-inh"], traverse: [] }, icaclsRunner: inh });
  assert.deepEqual(sInh.granted, ["C:\\rt-inh"]);
  assert.deepEqual(inh.calls.filter((a) => a[1] === "/grant"), [["C:\\rt-inh", "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:(OI)(CI)(RX)`]]);
  assertSaveFileCleaned(inh.calls);
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) }); // 兜底清账
});

test("W335-13u (#368 F-1/r3): /save 行形态矩阵——SDDL 段语法锚（主＝ACE 段级/辅＝空 DACL）消歧/union/deny/空产物", () => {
  // #368 r4 根因终证（WS-W7 诊断轮捕获 Server 2025 CI 真机字节）：真实 `icacls /save` 产物＝无 BOM
  // UTF-16LE（无 FF FE）＋两行一组（路径行＋行首 `D:PAI(` SD 行，无 `S:` 段）。三代红真凶＝解码缺口
  // ——无 BOM 落 latin1 兜底 → NUL 交错文本 `D\x00:\x00` → 一切 `D:` 锚必不命中 → no-sddl；r3 当时
  // 登记的主假想「拼接段形」被终证证伪。段语法锚本身不对行形态设前提，真形行首 `D:PAI(` 天然命中主锚
  // ——**解码修好即命中，锚零改动**；辅锚仅 r4 字符类放宽 `[PAZ!^]`→`[A-Z]*`（`D:AI`/`D:AR` 盲区，
  // review-q4b 复验必修，见 ⑯）。
  // 本矩阵＝双锚时代 r2 四格（①–④，语义不变）＋r3 拼接段/裸 D:/误锚回归子格（⑥–⑪）＋r4 真机字节
  // 子格（⑫–⑮）＋辅锚放宽回归锁（⑯）。r3 每格先红证据见 /tmp/red-evidence-368-r3.txt（双锚 src 上
  // ⑥⑦⑨⑪ 红）；r4 先红证据见 /tmp/red-evidence-368-r4.txt（6a0c2c7 src 上 ⑫–⑯ 红——解码缺口＋
  // 辅锚盲区）。真实形态锁＝WS-W7 真机往返格（win32-only，保留失败附原始字节诊断的回归锁语义——
  // 真机往返仍是最强形态锁）。
  const twoLineRunner = (buf) => {
    const calls = [];
    const runner = (args) => {
      calls.push(args);
      if (args[1] === "/save") {
        writeFileSync(args[2], buf);
        return { status: 0, stdout: "", stderr: "" };
      }
      return { status: 0, stdout: "successfully processed", stderr: "" };
    };
    runner.calls = calls;
    return runner;
  };

  // ① 两行含 AC → skipped（零 grant 零记账）——r2 兼容面主格，段语法锚下语义不变。
  const acDir = "C:\\two-line";
  const sAc = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [acDir], traverse: [] },
    icaclsRunner: twoLineRunner(twoLineSaveBuf(acDir, ["A;OICI;GRGX;;;AC"])),
  });
  assert.deepEqual(sAc, { granted: [], skipped: [acDir], failed: [] }, "两行 SDDL 行含 AC 必须 skipped（主锚行首 `D:(` 命中）");

  // ② 两行无 AC（仅 BA）→ granted（合法无包 ACE 走授予，非 no-sddl）。
  const baDir = "C:\\two-line-ba";
  const sBa = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [baDir], traverse: [] },
    icaclsRunner: twoLineRunner(twoLineSaveBuf(baDir, ["A;;GA;;;BA"])),
  });
  assert.deepEqual(sBa, { granted: [baDir], skipped: [], failed: [] }, "两行无 AC 必须正常授予（非 fail-closed）");

  // ③ 盘符开头路径两行（D:\data + SDDL 行）→ granted。r2 双锚语义＝路径行被 `^D:` 误锚、锚后无
  //    ACE 段零贡献；r3 段语法锚＝`D:` 后是 `\` 非 `[A-Z]*(`，路径行根本不再成锚（更强），SDDL 行
  //    （BA，无 AC）照常独立扫 → union 判 none → grant。两代锚下结论同，盘符消歧锁不放宽。
  const drvDir = "D:\\data";
  const sDrv = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [drvDir], traverse: [] },
    icaclsRunner: twoLineRunner(twoLineSaveBuf(drvDir, ["A;;GA;;;BA"])),
  });
  assert.deepEqual(sDrv, { granted: [drvDir], skipped: [], failed: [] }, "路径行 D:\\data 主锚不成锚；SDDL 行照常扫 → grant");

  // ④ 两行 deny AC → failed explicit-deny（零 grant；deny 短路语义在两行形态一致）。
  const denyDir = "C:\\two-line-deny";
  const denyRunner = twoLineRunner(twoLineSaveBuf(denyDir, ["D;OICI;GRGX;;;AC"]));
  const sDeny = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [denyDir], traverse: [] },
    icaclsRunner: denyRunner,
  });
  assert.deepEqual(sDeny.granted, [], "两行 deny AC 必须零 grant");
  assert.equal(sDeny.failed.length, 1);
  assert.match(sDeny.failed[0].reason, /explicit-deny/);
  assert.equal(denyRunner.calls.filter((a) => a[1] === "/grant").length, 0, "explicit-deny 不得走 grant");

  // ⑤ E-2：空 Buffer saveFile（0 字节产物）→ no-sddl failed 零触碰（并入不可辨认矩阵）。
  //    r3 确认：拼接段/空 DACL 假设均不能令 0 字节文件成锚 → 本格 no-sddl 语义不变。
  const emptyDir = "C:\\two-line-empty";
  const sEmpty = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [emptyDir], traverse: [] },
    icaclsRunner: twoLineRunner(Buffer.alloc(0)),
  });
  assert.deepEqual(sEmpty.granted, [], "空产物不得 grant");
  assert.deepEqual(sEmpty.skipped, [], "空产物不得 skipped");
  assert.equal(sEmpty.failed.length, 1, "空产物必须恰好一条 failed");
  assert.equal(sEmpty.failed[0].path, emptyDir);
  assert.match(sEmpty.failed[0].reason, /no-sddl/, "空 Buffer 无 SDDL 锚 → no-sddl fail-closed");

  // ⑥ r3 拼接全形（真机证伪双锚的主假想形态）：路径行＋`O:BAG:SYD:P(A;OICI;GRGX;;;AC)` 拼接 SD
  //    行——`D:` 前是上一段值字符 `Y`（无空白无换行），双锚 `(?:^|\s)D:` 必漏 → 双锚 src 红＝
  //    no-sddl；主锚 `D:([A-Z]*)\(` 不要求任何前置边界 → 命中 `D:P(` → AC → skipped。
  const catAcDir = "C:\\concat-ac";
  const sCatAc = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [catAcDir], traverse: [] },
    icaclsRunner: twoLineRunner(concatSaveBuf(catAcDir, "O:BAG:SYD:P(A;OICI;GRGX;;;AC)")),
  });
  assert.deepEqual(sCatAc, { granted: [], skipped: [catAcDir], failed: [] }, "拼接全形含 AC 必须 skipped（主锚不要求前置边界）");

  // ⑦ 拼接无 AC（仅 BA）→ granted（拼接段成锚＋合法无包 ACE 正常授予路）。
  const catBaDir = "C:\\concat-ba";
  const sCatBa = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [catBaDir], traverse: [] },
    icaclsRunner: twoLineRunner(concatSaveBuf(catBaDir, "O:BAG:SYD:P(A;;GA;;;BA)")),
  });
  assert.deepEqual(sCatBa, { granted: [catBaDir], skipped: [], failed: [] }, "拼接段无 AC 必须正常授予（非 no-sddl）");

  // ⑧ D 盘路径行＋拼接 SD 行 → granted：路径行 `D:\data` 主锚不成锚、SD 行照常独立扫 →
  //    union none → grant（盘符消歧由段语法锚本身承担，不再依赖 r2「每行取最后匹配」）。
  const catDrvDir = "D:\\data";
  const sCatDrv = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [catDrvDir], traverse: [] },
    icaclsRunner: twoLineRunner(concatSaveBuf(catDrvDir, "O:BAG:SYD:P(A;;GA;;;BA)")),
  });
  assert.deepEqual(sCatDrv, { granted: [catDrvDir], skipped: [], failed: [] }, "D 盘路径行＋拼接 SD 行 → 独立扫 SD 行 → grant");

  // ⑨ 拼接 deny 形态 → explicit-deny（deny 短路在拼接段锚下一致）。双锚 src 红＝no-sddl。
  const catDenyDir = "C:\\concat-deny";
  const catDenyRunner = twoLineRunner(concatSaveBuf(catDenyDir, "O:BAG:SYD:P(D;;GA;;;AC)"));
  const sCatDeny = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [catDenyDir], traverse: [] },
    icaclsRunner: catDenyRunner,
  });
  assert.deepEqual(sCatDeny.granted, [], "拼接 deny AC 必须零 grant");
  assert.equal(sCatDeny.failed.length, 1);
  assert.match(sCatDeny.failed[0].reason, /explicit-deny/, "拼接段 deny 必须 explicit-deny（非 no-sddl）");
  assert.equal(catDenyRunner.calls.filter((a) => a[1] === "/grant").length, 0, "explicit-deny 不得走 grant");

  // ⑩ 裸 `D:P` 行（辅锚裁决案 A：空 DACL 保授予语义）：路径行＋行首 `D:P` 无括号段 → 辅锚命中
  //    记 sawSddl 无 ACE → none → grant。单行裸 `D:` 形态由 W335-13s 覆盖（同裁决，两代锚语义
  //    不变；裁决与论证见 src judgeAclFromSaveFile 注释）。
  const bareDaclDir = "C:\\bare-dacl";
  const sBare = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [bareDaclDir], traverse: [] },
    icaclsRunner: twoLineRunner(concatSaveBuf(bareDaclDir, "D:P")),
  });
  assert.deepEqual(sBare, { granted: [bareDaclDir], skipped: [], failed: [] }, "裸 D:P 行＝空 DACL → 辅锚 sawSddl → 正常授予（裁决案 A）");

  // ⑪ 误锚回归锁（交叉复核 q4b 必修-2 实证形态）：盘符路径行含字面 6 字段括号且 trustee 恰似 AC，
  //    且文件无任何真实 D: 段。r2 双锚把 `D:\x` 路径行 `^D:` 误锚、括号内容入扫 → 误 skipped（红
  //    证据即在此）；r3 主锚 `D:` 后必接大写 flags＋`(`，`\` 不成锚 → 全文件无锚 → no-sddl fail-closed。
  const fakeParenDir = "D:\\x";
  const sFakeParen = ensureWindowsPacSandboxAcl({
    grantTargets: { inherit: [fakeParenDir], traverse: [] },
    icaclsRunner: twoLineRunner(Buffer.from("\uFEFFD:\\x (a;b;c;d;e;AC)\r\n", "utf16le")),
  });
  assert.deepEqual(sFakeParen.skipped, [], "路径行字面括号不得产出误 skipped");
  assert.equal(sFakeParen.failed.length, 1);
  assert.match(sFakeParen.failed[0].reason, /no-sddl/, "无真实 D: 段的盘符路径行＋括号 → 主锚不成锚 → no-sddl fail-closed");
  assert.deepEqual(sFakeParen.granted, [], "误锚形态不得 grant");

  // ── r4（终证轮）真机字节子格 ⑫–⑮ ＋ 辅锚字符类放宽回归锁 ⑯ ──────────────────────────────
  // 采集器模式：红阶段一次呈现全部红格的真实落点（红证据 /tmp/red-evidence-368-r4.txt），绿阶段
  // 断言零问题；子格并入本格计数，矩阵总数不变。
  const r4Problems = [];
  const checkR4 = (cell, dir, buf, want) => {
    const runner = twoLineRunner(buf);
    const sum = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir], traverse: [] }, icaclsRunner: runner });
    const hit =
      want === "granted"
        ? sum.granted.length === 1 && sum.granted[0] === dir && sum.skipped.length === 0 && sum.failed.length === 0
        : want === "skipped"
          ? sum.skipped.length === 1 && sum.skipped[0] === dir && sum.granted.length === 0 && sum.failed.length === 0
          : sum.failed.length === 1 && /explicit-deny/.test(sum.failed[0].reason) && sum.granted.length === 0 && sum.skipped.length === 0;
    if (!hit) r4Problems.push(`${cell} | expect=${want} | actual=${JSON.stringify(sum)}`);
    if (want !== "granted" && runner.calls.some((a) => a[1] === "/grant")) {
      r4Problems.push(`${cell} | 非 granted 目标不得出现 /grant 调用`);
    }
  };

  // ⑫ 真机样本逐字节复刻（叶名路径行＋SD 行仅 SY/BA 无 AC）→ granted——r4 根因回归锁：三代解码
  //    下必 no-sddl。真机捕获 hex 前 64 字节内联为夹具漂移锁（起手 `66 00`＝'f'+NUL、无 FF FE）。
  assert.deepEqual(
    [...realCiSaveBuf("fleetseek-335-sddl-lPuC9j", "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)").subarray(0, 64)],
    [
      0x66, 0x00, 0x6c, 0x00, 0x65, 0x00, 0x65, 0x00, 0x74, 0x00, 0x73, 0x00, 0x65, 0x00, 0x65, 0x00,
      0x6b, 0x00, 0x2d, 0x00, 0x33, 0x00, 0x33, 0x00, 0x35, 0x00, 0x2d, 0x00, 0x73, 0x00, 0x64, 0x00,
      0x64, 0x00, 0x6c, 0x00, 0x2d, 0x00, 0x6c, 0x00, 0x50, 0x00, 0x75, 0x00, 0x43, 0x00, 0x39, 0x00,
      0x6a, 0x00, 0x0d, 0x00, 0x0a, 0x00, 0x44, 0x00, 0x3a, 0x00, 0x50, 0x00, 0x41, 0x00, 0x49, 0x00,
    ],
    "⑫ 夹具必须与 WS-W7 真机捕获 hex 前 64 字节逐字节一致（无 BOM UTF-16LE，无 FF FE）",
  );
  checkR4("⑫ 真机无 BOM 形无 AC", "C:\\r4-realci-ba",
    realCiSaveBuf("fleetseek-335-sddl-lPuC9j", "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)"), "granted");
  // ⑬ 真机形 AC allow 变体 → skipped——trustee 大写缩写 `AC` 在真形下进精确匹配（零触碰零记账）。
  checkR4("⑬ 真机无 BOM 形含 AC", "C:\\r4-realci-ac",
    realCiSaveBuf("fleetseek-335-sddl-x", "D:PAI(A;OICI;FA;;;SY)(A;;GR;;;AC)"), "skipped");
  // ⑭ 真机形 trustee AC deny 变体 → explicit-deny 零触碰（deny 短路在真机字节形下一致）。
  checkR4("⑭ 真机无 BOM deny AC", "C:\\r4-realci-deny",
    realCiSaveBuf("fleetseek-335-sddl-x", "D:PAI(A;OICI;FA;;;SY)(D;OICI;GRGX;;;AC)"), "deny");
  // ⑮ 混合中文路径行（CJK 高字节非零）＋ SD 行恒 ASCII：启发式窗口＝前 128 字节，本格 CJK 占比
  //    8/64＝12.5% → 奇数位 NUL 比例 0.875 ≥ 0.5 → 仍正确解码。占比账：SDDL 恒 ASCII 且 SD 行
  //    不短于路径行，真实目录名 CJK 占比 <50% 恒成立；全 CJK 极端路径落入 fail-closed 侧（攻防见
  //    src decodeAclSaveFile 注释）。
  checkR4("⑮ 中文路径行无 BOM 无 AC", "C:\\r4-cjk-ba",
    realCiSaveBuf("D:\\企业资料\\项目文件\\fleetseek-demo", "D:PAI(A;OICI;FA;;;SY)(A;;GA;;;BA)"), "granted");
  checkR4("⑮ 中文路径行无 BOM 含 AC", "C:\\r4-cjk-ac",
    realCiSaveBuf("D:\\企业资料\\项目文件\\fleetseek-demo", "D:PAI(A;OICI;FA;;;SY)(A;;GR;;;AC)"), "skipped");
  // ⑯ 辅锚字符类放宽回归锁（review-q4b r3 复验必修）：裸 `D:AI` 行（auto-inherited 标志——AskDS
  //    dump 证 `D:AI` 形存在，且恰可能是 `/inheritance:d` 清空后空 DACL 的真形）——旧字符类
  //    `[PAZ!^]` 缺 I/R 不成辅锚 → no-sddl 功能盲区（安全侧但拒合法可授予面）；放宽 `[A-Z]*` 后
  //    辅锚记 sawSddl 无 ACE → none → grant。用 BOM 两行形锁锚本身，与 r4 解码面正交。
  checkR4("⑯ 裸 D:AI 行（辅锚放宽）", "C:\\r4-bare-ai",
    concatSaveBuf("C:\\r4-bare-ai", "D:AI"), "granted");

  assert.deepEqual(r4Problems, [], `r4 真机字节/辅锚放宽子格必须全部命中期望语义（红阶段证据 /tmp/red-evidence-368-r4.txt）：\n${r4Problems.join("\n")}`);
  // 兜底清账（本格 granted 记账＝baDir/drvDir/catBaDir/catDrvDir/bareDaclDir/r4-realci-ba/r4-cjk-ba/r4-bare-ai）。
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) });
});

test("W335-13v (#368 F-1/r5): ACE 裁决严格化矩阵（顺序配对＋三族精确类型＋第 6 段 trustee）∪ 解码结构信号∪整份占比双判", () => {
  // #368 r5（第五轮，维护者真机复核判 **P1 安全漏洞×1＋P2 功能缺陷×1**，暂缓发）：
  //  · P1（危险侧）：现状 judgeAclFromSaveFile 两条静默路径——① `matchAll(/\(([^()]*)\)/g)` 把
  //    未闭合括号/尾随残留尾巴静默跳过（截断产物误判 granted）；②类型以 startsWith("A")/("D")
  //    双判，OA/OD/未知两字母类型双双落空→静默忽略→无 allow 命中→**误授予**。后果链＝granted→
  //    记账→卸载 `icacls /remove:g` 删该 trustee 全部 ACE＝**连坐删除用户既有 ACE**。旧登记
  //    「exit-0 截断无现实机制」被维护者否证（latin1 文本注入即复现）：fail-closed 是设计原则
  //    而非概率权衡。r5 规格更正：MS-SDDL 实测标准 ACE 与对象 ACE **一律 6 段**（GUID 两槽恒
  //    存在可空，trustee 恒第 6 段）——早期「对象 ACE＝7 字段/trustee 第 7 段」表述作废。
  //  · P2（功能侧）：decodeAclSaveFile 无 BOM 启发式仅采样前 128B——维护者实证 40 汉字叶名真实
  //    产物（前 128B 全 CJK 码元）判回 latin1 → no-sddl → 该目录远程 PAC **永久失效**；Windows
  //    叶名可达 255 码元纯 CJK。r5 改结构信号（`0d 00 0a 00`＝utf16le CRLF）∪ 整份占比双判。
  // 本矩阵＝维护者复现六形态（A1–A6）＋allow 权利族/未知类型/段数门/精确匹配锁（A7–A10）＋
  // 残留格（A11）＋解码路径格（A12/T1–T2）＋P2 叶名格（P3–P6）。**先红**：b5772d1 src 上
  // A1–A5/A7/A8/A11/T1–T2/P3–P6 共 14 格红（指纹＝granted+grantCalls=1 或 no-sddl）；**A12 不在
  // 红名单**（实测 b5772d1 上即绿：纯 LF ASCII 短文本 utf16le 整份占比＝1.0，r4 占比启发式本就
  // 命中——旧注释多列，红数 14 以实测为准），A6/A9/A10/A12/P4b 现状恰对（AU 系 startsWith 巧合、
  // 5 段门与 OA-BA 精确锁现状已绿、BOM 形 r4 解码本就覆盖——语义就此锁死
  // 防漂移/防过度收紧）；红证据 /tmp/red-evidence-368-r5.txt（含内联规格 scanner 与 19 格既有面
  // 等价性验证）。格名 #368 r5 反查。
  const problems = [];
  // 维护者复现 runner 逐字形：/save 写任意字节，stdout/stderr 恒空 Buffer——**若回归回退到消费
  // stdout 的判定路，此 runner 会给出假绿，逐字锁不可放宽**。
  const rawRunner = (buf) => {
    const calls = [];
    const runner = (args) => {
      calls.push(args);
      if (args[1] === "/save") writeFileSync(args[2], buf);
      return { status: 0, stdout: Buffer.from(""), stderr: Buffer.from("") };
    };
    runner.calls = calls;
    return runner;
  };
  const check = (cell, dir, buf, want, reasonRe) => {
    const runner = rawRunner(buf);
    const s = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir], traverse: [] }, icaclsRunner: runner });
    const grantCalls = runner.calls.filter((a) => a[1] === "/grant").length;
    const hit =
      want === "granted"
        ? s.granted.length === 1 && s.granted[0] === dir && s.skipped.length === 0 && s.failed.length === 0 && grantCalls === 1
        : want === "skipped"
          ? s.skipped.length === 1 && s.skipped[0] === dir && s.granted.length === 0 && s.failed.length === 0
          : want === "deny"
            ? s.failed.length === 1 && /explicit-deny/.test(s.failed[0].reason) && s.granted.length === 0 && s.skipped.length === 0
            : s.failed.length === 1 && /sddl-malformed/.test(s.failed[0].reason) && (!reasonRe || reasonRe.test(s.failed[0].reason)) && s.granted.length === 0 && s.skipped.length === 0;
    if (!hit) problems.push(`${cell} | expect=${want} | actual=${JSON.stringify(s)}`);
    // P1 记账面核心断言：非 granted 形态**零 /grant 调用**（不进回收集→卸载零触碰）。
    if (want !== "granted" && grantCalls !== 0) problems.push(`${cell} | 非 granted 目标不得出现 /grant 调用（got ${grantCalls}）`);
    assertSaveFileCleaned(runner.calls);
  };
  const l1 = (text) => Buffer.from(text, "latin1"); // 维护者注入形：BOM-less latin1 文本即可触发，与 BOM 无关

  // A1–A3 截断三形态（未闭合 `(`／末 ACE 缺右括号＋CRLF 尾／尾随裸开括号）→ malformed 零触碰。
  // （现状红指纹：三者皆 granted＋误调 grant——matchAll 静默跳过未闭合尾巴。）
  check("A1 未闭合(右括号缺) #368r5", "C:\\r5-a1", l1("dir\r\nD:PAI(A;;FA;;;SY)(A;OICI;RX;;;AC"), "malformed", /未闭合/);
  check("A2 末 ACE 缺右括号+CRLF 尾 #368r5", "C:\\r5-a2", l1("dir\r\nD:PAI(A;;FA;;;SY)(A;;RX;;;AC\r\n"), "malformed", /未闭合/);
  check("A3 尾随裸开括号 #368r5", "C:\\r5-a3", l1("dir\r\nD:PAI(A;;FA;;;SY)("), "malformed", /未闭合/);
  // A4 OA 对象允许 ACE（trustee 第 6 段＝AC）→ skipped——现状 startsWith 双判落空→误授予，且包
  //    已有对象读权再授予＝卸载连坐删既有 ACE（P1 危险主体形态）。
  check("A4 OA trustee=AC #368r5", "C:\\r5-a4", l1("dir\r\nD:PAI(OA;OICI;RP;bf967aba-0de6-11d0-a285-00aa003049e2;;AC)"), "skipped");
  // A5 OD 对象拒绝（trustee＝AC）→ explicit-deny——现状落空静默忽略＝**绕过显式拒绝**再授予。
  check("A5 OD trustee=AC #368r5", "C:\\r5-a5", l1("dir\r\nD:PAI(OD;OICI;RP;;;AC)"), "deny");
  // A6 S:(AU…) 审计族 trustee=AC → skipped——**显式语义**（conservativeSkip：无任何 allow/deny
  //    命中时保守零触碰），非现状 startsWith("A") 巧合＋S: 段吸收。现状恰绿＝巧合锁定语义。
  check("A6 S:(AU) 审计族显式语义 #368r5", "C:\\r5-a6", l1("dir\r\nD:PAI(A;;FA;;;SY)S:(AU;FA;GA;;;AC)"), "skipped");
  // A6 回收 no-op 直接断言（r5 收尾）：conservativeSkip→skipped 目标**绝不入回收集**——
  // revokeIfGranted 对当前记账面读回空且**零调用**（卸载侧对用户 S:(AU) 既有 ACE 零触碰；连坐
  // 删除红线）。断言按 W335-13d/13e 既有记账模式；此刻 13v 尚无 granted 格、上游 13u 已兜底清账，
  // 记账面为空是本断言的既有状态前提。
  {
    const a6RevokeCalls = [];
    const a6Revoke = revokeWindowsPacSandboxAclIfGranted({
      icaclsRunner: (args) => {
        a6RevokeCalls.push(args);
        return { status: 0, stdout: "", stderr: "" };
      },
    });
    assert.deepEqual(a6Revoke.granted, [], "A6 skipped 目标不得入 grantedAclTargets（回收集记账为空）");
    assert.deepEqual(a6RevokeCalls, [], "A6 skipped 目标 revokeIfGranted 须零调用（卸载零触碰）");
  }
  // A7 SDDL 两字符 allow 权利族（GA）trustee=AC → skipped——权利族入 allow 集锁（现状落空→授予）。
  check("A7 GA 权利族 #368r5", "C:\\r5-a7", l1("dir\r\nD:PAI(GA;;GA;;;AC)"), "skipped");
  // A8 QA 未知类型（非空且不属于三族）→ 整文件 sddl-malformed（未知＝无法证明安全＝fail-closed）。
  check("A8 QA 未知类型 #368r5", "C:\\r5-a8", l1("dir\r\nD:PAI(QA;;GA;;;AC)"), "malformed", /未登记/);
  // A9 5 段畸形 ACE（替代早期「6/7 字段混合锁」——r5 语法更正后段数门＝一律 6 段）→ malformed。
  //    现状已绿（旧门 f.length<6 覆盖此形态）——锁死防放宽漂移。
  check("A9 5 段畸形 ACE #368r5", "C:\\r5-a9", l1("dir\r\nD:PAI(A;;FA;;;BA)(A;FA;;;BA)"), "malformed", /非 6|字段/);
  // A10 混合回归锁：`(A;;FA;;;SY)(OA;;…GUID…;;BA)` → granted——BA 的 OA **不得**算 AC 命中
  //    （trustee 精确匹配锁，兼防「任何 OA 一律 skipped」过度收紧）。现状恰绿（OA 整体被忽略）
  //    ——语义就此锁死：新三族判定下 OA 族内解析照常、仅 trustee 精确命中才裁决。
  check("A10 OA-BA 精确匹配锁 #368r5", "C:\\r5-a10", l1("dir\r\nD:PAI(A;;FA;;;SY)(OA;;RP;bf967aba-0de6-11d0-a285-00aa003049e2;;BA)"), "granted");
  // A11 尾随垃圾残留（最后 `)` 后非空白非段引导）→ malformed（现状括号面静默忽略→授予）。
  check("A11 尾随垃圾残留 #368r5", "C:\\r5-a11", l1("dir\r\nD:PAI(A;;FA;;;SY))junk"), "malformed", /残留/);

  // A12/T1/T2 解码×截断交叉格。
  // A12 无 BOM 纯 LF 无 CRLF（结构信号不命中）＋ASCII 主导：②b **整份占比判**兜底 → utf16le →
  //     正常判定 skipped（占比路面锁——真形 CRLF 由信号承担，纯 LF 伪造/极端面由占比承担）。
  check("A12 纯 LF 占比判 #368r5", "C:\\r5-a12", Buffer.from("proj\nD:PAI(A;;FA;;;SY)(A;;GR;;;AC)", "utf16le"), "skipped");
  // T1 奇数字节截断（**占比判**路径＝纯 LF 无信号；尾部砍半码元）：解码尾部 U+FFFD/残码元 →
  //    未闭合/残留 → malformed。现状红＝落 128B 采样占比→utf16le→静默 granted（P1×P2 复合形态）。
  const t1 = Buffer.from("dir\nD:PAI(A;;FA;;;SY)(A;OICI;RX;;;AC", "utf16le");
  check("T1 截断半码元(占比路) #368r5", "C:\\r5-t1", t1.subarray(0, t1.length - 1), "malformed", /未闭合|残留/);
  // T2 真形（两行组 CRLF 无 BOM）奇数字节截断：`0d 00 0a 00` 信号命中 → utf16le → 尾部半码元
  //    → 未闭合/残留 → malformed（现状红＝128B 占比亦命中→静默 granted）。
  const t2 = Buffer.from("fleetseek-335-sddl-r5\r\nD:PAI(A;OICI;FA;;;SY)(A;OICI;RX;;;AC", "utf16le");
  check("T2 真形截断半码元(信号路) #368r5", "C:\\r5-t2", t2.subarray(0, t2.length - 1), "malformed", /未闭合|残留/);

  // P3–P6 P2 叶名格：40/255 汉字叶名（无 BOM utf16le **真形**，维护者实证形态）——现状 128B 采样
  // 全 CJK 码元 → 判回 latin1 → no-sddl（远程 PAC 永久失效）；r5 结构信号（真形 CRLF）命中 →
  // 正确解码 → SD 行无 AC granted／含 AC skipped。BOM 形同形态（真解码器）一并锁。
  const leaf40 = "漢字テスト用フォルダ".repeat(4); // 恰 10 汉字 × 4 ＝ 40
  const leaf255 = "名".repeat(255);
  assert.equal([...leaf40].length, 40, "P3/P4 夹具必须恰 40 汉字");
  assert.equal([...leaf255].length, 255, "P5/P6 夹具必须恰 255 汉字（Windows 叶名上限码元数）");
  const sdNoAc = "D:PAI(A;OICI;FA;;;SY)(A;;GA;;;BA)";
  const sdAc = "D:PAI(A;OICI;FA;;;SY)(A;;GR;;;AC)";
  check("P3 40 汉字叶名无 AC #368r5", "C:\\r5-p3", Buffer.from(`${leaf40}\r\n${sdNoAc}`, "utf16le"), "granted");
  check("P4 40 汉字叶名含 AC #368r5", "C:\\r5-p4", Buffer.from(`${leaf40}\r\n${sdAc}`, "utf16le"), "skipped");
  check("P5 255 汉字叶名无 AC #368r5", "C:\\r5-p5", Buffer.from(`${leaf255}\r\n${sdNoAc}`, "utf16le"), "granted");
  check("P6 255 汉字叶名含 AC #368r5", "C:\\r5-p6", Buffer.from(`${leaf255}\r\n${sdAc}`, "utf16le"), "skipped");
  check("P4b 40 汉字叶名含 AC(BOM 形) #368r5", "C:\\r5-p4b", Buffer.from(`\uFEFF${leaf40}\r\n${sdAc}`, "utf16le"), "skipped");

  assert.deepEqual(problems, [], `r5 严格化矩阵子格必须全部命中期望语义（红阶段证据 /tmp/red-evidence-368-r5.txt）：\n${problems.join("\n")}`);
  // 兜底清账（本格 granted 记账＝r5-a10/r5-t1/r5-t2/r5-p3/r5-p5）。
  revokeWindowsPacSandboxAclIfGranted({ icaclsRunner: () => ({ status: 0, stdout: "", stderr: "" }) });
});

test(
  "W335-13o (#335/#368 改真锁): defaultIcaclsRunner 端到端——PATH 注入假 icacls /save SDDL（真实 spawnSync）＋GBK 无损诊断 encoding 真锁",
  {
    skip:
      process.platform === "win32"
        ? "#368 假 icacls 为 POSIX sh 脚本（win32 端到端形态由 test/windows-pac-sandbox-335.test.js WS-W5/W6/W6b 真实 icacls 格＋WS-W7 真机 /save 往返格覆盖）"
        : false,
  },
  async () => {
    // #368 改真锁：旧 13o 经注入 mock 绕过真实 defaultIcaclsRunner，encoding:null 无损读回仅被
    // mock 自证——现在三参 /save fixture 直调真实 runner（PATH 注入假 icacls，真实 spawnSync），
    // 保留既有 GBK 字节 fixture。三格：
    //   ① fixture 含 AC → skipped 端到端；② fixture 无 AC → granted 端到端；
    //   ③ 无损诊断锁：grant 调用 exit 1 并吐真实 GBK 字节（CP936「已成功处理 0 个文件; 处理 1 个
    //     文件失败」）→ reason 无损（latin1 双字节原样）且零 U+FFFD——把 defaultIcaclsRunner 回退
    //     encoding:"utf8" 必现 U+FFFD（先红证据见 /tmp/red-evidence-368.txt）。
    const fixtureDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335o-"));
    const binDir = path.join(fixtureDir, "bin");
    mkdirSync(binDir);
    const acSave = path.join(fixtureDir, "fixture-ac.acl");
    const noAcSave = path.join(fixtureDir, "fixture-noac.acl");
    const gbkSave = path.join(fixtureDir, "fixture-grantfail.gbk");
    const grantMarker = path.join(fixtureDir, "grant-called");
    // 真实 GBK(CP936) 字节 fixture：「已成功处理 0 个文件; 处理 1 个文件失败」（拒绝访问场景输出）。
    const gbkGrantErr = Buffer.from([
      0xd2, 0xd1, 0xbe, 0xad, 0xb3, 0xc9, 0xb9, 0xa6, 0xb4, 0xa6, 0xc0, 0xed, 0x20, 0x30, 0x20, 0xb8, 0xf6, 0xce, 0xc4,
      0xbc, 0xfe, 0x3b, 0x20, 0xb4, 0xa6, 0xc0, 0xed, 0x20, 0x31, 0x20, 0xb8, 0xf6, 0xce, 0xc4, 0xbc, 0xfe, 0xca, 0xa7,
      0xb0, 0xdc, 0x0d, 0x0a,
    ]);
    writeFileSync(gbkSave, gbkGrantErr);
    chmodSync(gbkSave, 0o644);
    // ①② utf16le+BOM /save 形态 fixture——假脚本 cat 按字节直写目标 saveFile，端到端走真实解码路。
    writeFileSync(acSave, sddlSaveBuf("C:\\fake-target ", ["A;;GA;;;BA", "A;OICI;GRGX;;;AC"]));
    writeFileSync(noAcSave, sddlSaveBuf("C:\\fake-target ", ["A;;GA;;;BA"]));
    const script = (saveFile, grantMode) =>
      [
        "#!/bin/sh",
        `SAVE='${saveFile}'`,
        `GBK='${gbkSave}'`,
        `GRANT_MARKER='${grantMarker}'`,
        // /save 三参：把 utf16le BOM SDDL fixture 按字节写入 "$3"（真实 /save 文件形态）。
        'if [ "$#" -eq 3 ] && [ "$2" = "/save" ]; then cat "$SAVE" > "$3"; exit 0; fi',
        // 旧单参读形态防御性兜底：不产生任何文件（若读路回归单参，新实现必 save-missing fail-closed）。
        'if [ "$#" -eq 1 ]; then exit 0; fi',
        'if [ "$#" -eq 3 ] && [ "$2" = "/grant" ]; then',
        grantMode === "fail" ? '  cat "$GBK"; exit 1' : '  touch "$GRANT_MARKER"; echo "successfully processed 1 files"; exit 0',
        "fi",
        "exit 0",
      ].join("\n");
    const fakeIcacls = path.join(binDir, "icacls");
    const dir = path.join(fixtureDir, "target");
    const savedPath = process.env.PATH;
    process.env.PATH = `${binDir}:${savedPath}`;
    try {
      // ① fixture 含 AC → skipped 端到端（真实 spawnSync /save → BOM/utf16le 解码 → trustee 精确匹配）
      writeFileSync(fakeIcacls, script(acSave, "ok"));
      chmodSync(fakeIcacls, 0o755);
      const s1 = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [dir] } }); // 默认 runner＝真实 spawnSync
      assert.deepEqual(s1, { granted: [], skipped: [dir], failed: [] }, `AC fixture 必须端到端 skipped（got ${JSON.stringify(s1)}）`);
      assert.equal(existsSync(grantMarker), false, "skipped 态不得触达 grant（端到端）");

      // ② fixture 无 AC → granted 端到端（真实 grant 打到假 icacls，标记文件证明 spawn 落地）
      writeFileSync(fakeIcacls, script(noAcSave, "ok"));
      chmodSync(fakeIcacls, 0o755);
      const s2 = ensureWindowsPacSandboxAcl({ grantTargets: { traverse: [`${dir}2`] } });
      assert.deepEqual(s2.granted, [`${dir}2`], `无 AC fixture 必须端到端 granted（got ${JSON.stringify(s2)}）`);
      assert.ok(existsSync(grantMarker), "grant 必须真实 spawn 到假 icacls（端到端链路前提）");

      // ③ 无损诊断锁：grant exit 1 且 stdout＝真实 GBK 字节 → reason 无损、零 U+FFFD
      writeFileSync(fakeIcacls, script(noAcSave, "fail"));
      chmodSync(fakeIcacls, 0o755);
      const s3 = ensureWindowsPacSandboxAcl({ grantTargets: { traverse: [`${dir}3`] } });
      assert.equal(s3.granted.length, 0, "grant 失败不得记账");
      assert.equal(s3.failed.length, 1);
      const reason = s3.failed[0].reason;
      assert.ok(
        !reason.includes("\uFFFD"),
        `GBK 字节经真实 runner 无损读回：reason 不得含 U+FFFD（encoding 回退 utf8 必现——#368 encoding 真锁）：${JSON.stringify(reason)}`,
      );
      assert.ok(
        reason.includes("\xd2\xd1") && reason.includes("\xb0\xdc"),
        `拒绝访问输出的 GBK 首尾字节（d2d1=已 / b0dc=败）必须按 latin1 无损读回可见：${JSON.stringify(reason)}`,
      );
      assert.match(reason, /^exit=1 /, "grant 失败 reason 保持 icaclsFailureReason 口径（exit= 状态码前缀）");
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

// ─── 2c. #372 CreateProcessW 挂起态竞态回归锁定（跨平台面；真机面＝WH-W6/WH-W7）────────────────

test("W372-17 (#372): pre-resume note——helper 先于成功 ack 发布 worker PID；ack 前窗内 kill 直杀 worker 不靠补杀引流", async () => {
  // 来源 Issue #372（v0.6.1 §2 末条修复）：CreateProcessW(CREATE_SUSPENDED)→ResumeThread 的窄窗内 helper
  // 被强杀时，已继承 Job 句柄的挂起 worker 既等不到 KILL_ON_JOB_CLOSE（句柄计数未归零）、也运行不到
  // JS 层 stdin-EOF 自救，且父侧不知 worker pid（成功 ack 在 resume 之后）→ 永久挂起残留。
  // 修复契约：helper 于 resume 前写 pre-resume note {preResume:true,mode:launch,pid,helper}；此刻 worker
  // 仍挂起 → FIFO 管道保证该行必先于任何 worker 字节（伪造不可达，first-wins 必真）。
  // fixture 保真（#335 §3.3 教训）：fake-helper 同位点写该行；真实 helper 形态由 WH-W6（win32）另锁。
  // 先红＝修复前 src 整包（helper 从不写该行→fixture 无镜像、shim 无消费逻辑）：
  //   红① shim._preResumePid 恒 undefined（waitFor 超时）；红② ack 前窗 kill 走「待补杀引流」，
  //   busy worker（镜像挂起体：免疫 stdin EOF 自救、只能被直杀）不被回收 → 残留。
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-372a.txt`);
  // busy worker＝免疫 stdin EOF 的应答方（与 W335-5b 同口径的补杀目标判别力）；ackDelayMs 把成功 ack
  // 推迟到 5000ms，构造宽松的 pre-ack 观察窗（note 在 spawn 后即达）。
  const shim = spawnFakeHelper(makeLaunchConfig("busy", { pidFile, ackDelayMs: 5000 }));
  const events = collectEvents(shim);
  try {
    const workerPid = await waitFor(() => {
      const n = Number(readFileSync(pidFile, "utf8"));
      return Number.isInteger(n) && n > 0 ? n : false;
    });
    assert.equal(isProcessGone(workerPid), false, "前提：worker（busy，免疫 EOF）仍存活");
    await waitFor(() => shim._preResumePid === workerPid, 2000, 10); // 红①（修复前）：字段永不存在
    assert.equal(shim.pid, null, "note 不得冒充 ack：成功 ack 前 pid getter 仍为 null（契约 §D1）");

    // cancel-before-resume 形态：ack 前窗内 shim.kill 必须以 note PID 直杀 worker。
    shim.kill("SIGKILL");
    await waitFor(() => isProcessGone(workerPid), 1500, 20); // 红②（修复前）：引流补杀杀不到免疫 EOF 的 worker
    await waitFor(() => events.some((e) => e.kind === "close"), 5000);
    assert.deepEqual(kindsOf(events), ["error", "exit", "close"], "终态三事件不变：error→exit→close");
    assert.equal(shim.pid, null, "helper 死于 ack 前，pid getter 仍须为 null（note 不改 ack 契约）");
  } finally {
    try {
      shim.kill("SIGKILL");
    } catch {}
  }
});

test("W372-18 (#372): helper 于 note 后被强杀（无 ack）——shim 终态自动回收挂起形态 worker，无需调用方 kill", async () => {
  // 来源 Issue #372：生产侧（transport）error 终态同样会走 killChild，但 shim 自身终态回收必须闭合
  // （不依赖调用方行为——helper exit 与调用方观察之间天然有窗；且 note 解析与 helper exit 事件的到达序
  // 不保证，两侧都要有兜底：exit 时 pid 已知→即收；note 迟到且 helper 已退→到达即收）。
  // 先红＝修复前 src：stderr 无 note、shim 无回收逻辑 → busy worker（免疫 EOF，镜像挂起体）残留，
  // close 只能等其 15s 自退 → 本格 5s 内 close 等待超时红。
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-372b.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("busy", { pidFile, exitAfterNote: true }));
  const events = collectEvents(shim);
  try {
    const workerPid = await waitFor(() => {
      const n = Number(readFileSync(pidFile, "utf8"));
      return Number.isInteger(n) && n > 0 ? n : false;
    });
    // 不另设「helper 退出瞬间 worker 尚存活」前置断言：绿态回收就在 helper exit 事件上触发，
    // 该断言必与正确行为本身竞态（复验即flaky）。判别力由两条不变量承担：① busy worker 免疫
    // stdin EOF（W335-5b 已锁语义）且 15s 才自退；② 本格要求 5s 内 close＋isProcessGone——
    // 无人收尸时两条件同红（红实证＝waitFor timeout after 5000ms），回收 PID 错了②同样保不住。
    await waitFor(() => events.some((e) => e.kind === "close"), 5000); // 红（修复前）：无人收尸 → close 等 worker 15s 自退
    assert.deepEqual(kindsOf(events), ["error", "exit", "close"], "无 ack 终态语义不变：error→exit→close（note 不得抑制 error）");
    assert.equal(shim.pid, null, "note 不得冒充 ack");
    // close 前回收必已发起（_emitTerminal 兜底先杀后发终态事件）；信号投递＋僵尸回收允许微窗，
    // 用 waitFor 观察终局（红态＝worker 15s 才自退，1s 窗口内恒 false，判别力不受影响）。
    await waitFor(() => isProcessGone(workerPid), 1000, 25);
    assert.ok(true, "#372 核心：helper 无成功 ack 终态 → note PID 必须已回收（无残留）");
  } finally {
    try {
      shim.kill("SIGKILL");
    } catch {}
  }
});

test("W372-19 (#372): 伪造 note first-wins＋消费杀幂等——note 非 ack、后到不改目标、PID 至多直杀一次", () => {
  // 来源 Issue #372：note 消费面锁（synthetic，全平台）。威胁模型（#335 深审「首 ack 即锁」同款）：
  // 最坏前提下 worker 经继承 stderr 写伪造 note——但真实 note 写于 worker 恢复执行之前、FIFO 管道
  // 保证真实 note 恒为第一条 preResume 行，first-wins 锁使后续伪造行不可能改变回收目标。
  // 消费杀（置 null）保证每次求值对同一 PID 至多一次直杀——PID 复用误杀暴露面不宽于既有 ack 直杀路。
  // 先红＝修复前 src：shim 无 _preResumePid 字段 → 首条断言即红（undefined ≠ 999999）。
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  const shim = spawnFakeHelper(makeLaunchConfig("no-ack"), () => child);
  const events = collectEvents(shim);
  try {
    child.stderr.write(`${JSON.stringify({ preResume: true, mode: "launch", pid: 999999, helper: "fake-1.0.0" })}\n`);
    assert.equal(shim._preResumePid, 999999, "首条 note 必须被记录（first-wins）");
    assert.equal(shim.pid, null, "note 非 ack：pid getter 恒 null");
    child.stderr.write(`${JSON.stringify({ preResume: true, mode: "launch", pid: 888888, helper: "fake-1.0.0" })}\n`);
    assert.equal(shim._preResumePid, 999999, "后到伪造 note 不得覆盖已记录 PID（first-wins 锁）");
    // 999999 超 POSIX pid_max 常态范围＝必 ESRCH 零真实命中（win32 PID 上限 4294967295 内亦无此进程）。
    child.emit("exit", 1); // helper 无 ack 退出 → 消费杀记录目标
    assert.equal(shim._preResumePid, null, "终态消费杀：PID 置 null，不再二次直杀（PID 复用误杀防护）");
    child.emit("exit", 1); // 重复 exit 不得二次杀/抛
    child.emit("close", 1);
    assert.deepEqual(kindsOf(events), ["error", "exit", "close"], "终态三事件不变（note 不得抑制 error）");
  } finally {
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }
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

test(
  "WH-W6 (#372 win32): 真 helper pre-resume note——恰一条、恒先于成功 ack、pid 相同、wait 模式零 note",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    // 来源 Issue #372：真二进制面锁修复契约——launch 模式 stderr 恰含一条 {preResume:true,…}，行序
    // 恒在成功 ack 之前（note 写于 resume 前是「FIFO⇒不可伪造」论证的行序证据），pid 与成功 ack 一致；
    // 且 note 不携带 ok/sid 字段（成功/失败 ack 字节形态零改动，既有 parseAckLines 过滤口径不受影响）；
    // wait 模式（探针/测试专用）零 note——wait 面契约不变（残留窗口注记见 helper.cpp 调用点注释与 #372 交付记录）。
    const res = await spawnRealHelper({
      mode: "launch",
      exe: process.execPath,
      argv: ["-e", "setTimeout(() => process.exit(0), 300);"],
      profileName: `fsk372wh6r${Date.now().toString(16)}`,
    });
    assert.equal(res.status, 0, `launch helper 必须 exit 0：${res.stderr}`);
    const lines = String(res.stderr ?? "")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const parsed = lines.map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    });
    const noteIdx = parsed.findIndex((x) => x && x.preResume === true);
    const ackIdx = parsed.findIndex((x) => x && x.ok === true);
    const notes = parsed.filter((x) => x && x.preResume === true);
    const acks = parsed.filter((x) => x && x.ok === true);
    assert.equal(notes.length, 1, `stderr 必须恰有一条 pre-resume note：${res.stderr}`);
    assert.equal(acks.length, 1, `stderr 必须恰有一条成功 ack：${res.stderr}`);
    assert.ok(noteIdx >= 0 && ackIdx >= 0 && noteIdx < ackIdx, "note 行必须恒先于成功 ack 行（resume 前写出的行序证据）");
    assert.equal(notes[0].mode, "launch");
    assert.ok(Number.isInteger(notes[0].pid) && notes[0].pid > 0);
    assert.equal(notes[0].pid, acks[0].pid, "note pid 必须与成功 ack pid 相同（同一 worker）");
    assert.equal(typeof notes[0].helper, "string");
    assert.equal(Object.prototype.hasOwnProperty.call(notes[0], "ok"), false, "note 不得携带 ok 字段（非 ack，成功/失败 ack 形态零改动）");
    assert.equal(Object.prototype.hasOwnProperty.call(notes[0], "sid"), false, "note 不得携带 sid 字段（非 ack）");

    // wait 模式零 note：wait ack 既有形态不变（探针 spawnSync 消费面零变化）。
    const waitRes = await spawnRealHelper({
      mode: "wait",
      exe: process.execPath,
      argv: ["-e", "process.exit(0);"],
      profileName: `fsk372wh6wr${Date.now().toString(16)}`,
      timeoutMs: 2000,
    });
    assert.equal(waitRes.status, 0, `wait helper 必须 exit 0：${waitRes.stderr}`);
    const waitNotes = parseAckLines(waitRes.stderr).filter((x) => x.preResume === true);
    assert.equal(waitNotes.length, 0, `wait 模式绝不写 pre-resume note：${waitRes.stderr}`);
  },
);

test(
  "WH-W7 (#372 win32): note 即杀竞态——helper 于 note 到达瞬间被强杀后，note PID 可由父侧回收（无永久挂起残留）",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    // 来源 Issue #372：竞态面的真机可构造部分。本格只断言两件事（诚实口径）：
    //   (i) note 必达且先于成功 ack 携带 worker PID——旧产物无 note → notePid 恒 null → 首断言红，
    //       这正是缺陷本身（1204→1245 窗口内父侧对 worker PID 一无所知）；
    //   (ii) 该 PID 可被直接终止且进程及时消失——reap() 代位 shim 的消费杀（win32 process.kill＝
    //       TerminateProcess，挂起态与刚恢复态均有效）。kill 落点在 assign/resume µs 窗的前或后
    //       由 OS 调度决定，本格不断言挂起态本身（那需要调试器级时序）——维持首版诚实注记。
    // 测试面校正②（红→绿之间，与 W372-18 同列披露于 REGRESSION-EVIDENCE-372.md／PR 正文）：
    //   首版把消失等待排在 reap 之前——但按设计 worker（挂起或刚恢复）持有继承 Job 句柄，helper
    //   被强杀必不连带 worker 死亡（WH-W4 已锁「helper exit 后 worker 仍存活」），且 worker 体是
    //   30s node，「reap 前自然消失」是结构性永红判据；verify run 52797918258 实证新产物下 W7 仍
    //   红 ~3045ms（waitFor timeout）。修正＝reap（代位消费杀）先行，其后 waitFor≤2000ms 断言
    //   **因回收而**及时消失＝绿面判据。
    //   附带：首版把成功 ack 的 pid 兜底并入首断言，旧产物红形态因此偏位成 3000ms 超时而非
    //   note 缺失断言（bootstrap run 52795974897 实证＝waitFor timeout）——本次分离 notePid 与
    //   ackPid：首断言只认 preResume 行，ack pid 仅留作诊断信息。worker 30s 自限兜底，红态残留自然回收。
    const profileName = `fsk372wh7r${Date.now().toString(16)}`;
    const child = spawn(HELPER_PATH_X64, [], {
      windowsHide: true,
      env: {
        ...process.env,
        FLEETSEEK_WPD_CONFIG: encodeHelperConfig({
          mode: "launch",
          exe: process.execPath,
          argv: ["-e", "setTimeout(() => process.exit(0), 30000);"],
          profileName,
        }),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let notePid = null; // preResume 行导出（first-wins）——首断言与回收的唯一来源
    let ackPid = null; // 仅诊断：成功 ack 携带的 pid（旧产物只有它），不参与任何判定
    let killed = false;
    const reap = () => {
      if (notePid === null) return;
      try {
        process.kill(notePid, "SIGKILL");
      } catch {
        /* ESRCH：已回收 */
      }
    };
    child.stdin?.on("error", () => {});
    child.stdout?.on("error", () => {});
    child.stderr?.on("error", () => {});
    let buf = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        let j = null;
        try {
          j = JSON.parse(line.trim());
        } catch {
          /* 诊断行 */
        }
        if (!j || typeof j !== "object") continue;
        if (j.preResume === true && notePid === null) {
          notePid = j.pid;
          if (!killed) {
            killed = true;
            try {
              child.kill(); // note 到达瞬间强杀 helper（模拟 #372 竞态的 helper 强杀侧）
            } catch {}
          }
        } else if (typeof j.pid === "number" && j.pid > 0) {
          ackPid = ackPid ?? j.pid; // 成功 ack 携带——仅诊断（note 在场时应与 notePid 相等），不入判定
        }
      }
    });
    try {
      // 等 helper 结束（被杀或 ack 后自然退出；launch 模式 helper 驻留极短，worker 常驻不拖住它）。
      await Promise.race([
        new Promise((resolve) => child.on("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      assert.ok(
        Number.isInteger(notePid) && notePid > 0,
        "#372 修复面：note 必须（先于成功 ack）让父侧在 helper 强杀窗内即知 worker PID——旧产物无 note＝缺陷红面",
        { ackPid },
      );
      // 代位 shim 的消费杀：对 note PID 直杀（TerminateProcess 对挂起态/刚恢复态均有效）。
      // 位置＝消失等待之前：绿面判据是「因回收而及时消失」，绝非「自然消失」（worker 体 30s，
      // 且 helper 死亡按设计必不连带 worker——WH-W4 锁；见上校正②注）。
      reap();
      await waitFor(() => isProcessGone(notePid), 2000, 25);
      assert.ok(true, "回收后进程必须及时消失（唯一归因＝reap 代位消费杀）");
    } finally {
      try {
        child.kill();
      } catch {}
      reap(); // 双保险回收（绿态此进程已被 TerminateProcess；红态残留 30s 自退）
    }
  },
);
