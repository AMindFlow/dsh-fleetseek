// WP-C / #334 (Refs #153) — Linux PAC worker Landlock + seccomp sandbox runtime module (OSB-005/007).
//
// 运行时零 npm 依赖，只使用 Node 内置模块。
// 提供：
//   - resolveLinuxSandboxHelperPath(arch): 解析随包分发的静态 helper 路径（仅 x64 / arm64）。
//   - buildLinuxPacSandboxProfile(...): 枚举 Linux 最小只读面与设备写面，生成行式内联 profile。
//   - defaultLinuxProbe(...): 以最小隔离探针同步验证 helper + Landlock + seccomp 可用性。

import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_PAC_WORKER_PATH = fileURLToPath(new URL("./pac-eval-worker.js", import.meta.url));
const LINUX_SANDBOX_PROBE_TIMEOUT_MS = 2000;
const LINUX_PAC_WORKER_HEAP_LIMIT_MB = 24;

const HELPER_URL_BY_ARCH = Object.freeze({
  x64: new URL("./linux-sandbox/helper-linux-x64", import.meta.url),
  arm64: new URL("./linux-sandbox/helper-linux-arm64", import.meta.url),
});

/** WP-A strace 实测 Node 24 / Electron 44 启动所需的系统只读路径清单（OSB-005）。 */
export const LINUX_COMMON_RO = Object.freeze([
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
]);

/** 唯一放行写的无状态设备节点（绝不放行任何普通目录或文件写）。 */
export const LINUX_COMMON_RW = Object.freeze(["/dev/null", "/dev/zero"]);

function hasUnsafeProfileChars(value) {
  return typeof value !== "string" || value.length === 0 || /[\0\r\n]|^[ \t]|[ \t]$/.test(value);
}

function isProcSelfOrDevFd(p) {
  return /^\/proc\/(self|thread-self)(\/|$)/.test(p) || p === "/dev/fd";
}

/**
 * realpath 归一化：/proc/self、/proc/thread-self 与 /dev/fd 必须保持字面值
 * （在父进程解析 realpath 会把父 PID 冻结进规则；helper 原地 exec 后保持同一 PID）。
 */
function normalizeProfilePath(p, realpathFn, existsFn) {
  if (hasUnsafeProfileChars(p)) return null;
  if (isProcSelfOrDevFd(p)) {
    try {
      return existsFn(p) ? p : null;
    } catch {
      return null;
    }
  }
  try {
    const resolved = realpathFn(p);
    return hasUnsafeProfileChars(resolved) ? null : resolved;
  } catch {
    return null;
  }
}

/**
 * 解析随包分发的静态 Linux helper 二进制路径（不依赖 PATH）。
 * 仅支持 x64 与 arm64；其余架构返回 null（回落直 spawn + OSB-004 默认拒绝）。
 */
export function resolveLinuxSandboxHelperPath(arch = process.arch) {
  if (typeof arch !== "string" || !Object.hasOwn(HELPER_URL_BY_ARCH, arch)) return null;
  return fileURLToPath(HELPER_URL_BY_ARCH[arch]);
}

/**
 * 构造 Linux helper 内联权限面 profile（OSB-005）。
 * 路径包含控制字符或无法解析 realpath 时返回 null，由调用方安全回退。
 */
export function buildLinuxPacSandboxProfile({
  execPath = process.execPath,
  workerPath = DEFAULT_PAC_WORKER_PATH,
  realpathFn = realpathSync,
  existsFn = existsSync,
} = {}) {
  if (hasUnsafeProfileChars(execPath) || hasUnsafeProfileChars(workerPath)) return null;
  let execRealpath;
  let workerRealpath;
  try {
    execRealpath = realpathFn(execPath);
    workerRealpath = realpathFn(workerPath);
  } catch {
    return null;
  }
  if (hasUnsafeProfileChars(execRealpath) || hasUnsafeProfileChars(workerRealpath)) return null;

  const execDirRealpath = path.dirname(execRealpath);
  const workerDirRealpath = path.dirname(workerRealpath);
  const packageRootRealpath = path.dirname(workerDirRealpath);
  if (
    hasUnsafeProfileChars(execDirRealpath) ||
    hasUnsafeProfileChars(workerDirRealpath) ||
    hasUnsafeProfileChars(packageRootRealpath)
  ) {
    return null;
  }

  const ro = new Set();
  for (const p of LINUX_COMMON_RO) {
    const normalized = normalizeProfilePath(p, realpathFn, existsFn);
    if (normalized) ro.add(normalized);
  }
  for (const p of [execRealpath, execDirRealpath, workerRealpath, workerDirRealpath, packageRootRealpath]) {
    ro.add(p);
  }

  const rw = new Set();
  for (const p of LINUX_COMMON_RW) {
    const normalized = normalizeProfilePath(p, realpathFn, existsFn);
    if (normalized) rw.add(normalized);
  }
  for (const p of rw) ro.delete(p);

  const readPaths = [...ro].sort();
  const rwPaths = [...rw].sort();
  const lines = ["# dsh-fleetseek linux pac sandbox profile v1", `exec ${execRealpath}`];
  for (const p of readPaths) lines.push(`ro ${p}`);
  for (const p of rwPaths) lines.push(`rw ${p}`);

  return {
    profile: `${lines.join("\n")}\n`,
    execRealpath,
    workerRealpath,
    packageRootRealpath,
    readPaths,
    rwPaths,
  };
}

/**
 * 在真实 Linux helper（Landlock + seccomp）下同步执行最小能力探针（OSB-007）。
 * 失败（helper 缺失、内核无 Landlock / EOPNOTSUPP、运行时无法完成最小加载）返回 false。
 */
export function defaultLinuxProbe({ sandboxExecPath, profile, execRealpath, workerPath } = {}) {
  if (
    typeof sandboxExecPath !== "string" ||
    sandboxExecPath.length === 0 ||
    !existsSync(sandboxExecPath) ||
    typeof profile !== "string" ||
    profile.length === 0 ||
    typeof execRealpath !== "string" ||
    execRealpath.length === 0 ||
    typeof workerPath !== "string" ||
    workerPath.length === 0
  ) {
    return false;
  }
  const workerHref = pathToFileURL(workerPath).href;
  const probeCode = `import vm from "node:vm"; import ${JSON.stringify(workerHref)}; if (vm.runInNewContext("1+1") !== 2) process.exit(2); process.exit(0);`;
  try {
    execFileSync(
      sandboxExecPath,
      [
        profile,
        execRealpath,
        `--max-old-space-size=${LINUX_PAC_WORKER_HEAP_LIMIT_MB}`,
        "--input-type=module",
        "-e",
        probeCode,
      ],
      {
        stdio: "ignore",
        env: { ELECTRON_RUN_AS_NODE: "1" },
        timeout: LINUX_SANDBOX_PROBE_TIMEOUT_MS,
        killSignal: "SIGKILL",
      },
    );
    return true;
  } catch {
    return false;
  }
}
