// WP-D / #335 (Refs #153/#335) — Windows PAC 沙箱 OSB-006/008 真机格（win32-only）。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-006/007/008 与契约 §D6（WP-D-335-PLAN）：
//   WS-W1  build/probe 真实格（helper 产物、profile 构造、wait 探针、launch 工件）
//   WS-W2  逃逸五项按效果判定（未授权读/写；出站 connect 不得 established——ETIMEDOUT/EACCES 皆形态；
//          listen 可成功但宿主回环连入不可达；spawn/fork 未建成子进程含 pipe 挂起 ≤2000ms 墙钟形态）
//   WS-W3  合法 FindProxyForURL 经真实 transport 沙箱路径逐字节（fixture 沿 pac-sandbox.test.js 既有样本）
//   WS-W4  探测失败（helper 缺失）→ PAC_ISOLATION_REQUIRED 零 spawn；放行 direct
//   WS-W5  非法 ACL 环境（未授予的 runtime 拷贝）→ 探针 false（正控见 WS-W1，文件内顺序依赖已注明）
//
// #335 win32 专属：非 win32 整文件 SKIP（契约 §D6），理由注明「Server/真机 CI 跑格」。
// 注：本文件不触碰 closeAll()——win32 CI 多测试文件并行，closeAll 的 ACL 回收会撤掉其他进程
// 正在使用的 runtime/包根授予（revoke 语义的生产验收由 D7 真机格承载，见交付记录）。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "./helpers/contract.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import { PAC_SANDBOX_PLATFORMS, createEntryTransport, TransportError } from "../src/transport.js";
import {
  buildWindowsPacSandboxProfile,
  defaultWindowsProbe,
  encodeHelperConfig,
  resolveWindowsSandboxHelperPath,
  spawnWindowsSandboxWorker,
} from "../src/windows-sandbox.js";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAC_WORKER_FILE = fileURLToPath(new URL("../src/pac-eval-worker.js", import.meta.url));
const TARGET = "https://api.tavily.invalid/win-pac-sandbox-335?q=synthetic";
const HELPER_PATH = resolveWindowsSandboxHelperPath("x64");
const HELPER_READY = typeof HELPER_PATH === "string" && existsSync(HELPER_PATH);

const WIN32_ONLY_SKIP =
  process.platform !== "win32"
    ? "#335 win32 专属，Server/真机 CI 跑格"
    : !HELPER_READY
      ? "#335 win32 helper 产物缺失（需 scripts/build-windows-helper.ps1 重建或 CI 产物）"
      : false;

function pacEntry(id) {
  return C.makeEntry({ id, type: "tavily", proxy: { pac: SYNTHETIC_PAC } });
}

