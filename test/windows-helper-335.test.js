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
import { spawn, spawnSync } from "node:child_process";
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
// 的自定义字段注入（真实 helper 只认契约字段，fixture 额外读 fixtureMode/pidFile）。
const FIXTURE_DIR = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-helper-"));
const FIXTURE_PATH = path.join(FIXTURE_DIR, "fake-helper.mjs");
writeFileSync(
  FIXTURE_PATH,
  [
    "import readline from \"node:readline\";",
    "import fs from \"node:fs\";",
    "",
    "const cfg = JSON.parse(Buffer.from(process.env.FLEETSEEK_WPD_CONFIG ?? \"\", \"base64\").toString(\"utf8\"));",
    "const mode = cfg.fixtureMode ?? \"normal\";",
    "const pid = process.pid;",
    "",
    "function writeAck() {",
    "  if (cfg.pidFile) { try { fs.writeFileSync(cfg.pidFile, String(pid)); } catch {} }",
    "  process.stderr.write(\"fake-helper: diagnostic line (not json)\\n\");",
    "  const ack = JSON.stringify({ ok: true, mode: \"launch\", pid, sid: \"S-1-15-2-1\", helper: \"fake-1.0.0\" });",
    "  if (mode === \"chunked\") {",
    "    const half = Math.floor(ack.length / 2);",
    "    process.stderr.write(ack.slice(0, half));",
    "    setTimeout(() => process.stderr.write(ack.slice(half) + \"\\n\"), 40);",
    "  } else if (mode === \"slow-ack\") {",
    "    setTimeout(() => process.stderr.write(ack + \"\\n\"), 800);",
    "  } else {",
    "    process.stderr.write(ack + \"\\n\");",
    "  }",
    "}",
    "",
    "if (mode === \"no-ack\") {",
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
    "",
    "if (mode === \"half-close\" || mode === \"half-close-partial\") {",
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
    "  const rl = readline.createInterface({ input: process.stdin });",
    "  rl.on(\"line\", (line) => {",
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
    "    process.stdout.write(JSON.stringify({ id: req.id, outcome: \"S DIRECT\" }) + \"\\n\");",
    "  });",
    "  rl.on(\"close\", () => process.exit(0));",
    "}",
    "",
  ].join("\n"),
);
after(() => {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

// ─── 测试工具 ────────────────────────────────────────────────────────────────────

function makeLaunchConfig(fixtureMode, extra = {}) {
  return encodeHelperConfig({
    mode: "launch",
    exe: process.execPath,
    argv: [],
    profileName: `fsk335testr${Math.random().toString(16).slice(2, 10)}`,
    fixtureMode,
    ...extra,
  });
}

/** 以注入 spawnProcess 运行 fixture 的 shim（helperExe 占位，真实可执行体＝node+fixture）。 */
function spawnFakeHelper(launchConfig) {
  return spawnWindowsSandboxWorker(
    { helperExe: FIXTURE_PATH, launchConfig },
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

// ─── 1. 跨平台协议层（全平台跑；darwin 即绿）────────────────────────────────────

test("W335-1 (#335): shim ack/pid getter——ack 前 null，ack 后为 helper 进程自身 PID", async () => {
  const pidFile = path.join(FIXTURE_DIR, `pid-${process.pid}-1.txt`);
  const shim = spawnFakeHelper(makeLaunchConfig("normal", { pidFile }));
  assert.equal(shim.pid, null, "ack 前 pid getter 必须为 null");
  await waitFor(() => shim.pid !== null);
  const fixturePid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(Number.isInteger(fixturePid) && fixturePid > 0);
  assert.equal(shim.pid, fixturePid, "pid getter 必须等于 ack 携带的 worker（fixture）PID");
  shim.kill("SIGKILL");
  await waitFor(() => {
    try {
      process.kill(fixturePid, 0);
      return false;
    } catch (err) {
      return err?.code === "ESRCH";
    }
  });
});

test("W335-2 (#335): send→message——stdin 行经 fixture echo 回 {id,outcome} 并 emit message", async () => {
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
});

test("W335-3 (#335): exit/close 事件序——message 先于 exit，exit 先于 close，close 携带 code", async () => {
  const shim = spawnFakeHelper(makeLaunchConfig("normal"));
  const events = collectEvents(shim);
  await waitFor(() => shim.pid !== null);
  shim.send({ id: 6, script: "", url: "", host: "" });
  await waitFor(() => events.some((e) => e.kind === "message"));
  shim.stdin?.end();
  await waitFor(() => events.some((e) => e.kind === "close"));
  const kinds = kindsOf(events);
  assert.deepEqual(kinds, ["message", "exit", "close"], `事件序必须为 message→exit→close，实际：${JSON.stringify(kinds)}`);
  assert.equal(events.find((e) => e.kind === "exit").code, 0);
  assert.equal(events.find((e) => e.kind === "close").code, 0);
});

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
  const fixturePid = shim.pid;
  shim.kill("SIGKILL");
  await waitFor(() => events.some((e) => e.kind === "close"));
  assert.equal(events.filter((e) => e.kind === "error").length, 0, "ack 已达时 kill 不得再产生 error");
  assert.ok(events.some((e) => e.kind === "exit") && events.some((e) => e.kind === "close"));
  await waitFor(() => {
    try {
      process.kill(fixturePid, 0);
      return false;
    } catch (err) {
      return err?.code === "ESRCH";
    }
  }, 3000, 20, "kill 后 worker 进程必须已终止");
});

test("W335-7 (#335): JSON 行分帧——stderr ack 跨 chunk 半行拼接、stdout 消息跨 chunk 拼接、非 JSON 诊断行忽略", async () => {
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
});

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
    const fixturePid = Number(readFileSync(pidFile, "utf8"));
    assert.equal(shim.pid, fixturePid, "首个 ack 后 pid getter 必须为 helper 报告的 worker PID");

    // 伪造 ack 在首 ack 后 ~60ms 落达；越过其窗口后观察零覆盖
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(shim.pid, fixturePid, "伪造 ack 不得覆盖 pid getter（首 ack 即锁）");
    assert.notEqual(shim.pid, decoyPid, "pid getter 不得被伪造 ack 劫持为诱饵 PID");

    // 伪造行之后协议流仍可用（伪造 ack 仅按诊断行忽略，不破坏 stdout/stdin 通道）
    shim.send({ id: 14, script: "", url: "", host: "" });
    await waitFor(() => events.some((e) => e.kind === "message"));
    assert.deepEqual(events.find((e) => e.kind === "message").msg, { id: 14, outcome: "S DIRECT" });

    // kill 目标仍为首个 ack 的 pid：fixture（首 ack worker）必须死，诱饵（伪造 pid）必须活
    shim.kill("SIGKILL");
    await waitFor(
      () => {
        try {
          process.kill(fixturePid, 0);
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

// ─── 3. win32-only 真实 helper 单元（#335 win32 专属，Server/真机 CI 跑格）──────────────────

function spawnRealHelper(cfg, { timeoutMs = 10000 } = {}) {
  return spawnSync(HELPER_PATH_X64, [], {
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    env: { ...process.env, FLEETSEEK_WPD_CONFIG: encodeHelperConfig(cfg) },
    stdio: ["ignore", "pipe", "pipe"],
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
  () => {
    const res = spawnRealHelper({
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
  () => {
    // worker exit 0 → ack exitCode 0，helper exit 0
    const okRes = spawnRealHelper({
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
    const threeRes = spawnRealHelper({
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

    // 超时：worker 常驻 → helper 超时杀 worker ＋ 失败 ack（stage=timeout）
    const hangRes = spawnRealHelper(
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
  () => {
    const res = spawnRealHelper({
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
  () => {
    const profileName = `fsk335wh4r${Date.now().toString(16)}`;
    const res = spawnRealHelper({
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
    // helper 已退出（spawnSync 返回），worker 此刻必须仍存活
    let aliveAfterHelperExit = false;
    try {
      process.kill(workerPid, 0);
      aliveAfterHelperExit = true;
    } catch {
      /* ESRCH */
    }
    assert.ok(aliveAfterHelperExit, "helper exit 后 worker 必须仍存活（Job 句柄继承，KILL_ON_JOB_CLOSE 不得误杀）");
    // worker 1500ms 自然退出 → 句柄随进程销毁 → Job 散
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
      const waitUntil = Date.now() + 100;
      spawnSync(process.execPath, ["-e", `setTimeout(() => {}, ${Math.max(0, waitUntil - Date.now())});`], { timeout: 2000 });
    }
    assert.ok(dead, "worker 必须自然退出（Job 最后持有者退出 → 句柄销毁 → Job 散）");
  },
);

test(
  "WH-W5 (#335 win32): launch profile 残留——worker 退出后 profile 保留（由后续启动的 stale 清理按 >1h 回收）",
  { skip: WIN32_ONLY_SKIP },
  () => {
    const profileName = `fsk335wh5r${Date.now().toString(16)}`;
    const res = spawnRealHelper({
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