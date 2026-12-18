# WP-D4 Win11 真机验收 runner（Refs #335）

> 契约：[docs/project/WP-D-335-PLAN.md](../../../docs/project/WP-D-335-PLAN.md) §3（D7 清单）与 §0 红线；
> 口径：[docs/project/WP-D-DECISIONS-AND-EXPECTATIONS.md](../../../docs/project/WP-D-DECISIONS-AND-EXPECTATIONS.md)；
> 上游事实：[docs/project/SPIKE-20261218-WP-D0-WINDOWS.md](../../../docs/project/SPIKE-20261218-WP-D0-WINDOWS.md)。
>
> **红线：不得以 GitHub Server（windows-latest CI）或 macOS/Linux 本机结果代替 Win11 真机格。**
> 本目录所有格只在 Win11 真机 RDP 会话里执行才算数；缺格、SKIP 格在交付记录里如实留白，不得算通过。

## 0. 为什么是截屏回读

RDP 剪贴板 win→mac 方向实测**不回传**（mac→win 方向可用与否与本流程无关）。因此结果通道是：

1. 每个 cell 在 PowerShell 里输出**一行紧凑机器可读行**：
   `RES cell=<id> st=PASS|FAIL|SKIP det=<无空格紧凑串，≤140 字符>`
2. 一次运行（一个或多个 cell）的**最后一行恒为**汇总哨兵：
   `RES cell=SUMMARY st=DONE det=pass=N,fail=N,skip=N`
3. macOS 侧 cua-driver 对 RDP 终端窗口**截屏**，人工/视觉回读上述行。
4. 完整输出落在 Win 机 `C:\wpd\logs\<cell>-<utc>.log`，供取证（回传前先过 `sanitize.ps1`）。

`RES cell=SUMMARY` 行同时充当「命令已跑完」的哨兵：截屏回读时以它为结束标志，避免误把中途画面当终态。

## 1. 文件

| 文件 | 用途 |
| --- | --- |
| `run-cell.ps1` | cell 分发器（PowerShell 5.1，纯 ASCII；Win11 自带 Windows PowerShell 直接可跑） |
| `sanitize.ps1` | 日志脱敏过滤器（取证回传前在 Win 机上先跑） |
| `README.md` | 本 runbook |

把本目录三个文件复制到 Win11 机任意目录（建议 `C:\wpd\runner\`）。脚本自身无仓库依赖；仓库由 `setup` cell 克隆。

## 2. 前置条件

- Win11 真机（x64），RDP 可达；会话内是 **Windows PowerShell 5.1**（`powershell.exe`，不是 pwsh）。
- 出网：`nodejs.org`（下载 Node 便携版）、`github.com`/`codeload.github.com`（克隆仓库）、`registry.npmjs.org`（npm 依赖）。
- 仓库现行 owner org 为 `AMindFlow`（`https://github.com/AMindFlow/dsh-fleetseek.git`）；旧 org 地址已迁移，其 codeload zip 直接 404（无 301）——runner 常量已同步更正（真机 `setup` 曾报 `DL-REPO-EXIT22` 的根因）。
- **非管理员格（`acl-deny-protected`）必须以标准用户/非管理员身份登录 RDP 会话**；管理员身份跑该格只会得到 `SKIP det=SKIPPED-ADMIN`（如实留白，不得当 PASS）。
- 机器上有无 `git` 都可以：有 git 走 clone/fetch；无 git 时 `setup` 自动回退 codeload zip 下载（D7 允许「clone 或包下载」）。

## 3. 每格的执行命令

统一形态（在 RDP 会话的 PowerShell 窗口里粘贴执行）：

```
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell <id>
```

参数（均可选，默认值即 D7 约定）：`-RepoDir C:\wpd\dsh-fleetseek`、`-NodeDir C:\wpd\node`、`-Branch main`、`-LogDir C:\wpd\logs`。
`-Cell` 也接受逗号列表一次跑多格（如 `-Cell "env,setup"`），每格各出一行 RES，最后仍是一行 SUMMARY；日志每格一个文件。

