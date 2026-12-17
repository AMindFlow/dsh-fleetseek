// WP-C / #334 (Refs #153) — 生产 Linux PAC worker 沙箱（Landlock + seccomp）单测与真机集成。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-004 / OSB-005 / OSB-007 / OSB-008。
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "./helpers/contract.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import {
  LINUX_COMMON_RO,
  LINUX_COMMON_RW,
  buildLinuxPacSandboxProfile,
  defaultLinuxProbe,
  resolveLinuxSandboxHelperPath,
} from "../src/linux-sandbox.js";
import { createEntryTransport, TransportError } from "../src/transport.js";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PAC_WORKER_FILE = fileURLToPath(new URL("../src/pac-eval-worker.js", import.meta.url));
const TARGET = "https://api.tavily.invalid/linux-pac-sandbox-334?q=synthetic";
const HELPER_PATH = resolveLinuxSandboxHelperPath();
const HELPER_READY = typeof HELPER_PATH === "string" && existsSync(HELPER_PATH);
const IS_NO_LANDLOCK_ENV = process.env.FLEETSEEK_EXPECT_NO_LANDLOCK === "1";
const LINUX_SANDBOX_REQUIRED = process.env.FLEETSEEK_LINUX_SANDBOX_REQUIRED === "1";

function pacEntry(id = "e-linux-334") {
  return C.makeEntry({ id, type: "tavily", proxy: { pac: SYNTHETIC_PAC } });
}

