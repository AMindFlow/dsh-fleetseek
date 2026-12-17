# WP-A Linux helper 可行性尖峰验证记录（#332 / #153）

- 日期：2026-12-17（初版 Ubuntu 24.04 arm64；同日补 Debian 12 arm64 与 x64 GitHub Actions 补跑，见 §9）
- 分支：`spike/wp-a-linux-332`（从 `main` `a2e3ef8` 切出，后 rebase 至 `27b6027`；worktree `dsh-fleetseek-wt-332`）
- 范围：只做 #332 WP-A 可行性尖峰。新增只在 `scripts/spike/`、本报告与 `docs/specs/draft/pac-worker-os-sandbox.md` 的 OSB-005/F 表修订；**未改 `src/`、`test/`、settings**。规格草案仍是 draft。
- 证据：`scripts/spike/results/*-arm64-ubuntu2404.json`、`*-arm64-debian12.json`、x64 CI JSON、`trace-node24.22.3-*.log`；复现见 [scripts/spike/README.md](../../scripts/spike/README.md)。

## 1. 裁决一览

| 假设 | 裁决 | 范围与依据 |
| --- | --- | --- |
| **A1** | **成立**（本格） | Ubuntu 24.04 arm64、Debian 12 arm64（本地 Docker：OrbStack 7.2.12、ABI 10、glibc 2.39／2.36）与 x64 Ubuntu 24.04＋Debian 12（GitHub Actions：内核 7.0.0、ABI 8，§9）四格：Node 24.22.3 官方发行与 Electron 44.11.5（`ELECTRON_RUN_AS_NODE=1`）两形态均完成启动、vm 密封/金丝雀语义、合法 `FindProxyForURL` 与一次完整 IPC 往返（含 `disconnect` 自救）。**四格（两架构×两 userland），不等于全矩阵。** |
| **A9** | **成立**（本格） | `SECCOMP_FILTER_FLAG_TSYNC` 安装后，运行期新建的 `worker_threads`（clone 带 `CLONE_THREAD`）内 socket 仍为 `EPERM`；两批 ×12 并发线程全完成、8 线程重 CPU 工作全完成，`pthread_create` 成功（上述四个 arm64/x64 格均同形通过）。TSYNC 对「施加时既有线程」的回收未实测（helper 施加时仅单线程）。 |
| **A10** | **成立**（本格） | 与 `defaultProbeSandbox` 同形的受限启动探针（非完整 IPC）15 次：arm64 Ubuntu Node median **19.72 ms** / max 22.72 ms、Electron **70.88** / 95.27 ms；arm64 Debian Node **14.62** / 15.71 ms、Electron **37.68** / 78.37 ms；x64 Ubuntu Node **20.33** / 23.84 ms、Electron **35.53** / 40.08 ms；x64 Debian Node **27.92** / 33.91 ms、Electron **59.25** / 69.22 ms；预算 2000 ms，余量 ≥20×。 |
| **A3** | **部分成立**（本格 Landlock 启用） | 本容器共享 OrbStack 内核 7.2.12，`landlock_abi=10`、helper 施加成功；Debian 12 arm64 userland 也已通过（仍共享 OrbStack 7.2.12 内核）。**不是** Ubuntu 24.04 6.8 或 Debian 12 6.1 的发行版内核；Ubuntu 24.04 默认内核、Fedora、`EOPNOTSUPP` 负向格均未验证（见 §9、§10）。 |
| A11 | 未验证 | musl/Alpine 未测。 |

结论：**A1 成立**（本格，带上述范围限定）——A1/A9/A10 均成立，不构成 WP-C 搁置理由。本报告覆盖 Ubuntu 24.04 与 Debian 12 两个 userland × arm64/x64 两架构共四格（arm64 共享 OrbStack 7.2.12 内核，x64 为 GitHub Actions 7.0.0 内核；§9）；仍不能当 OSB-008 全矩阵验收，未测格在 §9 与 §10 第 10 条逐项列出。