| cell | 做什么 | PASS 判据（静态契约） |
| --- | --- | --- |
| `env` | 注册表 ProductName/DisplayVersion/CurrentBuild/UBR、`whoami`、WindowsIdentity 管理员判定、`node --version`（NodeDir 优先，PATH 兜底）、npm registry 可达性（IWR HEAD→GET→ICMP 三级） | 注册表读取成功即 PASS；node 缺失/网络失败只进 det，不单独判 FAIL |
| `setup` | 确保 Node 24.22.3 便携版在 NodeDir（缺或版本不符→curl.exe 下载官方 zip→sha256 校验→tar.exe/Expand-Archive 解压），PATH 前置；克隆/更新仓库到 RepoDir（git fetch+checkout+reset --hard，或 codeload zip）；`npm ci`（失败回退 `npm install --no-audit --no-fund`） | 三步全部落地 |
| `tests-helper` | `node --test --test-timeout=60000 test\windows-helper-335.test.js` | TAP 汇总 fail=0 且 pass>0 且退出码 0 |
| `tests-sandbox` | 同上，`test\windows-pac-sandbox-335.test.js` | 同上 |
| `tests-dispatch` | 同上，`test\pac-platform-dispatch-333.test.js` | 同上 |
| `tests-full` | 全量 `test\*.test.js` 一次跑 | 同上 |
| `acl-grant-user` | `%LOCALAPPDATA%` 建临时目录→`icacls /grant *S-1-15-2-1:(OI)(CI)(RX)`→Get-Acl 复核显式 ACE→收尾 `/remove:g`＋删目录 | icacls 退出码 0（Get-Acl 复核结果进 det：aclVerified/aclUnverified；ACE 身份先 `Translate(SecurityIdentifier)` 再比 SID 值——字面 SID 与解析名/本地化名都认；Translate 失败回退字符串比对并在 det 追加 `+aclNameUnresolved`） |
| `acl-deny-protected` | 非管理员时对 `C:\Windows\Temp` 执行同一授予，**应被拒**；管理员直接 SKIP | det=REJECTED（按授予前后显式 ACE 计数判定：同上 Translate(SID) 比对，与 icacls 输出文案的语言无关；回退字符串命中时 det 追加 `;aclNameUnresolved`）；意外成功→FAIL 并 `/remove:g` 回收 |
| `probe-sandbox` | 两文件并扫：`node --test --test-name-pattern="OSB-004\|默认拒绝" test\pac-isolation-gate.test.js test\pac-sandbox.test.js`（gate 为主——OSB-004 用例全在其中，sandbox 兜底；一次调用、两文件各起独立进程，单文件损坏不掩盖另一文件的匹配；只传存在的文件；模式中的 CJK 在脚本里用码点构造，文件保持纯 ASCII） | 任一文件有匹配即跑：真实测试行 fail=0 且 pass>0→PASS；两文件皆无任何匹配→SKIP det=NO-MATCH；有匹配但全部自跳过→SKIP det=p0f0sN:NO-PASS；有真实失败→FAIL；两文件都不存在→FAIL det=NO-TESTFILES |

测试类 cell 的 det 形态：`p<N>f<N>s<N>`（非 pattern 格解析 TAP 汇总行 `# pass/# fail/# skipped`；pattern 格按**真实测试行**计数——node 对「文件内无任何测试匹配 pattern」的情形会把文件自身报成一条 vacuous-pass 测试并污染汇总 pass，故以真实行为准：描述以 `.test.js` 结尾的行是文件包装、不计入）。FAIL 时追加失败测试名（空白转 `_`，每名截 30 字符，`|` 分隔，总 det ≤140）。

## 4. cua 操控序（macOS 侧）

对 RDP 里的 Windows App 会话（`gigabit:13389`）：

