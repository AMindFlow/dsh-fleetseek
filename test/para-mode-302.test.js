// Refs #302 — WP-B「并行调度＋合并层」先红测试族之一：PARA-001 模式与并行池（本文件＝反向锁定族＋常量在场）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-001（模式与并行池）/PARA-005（PARA_CANCELLED 定性）；
// 消费侧口径：parallel 脏值（非 "off"|"auto"|"always" 三值之一的盘上形态）视同 off，绝不断链
// （#197 消费侧脏值口径同族；不依赖 WP-C 读写校验——「消费侧防御」独立成立）。
//
// ─── 基线字面来源与锁定方向（#233 A1 家族同款钉法）─────────────────────────────────────────
// 本文件「反向锁定族」的期望值＝v-current（parallel 未实现形态，feat/parallel-search-302 装架基线
// 10a47fa 探针实测）串行行为的**显式字面固化**：三条目链出站 [e1,e2,e3]、逐条目预算 [3000,4450,8700]
// （timeoutMs 9000，FB-003 全缺省 floor(remaining/r)：floor(9000/3)=3000 → floor(8900/2)=4450 → 8700）、
// content 接管提示全串、全败终态 attempts 全串、全停用 CHAIN_NOT_CONFIGURED、全缺 key CHAIN_KEYS_MISSING。
// 六形态（省略/"off"/脏值 "yes"/1/null/"auto"）在 v-current 下与省略态**逐字节一致**（探针实测 JSON 全等）。
// → 这些格**当前即绿**（如实登记非先红——反向锁定基线钉）；parallel 实现绿后仍须逐字节保持＝真锁定。
// → 本文件唯一先红面＝③ PARA_CANCELLED 常量在场（红源：src/constants.js 未导出该常量）。
// ⚠ auto 格整合轮更新（2026-12-15，WP-B 接线落地）：auto 入值域后本 fixture 查询（harness 缺省
//   DEFAULT_QUERY）经 classifyAutoRoute 命中 default-serial → 走现行串行路径，与 off 态逐字节等值
//   主张不变（断言零改动，仅语义标签更新）；auto 规则矩阵面归 para-route-302。
//
// 矩阵归属注（本文件不含、非缺位）：池构成/上限截断并发格＝para-mode 族 C2 段（deferred 并发门方案已探明：
// backend seam 包 deferred promise，enter/settle 事件流证「两请求任一响应前都在场」，现行串行只 enter:e1
// 即挂起→自然红不挂死）；auto 规则格＝para-route-302；预算/取消细化＝para-budget-302；
// PARA-001 验收④读写双向校验＝para-config-gate-302（WP-C）。
import test from "node:test";
import assert from "node:assert/strict";
import * as constantsMod from "../src/constants.js";
import { createSearchChain } from "../src/search.js";
import { CHAIN_CODES, ENTRY_CODES, makeEntry, makeSources } from "./helpers/contract.js";
import { createChainHarness } from "./helpers/chain-harness.js";
import { refOf, refsFor } from "./helpers/search-oracle.js";
import { stepSuccess, stepEmpty, stepFail } from "./helpers/fake-backend.js";

// ─── 三条目基线装置（v-current 探针实测固化，#302）─────────────────────────────────────────

function baseEntries() {
  return [
    makeEntry({ id: "e1", type: "tavily", name: "条目一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "条目二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "条目三" }), // bing 免 key 类型（KEY_ENV_BY_TYPE 无）
  ];
}

/** 成功链脚本：e1 网络失败 100ms → e2 明确空 200ms → e3 成功 2 源（FB-002 接管提示形）。 */
const STEPS_SUCCESS = {
  e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 100 })],
  e2: [stepEmpty({ consumeMs: 200 })],
  e3: [stepSuccess({ sources: makeSources(2, "https://locked-host.invalid/doc") })],
};

/** 全败链脚本：e1 网络失败 → e2 空 → e3 响应异常（FB-004 UPSTREAM_FAILURES 形）。 */
const STEPS_ALLFAIL = {
  e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 100 })],
  e2: [stepEmpty({ consumeMs: 200 })],
  e3: [stepFail({ code: ENTRY_CODES.BAD_RESPONSE, consumeMs: 300 })],
};

