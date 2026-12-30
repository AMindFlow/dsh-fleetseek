# windows-sandbox — Windows AppContainer PAC worker 原生 launcher helper（WP-D1 / #335）

> 来源：[#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) / [#335](https://github.com/AMindFlow/dsh-fleetseek/issues/335)；绑定契约：[WP-D-335-PLAN.md](../../docs/project/WP-D-335-PLAN.md) §D2/§D3；可行性证据：[SPIKE-20261218-WP-D0-WINDOWS.md](../../docs/project/SPIKE-20261218-WP-D0-WINDOWS.md)（A5–A8）；裁决：[WP-D-DECISIONS-AND-EXPECTATIONS.md](../../docs/project/WP-D-DECISIONS-AND-EXPECTATIONS.md)。
>
> 本 helper 由宿主 JS（`src/windows-sandbox.js`，WP-D2 范围）以 `child_process.spawn` 直接 spawn：helper 在零 capability 的 AppContainer ＋ Job Object 里直接 `CreateProcessW` worker 本体（**无包装壳**），随后按模式写一行 JSON ack 到 stderr；launch 模式经交付门有界退出（见下「无包装壳」条，[Refs #335]）。worker 的 stdin/stdout/stderr ＝ helper 从自身 `GetStdHandle` 复制出的同一组继承句柄——父进程↔worker 的 IPC 通道就是这条继承管道（JSON-lines over stdio，OSB-006 §4 落地形态）。

## 文件

| 文件 | 作用 |
| --- | --- |
| `windows-sandbox-helper.cpp` | 生产 helper 源码（自 `scripts/spike/windows-wp-d0/launcher.cpp` 演化：删除落盘/argv 配置改 env 配置；新增 Job 句柄入 handle list、双模式 ack、stale profile 清理、`--version` 诊断）。 |
| `helper-win32-x64.exe` | 随 npm 包分发的预编译产物（MSVC x64、`/MT` 静态链接）。**不随本工作包提交**——由 CI 产物回提（主会话负责）。 |
| `SHA256SUMS` | 预编译产物的 sha256（同上，CI 产物回提）。 |
| `../../scripts/build-windows-helper.ps1` | 构建脚本：vswhere 定位 VS → vcvars64 导入环境 → `cl` 编译（`/Brepro` 决定论）→ 打印产物 sha256。 |

`src/` 在 `package.json files` 白名单内，本目录随 npm 包分发（与 `src/linux-sandbox/` 同口径）。仅支持 win32-x64；`win32+arm64` 无产物 → 适配器 `build` 返回 `null` → OSB-004 默认拒绝。

## 运行时形态与红线

- **零 capability、零 restricted SID**：`CreateAppContainerProfileW` 零 capability；`PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` 的 `SECURITY_CAPABILITIES` 仅含 `AppContainerSid`。
- **无包装壳**：helper launch 模式为 **launch-and-delivery-gated-exit**（[Refs #335]，精化自「写 ack 即 `ExitProcess(0)`」）：写 ack 后若有 `deliveryMarker` 配置，5ms 轮询该标记文件（3s 上限有界驻留），见标记删标记再 `ExitProcess(0)`；无标记配置保持旧行为（ack 后即退）。helper 仍不转发任何运行期字节（stdio 句柄直通 worker，不在字节路径）、无可交互循环——不构成包装壳红线保持。交付门根因与判据：win32 CI run 50344030248——Node 在子进程退出瞬间关闭父侧 child.stdin 写流（丢弃未决写队列＋关写端），helper「ack 后即退」必然早于 worker 首次读，大于管道缓冲的请求帧在途被截断；父侧 write 回调（帧全部入内核管道）后写标记，helper 见标记即安全退出。`child.pid` 语义由父侧 shim 按 ack 的 worker PID 对齐。
- **句柄白名单**：worker 只继承 `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` ＝ `[stdin, stdout, stderr, job]` 四件（`bInheritHandles=TRUE`；其余继承面为零）。
- **Job 句柄归属 worker**（PLAN §D2 关键差异）：helper 的 Job 句柄 `DuplicateHandle` 置 inheritable 并放入 handle list → worker 成为 Job 句柄最后持有者。helper 在 `CreateProcessW` 返回后关闭自己的 job 副本；launch ack 后关闭自身 job 句柄——此时 worker 仍持有继承副本，`KILL_ON_JOB_CLOSE` **不**触发（设计意图）；worker 退出时其句柄随进程销毁 → Job 句柄计数归零 → Job 即散，防任何残留。worker 继承的 Job 句柄为**零访问「仅活句柄」**（m2 加固，2026-12-19 深审）：Job 保活与 `KILL_ON_JOB_CLOSE` 只依赖句柄存在/关闭、与访问权无关——worker 无法查询或修改 Job 限制（`ActiveProcessLimit`/`KILL_ON_JOB_CLOSE`），该能力仅存于 helper 进程内并随其退出消失。
- **Job 形态**：`LimitFlags = 0x00002008`（`JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）、`ActiveProcessLimit = 1`、**绝不设任何内存限制**（`ProcessMemoryLimit`/`JobMemoryLimit` 保持 0；裁决 4：不新增原生 RSS，保留堆帽与墙钟）。
- **worker env 继承**：`CreateProcessW` 的 `lpEnvironment = NULL`（`ELECTRON_RUN_AS_NODE`/`FLEETSEEK_PAC_STDIO_IPC` 等随继承透传）；`lpCurrentDirectory = NULL`（不设工作目录）。
- **stdout 零字节**：stdout 是 worker 协议流（JSON-lines），helper 一个字节都不写；控制面全在 stderr（唯一例外：`--version` 诊断模式）。

## 配置（env）

`FLEETSEEK_WPD_CONFIG` ＝ `base64(UTF-8 JSON)`（解码上限 24 KiB；base64 严格＋规范形式校验；UTF-8 严格校验）：

```json
{
  "mode": "launch",            // 必填："launch" | "wait"
  "exe": "C:\\...\\node.exe",  // 必填：worker 可执行文件绝对路径（盘符根或 UNC）
  "argv": ["--preserve-symlinks-main", "..."],  // 必填：字符串数组（可空；命令行首 token 为 exe）
  "profileName": "fsk1734567890123r42",  // 必填：AppContainer profile 名
  "timeoutMs": 2000,           // 仅 wait 模式：1..3600000 整数；launch 模式忽略
  "deliveryMarker": "C:\\Users\\...\\Temp\\fleetseek-335-dlv-fsk1734567890123r42"  // 可选：launch 模式交付门标记文件绝对路径（[Refs #335]）；缺省/空＝旧行为（ack 后即退）
}
```

校验规则（全部失败落 `stage:"config"`）：

- `mode` 仅 `launch`/`wait`；`exe` 非空、无 NUL、绝对路径；`argv` 仅字符串、无 NUL。
- `profileName` 1..64 字符且仅 `[-_. A-Za-z0-9]`（与 `CreateAppContainerProfileW` 的 OS 约束一致，另拒绝路径分隔符 `\` `/` 防目录名逃逸）。约定格式 `fsk<unixMs>r<rand>`（宿主 JS 生成；stale 清理按该前缀回收）。
- `timeoutMs`：wait 模式必填、纯整数、`1..3600000`；launch 模式存在则忽略。
- `deliveryMarker`（可选；[Refs #335] 交付门）：存在即校验为非空字符串、无 NUL、绝对路径；缺省/空＝未启用交付门（launch ack 后即退，旧行为）。wait 模式忽略。
- 多余键忽略（前向兼容）；重复键后见覆盖（与 `JSON.parse` 一致）。

## 控制面协议（stderr）与 ack schema

- **stderr**：诊断行任意（实现前缀 `[windows-sandbox-helper]`，非 JSON——JS 只认 JSON 行），但**最后一条**必须是单行 JSON ack；ack 写出后 helper 不再写任何字节（launch 模式另有一条写于 ack 之前的 pre-resume note JSON 行——非 ack，见下，[Refs #372]）。
- **stdout**：生产模式零字节。

成功 ack（字段顺序与契约示例一致）：

```json
{"ok":true,"mode":"launch","pid":1234,"sid":"S-1-15-2-...","helper":"1.0.0"}
{"ok":true,"mode":"wait","pid":1234,"exitCode":0,"sid":"S-1-15-2-...","helper":"1.0.0"}
```

失败 ack：

```json
{"ok":false,"stage":"create","win32Error":5,"helper":"1.0.0"}
```

pre-resume note 行（**非 ack**，launch 模式专属，写于成功 ack 之前；[Refs #372]）——为闭合 CreateProcessW 挂起态竞态（v0.6.1 §2「已知限制」）而增：helper 于 `CreateProcessW`→`ResumeThread` 窗内被强杀时，挂起 worker 已继承 Job 句柄（`KILL_ON_JOB_CLOSE` 等不到句柄计数归零）、没机会运行 JS 层 stdin-EOF 自救、携 pid 的成功 ack 尚未写出 ⇒ 永久挂起的 worker 无人收尸；本行使 worker pid 在 resume 前可达，父侧得以在无任何成功 ack 的终态下回收该 PID。wait 模式不写（探针/测试专用、`spawnSync` 同步生命周期、父侧无 shim 消费路——其同窗＝main 既有面）。

```json
{"preResume":true,"mode":"launch","pid":1234,"helper":"1.0.0"}
```

- **写入时机**：launch 模式 `CreateProcessW(CREATE_SUSPENDED)` 成功后、`AssignProcessToJobObject`/`ResumeThread` 之前的最早可写点（位置硬约束：中间不得引入任何可阻塞操作——`awaitDeliveryMarker`/stdin 读回绝不可前移到 note 之前，否则本行被交付门 ≤3s 拖后而失效）。写出时刻 worker 仍挂起、不可能已写出任何字节，FIFO 管道 ⇒ 流上**首条** `preResume` 行必为 helper 真写、worker 不可伪造（父侧 first-wins 可信）。
- **非 ack**：字段仅 `preResume`/`mode`/`pid`/`helper`，刻意无 `ok`/`sid`——成功/失败 ack 字节形态零改动，「最后一条必须是 ack」契约不变。新增面仅既有 stderr 控制面一行 `WriteFile`：无新句柄、无新通道、无新 API；helper 零特权、无网络、禁子进程不变。
- **父侧消费**（`src/windows-sandbox.js` shim）：first-wins 一次性闩——仅接受**历史上第一条**合法 note，消费杀后不重开（防 worker 恢复执行后伪造第二条 `preResume` 行二次劫持杀目标）；note 永不置 `_acked`、不改终态形态。回收动作（`process.kill` 直杀挂起 worker，win32 即 `TerminateProcess`、对挂起进程同样有效；消费杀＝先置 null 再杀＝每 PID 至多一次直杀，PID 复用安全）发生在三处，**全部以「无成功 ack」为前提**：① `kill()` 先于成功 ack 且 note 已达 → 直杀 note PID；② note 到达时 helper 已退且无成功 ack → 即收（helper exit 早于 note 解析 → 50ms 宽限窗口，ackDrain 同型）；③ helper 无成功 ack 终态（exit/close）→ 终态兜底回收。成功 ack 到达即回收职责交还既有正常 kill/ack 补杀路（`_acked` 闸，撤销待决宽限定时器）。**旧 helper（无 note 行）＝全路径 no-op，向后兼容。**

`stage` 枚举与 `win32Error` 映射：

| stage | 含义 | win32Error 来源 |
| --- | --- | --- |
| `config` | env 配置缺失/非法，或三个 stdio 句柄缺失 | `87`（`ERROR_INVALID_PARAMETER`，约定值：无 OS 失败码） |
| `profile` | `CreateAppContainerProfileW` 失败 | 该调用的 HRESULT（DWORD） |
| `job` | `CreateJobObjectW`/`SetInformationJobObject`/Job 句柄复制失败 | `GetLastError()` |
| `create` | 属性列表装配或 `CreateProcessW` 失败 | `GetLastError()` |
| `assign` | `AssignProcessToJobObject` 失败（挂起态） | `GetLastError()` |
| `resume` | `ResumeThread` 失败 | `GetLastError()` |
| `timeout` | wait 模式 worker 超出 `timeoutMs` | `1460`（`ERROR_TIMEOUT`，约定值：helper 主动判定） |

## 退出码

- `0`：成功（launch ack 后；wait 模式成功且 worker 退出码映射为 0）。
- `1`：任何失败（失败 ack 已写出）。
- wait 模式成功时：helper 退出码 ＝ worker 退出码的 0..255 映射——`0↔0`；非 0 截断到低 8 位，截断为 0 时强制为 1（保证非 0 仍非 0；探针判据 `exit 0 才算过` 不受影响）。

## 双模式语义

**launch**（请求路径）：`CreateProcessW(CREATE_SUSPENDED)` → `AssignProcessToJobObject` → `ResumeThread` → 写 launch ack → 关闭自身 job/进程句柄 → `ExitProcess(0)`。helper 不驻留；孤儿防护＝worker stdin EOF 自救（父崩溃/卸载 → 管道写端销毁 → worker `exit(0)`）＋ `KILL_ON_JOB_CLOSE` 兜底（机制口径见 PLAN §D2 修订注；效果口径＝无孤儿）。

**wait**（仅能力探针与测试，绝不用于请求路径）：ResumeThread 后不写任何 ack；`WaitForSingleObject(process, timeoutMs)`——worker 退出 → 读退出码 → 写 wait ack → 关闭 job（兜底）→ 按映射退出；超时 → `TerminateProcess` → 写 `stage:"timeout"` 失败 ack → exit 1。JS 侧 `spawnSync timeout` 兜底：helper 被杀 → 其 job 句柄关闭 → worker 句柄归零时 kill-on-close 清场（配合 worker stdin EOF 自救）。

## stale profile 清理（启动早期，best-effort）

helper 每次启动早期枚举 `%LOCALAPPDATA%\Packages`，对**同时**满足下列条件的目录做清理：

1. 目录名匹配 `^fsk\d{13}r`（`fsk` ＋ 13 位 Unix 毫秒 ＋ `r`）；
2. 名字时间戳早于 1 小时（未来时间戳不动）；
3. 名字 ≠ 本次 `profileName`（大小写不敏感；**绝不删本次 profile**）。

动作：`DeleteAppContainerProfileW` ＋ 尽力递归删除其 Packages 目录（清 AC 残留；跳过 reparse point、深度封顶 32）。任何失败静默忽略；**绝不删除不匹配前缀的目录**。launch 模式 ack 前不删自己的 profile（worker 还在用）——worker 退出后的残留由后续启动的 stale 清理回收。

**交付标记 stale 清扫（[Refs #335] 交付门配套）**：同一启动早期枚举 `%TEMP%` 下 `fleetseek-335-dlv-*` 文件，`ftLastWriteTime` 早于 1 小时（同 stale profile 窗口）者 `DeleteFileW`。正常路径下标记由 helper 见标记即删（交付门）；残留形态＝标记在 helper 上限退出后才由父侧写入（病态慢速排空 >3s）——1h 窗口兜底。best-effort，任何失败静默忽略；本次标记必然新鲜（父侧在 ack 前后才写），绝不误删。

## `--version` 诊断模式

仅当 `argv[1] == "--version"` 时向 stdout 打印 `1.0.0\n` 并 exit 0——这是唯一允许写 stdout 的路径。生产 spawn 不带 argv（PLAN §D3 形态可能携带 versionTag，helper 一律忽略：只认 env 配置）。

## 构建

```powershell
# 默认：产物写入 src/windows-sandbox/helper-win32-x64.exe
pwsh -File scripts/build-windows-helper.ps1

# CI 形态：重建到独立目录（不脏化工作树），末行打印 sha256
pwsh -File scripts/build-windows-helper.ps1 -OutDir C:\wpd-rebuild
```

- 工具链：vswhere 定位带 `Microsoft.VisualStudio.Component.VC.Tools.x86.x64` 的 VS，`vcvars64.bat` 导入 Developer Command Prompt 环境（调用形态同 `.github/workflows/wp-d0-windows-357.yml` 已验证版）。
- 编译：`cl /nologo /EHsc /O2 /MT /utf-8 /W3 /D NDEBUG /D WINVER=0x0A00 /D _WIN32_WINNT=0x0A00`；链接 `userenv.lib advapi32.lib`（kernel32 默认）；`/MT` 静态链接 CRT（不依赖 VC redist）。**参数顺序（CI 实证）**：源文件与编译旗标必须在 `/link` **之前**——`/link` 之后的全部参数转交链接器，源文件写在 `/link` 之后会使 cl 收不到源文件而报 `D8003 missing source filename`（run 50335017463／50336193355）；唯一正确形态＝`cl <编译旗标> <源文件> /link /Brepro userenv.lib advapi32.lib`。
- **`/Brepro` 决定论**：链接参数含 `/Brepro`，剥离 PE 时间戳等易变字段——同一源码＋同一工具链重建逐字节一致。这是 CI「由源码重建并校验 sha256」的前提；工具链版本差异（不同 VS 小版本）不要求跨工具链字节一致（同 Linux 口径：固定容器/镜像内重建）。
- 脚本结束向 stdout 打印产物 sha256（小写 hex，最后一行；`Get-FileHash -Algorithm SHA256`）。

## 供应链口径（同 Linux 选项 A）

随 npm 包预编译 `helper-win32-x64.exe` ＋ `SHA256SUMS`（**由 CI 产物回提，主会话负责**；本工作包不提交二进制），源码与构建脚本在仓；CI（`.github/workflows/wp-d-windows-335.yml`，WP-D3 范围）从仓内源码重建 helper 并与提交产物比对 sha256，不符即失败。无提交产物或重建不符 → 探测失败 → OSB-004 默认拒绝。

## 版本与验证边界

- helper 版本 `1.0.0`：ack `helper` 字段与 `--version` 输出的单一事实来源是源码 `kVersionA`（改版本两处同改）。
- 本机（非 Windows）无法编译验证：编译与运行验证由 CI（windows-latest MSVC）与 Win11 真机抽查（WP-D4，PLAN §3 清单）负责；本交付为「编译级严谨」的静态自查版本。
- 未验格如实留白：LPAC、Windows 10、非管理员 ACL 边界、真实 DSH Windows 安装形态等见 [SPIKE 报告 §10](../../docs/project/SPIKE-20261218-WP-D0-WINDOWS.md) 与 PLAN §3。
