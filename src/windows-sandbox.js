// WP-D / #335 (Refs #153/#335) — Windows PAC worker AppContainer 沙箱 JS 适配模块（OSB-006/007）。
//
// 运行时零 npm 依赖，只使用 Node 内置模块。结构样板＝src/linux-sandbox.js（复用优先）。
// 提供：
//   - resolveWindowsSandboxHelperPath(arch): 解析随包分发的 AppContainer helper 路径（仅 x64；
//     其余架构 null → 直 spawn → OSB-004 默认拒绝）。
//   - buildWindowsPacSandboxProfile(...): 归一化 runtime/插件包 ACL 授予面（grantTargets）与
//     worker argv 工件（preserve-symlinks / electron --no-stdio-init / 堆帽）。
//   - encodeHelperConfig(cfg): helper env 配置 FLEETSEEK_WPD_CONFIG＝base64(UTF-8 JSON)（契约 §D3）。
//   - ensureWindowsPacSandboxAcl(...) / revokeWindowsPacSandboxAcl(...): icacls 注入面（默认 spawnSync），
//     授予/回收 ALL APPLICATION PACKAGES（*S-1-15-2-1）；任何失败都不抛，汇总 {granted,skipped,failed}。
//   - defaultWindowsProbe(probeData): 同步能力探针（wait 模式 helper 探针，永不抛，失败 false）。
//   - spawnWindowsSandboxWorker({helperExe, launchConfig}, deps): 父侧 shim（EventEmitter）——
//     helper launch-and-exit ＋ 继承管道 JSON-lines ＋ pid getter/ack 对齐（契约 §D1）。
//
// 路径语义：本模块面向 win32 生产形态，路径操作一律走 node:path 的 win32 实现（import 别名 path），
// 使 darwin/linux 上的跨平台单测可以用假 win32 路径确定性地验证同一套归一化逻辑。

import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import os from "node:os";
import nativePath, { win32 as path } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_PAC_WORKER_PATH = fileURLToPath(new URL("./pac-eval-worker.js", import.meta.url));
/** worker 堆帽沿用现有 24 MiB 口径（与 transport LINUX/darwin 帽同值；#335 裁决 4 保留堆帽）。 */
const WINDOWS_PAC_WORKER_HEAP_LIMIT_MB = 24;
/** helper 内部 wait 超时（契约 §D3：仅探针/测试用；绝不用于请求路径）。 */
const WINDOWS_SANDBOX_PROBE_TIMEOUT_MS = 2000;
/** JS 侧 spawnSync 兜底超时＝helper 内部超时＋500ms（helper 被杀 → Job 句柄关闭 → kill-on-close 清 worker）。 */
const WINDOWS_SANDBOX_PROBE_SPAWN_TIMEOUT_MS = 2500;
/** ALL APPLICATION PACKAGES SID（契约 §D4：一律 *S-1-15-2-1 防本地化名差异；导出供测试引用）。 */
export const WINDOWS_ALL_APP_PACKAGES_SID = "*S-1-15-2-1";
// #368 退役注（Refs #335/#368）：显示名读路（ACL_MARKER_NAMES／icaclsOutputHasSid／
// icaclsReadUnreadableReason 两指纹启发式）整体退役——显示名路线无解：P1 本地化编码两难
// （中文 GBK 输出经 latin1 归一化必不命中任何中文 marker，「按显示名判定」与「非 ASCII
// fail-closed」互斥）、P2a 指纹 3 把合法中文主体目录（如 HOST\张三）整体误拒、P2b 整串
// 大小写不敏感子串匹配把长前缀 SID（S-1-15-2-100）与仅提及 SID 字样的路径/诊断文本误判。
// 幂等判据改走 locale 无关的 `icacls <dir> /save <tmp>` SDDL 通道：SDDL trustee 段恒为
// ASCII SID 字面或标准缩写，**精确**匹配（先例：stablyai/orca PR #22490）；stdout/stderr
// 零消费，仅用于失败诊断。读失败 fail-closed 语义（Refs #335 教训：读败≠无 ACE，误授予后
// /remove:g 连坐删既有授权）逐字保留。
/** SDDL 中 ALL APPLICATION PACKAGES 的 trustee 合法形态（标准缩写 SDDL_ALL_APP_PACKAGES／
 *  字面 SID；大小写不敏感**精确**匹配，禁子串/前缀——前缀匹配正是 #368 P2b 缺陷形态）。 */
const ACL_SDDL_APP_PACKAGE_TRUSTEES = ["AC", "S-1-15-2-1"];
// #368 r5（第五轮 P1）：ACE 类型三族**精确集合**判定，替换旧 type.startsWith("A")/("D") 双判。
// 旧双判下 OA/OD/未知两字母类型双双落空 → 静默忽略 → 无 allow 命中 → **误授予**；后果链＝
// granted→记账→卸载 `icacls /remove:g` 删该 trustee 全部 ACE＝连坐删除用户既有 ACE。
// allow 族＝A、OA 与 SDDL 两字符 allow 权利（MS-SDDL 2.4.2.9/2.4.2.11 全集）；deny 族＝D、OD；
// 审计/告警族不判 allow/deny，仅触发保守 skipped（零触碰）；三族之外＝无法证明安全＝整体
// sddl-malformed fail-closed。裁决矩阵与论证见 judgeAclFromSaveFile 头注释。
const SDDL_ALLOW_ACE_TYPES = Object.freeze(["A", "OA", "GA", "GD", "GE", "GW", "LA", "LD", "LW", "RP", "SD", "SW", "WA", "WD"]);
const SDDL_DENY_ACE_TYPES = Object.freeze(["D", "OD"]);
const SDDL_AUDIT_ACE_TYPES = Object.freeze(["AU", "AL", "OU", "OL"]);
/** shim 流缓冲上限（防御性：worker 应答有界 ≤4096 指令＋id；helper 诊断行有界）。 */
const SHIM_STREAM_BUFFER_LIMIT = 1 << 20;

/** 随包分发的 helper 产物仅 x64（契约 §D3 供应链口径；win32+arm64 无产物 → null → 默认拒绝）。 */
const HELPER_URL_BY_ARCH = Object.freeze({
  x64: new URL("./windows-sandbox/helper-win32-x64.exe", import.meta.url),
});

function hasUnsafeWinPathChars(value) {
  return typeof value !== "string" || value.length === 0 || /[\0\r\n]|^[ \t]|[ \t]$/.test(value);
}

/**
 * 默认路径归一化实现（P0-1 修复，Refs #<待补，P0-1 8.3 短路径绕过>；
 * RELEASE-CHECK-carbon.md §一 P0-1，25–32 轮真机证据）：win32 生产形态必须用
 * fs.realpathSync.native（GetFinalPathNameByHandleW 语义，展开 NTFS 8.3 短名/大小写异形/
 * junction），覆盖 execPath、workerPath、userHomeDir 三处入参。旧默认 JS 版 realpathSync
 * 仅逐段 lstat，不展开 8.3 短名——真机 execRealpath=C:\Users\FSVIEW~1\... 原样保留短名，
 * userHomes 排除（isWinPathWithin 纯字符串比较）在短/长异形下双向失效，用户主目录误入
 * traverse 授予集（icacls 把 home 写成 (A;;0x1200a9;;;AC)＝WS-W2 homeList=LISTED 根因）。
 * 非 win32 维持 JS 版（跨平台单测台架语义不变）。native 理论上不可用时回落 JS 版，
 * 由 build 内 8.3 残留检查 fail-closed 兜底，绝不带未归一化路径进授予面。
 */
function defaultRealpathFn(p) {
  const native = process.platform === "win32" && typeof realpathSync.native === "function"
    ? realpathSync.native
    : realpathSync;
  return native(p);
}

/** NTFS 8.3 短名残段形态（段名以 ~<数字> 结尾，如 FSVIEW~1）。native 归一化输出不应残留
 *  此形态：残留＝展开不可证明（native 不可用或被注入非展开语义），参与比较必不可靠。 */
function hasUnresolved8Dot3Segment(p) {
  return String(p).split(/[\\/]+/).some((seg) => /~\d+$/.test(seg));
}

/**
 * 解析随包分发的 Windows AppContainer helper 二进制路径（不依赖 PATH）。
 * 仅支持 x64；其余架构返回 null（回落直 spawn + OSB-004 默认拒绝）。
 */
export function resolveWindowsSandboxHelperPath(arch = process.arch) {
  if (typeof arch !== "string" || !Object.hasOwn(HELPER_URL_BY_ARCH, arch)) return null;
  return fileURLToPath(HELPER_URL_BY_ARCH[arch]);
}

/** 比较时将 extended-length drive/UNC 路径还原为普通 Win32 路径。 */
function stripWinExtendedPrefix(p) {
  if (/^\\\\\?\\UNC\\/i.test(p)) return `\\\\${p.slice(8)}`;
  if (p.startsWith("\\\\?\\")) return p.slice(4);
  return p;
}

/** Win32 相对路径比较忽略大小写，且按目录边界区分同前缀的兄弟目录。
 *  ⚠ 纯字符串比较（P0-1 教训钉桩）：dir/parent **必须已经过 native（GetFinalPathNameByHandleW）
 *  归一化**——短名/长名、大小写、junction 异形在此一律判不出同路径；归一化职责固定在
 *  buildWindowsPacSandboxProfile 入参侧（defaultRealpathFn＋8.3 残留 fail-closed）。 */
function isWinPathWithin(dir, parent) {
  const relative = path.relative(
    stripWinExtendedPrefix(path.normalize(parent)),
    stripWinExtendedPrefix(path.normalize(dir)),
  );
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith("..\\"));
}

