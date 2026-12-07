// #197 条目级最小预算下限（minBudgetMs 零出站跳过）+ 在途超时计费归属注记钉固测试矩阵（Refs #195/#197；#176 钉固测试规则）。
//
// 契约来源（零新增公开失败码；skip 诊断标记复用 FB-001 SKIPPED_NO_KEY 同款形态）：
//   · 条目可选字段 minBudgetMs（正整数毫秒；缺省不实体化=禁用，#120/#196「默认值不落盘」口径）。
//     两闸同判据：读闸 src/config.js normalizeEntry ≡ 写闸 client-entry 镜像；非法值 = 新契约
//     字段族（fieldFamily="minBudgetMs" → 面板 validate throw 分叉，proxyPin/handshakeTimeout 同族）；
//     正整数校验文案与全局 timeoutMs 同纪律（「必须是正整数毫秒」）。
//   · FB-003 消费面（零出站门）：条目预算分配后、凭据解析前——budgetMs < entry.minBudgetMs →
//     不发请求、不触适配器、不读凭据；attempts 记 SKIPPED_MIN_BUDGET 跳过行（FB-001 skip 同款：
//     非失败分类，failed 不计数；归因文案「预算 Xms < …条目下限…零出站跳过」与 TIMEOUT 失败文案
//     「条目超时：未在其预算」可辨）；链继续下一启用条目。边界 budgetMs === minBudgetMs → 发出。
//     FB-003 公式本体零改动：跳过不重排预算（分母=「该条目及其之后的启用条目数」按公式原文，
//     跳过条目不预支/不回收自身名义份额；「跳过或提前结束带来的余量分配给后续条目」——fallback.md
//     FB-003 原文，键缺失跳过同款先例）。CHAIN_BUDGET_EXHAUSTED 汇总注记一行「另有 N 条目因条目
//     预算下限零出站跳过」（Issue #197 验收：耗尽场景明示跳过计数）。
//   · 在途超时计费归属：TIMEOUT 且 post-connect 相位证据成立（markPostConnectPhase/isPostConnectPhase
//     证据链——带内标记错误直接落定，或预算到期收敛后迟到的已分类标记拒绝回写 outcome.latePhase；
//     迟到结果本身仍被忽略，FB-003 纪律不变）→ attempts reason 追加「在途超时：请求已写出，本次调用
//     可能已产生供应商费用」+ billingNote 追加键 + host warn 事件带注记。相位可证 connect（undici
//     ConnectTimeoutError 族不标记）或无任何证据（假 hang 的无码迟到 AbortError、真实环境证据未
//     收敛）→ 零注记，文案逐字节不变（fail-closed 保守假阴性：拿不准=不注，绝不误计费恐吓）。
//     零新增公开码；升级（改道）腿/钉死腿超时文案零变化（裁决：其证据面不在本包，见 SKIP 注）。
//   · 面板（SET-006 家族位）：条目编辑器可选数值字段「最小预算（毫秒）」——留空=禁用；既有
//     editor 锁定门/revision 门复用；清空=键省略（默认值不落盘）；编辑他字段不清本键。
//
// 矩阵与 SKIP（#176 规则）：
//   M1 两闸 normalizeEntry 矩阵（缺省不实体化；合法 1/13000/MAX_SAFE 原样；非法 ×0/负/小数/字符串/
//     null/布尔/对象/数组/NaN/Infinity → CONFIG_INVALID + fieldFamily）；写闸镜像 throw 分叉全等。
//   M2 零出站门矩阵 {缺省, <预算, ==预算边界发出, >预算跳过} × 链位 {首/中/末腿}，假适配器计数
//     证零出站 + credentials.resolve 探针证不读凭据 + 归因文案钉 + 后续条目照常尝试；
//     FB-003 budgetMs<=0 先判面（无 attempts 记录）优先级钉；快照脏值（旁路写闸）防御=视同缺省。
//   M3 FB-003 均分交互（跳过不回流预算：后续条目 ctx.budgetMs = 公式原面；跳过零耗时）。
//   M4 计费注记矩阵 {post-connect 迟到证据→注记, 无证据迟到→零变化, 可证 connect→零注记,
//     带内标记 TIMEOUT→注记} + host-log 事件面 + FB-003 迟到结果无副作用钉 + deriveHostLog 兼容钉。
//   M5 面板字段矩阵（渲染/回显/提交数值化/清空=省略/编辑他字段不清/非法值禁提交/locked 家族位）。
//   M6 终态汇总（BUDGET_EXHAUSTED 跳过计数行；全部跳过=空成功终态+日志承载，ALL_KEYS_MISSING 误报护栏）。
//   M7 真 assertWebError 防回归格（lead 审阅指令 2：attempts 含 SKIPPED_MIN_BUDGET 行走 helpers
//     允许集真面——PR#35 SKIPPED_NO_KEY widen 同款先例，先红证明 widen 必要后绿）。
//   SKIP：①真实网络「响应头已达、正文读取在途」到点格——CI 不可构造，以受控时钟合成迟到/带内标记
//     双格等价覆盖（#127 T5 口径）；②升级（全局代理改道）腿与钉死仅代理腿的在途注记——裁决为
//     零变化（该两腿归因文案为 #120/#88 既有钉面，无 post-connect 证据接线；#120 M 矩阵已锁其
//     现状），不为零变化格另建全局代理凭据重组；③面板 locked=true 只读宿主态整盘态——宿主注入面
//     由既有 locked 测试族覆盖，本文件以 editorBusy 在途门做同判据家族钉。
//
// ─── #233 修订补记（搜索预算语义重定义 Oracle 装架修订，Refs #233）───────────────────────
//   FB-003 条目级 minBudgetMs 由「零出站跳过下限」重定义为「保底等待窗口」：有效总预算
//   = max(timeoutMs, Σ启用条目保底)（缺省/脏值计 0）；仅当 Σ > timeoutMs 时抬升并发链起点恰一
//   条 info 日志事件（要素 timeoutMs/Σ/有效值，无查询词无凭据）；分配式
//   budgetMs_i = minBudgetMs_i + floor(max(0, remaining − R)/r)（预留优先、余额均分；全缺省
//   逐字退化 floor(remaining/r)）。门槛门跳过面全部退役：SKIPPED_MIN_BUDGET 新链零生成、
//   warn「search-chain 条目零出站跳过」、汇总注「另有 N 条目因条目预算下限零出站跳过」、
//   全下限跳过空成功终态均不再出现——但呈现面零改动（常量与搜索记录徽标映射原位不动，
//   fb-233 B3 反钉）。新契约全矩阵 = test/fb-233-budget-reserve.test.js（A1–A9 × B1–B3）。
//   本文件处理口径（逐格注记，#176 反查）：
//     · 翻正格（断言翻至 #233 新契约；装架基线 main 2870def 上红、实现合入后转绿）：
//       M2-a、M2-b、M2-c、M2-g、M3-a、M6-a、M7——各格标题带「#233 翻正」。
//     · 删除格（整格不可达，墓碑注记留位）：M2-a2（全下限跳过=空成功终态——终态退役）、
//       M3-b（成功首行「预算下限跳过」要素文案——要素新链零生成，反向钉移至 fb-233 A8 族）。
//     · 零改动格（原样保留）：M0（常量=呈现/历史流水投影，新链只生成面清零）、M1 两闸矩阵
//       （字段判据沿 #197）、M2-d/e/f（新公式下同值兼容绿面）、M4 计费注记族（#233 零改动
//       清单⑦）、M5 面板字段族（#233 仅新增「?」披露——新位点由 fb-233 B1 装架）、M6-b
//       （全缺省汇总文案逐字）。
//   翻正格共用判据：抬升 info 事件判据与「有效总预算进 CHAIN_BUDGET_EXHAUSTED 汇总句」
//   命名假设（N-2/N-3）见 fb-233-budget-reserve.test.js 文件头。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig as normalizeServer, ConfigError } from "../src/config.js";
import { markPostConnectPhase, isPostConnectPhase } from "../src/constants.js";
import {
  ENTRY_CODES,
  CONFIG_CODES,
  CHAIN_CODES,
  makeEntry,
  makeSources,
  assertWebError,
} from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor, refOf } from "./helpers/search-oracle.js";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import {
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  one,
  byRole,
  allNodes,
  applyOps,
  ROLE,
} from "./helpers/settings-panel-v02.js";