## 2. 环境与运行时（实测值）

| 项 | 实测值 |
| --- | --- |
| 容器 / 用户态 | `ubuntu:24.04`，`PRETTY_NAME="Ubuntu 24.04.5 LTS"`，Docker（OrbStack），2 CPU / 974 MiB |
| 内核 / 架构 | `7.2.12-orbstack-00394-gbecdd6130068`，`aarch64`（**共享 OrbStack 内核，非 Ubuntu 发行版内核**） |
| glibc | 2.39（Node harness `process.report`） |
| Node 官方 Linux 发行 | **v24.22.3** `node-v24.22.3-linux-arm64.tar.xz`（nodejs.org；sha256 `6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c`）；V8 `13.6.233.17-node.63`、libuv 1.52.1、ICU 78.3、OpenSSL 3.5.9；node 二进制 sha256 `8f9c2a55879e9705cb285b6cdd649d95df642c6720f052cb30f300d2677da99f` |
| Electron-as-node | **Electron 44.11.5**，`electron-v44.11.5-linux-arm64.zip`（npmmirror；sha256 `0bf637f2cecbd000a158d25b956b7982e30fd720a7537084f024a1a367f6cb11`），`ELECTRON_RUN_AS_NODE=1`；`process.versions`：Node **24.22.3**、Chrome `152.0.7977.169`、V8 `15.2.124.45-electron.0`、libuv 1.52.1；electron 二进制 sha256 `244686cff9e6017e7c90e9ac55f39d376ce1bd4ddc0097418719cfbd8b98536f` |
| helper | `scripts/spike/linux-sandbox-helper.c`，`gcc -static`（`ldd` 输出 `not a dynamic executable`），708,912 B，sha256 `a077418845fe31d47b0ec17bbbccb65c5243870cd5f861bc2e6daea539c892a1`；`--abi` → `landlock_abi=10` |
| 容器基线 seccomp | 未入 helper：`NoNewPrivs: 0`、`Seccomp: 2`、`Seccomp_filters: 1`；经 helper 后：`NoNewPrivs: 1`、`Seccomp_filters: 2`（Docker 基线 + 本 helper 各一） |

说明：Electron 是**官方 Linux Electron 发放**，不是 DSH Linux 安装包内的 Electron（未下载 DSH Linux）。两运行时都按 transport 现状只传 env `{ELECTRON_RUN_AS_NODE:"1"}`（helper 另加 `WP_A_HELPER_DEBUG` 仅打印诊断）；实测在该最小 env 下启动成功。

**2026-12-17 补测（同内核的第二个 userland＋x64 CI）**：Debian 12 arm64（glibc 2.36，OrbStack 7.2.12，ABI 10）用本地 Docker 重跑全部矩阵，Node/Electron 的 `checks` 全 true（结果 `node-arm64-debian12.json`、`electron-arm64-debian12.json`；helper 重建 706,536 B，sha256 `21d41626…`）。x64 见 §9。

## 3. helper 三链的实际构造