/** v-current 基线字面（探针实测；六形态逐字节一致）。 */
const BASE_OUTBOUND = ["e1", "e2", "e3"];
const BASE_BUDGETS = [
  { entryId: "e1", budgetMs: 3000 },
  { entryId: "e2", budgetMs: 4450 },
  { entryId: "e3", budgetMs: 8700 },
];
const BASE_SUCCESS_RESULT = {
  sources: [
    { url: "https://locked-host.invalid/doc?n=1", title: "合成来源 1", snippet: "合成片段 1" },
    { url: "https://locked-host.invalid/doc?n=2", title: "合成来源 2", snippet: "合成片段 2" },
  ],
  truncated: false,
  content: "已由「条目三」返回结果（此前「条目一」网络失败）",
};
const BASE_ALLFAIL_ATTEMPTS = [
  {
    entryId: "e1",
    entryType: "tavily",
    entryName: "条目一",
    code: "ENTRY_NETWORK",
    reason: "直连网络失败：请检查条目「条目一」所在网络的可达性",
  },
  {
    entryId: "e3",
    entryType: "bing",
    entryName: "条目三",
    code: "ENTRY_BAD_RESPONSE",
    reason: "上游响应异常：响应无法按该条目的适配规格解析",
  },
];
const BASE_NOKEY_ATTEMPTS = [
  {
    entryId: "n1",
    entryType: "tavily",
    entryName: "缺一",
    code: "SKIPPED_NO_KEY",
    reason: "缺少凭据：TAVILY_API_KEY 未配置（条目引用、环境变量与 DSH 托管记录均未提供）",
  },
  {
    entryId: "n2",
    entryType: "openai",
    entryName: "缺二",
    code: "SKIPPED_NO_KEY",
    reason: "缺少凭据：OPENAI_API_KEY 未配置（条目引用、环境变量与 DSH 托管记录均未提供）",
  },
];

function noKeyEntries() {
  return [
    makeEntry({ id: "n1", type: "tavily", name: "缺一", credentialRef: refOf("n-missing-302-a") }),
    makeEntry({ id: "n2", type: "openai", name: "缺二", credentialRef: refOf("n-missing-302-b") }),
  ];
}
function disabledEntries() {
  return [makeEntry({ id: "d1", type: "tavily", name: "停用一", credentialRef: refOf("d1"), enabled: false })];
}

/** 跑一链：返回 { openOrder, budgets, settled }（settled 同 harness runUntilSettled 形）。 */
async function runChain({ steps, extraConfig, entries, ids }) {
  const h = createChainHarness(createSearchChain, {
    entries,
    timeoutMs: 9000,
    steps,
    credentialRefs: refsFor(...ids),
    ...(extraConfig !== undefined ? { extraConfig } : {}),
  });
  const settled = await h.runUntilSettled(h.search());
  return {
    openOrder: [...h.transport.openedEntryIds],
    budgets: h.executions().map((c) => ({ entryId: c.entryId, budgetMs: c.budgetMs })),
    settled,
  };
}

const MODE_FORMS = [
  { label: "省略（缺省不实体化）", cfg: undefined },
  { label: '显式 "off"', cfg: "off" },
  { label: '脏值 "yes"', cfg: "yes" },
  { label: "脏值 1", cfg: 1 },
  { label: "脏值 null", cfg: null },
  { label: '"auto"（本查询命中 default-serial=与 off 逐字节等值）', cfg: "auto", autoNote: true },
];