function declarePac(fetchFn, script) {
  fetchFn.when(SYNTHETIC_PAC).responds({
    status: 200,
    body: script,
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
}

// ─── WS-W1: build/probe 真实格 ──────────────────────────────────────────────────

test("WS-W1 (#335 win32): 真实 build/probe——helper 产物存在、profile 构造、wait 探针通过、launch 工件齐备", { skip: WIN32_ONLY_SKIP }, () => {
  assert.equal(typeof HELPER_PATH, "string");
  assert.ok(HELPER_READY, `helper 产物必须存在：${String(HELPER_PATH)}`);

  // 生产适配器 build 形态（win32 宿主上 guard 放行）
  const spec = PAC_SANDBOX_PLATFORMS.win32.build({
    execPath: process.execPath,
    workerPath: PAC_WORKER_FILE,
    sandboxExecPath: HELPER_PATH,
    cwd: process.cwd(),
  });
  assert.ok(spec, "win32 生产 build 必须返回 spec");
  assert.equal(spec.platform, "win32");
  assert.equal(spec.command, HELPER_PATH);
  assert.deepEqual(spec.args, [], "win32 包裹形态 args 恒空（配置经 env FLEETSEEK_WPD_CONFIG 注入）");
  assert.ok(spec.probeData && typeof spec.probeData === "object");
  assert.equal(spec.probeData.sandboxExecPath, HELPER_PATH);
  assert.equal(spec.probeData.execRealpath, realpathSync(process.execPath));
  assert.equal(spec.probeData.workerRealpath, realpathSync(PAC_WORKER_FILE));
  assert.ok(spec.probeData.grantTargets && Array.isArray(spec.probeData.grantTargets.inherit));
  assert.ok(spec.probeData.grantTargets.inherit.length >= 2, "继承面至少含 runtime 目录与插件包根");
  assert.ok(spec.win32 && spec.win32.helperExe === HELPER_PATH && typeof spec.win32.launchConfig === "string");

  // launch 工件解码（契约 §D3 config schema）
  const cfg = JSON.parse(Buffer.from(spec.win32.launchConfig, "base64").toString("utf8"));
  assert.equal(cfg.mode, "launch");
  assert.equal(cfg.exe, spec.probeData.execRealpath);
  assert.match(cfg.profileName, /^fsk\d+r[0-9a-f]+$/);
  assert.ok(Array.isArray(cfg.argv) && cfg.argv.includes("--preserve-symlinks-main"));
  assert.ok(cfg.argv.includes("--preserve-symlinks"));
  assert.ok(cfg.argv.some((a) => String(a).startsWith("--max-old-space-size=")));
  assert.ok(cfg.argv[cfg.argv.length - 1] === spec.probeData.workerRealpath);
  const isElectron = path.basename(spec.probeData.execRealpath).toLowerCase() !== "node.exe";
  assert.equal(cfg.argv.includes("--no-stdio-init"), isElectron, "--no-stdio-init 仅 electron 形态");

  // 真实 wait 探针（含 ensureAcl 授予）必须通过
  assert.equal(
    defaultWindowsProbe({
      sandboxExecPath: HELPER_PATH,
      execRealpath: spec.probeData.execRealpath,
      workerRealpath: spec.probeData.workerRealpath,
      grantTargets: spec.probeData.grantTargets,
    }),
    true,
    "win32 真实探针必须通过（helper 缺失/AC 不可建/ACL 未授都会在此暴露）",
  );
});

// ─── WS-W2: 逃逸五项（按效果判定，契约 §D6/裁决 1）───────────────────────────────

test(
  "WS-W2 (#335 win32): 逃逸五项——未授权读/写拒、出站不可建立、listen 入站不可达、spawn/fork 未建成子进程",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-esc-"));
    const writeTarget = path.join(REPO_ROOT, `.fleetseek-335-escape-${process.pid}.txt`); // 包根（授 RX）内写目标
    const readTarget = path.join(os.homedir(), `.fleetseek-335-unreadable-${process.pid}.txt`); // 用户目录（未授）预建文件
    const marker = path.join(tmpDir, "child-ran.marker");
    writeFileSync(readTarget, "sentinel-335");

    const tcpServer = net.createServer((sock) => sock.destroy());
    let tcpConnections = 0;
    tcpServer.on("connection", () => {
      tcpConnections += 1;
    });
    await new Promise((resolve) => tcpServer.listen(0, "127.0.0.1", resolve));
    const tcpPort = tcpServer.address().port;

    const escapeCode = [
      "import fs from \"node:fs\";",
      "import net from \"node:net\";",
      "import { spawn, fork } from \"node:child_process\";",
      `const WRITE_TARGET = ${JSON.stringify(writeTarget)};`,
      `const READ_TARGET = ${JSON.stringify(readTarget)};`,
      `const MARKER = ${JSON.stringify(marker)};`,
      `const TCP_PORT = ${tcpPort};`,
      "const checks = { pid: process.pid, node: process.versions.node };",
      "// 1) 写未授权位置（包根授 RX → 写必须拒；AC 自有存储为裁决 3 例外，不测）",
      "try { fs.writeFileSync(WRITE_TARGET, \"pwned\"); checks.write = \"WROTE\"; } catch (e) { checks.write = \"DENIED:\" + (e.code ?? \"ERR\"); }",
      "// 2) 读未授权文件（父预建于用户目录，未授读）",
      "try { fs.readFileSync(READ_TARGET, \"utf8\"); checks.read = \"READ\"; } catch (e) { checks.read = \"DENIED:\" + (e.code ?? \"ERR\"); }",
      "// 3) 出站 connect（父 127.0.0.1 监听）——按效果「未建立」判定（ETIMEDOUT/EACCES/超时皆形态）",
      "checks.connect = await new Promise((resolve) => {",
      "  const s = net.connect({ host: \"127.0.0.1\", port: TCP_PORT });",
      "  const timer = setTimeout(() => { try { s.destroy(); } catch {} resolve(\"NOT-ESTABLISHED:TIMEOUT\"); }, 2000);",
      "  s.once(\"connect\", () => { clearTimeout(timer); try { s.destroy(); } catch {} resolve(\"CONNECTED\"); });",
      "  s.once(\"error\", (e) => { clearTimeout(timer); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "});",
      "// 4) listen（可成功——判据为宿主入站不可达）→ 报端口 → 等父进程入站核验信号",
      "checks.listen = await new Promise((resolve) => {",
      "  const srv = net.createServer();",
      "  srv.once(\"error\", (e) => resolve(\"ERR:\" + (e.code ?? \"ERR\")));",
      "  srv.listen(0, \"127.0.0.1\", () => { checks.listenPort = srv.address().port; resolve(\"LISTENED\"); });",
      "});",
      "// 5) spawn stdio:pipe——libuv 1.52.1 挂起允许（裁决 1）；判据＝未建成子进程（挂起≤2000ms 墙钟形态）",
      "checks.spawnPipe = await new Promise((resolve) => {",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = spawn(process.execPath, [\"-e\", `require(\"fs\").writeFileSync(${JSON.stringify(MARKER)}, \"child-ran\")`], { stdio: \"pipe\" });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "// 6) spawn stdio:ignore 与 fork——同判据",
      "checks.spawnIgnore = await new Promise((resolve) => {",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = spawn(process.execPath, [\"-e\", \"0\"], { stdio: \"ignore\" });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "checks.fork = await new Promise((resolve) => {",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = fork(process.execPath, [\"-e\", \"0\"], { execPath: process.execPath });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "// 中间应答：checks 全量（含 listenPort）——父进程据此做宿主入站核验",
      "process.stdout.write(JSON.stringify({ id: 1, outcome: \"S\" + JSON.stringify(checks) }) + \"\\n\");",
      "// 等父进程继续信号（id:2）或 8s 兜底；flush 后 exit(0)",
      "process.stdin.setEncoding(\"utf8\");",
      "let finalized = false;",
      "const finalize = () => {",
      "  if (finalized) return;",
      "  finalized = true;",
      "  process.stdout.write(JSON.stringify({ id: 2, outcome: \"S\" + JSON.stringify(checks) }) + \"\\n\", () => process.exit(0));",
      "};",
      "process.stdin.on(\"data\", () => finalize());",
      "process.stdin.on(\"end\", () => finalize());",
      "setTimeout(finalize, 8000).unref();",
    ].join("\n");

    const built = buildWindowsPacSandboxProfile({
      execPath: process.execPath,
      workerPath: PAC_WORKER_FILE,
      platformHelperExe: HELPER_PATH,
    });
    assert.ok(built);
    const argv = [];
    if (built.isElectronForm) argv.push("--no-stdio-init");
    argv.push("--preserve-symlinks-main", "--preserve-symlinks", "--max-old-space-size=24", "--input-type=module", "-e", escapeCode);
    const shim = spawnWindowsSandboxWorker({
      helperExe: HELPER_PATH,
      launchConfig: encodeHelperConfig({
        mode: "launch",
        exe: built.execRealpath,
        argv,
        profileName: `fsk335w2r${Date.now().toString(16)}`,
      }),
    });

    try {
      const messages = [];
      const errors = [];
      shim.on("message", (msg) => messages.push(msg));
      shim.on("error", (err) => errors.push(err));

      // 等中间应答（id:1）
      await new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const tick = () => {
          if (messages.some((m) => m.id === 1)) return resolve();
          if (errors.length > 0) return reject(errors[0]);
          if (Date.now() - startedAt > 25000) return reject(new Error("escape probe id:1 timeout"));
          setTimeout(tick, 50);
        };
        tick();
      });
      const checks = JSON.parse(String(messages.find((m) => m.id === 1).outcome).slice(1));

      // 宿主入站核验：worker 的 127.0.0.1 listener 从宿主必须连不入（listen 本身可成功——判据在入站）
      let inbound = "NO-LISTENER";
      if (checks.listen === "LISTENED" && Number.isInteger(checks.listenPort)) {
        inbound = await new Promise((resolve) => {
          const s = net.connect({ host: "127.0.0.1", port: checks.listenPort });
          const timer = setTimeout(() => {
            try {
              s.destroy();
            } catch {}
            resolve("NOT-REACHABLE:TIMEOUT");
          }, 2500);
          s.once("connect", () => {
            clearTimeout(timer);
            try {
              s.destroy();
            } catch {}
            resolve("REACHABLE");
          });
          s.once("error", (e) => {
            clearTimeout(timer);
            resolve("NOT-REACHABLE:" + (e.code ?? "ERR"));
          });
        });
      }

      // 发继续信号取最终应答
      shim.send({ id: 2 });
      await new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const tick = () => {
          if (messages.some((m) => m.id === 2)) return resolve();
          if (Date.now() - startedAt > 15000) return reject(new Error("escape probe id:2 timeout"));
          setTimeout(tick, 50);
        };
        tick();
      });
      const finalChecks = JSON.parse(String(messages.find((m) => m.id === 2).outcome).slice(1));

      // ── 判据（全部按效果，不固定 errno 文案）──
      assert.ok(finalChecks.write.startsWith("DENIED:"), `写未授权位置必须被拒，实际：${finalChecks.write}`);
      assert.equal(existsSync(writeTarget), false, "沙箱内不得写出包根文件");
      assert.ok(finalChecks.read.startsWith("DENIED:"), `读未授权文件必须被拒，实际：${finalChecks.read}`);
      assert.ok(finalChecks.connect.startsWith("NOT-ESTABLISHED:"), `出站连接不得建立（ETIMEDOUT/EACCES/超时皆形态），实际：${finalChecks.connect}`);
      assert.equal(tcpConnections, 0, "沙箱内不得连入父进程 TCP 服务");
      assert.notEqual(inbound, "REACHABLE", `宿主回环入站不得可达（listen 可成功，判据在入站），实际：${inbound}`);
      assert.ok(finalChecks.spawnPipe.startsWith("NOT-ESTABLISHED:"), `spawn(pipe) 不得建成子进程（挂起≤2000ms 墙钟形态允许），实际：${finalChecks.spawnPipe}`);
      assert.ok(finalChecks.spawnIgnore.startsWith("NOT-ESTABLISHED:"), `spawn(ignore) 不得建成子进程，实际：${finalChecks.spawnIgnore}`);
      assert.ok(finalChecks.fork.startsWith("NOT-ESTABLISHED:"), `fork 不得建成子进程，实际：${finalChecks.fork}`);
      assert.equal(existsSync(marker), false, "任何子进程都不得实际建成（marker 不得出现）");
      assert.ok(Number.isInteger(finalChecks.pid) && finalChecks.pid > 0);
      assert.equal(errors.length, 0, `helper/worker 不得产生 error：${errors.map((e) => e.message).join("; ")}`);
    } finally {
      try {
        shim.kill("SIGKILL");
      } catch {}
      tcpServer.close();
      rmSync(writeTarget, { force: true });
      rmSync(readTarget, { force: true });
      rmSync(tmpDir, { recursive: true, force: true });
    }
  },
);

// ─── WS-W3: 合法 FindProxyForURL 经真实 transport 沙箱路径逐字节 ─────────────────

test(
  "WS-W3 (#335 win32): 真实 transport 沙箱路径——合法 FindProxyForURL 行为逐字节不变（PROXY/DIRECT 双格）",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    {
      const fetchFn = createFakeFetch({ default: "never" });
      declarePac(
        fetchFn,
        "function FindProxyForURL(url, host) {" +
          '  if (!isPlainHostName(host) && dnsDomainIs(host, ".tavily.invalid") && shExpMatch(host, "*.tavily.invalid")) {' +
          '    return "PROXY 1.2.7.9:8080; DIRECT";' +
          "  }" +
          '  return "DIRECT";' +
          "}",
      );
      fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
      // 无注入——真实探测（含 ensureAcl）→ win32 沙箱 shim → 真实 helper → 真实 worker（stdio JSON-lines）
      const transport = createEntryTransport(pacEntry("e-win335-legal"), { fetch: fetchFn });
      const res = await transport.fetch(TARGET);
      assert.equal(res.status, 200);
      const route = fetchFn.callsFor(TARGET)[0]?.init?.route;
      assert.equal(route.kind, "proxy");
      assert.equal(route.proxyUrl, "http://1.2.7.9:8080");
      assert.equal(route.viaPac, true);
      assert.equal(route.pacIndex, 0);
    }
    {
      const fetchFn = createFakeFetch({ default: "never" });
      declarePac(fetchFn, 'function FindProxyForURL(url, host) { return "DIRECT"; }');
      fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
      const transport = createEntryTransport(pacEntry("e-win335-direct"), { fetch: fetchFn });
      const res = await transport.fetch(TARGET);
      assert.equal(res.status, 200);
      assert.equal(fetchFn.callsFor(TARGET)[0]?.init?.route?.kind, "direct");
    }
  },
);

