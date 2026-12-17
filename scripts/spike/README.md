# WP-A Linux helper 可行性尖峰（#332 / #153）

本目录是 [PAC 求值 Worker OS 级最小权限沙箱](../../docs/specs/draft/pac-worker-os-sandbox.md) OSB-005 的**一次性可行性验证件**。它不改 `src/`，不接入 `package.json` 的 `files` 白名单（`scripts/` 不在白名单，故不进 npm 产物），不是生产实现。验证记录见 [SPIKE-20261217-WP-A-LINUX.md](../../docs/project/SPIKE-20261217-WP-A-LINUX.md)。

## 文件

| 文件 | 作用 |
| --- | --- |
| `linux-sandbox-helper.c` | 静态链接最小 helper：解析权限面描述 → `prctl(PR_SET_NO_NEW_PRIVS)` → Landlock（ABI best-effort）→ seccomp-bpf（`SECCOMP_FILTER_FLAG_TSYNC`）→ `execvp(execPath realpath)` |
| `raw-probe.c` | 经 helper 启动的静态裸 syscall 探针：验证 errno 形态、继承 fd 的 read/write、clone/clone3/pthread/io_uring |
| `profile.mjs` | 从真实 Linux 文件系统枚举只读面（`realpath`），生成 helper 解析的权限面描述；仅 `/dev/null`、`/dev/zero` 列 `rw` |
| `probes/escape.mjs` | vm 已被绕穿（拿到 worker realm）前提下的逃逸探针：写文件、TCP connect/listen、AF_UNIX connect/listen、spawn、fork |
| `probes/threads.mjs` | A9：运行期新建 `worker_threads` 线程内 socket 仍被拒（filter 继承）、12×2 并发与 8 线程重 CPU 工作成功 |
| `probes/pid.mjs` | PID 语义：回传 `process.pid` 并保持存活供父侧 `ps -o rss=` / `SIGKILL` 验证 |
| `run-matrix.mjs` | 主矩阵：A1/A9/A10、逃逸、PID/RSS/SIGKILL、raw errno（在 Linux 容器内运行） |
| `build-helper.sh` | 在 Linux 容器内编译两个静态二进制到 `bin/`（gitignore）；打印 sha256 |
| `results/*.json` | 2026-12-17 Ubuntu 24.04、Debian 12 arm64 与 x64（GitHub Actions）实测原始结果（Node 24.22.3 与 Electron 44.11.5） |
| `results/trace-node24.22.3-*.log` | Node 24.22.3 启动探测的 `strace` 摘录（文件触达、网络/线程 syscall） |

`bin/` 不入库；按下面命令构建。

## helper 的权限面（首版，照 OSB-005）

- `socket(domain)` 拒 `AF_INET`/`AF_INET6`/`AF_NETLINK`/`AF_UNIX`（`EPERM`）；`connect`/`bind`/`listen`/`sendto`/`sendmsg` 一律 `EPERM`（即使 fd 是已存在的 socketpair —— 实测见 `raw-probe`）。
- `fork`/`vfork` 拒 `EPERM`；`clone` 仅当 flags 含 `CLONE_THREAD` 放行，否则 `EPERM`；`clone3` 一律 `ENOSYS`（让 glibc 回退 legacy `clone()`）。
- `io_uring_setup`/`io_uring_enter`/`io_uring_register` 拒 `EPERM`。
- x86_64 上还拒带 x32 位的 syscall 号（`ENOSYS`），防止 x32 ABI 绕过原生 deny list。
- Landlock handled rights 按 ABI 取子集：v1 的 13 项 FS 权限；v2 加 `REFER`；v3 加 `TRUNCATE`；ABI ≥ v4 加 `NET_BIND_TCP`/`NET_CONNECT_TCP`（无规则授予 = 全拒）。**本尖峰不 handle v5 `IOCTL_DEV` 与 v6 scoped 权限**（ABI 10 实测，属 best-effort 子集；残余见报告）。只读规则的 `allowed_access` 为 `READ_FILE | READ_DIR | EXECUTE`（目录含 `READ_DIR`），`rw` 设备仅 `READ_FILE | WRITE_FILE`，无任何目录可写。
- 反/正向校验的读面来自 `profile.mjs` 的真实 `realpath` 枚举；`/proc/self`、`/dev/fd` 保持字面值（否则会把 planner 的 PID 冻结进规则）。
- 权限面描述是逐行文本：`exec <realpath>`（必填且须等于 argv 的 realpath）、`ro <path>`、`rw <path>`；`#` 开头为注释。
- helper 失败退出码：2 用法、3 profile、4 no_new_privs、5 Landlock ABI < 1、6 Landlock 施加、7 seccomp、8 exec。可用 `--abi` 单测 Landlock ABI。`WP_A_HELPER_DEBUG=1` 时向 stderr 打一行状态（仅诊断，不改权限）。

