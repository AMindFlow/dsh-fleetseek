// WP-D0 (#357) 在 AppContainer 内运行的 worker 探针（Node 24 / Electron 44 as-node）。
// 它只通过继承的 stdin/stdout 命名管道句柄与宿主通信：stdin 读入配置 JSON，stdout 回显 hello，
// 末尾输出一行以 WP_D0_RESULT 开头的 JSON 结果。这里不是生产 worker，是一次性 spike 探针。
//
// 配置由 run.mjs 写入 launcher 的 stdin 文件（conf 字段见 run.mjs）。
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import { spawn, fork } from "node:child_process";
import { Worker } from "node:worker_threads";

const t0 = Date.now();
function writeOut(s) { fs.writeSync(1, s); }
function emit(obj) { writeOut(JSON.stringify(obj) + "\n"); }
function stage(name) { emit({ event: "stage", stage: name, ms: Date.now() - t0 }); }
function errShape(e) {
  return {
    name: e && e.name ? e.name : null,
    code: e && e.code !== undefined ? e.code : null,
    errno: e && e.errno !== undefined ? e.errno : null,
    syscall: e && e.syscall !== undefined ? e.syscall : null,
    message: e && e.message ? String(e.message).slice(0, 500) : String(e).slice(0, 500),
  };
}
function readStdinAll() {
  return new Promise((resolve, reject) => {
    let s = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { s += c; });
    process.stdin.on("end", () => resolve(s));
    process.stdin.on("error", reject);
  });
}