const CLAUSES = "FT-197";
const SKIP_CODE = "SKIPPED_MIN_BUDGET"; // 钉值=constants.js 单源（M0 先钉 import 面，M2 起消费侧复用）
const NOTE = "在途超时：请求已写出，本次调用可能已产生供应商费用";
const TIMEOUT_BASE = (budgetMs) => `条目超时：未在其预算 ${budgetMs}ms 内返回（该条目请求已被取消）`;

const click = (view, tree, role, filter) => act(view, () => fire(one(tree, role, filter), "onClick"));

// #233 修订补记：抬升 info 事件与零跳过生成面共用判据（与 fb-233-budget-reserve.test.js 同款）。
const infoEvents = (h1) => h1.logCapture.entries.filter((e) => e.level === "info");
const infoText = (e) =>
  `${String(e.message)} ${e.rest.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join(" ")}`;
function expectRaise(h1, { timeoutMs, sum, effective, label }) {
  const infos = infoEvents(h1);
  assert.equal(infos.length, 1, `${label}：Σ 保底 > timeoutMs 时链起点恰一条 info 事件（实得 ${infos.length}）`);
  const text = infoText(infos[0]);
  assert.ok(
    text.includes(String(timeoutMs)) && text.includes(String(sum)) && text.includes(String(effective)),
    `${label}：事件要素须含 timeoutMs=${timeoutMs}、Σ=${sum}、有效值=${effective}：${text}`,
  );
  assert.ok(!text.includes("合成查询") && !text.includes("sk-synthetic"), `${label}：事件无查询词/凭据：${text}`);
  assert.equal(h1.logCapture.entries[0].level, "info", `${label}：链起点=本次搜索日志首事件`);
}
function expectNoInfo(h1, label) {
  assert.deepEqual(infoEvents(h1).map((e) => infoText(e)), [], `${label}：不抬升不得发 info 事件`);
}
function assertNoSkipFace(h1, err = null, value = null) {
  const log = h1.logCapture.text();
  assert.ok(!log.includes(SKIP_CODE), `#233：SKIPPED_MIN_BUDGET 新链零生成：${log}`);
  assert.ok(!log.includes("零出站跳过"), `#233：warn 跳过面退役：${log}`);
  if (err) {
    assert.ok(!String(err.message).includes("另有"), `#233：汇总注「另有 N 条目…」退役：${err.message}`);
    assert.ok(!JSON.stringify(err.details?.attempts ?? []).includes(SKIP_CODE), "#233：attempts 零 skip 行");
  }
  if (value) assert.doesNotMatch(String(value.content ?? ""), /预算下限/, "#233：首行零预算下限要素");
}

// ─── M0 常量面（单一事实源 src/constants.js）──────────────────────────────────────────
// #233：本格零改动保留——常量与徽标映射=呈现面/历史流水投影（修订注⑥），新链只生成面清零。

test(`${CLAUSES} M0：constants.js 导出 SKIPPED_MIN_BUDGET 跳过诊断标记（FB-001 SKIPPED_NO_KEY 同款非失败码族）`, async () => {
  const K = await import("../src/constants.js");
  assert.equal(SKIP_CODE, "SKIPPED_MIN_BUDGET", "钉值字面（消费面与宿主可读性）");
  assert.equal(K.SKIPPED_MIN_BUDGET, SKIP_CODE, "运行侧常量=钉值（src/constants.js 单源）");
  assert.ok(!Object.values(K.ENTRY_CODES).includes(SKIP_CODE), "不得混入 ENTRY_CODES 失败分类（跳过≠失败）");
  // 零新增公开码钉：本包不新增 CHAIN_CODES/ENTRY_CODES 成员（TIMEOUT/CHAIN_BUDGET_EXHAUSTED 复用）。
  assert.ok(isPostConnectPhase(markPostConnectPhase(new Error("probe"))), "post-connect 证据链工具在场（复用面）");
});