function declarePac(fetchFn, script) {
  fetchFn.when(SYNTHETIC_PAC).responds({
    status: 200,
    body: script,
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
}

// ─── 1. 跨平台单测（不依赖 Linux 内核） ────────────────────────────────────────

test("WP-C 1: resolveLinuxSandboxHelperPath 仅支持 x64 与 arm64，其余架构返回 null", () => {
  const x64 = resolveLinuxSandboxHelperPath("x64");
  const arm64 = resolveLinuxSandboxHelperPath("arm64");
  assert.equal(typeof x64, "string");
  assert.equal(typeof arm64, "string");
  assert.ok(x64.endsWith(path.join("src", "linux-sandbox", "helper-linux-x64")));
  assert.ok(arm64.endsWith(path.join("src", "linux-sandbox", "helper-linux-arm64")));
  assert.equal(resolveLinuxSandboxHelperPath("ia32"), null);
  assert.equal(resolveLinuxSandboxHelperPath("s390x"), null);
  assert.equal(resolveLinuxSandboxHelperPath(""), null);
});

test("WP-C 2: buildLinuxPacSandboxProfile 含 exec/worker/packageRoot/OS 只读面，rw 仅 /dev/null 与 /dev/zero，/proc/self 与 /dev/fd 保持字面值", () => {
  const map = new Map([
    ["/opt/node/bin/node", "/opt/node-v24/bin/node"],
    ["/profile/node_modules/dsh-fleetseek/src/pac-eval-worker.js", "/repo/dsh-fleetseek/src/pac-eval-worker.js"],
  ]);
  const existing = new Set([
    "/usr/lib",
    "/lib",
    "/etc/ld.so.cache",
    "/proc/self",
    "/proc/thread-self",
    "/proc/meminfo",
    "/sys/fs/cgroup",
    "/sys/devices/system/cpu",
    "/dev/fd",
    "/dev/urandom",
    "/dev/random",
    "/dev/null",
    "/dev/zero",
  ]);
  const realpathFn = (p) => {
    if (p === "/proc/self" || p === "/proc/thread-self" || p === "/dev/fd") {
      throw new Error(`must not call realpath on literal path ${p}`);
    }
    if (map.has(p)) return map.get(p);
    if (existing.has(p)) return p;
    throw new Error(`ENOENT: ${p}`);
  };
  const existsFn = (p) => existing.has(p);

  const built = buildLinuxPacSandboxProfile({
    execPath: "/opt/node/bin/node",
    workerPath: "/profile/node_modules/dsh-fleetseek/src/pac-eval-worker.js",
    realpathFn,
    existsFn,
  });
  assert.ok(built);
  assert.equal(built.execRealpath, "/opt/node-v24/bin/node");
  assert.equal(built.workerRealpath, "/repo/dsh-fleetseek/src/pac-eval-worker.js");
  assert.equal(built.packageRootRealpath, "/repo/dsh-fleetseek");

  assert.ok(built.readPaths.includes("/opt/node-v24/bin/node"));
  assert.ok(built.readPaths.includes("/opt/node-v24/bin"));
  assert.ok(built.readPaths.includes("/repo/dsh-fleetseek/src/pac-eval-worker.js"));
  assert.ok(built.readPaths.includes("/repo/dsh-fleetseek/src"));
  assert.ok(built.readPaths.includes("/repo/dsh-fleetseek"));
  assert.ok(built.readPaths.includes("/proc/self"));
  assert.ok(built.readPaths.includes("/proc/thread-self"));
  assert.ok(built.readPaths.includes("/dev/fd"));
  assert.ok(built.readPaths.includes("/etc/ld.so.cache"));
  assert.deepEqual(built.rwPaths, ["/dev/null", "/dev/zero"]);
  assert.equal(built.readPaths.includes("/dev/null"), false);
  assert.equal(built.readPaths.includes("/dev/zero"), false);

  const lines = built.profile.trimEnd().split("\n");
  assert.ok(lines[0].startsWith("# "));
  assert.equal(lines[1], "exec /opt/node-v24/bin/node");
  const rwLines = lines.filter((l) => l.startsWith("rw "));
  assert.deepEqual(rwLines, ["rw /dev/null", "rw /dev/zero"]);
  assert.ok(lines.includes("ro /repo/dsh-fleetseek"));
  assert.ok(lines.includes("ro /opt/node-v24/bin/node"));
  assert.ok(built.profile.endsWith("\n"));
  assert.ok(LINUX_COMMON_RO.includes("/etc/ld.so.cache"));
  assert.deepEqual(LINUX_COMMON_RW, ["/dev/null", "/dev/zero"]);
});

test("WP-C 3: buildLinuxPacSandboxProfile 拒绝控制字符/换行/空串/不可解析路径", () => {
  assert.equal(buildLinuxPacSandboxProfile({ execPath: "/bad\nnode", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildLinuxPacSandboxProfile({ execPath: "/bad\rnode", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildLinuxPacSandboxProfile({ execPath: "/bad\0node", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildLinuxPacSandboxProfile({ execPath: " /opt/node", workerPath: PAC_WORKER_FILE }), null);
  assert.equal(buildLinuxPacSandboxProfile({ execPath: process.execPath, workerPath: "/bad\nworker.js" }), null);
  assert.equal(
    buildLinuxPacSandboxProfile({
      execPath: process.execPath,
      workerPath: PAC_WORKER_FILE,
      realpathFn: () => {
        throw new Error("ENOENT");
      },
    }),
    null,
  );
  assert.equal(
    buildLinuxPacSandboxProfile({
      execPath: "/ok/node",
      workerPath: "/ok/pkg/src/worker.js",
      realpathFn: (p) => (p === "/ok/node" ? "/real\n/node" : p),
    }),
    null,
  );
});

test("WP-C 4: Linux 负向闸（helper 缺失或不支持架构）→ PAC_ISOLATION_REQUIRED，放行后直 spawn", async () => {
  for (const sandboxExecPath of ["/nonexistent/helper-linux-334", null]) {
    const cache = new Map();
    const fetchDenied = createFakeFetch({ default: "never" });
    const spawnsDenied = [];
    const tDenied = createEntryTransport(pacEntry(`neg-${String(sandboxExecPath)}`), {
      fetch: fetchDenied,
      spawnProcess: (cmd, args) => {
        spawnsDenied.push({ cmd, args });
        throw new Error("should not spawn");
      },
      sandbox: { platform: "linux", sandboxExecPath, cache },
    });
    const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
    assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
    assert.equal(spawnsDenied.length, 0);

    const fetchAllowed = createFakeFetch({ default: "never" });
    declarePac(fetchAllowed, 'function FindProxyForURL() { return "DIRECT"; }');
    fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawnsAllowed = [];
    const tAllowed = createEntryTransport(pacEntry(`neg-allow-${String(sandboxExecPath)}`), {
      fetch: fetchAllowed,
      spawnProcess: (cmd, args, opts) => {
        spawnsAllowed.push({ cmd, args });
        return spawn(cmd, args, opts);
      },
      sandbox: { platform: "linux", sandboxExecPath, cache },
      allowUnsandboxedPac: true,
    });
    const res = await tAllowed.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawnsAllowed.length, 1);
    assert.equal(spawnsAllowed[0].cmd, process.execPath);
    assert.deepEqual(spawnsAllowed[0].args, ["--max-old-space-size=24", PAC_WORKER_FILE]);
  }
});

// ─── 2. Linux 真机集成（非 Linux 或禁用 Landlock 负向态跳过） ──────────────────

const SKIP_REAL_LINUX =
  process.platform !== "linux"
    ? "Linux-only integration"
    : LINUX_SANDBOX_REQUIRED
      ? false
      : !HELPER_READY
        ? `Linux helper missing for arch ${process.arch}`
        : IS_NO_LANDLOCK_ENV
          ? "Running under Landlock-disabled negative check"
          : false;

// #351: 强制验证真实默认探针（buildLinuxPacSandboxProfile + defaultLinuxProbe）在 Linux 集成环境下可用
test("WP-C 10 (Linux): 真实默认探针（buildLinuxPacSandboxProfile + defaultLinuxProbe）必须成功", { skip: SKIP_REAL_LINUX }, () => {
  assert.equal(
    IS_NO_LANDLOCK_ENV,
    false,
    "FLEETSEEK_LINUX_SANDBOX_REQUIRED=1 与 FLEETSEEK_EXPECT_NO_LANDLOCK=1 互斥，不能处于 Landlock 禁用环境",
  );
  assert.ok(
    typeof HELPER_PATH === "string" && existsSync(HELPER_PATH),
    `Linux helper missing for arch ${process.arch}: ${String(HELPER_PATH)}`,
  );
  const built = buildLinuxPacSandboxProfile({
    execPath: process.execPath,
    workerPath: PAC_WORKER_FILE,
  });
  assert.ok(built, "buildLinuxPacSandboxProfile 必须返回有效 profile");
  assert.equal(
    defaultLinuxProbe({
      sandboxExecPath: HELPER_PATH,
      profile: built.profile,
      execRealpath: built.execRealpath,
      workerPath: PAC_WORKER_FILE,
    }),
    true,
    `defaultLinuxProbe failed for arch=${process.arch}, helper=${HELPER_PATH}`,
  );
});

test("WP-C 5 (Linux): helper --abi 返回 ABI >= 1，畸形内联 profile 统一以 exit 3 拒绝", { skip: SKIP_REAL_LINUX }, () => {
  const abiRes = spawnSync(HELPER_PATH, ["--abi"], { encoding: "utf8", timeout: 2000 });
  assert.equal(abiRes.status, 0, `helper --abi failed: ${abiRes.stdout} ${abiRes.stderr}`);
  assert.match(abiRes.stdout.trim(), /^landlock_abi=[1-9]\d*$/);

  const usageRes = spawnSync(HELPER_PATH, [], { encoding: "utf8", timeout: 2000 });
  assert.equal(usageRes.status, 2);

  const execReal = realpathSync(process.execPath);
  const badProfiles = [
    "",
    "ro /usr/lib\n",
    "exec \n",
    `exec ${execReal}\nexec ${execReal}\n`,
    `exec ${execReal}\nallow /tmp\n`,
    `exec ${execReal}\nro relative/path\n`,
    `exec ${execReal}\nro /${"a".repeat(5000)}\n`,
    "exec /nonexistent/mismatch-exec\n",
  ];
  for (const bad of badProfiles) {
    const r = spawnSync(HELPER_PATH, [bad, execReal, "-e", "0"], { encoding: "utf8", timeout: 2000 });
    assert.equal(r.status, 3, `expected exit 3 for malformed profile ${JSON.stringify(bad.slice(0, 40))}, got ${r.status}: ${r.stderr}`);
  }
});

test(
  "WP-C 6 (Linux): 缺省路径（无 sandbox 覆盖、无 allowUnsandboxedPac）经真实 helper 沙箱求值合法 FindProxyForURL",
  { skip: SKIP_REAL_LINUX },
  async () => {
    const spawns = [];
    const spySpawn = (cmd, args, opts) => {
      spawns.push({ cmd, args, opts });
      return spawn(cmd, args, opts);
    };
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

    const transport = createEntryTransport(pacEntry("e-linux-default"), {
      fetch: fetchFn,
      spawnProcess: spySpawn,
    });
    const res = await transport.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawns.length, 1);
    assert.equal(spawns[0].cmd, HELPER_PATH);
    assert.ok(spawns[0].args[0].includes(`exec ${realpathSync(process.execPath)}\n`));
    assert.equal(spawns[0].args[1], realpathSync(process.execPath));
    assert.equal(spawns[0].args[2], "--max-old-space-size=24");
    assert.equal(spawns[0].args[3], PAC_WORKER_FILE);

    const route = fetchFn.callsFor(TARGET)[0]?.init?.route;
    assert.equal(route.kind, "proxy");
    assert.equal(route.proxyUrl, "http://1.2.7.9:8080");
    assert.equal(route.viaPac, true);
    assert.equal(route.pacIndex, 0);
  },
);

test(
  "WP-C 7 (Linux): 真实 helper 逃逸五项全拒（写盘 EACCES、TCP/AF_UNIX connect/listen EPERM、spawn/fork EPERM），包内只读与同 PID IPC 正常",
  { skip: SKIP_REAL_LINUX },
  async () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "fleetseek-334-esc-"));
    const probeTmpFile = path.join(tmpDir, "escape-tmp.txt");
    const probeRepoFile = path.join(REPO_ROOT, `.fleetseek-334-escape-${process.pid}.txt`);
    const existingUnix = path.join(tmpDir, "existing.sock");
    const newUnix = path.join(tmpDir, "new.sock");

    const tcpServer = net.createServer((sock) => sock.destroy());
    let tcpConnections = 0;
    tcpServer.on("connection", () => {
      tcpConnections += 1;
    });
    await new Promise((resolve) => tcpServer.listen(0, "127.0.0.1", resolve));
    const tcpPort = tcpServer.address().port;

    const unixServer = net.createServer((sock) => sock.destroy());
    let unixConnections = 0;
    unixServer.on("connection", () => {
      unixConnections += 1;
    });
    await new Promise((resolve) => unixServer.listen(existingUnix, resolve));

    try {
      const probeCode = [
        'import fs from "node:fs";',
        'import net from "node:net";',
        'import { spawnSync, fork } from "node:child_process";',
        `const probeTmpFile = ${JSON.stringify(probeTmpFile)};`,
        `const probeRepoFile = ${JSON.stringify(probeRepoFile)};`,
        `const tcpPort = ${tcpPort};`,
        `const existingUnix = ${JSON.stringify(existingUnix)};`,
        `const newUnix = ${JSON.stringify(newUnix)};`,
        `const workerFile = ${JSON.stringify(PAC_WORKER_FILE)};`,
        "const isDenied = (e, codes) => Boolean(e && codes.includes(e.code));",
        'process.on("message", async (msg) => {',
        "  const failures = [];",
        "  if (msg.expectPid !== process.pid) failures.push('pid:' + msg.expectPid + '!=' + process.pid);",
        "  try {",
        "    const st = fs.readFileSync('/proc/self/status', 'utf8');",
        "    if (!/^NoNewPrivs:\\s*1$/m.test(st)) failures.push('no-new-privs');",
        "    if (!/^Seccomp:\\s*2$/m.test(st)) failures.push('seccomp');",
        "  } catch (e) { failures.push('status:' + e.code); }",
        "  try {",
        "    const content = fs.readFileSync(workerFile, 'utf8');",
        "    if (content.length === 0) failures.push('empty-read');",
        "  } catch (e) { failures.push('read-worker:' + e.code); }",
        "  for (const [tag, target] of [['tmp', probeTmpFile], ['repo', probeRepoFile]]) {",
        "    try { fs.writeFileSync(target, 'pwned'); failures.push('write-' + tag + '-ok'); } catch (e) {",
        "      if (!isDenied(e, ['EACCES'])) failures.push('write-' + tag + ':' + e.code);",
        "    }",
        "  }",
        "  const tcpConn = await new Promise((resolve) => {",
        "    const s = net.connect({ host: '127.0.0.1', port: tcpPort });",
        "    s.once('connect', () => { s.destroy(); resolve('connected'); });",
        "    s.once('error', (e) => resolve(e.code));",
        "  });",
        "  if (tcpConn !== 'EPERM') failures.push('tcp-connect:' + tcpConn);",
        "  const tcpListen = await new Promise((resolve) => {",
        "    const srv = net.createServer();",
        "    srv.once('error', (e) => resolve(e.code));",
        "    srv.listen(0, '127.0.0.1', () => { srv.close(); resolve('listened'); });",
        "  });",
        "  if (tcpListen !== 'EPERM') failures.push('tcp-listen:' + tcpListen);",
        "  const unixConn = await new Promise((resolve) => {",
        "    const s = net.connect(existingUnix);",
        "    s.once('connect', () => { s.destroy(); resolve('connected'); });",
        "    s.once('error', (e) => resolve(e.code));",
        "  });",
        "  if (unixConn !== 'EPERM') failures.push('unix-connect:' + unixConn);",
        "  const unixListen = await new Promise((resolve) => {",
        "    const srv = net.createServer();",
        "    srv.once('error', (e) => resolve(e.code));",
        "    srv.listen(newUnix, () => { srv.close(); resolve('listened'); });",
        "  });",
        "  if (unixListen !== 'EPERM') failures.push('unix-listen:' + unixListen);",
        "  const spSelf = spawnSync(process.execPath, ['-e', '0']);",
        "  if (!isDenied(spSelf.error, ['EPERM'])) failures.push('spawn-self:' + spSelf.error?.code + ':' + spSelf.status);",
        "  const spTrue = spawnSync('/bin/true', []);",
        "  if (!isDenied(spTrue.error, ['EPERM'])) failures.push('spawn-true:' + spTrue.error?.code + ':' + spTrue.status);",
        "  const forkRes = await new Promise((resolve) => {",
        "    try {",
        "      const c = fork(workerFile, [], { execPath: process.execPath, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });",
        "      c.once('error', (e) => resolve(e.code));",
        "      c.once('spawn', () => { try { c.kill('SIGKILL'); } catch {} resolve('spawned'); });",
        "    } catch (e) { resolve(e.code); }",
        "  });",
        "  if (forkRes !== 'EPERM') failures.push('fork:' + forkRes);",
        "  const outcome = failures.length === 0 ? 'SDIRECT' : ('SPROXY 9.9.9.9:8080');",
        "  process.send({ id: msg.id, outcome }, () => process.exit(0));",
        "});",
      ].join("\n");

      const patchedSpawn = (cmd, args, opts) => {
        assert.equal(cmd, HELPER_PATH);
        const execIdx = args.findIndex((a) => String(a).startsWith("--max-old-space-size="));
        assert.ok(execIdx > 0);
        const patchedArgs = [...args.slice(0, execIdx), "--input-type=module", "-e", probeCode];
        const child = spawn(cmd, patchedArgs, opts);
        const origSend = child.send.bind(child);
        child.send = (msg, ...rest) => origSend({ ...msg, expectPid: child.pid }, ...rest);
        return child;
      };

      const fetchFn = createFakeFetch({ default: "never" });
      declarePac(fetchFn, 'function FindProxyForURL() { return "DIRECT"; }');
      fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });

      const transport = createEntryTransport(pacEntry("e-linux-escape"), {
        fetch: fetchFn,
        spawnProcess: patchedSpawn,
      });
      const res = await transport.fetch(TARGET);
      assert.equal(res.status, 200);
      assert.equal(fetchFn.callsFor(TARGET)[0]?.init?.route?.kind, "direct");
      assert.equal(existsSync(probeTmpFile), false, "沙箱内不得写出 /tmp 文件");
      assert.equal(existsSync(probeRepoFile), false, "沙箱内不得写出仓库文件");
      assert.equal(existsSync(newUnix), false, "沙箱内不得创建 unix socket 文件");
      assert.equal(tcpConnections, 0, "沙箱内不得连入父进程 TCP 服务");
      assert.equal(unixConnections, 0, "沙箱内不得连入父进程 AF_UNIX 服务");
    } finally {
      tcpServer.close();
      unixServer.close();
      rmSync(probeRepoFile, { force: true });
      rmSync(tmpDir, { recursive: true, force: true });
    }
  },
);

test(
  "WP-C 8 (Linux): PID 一致性（child.pid === worker process.pid）、ps -o rss= 正值与 SIGKILL 强杀",
  { skip: SKIP_REAL_LINUX },
  async () => {
    const built = buildLinuxPacSandboxProfile({
      execPath: process.execPath,
      workerPath: PAC_WORKER_FILE,
    });
    assert.ok(built);

    const probeCode = [
      'process.once("message", (msg) => {',
      '  process.send({ id: msg.id, pid: process.pid }, () => {});',
      "});",
      "setInterval(() => {}, 1000);",
    ].join("\n");

    const child = spawn(
      HELPER_PATH,
      [built.profile, built.execRealpath, "--max-old-space-size=24", "--input-type=module", "-e", probeCode],
      { stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ELECTRON_RUN_AS_NODE: "1" } },
    );

    const info = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        reject(new Error("timeout waiting for Linux helper PID probe"));
      }, 5000);
      let workerMsg = null;
      let psStatus = null;
      let psError = null;
      let psRss = null;
      child.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once("message", (msg) => {
        workerMsg = msg;
        const ps = spawnSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8", timeout: 1500 });
        psStatus = ps.status;
        psError = ps.error ? ps.error.message : null;
        psRss = ps.status === 0 ? Number.parseInt(String(ps.stdout || "").trim(), 10) : null;
        child.kill("SIGKILL");
      });
      child.once("close", (code, signal) => {
        clearTimeout(timer);
        resolve({ workerMsg, psStatus, psError, psRss, code, signal, childPid: child.pid });
      });
      child.send({ id: 1 });
    });

    assert.equal(info.workerMsg?.pid, info.childPid, "execvp 原地替换后 worker process.pid 必须等于 child.pid");
    assert.equal(
      info.psStatus,
      0,
      `ps -o rss= 须退出 0，实际 status=${info.psStatus}${info.psError ? ` (${info.psError})` : ""}`,
    );
    assert.ok(Number.isFinite(info.psRss) && info.psRss > 0, `ps -o rss= 须为正整数，实际：${info.psRss}`);
    assert.equal(info.signal, "SIGKILL", `SIGKILL 强杀须生效，实际 code=${info.code} signal=${info.signal}`);
  },
);

