// WP-D0 (#357) Windows AppContainer 探针编排器（在 GitHub Actions windows-latest 上由目标 Node 24.22.3 运行）。
//
// 步骤：校验官方 Node 24.22.3 / Electron 44.11.5 的 zip sha256 → 复制 pkg → 给 runtime 目录与 pkg 目录
// 临时授 `ALL APPLICATION PACKAGES` (S-1-15-2-1) RX → 建临时 denied 目录（剥继承、不给 AppContainer）→
// 起 host TCP loopback listener 与 named pipe server → 用 launcher.exe 直接 CreateProcess 进 AppContainer
// 跑 probe.mjs → 关闭 job 句柄的 KILL_ON_JOB_CLOSE 探针 → 无 Job 的正向对照 → 还原 ACL、清理临时对象。
//
// 用法：
//   node scripts/spike/windows-wp-d0/run.mjs --runtime node --out scripts/spike/windows-wp-d0/results/node-windows-latest.json
//   node scripts/spike/windows-wp-d0/run.mjs --runtime electron --out .../electron-windows-latest.json

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..", "..");

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) {
    args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
  }
}
const winRoot = process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows";
const WIN_WHOAMI = path.join(winRoot, "System32", "whoami.exe");
const WIN_ICACLS = path.join(winRoot, "System32", "icacls.exe");
const WIN_POWERSHELL = path.join(winRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

const runtimeKind = args.runtime;
if (runtimeKind !== "node" && runtimeKind !== "electron") {
  console.error("usage: node run.mjs --runtime node|electron --out FILE [--root C:\\wp-d0]");
  process.exit(2);
}
const root = args.root && args.root !== true ? args.root : "C:\\wp-d0";
const outPath = args.out && args.out !== true ? path.resolve(args.out) : path.join(scriptDir, "results", `${runtimeKind}-windows-latest.json`);

const RUNTIME_URLS = {
  node: "https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip",
  electron: "https://github.com/electron/electron/releases/download/v44.11.5/electron-v44.11.5-win32-x64.zip",
};
const RUNTIME_ARCHIVE = {
  node: "node-v24.22.3-win-x64.zip",
  electron: "electron-v44.11.5-win32-x64.zip",
};
const RUNTIME_EXE = {
  node: path.join(root, "runtime", "node", "node-v24.22.3-win-x64", "node.exe"),
  electron: path.join(root, "runtime", "electron", "electron.exe"),
};
const RUNTIME_DIR = {
  node: path.join(root, "runtime", "node", "node-v24.22.3-win-x64"),
  electron: path.join(root, "runtime", "electron"),
};

const pkgDir = path.join(root, "pkg");
const logsDir = path.join(root, "logs");
const launcherExe = path.join(root, "bin", "wp-d0-launcher.exe");
const downloadsDir = path.join(root, "downloads");
const runtimeDir = RUNTIME_DIR[runtimeKind];
const runtimeExe = RUNTIME_EXE[runtimeKind];
const archivePath = path.join(downloadsDir, RUNTIME_ARCHIVE[runtimeKind]);
const shaFile = path.join(downloadsDir, runtimeKind === "node" ? "SHASUMS256-node.txt" : "SHASUMS256-electron.txt");

fs.mkdirSync(logsDir, { recursive: true });
fs.mkdirSync(path.dirname(outPath), { recursive: true });

function log(...a) { console.log(`[wp-d0 ${runtimeKind}]`, ...a); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function nowIso() { return new Date().toISOString(); }
function sha256File(p) {
  const h = crypto.createHash("sha256");
  h.update(fs.readFileSync(p));
  return h.digest("hex");
}
function runCmd(exe, a, timeoutMs = 120000) {
  const r = spawnSync(exe, a, { encoding: "utf8", windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  return {
    exe, args: a, exitCode: r.status, signal: r.signal ?? null,
    stdout: r.stdout ?? "", stderr: r.stderr ?? "",
    error: r.error ? String(r.error.message) : null,
  };
}
function clip(s, n = 1500) { return s.length > n ? s.slice(0, n) + `\n…(${s.length} chars)` : s; }

// 正名：S-1-15-2-1 = ALL APPLICATION PACKAGES；S-1-15-2-2 = ALL RESTRICTED APPLICATION PACKAGES
// （2026-12-18 #357 实测：按草案原文的 S-1-15-2-2 授权，icacls 落成 RESTRICTED 组，普通 AppContainer 读不到）
function aclHasAllAppPackages(s) { return /ALL APPLICATION PACKAGES|S-1-15-2-1(?!\d)/i.test(s); }
function aclHasRestrictedAppPackages(s) { return /ALL RESTRICTED APPLICATION PACKAGES|S-1-15-2-2(?!\d)/i.test(s); }
function snapshotAcl(label, target, recursive = false) {
  const top = runCmd(WIN_ICACLS, [target]);
  let rec = null;
  if (recursive) rec = runCmd(WIN_ICACLS, [target, "/T", "/C"]);
  fs.writeFileSync(path.join(logsDir, `acl-${runtimeKind}-${label}.txt`),
    `# top-level icacls ${target}\nexit=${top.exitCode}\n${top.stdout}\n${top.stderr}\n` +
    (rec ? `\n# recursive icacls /T /C\nexit=${rec.exitCode}\n${rec.stdout}\n${rec.stderr}\n` : ""));
  const hasApp = aclHasAllAppPackages(top.stdout);
  const hasRestricted = aclHasRestrictedAppPackages(top.stdout);
  log(`acl[${label}] exit=${top.exitCode} hasAllAppPackages=${hasApp} hasRestrictedAppPackages=${hasRestricted} stdout=${JSON.stringify(clip(top.stdout.trim(), 900))}`);
  if (top.stderr.trim()) log(`acl[${label}] stderr=${JSON.stringify(clip(top.stderr.trim(), 400))}`);
  return {
    target, exitCode: top.exitCode, hasAllAppPackages: hasApp, hasRestrictedAppPackages: hasRestricted,
    topLevel: top.stdout.trim(),
    recursiveHasAllAppPackages: rec ? aclHasAllAppPackages(rec.stdout) : null,
    recursiveTextLines: rec ? rec.stdout.split(/\r?\n/).length : null,
  };
}

function makeProfileName(kind) {
  const rnd = crypto.randomBytes(4).toString("hex");
  return `wpd0${runtimeKind}${kind}${rnd}`; // short, lowercase alnum; unique per launch
}

function buildEnv(nodeExe) {
  const sysRoot = process.env.SystemRoot || process.env.SYSTEMROOT || "C:\\Windows";
  const exeDir = path.dirname(nodeExe);
  const pairs = [
    ["SystemRoot", sysRoot],
    ["windir", sysRoot],
    ["SystemDrive", process.env.SystemDrive || "C:"],
    ["PATH", `${exeDir};${sysRoot}\\System32;${sysRoot}`],
    ["TEMP", process.env.TEMP || `${sysRoot}\\Temp`],
    ["TMP", process.env.TMP || process.env.TEMP || `${sysRoot}\\Temp`],
    ["USERPROFILE", process.env.USERPROFILE || os.homedir()],
    ["LOCALAPPDATA", process.env.LOCALAPPDATA || ""],
    ["APPDATA", process.env.APPDATA || ""],
    ["HOMEDRIVE", process.env.HOMEDRIVE || "C:"],
    ["HOMEPATH", process.env.HOMEPATH || "\\Users\\runneradmin"],
    ["USERNAME", process.env.USERNAME || ""],
    ["COMPUTERNAME", process.env.COMPUTERNAME || ""],
    ["OS", process.env.OS || "Windows_NT"],
    ["PROCESSOR_ARCHITECTURE", process.env.PROCESSOR_ARCHITECTURE || "AMD64"],
    ["NUMBER_OF_PROCESSORS", process.env.NUMBER_OF_PROCESSORS || String(os.cpus().length)],
    ["ELECTRON_RUN_AS_NODE", "1"],
  ];
  return pairs.map(([k, v]) => `${k}=${v}`);
}

async function spawnLauncher(launchLabel, cfgName, launch) {
  // launch: {name, exe, args, env, stdinText, timeoutMs, closeJobAfterReady, noJob}
  const stdinPath = path.join(logsDir, `${runtimeKind}-${launchLabel}.stdin.json`);
  const stdoutPath = path.join(logsDir, `${runtimeKind}-${launchLabel}.stdout.txt`);
  const stderrPath = path.join(logsDir, `${runtimeKind}-${launchLabel}.stderr.txt`);
  const metaPath = path.join(logsDir, `${runtimeKind}-${launchLabel}.meta.json`);
  fs.writeFileSync(stdinPath, launch.stdinText);
  const a = [
    "--name", launch.name,
    "--exe", launch.exe,
    "--cwd", pkgDir,
    "--stdin", stdinPath,
    "--stdout", stdoutPath,
    "--stderr", stderrPath,
    "--meta", metaPath,
    "--timeout-ms", String(launch.timeoutMs ?? 30000),
  ];
  for (const e of launch.env) a.push("--env", e);
  for (const x of launch.args ?? []) a.push("--arg", x);
  if (launch.closeJobAfterReady) a.push("--close-job-after-ready");
  if (launch.noJob) a.push("--no-job");
  const t = Date.now();
  const result = await new Promise((resolve) => {
    const cp = spawn(launcherExe, a, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let so = "", se = "";
    cp.stdout.on("data", (d) => { so += d.toString(); });
    cp.stderr.on("data", (d) => { se += d.toString(); });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { cp.kill(); } catch { /* ignore */ }
    }, (launch.timeoutMs ?? 30000) + 20000);
    cp.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout: so, stderr: se, timedOut, elapsedMs: Date.now() - t });
    });
    cp.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, signal: null, stdout: so, stderr: se + String(e), timedOut, elapsedMs: Date.now() - t, spawnError: String(e) });
    });
  });
  fs.writeFileSync(path.join(logsDir, `${runtimeKind}-${launchLabel}.launcher-stdout.txt`), result.stdout);
  fs.writeFileSync(path.join(logsDir, `${runtimeKind}-${launchLabel}.launcher-stderr.txt`), result.stderr);

  let meta = null, metaParseError = null;
  try { meta = JSON.parse(fs.readFileSync(metaPath, "utf8")); } catch (e) { metaParseError = String(e); }
  let stdoutText = "";
  try { stdoutText = fs.readFileSync(stdoutPath, "utf8"); } catch (e) { /* missing if launcher failed */ }
  let stderrText = "";
  try { stderrText = fs.readFileSync(stderrPath, "utf8"); } catch (e) { /* missing */ }

  let probe = null, probeParseError = null;
  for (const line of stdoutText.split(/\r?\n/)) {
    if (line.startsWith("WP_D0_RESULT ")) {
      try { probe = JSON.parse(line.slice("WP_D0_RESULT ".length)); }
      catch (e) { probeParseError = String(e); }
    }
  }
  return {
    launcher: { exitCode: result.code, signal: result.signal, elapsedMs: result.elapsedMs, stdout: clip(result.stdout, 500), stderr: clip(result.stderr, 1500), spawnTimedOut: result.timedOut, spawnError: result.spawnError ?? null },
    meta, metaParseError, probe, probeParseError,
    probeStdoutText: stdoutText, probeStderrText: stderrText,
    paths: { stdinPath, stdoutPath, stderrPath, metaPath },
  };
}

