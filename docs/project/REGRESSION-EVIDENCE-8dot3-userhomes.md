# 回归锁定实证：win32 8.3 短路径 userHomes 最小权限绕过（P0-1）

- 来源：`RELEASE-CHECK-carbon.md` §一 P0-1（25–32 轮真机证据）＋ §五 5.1 修复项 1。
- Issue: #<待补，P0-1 8.3 短路径绕过>（Issue 号由 lead 定后全局替换本文件与测试注释占位符）。
- 测试台：`test/windows-shortpath-userhomes.test.js`（新增）＋ `test/windows-helper-335.test.js`（W335-10c 假 mock 盲区修正格）。
- 先红后绿纪律：#176「回归锁定测试」。本文件留档红态完整 TAP 片段与修复后绿态，供「哪条缺陷由哪个测试格锁定」反查。

## 一、缺陷因果链（修复前）

1. `src/windows-sandbox.js` 的 `buildWindowsPacSandboxProfile` 缺省用 `node:fs` **JS 版** `realpathSync` 归一化路径。JS 版在 Windows 上仅逐段 `lstat`，**不展开 NTFS 8.3 短文件名**（唯 `realpathSync.native`＝`GetFinalPathNameByHandleW` 语义才把 `FSVIEW~1` 归一化为 `fsviewer2`）。真机实证：`25-fsv-full.out:27` `execRealpath=C:\Users\FSVIEW~1\...` 短名原样保留，而 `userHomes=["C:\\Users\\fsviewer2"]`。
2. `collectWinAncestorDirs` 的 userHomes 排除用 `isWinPathWithin` 纯字符串比较——短/长异形下**双向失效** → 用户主目录（短形态）及其 `AppData/Local/Temp` 中间目录误入 `traverse` 授予集。
3. 真机 icacls 随之把 home 写成 `(A;;0x1200a9;;;AC)`（ALL APPLICATION PACKAGES RX）→ AC 沙箱 worker 可 `readdirSync(os.homedir())` ＝ WS-W2 `homeList=LISTED` 六连败根因。
4. 触发条件＝用户名 >8 字符产生 8.3 短名（devbee 的 `maste` 无短名故从未触发；`fsviewer2`→`FSVIEW~1` 必现）。

## 二、修复契约

- win32 缺省归一化改用 `realpathSync.native`，覆盖 `execPath`、`workerPath`、`userHomeDir` 三处入参；`deps.realpathFn` 注入面保留。
- 防御纵深（fail-closed，OSB-004 口径）：归一化产物仍检出 8.3 短名残段（`~<数字>` 尾段）——授予输入侧（execRealpath/workerRealpath）或 home 候选全集——即返回 `null`，绝不带未归一化路径进授予面。
- `collectWinAncestorDirs`/`isWinPathWithin` 语义不动，注释钉桩「输入必须已过 native 归一化」。

## 三、矩阵覆盖表（#176 全矩阵口径）

| 格 | 场景 | realpathFn 语义 | 断言 | 修复前 | 修复后 |
| :-- | :-- | :-- | :-- | :-- | :-- |
| W83-M1 | exec 短/home 长（真机 25 轮现场形） | native 忠实 mock | 授予面=inherit 长形态＋traverse=[]，无 home 别名 | 绿（锁契约） | 绿 |
| W83-M2 | exec 长/home 短 | native 忠实 mock | 同上 | 绿 | 绿 |
| W83-M3 | 双方短 | native 忠实 mock | 同上 | 绿 | 绿 |
| W83-M4 | 双方长（既有 maste 形态） | native 忠实 mock | 同上 | 绿 | 绿 |
| W83-N0 | home 外路径（正值对照，防真空绿） | native 忠实 mock | traverse 正常收集祖先且不含 home | 绿 | 绿 |
| W83-R1 | exec 短/home 长 | identity（旧 JS 语义） | **必须 null（fail-closed）** | **红** | 绿 |
| W83-R2 | exec 长/home 短 | identity（旧 JS 语义） | **必须 null（fail-closed）** | **红** | 绿 |
| W83-R3 | 双方短 | identity（旧 JS 语义） | null 或授予面无 home 别名（不变量） | 绿 | 绿 |
| W83-RW1 | 真机：生产缺省 native 零残留＋真实短名（cmd %~sA）＋真实 JS realpath 注入 | 真实实现 | 缺省零短名残留；短名注入旧语义必须 null | darwin/linux SKIP（win32 真机专属，wp-d-windows-335 跑格） | 同左 |
| W335-10c 加强 | exec 短/home 长 双态 | native 忠实 mock → traverse=[]；identity → **null** | 同左 | identity 格**红** | 绿 |

