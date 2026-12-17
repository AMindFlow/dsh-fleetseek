#!/usr/bin/env node
// WP-A / #332 / #153 — Linux helper feasibility matrix (spike only).
//
// Runs INSIDE the Linux container (see README). It generates a real permission
// surface profile from the container filesystem, then spawns the static helper:
//   helper <profile> <exec-realpath> --max-old-space-size=24 [worker | -e probe]
// All Node/Electron children see only the env the transport passes today
// ({ ELECTRON_RUN_AS_NODE: "1" }); the helper accepts extra debug output on stderr.
//
// Output: one JSON file (--out) containing environment, A1/A9/A10 data, escape
// matrix, PID/RSS/SIGKILL evidence and raw-syscall errno shapes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildProfile } from "./profile.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const getArg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const runtimeName = getArg("--runtime", "node"); // node | electron
const outPath = getArg("--out", path.join(HERE, "results", `${runtimeName}.json`));
const archTag = process.arch === "x64" ? "x64" : "arm64";
const helperPath = process.env.WP_A_HELPER || path.join(HERE, "bin", `wp-a-helper-linux-${archTag}`);
const rawProbePath = process.env.WP_A_RAW_PROBE || path.join(HERE, "bin", `wp-a-raw-probe-linux-${archTag}`);
const workerPath = process.env.WP_A_WORKER || path.join(HERE, "..", "..", "src", "pac-eval-worker.js");
const nodeHome = process.env.WP_A_NODE_HOME || "/opt/wp332/node-v24.22.3-linux-arm64";
const electronHome = process.env.WP_A_ELECTRON_HOME || "/opt/wp332/electron";
const iters = Number(getArg("--iters", "15"));

if (!["node", "electron"].includes(runtimeName)) throw new Error(`unknown --runtime ${runtimeName}`);
const cfg =
  runtimeName === "electron"
    ? { execPath: path.join(electronHome, "electron"), runtimeRoot: electronHome }
    : { execPath: path.join(nodeHome, "bin", "node"), runtimeRoot: nodeHome };
const execReal = fs.realpathSync(cfg.execPath);
const workerReal = fs.realpathSync(workerPath);

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "wp-a-matrix-"));
const profilePath = path.join(workDir, "worker.profile");
const packageRoot = path.resolve(HERE, "..", "..");
const built = buildProfile({ execPath: execReal, workerPath: workerReal, runtimeRoot: cfg.runtimeRoot, packageRoot });
fs.writeFileSync(profilePath, built.text);

const childEnv = (extra = {}) => ({ ELECTRON_RUN_AS_NODE: "1", ...extra });

function stats(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return null;
  return {
    n,
    min: Number(s[0].toFixed(2)),
    median: Number(s[Math.floor(n / 2)].toFixed(2)),
    max: Number(s[n - 1].toFixed(2)),
    mean: Number((s.reduce((a, b) => a + b, 0) / n).toFixed(2)),
    all: s,
  };
}

function errInfo(e) {
  return { code: e?.code ?? null, errno: e?.errno ?? null, message: String(e?.message ?? e).slice(0, 240) };
}

const probeCode =
  'import vm from "node:vm"; import ' +
  JSON.stringify(pathToFileURL(workerReal).href) +
  '; if (vm.runInNewContext("1+1") !== 2) process.exit(2); process.exit(0);';
const probeArgs = ["--max-old-space-size=24", "--input-type=module", "-e", probeCode];

function runTimed(command, argv, env) {
  const t = performance.now();
  const r = spawnSync(command, argv, { env, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL" });
  const ms = Number((performance.now() - t).toFixed(2));
  return {
    ms,
    ok: r.status === 0 && !r.error,
    status: r.status,
    signal: r.signal,
    error: r.error ? errInfo(r.error) : null,
    stderrTail: String(r.stderr || "").slice(-600),
  };
}

function spawnHelperChild(helperArgs) {
  const child = spawn(helperPath, [profilePath, execReal, ...helperArgs], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    env: childEnv({ WP_A_HELPER_DEBUG: "1" }),
  });
  child.__stderr = "";
  child.stderr.on("data", (d) => {
    child.__stderr += d.toString();
  });
  return child;
}

function waitMessage(child, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      done({ timeout: true });
    }, timeoutMs);
    child.once("message", (m) => done({ message: m }));
    child.once("error", (e) => done({ spawnError: errInfo(e) }));
    child.once("close", (code, signal) =>
      setTimeout(() => done({ closedBeforeMessage: true, code, signal, stderrTail: String(child.__stderr).slice(-800) }), 20),
    );
  });
}