/**
 * 祖先目录链收集（到盘根为止，**不含卷根**；契约 §D4/裁决 2）。
 * win32 语义：C:\ 与 UNC 共享根一律不入授予集（--preserve-symlinks-main --preserve-symlinks
 * 跳过 realpath 的卷根 lstat；真实安装路径祖先链是否需补授由真机验证）。
 * ⚠ dir 与 userHomes **必须已经过 native（GetFinalPathNameByHandleW）归一化**（P0-1 钉桩：
 * userHomes 排除依赖 isWinPathWithin 纯字符串比较，短/长异形双向失效＝主目录误入授予集）。
 */
function collectWinAncestorDirs(dir, userHomes) {
  const result = [];
  let current = path.resolve(dir);
  for (;;) {
    const parent = path.dirname(current);
    if (parent === current) break; // current 已是根（C:\ 等不动点）
    const normalized = path.resolve(stripWinExtendedPrefix(parent));
    current = parent;
    if (path.dirname(normalized) === normalized) break; // 卷根/共享根不入授予集
    // BYPASS_TRAVERSE_CHECKING 可直接访问显式继承授权目标，无需暴露用户目录及其祖先/中间目录。
    if (userHomes.some((home) => isWinPathWithin(parent, home) || isWinPathWithin(home, parent))) continue;
    result.push(parent);
  }
  return result;
}

/** helper profile 名（契约 §D3：fsk<unixMs>r<rand>；stale 清理按 fsk 前缀＋1 小时时间戳）。 */
function makeHelperProfileName() {
  return `fsk${Date.now()}r${randomBytes(4).toString("hex")}`;
}

/**
 * 构造 Windows helper 的 ACL 授予面与 worker argv 工件（OSB-006，契约 §D4/§D5）。
 * 返回归一化后的 built（样板对齐 buildLinuxPacSandboxProfile）；
 * 任何 realpath 失败/控制字符路径 → null，由调用方安全回退（直 spawn → OSB-004）。
 *
 * 归一化契约（P0-1 修复，Refs #<待补，P0-1 8.3 短路径绕过>）：win32 缺省 realpathFn＝
 * realpathSync.native（见 defaultRealpathFn 头注释），execPath、workerPath、userHomeDir 三处
 * 入参全部过归一化；deps.realpathFn 注入面保留（跨平台台架用假 win32 路径）。防御纵深＝
 * 归一化产物仍检出 8.3 短名残段（注入非展开语义/native 不可用）→ fail-closed 返回 null
 * （调用方按 OSB-004 默认拒绝回退），绝不带未归一化路径进授予面。
 *
 * grantTargets：
 *   - inherit：runtime 目录＝dirname(execRealpath) 与插件包根＝dirname(dirname(workerRealpath))，
 *     icacls 授予 *(OI)(CI)(RX)*（整目录继承，覆盖 exe/dll/resources/app.asar/icudtl.dat）；
 *   - traverse：上述两路径的祖先链目录（不含卷根、用户目录及其祖先/中间目录），仅目录级 *(RX)* 非继承。
 * workerArgv：electron 形态（execRealpath basename ≠ node.exe，大小写不敏感）前置 --no-stdio-init
 * （spike 实测 FATAL NUL）＋公共 --preserve-symlinks-main --preserve-symlinks ＋堆帽＋worker 实路径。
 */
export function buildWindowsPacSandboxProfile({
  execPath = process.execPath,
  workerPath = DEFAULT_PAC_WORKER_PATH,
  realpathFn = defaultRealpathFn,
  existsFn = existsSync,
  platformHelperExe,
  userHomeDir = process.platform === "win32"
    ? (typeof process.env.USERPROFILE === "string" && process.env.USERPROFILE.trim()) || os.homedir()
    : null,
} = {}) {
  if (hasUnsafeWinPathChars(execPath) || hasUnsafeWinPathChars(workerPath)) return null;
  let execRealpath;
  let workerRealpath;
  try {
    execRealpath = realpathFn(execPath);
    workerRealpath = realpathFn(workerPath);
  } catch {
    return null;
  }
  if (hasUnsafeWinPathChars(execRealpath) || hasUnsafeWinPathChars(workerRealpath)) return null;
  // 防御纵深（P0-1）：归一化产物仍带 8.3 短名残段＝展开不可证明（native 不可用或注入了
  // 非展开语义如旧 JS realpathSync），与 userHomes 的字符串比较在异形下不可靠——授予输入
  // 侧一律 fail-closed，调用方按 OSB-004 默认拒绝回退。
  if (hasUnresolved8Dot3Segment(execRealpath) || hasUnresolved8Dot3Segment(workerRealpath)) return null;

  const execDirRealpath = path.dirname(execRealpath); // runtime 目录
  const workerDirRealpath = path.dirname(workerRealpath);
  const packageRootRealpath = path.dirname(workerDirRealpath); // 插件包根
  if (
    hasUnsafeWinPathChars(execDirRealpath) ||
    hasUnsafeWinPathChars(workerDirRealpath) ||
    hasUnsafeWinPathChars(packageRootRealpath)
  ) {
    return null;
  }
  const rawHome = typeof userHomeDir === "string" ? userHomeDir.trim() : userHomeDir;
  const userHomePaths = [rawHome];
  if (!hasUnsafeWinPathChars(rawHome)) {
    try {
      userHomePaths.push(realpathFn(rawHome));
    } catch {
      // realpath 不可用时原始用户目录继续参与保护。
    }
  }
  const userHomes = [];
  for (const home of userHomePaths) {
    if (hasUnsafeWinPathChars(home)) continue;
    const unprefixed = stripWinExtendedPrefix(path.normalize(home));
    if (!path.isAbsolute(unprefixed) || path.parse(unprefixed).root.length <= 1) continue;
    const normalized = path.resolve(unprefixed);
    if (path.dirname(normalized) !== normalized) userHomes.push(normalized);
  }
  // 防御纵深（P0-1 的另一半）：home 候选全部停留 8.3 短形态（native 展开失败/不可用）时，
  // 授予输入侧的长形态与短形态候选字符串比较双向失效——真实主目录（长形态）会以「可遍历
  // 祖先」身份漏出（R2 红态现场）。fail-closed；userHomes 为空（无有效 home 入参）不适用。
  if (userHomes.length > 0 && userHomes.every(hasUnresolved8Dot3Segment)) return null;

  const inherit = [];
  const inheritSeen = new Set();
  for (const dir of [execDirRealpath, packageRootRealpath]) {
    const normalized = path.resolve(stripWinExtendedPrefix(path.normalize(dir)));
    // 继承授权不得暴露整个卷根/共享根、用户目录或用户目录的祖先。
    if (path.dirname(normalized) === normalized || userHomes.some((home) => isWinPathWithin(home, normalized))) return null;
    const key = normalized.toLowerCase();
    if (!inheritSeen.has(key)) {
      inheritSeen.add(key);
      inherit.push(dir);
    }
  }
  const traverseSeen = new Set(inheritSeen);
  const traverse = [];
  for (const dir of [execDirRealpath, packageRootRealpath]) {
    for (const anc of collectWinAncestorDirs(dir, userHomes)) {
      const key = path.resolve(stripWinExtendedPrefix(anc)).toLowerCase();
      if (!traverseSeen.has(key)) {
        traverseSeen.add(key);
        traverse.push(anc);
      }
    }
  }

  // electron 形态判定：execRealpath basename ≠ node.exe（大小写不敏感）。node.exe 形态不加
  // --no-stdio-init（node 视未知选项报错）。本模块 path 为 win32 语义，basename 按 win32 分隔符切。
  const isElectronForm = path.basename(execRealpath).toLowerCase() !== "node.exe";
  const workerArgv = [];
  if (isElectronForm) workerArgv.push("--no-stdio-init");
  workerArgv.push(
    "--preserve-symlinks-main",
    "--preserve-symlinks",
    `--max-old-space-size=${WINDOWS_PAC_WORKER_HEAP_LIMIT_MB}`,
    workerRealpath,
  );

  return {
    execRealpath,
    workerRealpath,
    packageRootRealpath,
    isElectronForm,
    grantTargets: { inherit, traverse },
    workerArgv,
    profileName: makeHelperProfileName(),
    helperExe: typeof platformHelperExe === "string" ? platformHelperExe : null,
  };
}

/**
 * helper env 配置编码（契约 §D3）：FLEETSEEK_WPD_CONFIG＝base64(UTF-8 JSON)。
 * cfg schema：{ mode:"launch"|"wait", exe:<绝对路径>, argv:[...], profileName, timeoutMs?:<仅 wait> }。
 */
export function encodeHelperConfig(cfg) {
  return Buffer.from(JSON.stringify(cfg), "utf8").toString("base64");
}

function defaultIcaclsRunner(args) {
  // 契约 §D4：spawnSync("icacls", args)（不依赖 PATH 之外的 shell）；任何失败都不抛。
  // encoding:null＝无损读回（fix/335-icacls-locale，Refs #335 回归）：stdout/stderr 为 Buffer，
  // 消费侧统一 latin1 归一化（icaclsText）。禁用 encoding:"utf8"——非英文 Windows 控制台
  // （中文 CP936/GBK）的 icacls 输出经 utf8 有损解码必现 U+FFFD，winpc 实机坐实该解码错位
  // 曾把正常中文输出误判不可读并 fail-closed 拒授予，令沙箱在非英文 Windows 整体失效。
  return spawnSync("icacls", args, { encoding: null, windowsHide: true });
}

/**
 * icacls 读回归一化（fix/335-icacls-locale，Refs #335 回归）：Buffer → latin1 字符串
 * （字节↔字符一一对应、零信息丢失，任何控制台代码页都不损字节形态）；字符串原样使用
 * （既有测试 mock 与普通调用方的串形态兼容）；其余（null/undefined）→ 空串。
 * #368 后消费侧仅剩失败诊断（icaclsFailureReason）；ACL 判定已改 /save SDDL 通道零消费
 * stdout。禁止直接模板串化 Buffer（模板串化＝utf8 有损解码，正是被退役的 U+FFFD
 * 误判指纹的根源）。
 */