// ─── M1 两闸 normalizeEntry 矩阵（config.js ↔ client-entry 镜像，CFG-W-001 同款）───────

const ENTRY_OK = { id: "e1", type: "bing", name: "甲", enabled: true };
const ILLEGAL_MIN_BUDGET = [
  ["零", 0],
  ["负数", -1],
  ["小数", 1.5],
  ["数字字符串", "5000"],
  ["null", null],
  ["布尔", true],
  ["嵌套对象", { ms: 1 }],
  ["数组", [1]],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
];

test(`${CLAUSES} M1-a：缺省=输出不实体化（#120 口径，两闸同款）`, () => {
  const out = normalizeServer({ entries: [ENTRY_OK] });
  assert.equal("minBudgetMs" in out.entries[0], false, "缺省不得实体化（默认值不落盘）");
});

test(`${CLAUSES} M1-b：合法显式值原样保留（1 边界/MAX_SAFE_INTEGER/常规值，配置意图可审计）`, () => {
  for (const v of [1, 13000, Number.MAX_SAFE_INTEGER]) {
    const out = normalizeServer({ entries: [{ ...ENTRY_OK, minBudgetMs: v }] });
    assert.equal(out.entries[0].minBudgetMs, v, `显式 ${v} 必须原样保留`);
  }
});

test(`${CLAUSES} M1-c：非法值 → ConfigError(CONFIG_INVALID) + fieldFamily="minBudgetMs"（新契约字段族）`, () => {
  for (const [label, bad] of ILLEGAL_MIN_BUDGET) {
    let err = null;
    try {
      normalizeServer({ entries: [{ ...ENTRY_OK, minBudgetMs: bad }] });
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof ConfigError, `非法 minBudgetMs（${label}=${JSON.stringify(bad)}）必须抛 ConfigError`);
    assert.equal(err.code, CONFIG_CODES.INVALID, "非法值归 CONFIG_INVALID");
    assert.equal(err.fieldFamily, "minBudgetMs", "字段族标记（面板 throw 分叉判据，#196 handshakeTimeout 同族）");
    assert.match(err.message, /正整数毫秒/, "文案与全局 timeoutMs 正整数纪律同款");
  }
});

test(`${CLAUSES} M1-d：写闸镜像（面板 contract.validate）——合法=通过；非法=throw 分叉（非 {ok:false} 返回形）`, async () => {
  await withEnv(makeSettingsState(), async () => {
    const view = await loadSection("ft197-w-gate");
    const contract = view.Component.contract;
    const cfg = (min) => ({
      entries: [{ ...ENTRY_OK, ...(min === undefined ? {} : { minBudgetMs: min }) }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    });
    for (const min of [undefined, 13000]) {
      const r = contract.validate(cfg(min));
      assert.ok(!r || r.ok !== false, `合法（${String(min)}）须通过写闸`);
    }
    for (const [, bad] of ILLEGAL_MIN_BUDGET) {
      assert.throws(() => contract.validate(cfg(bad)), /minBudgetMs/, `写闸对非法 ${JSON.stringify(bad)} 走 fieldFamily throw 分叉`);
    }
  });
});

// ─── M2 零出站门矩阵（假适配器计数 + 凭据探针 + 归因文案钉 + 链位三格）─────────────────

async function h(t, spec) {
  return chainHarness(t, CLAUSES, spec);
}

test(`${CLAUSES} M2-a（#233 翻正）：首腿保底窗口——e-a 以 13000+floor(17000/3)=18666 发出到期 TIMEOUT，e-b 以 floor(11334/2)=5667 命中；零跳过码`, async (t) => {
  // #233：旧「零出站跳过」格翻正——门槛门退役后，minBudgetMs=13000 > 旧均分 10000 的首腿不再跳过，
  // 而是获得「自身保底＋余额均分」的预留窗口（红态：旧链零出站、适配器 0 次、不读凭据）。
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 13000 }),
      keyedEntry("e-b", "tavily", "条目乙"),
      keyedEntry("e-c", "tavily", "条目丙"),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b", "e-c"),
    steps: { "e-b": [stepSuccess({ sources: makeSources(1) })] },
  });
  // 凭据读取探针：#233 后 e-a 为实际尝试者——CFG-002「只读实际尝试者」翻为正向可证。
  const resolved = [];
  const orig = h1.credentials.resolve.bind(h1.credentials);
  h1.credentials.resolve = async (ref) => { resolved.push(ref); return orig(ref); };
  const value = await h1.runToValue(h1.search());
  // Σ=13000 ≤ 30000 不抬升；e-a：r=3,R=13000 → 13000+floor(17000/3)=18666；挂起至到期中止。
  assert.equal(h1.executionCount("e-a"), 1, "#233：保底窗口发出（旧格零出站红证）");
  assert.equal(h1.ctxFor("e-a").budgetMs, 18666, "e-a 实得 = 13000 + floor((30000−13000)/3) = 18666");
  assert.equal(h1.ctxFor("e-b").budgetMs, 5667, "e-b 实得 = floor((30000−18666)/2) = 5667（到期余量流向后续条目）");
  assert.equal(h1.transport.openCount(), 2, "transport 开 e-a、e-b 两句柄（e-c 未及）");
  assert.ok(resolved.includes(refOf("e-a")), "#233：尝试者读凭据（旧格「绝不进 resolve」翻正）");
  assert.ok(resolved.includes(refOf("e-b")), "后续条目凭据正常解析");
  assert.equal(value.sources.length, 1, "保底到期不阻断后续命中（FB-001 零改动）");
  expectNoInfo(h1, "M2-a"); // Σ=13000 ≤ timeoutMs 不抬升
  assertNoSkipFace(h1, null, value);
});

// 【#233 退役格 M2-a2——格删除，墓碑注记留位】原格「全部条目被下限跳过——空成功终态+每条目 warn
// 跳过事件（ALL_KEYS_MISSING 误报护栏）」整格不可达：门槛门退役后「全下限跳过」不再是链的可达形态
// （全条目 minBudgetMs 超 timeoutMs 时总预算自动抬升到 Σ 保底，条目以各自窗口顺发）。终态与
// 「新链零 SKIPPED_MIN_BUDGET 生成」的反向钉移至 test/fb-233-budget-reserve.test.js A8-c。

