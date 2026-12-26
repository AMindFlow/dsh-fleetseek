// 条目级传输（WP1，docs/specs/draft/config-network.md CFG-001/003/004/005，fallback FB-003 取消）。
//
// 设计要点
//  - 每个已保存条目对应一个 transport，只负责该条目的路由（直连 / 固定代理 / PAC），不改宿主或全局代理。
//  - 路由结果以 init.route 标记交给注入的 fetch（A4 接缝），真正的出站 dispatcher 由装配层提供。
//  - PAC：仅在该条目真正出站时下载（直连 GET，保留查询参数）；成功脚本缓存到本 transport，释放即失效；
//    每次未命中结果缓存的求值在可独立终止的短命子进程内进行，子进程内保留隔离 vm 上下文与标准助手。
//  - 取消：signal 已中止或在途中止时以 AbortError 落定，不再向注入 fetch 发出新请求。
//  - 错误与日志只含条目名、代理 host:port、PAC host:port 与脱敏原因码，绝不含 key、代理认证、
//    带认证参数的 URL 或原始报错响应体（CFG-003）。
//
// 运行时零 import test/，零 npm 依赖。
// 常量本地镜像（同步义务）：与 test/helpers/contract.js 中 CONFIG_CODES.PAC_* 与 ENTRY_CODES 同步，
// 修改任一值须同时修改 contract.js 并在同一 PR 说明。

import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { carriesPassthroughCode, readBoundedText, markPostConnectPhase } from "./constants.js";
import { buildLinuxPacSandboxProfile, defaultLinuxProbe, resolveLinuxSandboxHelperPath } from "./linux-sandbox.js";
// #335（Refs #153/#335）：Windows AppContainer 沙箱适配（OSB-006/007）——helper 路径解析、
// ACL 授予面构造、wait 模式探针、win32 stdio shim 与 closeAll ACL 回收入口。
import {
  buildWindowsPacSandboxProfile,
  defaultWindowsProbe,
  encodeHelperConfig,
  resolveWindowsSandboxHelperPath,
  revokeWindowsPacSandboxAclIfGranted,
  spawnWindowsSandboxWorker as spawnWindowsSandboxWorkerProd,
} from "./windows-sandbox.js";

const PAC_CODES = Object.freeze({
  FETCH_FAILED: "PAC_FETCH_FAILED",
  EVAL_FAILED: "PAC_EVAL_FAILED",
  ROUTE_FAILED: "PAC_ROUTE_FAILED",
  ISOLATION_REQUIRED: "PAC_ISOLATION_REQUIRED",
});
const CONFIG_INVALID = "CONFIG_INVALID";
/** FB-005 条目级传输归因提示（分类由 WP5 决定，这里只标注路由类别）。 */
const ENTRY_NETWORK_CODE = "ENTRY_NETWORK";
const ENTRY_PROXY_CODE = "ENTRY_PROXY";

/**
 * 子进程 PAC 求值的墙上时钟上限（毫秒，≈ spawn 开销 + 子进程内三段各 500ms 护栏 + IPC 余量）。
 * 这不是等待时长，不属于 FB-003 的预算。
 */
const PAC_EVAL_WALL_LIMIT_MS = 2000;
/**
 * 两层内存边界与 OS 级最小权限沙箱（工单 12b + #64）：
 * 1) 脚本可控堆内存 = 24 MiB 硬限（--max-old-space-size=24，V8 即时 SIGABRT）。
 * 2) PAC_WORKER_RSS_LIMIT_KIB = 144 * 1024 = 进程 RSS 兜底闸。
 * 3) 按平台适配器（PAC_SANDBOX_PLATFORMS）进行能力探测后以 OS 级沙箱包裹 worker：
 *    darwin（#64 / OSB-002）使用 /usr/bin/sandbox-exec -p <profile>（禁 file-write* / network* / process-fork，
 *    仅放行 execPath realpath 执行、最小读/映射面与继承 IPC）；
 *    linux（#334 / OSB-005）使用随包静态 helper（Landlock + seccomp，仅放行最小只读面、/dev/null|/dev/zero 与继承 IPC）；
 *    无适配器平台或构造/探测失败回落 direct spawn，并由 OSB-004 默认拒绝（除非显式放行）。明确不做 RLIMIT_AS / ulimit -v
 *    （V8 指针压缩启动即需 mmap 数 GiB 虚存，见 docs/specs/draft/pac-worker-os-sandbox.md）。
 */
const PAC_WORKER_HEAP_LIMIT_MB = 24;
/**
 * 进程 RSS 兜底闸（144 MiB，RSS 是唯一真值口径）：
 * 三运行时实测 worker 底座 RSS 40~63.5 MiB（Electron-as-node 更肥，物理下限 ~64 MiB），
 * 24 MiB 堆 OOM 自爆前瞬时峰值 96~124 MiB；96 MiB 级阈值会抢杀 V8 自检路径（T10-1）。
 * 144 MiB 覆盖「底座 + 堆自爆峰值 + 采样超射」，仍远低于 256 MiB 级外部内存爆发，
 * 用于捕获未来任何堆帽外分配面。
 */
const PAC_WORKER_RSS_LIMIT_KIB = 144 * 1024;
const PAC_WORKER_RSS_POLL_MS = 25;
const PAC_WORKER_PATH = fileURLToPath(new URL("./pac-eval-worker.js", import.meta.url));
const SANDBOX_EXEC_PATH = "/usr/bin/sandbox-exec";
const PAC_SANDBOX_PROBE_TIMEOUT_MS = 2000;
const pacSandboxProbeCache = new Map();

/** ACL 回收后，Windows 探测结论不再有效；保留其他平台的生命周期缓存。 */
export function invalidatePacSandboxCache({ platform = "win32", cache } = {}) {
  const prefix = `${platform}\0`;
  for (const probeCache of [pacSandboxProbeCache, cache]) {
    if (!(probeCache instanceof Map)) continue;
    for (const key of probeCache.keys()) {
      if (typeof key === "string" && key.startsWith(prefix)) probeCache.delete(key);
    }
  }
}

/** #335 卸载/停用共用回收入口：回收本进程授予的 ACL，随后使探测缓存失效。 */
export function cleanupWindowsPacSandbox({ cache } = {}) {
  try {
    revokeWindowsPacSandboxAclIfGranted();
  } catch {}
  invalidatePacSandboxCache({ cache });
}

function hasUnsafeSbplChars(value) {
  return typeof value !== "string" || value.length === 0 || /[\0\r\n]/.test(value);
}