## 复现（Ubuntu 24.04 arm64，OrbStack Docker；2026-12-17 实测）

宿主：macOS arm64，OrbStack 的 Docker 服务；容器内 `uname -r` 为 `7.2.12-orbstack-00394-gbecdd6130068`（**这是 OrbStack 内核，不是 Ubuntu 24.04 发行版内核**）。

```bash
# 1) 容器（工作树挂载到 /work）
docker run -d --name wp332-ubuntu -v "$PWD":/work -w /work ubuntu:24.04 sleep infinity
docker exec wp332-ubuntu bash -c '
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
    gcc libc6-dev xz-utils strace unzip \
    libglib2.0-0t64 libnss3 libnspr4 libatk1.0-0t64 libatk-bridge2.0-0t64 \
    libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 \
    libxrandr2 libgbm1 libpango-1.0-0 libcairo2 libasound2t64 libgtk-3-0t64 \
    libx11-6 libxcb1 libxext6 libexpat1
'

# 2) 运行时（nodejs.org 官方 tarball；Electron 44.11.5 取自 npmmirror 镜像）
mkdir -p /tmp/wp332 && cd /tmp/wp332
curl -fsS -O https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-arm64.tar.xz
curl -fsS -O https://nodejs.org/dist/v24.22.3/SHASUMS256.txt
curl -fL -sS -O https://registry.npmmirror.com/-/binary/electron/44.11.5/electron-v44.11.5-linux-arm64.zip
grep 'linux-arm64.tar.xz' SHASUMS256.txt | sha256sum -c -
docker cp /tmp/wp332 wp332-ubuntu:/opt/wp332
docker exec wp332-ubuntu bash -c '
  cd /opt/wp332 && tar -xJf node-v24.22.3-linux-arm64.tar.xz && unzip -q electron-v44.11.5-linux-arm64.zip -d electron
'

# 3) 构建静态 helper 与 raw probe（bin/ gitignored）
docker exec wp332-ubuntu bash /work/scripts/spike/build-helper.sh

# 4) 两运行时全矩阵（各约 1 分钟；结果写 results/）
docker exec wp332-ubuntu /opt/wp332/node-v24.22.3-linux-arm64/bin/node \
  /work/scripts/spike/run-matrix.mjs --runtime node \
  --out /work/scripts/spike/results/node-arm64-ubuntu2404.json --iters 15
docker exec wp332-ubuntu /opt/wp332/node-v24.22.3-linux-arm64/bin/node \
  /work/scripts/spike/run-matrix.mjs --runtime electron \
  --out /work/scripts/spike/results/electron-arm64-ubuntu2404.json --iters 15
```

实测的 sha256：`node-v24.22.3-linux-arm64.tar.xz` `6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c`；`electron-v44.11.5-linux-arm64.zip` `0bf637f2cecbd000a158d25b956b7982e30fd720a7537084f024a1a367f6cb11`。Node 二进制 `8f9c2a...`；Electron 二进制 `244686cf...`；helper `a0774188...`（完整见结果 JSON）。

### 启动触达面的 strace（Node 24.22.3 探测）

