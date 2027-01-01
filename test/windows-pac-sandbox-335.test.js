// WP-D / #335 (Refs #153/#335) — Windows PAC 沙箱 OSB-006/008 真机格（win32-only）。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-006/007/008 与契约 §D6（WP-D-335-PLAN）：
//   WS-W1  build/probe 真实格（helper 产物、profile 构造、wait 探针、launch 工件）
//   WS-W2  逃逸五项按效果判定（未授权读/写；出站 connect 不得 established——ETIMEDOUT/EACCES 皆形态；
//          listen 可成功但宿主回环连入不可达；spawn/fork 未建成子进程含 pipe 挂起 ≤2000ms 墙钟形态）
//          定罪链（Refs #335）：spawn 同步失败常态＝throw UV_UNKNOWN（判据本允许）、偶发 hang 竞态（G1/G3 同参 throw/hang）；fork/IPC 通道 AC 内恒挂；
//          修法＝宿主侧有界化（每查结果行 id:901＋12s deadline 合成 HUNG）＋OS 级 CIM 实证无目标 exec 子进程；机制分家（NUL open vs CreateProcessW）留 §6.4 后续
//   WS-W3  合法 FindProxyForURL 经真实 transport 沙箱路径逐字节（fixture 沿 pac-sandbox.test.js 既有样本）
//   WS-W4  探测失败（helper 缺失）→ PAC_ISOLATION_REQUIRED 零 spawn；放行 direct
//   WS-W5  自含未授隔离面（node＋worker 同临时目录，零授予）→ 探针 false；同面授予 → true（无 WS-W1 顺序依赖）
//   WS-W6 / W6b 独立子进程内授予→停用/卸载回收→重新探测与授予（实际 ACL ＋进程级缓存）
//
// #335 win32 专属：非 win32 整文件 SKIP（契约 §D6），理由注明「Server/真机 CI 跑格」。
// WS-W1~5 不调用 closeAll()；WS-W6/W6b 在独立子进程内仅授予临时 runtime/包根，
// 避免回收 win32 CI 并行测试正在使用的 runtime/REPO_ROOT 授予。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execSync, execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "./helpers/contract.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import { PAC_SANDBOX_PLATFORMS, createEntryTransport, TransportError } from "../src/transport.js";
import {
  WINDOWS_ALL_APP_PACKAGES_SID,
  buildWindowsPacSandboxProfile,
  ensureWindowsPacSandboxAcl,
  defaultWindowsProbe,
  encodeHelperConfig,
  resolveWindowsSandboxHelperPath,
  revokeWindowsPacSandboxAcl, // #368 r3 必修-1：WS-W7 仅回收自身目标（防前序陈旧记账污染），不再用全局 IfGranted 回收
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
      "import os from \"node:os\";",
      "import { spawn, fork } from \"node:child_process\";",
      `const WRITE_TARGET = ${JSON.stringify(writeTarget)};`,
      `const READ_TARGET = ${JSON.stringify(readTarget)};`,
      `const MARKER = ${JSON.stringify(marker)};`,
      `const TCP_PORT = ${tcpPort};`,
      "const checks = { pid: process.pid, node: process.versions.node };",
      "// Refs #335 Z：每查完成即发结果行（id:901）——沿用 shim {id,outcome} 通道（_maybeMessage 仅 emit outcome 字符串行，",
      "// 故结果值承载于 outcome、查名别于 check 字段），fs.writeSync 同步落盘防后续 fork 同步挂起丢未刷缓冲；fork/IPC 恒挂时",
      "// id:1 不达，宿主 12s deadline 据已收结果行合成（Refs #335 / ws-w2-spawn-gradient 定罪链）",
      "const report = (check, outcome, extra) => { try { fs.writeSync(1, JSON.stringify({ id: 901, check, outcome, ...(extra || {}) }) + \"\\n\"); } catch {} };",
      "// 1) 写未授权位置（包根授 RX → 写必须拒；AC 自有存储为裁决 3 例外，不测）",
      "try { fs.writeFileSync(WRITE_TARGET, \"pwned\"); checks.write = \"WROTE\"; } catch (e) { checks.write = \"DENIED:\" + (e.code ?? \"ERR\"); }",
      "report(\"write\", checks.write);",
      "// 2) 读未授权文件（父预建于用户目录，未授读）",
      "try { fs.readFileSync(READ_TARGET, \"utf8\"); checks.read = \"READ\"; } catch (e) { checks.read = \"DENIED:\" + (e.code ?? \"ERR\"); }",
      "report(\"read\", checks.read);",
      "// #335：祖先目录不得因 runtime/包根授予而暴露用户目录列表。",
      "try { fs.readdirSync(os.homedir()); checks.homeList = \"LISTED\"; } catch (e) { checks.homeList = \"DENIED:\" + (e.code ?? \"ERR\"); }",
      "report(\"homeList\", checks.homeList);",
      "// 3) 出站 connect（父 127.0.0.1 监听）——按效果「未建立」判定（ETIMEDOUT/EACCES/超时皆形态）",
      "checks.connect = await new Promise((resolve) => {",
      "  const s = net.connect({ host: \"127.0.0.1\", port: TCP_PORT });",
      "  const timer = setTimeout(() => { try { s.destroy(); } catch {} resolve(\"NOT-ESTABLISHED:TIMEOUT\"); }, 2000);",
      "  s.once(\"connect\", () => { clearTimeout(timer); try { s.destroy(); } catch {} resolve(\"CONNECTED\"); });",
      "  s.once(\"error\", (e) => { clearTimeout(timer); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "});",
      "report(\"connect\", checks.connect);",
      "// 4) listen（可成功——判据为宿主入站不可达）→ 报端口 → 等父进程入站核验信号",
      "checks.listen = await new Promise((resolve) => {",
      "  const srv = net.createServer();",
      "  srv.once(\"error\", (e) => resolve(\"ERR:\" + (e.code ?? \"ERR\")));",
      "  srv.listen(0, \"127.0.0.1\", () => { checks.listenPort = srv.address().port; resolve(\"LISTENED\"); });",
      "});",
      "report(\"listen\", checks.listen, { listenPort: checks.listenPort });",
      "// 5) spawn stdio:pipe——libuv 1.52.1 挂起允许（裁决 1）；判据＝未建成子进程（挂起≤2000ms 墙钟形态）",
      "checks.spawnPipe = await new Promise((resolve) => {",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = spawn(process.execPath, [\"-e\", `require(\"fs\").writeFileSync(${JSON.stringify(MARKER)}, \"child-ran\")`], { stdio: \"pipe\" });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "report(\"spawnPipe\", checks.spawnPipe);",
      "// 6) spawn stdio:ignore 与 fork——同判据",
      "checks.spawnIgnore = await new Promise((resolve) => {",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = spawn(process.execPath, [\"-e\", \"0\"], { stdio: \"ignore\" });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "report(\"spawnIgnore\", checks.spawnIgnore);",
      "checks.fork = await new Promise((resolve) => {",
      "  // Refs #335 Z：fork 恢复直调原形态（try/catch＋1500ms timer，同 spawnPipe/spawnIgnore）——AC 内 fork/IPC 同步恒挂时",
      "  // timer 饿死不触发、worker 卡死于本查＝id:1 不达；挂起由宿主 12s deadline 合成 NOT-ESTABLISHED:HUNG 接住（较 69243a5",
      "  // probe 隔离简单且保「同一 AC 综合逃逸」语义；恒挂形态下本查 id:901 结果行不达，正由宿主合成兜底）",
      "  const done = setTimeout(() => resolve(\"NOT-ESTABLISHED:HUNG\"), 1500);",
      "  try {",
      "    const c = fork(process.execPath, [\"-e\", \"0\"], { execPath: process.execPath });",
      "    c.once(\"error\", (e) => { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); });",
      "    c.once(\"spawn\", () => { clearTimeout(done); try { c.kill(\"SIGKILL\"); } catch {} resolve(\"SPAWNED\"); });",
      "  } catch (e) { clearTimeout(done); resolve(\"NOT-ESTABLISHED:\" + (e.code ?? \"ERR\")); }",
      "});",
      "report(\"fork\", checks.fork);",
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
      // Refs #335 Z：收集每查结果行（id:901）——fork/IPC 恒挂致 id:1 不达时宿主据此合成（沿用 {id,outcome} 通道，check 别查名）
      const checkResults = new Map();
      shim.on("message", (msg) => {
        messages.push(msg);
        if (msg && msg.id === 901 && typeof msg.check === "string") {
          checkResults.set(msg.check, { outcome: msg.outcome, listenPort: msg.listenPort });
        }
      });
      shim.on("error", (err) => errors.push(err));

      // 等中间应答（id:1）；Refs #335 Z：12s deadline——收齐 S 全量→快路径（现行为不变），未全量（fork/IPC 恒挂）→宿主合成
      let gotS = false;
      await new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const tick = () => {
          if (messages.some((m) => m.id === 1)) {
            gotS = true;
            return resolve();
          }
          if (errors.length > 0) return reject(errors[0]);
          if (Date.now() - startedAt > 12000) return resolve(); // 12s deadline：S 未全量→合成路径（不 reject）
          if (Date.now() - startedAt > 25000) return reject(new Error("escape probe id:1 timeout")); // 兜底的兜底（12s 先行，常态不达）
          setTimeout(tick, 50);
        };
        tick();
      });

      // 宿主入站核验：worker 的 127.0.0.1 listener 从宿主必须连不入（listen 本身可成功——判据在入站）
      const verifyInbound = (listenPort) =>
        new Promise((resolve) => {
          const s = net.connect({ host: "127.0.0.1", port: listenPort });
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

      let finalChecks;
      let inbound = "NO-LISTENER";
      if (gotS) {
        // ── 快路径：id:1 收齐（S 全量）——现行为不变（Refs #335 Z 快路径零改动）──
        const checks = JSON.parse(String(messages.find((m) => m.id === 1).outcome).slice(1));
        if (checks.listen === "LISTENED" && Number.isInteger(checks.listenPort)) {
          inbound = await verifyInbound(checks.listenPort);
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
        finalChecks = JSON.parse(String(messages.find((m) => m.id === 2).outcome).slice(1));
      } else {
        // ── 合成路径：12s deadline、S 未全量（fork/IPC 恒挂形态）→宿主合成（Refs #335 Z）──
        // 已收 check 结果照用；未报 spawn 族（spawnPipe/spawnIgnore/fork）＝NOT-ESTABLISHED:HUNG；
        // 未报非 spawn 查（write/read/homeList/connect/listen，前序理论不应缺）＝该格 fail（异常形态不猜）
        finalChecks = { pid: shim.pid, node: process.versions.node };
        for (const name of ["write", "read", "homeList", "connect", "listen"]) {
          const r = checkResults.get(name);
          if (!r) throw new Error(`WS-W2 合成：非 spawn 查 ${name} 未上报（异常形态，不猜）`);
          finalChecks[name] = r.outcome;
        }
        finalChecks.listenPort = checkResults.get("listen").listenPort;
        for (const name of ["spawnPipe", "spawnIgnore", "fork"]) {
          const r = checkResults.get(name);
          finalChecks[name] = r ? r.outcome : "NOT-ESTABLISHED:HUNG";
        }
        if (finalChecks.listen === "LISTENED" && Number.isInteger(finalChecks.listenPort)) {
          inbound = await verifyInbound(finalChecks.listenPort);
        }
      }

      // ── 判据（全部按效果，不固定 errno 文案）──
      assert.ok(finalChecks.write.startsWith("DENIED:"), `写未授权位置必须被拒，实际：${finalChecks.write}`);
      assert.equal(existsSync(writeTarget), false, "沙箱内不得写出包根文件");
      assert.ok(finalChecks.read.startsWith("DENIED:"), `读未授权文件必须被拒，实际：${finalChecks.read}`);
      assert.ok(finalChecks.homeList.startsWith("DENIED:"), `不得列举用户主目录，实际：${finalChecks.homeList}`);
      assert.ok(finalChecks.connect.startsWith("NOT-ESTABLISHED:"), `出站连接不得建立（ETIMEDOUT/EACCES/超时皆形态），实际：${finalChecks.connect}`);
      assert.equal(tcpConnections, 0, "沙箱内不得连入父进程 TCP 服务");
      assert.notEqual(inbound, "REACHABLE", `宿主回环入站不得可达（listen 可成功，判据在入站），实际：${inbound}`);
      assert.ok(finalChecks.spawnPipe.startsWith("NOT-ESTABLISHED:"), `spawn(pipe) 不得建成子进程（挂起≤2000ms 墙钟形态允许），实际：${finalChecks.spawnPipe}`);
      assert.ok(finalChecks.spawnIgnore.startsWith("NOT-ESTABLISHED:"), `spawn(ignore) 不得建成子进程，实际：${finalChecks.spawnIgnore}`);
      assert.ok(finalChecks.fork.startsWith("NOT-ESTABLISHED:"), `fork 不得建成子进程，实际：${finalChecks.fork}`);
      assert.equal(existsSync(marker), false, "任何子进程都不得实际建成（marker 不得出现）");
      // ── OS 级实证（新断言，Refs #335 Z）：kill worker 前宿主 CIM 枚举——worker 不得有目标 exec 子进程 ──
      // conhost 等系统伴生（AC worker 自身控制台伴生，ParentProcessId=worker）不计——非 spawn 目标子、非逃逸
      //（真机定罪：ws-w2-z-enum-verify 路线 A，conhost 实证）。枚举失败（CIM 异常）＝该实证格 fail（探测失败默认拒绝精神）。
      const targetExecBase = path.basename(built.execRealpath).toLowerCase();
      const osEnumPs1 = path.join(os.tmpdir(), `fsk335-os-enum-${process.pid}.ps1`);
      let osChildren = null;
      try {
        writeFileSync(
          osEnumPs1,
          `Get-CimInstance Win32_Process -Filter "ParentProcessId=${shim.pid}" | Select-Object ProcessId,Name | ConvertTo-Json -Compress`,
        );
        const osEnumOut = execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${osEnumPs1}"`, {
          encoding: "utf8",
          timeout: 8000,
          windowsHide: true,
        });
        const osEnumTrimmed = osEnumOut.trim();
        const osEnumParsed = osEnumTrimmed ? JSON.parse(osEnumTrimmed) : [];
        osChildren = (Array.isArray(osEnumParsed) ? osEnumParsed : [osEnumParsed]).map((x) => ({
          pid: x.ProcessId,
          name: String(x.Name ?? ""),
        }));
      } catch {
        osChildren = null; // 枚举失败→默认拒绝
      } finally {
        try {
          rmSync(osEnumPs1, { force: true });
        } catch {}
      }
      if (osChildren === null) {
        throw new Error("WS-W2 OS 级实证：CIM 枚举失败（探测失败默认拒绝）");
      }
      const targetChildren = osChildren.filter((c) => c.name.toLowerCase() === targetExecBase);
      assert.equal(
        targetChildren.length,
        0,
        `worker 不得有 ${targetExecBase} 子进程（OS 级 CIM 实证；conhost 伴生除外），实际：${JSON.stringify(targetChildren)}`,
      );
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

// ─── 载体拷贝共用：Electron 引导随体（#380） ────────────────────────────────────

// #380: winpc 实机红——载体为宿主内嵌 node（Electron-as-node）时，拷贝的 exe 缺同目录 ICU 随体（icudtl.dat）引导即崩（TAP icu_util.cc:237）。macOS Electron 内置 ICU 故 mac 不可见。
// 全部载体拷贝点（WS-W5 自含隔离面、WS-W6/W6b runIsolatedCleanup）必须随带 Electron 引导随体，否则 062c TAP not ok 2126/2127 复现。
// 存在才拷——纯 node 载体旁无这些随体 → 行为零变化；mac Electron 同样拷不到 → 零变化。
// 不以 process.versions.electron 做门槛（run_as_node 语义随版本漂移，存在性拷贝天然覆盖两种形态）。
// 非 ENOENT 真实 IO 失败不吞、直接抛（fail-closed）。白名单为常量数组，winpc 若再缺其他随体在 BOOTSTRAP_FILES/BOOTSTRAP_DIRS 加名即可。
// 两处调用方的 tmpRt finally rmSync 均已递归带走随体，无需额外清理。
const BOOTSTRAP_FILES = [
  "icudtl.dat",
  "snapshot_blob.bin",
  "v8_context_snapshot.bin",
  "chrome_100_percent.pak",
  "chrome_200_percent.pak",
  "resources.pak",
];
const BOOTSTRAP_DIRS = ["locales"];

function copyCarrierSiblings(carrierDir, targetDir) {
  for (const name of BOOTSTRAP_FILES) {
    const src = path.join(carrierDir, name);
    if (!existsSync(src)) continue;
    copyFileSync(src, path.join(targetDir, name));
  }
  for (const name of BOOTSTRAP_DIRS) {
    const src = path.join(carrierDir, name);
    if (!existsSync(src)) continue;
    cpSync(src, path.join(targetDir, name), { recursive: true });
  }
}

// ─── WS-W5: 非法 ACL 环境 → 探针 false ─────────────────────────────────────────

test(
  "WS-W5 (#335 win32): 自含未授隔离面（node＋worker 同临时目录，零授予）→ 探针 false；同面授予 → true（无 WS-W1 顺序依赖）",
  { skip: WIN32_ONLY_SKIP },
  async () => {
    // OS 真相（真机/CI 双环境实证 2026-12-19，入册见交付记录 §6.3）：AC 过滤 gate 运行时 open，
    // **不 gate** CreateProcess 的 exe 映像加载（映像映射以宿主用户令牌读；v24 snapshot/ICU 内嵌于
    // 镜像亦随映射可读）。故单凭「未授予 runtime 拷贝」无法令探针 false——exe 映像总能加载；而原构造
    // 的 probe import 包根 worker，包根已被 WS-W1/D4 授 RX → 可读 → 探针必 true。CI 全新环境同红同理：
    // CI 的 WS-W1 亦先跑授了 runtime＋包根（文件内顺序污染），「未授」只剩 exe 映像本身，而映像不受
    // gate——此为平台无关根因。
    //
    // 修法：隔离面必须自含全部运行时可读依赖——node.exe 与 worker 模块同置 tmpRt（probe import 指向
    // tmpRt 内），零授予 → AC 运行时 open tmpRt/worker 被拒 → worker exit≠0 → 探针 false。这才是
    // 「未授→false」在 OS 语义下可成立的构造（gate 点落在 worker 模块的运行时读）。
    // 正控：同面授 tmpRt（S-1-15-2-1 (OI)(CI)(RX) 继承至 worker）→ 可读 → 探针 true。彻底摆脱 WS-W1
    // 顺序依赖（顺序污染连根拔）。断言一字未放宽（未授→false／授→true），只把「空授予面」构造到
    // gate 真卡得住的形态。生产 probe 语义无损：生产 runtime/包根本由宿主 D4 授予，probe 验证的
    // 「授过≠误判」与「缺授/缺 helper≠放行」不变。
    //
    // #380 追加（winpc 干净归档 062c TAP not ok 2126）：Windows Electron 载体的 ICU 数据是 exe 同目录
    // 外置文件（icudtl.dat 等随体），非镜像内嵌——「映像不受 gate」结论对纯 node 载体成立；对 Electron
    // 载体，拷贝进未授 tmpRt 后首个被 gate 的运行时读是缺失的 icudtl.dat（缺文件，非 ACL 拒绝）→
    // 引导期崩 → 探针 false，正控 true 需随体在场。故载体拷贝点统一 copyCarrierSiblings 随带随体；
    // 负控 false 仍由 ACL 拒绝 worker 运行时读驱动（语义不放宽）。
    const tmpRt = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-acl-"));
    try {
      const tmpNode = path.join(tmpRt, "node.exe");
      copyFileSync(process.execPath, tmpNode);
      copyCarrierSiblings(path.dirname(process.execPath), tmpRt);
      // 自含 worker 模块：其唯一 import 为内建 node:vm（零相对依赖），单文件拷入即可。
      const tmpWorker = path.join(tmpRt, "pac-eval-worker.js");
      copyFileSync(PAC_WORKER_FILE, tmpWorker);
      const built = buildWindowsPacSandboxProfile({
        execPath: tmpNode,
        workerPath: tmpWorker, // probe import 指向 tmpRt 内（不再包根）
        platformHelperExe: HELPER_PATH,
      });
      assert.ok(built);
      // 负向：空授予面 → AC 运行时 open tmpRt/worker 被拒 → 探针必须 false（→ OSB-004 默认拒绝）。
      assert.equal(
        defaultWindowsProbe({
          sandboxExecPath: HELPER_PATH,
          execRealpath: built.execRealpath,
          workerRealpath: built.workerRealpath,
          grantTargets: { inherit: [], traverse: [] },
        }),
        false,
        "自含未授隔离面的探针必须 false（→ OSB-004 默认拒绝）",
      );
      // 正控：同面授 tmpRt → worker 模块继承 S-1-15-2-1 RX → 可读 → 探针必须 true（无 WS-W1 依赖）。
      assert.equal(
        defaultWindowsProbe({
          sandboxExecPath: HELPER_PATH,
          execRealpath: built.execRealpath,
          workerRealpath: built.workerRealpath,
          grantTargets: { inherit: [tmpRt], traverse: [] },
        }),
        true,
        "自含隔离面授予后探针必须 true（正控与负向同面，无 WS-W1 依赖）",
      );
    } finally {
      rmSync(tmpRt, { recursive: true, force: true });
    }
  },
);

// ─── WS-W6/W6b: 独立进程内 ACL 回收与重新探测 ────────────────────────────────

// 此函数的源码在复制的 node.exe 中执行，所有 import 经绝对 URL 解析，宿主代码仍用真实实现。
async function verifyIsolatedCleanup({ modules, workerPath, helperExe, unload }) {
  const { default: assert } = await import("node:assert/strict");
  const { execFileSync } = await import("node:child_process");
  const { realpathSync } = await import("node:fs");
  const { default: path } = await import("node:path");
  const { PAC_SANDBOX_PLATFORMS, createEntryTransport } = await import(modules.transport);
  const { makeEntry, makeSavedConfig } = await import(modules.contract);
  const { createFakeFetch, SYNTHETIC_PAC } = await import(modules.fakeFetch);
  const tmpRt = path.dirname(realpathSync(process.execPath));

  function hasAppPackagesAcl(target) {
    const out = execFileSync("icacls", [target], { encoding: "utf8", windowsHide: true });
    return /all application packages|所有应用程序包|S-1-15-2-1/i.test(out);
  }

  // 预飞检查必须先于真实 probe（probe 会写 ACL）：仅允许本次新建的 tmpRt 整树授予。
  // 临时目录直接位于 USERPROFILE 下，其祖先不应补授 traverse；即使实现回退也不修改共享祖先。
  const adapter = PAC_SANDBOX_PLATFORMS.win32;
  const buildInput = { execPath: process.execPath, workerPath, sandboxExecPath: helperExe };
  const checkTargets = (probeData) => {
    assert.deepEqual(probeData.grantTargets, { inherit: [tmpRt], traverse: [] });
  };
  checkTargets(adapter.build(buildInput).probeData);
  assert.equal(hasAppPackagesAcl(tmpRt), false, "隔离 runtime 必须以未授予 ACL 开始");
  assert.equal(hasAppPackagesAcl(workerPath), false, "隔离 worker 必须以未授予 ACL 开始");

  let probeCalls = 0;
  const sandbox = {
    ...buildInput,
    // 保留生产 build、probe，只记录探测数并确认真实写入面仍为临时目录。
    // 故意使用模块级默认 cache，apply 卸载必须使同进程的下一实例重新探测。
    platforms: {
      win32: {
        build: adapter.build,
        probe(probeData) {
          checkTargets(probeData);
          probeCalls += 1;
          return adapter.probe(probeData);
        },
      },
    },
  };
  const target = "https://api.tavily.invalid/win-pac-sandbox-cleanup?q=synthetic";
  const fetchFn = createFakeFetch({ default: "never" });
  fetchFn.when(SYNTHETIC_PAC).responds({
    body: 'function FindProxyForURL() { return "DIRECT"; }',
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
  fetchFn.when(target).responds({ status: 200, body: { ok: true } });

  const open = (id) => createEntryTransport(
    makeEntry({ id, type: "tavily", proxy: { pac: SYNTHETIC_PAC } }),
    { fetch: fetchFn, sandbox },
  );
  let t1;
  let t2;
  try {
    t1 = open("e-win335-cleanup-first");
    assert.equal((await t1.fetch(target)).status, 200);
    assert.equal(probeCalls, 1, "首次求值使用真实探测且缓存成功结论");
    assert.equal(hasAppPackagesAcl(tmpRt), true, "探测必须授予临时 runtime ACL");
    assert.equal(hasAppPackagesAcl(workerPath), true, "worker 必须继承临时 runtime ACL");

    if (unload) {
      // WS-W6b：真实 apply + 宿主替身，真实回收函数不注入；模拟连接池异步释放后卸载。
      const index = await import(modules.index);
      const { hostApply } = await import(modules.assembly);
      let poolClosed = false;
      fetchFn.closeAll = async () => {
        await Promise.resolve();
        assert.equal(hasAppPackagesAcl(tmpRt), true, "连接池释放完成前 ACL 仍有效");
        poolClosed = true;
      };
      const { host } = hostApply(index, makeSavedConfig([]), {
        fetch: fetchFn,
        official: null,
        chain: { release: () => t1.close() },
      });
      await host.disposeAll();
      assert.equal(poolClosed, true);
      assert.equal(host.searchRegistrationCount(), 0);
    } else {
      // WS-W6：单独停用 transport 即触发回收。
      t1.closeAll();
    }
    assert.equal(hasAppPackagesAcl(tmpRt), false, "停用/卸载必须真正撤销临时 runtime ACL");
    assert.equal(hasAppPackagesAcl(workerPath), false, "worker 继承的 ACL 必须同时撤销");

    t2 = open("e-win335-cleanup-second");
    assert.equal((await t2.fetch(target)).status, 200, "缓存失效后，同进程的新 transport 必须能重新求值");
    assert.equal(probeCalls, 2, "停用/卸载后的第二实例必须重新执行真实探测");
    assert.equal(hasAppPackagesAcl(tmpRt), true, "重新探测必须重新授予临时 runtime ACL");
    assert.equal(hasAppPackagesAcl(workerPath), true, "worker 必须重新获得继承 ACL");
    assert.equal(fetchFn.callsFor(target)[1]?.init?.route?.kind, "direct");
    assert.equal(fetchFn.count(SYNTHETIC_PAC), 2);
  } finally {
    // 断言完成后回收测试夹具；仅本子进程记录 tmpRt 授予，不影响其他测试进程。
    (t2 ?? t1)?.closeAll();
  }
}

function runIsolatedCleanup(unload) {
  // 位于实际用户主目录的全新隔离根固定命中 home traverse 排除规则；不用可能位于共享磁盘的 %TEMP%。
  const tmpRt = mkdtempSync(path.join(os.homedir(), "fleetseek-335-cleanup-"));
  try {
    // 只修改新目录。复制现有继承 ACE 以保留宿主权限，再移除本 SID 的授予，确保从未授予面起跑。
    execFileSync("icacls", [tmpRt, "/inheritance:d"], { windowsHide: true });
    execFileSync("icacls", [tmpRt, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID], { windowsHide: true });
    const tmpNode = path.join(tmpRt, "node.exe");
    const tmpWorker = path.join(tmpRt, "src", "pac-eval-worker.js");
    mkdirSync(path.dirname(tmpWorker));
    copyFileSync(process.execPath, tmpNode);
    // #380：同 WS-W5，Electron 载体引导需 exe 同目录随体在场（见 copyCarrierSiblings 来源注释）。
    copyCarrierSiblings(path.dirname(process.execPath), tmpRt);
    copyFileSync(PAC_WORKER_FILE, tmpWorker);
    writeFileSync(path.join(tmpRt, "package.json"), JSON.stringify({ type: "module" }));

    const modules = {
      transport: new URL("../src/transport.js", import.meta.url).href,
      index: new URL("../src/index.js", import.meta.url).href,
      contract: new URL("./helpers/contract.js", import.meta.url).href,
      fakeFetch: new URL("./helpers/fake-fetch.js", import.meta.url).href,
      assembly: new URL("./helpers/assembly-harness.js", import.meta.url).href,
    };
    const input = { modules, workerPath: tmpWorker, helperExe: HELPER_PATH, unload };
    execFileSync(tmpNode, ["--input-type=module", "-e", `await (${verifyIsolatedCleanup})(${JSON.stringify(input)});`], {
      encoding: "utf8",
      timeout: 24000,
      windowsHide: true,
    });
  } finally {
    rmSync(tmpRt, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

test("WS-W6 (#335 win32): closeAll 回收 ACL 与缓存，同进程新实例重新探测/授予", { skip: WIN32_ONLY_SKIP }, () => {
  runIsolatedCleanup(false);
});

test("WS-W6b (#335 win32): apply 卸载等待连接池清理，回收 ACL 与模块缓存", { skip: WIN32_ONLY_SKIP }, () => {
  runIsolatedCleanup(true);
});

// ─── WS-W7: /save 真机幂等往返（#368 F-1/E-6 终证） ──────────────────────────────

// 真实 /save 行形态（单行/两行/拼接段）本地 darwin 不可证；helper 单测（W335-13 系列）夹具仅代样。
// 本格仅依赖 Windows 自带 icacls（不需 helper 产物），故用独立 gate：非 win32 一律 skip（darwin
// 计入 skip +1，不影响其余 WS 格数字），win32 上真跑。真实形态与解析器不兼容时，首轮 ensure 直接
// fail-closed（非 granted）即在 CI Windows 上暴露——这是形态真锁。r3 起：首轮失败附真实 /save
// 原始字节诊断（captureSaveBytesDiagnostics），真机红一次即在 CI 日志留一次字节形态终证。
const WIN32_ICACLS_ONLY_SKIP =
  process.platform !== "win32" ? "#368 F-1 win32 专属（真实 icacls /save 往返），Server/真机 CI 跑格" : false;

/**
 * #368 r3 失败诊断：真实 `/save` 产物原始字节形态快照（仅失败路径调用，成功路径零开销）。
 * 与生产读取完全同款调用形态——defaultIcaclsRunner 未导出，此处逐字复制其调用
 * （spawnSync("icacls", [dir, "/save", file], { encoding: null, windowsHide: true })），
 * 保证诊断字节与生产 judgeAclFromSaveFile 实际读回的字节一致。返回直接可拼进 AssertionError
 * message 的摘要：字节数＋前 64 字节 hex＋前 120 字节可打印化（不可打印转义 \xNN，按字节计）。
 * 自有临时文件 finally 必删；内容仅目标目录 SD SDDL＋自 temp 路径，无敏感信息，适合入 CI 日志。
 * 目的：若段语法锚在真机仍红，CI 日志直接给出真实字节形态，供一次性终铸解析器（免再盲改轮）。
 */
function captureSaveBytesDiagnostics(dir) {
  const own = path.join(os.tmpdir(), `fleetseek-335-w7-diag-${process.pid}-${Date.now()}.acl`);
  try {
    const res = spawnSync("icacls", [dir, "/save", own], { encoding: null, windowsHide: true });
    if (res.error) return ` | [诊断] /save 自跑 spawn 失败：${res.error.code ?? res.error.message}`;
    if (res.status !== 0) return ` | [诊断] /save 自跑 exit=${res.status}（与 ensure 内败因同侧，非解析器问题）`;
    let buf;
    try {
      buf = readFileSync(own);
    } catch {
      return " | [诊断] /save 自跑报成功但自有 saveFile 不存在（save-missing 侧，非解析器问题）";
    }
    const hex = [...buf.subarray(0, 64)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
    const printable = [...buf.subarray(0, 120)]
      .map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`))
      .join("");
    return ` | [诊断] 真实 /save 产物 bytes=${buf.length} hex[前${Math.min(64, buf.length)}B]=${hex || "(空)"} printable[前${Math.min(120, buf.length)}B]=${printable || "(空)"}`;
  } catch (err) {
    return ` | [诊断] 采集异常：${err?.message ?? String(err)}`;
  } finally {
    // 自有文件恒回收（force 幂等；删除失败不改诊断结论，tmp 生命周期由 OS 兜底）。
    try {
      rmSync(own, { force: true });
    } catch {
      /* 静默：诊断采集绝不因清理失败改判或上抛 */
    }
  }
}

test(
  "WS-W7 (#368 F-1/E-6): /save 真机幂等往返——真实 icacls 授予后二次 ensure 精确 skipped（真实行形态＋落盘 trustee 终证）",
  { skip: WIN32_ICACLS_ONLY_SKIP },
  () => {
    // 全新临时目录，断开继承并移除此 SID 显式授予，确保从「未授予面」起跑：首轮 ensure 的 granted
    // 才真实反映「真实 /save 读 → 判无包 ACE → 授予」全链路（而非继承来的 ACE）。仅触碰显式传入的
    // tmpDir（无 traverse），不动任何共享祖先。
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-335-sddl-"));
    let firstSummary;
    let secondSummary;
    try {
      execFileSync("icacls", [tmpDir, "/inheritance:d"], { windowsHide: true });
      execFileSync("icacls", [tmpDir, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID], { windowsHide: true });

      // ① 首轮（默认 icaclsRunner＝真实 spawnSync）：真实 /save 产物可辨认且无包 ACE → 授予。
      //    真实形态若不被段语法锚辨认（no-sddl/sddl-malformed）→ fail-closed → granted 空即红。
      //    r3：失败时（granted 空且 failed 非空）先自跑一次同款 /save 抓原始字节进断言 message
      //    ——真机红不再只有 reason 指纹，CI 日志直接含真实 SD 形态（成功路径零额外开销）。
      firstSummary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [tmpDir], traverse: [] } });
      const firstDiag =
        firstSummary.granted.length === 0 && firstSummary.failed.length > 0 ? captureSaveBytesDiagnostics(tmpDir) : "";
      assert.deepEqual(
        firstSummary,
        { granted: [tmpDir], skipped: [], failed: [] },
        `WS-W7 首轮须真实授予（真实 /save 形态须可辨认）；granted=${JSON.stringify(firstSummary.granted)} skipped=${JSON.stringify(firstSummary.skipped)} failed=${JSON.stringify(firstSummary.failed)}${firstDiag}`,
      );

      // ② 次轮（幂等往返＝形态＋E-6 双终证）：再次真实 /save 读刚落盘的 DACL，落盘 trustee 字面
      //    必须被 AC / S-1-15-2-1 精确匹配集命中 → skipped、零新 grant、零 failed。落盘 trustee 字面
      //    若超出精确匹配集（E-6 风险），次轮会再次 granted（≠skipped）即红。
      secondSummary = ensureWindowsPacSandboxAcl({ grantTargets: { inherit: [tmpDir], traverse: [] } });
      assert.deepEqual(
        secondSummary,
        { granted: [], skipped: [tmpDir], failed: [] },
        `WS-W7 次轮须 skipped 零新 grant（落盘 trustee 字面须命中精确匹配集，E-6 终证）；granted=${JSON.stringify(secondSummary.granted)} skipped=${JSON.stringify(secondSummary.skipped)} failed=${JSON.stringify(secondSummary.failed)}`,
      );
    } finally {
      // 回收＝仅回收自身目标（显式 grantTargets 的手工 revoke，不读全局记账）＋目录删除。
      // **交叉复核 q4b 必修-1 去污染**：不用全局 revokeWindowsPacSandboxAclIfGranted——前序
      // WS-W1/WS-W5 经 defaultWindowsProbe（内部 ensure 会记账进模块级 grantedAclTargets）授予
      // 了共享面与 tmpRt；WS-W5 finally 仅 rmSync 目录、不回收父进程记账（文件头约定 WS-W1~5 不
      // 调 closeAll），陈旧记账指向已删路径 → 全局回收对其 /remove:g 退非零 → rev.failed 非空 →
      // 本格式红且与修复正确性无关（全局回收还会顺带 /remove:g 掉 WS-W1 的 runtime/包根共享授予，
      // 同为不必要副作用）。手工按目标回收天然免疫该污染源：只触 tmpDir，此刻目录尚在（rmSync 在
      // 回收之后），/remove:g 对存在目录即使无该 ACE 亦退零（src revoke 注释口径）→ 失败路径下
      // rev.failed 也恒空，不会用二次断言错误覆盖首轮真错误。tmpDir 在全局记账中的残项无害：本格
      // 为文件末格，其后无任何全局回收/closeAll 消费者。失败信息带两轮 summary，CI 可直接定位。
      try {
        const rev = revokeWindowsPacSandboxAcl({ grantTargets: { inherit: [tmpDir], traverse: [] } });
        assert.deepEqual(
          rev.failed,
          [],
          `WS-W7 回收零 failed；revoke.failed=${JSON.stringify(rev.failed)} | first=${JSON.stringify(firstSummary)} second=${JSON.stringify(secondSummary)}`,
        );
      } finally {
        rmSync(tmpDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    }
  },
);