test(`${CLAUSES} M2-b（#233 翻正）：中腿 100000 大保底——抬升至有效 100000；前腿份额=0 静默（无 attempts 行）、e-b 以全额 100000 到期 TIMEOUT、耗尽终态零 skip 行`, async (t) => {
  // #233：旧「失败→跳过→命中」格翻正——e-b 的 100000 保住在链起点即抬升有效总预算（30000→100000），
  // 抬升量全部被预留吃掉：e-a 分得 0 静默 continue（修订注④「如实入账」形），e-b 满窗到期，
  // remaining=0 停发 e-c。红态：旧链 e-a 失败出站＋e-b 门槛跳过（skip 行）＋e-c 命中成功返回。
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲"),
      keyedEntry("e-b", "tavily", "条目乙", { minBudgetMs: 100000 }),
      keyedEntry("e-c", "tavily", "条目丙"),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b", "e-c"),
    steps: {
      "e-a": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成网络失败" })],
      "e-c": [stepSuccess({ sources: makeSources(1) })],
    },
  });
  const err = await h1.runToError(h1.search());
  expectRaise(h1, { timeoutMs: 30000, sum: 100000, effective: 100000, label: "M2-b" });
  assert.equal(h1.executionCount("e-a"), 0, "e-a 分得 0+floor((100000−100000)/3)=0 → 静默 continue（旧链此处出站红证）");
  assert.ok(!h1.credentials.resolveCalls.includes(refOf("e-a")), "静默跳过在凭据解析前——不读凭据");
  assert.equal(h1.ctxFor("e-b").budgetMs, 100000, "e-b 实得 = 100000 + floor((100000−100000)/2) = 100000（保底满窗）");
  assert.equal(h1.executionCount("e-c"), 0, "remaining=0 停发（FB-003 既有面）");
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [{ entryId: "e-b", code: ENTRY_CODES.TIMEOUT }], // e-a 静默无行；e-b 旧 skip 行退役
  });
  assert.ok(String(err.message).includes("总预算 100000ms"), `汇总句取有效总预算（命名假设 N-3）：${err.message}`);
  assertNoSkipFace(h1, err, null);
});

test(`${CLAUSES} M2-c（#233 翻正）：末腿 100000 大保底——前两腿预留后份额 0 全静默；attempts 仅 [e-c TIMEOUT]；旧 [fail,fail,skip] 面退役`, async (t) => {
  // #233：旧「skip 行 shape/reason 文案」格翻正——门槛门退役后不存在 skip 行 shape 可钉（其反向钉由
  // fb-233 A8 族承担）；新契约下 S=100000 > 30000 抬升，e-a/e-b 份额均被预留挤至 0 静默（即便脚本
  // 备好分类失败也不执行），e-c 满窗到期 TIMEOUT → 耗尽终态。红态：旧链 e-a/e-b 出站失败＋e-c skip 行。
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲"),
      keyedEntry("e-b", "tavily", "条目乙"),
      keyedEntry("e-c", "tavily", "条目丙", { minBudgetMs: 100000 }),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b", "e-c"),
    steps: {
      "e-a": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成网络失败" })],
      "e-b": [stepFail({ code: ENTRY_CODES.RATE_LIMITED, message: "合成限流" })],
    },
  });
  const err = await h1.runToError(h1.search());
  expectRaise(h1, { timeoutMs: 30000, sum: 100000, effective: 100000, label: "M2-c" });
  assert.equal(h1.executionCount("e-a"), 0, "e-a 分得 0+floor(0/3)=0 → 静默（旧链出站 NETWORK 红证）");
  assert.equal(h1.executionCount("e-b"), 0, "e-b 分得 0+floor(0/2)=0 → 静默（旧链出站 RATE_LIMITED 红证）");
  assert.equal(h1.ctxFor("e-c").budgetMs, 100000, "e-c 实得 = 100000 + floor(0/1) = 100000");
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [{ entryId: "e-c", code: ENTRY_CODES.TIMEOUT }],
  });
  assert.ok(String(err.message).includes("总预算 100000ms"), `汇总句取有效总预算（N-3）：${err.message}`);
  assertNoSkipFace(h1, err, null);
});

test(`${CLAUSES} M2-d：minBudgetMs < 分配预算 → 正常发出（首腿）`, async (t) => {
  const h1 = await h(t, {
    entries: [keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 9000 })],
    timeoutMs: 10000,
    credentialRefs: refsFor("e-a"),
    steps: { "e-a": [stepSuccess({ sources: makeSources(1) })] },
  });
  await h1.runToValue(h1.search());
  assert.equal(h1.executionCount("e-a"), 1, "低于预算即照常发出");
});

test(`${CLAUSES} M2-e：边界 budgetMs === minBudgetMs → 发出（判据是 < 不是 ≤）【#233：新公式下「实得 ≥ 自身 minBudgetMs」为分配不变式，等值必发；同值兼容绿格】`, async (t) => {
  const h1 = await h(t, {
    entries: [keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 10000 })],
    timeoutMs: 10000,
    credentialRefs: refsFor("e-a"),
    steps: { "e-a": [stepSuccess({ sources: makeSources(1) })] },
  });
  await h1.runToValue(h1.search());
  assert.equal(h1.ctxFor("e-a").budgetMs, 10000, "单条目分配=总预算");
  assert.equal(h1.executionCount("e-a"), 1, "相等=发出（下界含）");
});

test(`${CLAUSES} M2-f：脏快照防御（旁路写闸直改盘）——非正整数/布尔/字符串 minBudgetMs 视同缺省（照常发出）`, async (t) => {
  for (const dirty of [0, "13000", -5, true, 1.5]) {
    const h1 = await h(t, {
      entries: [keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: dirty })],
      timeoutMs: 10000,
      credentialRefs: refsFor("e-a"),
      steps: { "e-a": [stepSuccess({ sources: makeSources(1) })] },
    });
    await h1.runToValue(h1.search());
    assert.equal(h1.executionCount("e-a"), 1, `脏值 ${JSON.stringify(dirty)} = 视同缺省，绝不因脏值断链`);
  }
});