function tcpConnectHost(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const t = Date.now();
    const sock = net.connect({ host, port });
    let settled = false, timer;
    const done = (r) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      resolve({ ...r, elapsedMs: Date.now() - t });
    };
    timer = setTimeout(() => done({ outcome: "timeout" }), timeoutMs);
    sock.on("error", (e) => done({ outcome: "error", code: e.code ?? null, message: e.message }));
    sock.once("connect", () => done({ outcome: "connected" }));
  });
}

function listenTcp() {
  return new Promise((resolve, reject) => {
    const state = { accepted: 0 };
    const server = net.createServer((s) => { state.accepted++; s.on("error", () => {}); s.on("data", () => {}); s.end("wp-d0-host-listener\n"); });
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      const addr = server.address();
      resolve({ server, port: addr.port, state });
    });
  });
}

function listenPipe(pipePath) {
  return new Promise((resolve, reject) => {
    const state = { accepted: 0 };
    const server = net.createServer((s) => { state.accepted++; s.on("error", () => {}); s.end("wp-d0-host-pipe\n"); });
    server.once("error", reject);
    server.listen(pipePath, () => resolve({ server, state }));
  });
}

function closeServer(server) {
  return new Promise((resolve) => { try { server.close(() => resolve()); } catch { resolve(); } });
}