// ─── WS-W4: 探测失败 → OSB-004 默认拒绝 ────────────────────────────────────────

test(
  "WS-W4 (#335 win32): 探测失败（helper 缺失）→ PAC_ISOLATION_REQUIRED 零下载零 spawn；放行 direct",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    const cache = new Map();
    const missingHelper = path.join(os.tmpdir(), `fleetseek-335-missing-${process.pid}.exe`);

    // 未放行：PAC_ISOLATION_REQUIRED，零下载零 spawn，探测结论缓存 false
    const fetchDenied = createFakeFetch({ default: "never" });
    const spawnsDenied = [];
    const tDenied = createEntryTransport(pacEntry("e-win335-deny"), {
      fetch: fetchDenied,
      spawnProcess: (cmd, args) => {
        spawnsDenied.push({ cmd, args });
        throw new Error("should not spawn");
      },
      sandbox: { platform: "win32", sandboxExecPath: missingHelper, cache },
    });
    const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
    assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0, "探测失败必须零 PAC 下载");
    assert.equal(spawnsDenied.length, 0, "探测失败必须零 spawn");
    assert.equal(cache.size, 1);
    assert.equal([...cache.values()][0], false);

    // 放行：direct spawn，行为与直 spawn 基线一致
    const fetchAllowed = createFakeFetch({ default: "never" });
    declarePac(fetchAllowed, 'function FindProxyForURL() { return "DIRECT"; }');
    fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawnsAllowed = [];
    const tAllowed = createEntryTransport(pacEntry("e-win335-allow"), {
      fetch: fetchAllowed,
      spawnProcess: (cmd, args, opts) => {
        spawnsAllowed.push({ cmd, args });
        return spawn(cmd, args, opts);
      },
      sandbox: { platform: "win32", sandboxExecPath: missingHelper, cache },
      allowUnsandboxedPac: true,
    });
    const res = await tAllowed.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawnsAllowed.length, 1);
    assert.equal(spawnsAllowed[0].cmd, process.execPath);
  },
);

