# WP-D0 Windows AppContainer 阶段 0 探针（#357 / #153）

本目录是 [PAC 求值 Worker OS 级最小权限沙箱](../../../docs/specs/draft/pac-worker-os-sandbox.md) OSB-006 的**一次性可行性验证件**（阶段 0，A5–A8）。它不是生产实现：不改 `src/`、`test/`、设置、`package.json files` 白名单，也不进 npm 包（`scripts/` 不在白名单）。验证记录见 [SPIKE-20261218-WP-D0-WINDOWS.md](../../../docs/project/SPIKE-20261218-WP-D0-WINDOWS.md)。

## 文件

| 文件 | 作用 |
| --- | --- |
| `launcher.cpp` | Windows 原生 launcher：`CreateAppContainerProfile` 建临时 profile/SID → Job Object（`ActiveProcessLimit=1` + `KILL_ON_JOB_CLOSE`）→ `CreateProcessW`（`CREATE_SUSPENDED` + `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`，零 capability）→ `AssignProcessToJobObject` → `ResumeThread` → 三个继承匿名命名管道（stdin/stdout/stderr；`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`）→ 等待/超时 → `DeleteAppContainerProfile`。另对子进程 token 自省（`TokenIsAppContainer`/`TokenAppContainerSid`/`TokenCapabilities`/`TokenGroups`/`TokenIntegrityLevel`/`TokenPrivileges`）。 |
| `probe.mjs` | 在 AppContainer 内运行的 worker 探针（Node 24.22.3 / Electron 44.11.5 `ELECTRON_RUN_AS_NODE=1`）。stdin 读配置 JSON（继承管道读），stdout 回显 hello + 阶段标记（继承管道写），末尾输出 `WP_D0_RESULT {...}`。模式：`full`（读/写/网络/spawn/worker_threads/commit/import）、`ready-wait`（Job close 强杀）、`control-spawn`（无 Job 正向对照）、`fork-only`、`spawn-pipe-only`、`listen-hold`（worker bind/listen 后宿主连入）。 |
| `fork-child.mjs` | `forkOnly` 探针的子脚本；Job 生效时不应被创建。 |
| `run.mjs` | 编排器（由下载的**目标 Node 24.22.3**运行）：校验官方 zip sha256 → 复制最小 `pkg` 拷贝 → `icacls` 临时授 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）RX → 建 `%USERPROFILE%\wp-d0-ungranted` 剥继承 denied 目录 → 起宿主 TCP 回环 listener / named pipe server → 调 launcher 跑各模式 → 清理 ACL / 临时对象 → 写结果 JSON。 |
| `results/node-windows-latest.json`、`results/electron-windows-latest.json` | run [50242544023](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50242544023)（HEAD `9fb2958`，Windows Server 2025）的原始结果，含 `derived.allChecksOk`，含 derived、probe 原始 JSON、launcher meta、ACL 前后快照摘要、环境、sha256。 |

编译产物（`C:\wp-d0\bin\wp-d0-launcher.exe`）不入库；workflow 用 runner 预装 MSVC 由 `launcher.cpp` 重建。原始 stdout/stderr / meta / ACL 快照共 118 个文件、约 3.4 MB，作为 artifact `wp-d0-windows-<run id>-logs` 上传，不入库。

## 复现

GitHub Actions：`.github/workflows/wp-d0-windows-357.yml`（`runs-on: windows-latest`；`workflow_dispatch` 或向 `spike/wp-d0-windows-357` push 触发）。步骤：

1. `checkout`；
2. 下载官方 Node 24.22.3 `node-v24.22.3-win-x64.zip` 与 Electron 44.11.5 `electron-v44.11.5-win32-x64.zip`，按各自 `SHASUMS256.txt` 做 `sha256sum -c`，用 `C:\Windows\System32\tar.exe` 解压；
3. `vswhere` 找预装 MSVC x64，`cl /std:c++17 /O2 /W4 /EHsc` 编译 `launcher.cpp` 到 `C:\wp-d0\bin\wp-d0-launcher.exe`（`userenv.lib advapi32.lib ole32.lib`）；
4. 用下载的 Node 24.22.3 运行 `run.mjs --runtime node|electron --out ... --root C:\wp-d0`；
5. 打印 derived 摘要；上传 `results/*.json`（artifact `wp-d0-windows-<run id>-results`）和 `C:\wp-d0\logs\*`（artifact `wp-d0-windows-<run id>-logs`）。

主要命令行（见 `run.mjs`）：