for (const form of MODE_FORMS) {
  const extra = form.cfg === undefined ? undefined : { parallel: form.cfg };
  test(
    `#302 PARA-001 ①反向锁定·parallel=${form.label}·四链形与 v-current 串行基线逐字节等值` +
      (form.autoNote ? "（auto 已接线：default-serial 判定，整合轮更新语义标签）" : "（基线来自 v-current）"),
    async () => {
      const base = { extraConfig: extra, entries: baseEntries(), ids: ["e1", "e2"] };

      // A. 成功链：出站序、逐条目预算序列、返回形（含 content 全串与键集合）。
      const ok = await runChain({ ...base, steps: STEPS_SUCCESS });
      assert.deepEqual(ok.openOrder, BASE_OUTBOUND, "出站顺序必须与 v-current 串行基线等值");
      assert.deepEqual(ok.budgets, BASE_BUDGETS, "逐条目预算序列必须与 v-current FB-003 分配等值");
      assert.equal(ok.settled.ok, true, "成功链须 resolve");
      assert.deepEqual(ok.settled.value, BASE_SUCCESS_RESULT, "返回形逐字节等值（FB-002 接管提示全串）");
      assert.deepEqual(Object.keys(ok.settled.value).sort(), ["content", "sources", "truncated"], "返回形零新增顶层键");

      // B. 全败链：WebError 终态码与 attempts 全串（含 e2 明确空不产 attempts 行的现行形）。
      const bad = await runChain({ ...base, steps: STEPS_ALLFAIL });
      assert.equal(bad.settled.ok, false, "全败链须 reject");
      assert.equal(bad.settled.error?.name, "WebError");
      assert.equal(bad.settled.error?.code, CHAIN_CODES.UPSTREAM_FAILURES);
      assert.deepEqual(bad.settled.error?.details?.attempts, BASE_ALLFAIL_ATTEMPTS, "attempts 全串等值");

      // C. 全停用空列表：FB-004 CHAIN_NOT_CONFIGURED 既有终态（并行注=终态判定逻辑零改动）。
      const off = await runChain({
        extraConfig: extra,
        steps: {},
        entries: disabledEntries(),
        ids: ["d1"],
      });
      assert.equal(off.settled.ok, false);
      assert.equal(off.settled.error?.code, CHAIN_CODES.NOT_CONFIGURED, "全停用走 CHAIN_NOT_CONFIGURED 既有码");
      assert.deepEqual(off.settled.error?.details?.attempts, [], "停用条目零记录（FB-001）");
      assert.deepEqual(off.openOrder, [], "全停用零出站");

      // D. 全缺 key：FB-004 CHAIN_KEYS_MISSING＋SKIPPED_NO_KEY attempts 全串、零出站。
      const noKey = await runChain({ extraConfig: extra, steps: {}, entries: noKeyEntries(), ids: [] });
      assert.equal(noKey.settled.ok, false);
      assert.equal(noKey.settled.error?.code, CHAIN_CODES.ALL_KEYS_MISSING, "全缺 key 走 CHAIN_KEYS_MISSING 既有码");
      assert.deepEqual(noKey.settled.error?.details?.attempts, BASE_NOKEY_ATTEMPTS, "SKIPPED_NO_KEY 全形态零改动");
      assert.deepEqual(noKey.openOrder, [], "缺 key 条目零出站（FB-001）");
    },
  );
}

// ─── ③ PARA_CANCELLED 常量在场与值面（src/constants.js；FB-004/FB-005 并行注＝非失败诊断标记）────

test("#302 PARA-005 常量在场·PARA_CANCELLED === \"PARA_CANCELLED\"（SKIPPED_* 同族形态）", () => {
  assert.ok("PARA_CANCELLED" in constantsMod, "src/constants.js 须导出 PARA_CANCELLED（共享契约先行，WP-B/C/D 共用）");
  assert.equal(constantsMod.PARA_CANCELLED, "PARA_CANCELLED", "值面字面冻结（PARA-005/PARA-007）");
});

test("#302 PARA-005 常量值面·PARA_CANCELLED 不入 ENTRY_CODES 亦不入 CHAIN_CODES（非失败分类）", () => {
  const value = constantsMod.PARA_CANCELLED;
  assert.equal(typeof value, "string", "须为字符串常量（现红源：常量未导出）");
  assert.ok(!Object.values(ENTRY_CODES).includes(value), "FB-005 八类封闭集不动——不入条目级失败分类码集");
  assert.ok(!Object.values(CHAIN_CODES).includes(value), "非链级终态码——不入 CHAIN_CODES");
});

// ─── ②并行路径格（C2 段；全部预期红，红源=src/search.js 无并行路径）────────────────────────
// 并发在场性纪律（任务书钉）：deferred promise 门证「两请求在任一响应前都已发出」——backend seam
//   每渠道进场即挂起，**不以完成顺序断言并发**；现行串行只会 enter 首渠道即挂起 → 断言干净落红、
//   不挂死（受控时钟下无 pending timers，runUntilSettled 之外测试自然结束）。
// 如实登记（非先红的语义重合格×2）：
//   · 池 1 条目直通格——v-current 即绿属直通语义重合（PARA-001「池只有 1 条目直接走现行单条目执行
//     流程，不建并行层」＝现行行为本身），并行接线后仍须绿；
//   · 空池终态格——PARA-004/FB-004 并行注「终态判定逻辑零改动」，v-current 串行同走 CHAIN_NOT_CONFIGURED，
//     接线后仍须逐字等值。
// 不在本段（归属注）：尾巴段 FB-003 分配式细化＝para-budget-302；标注行全串矩阵＝para-terminal-302；
//   SKIPPED_NO_KEY attempts 全串已由①族 D 格钉死，本段格只钉「零出站」可观察面。
import { flush } from "./helpers/clock.js";
// stepSuccess 已在文件头 import（勿重复声明）。

