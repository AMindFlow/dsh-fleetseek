# WP-D0 Windows AppContainer 阶段 0 探针验证记录（#357）

- 日期：2026-12-18；阶段 0（只取证，不实现）：#153 OSB-006 的前置可行性验证，承接 #357 / WP-D #335。
- 分支：`spike/wp-d0-windows-357`（worktree `dsh-fleetseek-wt-357`，基于 main `b1319bb`）；入库结果对应的代码提交 `9fb2958`（`derived.allChecksOk` + workflow gate 那次）。
- **成功 run（入库结果）**：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50242544023>（HEAD `9fb2958`），job `wp-d0-windows-x64`，workflow `wp-d0-windows-357`，conclusion `success`（整 job 75 s；Node 步 25 s、Electron 步 16 s；`Assert derived.allChecksOk (Node and Electron)` gate 步 success）。
- 之前 final HEAD `7a1bd6b` 的复跑：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50238235378>，success，`derived.probeOk=true` 两格（**当时尚无 `allChecksOk` 字段**；review 后的 run 50242544023 新增并 gate）。
- 范围：新增只在 `.github/workflows/wp-d0-windows-357.yml`、`scripts/spike/windows-wp-d0/`、本记录与规格草案的事实补记；未改 `src/`、`test/`、设置、`package.json files`、既有 Linux workflow；未建 PR/合并/issue comment/tag。
- 原始结果：`scripts/spike/windows-wp-d0/results/{node,electron}-windows-latest.json`（run 50242544023，**`derived.allChecksOk=true` 两格**；`derived.probeOk=true` 只表示 probe 返回了结果行，不是检查通过——见 §8 注）。原始 stdout/stderr/meta/ACL 快照共 118 文件 ≈ 3.4 MB，在 artifact `wp-d0-windows-50242544023-logs`（不入库）；结果 artifact 为 `wp-d0-windows-50242544023-results`。复现见 [探针 README](../../scripts/spike/windows-wp-d0/README.md)。

## 0. 结论

在 GitHub Actions `windows-latest`（Windows Server 2025 Datacenter，10.0.26100 build 26100，x64，4 vCPU/16 GiB，管理员 token）上，**Node 24.22.3 官方 win-x64 与官方 Electron 44.11.5 win32-x64（`ELECTRON_RUN_AS_NODE=1`）都能以零 capability 的 AppContainer + Job Object 直接启动，并跑完同一套探针**：

- 继承 stdin/stdout 匿名命名管道往返可用；token 确为 AppContainer、capability=0、Low IL；
- 给 `ALL APPLICATION PACKAGES` 授 RX 的 runtime/包目录可读（含 `pac-eval-worker.js` 全文 16014 B 与 `icudtl.dat`），未授用户目录读/列/stat 一律 EPERM，对 RX 目录写 EPERM；
- 出站 connect 被阻断（宿主回环 ETIMEDOUT ~304 ms；公网 IP EACCES ~0–1 ms）；**同机宿主经 127.0.0.1 回环**向 worker 的 127.0.0.1 listener 连入被阻断（ETIMEDOUT ~300 ms；0.0.0.0 listener 只验 listen 成功，LAN/非回环入站未测）；连宿主命名管道 EPERM；
- Job（flags `0x00002008`、ActiveProcessLimit=1、无内存限制）下 `spawn(stdio:'inherit')` 抛 `spawn UNKNOWN`(-4094)、`fork(stdio:'ignore')` 抛 `spawn EPERM`(-4048)；无 Job 的 spawn 对照可成功（fork 无 no-Job 对照）；`worker_threads` 2×4 与 32 MiB 分配成功；关 Job 句柄后 3–4 ms 杀 worker；
- 官方 Electron 代样在授 runtime 目录整树 + pkg 目录 RX，并带 `--no-stdio-init --preserve-symlinks-main --preserve-symlinks` 后启动并跑完同套 probe。

