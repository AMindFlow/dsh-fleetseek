# WP-C Linux PAC worker OS 沙箱实现与验收记录（#334 / #153）

- 日期：2026-12-17
- 工作包：#334 WP-C（拆自 #153）；规格：[pac-worker-os-sandbox.md](../specs/draft/pac-worker-os-sandbox.md) OSB-005/OSB-007/OSB-008（仍为 draft）
- 前置：WP-A #332（PR #347，合并提交 `5113d91`）裁决 A1/A9/A10 成立；本票立项当日维护者裁决 helper 供应链口径 **选项 A：随 npm 包分发 x64/arm64 预编译静态 helper，CI 由仓库源码构建并记录 sha256**（裁决记于 [#334 comment](https://github.com/AMindFlow/dsh-fleetseek/issues/334#issuecomment-7797701594)）
- 范围：Linux 生产实现；不含 Windows（OSB-006 仍评估草案），不改配置面/用户开关/设置面板。

## 1. 交付物

| 路径 | 内容 |
| --- | --- |
| `src/linux-sandbox/linux-sandbox-helper.c` | 生产 static helper 源码。来自 WP-A 已实测代码；profile 从文件路径改为 **内联 argv[1] 文本**（不在磁盘写临时 profile）。 |
| `src/linux-sandbox/helper-linux-x64`、`helper-linux-arm64` | 随 npm 包分发的预编译静态二进制（0755）。**不依赖系统 PATH**；仅支持 x64/arm64，其他架构 → 无 helper → 探测失败 → OSB-004 默认拒绝。 |
| `src/linux-sandbox/SHA256SUMS` | x64 `98ca82fd1a732f8590d0f5fe3dcfb74a764ec33fa14188c18b2f069e10ae0faa`（799,216 B）；arm64 `24643d8f7b672f667a62d5700c68d17f2958d9e4eebf185b6fade1b66e7aa09e`（708,808 B）。 |
| `scripts/build-linux-sandbox-helper.sh` | 从源码构建 host arch：`gcc -static -O2 -Wall -Wextra -Wl,--build-id=none`；`--out DIR` 供 CI 不脏树重建。 |
| `src/linux-sandbox.js` | `resolveLinuxSandboxHelperPath()`、`buildLinuxPacSandboxProfile()`、`defaultLinuxProbe()`。 |
| `src/transport.js` | `PAC_SANDBOX_PLATFORMS.linux` 适配器（WP-B 接缝），linux 默认 `sandboxExecPath` 为随包 helper 路径；darwin 行为/闸/配置面不变。 |
| `.github/workflows/linux-sandbox.yml` | x64 GitHub Actions 矩阵（ubuntu:24.04＋debian:12 × Node 24.22.3＋Electron 44.11.5 as-node），并从源码重建 helper、记录 sha256；含 Landlock 禁用负向格。 |
| `test/linux-pac-sandbox-334.test.js` | 新增 9 格（4 跨平台单测 + 4 Linux 真机集成 + 1 Landlock 禁用负向格）与单元/验证；详见 §4。 |

生产 helper 是**原地 exec** 链：`parse inline profile → prctl(PR_SET_NO_NEW_PRIVS) → Landlock（ABI v1–v4 子集；ABI≥4 另 handle TCP bind/connect，无网络规则）→ seccomp BPF + SECCOMP_FILTER_FLAG_TSYNC → execvp(execRealpath)`。PID 仍为 worker 本体；heap/RSS/wall/单槽位等原样。seccomp 拒名单与 WP-A 实测版相同（socket 4 域；connect/bind/listen/sendto/sendmsg；fork/vfork；clone 无 CLONE_THREAD；clone3→ENOSYS；io_uring 三入口；x64 x32 位号拒 ENOSYS），其余放行。v5 IOCTL_DEV / v6 scoped 仍未 handle（WP-A 已登记的残余）。

权限面由 `buildLinuxPacSandboxProfile` 从真实路径 realpath 枚举：WP-A 的 `LINUX_COMMON_RO`（ld.so/glibc/locale/zoneinfo/ICU/证书/`/proc` 子集/`/sys/fs/cgroup`/`/sys/devices/system/cpu`/`/dev/fd`/random）＋ exec 的 realpath 与目录＋ worker 的 realpath 与目录＋包根；`rw` 仅 `/dev/null`、`/dev/zero`，没有普通文件可写。`/proc/self`、`/proc/thread-self`、`/dev/fd` 保持字面值（realpath 会冻结 planner PID）。含换行/NUL/首尾空白的路径拒绝构建 → 回退 direct + OSB-004。profile 以单行式文本（`exec <real>`, `ro <path>`, `rw <path>`）作为一个 argv[1] 传给 helper，不落盘。

探测：linux 适配器以实际 profile 调 helper 跑与 mac 同形的最小探针（`vm.runInNewContext("1+1")===2` + import worker + exit 0），2s 超时、同步、结果按原有 `(platform, sandboxExecPath, execRealpath, workerRealpath)` 缓存。探测失败/无适配器 → `sandboxed:false` → 未显式放行即 `PAC_ISOLATION_REQUIRED`（零下载零 spawn）。`allowUnsandboxedPac`、徽标、配置键、文案均未改。