/** deferred 并发门：每渠道 search 进场后挂起，直到测试显式释放——并发在场性=enter 集，非完成序。 */
function createGate() {
  const deferred = new Map();
  const gate = {
    events: [],
    entered(id) {
      return gate.events.includes(`enter:${id}`);
    },
    wait(id) {
      return new Promise((resolve) => {
        deferred.set(id, resolve);
      });
    },
    release(id) {
      const resolve = deferred.get(id);
      deferred.delete(id);
      if (resolve) resolve();
    },
    releaseAll() {
      for (const id of [...deferred.keys()]) gate.release(id);
    },
  };
  return gate;
}

/** 门后端：search=记 enter→挂起→（释放后）记 settle→按 plan 成败返回。plan 未覆盖条目被调用即抛（防假通过）。 */
function createGateBackend(type, plan, gate) {
  return {
    type,
    async search(ctx) {
      const id = ctx.entry.id;
      gate.events.push(`enter:${id}`);
      await gate.wait(id);
      gate.events.push(`settle:${id}`);
      const p = plan[id];
      if (!p) throw new TypeError(`#302 门格：条目 ${id} 不在 plan（不应被调用）`);
      if (p.kind === "fail") {
        const err = new Error("合成网关失败（#302 并发门）");
        err.code = p.code ?? ENTRY_CODES.NETWORK;
        throw err;
      }
      return { sources: p.sources ?? [] };
    },
  };
}

function gateHarness({ entries, refIds, plan, gate, extraConfig }) {
  const h = createChainHarness(createSearchChain, {
    entries,
    timeoutMs: 9000,
    steps: {},
    credentialRefs: refsFor(...refIds),
    ...(extraConfig ? { extraConfig } : {}),
  });
  // backends 为运行时 get(type) 查询（search.js:822），建链后整体替换合法（探针已验证）。
  for (const type of new Set(entries.map((e) => e.type))) {
    h.deps.backends.set(type, createGateBackend(type, plan, gate));
  }
  return h;
}

const alwaysCfg = (extra = {}) => ({ parallel: "always", ...extra });

test("#302 PARA-001 ②池构成·always＋缺 key 条目：SKIPPED_NO_KEY 零出站＋他渠道成功终态（红源=无并行路径）", async () => {
  const gate = createGate();
  const plan = {
    p2: { kind: "fail", code: ENTRY_CODES.NETWORK },
    p3: { kind: "ok", sources: makeSources(2, "https://merged-host.invalid/doc") },
  };
  const h = gateHarness({
    entries: [
      makeEntry({ id: "k1", type: "tavily", name: "缺一", credentialRef: refOf("k1-missing-302") }),
      makeEntry({ id: "p2", type: "openai", name: "渠道二", credentialRef: refOf("p2") }),
      makeEntry({ id: "p3", type: "bing", name: "渠道三" }),
    ],
    refIds: ["p2"],
    plan,
    gate,
    extraConfig: alwaysCfg(),
  });
  const p = h.search();
  await flush(10);
  // 池＝{p2,p3} 并发在场：两渠道须在任何 settle 前都已进场（现行串行只 enter:p2 → 红）。
  assert.ok(gate.entered("p2") && gate.entered("p3"), "并行池两可用渠道必须在任一响应前同时在场");
  assert.ok(!gate.events.some((e) => e.startsWith("settle:")), "门未释放，任何渠道都不得已收敛");
  gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "任一渠道有有效来源即成功终态（PARA-005 部分成功默认）");
  assert.ok(!h.transport.openedEntryIds.includes("k1"), "缺凭据条目零出站（FB-001 判定面沿用）");
  assert.ok(!gate.entered("k1"), "缺凭据条目零调用");
  assert.deepEqual(settled.value.sources.map((s) => s.url), [
    "https://merged-host.invalid/doc?n=1",
    "https://merged-host.invalid/doc?n=2",
  ]);
  assert.equal(settled.value.truncated, false);
  // 池内有失败渠道（p2）→ content 首行 PARA-005 冻结串前缀（模式格只钉前缀，全串族归 para-terminal）。
  assert.match(String(settled.value.content).split("\n")[0], /^并行搜索：1\/2 个渠道返回结果/, "有失败渠道时并行标注行前缀必须在场（替代 FB-002 条目提示行）");
});