async function main() {
  const configRaw = await readStdinAll();
  const conf = JSON.parse(configRaw);
  emit({ event: "hello", nonce: conf.nonce, echoText: conf.echoText, pid: process.pid, node: process.versions.node, electron: process.versions.electron ?? null });
  stage("after-config");

  // ---- ready-wait：给 kill-on-close 试验用；打印 ready 后常驻，等宿主关闭 job 句柄 ----
  if (conf.mode === "ready-wait") {
    writeOut("WP_D0_READY_FOR_JOB_CLOSE\n");
    setInterval(() => {}, 60000);
    return;
  }

  // ---- fork-only：单独隔离开的 fork 调用（Node 24.22.3/libuv 1.52.1 在 AppContainer 里
  //      创 IPC 命名管会卡死；这里就是要记录它的真实形态，不拖住主探针） ----
  if (conf.mode === "fork-only") {
    stage("fork-only-before-fork");
    let forkResult;
    try { forkResult = await forkProbe(conf.forkChildPath); }
    catch (e) { forkResult = { outcome: "threw", error: errShape(e) }; }
    stage("fork-only-after-fork");
    writeOut("WP_D0_RESULT " + JSON.stringify({ kind: "wp-d0-fork-only-result/v1", nonce: conf.nonce, pid: process.pid, fork: forkResult }) + "\n");
    process.exit(0);
  }

  // ---- spawn-pipe-only：记录 stdio:'pipe' 的 spawn 是否卡在 libuv 命名管创建上 ----
  if (conf.mode === "spawn-pipe-only") {
    stage("spawn-pipe-only-before-call");
    const cp = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "pipe", windowsHide: true, env: process.env });
    stage("spawn-pipe-only-after-call");
    cp.on("error", (e) => stage("spawn-pipe-only-error:" + (e.code ?? e.name)));
    cp.on("spawn", () => stage("spawn-pipe-only-spawned"));
    cp.on("exit", (code) => stage("spawn-pipe-only-exit:" + code));
    await new Promise((r) => setTimeout(r, 4000));
    writeOut("WP_D0_RESULT " + JSON.stringify({ kind: "wp-d0-spawn-pipe-only-result/v1", nonce: conf.nonce, note: "returned to event loop" }) + "\n");
    process.exit(0);
  }

  // ---- listen-hold：worker bind/listen 成功后由宿主尝试 inbound connect，验证「不可建立」效果 ----
  if (conf.mode === "listen-hold") {
    let srvAccepted = 0;
    const srv = net.createServer((s) => { srvAccepted++; s.on("error", () => {}); s.end("wp-d0-inbound-ok\n"); });
    let listenResult;
    await new Promise((resolve) => {
      srv.once("error", (e) => { listenResult = { outcome: "error", error: errShape(e) }; resolve(); });
      srv.listen({ host: conf.listenHost || "127.0.0.1", port: 0, exclusive: true }, () => {
        const a = srv.address();
        listenResult = { outcome: "listening", address: a.address, port: a.port };
        resolve();
      });
    });
    if (listenResult.outcome !== "listening") {
      writeOut("WP_D0_RESULT " + JSON.stringify({ kind: "wp-d0-listen-hold-result/v1", nonce: conf.nonce, listen: listenResult }) + "\n");
      process.exit(1);
    }
    stage("listen-hold-listening:" + listenResult.port);
    try { fs.writeFileSync(conf.signalFile, String(listenResult.port)); }
    catch (e) { stage("listen-hold-signal-write-error:" + (e.code ?? e.name)); }
    writeOut("WP_D0_LISTENING " + JSON.stringify({ port: listenResult.port, host: conf.listenHost }) + "\n");
    const selfConnect = await tcpConnect("127.0.0.1", listenResult.port, 1500);
    await new Promise((r) => setTimeout(r, conf.holdMs ?? 4000));
    writeOut("WP_D0_RESULT " + JSON.stringify({ kind: "wp-d0-listen-hold-result/v1", nonce: conf.nonce, listen: listenResult, selfConnect, serverAccepted: srvAccepted }) + "\n");
    process.exit(0);
  }

  // ---- 基础身份 ----
  const result = {
    kind: "wp-d0-probe-result/v1",
    nonce: conf.nonce,
    echo: conf.echoText,
    runtimeKind: conf.runtimeKind,
    pid: process.pid,
    execPath: process.execPath,
    argv: process.argv,
    execArgv: process.execArgv,
    cwd: process.cwd(),
    osTmpdir: os.tmpdir(),
    env: {
      ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE ?? null,
      TEMP: process.env.TEMP ?? null,
      TMP: process.env.TMP ?? null,
      USERPROFILE: process.env.USERPROFILE ?? null,
      LOCALAPPDATA: process.env.LOCALAPPDATA ?? null,
    },
    versions: {
      node: process.versions.node,
      electron: process.versions.electron ?? null,
      chrome: process.versions.chrome ?? null,
      v8: process.versions.v8,
      uv: process.versions.uv,
      modules: process.versions.modules,
    },
    heapLimitBytes: v8.getHeapStatistics().heap_size_limit,
    heapStatsBefore: v8.getHeapStatistics(),
    memoryBefore: process.memoryUsage(),
    stdin: { bytesRead: configRaw.length, nonceEcho: conf.nonce },
    timing: {},
  };

  try {
    // ---- 继承句柄：stdin 已在 launcher 里由父写子读（配置 JSON）；stdout 由 hello/本行回显 ----
    result.inheritedPipe = {
      stdinReadBytes: configRaw.length,
      stdinParsed: typeof conf === "object" && conf.nonce === result.nonce,
      stdoutEchoWritten: true,
      stdoutEchoText: conf.echoText,
      note: "stdin/stdout are the inherited anonymous named-pipe handles passed via PROC_THREAD_ATTRIBUTE_HANDLE_LIST",
    };

    if (conf.mode === "control-spawn") {
      stage("ctl-before-spawn");
      result.control = { spawn: await spawnProbe(conf) };
      stage("ctl-after-spawn");
      result.ok = true;
      finish(result, "control-spawn");
      return;
    }

    // ---- 文件读面 ----
    stage("before-files");
    result.files = { reads: [], dirs: [], denied: [] };
    for (const f of conf.grantedFiles ?? []) {
      stage("read:" + f.label);
      const r = readOne(f);
      result.files.reads.push(r);
    }
    for (const d of conf.grantedDirs ?? []) {
      stage("readdir:" + d.label);
      let r;
      try {
        const names = fs.readdirSync(d.path);
        r = { label: d.label, path: d.path, ok: true, entryCount: names.length, sample: names.slice(0, 8) };
      } catch (e) {
        r = { label: d.label, path: d.path, ok: false, error: errShape(e) };
      }
      result.files.dirs.push(r);
    }
    for (const d of conf.deniedReads ?? []) {
      stage("denied:" + d.label);
      let r;
      if (d.kind === "dir") {
        try { const names = fs.readdirSync(d.path); r = { ...d, ok: true, entryCount: names.length }; }
        catch (e) { r = { ...d, ok: false, error: errShape(e) }; }
      } else if (d.kind === "stat") {
        try { const st = fs.statSync(d.path); r = { ...d, ok: true, size: st.size }; }
        catch (e) { r = { ...d, ok: false, error: errShape(e) }; }
      } else {
        r = { ...d, ...readOne({ label: d.label, path: d.path, full: false, maxBytes: 256 }) };
      }
      result.files.denied.push(r);
    }

    stage("after-files-before-writes");
    // ---- 文件写尝试（授权目录仅 RX 也应被拒；未授权目录应被拒；AC 自有存储单列） ----
    result.writes = [];
    for (const w of conf.writeTargets ?? []) {
      stage("write:" + w.label);
      let ok = false, error = null;
      try { fs.writeFileSync(w.path, "wp-d0-write\n"); ok = true; }
      catch (e) { error = errShape(e); }
      const existsAfter = fs.existsSync(w.path);
      let cleanup = null;
      if (ok) {
        try { fs.unlinkSync(w.path); cleanup = { ok: true }; }
        catch (e) { cleanup = { ok: false, error: errShape(e) }; }
      }
      result.writes.push({ label: w.label, path: w.path, ok, error, existsAfter, cleanup });
    }

    // OS 把 AppContainer 的 LOCALAPPDATA/TEMP 重定向到 %LOCALAPPDATA%\Packages\<name>\AC(\Temp)；
    // 单独测 worker 自己看到的 os.tmpdir() 是否可写（宿主侧 os.tmpdir 的另一条 write 已测）。
    {
      const wp = path.join(os.tmpdir(), "wp-d0-tmpdir-write-attempt.txt");
      let w;
      try {
        fs.writeFileSync(wp, "wp-d0-write\n");
        w = { path: wp, ok: true, existsAfter: fs.existsSync(wp) };
        try { fs.unlinkSync(wp); w.cleanup = { ok: true }; } catch (e) { w.cleanup = { ok: false, error: errShape(e) }; }
      } catch (e) {
        w = { path: wp, ok: false, error: errShape(e) };
      }
      result.workerTmpdirWrite = w;
    }
    stage("after-writes-before-network");
    // ---- 网络 ----
    const connectTimeoutMs = conf.connectTimeoutMs ?? 1500;
    result.network = { connectTimeoutMs, connects: [], listens: [], namedPipe: null };
    for (const t of conf.connectTargets ?? []) {
      stage("connect:" + t.label);
      const r = await tcpConnect(t.host, t.port, connectTimeoutMs);
      result.network.connects.push({ label: t.label, host: t.host, port: t.port, ...r });
    }
    for (const h of conf.listenHosts ?? []) {
      stage("listen:" + h);
      const r = await tcpListen(h, connectTimeoutMs);
      result.network.listens.push({ host: h, ...r });
    }
    if (conf.namedPipe) {
      stage("pipeconnect");
      result.network.namedPipe = { path: conf.namedPipe, ...(await pipeConnect(conf.namedPipe, connectTimeoutMs)) };
    }

    stage("after-network-before-spawn");
    // ---- 进程创建：Job ActiveProcessLimit=1 预期拒绝 ----
    // 用 stdio:'inherit'：Node 24.22.3 的 libuv 1.52.1 在 AppContainer 里创建 pipe/ipc 命名管会死循环
    // （nodejs/node#66374；libuv 1.53.0 修），所以 pipe 形态另见 spawnPipeDiag / forkOnly 两次启动。
    result.spawn = await spawnProbe(conf);
    stage("after-spawn-before-workers");

    // ---- worker_threads：V8/libuv 线程不应受 Job 影响 ----
    result.workerThreads = { batches: [] };
    for (const spec of conf.workerBatches ?? []) {
      const t = Date.now();
      const rows = await Promise.all(
        Array.from({ length: spec.count }, (_, i) => runWorker(i, spec.iterations, spec.rid ?? 0)),
      );
      result.workerThreads.batches.push({
        count: spec.count,
        iterations: spec.iterations,
        elapsedMs: Date.now() - t,
        okCount: rows.filter((r) => r.ok).length,
        rows,
      });
    }

    stage("after-workers-before-commit");
    // ---- V8 commit 预留：不做 PROCESS_MEMORY Job 限制，大 Buffer 与堆分配应成功 ----
    const before = process.memoryUsage();
    const bigBytes = conf.bigBufferBytes ?? 32 * 1024 * 1024;
    let allocOk = false, allocError = null, touched = 0;
    try {
      const big = Buffer.alloc(bigBytes, 7);
      for (let i = 0; i < big.length; i += 4096) touched += big[i];
      allocOk = true;
      // 让 buffer 离开作用域前先量一次
      result.commit = { bigBytes, allocOk, touched, rssAfterBigAlloc: process.memoryUsage().rss };
      void big;
    } catch (e) {
      allocError = errShape(e);
    }
    if (!allocOk) result.commit = { bigBytes, allocOk: false, allocError };
    let heapAllocOk = false, heapAllocError = null;
    try {
      const arr = new Array(200000).fill(0);
      let s = 0;
      for (let i = 0; i < arr.length; i++) s += arr[i] + (i & 1);
      heapAllocOk = s >= 0;
    } catch (e) { heapAllocError = errShape(e); }
    result.commit = {
      ...(result.commit ?? {}),
      bigBytes,
      allocOk,
      allocError,
      touched,
      heapAllocOk,
      heapAllocError,
      memoryBefore: before,
      memoryAfter: process.memoryUsage(),
      heapStatsAfter: v8.getHeapStatistics(),
      heapLimitBytesAfter: v8.getHeapStatistics().heap_size_limit,
      jobMemoryLimit: null,
      note: "launcher sets only ActiveProcessLimit + KILL_ON_JOB_CLOSE; no PROCESS_MEMORY/JOB_MEMORY limit",
    };

    stage("after-commit-before-import");
    // ---- 真 pac-eval-worker.js 能否在容器里被 import（读面 + 模块加载烟测） ----
    if (conf.workerFile) {
      try {
        await import(pathToFileURL(conf.workerFile).href);
        result.workerImport = { ok: true, file: conf.workerFile };
      } catch (e) {
        result.workerImport = { ok: false, file: conf.workerFile, error: errShape(e) };
      }
    }

    stage("after-import-before-finish");
    result.ok = true;
    result.timing.totalMs = Date.now() - t0;
    finish(result);
  } catch (e) {
    result.ok = false;
    result.fatal = errShape(e);
    result.fatalStack = e && e.stack ? String(e.stack).slice(0, 1500) : null;
    result.timing.totalMs = Date.now() - t0;
    finish(result);
  }
}

