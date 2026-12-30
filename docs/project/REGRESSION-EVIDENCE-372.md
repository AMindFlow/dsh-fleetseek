# Issue #372 交付记录 — CreateProcessW 挂起态竞态（helper pre-resume pid note ＋ 父侧回收）

> 反查：`test/windows-helper-335.test.js` 头注释 #372 块（#176 登记格式，格 W372-17/18/19 ＋ WH-W6/WH-W7）；先例 [REGRESSION-EVIDENCE-368.md](REGRESSION-EVIDENCE-368.md)／[REGRESSION-EVIDENCE-373.md](REGRESSION-EVIDENCE-373.md)。
> 工作包：#372（承 v0.6.1 §2「已知限制」末条，0.6.2 修复口径）。PR #376（Refs #372）。
> write scope：`src/windows-sandbox/windows-sandbox-helper.cpp`、`src/windows-sandbox.js`、`test/windows-helper-335.test.js`、`src/windows-sandbox/{helper-win32-x64.exe,SHA256SUMS}`（仅重定版）、`src/windows-sandbox/README.md`（wp3-docs 代笔 91fa947）、本记录。`scripts/build-windows-helper.ps1` 零改动（`/link /Brepro` 原样）。

## 1. 竞态与修复（一段话）

helper 以 `CreateProcessW(CREATE_SUSPENDED)` 创建 worker，`ResumeThread` 之前 helper 恰被强杀的极窄窗内：挂起 worker 已继承 Job 句柄 ⇒ `KILL_ON_JOB_CLOSE` 等不到（句柄计数未归零）；worker 没机会运行 JS 层 stdin-EOF 自救；成功 ack（携 pid）在 resume 之后才写 ⇒ 父侧不知 pid → 永久挂起残留（#363 交叉复核静态发现，未在 Windows 构造复现）。修复＝launch 模式于 CreateProcessW 成功后、diag/Assign/Resume 前的最早可写点向既有 stderr 控制面写**非 ack** note 行 `{"preResume":true,"mode":"launch","pid":<worker PID>,"helper":"1.0.0"}`（无 ok/sid 字段＝成功/失败 ack 字节形态零改动）；此刻 worker 仍挂起、不可能已写出任何字节，FIFO 管道 ⇒ 流上第一条 preResume 行必真（worker 不可伪造，first-wins 可信）。父侧 shim first-wins 消费（一次性闩，消费杀后不重开）并在三处消费杀回收（每 PID 至多一次直杀＝PID 复用防护）：① `kill()` 先于成功 ack 且 note 已达→直杀；② note 达时 helper 已退且无成功 ack→即收（helper exit 早于 note 解析则 50ms 宽限）；③ helper 无成功 ack 终态（exit/close）→兜底回收。「worker 存活于 helper exit-after-ack」不变：三处回收全以无成功 ack 为前提；旧 helper（无 note）＝全路径 no-op。红线不变：零 capability／无网络／禁子进程旗标未动；新增面仅既有 stderr 控制面一行；exit-after-ack 与交付门 ≤3s 语义未动（note 写点位置硬约束已注释）。

## 2. 变更链（分支 `fix/372-createprocessw-race`）

| 提交 | 内容 |
| --- | --- |
| `818414b` | test：#372 回归锁定格先红（W372-17/18/19 ＋ WH-W6/7 SKIP 注因；仅测试文件，src＝main 4411b27） |
| `669e773` | fix：helper `notePreResume()`＋调用点；shim note 消费与三处回收；fixture 镜像契约 |
| `91fa947` | docs：`src/windows-sandbox/README.md` 补记 pre-resume note 契约（wp3-docs） |
| `fd27f7c` | build：/Brepro 产物重定版（exe＋SHA256SUMS `83f80e64…`→`a758fc80…`，见 §4） |
| `83bbb93` | test：WH-W7 工装校正②（见 §3「两次测试面校正」） |

## 3. 回归锁定测试/矩阵覆盖（#176 登记）

| 格 | 面 | 平台 |
| --- | --- | --- |
| W372-17 | note 先于成功 ack 发布 PID；pre-ack 窗内 `kill()` 直杀 busy（EOF 免疫镜像挂起体）worker | 跨平台（fixture 镜像契约） |
| W372-18 | helper 于 note 后被强杀（无 ack）→ shim 终态自动回收，无需调用方 kill | 跨平台 |
| W372-19 | 伪造 note first-wins 闩＋消费杀幂等（每 PID 至多一次）；note 非 ack（不抑制 error、pid getter 不置值） | 跨平台（synthetic child） |
| WH-W6 | 真 helper：note 恰一条、恒先于成功 ack、pid 与 ack 一致、无 ok/sid、wait 模式零 note | win32（本地 SKIP→CI 跑格） |
| WH-W7 | note 即杀：note 达瞬间强杀 helper → note PID 可被代位消费杀及时回收 | win32（本地 SKIP→CI 跑格） |

### 先红后绿实证（本地，Node v26.13.0，darwin）