test("#302 PARA-001 ②池构成·always＋停用条目：停用零记录＋池 2 渠道并发（红源=无并行路径）", async () => {
  const gate = createGate();
  const plan = {
    p2: { kind: "ok", sources: makeSources(1, "https://drag-a.invalid/x") },
    p3: { kind: "ok", sources: makeSources(1, "https://drag-b.invalid/y") },
  };
  const h = gateHarness({
    entries: [
      makeEntry({ id: "dis", type: "tavily", name: "停用", credentialRef: refOf("dis"), enabled: false }),
      makeEntry({ id: "p2", type: "openai", name: "渠道二", credentialRef: refOf("p2") }),
      makeEntry({ id: "p3", type: "bing", name: "渠道三" }),
    ],
    refIds: ["p2"],
    plan,
    gate,
    extraConfig: alwaysCfg(),
  });
  const p = h.search();
  await flush(10);
  assert.ok(gate.entered("p2") && gate.entered("p3"), "池两渠道必须同时在场（现行串行 p2 成功即停、p3 永不进场 → 红）");
  assert.ok(!gate.entered("dis") && !h.transport.openedEntryIds.includes("dis"), "停用条目零记录零出站");
  gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  // 全渠道无失败 → merged 序=RRF（拖 1 权重 2 全压拖 2）：drag-a 在前。
  assert.deepEqual(settled.value.sources.map((s) => s.url), [
    "https://drag-a.invalid/x?n=1",
    "https://drag-b.invalid/y?n=1",
  ]);
});

test("#302 PARA-001 ②池构成·池 1 条目直通＝现行串行单条目返回等值（v-current 即绿属直通语义重合，并行接线后仍须绿）", async () => {
  const run = (parallel) => {
    const h = createChainHarness(createSearchChain, {
      entries: [
        makeEntry({ id: "u1", type: "tavily", name: "单条", credentialRef: refOf("u1") }),
        makeEntry({ id: "dis", type: "openai", name: "停用", credentialRef: refOf("dis"), enabled: false }),
      ],
      timeoutMs: 9000,
      steps: { u1: [stepSuccess({ sources: makeSources(2, "https://single-host.invalid/doc"), content: "直通正文一" })] },
      credentialRefs: refsFor("u1", "dis"),
      ...(parallel ? { extraConfig: alwaysCfg() } : {}),
    });
    return h.runUntilSettled(h.search());
  };
  const serial = await run(false);
  const always = await run(true);
  assert.equal(serial.ok, true);
  assert.equal(always.ok, true);
  assert.deepEqual(always.value, serial.value, "池 1 条目返回必须与现行串行单条目执行流程等值（不建并行层、零新增返回键）");
  assert.ok(!String(always.value.content).includes("并行搜索："), "单渠道直通不得冠并行标注行（PARA-001「不建并行层」＋PARA-005 无失败不冠行）");
});

test("#302 PARA-001 ②空池终态·always＋全停用＝FB-004 既有 CHAIN_NOT_CONFIGURED 形（v-current 同形，接线后仍须逐字等值）", async () => {
  const gate = createGate();
  const h = gateHarness({
    entries: [makeEntry({ id: "d1", type: "tavily", name: "停用一", credentialRef: refOf("d1"), enabled: false })],
    refIds: ["d1"],
    plan: {},
    gate,
    extraConfig: alwaysCfg(),
  });
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, false);
  assert.equal(settled.error?.name, "WebError");
  assert.equal(settled.error?.code, CHAIN_CODES.NOT_CONFIGURED, "池为空走 FB-004 既有终态（PARA-004 并行注：终态判定零改动）");
  assert.deepEqual(settled.error?.details?.attempts, []);
  assert.deepEqual(h.transport.openedEntryIds, []);
});

/**
 * ③上限格共用五可用条目装置：q1..q5 全可用（q5 bing 免 key），门覆盖全部五类型。
 * planOverride 第二参（缺省 {}）＝格级 plan 覆盖（lead 裁决 2026-12-15）：仅「③上限·池全败→尾巴」
 * 格传 q1→fail 使池全败可达尾巴段；断言零改动。
 */