1. **前台聚焦**：`bring_to_front`/activate RDP 窗口，确保终端可见且键盘焦点在 PowerShell 提示符。
2. **贴命令**：把第 3 节的整行命令经剪贴板（mac→win 方向可用）或逐键输入贴入并回车。
3. **等待**：以 `RES cell=SUMMARY` 行出现为完成标志。时长预期：`env`/`acl-*` 秒级；`setup` 含下载与 npm ci，分钟级（静默期属正常，日志文件在增长）；测试格视套件规模分钟级。
4. **截屏回读**：`get_window_state`/截屏 RDP 窗口，确认能看到完整 RES 行（终端滚动区太小时先 `zoom` 或调整窗口）；把 RES 行逐字记入交付记录。
5. **多格**：可以逐格执行（推荐，格间可检查环境），也可以一条命令逗号列表串跑；无论哪种，每格一行 RES ＋ 最后一行 SUMMARY 都是硬契约。
6. 任何一格截屏里 RES 行不可读/缺失 → 该格按「缺格」处理：截屏留证、日志留证，交付记录如实留白，**不得推测结果**。

## 5. 取证规则

- **截图存档**：每格至少一张含完整 RES 行的截屏，命名建议 `<cell>-<st>-<utc>.png`，归档到主仓 `docs/project/evidence/wp-d-win11/`（入库前脱敏目检）。
- **日志**：`C:\wpd\logs\<cell>-<utc>.log`（UTF-8，含 `[run]` 命令行、原始终端输出、RES 行）。日志含完整输出，可能夹带凭据形态字符串。
- **回传流程**：回传前在 Win 机上执行
  `powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\sanitize.ps1`
  （默认处理 `C:\wpd\logs\*.log`，输出到 `C:\wpd\logs-sanitized\*.sanitized.log`，原文件不动）。
  sanitize 是 **best-effort**：覆盖带认证 proxy URL、token 形态、常见前缀 token、长 hex/base64 串；不保证穷尽，入库前仍须人工目检。
- **红线**：凭据、带认证代理地址、未脱敏原始日志留在本机（仓库 AGENTS.md 规则）；证据只用脱敏样本。

## 6. 建议执行序（D7 清单映射）

```
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell env
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell setup
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell tests-helper
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell tests-sandbox
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell tests-dispatch
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell tests-full
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell acl-grant-user
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell acl-deny-protected
powershell -NoProfile -ExecutionPolicy Bypass -File C:\wpd\runner\run-cell.ps1 -Cell probe-sandbox
```

注意：`tests-helper`/`tests-sandbox` 对应的测试文件由 WP-D2 提供；若目标分支尚未合入，这两格按契约输出 `FAIL det=NO-TESTFILE`（缺格不算通过，不得跳过或改判）。D7 §3 的其余格（真实 DSH Windows 安装形态、逃逸五项真机复测、LPAC 等）不在本 runner 自动化范围，按 D7 清单人工执行并同样以 RES 行形态记录。

## 7. 兼容性说明

- 目标运行时：Windows PowerShell **5.1**（Win11 自带）。脚本不用 `??`、不用 `?:`、不用 `&&`/`||`；属性插值一律 `$()` 包裹；`Invoke-WebRequest` 一律 `-UseBasicParsing`。
- `run-cell.ps1` 与 `sanitize.ps1` 均为**纯 ASCII**：probe-sandbox 的 CJK 测试名模式用 `[char]` 码点构造（默 U+9ED8 认 U+8BA4 拒 U+62D2 绝 U+7EDD），避免文件编码/传输损坏导致模式失配。
- 控制台编码：脚本启动时设 `[Console]::OutputEncoding = UTF8`，使 node 的 UTF-8 输出（含中文测试名）在 5.1 控制台正确解码；日志以 UTF-8 写。
- Node 固定 24.22.3（spike 同版本），zip sha256 已按 spike 记录的官方 SHASUMS256 钉死校验。