- **权限面描述**：逐行文本 `exec <realpath>` / `ro <path>` / `rw <path>`；`#` 注释。`profile.mjs` 在容器内从真实文件系统 `realpath` 枚举（`/proc/self`、`/dev/fd` 保持字面值，避免把 planner 的 PID 冻结进规则）。Node 格只读 35 条 + 设备可写 2 条（`/dev/null`、`/dev/zero`）；Electron 格 34 条 + 同 2 条；39 行 profile。**整包根 `/work` 在只读面内**（对齐 OSB-005 的「worker 脚本与所属包根」），无任何目录可写。
- **链序**（`linux-sandbox-helper.c`）：`parse_profile` → `prctl(PR_SET_NO_NEW_PRIVS,1)` → `landlock_create_ruleset` → 逐条 `landlock_add_rule` → `landlock_restrict_self` → `seccomp(SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC, …)`（37 条 BPF 指令）→ `execvp(argv[2] realpath, argv+2)`。失败退出码 2/3/4/5/6/7/8（用法/profile/no_new_privs/ABI<1/Landlock/seccomp/exec）。
- **Landlock**：ABI 10 环境实测 `handled_fs=0x7fff`（bit 0–14，即 v1 13 项 + v2 `REFER` + v3 `TRUNCATE`），`handled_net=0x3`（v4 `NET_BIND_TCP|NET_CONNECT_TCP`，无规则授予）。**未 handle v5 `IOCTL_DEV`、v6 scoped**（best-effort 子集；见 §10 残留）。只读规则授权 `READ_FILE | READ_DIR | EXECUTE`（普通文件无 `READ_DIR`），`rw` 设备只 `READ_FILE | WRITE_FILE`；无任何写路径。
- **seccomp**：按 `arch` 白名单（x86_64/aarch64，外来 ABI 一律 EPERM；x86_64 额外拒 x32 syscall 位 ENOSYS）→ `socket` 按 `args[0]` domain 拒 `AF_INET`/`AF_INET6`/`AF_NETLINK`/`AF_UNIX` → `connect`/`bind`/`listen`/`sendto`/`sendmsg` 无条件 `ERRNO(EPERM)` → `fork`/`vfork`（有该 syscall 号的架构）EPERM → `clone` 仅 `args[0] & CLONE_THREAD` 放行、否则 EPERM → `clone3` 一律 ENOSYS → `io_uring_setup/enter/register` EPERM → 其余 ALLOW（拒名单，非白名单；mmap/mprotect/futex 等不干预）。

## 4. A1：逐项实测

| 项 | Node 24.22.3 | Electron 44.11.5 | 证据 |
| --- | --- | --- | --- |
| 启动探针 exit | 0 | 0 | `a1.probeStatus`；stderr 含 `no_new_privs set` / `landlock abi=10 …` / `seccomp TSYNC installed ninsns=37` |
| vm 密封 | 探针 `vm.runInNewContext("1+1")===2` 通过；5 条逃逸脚本在真实 worker 中均返回 `R`（调用期失败），**未出现** `SPROXY` | 同左 | `a1.ipc`：`leak_object_constructor`、`leak_global_constructor`、`leak_helper_constructor`、`leak_proto_constructor`、`leak_direct_new_Function` 的 outcome 均为 `R` |
| 金丝雀 | 真实 worker 每轮先跑 `PAC_SEAL_SCRIPT`/`PAC_CANARY_SCRIPT`；所有结果非 `E`（`E` 为密封/金丝雀 fail-closed）；合法用例得 `S*` | 同左 | `a1.ipc` outcomes |
| 合法 `FindProxyForURL` | `SDIRECT`；标准助手三件套 → `SPROXY 1.2.7.9:8080; DIRECT` | 同左 | `legal_direct` / `legal_helpers_proxy` |
| 协议面 | 缺 FindProxyForURL→`N`；语法错→`P`；返回数字→`T` | 同左 | `a1.ipc` |
| 完整 IPC 往返 | `{id:1,script,url,host}` → `{id:1,outcome:"S…"}`；send→message 21.42 ms（DIRECT）/24.68 ms（helpers） | 41.57 ms / 42.90 ms | `a1.ipc[].elapsedMs`；`stdio=["ignore","ignore","ignore","ipc"]` |
| disconnect 自救 | `child.disconnect()`（spawn 后刻意等 600 ms）→ worker exit code 0，总 617.95 ms | 617.87 ms | `a1.disconnect` |

**启动触达面（strace Node 24.22.3 探测，Electron 未单独 strace）**：