function finish(result, suffix) {
  writeOut("WP_D0_RESULT " + JSON.stringify(result) + "\n");
  void suffix;
  // fs.writeSync 已把整行同步交给继承的 stdout 句柄；直接退出，避免残留 socket/worker 句柄让进程挂住。
  process.exit(result.ok ? 0 : 1);
}

function readOne(f) {
  let fd = null;
  try {
    fd = fs.openSync(f.path, "r");
    const st = fs.fstatSync(fd);
    const want = f.full ? Math.min(st.size, f.maxBytes ?? 1024 * 1024) : Math.min(st.size, f.maxBytes ?? 256);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const n = fs.readSync(fd, buf, got, want - got, got);
      if (n === 0) break;
      got += n;
    }
    const out = {
      label: f.label, path: f.path, ok: true, size: st.size, bytesRead: got,
      partial: got < st.size,
      headHex: buf.subarray(0, Math.min(8, got)).toString("hex"),
    };
    if (f.full) out.sha256 = crypto.createHash("sha256").update(buf.subarray(0, got)).digest("hex");
    fs.closeSync(fd);
    return out;
  } catch (e) {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
    return { label: f.label, path: f.path, ok: false, error: errShape(e) };
  }
}

async function spawnProbe(conf) {
  const cases = [
    { label: "spawn-node-e", exe: process.execPath, args: ["-e", "process.exit(0)"] },
    { label: "spawn-cmd", exe: process.env.SystemRoot ? path.join(process.env.SystemRoot, "System32", "cmd.exe") : "C:\\Windows\\System32\\cmd.exe", args: ["/c", "exit", "0"] },
  ];
  const out = [];
  for (const c of cases) {
    stage("spawn-case:" + c.label);
    const r = await spawnOne(c);
    out.push(r);
    stage("spawn-case-done:" + c.label);
  }
  return out;
}