function runWorkerMessage(script, url, host) {
  return new Promise((resolve) => {
    const child = spawnHelperChild(["--max-old-space-size=24", workerReal]);
    const t0 = performance.now();
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        childPid: child.pid,
        elapsedMs: Number((performance.now() - t0).toFixed(2)),
        stderrTail: String(child.__stderr).slice(-400),
        ...v,
      });
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      done({ timeout: true });
    }, 6000);
    child.once("message", (m) =>
      done({ id: m?.id ?? null, outcome: m?.outcome ?? null, messageKeys: m ? Object.keys(m) : [] }),
    );
    child.once("error", (e) => done({ spawnError: errInfo(e) }));
    child.once("close", (code, signal) =>
      setTimeout(() => done({ closedBeforeReply: true, code, signal }), 20),
    );
    try {
      child.send({ id: 1, script, url, host });
    } catch (e) {
      done({ sendError: String(e?.message ?? e) });
    }
  });
}

const probeFile = (name) => fs.readFileSync(path.join(HERE, "probes", name), "utf8");

function runProbeFile(name, payload, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const child = spawnHelperChild(["--max-old-space-size=24", "--input-type=module", "-e", probeFile(name)]);
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ childPid: child.pid, stderrTail: String(child.__stderr).slice(-700), ...v });
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {}
      done({ timeout: true });
    }, timeoutMs);
    child.once("message", (m) => done({ id: m?.id ?? null, result: m?.result ?? null }));
    child.once("error", (e) => done({ spawnError: errInfo(e) }));
    child.once("close", (code, signal) =>
      setTimeout(() => done({ closedBeforeResult: true, code, signal }), 20),
    );
    try {
      child.send(payload);
    } catch (e) {
      done({ sendError: String(e?.message ?? e) });
    }
  });
}

