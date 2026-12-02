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

// ─── M0 常量面（单一事实源 src/constants.js）──────────────────────────────────────────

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

test(`${CLAUSES} M2-a：首腿跳过——零出站（适配器 0 次）+ 不读凭据（resolve 探针）+ skip 行归因 + 后续条目照常命中`, async (t) => {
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
  // 凭据读取探针：零出站=该条目 ref 绝不进 resolve。
  const resolved = [];
  const orig = h1.credentials.resolve.bind(h1.credentials);
  h1.credentials.resolve = async (ref) => { resolved.push(ref); return orig(ref); };
  const value = await h1.runToValue(h1.search());
  assert.equal(h1.executionCount("e-a"), 0, "被跳过条目适配器零调用（零出站）");
  assert.equal(h1.transport.openCount(), 1, "transport 只开成功条目一个句柄（e-b 一个；e-c 未及）");
  assert.ok(!resolved.includes(refOf("e-a")), "零出站条目不读凭据（CFG-002 只读实际尝试者）");
  assert.ok(resolved.includes(refOf("e-b")), "后续条目凭据正常解析");
  assert.equal(value.sources.length, 1, "跳过不阻断后续命中（FB-001）");
});

test(`${CLAUSES} M2-a2：全部条目被下限跳过——空成功终态（返回形不加键）+ 全链零出站零凭据 + 每条目 warn 跳过事件（ALL_KEYS_MISSING 误报护栏）`, async (t) => {
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 100000 }),
      keyedEntry("e-b", "tavily", "条目乙", { minBudgetMs: 100000 }),
      keyedEntry("e-c", "tavily", "条目丙", { minBudgetMs: 100000 }),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b", "e-c"),
  });
  const resolved = [];
  const orig = h1.credentials.resolve.bind(h1.credentials);
  h1.credentials.resolve = async (ref) => { resolved.push(ref); return orig(ref); };
  // 全部条目 minBudgetMs 超各自分配 → 全跳过：空成功终态（无失败可言）+ 三条 skip 行经日志承载。
  // （ALL_KEYS_MISSING 误报护栏：全部跳过但零缺凭据 → 绝不得报「因缺少必要凭据被跳过」。）
  const value = await h1.runToValue(h1.search());
  assert.deepEqual({ sources: value.sources, truncated: value.truncated }, { sources: [], truncated: false }, "全跳过=空成功终态（FB-003 零预算沉默项同族；返回形不加键）");
  assert.equal(h1.executionCount(), 0, "全链零出站");
  assert.deepEqual(resolved, [], "全链零凭据读取");
  const warns = h1.logCapture.entries.filter((e) => e.message === "search-chain 条目零出站跳过");
  assert.equal(warns.length, 3, "每跳过条目一条 warn 日志事件（attempts 不在空成功返回形内，可见性由日志承载）");
  assert.deepEqual(warns.map((e) => e.rest[0].code), [SKIP_CODE, SKIP_CODE, SKIP_CODE], "日志归因码=SKIPPED_MIN_BUDGET");
});

test(`${CLAUSES} M2-b：中腿跳过——失败→跳过→命中；attempts 序= [fail, skip]；skip 文案与 TIMEOUT 文案可辨；成功首行含预算下限要素`, async (t) => {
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
  const value = await h1.runToValue(h1.search());
  assert.equal(h1.executionCount("e-b"), 0, "中腿零出站");
  assert.equal(h1.executionCount("e-c"), 1, "跳过后链继续下一启用条目");
  // 成功首行 issues：fail 行 + skip 行（预算下限要素，不得渲染成「缺少凭据」形）。
  assert.match(value.content ?? "", /预算下限跳过/, "content 首行含预算下限跳过要素");
  assert.doesNotMatch(value.content ?? "", /「条目乙」缺少凭据/, "min-budget 跳过不得复用缺凭据措辞");
  assert.match(value.content ?? "", /「条目甲」/, "失败条目要素照旧（FB-002/POOL-006 首行零回归）");
});