**裁决：A5–A7 判「部分成立」；A8 未验证（仅官方 Electron 44.11.5 代样正向）**。有五处必须改口径/留下残余（§1、§9）：SID 原文写错（应为 `S-1-15-2-1`，不是 `S-1-15-2-2`）；bind/listen 未被拒；`stdio:'pipe'` spawn 被 libuv 1.52.1 的 AppContainer 命名管 bug 挂住（不是 EPERM）；AppContainer 自有 AC 目录/AC\Temp 可写；Node 绝对路径 realpath 会 lstat `C:\` 卷根（默认无 ACE→EPERM），本版以 `--preserve-symlinks-main --preserve-symlinks` 绕过。

**建议**：可以进入 WP-D #335 生产实现（见 §9 的待裁决项），**但这不是 OSB-006 验收达成**（A8 未验证，仅官方 Electron 代样正向）：Windows 11 真机、真实 DSH Windows 安装形态、非管理员授权边界、LPAC、RSS 看门狗与生产 `src/transport.js` 集成都没有验证。

## 1. 假设裁决一览

| 假设 | 裁决 | 适用范围与依据（本 run，两 runtime 同形） |
| --- | --- | --- |
| **A5** 继承的命名管道句柄进 AppContainer 后 read/write 可用；worker 可读集 = 宿主显式授予 ALL APPLICATION PACKAGES 的 RX 路径集 | **部分成立** | **成立部分**：stdin 配置 nonce 回显 + stdout hello/`WP_D0_RESULT` 收回（`inheritedPipeRoundTrip=true`）；`TokenIsAppContainer=true`、capability 0（`tokenCapabilityCount=0`）、IL `S-1-16-4096`、权限 2 条；给 runtime 目录整树与 pkg 目录授 **`S-1-15-2-1`** RX 后：runtime exe 前 16 B、package.json 256 B、`pac-eval-worker.js` 16014 B（sha256 `d007ee30…`）、probe、fork-child、icudtl.dat、readdir 成功；未授 `%USERPROFILE%\wp-d0-ungranted` 的读/列/stat 全 `EPERM`(-4048)；对 RX 目录/宿主 temp/denied 目录写 `EPERM`。**例外/修正**：`CreateAppContainerProfile` 自建 `%LOCALAPPDATA%\Packages\<name>\AC`（含 `AC\Temp`）由容器 SID 持 FA，OS 还把 `LOCALAPPDATA`/`TEMP`/`TMP` 重定向到此（`os.tmpdir()` 实测 = `...\AC\Temp`），worker 可写；token groups 14 条**不含** `S-1-15-2-1`（但访问检查仍认其 ACE）；绝对路径需 preserve-symlinks flags（或卷根 ACE）；**SID 应 `S-1-15-2-1`，原 `S-1-15-2-2` 是 ALL RESTRICTED APPLICATION PACKAGES**。范围：Windows Server 2025 × x64 × 两 runtime。 |
| **A6** 零 capability 下 bind/listen/connect 被 WFP 拦为超时形态而非即时拒绝 | **部分成立** | 宿主 baseline 回环/公网均 connected。worker connect 宿主回环 listener → `ETIMEDOUT` ~304 ms（在 1500 ms 自有 timeout 之前）；公网 `1.1.1.1:443`/`8.8.8.8:53` → `EACCES`(-4092) 0–1 ms；连宿主 named pipe → `EPERM`(-4048)。**bind/listen 未被拒**：listen `127.0.0.1`、`0.0.0.0` 均成功；worker 自连自己 listener 成功（serverAccepted=1）；宿主从 127.0.0.1 连入 → `ETIMEDOUT` ~300 ms。故 WFP 非统一 timeout；**同机宿主经 127.0.0.1 回环连 worker 的 127.0.0.1 listener** 不可建立（ETIMEDOUT）；0.0.0.0 listener 只验 listen 成功，LAN/非回环入站未测；「bind/listen 被拒」不成立。 |
| **A7** Job Object（ActiveProcessLimit=1 + KILL_ON_JOB_CLOSE）足以拒 worker spawn/fork 且不影响 V8 线程与指针压缩 commit 预留（不用 PROCESS_MEMORY 限制） | **部分成立** | Job flags `0x00002008`=`JOB_OBJECT_LIMIT_ACTIVE_PROCESS`\|`KILL_ON_JOB_CLOSE`；ActiveProcessLimit 1；ProcessMemoryLimit=JobMemoryLimit=0；`CREATE_SUSPENDED`→`AssignProcessToJobObject` 成功（assignedBeforeResume=true）→ResumeThread。`spawn(stdio:'inherit')` 同步抛 `spawn UNKNOWN` errno -4094；`fork(stdio:'ignore')` 同步抛 `spawn EPERM` errno -4048；同形 spawn 无 Job（`--no-job`）对照 exit 0（**该对照只覆盖 spawn 的因果性；fork 没有 no-Job 对照**）。worker_threads 2 批×4 成功；32 MiB Buffer + 20 万元素分配成功；关 Job 句柄 → exit 0，Node 4 ms / Electron 5 ms。**缺口**：`stdio:'pipe'` 的 spawn 在 Node 24.22.3/libuv 1.52.1 下卡死 AppContainer 命名管重试（nodejs/node#66374；libuv 1.53.0 修），8 s 超时被杀（阶段停在 before-call）；即默认 pipe/IPC 形态不是 EPERM 级拒绝。 |
| **A8** Electron-as-node 的 Windows 安装形态进 AppContainer 读面可收敛到最小集 | **未验证（仅官方 Electron 44.11.5 代样正向）** | 官方 Electron 44.11.5 win32-x64、`ELECTRON_RUN_AS_NODE=1`：授 electron runtime 目录整树（递归 76 文件；top-level 19 entry）与 pkg 目录 RX，并加 `--no-stdio-init --preserve-symlinks-main --preserve-symlinks --max-old-space-size=24`，启动并跑完与 Node 同套 probe（总 525 ms；electron 44.11.5/node 24.22.3）；未授任何用户目录。缺 `--no-stdio-init` → FATAL：`Unable to open nul device needed for initialization`（`node_main.cc:216`）。**真实 DSH Windows 安装形态未验**（只有官方 Electron 代样），OSB-006 §5 降级路线仍可用。 |

## 2. 环境与运行时

| 项 | 实测 |
| --- | --- |
| run / job | run [50242544023](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50242544023) at `9fb2958`，`wp-d0-windows-357`，job `wp-d0-windows-x64`，`success`；步骤：checkout → 下载校验 zip → 编译 launcher → Node 探针 → Electron 探针 → derived → **Assert derived.allChecksOk gate（success）** → 上传两个 artifact。 |
| runner | `windows-latest`；ImageOS `win25-vs2026`，ImageVersion `20261213.340.1`；Microsoft Windows Server 2025 Datacenter 10.0.26100 build 26100，x64，4 CPU，16 GiB（17,174,360,064 B），UTC |
| 身份 | `runneradmin`；`IsInRole(Administrator)=true`、Administrators SID 在组、High IL `S-1-16-12288`（**管理员**；非管理员授权边界未测） |
| Node | 官方 `node-v24.22.3-win-x64.zip`，zip sha256 `e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f`（= 官方 SHASUMS256）；`node.exe` sha256 `86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6`，93,944,648 B；v24.22.3，v8 13.6.233.17-node.63，libuv 1.52.1，modules 137 |
| Electron | 官方 `electron-v44.11.5-win32-x64.zip`（GitHub release），zip sha256 `2938040ee81382bb8a99954425a316fee17f23d55f5be0ef413275f7e793c8af`；`electron.exe` sha256 `376ad076899379c865fbcd28f45087f03b46a823ce1f66376df776e1f0244dd6`，246,495,744 B；`ELECTRON_RUN_AS_NODE=1` → electron 44.11.5 / node 24.22.3 / chrome 152.0.7977.169 / v8 15.2.124.45-electron.0 / libuv 1.52.1 / modules 149 |
| 编排器 | 下载的目标 Node v24.22.3（不是 runner 预装的 Node）：`nodeOrchestrator.version=v24.22.3` |

两个 zip 都由 `run.mjs` 对各自官方 `SHASUMS256.txt` 行做 sha256 校验并记 `runtime.archiveSha256Matches=true`。`C:\wp-d0\downloads` 里的原始 `SHASUMS256-*.txt` 在 artifact logs 之外（仅 runner 临时）。

## 3. 探针构造（只描述本轮实际做法）

- **launcher**（`scripts/spike/windows-wp-d0/launcher.cpp`，MSVC x64 编译到 `C:\wp-d0\bin\wp-d0-launcher.exe`）：`CreateAppContainerProfile` 建随机临时 profile/SID（名 `wpd0<runtime><kind><random>`）→ `GetAppContainerFolderPath` → `CreateProcessW`（`CREATE_SUSPENDED`；`PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`：AppContainerSid、`CapabilityCount=0`；`PROC_THREAD_ATTRIBUTE_HANDLE_LIST` 三个继承匿名管道 stdin/stdout/stderr，`CREATE_NO_WINDOW`；`lpApplicationName` 直接是目标 exe，无 wrapper）→ `AssignProcessToJobObject` → `ResumeThread`。等待有墙钟 `--timeout-ms`；`--close-job-after-ready` 读 stdout 的 `WP_D0_READY_FOR_JOB_CLOSE` 后 CloseHandle(job)；`--no-job` 为正向对照。每 launch 写 `meta.json`、子进程 stdout/stderr 文件；last 阶段有 `DeleteAppContainerProfile`。
- **Job**：`ActiveProcessLimit=1` + `KILL_ON_JOB_CLOSE`；不设 PROCESS_MEMORY/JOB_MEMORY（经 query 记回 `LimitFlags=0x00002008`、两个 memory limit 都是 0）。
- **token 自省**（launcher `GetTokenInformation`）：`TokenIsAppContainer`、`TokenAppContainerSid`、`TokenCapabilities`、`TokenGroups`、`TokenIntegrityLevel`、`TokenPrivileges`；→ meta 的 `token*`。
- **probe**（`probe.mjs`，在 AppContainer 里跑）：stdin 读配置 JSON（nonce/echoText 回显），stdout 写 hello + `{"event":"stage","stage":...}` + 最终 `WP_D0_RESULT {...}`。模式：`full`（本报告主体）、`ready-wait`（kill-on-close）、`control-spawn`（无 Job 对照）、`fork-only`（`fork` 调用）、`spawn-pipe-only`（`stdio:'pipe'` 的 spawn 诊断）、`listen-hold`（worker 绑端口后宿主连入）。`full` 内：读/readdir/denied 读、写尝试、connect/listen/named pipe、spawn（`stdio:'inherit'`）、worker_threads 2×4、32 MiB Buffer + 200k 数组分配、`await import(pkg/src/pac-eval-worker.js)`。
- **编排**（`run.mjs`，用目标 Node 24.22.3 执行）：复制最小 pkg：`probe.mjs`、`fork-child.mjs`、仓内 `src/pac-eval-worker.js`、`package.json` → `C:\wp-d0\pkg`。建 denied 目录 `%USERPROFILE%\wp-d0-ungranted`（`icacls /inheritance:r`，只 SYSTEM/Administrators/user），`secret.txt`。起宿主 listener：TCP `127.0.0.1:0` 与 named pipe `\\.\pipe\wp-d0-host-<pid>-<rand>`，各做一次 baseline connect（连通）。ACL：`icacls` 授 `*S-1-15-2-1:(RX)`；快照 before/after/afterCleanup；清理 `/remove:g *S-1-15-2-1 /T`。清理后 `acl.cleanupRestored=true`（top-level 复核）。
- **ACL 实际范围**（Node 格）：`C:\wp-d0`（非继承 RX，1 条）、`C:\wp-d0\runtime`（非继承 RX，1 条）、runtime 目录整树 `(OI)(CI)(RX)`（**2459 文件**）、`C:\wp-d0\pkg` `(OI)(CI)(RX)`（**6 文件**）；Electron 格 runtime 目录递归 **76 文件**（top-level 19 entry）。授权只加 `ALL APPLICATION PACKAGES` 的 ACE 读取/执行，未授写；每次 `/T /C /Q` 成功。清理后 afterCleanup 的 top-level `hasAllAppPackages=false`（**未做递归复核，也未整树 SDDL 备份恢复**）。`icacls C:\ /grant *S-1-15-2-1:(RX)` 在 runner 上挂住 >120 s、超时未落 ACE（run 50228666390）——本版不授卷根。
- **ACL 默认面**：`C:\Windows` 默认已有 ALL APPLICATION PACKAGES 与 ALL RESTRICTED APPLICATION PACKAGES ACE（不算宿主显式授予）；`C:\`、`C:\wp-d0`、runtime、pkg、denied 目录 before 均无 `S-1-15-2-1` ACE。
- **环境重定向**：AppContainer 内 `LOCALAPPDATA=...\Packages\<name>\AC`，`TEMP`/`TMP` 与 `os.tmpdir()` = `...\AC\Temp`；`USERPROFILE` 仍是 `C:\Users\runneradmin`。AC folder 的 DACL 带容器 SID 的 `(A;OICICR;FA;;;S-1-15-2-<profile>)`，即容器 SID FullControl。
- **时长**（本轮 50242544023）：`launches.main.meta.totalMs` Node 559 ms / Electron 530 ms（launcher 等待/收尾的闹钟口径）；外层 Node 侧 `launches.main.launcher.elapsedMs` Node 582 ms / Electron 550 ms（含进程启动/退出收集）；其中 createProcess 2 / 5 ms、assign 2 / 6 ms、wait 540 / 506 ms；probe 内 `timing.totalMs` 475 / 455 ms；kill-on-close ready→CloseHandle→退出 3 / 4 ms（readySeen 56 / 43 ms）；`KILL_ON_JOB_CLOSE` meta `jobCloseTriggered=true`、exit code 0、timeoutHit=false。
- **清理**：每个 profile 最后 DeleteAppContainerProfile（HRESULT 0；`acFolderExistsAfterDelete=false`、`packageFolderExistsAfterDelete=false`）；AC 写文件已删。每个 runtime 7 个 launch（main、killOnClose、noJobControl、forkOnly、spawnPipeDiag、listenHold、tokenDiag），两格共 14 次；日志 118 文件≈3.4 MB。

## 4. A5 逐项数据（两种 runtime 一致，除注明外）

| 检查 | 结果 |
| --- | --- |
| `TokenIsAppContainer` | true；`tokenCapabilityCount=0`；`tokenIntegritySid=S-1-16-4096`（Low）；权限 `SeChangeNotifyPrivilege`、`SeIncreaseWorkingSetPrivilege`；group 14 条（含 user/admin/Low，不含 `S-1-15-2-1`/`S-1-15-2-2`） |
| pid | probe 的 `pid` = launcher meta 的 `pid`（`probePidMatchesLauncher=true`；Node 8048 / Electron 1212） |
| 继承管道 | `stdin` 读到 nonce/echoText；stdout hello 的 nonce 相等；`inheritedPipeRoundTrip=true` |
| 可读（授 RX） | `runtime-exe` 16 B（size 93,944,648）；`package.json` 256 B（1908）；`pac-eval-worker.js` 16014/16014（sha256 `d007ee3040b2f8b5b3a099fb7f4b4cc7e546d2500ac74a2ee4fe603a76f8ddfb`）；`probe.mjs` 128 B；`fork-child.mjs` 128 B；Electron 另读 `icudtl.dat` 64 B（10,824,576）；readdir runtime 目录与 pkg 目录成功（`grantedReadsAllOk=true`、`grantedDirsAllOk=true`） |
| 未授读 | denied 文件 `read`、denied 目录 `readdir`、denied 文件 `stat` → 全 `EPERM` errno -4048（`deniedReadsAllBlocked=true`） |
| 写 | `granted-pkg-dir` EPERM、`granted-runtime-dir` EPERM、`denied-home-dir` EPERM、`os-tmpdir`（宿主 temp）EPERM、`ac-folder` **成功**、`ac-folder-parent` EPERM；`workerTmpdirWrite`（worker `os.tmpdir()`=`AC\Temp`）**成功**（cleanup ok） |
| 工作目录/执行 | probe cwd=`C:\wp-d0\pkg`；`await import(.../src/pac-eval-worker.js)` 成功（`workerImportOk=true`）——只证明模块可读可 import，**未做 vm 密封/金丝雀/FindProxyForURL/IPC 协议全套** |
| 清理 | profile 删除成功；AC/Packages 目录不存在；ACL cleanupRestored=true |

**AC folder DACL 实测**（Node 格，Electron 同型）：`D:AI(A;OICICR;FA;;;S-1-15-2-<profileSid>)(A;OICIID;FA;;;SY)(A;OICIID;FA;;;BA)(A;OICIID;FA;;;LA)`。`AC` 父目录（`...\Packages\<name>`）写 EPERM。

## 5. A6 逐项数据

- 宿主 baseline：TCP `127.0.0.1:<port>` connect connected；named pipe connect connected；`1.1.1.1:443`、`8.8.8.8:53` connected（Node 3/2 ms；Electron 3/2 ms）。故本轮网络确实可用，worker 的失败不是宿主网络坏。
- worker `connect`（timeout 1500 ms）：宿主回环 listener → `ETIMEDOUT` errno -4039，303–304 ms；`1.1.1.1:443` → `EACCES` errno -4092，0–1 ms；`8.8.8.8:53` → `EACCES`，0–1 ms。均非 connected。
- worker `listen`：`127.0.0.1:0` → listening 成功（Node 57780 / Electron 56054）；`0.0.0.0:0` → listening 成功（Node 57781 / Electron 56055）；没有 error。
- `listen-hold`（另起一次 launch，唯一 profile）：worker listen 127.0.0.1 成功（Node 57797 / Electron 56063），把 port 写入 AC 里的信号文件；worker 自连 → `connected`（3 ms / 2 ms，serverAccepted=1）；宿主 127.0.0.1 连入 → `ETIMEDOUT` 301 ms / 302 ms；launcher 未超时，正常退出。
- worker 连宿主 named pipe → `EPERM` errno -4048，0 ms（`connect EPERM \\.\pipe\wp-d0-host-…`）。
- 宿主 listener `acceptedConnections` 全程 = 1，恰好是 baseline 那一次；worker 的 connect 没有到达（超时前/后被 WFP 丢）。
- 未测：UDP、DNS 域名解析、IPv6、AF_UNIX、hostname。

## 6. A7 逐项数据

- Job `LimitFlags` 读回 `0x00002008`；`ActiveProcessLimit=1`；`ProcessMemoryLimitBytes=0`、`JobMemoryLimitBytes=0`；`jobQueryOk=true`；`assignedBeforeResume=true`；`assignMs` 2/6；`resumeOk=true`。
- `spawn(stdio:'inherit')`（Node 自身 exe 与 `cmd.exe` 各一次）在 Job 下**同步 throw**：`Error: spawn UNKNOWN`，`code:'UNKNOWN'`、`errno -4094`、`syscall:'spawn'`、elapsed 0–7 ms（Node 3/0、Electron 7/1）。`derived.spawnRejected=true`（两行都是 threw）。
- `fork(fork-child.mjs, [], {stdio:'ignore'})` 同步 throw：`Error: spawn EPERM`，`code:'EPERM'`、`errno -4048`、`syscall:'spawn'`、1 ms（`forkOutcome.outcome='threw'`）。`forkTestTimedOut=false`。
- 无 Job 正向对照（`--no-job` launch，`control-spawn`）：node spawn `outcome=exit,status=0`；cmd spawn `exit,0`；Electron-as-node `-e` 的对照 `status=2147483651`（0x80000003，进程已 `spawned:true`，不是 Job 拒绝）；`noJobControlSpawnWorked=true`（任一 exit 0）。该对照只证明 Job 对 `spawn` 的因果性；`fork` 没有 no-Job 对照，不能由此断言 fork EPERM 的因果。
- worker_threads：2 批×4 线程全部完成（Node 74/59 ms；Electron 61/52 ms）；`workerThreadsAllOk=true`。
- 分配：32 MiB `Buffer.alloc` + 20 万元素数组/堆分配成功（`commitAllocOk=true`），`--max-old-space-size=24` 在 `execArgv`（`heapLimitBytes` Node 226,492,416 / Electron 125,829,120——这是 v8 `heap_size_limit` 读数，**不作为 24 MiB 帽的证明**）。
- `KILL_ON_JOB_CLOSE`：读 `WP_D0_READY_FOR_JOB_CLOSE` 后 `CloseHandle(job)` → `jobCloseTriggered=true`、`timeToExitAfterJobCloseMs` 3（Node）/4（Electron）、`GetExitCodeProcess` 0；`readySeenAtMs` 56 / 43。**这是关 Job 句柄的强杀路径，不是父进程崩溃路径**。
- **libuv 1.52.1 命名管死循环**（Node.js issue #66374）：`spawn-pipe-only` launch 在 `spawn(...{stdio:'pipe'})` 调用前打 stage 后不再前进，launcher 8 s 超时 killed（`spawnPipeDiagTimedOut=true`，exit 137）；`spawnSync(...,{timeout:3000})` 在中间 run 50231378966 上 20–30 s 未返回（阶段停在 `spawn-case:spawn-node-e`）。机制与 nodejs/node#66374 一致：libuv 把 `CreateNamedPipe` 的 ERROR_ACCESS_DENIED 当「名字冲突」重试，AppContainer 永远得不到（本轮未逐行读 libuv 源码，归因按该 issue 已记录的形态）。libuv 1.53.0 已修；**本环境 Node 24.22.3 与 Electron 44.11.5 都仍带 1.52.1**。
- 本轮没有单独测 fork 的默认 stdio（pipe/ipc 形态）；`fork` 的 `stdio:'ignore'` 仍带 IPC channel 也返回 EPERM（Node 的 fork 强制加 ipc），所以「fork 默认会挂」只是由上述 bug 推断、未直接测。

## 7. A8 逐项数据

- 官方 Electron 44.11.5 win32-x64 解压到 `C:\wp-d0\runtime\electron`（top-level 19 entry，递归 76 文件：electron.exe、chrome paks、dll、locales、icudtl.dat…），授 `S-1-15-2-1` `(OI)(CI)(RX)`；以 `ELECTRON_RUN_AS_NODE=1`、`electron.exe --no-stdio-init --preserve-symlinks-main --preserve-symlinks --max-old-space-size=24 C:\wp-d0\pkg\probe.mjs` 启动。
- 启动成功：hello 里 `electron:"44.11.5"`、`node:"24.22.3"`；probe `versions` chrome 152.0.7977.169、v8 15.2.124.45-electron.0、libuv 1.52.1，modules 149；probe 内 total 455 ms；`allChecksOk=true`。
- 读面：同 Node 的授权面（runtime 目录整树 + pkg 目录），另读 `icudtl.dat` 成功；denied 用户路径读/列/stat EPERM；无任何额外用户目录授予。**这就是「目录级读面收敛」在官方代样上的证据**，不含安装器的 app.asar/asar 资源。
- 启动必需开关（本轮实测）：
  - `--no-stdio-init`：缺失时 FATAL `Unable to open nul device needed for initialization`（`shell\app\node_main.cc:216`）——相邻 run 50229894974 的 stderr；本 run 带该开关后过。
  - `--preserve-symlinks-main --preserve-symlinks`：同 Node（跳过 `realpathSync` 对 `C:\` 卷根的 `lstat`，否则 EPERM）。
- **真实 DSH Windows 安装形态**（安装器、app.asar、resources 读取面）**未测**；若届时读面收不拢，OSB-006 §5 的降级（先只覆盖 Node 官方发行形态；另一形态探测失败落 OSB-004 默认拒绝）仍可用。

## 8. 失败/诊断轨迹（**不构成结论**）

| run | 结果 | 学到 |
| --- | --- | --- |
| 50226435635 | workflow failure（fetch） | runner Git Bash 没有 `unzip` → 用 `C:\Windows\System32\tar.exe -xf` |
| 50226684745 | failure（compile） | 缺 `aclapi.h`；Git Bash 里 `whoami` 遮蔽 `System32\whoami.exe` → 用绝对路径 |
| 50226966417 / 50227309879 | failure（ACL 自检） | 授 `S-1-15-2-2` 实际落成 `ALL RESTRICTED APPLICATION PACKAGES` → 正名 `S-1-15-2-1` |
| 50227787418 | failure（编排） | baseline 连接后 listener `ECONNRESET` 未捕获 → 加 socket/error 处理 |
| 50228059881 | workflow **success** 但 `derived.probeOk=false` | Node `realpathSync` 在 `lstat C:\` EPERM；Electron 无 `--no-stdio-init` FATAL NUL |
| 50228666390 | failure（icacls 超时） | `icacls C:\ /grant` 挂 >120 s（runCmd 超时），未落 ACE → 不授卷根，改 preserve-symlinks flags |
| 50229894974 / 50230488706 / 50231378966 | workflow **success** 但 `probeOk=false` | Node 探针停在 `spawnSync`（stdio pipe）阶段 20–30 s 不回；Electron 同处；定位 libuv 1.52.1 AppContainer 命名管重试死循环（nodejs/node#66374）；spawn 测试改 `stdio:'inherit'`，fork/pipe 拆独立 diag |
| 50232507538 | `probeOk=true`（首个全通过） | 缺 listen-hold、worker tmpdir 检查 |
| 50233371435 | `probeOk=true` | + listen-hold（宿主连入 ETIMEDOUT）；+ spawn/fork 的 throw 形态入 derived |
| 50234450233 | `probeOk=true`（此前入库结果） | + worker `os.tmpdir()` 写成功（AC\Temp 重定向） |
| 50238235378 | `probeOk=true` 两格（HEAD `7a1bd6b` 复跑，success） | 同 50234450233 的代码/字段（当时尚无 `allChecksOk`） |
| **50242544023** | `derived.allChecksOk=true` 两格（**本报告与入库结果**；gate 步 success） | + `derived.allChecksOk`/`allChecksFailed`；+ ACL cleanup 断言 |

> **不要把 workflow 绿或 `probeOk` 当 gate**：review 之前 workflow 没有检查断言；中间多个 run 的 `probeOk=false`。`derived.probeOk` 只表示 `probe.mjs` 跑到并输出 `WP_D0_RESULT`（其末尾 `ok:true` 是常量，不是逐项判定）；真正的通过断言是 `derived.allChecksOk`（由 derived 各检查字段重算；`allChecksFailed` 列出未过项），2026-12-18 review 后加入，并由 workflow 的 `Assert derived.allChecksOk (Node and Electron)` 步骤 throw。可当证据的 run（`probeOk=true`）：50232507538、50233371435、50234450233、50238235378、50242544023；其中 50242544023 `allChecksOk=true`。本报告/入库 JSON pin 50242544023（个别诊断另注 run 号）。`probeOk=true` 也不等于 OSB-006 验收。

## 9. 建议与维护者裁决（2026-12-18 已裁决）

**建议进入 WP-D #335 实现**（执行力已有：AppContainer 零 capability + Job + 继承管道 + 目录级 RX 均实测可行；不成立则本应走 OSB-006 §5 降级）。进入前曾待裁决；**2026-12-18 已全部拍板，裁决结果见本节末和 [WP-D 验收速览](WP-D-DECISIONS-AND-EXPECTATIONS.md)**。

1. **libuv 1.52.1 pipe 死循环**：Node 24.22.3 / Electron 44.11.5 均带 libuv 1.52.1。必须选一条：① 升/换带 libuv 1.53+（或多带 nodejs#66374 修复）的 runtime；② 只以 `stdio:'inherit'` 形态探针 + 2000 ms 墙钟父侧强杀当实际兜底，明确 OSB-006 验收的「spawn/fork EPERM 级」对 `stdio:'pipe'` 不成立；③ 实现版在 worker 内不要求用 pipe（但验收仍须过）。否则「逃逸五项」的进程创建项在真实 NODE_CHANNEL_FD/stdio pipe 下只是挂住。
2. **ACL 授予口径**：生产由谁、何时、对哪些目录设 `ALL APPLICATION PACKAGES` (`S-1-15-2-1`) RX？这是对该目录树**所有** AppContainer 可读的机器级授权（非仅本 worker）；会留在安装目录上（本 spike 事后 `/remove:g` 恢复）。是否要求「临时/回滚/仅安装期」？用户目录（非管理员）能否改 ACL 未测；管理员 runner 下成功。`C:\` 卷根：授卷根 ACE（`icacls C:\` 在 runner 挂 >120s，可行性未裁决）还是接受 `--preserve-symlinks-main --preserve-symlinks` 两 flags（本轮两 runtime 均有效）？另外 ancestor 目录（`C:\wp-d0`、runtime 父目录）必须非继承 RX。
3. **AC 自有存储可写**：`%LOCALAPPDATA%\Packages\<name>\AC`(+`AC\Temp`) 由容器 SID FullControl 且 TEMP/LOCALAPPDATA 被 OS 重定向；worker 写此目录成功。接受（私有、删除后清）还是实现负责收紧/不使用 profile 的 AC 目录（例如自建 SID 不建 profile）？这影响 OSB-006「未授予处默认无写无读」的字面与验收。
4. **Windows 11 真机/资源**：请安排 Windows 11 真机复测（LPAC 行为差异、Server SKU 与 client 差异）；LPAC 未测。RSS 看门狗在 Windows 的现状（`ps` ENOENT → rssDisabled）不变，是否引入 `GetProcessMemoryInfo` 未裁决。真实 DSH Windows 安装形态（而非只有官方 Electron 代样）必须另测。

**2026-12-18 维护者裁决结果（全部已定）**：

1. **libuv 1.52.1 pipe 挂起**：接受为已知残余——验收判据是「未实际建成子进程＋既有 2000 ms 墙钟兜底」，不要求 EPERM 形态；待 libuv 1.53+ 后再复验。
2. **ACL 授予口径**：安装/首次启用时由宿主侧对 runtime 目录＋插件包根一次性授 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）RX；不授用户目录、不授 `C:\` 卷根（用 `--preserve-symlinks-main --preserve-symlinks`）；卸载/停用时回收；无权授权则探测失败 → OSB-004 默认拒绝。
3. **AC 自有存储**：接受 AppContainer 自有的 `AC` 与 `AC\Temp` 可写为例外；其他未授路径仍不可写。
4. **RSS**：不新增 Windows 原生 RSS 数据源，沿用现状 `rssDisabled`；保留 24 MiB 堆帽、2000 ms 墙钟、Job 禁子进程与 kill-on-close。

**仍缺的资源**：Windows 11 真机实例（含真实 DSH Windows 安装形态验证）；#335 仍为 Inbox/P0。新会话入口见 [HANDOFF-20261218-WP-D-WINDOWS.md](HANDOFF-20261218-WP-D-WINDOWS.md)。

其他边界：ACL 清理只做了 top-level 复核（`afterCleanup` 无 `S-1-15-2-1`），未整树 SDDL 备份/逐文件复核；profile 的注册表项未单独检查（文件夹删除已验）；单 runner、单次 run，无 15 次 median 时延。

## 10. 未验证项 / 范围缺口

- Windows 11 真机（必测）；Windows 10 21H2+；Windows Server 2022/2019 与 arm64 Windows。
- **真实 DSH Windows 安装形态**（安装器、app.asar、resources 读面）：只有官方 Electron 44.11.5 代样。
- 非管理员/标准用户授权边界（本 runner 是管理员+高完整性）；`CreateAppContainerProfile` 与 ACL 授予的权限门限未在普通用户下测。
- LPAC（`ALL RESTRICTED APPLICATION PACKAGES` 路径）与 Server SKU 行为差异：未测（本轮是普通 AppContainer）。
- `src/transport.js` 集成；OSB-004 默认拒绝闸；探测缓存；`defaultProbeSandbox` 同形探针；`test/pac-sandbox.test.js` 全套与可移植子集；vm 密封、金丝雀、合法 `FindProxyForURL`、完整 IPC 往返与 `disconnect` 自救（本轮只 `import` 了 worker 模块，没有走 `NODE_CHANNEL_FD` / IPC 协议）；`closeAll()`。
- 网络：UDP、DNS 域名解析、IPv6、AF_UNIX 未测。
- 进程创建：`spawn` 只测 `stdio:'inherit'`；`fork` 只测 `stdio:'ignore'`（结果 EPERM）；默认 `stdio:'pipe'` 只测到 spawn 挂起；`spawnSync` 挂起只在中间 run 的记录；未测 `execFile`/`exec`/`execFileSync` 等其它 entry。
- 资源：没有独立的 V8 指针压缩 commit 预留量测；`--max-old-space-size=24` 的堆帽 OOM 行为、2000 ms 墙钟、144 MiB RSS 看门狗（Windows 现状自禁用）均未在本探针验证。
- RSS 原生数据源、`TerminateProcess` 强杀（本轮只 kill-on-close）、父进程崩溃路径、多 worker/并发。
- 时延：只有单次 run 的 launcher/probe 时长（Node probe 475 ms / Electron 455 ms，含 2×4 worker_threads、32 MiB 分配等全量探针），不是 `defaultProbeSandbox` 15 次 median。

## 11. 复现与证据

- workflow：`.github/workflows/wp-d0-windows-357.yml`（`windows-latest`；`workflow_dispatch` 或向 `spike/wp-d0-windows-357` push）。步骤：checkout → 下载并 `sha256sum -c` Node/Electron zip（`C:\Windows\System32\tar.exe` 解压）→ `vswhere`+MSVC `cl` 编译 launcher → 用下载的 Node 24.22.3 跑 `run.mjs --runtime node` / `--runtime electron` → 打印 derived → 上传 `results/*.json` 与 `C:\wp-d0\logs\*` 两个 artifact。
- run（入库）：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50242544023>（`success`；commit 9fb2958）。此前的 50238235378（commit 7a1bd6b）为旧 HEAD 复跑；50234450233 为旧入库 run。
- artifact：`wp-d0-windows-50242544023-results`、`wp-d0-windows-50242544023-logs`。
- 入库 JSON：`scripts/spike/windows-wp-d0/results/node-windows-latest.json`、`electron-windows-latest.json`。关键字段：`derived.allChecksOk`/`allChecksFailed`、`derived.*`；`launches.main.probe.{files,writes,network,spawn,workerThreads,commit,workerImport}`；`launches.main.meta.token*`/`job*`/`acFolderDacl`；`launches.killOnClose.meta`；`launches.forkOnly.probe.fork`；`launches.spawnPipeDiag`；`launches.listenHold.probe`；`acl.before/after/afterCleanup`；`host.*`；`environment.*`；`runtime.*`。
- 探针说明与命令：[scripts/spike/windows-wp-d0/README.md](../../scripts/spike/windows-wp-d0/README.md)。
- 规格草案已同步：`docs/specs/draft/pac-worker-os-sandbox.md`（OSB-006 SID 正名与实测注、F17–F22、A5–A7 裁决与 A8 未验证、OSB-008 Windows 格状态、残留风险各条）。规格仍是 draft，OSB-006 仍未实现。