function icaclsText(value) {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("latin1");
  return "";
}

/**
 * 解码 `icacls <dir> /save <tmp>` 产物（#368；r4 真机终证，WS-W7 诊断轮 Server 2025 CI 捕获
 * 真实产物原始字节；r5 启发式升级见下）。四面解码，优先级＝BOM 兼容形 → 无 BOM UTF-16LE
 * **结构信号**（真形 CRLF 四字节指纹）→ 无 BOM UTF-16LE **整份占比判**（兜底）→ latin1
 * 兜底（简单 fixture/mock 兼容形，W335-13t④ 锁）：
 *  ① BOM 兼容形：FF FE 起手（旧版 Windows/文档记载的 UTF-16LE+BOM 形）→ 剥 BOM 解 utf16le。
 *  ② 无 BOM UTF-16LE 启发式：**真机真形即此**（无 FF FE，起手 `66 00`＝'f'+NUL）——三轮红
 *    （r1–r3 全 no-sddl）的根因＝无 BOM 落 latin1 兜底 → 文本 `f\x00l\x00…D\x00:\x00` 交错
 *    NUL → 任何 `D:` 锚必不命中。
 *  ②a 结构信号（r5，Refs #368 第五轮 P2）：buffer 任意位置含 `0d 00 0a 00`（utf16le CRLF）
 *    → utf16le。旧启发式仅采样前 128B——维护者实证 P2 功能缺陷：**40 汉字叶名真实产物前 128B
 *    全 CJK 码元（奇数位 NUL＝0）→ 判回 latin1 → no-sddl → 该目录远程 PAC 永久失效**；Windows
 *    叶名可达 255 码元纯 CJK，整份占比也不保证 ≥0.5（SD 行 ASCII 太短被叶名稀释）。结构信号
 *    与占比互补：latin1/ANSI 文本出现该四字节序列概率≈0——真 CRLF＝`0d 0a` 相邻无交错 NUL
 *    （13t④ latin1 兼容面恒真 CRLF，不可能命中）；刻意伪造含真 NUL 的 latin1 输入本身＝损坏/
 *    伪造文件，即使误判 utf16le 也乱码无锚 → no-sddl fail-closed，安全侧不变。
 *  ②b 占比判（r5 改为**整份**偶化，不再仅采样前 128B；保留作纯 LF 无 CRLF 极端伪造面兜底）：
 *    奇数位 NUL 占配对数比例 ≥0.5 → UTF-16LE。攻防账与旧版同构——
 *    · 防漏（真形必命中）：真实内容＝ASCII 主导——SDDL 行恒 ASCII（trustee＝缩写/SID 字面，
 *      flags/类型字符全大写 ASCII），utf16le 下每码元高字节（奇数位）＝00；真机样本整文件皆然
 *      （比例＝1.0）。常规中文路径行占比低时整份比例仍 ≥0.5（W335-13u⑮ 中文路径格 8/64 CJK
 *      → 0.875）；纯 CJK 长叶名面由 ②a 结构信号承担（r5 双判互补，见上）。
 *    · 攻不吞（latin1 面不丢）：latin1/ANSI 文本字节流恒单字节、无交错 NUL（奇数位 NUL 比例
 *      ≈0，13t④ 格＝0/17 → 不触发启发式）。含大量真 NUL 的 latin1 输入本身＝损坏/伪造文件，
 *      误判 utf16le → 乱码无锚 → no-sddl fail-closed，安全侧。
 *    · 残余攻击面不新增：伪造文件刻意构造「奇数位 ≥50% NUL 且按 utf16le 解出 AC ACE」诱使
 *      skipped（零触碰），与既有 latin1 面直接伪造 `D:(A;;GA;;;AC)` 串等价，无新风险面；
 *      误向仅 skipped/deny（皆零触碰），不可能借道误触发 grant 之外的动作。
 *  ③ latin1 兜底：字节↔字符一一对应无损，锁无 NUL 的串形 fixture/mock。
 * 行形态（单行/两行/拼接段）与本解码无关——本函数只做字节→文本归一化，段定位与判定全在
 * judgeAclFromSaveFile（SDDL 段语法锚，与行形态无关；真形两行一组已登记为其注释事实清单）。
 */
/** utf16le CRLF 结构信号（r5 解码双判之一，攻防见 decodeAclSaveFile 注释 ②a）。 */
const UTF16LE_CRLF_SIGNAL = Buffer.from([0x0d, 0x00, 0x0a, 0x00]);

function decodeAclSaveFile(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  // r5 双判（Refs #368 第五轮 P2）：②a 结构信号 ∪ ②b 整份占比。旧「仅前 128B 采样」占比判
  // 被维护者实证证伪（40 汉字叶名真形判回 latin1 → 远程 PAC 永久失效），完整攻防账见上方 JSDoc
  // ②a/②b；两判皆不触发才落 latin1 兜底。
  if (buf.includes(UTF16LE_CRLF_SIGNAL)) return buf.toString("utf16le");
  // ②b 整份偶化占比（原 128B 采样窗废除——长 CJK 路径把 ASCII SD 行稀释出窗外即漏判，P2 根因）。
  const n = buf.length - (buf.length % 2);
  const pairs = n / 2;
  if (pairs >= 4) {
    let oddNull = 0;
    for (let i = 1; i < n; i += 2) if (buf[i] === 0) oddNull++;
    if (oddNull / pairs >= 0.5) return buf.toString("utf16le");
  }
  // ③ latin1 兜底（无 BOM/无信号/占比不足＝非 UTF-16 面；锁串形 fixture/mock，13t④）。
  return buf.toString("latin1");
}