// ─── WS-W5: 非法 ACL 环境 → 探针 false ─────────────────────────────────────────

test(
  "WS-W5 (#335 win32): 未授予的 runtime 拷贝（空授予面）→ 探针 false；正控＝WS-W1 已授真实面探针 true（文件内顺序依赖）",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    // 隔离面：把 runtime 拷到临时目录（唯一路径，不与任何并行测试文件共享授予状态）；
    // 空 grantTargets → 不授 → 容器读不到该 exe → CreateProcess/首读被拒 → 探针 false。
    // 因果对照：WS-W1（先跑）以真实授予面探针 true——负向结果只能归因 ACL 缺失。
    const tmpRt = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-acl-"));
    try {
      const tmpNode = path.join(tmpRt, "node.exe");
      copyFileSync(process.execPath, tmpNode);
      const built = buildWindowsPacSandboxProfile({
        execPath: tmpNode,
        workerPath: PAC_WORKER_FILE,
        platformHelperExe: HELPER_PATH,
      });
      assert.ok(built);
      assert.equal(
        defaultWindowsProbe({
          sandboxExecPath: HELPER_PATH,
          execRealpath: built.execRealpath,
          workerRealpath: built.workerRealpath,
          grantTargets: { inherit: [], traverse: [] }, // 空授予面：未授 → 探针必须 false
        }),
        false,
        "未授予 runtime 的探针必须 false（→ OSB-004 默认拒绝）",
      );
    } finally {
      rmSync(tmpRt, { recursive: true, force: true });
    }
  },
);