- 网络/进程 syscall：**没有** `socket`/`connect`/`bind`/`listen`/`sendto`/`sendmsg`；没有 netlink/AF_UNIX 新建。`clone3` 1 次 → `ENOSYS`，随后 `clone(CLONE_THREAD)` 6 次；`io_uring_setup` 3 次 → `EPERM` 回退（Docker 基线 seccomp 本身已拦，filter 同形）。
- 文件触达：`/etc/ld.so.cache`、`/lib/aarch64-linux-gnu/lib{stdc++,m,pthread,dl,gcc_s,c}.so.6`、`/proc/version_signature`（ENOENT）、`/proc/self/maps`、`/proc/self/exe`（readlink）、`/proc/self/cgroup`、`/proc/meminfo`、`/sys/fs/cgroup/{memory.max,memory.high}`、`/work/package.json`、`/work/src/pac-eval-worker.js`、`/etc/ssl/openssl.cnf`（ENOENT）；execve 的 `argv[0]` 是 node 的 realpath。
- 放行但该探测**未打开**：`/usr/share/zoneinfo`（除 `/usr/share/zoneinfo/Etc/UTC` 存在性枚举）、`/usr/share/locale`、`/usr/lib/locale`；Node 自带 ICU（78.3）未见 locale 文件读取；iconv/时区数据 API 在 worker 内未单独调用，属未直接触及面。`/proc/self`、`/proc/cpuinfo`、`/proc/stat` 等已列入只读面（预多列安全清单，非本次 trace 全部必需）。
- 文件写：`/tmp` 工作文件、`/work` 文件均 `EACCES`（errno −13）；允许读 `src/pac-eval-worker.js` 得 11,838 个字符。
- 日志：`[trace-node24.22.3-file.log](../../scripts/spike/results/trace-node24.22.3-file.log)`、`[trace-node24.22.3-net.log](../../scripts/spike/results/trace-node24.22.3-net.log)`。

## 5. A9：TSYNC 与运行期线程

- helper stderr 记录 `seccomp TSYNC installed ninsns=37`；安装时 helper 仍单线程（没有既有线程可被 TSYNC 同步；这一局部未实测）。
- 运行期线程：主线程 socket/listen 已 `EPERM`。`worker_threads` 首个 Worker：exit 0、`socket` outcome `{code:"EPERM"}`、CPU 循环和 `1999999000000`、threadId 1。**两批 ×12 并发**：Node 1473 ms / 1412 ms，Electron 1433 ms / 1433 ms，12/12 完成、`bad=0`，每个线程的 socket 尝试均为 `EPERM`。8 线程重 CPU 全部完成（8/8）。裸 `pthread_create` 成功（`rc=0`）。`clone` 无 `CLONE_THREAD` → `EPERM`；`clone3` → `ENOSYS`(38)。
- 判：线程创建不受 filter 干扰（`clone(CLONE_THREAD)` 放行成立）；安装后新线程继承 filter。**注**：aarch64 无 `fork`/`vfork` 原生 syscall 号，`fork()` 实际走无 `CLONE_THREAD` 的 `clone`，故 raw `fork` 仍得 `EPERM`。

## 6. A10：探测耗时（ms，容器内 2 vCPU）

同一探针：helper 启动 → 解析 profile → NNP/Landlock/seccomp → exec → Node 启动 → `vm.runInNewContext` → import `pac-eval-worker.js` → exit 0。形态等同 `defaultProbeSandbox`；**不是**完整 IPC 往返（IPC 往返另见 §4）。

| 运行形态 | helper 探针（15 次）min / median / max | 直起同探针（5 次）median | 2000 ms 预算 |
| --- | --- | --- | --- |
| Node 24.22.3 | 18.61 / **19.72** / 22.72 ms | 18.92 ms | 19.72 ≪ 2000 |
| Electron 44.11.5 | 49.59 / **70.88** / 95.27 ms | 47.37 ms | 70.88 ≪ 2000 |

差值（helper 启动 + Landlock/seccomp + exec）：Node 约 +0.8 ms median；Electron 约 +23.5 ms median。两运行时 15/15 成功。**未测**真实 macOS 现有 2s 探测形态的对照，也未测其它环境/负载；本报告只把它作为本格可行性数据。

