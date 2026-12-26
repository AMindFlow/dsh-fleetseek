> 归档说明：本文件为 #368 修复包先红后绿纪律的原始 TAP 证据归档（Refs #368；发布记录 §4 与 CHANGELOG 第 13 条引用）。生成于 2026-12-22，darwin / Node v26.13.0。运行环境与路径均为测试工装临时目录，无用户数据。
# /tmp/red-evidence-368.txt — dsh-fleetseek #368 先红证据（第一轮：测试先行于实现）
#
# 运行对象: 旧 src（HEAD 未动，git diff src/windows-sandbox.js 为空）× 新 test/windows-helper-335.test.js
# 命令: node --test --test-timeout=30000 test/windows-helper-335.test.js   (Node v26.13.0, darwin)
# 结果: tests 47 / pass 30 / fail 12 / cancelled 0 / skipped 5 —— 12 个失败格全部为 #368 新增/改造格：
#   W335-13(迁移改造) 13b/13d/13e/13f/13g(#335 格随 /save 读路迁移) 13p/13q/13r/13s/13t(#368 新格) 13o(改真锁)
# 红因分类：旧 src 读路 = icacls <dir> 单参 stdout 显示名/SID 子串启发式，完全不消费 /save 产物；
#   新测试锁 /save SDDL 读路（argv 三参、SDDL trustee 精确匹配、saveFile 回收、latin1 兜底、no-sddl/
#   sddl-malformed/save-missing fail-closed、13q RT-P2a 中文主体放行、13r RT-P2b 长前缀/stdout 注入零影响、
#   13o 端到端假 icacls /save fixture）。旧 src 均无法满足 → 恰 12 红，其余 30 格（helper/shim/回迁等）全绿。
# 13o 红形态说明：旧 src 单参读得到假脚本空 stdout → 旧裁决「合法无 ACE→grant」→ granted，
#   而新断言（fixture 含 AC → skipped）不满足——即旧读路根本看不见 /save SDDL，属预期红，非 fixture 缺陷。
# 附注：13o 的 encoding 回退红（defaultIcaclsRunner encoding:null→"utf8" 必现 U+FFFD）在实现绿后另行取证，追加于本文件尾部。