function escapeSbplString(value) {
  return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function collectAncestorPaths(targetPath, outSet) {
  let current = path.resolve(targetPath);
  for (;;) {
    outSet.add(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
}

function collectPathAndSymlinkAncestors(targetPath, outSet, realpathFn = realpathSync) {
  const resolved = path.resolve(targetPath);
  collectAncestorPaths(resolved, outSet);
  const root = path.parse(resolved).root;
  const rel = resolved.slice(root.length);
  const parts = rel.split(path.sep).filter(Boolean);
  let prefix = root;
  for (const part of parts) {
    prefix = path.join(prefix, part);
    try {
      const realPrefix = realpathFn(prefix);
      collectAncestorPaths(realPrefix, outSet);
    } catch {
      // 中间路径尚未存在或无法解析时交由外层 realpath 决定是否回退
    }
  }
}

/**
 * 构造 macOS Seatbelt（sandbox-exec）最小权限 profile（#64，OSB-002）。
 * 返回 null 表示路径异常或无法解析 realpath，调用方应回退直 spawn。
 */
export function buildPacSandboxProfile({
  execPath = process.execPath,
  workerPath = PAC_WORKER_PATH,
  cwd,
  realpathFn = realpathSync,
  existsFn = existsSync,
} = {}) {
  if (hasUnsafeSbplChars(execPath) || hasUnsafeSbplChars(workerPath)) return null;
  let execRealpath;
  let workerRealpath;
  try {
    execRealpath = realpathFn(execPath);
    workerRealpath = realpathFn(workerPath);
  } catch {
    return null;
  }
  if (hasUnsafeSbplChars(execRealpath) || hasUnsafeSbplChars(workerRealpath)) return null;

  const packageRootRealpath = path.dirname(path.dirname(workerRealpath));
  if (hasUnsafeSbplChars(packageRootRealpath)) return null;

  const metadataPaths = new Set(["/", "/private", "/private/var", "/private/var/db"]);
  collectPathAndSymlinkAncestors(execPath, metadataPaths, realpathFn);
  collectAncestorPaths(execRealpath, metadataPaths);
  collectPathAndSymlinkAncestors(workerPath, metadataPaths, realpathFn);
  collectAncestorPaths(workerRealpath, metadataPaths);
  collectAncestorPaths(packageRootRealpath, metadataPaths);
  if (typeof cwd === "string" && cwd.length > 0 && !hasUnsafeSbplChars(cwd)) {
    collectPathAndSymlinkAncestors(cwd, metadataPaths, realpathFn);
  }

  let frameworksRealpath = null;
  const execDir = path.dirname(execRealpath);
  const contentsDir = path.dirname(execDir);
  if (path.basename(execDir) === "MacOS" && path.basename(contentsDir) === "Contents") {
    const candidate = path.join(contentsDir, "Frameworks");
    try {
      if (existsFn(candidate)) {
        const realFrameworks = realpathFn(candidate);
        if (!hasUnsafeSbplChars(realFrameworks)) {
          frameworksRealpath = realFrameworks;
          collectPathAndSymlinkAncestors(candidate, metadataPaths, realpathFn);
          collectAncestorPaths(realFrameworks, metadataPaths);
        }
      }
    } catch {
      frameworksRealpath = null;
    }
  }

  const metadataLiterals = [...metadataPaths]
    .sort()
    .map((p) => `  (literal "${escapeSbplString(p)}")`)
    .join("\n");

  const readSubpaths = [
    packageRootRealpath,
    ...(frameworksRealpath ? [frameworksRealpath] : []),
    "/usr/lib",
    "/usr/share",
    "/System/Library",
    "/System/Cryptexes",
    "/System/Volumes/Preboot/Cryptexes",
    "/Library/Apple",
    "/private/var/db",
    "/dev",
  ]
    .map((p) => `  (subpath "${escapeSbplString(p)}")`)
    .join("\n");

  const mapExecSubpaths = [
    ...(frameworksRealpath ? [frameworksRealpath] : []),
    "/usr/lib",
    "/System/Library",
    "/System/Cryptexes",
    "/System/Volumes/Preboot/Cryptexes",
    "/Library/Apple",
  ]
    .map((p) => `  (subpath "${escapeSbplString(p)}")`)
    .join("\n");

  const profile = [
    "(version 1)",
    "(deny default)",
    "(deny file-write*)",
    "(deny network*)",
    "(deny process-fork)",
    `(allow process-exec (literal "${escapeSbplString(execRealpath)}"))`,
    "(allow file-read-metadata",
    metadataLiterals,
    '  (subpath "/usr/lib")',
    '  (subpath "/usr/share")',
    '  (subpath "/System/Library")',
    '  (subpath "/System/Cryptexes")',
    '  (subpath "/System/Volumes/Preboot/Cryptexes")',
    '  (subpath "/Library/Apple")',
    '  (subpath "/private/var/db")',
    '  (subpath "/dev")',
    ")",
    "(allow file-read*",
    '  (literal "/")',
    `  (literal "${escapeSbplString(execRealpath)}")`,
    readSubpaths,
    ")",
    "(allow file-map-executable",
    `  (literal "${escapeSbplString(execRealpath)}")`,
    mapExecSubpaths,
    ")",
    "(allow dynamic-code-generation)",
    "(allow sysctl-read)",
    "(allow mach-lookup",
    '  (global-name "com.apple.system.logger")',
    '  (global-name "com.apple.system.notification_center")',
    '  (global-name "com.apple.CoreServices.coreservicesd")',
    ")",
  ].join("\n");

  return { profile, execRealpath, workerRealpath, packageRootRealpath, frameworksRealpath };
}

function safeCwd() {
  try {
    return process.cwd();
  } catch {
    return undefined;
  }
}

function defaultProbeSandbox({ sandboxExecPath, profile, execRealpath, workerPath }) {
  if (!existsSync(sandboxExecPath)) return false;
  const workerHref = pathToFileURL(workerPath).href;
  const probeCode = `import vm from "node:vm"; import ${JSON.stringify(workerHref)}; if (vm.runInNewContext("1+1") !== 2) process.exit(2); process.exit(0);`;
  try {
    execFileSync(
      sandboxExecPath,
      [
        "-p",
        profile,
        execRealpath,
        `--max-old-space-size=${PAC_WORKER_HEAP_LIMIT_MB}`,
        "--input-type=module",
        "-e",
        probeCode,
      ],
      {
        stdio: "ignore",
        env: { ELECTRON_RUN_AS_NODE: "1" },
        timeout: PAC_SANDBOX_PROBE_TIMEOUT_MS,
        killSignal: "SIGKILL",
      },
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 逐平台 PAC worker OS 沙箱探测构造表（#333 / #334 / #153，OSB-007）。
 * 含 darwin（OSB-001/002）、linux（OSB-005）与 win32（OSB-006，#335 WP-D）；
 * 未落地平台无适配器，立即回落 direct 并进入 OSB-004 默认拒绝通道。
 * 导出仅供测试核查适配器存在性（运行时分派只经 resolveSandboxAdapter，零行为面）。
 */
export const PAC_SANDBOX_PLATFORMS = Object.freeze({
  darwin: Object.freeze({
    build({ execPath, workerPath, sandboxExecPath, cwd }) {
      const built = buildPacSandboxProfile({ execPath, workerPath, cwd });
      if (!built) return null;
      return {
        command: sandboxExecPath,
        args: ["-p", built.profile, built.execRealpath, `--max-old-space-size=${PAC_WORKER_HEAP_LIMIT_MB}`, workerPath],
        probeData: {
          sandboxExecPath,
          profile: built.profile,
          execRealpath: built.execRealpath,
          workerPath,
          workerRealpath: built.workerRealpath,
        },
      };
    },
    probe: defaultProbeSandbox,
  }),
  linux: Object.freeze({
    build({ execPath, workerPath, sandboxExecPath }) {
      if (typeof sandboxExecPath !== "string" || sandboxExecPath.length === 0) return null;
      const built = buildLinuxPacSandboxProfile({ execPath, workerPath });
      if (!built) return null;
      return {
        command: sandboxExecPath,
        args: [built.profile, built.execRealpath, `--max-old-space-size=${PAC_WORKER_HEAP_LIMIT_MB}`, workerPath],
        probeData: {
          sandboxExecPath,
          profile: built.profile,
          execRealpath: built.execRealpath,
          workerPath,
          workerRealpath: built.workerRealpath,
        },
      };
    },
    probe: defaultLinuxProbe,
  }),
  // #335（Refs #335）：win32 AppContainer 适配器（契约 §D5）。build 成功返回 helper 直 spawn
  // 形态（args 空——配置经 env FLEETSEEK_WPD_CONFIG 注入）＋ launch 模式 config 与全部工件；
  // probe＝defaultWindowsProbe（wait 模式探针）。win32 工件经 spec.win32 透传给 runPacWorker
  // 构造父侧 stdio shim（契约 §D1）。darwin/linux 返回形状零变化。
  win32: Object.freeze({
    build({ execPath, workerPath, sandboxExecPath }) {
      // win32 包裹形态（AppContainer helper + ACL + stdio shim）仅在 win32 宿主有意义；
      // 非 win32 宿主（含测试模拟 platform:"win32"）一律 build null → 回落 direct → OSB-004 闸，
      // 与 #335 前「win32 无适配器」行为逐字节一致（回归锁定：既有 win32 模拟格零断言改动）。
      if (process.platform !== "win32") return null;
      if (typeof sandboxExecPath !== "string" || sandboxExecPath.length === 0) return null;
      const built = buildWindowsPacSandboxProfile({ execPath, workerPath, platformHelperExe: sandboxExecPath });
      if (!built) return null;
      // #335 交付门（launch-and-delivery-gated-exit；run 50344030248 根因修复）：per-spawn 唯一
      // 标记路径（profileName 已含时间戳＋随机段）。父侧 shim 在 send write 回调（请求帧全部
      // 推入内核管道）后写标记；helper ack 后有界轮询（5ms/3s 上限）见标记即退。标记位于
      // os.tmpdir()（＝%TEMP%，与 helper 侧 GetTempPathW/stale 清扫同域；路径经 config 显式
      // 透传，helper 不做临时目录解析）。
      const deliveryMarker = path.join(os.tmpdir(), `fleetseek-335-dlv-${built.profileName}`);
      const launchConfig = encodeHelperConfig({
        mode: "launch",
        exe: built.execRealpath,
        argv: built.workerArgv,
        profileName: built.profileName,
        deliveryMarker,
      });
      return {
        platform: "win32",
        command: sandboxExecPath,
        args: [],
        probeData: {
          sandboxExecPath,
          execRealpath: built.execRealpath,
          workerPath,
          workerRealpath: built.workerRealpath,
          grantTargets: built.grantTargets,
          launchConfig,
        },
        win32: {
          helperExe: sandboxExecPath,
          launchConfig,
          deliveryMarker,
          execRealpath: built.execRealpath,
          workerRealpath: built.workerRealpath,
        },
      };
    },
    probe: defaultWindowsProbe,
  }),
});

function resolveSandboxAdapter(platform, sandboxOpt) {
  if (typeof platform !== "string" || platform.length === 0) return null;
  const injectedPlatforms =
    sandboxOpt?.platforms && typeof sandboxOpt.platforms === "object" && !Array.isArray(sandboxOpt.platforms)
      ? sandboxOpt.platforms
      : null;
  if (injectedPlatforms && Object.hasOwn(injectedPlatforms, platform)) {
    const injected = injectedPlatforms[platform];
    if (!injected || typeof injected.build !== "function" || typeof injected.probe !== "function") {
      return null;
    }
    return { build: injected.build, probe: injected.probe };
  }
  if (!Object.hasOwn(PAC_SANDBOX_PLATFORMS, platform)) return null;
  const prod = PAC_SANDBOX_PLATFORMS[platform];
  // 平铺 sandbox.probe 仅服务 darwin 默认适配器，不得被非 darwin 平台借用。
  const probeFn = platform === "darwin" && typeof sandboxOpt?.probe === "function" ? sandboxOpt.probe : prod.probe;
  return { build: prod.build, probe: probeFn };
}

function resolvePacWorkerSpawnSpec(sandboxOpt) {
  const platform = sandboxOpt?.platform ?? process.platform;
  const execPath = sandboxOpt?.execPath ?? process.execPath;
  const workerPath = sandboxOpt?.workerPath ?? PAC_WORKER_PATH;
  // #335：sandboxExecPath 缺省三分支——linux→随包 Linux helper；win32→随包 Windows helper
  // （仅 x64 有产物；其余架构 null → build null → direct → OSB-004）；其余→darwin sandbox-exec。
  const sandboxExecPath =
    sandboxOpt?.sandboxExecPath !== undefined
      ? sandboxOpt.sandboxExecPath
      : platform === "linux"
        ? resolveLinuxSandboxHelperPath()
        : platform === "win32"
          ? resolveWindowsSandboxHelperPath()
        : SANDBOX_EXEC_PATH;
  const cwd = sandboxOpt?.cwd ?? safeCwd();
  const cache = sandboxOpt?.cache ?? pacSandboxProbeCache;

  const direct = {
    command: execPath,
    args: [`--max-old-space-size=${PAC_WORKER_HEAP_LIMIT_MB}`, workerPath],
    sandboxed: false,
  };

  const adapter = resolveSandboxAdapter(platform, sandboxOpt);
  if (!adapter) return direct;

  let built;
  try {
    built = adapter.build({
      execPath,
      workerPath,
      sandboxExecPath,
      cwd,
    });
  } catch {
    return direct;
  }
  if (!built || typeof built.command !== "string" || !Array.isArray(built.args)) return direct;

  const probeData = built.probeData && typeof built.probeData === "object" ? built.probeData : {};
  const keySandboxExecPath = probeData.sandboxExecPath ?? sandboxExecPath;
  const keyExecRealpath = probeData.execRealpath ?? execPath;
  const keyWorkerRealpath = probeData.workerRealpath ?? workerPath;
  const cacheKey = `${platform}\0${keySandboxExecPath}\0${keyExecRealpath}\0${keyWorkerRealpath}`;

  let supported = cache.get(cacheKey);
  if (supported === undefined) {
    try {
      supported = Boolean(adapter.probe(probeData));
    } catch {
      supported = false;
    }
    cache.set(cacheKey, supported);
  }

  if (!supported) return direct;

  const spec = {
    command: built.command,
    args: built.args,
    sandboxed: true,
  };
  // #335：win32 沙箱工件（helperExe/launchConfig/realpaths）随 spec 透传，供 runPacWorker
  // 构造父侧 stdio shim；darwin/linux 无 win32 键，返回形状零变化。
  if (built.win32) spec.win32 = built.win32;
  return spec;
}

/**
 * 模块级全局在飞闸（跨 transport 共享）：共用单一并发槽位排队等待，未取得槽位前不得 spawn 新 worker。
 * 并发上限为 1（单 worker 受脚本可控堆 24 MiB 硬限 + 进程 RSS 144 MiB 兜底闸约束）。
 */
let pacWorkerSlot = null;
const pacSlotWaiters = [];

function acquirePacSlot(signal, pendingWaiters) {
  if (signal?.aborted) return Promise.reject(abortError());
  if (pacWorkerSlot === null) {
    const token = {};
    pacWorkerSlot = token;
    return Promise.resolve(token);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      pendingWaiters.delete(waiter);
      const idx = pacSlotWaiters.indexOf(waiter);
      if (idx >= 0) pacSlotWaiters.splice(idx, 1);
    };
    const waiter = {
      grant(token) {
        if (settled) return false;
        if (signal?.aborted) {
          settled = true;
          cleanup();
          reject(abortError());
          return false;
        }
        settled = true;
        cleanup();
        resolve(token);
        return true;
      },
      close() {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
      },
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    pendingWaiters.add(waiter);
    pacSlotWaiters.push(waiter);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function releasePacSlot(token) {
  if (pacWorkerSlot !== token) return;
  while (pacSlotWaiters.length > 0) {
    const next = pacSlotWaiters.shift();
    const nextToken = {};
    pacWorkerSlot = nextToken;
    if (next.grant(nextToken)) return;
  }
  pacWorkerSlot = null;
}

/** 传输层错误。message 已脱敏，不含原始 cause。 */
export class TransportError extends Error {
  /**
   * @param {string} code CONFIG_CODES 或 ENTRY_* 之一
   * @param {string} message 脱敏、可操作的中文说明
   */
  constructor(code, message) {
    super(message);
    this.name = "TransportError";
    this.code = code;
  }
}

function abortError() {
  const err = new Error("搜索已取消");
  err.name = "AbortError";
  return err;
}

function isAbort(err, signal) {
  return err?.name === "AbortError" || Boolean(signal?.aborted);
}

/** 把 promise 与 signal 竞速：signal 中止时立即以 AbortError 落定，并吞掉迟到的结果。 */
function raceAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.reject(abortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/** 同步调用注入 fetch，并把同步抛错转为拒绝的 promise。 */
function invoke(fn) {
  try {
    return Promise.resolve(fn());
  } catch (err) {
    return Promise.reject(err);
  }
}

/** 仅保留形如 ECONNREFUSED 的错误码，其余一律视为未知原因（不带入原始 message）。 */
function safeReason(err) {
  const code = err?.code;
  return typeof code === "string" && /^[A-Z_]{2,40}$/.test(code) ? code : "网络或响应异常";
}

/** 取 host:port，剥离 userinfo、路径与查询。 */
function endpointOf(urlText) {
  try {
    return new URL(urlText).host;
  } catch {
    return "无效端点";
  }
}

/** PAC 来源标识：origin + pathname，不含查询（查询可能带认证参数，CFG-003）。 */
function pacSourceOf(urlText) {
  try {
    const u = new URL(urlText);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "无效来源";
  }
}

function describeEntry(entry) {
  return `「${entry.name ?? entry.type}」(${entry.id})`;
}

/** 解析条目 proxy 配置为传输模式（CFG-001）。 */
function classifyProxy(entry) {
  const proxy = entry.proxy;
  if (proxy === undefined || proxy === null || proxy === "") return { kind: "direct" };
  if (typeof proxy === "string") {
    let u;
    try {
      u = new URL(proxy.trim());
    } catch {
      throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的代理地址无效`);
    }
    if (u.protocol === "http:") return { kind: "proxy", proxyUrl: proxy.trim() };
    if (u.protocol === "https:") return { kind: "https-proxy", proxyUrl: proxy.trim() };
    throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的代理须为 HTTP(S) 地址`);
  }
  if (proxy && typeof proxy === "object" && typeof proxy.pac === "string") {
    return { kind: "pac", pacUrl: proxy.pac.trim() };
  }
  throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的代理配置类型无效`);
}

/** PX-003/PX-006/A-PX-1：解析链层注入的全局代理覆盖路由（不影响条目自有 proxy/PAC 路径）。 */
function resolveOverrideMode(entry, override) {
  if (override === undefined || override === null) return null;
  if (typeof override !== "object" || (override.kind !== "proxy" && override.kind !== "https-proxy")) {
    throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的覆盖路由形态非法`);
  }
  const proxyUrl = typeof override.proxyUrl === "string" ? override.proxyUrl.trim() : "";
  let u;
  try {
    u = new URL(proxyUrl);
  } catch {
    throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的覆盖代理地址无效`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new TransportError(CONFIG_INVALID, `条目${describeEntry(entry)}的覆盖代理须为 HTTP(S) 地址`);
  }
  return {
    kind: u.protocol === "https:" ? "https-proxy" : "proxy",
    proxyUrl,
    viaGlobal: override.viaGlobal === true,
  };
}

/** 校验 host:port，拒绝 userinfo、路径与空端口。 */
function validHostPort(hp) {
  if (!/^[A-Za-z0-9.-]+:\d{1,5}$/.test(hp)) return false;
  try {
    const u = new URL(`http://${hp}`);
    return u.host === hp.toLowerCase() && u.port !== "";
  } catch {
    return false;
  }
}

/**
 * 按脚本顺序挑选第一个受支持的指令（CFG-005）。
 * 指令按 `;` 或 `,` 分隔；序号为去空白后的指令列表位置（pacIndex）。
 * 不支持的指令（如 SOCKS）在请求提交前跳过；全部不可用则 PAC_ROUTE_FAILED。
 * @returns {{ index: number, kind: "direct"|"proxy"|"https-proxy", proxyUrl?: string }}
 */
function pickPacRoute(directive) {
  const candidates = String(directive)
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  for (let index = 0; index < candidates.length; index += 1) {
    const tokens = candidates[index].split(/\s+/);
    const keyword = tokens[0].toUpperCase();
    if (keyword === "DIRECT" && tokens.length === 1) return { index, kind: "direct" };
    if ((keyword === "PROXY" || keyword === "HTTPS") && tokens.length === 2 && validHostPort(tokens[1])) {
      const scheme = keyword === "PROXY" ? "http" : "https";
      return { index, kind: keyword === "PROXY" ? "proxy" : "https-proxy", proxyUrl: `${scheme}://${tokens[1]}` };
    }
  }
  throw new TransportError(PAC_CODES.ROUTE_FAILED, "PAC 脚本未给出可用路由（无受支持的指令）");
}

/**
 * 为一个已保存条目创建传输。
 * @param {object} entry 归一化后的条目（含 proxy）
 * @param {{ fetch: (url: string, init: object) => Promise<any>, clock?: { now?: () => number }, log?: (level: string, message: string) => void, spawnProcess?: typeof spawn }} deps
 * @returns {{ fetch: (url: string, init?: object) => Promise<any>, close: () => void, closeAll: () => void }}
 */
// #120 P1-1/P1-2（sol-120b 口径）：可证「请求未写出」的建连相位判定——裸 code 表不可证：
// undici 在响应等待期抛出同码错误（读相位超时 ETIMEDOUT syscall=read；池 socket reset
// throwSocketErrorReset 抛 ECONNREFUSED；实录 read ETIMEDOUT 已写出 138 字节仍被改道，
// 造成重复计费与「自有代理失败后」错报）。可证建连失败 ⇔ 下列之一（cause 链全链 +
// AggregateError.errors[] 扇出逐节点、
// 各节点以自身 syscall/code 自证，不跨节点混用）：
//   · code ∈ {ETIMEDOUT, ECONNREFUSED} 且该节点 syscall === "connect"（建连 syscall 本身失败）；
//   · undici 建连超时（name === ConnectTimeoutError 或 code === UND_ERR_CONNECT_TIMEOUT）；
//   · ProxyAgent CONNECT 建隧失败族（"Proxy response … when trying to connect"，含 407：
//     隧道未建立，请求必未写出）；
//   · DNS 族（ENOTFOUND / EAI_*：解析失败语义天然发生在写出之前）。
// 其余一切 → 不可证 → markPostConnectPhase。假阴性安全方向：拿不准 = 视同已写出 = 不升级；
// 代价登记：ENETUNREACH/EHOSTUNREACH/ENETDOWN/EADDRNOTAVAIL 等裸码（无 syscall=connect
// 证据）不再触发改道，仅保留直连失败归因提示。
const CONNECT_SYSCALL_CODES = new Set(["ETIMEDOUT", "ECONNREFUSED"]);

function provableConnectPhase(err) {
  if (!err || typeof err !== "object") return false;
  // sol-120c：Node ≥22 autoSelectFamily 双栈（localhost）建连被拒产
  // AggregateError{code}，根节点无 syscall，connect 明细在 errors[] 元素——
  // 本地代理宕机最常见形态（PX-004 明文面）。遍历覆盖 cause 链 + AggregateError.errors[]
  // 扇出（每节点/元素以自身 syscall/code 自证），seen 防环，节点预算封顶（超限按不可证）。
  const seen = new Set();
  const queue = [err];
  let budget = 24;
  while (queue.length > 0 && budget-- > 0) {
    const e = queue.shift();
    if (!e || typeof e !== "object" || seen.has(e)) continue;
    seen.add(e);
    const code = typeof e.code === "string" ? e.code : "";
    if (code === "ENOTFOUND" || code.startsWith("EAI_")) return true;
    if (code === "UND_ERR_CONNECT_TIMEOUT" || e.name === "ConnectTimeoutError") return true;
    if (CONNECT_SYSCALL_CODES.has(code) && e.syscall === "connect") return true;
    if (/Proxy response \(\d{3}\).*when trying to connect/i.test(String(e.message ?? ""))) return true;
    if (e.cause) queue.push(e.cause);
    if (Array.isArray(e.errors)) for (const sub of e.errors) queue.push(sub);
  }
  return false;
}

export function createEntryTransport(entry, deps = {}) {
  const {
    fetch: fetchFn,
    clock,
    log,
    spawnProcess = spawn,
    sandbox: sandboxOpt,
    allowUnsandboxedPac,
    handshakeTimeout,
    // #335：win32 沙箱 shim 工厂注入面（testDeps.spawnWindowsSandboxWorker ?? 生产实现）。
    spawnWindowsSandboxWorker: spawnWinShim = spawnWindowsSandboxWorkerProd,
  } = deps;
  if (typeof fetchFn !== "function") throw new TypeError("createEntryTransport 需要注入 fetch");
  // #196（Refs #195/#196）：握手闸标记——仅 relaxed/strict 两个启用态在直连 route 上附着；
  // off / 未收键在 transport 层零附着（缺省读作 relaxed 的职责在 search 快照消费面），
  // 保证 off 全链路 route 形状与 Issue #61 口径逐字节一致。
  const hsAttach = handshakeTimeout === "relaxed" || handshakeTimeout === "strict" ? handshakeTimeout : null;

  const label = describeEntry(entry);
  const mode = resolveOverrideMode(entry, deps.routeOverride) ?? classifyProxy(entry);
  const now = () => (typeof clock?.now === "function" ? clock.now() : 0);

  let closed = false;
  let outboundCalls = 0;
  /** 成功加载的 PAC 脚本缓存（随本 transport 生命周期，释放即失效）。失败不缓存。 */
  let pacCache = null;
  /**
   * 已解析的 PAC 路由缓存（key = `${url}\0${host}`，≥128 条整表清空）。
   * 仅缓存 pickPacRoute 成功的轻量结构化 route 对象（kind/proxyUrl/viaPac/pacIndex/pacRevision/pacSource），
   * 不存原始指令文本；命中时直接返回该 route 对象，不重复求值或解析。
   */
  const pacResultCache = new Map();
  /** 在飞 PAC 求值子进程控制器，供 close/closeAll 立即强杀并收敛。 */
  const activePacWorkers = new Set();
  /** 本 transport 正在全局配额池等待槽位的求值请求，供 close/closeAll 立即清空并收敛。 */
  const pendingPacWaiters = new Set();
  let evalSeq = 0;

  function requirePacIsolation(spawnSpec) {
    if (!spawnSpec.sandboxed && allowUnsandboxedPac !== true) {
      throw new TransportError(
        PAC_CODES.ISOLATION_REQUIRED,
        `条目${label}的远程 PAC 未求值：当前运行环境无 OS 级隔离（探测不可用）。` +
          "可改用直连或固定代理，或在「千帆 FleetSeek」设置 → 全局区块显式放行无隔离求值（风险自负，卡片将常显徽标）",
      );
    }
  }

  /**
   * 在可独立终止的子进程边界内求值 PAC 脚本（CFG-005，工单 5）。
   *
   * 威胁模型：PAC 脚本来自远端配置（可能恶意、被攻陷或被劫持）。
   * 为何子进程边界是受支持运行时上唯一可终止方案：在 DSH 内嵌 Electron 44.7（Node 24.21.0）
   * 实测中，accessor getter 触发的全局读取（如 FindProxyForURL 或 __pacHost 死循环 getter）
   * 完全不响应 node:vm 的 synchronous timeout，会在进程内永久挂死线程；只有可独立终止的
   * 子进程边界才能从外部 SIGKILL。
   * 纵深防御：worker（src/pac-eval-worker.js）内仍保留无宿主对象的隔离 vm 上下文、
   * codeGeneration:{strings:false,wasm:false} 与三段各 500ms 的 CPU 护栏——普通死循环
   * 由子内 vm timeout 快速失败，getter 类死循环则由父侧 PAC_EVAL_WALL_LIMIT_MS（2000ms）外杀。
   *
   * @returns {Promise<string>} FindProxyForURL 返回的指令文本
   */
  function runPacWorker(script, targetUrl, host, signal) {
    if (signal?.aborted) return Promise.reject(abortError());
    const evalId = ++evalSeq;

    return new Promise((resolve, reject) => {
      let settled = false;
      let receivedOutcome = null;
      let terminationReason = null; // "timeout" | "rss_limit" | "closed" | "abort" | null
      let child = null;
      let watchdog = null;
      let wallTimer = null;
      let rssTimer = null;
      let rssSampling = false;
      let rssDisabled = false;

      const stopRssWatchdog = () => {
        if (!rssTimer) return;
        clearInterval(rssTimer);
        rssTimer = null;
      };

      const killWatchdog = () => {
        if (!watchdog) return;
        const wd = watchdog;
        watchdog = null;
        try {
          wd.kill();
        } catch {}
      };

      const killChild = () => {
        if (!child) return;
        try {
          child.kill("SIGKILL");
        } catch {}
      };

      const finish = (err, value) => {
        if (settled) return;
        settled = true;
        if (wallTimer) {
          clearTimeout(wallTimer);
          wallTimer = null;
        }
        stopRssWatchdog();
        activePacWorkers.delete(workerHandle);
        signal?.removeEventListener("abort", onAbort);
        killWatchdog();
        if (err) reject(err);
        else resolve(value);
      };

      const onAbort = () => {
        if (settled) return;
        terminationReason = "abort";
        killChild();
        finish(abortError());
      };

      const workerHandle = {
        close() {
          if (settled) return;
          terminationReason = "closed";
          killChild();
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
        },
      };

      activePacWorkers.add(workerHandle);
      if (signal) signal.addEventListener("abort", onAbort, { once: true });

      try {
        const spawnSpec = resolvePacWorkerSpawnSpec(sandboxOpt);
        // 下载与排队期间探测结论可能失效；实际 spawn 前仍须满足 OSB-004。
        requirePacIsolation(spawnSpec);
        if (spawnSpec.win32) {
          // #335（Refs #335）：win32 沙箱态——helper launch-and-exit ＋ 继承管道 JSON-lines ＋
          // 父侧 shim（契约 §D1）。shim 的 pid 初值 null（watchdog/RSS 块在 win32 自然跳过），
          // send/message/kill/exit/close 语义与 ChildProcess 对齐，下游 wall 时钟/abort/单槽/
          // OSB-004 全部自然复用，零 win32 专属旁路逻辑。
          child = spawnWinShim(spawnSpec.win32);
        } else {
          child = spawnProcess(spawnSpec.command, spawnSpec.args, {
            stdio: ["ignore", "ignore", "ignore", "ipc"],
            env: { ELECTRON_RUN_AS_NODE: "1" },
            cwd: undefined,
            signal,
            killSignal: "SIGKILL",
          });
        }
      } catch (err) {
        if (err instanceof TransportError) {
          finish(err);
        } else if (isAbort(err, signal)) {
          finish(abortError());
        } else {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
        }
        return;
      }

      // 父侧看门狗：防父进程被 SIGKILL 时挂死子进程成为永转 CPU 的孤儿。
      // PID 复用在 3s 窗口内不可实际达成，且威胁模型是远端 PAC 脚本。
      if (typeof child?.pid === "number" && child.pid > 0) {
        try {
          watchdog = spawn("/bin/sh", ["-c", `sleep 3; kill -9 ${child.pid} 2>/dev/null`], {
            stdio: "ignore",
          });
          watchdog.on("error", () => {});
          if (typeof watchdog.unref === "function") watchdog.unref();
        } catch {
          watchdog = null;
        }

        // 父进程 RSS 采样看门狗（真·闸）：堆帽只限老生代，外部/未触页之外的实际物理占用以 RSS 为唯一真值。
        const pidArg = String(child.pid);
        const sampleRss = () => {
          if (settled || rssDisabled || rssSampling) return;
          rssSampling = true;
          try {
            execFile("ps", ["-o", "rss=", "-p", pidArg], { encoding: "utf8", timeout: 500 }, (err, stdout) => {
              rssSampling = false;
              if (settled) return;
              if (err) {
                if (err.code === "ENOENT" || err.code === "EPERM" || err.code === "EACCES") {
                  rssDisabled = true;
                  stopRssWatchdog();
                }
                return;
              }
              const rssKiB = Number.parseInt(String(stdout).trim(), 10);
              if (Number.isFinite(rssKiB) && rssKiB >= PAC_WORKER_RSS_LIMIT_KIB) {
                terminationReason = "rss_limit";
                stopRssWatchdog();
                killChild();
              }
            });
          } catch (err) {
            rssSampling = false;
            if (err?.code === "ENOENT" || err?.code === "EPERM" || err?.code === "EACCES") {
              rssDisabled = true;
              stopRssWatchdog();
            }
          }
        };
        rssTimer = setInterval(sampleRss, PAC_WORKER_RSS_POLL_MS);
        if (typeof rssTimer.unref === "function") rssTimer.unref();
      }

      // 墙上时限 PAC_EVAL_WALL_LIMIT_MS 从取得槽位、worker 实际 spawn 后起算（排队时间不计入 2s——
      // 否则并发链会因排队被误判超时）。
      wallTimer = setTimeout(() => {
        if (settled) return;
        terminationReason = "timeout";
        killChild();
      }, PAC_EVAL_WALL_LIMIT_MS);

      child.on("message", (msg) => {
        if (settled) return;
        if (msg && typeof msg === "object" && msg.id === evalId && typeof msg.outcome === "string") {
          receivedOutcome = msg.outcome;
        }
      });

      child.on("error", (err) => {
        if (isAbort(err, signal) || terminationReason === "abort") {
          finish(abortError());
          return;
        }
        killChild();
        finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
      });

      child.on("exit", () => {
        stopRssWatchdog();
        killWatchdog();
      });

      child.on("close", () => {
        if (terminationReason === "abort" || signal?.aborted) {
          finish(abortError());
          return;
        }
        if (
          terminationReason === "timeout" ||
          terminationReason === "rss_limit" ||
          terminationReason === "closed" ||
          receivedOutcome === null
        ) {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
          return;
        }
        // 新增失败类别（工单 6）：沙箱密封后逃逸金丝雀自检未通过，归入 EVAL_FAILED，不影响既有三阶段消息。
        if (receivedOutcome === "E") {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（沙箱安全自检未通过）"));
          return;
        }
        if (receivedOutcome === "P") {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（脚本无法解析或顶层执行出错）"));
          return;
        }
        if (receivedOutcome === "N") {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本缺少 FindProxyForURL"));
          return;
        }
        if (receivedOutcome === "R") {
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
          return;
        }
        if (receivedOutcome === "T") {
          finish(new TransportError(PAC_CODES.ROUTE_FAILED, "PAC 脚本返回值不是指令文本"));
          return;
        }
        // 新增失败类别（工单 8）：指令长度超过 worker 侧 PAC_DIRECTIVE_MAX_LEN（4096），归入 ROUTE_FAILED。
        if (receivedOutcome === "L") {
          finish(new TransportError(PAC_CODES.ROUTE_FAILED, "PAC 脚本返回值超过长度上限"));
          return;
        }
        if (receivedOutcome.startsWith("S")) {
          finish(null, receivedOutcome.slice(1));
          return;
        }
        finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
      });

      try {
        child.send({ id: evalId, script: String(script), url: String(targetUrl), host: String(host) });
      } catch {
        if (signal?.aborted) {
          finish(abortError());
        } else {
          killChild();
          finish(new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）"));
        }
      }
    });
  }

  async function evaluatePac(script, targetUrl, host, signal) {
    if (signal?.aborted) throw abortError();
    if (closed) {
      throw new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）");
    }
    const slotToken = await acquirePacSlot(signal, pendingPacWaiters);
    try {
      if (signal?.aborted) throw abortError();
      if (closed) {
        throw new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）");
      }
      return await runPacWorker(script, targetUrl, host, signal);
    } finally {
      releasePacSlot(slotToken);
    }
  }

  function raise(error) {
    if (typeof log === "function") log("warn", error.message);
    return error;
  }

  async function loadPac(signal) {
    if (pacCache) return pacCache;
    const pacUrl = mode.pacUrl;
    const pending = (async () => {
      let res;
      try {
        res = await raceAbort(
          invoke(() => fetchFn(pacUrl, { method: "GET", route: { kind: "direct", phase: "pac-download" }, signal })),
          signal,
        );
      } catch (err) {
        if (isAbort(err, signal)) throw abortError();
        throw new TransportError(
          PAC_CODES.FETCH_FAILED,
          `条目${label}PAC 下载失败：${endpointOf(pacUrl)}（${safeReason(err)}）`,
        );
      }
      if (!res || !res.ok) {
        throw new TransportError(
          PAC_CODES.FETCH_FAILED,
          `条目${label}PAC 下载失败：${endpointOf(pacUrl)}（HTTP ${res?.status ?? "未知"}）`,
        );
      }
      // 字节上限（MAX_RESPONSE_BYTES，流式早停）：超限归 PAC_FETCH_FAILED 并带尺寸诊断，不落成 EVAL 类。
      let script;
      try {
        const body = await raceAbort(readBoundedText(res), signal);
        if (body.tooLarge) {
          throw new TransportError(
            PAC_CODES.FETCH_FAILED,
            `条目${label}PAC 脚本超出大小上限（${body.limit} 字节），已中止下载：${endpointOf(pacUrl)}`,
          );
        }
        script = body.text;
      } catch (err) {
        if (err instanceof TransportError) throw err;
        if (isAbort(err, signal)) throw abortError();
        throw new TransportError(PAC_CODES.FETCH_FAILED, `条目${label}PAC 脚本读取失败：${endpointOf(pacUrl)}`);
      }
      return { script, revision: now(), source: pacSourceOf(pacUrl) };
    })();
    pacCache = pending;
    pending.catch(() => {
      if (pacCache === pending) pacCache = null;
    });
    return pending;
  }

  /** 中止的 PAC 加载不应拖累另一个仍有效的请求：自己的 signal 未中止时重试一次。 */
  async function loadPacFor(signal) {
    try {
      return await loadPac(signal);
    } catch (err) {
      if (err?.name === "AbortError" && !signal?.aborted) return loadPac(signal);
      throw err;
    }
  }

  async function resolveRoute(url, signal) {
    if (mode.kind === "direct") return { kind: "direct" };
    if (mode.kind === "proxy" || mode.kind === "https-proxy") {
      return mode.viaGlobal
        ? { kind: mode.kind, proxyUrl: mode.proxyUrl, viaGlobal: true }
        : { kind: mode.kind, proxyUrl: mode.proxyUrl };
    }
    // OSB-004（Refs #152）：无 OS 隔离默认拒闸——下载与求值同闸，此处是唯一 PAC 下载触发点，
    // 闸在其前。判据 = 能力探测结论（模块级缓存，前置调用零额外成本；darwin 与 linux 均经适配器探测，
    // 无适配器平台即时返回 direct 不探测，适配器缺失或构造/探测失败均回落 OSB-004 默认拒绝），
    // 不挂硬编码平台放行——如 sandbox-exec 或 Linux helper/Landlock 不可用时探测自动落拒，无静默窗口。
    // allowUnsandboxedPac === true（用户在面板显式放行）才按 OSB-001 直 spawn 求值。
    requirePacIsolation(resolvePacWorkerSpawnSpec(sandboxOpt));
    const pac = await loadPacFor(signal);
    if (signal?.aborted) throw abortError();
    // #335：下载期间卸载可能已回收 ACL，禁止继续求值/重新探测。
    if (closed) {
      throw new TransportError(PAC_CODES.EVAL_FAILED, "PAC 脚本求值失败（FindProxyForURL 运行出错）");
    }
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      throw new TransportError(CONFIG_INVALID, `条目${label}的目标地址无效`);
    }
    const cacheKey = `${url}\0${host}`;
    let route = pacResultCache.get(cacheKey);
    if (route === undefined) {
      const directive = await evaluatePac(pac.script, url, host, signal);
      const picked = pickPacRoute(directive);
      route = { kind: picked.kind, viaPac: true, pacIndex: picked.index, pacRevision: pac.revision, pacSource: pac.source };
      if (picked.proxyUrl !== undefined) route.proxyUrl = picked.proxyUrl;
      // 仅缓存 pickPacRoute 成功的已解析路由对象（proxyUrl 经 WHATWG URL 校验规范化，天然有界）。
      if (pacResultCache.size >= 128) pacResultCache.clear();
      pacResultCache.set(cacheKey, route);
    }
    return route;
  }

  // #120 P1-1（sol 终评 · PR #126）根因面收敛：原实现把**所有** fetch reject 按路由一律赋
  // ENTRY_PROXY/ENTRY_NETWORK——隧道已建、供应商已收完整请求后的 reset 也被赋可改道码，
  // 默认开后构成对已提交查询的重复提交（违反 PX-003/004 + FB-001/POOL-004）。
  // 现按 cause 链分层：仅「可证请求未写出」的建连族保持可改道（归因码与文案零变化）；
  // 其余相位（含不可证）标记 post-connect——PX-004 fail-closed：拿不准=不升级。
  const phaseMarked = (te, raw) => (provableConnectPhase(raw) ? te : markPostConnectPhase(te));

  function mapFetchError(err, route) {
    if (err instanceof TransportError) return err;
    // P1-1：已带归因/程序码的错误原样上抛，不压成 ENTRY_NETWORK（代理故障须与直连网络区分）。
    if (carriesPassthroughCode(err)) return err;
    const reason = safeReason(err);
    if (route.kind === "direct") {
      const via = route.viaPac ? "（PAC 直连）" : "";
      return raise(phaseMarked(new TransportError(ENTRY_NETWORK_CODE, `条目${label}直连请求失败${via}（${reason}）`), err));
    }
    const via = route.viaPac ? "PAC 代理" : route.viaGlobal ? "全局代理" : "代理";
    return raise(
      phaseMarked(
        new TransportError(
          route.viaGlobal ? ENTRY_NETWORK_CODE : ENTRY_PROXY_CODE,
          `条目${label}经${via} ${endpointOf(route.proxyUrl)} 请求失败（${reason}）`,
        ),
        err,
      ),
    );
  }

  const transport = {
    /**
     * 按条目路由发出请求。init 原样透传（method/headers/body/signal），仅追加 route 标记。
     * @returns {Promise<any>} 注入 fetch 的响应，原样交回
     */
    async fetch(url, init = {}) {
      const signal = init?.signal;
      if (closed) {
        throw new TransportError("TRANSPORT_RELEASED", `条目${label}已释放，不再发出请求`);
      }
      if (signal?.aborted) throw abortError();

      const route = await resolveRoute(String(url), signal);
      if (signal?.aborted) throw abortError();

      // #196（Refs #195/#196）：启用态下直连（含 PAC 判定直连）附着 handshake 标记——装配面
      // （createProductionFetch）据此改走按模式缓存的 undici Agent（connectTimeout=预算）。
      // 仅在此最终请求缝附着：PAC 脚本下载自身的取回请求维持 #61 口径不附着；
      // route 缓存对象经行内浅拷贝派生，缓存本体零改动。
      const outRoute =
        hsAttach !== null && route && route.kind === "direct" ? { ...route, handshake: hsAttach } : route;
      try {
        outboundCalls += 1;
        return await raceAbort(invoke(() => fetchFn(url, { ...init, route: outRoute })), signal);
      } catch (err) {
        if (isAbort(err, signal)) throw abortError();
        throw mapFetchError(err, outRoute);
      }
    },

    /** 释放：此后不再产出出站请求；在途请求沿用其配置直到完成或取消（CFG-004）。幂等。 */
    close() {
      closed = true;
      pacCache = null;
      pacResultCache.clear();
      for (const worker of [...activePacWorkers]) worker.close();
      for (const waiter of [...pendingPacWaiters]) waiter.close();
    },

    /** 同 close（单条目 transport 的释放即全部释放）。幂等。 */
    closeAll() {
      closed = true;
      pacCache = null;
      pacResultCache.clear();
      for (const worker of [...activePacWorkers]) worker.close();
      for (const waiter of [...pendingPacWaiters]) waiter.close();
      // #335：win32 停用回收——本进程探针实际授予的 ACL best-effort 回收（契约 §D4；幂等，
      // 非 win32 或未授予过时零成本 no-op）。icacls 为 spawnSync 同步执行：单目录毫秒级、
      // 上限＝已授予目录数之和，在 closeAll 语义容忍内；revoke 内部永不抛（失败 best-effort
      // 仅记录于返回值，不阻塞停用——权限问题已由探针→OSB-004 路径显式暴露）。
      if (process.platform === "win32") {
        cleanupWindowsPacSandbox({ cache: sandboxOpt?.cache });
      }
    },
  };
  Object.defineProperty(transport, "outboundCount", {
    configurable: true,
    enumerable: false,
    get: () => outboundCalls,
  });
  return transport;
}
