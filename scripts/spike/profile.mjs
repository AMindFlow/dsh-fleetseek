// WP-A / #332 / #153 — Linux Landlock permission-surface planner (spike only).
//
// The helper does not guess read paths: the harness enumerates them from the real
// Linux filesystem (realpath per entry) and writes a line-based profile that the
// static helper parses before applying Landlock. The planner is intentionally
// explicit and small; any path that is not listed is unreadable to the worker.
//
// Only filesystem *read* surfaces are listed as `ro`; the only `rw` entries are
// stateless device nodes (/dev/null, /dev/zero). No directory is writable.
import fs from "node:fs";
import path from "node:path";

/** Paths observed via strace of Node 24.22.3 / Electron 44.11.5 startup in the spike. */
export const COMMON_RO = [
  "/usr/lib",
  "/usr/lib64",
  "/lib",
  "/lib64",
  "/usr/share/zoneinfo",
  "/usr/share/locale",
  "/usr/lib/locale",
  "/usr/share/icu",
  "/usr/share/ca-certificates",
  "/etc/ld.so.cache",
  "/etc/ld.so.conf",
  "/etc/ld.so.conf.d",
  "/etc/localtime",
  "/etc/timezone",
  "/etc/nsswitch.conf",
  "/etc/passwd",
  "/etc/group",
  "/etc/ssl/openssl.cnf",
  "/etc/ssl/certs",
  "/etc/ca-certificates",
  "/proc/self",
  "/proc/thread-self",
  "/proc/meminfo",
  "/proc/cpuinfo",
  "/proc/stat",
  "/proc/loadavg",
  "/proc/version_signature",
  "/proc/sys/kernel/osrelease",
  "/proc/sys/kernel/random/boot_id",
  "/sys/fs/cgroup",
  "/sys/devices/system/cpu",
  "/dev/fd",
  "/dev/urandom",
  "/dev/random",
];

export const COMMON_RW = ["/dev/null", "/dev/zero"];

/**
 * realpath normalisation. /proc/self and /dev/fd must stay literal: realpath in
 * the planner would freeze the planner's PID, not the helper/worker's. Same
 * inode after exec (same PID) so the helper opening them is correct.
 */
function normalize(p) {
  if (/^\/proc\/(self|thread-self)(\/|$)/.test(p) || p === "/dev/fd") {
    return fs.existsSync(p) ? p : null;
  }
  try {
    return fs.realpathSync(p);
  } catch {
    return null;
  }
}

export function buildProfile({
  execPath,
  workerPath,
  runtimeRoot,
  extraReadPaths = [],
  packageRoot = "/work",
  osReadPaths = COMMON_RO,
} = {}) {
  const execRealpath = fs.realpathSync(execPath);
  const workerRealpath = fs.realpathSync(workerPath);
  const ro = new Set();
  const addRo = (p) => {
    if (typeof p !== "string" || !p) return;
    const n = normalize(p);
    if (n) ro.add(n);
  };
  for (const p of [...osReadPaths, ...extraReadPaths]) addRo(p);
  addRo(runtimeRoot);
  addRo(path.dirname(execRealpath));
  addRo(execRealpath);
  addRo(packageRoot);
  addRo(path.dirname(workerRealpath));
  addRo(workerRealpath);

  const rw = new Set();
  for (const p of COMMON_RW) {
    const n = normalize(p);
    if (n) rw.add(n);
  }
  for (const p of ro) if (rw.has(p)) ro.delete(p);

  const lines = ["# wp-a-spike profile v1", `exec ${execRealpath}`];
  for (const p of [...ro].sort()) lines.push(`ro ${p}`);
  for (const p of [...rw].sort()) lines.push(`rw ${p}`);
  return {
    text: lines.join("\n") + "\n",
    execRealpath,
    workerRealpath,
    packageRoot: fs.realpathSync(packageRoot),
    readPaths: [...ro].sort(),
    rwPaths: [...rw].sort(),
  };
}