**红态全文**（红提交 `818414b`，src＝main 4411b27 修复前；原始运行 2026-12-30T16:34:36Z，原 /tmp 文件已弃存、全文内联如下）：

```text
#372 回归锁定先红实证 — 2026-12-30T16:34:36Z — Node v26.13.0, darwin, 基线 src＝main 4411b27（修复前，仅测试文件含 #372 格）
命令: node --test --test-timeout=30000 --test-name-pattern='W372-1[789]|WH-W[67]' test/windows-helper-335.test.js
✖ W372-17 (#372): pre-resume note——helper 先于成功 ack 发布 worker PID；ack 前窗内 kill 直杀 worker 不靠补杀引流 (2062.10375ms)
✖ W372-18 (#372): helper 于 note 后被强杀（无 ack）——shim 终态自动回收挂起形态 worker，无需调用方 kill (5056.480208ms)
✖ W372-19 (#372): 伪造 note first-wins＋消费杀幂等——note 非 ack、后到不改目标、PID 至多直杀一次 (1.360334ms)
﹣ WH-W6 (#372 win32): 真 helper pre-resume note——恰一条、恒先于成功 ack、pid 相同、wait 模式零 note (0.110834ms) # #335 win32 专属，Server/真机 CI 跑格
﹣ WH-W7 (#372 win32): note 即杀竞态——helper 于 note 到达瞬间被强杀后，note PID 可由父侧回收（无永久挂起残留） (0.032709ms) # #335 win32 专属，Server/真机 CI 跑格
ℹ tests 5 / pass 0 / fail 3 / cancelled 0 / skipped 2 / todo 0（duration 7223ms；exit=1）

✖ failing tests:
· W372-17（test/windows-helper-335.test.js:2078）— Error: waitFor timeout after 2000ms
  （_preResumePid 恒 undefined：修复前 src 无 note 消费面）
· W372-18（:2115）— Error: waitFor timeout after 5000ms
  （无人收尸：busy worker 免疫 EOF、15s 才自退，close 等待 5s 超时）
· W372-19（:2141）— AssertionError [ERR_ASSERTION]: 首条 note 必须被记录（first-wins）
    actual: undefined / expected: 999999 / operator: 'strictEqual'（shim 无 _preResumePid 字段）
```

（原始逐字节输出另存绿态文件同级；三行失败摘要＋面值＋行号已全，红判别点逐格可反查。）

**绿态**（fix `669e773`，同命令）：定向 **3 pass / 0 fail / 2 skip**（W372-17/18/19 ✔）；整文件 **tests 54 / pass 47 / fail 0 / skipped 7**（skip＝WH-W1~W7 全 win32 格）；`npm test` **tests 2166 / pass 2111 / fail 0 / skipped 55**（skip 全为既有 #176 注因格＋本包 WH-W6/7）。WH-W6/7 此时为 SKIP，其真机跑格链见下节。

### CI 跑格链（win32 面，workflow `wp-d-windows-335`，Server 2025）

| run | 模式/二进制 | 哈希闸 | windows-helper 格 | WH-W6 | WH-W7 |
| --- | --- | --- | --- | --- | --- |
| [52795974897](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/52795974897) | bootstrap；旧二进制 `83f80e64…`＋新源码 | 预期漂移：`BOOTSTRAP-BUILT-SHA256=a758fc80a4f5d6588f9c587f54c801b65e6883354ceb4c96cc3a1656989d325e`（artifact 上传＋warning，不拦矩阵） | 54/**51**/fail 2/skip 1 | ✖45.5ms `AssertionError: stderr 必须恰有一条 pre-resume note … 0 !== 1`（旧产物无 note＝缺陷红面） | ✖3082ms `waitFor timeout after 3000ms`（红形态偏位——首版 ack-pid 兜底所致，校正②已修） |
| [52797918258](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/52797918258) | verify；新二进制 `a758fc80…`（fd27f7c） | **hash OK**：CI 重建与 SHA256SUMS 一致 | 54/52/fail 1/skip 1 | ✔103.8ms（note 恰一条/先于 ack/pid 一致/wait 零 note） | ✖3045ms 同签名——**工装缺陷坐实**：新产物下绿面判据（reap 前自然消失）结构性永红，非修复缺陷 |
| [52797931843](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/52797931843) | PR 轮（同 fd27f7c 源码） | **hash OK** | 54/52/fail 1/skip 1 | ✔110.5ms | ✖3053ms（与 verify 同态） |
| [修后终绿 52800493778](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/52800493778)（`83bbb93`＋本登记） | PR 轮；新二进制 | **hash OK** | **54/53/fail 0/skip 1** ✔ | ✔145.1ms | ✔38.8ms——判据＝note 必达＋代位消费杀后 ≤2s 消失 |

