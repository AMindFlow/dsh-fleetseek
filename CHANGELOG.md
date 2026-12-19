# Changelog

用户可见变化记录于本文件；版本号唯一来源为 `package.json`。发布台账与验收证据见 `docs/project/releases/` 与对应交付记录（如 [WP-D335-DELIVERY.md](docs/project/WP-D335-DELIVERY.md)）。

## 0.6.1

主题＝**Windows 远程 PAC 求值进入 OS 级沙箱**（Refs [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) / [#335](https://github.com/AMindFlow/dsh-fleetseek/issues/335)，WP-D1–D4；工程口径与验收见交付记录 [WP-D335-DELIVERY.md](docs/project/WP-D335-DELIVERY.md)）。

> DRAFT：本节是 0.6.1 备料定稿（分支 `prep/0.6.1-335`，从 main `57175ea` 重切——#335 经 PR #363 squash 合入；版本面值 0.6.1 已在本分支 bump）；版本未发布——发布面值（候选 tgz 哈希、测试面值、四渠道记录）按交付记录终稿在发版时补齐。勿 push、勿外发——候维护者发版裁决统一处置。

### 新增

- **Windows x64：远程 PAC 求值进入 OS 级 AppContainer 沙箱（探测通过即自动启用）**：随包分发的 AppContainer helper（零 capability：文件只读放行宿主授予的路径、禁止建网、禁止创建子进程）包裹 PAC 求值 worker；helper 遵循 D1–D5 契约（launch-and-delivery-gated-exit、launch/wait 双模式、stderr JSON 单行 ack、Job kill-on-close 句柄随 worker、交付门驻留有界 ≤3 s）。宿主侧 `ensureWindowsPacSandboxAcl` 对运行时目录＋插件包根授予 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）RX（不授卷根/用户目录；卸载/停用回收；无权授予→探测失败→OSB-004 默认拒绝）。能力探测以 **helper 退出 `status === 0` 为唯一过格严格门**（wait 模式，2000 ms 墙钟）。随包产物 `src/windows-sandbox/helper-win32-x64.exe` sha256 `83f80e64285c55b5788e10f1d04524ea8cda12a987502cc4aff8d44bfbef2e47`（见 `src/windows-sandbox/SHA256SUMS`；CI 由仓内源码重建并比哈希——**verify 轮**（PR/push 触发恒为此口径）产物存在但哈希不等＝红；**bootstrap 重建核验轮**（仅手动 dispatch）记哈希＋传 artifact 不拦，人工核验回提后必须以 verify 重跑闭环）。探测失败/不支持的 Windows 架构仍落 OSB-004 默认拒绝（不下载、不求值），与 0.6.0 一致；「信任所有 PAC」只在 OS 级隔离不可用时允许无隔离求值，不会关闭或绕开可用的沙箱。**macOS/Linux 行为零变化**。

### 修复（真 CI/真机实测驱动，先红后绿在案）

1. **worker stdio U+2028/U+2029 假切分**（交付记录 §3.1）：字符串字面量含 U+2028/U+2029 的合法 JSON 帧被旧行分割语义假切→解析失败；现按契约 `\n` 单终止符分帧（回归锁定 W335-15）。
2. **大帧在途截断＝交付门**（交付记录 §3.2）：请求帧超管道缓冲时「helper ack 后即退」必然早于 worker 首次读，Node ChildProcess 在子进程退出瞬间关闭父侧 stdin 写流→未决写队列丢弃→worker 收半帧 fail-closed（EVAL_FAILED）。修复：父侧 send 经 write 回调写 per-spawn 交付标记，helper 于 launch ack 后以 3 s 上限轮询标记、见标记删标记再退；无标记配置＝旧行为（双侧向后兼容）；%TEMP% stale 标记 1 h 清扫（回归锁定 W335-16：64 KB+30 B 大帧全量送达、标记驻留 <300 ms；先红实证＝禁标记写 2998 ms 红→恢复 78.5 ms 绿）。
3. **工装保真度盲区**（交付记录 §3.3）：旧 fixture 的 helper 角色「ack 后驻留 echo」从未覆盖「helper 退出、worker 经继承 stdio 应答」的生产拓扑，系统性掩盖退出竞态；fixture 双角色化＋事件序断言纠偏（非放宽：三事件恰各一次、exit 先于 close、message 先于 close）；W335-1~15 全量重跑无连带回归。
4. **helper JsonParser 非 ASCII 截断（L429）**（交付记录 §3.4）：`if ((unsigned char)c < 0x20)` 把 wchar_t 截断低 8 位——低字节 <0x20 的合法非 ASCII（如 包 U+5305→0x05）被误判「control character in string」→含中文注释的逃逸码 config 被拒 stage=config win32Error=87。修复：判完整 wchar_t（仍拒 0x00–0x1F，语义不变非放宽）；产物重定版为 sha256 `83f80e64…`（本版随包 helper）。

### 已知限制与残余

- **libuv 1.52.1 AppContainer 残余（维护者裁决①；落点按交付记录 §6.4 修正）**：AppContainer 内 `spawn(stdio:'pipe')` 因 libuv 命名管道缺陷（nodejs/node#66374，libuv 1.53+ 修复）挂起；残余真实落点＝AC × libuv IPC 通道（fork 的 IPC 句柄创建）同步挂起，**stdio 管道无恙**（梯度二分实证）；验收判据＝「未实际建成子进程」，以 2000 ms 墙钟强杀兜底——不是 EPERM 级拒绝；runtime 升级至 libuv 1.53+ 后复验。
- **WS-W2 逃逸码锁定格（Z 形态修复 `e3c60a5`，真机 tests-sandbox `p5f0s0` 全绿收口）**：AC 内进程创建恒失败——三形态竞态（秒拒/偶发同步挂/fork IPC 恒挂），L429 修复后 WS-W2 呈 25 s 同步挂死形态；定性＝纯测试工装缺陷（判据本允许挂起形态）。修复形态＝**宿主侧有界化＋OS 级实证**：宿主 12 s deadline 合成 HUNG 形态入既有判据（已收结果照用；未报 spawn 族＝HUNG，未报非 spawn＝该格 fail，异常形态不猜），并以 CIM 子进程枚举实证无目标镜像子进程（conhost 等系统伴生不计；枚举失败＝默认拒绝）；判据断言零放宽（startsWith 等一字不改）、其它 WS 格零触碰（交付记录 §6.4）。
- **AC 自有存储可写＝接受的例外（裁决③）**；**无 Windows RSS 内存看门狗（裁决④**，保留 24 MiB 堆帽/2000 ms 墙钟/Job 禁子进程）。
- **大响应反向竞态（m7，#335 范围外）**：PAC 巨返回值超过管道缓冲时有丢失风险，另立评估。