SKIP 说明：W83-RW1 在非 win32 平台无法触达真实 NTFS 8dot3/`GetFinalPathNameByHandleW`，按 #176 显式 SKIP 并注明由 win32 CI（wp-d-windows-335）跑格；winpc `fsviewer2` 真机 §A3 复验（`traverse=[]`＋home `hasAcAllow=false`＋WS-W2 转绿）为未验证项，待 lead 安排。

## 四、红态留档（修复前，node v26.13.0 darwin，`git stash` 前的 src＝main 16ed14b 原样）

命令：`node --test --test-reporter=tap --test-timeout=30000 test/windows-shortpath-userhomes.test.js test/windows-helper-335.test.js`

```
# tests 64
# pass 53
# fail 3
# cancelled 0
# skipped 8
```

三处红格的完整 TAP 片段（注意 `+` 侧＝修复前实际产出：`traverse` 长出 `C:\Users\FSVIEW~1`（主目录短形态本体）或 `C:\Users\fsviewer2`（主目录长形态本体）＋中间目录——正是真机 icacls 误授的授予面）：

```tap
not ok 21 - W335-10c (\#335, P0-1 8.3 加强): native 忠实展开矩阵＋非展开语义必须 fail-closed
  ---
  duration_ms: 2.464167
  type: 'test'
  location: '/Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-helper-335.test.js:832:1'
  failureType: 'testCodeFailure'
  error: |-
    注入非展开语义（旧 JS realpath 行为）必须 fail-closed，不得带短名异形进授予面
    + actual - expected
    
    + {
    +   execRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node\\node.exe',
    +   grantTargets: {
    +     inherit: [
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    +     ],
    +     traverse: [
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local',
    +       'C:\\Users\\FSVIEW~1\\AppData',
    +       'C:\\Users\\FSVIEW~1',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg'
    +     ]
    +   },
    +   helperExe: null,
    +   isElectronForm: false,
    +   packageRootRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek',
    +   profileName: 'fsk1798858293265rd2477fc0',
    +   workerArgv: [
    +     '--preserve-symlinks-main',
    +     '--preserve-symlinks',
    +     '--max-old-space-size=24',
    +     'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js'
    +   ],
    +   workerRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js'
    + }
    - null
    
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: ~
  actual:
    execRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node\\node.exe'
    workerRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js'
    packageRootRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    isElectronForm: false
    grantTargets:
      inherit:
        0: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node'
        1: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
      traverse:
        0: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062'
        1: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp'
        2: 'C:\\Users\\FSVIEW~1\\AppData\\Local'
        3: 'C:\\Users\\FSVIEW~1\\AppData'
        4: 'C:\\Users\\FSVIEW~1'
        5: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules'
        6: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg'
    workerArgv:
      0: '--preserve-symlinks-main'
      1: '--preserve-symlinks'
      2: '--max-old-space-size=24'
      3: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\w.js'
    profileName: 'fsk1798858293265rd2477fc0'
    helperExe: ~
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-helper-335.test.js:849:10)
    Test.runInAsyncScope (node:async_hooks:226:14)
    Test.run (node:internal/test_runner/test:1402:25)
    Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    Test.postRun (node:internal/test_runner/test:1542:19)
    Test.run (node:internal/test_runner/test:1467:12)
    async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
  ...
not ok 61 - W83-R1（先红格）：identity mock（旧 JS realpath 语义）＋exec 短/home 长——必须 fail-closed 返回 null
  ---
  duration_ms: 1.054375
  type: 'test'
  location: '/Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-shortpath-userhomes.test.js:133:1'
  failureType: 'testCodeFailure'
  error: |-
    注入非展开语义（旧 JS realpath 行为）时不得带着 FSVIEW~1 形态进授予面
    + actual - expected
    
    + {
    +   execRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64\\node.exe',
    +   grantTargets: {
    +     inherit: [
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    +     ],
    +     traverse: [
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local',
    +       'C:\\Users\\FSVIEW~1\\AppData',
    +       'C:\\Users\\FSVIEW~1',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules',
    +       'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg'
    +     ]
    +   },
    +   helperExe: null,
    +   isElectronForm: false,
    +   packageRootRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek',
    +   profileName: 'fsk1798858286062rf1aac64b',
    +   workerArgv: [
    +     '--preserve-symlinks-main',
    +     '--preserve-symlinks',
    +     '--max-old-space-size=24',
    +     'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    +   ],
    +   workerRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    + }
    - null
    
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: ~
  actual:
    execRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64\\node.exe'
    workerRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    packageRootRealpath: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    isElectronForm: false
    grantTargets:
      inherit:
        0: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64'
        1: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
      traverse:
        0: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062'
        1: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp'
        2: 'C:\\Users\\FSVIEW~1\\AppData\\Local'
        3: 'C:\\Users\\FSVIEW~1\\AppData'
        4: 'C:\\Users\\FSVIEW~1'
        5: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules'
        6: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg'
    workerArgv:
      0: '--preserve-symlinks-main'
      1: '--preserve-symlinks'
      2: '--max-old-space-size=24'
      3: 'C:\\Users\\FSVIEW~1\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    profileName: 'fsk1798858286062rf1aac64b'
    helperExe: ~
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-shortpath-userhomes.test.js:136:10)
    Test.runInAsyncScope (node:async_hooks:226:14)
    Test.run (node:internal/test_runner/test:1402:25)
    Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    Test.postRun (node:internal/test_runner/test:1542:19)
    Test.run (node:internal/test_runner/test:1467:12)
    async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
  ...
not ok 62 - W83-R2：identity mock＋exec 长/home 短——home 候选停留短形态，双向失效必须 fail-closed
  ---
  duration_ms: 0.431583
  type: 'test'
  location: '/Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-shortpath-userhomes.test.js:139:1'
  failureType: 'testCodeFailure'
  error: |-
    home 候选全部停留 8.3 短形态（展开不可证明）时必须 fail-closed
    + actual - expected
    
    + {
    +   execRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64\\node.exe',
    +   grantTargets: {
    +     inherit: [
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64',
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    +     ],
    +     traverse: [
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062',
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp',
    +       'C:\\Users\\fsviewer2\\AppData\\Local',
    +       'C:\\Users\\fsviewer2\\AppData',
    +       'C:\\Users\\fsviewer2',
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules',
    +       'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg'
    +     ]
    +   },
    +   helperExe: null,
    +   isElectronForm: false,
    +   packageRootRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek',
    +   profileName: 'fsk1798858286063rf2577b2d',
    +   workerArgv: [
    +     '--preserve-symlinks-main',
    +     '--preserve-symlinks',
    +     '--max-old-space-size=24',
    +     'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    +   ],
    +   workerRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    + }
    - null
    
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected: ~
  actual:
    execRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64\\node.exe'
    workerRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    packageRootRealpath: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
    isElectronForm: false
    grantTargets:
      inherit:
        0: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\node-v24.24.0-win-x64'
        1: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek'
      traverse:
        0: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062'
        1: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp'
        2: 'C:\\Users\\fsviewer2\\AppData\\Local'
        3: 'C:\\Users\\fsviewer2\\AppData'
        4: 'C:\\Users\\fsviewer2'
        5: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules'
        6: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg'
    workerArgv:
      0: '--preserve-symlinks-main'
      1: '--preserve-symlinks'
      2: '--max-old-space-size=24'
      3: 'C:\\Users\\fsviewer2\\AppData\\Local\\Temp\\fs062\\pkg\\node_modules\\dsh-fleetseek\\src\\pac-eval-worker.js'
    profileName: 'fsk1798858286063rf2577b2d'
    helperExe: ~
  operator: 'strictEqual'
  stack: |-
    TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/wt-p01-fix/test/windows-shortpath-userhomes.test.js:143:10)
    Test.runInAsyncScope (node:async_hooks:226:14)
    Test.run (node:internal/test_runner/test:1402:25)
    Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    Test.postRun (node:internal/test_runner/test:1542:19)
    Test.run (node:internal/test_runner/test:1467:12)
    async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
  ...
```