## 7. 逃逸面（vm 已绕穿前提）

实测（Node 24.22.3 / Electron 44.11.5 完全同形；在真实 worker/探针 realm 内直呼）：

| 尝试 | 结果（两运行时） |
| --- | --- |
| 写工作树/临时文件（`fs.writeFileSync` `/tmp/...`、`/work/.wp-a-escape-work.txt`） | `EACCES`（errno −13）；事后两文件均不存在 |
| 出站 TCP connect（父进程真实在 127.0.0.1 监听） | `EPERM`（在 socket() 即拒） |
| TCP bind/listen | `EPERM` |
| 连接父进程已有的 AF_UNIX 监听 socket | `EPERM` |
| 新建 AF_UNIX 监听路径 | `EPERM` |
| `spawnSync(process.execPath, …)` / `/bin/true` / `/bin/sh -c` | spawn error `EPERM`，`status=null` |
| `child_process.fork(workerPath)` | error event `EPERM` |
| 合法读（`src/pac-eval-worker.js`）与 worker IPC 回传 | 成功（读到 11,838 字符；结果照常 `process.send`） |

**裸 syscall 探针（raw-probe，经 helper 后）**：`open_write_tmp`/`open_write_repo` errno **13 EACCES**；`socket_AF_INET`/`AF_INET6`/`AF_NETLINK`/`AF_UNIX` errno **1 EPERM**；对**已继承**的 `socketpair(AF_UNIX)` fd：`connect`/`bind`/`listen`/`sendto`/`sendmsg` 全 errno **1 EPERM**，`write`/`read` 各 2 B 成功（OSB-003「既有 fd 的 read/write 不审」成立）；`fork`、无 CLONE_THREAD 的 `clone` 均 errno 1；`clone3` errno **38 ENOSYS**；`pthread_create` 成功；`io_uring_setup/enter/register` errno **1 EPERM**；`/proc/self/status`：`NoNewPrivs: 1`、`Seccomp: 2`、`Seccomp_filters: 2`（其中 1 个为 Docker 基线）。
**`socketpair(AF_UNIX)` 本身成功**（不在 `socket` 域拒名单，属 §10 残留）；`accept`/`accept4` 未拒（无监听 socket 可造，不属 OSB-005 点名拒项）；`AF_PACKET`/`AF_VSOCK` 等其它域未列名。

## 8. PID / RSS / SIGKILL

- Node 格：`child.pid` **5145**，worker 内 `process.pid` **5145**（一致）；`ps -o pid=,comm=,rss= -p 5145` → `5145 MainThread      44424`；`ps -o rss=` = **44,424 KiB**（>0）。SIGKILL → close 事件 `code:null, signal:"SIGKILL"`。`comm` 是 `MainThread`（Node 在 Linux 设置的线程名），不是 `node`——但不影响按 pid 的 RSS/强杀。
- Electron 格：`child.pid` **5582** = worker `process.pid`；`ps` → `5582 electron        87280`；RSS **87,280 KiB**；SIGKILL → `signal:"SIGKILL"`。
- 说明：只做了单次 `ps` 采样与 SIGKILL 命中；**没有**集成 25ms RSS 轮询/144MiB 看门狗/堆帽 OOM/2000ms 墙钟，也没有跑 `closeAll()`。PID 一致说明原地 exec 的语义成立（helper 先 exec 成目标运行时，父持有 pid 不变）。

## 9. 跨架构 / 第二分布（arm64 本地 Docker + x64 GitHub Actions）