test(`${CLAUSES} M2-g（#233 翻正）：t=1ms 双条目各 min=1——Σ=2>1 抬升有效 2；两条各实得 1ms，e-a 到期中止、e-b 发出命中（旧 floor(1/2)=0 静默面被预留公式替换）`, async (t) => {
  // #233：旧格「budgetMs<=0 先判优先——0 预算无 skip 记录；1==1 边界仍发出」翻正——总预算被抬升到
  // max(1,2)=2 后 floor((2−2)/2)=0 份额仍在自身保底之上：e-a 实得 1（旧链此处 floor(1/2)=0 静默零出站，
  // 本格适配器计数 e-a 0→1、openCount 1→2、info 抬升事件 0→1 三重红）。
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 1 }),
      keyedEntry("e-b", "tavily", "条目乙", { minBudgetMs: 1 }),
    ],
    timeoutMs: 1,
    credentialRefs: refsFor("e-a", "e-b"),
    steps: { "e-b": [stepSuccess({ sources: makeSources(1) })] },
  });
  await h1.runToValue(h1.search());
  expectRaise(h1, { timeoutMs: 1, sum: 2, effective: 2, label: "M2-g" });
  assert.equal(h1.ctxFor("e-a").budgetMs, 1, "e-a 实得 = 1 + floor(max(0,2−2)/2) = 1（预算不为 0，先判面不再触发）");
  assert.equal(h1.executionCount("e-a"), 1, "#233：条目到期可继续既有面——e-a 挂起到期后 e-b 续发（旧链 e-a 静默零出站红证）");
  assert.equal(h1.executionCount("e-b"), 1, "e-b 实得 1 + floor(0/1) = 1 发出（边界仍含）");
  assert.equal(h1.transport.openCount(), 2, "e-a 出站即 open transport（旧格「0 预算条目连 open 都不发生」面在本组合被抬升公式取代，同族先判面反向钉移至 fb-233 A1e/A5）");
});

// ─── M3 FB-003 分配交互（#233：由「跳过不回流预算」翻正为「预留优先、余额均分」）─────────
//
// #233 修订补记：本节旧格钉的是门槛门时代的「跳过零耗时、后续条目预算=无跳过情形公式原面」。
// 预留公式下该语义整体退役：保底在条目开始时即从其窗口预留（minBudgetMs_i + floor(max(0,
// remaining − R)/r)），保底条目满耗到期的余量分配 = 0，前序条目份额相应被压缩——「保底全额兑现、
// 挤占面如实入账」。以下各格断言已翻至新公式（红态在门槛门旧链上复现）。历史裁决原文（#197 时代
// 「跳过不预支/不回收」）随门槛门一并退役，见文件头 #233 修订补记。

test(`${CLAUSES} M3-a（#233 翻正）：100000 保底满窗兑现——有效总预算抬升至 100000，e-a 到期中止后 remaining=0 停发，e-b/e-c 零执行；旧「floor(30000/2)=15000 续跑」面退役`, async (t) => {
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 100000 }),
      keyedEntry("e-b", "tavily", "条目乙"),
      keyedEntry("e-c", "tavily", "条目丙"),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b", "e-c"),
    steps: {
      "e-b": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成网络失败", consumeMs: 5000 })],
      "e-c": [stepSuccess({ sources: makeSources(1) })],
    },
  });
  const err = await h1.runToError(h1.search());
  expectRaise(h1, { timeoutMs: 30000, sum: 100000, effective: 100000, label: "M3-a" });
  assert.equal(h1.ctxFor("e-a").budgetMs, 100000, "e-a 实得 = 100000 + floor(max(0,100000−100000)/3) = 100000 全额兑现（旧链此处被门槛跳过、零 ctx 红证）");
  assert.equal(h1.executions().length, 1, "e-a 满窗到期后 remaining=0 停发——e-b/e-c 零执行（旧链 e-b 以 15000 续跑、e-c 以 25000 命中 → 本钉红）");
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [{ entryId: "e-a", code: ENTRY_CODES.TIMEOUT }],
  });
  assert.ok(String(err.message).includes("总预算 100000ms"), `汇总句取有效总预算（N-3）：${err.message}`);
  assertNoSkipFace(h1, err, null);
});

// 【#233 退役格 M3-b——格删除，墓碑注记留位】原格「成功首行 skip 要素文案钉（『预算下限跳过（低于
// 条目下限 Xms，零出站）』专属措辞）」整格不可达：skip 要素新链零生成，成功首行不可能再出现该要素。
// 反向钉（首行/日志/warn/汇总注四形态零出现）移至 test/fb-233-budget-reserve.test.js A8 族；
// 键缺失「缺少凭据」措辞零回归由 SKIPPED_NO_KEY 既有家族格承担（fb-233 B3 同桶映射反钉）。

// ─── M4 在途超时计费归属注记（post-connect 证据链复用）────────────────────────────────
// #233：全族零改动保留——在途超时计费注记列入 #233 零改动清单⑦（TIMEOUT 归因/注记证据链与本
// 预算语义正交；两条目分配 20000→floor 均分=10000 与预留公式全缺省等值，A1 同族）。

/**
 * 迟到证据假后端（bing 免 key，链 map 内替换脚本化后端）：
 * e-a 挂起至条目预算中止后 reject（reject 时按参数决定是否 markPostConnectPhase）；
 * 其余条目立即成功。reject 落点在 raceEntry 已按 timeout 收敛之后（FB-003 迟到结果面），
 * 链必须忽略其结果/错误本体，仅回收相位证据（受控时钟下确定性：abort 派发排微任务在前）。
 */
