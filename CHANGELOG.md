# Changelog

用户可见变化记录于本文件；版本号唯一来源为 `package.json`。发布台账与验收证据见 `docs/project/releases/` 与对应交付记录（如 [WP-D335-DELIVERY.md](docs/project/WP-D335-DELIVERY.md)）。

## 0.6.1

主题＝**Windows 远程 PAC 求值进入 OS 级沙箱**（Refs [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) / [#335](https://github.com/AMindFlow/dsh-fleetseek/issues/335)，WP-D1–D4；工程口径与验收见交付记录 [WP-D335-DELIVERY.md](docs/project/WP-D335-DELIVERY.md)）。

> 版本面值 0.6.1；**尚未发布**——发版须维护者对最终快照人工目视放行（发布配方第 0 条）。平台矩阵（Linux/Windows CI＋winpc 真机全量与沙箱专项）与 DSH Desktop 安装形态验收此前已按 `18cbf3e` era 完成；2026-12-22 独立复核裁决**暂缓发**并登记修复包 [#368](https://github.com/AMindFlow/dsh-fleetseek/issues/368)（落地中，见修复第 13 条），终版 CI 与全量矩阵须在含 #368 的终版 tip 全新实跑。发布执行记录见 [releases/v0.6.1.md](docs/project/releases/v0.6.1.md)。

### 新增

- **Windows x64：远程 PAC 求值进入 OS 级 AppContainer 沙箱（探测通过即自动启用）**：随包分发的 AppContainer helper（零 capability：文件只读放行宿主授予的路径、禁止建网、禁止创建子进程）包裹 PAC 求值 worker；helper 遵循 D1–D5 契约（launch-and-delivery-gated-exit、launch/wait 双模式、stderr JSON 单行 ack、Job kill-on-close 句柄随 worker、交付门驻留有界 ≤3 s）。宿主侧 `ensureWindowsPacSandboxAcl` 对运行时目录＋插件包根授予 `ALL APPLICATION PACKAGES`（`S-1-15-2-1`）RX（不授卷根/用户目录；卸载/停用回收；无权授予→探测失败→OSB-004 默认拒绝）。能力探测以 **helper 退出 `status === 0` 为唯一过格严格门**（wait 模式，2000 ms 墙钟）。随包产物 `src/windows-sandbox/helper-win32-x64.exe` sha256 `83f80e64285c55b5788e10f1d04524ea8cda12a987502cc4aff8d44bfbef2e47`（见 `src/windows-sandbox/SHA256SUMS`；CI 由仓内源码重建并比哈希——**verify 轮**（PR/push 触发恒为此口径）产物存在但哈希不等＝红；**bootstrap 重建核验轮**（仅手动 dispatch）记哈希＋传 artifact 不拦，人工核验回提后必须以 verify 重跑闭环）。探测失败/不支持的 Windows 架构仍落 OSB-004 默认拒绝（不下载、不求值），与 0.6.0 一致；「信任所有 PAC」只在 OS 级隔离不可用时允许无隔离求值，不会关闭或绕开可用的沙箱。**macOS/Linux 沙箱与默认拒绝口径不变**；共享传输层的 RC 加固见下。

### 修复

1. **worker stdio U+2028/U+2029 假切分**（交付记录 §3.1）：字符串字面量含 U+2028/U+2029 的合法 JSON 帧被旧行分割语义假切→解析失败；现按契约 `\n` 单终止符分帧（回归锁定 W335-15）。
2. **大帧在途截断＝交付门**（交付记录 §3.2）：请求帧超管道缓冲时「helper ack 后即退」必然早于 worker 首次读，Node ChildProcess 在子进程退出瞬间关闭父侧 stdin 写流→未决写队列丢弃→worker 收半帧 fail-closed（EVAL_FAILED）。修复：父侧 send 经 write 回调写 per-spawn 交付标记，helper 于 launch ack 后以 3 s 上限轮询标记、见标记删标记再退；无标记配置＝旧行为（双侧向后兼容）；%TEMP% stale 标记 1 h 清扫（回归锁定 W335-16：64 KB+30 B 大帧全量送达、标记驻留 <300 ms；先红实证＝禁标记写 2998 ms 红→恢复 78.5 ms 绿）。
3. **工装保真度盲区**（交付记录 §3.3）：旧 fixture 的 helper 角色「ack 后驻留 echo」从未覆盖「helper 退出、worker 经继承 stdio 应答」的生产拓扑，系统性掩盖退出竞态；fixture 双角色化＋事件序断言纠偏（非放宽：三事件恰各一次、exit 先于 close、message 先于 close）；W335-1~15 全量重跑无连带回归。
4. **helper JsonParser 非 ASCII 截断（L429）**（交付记录 §3.4）：`if ((unsigned char)c < 0x20)` 把 wchar_t 截断低 8 位——低字节 <0x20 的合法非 ASCII（如 包 U+5305→0x05）被误判「control character in string」→含中文注释的逃逸码 config 被拒 stage=config win32Error=87。修复：判完整 wchar_t（仍拒 0x00–0x1F，语义不变非放宽）；产物重定版为 sha256 `83f80e64…`（本版随包 helper）。

5. **大响应反向竞态 m7**：`src/pac-eval-worker.js` 的 `stdin` `end`/`error` 仅在 `!handled` 时退出；请求已接收则由 stdout flush 回调退出，并补 `stdout` error handler。`test/windows-helper-335.test.js` 的 `W335-15b`（延迟实际 stdout 写入模拟背压）/`W335-15c` 分别锁定 EOF 不截断应答与无请求 EOF 及时退出。
6. **实际启动前再次检查隔离**：`src/transport.js` 的 `runPacWorker` 再调用 `requirePacIsolation`，下载后探测失效时仍默认拒绝；捕获的 `TransportError` 原样保留（`test/pac-platform-dispatch-333.test.js`：`W335-D6b` 三平台矩阵、`W335-D6c`）。
7. **shim 终止竞态**：`src/windows-sandbox.js` 的 `WindowsSandboxWorkerShim` 在 pre-ack `kill()` 后保留 stderr 消费已缓冲 ack、补杀 worker；helper 退出仍无 ack 时以 50 ms 排空窗口有界关流（`W335-5b`/`W335-5c`），仍存活的 helper 一并终止（`W335-6`）。`_closing` / `_helperExited` 阻止迟到写回调生成 `deliveryMarker`（`W335-5d`）；未 kill 时失败 ack 保留诊断而不提前强关流（`W335-5e`），已 kill 时失败 ack 不得取消 50 ms 有界排空（`W335-5f`）；终态清理残留标记。以上用例均在 `test/windows-helper-335.test.js`。
8. **ACL 最小授权面**：`%USERPROFILE%` 原路径与 `realpath`（含 junction、8.3、`\\?\` 规范化）、其祖先（如 `C:\Users`）及卷根/共享根排除于 `inherit`/`traverse`，主目录内的中间祖先目录也不补授 traverse；授权目标与回收集忽略大小写及扩展前缀去重，经 `icacls /save` locale 无关 SDDL 读回，按 trustee `AC`/`S-1-15-2-1` 精确匹配识别既有 ACE 并跳过（#368；`test/windows-helper-335.test.js`：`W335-10c`、`W335-13d` 去重、`W335-13p` SDDL 幂等（W335-13 系列已随 #368 迁移至 SDDL 夹具，矩阵详见第 13 条）；`test/windows-pac-sandbox-335.test.js`：`WS-W2` 的 `homeList` 禁列举断言）。
9. **卸载清理与再次启用**：`src/index.js` 的 `createProductionChain.release()` 关闭在飞 transport，迟到 `open` 立即关闭；`apply` disposer 在连接池结算后回收 ACL。`src/transport.js` 的 `closeAll()` 同样回收并使 `pacSandboxProbeCache` 的 Windows 结论失效；回收失败目标保留供重试（`W335-13b`）。锁定：`test/pac-platform-dispatch-333.test.js` 的 `W335-D9`/`W335-D9b`、`W335-D8`/`W335-D8b`，以及 `test/windows-pac-sandbox-335.test.js` 的 `WS-W6`/`WS-W6b`（真实 ACL 回收后同进程重新探测/授予）。
10. **Linux 容器工装退出判定**：`test/windows-helper-335.test.js` 的 `isProcessGone` 读取 `/proc/<pid>/stat`，把 PID 1 未 reap 的 `Z`/`X` 视为已退出，避免 `kill(pid, 0)` 将僵尸误判存活；`W335-14` 仍断言只终止首 ack 的 worker、诱饵进程存活。
11. **icacls 读取失败 fail-closed**：`src/windows-sandbox.js` 的 `ensureWindowsPacSandboxAcl` 此前把读现状失败（icacls 报错／非零退出）当作「无 ACE」照常授予；icacls 无法区分授权归属，卸载回收 `/remove:g` 会连坐删除目录上既有的 ALL APPLICATION PACKAGES 授权。现读取失败该目录零触碰、仅记 `failed`（回归锁定 `W335-13e`；0.6.1 RC 独立复核 P1，Refs #335）。后续演进：「读成功但输出不可辨认」的判定已从显示名启发式（三指纹→U+FFFD 指纹退役后的两指纹）收口为 SDDL 解析失败即 fail-closed（#368，第 13 条）——读回通道改 `icacls /save` 后不再依赖任何控制台显示名文案，读失败零触碰、仅记 `failed` 的语义不变。
12. **Windows 零出站守卫复活**：`test/ft-oracle-no-outbound.test.js` 的 G1 源扫路径改用 `fileURLToPath`、G4 的 `--import` 守卫 specifier 改用 `URL.href`——win32 的 `URL.pathname` 产出 `/C:/...` 前导斜杠路径使两格恒红、守卫实际从未在 Windows 运行（存量缺陷）；macOS/Linux 行为逐字不变（#335 复核 P2）。

13. **#368 复核修复包：icacls 存在性读回改 locale 无关 SDDL 通道**（Refs [#368](https://github.com/AMindFlow/dsh-fleetseek/issues/368)）：PR #367（tip `1a6b621`）独立复核裁决暂缓发，登记 1×P1＋2×P2 运行时缺陷＋1 处无效回归锁。① 显示名启发式漏检真实 icacls 首行本地化 ACE（真实首行形态 `<path> <principal>:(perm)`）→ 对已有本地化 ACE 的目录误授予，且卸载连坐删除既有授权；latin1 读回下中文 marker 对 GBK 字节永不命中；② 中文用户名主体目录被「不可辨认」显示名指纹误拒，合法授予被挡；③ SID／显示名子串匹配被路径、stderr 文本或长前缀 SID（如 `S-1-15-2-100` 命中 `S-1-15-2-1`）污染而误判。修复裁决：ACL 存在性读取改 locale 无关 SDDL 通道——`icacls <dir> /save <tmpfile>` 落盘 SDDL（UTF-16LE，trustee 恒为 SDDL 缩写/SID 字面），解析 allow ACE 的 trustee 须精确匹配 `AC`（`SDDL_ALL_APP_PACKAGES`＝`S-1-15-2-1`）或 `S-1-15-2-1`；deny `AC`／不可解析＝fail-closed；显示名 marker 体系（`ACL_MARKER_NAMES`/`icaclsOutputHasSid`/`icaclsReadUnreadableReason`）退役；`defaultIcaclsRunner` 保持 `encoding:null` 无损读回。回归锁定（先红后绿已实证，原始 TAP 见[证据归档](docs/project/REGRESSION-EVIDENCE-368.md)）：`W335-13o` 改真锁——PATH 注入假 icacls 直调真实 `defaultIcaclsRunner` 端到端，且失败诊断字节无损（runner 回退 `encoding:"utf8"` 必红，回退/回正双向取证）；`W335-13`/`13b`/`13d`–`13g` 迁移 SDDL 夹具（锁 `/save` 三参 argv、saveFile 唯一落 tmpdir 且恒回收）；新增 `W335-13p`（RT-P1：`AC` 缩写与 `S-1-15-2-1` 字面等价 skipped、零 grant）、`13q`（RT-P2a：仅中文主体 trustee 的目录正常授予）、`13r`（RT-P2b：长前缀 SID `S-1-15-2-100` 不误判、stdout/stderr 注入 SID 字样零影响）、`13s`（空 DACL 授予、混合 ACE 位置无关）、`13t`（no-sddl／sddl-malformed／save-missing 全部 fail-closed ＋无 BOM latin1 兜底）；显示名时代格 `13c`/`13h`–`13n` 退役（就近注记理由）。红＝旧 src×新测试 12 格全红（恰为新/迁移格）；绿＝本机全量 2158／fail 0。按[回归锁定测试](docs/workflow/github.md)执行。

独立 RC 修复的上述编号（1–12）已与当前代码/断言核对（其中 icacls 读路部分已由 #368 SDDL 通道接管，见第 13 条）；第 13 条（#368 修复包）已落地并回填用例号，本机全量绿（2158／fail 0），终版 CI 与平台矩阵待含 #368 的终版 tip 实跑。平台实跑结果与验收证据见[发布记录](docs/project/releases/v0.6.1.md)（其「未验证项」段列明发布后补项）。

### 已知限制与残余

- **libuv 1.52.1 AppContainer 残余（维护者裁决①；落点按交付记录 §6.4 修正）**：AppContainer 内 `spawn(stdio:'pipe')` 因 libuv 命名管道缺陷（nodejs/node#66374，libuv 1.53+ 修复）挂起；残余真实落点＝AC × libuv IPC 通道（fork 的 IPC 句柄创建）同步挂起，**stdio 管道无恙**（梯度二分实证）；验收判据＝「未实际建成子进程」，以 2000 ms 墙钟强杀兜底——不是 EPERM 级拒绝；runtime 升级至 libuv 1.53+ 后复验。
- **WS-W2 逃逸码锁定格（原 #335 历史结果：Z 形态修复 `e3c60a5`，真机 tests-sandbox `p5f0s0` 全绿；不含本次新增 `homeList`）**：AC 内进程创建恒失败——三形态竞态（秒拒/偶发同步挂/fork IPC 恒挂），L429 修复后 WS-W2 呈 25 s 同步挂死形态；定性＝纯测试工装缺陷（判据本允许挂起形态）。修复形态＝**宿主侧有界化＋OS 级实证**：宿主 12 s deadline 合成 HUNG 形态入既有判据（已收结果照用；未报 spawn 族＝HUNG，未报非 spawn＝该格 fail，异常形态不猜），并以 CIM 子进程枚举实证无目标镜像子进程（conhost 等系统伴生不计；枚举失败＝默认拒绝）；判据断言零放宽（startsWith 等一字不改）、其它 WS 格零触碰（交付记录 §6.4）。
- **AC 自有存储可写＝接受的例外（裁决③）**；**无 Windows RSS 内存看门狗（裁决④**，保留 24 MiB 堆帽/2000 ms 墙钟/Job 禁子进程）。