test(`${CLAUSES} M2-c：末腿跳过 + 失败终态——attempts=[fail,fail,skip]；skip 行 shape（entryId/entryType/entryName/code/reason）；终态 UPSTREAM_FAILURES（failed=2 非跳过计数）`, async (t) => {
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
  assert.equal(err.name, "WebError");
  const attempts = err.details.attempts;
  assert.deepEqual(attempts.map((a) => a.code), [ENTRY_CODES.NETWORK, ENTRY_CODES.RATE_LIMITED, SKIP_CODE], "skip 行入 attempts、码=SKIPPED_MIN_BUDGET、不进失败码族位置可辨");
  const skip = attempts[2];
  assert.deepEqual({ entryId: skip.entryId, entryType: skip.entryType, entryName: skip.entryName }, { entryId: "e-c", entryType: "tavily", entryName: "条目丙" }, "skip 行 shape 同 recordFailure 面（attemptOf 复用）");
  assert.match(skip.reason, /预算 30000ms/, "归因含分配预算值 X");
  assert.match(skip.reason, /100000/, "归因含条目下限值 Y");
  assert.match(skip.reason, /零出站跳过/, "归因含「零出站跳过」要素");
  assert.doesNotMatch(skip.reason, /条目超时：未在其预算/, "与 TIMEOUT 失败文案可辨（Issue 验收：新归因文案）");
  assert.ok(!Object.values(ENTRY_CODES).includes(SKIP_CODE), "skip 码不属于 ENTRY_CODES 失败分类（FB-001 同款：跳过≠失败）");
  // 终态计数：failed 只计两条失败；skip 不推 failed——错误面仍是 UPSTREAM_FAILURES 族文案。
  assert.match(err.message, /尝试过的条目均失败或被跳过/, "终态汇总文案（跳过已在其语义内）");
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

test(`${CLAUSES} M2-e：边界 budgetMs === minBudgetMs → 发出（判据是 < 不是 ≤）`, async (t) => {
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

test(`${CLAUSES} M2-g：FB-003 budgetMs<=0 先判面优先——0 预算条目即便带 minBudgetMs 也无 skip 记录（不计入 attempts 面逐字不变）；1ms==1ms 边界仍发出`, async (t) => {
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
  assert.equal(h1.executionCount("e-a"), 0, "floor(1/2)=0 → FB-003 静默 continue（既有面）");
  assert.equal(h1.executionCount("e-b"), 1, "floor(1/1)=1 与 min=1 相等 → 发出（边界含）");
  assert.equal(h1.transport.openCount(), 1, "0 预算条目连 transport.open 都不发生");
});

// ─── M3 FB-003 均分交互（跳过不重排预算——裁决与公式原文一致）──────────────────────────
//
// 裁决依据（docs/specs/draft/fallback.md FB-003 原文）：
//   「每个条目开始时，按当时剩余时间除以『该条目及其之后的启用条目数』分配本次预算」
//   「跳过或提前结束带来的余量分配给后续条目」。
// 分母按启用条目逐轮重算、与「本条目是否会被跳过」无关：跳过条目自身的分配份额（floor）从不
// 预支、也不回收——它没有消耗时间（零出站、零凭据读取、受控时钟零前进），剩余时间原样流向
// 后续条目，这正是 FB-003「跳过带来的余量分配给后续条目」的既有语义（FB-001 键缺失跳过同款
// 先例：其跳过同样不改公式）。因此本包对 FB-003 公式本体零改动，M3 仅为消费面钉：
//   · 被跳过条目仍按公式取值并被门拒绝（分配可见性在 attempts/日志）；
//   · 后续条目 ctx.budgetMs = 无跳过情形下的同一公式值（不因跳过重排、不提前复算分母）；
//   · 跳过零耗时（时钟不前进）。

test(`${CLAUSES} M3-a：跳过不回流预算——后续条目预算=公式原面（30000：跳过腿 10000 拒→中腿 floor(30000/2)=15000→末腿 floor(25000/1)=25000）；跳过零耗时`, async (t) => {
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
  const start = h1.clock.now();
  await h1.runToValue(h1.search());
  assert.equal(h1.ctxFor("e-b").budgetMs, 15000, "中腿=floor(30000/2)：跳过零耗时不抬高其预算（拒绝「跳过→余量回流抬高」误读）");
  assert.equal(h1.ctxFor("e-c").budgetMs, 25000, "末腿=floor(剩余25000/1)：FB-003 余量流向后续条目的既有面");
  assert.equal(h1.executions()[0].entryId, "e-b", "首个实际执行记录=e-b（e-a 零执行）");
  assert.equal(h1.executions()[0].at - start, 0, "跳过零耗时：受控时钟不因门前进");
});

test(`${CLAUSES} M3-b：成功首行 skip 要素文案钉（min-budget 跳过专属措辞，键缺失「缺少凭据」措辞零回归）`, async (t) => {
  const h1 = await h(t, {
    entries: [
      keyedEntry("e-a", "tavily", "条目甲", { minBudgetMs: 100000 }),
      keyedEntry("e-b", "tavily", "条目乙"),
    ],
    timeoutMs: 30000,
    credentialRefs: refsFor("e-a", "e-b"),
    steps: { "e-b": [stepSuccess({ sources: makeSources(1), content: "正文" })] },
  });
  const value = await h1.runToValue(h1.search());
  const firstLine = String(value.content).split("\n")[0];
  assert.match(firstLine, /已由「条目乙」返回结果/, "成功首行主句零回归");
  assert.match(firstLine, /「条目甲」预算下限跳过（.*100000/, "min-budget 跳过要素=「预算下限跳过」+下限值");
});

// ─── M4 在途超时计费归属注记（post-connect 证据链复用）────────────────────────────────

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

test(`${CLAUSES} M6-a：CHAIN_BUDGET_EXHAUSTED 且存在预算下限跳过 → 汇总一行明示计数（Issue #197 验收）`, async (t) => {
  const h1 = await h(t, {
    entries: [
      makeEntry({ id: "e-a", type: "bing", name: "条目甲", minBudgetMs: 50000 }),
      makeEntry({ id: "e-b", type: "bing", name: "条目乙" }),
    ],
    timeoutMs: 10000,
    steps: {},
  });
  const err = await h1.runToError(h1.search()); // e-a 跳过；e-b 预算 10000 挂起→TIMEOUT→总预算耗尽
  assert.equal(err.code, "CHAIN_BUDGET_EXHAUSTED", "终态=总预算耗尽（既有码复用）");
  assert.match(err.message, /另有 1 条目因条目预算下限零出站跳过/, "耗尽汇总带跳过计数行");
  assert.equal(err.details.attempts[0].code, SKIP_CODE, "skip 行在 attempts 首位（顺序=链序）");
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

// ─── M7 真 assertWebError 防回归格（lead 审阅指令 2；PR#35 SKIPPED_NO_KEY widen 同款先例）──
// 此前各格手工断言 attempts（helpers 不在原 write scope）；本格走 helpers 真面：
// attempts 含 SKIPPED_MIN_BUDGET 行必须被 ALLOWED_ATTEMPT_CODES 放行——先红（未 widen 的
// contract.js）后绿（widen 后），证明 widen 必要性（Refs #195/#197，lead 同判 PR#35 裁决补充）。

test(`${CLAUSES} M7：首条预算下限跳过＋后续失败致 WebError 终态——真 assertWebError 全形状断言放行 SKIPPED_MIN_BUDGET 行`, async (t) => {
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
    code: CHAIN_CODES.UPSTREAM_FAILURES,
    attempts: [
      { entryId: "e-a", code: SKIP_CODE },
      { entryId: "e-b", code: ENTRY_CODES.NETWORK },
    ],
  });
});

// ─── 变异自检记录（#176：实现期执行，结果入账交付记录，不常驻断言）────────────────────
// MUT-1 门判据 `budgetMs < minBudgetMs` 翻转为 `<=` → 预期 M2-e 红（边界发出被吞成跳过）。
// MUT-2 注记条件 isPostConnectPhase(...) 取反 → 预期 M4-c「可证 connect 零注记」格红（恐吓性误注）。
// 执行记录见交付报告；两格均如期红→复原后全绿。