/**
 * 从 /save 文本判定 ALL APPLICATION PACKAGES 是否已有显式 ACE（#368 幂等判据）。
 * 锚＝**SDDL 段语法锚**（r3 整改，Refs #368 第三轮）——r1 `\sD:` 单锚、r2 `(?:^|\s)D:` 双锚
 * 皆为「行形态定位」，真机决定性证伪：Windows Server 2025 GitHub runner CI 实跑（提交 a39ed9f，
 * 双锚版）WS-W7 真机往返格红，reason＝no-sddl 且非 save-missing（62ms，文件存在可读）。r3 当时
 * 登记主假想「SDDL 段拼接裸 SD（`O:BAG:SYD:P(A;…`，`D:` 前是上一段值字符 `Y`）」并据此改段语法级
 * 锚，**不依赖 `D:` 的任何前置边界**；r4 根因终证（WS-W7 诊断轮原始字节，见下方事实清单）修正：
 * 真产物实为两行一组（SD 行独立行首 `D:PAI(`），三代红真凶＝解码缺口（无 BOM UTF-16LE 落
 * latin1，NUL 交错致一切锚必不命中）而非行定位——拼接假想证伪；但段语法锚不对行形态设任何
 * 前提，真形与假想形通吃、**r4 锚零改动**（真形行首 `D:PAI(` 天然命中主锚，解码修好即命中）：
 *  · 主锚（ACE 段级）`D:([A-Z]*)\(`——`D:`＋零或多大写 DACL flags＋紧跟 `(`。从命中处 `D:` 起对
 *    行余部扫 ACE 段。必命中：①行首 `D:(A;…`（两行兼容形）②行首 `D:P(A;…`（protected 形）
 *    ③拼接 `O:BAG:SYD:P(A;…`（r3 假想形，`Y` 紧邻也命中；r4 终证该假想形非真形，兼容面保留）④单行 `<path> D:(A;…` 行中形
 *    ⑤拼接路径无关的各种 `…xD:(` 变体⑥`D:` 前后带任意段值/空白。必不命中：①盘符路径行
 *    `D:\data`（`D:` 后是 `\`，不在 flags 字符类）②一切路径内容（Windows 路径名不允许 `:`，
 *    唯一 `D:` 来源即盘符，后必跟 `\`）。
 *  · 辅锚（空 DACL 保语义，仅记 sawSddl 不产 ACE）`D:[A-Z]*(?=\r?\n|$)`——`D:`＋零或多大写
 *    flags 字符后直接行尾/文件尾＝裸空 DACL 段（`D:`、`D:P`、`D:AI`、`D:AR`）。**r4 复验字符类
 *    放宽**（review-q4b：旧类 `[PAZ!^]` 缺 I/R——AskDS dump 证裸 `D:AI` 形存在，且恰可能是
 *    `/inheritance:d` 清空后空 DACL 的真形，不成锚＝fail-closed 功能盲区）；放宽无误授予面：
 *    辅锚仅记 sawSddl、无法遮蔽主锚判定（主锚命中的行根本不走辅锚）；`D:\` 盘符路径行仍必不
 *    命中（`[A-Z]*` 空配后 lookahead 遇 `\` 失败）；mid-line 裸 `D:` 仍须行尾。命中且该行无主锚 →
 *    sawSddl、零 ACE → none → grant，保留 W335-13s 空 DACL 授予语义（13s 格语义不变）。
 *    **裁决＝案 A（保语义）而非案 B（裸 `D:` → no-sddl fail-closed）**，安全论证：误判方向唯一
 *    ＝「多算 sawSddl 无 ACE → none → grant」；文件确为 /save 产物时带 DACL 的 SD 必有 `D:` 段，
 *    裸行尾 `D:` 段无 `(`＝真空 DACL，「无包 ACE→可授予」本就是正确语义；真实 Windows 路径名
 *    不能以 `D:`＋属性字符收尾（`:` 非法），误伤仅在伪造/损坏文件场景，其后果＝执行本函数本就
 *    被要求可能执行的正常授予（幂等、记账可回收），无新增风险面；反之案 B 会把真实空 DACL 目录
 *    （合法可授予面）一律 fail-closed 拒授予，修复目的落空方向更差。已登记（W335-13u⑩）。
 *  · 骨架不变：逐行扫描、多行 union、整体「全文件无任何锚 → no-sddl fail-closed」（0 字节/仅
 *    BOM 文件无 `D:` 段仍 no-sddl，W335-13u⑤锁）。
 * 残余风险（r3 如实登记）：
 *  · sddl-malformed fail-closed（r5 扩面）：锚后 `(...)` 段**段数 ≠6／type 空／type 不属于三族／
 *    括号未闭合／配对后残留**（含路径名括号落入扫描范围的伪造形态、奇数字节截断解码尾）→
 *    整文件不可辨认 fail-closed，绝不误授予（OSB-004）。
 *  · 误 skipped／误 explicit-deny 两形态（交叉复核 q4b 对 r2 实证，均安全侧零触碰）：锚后扫描
 *    范围内出现 6 字段且 trustee 恰等 AC/SID 的字面括号段时——type ∈ allow 族 → 误 skipped；
 *    type ∈ deny 族 → 误 explicit-deny。r2 双锚下真实可达（`D:\x (a;b;c;d;e;AC)` 路径行被 `^D:`
 *    误锚即产出误 skipped）；r3 主锚后路径行永不成锚，唯一残余可达面＝真坐 D: 段之后的同线
 *    非 DACL 括号段（SACL/label 等）恰含包主体 trustee。方向仍安全：误 skipped 零触碰且 skipped
 *    不进回收集（卸载绝不连坐他人 ACE）；误 explicit-deny 仅拒授予 fail-closed。两者皆不产生
 *    误授予／误回收。回归锁＝W335-13u⑪（该形态 r3 下必 no-sddl）。
 *  · 「(x86) 安装目录位于 D: 盘」功能边保留：`D:\Program Files (x86)\…` 类路径行同时含盘符 `D:`
 *    与字面括号——主锚对 `D:\` 不成锚、该行不入括号解析面（即便落 `D:` 段后，`(x86)` 1 字段 ≠6
 *    亦 fail-closed 不误授予），判定不受影响（此类路径合法存在，D 盘安装场景真实高频）。
 *  · 干净边界截断（r5 收尾登记，④ 残余两形态之一）：截断点恰落在最后一个完整闭合 ACE 之后
 *    （如 AC ACE 整条丢失、产物干净结尾）——语法整体可辨认且 judge 无从与「真实无 AC 文件」区分
 *    → none → granted；**信息论上无法与真实无-AC 文件区分**，任何解析器都不可辨认。生产路径经
 *    **exit-status fail-closed**：icacls 中途被杀→exit≠0（status!==0 在 judge 前即拦截记 failed，
 *    零触碰）；exit-0 截断产物迄今仅注入通道（mock/伪造）可现。**翻转条件**：若真实 icacls 调用
 *    路径证出存在 exit-0 干净边界截断产物，以完整性 oracle（/save 产物与工作集结构/逐字节核对）
 *    重议本登记。
 *  · SD 行中断（r5 收尾登记，④ 残余两形态之二）：产物形如 `D:PAI\n(A;;GR;;;AC)`（SD 行被从行中
 *    切断）——主锚 `D:[flags](` 不成锚（该行无 `(`）、辅锚仅记 sawSddl、AC 段所在次行无 `D:` 锚
 *    不入解析面 → AC 隐藏 → none → granted。缓解事实＝真实格式为**单行 SD**（r4 真机字节终证：
 *    SD 行恒 `D:[flags](` 起、ACE 段同行闭合），且生产截断切在 EOF 非行中（→未闭合 malformed），
 *    故本形态＝损坏/伪造专属。可选安全模式加固（本版**未实施**，取舍归维护者）：全文件无主锚
 *    （仅辅锚）且某行行首匹配 `/^\([A-Z]{1,2};/`（ACE 类型形态的悬挂括号段）→ 判 sddl-malformed；
 *    **朴素「行首 `(`」规则禁用**——会误伤 `(archive)` 类合法叶名行（括号起手叶名真实存在）。
 *  · 真形已证事实登记（r4 终证＝WS-W7 诊断轮捕获 Server 2025 CI 真实 `/save` 产物原始字节：
 *    `bytes=164`，起手 `66 00`，无 `FF FE`）：①编码＝**无 BOM UTF-16LE**——三轮 no-sddl 的根因，
 *    由 decodeAclSaveFile 无 BOM 启发式修复（W335-13u⑫–⑮ 真机字节格锁定）；②行结构＝**两行
 *    一组**：路径行（可为相对叶名形——本次 icacls 按叶名写 `fleetseek-335-sddl-lPuC9j`）＋行首
 *    `D:[大写flags](` 的 SD 行（flags 恒大写，本次 `PAI`）——r3 主锚对该真形天然兼容，锚不动；
 *    ③无 `S:` 段（E-3 成立）、trustee 大写缩写形（`SY`/`BA`，包主体为 `AC`；E-4 配对成立）。
 *    WS-W7 保留回归锁语义：真机往返＋失败附 `/save` 原始字节诊断（hex＋可打印化）仍是最强
 *    形态锁——真形若再漂移，CI 日志直接给出字节。
 * 裁决规格（r5 严格化，Refs #368 第五轮——维护者真机复核 P1：r4 版对「截断/残留静默容忍」与
 * 「非 A/D 前缀类型静默忽略」两条路径皆误授予，后果链＝granted→记账→卸载 /remove:g 连坐删除
 * 该 trustee 既有 ACE＝危险侧）：
 *  · **语法**：ACE 段 `(type;flags;rights;object-guid;inherit-object-guid;trustee)`——MS-SDDL
 *    实测（主会话逐形验证，r5 更正早期「对象 ACE＝7 字段/trustee＝第 7 段」误表述）：标准 ACE 与
 *    对象 ACE（OA/OD/OU/OL 含 object-guid 与 inherited-object-guid 两槽）**一律 6 段**，GUID 槽
 *    恒存在可空；trustee **恒取第 6 段**，trim+大写后与 ACL_SDDL_APP_PACKAGE_TRUSTEES **精确**
 *    相等才算命中（禁子串/前缀——#368 P2b 教训不变）。段数 ≠6 或 type 空＝无法辨认 → 整文件
 *    sddl-malformed fail-closed（5 段/7 段/畸形/截断形态统一入此门）。
 *  · **类型三族精确判定**（常量处 #368 r5 退役注；替换旧双 startsWith——OA/OD/未知类型在旧判下
 *    双双落空被静默忽略＝r5 P1 危险）：trustee 命中 AC/SID 集合时——
 *      allow 族（SDDL_ALLOW_ACE_TYPES）→ allow 命中（skipped 零触碰）；
 *      deny 族（SDDL_DENY_ACE_TYPES）→ deny 命中短路（explicit-deny 零触碰，**deny 优先于
 *      allow**，不覆盖用户显式拒绝——优先级保持现状）；
 *      审计/告警族（SDDL_AUDIT_ACE_TYPES）→ **不判 allow/deny，置保守位 conservativeSkip**：
 *        全文件无任何 allow/deny 命中且 trustee 命中 AC → 该目录 skipped。论证＝对象上存在引用
 *        AC 的显式条目＝该对象 ACL 语义超出本解析器可证明范围，零触碰比误授予安全。SACL 内 AU
 *        维持现行「零触碰」观感但改走**显式语义路径**——旧版 skipped 靠 type.startsWith("A")
 *        巧合 ＋ S: 段吸收（S:(AU…) 的 A 开头为真才命中），非语义判定；回归锁 W335-13v。
 *      类型非空且不属于三族 → 无法证明安全 → 整文件 sddl-malformed（未知＝fail-closed）。
 *    非 AC trustee 的 ACE 正常解析不影响结论（`(OA;…;;BA)` 不得算 AC 命中——精确匹配锁
 *    W335-13v 兼防「任何 OA 一律 skipped」的过度收紧）。
 *  · **括号顺序配对扫描**（r5，禁 matchAll 静默跳过——截断尾巴被静默吞掉＝P1 根路径之一）：主锚
 *    `D:[A-Z]*(` 命中起，`(`…`)` 逐对配对；①未闭合 `(`（至文本尽头无 `)`）②最后一个 `)` 之后
 *    存在非空白残留——`S:`/`O:`/`G:` 段引导**与其配对内容属合法残留面**：其括号内容与 DACL ACE
 *    同池解析（现状吸收行为不变；trustee 命中 AC 的 allow→skipped＝安全侧；注释登记「SACL 吸收
 *    为保守零触碰非精确 DACL 判定」；SACL-allow 误 skipped 系 r3 已登记残余面，方向零触碰）
 *    ③行内含 `)` 而 `(` 未先行（配对着陆错位）→ 整文件 sddl-malformed fail-closed 零触碰。
 *    奇数字节截断经解码产生的尾部 `\x00`/U+FFFD 亦落残留检测（W335-13v 截断格）。
 *  · r5 否证登记（维护者判 P1）：旧版以「exit-0 截断产物无现实产生机制」为由容忍截断/残留——
 *    **已否证**（mock runner 端到端，latin1 文本注入即复现误授予）。**fail-closed 是设计原则而非
 *    概率权衡**：凡产物无法被证明整体可辨认，一律零触碰。
 * 注意：继承 ACE 不随 /save 落盘——旧「继承来的包 ACE → skipped」语义就此结束，此后一律
 * 显式 grant；安全侧不变：回收集仅记账自授予（grantedAclTargets），卸载绝不连坐他人授权。
 * @returns {{kind:"decision", decision:"allow"|"deny"|"none"} | {kind:"error", reason:string}}
 */
