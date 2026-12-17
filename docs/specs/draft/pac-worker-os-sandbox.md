# PAC 求值 Worker OS 级最小权限沙箱

本规格定义 `src/transport.js` 启动 `src/pac-eval-worker.js`（[CFG-005](config-network.md#cfg-005-pac-代理路由)）时的操作系统级最小权限隔离、能力探测、无隔离时默认拒绝（OSB-004，Refs #152）与验收条件。

OSB-005~OSB-008（Refs [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153)）为 Linux 与 Windows 多平台硬隔离**评估草案**：2026-12-01 用户裁定本版本只交付评估规格草案，对应实现另立版本；各条款「验收」为该实现版本的目标验收基准，本轮不引入任何实现改动。事实与假设的区分见「事实基础与待验证假设（#153 评估）」；未标「已验证」的可行性判断一律按待真机验证假设对待。

## OSB-001 平台适用范围、能力探测与回退

- **要求** 仅当运行平台为 `process.platform === "darwin"` 且 `/usr/bin/sandbox-exec` 能力探测通过时，`src/transport.js` 才必须使用 `/usr/bin/sandbox-exec -p <profile>` 包裹 PAC 求值 worker。能力探测必须在进程生命周期内最多执行一次并缓存结果（按运行时路径实路径与 worker 路径缓存）。若运行于非 `darwin` 平台、`/usr/bin/sandbox-exec` 缺失、路径 `realpath` 解析失败或能力探测失败（包括外层进程已处于更严格沙箱导致 `sandbox_apply: Operation not permitted`，或该运行时组合无法以最小豁免集正常完成空转 IPC 往返），实现必须进入 **OSB-004 默认拒绝**（远程 PAC 不下载、不求值）；仅 OSB-004 显式放行时 worker 才按直 spawn（`spawnProcess(process.execPath, [...])`）启动，且此时对外路由结果、`TransportError` 错误码与错误文本必须与未包裹时逐字节一致。（Refs #152 修订：0.3.1 及此前此处为「静默回退直 spawn」，回退语义由 OSB-004 取代；探测本身、缓存与包裹形态零变化。）
- **来源** [GitHub Issue #64](https://github.com/AMindFlow/dsh-fleetseek/issues/64)、codex Security Review finding `4715314739`。
- **验收**
  1. 通过注入 `deps.spawnProcess` 桩分别验证：`darwin` 且能力探测通过时，`spawnProcess` 首参为 `"/usr/bin/sandbox-exec"`，参数前缀为 `["-p", profile, execPath, "--max-old-space-size=24", workerPath]`；非 `darwin` 或探测失败时（OSB-004 放行态，Refs #152）首参为 `process.execPath` 且不含 `-p`。
  2. 连续触发多次未命中缓存的 PAC 求值时，能力探测只执行一次并复用缓存结论。
  3. 探测失败时（Refs #152 修订）：未放行 → 终态 `PAC_ISOLATION_REQUIRED`（零下载零 spawn，OSB-004 验收 1）；放行后合法 PAC 求值成功且错误语义与直 spawn 逐字节一致（OSB-004 验收 2）。

## OSB-002 Seatbelt 最小权限 Profile 与 PID 语义

- **要求** 包裹模式必须由 `/usr/bin/sandbox-exec -p <profile> <execPath> ...` 直接 `exec` 替换执行目标运行时，不得引入 `sh -c` 等额外包装壳进程，确保父进程持有的 `child.pid` 即 worker 进程 PID（保障父侧 `ps -o rss= -p child.pid` RSS 轮询与 `SIGKILL` 强杀语义不变）。Seatbelt profile 必须以 `(version 1)` 与 `(deny default)` 起步，遵循最小豁免原则：
  1. 显式禁止文件系统写入（`(deny file-write*)`，仅保留 `/dev/null` 等无状态标准设备节点写操作免于误杀运行时），禁止网络访问（`(deny network*)`），禁止创建子进程（`(deny process-fork)`）；
  2. 放行首跳执行：`process-exec` 仅允许 `process.execPath` 经 `realpath` 解析后的规范路径（`literal`）；
  3. 放行路径解析与代码加载：`process.execPath` 及其 `realpath`、worker 脚本及其所属包根/宿主 `node_modules` 挂载路径沿途所有目录节点放行 `file-read-metadata`，包根目录与 worker 路径放行 `file-read*`；系统 dyld 公共面（`/usr/lib`、`/System/Library`、`/Library/Apple`、`/usr/share`、`/private/var/db/dyld` 等系统映射/只读面）及 `/dev/null`、`/dev/zero`、`/dev/random`、`/dev/urandom`、`/dev/fd` 放行必要读取与 `file-map-executable`；Electron-as-node 运行时（位于 `.app/Contents/MacOS/` 下）额外放行同包 `.app/Contents/Frameworks` 整目录只读与 `file-map-executable`；
  4. 放行 V8 JIT 与运行时基础系统调用：`dynamic-code-generation`、`sysctl-read`、`mach-lookup` 最小必要集合（含诊断/通知与 Crashpad/CF 最小服务名）。
- **来源** [GitHub Issue #64](https://github.com/AMindFlow/dsh-fleetseek/issues/64)、codex Security Review finding `4715314739`。
- **验收**
  1. 在 `darwin` 真机（非嵌套沙箱）下运行包裹后的 worker，验证其内部尝试写文件（如临时文件/工作区文件）、建立出站 TCP/UDP 网络连接或监听端口、调用 `child_process.spawn`/`fork` 均被操作系统拒绝（返回 `EACCES` 或 `EPERM`）。
  2. 合法 `FindProxyForURL`（`DIRECT`、`PROXY`、标准助手及沙箱密封用例）在包裹模式下行为不变，且 `ps -o rss=` 与超时/`SIGKILL` 强杀正常工作。

## OSB-003 继承 IPC 通道与纵深防御边界保持

- **要求** Seatbelt profile 的网络封禁规则（`deny network*`）不得阻断父子进程间通过已继承文件描述符（`stdio[3]="ipc"` / `NODE_CHANNEL_FD` socketpair）收发 IPC 消息，也不得破坏父进程断开时 worker 触发 `disconnect` 自救退出的行为。既有 `node:vm` 密封与金丝雀自检、`--max-old-space-size=24` 堆帽、144 MiB 父侧 RSS 看门狗、2000 ms 墙钟上限与模块级单槽位串行闸必须全部维持既有行为不变。
- **来源** [GitHub Issue #64](https://github.com/AMindFlow/dsh-fleetseek/issues/64)、[CFG-005](config-network.md#cfg-005-pac-代理路由)。
- **验收** 包裹模式下完整运行 `test/pac-sandbox.test.js`，包括 IPC 往返、`disconnect` 自救、逃逸拦截、堆帽 OOM、RSS 看门狗与 `closeAll()` 强杀用例，全部通过且行为与直 spawn 一致。

## OSB-004 无 OS 隔离时远程 PAC 默认拒绝与用户显式放行

- **要求** 远程 PAC 分支（含 PAC 脚本下载——下载与求值同闸，不得先下载后再判闸）必须以 OSB-001 能力探测通过（`sandboxed: true`）为前提。能力不可用（非 `darwin`、`sandbox-exec` 缺失、profile 构造失败、探测失败）且全局配置键 `allowUnsandboxedPac`（布尔，默认 `false`，缺省不落盘——存量配置形状不变）未显式为 `true` 时：PAC 条目必须以 `CONFIG_CODES.PAC_ISOLATION_REQUIRED` 终态止步，零 PAC 下载、零 worker spawn、零求值；reason 文案必须同时含拒绝原因（当前运行环境无 OS 级隔离）与出路指引（改用直连或固定代理，或在「千帆 FleetSeek」设置面板显式放行）。该码为零尝试码，不得触发全局代理自动改道（不入 PX 族 triggerCodes）。`allowUnsandboxedPac === true` 时闸门放行，worker 按直 spawn 运行（OSB-002/003 资源边界照常），求值行为必须与修订前的直 spawn 基线逐字节一致。探测通过（现状 macOS 真机）时本闸透明，包裹行为与 OSB-001/002/003 逐字节一致。设置面：全局代理区块必须提供本闸的双态开关（短标签「信任所有 PAC」，#156 用户直令；拨动即落盘、共享状态行）与「?」悬浮 tooltip 披露（复用 #145 `.sc-tip-anchor/.sc-tip-bubble`，hover/focus 呈现全文，常驻长段退役；#161 四轮定版（用户直令）=逐字复刻编辑器「自动全局代理」行三段式**开关·文案·tooltip** 序，气泡零内联（类默认），定位面提升到行（行 relative/锚点 static）使气泡恒挂 [列左缘, 列左缘+340]、顶边贴行下方 6px——不飘不遮不越列（下限 340px 优于官方标题气泡 396px），aria-label 保留完整语义）；条目配置了远程 PAC 且处于放行态时，条目卡片必须显示持久徽标「无 OS 隔离 · 经用户确认运行」。执行与拒绝的权威裁决始终是宿主侧探测结果，面板徽标与开关属披露与授权面，不作裁决。
- **来源** [#152](https://github.com/AMindFlow/dsh-fleetseek/issues/152)——dshopen 索引 maintainer [polang233/dsh-plugin-index#830 追评](https://github.com/polang233/dsh-plugin-index/issues/830#issuecomment-7276017588)产品口径，用户 2026-11-30 拍板采纳「默认拒 + 显式解锁」折中；变更基线记入 [升级指南](../../user/upgrade.md)。多平台硬隔离后续件：[#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153)（评估草案已落本文件 OSB-005~008）。
- **验收**
  1. 探测不可用 + 未放行：对 PAC 条目发起搜索（注入 fetch/spawn 记录桩）——终态 attempts 带 `PAC_ISOLATION_REQUIRED` 原码，PAC 下载请求为零、spawn 为零；reason 同时含「无 OS 级隔离」与出路两要素。
  2. 探测不可用 + `allowUnsandboxedPac: true`：`spawnProcess(process.execPath, [...])`（无 `-p`）启动 worker，求值成功，错误语义与直 spawn 基线逐字节一致。
  3. 探测通过：包裹对行为透明，OSB-001 验收 1 的包裹分支与路由结果逐字节不变（`test/pac-sandbox.test.js` T13 系列零回归）。
  4. 码同步与改道排除：`PAC_ISOLATION_REQUIRED` 与既有 `PAC_*` 同入 `CONFIG_CODES`、test 契约镜像与 attempts 白名单；px scope 族固定该码零改道，保持绿。
  5. 配置键懒持久：未触碰该键的保存回显全等（absent 仍 absent）；显式布尔落盘；搜索面保存的 unset 保护名单不得顺带清除该键。
  6. 面板：全局区块存在开关（短标签「信任所有 PAC」）与「?」tooltip 披露（默认不渲染、hover/focus 展开收起零布局位移；DOM 位于官方行之后，命名避开 oracle 禁用字面串）；徽标按「条目远程 PAC × 放行态 × 客户端平台标志（形似 darwin 则不显）」渲染——标志取客户端披露面，不作裁决（见设计决定）。

## OSB-005 Linux：seccomp-bpf + Landlock 最小权限面（评估草案 · 目标实现另立版本）

- **要求** 目标实现版本在运行平台为 `process.platform === "linux"` 且本平台能力探测（OSB-007）通过时，必须以**原地 exec** 形态包裹 PAC 求值 worker，达成与 OSB-002 等价的最小权限面：
  1. **包裹形态与 PID 语义**：包裹进程（外部辅助二进制，或运行时自施加路径）必须先施加全部限制、再 `execvp` 原地替换为目标运行时（`execPath` 的 `realpath`，与 OSB-002 相同的首跳 `execvp` 形态），父进程持有的 `child.pid` 必须即 worker 进程 PID，父侧 `ps -o rss= -p child.pid` RSS 轮询与 `SIGKILL` 强杀语义逐字节不变。bubblewrap 包裹因外层残留包装进程与本项冲突（设计决定「OSB-005（bwrap 为何是备选而非首选）」），仅当该 PID/RSS 语义偏差经用户在实现版本评审中显式认可后方可采用；
  2. **施加前提与继承**：Landlock 必须以 `prctl(PR_SET_NO_NEW_PRIVS)` 先行、`landlock_restrict_self` 施加；限制域随 fork/exec 继承且不可放宽（规则集取交集）——与 Seatbelt profile 同为「子进程及其后代永在罩内」语义；
  3. **文件面**：Landlock 规则集仅对 `execPath` realpath、worker 脚本与所属包根、必要的系统运行时只读面（`ld.so`/`ld-linux`、glibc 目录、`/proc` 必要子集，逐条实路 `realpath` 收集，对齐 OSB-002 的 realpath 沿途收集设计）放行读；对任何路径不得放行写；仅 `/dev/null` 等无状态设备节点单独放行写以免误杀运行时；（2026-12-17 #332 WP-A 尖峰实测修订：Landlock 的 `EXECUTE` 是独立 handled 权限，上述只读规则的 `allowed_access` 须同时含 `EXECUTE`（目录额外含 `READ_DIR`），否则首跳 `execvp` 自身被拒；「放行读」自此明确为 `READ_FILE | READ_DIR | EXECUTE`，仍不得放行任何写。尖峰只读面 35 条、设备写 2 条（`/dev/null`、`/dev/zero`），整包根 `/work` 也在只读面内；实测写 `/tmp` 与 `/work` 均 `EACCES`。）
  4. **网络面**：seccomp-bpf 拒（`ERRNO(EPERM)`）新建网络访问——`socket` 按 `domain` 参数拒 `AF_INET`/`AF_INET6`/`AF_NETLINK`/`AF_UNIX`，连同 `connect`/`bind`/`listen`/`sendto`/`sendmsg` 的新建语义；另在 Landlock ABI ≥ v4 的内核上加配 `NET_BIND_TCP`/`NET_CONNECT_TCP` 第二道校验；能力按 `landlock_create_ruleset(NULL, 0, LANDLOCK_CREATE_RULESET_VERSION)` 返回的 ABI 版本 best-effort 取可用子集（内核 man 页官方建议），探测的最小门限 = ABI ≥ v1；（2026-12-17 #332 WP-A 尖峰实测：OrbStack 内核 `landlock_abi=10`，helper 只 handle v1–v4 子集（`handled_fs=0x7fff` 即 bit 0–14、`handled_net=0x3`），**v5 `IOCTL_DEV` / v6 scoped 未纳入**，作为实现版本待裁决残余；`socketpair(AF_UNIX)` 不属于 `socket(domain)` 拒项，仍可创建——实测对其继承 fd 的 `connect`/`bind`/`listen`/`sendto`/`sendmsg` 全为 `EPERM`，普通 `read`/`write` 仍通；`io_uring_setup` 被 Node 24 启动探测调用 3 次并因 `EPERM` 正常回退；首版 `socket` 域拒名单仅覆盖 4 个 AF_*，其余域（如 AF_PACKET/AF_VSOCK）仍为未列名残余面。）
  5. **禁进程创建**：seccomp 拒 `fork`/`vfork`；`clone` 仅在未带 `CLONE_THREAD` 标志时拒（V8/libuv 线程依赖 `clone(CLONE_VM|CLONE_THREAD|...)`，不得波及）；`clone3` 一律 `ERRNO(ENOSYS)` 以触发 glibc legacy `clone()` 回退（seccomp-BPF 无法检视 `clone3` 的标志内存，其他 errno 会被 glibc 判为硬失败）；`io_uring_setup`/`io_uring_enter`/`io_uring_register` 全部拒——io_uring 队列内操作不再经过 syscall 入口，不拦三入口则文件/网络禁令可被整体绕过；`execve` 不设路径白名单（seccomp-bpf 不能检查字符串参数；`execve` 需目标可读，可读集已被 Landlock 收敛，残余不对称见残留风险）；（2026-12-17 #332 WP-A 尖峰实测：aarch64 无 `fork`/`vfork` 原生 syscall 号，那里 `fork()` 实际走无 `CLONE_THREAD` 的 `clone` 得 `EPERM`；`clone3` 得 `ENOSYS`(38) 后 glibc `pthread_create` 回退 `clone(CLONE_THREAD)` 成功；`SECCOMP_FILTER_FLAG_TSYNC` 安装时 helper 仅单线程——对既有线程的回收未实测，但安装后新建的 12×2 批 `worker_threads` 线程内 `socket` 仍 `EPERM`，filter 继承成立。）
  6. **JIT 与运行时底座**：第一版采用拒名单而非 syscall 白名单，`mmap`/`mprotect`/`munmap`/`futex`/`rt_sig*`/`epoll*` 等不干预，保障 V8 JIT 代码缓存与指针压缩隔离笼的数 GiB 虚拟地址预留；沿用既有残留风险「明确不做 RLIMIT_AS/ulimit -v」；
  7. **OSB-003 同义**：seccomp 与 Landlock 均只作用于系统调用与路径解析入口，不审计既有 fd 的后续读写——继承 IPC 通道（`stdio[3]="ipc"` socketpair / `NODE_CHANNEL_FD`）的 `read`/`write`/`recvmsg` 与 `disconnect` 自救必须不受影响；§4 的裸 `sendto`/`sendmsg` 全拒同样拦在已继承 socketpair fd 上（2026-12-17 #332 实测 `EPERM`），而 Node IPC 实测走 `write`/`read`（合法求值往返与 disconnect 自救均通），故首版接受该形态；若实现版本要求 `sendmsg` 通道，应按 `NODE_CHANNEL_FD` 的 fd 值精确豁免（BPF 可比较 `args[0]`）或修订本条。既有 `node:vm` 密封与金丝雀、`--max-old-space-size=24` 堆帽、144 MiB RSS 看门狗、2000 ms 墙钟与单槽位串行控制全部原样。
- **来源** [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) 目标 1；OSB-004（#152）默认拒绝机制承接不变。2026-12-17 WP-A 尖峰实测见 [SPIKE-20261217-WP-A-LINUX.md](../../project/SPIKE-20261217-WP-A-LINUX.md)（#332；scope 限 Ubuntu 24.04 arm64 / OrbStack 7.2.12 容器，其它格未验证）。
- **验收** 在 Linux 真机（内核 ≥ 5.13 且 Landlock 启用；另必测 Ubuntu 24.04 形态）运行包裹后的 worker，验证其内部：写文件（临时目录/工作区）、建出站 TCP、bind/listen 监听、连接/监听 unix 域套接字、`child_process.spawn`、`child_process.fork` 均被操作系统拒绝（ERRNO 精确语义以实测记录入交付记录，对齐 OSB-002 验收 1 模式）；合法 `FindProxyForURL` 行为逐字节不变；`ps -o rss=` 轮询命中 worker 本体且 `SIGKILL` 强杀生效；`test/pac-sandbox.test.js` 全套（IPC 往返、`disconnect` 自救、逃逸拦截、堆帽 OOM、RSS 看门狗、`closeAll()` 强杀）在 Node 24 与 Electron-as-node 两形态通过。（2026-12-17 WP-A 尖峰只验证本条款可行性，不替代上述验收；`test/pac-sandbox.test.js` 全套未在尖峰运行。）

## OSB-006 Windows：AppContainer 最小权限面（评估草案 · 目标实现另立版本）

- **要求** 目标实现版本在 `process.platform === "win32"` 且本平台能力探测通过时，必须以 `CreateProcess` + `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`（`SECURITY_CAPABILITIES.AppContainerSid`，零 capability 列表）将 worker **直接**置于 AppContainer/LowBox 进程，不得引入中间包装壳进程，`child.pid` 即 `node.exe`（等价 Electron-as-node）本体 PID；权限面映射：
  1. **网络**：零 capability = 无任何出站网络（Windows 网络隔离在 WFP 层默认拦截 AppContainer 全部出站连接）；回环自宿主视角恒被拦且无任何 capability 可解除（仅管理员 `CheckNetIsolation LoopbackExempt` 白名单可豁免，本规格不得要求豁免、不得静默建豁免）；验收按「连接不可建立」效果判定，不得固定 errno 形态——WFP 丢弃表现为超时而非 `ECONNREFUSED`/`EACCES`（OSB-002 的 EACCES/EPERM 验收形态在 Windows 按此替换，是本条款与 OSB-002 的已知语义差）；
  2. **文件**：worker 可读集 = 宿主显式授予「ALL APPLICATION PACKAGES」（SID `S-1-15-2-2`）RX 的路径集（运行时目录/安装目录、包根、worker 路径沿途）；未授予处默认无写无读；不得对可写用户目录整体授予任何 ACE；
  3. **禁进程创建**：AppContainer 子进程默认继承容器且不因容器本身被拒创建，必须以 Job Object（`ActiveProcessLimit = 1`，辅以 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 承接孤儿防护——Windows 无 `PR_SET_PDEATHSIG` 等价物）拒绝 worker 派生子进程；不得用 `PROCESS_MEMORY` 类 Job 限制（V8 指针压缩数 GiB commit 预留必然被抢杀，同 `RLIMIT_AS` 教训）；
  4. **IPC 与资源语义**：宿主 IPC 通道句柄须在 `CreateProcess` 前置为可继承并随进程进入容器，继承句柄不受容器新建对象访问检查约束；既有 24 MiB 堆帽、2000 ms 墙钟、单槽位串行闸、vm 密封与金丝雀原样；Windows 无 `ps`，父侧 RSS 轮询在现状即 `ENOENT → rssDisabled` 自禁用——AppContainer 路径不得比该现状更差；是否引入 Windows 原生 RSS 数据源（`GetProcessMemoryInfo` 级，需宿主侧原生能力）在实现版本单独裁决，不得以轮询慢通道子进程（如 PowerShell 采样）替代 25 ms 轮询；
  5. Electron-as-node（DSH Windows 安装形态）进入 AppContainer 的读面清单若实测无法以最小授予收敛，实现版本可先仅覆盖 Node 官方发行形态，另一形态经探测失败自然落 OSB-004 默认拒绝通道——此为允许的降级，不构成静默保护降级。
- **来源** [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) 目标 2；OSB-004（#152）承接不变。
- **验收** Windows 真机（Windows 10 21H2+ 服务器 SKU；Windows 11 必测——LPAC 行为差异见残留风险）：worker 内写文件、建 TCP 出站、bind/listen、连接命名管道/AF_UNIX、`child_process.spawn`、`child_process.fork` 全部被 OS 拒绝（文件写 `EACCES`；网络按效果判定「不可建立」；进程创建 EPERM 级）；合法 `FindProxyForURL` 行为逐字节不变；`child.pid` 即 worker 本体且 `SIGKILL`（Windows 映射 `TerminateProcess`）即时强杀、Job kill-on-close 孤儿防护生效；`test/pac-sandbox.test.js` 可移植子集（IPC 往返、`disconnect` 自救、逃逸拦截、堆帽 OOM、墙钟、`closeAll()`）通过，RSS 看门狗用例显式声明为现状自禁用。

## OSB-007 逐平台能力探测自动决定隔离或拒绝（#152 探测制预留接缝）

- **要求** 目标实现版本把 `resolvePacWorkerSpawnSpec` 的分派从「仅 `darwin`，其余平台即时直 spawn 不探测」扩展为**逐平台探测构造表**：每一平台分支产出本平台包裹构造器与探测探针；探测探针沿用现有 `defaultProbeSandbox` 形态——以实际构造的权限面启动目标运行时执行最小无害 IPC/退出探针，同步一次性、进程生命周期内按 `(platform, sandboxExecPath, execRealpath, workerRealpath)` 缓存结论。除 OSB-001 中「仅 darwin 包裹」的分派条件按上述逐平台扩展外，探测机制本身、缓存语义、包裹形态、以及 OSB-004 条款全文与判据（读 `sandboxed` 布尔结论、不挂平台名）**零改动**；`allowUnsandboxedPac` 配置键、设置面开关、徽标与 tooltip 披露面零改动；darwin 既有行为逐字节不变。任一平台探测失败或该平台无探测实现（含实现版本发布前现状）→ 与今日完全一致地落 OSB-004 默认拒绝通道。实现版本某平台落地前不得改动其他平台行为；macOS 不承诺任何专项（`sandbox-exec` deprecate/移除由探测制天然承接，失败即落默认拒绝 + 可见披露）。
- **来源** [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) 目标 3（「探测通过 = 沙箱求值；失败 = 回默认拒通道，零配置变化——这是 #152 探测制设计留给本票的接缝」）；OSB-004 设计决定「闸挂探测、不挂平台名」。
- **验收** 注入 `probe` 桩逐平台验证分派：`linux`/`win32` 探测通过 → `spawnSpec.sandboxed === true` 且命令形态为该平台包裹形态；探测失败 → `sandboxed: false` → 未放行即 `PAC_ISOLATION_REQUIRED` 零下载零 spawn（OSB-004 验收 1 同形态回归）；`darwin` 既有 OSB-001/OSB-004 全部验收（含 T13 系列与逐字节对拍）零回归；探测缓存跨多次求值仅执行一次；存量配置形状与设置面板 DOM 零变化。

## OSB-008 多平台真机验收基准与跨平台 CI 矩阵（评估草案 · 目标实现另立版本）

- **要求** 目标实现版本的真机验收必须沿用 OSB-002 验收模式，逐平台通过同一行为矩阵，任一平台或运行时组合不过即该实现版本不得合入。**威胁模型沿用既有口径**：远端 PAC 脚本是唯一不受信输入；进程内防线（`vm` 密封 + 逐 context 金丝雀 + 零宿主原语 context + 500 ms CPU 护栏 + 4096 字符指令闸 + 24 MiB 堆帽）为第一道，OS 沙箱是「第一道被绕穿」场景下的进程外边界，IPC 协议保持单发、无特权原语、请求—哨兵应答形态——多平台化只替换 OS 边界实现，helper 二进制、ACL 授予、Job Object 等新装配面不得为脚本提供新的可调用接口或可写输入通道，逃逸五项测试即按「vm 已被绕穿、脚本拿到宿主 realm」的最坏前提设计：
  1. **逃逸五项**：worker 内部写文件、建出站 TCP、bind/listen 监听、连接/监听 unix 域（Windows 为命名管道/AF_UNIX）、`spawn`/`fork` 均被 OS 拒绝；
  2. **行为不变**：合法 `FindProxyForURL`（`DIRECT`、`PROXY`、标准助手、密封用例）输出逐字节不变，`TransportError` 错误码与文本不变；
  3. **资源与 PID**：OSB-002/003 的 PID 语义、RSS 轮询（Linux/darwin）、堆帽、墙钟、看门狗与强杀行为按各平台条款验收；
  4. **探测降级形态**：平台特性缺失（内核 < 5.13、Landlock 启动禁用 `EOPNOTSUPP`、Ubuntu 24.04 AppArmor 限制 unprivileged userns 下的 bwrap 备选失败、Windows 服务 SKU 不可建 AppContainer profile）时探测失败，落 OSB-004 默认拒绝通道且 CI 绿——探测制的降级路径必须在矩阵内显式覆盖（如 Debian 容器 CI 关闭 Landlock 的负向 job），不得仅测正向形态；
  5. **CI 矩阵最小集**：Linux x64（Ubuntu 当前 LTS 真机或等价内核 + Debian 或 Fedora 第二分布，Node 官方发行与 Electron-as-node 两运行时）；Windows x64（Windows Server 镜像 + Windows 11 真机抽查）；macOS 现有 job 不变。真机结果（含 ERRNO 实际形态、内存/CPU 边界实测数、各组合探测耗时）逐条记录入交付记录。
- **来源** [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) 目标 4；OSB-002/OSB-003 验收模式。
- **验收** 给定实现版本提交与其交付记录：核对矩阵每一格有真机或 CI 实测记录、负向降级格存在且落 `PAC_ISOLATION_REQUIRED`；缺格即验收不通过。本评估草案自身的验收即本文件经用户审阅合入，不改实现。

## 设计决定

- **OSB-001（能力探测与缓存）**：`src/transport.js` 仅在 `process.platform === "darwin"` 且 `/usr/bin/sandbox-exec` 存在时，以实际构造的 profile 同步或一次性探测启动目标运行时执行最小无害 IPC/退出探针（或验证 `sandbox-exec` 可正常完成目标二进制启动与 IPC 握手），并将探测结果按 `(execPathRealpath, workerPathRealpath)` 缓存于模块内。探测失败（如测试/代理终端本身运行在嵌套 Seatbelt 沙箱内、或特定 Electron 打包形态缺少额外系统豁免）时进入 OSB-004 默认拒绝（Refs #152 修订：原「静默回退直 spawn 确保零可用性回归」改为默认拒绝——无 OS 隔离的静默求值被裁定为比显式失败更不诚实的结局，可用性由用户显式放行找回）。
- **OSB-004（闸挂探测、不挂平台名）**：判定条件读 `resolvePacWorkerSpawnSpec` 的 `sandboxed` 结论而非平台字符串——未来任一平台接入硬隔离（#153）或 macOS 收紧/移除 `sandbox-exec`，行为自动落进同一通道，零配置分叉、无静默保护降级窗口。面板徽标的平台标志取客户端 `navigator` 信息，仅作披露（远程浏览器场景标志可能与宿主实况有出入）；裁决权在宿主侧探测，客户端标志不改变任何执行行为。
- **OSB-002（`realpath` 沿途放行与首跳 `exec`）**：Seatbelt 的 `(literal ...)` 不跟随 symlink。主仓库 checkout、NVM/Homebrew Node、以及 DSH 宿主 profile 经 `node_modules` symlink 挂载插件时，路径上存在多级符号链接；构造 profile 前先对 `process.execPath`、`PAC_WORKER_PATH` 及包根目录执行 `fs.realpathSync`，同时收集原路径与实路径的每一级祖先目录放行 `file-read-metadata`（含 `/private` 等 macOS firmlink 映射前缀），并仅对 `execPathRealpath` 放行 `process-exec`，既解决 `sandbox-exec` `execvp` 首跳被拦问题，又防止 worker 再次 `exec` 任意系统二进制。
- **OSB-002（无包装壳保持 PID）**：直接将 `"/usr/bin/sandbox-exec"` 作为 `spawnProcess` 首参传入，`sandbox-exec` 完成 `sandbox_init` 后以 `execvp` 原地替换为 Node / Electron-as-node 进程，PID 与父侧监控目标完全一致。
- **OSB-005（Linux 首选「helper 原地 exec」而非 bwrap 包裹）**：自研最小 helper 二进制（静态链接、无网络无脚本解释面）复刻 Seatbelt 的包裹语义——解析随 spawn 参数传入的权限面描述 → `prctl(PR_SET_NO_NEW_PRIVS)` → 构造并 `landlock_restrict_self` → `seccomp(SECCOMP_SET_MODE_FILTER, TSYNC)` 施加 BPF → `execvp(execPathRealpath, ...)`。PID 语义与 macOS 现状逐点对齐；代价是新增一个跨架构（x64/arm64）构建与随包分发的原生构件，供应链口径在实现版本裁决。纯 Node 自施加（worker 内 `process.binding`/FFI 直接调 `seccomp`/`landlock` 系统调用）在无原生依赖的纯 JS bundle 形态下不可达，排除。参考先例：Deno 生态的 Cage4Deno 研究用 Landlock+eBPF 给 JS 运行时补 OS 级沙箱（[论文](https://cs.unibg.it/seclab-papers/2023/ASIACCS/paper/cage4deno.pdf)）。
- **OSB-005（bwrap 为何是备选而非首选）**：bubblewrap 是外部用户命名空间沙箱的事实标准低层构件，但三处与本规格红线相抵——(a) bwrap 是包装进程：父侧 `child.pid` 是 bwrap 而非 worker（pidns 形态下 sandbox 内 PID 1 还是 bwrap 的 reaper、COMMAND 是 PID 2，[bwrap(1)](https://www.mankier.com/1/bwrap)），`ps -o rss= -p child.pid` 读到的是 KB 级 bwrap 而看门狗必然失灵，强杀只能经 `--die-with-parent` 的 PDEATHSIG 链转嫁（该链自身有启动竞态，[bubblewrap#633](https://github.com/containers/bubblewrap/issues/633)）；`--as-pid-1` 只影响 sandbox 内 PID 1 的归属（[bubblewrap#529](https://github.com/containers/bubblewrap/issues/529)），不能消掉外层包装；(b) 非 root 依赖 unprivileged user namespaces，Ubuntu 23.10+/24.04 默认以 AppArmor `kernel.apparmor_restrict_unprivileged_userns=1` 拦截 unconfined 进程（含 bwrap），需为 bwrap 单独放行的 AppArmor profile 或系统级放开（[现状梳理](https://zylos.ai/research/2026-09-01-unprivileged-userns-restrictions-container-agent-sandboxes)、[实例](https://github.com/HKUDS/nanobot/issues/4236)）——「零配置变化」红线不满足；(c) setuid 兜底模式历史上多次出洞（0.4.1 前 `--userns2` ptrace 提权、0.11.0–0.11.2 overlay mount ptrace 劫持，[CVE 列表](https://app.opencve.io/cve?vendor=projectatomic&product=bubblewrap)）。bwrap 的挂载视图也表达不了「沿途目录仅 metadata 读」的 OSB-002 粒度。综合：helper + seccomp + landlock 为第一优先，bwrap 仅在 helper 构件被供应链口径否决且用户显式接受 PID/RSS 语义偏差时作为备选走实现版本评审。
- **OSB-005（Landlock 与 seccomp 的分工）**：Landlock 只裁「路径 × 访问权」维度（v1 起 13 项文件系统权限；v3 truncate；v4 TCP bind/connect；v5 设备 ioctl；v6 信号与抽象 unix 域 scope，[landlock(7)](https://man7.org/linux/man-pages/man7/landlock.7.html)），不裁 fork/exec/线程/UDP——所以「禁 process-fork、禁网络」必须 seccomp 补位，「最小读面」由 Landlock 承担（BPF 无法做路径判断）。landlock 域经 `fork`/`execve` 继承且多层规则只收紧不放宽（交集语义，[实践教程](https://www.freecodecamp.org/news/how-to-sandbox-a-linux-process-with-landlock-no-root-required)），与 Seatbelt「一旦 apply 不可退出」对齐；ABI 按探测 best-effort 取子集是内核官方建议（[landlock_create_ruleset(2)](https://manpages.debian.org/unstable/manpages-dev/landlock_create_ruleset.2.en.html)）。
- **OSB-005（clone/clone3/io_uring 三条细则）**：V8/libuv 全靠 `clone(CLONE_VM|CLONE_THREAD|...)` 建线程，而 `child_process.spawn` 在 Node 走 `posix_spawn`/`fork`+`exec`——「allow clone iff CLONE_THREAD, deny fork/vfork」即可一刀切掉进程创建而不伤线程；`clone3` 的参数在内存结构体里、BPF 只看寄存器，必须整体 `ERRNO(ENOSYS)`，glibc ≥ 2.34 的 `pthread_create` 仅对 ENOSYS 回退 legacy `clone()`，其他 errno 是硬失败（[gvisor#14688](https://github.com/google/gvisor/issues/14688)、[syzkaller#7438](https://github.com/google/syzkaller/issues/7438)），musl 行为另测；io_uring 让 open/connect 不再经过 syscall 入口，seccomp 只见 `io_uring_*` 三入口，故三入口必须全拒（[绕过机理](https://www.pandastack.ai/blog/io-uring-security-risks-sandboxing)、[封堵实践](https://www.linuxoperatingsystem.net/io_uring-seccomp-filtering-container-runtime-hardening)）。unprivileged 施加 filter 的 `PR_SET_NO_NEW_PRIVS` 前提与 fork/exec 继承是内核稳定 ABI（[PR_SET_NO_NEW_PRIVS(2const)](https://www.man7.org/linux/man-pages/man2/PR_SET_NO_NEW_PRIVS.2const.html)、[seccomp 内核文档](https://docs.kernel.org/userspace-api/seccomp_filter.html)）。
- **OSB-005（JIT 现实的不对称点）**：V8 JIT 需 `mmap`+`mprotect` 切执行位，指针压缩启动即需数 GiB 虚存预留（既有残留风险对 macOS 的论证在 Linux 同样成立）——故 seccomp 第一版必须拒名单而非白名单，`dynamic-code-generation` 这类 Seatbelt 粗粒度豁免在 seccomp 侧对应「不干预 mmap/mprotect」；`execve` 无法按路径白名单（BPF 不看字符串）是相对 OSB-002 第 2 条的已知不对称，由 Landlock 读面 + 禁 fork 收敛残余面。
- **OSB-006（无 wrapper、直落 LowBox）**：Windows 无 `sandbox-exec` 式「包裹后原地 exec」构件；正确形态是宿主 `CreateProcess` 时用 `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` 直接把 AppContainer SID 写进新进程令牌（[创建与授权流程](https://scorpiosoftware.net/2019-01-15/fun-with-appcontainers)、[Apriorit 实操](https://medium.com/apriorit/appcontainers-for-windows-8-what-are-they-and-how-can-you-create-them-e5970a28eea4)），PID 语义天然与 OSB-002 一致，无需包装壳。零 capability 的 AppContainer 即「无写、无网、默认无读」内核对象，这正是本规格要的 deny-default 形态；「给安装目录授 `*S-1-15-2-2:(OI)(CI)(RX)`」是 Chromium 渲染器 AppContainer 沙箱（Windows 10 RS5+，[RendererAppContainerEnabled 策略](https://paragmali.com/blog/appcontainer-and-lowbox-tokens-windowss-capability-sandbox)）验证过的同型路径。回环封锁的机理（WFP、无 capability 可解除、仅管理员 LoopbackExempt）有独立一线观察佐证（[观察 1](https://github.com/alondero/buildmesh/issues/533)、[观察 2](https://github.com/github/app/issues/4278)）。对 PAC 威胁模型本就不需要任何 capability，零授予是本条款的默认而非例外。
- **OSB-007（探测表而非平台开关）**：现有实现已是 `platform !== "darwin" → direct` + `sandboxed` 布尔闸（`src/transport.js` `resolvePacWorkerSpawnSpec`），OSB-004 只读布尔——接缝已经就位，逐平台扩展只动分派表，不动闸与配置面；这正是 OSB-004 设计决定「闸挂探测、不挂平台名」预埋的落地通道，也是 macOS 无需 deprecate 专项的原因。

## 事实基础与待验证假设（#153 评估）

**已验证事实（来源核读；「验证」指来源事实成立，不代表本项目组合可行）**：

| # | 事实 | 来源 |
| --- | --- | --- |
| F1 | Landlock ABI v1（内核 5.13，13 项 FS 权限）→ v2 REFER（5.19）→ v3 TRUNCATE（6.2）→ v4 NET_BIND_TCP/NET_CONNECT_TCP（6.7）→ v5 IOCTL_DEV（6.10）→ v6 SCOPE_SIGNAL/SCOPE_ABSTRACT_UNIX_SOCKET（6.12）；支持 `landlock_create_ruleset` VERSION 探测返回最高 ABI，`EOPNOTSUPP` = 内核支持但启动禁用；best-effort 取子集为官方建议 | [landlock(7)](https://man7.org/linux/man-pages/man7/landlock.7.html)、[landlock_create_ruleset(2)](https://manpages.debian.org/unstable/manpages-dev/landlock_create_ruleset.2.en.html)、[ABI 对照](https://github.com/navikt/cplt/issues/32) |
| F2 | Landlock 域经 fork/execve 继承、不可解除，多层规则集取交集；施加前提是 `no_new_privs`；`execve` 要求目标可读 | [landlock(7)](https://man7.org/linux/man-pages/man7/landlock.7.html)、[实操与坑](https://www.freecodecamp.org/news/how-to-sandbox-a-linux-process-with-landlock-no-root-required) |
| F3 | `PR_SET_NO_NEW_PRIVS` 不可逆、经 fork/clone 继承并跨 execve 保留；unprivileged seccomp filter 以此为前提，filter 栈只能收紧 | [PR_SET_NO_NEW_PRIVS(2const)](https://www.man7.org/linux/man-pages/man2/PR_SET_NO_NEW_PRIVS.2const.html)、[seccomp 内核文档](https://docs.kernel.org/userspace-api/seccomp_filter.html) |
| F4 | glibc ≥ 2.34 `pthread_create` 优先 `clone3`，仅 ENOSYS 回退 legacy `clone`，其他 errno 硬失败；`clone3` 标志在内存结构中，seccomp-BPF 不可按标志过滤 | [gvisor#14688](https://github.com/google/gvisor/issues/14688)、[syzkaller#7438](https://github.com/google/syzkaller/issues/7438) |
| F5 | io_uring 队列内 open/connect 不经 syscall 入口、seccomp 不可见，须拒 `io_uring_setup/enter/register` 三入口 | [机理](https://www.pandastack.ai/blog/io-uring-security-risks-sandboxing)、[封堵实践](https://www.linuxoperatingsystem.net/io_uring-seccomp-filtering-container-runtime-hardening) |
| F6 | bwrap：pidns 形态下 sandbox 内 PID 1 为 bwrap 的 reaper、COMMAND 是 PID 2；`--as-pid-1` 仅免除 reaper；`--die-with-parent` 经 PDEATHSIG 且有启动竞态窗口 | [bwrap(1)](https://www.mankier.com/1/bwrap)、[bubblewrap#529](https://github.com/containers/bubblewrap/issues/529)、[bubblewrap#633](https://github.com/containers/bubblewrap/issues/633) |
| F7 | bwrap 非 root 依赖 unprivileged userns；Ubuntu 23.10+/24.04 默认 AppArmor 拦截 unconfined 进程建 userns，bwrap/Chromium/Electron 沙箱批量失效；setuid 模式历史 CVE（0.4.1 前 `--userns2`、0.11.0–0.11.2 ptrace/overlay） | [现状梳理](https://zylos.ai/research/2026-09-01-unprivileged-userns-restrictions-container-agent-sandboxes)、[实例](https://github.com/HKUDS/nanobot/issues/4236)、[CVE](https://app.opencve.io/cve?vendor=projectatomic&product=bubblewrap) |
| F8 | Windows 无 capability 的 AppContainer 无网络无写权限；回环在 WFP 层封锁且无 capability 可解除（仅管理员 LoopbackExempt）；宿主经 `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` 可直接把子进程放入 AppContainer（无包装进程）；Chromium 渲染器 AppContainer 先例（RS5+，授 `S-1-15-2-2` RX） | [Yosifovich](https://scorpiosoftware.net/2019-01-15/fun-with-appcontainers)、[Apriorit](https://medium.com/apriorit/appcontainers-for-windows-8-what-are-they-and-how-can-you-create-them-e5970a28eea4)、[paragmali](https://paragmali.com/blog/appcontainer-and-lowbox-tokens-windowss-capability-sandbox)、[回环观察](https://github.com/alondero/buildmesh/issues/533)、[回环观察 2](https://github.com/github/app/issues/4278) |
| F9 | macOS `sandbox-exec` 每次调用打印 deprecation 警告但仍强制执行（macOS 15 复测确认）；「macOS 15+ 不可用」是误传 | [apple/containerization#737](https://github.com/apple/containerization/issues/737)、[astrid#855](https://github.com/astrid-runtime/astrid/issues/855)、[Seatbelt 现状](https://codeberg.org/majick/sandbox-exec-sandboxing) |
| F10 | 本项目现状（实读 `src/transport.js`/`src/pac-eval-worker.js`）：spawn `stdio[3]="ipc"` socketpair 继承 + `NODE_CHANNEL_FD`；`ps -o rss=` ENOENT → `rssDisabled` 自禁用（Windows 现状即无 RSS 轮询）；OSB-004 闸只读 `sandboxed` 布尔；探测缓存 key 含 platform | 本仓库 `src/transport.js`（`resolvePacWorkerSpawnSpec`、RSS 看门狗、`resolveRoute` 闸） |
| F11 | 2026-12-17 #332 WP-A 尖峰（Ubuntu 24.04 arm64 容器，OrbStack 内核 7.2.12，Landlock ABI 10）：静态 helper 按「prctl(NO_NEW_PRIVS) → Landlock(最小只读面 + EXECUTE) → seccomp TSYNC → execvp」链，在 Node 24.22.3 官方 linux-arm64 与 Electron 44.11.5（ELECTRON_RUN_AS_NODE=1）两形态下完成启动、vm 密封/金丝雀语义、合法 FindProxyForURL、完整 IPC 往返与 disconnect 自救（退出码 0）。启动探测触达 `ld.so.cache`、glibc 库、`/proc/{version_signature,self/maps,self/exe,self/cgroup,meminfo}`、`/sys/fs/cgroup/{memory.max,memory.high}`、`/work/{package.json,src/pac-eval-worker.js}`；无 socket/connect/bind/listen/sendto/sendmsg，无 netlink/AF_UNIX 新建；`clone3` → ENOSYS 后 `clone(CLONE_THREAD)` 6 次；`io_uring_setup` 3 次 EPERM 回退。Ubuntu 24.04 arm64 与 Debian 12 arm64 两格实测（同 OrbStack 7.2.12 内核）；其余发行版/真实发行版内核待证 | [SPIKE](../../project/SPIKE-20261217-WP-A-LINUX.md)、`scripts/spike/results/*-arm64-ubuntu2404.json` |
| F12 | 2026-12-17 #332 WP-A 尖峰：`SECCOMP_FILTER_FLAG_TSYNC` 安装后新建的 `worker_threads`（clone 带 CLONE_THREAD）内 `socket` 仍 `EPERM`；Node/Electron 各 2 批 ×12 并发全部完成（Node 1473/1412ms，Electron 1433/1433ms），8 线程重 CPU 工作全完成；裸 `pthread_create` 成功。helper 施加 filter 时为单线程，对既有线程的 TSYNC 回收未实测 | 同上（`a9` 字段） |
| F13 | 2026-12-17 #332 WP-A 尖峰探测耗时（与 `defaultProbeSandbox` 同形的启动 + vm + worker import + exit0，非完整 IPC）：Node helper 15 次 median 19.72ms / max 22.72ms（直起 baseline median 18.92ms）；Electron helper 15 次 median 70.88ms / max 95.27ms（直起 47.37ms），均远低于 2000ms 预算 | 同上（`a10` 字段） |
| F14 | 2026-12-17 #332 WP-A 尖峰环境：容器共享 OrbStack 内核 7.2.12（不是 Ubuntu 24.04 发行版内核），`landlock_abi=10`（helper 只 handle v1–v4 子集）；Ubuntu 24.04 arm64 与 Debian 12 arm64（glibc 2.36）两 userland 实测通过；x64 由 GitHub Actions Ubuntu 24.04＋Debian 12 容器补跑（runner 内核 7.0.0，ABI 8）。A3 的「发行版默认启用」与 EOPNOTSUPP 负向降级格仍未验证 | 同上；SPIKE §9、§10 |

**待真机验证假设（A#，全部按未证处理；CI 矩阵 = OSB-008 第 5 格）**：

| # | 假设 | 验证场景 |
| --- | --- | --- |
| A2 | bwrap 形态下父侧 `ps -o rss= -p child.pid` 实际读的是 bwrap 包装进程而非 worker（F6 的直接推论） | 若走 bwrap 备选则必测；否则仅作弃用依据 |
| A3 | 目标 Linux 发行版默认启用 Landlock（ABI ≥ v1）：Ubuntu 24.04（6.8，ABI v4）/ Debian 12（6.1，v1）/ Fedora（≥6.5）默认开，RHEL 系与云内核未证 | CI 矩阵第一格；探测 `EOPNOTSUPP`/`ENOSYS` 必须落默认拒绝（负向格） |
| A4 | Ubuntu 24.04 AppArmor 限制下 bwrap 探测失败 → OSB-004 默认拒绝，不出现半保护态 | 负向 CI 格 |
| A5 | Windows：继承的命名管道句柄进 AppContainer 后 `read`/`write` 可用；worker 可读集 = 宿主显式授予 ALL APPLICATION PACKAGES 的 RX 路径集 | AppContainer 探针 IPC 往返；失败 → 探测不过 → 默认拒绝 |
| A6 | 零 capability 下 bind/listen/connect 被 WFP 拦为超时形态而非即时拒绝 | Windows 真机；固定「拒绝/不可建立」的可观察特征 |
| A7 | Job Object（`ActiveProcessLimit=1` + `KILL_ON_JOB_CLOSE`）足以拒 worker `spawn`/`fork` 且不影响 V8 线程与指针压缩 commit 预留（不用 `PROCESS_MEMORY` 限制） | Windows 真机逃逸五项 |
| A8 | Electron-as-node 的 Windows 安装形态进 AppContainer 读面可收敛到最小集 | 不成立则 OSB-006 第 5 条降级路径生效（探测失败 → 默认拒绝） |
| A11 | Alpine/musl 上 `clone3` 拒绝的线程创建回退行为与 glibc 一致 | 仅当发行版矩阵纳入 musl 形态时验证 |

（2026-12-17 #332 WP-A 尖峰：原 A1/A9/A10 已移入 F11/F12/F13，并在所测一格内裁决成立；其余假设仍按未证处理，A11 未验证。）

## 残留风险

- **明确不做 `rlimit` / `RLIMIT_AS`（`ulimit -v`）**：V8 启用指针压缩（Pointer Compression）时，进程启动即须 `mmap` 数 GiB（典型 4 GiB 起）连续虚拟地址空间用于隔离笼（Pointer Compression Cage）。施加 `RLIMIT_AS` / `ulimit -v` 虚存上限必然导致 V8 在初始化阶段直接分配失败崩溃，因此明确不在 worker 中使用 `RLIMIT_AS`。物理内存边界继续由两层用户态/进程内边界承担：`--max-old-space-size=24`（V8 老生代堆帽即时 `SIGABRT`）与父进程 144 MiB RSS 轮询看门狗（`ps -o rss=`，25 ms 周期，`SIGKILL` 强杀）。
- **非 `darwin` 平台与嵌套沙箱（Refs #152 改口径）**：Linux / Windows 目前无 `sandbox-exec` 对等实现，以及外层已施加不可嵌套沙箱导致 `sandbox_apply` 拒绝时，默认走 OSB-004 拒绝通道（条目以 `PAC_ISOLATION_REQUIRED` 终态并给出路）；用户显式放行后 worker 按现有直 spawn 运行（仍受 `vm` 密封 + 金丝雀 + 单发无权限 IPC 协议 + 内存/CPU 上限约束，但无 OS 级硬边界——放行态的风险由用户知情承担，界面上以徽标常显）。多平台硬隔离评估草案见本文件 OSB-005~008（#153）。
- **`sandbox-exec` 平台演进风险**：Apple 将 `sandbox-exec` 标记为 deprecated（尽管当前 macOS 仍随系统内置并可用）；若未来 macOS 大版本移除或收紧 `sandbox_apply`，能力探测机制自动把 mac 用户落进 OSB-004 默认拒绝通道——表现为「显式终态 + 可放行」的可见降级，而非静默保护降级；mac 移除监控无需专项，#153 多平台隔离是长期承接面。
- **Linux execve 无路径白名单（OSB-005）**：Seatbelt 的 `process-exec (literal ...)` 在 seccomp 侧无等价物（BPF 不看字符串）；worker 已禁 fork、可读即可执行集已被 Landlock 收敛，残余面为「罩内已可读二进制的原地 exec」，接受并记录。
- **Linux 拒名单的底座不确定性（OSB-005）**：glibc/node 初始化触达的 syscall/fd 面按发行版与运行时形态漂移（`socket(AF_NETLINK)` 探测、`personality`、`arch_prctl` 等），白名单误杀面大故首版取拒名单；代价是新型绕过面需人工补条目，依赖 OSB-002 模式真机逃逸五项 + CI 矩阵兜底。
- **Windows 资源边界弱于 POSIX（OSB-006）**：无 `ps` → RSS 看门狗维持现状自禁用，物理内存边界在 Windows 仅 24 MiB 堆帽 + 墙钟；不为此引入慢轮询子进程（违背 25 ms 语义）。原生 RSS 数据源与否在实现版本裁决。
- **Windows Server SKU LPAC 缺位（OSB-006）**：RS5+ 的 LPAC 强化层 Server SKU 行为存在差异（[Chromium LPAC 观察](https://paragmali.com/blog/appcontainer-and-lowbox-tokens-windowss-capability-sandbox)），CI 以 Server 镜像为主、Windows 11 真机抽查兜底。
- **bwrap 备选形态的 PID 语义风险（OSB-005 设计决定）**：外层包装进程使 RSS/强杀目标偏移（F6），仅当实现版本评审显式裁决接受时适用，默认弃用。
- **helper 构件供应链（OSB-005 设计决定）**：Linux 首选形态引入小型原生 helper 二进制，跨架构构建与分发偏离纯 JS bundle 口径；AGENTS「复用优先」与发版人工审阅口径下，该项在实现版本立项前须用户裁决。
