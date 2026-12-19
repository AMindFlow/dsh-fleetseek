# WP-D #335 交付记录 — Windows 实现版（OSB-006 AppContainer helper ＋ OSB-008 Windows 验收格）

> 状态：**进行中**（CI 七轮 bootstrap 重建核验轮 run 50355988549；Win11 真机矩阵进行中）。
> 集成分支 `feat/wp-d-integration-335`（PR #363 → main）；契约 PR #362（PLAN＋OSB 草案修订注）已先行合入 main=`8a26d84`。
> [Refs #335] [Refs #153]

## 1. 范围与四工作包

| 包 | 内容 | 交付物 | 状态 |
|---|---|---|---|
| WP-D1 | AppContainer launcher helper（C++，双模式 launch/wait，env base64 配置，stderr JSON ack，无包装壳，Job KILL_ON_JOB_CLOSE 句柄随 handle list 入 worker，stale profile/交付标记清理，/Brepro 构建脚本） | `src/windows-sandbox/windows-sandbox-helper.cpp`＋`scripts/build-windows-helper.ps1` | 交付门版并入；真机 WH-W2/W4 缺陷归因中（§6） |
| WP-D2 | win32 适配器 shim＋worker stdio JSON-lines 形态＋transport 分派＋交付门父侧 | `src/windows-sandbox.js`＋`src/transport.js`＋`test/windows-helper-335.test.js`＋`test/pac-sandbox.test.js` 触点 | 并入（1ab6792） |
| WP-D3 | Server 2025 CI 主矩阵 workflow（Node 24.22.3 sha256 钉死，源码重建 vs SHA256SUMS 哈希闸，helper_mode verify/bootstrap 定版模式，全量套件逐格 RES） | `.github/workflows/wp-d-windows-335.yml` | 并入（8954c98） |
| WP-D4 | Win11 真机验收 runner（9 格，RES 单行协议） | `scripts/acceptance/wp-d-win11/run-cell.ps1` | 并入（c7566c5 含 org 迁移修正） |

## 2. 供应链定版口径（exe 哈希闸）

- 随包预编译 x64 产物＋SHA256SUMS 入库（linux-sandbox 选项 A 同款口径）。
- CI 每次构建步比对重建哈希：缺产物→首次定版指示态（fail 或 bootstrap 记 warning 传 artifact）；**存在但不等→红（供应链漂移口径，两种模式都不放宽）**。
- `/Brepro` 决定论重建前提；首次定版回提流程：bootstrap 轮 CI 重建 → 人工核验 artifact → 回提 `src/windows-sandbox/helper-win32-x64.exe`＋SHA256SUMS → **verify 模式重跑闭环绿**。
- 历史：e376910 首次定版（run 50340507100，sha256=9a012459…2e8e569b）→ helper.cpp 交付门变更（1ab6792）→ 旧产物失效摘除（256af7c）→ 七轮 bootstrap 重建（run 50355988549）→ 待回提＋八轮 verify。
- `.gitattributes`（yml/ps1 的 eol 钉格）：#363 后独立小 PR 记账（roadmap）。

## 3. 已修产品缺陷（真 CI 实测驱动，先红后绿）

### 3.1 worker stdio 分帧 U+2028/U+2029 假切分（19c9e1c/d13c22b）
- 根因：worker 行分割按 `/[\r\n\u2028\u2029]/` 类语义切分，而契约行终止符唯一 `\n`；字符串字面量含 U+2028 的合法 JSON 帧被假切 → 解析失败。
- 修复：按 `\n` 单终止符分帧；W335-15 回归锁定格；T13-5 win32 门控（存量环境耦合反查注记见 §7）。

### 3.2 大帧在途截断＝交付门（launch-and-delivery-gated-exit，1ab6792）
- 现象：CI 六轮（run 50344030248）P2 LCG 3000 行格 108.5ms/outcome-null；其余小表格绿。
- 根因链（结构性竞态，实证）：请求帧 > 管道缓冲 → helper「ack 后即退」必然早于 worker 首次读（node 启动 ~75ms+）→ **Node ChildProcess 在子进程退出瞬间关闭父侧 child.stdin 写流**（机制测定：helper EXIT @+72ms → stdin stream close @+72ms）→ 未决写队列丢弃 → worker 收半帧 fail-closed → EVAL_FAILED。win32 匿名管道缓冲 ∈[2.5KB,109KB) 未定价（修复不依赖缓冲值）。
- 修复（三侧协同）：父侧 send 经 **write 回调**（＝帧全部字节推入内核管道）写 per-spawn 交付标记（`os.tmpdir()/fleetseek-335-dlv-<profileName>`）；helper launch ack 后 5ms 轮询标记、**3s 上限**，见标记删标记再退；无标记配置＝旧行为（双侧向后兼容）；%TEMP% stale 标记 1h 清扫；标记写失败吞错 → 上限退 → EVAL_FAILED（与 worker 坏路径同型，裁决接受）。
- 契约精化：「launch-and-exit」→「launch-and-**delivery-gated-**exit」（PLAN §D1 字面处＋OSB-006 修订注第 3 条＋README）。红线保持：零 capability、helper 不转发运行期字节、不构成包装壳、Job 句柄关闭时点不变（ack 后即关，门在其后）、驻留有界 ≤3s。**拒绝过 grace-timeout 启发式方案**（无判据的等待＝掷骰子）。
- 锁定：W335-16（64KB+30B 大帧全量送达＋标记驻留 <300ms）。**先红实证**：禁父侧标记写 → 驻留 2998ms 红；恢复 → 78.5ms 绿。

### 3.3 fixture 保真度盲区（同包修复）
- 旧 fixture helper 角色「ack 后驻留 echo」——从未覆盖「helper 退出、worker 经继承 stdio 应答」生产拓扑，导致 §3.2 缺陷在 darwin 全绿下漏网。
- 修复：fixture 双角色化（helper spawn worker 子进程 inherit stdio＋ack pid＝worker 子 pid＋交付门镜像契约；worker 继承 stdio 应答）。**W335-1~15 全量重跑无连带回归**（17/17）。事件序断言纠偏（非放宽）：message/exit 并发无序是生产真实语义，锁定 shim 实际保证的不变量（三事件恰各一次、exit 先于 close、message 先于 close）；W335-1/6/14 对齐 ack pid＝worker 子进程 PID 语义。
- 教训入册：**测试工装必须忠实生产拓扑的进程生命周期**；「工装驻留而产品退出」的偏差会系统性掩盖退出竞态。

### 3.4 helper JsonParser 非 ASCII 截断（L429，60084c8→cherry-pick 8ffd997，产物 83f80e64）
- helper.cpp JsonParser L429 `if ((unsigned char)c < 0x20)` 把 wchar_t 截断低 8 位——低字节 <0x20 的合法非 ASCII（包 U+5305→0x05 等）误判「control character in string」→含中文注释的逃逸码 config 被拒 stage=config win32Error=87。utf8StrictToWide 本就支持 UTF-8＝helper 读不了自己声称支持的编码。定罪链/双重印证见 §6.3。
- 修复＝`if (c < 0x20)` 判完整 wchar_t（win32 wchar_t＝unsigned short；仍拒 0x00-0x1F，**语义不变非放宽**）。锁定格＝WS-W2 本体（真逃逸码含中文）；先红基线＝CI 轮 50384670105 起 WS-W2 ✖ 逐字在案。

## 4. 环境与仓库事件

- **org 迁移**：仓库由 windflash 迁移至 **AMindFlow**（org 更名无 301 重定向，codeload 硬 404）。runner 仓库地址随迁更正（c7566c5，真机 setup 格 DL-REPO-EXIT22 根因）；全仓 grep windflash 清零。
- CI Node 24.22.3 zip sha256 钉死 e612af99…f7d9f；真机 LAN 中转后哈希对上。
- 仓库不提交 package-lock.json（与 linux-sandbox.yml 同口径）：`npm ci` 无锁 usage error 属预期 → workflow/runner 走 `npm ci` 失败 fallback `npm install --no-audit --no-fund`。

## 5. CI 迭代史（workflow wp-d-windows-335.yml，job windows-x64-main＝Server 2025 Datacenter）

| 轮 | run | 结果 | 根因/事件 |
|---|---|---|---|
| 1–2 | — | D8003 | msvc 环境（vcvars 调用面） |
| 3 | — | 编译错 | 源码语法（修复后 4 轮编译链接全过） |
| 4 | 50340507100 | 🟢 编译链接 | 首次定版产物 e376910 回提 |
| 5 | 50340908446 | 哈希闭环绿，3 格红 | U+2028 分帧缺陷（§3.1） |
| 6 | 50344030248 | 1 格红＝LCG 格 | 大帧截断（§3.2）→ 交付门 |
| 7 | 50355988549（dispatch）／50355992735（PR） | 红/取消 | **并发组互斥缺陷**：group 按 head_ref/ref_name 两事件算同名 → dispatch 被 PR 轮顶掉（cancelled）；PR 轮被首次定版 gate throw＋连锁遮蔽（聚合包未生效于该 tip）。修复＝并发组 dispatch 后缀隔离（wpd3 补丁中） |
| 7b | **50359801599** | job 红（Aggregate 正确 throw） | **bootstrap 模式验证全过**：产物摘除→warning＋`BOOTSTRAP-BUILT-SHA256=39a9ebd8…bd74`＋artifact 上传＋gate 跳＋矩阵首次真跑。聚合闸实录：continue-on-error 使步骤 conclusion 假显 success，Aggregate 读 outcome 真值揭红——**红面一＝W335-2/3/7（send message，5078/5090/8020ms 贴线超测试台 5s waitFor）；红面二＝全量套件 53/2053 存量钉格红（#209/#248/#262/#135/#205/#127/#192 家族，win32 存量欠账≠本包）**。**WH-W2 修复 CI 绿；exit256 锁定格 CI 绿；WH-W4 CI 绿；WS 矩阵全绿（LCG 交付门 CI 复验✓）**——⚠️ 前三句后被 50365584993 证实为 **SKIP 误判**（WH-W1~W5 全跳），WS 矩阵全绿为真跑（§6.2） |
| 8 | **50365584993**（诊断轮，tip 4d289e7） | job 红（预期：W335 未修仅打点） | **full-suite 摘闸生效**（GATED/INV 标签表，full-suite failure 不计 throw）；**SKIP 误判二次反转实锤**：`tests 22/pass 14/fail 3/skipped 5`＝WH-W1~W5 全 SKIP（产物未回提，设计内），上轮「WH 格 CI 绿」作废（§6.2）；**W335 打点定案**：CI 链路实测 ≤105ms（spawn+3/ack+56~82/send+57），冷启动慢假设证伪，message 断流锁定 fake-worker 段（第三诊断轮 worker 打点中） |
| 9 | **50375828752**（轮4·暖机验证，tip eb3348e） | job 红（预期） | **暖机 8×node --version 无效**：W335-2/3/7 仍全红、断流签名同前（timing ≤105ms 照旧）——node.exe 映像缓存不治 worker 运行期迟滞；裁决转 c 窄域 retry（wpd2 实现中）；同窗 WH-W4 终裁假红定罪（§6.1⑥，测试台异步化 wpd1 实现中） |
| 10 | **50378011217**（轮5）＋**50381902465**（轮6·撤打点 A/B）＋真机 run4/run5 | job 红（预期） | 轮5：retry 按设计工作（attempts=3＋逐次摘要）但 W335 三格 3×3 全红＝逐进程随机假说证伪；真机 run4＝p20f2：**WH-W4 转绿**＋W2 新红（L983 undefined!==1＝e256 调用点漏 await）＋W335-7 真机首红（三 attempts 同签名 first-line+96→echo 8s 静默）。轮6（撤打点版）：CI 三格仍全红＝relay 背压假说证伪；**full-suite 步同帧 W335-2/7 也红（spec 逐行核对）**＝「专用步环境差异」翼塌＋「full-suite 暖机绿」历史判读不牢。**真机 run5（4774b6c，log …203058Z）＝p21f1s0：WH-W1~W5 全绿（await 修复生效＋WH-W4 稳定）＝WH 矩阵真机首次全绿**；仅 W335-7 孤红（无打点仍红＝打点对真机也无罪）。剩余变量＝retry 包装×异步化节奏二选一（wpd2 终极定位）；打点全包已摘兑现 |
| 11 | **50384670105**（verify 轮 2·SHA256SUMS 列序修正 a3c105f 后）＋真机 repro/keepalive 三连＋真机 tests-sandbox 首正式轮 | job 红（预期，W335-3/7） | **Verify sha 步首次 success**（built＝committed＝39a9ebd8 逐字；轮 50383339094 因 SHA256SUMS 列序反吃红已修）；**WH-W1~W5 CI 首次真跑全绿**（专用步 22tests/20pass/2fail，fail 仅 W335-3/7）＝WH 矩阵双环境收口。真机 repro 定罪三连＝§6.2 终裁链（chunked RED→forensics 无声硬杀→keepalive GREEN）。**真机 tests-sandbox 首正式轮＝p3f2s0：WS-W2 stage=config win32Error=87＋WS-W5 探针 true（OSB-004 默认拒绝表面红）——CI 全绿/真机两红＝新环境面红面，wpd1 定罪中（§6.3）** |
| 12 | **50391376417**（轮7·detached 修复 850fa0e/d024474 后）＋真机 run7＋**50397614954**（bootstrap·L429 修复 8ffd997 后） | 轮7 job 红（预期，仅 WS-W2/W5） | **W335-1~16 全绿（detached 修复 CI GHA Job 生效）＋WH-W1~W5 全绿＋W335-D 六格全绿＝W335/WH 矩阵双环境彻底收口**；真机 run7 tests-helper **22/22**（log …212421Z，截图 tests-helper-run7-22of22.png 已档）＝同收口。闸面仅剩 WS-W2/W5＝§6.3 定罪（其中 WS-W2 修复 8ffd997 已 cherry-pick）。bootstrap 轮：新 helper 重建 hash **83f80e64**（旧 39a9ebd8），但 sha 步 else 分支不分 bootstrap 直接 throw→artifact 未上传（workflow 与注释语义缺口，wpd3-ci 修复中）；full-suite 步 ✖ 行＝UI 存量红面（#127/#135/#185/#209 等，§7 口径，continue-on-error 非闸） |
| 13 | **50397614954/50399233112**（bootstrap 两轮）＋**50400455299**（轮8·verify 新产物）＋真机 tests-dispatch/WS-W5 单跑/终验两格 | 轮8 job 红（预期，仅 WS-W2 新形态） | **workflow bootstrap「产物存在但哈希不等」分支修复 a22219e（wpd3-ci）→ bootstrap2 全链路如设计（sha warn＋artifact 上传＋矩阵全跑）**；双 bootstrap 轮重建哈希逐字一致＝/Brepro 确定性成立→人工核验回提 **3620ed0**（sha256 83f80e64，228352B PE64）→轮8 sha 🟢。**WS-W5 CI/真机双转绿**（e122d9a cherry-pick ab6ddb5；真机单跑 pass＝顺序依赖已除）；**WS-W2 转形态**：87 速败消失→`escape probe id:1 timeout` 25s＝config 已过（L429 修复生效）但 **AC worker 首条 stdio 往返无应答＝裁决① libuv AC stdio 残余首个真实落点格**（WH/probe 从未覆盖 AC×stdio 往返组合），wpd1 诊断中（§6.4）。真机终验补三格：**tests-dispatch p23f0s2**、**acl-deny-protected REJECTED**（Windows\Temp 显式授 87 拒＝OSB-004 保护面实锤）、**probe-sandbox p9f0s0**（OSB-004 默认拒绝 9 格）；截图四张已档。（后记：WS-W2 经 §6.4 定罪链以 Z 形态 e3c60a5 真机绿收口 p5f0s0，轮9 起闸面全绿待 CI 确认） |

## 6. Win11 真机验收（进行中）

环境：Windows 10 Pro 26H2 **build 26300.10251**（Insider 族预览内核，≠CI 26100），标准用户 `individual\devbee`（admin=False），无 git。人工铺路（LAN 中转＋哈希核验）替代受限网络路径。证据目录：`docs/project/evidence/wp-d-win11/`。

| 格 | 结果（RES 逐字） | 证据 |
|---|---|---|
| env | `PASS det=win=Windows_10_Pro;build=26300.10251;node=MISSING;net=OK(200);admin=0;ver=26H2;user=individual\devbee`（×2 稳定） | env 截图 ×2 |
| setup | 三连败逐字：`FAIL det=DL-NODE-EXIT1`（nodejs.org 直连卡死人工终止）→ `FAIL det=DL-REPO-EXIT22`（windflash 404＝org 迁移，修 c7566c5）→ `FAIL det=DL-REPO-EXIT23`（AMindFlow codeload ~116KB/s、~2.9MB 处 recv 断，重试含 --retry-all-errors 无效）。**环境网络限制，非产品缺陷**；人工铺路等效完成：node v24.22.3 zip 哈希对上钉死值、repo zip 哈希对上 codeload 同源、`npm ci→install` fallback 链 DEPS_EXIT=0（38 包） | setup-inprogress.png、setup-run3.png |
| tests-helper（58a810f 旧 tip） | **`st=FAIL det=p19f2s0`**：WH-W2/WH-W4 两红，**两轮复跑稳定**；19 绿含 WH-W1（AppContainer 内 node 可执行→ACL 假设排除）。归因见 §6.1（含「CI 绿」误判反转） | tests-helper-run1.png、tests-helper-run2.png |
| **tests-helper（39a9ebd8 新源交叉轮）** | **`exit1=1 tests=21 pass=20 fail=1 skipped=0`＝`det=p20f1s0:WH-W4_(`**——WH-W2 修复真机绿、exit256 格绿、**W335-2/3/7 真机全绿**（CI 红撤销回归嫌疑＝CI 环境特定）。**与 CI 红面完全镜像**：W335 三格 CI 红/真机绿，WH-W4 CI 绿/真机红——两组正交环境差异，26300 预览内核实锤（§6.2） | tests-helper-run3-newsrc.png |
| acl-grant-user | `st=PASS det=grant-ok;aclUnverified;cleaned`（icacls (OI)(CI)(RX) 授予+回收幂等，测试目录域） | acl-grant-user.png |
| tests-sandbox / tests-dispatch / tests-full / acl-deny-protected / probe-sandbox | 待新 tip（交付门版）落真机后逐格正式跑 | — |

### 6.1 WH-W2/WH-W4 真机红 ——「CI 绿」误判反转（重要教训）
**原判「同字节 exe CI 绿、真机红＝OS 行为分歧」是错的。** 实地核查 run 50340908446/50344030248 jobs API：`Test windows-helper-335` 步 conclusion=**skipped**——workflow 测试步串行无 continue-on-error，`Test pac-sandbox portable subset`（LCG 格）先红 → GHA 默认 if:success() 连锁跳过其后全部矩阵步。**WH/WS 矩阵从未在 CI 真跑过**；六轮「1 格红」的记录遮蔽了「其后矩阵全 skipped」的事实。
- 教训入册：**CI 报告要看步骤 conclusion 全表，failure 步之后的 skipped 不是绿**；已修（97a93dd：五测试步 continue-on-error＋Aggregate 聚合闸，job 红＝任一矩阵红）。
- **WH-W2＝确定性产品缺陷**（与 OS 无关）：`mapWorkerExitCode` 低字节保留（`code & 0xFF`）非 0/1 映射 → worker exit 3 → helper exit 3≠1；顺带消除 exit 256→0 假阳性（D5 探针判据）。修复 0c69be5（0/1 映射，ack 真值透传不动）＝真机先红锁定，CI bootstrap 轮首次真跑给出 CI 侧红→绿复验。
- **WH-W4＝开放（鉴别实验已定案：机制清白，问题在真实 helper 链路）**：helper exit 后 worker 即死（Job 句柄疑未随 handle list 入 worker → KILL_ON_JOB_CLOSE 误杀）。真机 2×2 鉴别实验（Zero/Same-access × Plain/AppContainer，PowerShell P/Invoke）九版迭代 b→i：b 乱码（无 BOM）→c `err=50`（lpSize 4→8）→d/e marshaling 编译错→f 诊断层跑通→**g lpSize IntPtr 直传破局**（initOk=True 现形）→**h 破 attr id 案**：wpd1 硬编码 `HANDLE_LIST=0x20001` 系保留槽（err=50 真因），真值 **0x00020002**（三源核）；我给的 SC=0x40000 亦错（ADDITIVE 位族），真值 **0x00020009**（enum 9｜INPUT，[winsdk winbasep.h](https://github.com/tpn/winsdk-10/blob/master/Include/10.0.10240.0/um/minwin/winbasep.h)＋pinvoke.dev 同证）→**i 版四格全 ALIVE**（childPid 12408/10124/12912/10692，AC 格 updSc_ok=True＋updHl_ok=True）。**判读＝H1（零访问句柄被剥）∧H2（AC 剥句柄）双双否定**——job 句柄经 HANDLE_LIST 入 worker 的机制在 26300/std user/AC 下工作正常，**repro 未复现 WH-W4**；预授权（jobDup 改 JOB_OBJECT_QUERY）未触发不落刀。教训入册：**ABI 常量一律查 SDK 头镜像多源交叉，不查文档回忆**（本轮 wpd1 0x20001、lead 0x40000 各纠一错）。**后续推进（b→k2 实验链闭环定案）**：① WH-W4 真机定向诊断（spec reporter 单跑）＝**红签名坐实**——helper exit 0＋ack 断言全过、test L782 worker 存活检查 actual:false（wh-w4-spec-diag.png＋真机留档 C:\wpd\wh-w4-diag.txt）＝C1 形态（KILL_ON_JOB_CLOSE 误触发）；② **j 版**（job 配置对齐 helper `ACTIVE_PROCESS|KILL_ON_JOB_CLOSE`＋`ActiveProcessLimit=1`）**ALIVE×3**＋AC-Same 格 CreateProcessW err=31 孤立抖动 ⇒ D1/D2 减分；③ **k 版**四格全 ERROR 于脚本自身 dup console 句柄（err=5，方向未死）；④ **k2 版**（CreatePipe SA_INHERIT 四句柄表＋STARTF_USESTDHANDLES，helper L1144/L1189 同款）＝**四格全 ALIVE**（childPid 9592/1656/13032/10168，AC 格 updSc/updHl 全 True，hLcbSize=32）⇒ D3/D4 否定。**定案：repro 机制全线清白**（零访问句柄/四句柄表/limit 配置/AC 全组合均存活正常），**WH-W4 红收敛 D6（真实 exe 语境）**——**⑤ D6 也已反转（w4probe 真机，w4probe-run1.png）**：helper debug 插桩版（scratch 分支 `debug/wp-d1-w4probe-335` e89f4b0，exit 前 JobObject 成员核验＋worker 状态探针，取证后整支作废不进 integration）＋standalone 自证脚本（worker 500ms 心跳）真机直跑＝`job accounting activeProcesses=1 totalProcesses=1`＋`worker at exit decision: ALIVE`＋helper exit（t=1175ms code=0）后心跳照跳（505/1001ms）＋`natural-exit t=1501ms` 自然到期——**真实 helper exe 在脚本拓扑下行为完全正确** ⇒ **WH-W4 红（测试台三连红 100%）＝测试台拓扑专属差异**，helper 进程与 job 继承机制双双无罪；差异定位进行中（spawnSync vs spawn／存活检查实现／检查时刻差／cleanup 时序四嫌疑，拓扑 diff＋.mjs 测试台同款复刻中）。**⑥ WH-W4 终裁＝测试台 spawnSync 拓扑测量假红（helper/job 继承/worker 存活全部无罪）**：POSIX 三环（孙持管道 spawnSync 1577ms vs 无孙 35ms vs mock 端到端复现红）＋真机 samespawn 三遍全红（exit=1，w4probe-samespawn-win.png：spawnSync 耗时 1590ms＝worker 死时、w4dbg 同帧 `ALIVE＋accounting 1/1`、存活检查 false）＝机制坐实——`spawnRealHelper` 用 spawnSync 同步读管道至 EOF，worker 继承的 dupOut/dupErr 写端把 EOF 拖到 worker 自然退出（≈node 启动＋1500ms），**返回时刻≠helper 退出时刻（~50ms），存活检查必查在死后**。修复＝测试台异步化（wpd1 实施中，先红证据＝真机 100% 红＋samespawn 三红）；教训入册：**spawnSync 与「子进程继承 stdio 再传给长寿孙」拓扑不可共存**。证据：job-inherit-2x2{,c,d,e,f,g,h2,i,j,k,k2}.png＋wh-w4-spec-diag.png＋w4probe-run1.png＋w4probe-samespawn-win.png。
- **红线纪律保持**：两格真机红＝真机验收未通过；修复后新 tip 逐字复跑；CI 结果不得代替真机格。

### 6.2 环境红面（39a9ebd8 同一二进制双环境交叉，2026-12-19；**含 SKIP 误判二次反转更正**）
诊断轮 50365584993 暴露：bootstrap 轮 helper 产物未回提 → CI `tests 22 / pass 14 / fail 3 / **skipped 5**`——**WH-W1~W5 全部 SKIP**（测试台显式注记「#335 win32 helper 产物缺失」，设计内行为）。故上表初版「WH-W2/exit256/WH-W4＝CI 🟢」**系把步骤 conclusion success 当格绿的误判**（同类教训第二次：第一次＝skipped-after-failure，第二次＝SKIP≠绿），已更正：

| 格 | CI 26100（bootstrap 轮） | 真机 26300/std user | 判定 |
|---|---|---|---|
| WH-W2（exit 映射）＋exit256 格 | 🟢 **verify 轮 50384670105 全绿**（产物回提后首跑；exit256 await 修复后） | 🟢 run5 全绿 | **双环境齐绿收口** |
| W335-2/3/7（send message，fixture 链路无 helper） | 🔴→**终裁＝环境级 Job 硬杀 fixture 之子**（定罪链见下行） | 🔴（run4/run5 W335-7 确定性红） | 覆盖归位修复中（方案 C 精确版） |
| WH-W4（Job 句柄存活） | 🟢 **verify 轮全绿** | 🟢 run4 起转绿 | **双环境齐绿收口**（异步化修复＋假红终裁 §6.1⑥） |
| WS 矩阵（含 LCG 交付门） | 🟢 全绿（真跑非 SKIP） | 待正式轮 | CI 侧交付门复验✓ |

**W335 三格终裁定罪链（三轮定案，2026-12-19）**：①逐进程随机迟滞假说——轮5 retry 3×3 全红证伪；②打点 relay 背压假说——轮6 撤打点仍红证伪（full-suite 步同帧 2/7 也红，「专用步环境差异」翼同塌）；③**终裁＝环境级 Job 硬杀**：真机 repro 一击 RED（first-half 抵达→second-half 永缺→stdout END 早于 timer）→ forensics 版实锤 worker **死于无声硬杀**（无 UNCAUGHT/rl-close/PROCESS-EXIT＝V8 零 handler＝OS 级 TerminateProcess，readline 假说证伪）→ fake-helper 审计无杀子逻辑（「fixture 杀子」假说证伪，方案 D 落空）→ **keepalive 因果实验一击 GREEN**（唯一变量＝fixture 续命，+160ms second-half 正常送达）——统一解：**真机 WindowsTerminal pseudoconsole Job／CI GHA Job 把 node 孙进程置入 KILL_ON_JOB_CLOSE 域，fixture（纯 node）退出即触发硬杀其 worker；真 helper 绿＝D2 Job 句柄传递护身（worker 持句柄 Job 不亡）——产品免疫、mock 无法用纯 JS 复制 D2**。darwin 无 Job 语义＝Mac 全绿；红密度＝应答跨度×机器速度（W335-7 分段 40ms 缝必跨＝确定性红；W335-2/3 单写竞态＝慢机红）。**修复＝覆盖归位（方案 C 精确版，非削减）**：W335-7 独有用例＝shim 解析器跨 chunk 重组（分段源改 fixture 自身分写，缝保留、覆盖零削弱）；跨进程存活由 WH-W4（真 helper＋真 Job 语义）承载——**跨进程存活覆盖不丢，解析器分帧覆盖不丢，mock 环境耦合消除**。
**推论更新**：WH-W1~W5 双环境全绿收口（verify 轮 50384670105 首跑 20 pass/2 fail，fail 仅剩 W335-3/7）；产物 sha 校验通过（built＝committed＝39a9ebd8，SHA256SUMS 列序修正 a3c105f 后）。

### 6.3 WS 真机红面 → 双双定罪为平台无关红（tests-sandbox p3f2s0，2026-12-19）
**事实修正（第三次「CI 绿」误判教训）**：WS-W2/W5 在 CI **从来就红**（verify2 轮 WS 行直捞 ✖64.5/80.7ms＋✖608ms；轮7 同签名再红）——此前「WS CI 全绿」是只核 helper-335 专用步计数的误读。**两红均＝平台无关确定性红（CI 26100 admin＋真机 26300 std user 同签名），纯代码问题，与环境/权限/竞态无关**。

**WS-W2（stage=config win32Error=87）——已修复 8ffd997（cpp 单行）**：
- 定罪链（wpd1 二轮诊断脚本×真机）：`ws-w2-faithful.mjs` 真 shim＋真逃逸码 3840B 一击复现，helper stderr 原文 `fail stage=config: config JSON parse error: control character in string`；A 组最小 config（纯 ASCII）过／B 组含中文注释逃逸码红。
- 根因（helper.cpp JsonParser L429）：`if ((unsigned char)c < 0x20)` 把 wchar_t 截断低 8 位——低字节 <0x20 的合法非 ASCII（包 U+5305→0x05、有 U+6709→0x09、（ U+FF08→0x08，逃逸码内 57 处）被误判控制字符。JSON.stringify 对非 ASCII 原样输出 UTF-8 合法，utf8StrictToWide 本就为 UTF-8 设计＝helper 读不了自己声称支持的编码。
- 修复＝`if (c < 0x20)` 判完整 wchar_t（win32 wchar_t＝unsigned short，恰为控制符区）——**语义不变非放宽**（仍拒 0x00-0x1F）。JS 序列化路无罪（encodeHelperConfig 往返实算裸控制字符 0）。回归锁定＝WS-W2 本体（真逃逸码 config）。**待新二进制回提后转绿**（L429 修复重建 hash 83f80e64）。

**WS-W5（空授予面探针 true）——机制 (i) 坐实，定罪收口中**：
- 残留假说**证伪**：icacls 实录 Temp 六级祖先全净（无 S-1-15-2-1/ALL APP PACKAGES）＋CI 全新环境同红。
- `ws-w5-probe-internals.mjs` 真机：③「未授」tmpNode 探针 **status=0/exitCode=0（AC 真执行）**；①a tmpNode 仅 SYSTEM/Admin/devbee 三条 (I)(F)——**无 AC token SID**；①c 包根带 `ALL APPLICATION PACKAGES:(I)(OI)(CI)(RX)`（WS-W1 前置格授予）；④正控 true＝判据码无罪（`status===0` 无归错路径，helper 无裸跑回退）。
- **主嫌疑（待 ①d 定罪）**：`copyFileSync(execPath)` 保留源 DACL，而 WS-W1 前置格已把 runtime 目录授 RX → 拷贝出生自带授面＝**测试文件内顺序污染**（WS-W5 的"未授予拷贝"其实从已授 runtime 复制）——若 ①d 证实（node 安装目录带 ALL APP PACKAGES RX），修法＝WS-W5 隔离面改从未授予源取 runtime（还原隔离语义＝修测试缺陷，**非放宽断言**）。

**①d 终裁（已收口 e122d9a→ab6ddb5，CI/真机双绿）**：DACL 继承论也被 ①d 证伪——node 安装目录确带 `ALL APPLICATION PACKAGES:(OI)(CI)(RX)`（D4 授面），但 tmpNode 实际 ACE 仅继承自 Temp 的三条 (I)(F) **无 AC 面**（copyFileSync 不保留源 DACL）。真根因更深一层：**AC 过滤 gate 运行时 open，不 gate CreateProcess 的 exe 映像加载**（映像映射以宿主用户令牌读；v24 snapshot/ICU 内嵌镜像随映射可读）——「未授予 runtime 拷贝」的 exe 永远可执行；而原构造 probe import 包根 worker＝已被 WS-W1/D4 授 RX→必 true；CI 全新环境同理（WS-W1 先跑授 runtime＋包根＝文件内顺序污染）。修复＝**隔离面自含**：node.exe＋worker 模块（唯一 import＝内建 node:vm）同置 tmpRt、probe import 指向 tmpRt 内——零授予→AC 运行时 open 被拒→false；同面授予→true。**断言一字未放宽，WS-W1 顺序依赖连根拔**。真机首验单跑 pass（无前置）；轮8 CI ✔ 1247ms。附带收获：v2 诊断脚本 profileName 非 ASCII 被 helper 拒＝D3 校验有效性顺带钉死。

### 6.4 WS-W2 第三形态：AC 内进程创建同步失败（throw 常态/hang 竞态/fork 恒挂）——修复＝宿主侧 Z 形态 e3c60a5（真机绿收口）
L429 修复后 WS-W2 从 87 速败变 `escape probe id:1 timeout`（CI 25043ms/真机 25723ms 同形）。定罪实验链（全部截图归档）：①stdio 最小实验三信号全通（证伪通用 AC×stdio 挂起）→②真机铺新 exe 复现同形红（证伪 CI 特有）→③梯度二分 v1：检查点止于 fork 查→④probe 隔离方案真机仍红，二分 v2 显示 **spawn(长 argv) 自身同步挂**→⑤spawn 梯度六档：**AC 内 plain spawn 常态＝同步 throw UV_UNKNOWN（秒败，catch 可接），G3 同参复跑同步挂＝挂/抛竞态**——**v1 的「spawn 查通过」实为 throw 路径**（判据 `NOT-ESTABLISHED:ERR` 本就允许）。libuv v1.52.1 源码 grounding：stdio:"ignore" 必过 3×CreateFileW(NUL)（AC 受限令牌特有路径）；throw＝open/CreateProcessW 快拒映射 UV_UNKNOWN；hang＝同步阻塞于同路径；fork/IPC 走具名管道另路恒挂。**统一真相：AC 内子进程创建必然失败（沙箱语义预期），失败形态在秒拒与同步挂死间竞态摇摆；catch 救得了 throw 救不了 hang，in-process timer 救不了同步块——worker 内无解。机制分家（NUL open vs CreateProcessW vs Job assignment）留作后续排查（需 ETW/频率统计），不阻塞修复。**
**修复裁决＝宿主侧有界化（Z 形态）＋OS 级实证**（探测子进程方案 69243a5 被其取代）：逃逸码每查即时上报结果；宿主 12s deadline——收齐则行为不变（快路径零改动）；不全则合成（未报 spawn 族＝`NOT-ESTABLISHED:HUNG`，判据断言一字不改）＋**CIM 子进程枚举实证「无目标镜像名子进程」**（conhost 等控制台伴生按镜像名过滤排除；枚举失败＝fail）。**「挂起＝未完成＝未建成」由宿主以 OS 级证据有界化，断言强度不降反升**；枚举路线 A（PowerShell CIM）经真机验证可行（正控见子）。锁定格＝WS-W2 自身（红 timeout 三截图在案→修复后绿）。
**收口实证（2026-12-19）**：Z 形态 e3c60a5 cherry-pick 后真机 WS-W2 单跑 **✔ 12753ms（合成路径设计形态：12s deadline→fork 合成 HUNG→CIM 枚举无 node.exe 子→判据全过）**，runner 全格 **tests-sandbox st=PASS det=p5f0s0**——WS-W1~W5 五格全绿。截图 ws-w2-z-fix-real-machine-GREEN.png。三轮修复谱系存档：69243a5（probe 隔离，被实证取代）→eaf0b91/e3c60a5（Z 终版）；先红后绿链＝87 速败→25s timeout（三形态截图）→绿。

## 7. 存量注记与残余观察

- **T13-5**（存量环境耦合反查）：win32 门控处理，非 #335 引入。
- **G1/G4 全量红（win32-only，非闸）**：真机 tests-full p2059f4s55 之两红＝`G1 静态源扫（ft-oracle-* URL 字面量）`＋`G4 全进程守卫（--import fetch-offline-guard 自派生）`——CI win32 与真机同红、darwin 基线绿＝win32 环境性存量红（ft-oracle 家族，§7 T13-5 同口径），非 #335 引入，continue-on-error 非闸；0.6.1 后另立单修。真机 full 无 UI 存量红面（CI 上 #127/#135 族在真机全绿＝CI 环境特有）。
- **m6**：（占位，终稿补）
- **m7（新）**：生产 worker stdio `on("end")→exit(0)` 存在与 fixture 同型「EOF 打断在途应答」潜在竞态——小响应因同步内核写安全（win32 实证绿）；**响应超管道缓冲（PAC 巨返回值）有丢失风险**。#335 范围外，另立评估。
- libuv 1.52.1 `spawn(stdio:'pipe')` AppContainer 挂起＝已知残余（维护者裁决①，绕道＝helper 直通 stdio 形态）。
- ACL 宿主侧一次性授予口径（裁决②）：runtime＋插件包根＋祖先 RX，不授卷根/用户目录，卸载回收；无权→OSB-004 默认拒绝。
- AC 自有存储可写＝接受例外（裁决③）；不加 Windows RSS 源（裁决④）。

## 8. 红线清单（全程保持）

零 capability；helper 不驻留（交付门有界 ≤3s 为裁决精化）；child.pid＝worker 本体；无 LoopbackExempt；探测失败默认拒绝；不为过验收放宽；macOS/Linux 行为零变化（darwin 全量套件 2118/0 红复验 ×2）；未验格不得算通过；Win CI/mac 结果不得代替 Win11 真机格；发版必人工目视放行。

## 9. 发版边界

本记录覆盖至「合入 main 的备料」。**npm publish／GitHub Release／索引外发＝维护者人工目视放行后另行执行**（0.6.1 备料 PR 另列）。