- **arm64（本地 Docker/OrbStack，内核 7.2.12，ABI 10）**：Ubuntu 24.04（glibc 2.39）与 Debian 12（glibc 2.36）两个 userland，Node 24.22.3 与 Electron 44.11.5 两运行时全矩阵 `checks` 全 true；结果 `node-arm64-ubuntu2404.json`、`electron-arm64-ubuntu2404.json`、`node-arm64-debian12.json`、`electron-arm64-debian12.json`。
- **x64（GitHub Actions `wp-a-spike-332`，run 49989570421，success）**：`ubuntu-24.04` runner 的 `ubuntu:24.04` 与 `debian:12` 容器跑同一 `run-matrix.mjs`——内核 7.0.0-1018-aws／7.0.0-1020-azure，`landlock_abi=8`，glibc 2.39／2.36，4 CPU。Node/Electron 两形态全部 `checks` true（A1、A9、逃逸五项、PID/RSS/SIGKILL、raw errno）。结果：`node-x64-ubuntu2404.json`、`electron-x64-ubuntu2404.json`、`node-x64-debian12.json`、`electron-x64-debian12.json`；各 JSON 含 helper x64 sha256（Ubuntu build `1349aec9…` / Debian build `2a737c31…`，大小 819,440 / 794,544 B）。
  - A10 15 次：Ubuntu Node median **20.33 ms** / max 23.84 ms、Electron **35.53** / 40.08 ms；Debian Node **27.92** / 33.91 ms、Electron **59.25** / 69.22 ms（均 ≪ 2000 ms）。
  - 复现：`.github/workflows/wp-a-spike-332.yml`（Ubuntu/Debian 容器 matrix；`workflow_dispatch` 或该 spike 分支 push 触发），run URL: <https://github.com/AMindFlow/dsh-fleetseek/actions/runs/49989570421>。补跑期间修掉 spike harness 的 `/work` 路径硬编码（改用 packageRoot）与 raw-probe 缺 `stdlib.h` 致 x64 `getenv` 指针截断 SIGSEGV（修复后 raw 全绿）。
- **未跑**：真正发行版内核（Ubuntu 24.04 默认 6.8、Debian 12 6.1）、Fedora、发行版内核对 Landlock 默认启用、`EOPNOTSUPP` 负向格、musl/Alpine、`src/transport.js` 集成与 `test/pac-sandbox.test.js` 全套（§10 第 10 条）。

## 10. 残留面修正建议（与规格修订一致）

