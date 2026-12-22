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
