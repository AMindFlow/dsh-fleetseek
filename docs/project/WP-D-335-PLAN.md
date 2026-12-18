# WP-D #335 实施契约与拆包计划（2026-12-18）

> 来源：[#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) / [#335](https://github.com/AMindFlow/dsh-fleetseek/issues/335)；上游事实：[SPIKE-20261218-WP-D0-WINDOWS.md](SPIKE-20261218-WP-D0-WINDOWS.md)、[WP-D-DECISIONS-AND-EXPECTATIONS.md](WP-D-DECISIONS-AND-EXPECTATIONS.md)、规格 [pac-worker-os-sandbox.md](../specs/draft/pac-worker-os-sandbox.md) OSB-006/007/008。
> 本文是 WP-D 三个并行工作包的**共享契约**：接口、文件边界、验收口径。实现不得偏离；确需偏离时停下报告主会话裁决。

## 0. 红线（重申，不得为过验收放宽）

- 零 capability、无包装壳、`child.pid`＝worker 本体、无 loopback 豁免、探测失败＝OSB-004 默认拒绝。
- 四项维护者裁决（libuv pipe 挂起接受残余、ACL 授予口径、AC 自有存储可写、不新增原生 RSS）按 WP-D-DECISIONS 原文执行，不得重新当问题问。
- macOS/Linux 现有行为零变化；不动 linux/darwin CI；不动 `package.json` 依赖面（运行时零 npm 依赖不变）。
- 缺格不得算通过；Win11 真机、真实 DSH 安装形态、非管理员 ACL、LPAC 等在交付记录里如实标注。

## 1. 总体架构（主会话裁决，实现按此执行）

### D1 请求路径形态：helper launch-and-exit ＋ 继承管道 JSON-lines ＋ 父侧 shim

- helper 由宿主 JS 以 `child_process.spawn` 直接 spawn（stdio 三管均由 libuv 在父侧创建），helper `CreateProcessW` worker 后写 ack、立即退出——请求路径上 helper 不驻留，不构成包装壳；`child.pid` 语义由父侧 shim 对齐 worker PID（见 D2）。
- **修订注（[Refs #335]，2026-12-19 裁决）**：上条「写 ack 后立即退出／请求路径不驻留」精化为 **launch-and-delivery-gated-exit**——helper 仅在「自身发出 ack 且父侧交付标记出现（或 3s 上限）」后退出。根因（win32 CI run 50344030248，P2 LCG 格 108.5ms/outcome-null 签名）：Node ChildProcess 在子进程退出瞬间关闭父侧 child.stdin 写流（丢弃未决写队列＋关写端），helper「ack 后即退」必然早于 worker 首次读（node 启动 ~75ms+），任何大于管道缓冲的请求帧超出缓冲的部分在途被截断（worker 收半帧 fail-closed → 父侧 EVAL_FAILED）。交付门：config 增可选 `deliveryMarker`（标记文件绝对路径，per-spawn 唯一）；父侧 shim 在 send write 回调（＝请求帧全部字节推入内核管道；内核缓冲字节在写端关闭后仍可被 worker 读取——截断实验反证）写标记；helper ack 后 5ms 轮询、3s 上限有界驻留，见标记删标记再退，无标记（无请求/worker 坏/父侧磁盘错误）上限退（请求退化 EVAL_FAILED，与 worker 坏路径同型，裁决接受）。红线保持：仍零 capability、不转发任何运行期字节（stdio 句柄直通 worker，helper 不在字节路径）、Job 句柄关闭时点不变（helper 退出即关，KILL_ON_JOB_CLOSE 语义不变）、不构成包装壳（无可交互循环、交付完即退、有界 ≤3s）。向后兼容：config 无 deliveryMarker 时 helper 保持旧行为（ack 后即退）。精化理由＝原字面把缺陷锁进产品；本裁决经交付记录＋PR 描述向维护者公开披露。详见 spec OSB-006 修订注第 3 条。
- worker 的 stdin/stdout/stderr ＝ helper 从自身 `GetStdHandle` 复制出的同一组继承句柄（handle list 白名单）。父进程↔worker 的 IPC 通道＝这条继承管道本身（OSB-006 §4「IPC 句柄在 CreateProcess 前置为可继承并随进程进入容器」的落地形态；WP-D0 已实测继承匿名管道在容器内读写可用）。
- win32 沙箱态的 worker 协议＝**JSON-lines over stdio**：父→worker 一行 JSON `{id,script,url,host}` 写 worker stdin；worker→父 一行 JSON `{id,outcome}` 写 worker stdout 后退出。win32 直 spawn 态（OSB-004 放行）与 darwin/linux 保持 Node IPC（`process.channel`）**零变化**。
  - 依据：Windows 纯 JS 无法注入 libuv IPC 命名管道握手（spike 已证容器新建对象访问检查拒绝宿主命名管道，句柄必须继承）。本形态是 OSB-006 §4 文字之内的实现选择，须在规格 OSB-006 落「修订注（实现 PR，Refs #335）」说明两形态。
  - worker 形态开关：env `FLEETSEEK_PAC_STDIO_IPC=1` 且 `process.channel` 缺席 → stdio JSON-lines；否则一律现行 Node IPC。stdin `end`/EOF → `process.exit(0)`（＝`disconnect` 自救的等价语义）。
- 父侧 shim（`src/windows-sandbox.js` 导出）：`EventEmitter`，同步暴露 `stdin`（helper spawn 的 child.stdin）、`stdout`、`kill()`、`on("message"|"exit"|"close"|"error")`、`send(msg)`；`pid` 为 getter——ack 行解析前 `null`，之后为 worker PID。transport 的 win32 沙箱分支使用 shim；watchdog（`/bin/sh`）与 RSS（`ps`）在 win32 自然不可用/ENOENT 自禁用，零新增逻辑。

### D2 孤儿防护形态：Job 句柄随 worker ＋ stdin-EOF 自救（acceptance 口径注记）

- 纯 JS 父进程无 `OpenJobObject`/`CloseHandle`，「Job 句柄常驻父进程」不可得且每求值泄漏一句柄。裁决形态：
  1. helper 建 Job（`0x2008`＝`JOB_OBJECT_LIMIT_ACTIVE_PROCESS|KILL_ON_JOB_CLOSE`、`ActiveProcessLimit=1`、零内存限制），`CreateProcessW(CREATE_SUSPENDED)`→`AssignProcessToJobObject`→`ResumeThread`；**Job 句柄置可继承并随 handle list 进入 worker**（worker 为其最后持有者：worker 一旦退出，句柄随进程销毁，Job 即散——防任何残留）。
  2. 父进程崩溃/卸载：管道写端随父进程销毁 → worker stdin EOF → worker 自救 `exit(0)`。此即「父崩溃 → worker 终止」的生效路径；`KILL_ON_JOB_CLOSE` 为兜底。**规格 OSB-006 验收中「父崩溃 → kill-on-close → worker 被杀」一行落修订注**：机制改为 EOF 自救＋kill-on-close 兜底，效果口径不变（无孤儿），真机验证 EOF 格。
  3. worker 内 spawn/fork 拒绝（Job ActiveProcessLimit=1＋零 capability）：spawn 常见 `spawn UNKNOWN`(-4094)/`EPERM`；带 pipe 的 `stdio:"pipe"` spawn 允许挂到 2000 ms 墙钟被杀（裁决 1），验收判据＝**未实际建成子进程**。

### D3 helper 双模式与接口契约

- 源与产物：`src/windows-sandbox/windows-sandbox-helper.cpp`（自 `scripts/spike/windows-wp-d0/launcher.cpp` 演化，删除落盘/argv 配置，改 env 配置）；构建脚本 `scripts/build-windows-helper.ps1`（`cl /EHsc /O2 /MT /utf-8`，静态链接，`/link userenv.lib advapi32.lib`）；提交产物 `src/windows-sandbox/helper-win32-x64.exe` ＋ `SHA256SUMS`（**供应链口径同 Linux 选项 A**：随包预编译 x64 产物、源码与构建脚本在仓、CI 由源码重建并校验 sha256；`win32+arm64` 无产物 → `build` 返回 `null` → 默认拒绝）。
- spawn 形态：JS `spawn(helperExe, [versionTag], { stdio:["pipe","pipe","pipe"], windowsHide:true, env })`。
  - 配置经 env `FLEETSEEK_WPD_CONFIG`＝base64(UTF-8 JSON)：`{ "mode":"launch"|"wait", "exe":"<绝对路径>", "argv":[...], "profileName":"fsk<unixMs>r<rand>", "timeoutMs":<仅 wait 模式> }`。worker env 一律 `lpEnvironment=NULL`（继承宿主环境；`ELECTRON_RUN_AS_NODE`/`FLEETSEEK_PAC_STDIO_IPC` 随继承透传）。
  - **helper 对 stdout 零字节**（stdout 留给 worker 协议流）；控制面一律 stderr：最后一行是一条 JSON ack，其余诊断行前缀无关（JS 只认 JSON 行）。
- ack（stderr JSON 单行）：成功 `{"ok":true,"mode":"launch","pid":<workerPid>,"sid":"S-1-15-2-...","helper":"1.0.0"}`；失败 `{"ok":false,"stage":"<config|profile|job|create|assign|resume|timeout>","win32Error":<DWORD>}`。
  - `launch`：ack 后 `ExitProcess(0)`；CreateProcess 后任何一步失败＝TerminateProcess(worker)→删 profile→失败 ack→exit 1。
  - `wait`：helper 持 Job 与进程句柄 `WaitForSingleObject(timeoutMs)`；worker 退出后 `{"ok":true,"mode":"wait","pid":...,"exitCode":<n>,...}` 并 exit `<n 与 0/1 映射>`；超时＝杀 worker＋`{"ok":false,"stage":"timeout",...}`。**wait 只用于能力探针与测试，绝不用于请求路径。**
- AppContainer profile：`CreateAppContainerProfileW(profileName, ...)`，零 capability、零 restricted SID；helper 启动时 best-effort 清理**过期 stale profile**（名字前缀 `fsk`、时间戳早于 1 小时；枚举注册表 HKCU `Software\Classes\Local Settings\...\All Packages` 或 `%LOCALAPPDATA%\Packages` 目录名，`DeleteAppContainerProfile`）；launch 模式**不**在 ack 前删自己 profile（worker 还在用）——worker 退出后的残留由后续启动的 stale 清理回收。AC 存储可写为已裁决例外。
- 超时与自愈：helper 自身无长任务；JS 侧 launch 模式对 ack 无期限依赖（读不到 ack 即 `error` 终态），wait 模式由 JS `execFileSync/spawnSync timeout=2000` 兜底（helper 被杀 → 其 Job 句柄关闭 → kill-on-close 清 worker）。

### D4 ACL 授予/回收（裁决 2 落地）

- 模块：`src/windows-sandbox.js` 内 `ensureWindowsPacSandboxAcl()` / `revokeWindowsPacSandboxAcl()`，经 `child_process.spawnSync("icacls", ...)`（不依赖 PATH 之外的 shell）。
- 授予集（`icacls <dir> /grant *S-1-15-2-1:(OI)(CI)(RX)`，**先读现状已含则跳过**，幂等）：
  1. runtime 目录＝`dirname(execRealpath)`（整目录继承 RX，覆盖 exe/dll/resources/app.asar/icudtl.dat）；
  2. 插件包根＝`dirname(dirname(workerRealpath))`；
  3. 上述两路径的祖先目录链（到盘根为止，**不含卷根**）：仅目录级 `(RX)` **非继承**（traverse-only）。spike 实测 Node/Electron `realpathSync` 会 `lstat C:\` → 一律传 `--preserve-symlinks-main --preserve-symlinks` 跳过；真实安装路径祖先链是否还需补授由真机验证并把结论写进交付记录。
- 任一授予失败（无权/目录不可写 DACL）→ **不抛错**，继续走探针（探针将失败）→ OSB-004 默认拒绝。回收：`closeAll()`（卸载/停用统一清理口，win32 且曾授予时 best-effort `icacls /remove:g *S-1-15-2-1`），失败仅日志。
- SID 一律用 `S-1-15-2-1`（`ALL APPLICATION PACKAGES`；icacls 侧写 `*S-1-15-2-1` 防本地化名差异）。

### D5 探测与派发（OSB-007 win32 适配器）

- `transport.js`：`PAC_SANDBOX_PLATFORMS.win32` 新增（`build`＝`buildWindowsPacSandboxProfile` 包装，`probe`＝`defaultWindowsProbe`）；`resolvePacWorkerSpawnSpec` 的 `sandboxExecPath` 默认值三分支：linux→helper、win32→`resolveWindowsSandboxHelperPath(process.arch)`、其余→`SANDBOX_EXEC_PATH`。`build()` 返回的 spec 增 `platform` 与 win32 所需工件（helperExe、config、nodeArgs）；darwin/linux 返回形状零变化。
- electron 形态（含真实 DSH 安装形态：`process.execPath` 非 `node.exe`）worker argv 追加 `--no-stdio-init`（spike 实测 FATAL NUL）＋公共 `--preserve-symlinks-main --preserve-symlinks`；`node.exe` 形态不加 `--no-stdio-init`（node 视未知选项报错）。
- `defaultWindowsProbe`：`ensureWindowsPacSandboxAcl` → `spawnSync(helper, …, {mode:"wait", exe, argv:[--preserve-symlinks-main, --preserve-symlinks, --max-old-space-size=24, --input-type=module, -e, <vm 1+1 与 import worker href 的探针码>], timeoutMs:2000, timeout:2000+500, stdio:"ignore" 或 ["ignore","pipe","pipe"]})`；exit 0 才算过。缓存键沿用现有 `platform\0helper\0execRealpath\0workerRealpath`。
- 请求路径时序（win32 沙箱）：acquire slot → `spawnWindowsSandboxWorker(spawnSpec)`（见 D1 shim）→ shim 首行 stdout 到达后 `send` 请求 → 收 `{id,outcome}` 或终态。probe 通过即自动沙箱化，零用户开关；单槽串行、2000 ms 墙钟（自 worker spawn 起算）、`PAC_ISOLATION_REQUIRED` 语义零变化。

### D6 测试与 CI 文件契约

- 新文件（win32-only，非 win32 整文件 SKIP 并在 SKIP 理由注明「#335 win32 专属」）：
  - `test/windows-helper-335.test.js`：helper 单元面——launch ack/JSON-lines 往返、wait exitCode、失败 ack（假 exe）、token 形态（AppContainer/cap=0/Low IL）、Job flags、`process.kill` 即时、stdin-EOF 自救、stale profile 清理、ACL 授予/回收幂等。
  - `test/windows-pac-sandbox-335.test.js`：OSB-006/008 Windows 格——逃逸五项按效果判定（未授权读/写 EPERM；出站 connect 不得 established——`ETIMEDOUT`/`EACCES` 皆形态；`listen` 可成功但宿主回环连入不可达；spawn/fork 未建成子进程含 pipe 挂起≤2000 ms 墙钟形态）；合法 `FindProxyForURL` 经真实 transport 沙箱路径逐字节不变；探测失败（不存在的 helper/授予不可达）→ `PAC_ISOLATION_REQUIRED` 零 spawn。
- `test/pac-sandbox.test.js` 可移植子集：win32 沙箱形态下必须全跑；RSS 看门狗用例显式 SKIP（`ps` ENOENT → `rssDisabled` 现状注记）；不允许无声跳过。
- `test/pac-platform-dispatch-333.test.js` 扩 win32 格：适配器存在性、注入面等价、helper 缺失/arch 不支持→direct→OSB-004。
- CI：`.github/workflows/wp-d-windows-335.yml`（windows-latest，**不动既有 workflow**）：npm ci → vsdevcmd `cl` 重建 helper → 与提交产物 sha256 比对（无提交产物：上传 artifact 并以「请提交 CI 产物」失败提示退出）→ `node --test` 跑 `test/pac-sandbox.test.js`＋三个 win32/派发文件。矩阵范围本版只有 windows-x64；LPAC/Windows 10 不留占位（未验格如实留白）。

## 2. 工作包与 write scope（三路并行）

| WP | 分支 | write scope | 验收（可观察） |
| --- | --- | --- | --- |
| **WP-D1 native helper** | `feat/wp-d1-windows-helper-335` | `src/windows-sandbox/windows-sandbox-helper.cpp`、`scripts/build-windows-helper.ps1`、`src/windows-sandbox/README.md`、（CI 产物回提）`helper-win32-x64.exe`、`SHA256SUMS` | 按 D3 契约；CI（WP-D3 workflow）上 launch/wait 两模式行为、token/Job 形态、失败 ack 全覆盖；mac/linux 上编译步骤不存在故零影响 |
| **WP-D2 JS 适配器＋集成＋测试** | `feat/wp-d2-windows-adapter-335` | `src/windows-sandbox.js`、`src/transport.js`、`src/pac-eval-worker.js`、`test/windows-helper-335.test.js`、`test/windows-pac-sandbox-335.test.js`、`test/pac-sandbox.test.js`、`test/pac-platform-dispatch-333.test.js`、`docs/specs/draft/pac-worker-os-sandbox.md`（OSB-006 修订注） | 按 D1/D2/D4/D5/D6；`npm test` 在 darwin 全绿（win32 文件 SKIP）；darwin/linux 行为逐字节零变化（回归锁定：既有断言零改动为准绳） |
| **WP-D3 CI** | `feat/wp-d3-windows-ci-335` | `.github/workflows/wp-d-windows-335.yml` | push 到三 worktree 分支即触发；重建校验＋测试矩阵在 Server SKU 跑通（初轮允许「产物缺失→artifact 上传」指示态） |
| **WP-D4 Win11 真机抽查** | 收口后执行（cua-driver 操控 Windows App `gigabit:13389` RDP 会话） | `scripts/acceptance/wp-d-win11/`（独立 runner＋清单）、交付记录 | D7 清单每格有 JSON 留痕（RDP 剪贴板回传）＋截图证据；缺格如实留白 |

合入次序：本文（契约）→ D1/D3（互不依赖）→ D2（依赖契约即可并行开写，CI 首绿可能需一轮接口对表）→ 真机 → 交付记录/规格收口 → 0.6.1 备料。

## 3. D7 Win11 真机抽查清单（WP-D4 骨架）

1. 环境登记：`winver`/build、`whoami /groups`（管理员或标准）、PowerShell/node 版本、网络可用性。
2. 代码获取：公开仓 `git clone`（或包下载）＋ `npm ci`；跑 D6 三个 win32 测试文件全绿（Server→真机同码复跑）。
3. 非管理员边界：标准用户态 `icacls` 授予（插件目录在用户 profile 下＝owner 可授）成功格＋对无权限目录（如 `C:\Windows\Temp`）失败格→探针拒→`PAC_ISOLATION_REQUIRED`。
4. 真实 DSH Windows 安装形态：官方 DSH Windows 安装包实装，本地 tgz 装插件，启用后走真实 PAC 选路：探针通过→自动沙箱；`FindProxyForURL` 正确；求值耗时中位数≤15 ms（OSB-006 验收 6）；`node.exe`/`electron.exe` 两读面格；AC 存储格；LPAC 格（若可得）。
5. 逃逸五项真机复测（含 LAN/非回环入站格——WP-D0 只测了同机回环）。
6. 全部输出经远端 `Set-Clipboard` → mac 侧 `clipboard_read` 回收；每格截图存档 `docs/project/evidence/wp-d-win11/`（脱敏）。

## 4. 发版边界

WP-D 合入且真机抽查记录落账后，另开 0.6.1 备料 PR（版本面值、升级指南用户节、release record 草稿：写明 Windows 格实际验证范围与未验格留白）。**npm/GitHub Release/索引四路外发必须维护者本人目视放行，主会话不得自外发。**