function judgeAclFromSaveFile(buf) {
  const text = decodeAclSaveFile(buf);
  let sawSddl = false;
  let sawAllow = false;
  let conservativeSkip = false; // r5 审计/告警族保守位：无任何 allow/deny 命中且 trustee 命中 AC → skipped（论证见头注释）
  for (const line of text.split(/\r?\n/)) {
    // r3 主锚（#368）：SDDL 段语法级定位，不要求任何前置边界（拼接段 `…YD:P(` 亦命中）；
    // 盘符 `D:\…` 必不成锚（`\` 不在 flags 字符类）——r2 路径行误锚面就此根除。
    // r5：单锚判定（锚仅定位，行不入解析面与否由下配对扫描决定）——matchAll 静默跳过形态退役。
    const anchor = line.match(/D:([A-Z]*)\(/);
    if (!anchor) {
      // r3 辅锚（空 DACL 段，裁决案 A 见上注释）：`D:`＋大写 flags 直接行尾＝有 DACL、零 ACE。
      // r4 复验放宽字符类 [PAZ!^]→[A-Z]*（D:AI/D:AR 盲区，放宽安全性论证见函数头注释；回归锁
      // ＝W335-13u⑯）。行已由 split(/\r?\n/) 剥除行尾符，逐行 (?=\r?\n|$) 与其 /gm 全文形等价；
      // 刻意不加 /g，避免 RegExp.test 的 lastIndex 跨行状态残留。
      if (/D:[A-Z]*(?=\r?\n|$)/.test(line)) sawSddl = true;
      continue;
    }
    sawSddl = true;
    // r5 顺序配对扫描（攻防账见头注释；首个主锚起＝行余全量扫描，后续主锚的 ACE 已含于其中）。
    // 变异自检①的开关面＝本配对循环的三处检出点（未闭合／配对后行内残留／行末残留终检）。
    let pos = anchor.index;
    let scannedAny = false;
    for (;;) {
      const open = line.indexOf("(", pos);
      if (open === -1) {
        // 尾随残留检查（最后一个 `)` 之后到行尾）：非空且不属 S:/O:/G: 段引导面（S:( 换行续段形
        // 的引导串在行尾、其括号内容在后续行按现状独立扫描——跨行 S:(AC 伪造残留面沿 r3 登记口径，
        // **吸收池方向由族决定**（r5 口径修正：此前「仅 skipped 安全侧」失实）：allow→skipped／
        // deny→explicit-deny 短路／审计族→conservativeSkip，全方向零触碰——AU-in-S: 走
        // conservativeSkip＝skipped；allow 族（A/OA/…）入 S: 仍判 allow→skipped＝安全侧；唯
        // OD-in-S: 之类 SACL 语义非法形态按 deny 短路处理（实测 explicit-deny，方向保守）
        // ）→ 无法辨认 fail-closed。
        const rest = line.slice(pos);
        if (!rest.includes("(") && rest.trim() !== "" && !/^[SOG]:/.test(rest.trim())) {
          return { kind: "error", reason: "read-unreadable: sddl-malformed (DACL 段后存在无法辨认的残留内容)" };
        }
        break;
      }
      if (line.indexOf(")", pos) !== -1 && line.indexOf(")", pos) < open) {
        // 配对错位：`(` 之前存在游离 `)`（正常 DACL/S:/O:/G: 面逐对配对后永不产生）→ 无法辨认。
        return { kind: "error", reason: "read-unreadable: sddl-malformed (括号配对错位，无法辨认)" };
      }
      const close = line.indexOf(")", open + 1);
      if (close === -1) {
        // 未闭合 `(`：至行（＝该次配对扫描的文本面）尽头无 `)`。r5 否证登记：旧版以「exit-0 截断
        // 产物无现实机制」为由静默容忍此形态——已否证，见头注释 P1 事实；fail-closed 是设计原则。
        return { kind: "error", reason: "read-unreadable: sddl-malformed (括号未闭合，产物疑似截断，无法辨认)" };
      }
      const f = line.slice(open + 1, close).split(";");
      // 段数门（r5）：一律 6 段（标准/对象 ACE 同构，GUID 两槽恒存在可空）；≠6＝无法定位
      // trustee＝无法辨认。变异自检②的开关面＝下方 trustee 段序与三族集合。
      if (f.length !== 6 || f[0].trim() === "") {
        return { kind: "error", reason: "read-unreadable: sddl-malformed (ACE 段字段数非 6 或类型为空，无法辨认 trustee)" };
      }
      const type = f[0].trim().toUpperCase();
      const isAllow = SDDL_ALLOW_ACE_TYPES.includes(type);
      const isDeny = SDDL_DENY_ACE_TYPES.includes(type);
      const isAudit = SDDL_AUDIT_ACE_TYPES.includes(type);
      if (!isAllow && !isDeny && !isAudit) {
        // 三族之外＝无法证明其授权语义＝整体不可辨认（未知＝fail-closed，r5 规格）。
        return { kind: "error", reason: `read-unreadable: sddl-malformed (未登记 ACE 类型「${type}」，无法辨认其授权语义)` };
      }
      const trustee = f[5].trim().toUpperCase(); // 恒第 6 段（r5 实测语法，MS-SDDL 标准/对象 ACE 同构）
      if (ACL_SDDL_APP_PACKAGE_TRUSTEES.includes(trustee)) {
        if (isDeny) {
          return { kind: "decision", decision: "deny" }; // 既有显式拒绝包：零触碰（deny 优先，不覆盖用户显式 deny）
        }
        // 三族互斥（上方未知类型门已保证三真值恰有一个为真；deny 已在上面短路返回）：allow→记账
        // 命中；audit→保守位。**显式 isAudit 门**（非裸 else）——保守位只能由审计族置位，杜绝
        // 「未知/allow 漏判被兜底成保守 skipped」的过度收紧（变异自检②的锁定面＝此处 isAudit）。
        if (isAllow) sawAllow = true;
        else if (isAudit) conservativeSkip = true; // 审计/告警族：不判 allow/deny，仅置保守位（语义论证见头注释）
      }
      scannedAny = true;
      pos = close + 1;
    }
    // 行尾残留终检：已扫过 ≥1 个配对段且行末残留非空白、非 S:/O:/G: 段引导（含 `)` 孤立尾巴与
    // 截断解码尾 \x00/U+FFFD）→ 无法辨认 fail-closed。
    if (scannedAny) {
      const rest = line.slice(pos).trim();
      if (rest !== "" && !/^[SOG]:$/.test(rest)) {
        return { kind: "error", reason: "read-unreadable: sddl-malformed (DACL 段后存在无法辨认的残留内容)" };
      }
    }
  }
  if (!sawSddl) return { kind: "error", reason: "read-unreadable: no-sddl (/save 产物无任何 SDDL 行)" };
  return { kind: "decision", decision: sawAllow || conservativeSkip ? "allow" : "none" };
}

/** 本进程生命周期内实际授予成功的目录集（closeAll 回收依据；契约 §D4「回收：closeAll()」）。 */
const grantedAclTargets = new Map();

/**
 * 授予 ALL APPLICATION PACKAGES RX（裁决 2 落地；#368 读路改造，Refs #335/#368）。
 * 幂等判据＝`icacls <dir> /save <tmpfile>` 产物 SDDL 中存在 trustee ∈
 * {AC, S-1-15-2-1} 的显式 allow ACE（locale 无关、SID 级精确匹配；退役旧显示名启发式，
 * 理由见 ACL_SDDL_APP_PACKAGE_TRUSTEES 处 #368 退役注）。
 * 目标目录：/grant *S-1-15-2-1:(OI)(CI)(RX)；祖先目录：/grant *S-1-15-2-1:(RX)（非继承 traverse）。
 * 语义三分（读失败 fail-closed 教训 Refs #335 逐字保留）：读成功可辨认且含包 ACE → skipped；
 * 读成功可辨认且无包 ACE → grant；读失败（error/status≠0/空结果/signal）或产物不可辨认
 * （save-missing/no-sddl/sddl-malformed）或 trustee 显式 deny → fail-closed 零触碰仅记 failed。
 * saveFile＝os.tmpdir() 下 pid+随机名（每目录唯一），finally 必回收（rmSync force，幂等）。
 * **任何失败都不抛**（无权/目录不可写 DACL → 汇总 failed → 调用方继续走探针 → 探针自然失败 → OSB-004）。
 * @returns {{granted: string[], skipped: string[], failed: Array<{path: string, reason: string}>}}
 */
export function ensureWindowsPacSandboxAcl({ grantTargets, icaclsRunner = defaultIcaclsRunner } = {}) {
  const summary = { granted: [], skipped: [], failed: [] };
  const inherit = Array.isArray(grantTargets?.inherit) ? grantTargets.inherit : [];
  const traverse = Array.isArray(grantTargets?.traverse) ? grantTargets.traverse : [];
  for (const [dir, flags] of [
    ...inherit.map((d) => [d, "(OI)(CI)(RX)"]),
    ...traverse.map((d) => [d, "(RX)"]),
  ]) {
    if (typeof dir !== "string" || dir.length === 0) continue;
    let saveFile = null;
    try {
      // saveFile 走平台原生 join：os.tmpdir() 是宿主临时目录（win32 生产形态下原生＝win32，
      // 语义不变；darwin/linux 跨平台测试不产生反斜杠畸形路径）。
      saveFile = nativePath.join(os.tmpdir(), `fleetseek-wpd-acl-${process.pid}-${randomBytes(8).toString("hex")}.acl`);
      // #368：读路＝`/save` 落盘产物，判定零消费 stdout/stderr（后者仅入失败诊断）。
      const readRes = icaclsRunner([dir, "/save", saveFile]);
      if (!readRes || readRes.error || readRes.status !== 0) {
        summary.failed.push({ path: dir, reason: icaclsFailureReason(readRes) || "read failed" });
        continue;
      }
      let decision;
      try {
        decision = judgeAclFromSaveFile(readFileSync(saveFile));
      } catch {
        summary.failed.push({ path: dir, reason: "read-unreadable: save-missing (/save 报成功但无产物)" });
        continue;
      }
      if (decision.kind === "error") {
        // 产物不可辨认＝与读失败同等 fail-closed：零触碰、零授予、零记账（read-unreadable 语义）。
        summary.failed.push({ path: dir, reason: decision.reason });
        continue;
      }
      if (decision.decision === "allow") {
        summary.skipped.push(dir); // 已含该 SID 显式 ACE（幂等跳过；skipped 绝不进回收集——卸载连坐回归锁）
        continue;
      }
      if (decision.decision === "deny") {
        summary.failed.push({ path: dir, reason: "read-unreadable: explicit-deny (存在显式拒绝 ALL APPLICATION PACKAGES 的 ACE，零触碰)" });
        continue;
      }
      const grantRes = icaclsRunner([dir, "/grant", `${WINDOWS_ALL_APP_PACKAGES_SID}:${flags}`]);
      if (grantRes && !grantRes.error && grantRes.status === 0) {
        summary.granted.push(dir);
        const key = path.resolve(stripWinExtendedPrefix(path.normalize(dir))).toLowerCase();
        if (!grantedAclTargets.has(key)) grantedAclTargets.set(key, dir);
      } else {
        summary.failed.push({ path: dir, reason: icaclsFailureReason(grantRes) });
      }
    } catch (err) {
      summary.failed.push({ path: dir, reason: err?.message ?? String(err) });
    } finally {
      // #368：saveFile 恒回收（含 grant 失败/异常路径）。回收失败不改变本目录已判定的结论——
      // Windows AV/索引器瞬时持文件时 rmSync 会 EPERM/EBUSY 穿透 finally、把异常抛出 ensure()，
      // 违反「任何失败都不抛」契约（交叉复核 A4）；故吞掉回收异常，tmp 文件生命周期由 OS 临时
      // 目录语义＋后续清理兜底（pid+随机名，永不复用，残留无判定影响）。
      if (saveFile) {
        try {
          rmSync(saveFile, { force: true });
        } catch {
          /* 静默：回收失败不改判、不上抛（见上） */
        }
      }
    }
  }
  return summary;
}

function icaclsFailureReason(res) {
  if (!res) return "no-result";
  if (res.error) return res.error.code ?? res.error.message ?? "spawn-error";
  // 交叉复核 P1 收口（Refs #335）：?? 不兜底空串——stderr 为 "" 时曾直接丢掉 stdout 诊断，改 || 回退；
  // status===null 即进程被 signal 杀死，reason 必须带 signal 留痕供排障。
  // 诊断行经 icaclsText 无损归一化（Refs #335 修复）：Buffer 读回不得再走模板串化的 utf8 有损解码；
  // || 回退必须在**归一化后**判断——空 Buffer 是真值，直接 `res.stderr || res.stdout` 会让 encoding:null
  // 形态下恒定的空 stderr Buffer 吞掉 stdout 诊断（|| 空串回退语义仅限字符串世界）。
  const stderrText = icaclsText(res.stderr);
  const detail = (stderrText.trim() ? stderrText : icaclsText(res.stdout)).trim().split("\n")[0];
  const signal = res.status === null ? ` signal=${res.signal ?? "unknown"}` : "";
  return `exit=${res.status}${signal}${detail ? ` ${detail.slice(0, 200)}` : ""}`;
}

/**
 * 回收本模块实际授予的 ACE（/remove:g *S-1-15-2-1）。幂等；任何失败都不抛。
 * @returns {{granted: string[], skipped: string[], failed: Array<{path: string, reason: string}>}}
 */
export function revokeWindowsPacSandboxAcl({ grantTargets, icaclsRunner = defaultIcaclsRunner } = {}) {
  const summary = { granted: [], skipped: [], failed: [] };
  const inherit = Array.isArray(grantTargets?.inherit) ? grantTargets.inherit : [];
  const traverse = Array.isArray(grantTargets?.traverse) ? grantTargets.traverse : [];
  for (const dir of [...inherit, ...traverse]) {
    if (typeof dir !== "string" || dir.length === 0) continue;
    try {
      const res = icaclsRunner([dir, "/remove:g", WINDOWS_ALL_APP_PACKAGES_SID]);
      if (res && !res.error && res.status === 0) {
        summary.granted.push(dir); // 回收动作执行成功（无论此前是否存在显式 ACE）
      } else {
        summary.failed.push({ path: dir, reason: icaclsFailureReason(res) });
      }
    } catch (err) {
      summary.failed.push({ path: dir, reason: err?.message ?? String(err) });
    }
  }
  return summary;
}

/**
 * closeAll 回收入口（契约 §D4「卸载/停用统一清理口」）：仅回收本进程实际授予（granted）的目录，
 * skipped（预存在）不动；回收失败保留记录供下次重试；未授予过 → 零成本 no-op。幂等；任何失败都不抛。
 */
export function revokeWindowsPacSandboxAclIfGranted({ icaclsRunner = defaultIcaclsRunner } = {}) {
  if (grantedAclTargets.size === 0) {
    return { granted: [], skipped: [], failed: [] };
  }
  const targets = { inherit: [...grantedAclTargets.values()], traverse: [] };
  const summary = revokeWindowsPacSandboxAcl({ grantTargets: targets, icaclsRunner });
  for (const dir of summary.granted) grantedAclTargets.delete(path.resolve(stripWinExtendedPrefix(path.normalize(dir))).toLowerCase());
  return summary;
}

/**
 * 在真实 Windows helper（AppContainer + Job）下同步执行最小能力探针（OSB-007，契约 §D5）。
 * ensureAcl（best-effort，失败不抛——未授予时探针将自然失败）→ wait 模式 spawnSync helper：
 * 探针码逐字节仿 defaultLinuxProbe（vm 1+1 与 import worker 模块），exit 0 才算过。
 * **永不抛**：helper 缺失/架构不支持/探针失败/超时一律 false → OSB-004 默认拒绝。
 */
export function defaultWindowsProbe(probeData = {}) {
  try {
    const { sandboxExecPath, execRealpath, workerRealpath, grantTargets } = probeData ?? {};
    if (
      typeof sandboxExecPath !== "string" ||
      hasUnsafeWinPathChars(sandboxExecPath) ||
      typeof execRealpath !== "string" ||
      hasUnsafeWinPathChars(execRealpath) ||
      typeof workerRealpath !== "string" ||
      hasUnsafeWinPathChars(workerRealpath)
    ) {
      return false;
    }
    if (!existsSync(sandboxExecPath)) return false;

    // ACL best-effort 授予（裁决 2）：失败不抛——未授予时探针自然失败 → OSB-004。
    if (grantTargets && typeof grantTargets === "object") {
      ensureWindowsPacSandboxAcl({ grantTargets });
    }

    const isElectronForm = path.basename(execRealpath).toLowerCase() !== "node.exe";
    const workerHref = pathToFileURL(workerRealpath).href;
    // 探针码与 defaultLinuxProbe/defaultProbeSandbox 逐字节同形（vm 1+1 ＋ import worker 模块）。
    const probeCode = `import vm from "node:vm"; import ${JSON.stringify(workerHref)}; if (vm.runInNewContext("1+1") !== 2) process.exit(2); process.exit(0);`;
    const argv = [];
    if (isElectronForm) argv.push("--no-stdio-init");
    argv.push(
      "--preserve-symlinks-main",
      "--preserve-symlinks",
      `--max-old-space-size=${WINDOWS_PAC_WORKER_HEAP_LIMIT_MB}`,
      "--input-type=module",
      "-e",
      probeCode,
    );
    const cfg = {
      mode: "wait",
      exe: execRealpath,
      argv,
      profileName: makeHelperProfileName(),
      timeoutMs: WINDOWS_SANDBOX_PROBE_TIMEOUT_MS,
    };
    const res = spawnSync(sandboxExecPath, [], {
      encoding: "utf8",
      // ELECTRON_RUN_AS_NODE=1 保证 electron 形态 worker 以 node 模式启动（node.exe 形态忽略该变量）；
      // FLEETSEEK_PAC_STDIO_IPC 显式置 "0"：探针 worker 只 import  worker 模块验证可加载，
      // 绝不可进入 stdio JSON-lines 形态（否则 readline 抢占探针退出路径）。
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        FLEETSEEK_PAC_STDIO_IPC: "0",
        FLEETSEEK_WPD_CONFIG: encodeHelperConfig(cfg),
      },
      timeout: WINDOWS_SANDBOX_PROBE_SPAWN_TIMEOUT_MS,
      killSignal: "SIGKILL",
      windowsHide: true,
      stdio: "ignore",
    });
    return res?.status === 0;
  } catch {
    return false;
  }
}