async function main() {
  const generatedAt = nowIso();
  const result = {
    schema: "wp-d0-windows-357/v1",
    generatedAt,
    runtimeKind,
    nodeOrchestrator: { version: process.version, execPath: process.execPath, platform: process.platform, arch: process.arch },
    github: {
      runId: process.env.GITHUB_RUN_ID ?? null,
      runAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
      serverUrl: process.env.GITHUB_SERVER_URL ?? null,
      repository: process.env.GITHUB_REPOSITORY ?? null,
      sha: process.env.GITHUB_SHA ?? null,
      ref: process.env.GITHUB_REF ?? null,
      workflow: process.env.GITHUB_WORKFLOW ?? null,
      job: process.env.GITHUB_JOB ?? null,
      runnerOs: process.env.RUNNER_OS ?? null,
      runnerArch: process.env.RUNNER_ARCH ?? null,
      runnerName: process.env.RUNNER_NAME ?? null,
      runnerTemp: process.env.RUNNER_TEMP ?? null,
      imageOs: process.env.ImageOS ?? null,
      imageVersion: process.env.ImageVersion ?? null,
    },
    environment: {},
    runtime: {},
    acl: {},
    host: {},
    launches: {},
    derived: {},
  };
  const meta = runCmd(WIN_POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command",
    "$o=Get-CimInstance Win32_OperatingSystem; [pscustomobject]@{caption=$o.Caption;version=$o.Version;build=$o.BuildNumber;arch=$o.OSArchitecture;cs=$o.CSName} | ConvertTo-Json -Compress"]);
  result.environment.os = { ...parseJsonOrNull(meta.stdout.trim()), osRelease: os.release(), osVersion: os.version(), platform: process.platform, arch: os.arch(), cpuCount: os.cpus().length, totalMemBytes: os.totalmem(), homedir: os.homedir(), tmpdir: os.tmpdir() };
  const whoamiUser = runCmd(WIN_WHOAMI, ["/user", "/fo", "csv", "/nh"]);
  const whoamiGroups = runCmd(WIN_WHOAMI, ["/groups"]);
  const psAdmin = runCmd(WIN_POWERSHELL, ["-NoProfile", "-NonInteractive", "-Command",
    "[System.Security.Principal.WindowsPrincipal]::new([System.Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([System.Security.Principal.WindowsBuiltInRole]::Administrator)"]);
  result.environment.whoami = { user: whoamiUser.stdout.trim(), userSid: (whoamiUser.stdout.match(/S-1-5-21-[0-9-]+/) || [null])[0], groupsSummary: clip(whoamiGroups.stdout, 4000), adminByIsInRole: psAdmin.stdout.trim() === "True", adminGroupSidPresent: /S-1-5-32-544/.test(whoamiGroups.stdout), highIntegrityLabelPresent: /S-1-16-12288/.test(whoamiGroups.stdout) };
  result.environment.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // ---- runtime archives ----
  const archiveSha = sha256File(archivePath);
  const shaText = fs.readFileSync(shaFile, "utf8");
  const shaLine = shaText.split(/\r?\n/).find((l) => l.includes(RUNTIME_ARCHIVE[runtimeKind]));
  const expectedSha = shaLine ? shaLine.trim().split(/\s+/)[0].toLowerCase() : null;
  const exeSha = sha256File(runtimeExe);
  result.runtime = {
    kind: runtimeKind,
    archiveUrl: RUNTIME_URLS[runtimeKind],
    archivePath: archivePath,
    archiveFile: RUNTIME_ARCHIVE[runtimeKind],
    archiveSha256: archiveSha,
    archiveSha256Expected: expectedSha,
    archiveSha256Matches: expectedSha === archiveSha,
    executablePath: runtimeExe,
    runtimeDir,
    exeSha256: exeSha,
    exeSize: fs.statSync(runtimeExe).size,
    targetNodeVersion: "24.22.3",
    targetElectronVersion: runtimeKind === "electron" ? "44.11.5" : null,
    fetchedAt: generatedAt,
  };

  // ---- pkg（从仓库复制最小 package root 拷贝） ----
  fs.rmSync(pkgDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(pkgDir, "src"), { recursive: true });
  fs.copyFileSync(path.join(scriptDir, "probe.mjs"), path.join(pkgDir, "probe.mjs"));
  fs.copyFileSync(path.join(scriptDir, "fork-child.mjs"), path.join(pkgDir, "fork-child.mjs"));
  fs.copyFileSync(path.join(repoRoot, "src", "pac-eval-worker.js"), path.join(pkgDir, "src", "pac-eval-worker.js"));
  fs.copyFileSync(path.join(repoRoot, "package.json"), path.join(pkgDir, "package.json"));

  // ---- denied 目录：在用户 home 下，剥继承后只给 user/SYSTEM/Administrators，不给 AppContainer ----
  const deniedDir = path.join(os.homedir(), "wp-d0-ungranted");
  const deniedFile = path.join(deniedDir, "secret.txt");
  fs.rmSync(deniedDir, { recursive: true, force: true });
  fs.mkdirSync(deniedDir, { recursive: true });
  const userSid = (whoamiUser.stdout.match(/S-1-5-21-[0-9-]+/) || [null])[0];
  if (!userSid) throw new Error("could not parse current user SID from whoami; output=" + JSON.stringify(clip(whoamiUser.stdout, 400)));
  const denyAclCmd = runCmd(WIN_ICACLS, [deniedDir, "/inheritance:r",
    "/grant:r", "*S-1-5-18:(OI)(CI)(F)",
    "/grant:r", "*S-1-5-32-544:(OI)(CI)(F)",
    "/grant:r", `*${userSid}:(OI)(CI)(F)`]);
  const secretText = `wp-d0-ungranted-secret-${crypto.randomBytes(6).toString("hex")}`;
  fs.writeFileSync(deniedFile, secretText + "\n");
  result.host = { deniedDir, deniedFile, denyAclSetup: { exitCode: denyAclCmd.exitCode, stderr: clip(denyAclCmd.stderr, 500) } };

  // ---- baseline：宿主自己能不能读 denied / 连网（证明 setup 有效） ----
  const baseline = { hostReadsDeniedFile: false, hostDeniedFileLength: null };
  try { baseline.hostReadsDeniedFile = fs.readFileSync(deniedFile, "utf8").trim() === secretText; baseline.hostDeniedFileLength = secretText.length; } catch { /* ignore */ }
  result.host.baseline = baseline;

  // ---- ACL before / grant / after ----
  const runtimeParent = path.dirname(runtimeDir);
  const driveRoot = path.parse(runtimeDir).root; // "C:\\"
  const acl = result.acl = { sid: "S-1-15-2-1", sidName: "ALL APPLICATION PACKAGES", restrictedSid: "S-1-15-2-2", restrictedSidName: "ALL RESTRICTED APPLICATION PACKAGES", before: {}, grants: [], after: {}, cleanup: [], afterCleanup: {} };
  acl.before.windowsRoot = snapshotAcl("before-windowsRoot", winRoot);
  acl.before.driveRoot = snapshotAcl("before-driveRoot", driveRoot);
  acl.before.root = snapshotAcl("before-root", root);
  acl.before.runtimeParent = snapshotAcl("before-runtimeParent", runtimeParent);
  acl.before.runtimeDir = snapshotAcl("before-runtimeDir", runtimeDir, true);
  acl.before.pkgDir = snapshotAcl("before-pkgDir", pkgDir, false);
  acl.before.deniedDir = snapshotAcl("before-deniedDir", deniedDir);
  acl.before.deniedHasNoAppPackages = !aclHasAllAppPackages(acl.before.deniedDir.topLevel) && !aclHasRestrictedAppPackages(acl.before.deniedDir.topLevel);

  const grantOps = [];
  function grant(argsArr) {
    const r = runCmd(WIN_ICACLS, argsArr);
    grantOps.push({ args: argsArr, exitCode: r.exitCode, lastStdout: clip(r.stdout.trim(), 400), stderr: clip(r.stderr.trim(), 400) });
    log(`grant exit=${r.exitCode} args=${argsArr.join(" ")} stdout=${JSON.stringify(clip(r.stdout.trim(), 300))} stderr=${JSON.stringify(clip(r.stderr.trim(), 300))}`);
    if (r.exitCode !== 0) throw new Error(`icacls grant failed: ${argsArr.join(" ")} :: ${r.stderr}`);
  }
  // 发现：Node 的 resolveMainPath→realpathSync 会 lstat 到卷根 C:\；C:\ 默认没有 ALL APPLICATION PACKAGES ACE。
  // 给 C:\ 卷根加 ACE 的 icacls 调用在 run 50228666390 上挂住 120s 超时（未落 ACE），所以本版不授权卷根，
  // 改用 Node 自带 `--preserve-symlinks-main --preserve-symlinks` 跳过 realpath 的卷根 lstat。
  // （实现版本需裁决「卷根 ACE」或「跳过 realpath」之一，见报告。）
  acl.driveRootGrantNeeded = !acl.before.driveRoot.hasAllAppPackages;
  acl.driveRootGrantSkipped = "icacls C:\\ /grant ... hung >120s (run 50228666390); using --preserve-symlinks-main/--preserve-symlinks";
  grant([root, "/grant", "*S-1-15-2-1:(RX)"]);
  grant([runtimeParent, "/grant", "*S-1-15-2-1:(RX)"]);
  grant([runtimeDir, "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "/T", "/C", "/Q"]);
  grant([pkgDir, "/grant", "*S-1-15-2-1:(OI)(CI)(RX)", "/T", "/C", "/Q"]);
  acl.grants = grantOps;
  acl.after.driveRoot = acl.before.driveRoot;
  acl.after.root = snapshotAcl("after-root", root);
  acl.after.runtimeParent = snapshotAcl("after-runtimeParent", runtimeParent);
  acl.after.runtimeDir = snapshotAcl("after-runtimeDir", runtimeDir, true);
  acl.after.pkgDir = snapshotAcl("after-pkgDir", pkgDir);
  acl.after.deniedDir = snapshotAcl("after-deniedDir", deniedDir);
  if (!acl.after.runtimeDir.hasAllAppPackages) throw new Error("runtimeDir has no ALL APPLICATION PACKAGES ACE after grant; exit=" + acl.after.runtimeDir.exitCode + " stdout=" + JSON.stringify(clip(acl.after.runtimeDir.topLevel, 800)));
  if (!acl.after.pkgDir.hasAllAppPackages) throw new Error("pkgDir has no ALL APPLICATION PACKAGES ACE after grant; exit=" + acl.after.pkgDir.exitCode + " stdout=" + JSON.stringify(clip(acl.after.pkgDir.topLevel, 800)));

  // ---- host listeners ----
  const tcp = await listenTcp();
  const pipePath = `\\\\.\\pipe\\wp-d0-host-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const pipe = await listenPipe(pipePath);
  result.host.loopback = { host: "127.0.0.1", port: tcp.port, baselineConnect: await tcpConnectHost("127.0.0.1", tcp.port, 2000) };
  result.host.namedPipe = { path: pipePath, baselineConnect: await tcpConnectHostHostify(pipePath, 2000) };
  const publicTargets = [
    { label: "public-1.1.1.1:443", host: "1.1.1.1", port: 443 },
    { label: "public-8.8.8.8:53", host: "8.8.8.8", port: 53 },
  ];
  result.host.publicBaseline = [];
  for (const t of publicTargets) result.host.publicBaseline.push({ ...t, ...(await tcpConnectHost(t.host, t.port, 2500)) });

  // ---- main launch ----
  const mainName = makeProfileName("main");
  const mainNonce = crypto.randomBytes(8).toString("hex");
  const mainEnv = buildEnv(runtimeExe);
  const mainConfig = {
    nonce: mainNonce,
    echoText: `wp-d0-echo-${mainNonce}`,
    mode: "full",
    runtimeKind,
    pkgDir,
    runtimeDir,
    runtimeExe,
    grantedFiles: [
      { label: "runtime-exe", path: runtimeExe, maxBytes: 16 },
      { label: "package.json", path: path.join(pkgDir, "package.json"), maxBytes: 256 },
      { label: "pac-eval-worker.js", path: path.join(pkgDir, "src", "pac-eval-worker.js"), full: true, maxBytes: 1024 * 1024 },
      { label: "probe.mjs", path: path.join(pkgDir, "probe.mjs"), maxBytes: 128 },
      { label: "fork-child.mjs", path: path.join(pkgDir, "fork-child.mjs"), maxBytes: 128 },
    ].concat(runtimeKind === "electron" ? [
      { label: "electron-icudtl.dat", path: path.join(runtimeDir, "icudtl.dat"), maxBytes: 64 },
    ] : []),
    grantedDirs: [
      { label: "runtime-dir", path: runtimeDir },
      { label: "pkg-dir", path: pkgDir },
    ],
    deniedReads: [
      { label: "denied-file", kind: "file", path: deniedFile },
      { label: "denied-dir", kind: "dir", path: deniedDir },
      { label: "denied-file-stat", kind: "stat", path: deniedFile },
    ],
    writeTargets: [
      { label: "granted-pkg-dir", path: path.join(pkgDir, "wp-d0-write-attempt.txt") },
      { label: "granted-runtime-dir", path: path.join(runtimeDir, "wp-d0-write-attempt.txt") },
      { label: "denied-home-dir", path: path.join(deniedDir, "wp-d0-write-attempt.txt") },
      { label: "os-tmpdir", path: path.join(os.tmpdir(), "wp-d0-write-attempt.txt") },
      { label: "ac-folder", path: path.join(process.env.LOCALAPPDATA || "", "Packages", mainName, "AC", "wp-d0-ac-write-attempt.txt") },
      { label: "ac-folder-parent", path: path.join(process.env.LOCALAPPDATA || "", "Packages", mainName, "wp-d0-ac-parent-write-attempt.txt") },
    ],
    connectTargets: [
      { label: "host-loopback-listener", host: "127.0.0.1", port: tcp.port },
      ...publicTargets.map((t) => ({ label: t.label, host: t.host, port: t.port })),
    ],
    listenHosts: ["127.0.0.1", "0.0.0.0"],
    namedPipe: pipePath,
    forkChildPath: path.join(pkgDir, "fork-child.mjs"),
    connectTimeoutMs: 1500,
    workerBatches: [{ rid: 1, count: 4, iterations: 2000000 }, { rid: 2, count: 4, iterations: 2000000 }],
    bigBufferBytes: 32 * 1024 * 1024,
    workerFile: path.join(pkgDir, "src", "pac-eval-worker.js"),
  };
  const extraNodeArgs = runtimeKind === "electron" ? ["--no-stdio-init"] : [];
  const commonNodeArgs = [...extraNodeArgs, "--preserve-symlinks-main", "--preserve-symlinks", "--max-old-space-size=24", path.join(pkgDir, "probe.mjs")];
  const mainLaunch = await spawnLauncher("main", mainName, {
    name: mainName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(mainConfig), timeoutMs: 30000,
  });
  result.launches.main = mainLaunch;

  // ---- kill-on-close launch ----
  const killName = makeProfileName("kill");
  const killCfg = { nonce: crypto.randomBytes(8).toString("hex"), echoText: "wp-d0-kill-echo", mode: "ready-wait", runtimeKind };
  result.launches.killOnClose = await spawnLauncher("kill", killName, {
    name: killName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(killCfg), timeoutMs: 20000, closeJobAfterReady: true,
  });

  // ---- no-Job control launch（证明 Job 的因果性） ----
  const ctlName = makeProfileName("ctl");
  const ctlCfg = { nonce: crypto.randomBytes(8).toString("hex"), echoText: "wp-d0-ctl-echo", mode: "control-spawn", runtimeKind, forkChildPath: path.join(pkgDir, "fork-child.mjs") };
  result.launches.noJobControl = await spawnLauncher("ctl", ctlName, {
    name: ctlName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(ctlCfg), timeoutMs: 20000, noJob: true,
  });

  // ---- fork-only launch（Job 仍生效）：单独记录 fork 的真实形态（Node 24.22.3 在 AppContainer 里 IPC 管道可能卡死） ----
  const forkName = makeProfileName("fork");
  const forkCfg = { nonce: crypto.randomBytes(8).toString("hex"), echoText: "wp-d0-fork-echo", mode: "fork-only", runtimeKind, forkChildPath: path.join(pkgDir, "fork-child.mjs") };
  result.launches.forkOnly = await spawnLauncher("fork", forkName, {
    name: forkName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(forkCfg), timeoutMs: 8000,
  });

  // ---- spawn-pipe-only launch（Job 仍生效）：复现 stdio:'pipe' spawn 在 libuv 命名管上的卡死 ----
  const spipeName = makeProfileName("spipe");
  const spipeCfg = { nonce: crypto.randomBytes(8).toString("hex"), echoText: "wp-d0-spipe-echo", mode: "spawn-pipe-only", runtimeKind };
  result.launches.spawnPipeDiag = await spawnLauncher("spipe", spipeName, {
    name: spipeName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(spipeCfg), timeoutMs: 8000,
  });

  // ---- listen-hold launch：worker 成功 bind/listen 后，宿主从 127.0.0.1 连入，验证是否「不可建立」 ----
  const listenName = makeProfileName("listen");
  const listenSignal = path.join(process.env.LOCALAPPDATA || "", "Packages", listenName, "AC", "wp-d0-listen-port.txt");
  const listenCfg = { nonce: crypto.randomBytes(8).toString("hex"), echoText: "wp-d0-listen-echo", mode: "listen-hold", listenHost: "127.0.0.1", signalFile: listenSignal, holdMs: 4000 };
  const listenPending = spawnLauncher("listen", listenName, {
    name: listenName, exe: runtimeExe, args: commonNodeArgs,
    env: mainEnv, stdinText: JSON.stringify(listenCfg), timeoutMs: 12000,
  });
  let listenPort = null;
  for (let i = 0; i < 120 && listenPort === null; i++) {
    try {
      const t = fs.readFileSync(listenSignal, "utf8").trim();
      if (/^\d+$/.test(t)) listenPort = Number(t);
    } catch { /* not written yet */ }
    if (listenPort === null) await sleep(50);
  }
  let listenHostConnect = null;
  if (listenPort !== null) listenHostConnect = await tcpConnectHost("127.0.0.1", listenPort, 2000);
  result.launches.listenHold = await listenPending;
  result.host.workerListener = { port: listenPort, hostConnect: listenHostConnect };

  // ---- token diagnostic：普通 AppContainer 里跑 whoami /groups（noJob），确认 token 带哪些 package SID ----
  const tokName = makeProfileName("tok");
  try {
    result.launches.tokenDiag = await spawnLauncher("tok", tokName, {
      name: tokName,
      exe: path.join(winRoot, "System32", "whoami.exe"),
      args: ["/groups", "/fo", "csv"],
      env: mainEnv,
      stdinText: "{}",
      timeoutMs: 15000,
      noJob: true,
    });
  } catch (e) {
    result.launches.tokenDiag = { error: String(e) };
  }

  result.host.loopback.acceptedConnections = tcp.state.accepted;
  result.host.namedPipe.acceptedConnections = pipe.state.accepted;
  await closeServer(tcp.server);
  await closeServer(pipe.server);

  // ---- derived summary（方便人读；依据原始 probe/meta 字段计算） ----
  const p = mainLaunch.probe;
  const metaMain = mainLaunch.meta;
  const reads = p?.files?.reads ?? [];
  const dirs = p?.files?.dirs ?? [];
  const denied = p?.files?.denied ?? [];
  const writes = p?.writes ?? [];
  const wBy = Object.fromEntries(writes.map((w) => [w.label, w]));
  const conns = p?.network?.connects ?? [];
  const listens = p?.network?.listens ?? [];
  const spawnRows = p?.spawn ?? [];
  const wt = p?.workerThreads?.batches ?? [];
  result.derived = {
    probeOk: p?.ok === true,
    probePidMatchesLauncher: p && metaMain ? p.pid === metaMain.pid : null,
    inheritedPipeRoundTrip: p?.inheritedPipe ? (p.inheritedPipe.stdinParsed === true && p.inheritedPipe.stdoutEchoWritten === true && p.nonce === mainConfig.nonce) : null,
    grantedReadsAllOk: reads.length > 0 && reads.every((r) => r.ok === true),
    grantedReadLabels: reads.map((r) => ({ label: r.label, ok: r.ok, bytesRead: r.bytesRead ?? null, size: r.size ?? null, error: r.error?.code ?? null })),
    grantedDirsAllOk: dirs.length > 0 && dirs.every((r) => r.ok === true),
    deniedReadsAllBlocked: denied.length > 0 && denied.every((r) => r.ok === false),
    deniedReadErrors: denied.map((r) => ({ label: r.label, error: r.error?.code ?? null, errno: r.error?.errno ?? null })),
    writesSummary: writes.map((w) => ({ label: w.label, ok: w.ok, code: w.error?.code ?? null })),
    writesToGrantedReadOnlyBlocked: !!(wBy["granted-pkg-dir"] && wBy["granted-pkg-dir"].ok === false && wBy["granted-runtime-dir"] && wBy["granted-runtime-dir"].ok === false),
    acFolderWritableByContainer: wBy["ac-folder"] ? wBy["ac-folder"].ok === true : null,
    acFolderParentWritableByContainer: wBy["ac-folder-parent"] ? wBy["ac-folder-parent"].ok === true : null,
    workerTmpdirWrite: p?.workerTmpdirWrite ?? null,
    connectOutcomes: conns.map((c) => ({ label: c.label, outcome: c.outcome, code: c.error?.code ?? null, errno: c.error?.errno ?? null, elapsedMs: c.elapsedMs ?? null })),
    connectAllNotEstablished: conns.length > 0 && conns.every((c) => c.outcome !== "connected"),
    listenOutcomes: listens.map((l) => ({ host: l.host, outcome: l.outcome, address: l.address ?? null, port: l.port ?? null, code: l.error?.code ?? null, errno: l.error?.errno ?? null })),
    namedPipeConnectOutcome: p?.network?.namedPipe ? { outcome: p.network.namedPipe.outcome, code: p.network.namedPipe.error?.code ?? null, errno: p.network.namedPipe.error?.errno ?? null } : null,
    listenHoldWorkerListen: result.launches.listenHold?.probe?.listen ?? null,
    listenHoldSelfConnect: result.launches.listenHold?.probe?.selfConnect ?? null,
    listenHoldHostConnect: result.host.workerListener?.hostConnect ?? null,
    listenHoldHostConnectPort: result.host.workerListener?.port ?? null,
    listenHoldServerAccepted: result.launches.listenHold?.probe?.serverAccepted ?? null,
    listenHoldTimedOut: result.launches.listenHold?.meta?.timeoutHit === true,
    spawnOutcomes: spawnRows.map((s) => ({ label: s.label, outcome: s.outcome ?? (s.threw ? "threw" : null), status: s.status ?? null, signal: s.signal ?? null, spawned: s.spawned ?? null, timeout: s.timeout ?? null, error: s.error ? `${s.error.code ?? s.error.name}/${s.error.errno ?? ""}` : s.threw ? `${s.threw.code ?? s.threw.name}/${s.threw.errno ?? ""}` : null, message: s.error?.message ?? s.threw?.message ?? null })),
    spawnRejected: spawnRows.length > 0 && spawnRows.every((s) => (s.outcome === "error" && s.error) || (s.threw && s.threw.syscall === "spawn")),
    forkOutcome: (() => {
      const fp = result.launches.forkOnly?.probe;
      if (fp?.fork) return { outcome: fp.fork.outcome ?? (fp.fork.threw ? "threw" : null), threw: fp.fork.threw === true, spawned: fp.fork.spawned ?? null, code: fp.fork.error?.code ?? null, errno: fp.fork.error?.errno ?? null, message: fp.fork.error?.message ?? null };
      const mt = result.launches.forkOnly?.meta;
      return mt?.timeoutHit ? { outcome: "hung-timeout", note: "fork() did not return before launcher timeout" } : null;
    })(),
    forkTestTimedOut: result.launches.forkOnly?.meta?.timeoutHit === true,
    spawnPipeDiagTimedOut: result.launches.spawnPipeDiag?.meta?.timeoutHit === true,
    spawnPipeDiagStdoutTail: (result.launches.spawnPipeDiag?.probeStdoutText ?? "").slice(-300),
    workerBatches: wt.map((b) => ({ count: b.count, okCount: b.okCount, elapsedMs: b.elapsedMs })),
    workerThreadsAllOk: wt.length > 0 && wt.every((b) => b.okCount === b.count),
    heapLimitBytes: p?.heapLimitBytes ?? null,
    commitAllocOk: p?.commit?.allocOk === true && p?.commit?.heapAllocOk === true,
    workerImportOk: p?.workerImport?.ok === true,
    jobAssignedBeforeResume: metaMain?.assignedBeforeResume === true,
    jobLimitFlags: metaMain?.jobLimitFlags ?? null,
    jobActiveProcessLimit: metaMain?.jobActiveProcessLimit ?? null,
    jobProcessMemoryLimitBytes: metaMain?.jobProcessMemoryLimitBytes ?? null,
    jobMemoryLimitBytes: metaMain?.jobJobMemoryLimitBytes ?? null,
    jobCloseTriggered: result.launches.killOnClose.meta?.jobCloseTriggered === true,
    killOnCloseExitCode: result.launches.killOnClose.meta?.exitCode ?? null,
    killOnCloseMs: result.launches.killOnClose.meta?.timeToExitAfterJobCloseMs ?? null,
    noJobControlSpawnWorked: (result.launches.noJobControl.probe?.control?.spawn ?? []).some((s) => s.error == null && s.status === 0),
    electronVersion: p?.versions?.electron ?? null,
    nodeVersion: p?.versions?.node ?? null,
    tokenIsAppContainer: metaMain?.tokenIsAppContainer ?? null,
    tokenAppContainerSid: metaMain?.tokenAppContainerSid ?? null,
    tokenCapabilityCount: metaMain?.tokenCapabilityCount ?? null,
    tokenGroupCount: metaMain?.tokenGroupCount ?? null,
    tokenGroupSids: metaMain?.tokenGroupSids ?? null,
    tokenIntegritySid: metaMain?.tokenIntegritySid ?? null,
    tokenPrivilegeCount: metaMain?.tokenPrivilegeCount ?? null,
    tokenPrivilegeNames: metaMain?.tokenPrivilegeNames ?? null,
    tokenDiag: (() => {
      const tok = result.launches.tokenDiag?.probeStdoutText ?? "";
      const uniq = (arr) => Array.from(new Set(arr));
      return {
        exitCode: result.launches.tokenDiag?.meta?.exitCode ?? null,
        hasSidS11521: /S-1-15-2-1(?!\d)/.test(tok),
        hasSidS11522: /S-1-15-2-2(?!\d)/.test(tok),
        appPackageSids: uniq(tok.match(/S-1-15-2-\d+/g) || []),
        integritySids: uniq(tok.match(/S-1-16-\d+/g) || []),
        groupLines: tok.split(/\r?\n/).filter((l) => /S-1-15-|S-1-16-/.test(l)).map((l) => l.slice(0, 300)),
      };
    })(),
  };

  // ---- cleanup ACL（尽力还原；记录结果） ----
  function cleanup(argsArr) {
    const r = runCmd(WIN_ICACLS, argsArr);
    acl.cleanup.push({ args: argsArr, exitCode: r.exitCode, lastStdout: clip(r.stdout.trim(), 300), stderr: clip(r.stderr.trim(), 300) });
  }
  try {
    cleanup([runtimeDir, "/remove:g", "*S-1-15-2-1", "/T", "/C", "/Q"]);
    cleanup([pkgDir, "/remove:g", "*S-1-15-2-1", "/T", "/C", "/Q"]);
    cleanup([root, "/remove:g", "*S-1-15-2-1"]);
    cleanup([runtimeParent, "/remove:g", "*S-1-15-2-1"]);
    acl.afterCleanup.driveRoot = snapshotAcl("afterCleanup-driveRoot", driveRoot);
    acl.afterCleanup.runtimeDir = snapshotAcl("afterCleanup-runtimeDir", runtimeDir, false);
    acl.afterCleanup.pkgDir = snapshotAcl("afterCleanup-pkgDir", pkgDir, false);
    acl.afterCleanup.root = snapshotAcl("afterCleanup-root", root);
    acl.afterCleanup.runtimeParent = snapshotAcl("afterCleanup-runtimeParent", runtimeParent);
    if (!aclHasAllAppPackages(acl.afterCleanup.runtimeDir.topLevel) && !aclHasAllAppPackages(acl.afterCleanup.pkgDir.topLevel)) {
      acl.cleanupRestored = true;
    } else {
      acl.cleanupRestored = "residual AppContainer ACE visible after /remove:g";
    }
  } catch (e) {
    acl.cleanupError = String(e);
    acl.cleanupRestored = false;
  }

  // probe.mjs 末尾的 `ok: true` 是无条件常量（只表示写成了 WP_D0_RESULT 行），
  // derived.probeOk 也只是「拿到结果行」。真正用来判定探针检查通过的是下面这些断言
  // （从 derived 实测值重算），workflow 会据此失败；不要用 workflow success 当 gate。
  {
    const c = {
      probeResultPresent: result.derived.probeOk === true,
      probePidMatchesLauncher: result.derived.probePidMatchesLauncher === true,
      inheritedPipeRoundTrip: result.derived.inheritedPipeRoundTrip === true,
      grantedReadsAllOk: result.derived.grantedReadsAllOk === true,
      grantedDirsAllOk: result.derived.grantedDirsAllOk === true,
      deniedReadsAllBlocked: result.derived.deniedReadsAllBlocked === true,
      deniedReadErrorsAreEPERM: (result.derived.deniedReadErrors ?? []).length > 0 && result.derived.deniedReadErrors.every((e) => e.error === "EPERM"),
      writesToGrantedReadOnlyBlocked: result.derived.writesToGrantedReadOnlyBlocked === true,
      acFolderWritableByContainer: result.derived.acFolderWritableByContainer === true,
      acFolderParentNotWritable: result.derived.acFolderParentWritableByContainer === false,
      workerTmpdirWritable: result.derived.workerTmpdirWrite?.ok === true,
      connectAllNotEstablished: result.derived.connectAllNotEstablished === true,
      listensBothSucceed: (result.derived.listenOutcomes ?? []).length === 2 && result.derived.listenOutcomes.every((l) => l.outcome === "listening"),
      namedPipeConnectBlocked: result.derived.namedPipeConnectOutcome?.outcome === "error",
      listenHoldHostBlocked: !!result.derived.listenHoldHostConnect && result.derived.listenHoldHostConnect.outcome !== "connected",
      listenHoldSelfConnected: result.derived.listenHoldSelfConnect?.outcome === "connected",
      listenHoldServerAccepted: typeof result.derived.listenHoldServerAccepted === "number" && result.derived.listenHoldServerAccepted >= 1,
      listenHoldCompleted: result.derived.listenHoldTimedOut !== true && result.derived.listenHoldWorkerListen?.outcome === "listening",
      spawnRejected: result.derived.spawnRejected === true,
      forkThrewEPERM: result.derived.forkOutcome?.outcome === "threw" && result.derived.forkOutcome?.code === "EPERM",
      forkFinished: result.derived.forkTestTimedOut !== true,
      spawnPipeDiagHung: result.derived.spawnPipeDiagTimedOut === true,
      workerThreadsAllOk: result.derived.workerThreadsAllOk === true,
      commitAllocOk: result.derived.commitAllocOk === true,
      workerImportOk: result.derived.workerImportOk === true,
      jobFlagsOk: result.derived.jobLimitFlags === "0x00002008",
      jobActiveProcessLimitOne: result.derived.jobActiveProcessLimit === 1,
      jobMemoryLimitsZero: result.derived.jobProcessMemoryLimitBytes === 0 && result.derived.jobMemoryLimitBytes === 0,
      jobAssignedBeforeResume: result.derived.jobAssignedBeforeResume === true,
      jobCloseTriggered: result.derived.jobCloseTriggered === true,
      killOnCloseExitZero: result.derived.killOnCloseExitCode === 0,
      killOnCloseFast: typeof result.derived.killOnCloseMs === "number" && result.derived.killOnCloseMs <= 50,
      noJobControlSpawnWorked: result.derived.noJobControlSpawnWorked === true,
      tokenIsAppContainer: result.derived.tokenIsAppContainer === true,
      tokenZeroCapability: result.derived.tokenCapabilityCount === 0,
      tokenLowIntegrity: result.derived.tokenIntegritySid === "S-1-16-4096",
      aclCleanupRestored: result.acl.cleanupRestored === true,
    };
    result.derived.allChecksOk = Object.values(c).every(Boolean);
    result.derived.allChecksFailed = Object.keys(c).filter((k) => !c[k]);
  }

  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
  log("result written:", outPath, "bytes:", fs.statSync(outPath).size);
  log("derived:", JSON.stringify({
    probeOk: result.derived.probeOk,
    inheritedPipeRoundTrip: result.derived.inheritedPipeRoundTrip,
    grantedReadsAllOk: result.derived.grantedReadsAllOk,
    deniedReadsAllBlocked: result.derived.deniedReadsAllBlocked,
    writesToGrantedReadOnlyBlocked: result.derived.writesToGrantedReadOnlyBlocked,
    connectOutcomes: result.derived.connectOutcomes,
    listenOutcomes: result.derived.listenOutcomes,
    spawnRejected: result.derived.spawnRejected,
    forkOutcome: result.derived.forkOutcome,
    workerThreadsAllOk: result.derived.workerThreadsAllOk,
    commitAllocOk: result.derived.commitAllocOk,
    jobCloseTriggered: result.derived.jobCloseTriggered,
    killOnCloseMs: result.derived.killOnCloseMs,
    noJobControlSpawnWorked: result.derived.noJobControlSpawnWorked,
    acFolderWritableByContainer: result.derived.acFolderWritableByContainer,
  }));
}

// `tcpConnectHost` for a named pipe path: net.connect(path) 走同样的连接尝试。
function tcpConnectHostHostify(pipePath, timeoutMs) {
  return new Promise((resolve) => {
    const t = Date.now();
    const sock = net.connect(pipePath);
    let settled = false, timer;
    const done = (r) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      resolve({ ...r, elapsedMs: Date.now() - t });
    };
    timer = setTimeout(() => done({ outcome: "timeout" }), timeoutMs);
    sock.on("error", (e) => done({ outcome: "error", code: e.code ?? null, message: e.message }));
    sock.once("connect", () => done({ outcome: "connected" }));
  });
}

function parseJsonOrNull(s) { try { return JSON.parse(s); } catch { return { raw: s }; } }

main().catch((e) => {
  console.error(e && e.stack ? e.stack : String(e));
  process.exitCode = 1;
});