function makeLateEvidenceBackend({ markLate, otherCode }) {
  const calls = [];
  return {
    type: "bing",
    calls,
    callCount: (id) => (id ? calls.filter((c) => c.entryId === id).length : calls.length),
    async search(ctx) {
      calls.push({ entryId: ctx.entry.id, budgetMs: ctx.budgetMs });
      if (ctx.entry.id !== "e-a") {
        if (otherCode) throw Object.assign(new Error("合成失败"), { code: otherCode });
        return { sources: makeSources(1) };
      }
      await new Promise((resolve) => {
        if (ctx.signal.aborted) return resolve();
        ctx.signal.addEventListener("abort", resolve, { once: true });
      });
      const err = new Error("synthetic #197 late settle after in-flight timeout");
      if (markLate) {
        err.code = ENTRY_CODES.TIMEOUT; // 已分类（生产形：后端/传输归因后标记）
        markPostConnectPhase(err);
      } else {
        err.name = "AbortError"; // 无码无标记（= 现状假 hang 迟到形/真实环境「拿不准」形）
      }
      throw err;
    },
  };
}

test(`${CLAUSES} M4-a：post-connect 迟到证据 → TIMEOUT 注记（attempts 追加键+文案、warn 事件带注记）；FB-003 迟到结果无副作用（不重发、不重归因）`, async (t) => {
  // 失败终态形：e-a 挂起→预算到期→迟到 reject 携 post-connect 标记；e-b 分类失败 → 读 attempts。
  const h1 = await h(t, {
    entries: [makeEntry({ id: "e-a", type: "bing", name: "条目甲" }), makeEntry({ id: "e-b", type: "bing", name: "条目乙" })],
    timeoutMs: 20000,
    steps: {},
  });
  h1.deps.backends.set("bing", makeLateEvidenceBackend({ markLate: true, otherCode: ENTRY_CODES.NETWORK }));
  const err = await h1.runToError(h1.search());
  const a = err.details.attempts.find((x) => x.entryId === "e-a");
  assert.equal(a.code, ENTRY_CODES.TIMEOUT, "码恒 ENTRY_TIMEOUT（零新增公开码）");
  assert.equal(a.reason, `${TIMEOUT_BASE(10000)}；${NOTE}`, "attempts 归因=原 TIMEOUT 文案逐字+「；」+注记（可辨且兼容旧消费者）");
  assert.equal(a.billingNote, true, "attempts 追加计费布尔键（消费面容忍追加键）");
  assert.equal(h1.deps.backends.get("bing").callCount("e-a"), 1, "迟到证据不触发重发（FB-003 迟到结果纪律：忽略本体）");
  const fails = h1.logCapture.entries.filter((e) => e.message === "search-chain 条目失败");
  const warnA = fails.find((e) => e.rest[0].entryId === "e-a");
  assert.equal(warnA.rest[0].code, ENTRY_CODES.TIMEOUT);
  assert.equal(warnA.rest[0].billingNote, NOTE, "warn 事件带计费注记（host 日志面）");
});

test(`${CLAUSES} M4-b：无证据迟到（无码 AbortError，= 现状假 hang/真实拿不准）→ 零注记，TIMEOUT 文案逐字节不变`, async (t) => {
  const h2 = await h(t, {
    entries: [makeEntry({ id: "e-a", type: "bing", name: "条目甲" }), makeEntry({ id: "e-b", type: "bing", name: "条目乙" })],
    timeoutMs: 20000,
    steps: { "e-b": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成失败" })] },
  });
  // 标准脚本化 hang 后端（e-a 默认挂起=零证据迟到）
  const e = await h2.runToError(h2.search());
  const a = e.details.attempts.find((x) => x.entryId === "e-a");
  assert.equal(a.code, ENTRY_CODES.TIMEOUT);
  assert.equal(a.reason, TIMEOUT_BASE(10000), "无证据=旧文案逐字节不变（保守假阴性方向）");
  assert.equal("billingNote" in a, false, "无证据不得带计费键");
  const warns = h2.logCapture.entries.filter((x) => x.message === "search-chain 条目失败" && x.rest[0].entryId === "e-a");
  assert.equal(warns.length, 1);
  assert.deepEqual(Object.keys(warns[0].rest[0]), ["entryId", "type", "code"], "warn 事件形状零变化（无追加键）");
});

test(`${CLAUSES} M4-c：带内 TIMEOUT×{标记→注记, 未标记可证 connect→零注记}`, async (t) => {
  for (const marked of [true, false]) {
    const h1 = await h(t, {
      entries: [makeEntry({ id: "e-a", type: "bing", name: "条目甲" }), makeEntry({ id: "e-b", type: "bing", name: "条目乙" })],
      timeoutMs: 20000,
      steps: { "e-b": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成失败" })] },
    });
    h1.deps.backends.set("bing", {
      type: "bing",
      async search(ctx) {
        if (ctx.entry.id !== "e-a") throw Object.assign(new Error("合成失败"), { code: ENTRY_CODES.NETWORK });
        const err = Object.assign(new Error("synthetic in-band timeout"), {
          code: ENTRY_CODES.TIMEOUT,
          // 未标记格 = 可证 connect 生产形（undici ConnectTimeoutError cause 链族，transport 不标记）
          cause: { name: "ConnectTimeoutError", code: "UND_ERR_CONNECT_TIMEOUT" },
        });
        throw marked ? markPostConnectPhase(err) : err;
      },
    });
    const e = await h1.runToError(h1.search());
    const a = e.details.attempts.find((x) => x.entryId === "e-a");
    assert.equal(a.code, ENTRY_CODES.TIMEOUT, "零新增公开码");
    if (marked) {
      assert.equal(a.reason, `${TIMEOUT_BASE(10000)}；${NOTE}`, "带内 post-connect 标记 TIMEOUT → 注记");
      assert.equal(a.billingNote, true);
    } else {
      assert.equal(a.reason, TIMEOUT_BASE(10000), "可证 connect（未标记）→ 零注记（PX-004 语义：查询未提交供应商）");
      assert.equal("billingNote" in a, false);
    }
  }
});

test(`${CLAUSES} M4-d：host-log 兼容——注记文本无 URL/@ 形态，经 deriveHostLog 脱敏面原样通过（attempts/事件追加键零破坏）`, async () => {
  const { deriveHostLog } = await import("../src/host-log.js");
  assert.doesNotMatch(NOTE, /:\/\/|@/, "注记文本自身零 URL/凭据形态");
  const lines = [];
  const ctx = { logger: { warn: (...xs) => lines.push(xs.map((x) => (typeof x === "object" && x !== null ? JSON.stringify(x) : String(x))).join(" ")) } };
  const derived = deriveHostLog(ctx, { name: "search-chain" });
  derived("warn", "search-chain 条目失败", { entryId: "e-a", type: "bing", code: ENTRY_CODES.TIMEOUT, billingNote: NOTE });
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes(NOTE), "脱敏通道不吞注记（普通中文文本零改写）");
});

// ─── M5 面板「最小预算（毫秒）」字段（编辑器 SET-006 家族位）────────────────────────────
// #233：全族零改动保留——三段式行/placeholder/提交门/locked 家族位零动（settings-ui.md #233
// 修订注）；唯一新增面=标签右侧「?」披露，其装架在 fb-233-budget-reserve.test.js B1。

function panelState(entries) {
  const base = makeSettingsState();
  return makeSettingsState({ user: { ...base.user, entries } });
}

test(`${CLAUSES} M5-a：编辑器字段在场（名称/凭据字段家族位）；缺省回显=空串；placeholder=留空禁用语义；非锁定可交互`, async () => {
  await withEnv(panelState([{ id: "e1", type: "bing", name: "甲", enabled: true }]), async () => {
    const view = await loadSection("ft197-p-a");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    const f = one(tree, ROLE.field, { field: "minBudgetMs" });
    assert.equal(f.props.value, "", "缺省回显=空（禁用态）");
    assert.match(String(f.props.placeholder), /留空/, "placeholder 明示「留空=禁用」语义");
    assert.equal(f.props.disabled, false, "非锁定可交互");
    assert.match(allNodes(tree).flatMap((n) => (Array.isArray(n.children) ? n.children : [])).filter((c) => typeof c === "string").join(""), /最小预算（毫秒）/, "label=「最小预算（毫秒）」");
  });
});

test(`${CLAUSES} M5-b：填 13000 提交 → 单条目行 minBudgetMs=13000（数值化，非字符串）；其余字段零变化；零凭据写零出站`, async () => {
  await withEnv(panelState([{ id: "e1", type: "bing", name: "甲", enabled: true }]), async ({ fetchStub }) => {
    const view = await loadSection("ft197-p-b");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    await act(view, () => fire(one(tree, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "13000" } }));
    tree = await settle(view);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 1, "恰一次 settings/mutate");
    const applied = applyOps({ entries: [{ id: "e1", type: "bing", name: "甲", enabled: true }] }, mutates[0].body.payload.args.ops);
    const row = applied.entries.find((e) => e.id === "e1");
    assert.equal(row.minBudgetMs, 13000, "数值化落盘（number，非 \"13000\"）");
    assert.equal(row.name, "甲", "编辑字段零变化");
    assert.equal(fetchStub.credentialCalls().length, 0, "零凭据写");
  });
});