## 五、绿态（修复后，同命令同平台）

```
# tests 64
# pass 56
# fail 0
# cancelled 0
# skipped 8
```

新增格逐格状态：

```tap
ok 21 - W335-10c (\#335, P0-1 8.3 加强): native 忠实展开矩阵＋非展开语义必须 fail-closed
ok 56 - W83-M1：exec 短/home 长——native 展开后 home 排除生效，traverse=[]（真机 25 轮现场形）
ok 57 - W83-M2：exec 长/home 短——USERPROFILE 呈短路径（W335-10c 明文防御场景）时 home 展开参与排除
ok 58 - W83-M3：双方短——exec 与 USERPROFILE 同为短形态，展开后同落长路径
ok 59 - W83-M4：双方长——无短名参与（devbee/maste 从未触发的既有形态），行为不变
ok 60 - W83-N0（正值对照）：exec/worker 均在 home 外时 traverse 正常收集祖先，且不牵连 home
ok 61 - W83-R1（先红格）：identity mock（旧 JS realpath 语义）＋exec 短/home 长——必须 fail-closed 返回 null
ok 62 - W83-R2：identity mock＋exec 长/home 短——home 候选停留短形态，双向失效必须 fail-closed
ok 63 - W83-R3：identity mock＋双方短——至少保证「null 或授予面不含 home 别名」不变量
ok 64 - W83-RW1（真机格）：生产缺省 native 归一化零短名残留；真实短名＋JS realpath 注入必须 null # SKIP win32 真机专属，Server/真机 CI（wp-d-windows-335）跑格
```
