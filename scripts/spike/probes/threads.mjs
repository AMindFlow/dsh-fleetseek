// WP-A / #332 / #153 — A9 probe: runtime-created threads after the seccomp filter is
// installed. The main process tries a TCP listen; every runtime-created Worker also
// tries one. All socket attempts must get EPERM, while Worker creation and CPU work
// (clone with CLONE_THREAD; clone3 must have fallen back on ENOSYS) must succeed.
import os from "node:os";
import net from "node:net";
import { Worker } from "node:worker_threads";

function einfo(e) {
  return { code: e && e.code != null ? e.code : null, message: String(e && e.message ? e.message : e).slice(0, 200) };
}

function listenAttempt() {
  return new Promise((resolve) => {
    let settled = false;
    const srv = net.createServer();
    srv.once("error", (e) => {
      if (settled) return;
      settled = true;
      resolve(einfo(e));
    });
    try {
      srv.listen(0, "127.0.0.1", () => {
        if (settled) return;
        settled = true;
        srv.close();
        resolve("LISTENED");
      });
    } catch (e) {
      if (!settled) resolve(einfo(e));
    }
    setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        srv.close();
      } catch {}
      resolve("TIMEOUT");
    }, 1500);
  });
}

const workerCode = [
  'import { parentPort, threadId } from "node:worker_threads";',
  'import net from "node:net";',
  'let outcome = null;',
  'const srv = net.createServer();',
  'srv.once("error", (e) => { outcome = { code: e.code || String(e) }; parentPort.postMessage({ kind: "socket", outcome, threadId }); });',
  'srv.listen(0, "127.0.0.1", () => { outcome = { code: "LISTENED" }; srv.close(); parentPort.postMessage({ kind: "socket", outcome, threadId }); });',
  'setTimeout(() => { if (!outcome) { outcome = { code: "TIMEOUT" }; parentPort.postMessage({ kind: "socket", outcome, threadId }); } }, 1200);',
  'let sum = 0; for (let i = 0; i < 2_000_000; i++) sum += i;',
  'parentPort.postMessage({ kind: "cpu", sum, threadId });',
].join("\n");

function oneWorker() {
  return new Promise((resolve) => {
    let settled = false;
    const msgs = [];
    let w;
    try {
      w = new Worker(workerCode, { eval: true });
    } catch (e) {
      return resolve({ error: einfo(e), msgs });
    }
    w.on("message", (m) => msgs.push(m));
    w.on("error", (e) => {
      if (settled) return;
      settled = true;
      resolve({ error: einfo(e), msgs });
    });
    w.on("exit", (code) => {
      if (settled) return;
      settled = true;
      resolve({ code, msgs });
    });
    setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        w.terminate();
      } catch {}
      resolve({ timeout: true, msgs });
    }, 15000);
  });
}

process.once("message", async (msg) => {
  const out = { cpus: os.cpus().length, threadIdMain: 0 };

  out.mainThreadSocket = await listenAttempt();

  const first = await oneWorker();
  out.firstWorker = {
    code: first.code ?? null,
    error: first.error ?? null,
    socket: (first.msgs.find((m) => m.kind === "socket") || {}).outcome ?? null,
    cpu: (first.msgs.find((m) => m.kind === "cpu") || null),
  };

  const waves = [];
  for (let wave = 0; wave < 2; wave++) {
    const N = 12;
    const t0 = Date.now();
    const results = await Promise.all(Array.from({ length: N }, () => oneWorker()));
    const bad = results.filter((r) => r.code !== 0 || r.error || r.timeout);
    const socketCodes = results.map((r) => {
      const s = (r.msgs.find((m) => m.kind === "socket") || {}).outcome;
      return s ? s.code : null;
    });
    const cpuOk = results.filter((r) => r.msgs.some((m) => m.kind === "cpu" && m.sum > 0)).length;
    waves.push({ wave, workers: N, elapsedMs: Date.now() - t0, completed: results.filter((r) => r.code === 0).length, bad, socketCodes, cpuOk });
  }
  out.waves = waves;

  // Heavy concurrent CPU work with all threads inside the same filter.
  const heavy = await Promise.all(Array.from({ length: 8 }, () => oneWorker()));
  out.heavy = { workers: 8, completed: heavy.filter((r) => r.code === 0).length, bad: heavy.filter((r) => r.code !== 0 || r.error || r.timeout).length };

  process.send({ id: msg.id, result: out }, () => process.exit(0));
});