## 2. 构建链与供应链

- 维护者裁决：**A（预编译随包）**。此选引入原生构件口径；范围仅 x64/arm64 两个 static helper（无动态依赖；`ldd` → `not a dynamic executable`）。
- 构建：在 Ubuntu 24.04 容器中按目标架构运行 `bash scripts/build-linux-sandbox-helper.sh` → 产物 sha 与 `SHA256SUMS` 完全一致（arm64 与 x64 都复建验证）。x64 在 OrbStack Rosetta 下 `landlock_create_ruleset` = `ENOSYS`，因此 **x64 运行态验收在 GitHub Actions x64 真内核**（见 §4）；arm64 运行态验收在本地 Ubuntu 24.04 / Debian 12 容器。
- 打包：`npm pack --dry-run --json` → 54 文件（原 49 + 5 个新文件：`src/linux-sandbox.js`、C 源、两个 binary、SHA256SUMS）；`files` 白名单仍为 `src/` 等既有项，未改。总计增约 1.5 MB。
- CI（GitHub Actions run 50004896474，success）从源码重建 x64：Ubuntu 24.04.5 容器 job 得 sha `98ca82fd…0faa`，与提交 binary 一致；Debian 12 容器 job 因 gcc 工具链版本不同得 `2d09e3469e787d02a7262e77ec269b86ab011d4901482e270b83a7c53890644d`，日志如实记录两值（不强制跨工具链相等；测试运行用提交 binary）。CI 不构建 arm64（arm64 已在本地复建并核对 sha）。

## 3. 可观察行为变更（对旧 `linux → direct`）

- Linux x64/arm64（内核 Landlock ≥ v1、helper 可运行、探测通过）：远程 PAC 求值从「默认拒绝（需显式放行）」变为「沙箱内自动求值，无需开关」，包裹命令为 `helper <profileText> <execRealpath> --max-old-space-size=24 <workerPath>`；`sandboxed` 布尔仍只由探测结论产生，错误码/文案/路由结果等其余行为零变化。
- Linux 探测失败（例：Landlock 启动禁用 EOPNOTSUPP、helper 缺失、非 x64/arm64）→ `sandboxed:false` → 与旧行为一致落 OSB-004 默认拒；显式放行仍用 direct。
- macOS 行为不变；Windows 仍是 direct + OSB-004 默认拒。

## 4. 验收矩阵与实测

### 4.1 本地 arm64（OrbStack 内核 7.2.12，Landlock ABI 10，glibc 2.39/2.36）

| 格 | Node 24.22.3 | Electron 44.11.5 as-node |
| --- | --- | --- |
| Ubuntu 24.04 arm64 | 2084 tests / 2047 pass / 0 fail / 37 skip | 2084 / 2047 / 0 / 37 |
| Debian 12 arm64 | 2084 / 2047 / 0 / 37 | 2084 / 2047 / 0 / 37 |

四格都是完整 `test/*.test.js` 全量（`node --test --test-timeout=30000 "test/*.test.js"`）在容器内 Node 24 与 Electron-as-node 下跑完；其中 `test/pac-sandbox.test.js` 62／60 pass／2 skip（darwin-only T13-6/T13-7），新增 `test/linux-pac-sandbox-334.test.js` 9／8 pass／1 skip（负向格平时 skip）。Linux 实机格让既有 PAC worker 测试默认经真实 helper 沙箱运行（`allowUnsandboxedPac:true` 只解锁闸，不关沙箱），`test/pac-sandbox.test.js` 全套因此实测在 Linux 沙箱内通过。

本机 macOS Node v26.13.0 `npm run test:glob`：2084 tests / 2045 pass / 0 fail / 39 skip（5 个 Linux-only 格 skip；无回归）。基线：2075 / 2041 / 0 / 34。新增 9 格与 WP-C 改写的 2 格；原 `linux` 无适配器旧预期已在测试更新注记（见 `test/pac-platform-dispatch-333.test.js` L1b/Z5b、`test/pac-isolation-gate.test.js` LINUX_SANDBOX 改为不存在的 helper 路径、`test/pac-sandbox.test.js` T13-3 改 win32 代表）。

**逃逸五项与 ERRNO（WP-C 7，Linux 真机，arm64 Node 24；Electron 同套全量通过）**：写 `/tmp` 与包根 → `EACCES`（errno 13）；TCP connect/listen、AF_UNIX connect/listen → `EPERM`（errno 1）；`child_process.spawn`（self、`/bin/true`）与 `fork` → `EPERM`。worker 内读 `/proc/self/status` 得 `NoNewPrivs:1`、`Seccomp:2`，读包内 worker 成功，IPC 往返与 `disconnect` 自救原样（由 `test/pac-sandbox.test.js` 全套覆盖）。**PID/RSS/SIGKILL**：`child.pid === process.pid`；`ps -o rss= -p child.pid` status 0 且 rss>0；SIGKILL → `signal:"SIGKILL"`（WP-C 8 无条件断言）。未单独再测的 WP-A 细项（`io_uring`、socket 域、threads 等）由同一 helper 源码/相同 filter 延续；WP-A 结果见 [SPIKE](SPIKE-20261217-WP-A-LINUX.md)。