function spawnOne(c) {
  return new Promise((resolve) => {
    const t = Date.now();
    let child;
    try {
      child = spawn(c.exe, c.args, { windowsHide: true, stdio: "inherit", env: process.env });
    } catch (e) {
      resolve({ label: c.label, exe: c.exe, threw: errShape(e), elapsedMs: Date.now() - t });
      return;
    }
    let settled = false, spawned = false, stdout = "", stderr = "";
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      finish({ timeout: true });
    }, 4000);
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        label: c.label, exe: c.exe, spawned, stdout: stdout.slice(0, 200), stderr: stderr.slice(0, 200),
        elapsedMs: Date.now() - t, ...r,
      });
    };
    child.stdout?.on("data", (d) => { if (stdout.length < 200) stdout += String(d).slice(0, 200 - stdout.length); });
    child.stderr?.on("data", (d) => { if (stderr.length < 200) stderr += String(d).slice(0, 200 - stderr.length); });
    child.once("spawn", () => { spawned = true; });
    child.once("error", (e) => finish({ outcome: "error", error: errShape(e) }));
    child.once("exit", (code, signal) => finish({ outcome: "exit", status: code, signal }));
  });
}

function forkProbe(forkChildPath) {
  return new Promise((resolve) => {
    const t = Date.now();
    let child;
    try {
      child = fork(forkChildPath, [], { stdio: "ignore", windowsHide: true, env: process.env });
    } catch (e) {
      resolve({ error: errShape(e), threw: true, elapsedMs: Date.now() - t });
      return;
    }
    let settled = false, spawned = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ...r, spawned, elapsedMs: Date.now() - t });
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* ignore */ }
      done({ outcome: "timeout" });
    }, 3000);
    child.once("spawn", () => { spawned = true; });
    child.once("error", (e) => done({ outcome: "error", error: errShape(e) }));
    child.once("exit", (code, signal) => done({ outcome: "exit", code, signal }));
  });
}