```bash
docker exec wp332-ubuntu bash -c '
NODE=/opt/wp332/node-v24.22.3-linux-arm64/bin/node
cd /work
strace -f -e trace=socket,connect,bind,listen,sendto,sendmsg,clone,clone3,fork,vfork,io_uring_setup,io_uring_enter,io_uring_register \
  -o /tmp/node-net.trace $NODE --max-old-space-size=24 --input-type=module -e \
  "import vm from \"node:vm\"; import \"/work/src/pac-eval-worker.js\"; if (vm.runInNewContext(\"1+1\") !== 2) process.exit(2); process.exit(0);"
strace -f -e trace=openat,open,openat2,execve,readlink,readlinkat,getdents64 \
  -o /tmp/node-file.trace $NODE --max-old-space-size=24 --input-type=module -e \
  "import vm from \"node:vm\"; import \"/work/src/pac-eval-worker.js\"; if (vm.runInNewContext(\"1+1\") !== 2) process.exit(2); process.exit(0);"
'
```

实测：启动探测没有 `socket`/`connect`/`bind`/`listen`/`sendto`/`sendmsg`，没有 netlink/AF_UNIX 新建；有 1 次 `clone3`（-ENOSYS）后 6 次 `clone(CLONE_THREAD)`、3 次 `io_uring_setup`（-EPERM，容器基线 seccomp 已拦，filter 同形）；读触达包括 `/etc/ld.so.cache`、`/lib/aarch64-linux-gnu/lib*.so.6`、`/proc/{version_signature,self/maps,self/exe,self/cgroup,meminfo}`、`/sys/fs/cgroup/{memory.max,memory.high}`、`/work/{package.json,src/pac-eval-worker.js}`、`/etc/ssl/openssl.cnf`（ENOENT）。`/usr/share/zoneinfo`、locale 目录在 profile 里放行但该启动探测没有打开它们（ICUs/tz 数据内嵌于 Node）。完整摘录见 `results/trace-node24.22.3-*.log`。

## 未验证（如实列，不当作通过）

- 已跑通：Ubuntu 24.04 arm64、Debian 12 arm64（本地 Docker，共享 OrbStack 7.2.12 内核）与 x64 Ubuntu 24.04＋Debian 12（GitHub Actions `ubuntu-24.04` runner，内核 7.0.0 系列）。结果见 `results/*-arm64-*.json` 与 `*-x64-*.json`。
- 未跑：真正发行版内核（6.8/6.1）、Fedora、Landlock 禁用/EOPNOTSUPP 负向格、musl/Alpine、`src/transport.js` 集成与 `test/pac-sandbox.test.js` 全套（详见验证记录 §10 第 10 条）。
- 真实发行版内核（非 OrbStack 7.2.12）、Landlock 未启用/ABI < 1 负向路径、`test/pac-sandbox.test.js` 全套与 `src/transport.js` 集成探测/缓存均未在本 spike 跑。
- 未改任何 `src/`、`test/`、settings 代码。

## 注意

- 这是 spike，不是可发货实现：跟随 profile 的只读面包含整包根目录 `/work`；权限面描述与 helper 的构建/分发供应链在实现版本另裁。
- 所有得到的 `EPERM`/`ENOSYS` 来自本 helper 的 seccomp/Landlock，**不是** macOS Seatbelt，也不是 Docker 基线（Docker 基线自身有 1 个 seccomp filter；容器内 `/proc/self/status` 实测 `Seccomp_filters: 1`，经 helper 后为 `2`）。

## x64 GitHub Actions 补跑（2026-12-17）

`.github/workflows/wp-a-spike-332.yml` 以 `ubuntu-24.04` runner 为宿主机，容器矩阵 `ubuntu:24.04`＋`debian:12`：安装 gcc/Electron 运行库、下载 Node 24.22.3 与 Electron 44.11.5 的 linux-x64 发放、`build-helper.sh` 构建、跑 `run-matrix.mjs --runtime node|electron --iters 15`，结果写 `results/*-x64-*.json` 并上传 artifact。成功 run：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/49989570421>。该 workflow 可 `workflow_dispatch` 或向 spike 分支 push 触发；不属生产 `ci.yml`。

补跑前需注意两条已修 harness 事实：`run-matrix` 用真实 `packageRoot`（不再硬编码 `/work`，escape 探针经 `msg.workRoot`、raw-probe 经 `WP_A_ROOT` 环境变量取值；无该变量仍默认 `/work`）；`raw-probe.c` 必须 `#include <stdlib.h>`，否则 x64 上 `getenv` 的隐式声明会截断 64 位指针并在 main 起点 SIGSEGV。