test(`${CLAUSES} M5-c：回显存量值；清空提交=键省略（禁用）；编辑他字段（名称）不清本键`, async () => {
  await withEnv(panelState([{ id: "e1", type: "bing", name: "甲", enabled: true, minBudgetMs: 13000 }]), async ({ fetchStub }) => {
    const view = await loadSection("ft197-p-c");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    assert.equal(one(tree, ROLE.field, { field: "minBudgetMs" }).props.value, "13000", "存量值回显");
    // 编辑名称不清 minBudgetMs（未触碰=原样保留，他表单保存护栏）。
    await act(view, () => fire(one(tree, ROLE.field, { field: "name" }), "onChange", { target: { value: "乙" } }));
    tree = await settle(view);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    let applied = applyOps({ entries: [{ id: "e1", type: "bing", name: "甲", enabled: true, minBudgetMs: 13000 }] }, fetchStub.mutates()[0].body.payload.args.ops);
    assert.equal(applied.entries.find((e) => e.id === "e1").minBudgetMs, 13000, "编辑他字段不得清 minBudgetMs（单条目最小 diff）");
    // 清空 → 省略键。
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    await act(view, () => fire(one(tree, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "" } }));
    tree = await settle(view);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    applied = applyOps({ entries: [{ id: "e1", type: "bing", name: "乙", enabled: true, minBudgetMs: 13000 }] }, fetchStub.mutates()[1].body.payload.args.ops);
    assert.equal("minBudgetMs" in applied.entries.find((e) => e.id === "e1"), false, "清空=键省略（默认值不落盘）");
  });
});

test(`${CLAUSES} M5-d：非法输入（0/abc/负数）→ 提交钮禁用 + 门错误含「正整数毫秒」；零 mutate`, async () => {
  await withEnv(panelState([{ id: "e1", type: "bing", name: "甲", enabled: true }]), async ({ fetchStub }) => {
    const view = await loadSection("ft197-p-d");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    await act(view, () => fire(one(tree, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "0" } }));
    tree = await settle(view);
    assert.equal(one(tree, ROLE.editorSubmit).props.disabled, true, "非法值禁提交（既有实时门族）");
    const errNode = one(tree, ROLE.saveError);
    const errText = [errNode.children.flat().map(String).join(""), ...byRole(tree, ROLE.saveError).flatMap((n) => allNodes(n).flatMap((x) => (Array.isArray(x.children) ? x.children : []).filter((c) => typeof c === "string")))].join("|");
    assert.match(errText, /正整数毫秒|无法提交：配置校验未通过/, "门错误文案呈现（字段族 throw 分叉转 issues）");
    assert.match(errText, /minBudgetMs/, "错误定位到字段");
    assert.equal(fetchStub.mutates().length, 0, "零 mutate");
  });
});