```
node scripts/spike/windows-wp-d0/run.mjs --runtime node     --out scripts/spike/windows-wp-d0/results/node-windows-latest.json     --root 'C:\wp-d0'
node scripts/spike/windows-wp-d0/run.mjs --runtime electron --out scripts/spike/windows-wp-d0/results/electron-windows-latest.json --root 'C:\wp-d0'
```

入库结果 run：<https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50242544023>（HEAD `9fb2958`，job `wp-d0-windows-x64`，75 s；Node 步 25 s、Electron 步 16 s；`Assert derived.allChecksOk (Node and Electron)` gate 步 success），两格 `derived.allChecksOk=true`。
此前 `probeOk=true` 的有效 run：`50232507538`、`50233371435`、`50234450233`（此前入库结果）、`50238235378`（旧 HEAD `7a1bd6b` 复跑，success，两格 probeOk=true）。**入库 JSON 现为 50242544023 的结果**；更早 failed/中间 run 仅作调试记录，见报告 §8。

## 关键实测口径（详见报告，不要只看本表）

- **`probeOk` ≠ 全部检查通过**：`probe.mjs` 末尾 `ok:true` 是常量，`derived.probeOk` 只表示跑到并拿到 `WP_D0_RESULT` 行。真正的通过断言是 `derived.allChecksOk`（由 derived 检查字段重算；`allChecksFailed` 列出未过项），workflow 的 `Assert derived.allChecksOk (Node and Electron)` 步骤据此 throw；不要把 workflow success 当 gate。
- 正确 SID：**`ALL APPLICATION PACKAGES = S-1-15-2-1`**；`S-1-15-2-2` 是 `ALL RESTRICTED APPLICATION PACKAGES`（草案原文/任务消息的 S-1-15-2-2 是笔误，2026-12-18 实测发现）。
- 授权范围：`C:\wp-d0`、`C:\wp-d0\runtime\<node|electron>` 祖先目录只给 `(RX)`（不继承）；runtime 目录整树与 `C:\wp-d0\pkg` 给 `(OI)(CI)(RX)`（运行 2459 / 76 / 6 个文件），清理后复核无 `S-1-15-2-1` ACE。
- **不能给 C:\ 卷根授权**（`icacls C:\ /grant ...` 在本次 runner 上挂住 >120 s 超时，未落 ACE；不是结论说它不可能）。所以两运行时都加 `--preserve-symlinks-main --preserve-symlinks` 跳过 `realpathSync` 的卷根 `lstat`；Electron 另需 `--no-stdio-init`（否则 `node_main.cc:216` FATAL：打不开 NUL 设备）。
- 容器自有存储 `%LOCALAPPDATA%\Packages\<profile>\AC`（及 `AC\Temp`）由容器 SID 持 FullControl，可写；OS 还把 `LOCALAPPDATA`/`TEMP`/`TMP` 环境变量重定向到那里（实测 `TEMP` → `...\AC\Temp`，`os.tmpdir()` 同）。这是「未授予处默认无写」的例外，也是 A5 判「部分成立」的依据之一。
- `child_process.spawn`（`stdio:'inherit'`）在 Job 下同步抛 `spawn UNKNOWN`（errno `-4094`）；`fork`（`stdio:'ignore'`）同步抛 `spawn EPERM`（errno `-4048`）；无 Job 对照 `spawn` 退出码 0（**该对照只覆盖 spawn 的因果性；fork 没有 no-Job 对照**）。**`stdio:'pipe'` 的 spawn 会在 Node 24.22.3/libuv 1.52.1 的 AppContainer 命名管重试死循环里挂住**（nodejs/node#66374，libuv 1.53.0 修），所以默认 stdio 形态不是 EPERM；实现版本要处理它或接受父侧 2000 ms 强杀兜底。
- `bind/listen` 没被拒：`127.0.0.1` 与 `0.0.0.0` 均 listen 成功、容器内自连成功；但**同机宿主经 127.0.0.1 回环连 worker 的 127.0.0.1 listener** 连入 `ETIMEDOUT`（约 300 ms）；0.0.0.0 listener 只验 listen 成功，LAN/非回环入站未测。对外 `connect` 宿主回环 `ETIMEDOUT` ~304 ms、公网 IP `EACCES` 即时；连宿主 named pipe `EPERM`。

## 注意

- 定位是 **阶段 0 探针**：#357 不宣称 Windows 11、Windows 10 21H2+、真实 DSH Windows 安装形态（只有官方 Electron 44.11.5 代样）、非管理员授权边界、LPAC、RSS 看门狗、`src/transport.js` 集成或 `test/pac-sandbox.test.js` 已验。
- 该目录随分支存在；生产实现（WP-D #335）与供应链/ACL 授予口径是维护者另行裁决的事。