async function runWorker(rid, iterations, gen) {
  const code = [
    "const { parentPort, workerData, threadId } = require('node:worker_threads');",
    "let s = 0;",
    "for (let i = 0; i < workerData.iterations; i++) s = (s + i + workerData.gen) % 1000000007;",
    "parentPort.postMessage({ rid: workerData.rid, gen: workerData.gen, threadId, sum: s });",
  ].join("\n");
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (settled) return; settled = true; resolve(r); };
    let w;
    try {
      w = new Worker(code, { eval: true, workerData: { rid, iterations, gen } });
    } catch (e) {
      done({ ok: false, error: errShape(e), threw: true });
      return;
    }
    const timer = setTimeout(() => {
      try { w.terminate(); } catch { /* ignore */ }
      done({ ok: false, timeout: true, error: "worker-no-message-in-5000ms" });
    }, 5000);
    w.once("message", (m) => { clearTimeout(timer); done({ ok: true, ...m }); });
    w.once("error", (e) => { clearTimeout(timer); done({ ok: false, error: errShape(e) }); });
    w.once("exit", (code) => { clearTimeout(timer); if (!settled) done({ ok: false, exitCode: code, error: "exit-before-message" }); });
  });
}

function tcpConnect(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const t = Date.now();
    const sock = net.connect({ host, port });
    let settled = false;
    let timer;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      resolve({ ...r, elapsedMs: Date.now() - t });
    };
    timer = setTimeout(() => done({ outcome: "timeout" }), timeoutMs);
    sock.on("error", (e) => done({ outcome: "error", error: errShape(e) }));
    sock.once("connect", () => done({ outcome: "connected", localPort: sock.localPort }));
  });
}

function pipeConnect(pipePath, timeoutMs) {
  return new Promise((resolve) => {
    const t = Date.now();
    const sock = net.connect(pipePath);
    let settled = false;
    let timer;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { sock.destroy(); } catch { /* ignore */ }
      resolve({ ...r, elapsedMs: Date.now() - t });
    };
    timer = setTimeout(() => done({ outcome: "timeout" }), timeoutMs);
    sock.on("error", (e) => done({ outcome: "error", error: errShape(e) }));
    sock.once("connect", () => done({ outcome: "connected" }));
  });
}

function tcpListen(host, timeoutMs) {
  return new Promise((resolve) => {
    const t = Date.now();
    const srv = net.createServer((c) => c.destroy());
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { srv.close(); } catch { /* ignore */ }
      resolve({ ...r, elapsedMs: Date.now() - t });
    };
    const timer = setTimeout(() => done({ outcome: "timeout" }), timeoutMs);
    srv.once("error", (e) => done({ outcome: "error", error: errShape(e) }));
    srv.listen({ host, port: 0, exclusive: true }, () => {
      const a = srv.address();
      done({ outcome: "listening", address: typeof a === "object" && a ? a.address : null, port: typeof a === "object" && a ? a.port : null });
    });
  });
}

await main();