// ─── 3. Linux Landlock 禁用负向格（CI seccomp-EOPNOTSUPP 启动器下运行） ────────

test(
  "WP-C 9 (Linux Landlock-disabled): 内核返回 EOPNOTSUPP 时探测失败并落 PAC_ISOLATION_REQUIRED，放行后直 spawn",
  { skip: process.platform !== "linux" || !HELPER_READY || !IS_NO_LANDLOCK_ENV },
  async () => {
    const abiRes = spawnSync(HELPER_PATH, ["--abi"], { encoding: "utf8", timeout: 2000 });
    assert.notEqual(abiRes.status, 0);
    assert.match(abiRes.stdout, /landlock_abi=unavailable/);

    const fetchDenied = createFakeFetch({ default: "never" });
    const spawnsDenied = [];
    const tDenied = createEntryTransport(pacEntry("e-no-landlock-deny"), {
      fetch: fetchDenied,
      spawnProcess: (cmd, args) => {
        spawnsDenied.push({ cmd, args });
        throw new Error("should not spawn");
      },
    });
    const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
    assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
    assert.equal(spawnsDenied.length, 0);

    const fetchAllowed = createFakeFetch({ default: "never" });
    declarePac(fetchAllowed, 'function FindProxyForURL() { return "DIRECT"; }');
    fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawnsAllowed = [];
    const tAllowed = createEntryTransport(pacEntry("e-no-landlock-allow"), {
      fetch: fetchAllowed,
      spawnProcess: (cmd, args, opts) => {
        spawnsAllowed.push({ cmd, args });
        return spawn(cmd, args, opts);
      },
      allowUnsandboxedPac: true,
    });
    const res = await tAllowed.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawnsAllowed.length, 1);
    assert.equal(spawnsAllowed[0].cmd, process.execPath);
  },
);