── [1] ✖ W335-13 (#335/#368): ACL 授予/回收——/save 读路三参 argv 锁、SDDL AC 幂等跳过、失败不抛、回收口径
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | {
   | failed: [],
   | granted: [
   | +     'C:\\rt-335',
   | 'C:\\anc-335'
   | ],
   | +   skipped: []
   | -   skipped: [
   | -     'C:\\rt-335'
   | -   ]

── [2] ✖ W335-13b (#335/#368): ACL 回收部分失败——仅移除回收成功的目标，失败目标下次仍可重试
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | [
   | +   'C:\\rt-335',
   | +   'C:\\anc-335',
   | 'C:\\rt-335b-2'
   | ]
   | actual: [ 'C:\\rt-335', 'C:\\anc-335', 'C:\\rt-335b-2' ],
   | expected: [ 'C:\\rt-335b-2' ],
   | }
   | test at test/windows-helper-335.test.js:1096:1

── [3] ✖ W335-13d (#335/#368): 已授 ACL 回收集按大小写与 extended 前缀去重，保留原始路径
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | [
   | +   'C:\\rt-335',
   | +   'C:\\anc-335',
   | +   'C:\\rt-335b-2',
   | 'C:\\rt-335-Cased'
   | ]
   | actual: [ 'C:\\rt-335', 'C:\\anc-335', 'C:\\rt-335b-2', 'C:\\rt-335-Cased' ],
   | expected: [ 'C:\\rt-335-Cased' ],
   | }
   | test at test/windows-helper-335.test.js:1122:1

── [4] ✖ W335-13e (#335/#368): /save 读取失败须 fail-closed——零 grant 零记账仅记 failed
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | + [
   | +   'C:\\rt-335e'
   | + ]
   | - []
   | actual: [ 'C:\\rt-335e' ],
   | expected: [],
   | }
   | test at test/windows-helper-335.test.js:1170:1

── [5] ✖ W335-13f (#335/#368): icacls 读结果为 null/undefined 亦须 fail-closed——双目录零 grant 零记账
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: #368：读现状恒为 /save 三参调用
   | + actual - expected
   | [
   | +   undefined,
   | +   undefined
   | -   '/save',
   | -   '/save'
   | ]
   | actual: [ undefined, undefined ],
   | expected: [ '/save', '/save' ],
   | }
   | test at test/windows-helper-335.test.js:1194:1

── [6] ✖ W335-13g (#335/#368): icacls 读进程被 signal 杀死（status=null）须 fail-closed 且 reason 带 signal
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | + [
   | +   'C:\\rt-335g'
   | + ]
   | - []
   | actual: [ 'C:\\rt-335g' ],
   | expected: [],
   | }
   | test at test/windows-helper-335.test.js:1225:1

── [7] ✖ W335-13p (#368 RT-P1): /save SDDL 幂等判据——AC 缩写与 S-1-15-2-1 字面双形态等价 skipped，零 grant 零残留
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: trustee 缩写/字面双形态 skipped 必须等价，其余照常 grant
   | + actual - expected
   | {
   | failed: [],
   | granted: [
   | -     'C:\\rt-p1-fresh'
   | -   ],
   | -   skipped: [
   | 'C:\\rt-p1-ac',
   | 'C:\\rt-p1-sid',
   | +     'C:\\rt-p1-fresh'
   | ],

── [8] ✖ W335-13q (#368 RT-P2a): SDDL 仅含中文主体目录（非包 trustee）必须正常授予——指纹 3 整体误拒退役
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: 他主体 SID（含真实中文用户映射）不得触发 fail-closed（旧指纹 3 已退役）
   | + actual - expected
   | {
   | +   failed: [
   | +     {
   | +       path: 'C:\\proj\\node_modules\\dsh-fleetseek',
   | +       reason: 'read-unreadable: ace-names-localized (ACE 行含非 ASCII 本地化显示名且无可辨认 marker)'
   | +     }
   | -   failed: [],
   | -   granted: [
   | -     'C:\\proj\\node_modules\\dsh-fleetseek'
   | ],

── [9] ✖ W335-13r (#368 RT-P2b): 长前缀 SID 不误判 skipped；stdout/stderr 注入 SID 字样零影响——新读路零消费 stdout
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: 长前缀 SID trustee 不得误判 skipped；stdout/stderr 字样不得参与判定
   | + actual - expected
   | {
   | failed: [],
   | +   granted: [],
   | +   skipped: [
   | -   granted: [
   | 'C:\\rt-p2b'
   | ],
   | -   skipped: []
   | }
   | actual: { granted: [], skipped: [ 'C:\\rt-p2b' ], failed: [] },

── [10] ✖ W335-13s (#368): 空 DACL 授予；多 ACE 混合（先他主体后 AC）skipped——trustee 精确匹配不限位置
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
   | + actual - expected
   | {
   | failed: [],
   | +   granted: [
   | -   granted: [],
   | -   skipped: [
   | 'C:\\rt-mixed'
   | ],
   | +   skipped: []
   | }
   | actual: { granted: [ 'C:\\rt-mixed' ], skipped: [], failed: [] },

── [11] ✖ W335-13t (#368): 不可辨认矩阵——no-sddl / sddl-malformed / save-missing 全部 failed 零触碰；无 BOM latin1 兜底可解析
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
   | 0 !== 1
   | actual: 0,
   | expected: 1,
   | }
   | test at test/windows-helper-335.test.js:1388:1

── [12] ✖ W335-13o (#335/#368 改真锁): defaultIcaclsRunner 端到端——PATH 注入假 icacls /save SDDL（真实 spawnSync）＋GBK 无损诊断 encoding 真锁
   (失败断言摘录：)
   | AssertionError [ERR_ASSERTION]: AC fixture 必须端到端 skipped（got {"granted":["/var/folders/g5/s4nm5wsd3xx7wtz2mjc9d3n80000gn/T/fleetseek-335o-xor0Fc/target"],"skipped":[],"failed":[]}）
   | + actual - expected
   | {
   | failed: [],
   | +   granted: [
   | -   granted: [],
   | -   skipped: [
   | '/var/folders/g5/s4nm5wsd3xx7wtz2mjc9d3n80000gn/T/fleetseek-335o-xor0Fc/target'
   | ],
   | +   skipped: []
   | }
   | actual: { granted: [ '/var/folders/g5/s4nm5wsd3xx7wtz2mjc9d3n80000gn/T/fleetseek-335o-xor0Fc/target' ], skipped: [], failed: [] },

════════════════════════════════════════════════════════════════════════════
## 附：13o encoding 回退红取证（第二轮：实现绿之后）
#
# 目的：证明 W335-13o 的「GBK 无损诊断」断言是真锁——把 defaultIcaclsRunner 的
#       encoding:null 回退为 encoding:"utf8" 后，13o 必须变红（U+FFFD 必现）。
#
# 回退：src/windows-sandbox.js L234 `spawnSync("icacls", args, { encoding: null, windowsHide: true })`
#       → `{ encoding: "utf8", windowsHide: true }`（仅临时，取证后已逐字改回 null，git diff 为证）
# 命令：node --test --test-timeout=30000 --test-name-pattern "13o" test/windows-helper-335.test.js
# 结果：tests 1 / pass 0 / fail 1 —— 失败断言（真实输出）：
#   AssertionError [ERR_ASSERTION]: GBK 字节经真实 runner 无损读回：reason 不得含 U+FFFD
#   （encoding 回退 utf8 必现——#368 encoding 真锁）：
#   "exit=1 \ufffd\ufffd\ufffdѾ\ufffd\u00b2\u017d\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd 0 \ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd; \ufffd\ufffd\ufffd\ufffd 1 \ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd"
#   （CP936「已成功处理 0 个文件; 处理 1 个文件失败」经 utf8 有损解码 → 多处 U+FFFD）
# 回正：encoding 改回 null 后同命令 tests 1 / pass 1 / fail 0（编码取证绿）。
# 至此 #368 全链先红后绿成立：旧 src 红 12 格（上文）→ 实现后单文件 47/42/0/5 全绿；
# encoding 真锁经「回退必红、回正必绿」双向取证。

── r2 段：交叉复核整改轮（F-1）先红证据（2026-12-22 同日）──
# 先红证据 368-r2 —— W335-13u 两行真实 /save 形态 vs 旧解析器 (src @ fcd3501, 锚=\sD:)
# 命令: node --test --test-name-pattern=W335-13u test/windows-helper-335.test.js
✖ W335-13u (#368 F-1): 两行真实 /save 形态矩阵——路径行＋行首 D: SDDL 行可解析（双锚消歧/union/deny/空产物） (2.038875ms)
ℹ tests 1
ℹ suites 0
ℹ pass 0
ℹ fail 1
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 55.755584

✖ failing tests:

test at test/windows-helper-335.test.js:1397:1
✖ W335-13u (#368 F-1): 两行真实 /save 形态矩阵——路径行＋行首 D: SDDL 行可解析（双锚消歧/union/deny/空产物） (2.038875ms)
  AssertionError [ERR_ASSERTION]: 两行 SDDL 行含 AC 必须 skipped（行首锚命中）
  + actual - expected
  
    {
  +   failed: [
  +     {
  +       path: 'C:\\two-line',
  +       reason: 'read-unreadable: no-sddl (/save 产物无任何 SDDL 行)'
  +     }
  +   ],
  -   failed: [],
      granted: [],
  +   skipped: []
  -   skipped: [
  -     'C:\\two-line'
  -   ]
    }
  
      at TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-rc-review/test/windows-helper-335.test.js:1423:10)
      at Test.runInAsyncScope (node:async_hooks:226:14)
      at Test.run (node:internal/test_runner/test:1402:25)
      at Test.start (node:internal/test_runner/test:1262:17)
      at startSubtestAfterBootstrap (node:internal/test_runner/harness:387:17) {
    generatedMessage: false,
    code: 'ERR_ASSERTION',
    actual: { granted: [], skipped: [], failed: [ [Object] ] },

── r3 段：真机证伪双锚→SDDL 段语法锚 先红证据（2026-12-22 同日）──
#368 第三轮整改 先红证据（r3）
生成时间: 2026-12-22T15:53:48Z | 分支 fix/335-acl-sddl-read | 被测 src HEAD=9aa8972（双锚 (?:^|\s)D:）| 测试文件=W335-13u r3 矩阵（未改 src 前运行）

=== 1) node --test test/windows-helper-335.test.js（13u 首断即红短路：⑥）===
✖ W335-13u (#368 F-1/r3): /save 行形态矩阵——SDDL 段语法锚（主＝ACE 段级/辅＝空 DACL）消歧/union/deny/空产物 (2.40275ms)
﹣ WH-W1 (#335 win32): helper launch 模式——ack {ok:true,mode:launch,pid>0,sid} 且 helper exit 0 (0.087917ms) # #335 win32 专属，Server/真机 CI 跑格
﹣ WH-W2 (#335 win32): helper wait 模式——exitCode 透传与 0/1 映射；超时杀 worker (0.015625ms) # #335 win32 专属，Server/真机 CI 跑格
﹣ WH-W3 (#335 win32): helper 失败 ack——假 exe → {ok:false,stage,win32Error} 且 exit 1 (0.009583ms) # #335 win32 专属，Server/真机 CI 跑格
﹣ WH-W4 (#335 win32): Job 句柄随 worker——helper exit 后 worker 仍存活（继承句柄），worker 自然退出后句柄随进程销毁 (0.0085ms) # #335 win32 专属，Server/真机 CI 跑格
﹣ WH-W5 (#335 win32): launch profile 残留——worker 退出后 profile 保留（由后续启动的 stale 清理按 >1h 回收） (0.008375ms) # #335 win32 专属，Server/真机 CI 跑格
ℹ tests 48
ℹ suites 0
ℹ pass 42
ℹ fail 1
ℹ cancelled 0
ℹ skipped 5
ℹ todo 0

✖ failing tests:

test at test/windows-helper-335.test.js:1407:1
✖ W335-13u (#368 F-1/r3): /save 行形态矩阵——SDDL 段语法锚（主＝ACE 段级/辅＝空 DACL）消歧/union/deny/空产物 (2.40275ms)
  AssertionError [ERR_ASSERTION]: 拼接全形含 AC 必须 skipped（主锚不要求前置边界）
  + actual - expected
  
    {
  +   failed: [
  +     {
  +       path: 'C:\\concat-ac',
  +       reason: 'read-unreadable: no-sddl (/save 产物无任何 SDDL 行)'
  +     }
  +   ],
  -   failed: [],
      granted: [],
  +   skipped: []
  -   skipped: [
  -     'C:\\concat-ac'
  -   ]
    }
  
      at TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-rc-review/test/windows-helper-335.test.js:1490:10)
      at Test.runInAsyncScope (node:async_hooks:226:14)
      at Test.run (node:internal/test_runner/test:1402:25)
      at Test.processPendingSubtests (node:internal/test_runner/test:974:18)
      at Test.postRun (node:internal/test_runner/test:1542:19)
      at Test.run (node:internal/test_runner/test:1467:12)
      at async Test.processPendingSubtests (node:internal/test_runner/test:974:7) {
    generatedMessage: false,
    code: 'ERR_ASSERTION',
    actual: { granted: [], skipped: [], failed: [ [Object] ] },
    expected: { granted: [], skipped: [ 'C:\\concat-ac' ], failed: [] },
    operator: 'deepStrictEqual',
    diff: 'simple'
  }

=== 2) 逐子格直探针（每格独立断言，无短路）⑥⑦⑧⑨⑩⑪ ===
RED   | ⑥ concat O:BAG:SYD:P(A;OICI;GRGX;;;AC) expect skipped
        got: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
        exp: {"granted":[],"skipped":["C:\\concat-ac"],"failed":[]}
RED   | ⑦ concat BA expect granted
        got: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
        exp: {"granted":["C:\\concat-ba"],"skipped":[],"failed":[]}
GREEN | ⑧ D:\ path line + concat BA expect granted
        got: {"granted":["D:\\data"],"skipped":[],"failed":[]}
        exp: {"granted":["D:\\data"],"skipped":[],"failed":[]}
RED   | ⑨ concat deny expect explicit-deny
        got: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-deny","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
        exp: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-deny","reason":"/explicit-deny/"}]}
GREEN | ⑩ bare D:P line expect granted (辅锚案A)
        got: {"granted":["C:\\bare-dacl"],"skipped":[],"failed":[]}
        exp: {"granted":["C:\\bare-dacl"],"skipped":[],"failed":[]}
RED   | ⑪ 误锚 D:\x (a;b;c;d;e;AC) expect no-sddl
        got: {"granted":[],"skipped":["D:\\x"],"failed":[]}
        exp: {"granted":[],"skipped":[],"failed":[{"path":"D:\\x","reason":"/no-sddl/"}]}

=== 3) 结论 ===
双锚 src 红格：⑥⑦⑨＝拼接段形态整体 no-sddl（真机 WS-W7 同指纹）；⑪＝路径行误锚→误 skipped（q4b 必修-2 实证形态，old: skipped=[D:\x]）。
双锚 src 绿格：⑧＝路径行误锚恰好提供 sawSddl 后 union 判 granted（巧合绿，新锚下更强：路径行不成锚）；⑩＝^D: 行首锚恰绿（辅锚裁决案 A 语义两代锚一致）。
改段语法锚（主 /D:([A-Z]*)\(/g ＋ 辅 /D:[PAZ!^]*(?=\r?\n|$)/）后全部转绿，见绿灯段。

=== 4) 绿灯段（改段语法锚后）===
--- W335-13u 逐子格直探针（新 src）---
GREEN | ⑥ concat O:BAG:SYD:P(A;OICI;GRGX;;;AC) expect skipped
        got: {"granted":[],"skipped":["C:\\concat-ac"],"failed":[]}
        exp: {"granted":[],"skipped":["C:\\concat-ac"],"failed":[]}
GREEN | ⑦ concat BA expect granted
        got: {"granted":["C:\\concat-ba"],"skipped":[],"failed":[]}
        exp: {"granted":["C:\\concat-ba"],"skipped":[],"failed":[]}
GREEN | ⑧ D:\ path line + concat BA expect granted
        got: {"granted":["D:\\data"],"skipped":[],"failed":[]}
        exp: {"granted":["D:\\data"],"skipped":[],"failed":[]}
GREEN | ⑨ concat deny expect explicit-deny
        got: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-deny","reason":"read-unreadable: explicit-deny (存在显式拒绝 ALL APPLICATION PACKAGES 的 ACE，零触碰)"}]}
        exp: {"granted":[],"skipped":[],"failed":[{"path":"C:\\concat-deny","reason":"/explicit-deny/"}]}
GREEN | ⑩ bare D:P line expect granted (辅锚案A)
        got: {"granted":["C:\\bare-dacl"],"skipped":[],"failed":[]}
        exp: {"granted":["C:\\bare-dacl"],"skipped":[],"failed":[]}
GREEN | ⑪ 误锚 D:\x (a;b;c;d;e;AC) expect no-sddl
        got: {"granted":[],"skipped":[],"failed":[{"path":"D:\\x","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
        exp: {"granted":[],"skipped":[],"failed":[{"path":"D:\\x","reason":"/no-sddl/"}]}
--- 单文件 test/windows-helper-335.test.js ---
ℹ tests 48
ℹ pass 43
ℹ fail 0
ℹ skipped 5
--- 单文件 test/windows-pac-sandbox-335.test.js（darwin 全 skip，锁 WS-W7 skip+1）---
ℹ tests 8
ℹ pass 0
ℹ fail 0
ℹ skipped 8
--- 全量 npm test（darwin）---
ℹ tests 2160
ℹ suites 0
ℹ pass 2107
ℹ fail 0
ℹ cancelled 0
ℹ skipped 53

── r4 段：真机字节终证（无 BOM UTF-16LE）→解码修复 先红证据（2026-12-22/23 跨零点）──
# #368 r4 先红证据 —— src=6a0c2c7（无 BOM UTF-16LE 解码缺口＋辅锚 [PAZ!^] 盲区），test=工作树新增 ⑫–⑯ 子格
# date: 2026-12-22T16:12:59Z  node: v26.13.0  branch: fix/335-acl-sddl-read

TAP version 13
# Subtest: W335-1 (\#335): shim ack/pid getter——ack 前 null，ack 后为 worker 子进程 PID（对齐真实 helper：ack pid＝CreateProcessW 产物）
ok 1 - W335-1 (\#335): shim ack/pid getter——ack 前 null，ack 后为 worker 子进程 PID（对齐真实 helper：ack pid＝CreateProcessW 产物）
  ---
  duration_ms: 57.424709
  type: 'test'
  ...
# Subtest: W335-2 (\#335): send→message——stdin 行经 fixture echo 回 {id,outcome} 并 emit message
ok 2 - W335-2 (\#335): send→message——stdin 行经 fixture echo 回 {id,outcome} 并 emit message
  ---
  duration_ms: 75.07625
  type: 'test'
  ...
# Subtest: W335-3 (\#335): 事件序不变量——三事件恰各一次，exit/message 均先于 close，close 携带 code（交付门拓扑：message/exit 并发无序）
ok 3 - W335-3 (\#335): 事件序不变量——三事件恰各一次，exit/message 均先于 close，close 携带 code（交付门拓扑：message/exit 并发无序）
  ---
  duration_ms: 76.569834
  type: 'test'
  ...
# Subtest: W335-4 (\#335): 无 ack→error 终态——helper 立即退出时先 error 后 exit/close，pid 恒 null
ok 4 - W335-4 (\#335): 无 ack→error 终态——helper 立即退出时先 error 后 exit/close，pid 恒 null
  ---
  duration_ms: 45.010083
  type: 'test'
  ...
# Subtest: W335-5 (\#335): kill 先于 ack——待补杀记录＋立即杀 helper 子进程＋三条流关闭
ok 5 - W335-5 (\#335): kill 先于 ack——待补杀记录＋立即杀 helper 子进程＋三条流关闭
  ---
  duration_ms: 11.294458
  type: 'test'
  ...
# Subtest: W335-5b (\#335): kill 先于已缓冲的 ack——补杀忽略 stdin EOF 的 worker，helper 和全部流收敛
ok 6 - W335-5b (\#335): kill 先于已缓冲的 ack——补杀忽略 stdin EOF 的 worker，helper 和全部流收敛
  ---
  duration_ms: 56.3855
  type: 'test'
  ...
# Subtest: W335-5c (\#335): helper kill 后 exit，未获 ack 且 stderr 仍被 worker 持有时有界收敛
ok 7 - W335-5c (\#335): helper kill 后 exit，未获 ack 且 stderr 仍被 worker 持有时有界收敛
  ---
  duration_ms: 87.874958
  type: 'test'
  ...
# Subtest: W335-5c (\#335): helper exit 后 kill，未获 ack 且 stderr 仍被 worker 持有时有界收敛
ok 8 - W335-5c (\#335): helper exit 后 kill，未获 ack 且 stderr 仍被 worker 持有时有界收敛
  ---
  duration_ms: 99.956833
  type: 'test'
  ...
# Subtest: W335-5d (\#335): helper exit 后迟到的 stdin 写回调不落交付标记
ok 9 - W335-5d (\#335): helper exit 后迟到的 stdin 写回调不落交付标记
  ---
  duration_ms: 0.764583
  type: 'test'
  ...
# Subtest: W335-5d (\#335): spawn 失败 terminal 中迟到的 stdin 写回调不落交付标记
ok 10 - W335-5d (\#335): spawn 失败 terminal 中迟到的 stdin 写回调不落交付标记
  ---
  duration_ms: 0.3295
  type: 'test'
  ...
# Subtest: W335-5e (\#335): 未 kill 时失败 ack 不强制关流，保留失败诊断
ok 11 - W335-5e (\#335): 未 kill 时失败 ack 不强制关流，保留失败诊断
  ---
  duration_ms: 101.789375
  type: 'test'
  ...
# Subtest: W335-5f (\#335): kill 后失败 ack 不得取消有界 stderr 排空，保留失败诊断
ok 12 - W335-5f (\#335): kill 后失败 ack 不得取消有界 stderr 排空，保留失败诊断
  ---
  duration_ms: 100.990875
  type: 'test'
  ...
# Subtest: W335-6 (\#335): kill 后 ack 已达——process.kill 直杀 worker，helper 终态经 close 收敛
ok 13 - W335-6 (\#335): kill 后 ack 已达——process.kill 直杀 worker，helper 终态经 close 收敛
  ---
  duration_ms: 56.943
  type: 'test'
  ...
# Subtest: W335-7 (\#335): JSON 行分帧——stderr ack 跨 chunk 半行拼接、stdout 消息跨 chunk 拼接、非 JSON 诊断行忽略
ok 14 - W335-7 (\#335): JSON 行分帧——stderr ack 跨 chunk 半行拼接、stdout 消息跨 chunk 拼接、非 JSON 诊断行忽略
  ---
  duration_ms: 119.761459
  type: 'test'
  ...
# Subtest: W335-8 (\#335): stdout 半关闭——完整行后 end 正常送达；半行后 end 防御性冲刷且不产生 message/崩溃
ok 15 - W335-8 (\#335): stdout 半关闭——完整行后 end 正常送达；半行后 end 防御性冲刷且不产生 message/崩溃
  ---
  duration_ms: 6275.668625
  type: 'test'
  ...
# Subtest: W335-9 (\#335): encodeHelperConfig——base64(UTF-8 JSON) 往返
ok 16 - W335-9 (\#335): encodeHelperConfig——base64(UTF-8 JSON) 往返
  ---
  duration_ms: 0.409084
  type: 'test'
  ...
# Subtest: W335-10 (\#335): buildWindowsPacSandboxProfile——grantTargets（继承/祖先、不含卷根）与 worker argv 工件
ok 17 - W335-10 (\#335): buildWindowsPacSandboxProfile——grantTargets（继承/祖先、不含卷根）与 worker argv 工件
  ---
  duration_ms: 3.039666
  type: 'test'
  ...
# Subtest: W335-10b (\#335): buildWindowsPacSandboxProfile——控制字符/realpath 失败/空串一律 null
ok 18 - W335-10b (\#335): buildWindowsPacSandboxProfile——控制字符/realpath 失败/空串一律 null
  ---
  duration_ms: 0.197292
  type: 'test'
  ...
# Subtest: W335-10c (\#335): ACL 最小权限面——用户目录及其祖先/中间目录不授 RX，卷根和用户目录不授继承权限
ok 19 - W335-10c (\#335): ACL 最小权限面——用户目录及其祖先/中间目录不授 RX，卷根和用户目录不授继承权限
  ---
  duration_ms: 1.2325
  type: 'test'
  ...
# Subtest: W335-10c (\#335): USERPROFILE 短路径/联接点及 realpath 目标同时参与最小权限判断
ok 20 - W335-10c (\#335): USERPROFILE 短路径/联接点及 realpath 目标同时参与最小权限判断
  ---
  duration_ms: 1.208666
  type: 'test'
  ...
# Subtest: W335-10c (\#335): extended 路径的 drive/UNC 用户目录排除及共享根保护
ok 21 - W335-10c (\#335): extended 路径的 drive/UNC 用户目录排除及共享根保护
  ---
  duration_ms: 1.52125
  type: 'test'
  ...
# Subtest: W335-10c (\#335): USERPROFILE 缺省/空白回退 homedir，显式空白参数安全处理
ok 22 - W335-10c (\#335): USERPROFILE 缺省/空白回退 homedir，显式空白参数安全处理
  ---
  duration_ms: 0.805167
  type: 'test'
  ...
# Subtest: W335-10c (\#335): 大小写与 extended 前缀差异不重复授权、继承祖先不入 traverse
ok 23 - W335-10c (\#335): 大小写与 extended 前缀差异不重复授权、继承祖先不入 traverse
  ---
  duration_ms: 0.195958
  type: 'test'
  ...
# Subtest: W335-11 (\#335): resolveWindowsSandboxHelperPath——仅 x64 有产物，arm64/其余架构 null
ok 24 - W335-11 (\#335): resolveWindowsSandboxHelperPath——仅 x64 有产物，arm64/其余架构 null
  ---
  duration_ms: 0.118208
  type: 'test'
  ...
# Subtest: W335-12 (\#335): defaultWindowsProbe——非法/缺失输入与 helper 缺失一律 false（永不抛）
ok 25 - W335-12 (\#335): defaultWindowsProbe——非法/缺失输入与 helper 缺失一律 false（永不抛）
  ---
  duration_ms: 0.326084
  type: 'test'
  ...
# Subtest: W335-13 (\#335/\#368): ACL 授予/回收——/save 读路三参 argv 锁、SDDL AC 幂等跳过、失败不抛、回收口径
ok 26 - W335-13 (\#335/\#368): ACL 授予/回收——/save 读路三参 argv 锁、SDDL AC 幂等跳过、失败不抛、回收口径
  ---
  duration_ms: 3.661416
  type: 'test'
  ...
# Subtest: W335-13b (\#335/\#368): ACL 回收部分失败——仅移除回收成功的目标，失败目标下次仍可重试
ok 27 - W335-13b (\#335/\#368): ACL 回收部分失败——仅移除回收成功的目标，失败目标下次仍可重试
  ---
  duration_ms: 0.984334
  type: 'test'
  ...
# Subtest: W335-13d (\#335/\#368): 已授 ACL 回收集按大小写与 extended 前缀去重，保留原始路径
ok 28 - W335-13d (\#335/\#368): 已授 ACL 回收集按大小写与 extended 前缀去重，保留原始路径
  ---
  duration_ms: 1.382541
  type: 'test'
  ...
# Subtest: W335-13e (\#335/\#368): /save 读取失败须 fail-closed——零 grant 零记账仅记 failed
ok 29 - W335-13e (\#335/\#368): /save 读取失败须 fail-closed——零 grant 零记账仅记 failed
  ---
  duration_ms: 0.64875
  type: 'test'
  ...
# Subtest: W335-13f (\#335/\#368): icacls 读结果为 null/undefined 亦须 fail-closed——双目录零 grant 零记账
ok 30 - W335-13f (\#335/\#368): icacls 读结果为 null/undefined 亦须 fail-closed——双目录零 grant 零记账
  ---
  duration_ms: 0.203791
  type: 'test'
  ...
# Subtest: W335-13g (\#335/\#368): icacls 读进程被 signal 杀死（status=null）须 fail-closed 且 reason 带 signal
ok 31 - W335-13g (\#335/\#368): icacls 读进程被 signal 杀死（status=null）须 fail-closed 且 reason 带 signal
  ---
  duration_ms: 0.104666
  type: 'test'
  ...
# Subtest: W335-13p (\#368 RT-P1): /save SDDL 幂等判据——AC 缩写与 S-1-15-2-1 字面双形态等价 skipped，零 grant 零残留
ok 32 - W335-13p (\#368 RT-P1): /save SDDL 幂等判据——AC 缩写与 S-1-15-2-1 字面双形态等价 skipped，零 grant 零残留
  ---
  duration_ms: 0.828375
  type: 'test'
  ...
# Subtest: W335-13q (\#368 RT-P2a): SDDL 仅含中文主体目录（非包 trustee）必须正常授予——指纹 3 整体误拒退役
ok 33 - W335-13q (\#368 RT-P2a): SDDL 仅含中文主体目录（非包 trustee）必须正常授予——指纹 3 整体误拒退役
  ---
  duration_ms: 0.379584
  type: 'test'
  ...
# Subtest: W335-13r (\#368 RT-P2b): 长前缀 SID 不误判 skipped；stdout/stderr 注入 SID 字样零影响——新读路零消费 stdout
ok 34 - W335-13r (\#368 RT-P2b): 长前缀 SID 不误判 skipped；stdout/stderr 注入 SID 字样零影响——新读路零消费 stdout
  ---
  duration_ms: 0.550208
  type: 'test'
  ...
# Subtest: W335-13s (\#368): 空 DACL 授予；多 ACE 混合（先他主体后 AC）skipped——trustee 精确匹配不限位置
ok 35 - W335-13s (\#368): 空 DACL 授予；多 ACE 混合（先他主体后 AC）skipped——trustee 精确匹配不限位置
  ---
  duration_ms: 0.519666
  type: 'test'
  ...
# Subtest: W335-13t (\#368): 不可辨认矩阵——no-sddl / sddl-malformed / save-missing 全部 failed 零触碰；无 BOM latin1 兜底可解析
ok 36 - W335-13t (\#368): 不可辨认矩阵——no-sddl / sddl-malformed / save-missing 全部 failed 零触碰；无 BOM latin1 兜底可解析
  ---
  duration_ms: 1.784
  type: 'test'
  ...
# Subtest: W335-13u (\#368 F-1/r3): /save 行形态矩阵——SDDL 段语法锚（主＝ACE 段级/辅＝空 DACL）消歧/union/deny/空产物
not ok 37 - W335-13u (\#368 F-1/r3): /save 行形态矩阵——SDDL 段语法锚（主＝ACE 段级/辅＝空 DACL）消歧/union/deny/空产物
  ---
  duration_ms: 4.946417
  type: 'test'
  location: '/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-rc-review/test/windows-helper-335.test.js:1419:1'
  failureType: 'testCodeFailure'
  error: |-
    r4 真机字节/辅锚放宽子格必须全部命中期望语义（红阶段证据 /tmp/red-evidence-368-r4.txt）：
    ⑫ 真机无 BOM 形无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-realci-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    ⑬ 真机无 BOM 形含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-realci-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    ⑭ 真机无 BOM deny AC | expect=deny | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-realci-deny","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    ⑮ 中文路径行无 BOM 无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-cjk-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    ⑮ 中文路径行无 BOM 含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-cjk-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    ⑯ 裸 D:AI 行（辅锚放宽） | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\r4-bare-ai","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}
    + actual - expected
    
    + [
    +   '⑫ 真机无 BOM 形无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}',
    +   '⑬ 真机无 BOM 形含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}',
    +   '⑭ 真机无 BOM deny AC | expect=deny | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-deny","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}',
    +   '⑮ 中文路径行无 BOM 无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-cjk-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}',
    +   '⑮ 中文路径行无 BOM 含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-cjk-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}',
    +   '⑯ 裸 D:AI 行（辅锚放宽） | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-bare-ai","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    + ]
    - []
    
  code: 'ERR_ASSERTION'
  name: 'AssertionError'
  expected:
  actual:
    0: '⑫ 真机无 BOM 形无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    1: '⑬ 真机无 BOM 形含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    2: '⑭ 真机无 BOM deny AC | expect=deny | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-realci-deny","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    3: '⑮ 中文路径行无 BOM 无 AC | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-cjk-ba","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    4: '⑮ 中文路径行无 BOM 含 AC | expect=skipped | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-cjk-ac","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
    5: '⑯ 裸 D:AI 行（辅锚放宽） | expect=granted | actual={"granted":[],"skipped":[],"failed":[{"path":"C:\\\\r4-bare-ai","reason":"read-unreadable: no-sddl (/save 产物无任何 SDDL 行)"}]}'
  operator: 'deepStrictEqual'
  stack: |-
    TestContext.<anonymous> (file:///Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-rc-review/test/windows-helper-335.test.js:1612:10)
    Test.runInAsyncScope (node:async_hooks:226:14)
    Test.run (node:internal/test_runner/test:1402:25)
    Test.processPendingSubtests (node:internal/test_runner/test:974:18)
    Test.postRun (node:internal/test_runner/test:1542:19)
    Test.run (node:internal/test_runner/test:1467:12)
    async Test.processPendingSubtests (node:internal/test_runner/test:974:7)
  ...
# Subtest: W335-13o (\#335/\#368 改真锁): defaultIcaclsRunner 端到端——PATH 注入假 icacls /save SDDL（真实 spawnSync）＋GBK 无损诊断 encoding 真锁
ok 38 - W335-13o (\#335/\#368 改真锁): defaultIcaclsRunner 端到端——PATH 注入假 icacls /save SDDL（真实 spawnSync）＋GBK 无损诊断 encoding 真锁
  ---
  duration_ms: 309.981084
  type: 'test'
  ...
# Subtest: W335-14 (\#335): 首 ack 即锁——首个 ack 后的伪造 ack（不同 pid）不覆盖 pid getter，kill 目标仍为首个 ack 的 pid
ok 39 - W335-14 (\#335): 首 ack 即锁——首个 ack 后的伪造 ack（不同 pid）不覆盖 pid getter，kill 目标仍为首个 ack 的 pid
  ---
  duration_ms: 327.970291
  type: 'test'
  ...
# Subtest: W335-15 (\#335): worker stdio 形态——请求行含原始 U+2028/U+2029 仍单帧求值（readline 假性切分回归锁定）
ok 40 - W335-15 (\#335): worker stdio 形态——请求行含原始 U+2028/U+2029 仍单帧求值（readline 假性切分回归锁定）
  ---
  duration_ms: 66.267125
  type: 'test'
  ...
# Subtest: W335-15b (\#335): worker stdio 形态——收到请求行后 stdin EOF 不得打断在途 stdout 应答
ok 41 - W335-15b (\#335): worker stdio 形态——收到请求行后 stdin EOF 不得打断在途 stdout 应答
  ---
  duration_ms: 99.987875
  type: 'test'
  ...
# Subtest: W335-15c (\#335): worker stdio 形态——无请求即 stdin EOF 仍须及时退出
ok 42 - W335-15c (\#335): worker stdio 形态——无请求即 stdin EOF 仍须及时退出
  ---
  duration_ms: 44.891041
  type: 'test'
  ...
# Subtest: W335-16 (\#335): 管道级交付门锁定——大帧（64KB+30B，超管道缓冲）＋helper ack 后退：全量送达应答＋标记路径及时释放（驻留<300ms）
ok 43 - W335-16 (\#335): 管道级交付门锁定——大帧（64KB+30B，超管道缓冲）＋helper ack 后退：全量送达应答＋标记路径及时释放（驻留<300ms）
  ---
  duration_ms: 75.113958
  type: 'test'
  ...
# Subtest: WH-W1 (\#335 win32): helper launch 模式——ack {ok:true,mode:launch,pid>0,sid} 且 helper exit 0
ok 44 - WH-W1 (\#335 win32): helper launch 模式——ack {ok:true,mode:launch,pid>0,sid} 且 helper exit 0 # SKIP \#335 win32 专属，Server/真机 CI 跑格
  ---
  duration_ms: 0.102292
  type: 'test'
  ...
# Subtest: WH-W2 (\#335 win32): helper wait 模式——exitCode 透传与 0/1 映射；超时杀 worker
ok 45 - WH-W2 (\#335 win32): helper wait 模式——exitCode 透传与 0/1 映射；超时杀 worker # SKIP \#335 win32 专属，Server/真机 CI 跑格
  ---
  duration_ms: 0.013042
  type: 'test'
  ...
# Subtest: WH-W3 (\#335 win32): helper 失败 ack——假 exe → {ok:false,stage,win32Error} 且 exit 1
ok 46 - WH-W3 (\#335 win32): helper 失败 ack——假 exe → {ok:false,stage,win32Error} 且 exit 1 # SKIP \#335 win32 专属，Server/真机 CI 跑格
  ---
  duration_ms: 0.010208
  type: 'test'
  ...
# Subtest: WH-W4 (\#335 win32): Job 句柄随 worker——helper exit 后 worker 仍存活（继承句柄），worker 自然退出后句柄随进程销毁
ok 47 - WH-W4 (\#335 win32): Job 句柄随 worker——helper exit 后 worker 仍存活（继承句柄），worker 自然退出后句柄随进程销毁 # SKIP \#335 win32 专属，Server/真机 CI 跑格
  ---
  duration_ms: 0.008166
  type: 'test'
  ...
# Subtest: WH-W5 (\#335 win32): launch profile 残留——worker 退出后 profile 保留（由后续启动的 stale 清理按 >1h 回收）
ok 48 - WH-W5 (\#335 win32): launch profile 残留——worker 退出后 profile 保留（由后续启动的 stale 清理按 >1h 回收） # SKIP \#335 win32 专属，Server/真机 CI 跑格
  ---
  duration_ms: 0.008375
  type: 'test'
  ...
1..48
# tests 48
# suites 0
# pass 42
# fail 1
# cancelled 0
# skipped 5
# todo 0
# duration_ms 8164.247875

---

## 第五轮（r5，2026-12-23）——维护者复核 P1/P2 整改：先红后绿＋变异双向

**背景**：b5772d1 轮维护者复核判暂缓发，登记 P1（截断 ACE/未登记类型静默放行→误授予→卸载 `/remove:g` 连坐删既有 ACE；OA/OD 对象 ACE 未识别）＋P2（超长中文叶名触发无 BOM UTF-16LE 误判→该目录 PAC 永久失效）。主会话端到端复现五种危险形态全部 `granted`＋误调 grant（mock runner 通道）。派发规格早期「对象 ACE 7 字段/trustee=第 7 段」表述经实测否证——MS-SDDL 语法下标准与对象 ACE 一律 6 段（GUID 两槽恒存在可空）、trustee 恒第 6 段；真实危险机制＝三族外类型被双 startsWith 落空静默忽略。

**先红（b5772d1 现 src × 新 W335-13v 19 格，14/19 红；/tmp/red-evidence-368-r5.txt）**：

**绿**：W335-13v 19/19 全中（截断族 A1–A5/A7/A8/A11＋T1/T2→sddl-malformed 零触碰且 grant 未调用；OA(AC)→skipped、OA(BA)→granted（trustee 精确锁，防过度收紧）；OD→explicit-deny；AU→显式 conservativeSkip；5 段畸形→malformed；40/255 汉字叶名真形→正确解码；奇数字节截断→malformed；latin1 真 CRLF 对抗格不命中信号）。既有 13p–13u 等价面 harness 全 EQ-OK。

**变异自检**（/tmp/mutation1-368r5.txt、/tmp/mutation2-368r5.txt）：①配对/残留检测禁用→截断族 6 格全红；②类型判定回退双 startsWith 旧缺陷形→OA/OD/GA/QA 4 格全红。首轮变异②曾暴露测试锁强度不足（裸 else conservativeSkip 掩盖误授予假象）——已修复为显式 `isAudit` 门后精准命中，教训登记：保守位只能由审计族置位，禁止兜底 else。

**本机全量（darwin/Node v26.13.0）**：2161 / 2108 / 0 fail / 53 skip（基线 +1 格＝13v 并入单 test；SKIP 全为 win32/真机专属既有格）。