/**
 * 父侧 shim（契约 §D1）：helper launch-and-exit ＋ 继承管道 JSON-lines ＋ pid getter 对齐。
 *
 * 形态：spawnProcess(helperExe, [], {stdio:["pipe","pipe","pipe"], windowsHide:true, env})——
 * helper CreateProcessW worker（worker stdio＝helper 继承的同一组匿名管道句柄）后写 ack（stderr JSON 单行）
 * 并立即退出。shim 对外暴露与 ChildProcess 对齐的接缝：
 *   - pid getter：ack 行解析前 null，之后为 worker PID（transport watchdog/RSS 块在 win32 自然跳过）；
 *   - send(msg)：JSON.stringify(msg)+"\n" 写 helper stdin（经继承管道达 worker）；携带
 *     deliveryMarker 时经 write 回调在「帧全部推入内核管道」后写交付标记（#335 交付门，
 *     见 spawnWindowsSandboxWorker 注释）；
 *   - stdout 按行 JSON.parse：{id,outcome} → emit("message")；非 JSON 诊断行忽略；跨 chunk 半行拼接；
 *   - stderr 逐行找 ack（JSON.parse 失败即忽略该行的诊断前缀）；ok:false 记失败原因；
 *     **首 ack 即锁**：首个成功 ack（契约 §D3 全形态：ok:true＋mode:"launch"＋pid 正整数＋
 *     helper 字符串）之后的 ack 形态行一律忽略——防最坏前提下 worker 经继承 stderr 管道写
 *     伪造 ack 劫持 _workerPid（kill() 误杀任意进程）；
 *   - #372 pre-resume note（Refs #372；helper 于 CreateProcessW 成功后、ResumeThread 前写
 *     {preResume:true,mode:"launch",pid,helper}——非 ack：无 ok/sid 字段，不置 _acked，不改终态形态）。
 *     first-wins 记录＝仅接受**历史上第一条**合法 note（闩一次性，消费杀后不重开）：该行写出时
 *     worker 仍挂起、不可能已写出任何字节，FIFO 管道 ⇒ 首条必为 helper 真 note，worker 不可伪造。
 *     PID 于 resume 前可达 ⇒ 父侧三处回收挂起 worker（worker 无 stdin-EOF 自救，父侧
 *     TerminateProcess 是唯一收尸人）：① kill() 先于成功 ack 且 note 已达→直杀 note PID；
 *     ② note 到达时 helper 已退且无成功 ack→即收；③ helper 无成功 ack 终态（exit/close）→自动
 *     回收（note 若在途则 50ms 宽限窗口，ackDrain 同型）。每次直杀均为消费杀（先置 null 再杀＝
 *     每 PID 至多一次，PID 复用误杀防护）。旧 helper（无 note 行）＝全路径 no-op，行为与修复前一致。
 *   - helper 子进程终态：无 ack → 先 emit("error")，随后一律 emit("exit") → emit("close")（携带 code）。
 *     终态判据＝helper exit ＋ stdout EOF（node child "close" 语义：stdio 流全部消费完毕；
 *     launch 模式下 worker 持有继承的 stdout 写端，故 close 必晚于 worker 应答——实测验证）。
 *   - kill(sig)：pid 已知 → process.kill(pid, sig)（win32 上 Node 语义＝TerminateProcess；
 *     进程已退 ESRCH 吞掉）＋关闭三条流；pid 未知 → 保留 stderr 待 ack 后补杀。helper 尚存活时立即杀。
 * 全程无未处理 rejection/error：三条流均挂 error 吞噬 handler，终态一律经 exit/close 表达。
 *
 * #335 交付门（launch-and-delivery-gated-exit；win32 CI run 50344030248 根因修复）：
 * Node ChildProcess 在子进程退出瞬间关闭父侧 child.stdin 写流（丢弃未决写队列＋关写端），
 * 而 helper「ack 后即退」必然早于 worker 首次读——大于管道缓冲的请求帧会在途被截断（worker
 * 收半帧 fail-closed → 父侧 EVAL_FAILED）。交付门：helper ack 后有界轮询交付标记（≤3s）再退；
 * 父侧 send 经 write 回调（＝请求帧全部字节推入内核管道；内核缓冲字节在写端关闭后仍可被
 * worker 读取）写标记。deliveryMarker 缺省（旧父侧/测试工装）时 send 保持旧形态（无回调写标记），
 * helper 无标记配置即 ack 后退——两侧向后兼容。标记写失败（磁盘错误）吞掉：无标记 → helper
 * 上限退 → EVAL_FAILED，与 worker 坏路径同型（裁决接受）。
 */