**负向格（WP-C 9 / CI 步骤）**：用仅测试用的 inline seccomp launcher 把 `landlock_create_ruleset/add_rule/restrict_self` 拦成 `EOPNOTSUPP`，helper `--abi` → `landlock_abi=unavailable`，真 transport 默认探测失败 → `PAC_ISOLATION_REQUIRED`（零下载零 spawn），显式放行后 direct spawn 成功。本地 arm64 结果 9 tests / 5 pass / 4 skip（只跑该文件；Landlock 禁用态下 4 个真机格按设计 skip）。这是**模拟** Landlock 禁用（seccomp 前置拦截），不是真实内核 EOPNOTSUPP。

### 4.2 GitHub Actions x64（ubuntu-24.04 runner，当前 HEAD run 50004896474，success；内核 `7.0.0-1020-azure x86_64`，Landlock ABI 8）

`.github/workflows/linux-sandbox.yml` 的容器矩阵（Ubuntu 24.04.5 LTS＋Debian 12 bookworm）同样四格全量通过：

| 格 | Node 24.22.3 | Electron 44.11.5 as-node |
| --- | --- | --- |
| Ubuntu 24.04 x64 | 2084 tests / 2047 pass / 0 fail / 37 skip | 2084 / 2047 / 0 / 37 |
| Debian 12 x64 | 2084 / 2047 / 0 / 37 | 2084 / 2047 / 0 / 37 |

两容器各跑一次 Landlock-disabled 负向步骤，均 9 tests / 5 pass / 0 fail / 4 skip。PR 的 `test` job 同时成功；CI run：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50004896474>。x64 的 runner+容器内核不是发行版默认内核（Ubuntu 24.04 6.8／Debian 12 6.1 仍待验）。此 run 对应提交 `e8dd481`（含 runner 内核打印）；此前同一测试矩阵在 `bb3da9d` run 50004198833 也已 success。

## 5. 未验证与风险

- x64 运行态已由 CI 通过（Ubuntu 24.04 / Debian 12 容器 × Node 24 / Electron；runner 内核 7.0.0-1020-azure，ABI 8）；x64 helper 由 Ubuntu 24.04 工具链重建与提交 sha 一致（Debian 工具链 hash 另行记录）。arm64 本地格与 x64 CI 格均不是真实发行版内核（arm64 为 OrbStack 7.2.12 共享内核）。真实发行版默认内核（Ubuntu 24.04 6.8／Debian 12 6.1）、Fedora、AppArmor/userns、musl/Alpine 未验。
- 负向格是模拟（seccomp 拦截 Landlock syscall 为 EOPNOTSUPP），不是内核真降级；ABI<4 旧内核、ABI v5/v6 `IOCTL_DEV`/scoped、TSYNC 既有线程、`socketpair`/AF_PACKET 等自 WP-A 起的残余未变。
- 未用 DSH Linux 安装自带的 Electron；用官方 Electron 44.11.5（x64 CI 同样）。未复用真实供应商；无外发网络试验（本地 fake fetch）。
- 原生构件随包为维护者裁决口径；包体增约 1.5 MB；二进制来源=仓库源码构建（sha 记录），尚无独立签名/公证链。
- 安全边界：`src/linux-sandbox.js` path planner 只列出的系统路径都是只读，不加写；/tmp 未放行；若 `realpath` 失败返回 null 回退默认拒绝（未放行）。**显式放行**仍是无 OS 边界（既有风险）。
- 未做：Windows（OSB-006）、真机 `DSH Linux` 实际 Electron 安装形态、完整 OSB-008 Windows 行；发布物料/版本面不在本 PR。

## 6. 复现与 CI

```
# 重建/校验（Linux host；Ubuntu 24.04 x64 / arm64 容器）
bash scripts/build-linux-sandbox-helper.sh --out /tmp/helper-out
sha256sum /tmp/helper-out/helper-linux-x64   # 与 src/linux-sandbox/SHA256SUMS 比对

# 全量（Linux 容器，Node 24 官方 x64）
/opt/fleetseek-rt/node-v24.22.3-linux-x64/bin/node --test --test-timeout=30000 "test/*.test.js"
ELECTRON_RUN_AS_NODE=1 /opt/fleetseek-rt/electron/electron --test --test-timeout=30000 "test/*.test.js"
```

CI：`.github/workflows/linux-sandbox.yml`（pull_request + push main + workflow_dispatch；ubuntu:24.04/debian:12 容器矩阵，Node 24.22.3＋Electron 44.11.5 as-node，x64；含上述负向 seccomp 步骤）。Run: <https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50004896474>（success）。本地 arm64 细节与测试日志见本 PR 交付记录。