修后轮六检全绿：`linux-sandbox compat (debian12/ubuntu2404)`、`linux-sandbox-release-build (x64/arm64)`＝run 52800493762；`test`＝run 52800493771；`windows-x64-main (Server 2025)`＝run 52800493778（windows-helper 闸格 **tests 54/pass 53/fail 0/skipped 1**，skip 格＝既有 W335-13o #368 POSIX sh 假 icacls win32 注因，与既往轮口径一致；W6/7 在非闸 health-check 中二次 ✔165.1/44.4ms）。

三格的 Windows 面其余结果（pac-sandbox 62/49/fail0/skip13、windows-pac-sandbox-335 8/8、dispatch-333 38/36/fail0/skip2）各轮均无 fail，未受本包影响。

### 两次测试面校正披露（红→绿之间，均只动测试、不动判据强度）

1. **W372-18（随 `669e773`）**：首版含「helper 退出瞬间 worker 存活」前置断言——绿调轮发现其与正确行为必然竞态（回收就触发于 helper exit 事件本身），改为双不变量论证（busy worker EOF 免疫＋「5s 内 close 且消失」对照 15s 自退排除他杀）；红实证位（5000ms close 超时）未动，上表红态即首版运行实录。
2. **WH-W7（`83bbb93`）**：首版把 `isProcessGone` 等待排在 `reap()` 之前——按设计 worker（挂起或刚恢复）持继承 Job 句柄，helper 死亡必不连带 worker（WH-W4 既有语义），且 worker 体 30s 自退，「reap 前自然消失」结构性永红；verify run 52797918258 实证新产物 W7 仍红 ~3045ms。修正＝`reap()`（代位 shim 消费杀）先行，其后 `waitFor≤2000ms` 断言**因回收而**及时消失。附带分离 `notePid` 与 `ackPid`：首版把成功 ack pid 兜底并入首断言，旧产物红形态偏位为 3000ms 超时（bootstrap run 实证）而非 note 缺失断言；修正后首断言只认 preResume 行（旧产物红形态＝note 必达断言），ack pid 仅留诊断。格判据（诚实口径不变）＝(i) note 先于 ack 携带 worker PID；(ii) 该 PID 可被直接终止且进程及时消失——**不锁 kill 落点在 assign/resume µs 窗的前后**（OS 调度细节，断言需调试器级时序，维持首版注记）。

### 显式 SKIP 登记（#176 第 2 条）

- 本地（darwin）：WH-W6/WH-W7（及 WH-W1~W5）`#335 win32 专属，Server/真机 CI 跑格`——需真 helper 二进制与真 `CreateProcessW`/Job/AppContainer 语义，非 win32 不可构造；跑格即上表 CI 链，无需 winpc（lead 裁决：就在本 workflow win32 面跑）。
- `Full Windows suite first health-check` 为 continue-on-error 非闸格，其 fail 面（bootstrap 50/verify 49/PR 51）＝WP-D335-DELIVERY §6 既有环境差异登记口径，非 #372 判据；闸格＝上表 windows-helper 格与其余 fail 0 文件。

## 4. 供应链链（/Brepro 重定版，WP-D335-DELIVERY §2 口径）

1. 旧定版 `83f80e64285c55b5788e10f1d04524ea8cda12a987502cc4aff8d44bfbef2e47` 因 helper 源码变更失效（预期）。
2. bootstrap run 52795974897：CI `/Brepro` 重建 → `BOOTSTRAP-BUILT-SHA256=a758fc80a4f5d6588f9c587f54c801b65e6883354ceb4c96cc3a1656989d325e`，artifact `windows-helper-x64` 上传；**人工核验**（lead 执行）。
3. `fd27f7c` 回提 `helper-win32-x64.exe`＋`SHA256SUMS`（`83f80e64…`→`a758fc80…`）。
4. verify run 52797918258：**hash OK: CI rebuild matches committed SHA256SUMS**（重建与回提一致，链闭合）；PR 轮 52797931843 复核 hash OK。

## 5. 裁决与登记

- `kVersionA` 保持 `1.0.0`（lead 裁决；0.6.2 版本面另行处理）。
- wait 模式不写 note＝其同窗为 main 既有面（探针/测试专用、spawnSync 同步生命周期、父侧无 shim 消费路）——helper 调用点注释＋PR「未验证项」双登记；若探针面出现残留证据另立 Issue。
- WH-W6/7 跑格面＝本 workflow win32（无需 winpc）。

## 6. 未验证项与剩余风险

- **真机竞态未构造复现**（静态发现口径不变）：跨平台三格锁行为契约，WH-W7 锁真机「note 可达＋可回收」能力面，均非 µs 窗命中断言（诚实注记见 §3 校正②）。
- **修后终绿已回填**：run 52800493778 面值 54/53/fail 0/skip 1（§3 表末行），六检全绿；WH-W6/7 CI 跑格链就此闭合。
- Windows 全量 health-check 非闸 fail 面＝既有环境差异（§3 SKIP 登记），与本包无关。
- 回退＝revert `669e773`（连同 `fd27f7c` 的产物回退到 `83f80e64…`）；无配置/凭据/权限面变动。
