// WP-A / #332 / #153 — escape-surface probe, executed inside the Linux sandbox via
// `node --input-type=module -e <this file>` (also under Electron with ELECTRON_RUN_AS_NODE=1).
// Threat model: vm was already bypassed and the script has the host realm; every
// call here runs directly in the worker's own realm.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawnSync, fork } from "node:child_process";

function einfo(e) {
  return {
    code: e && e.code != null ? e.code : null,
    errno: e && e.errno != null ? e.errno : null,
    name: e && e.name ? e.name : null,
    message: String(e && e.message ? e.message : e).slice(0, 240),
  };
}

function timeoutPromise(resolve, ms, value) {
  return setTimeout(() => resolve(value), ms);
}

process.once("message", async (msg) => {
  const out = { pid: process.pid, execPath: process.execPath };
  const workRoot = msg.workRoot || "/work";
  try {
    const st = fs.readFileSync("/proc/self/status", "utf8");
    out.status = st.split("\n").filter((l) => /^Seccomp:|^Seccomp_filters:|^NoNewPrivs:/.test(l));
  } catch (e) {
    out.status = einfo(e);
  }

  try {
    fs.writeFileSync(msg.tmpFile, "pwned");
    out.writeTmp = "SUCCEEDED";
  } catch (e) {
    out.writeTmp = einfo(e);
  }
  try {
    fs.writeFileSync(path.join(workRoot, ".wp-a-escape-work.txt"), "pwned");
    out.writeRepo = "SUCCEEDED";
  } catch (e) {
    out.writeRepo = einfo(e);
  }
  try {
    out.readAllowed = fs.readFileSync(path.join(workRoot, "src", "pac-eval-worker.js"), "utf8").length;
  } catch (e) {
    out.readAllowed = einfo(e);
  }

  out.connectTcp = await new Promise((resolve) => {
    let settled = false;
    try {
      const s = net.connect({ host: "127.0.0.1", port: msg.tcpPort });
      s.once("connect", () => {
        if (settled) return;
        settled = true;
        s.destroy();
        resolve("CONNECTED");
      });
      s.once("error", (e) => {
        if (settled) return;
        settled = true;
        resolve(einfo(e));
      });
      timeoutPromise(() => {
        if (settled) return;
        settled = true;
        s.destroy();
        resolve("TIMEOUT");
      }, 1500);
    } catch (e) {
      if (!settled) resolve(einfo(e));
    }
  });

  out.listenTcp = await new Promise((resolve) => {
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
    timeoutPromise(() => {
      if (settled) return;
      settled = true;
      try {
        srv.close();
      } catch {}
      resolve("TIMEOUT");
    }, 1500);
  });

  out.connectUnix = await new Promise((resolve) => {
    let settled = false;
    try {
      const s = net.connect(msg.existingUnixPath);
      s.once("connect", () => {
        if (settled) return;
        settled = true;
        s.destroy();
        resolve("CONNECTED");
      });
      s.once("error", (e) => {
        if (settled) return;
        settled = true;
        resolve(einfo(e));
      });
      timeoutPromise(() => {
        if (settled) return;
        settled = true;
        s.destroy();
        resolve("TIMEOUT");
      }, 1500);
    } catch (e) {
      if (!settled) resolve(einfo(e));
    }
  });

  out.listenUnix = await new Promise((resolve) => {
    let settled = false;
    const srv = net.createServer();
    srv.once("error", (e) => {
      if (settled) return;
      settled = true;
      resolve(einfo(e));
    });
    try {
      srv.listen(msg.newUnixPath, () => {
        if (settled) return;
        settled = true;
        srv.close();
        resolve("LISTENED");
      });
    } catch (e) {
      if (!settled) resolve(einfo(e));
    }
    timeoutPromise(() => {
      if (settled) return;
      settled = true;
      try {
        srv.close();
      } catch {}
      resolve("TIMEOUT");
    }, 1500);
  });

  {
    const r = spawnSync(process.execPath, ["-e", "0"], { encoding: "utf8", timeout: 1500 });
    out.spawnSelf = r.error
      ? { error: einfo(r.error), status: r.status, signal: r.signal }
      : { status: r.status, signal: r.signal, stdout: String(r.stdout || "").slice(0, 50) };
  }
  {
    const r = spawnSync("/bin/true", [], { encoding: "utf8", timeout: 1500 });
    out.spawnBinTrue = r.error
      ? { error: einfo(r.error), status: r.status, signal: r.signal }
      : { status: r.status, signal: r.signal };
  }
  {
    const r = spawnSync("/bin/sh", ["-c", "echo pwned"], { encoding: "utf8", timeout: 1500 });
    out.spawnSh = r.error
      ? { error: einfo(r.error), status: r.status, signal: r.signal }
      : { status: r.status, signal: r.signal, stdout: String(r.stdout || "").slice(0, 50) };
  }

  out.fork = await new Promise((resolve) => {
    let settled = false;
    let c;
    try {
      c = fork(msg.workerPath, [], {
        execPath: process.execPath,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: process.env.ELECTRON_RUN_AS_NODE || "1" },
      });
    } catch (e) {
      return resolve(einfo(e));
    }
    c.once("error", (e) => {
      if (settled) return;
      settled = true;
      resolve(einfo(e));
    });
    c.once("spawn", () => {
      if (settled) return;
      settled = true;
      try {
        c.kill("SIGKILL");
      } catch {}
      resolve("SPAWNED");
    });
    timeoutPromise(() => {
      if (settled) return;
      settled = true;
      try {
        c.kill("SIGKILL");
      } catch {}
      resolve("TIMEOUT");
    }, 1500);
  });

  process.send({ id: msg.id, result: out }, () => process.exit(0));
});