test(`${CLAUSES} M5-e：locked 家族位——提交在途（editorBusy）字段 disabled，二次拨动零追加 mutate（既有 busy 门复用，零新增写语义）`, async () => {
  const st = panelState([{ id: "e1", type: "bing", name: "甲", enabled: true }]);
  st.deferMutate = true;
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("ft197-p-e");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.edit, { entryId: "e1" });
    await act(view, () => fire(one(tree, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "13000" } }));
    tree = await settle(view);
    tree = await click(view, tree, ROLE.editorSubmit);
    const busyTree = await settle(view);
    assert.equal(one(busyTree, ROLE.field, { field: "minBudgetMs" }).props.disabled, true, "在途=disabled（locked=model.busy||editorBusy 同款家族位）");
    await act(view, () => fire(one(busyTree, ROLE.field, { field: "minBudgetMs" }), "onChange", { target: { value: "999" } }));
    await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "在途二次拨动零追加 mutate（lockRef 门共用）");
    fetchStub.releaseMutate();
    await settle(view);
  });
});

// ─── M6 终态汇总与护栏 ─────────────────────────────────────────────────────────────────

test(`${CLAUSES} M6-a（#233 翻正）：50000 大保底——有效总预算抬升 50000、汇总句零「另有」注；旧「跳过计数行+skip 行首位」面退役`, async (t) => {
  const h1 = await h(t, {
    entries: [
      makeEntry({ id: "e-a", type: "bing", name: "条目甲", minBudgetMs: 50000 }),
      makeEntry({ id: "e-b", type: "bing", name: "条目乙" }),
    ],
    timeoutMs: 10000,
    steps: {},
  });
  // #233：e-a 不再被门槛跳过——链起点抬升有效总预算 max(10000,50000)=50000（info 事件 10000/50000/50000），
  // e-a 以 50000+floor(0/2) 满窗到期 TIMEOUT，remaining=0 停发 e-b。红态：旧链 e-a skip 行在 attempts
  // 首位、e-b 以 10000 挂起到期、汇总句带「另有 1 条目因条目预算下限零出站跳过」。
  const err = await h1.runToError(h1.search());
  expectRaise(h1, { timeoutMs: 10000, sum: 50000, effective: 50000, label: "M6-a" });
  assert.equal(err.code, "CHAIN_BUDGET_EXHAUSTED", "终态=总预算耗尽（既有码复用）");
  assert.equal(h1.ctxFor("e-a").budgetMs, 50000, "e-a 实得 = 50000 + floor((50000−50000)/2) = 50000");
  assert.equal(h1.executionCount("e-b"), 0, "e-a 满窗到期停发——e-b 零执行（旧链 e-b 以 10000 挂起红证）");
  assert.equal(err.details.attempts.length, 1, "attempts 仅 e-a 一行（skip 行退役）");
  assert.equal(err.details.attempts[0].code, ENTRY_CODES.TIMEOUT, "首行=e-a TIMEOUT（旧链此处为 skip 行红证）");
  assert.equal(
    err.message,
    "总预算 50000ms 已耗尽且未获得有效来源（见 details.attempts 的逐条原因）",
    "汇总句逐字=既有模板＋有效总预算值（N-3）——「另有 N 条目…」跳过计数注退役",
  );
  assertNoSkipFace(h1, err, null);
});

test(`${CLAUSES} M6-b：BUDGET_EXHAUSTED 无跳过 → 汇总文案逐字不变（注记仅跳过在场时追加）`, async (t) => {
  const h1 = await h(t, {
    entries: [makeEntry({ id: "e-a", type: "bing", name: "条目甲" })],
    timeoutMs: 5000,
    steps: {},
  });
  const err = await h1.runToError(h1.search());
  assert.equal(err.code, "CHAIN_BUDGET_EXHAUSTED");
  assert.equal(err.message, "总预算 5000ms 已耗尽且未获得有效来源（见 details.attempts 的逐条原因）", "零跳过=旧文案逐字节（#120 同款呈现零回归钉）");
});

// ─── M7 真 assertWebError 防回归格（#233 翻正；原格 lead 审阅指令 2，PR#35 widen 先例史）────
// 原格（史实入账）：此前各格手工断言 attempts；本格走 helpers 真面——attempts 含 SKIPPED_MIN_BUDGET
// 行必须被 ALLOWED_ATTEMPT_CODES 放行，先红（未 widen 的 contract.js）后绿（widen 后），
// 证明 widen 必要性（Refs #195/#197，lead 同判 PR#35 裁决补充）。
// #233：门槛门退役后新链不再生成 skip 行——本格翻正为「保底满窗到期终态走真 assertWebError 全形状
// 断言」；ALLOWED_ATTEMPT_CODES 允许集保留 SKIPPED_MIN_BUDGET 成员（helpers 零改动=呈现/历史流水
// 投影判据，fb-233 B3 同款），「新链零生成」事实由 assertNoSkipFace 钉。

test(`${CLAUSES} M7（#233 翻正）：首条 100000 保底满窗到期——真 assertWebError 断言 BUDGET_EXHAUSTED＋attempts 仅 [e-a TIMEOUT]；后续条目零执行`, async (t) => {
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 100000 }),
      keyedEntry("e-b", "tavily", "条目乙"),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b"),
    steps: { "e-b": [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成网络失败" })] },
  });
  const err = await h1.runToError(h1.search());
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [{ entryId: "e-a", code: ENTRY_CODES.TIMEOUT }],
  });
  assert.equal(h1.executionCount("e-b"), 0, "e-a 满窗到期停发（旧链 e-a skip＋e-b NETWORK 命中本钉红证）");
  expectRaise(h1, { timeoutMs: 30000, sum: 100000, effective: 100000, label: "M7" });
  assertNoSkipFace(h1, err, null);
});

// ─── 变异自检记录（#176：实现期执行，结果入账交付记录，不常驻断言）────────────────────
// 【#197 时代史实】MUT-1 门判据 `budgetMs < minBudgetMs` 翻转为 `<=` → M2-e 红（边界发出被吞成跳过）；
//   MUT-2 注记条件 isPostConnectPhase(...) 取反 → M4-c「可证 connect 零注记」格红。两格均如期红→复原。
//   （MUT-1 所变异之门槛门已随 #233 退役；#233 新链变异自证清单见 fb-233-budget-reserve.test.js 文件头。）
// 【#233 装架轮（本分支）】变异面移由实现 PR 执行；Oracle 侧交付记录=文件头红/绿清单＋实测计数。