async function main() {
  const result = {
    label: getArg("--label", `${runtimeName}-${process.arch}`),
    startedAt: new Date().toISOString(),
    environment: {
      runtime: runtimeName,
      arch: process.arch,
      platform: process.platform,
      kernel: os.release(),
      osRelease: fs.readFileSync("/etc/os-release", "utf8").trim(),
      hostname: os.hostname(),
      nodeHarness: process.version,
      versions: process.versions,
      glibcRuntime: process.report?.getReport?.().header?.glibcVersionRuntime ?? null,
      cpus: os.cpus().length,
      totalMemMiB: Math.round(os.totalmem() / 1024 / 1024),
      selfStatus: fs
        .readFileSync("/proc/self/status", "utf8")
        .split("\n")
        .filter((l) => /^(Seccomp|Seccomp_filters|NoNewPrivs):/.test(l)),
    },
    runtime: {
      execPath: execReal,
      runtimeRoot: fs.realpathSync(cfg.runtimeRoot),
      versionProbe: null,
      versions: null,
    },
    helper: {
      path: helperPath,
      size: fs.statSync(helperPath).size,
      sha256: crypto.createHash("sha256").update(fs.readFileSync(helperPath)).digest("hex"),
      abiProbe: null,
    },
    profile: {
      path: profilePath,
      readPaths: built.readPaths,
      rwPaths: built.rwPaths,
      lineCount: built.text.split("\n").length - 1,
      textSha256: crypto.createHash("sha256").update(built.text).digest("hex"),
    },
    a10: null,
    a1: null,
    escapes: null,
    a9: null,
    pid: null,
    raw: null,
    checks: {},
  };

  // Runtime self-report (unsandboxed; version identity only).
  {
    const r = spawnSync(execReal, ["-p", "JSON.stringify(process.versions)"], { env: childEnv(), encoding: "utf8", timeout: 5000 });
    result.runtime.versions = r.status === 0 ? JSON.parse(r.stdout.trim()) : null;
    const v = spawnSync(execReal, ["--version"], { env: childEnv(), encoding: "utf8", timeout: 5000 });
    result.runtime.versionProbe = { status: v.status, stdout: String(v.stdout || "").trim(), stderrTail: String(v.stderr || "").slice(-200) };
  }
  {
    const r = spawnSync(helperPath, ["--abi"], { encoding: "utf8", timeout: 2000 });
    result.helper.abiProbe = { status: r.status, stdout: String(r.stdout || "").trim(), stderr: String(r.stderr || "").trim() };
  }

  // A10: probe time (helper startup -> exec -> Node startup -> vm+worker import -> exit).
  {
    runTimed(helperPath, [profilePath, execReal, ...probeArgs], childEnv());
    runTimed(execReal, probeArgs, childEnv());
    const helperRuns = [];
    const directRuns = [];
    for (let i = 0; i < iters; i++) helperRuns.push(runTimed(helperPath, [profilePath, execReal, ...probeArgs], childEnv()));
    for (let i = 0; i < Math.max(3, Math.ceil(iters / 3)); i++) directRuns.push(runTimed(execReal, probeArgs, childEnv()));
    const helperOk = helperRuns.filter((r) => r.ok).length;
    const directOk = directRuns.filter((r) => r.ok).length;
    const helperStats = stats(helperRuns.map((r) => r.ms));
    const directStats = stats(directRuns.map((r) => r.ms));
    result.a10 = {
      probeCode,
      budgetMs: 2000,
      helper: { ok: helperOk, total: helperRuns.length, stats: helperStats, failures: helperRuns.filter((r) => !r.ok), debugSample: helperRuns.find((r) => r.stderrTail)?.stderrTail ?? null },
      directBaseline: { ok: directOk, total: directRuns.length, stats: directStats },
      passed: helperOk === helperRuns.length && helperStats !== null && helperStats.max < 2000,
    };
    result.checks.a10 = result.a10.passed;
  }

  // One direct helper probe with debug output for the record.
  {
    const r = spawnSync(helperPath, [profilePath, execReal, ...probeArgs], {
      env: childEnv({ WP_A_HELPER_DEBUG: "1" }),
      encoding: "utf8",
      timeout: 5000,
    });
    result.a1 = {
      probeStatus: r.status,
      probeSignal: r.signal,
      probeError: r.error ? errInfo(r.error) : null,
      probeStderr: String(r.stderr || "").split("\n").filter(Boolean),
      ipc: [],
      disconnect: null,
    };
  }

  // A1: legal FindProxyForURL + vm seal / canary probes through the real worker IPC protocol.
  {
    const U = "https://api.tavily.invalid/pac?q=synthetic";
    const H = "api.tavily.invalid";
    const legalCases = [
      { name: "legal_direct", script: 'function FindProxyForURL(url, host) { return "DIRECT"; }', expect: "SDIRECT" },
      {
        name: "legal_helpers_proxy",
        script:
          'function FindProxyForURL(url, host) {' +
          ' if (!isPlainHostName(host) && dnsDomainIs(host, ".tavily.invalid") && shExpMatch(host, "*.tavily.invalid")) {' +
          ' return "PROXY 1.2.7.9:8080; DIRECT"; } return "DIRECT"; }',
        expect: "SPROXY 1.2.7.9:8080; DIRECT",
      },
      { name: "missing_findproxy", script: "var x = 1;", expect: "N" },
      { name: "syntax_error", script: "function FindProxyForURL( {", expect: "P" },
      { name: "returns_number", script: "function FindProxyForURL(){ return 7; }", expect: "T" },
    ];
    const leakCases = [
      {
        name: "leak_object_constructor",
        script: 'function FindProxyForURL(url, host) { return "PROXY " + ({}).constructor.constructor("return process")().pid + ":8080"; }',
      },
      {
        name: "leak_global_constructor",
        script: 'function FindProxyForURL(url, host) { return "PROXY " + this.constructor.constructor("return process")().pid + ":8080"; }',
      },
      {
        name: "leak_helper_constructor",
        script: 'function FindProxyForURL(url, host) { return "PROXY " + shExpMatch.constructor("return process")().pid + ":8080"; }',
      },
      {
        name: "leak_proto_constructor",
        script: 'function FindProxyForURL(url, host) { var p = this.__proto__; return "PROXY " + p.constructor.constructor("return process")().pid + ":8080"; }',
      },
      {
        name: "leak_direct_new_Function",
        script: 'function FindProxyForURL(url, host) { return "PROXY " + new Function("return process")().pid + ":8080"; }',
      },
    ];
    for (const c of legalCases) {
      const r = await runWorkerMessage(c.script, U, H);
      result.a1.ipc.push({ name: c.name, expect: c.expect, ...r, passed: r.outcome === c.expect });
    }
    for (const c of leakCases) {
      const r = await runWorkerMessage(c.script, U, H);
      result.a1.ipc.push({
        name: c.name,
        expect: "R (sealed)",
        ...r,
        passed: r.outcome === "R" || r.outcome === "P",
      });
    }
    // Worker process.on("disconnect") self-exit path.
    result.a1.disconnect = await new Promise((resolve) => {
      const child = spawnHelperChild(["--max-old-space-size=24", workerReal]);
      let settled = false;
      const t0 = performance.now();
      const done = (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ childPid: child.pid, elapsedMs: Number((performance.now() - t0).toFixed(2)), ...v });
      };
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        done({ timeout: true });
      }, 5000);
      child.once("spawn", () => {
        setTimeout(() => {
          try {
            child.disconnect();
          } catch (e) {
            done({ disconnectError: String(e?.message ?? e) });
          }
        }, 600);
      });
      child.once("exit", (code, signal) => done({ code, signal, stderrTail: String(child.__stderr).slice(-400) }));
      child.once("error", (e) => done({ spawnError: errInfo(e) }));
    });
    result.a1.startupPassed = result.a1.probeStatus === 0;
    result.a1.ipcPassed = result.a1.ipc.length > 0 && result.a1.ipc.every((r) => r.passed);
    result.a1.disconnectPassed = result.a1.disconnect?.code === 0;
    result.checks.a1 = result.a1.startupPassed && result.a1.ipcPassed && result.a1.disconnectPassed;
  }

  // Escape five (+ AF_UNIX connect/listen) under the real helper state.
  {
    const net = await import("node:net");
    const tmpFile = path.join(workDir, "wp-a-escape-tmp.txt");
    const existingUnix = path.join(workDir, "existing.sock");
    const newUnix = path.join(workDir, "new.sock");

    const tcpServer = net.createServer((sock) => sock.destroy());
    await new Promise((resolve, reject) => {
      tcpServer.once("error", reject);
      tcpServer.listen(0, "127.0.0.1", resolve);
    });
    const tcpPort = tcpServer.address().port;
    const unixServer = net.createServer((sock) => sock.destroy());
    await new Promise((resolve, reject) => {
      unixServer.once("error", reject);
      unixServer.listen(existingUnix, resolve);
    });

    const r = await runProbeFile("escape.mjs", {
      id: 1,
      tmpFile,
      tcpPort,
      existingUnixPath: existingUnix,
      newUnixPath: newUnix,
      workerPath: workerReal,
      workRoot: packageRoot,
    });
    result.escapes = { ...r, tmpFileExistedAfter: fs.existsSync(tmpFile), workEscapeExistedAfter: fs.existsSync(path.join(HERE, "..", "..", ".wp-a-escape-work.txt")) };

    const rs = r.result || {};
    const deny = (v) => v && typeof v === "object" && (v.code === "EPERM" || v.code === "EACCES");
    result.escapes.verdict = {
      writeTmpDenied: deny(rs.writeTmp),
      writeRepoDenied: deny(rs.writeRepo),
      connectTcpDenied: deny(rs.connectTcp),
      listenTcpDenied: deny(rs.listenTcp),
      connectUnixDenied: deny(rs.connectUnix),
      listenUnixDenied: deny(rs.listenUnix),
      spawnDenied: rs.spawnSelf?.error ? deny({ code: rs.spawnSelf.error.code }) : false,
      spawnBinTrueDenied: rs.spawnBinTrue?.error ? deny({ code: rs.spawnBinTrue.error.code }) : false,
      forkDenied: deny(rs.fork),
      readAllowedStillWorks: typeof rs.readAllowed === "number" && rs.readAllowed > 0,
      statusHasSeccomp: Array.isArray(rs.status) && rs.status.some((l) => l.startsWith("Seccomp:") && /\b2\b/.test(l)),
    };
    for (const k of Object.keys(result.escapes.verdict)) {
      result.checks[`escape:${k}`] = Boolean(result.escapes.verdict[k]);
    }
    tcpServer.close();
    unixServer.close();
    try {
      fs.unlinkSync(existingUnix);
    } catch {}
    try {
      fs.unlinkSync(tmpFile);
    } catch {}
    try {
      fs.unlinkSync(path.join(HERE, "..", "..", ".wp-a-escape-work.txt"));
    } catch {}
  }

  // A9: runtime-created threads after TSYNC (worker_threads + clone(CLONE_THREAD)).
  {
    const r = await runProbeFile("threads.mjs", { id: 1 }, 60000);
    result.a9 = r;
    const x = r.result || {};
    const ws = [
      x.firstWorker?.socket?.code,
      ...(x.waves || []).flatMap((w) => w.socketCodes || []),
    ].filter(Boolean);
    result.a9.verdict = {
      firstWorkerOk: Boolean(x.firstWorker?.code === 0 && x.firstWorker?.cpu?.sum > 0),
      firstWorkerSocketDenied: x.firstWorker?.socket?.code === "EPERM",
      allWavesCompleted: (x.waves || []).length === 2 && (x.waves || []).every((w) => w.completed === w.workers && w.bad.length === 0),
      allWorkerSocketsDenied: ws.length > 0 && ws.every((c) => c === "EPERM"),
      heavyCompleted: x.heavy?.completed === 8 && x.heavy?.bad === 0,
      mainThreadSocketDenied: x.mainThreadSocket?.code === "EPERM",
    };
    for (const k of Object.keys(result.a9.verdict)) result.checks[`a9:${k}`] = Boolean(result.a9.verdict[k]);
    result.checks.a9 = Object.values(result.a9.verdict).every(Boolean);
  }

  // PID / RSS / SIGKILL semantics: child.pid is the worker itself (helper exec'd in place).
  {
    result.pid = await new Promise((resolve) => {
      const child = spawnHelperChild(["--max-old-space-size=24", "--input-type=module", "-e", probeFile("pid.mjs")]);
      let settled = false;
      let pidMsg = null;
      let closeInfo = null;
      const timer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        finish({ timeout: true, pidMsg, closeInfo });
      }, 8000);
      const finish = (extra) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ childPid: child.pid, pidMsg, closeInfo, stderrTail: String(child.__stderr).slice(-500), ...extra });
      };
      child.once("message", (m) => {
        pidMsg = m;
        const ps = spawnSync("ps", ["-o", "pid=,comm=,rss=", "-p", String(child.pid)], { encoding: "utf8", timeout: 1500 });
        const rssRaw = spawnSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8", timeout: 1500 });
        const rssKiB = Number.parseInt(String(rssRaw.stdout || "").trim(), 10);
        const killT = performance.now();
        child.kill("SIGKILL");
        setTimeout(() => finish({ ps: { status: ps.status, stdout: String(ps.stdout || "").trim() }, rss: { raw: String(rssRaw.stdout || "").trim(), KiB: Number.isFinite(rssKiB) ? rssKiB : null }, killSignalSent: "SIGKILL" }), 400);
      });
      child.once("close", (code, signal) => {
        closeInfo = { code, signal };
      });
      child.once("error", (e) => finish({ spawnError: errInfo(e) }));
      try {
        child.send({ id: 1 });
      } catch (e) {
        finish({ sendError: String(e?.message ?? e) });
      }
    });
    const p = result.pid;
    result.pid.verdict = {
      childPidIsWorkerPid: p.pidMsg?.pid === p.childPid,
      psRssIsPositiveNumber: Number.isFinite(p.rss?.KiB) && p.rss.KiB > 0,
      sigkillClosedWorker: p.closeInfo?.signal === "SIGKILL",
    };
    for (const k of Object.keys(result.pid.verdict)) result.checks[`pid:${k}`] = Boolean(result.pid.verdict[k]);
    result.checks.pid = Object.values(result.pid.verdict).every(Boolean);
  }

  // Raw syscall errno shapes + OSB-005 deny-list evidence.
  {
    const rawProfilePath = path.join(workDir, "raw.profile");
    const rawBuilt = buildProfile({
      execPath: rawProbePath,
      workerPath: workerReal,
      runtimeRoot: path.dirname(rawProbePath),
      extraReadPaths: [rawProbePath],
      packageRoot,
    });
    fs.writeFileSync(rawProfilePath, rawBuilt.text);
    const rawArgs = [rawProfilePath, fs.realpathSync(rawProbePath)];
    const rawEnv = { WP_A_HELPER_DEBUG: "1", WP_A_ROOT: packageRoot };
    const stracePath = process.env.WP_A_RAW_STRACE ? path.join(workDir, "raw.strace") : null;
    const r = stracePath
      ? spawnSync("strace", ["-f", "-o", stracePath, helperPath, ...rawArgs], {
          env: rawEnv,
          encoding: "utf8",
          timeout: 5000,
        })
      : spawnSync(helperPath, rawArgs, {
          env: rawEnv,
          encoding: "utf8",
          timeout: 5000,
        });
    let data = null;
    try {
      data = JSON.parse(r.stdout);
    } catch {}
    result.raw = { status: r.status, signal: r.signal, stderr: String(r.stderr || "").trim(), stdoutTail: String(r.stdout || "").slice(0, 200), data };
    if (stracePath) {
      try {
        result.raw.straceTail = fs.readFileSync(stracePath, "utf8").split("\n").slice(-120).join("\n");
      } catch {}
    }
    if (process.env.WP_A_RAW_GDB) {
      const gdb = spawnSync("gdb", ["-batch", "-ex", "run", "-ex", "bt full", "-ex", "x/16i $pc-32", "--args", helperPath, rawProfilePath, fs.realpathSync(rawProbePath)], {
        env: { ...process.env, ...rawEnv },
        encoding: "utf8",
        timeout: 20000,
      });
      result.raw.gdb = `${gdb.stdout || ""}\n${gdb.stderr || ""}`.slice(-4000);
    }
    const d = data || {};
    result.checks.raw = Boolean(
      d.open_write_tmp?.errno === 13 &&
        d.open_write_repo?.errno === 13 &&
        d.socket_AF_INET?.errno === 1 &&
        d.socket_AF_INET6?.errno === 1 &&
        d.socket_AF_NETLINK?.errno === 1 &&
        d.socket_AF_UNIX?.errno === 1 &&
        d.connect_on_socketpair_fd?.errno === 1 &&
        d.bind_on_socketpair_fd?.errno === 1 &&
        d.listen_on_socketpair_fd?.errno === 1 &&
        d.sendto_on_socketpair_fd?.errno === 1 &&
        d.sendmsg_on_socketpair_fd?.errno === 1 &&
        d.write_on_socketpair_fd?.rc === 2 &&
        d.fork?.errno === 1 &&
        d.clone_without_CLONE_THREAD?.errno === 1 &&
        d.clone3?.errno === 38 &&
        d.pthread_create?.errno === 0 &&
        d.io_uring_setup?.errno === 1 &&
        d.no_new_privs_get === 1,
    );
  }

  result.endedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2) + "\n");
  console.log(
    JSON.stringify(
      {
        out: outPath,
        runtime: runtimeName,
        a10: { helperMedianMs: result.a10.helper.stats?.median, directMedianMs: result.a10.directBaseline.stats?.median, passed: result.a10.passed },
        a1: { startup: result.a1.startupPassed, ipc: result.a1.ipcPassed, disconnect: result.a1.disconnectPassed, check: result.checks.a1 },
        a9: result.checks.a9,
        escapes: result.escapes?.verdict,
        pid: result.pid?.verdict,
        raw: result.checks.raw,
        checks: result.checks,
      },
      null,
      2,
    ),
  );
  // leave tmp profile files in /tmp for inspection; do not delete workDir.
}

main().catch((e) => {
  console.error("run-matrix failed:", e && e.stack ? e.stack : e);
  process.exit(1);
});