1. **`EXECUTE` 必须计入「放行读」**（已在 OSB-005 §3 修订注明）：Landlock 的 EXECUTE 是独立 handled 权限；只授予 `READ_FILE/READ_DIR` 会让 `execvp` 自身被拒。尖峰做法：只读路径授权 `READ_FILE | READ_DIR | EXECUTE`，`rw` 设备只 `READ_FILE | WRITE_FILE`；写仍然全拒。实现版本需在真机复核此解读并写明。
2. **`sendmsg` 原条款与实测冲突**（已在 §7 修订措辞）：`sendto`/`sendmsg` blanket deny 同样拦在**已继承 socketpair fd** 上（EPERM）；Node IPC 实测走 `write`/`read`，往返与 `disconnect` 自救正常。原「继承通道的 sendmsg …必须不受影响」无法由无法检视 fd 类型的 BPF 同时满足。若实现需要 `sendmsg`，可用 BPF 对 `args[0]` 等于 `NODE_CHANNEL_FD`（通常 3）的 fd 精确豁免 `sendmsg`（并只豁免这个 fd）；否则保持现行 §7 文本。
3. **`socketpair(AF_UNIX)` 未拒**：仅进程内/本地配对，无 connect 能力（connect/bind/listen/sendto/sendmsg 全拒），属残余但非外部网络通道；若要一并禁可增 `socketpair` 拒项（需实测不伤 Node IPC——本 spike 的 IPC 由父进程创建 socketpair、worker 只继承 fd，不调用 socketpair）。
4. **ABI v5/v6 未 handle**：ABI=10 环境只用 v1–v4 子集（`handled_fs=0x7fff` 不含 bit15 `IOCTL_DEV`；无 `scoped`）。实现版本要决定是否按 ABI 加 `IOCTL_DEV`（只给设备节点 ioctl 权）与 `SCOPE_SIGNAL`/`SCOPE_ABSTRACT_UNIX_SOCKET`；不 handle 的部分按残留风险登记。
5. **其它 AF 域、`accept`/`accept4` 未拒**：首版拒名单只列 4 个 AF_*；AF_PACKET（需 CAP_NET_RAW）、AF_VSOCK 等未列，理论上仍需权限或不可用；`accept` 只能在已有 socket 上（无新建监听则无用）。按「拒名单首版」接受并记录。
6. **TSYNC 既有线程未测**：helper 施加时单线程；新线程通过继承获 filter 已实测。实现时若在运行时进程自施加（非 helper）必须先做 TSYNC 测试（当前否决纯 Node 自施加）。
7. **`ps -o comm=` 是 `MainThread`**（Node Linux）：RSS 按 pid 不受影响；实现若以 comm 判断 worker 需注意。`child.pid` 与 worker PID 一致已验。
8. **helper 的只读面含整包根**：`/work` 全可读；按 OSB-005 文本「所属包根」可接受，但实现版本可收窄为 worker 文件+必要目录。
9. **`io_uring_setup` 基线就被 Docker 拒**：本格 EPERM 的归因同时有 Docker 基线与本 filter（Seccomp_filters 1→2 可区分 filter 数，不能单靠 errno 归因）。实现版的验收须在无 Docker seccomp 的宿主上补测。
10. **未验证（不得伪装成通过）**：Fedora/真实发行版内核（Ubuntu 24.04 6.8、Debian 12 6.1）、Ubuntu 24.04 默认内核 6.8 的 Landlock ABI、EOPNOTSUPP 负向探针；`test/pac-sandbox.test.js` 全套、`src/transport.js` 的 `resolvePacWorkerSpawnSpec`/探测缓存/OSB-001/OSB-004/OSB-007 集成；DSH Linux 自带的 Electron；musl/Alpine；25ms RSS 看门狗、144 MiB 硬闸、堆帽 OOM、墙钟、closeAll、watchdog 孤儿；ABI<4 的旧内核；真实 `--max-old-space-size=24` 下高并发；生产 helper 的构建/分发/供应链口径。`gh issue view 332/153` 初版时因 Bad Gateway 未读到（依据只有规格文本 + lead 任务消息）。

## 11. 复现与证据

- 复现：`scripts/spike/README.md` 的 Docker 拉取/构建/运行命令；在本格直接重跑 `run-matrix.mjs --runtime node|electron`。
- 结果 JSON（每个 runtime 一份，含环境、版本、profile 全文哈希、A1/A9/A10、逃逸、PID、raw errno）：[node-arm64-ubuntu2404.json](../../scripts/spike/results/node-arm64-ubuntu2404.json)、[electron-arm64-ubuntu2404.json](../../scripts/spike/results/electron-arm64-ubuntu2404.json)、[node-arm64-debian12.json](../../scripts/spike/results/node-arm64-debian12.json)、[electron-arm64-debian12.json](../../scripts/spike/results/electron-arm64-debian12.json)（x64 结果见 §9）。
- 源码：`scripts/spike/linux-sandbox-helper.c`、`raw-probe.c`、`profile.mjs`、`probes/*.mjs`、`run-matrix.mjs`、`build-helper.sh`；编译产物 `scripts/spike/bin/` 不入库（已 `.gitignore`，build-helper.sh 重建并打印 sha256）。
- strace 摘录：[trace-node24.22.3-file.log](../../scripts/spike/results/trace-node24.22.3-file.log)、[trace-node24.22.3-net.log](../../scripts/spike/results/trace-node24.22.3-net.log)。
- 规格修订：`docs/specs/draft/pac-worker-os-sandbox.md` OSB-005 §3/§4/§5/§7 实测修订注、来源与验收澄清；F11–F14 新事实；A1/A9/A10 从假设表移出（原编号记入 F11–F13）。其它条款未改，草案仍为 draft。