function fiveEntryPoolHarness(extraConfig, planOverride = {}) {
  const gate = createGate();
  const plan = {
    q1: { kind: "ok", sources: makeSources(1, "https://pool-q1.invalid/a") },
    q2: { kind: "fail", code: ENTRY_CODES.NETWORK },
    q3: { kind: "fail", code: ENTRY_CODES.NETWORK },
    q4: { kind: "ok", sources: makeSources(1, "https://tail-q4.invalid/d") },
    q5: { kind: "ok", sources: makeSources(1, "https://tail-q5.invalid/e") },
    ...planOverride,
  };
  const h = gateHarness({
    entries: [
      makeEntry({ id: "q1", type: "tavily", name: "池一", credentialRef: refOf("q1") }),
      makeEntry({ id: "q2", type: "openai", name: "池二", credentialRef: refOf("q2") }),
      makeEntry({ id: "q3", type: "exa", name: "尾三", credentialRef: refOf("q3") }),
      makeEntry({ id: "q4", type: "brave", name: "尾四", credentialRef: refOf("q4") }),
      makeEntry({ id: "q5", type: "bing", name: "尾五" }),
    ],
    refIds: ["q1", "q2", "q3", "q4"],
    plan,
    gate,
    extraConfig,
  });
  return { h, gate };
}

test("#302 PARA-001 ③上限·N=2（5 可用）：前 2 并发在场＋池任一渠道成功→尾巴 3 条零出站（红源=串行只开一条）", async () => {
  const { h, gate } = fiveEntryPoolHarness(alwaysCfg({ parallelMaxProviders: 2 }));
  const p = h.search();
  await flush(10);
  // 在场性（deferred 门，非完成序）：q1、q2 都在任一 settle 前 enter；尾巴一条都不许提前进场。
  assert.ok(gate.entered("q1") && gate.entered("q2"), "池前 2 渠道必须在任一响应前同时在场（现行串行只 enter:q1 → 红）");
  assert.ok(!gate.events.some((e) => e.startsWith("settle:")), "门未释放，池不得有渠道收敛");
  assert.ok(!["q3", "q4", "q5"].some((id) => gate.entered(id)), "池未全败/全空前尾巴零出站（PARA-001）");
  gate.releaseAll(); // q1 成功、q2 失败 → 成功终态，尾巴永不触达
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.ok(!["q3", "q4", "q5"].some((id) => gate.entered(id)), "池任一渠道成功 → 尾巴三条全程零出站");
  assert.ok(!["q3", "q4", "q5"].some((id) => h.transport.openedEntryIds.includes(id)), "尾巴零 open");
  assert.deepEqual(settled.value.sources.map((s) => s.url), ["https://pool-q1.invalid/a?n=1"]);
  assert.match(String(settled.value.content).split("\n")[0], /^并行搜索：1\/2 个渠道返回结果/, "池有失败渠道→标注行前缀在场");
});

test("#302 PARA-001 ③上限·N=2 池全败→尾巴按拖动序串行且首个有结果即停（q5 永不触达；红源=无并行路径）", async () => {
  // fixture 修正（lead 裁决 2026-12-15）：池全败格 plan q1→fail（断言零改动）。
  const { h, gate } = fiveEntryPoolHarness(alwaysCfg({ parallelMaxProviders: 2 }), {
    q1: { kind: "fail", code: ENTRY_CODES.NETWORK },
  });
  const p = h.search();
  await flush(10);
  assert.ok(gate.entered("q1") && gate.entered("q2"), "池前 2 并发在场（任何响应前）");
  gate.release("q2"); // 反向释放：完成时序≠拖动序，尾巴判定等全池收敛
  gate.release("q1");
  await flush(10);
  assert.ok(gate.entered("q3") && !gate.entered("q4"), "尾巴只在池全败后按拖动序串行出现：q3 在途时 q4 不得进场");
  gate.release("q3"); // q3 失败 → 轮到 q4
  await flush(10);
  assert.ok(gate.entered("q4") && !gate.entered("q5"), "q4 在途时 q5 不得进场");
  gate.release("q4"); // q4 成功 → 首个有结果即停
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.ok(!gate.entered("q5"), "首个有结果即停：q5 全程零触达、不产 hop 不计失败");
  assert.deepEqual([...h.transport.openedEntryIds].sort(), ["q1", "q2", "q3", "q4"], "open 集=池 2＋尾巴前 2，q5 零 open（集面钉，池内并发 open 序非契约面）");
  assert.deepEqual(settled.value.sources.map((s) => s.url), ["https://tail-q4.invalid/d?n=1"]);
});