export function spawnWindowsSandboxWorker({ helperExe, launchConfig, deliveryMarker } = {}, deps = {}) {
  const spawnProcess = deps.spawnProcess ?? spawn;
  return new WindowsSandboxWorkerShim(helperExe, launchConfig, deliveryMarker, spawnProcess);
}

class WindowsSandboxWorkerShim extends EventEmitter {
  constructor(helperExe, launchConfig, deliveryMarker, spawnProcess) {
    super();
    this._workerPid = null;
    this._acked = false;
    this._ackFailure = null;
    this._pendingKillSig = null;
    this._ackDrainTimer = null;
    // #372 pre-resume note 消费态（Refs #372）：note PID／首条 note 已收闩（first-wins 一次性，
    // 消费杀后不得重开——防 worker 复活期伪造 note 二次劫持杀目标）／无 ack 终态回收宽限定时器。
    this._preResumePid = null;
    this._preResumeNoteSeen = false;
    this._preResumeReapTimer = null;
    this._closing = false;
    this._errorEmitted = false;
    this._exitEmitted = false;
    this._closeEmitted = false;
    this._helperExitCode = null;
    this._helperExited = false;
    this._stdoutBuf = "";
    this._stderrBuf = "";
    // #335 交付门标记路径（transport win32 build 生成，经 config 同步达 helper）；
    // 缺省/空串/非 string 一律视为未启用（旧形态）。
    this._deliveryMarker = typeof deliveryMarker === "string" && deliveryMarker.length > 0 ? deliveryMarker : null;

    // helper 由宿主 JS 直接 spawn（三管均由 libuv 在父侧创建）；worker env 经 helper 继承透传
    // （lpEnvironment=NULL），故 FLEETSEEK_PAC_STDIO_IPC/FLEETSEEK_WPD_CONFIG 在此注入。
    this._child = spawnProcess(helperExe, [], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        FLEETSEEK_PAC_STDIO_IPC: "1",
        FLEETSEEK_WPD_CONFIG: launchConfig,
      },
    });
    this._wire(this._child);
  }

  /** ack 前 null，ack 后为 worker PID（契约 §D1）。 */
  get pid() {
    return this._workerPid;
  }

  /** 同步暴露 helper 三条流（契约 §D1；transport 只用 send/kill/on/pid，此处为完整性）。 */
  get stdin() {
    return this._child?.stdin;
  }

  get stdout() {
    return this._child?.stdout;
  }

  get stderr() {
    return this._child?.stderr;
  }

  _wire(child) {
    // 三条流的 error 一律吞噬：终态统一由 exit/close 表达，全程无未处理 error/rejection。
    child.stdin?.on("error", () => {});
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => this._onStdoutChunk(chunk));
    child.stdout?.on("end", () => {
      // stdout 半关闭：EOF 时残余半行防御性按最后一行尝试解析（worker 协议行恒以 \n 结尾）。
      if (this._stdoutBuf.trim().length > 0) this._maybeMessage(this._stdoutBuf);
      this._stdoutBuf = "";
    });
    child.stdout?.on("error", () => {});
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => this._onStderrChunk(chunk));
    child.stderr?.on("end", () => {
      // helper 退出前沿 stderr 残余半行防御性找 ack（ack 恒以 \n 结尾，此处为兜底）。
      if (this._stderrBuf.trim().length > 0) this._maybeAck(this._stderrBuf);
      this._stderrBuf = "";
    });
    child.stderr?.on("error", () => {});
    child.on("error", (err) => {
      this._emitErrorOnce(err);
    });
    child.on("exit", (code) => {
      this._helperExitCode = code;
      this._helperExited = true;
      // 终态判定延迟到 child "close"（node 语义：全部 stdio 流消费完毕）——
      // 此时 ack/诊断行必已全部送达，避免 exit 早于 stderr 数据消费的竞态。
      if (this._pendingKillSig !== null && !this._acked) this._scheduleAckDrainClose();
      // #372：helper 无成功 ack 终局 → 回收挂起 worker（note 已知即收；在途则 50ms 宽限）。
      if (!this._acked) this._schedulePreResumeReap();
    });
    child.on("close", (code) => {
      this._emitTerminal(code);
    });
  }

  _emitErrorOnce(err) {
    if (this._errorEmitted) return;
    this._errorEmitted = true;
    this.emit("error", err);
  }

  _emitTerminal(code) {
    if (this._closeEmitted) return;
    this._closing = true;
    clearTimeout(this._ackDrainTimer);
    this._ackDrainTimer = null;
    // #372 终态兜底：helper 已无任何未决路径（流全消费、close 前 stderr 已尽数解析），撤销
    // 宽限定时器后做最后一次消费杀——无成功 ack 且 note PID 仍在册＝挂起 worker 无人认领，收尸。
    clearTimeout(this._preResumeReapTimer);
    this._preResumeReapTimer = null;
    this._reapPreResumeWorker();
    this._closeStreams({ includeStderr: true });
    if (this._deliveryMarker) {
      try {
        rmSync(this._deliveryMarker, { force: true });
      } catch {}
    }
    // 无 ack（含 ack 失败）→ 先 error（契约 §D3：读不到 ack 即 error 终态），随后一律 exit → close。
    if (!this._acked && !this._errorEmitted) {
      const detail = this._ackFailure
        ? `stage=${this._ackFailure.stage}${this._ackFailure.win32Error !== undefined ? ` win32Error=${this._ackFailure.win32Error}` : ""}`
        : "helper exited without ack";
      this._emitErrorOnce(new Error(`windows sandbox helper failed: ${detail}`));
    }
    if (!this._exitEmitted) {
      this._exitEmitted = true;
      this.emit("exit", code);
    }
    this._closeEmitted = true;
    this.emit("close", code);
  }

  _onStderrChunk(chunk) {
    this._stderrBuf += chunk;
    let idx;
    while ((idx = this._stderrBuf.indexOf("\n")) >= 0) {
      const line = this._stderrBuf.slice(0, idx);
      this._stderrBuf = this._stderrBuf.slice(idx + 1);
      this._maybeAck(line);
    }
    if (this._stderrBuf.length > SHIM_STREAM_BUFFER_LIMIT) {
      this._stderrBuf = this._stderrBuf.slice(-65536);
    }
  }

  _maybeAck(line) {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    // 首 ack 即锁（深审加固，Refs #335）：首个成功 ack 之后，后续一切 ack 形态行一律忽略
    // （仍走诊断行路径，零状态变更）。最坏前提（vm 已被绕穿、脚本拿到宿主 realm）下 worker
    // 经继承的 stderr 管道可写伪造 ack——若不锁，_workerPid 可被劫持，后续 kill() 误杀任意
    // 进程。pid 只认 helper 自身的首个 ack。
    if (this._acked) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return; // 非 JSON 诊断行（前缀无关）一律忽略
    }
    if (!parsed || typeof parsed !== "object") return;
    // #372 pre-resume note 消费（Refs #372）：见类 JSDoc——非 ack 语义：绝不置 _acked（无成功
    // ack 的终态仍按契约 error），仅记录回收用 PID。first-wins 闩一次性：合法 note 至多接受
    // 一条，消费杀（_preResumePid 置 null）后亦不重开——否则 worker 恢复执行后伪造的第二条
    // preResume 行可在消费后二次劫持杀目标，违背与「首 ack 即锁」同级的深审口径。
    if (
      parsed.preResume === true &&
      !this._preResumeNoteSeen &&
      parsed.mode === "launch" &&
      typeof parsed.pid === "number" &&
      parsed.pid > 0 &&
      typeof parsed.helper === "string"
    ) {
      this._preResumeNoteSeen = true;
      this._preResumePid = parsed.pid;
      // 待补杀先于 note 到达（kill→note 时序）：立即直杀 note PID（消费杀）。不关流：ackDrain
      // 的无 ack 终态收敛保持 W335-5b 锁定形态。
      if (this._pendingKillSig !== null) {
        const sig = this._pendingKillSig;
        this._pendingKillSig = null;
        try {
          process.kill(this._preResumePid, sig);
        } catch {
          /* ESRCH/EPERM 吞掉：终态由 close 表达 */
        }
      }
      // note 晚于 helper exit 到达（数据事件迟滞）：helper 已无成功 ack 终局 → 即收（回收幂等）。
      if (this._helperExited && !this._acked) this._reapPreResumeWorker();
      return;
    }
    // 接受条件＝契约 §D3 成功 ack 全形态：ok:true ＋ mode:"launch"（wait 形态 ack 只经探针
    // spawnSync 消费，永不进 shim）＋ pid 正整数 ＋ helper 字符串（helper 版本标识）。
    if (
      parsed.ok === true &&
      parsed.mode === "launch" &&
      typeof parsed.pid === "number" &&
      parsed.pid > 0 &&
      typeof parsed.helper === "string"
    ) {
      this._acked = true;
      clearTimeout(this._ackDrainTimer);
      this._ackDrainTimer = null;
      // #372：成功 ack 已达＝worker 已恢复执行（helper 在 resume 前才写 note），回收职责交还
      // 既有正常 kill/ack 补杀路——撤销待决宽限定时器，note 回收全部失效（_reap 的 _acked 闸同效）。
      clearTimeout(this._preResumeReapTimer);
      this._preResumeReapTimer = null;
      this._workerPid = parsed.pid;
      // 待补杀（kill 先于 ack 到达）：ack 后立即对 worker PID 补杀。
      if (this._pendingKillSig !== null) {
        const sig = this._pendingKillSig;
        this._pendingKillSig = null;
        try {
          process.kill(this._workerPid, sig);
        } catch {
          /* ESRCH 等吞掉：终态由 close 表达 */
        }
        this._closeStreams({ includeStderr: true });
      }
      return;
    }
    if (parsed.ok === false) {
      if (this._pendingKillSig === null) {
        clearTimeout(this._ackDrainTimer);
        this._ackDrainTimer = null;
      }
      this._ackFailure = {
        stage: typeof parsed.stage === "string" ? parsed.stage : "unknown",
        win32Error: parsed.win32Error,
      };
    }
  }

  _onStdoutChunk(chunk) {
    this._stdoutBuf += chunk;
    let idx;
    while ((idx = this._stdoutBuf.indexOf("\n")) >= 0) {
      const line = this._stdoutBuf.slice(0, idx);
      this._stdoutBuf = this._stdoutBuf.slice(idx + 1);
      this._maybeMessage(line);
    }
    if (this._stdoutBuf.length > SHIM_STREAM_BUFFER_LIMIT) {
      this._stdoutBuf = "";
    }
  }

  _maybeMessage(line) {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return; // 非 JSON 行忽略（worker 协议流之外的内容不得进入 message）
    }
    if (parsed && typeof parsed === "object" && parsed.id !== undefined && typeof parsed.outcome === "string") {
      this.emit("message", parsed);
    }
  }

  /** 父→worker 一行 JSON 请求写 helper stdin（经继承管道达 worker）。stdin 不可用时同步抛——
   *  transport 的 send try/catch 会收敛为 killChild＋EVAL_FAILED。 */
  send(msg) {
    const stdin = this._child?.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded || stdin.closed) {
      throw new Error("windows sandbox worker stdin unavailable");
    }
    const payload = `${JSON.stringify(msg)}\n`;
    if (this._deliveryMarker) {
      // #335 交付门：write 回调＝请求帧全部推入内核管道 → 写交付标记 → helper 见标记（或 3s
      // 上限）退出。写失败（含 EPIPE/磁盘错误）吞掉：无标记 → helper 上限退 → EVAL_FAILED。
      stdin.write(payload, (err) => {
        if (err || this._closing || this._closeEmitted || this._helperExited) return;
        try {
          writeFileSync(this._deliveryMarker, "delivered");
        } catch {
          /* 吞掉：上限退出兜底与 worker 坏路径同型 */
        }
      });
      return;
    }
    stdin.write(payload);
  }

  /** 终止：pid 已知→直杀 worker＋关流；#372 note PID 已知（ack 未达）→直杀 note PID；
   *  皆未知→待补杀；helper 尚存活则同时终止。 */
  kill(sig = "SIGKILL") {
    if (this._workerPid !== null) {
      try {
        process.kill(this._workerPid, sig);
      } catch {
        /* ESRCH（进程已退）/EPERM 等吞掉：终态由 close 表达 */
      }
    } else if (this._preResumePid !== null) {
      // #372：成功 ack 未达但 pre-resume note 已达——worker 可能仍挂起（无 EOF 自救），等不到
      // ack 后补杀，直杀 note PID（win32＝TerminateProcess，对挂起进程同样有效）。
      // 消费杀：先置 null 再杀＝每 PID 至多一次直杀（PID 复用误杀防护）。
      const pid = this._preResumePid;
      this._preResumePid = null;
      try {
        process.kill(pid, sig);
      } catch {
        /* ESRCH/EPERM 吞掉：终态由 close 表达 */
      }
    } else {
      // ack 与 note 均未达：记录待补杀；保留 stderr 消费 helper 已写出的 ack/note，才能补杀 worker。
      this._pendingKillSig = sig;
    }
    // helper 可能仍在等待交付标记，无论 worker PID 是否已知都应立即回收。
    if (!this._helperExited) {
      try {
        this._child?.kill(sig);
      } catch {}
    }
    this._closeStreams({ includeStderr: this._workerPid !== null });
    if (this._helperExited && this._workerPid === null && !this._acked) this._scheduleAckDrainClose();
  }

  _scheduleAckDrainClose() {
    if (this._acked || this._closeEmitted || this._closing || this._ackDrainTimer !== null) return;
    // helper 无 ack 退出后，worker 可能仍持有继承的 stderr 写端。给已缓冲 ack 留出消费窗口，
    // 然后关闭 stderr，确保 child 的 close 和 PAC worker 槽位结算不依赖该 worker 退出。
    this._ackDrainTimer = setTimeout(() => {
      this._ackDrainTimer = null;
      if (!this._acked && !this._closeEmitted) this._closeStreams({ includeStderr: true });
    }, 50);
    this._ackDrainTimer.unref();
  }

  /** #372 消费杀（Refs #372）：note PID 在册且无成功 ack → 置 null 后直杀。
   *  每 PID 至多一次（消费语义）；成功 ack 后回收职责交还正常路（_acked 闸）。 */
  _reapPreResumeWorker() {
    if (this._preResumePid === null || this._acked) return;
    const pid = this._preResumePid;
    this._preResumePid = null;
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* ESRCH（worker 恰已自退）/EPERM 吞掉：回收目标已达成或不可达 */
    }
  }

  /** #372：helper 已 exit 且无成功 ack——note 已达则即收；note 可能在途（stderr 数据事件
   *  迟滞于 exit 事件）则留 50ms 消费窗口再收（ackDrain 同型，unref 不拖进程退出）。 */
  _schedulePreResumeReap() {
    if (this._acked || this._closeEmitted || this._closing || this._preResumeReapTimer !== null) return;
    if (this._preResumePid !== null) {
      this._reapPreResumeWorker();
      return;
    }
    this._preResumeReapTimer = setTimeout(() => {
      this._preResumeReapTimer = null;
      if (!this._acked && !this._closeEmitted) this._reapPreResumeWorker();
    }, 50);
    this._preResumeReapTimer.unref();
  }

  _closeStreams({ includeStderr = true } = {}) {
    const child = this._child;
    try {
      child?.stdin?.end();
    } catch {}
    try {
      child?.stdout?.destroy();
    } catch {}
    if (includeStderr) {
      try {
        child?.stderr?.destroy();
      } catch {}
    }
  }
}
