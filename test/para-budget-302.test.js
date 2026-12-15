// Refs #302 — WP-B「并行调度＋合并层」先红测试族之三：PARA-003 预算与取消（先红后绿，#176 纪律）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-003（预算与取消）；
// 冻结串与 PARA_CANCELLED 定性见 PARA-005；留底 `par` 承载见 PARA-007（归属 para-record-302）。
//
// ─── 红源登记（#176 先红面）───────────────────────────────────────────────────────────────
// 本分支（feat/parallel-search-tests-302）src/search.js 无并行调度路径、src/constants.js 未导出
// PARA_CANCELLED 常量（常量 commit 在姊妹分支 feat/parallel-search-302 侧，共享契约先行未合入）。
// 因此本文件对取消事实断言用字符串字面 "PARA_CANCELLED"（值面冻结串，PARA-005），不 import 常量——
// 姊妹分支的 `PARA_CANCELLED in constantsMod` 在场格由 para-mode-302 钉，勿在此重复。
// 每格并发在场性＝deferred 门证「各渠道在任一响应前都已进场」（承 para-mode-302 C2 段纪律，
// 不以完成顺序断言并发）；现行串行只 enter 首渠道 → 断言干净落红、不挂死（受控时钟无 pending
// timers，测试自然结束）。
//
// 矩阵归属注（本文件不含、非缺位）：模式与池构成＝para-mode-302；auto 路由＝para-route-302；
// 终态标注全串＝para-terminal-302；`par` 逐字段留底＝para-record-302；读写双向校验＝para-config-gate-302。
import test from "node:test";
import assert from "node:assert/strict";
import { createSearchChain, classifyUpstreamFailure } from "../src/search.js";
import { makeEntry, makeSavedConfig, makeSources, ENTRY_CODES } from "./helpers/contract.js";
import { refOf, refsFor } from "./helpers/search-oracle.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_KEY } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createLogCapture } from "./helpers/redact.js";

const T0 = 1_700_000_000_000;
const QUERY = "并行预算302合成查询";
/** PARA_CANCELLED 值面冻结字面（PARA-005）；常量 commit 在姊妹分支，本文件不 import。 */
const PARA_CANCELLED = "PARA_CANCELLED";

// ─── 装置（承 para-mode-302 的 deferred 并发门写法＋searchlog-chain-218 的 onSearchLog 留底采集）──

function abortError() {
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

/** deferred 并发门：每渠道进场即挂起直到显式释放；signal.abort 也拒（真取消/超时行为同构）。 */
function createGate() {
  const deferred = new Map();
  const gate = {
    events: [],
    entered(id) {
      return gate.events.includes(`enter:${id}`);
    },
    settled(id) {
      return gate.events.includes(`settle:${id}`);
    },
    aborted(id) {
      return gate.events.includes(`aborted:${id}`);
    },
    anySettled() {
      return gate.events.some((e) => e.startsWith("settle:"));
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

/**
 * 门后端：记 enter→（signal 挂接）挂起→释放后记 settle→按 plan 返回；plan 未覆盖条目被调用即抛。
 * ctx.budgetMs 与进场时刻记入 gate.calls——PARA-003「每渠道预算＝发出时刻的剩余墙钟」观察面。
 */
function createGateBackend(type, plan, gate, clock) {
  return {
    type,
    async search(ctx) {
      const id = ctx.entry.id;
      gate.events.push(`enter:${id}`);
      gate.calls.push({ entryId: id, budgetMs: ctx.budgetMs, at: clock.now() });
      const aborted = new Promise((_, reject) => {
        const sig = ctx.signal;
        if (!sig) return;
        const onAbort = () => {
          gate.events.push(`aborted:${id}`);
          reject(abortError());
        };
        if (sig.aborted) onAbort();
        else sig.addEventListener("abort", onAbort, { once: true });
      });
      await Promise.race([gate.wait(id), aborted]);
      gate.events.push(`settle:${id}`);
      const p = plan[id];
      if (!p) throw new TypeError(`#302 门格：条目 ${id} 不在 plan（不应被调用）`);
      if (p.kind === "fail") {
        const err = new Error("合成网关失败（#302 预算门）");
        err.code = p.code ?? ENTRY_CODES.NETWORK;
        throw err;
      }
      return { sources: p.sources ?? [] };
    },
  };
}

/**
 * 并行链装配（createChainHarness 不含 onSearchLog seam——留底观察面自建，镜像
 * searchlog-chain-218 setupChainWithLog 的注入形；helper 只读复用不改）。
 */
function makePara({ entries, plan, refIds = [], extraConfig, timeoutMs = 9000 }) {
  const clock = createControlledClock({ now: T0 });
  const fetchFn = createFakeFetch({ default: "never", clock });
  const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
  const credentials = createFakeCredentials({ refs: refsFor(...refIds) });
  const logCapture = createLogCapture();
  const records = [];
  const gate = createGate();
  gate.calls = [];
  const backends = new Map();
  for (const type of new Set(entries.map((e) => e.type))) {
    backends.set(type, createGateBackend(type, plan, gate, clock));
  }
  const saved = makeSavedConfig(entries, {
    useOfficialDeepSeekSearch: false,
    timeoutMs,
    ...extraConfig,
  });
  const chain = createSearchChain({
    getConfig: () => saved,
    backends,
    transport,
    credentials,
    env: {},
    clock,
    log: logCapture.log,
    onSearchLog: (rec) => records.push(rec),
  });

  /** 拨钟驱动直到收敛（chain-harness.runUntilSettled 同口径）。 */
  async function runUntilSettled(promise, maxMs = 120_000) {
    let outcome = null;
    promise.then(
      (value) => {
        outcome = { ok: true, value };
      },
      (error) => {
        outcome = { ok: false, error };
      },
    );
    const start = clock.now();
    while (!outcome) {
      await flush(2);
      if (outcome) break;
      if (clock.pending().length === 0) break;
      const due = clock.nextDue();
      clock.advance(Math.max(1, due - clock.now()));
      if (clock.now() - start > maxMs) break;
    }
    await flush(3);
    if (!outcome) {
      throw new Error(`[para-budget-302] 搜索未在受控时间内收敛。pending=${JSON.stringify(clock.pending())}`);
    }
    return outcome;
  }

  return {
    chain,
    clock,
    transport,
    fetchFn,
    backends,
    credentials,
    logCapture,
    records,
    gate,
    search(signal) {
      return chain.search({ query: QUERY }, signal);
    },
    runUntilSettled,
    /** 全 JSON 串里是否出现某码（留底/返回面零出现反向断言用）。 */
    jsonContains(hay, needle) {
      return JSON.stringify(hay).includes(needle);
    },
  };
}

/** 三渠道标准池：tavily/openai 带 key、bing 免 key（拖动序 e1→e2→e3）。 */
function pool3() {
  return [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "渠道三" }),
  ];
}
const POOL3_REFS = ["e1", "e2"];

// ═══════════════════════════════════════════════════════════════════════════════
// ②快停双条件矩阵（PARA-003：双条件同时成立才取消，缺一不得取消）
//   条件①已有渠道返回且累计去重来源数 ≥ parallelMinResults；条件②已返回渠道数 ≥ 2。
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-003 快停矩阵①单渠道够数不取消——1 渠道 5 源≥阈值但已返回数=1，其余渠道不得被取消（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always", parallelMinResults: 3 },
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://b1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(1, "https://b2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://b3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  // 并发在场：三渠道必须在任何 settle 前都已进场（现行串行只 enter:e1 → 干净落红）。
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  // e1 单独返回 5 源（≥3 够数），但已返回渠道数=1<2 → 条件②未成立：不得取消 e2/e3。
  h.gate.release("e1");
  await flush(10);
  assert.ok(!h.gate.aborted("e2") && !h.gate.aborted("e3"), "单渠道够数不得触发快停取消（条件②未成立）");
  assert.ok(!h.gate.settled("e2") && !h.gate.settled("e3"), "被取消=signal.abort/收敛——此刻两渠道仍须在途");
  h.gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "全渠道 settle 的成功终态");
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "零取消场景留底零 PARA_CANCELLED");
  assert.equal(h.records[0].hops.length, 3, "全部渠道最终 settle：三跳都在");
});

test("#302 PARA-003 快停矩阵②≥2 渠道已返回但累计去重 2<3 不取消——重叠 URL 去重后不足阈值（红源=无并行路径）", async () => {
  // e1、e2 各返回同一组 2 个 URL（跨渠道去重后累计=2<3）→ 条件①未成立：不得取消 e3。
  const overlap = makeSources(2, "https://ov-302.invalid/doc");
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always", parallelMinResults: 3 },
    plan: {
      e1: { kind: "ok", sources: overlap },
      e2: { kind: "ok", sources: overlap },
      e3: { kind: "ok", sources: makeSources(1, "https://tail-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  // 此刻：已返回渠道数=2（条件②成立），但累计去重来源=2<3（条件①未成立）→ 不得取消 e3。
  assert.ok(!h.gate.aborted("e3"), "累计去重不足阈值不得快停取消（条件①未成立）");
  assert.ok(!h.gate.settled("e3"), "e3 必须仍在途");
  h.gate.release("e3");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "零取消场景留底零 PARA_CANCELLED");
  assert.equal(h.records[0].hops.length, 3, "e3 正常返回：三跳齐");
});

test("#302 PARA-003 快停矩阵③双条件成立即取消——其余渠道记 PARA_CANCELLED（字符串字面，常量 commit 在姊妹分支）且不入 failed（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always", parallelMinResults: 3 },
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://c1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(4, "https://c2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://c3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  // 双条件成立（去重≥3 且已返回=2）→ 取消 e3：signal.abort 为取消事实的可观察面。
  await flush(10);
  assert.ok(h.gate.aborted("e3"), "双条件成立必须取消在途渠道 e3（signal.abort）");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "部分成功＝默认成功终态（PARA-005）");
  // 记录承载：e3 跳按 PARA_CANCELLED 记录——字符串字面断言（常量 commit 在姊妹分支，值面冻结串）。
  const cancelHop = h.records[0].hops.find((hop) => hop.entryId === "e3");
  assert.ok(cancelHop, "被取消渠道必须有 hop 承载（PARA-007 纪律）");
  assert.equal(cancelHop.code, PARA_CANCELLED, "被取消渠道 hop 码=PARA_CANCELLED 字面");
  // 不入 failed：标注段只出「已取消」不出「失败」（PARA-005 冻结串条件段——全串矩阵归 para-terminal-302）。
  const firstLine = String(settled.value.content ?? "").split("\n")[0];
  assert.ok(firstLine.includes("个渠道已取消"), `首行须含取消段：${firstLine}`);
  assert.ok(!firstLine.includes("个渠道失败"), "取消不得计入失败段（不计失败）");
  assert.ok(!("attempts" in (settled.value ?? {})), "成功终态无 attempts——PARA_CANCELLED 更无从入列");
});

test("#302 PARA-003 快停矩阵④省略 parallelMinResults=关——等全部渠道返回后合并，单渠道再够数也不取消（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always" }, // 省略 parallelMinResults = 关
    plan: {
      e1: { kind: "ok", sources: makeSources(9, "https://d1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(1, "https://d2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://d3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  h.gate.release("e1");
  await flush(10);
  assert.ok(!h.gate.aborted("e2") && !h.gate.aborted("e3"), "阈值关态：任何返回都不触发取消");
  h.gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "关态零取消：留底零 PARA_CANCELLED");
  assert.equal(h.records[0].hops.length, 3, "等全部返回：三跳齐");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ①预算族＋③取消族（PARA-003：timeoutMs＝整次搜索墙钟上限；每渠道预算＝发出时刻剩余墙钟；
//   墙钟对齐式 = max(timeoutMs, 池内条目 minBudgetMs 最大值)；minBudgetMs 并行语义＝保底等待窗口）
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-003 预算·墙钟对齐式抬升格——池内 minBudgetMs 最大值 12000＞timeoutMs 9000：各渠道预算=12000＋起点 info 事件无查询词（红源=无并行路径）", async () => {
  const entries = pool3();
  entries[0].minBudgetMs = 12000; // 池内保底最大值 → 有效墙钟 12000
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always" },
    plan: {
      e1: { kind: "ok", sources: makeSources(1, "https://r1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(1, "https://r2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://r3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  // 对齐式抬升：每渠道预算＝发出时刻剩余墙钟＝12000（起点同发 → 三者同为 12000）。
  for (const c of h.gate.calls) {
    assert.equal(c.budgetMs, 12000, `渠道 ${c.entryId} 预算须=有效墙钟 12000（对齐式抬升）`);
  }
  assert.equal(h.gate.calls.length, 3, "三渠道都已发出才有逐渠道预算账面");
  // 抬升时链起点一条 info 事件（要素同 FB-003 #233 修订注②），且零查询词零凭据。
  const infos = h.logCapture.entries.filter((e) => e.level === "info");
  assert.ok(infos.length >= 1, "墙钟对齐式抬升须有一条起点 info 事件");
  assert.ok(
    !infos.some((e) => JSON.stringify([e.message, e.rest]).includes(QUERY)),
    "info 事件零查询词（与 FB-003 起点对齐事件同纪律）",
  );
  h.gate.releaseAll();
  await h.runUntilSettled(p);
});

test("#302 PARA-003 预算·墙钟对齐式不抬升格——minBudgetMs 2000＜timeoutMs 9000：各渠道预算=9000（红源=无并行路径）", async () => {
  const entries = pool3();
  entries[0].minBudgetMs = 2000; // 小于 timeoutMs → 不抬升
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always" },
    plan: {
      e1: { kind: "ok", sources: makeSources(1, "https://s1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(1, "https://s2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://s3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  for (const c of h.gate.calls) {
    assert.equal(c.budgetMs, 9000, `渠道 ${c.entryId} 预算须=timeoutMs 9000（不抬升）`);
  }
  assert.equal(h.gate.calls.length, 3);
  h.gate.releaseAll();
  await h.runUntilSettled(p);
});

test("#302 PARA-003 预算·保底窗口不被快停取消格——双条件成立但 e3 保底 5000ms 窗口未走完：不得取消（红源=无并行路径）", async () => {
  const entries = pool3();
  entries[2].minBudgetMs = 5000; // e3 保底等待窗口 5000ms
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always", parallelMinResults: 3 },
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://g1-302.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(4, "https://g2-302.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://g3-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  assert.ok(h.gate.calls.every((c) => c.budgetMs >= 5000), "墙钟对齐式保证 e3 保底窗口可达");
  h.gate.release("e1");
  await flush(5);
  h.clock.advance(50); // 墙钟仅走 50ms——远小于 e3 的 5000ms 保底窗口
  h.gate.release("e2");
  await flush(10);
  // 此刻双条件成立（去重≥3、已返回=2），但 e3 保底窗口未走完 → 不得取消。
  assert.ok(!h.gate.aborted("e3"), "保底等待窗口未走完的渠道不得被快停取消（PARA-003）");
  assert.ok(!h.gate.settled("e3"), "e3 必须仍在途");
  h.gate.release("e3");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "保底窗口保护生效：零取消零 PARA_CANCELLED");
});

test("#302 PARA-003 取消·宿主 abort 出站计数冻结格——abort 瞬间全部在途渠道收敛且出站不再增加（deferred 门；红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always" },
    plan: {
      e1: { kind: "ok", sources: [] },
      e2: { kind: "ok", sources: [] },
      e3: { kind: "ok", sources: [] },
    },
  });
  const ac = new AbortController();
  const p = h.search(ac.signal);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "abort 前三渠道必须同时在场（外部信号广播前提）",
  );
  assert.equal(h.transport.openedEntryIds.length, 3, "abort 前三渠道都已出站开链");
  ac.abort();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, false, "宿主取消终态拒绝（现行形不变）");
  assert.equal(settled.error?.name, "AbortError", "取消终态=AbortError 现行形");
  assert.equal(h.records[0]?.end, "CANCELLED", "留底终态 CANCELLED 现行形不变");
  // FB-003 取消纪律：取消后出站请求数不再增加（冻结计数）。
  const frozen = h.transport.openedEntryIds.length;
  await flush(20);
  h.clock.advance(3000);
  await flush(20);
  assert.equal(h.transport.openedEntryIds.length, frozen, "取消后出站计数必须冻结");
});

test("#302 PARA-003 取消·墙钟耗尽格——在途渠道按 ENTRY_TIMEOUT 收敛不记 PARA_CANCELLED（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "always" },
    plan: {
      e1: { kind: "ok", sources: [] },
      e2: { kind: "ok", sources: [] },
      e3: { kind: "ok", sources: [] },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  // 不发门，拨墙钟到耗尽：各渠道预算＝发出时刻剩余墙钟 9000。
  for (const c of h.gate.calls) {
    assert.equal(c.budgetMs, 9000, `渠道 ${c.entryId} 预算=剩余墙钟 9000`);
  }
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, false, "全渠道超时→全败终态");
  assert.equal(settled.error?.code, "CHAIN_UPSTREAM_FAILURES", "全败终态码不变");
  const codes = (settled.error?.details?.attempts ?? []).map((a) => `${a.entryId}:${a.code}`);
  assert.deepEqual(
    codes,
    ["e1:ENTRY_TIMEOUT", "e2:ENTRY_TIMEOUT", "e3:ENTRY_TIMEOUT"],
    "墙钟耗尽=真实超时归因 ENTRY_TIMEOUT×3（拖动序），不得记 PARA_CANCELLED",
  );
  assert.ok(!h.jsonContains(settled.error?.details?.attempts, PARA_CANCELLED), "墙钟超时零 PARA_CANCELLED");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ④交叉矩阵（PARA-003 验收④，#176 全矩阵纪律）：并行 × key 池轮替 × 全局代理改道。
// 最小格＝并行 × 单 key 池（无轮替触发）× directOnly 无改道：墙钟共时用留底 ms 证并发。
// 其余交叉格显式 SKIP（见 t.skip 注）。
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-003 交叉矩阵最小格·并行×单key池×directOnly——两渠道墙钟共用，留底 ms=1000 非串行 2000（红源=无并行路径）", async () => {
  const entries = [
    makeEntry({ id: "x1", type: "tavily", name: "交叉一", credentialRef: refOf("x1"), proxyPin: "directOnly" }),
    makeEntry({ id: "x2", type: "bing", name: "交叉二" }),
  ];
  const h = makePara({
    entries,
    refIds: ["x1"],
    extraConfig: { parallel: "always" },
    plan: {
      x1: { kind: "ok", sources: makeSources(1, "https://m1-302.invalid/doc") },
      x2: { kind: "ok", sources: makeSources(1, "https://m2-302.invalid/doc") },
    },
  });
  const p = h.search();
  await flush(10);
  assert.ok(h.gate.entered("x1") && h.gate.entered("x2"), "两渠道必须同时在场（并发非串行）");
  h.clock.advance(1000); // 两渠道同时在途 1000ms
  h.gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  assert.equal(h.records[0].ms, 1000, "墙钟共用：总耗时=1000ms（串行形态会是 2000ms）");
});

// ─── 整合轮翻正（#302，#176）：并行×key池轮替交叉格 ──────────────────────────────────────
// 原 SKIP 注（WP-B）：「deferred 门台架不产多把出站；整合轮以 scripted fetch 台并入」——
// 本格即该 scripted fetch 台：轮替触发在 fetch 层状态码（第一把 key 出站 401 →
// classifyUpstreamFailure → ENTRY_CREDENTIALS ∈ 轮替触发集 POOL-004 → 换第二把再出站）。
// key 位次标注行文案照 src 文案（NAM-008「把」退役，src/search.js buildParallelSuccess/
// finalizeSuccess 面 = 「已使用第 N/M 个 key」，pool-oracle-exhaust 同款正则族）。
// 「与现行逐字段等值」＝同一条目同脚本串行单跑（池≤1 直通现行流程）的 hop.key 与并行渠道
// hop.key 逐字段等值（SRH-001 key 字段语义沿用，PARA-003 渠道内行为不变）。
const ROT_URL = (key) => `https://rot-302.invalid/search?k=${encodeURIComponent(key ?? "")}`;
const rotMatch = (owner) => ((u) => String(u).includes(encodeURIComponent(SYNTHETIC_KEY(owner))));

/** scripted 轮替后端：每次 backend.search（=每把候选 key 一次生命周期）恰好一次 ctx.fetch 出站。 */
function createRotationBackend(type) {
  return {
    type,
    async search(ctx) {
      const res = await ctx.fetch(ROT_URL(ctx.key), { method: "GET", signal: ctx.signal });
      if (!res.ok) {
        const e = new Error(`synthetic upstream ${res.status}`);
        e.code = classifyUpstreamFailure({ phase: "response", status: res.status });
        throw e;
      }
      const body = await res.json().catch(() => null);
      return { sources: Array.isArray(body?.sources) ? body.sources : [], content: `轮替正文 ${ctx.entry.id}` };
    },
  };
}

function rotationEntries() {
  return [
    makeEntry({ id: "x1", type: "openai", name: "轮替一", credentialRefs: [refOf("px1a"), refOf("px1b")] }),
    makeEntry({ id: "x2", type: "tavily", name: "轮替二", credentialRefs: [refOf("px2a"), refOf("px2b")] }),
  ];
}
const ROT_REFS = ["px1a", "px1b", "px2a", "px2b"];

/** 两渠道第一把 key 出站 401（轮替触发集）、第二把成功各 1 来源。 */
function scriptRotationFetches(h) {
  for (const owner of ["px1a", "px2a"]) {
    h.fetchFn.when(rotMatch(owner)).responds({ status: 401, body: { error: { message: "synthetic" } } });
  }
  h.fetchFn.when(rotMatch("px1b")).responds({ status: 200, body: { sources: makeSources(1, "https://m1-302.invalid/rot") } });
  h.fetchFn.when(rotMatch("px2b")).responds({ status: 200, body: { sources: makeSources(1, "https://m2-302.invalid/rot") } });
}

test("#302 PARA-003 交叉矩阵·并行×key池轮替——两渠道 fetch 层轮替，hops key 位次＋「已使用第 N/M 个 key」标注行在场＋来源合并，与现行串行逐字段等值（整合轮翻正（#302））", async () => {
  const h = makePara({
    entries: rotationEntries(),
    plan: {}, // 门后端不参与：两类型均换 scripted 轮替后端
    refIds: ROT_REFS,
    extraConfig: { parallel: "always" },
  });
  h.backends.set("openai", createRotationBackend("openai"));
  h.backends.set("tavily", createRotationBackend("tavily"));
  scriptRotationFetches(h);
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, true);
  const hops = h.records[0].hops;
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.key?.index, hop.key?.size, hop.out]),
    [
      ["x1", "OK", 2, 2, 2],
      ["x2", "OK", 2, 2, 2],
    ],
    "两渠道各经 ctx.fetch 双出站（第一把 401→轮替→第二把成功）；hops 拖动序＋key 位次 {index:2,size:2} 各自在场",
  );
  assert.equal(h.transport.openCount(), 4, "每把 key 独立 open：2 渠道×2 把＝4 句柄（每把至多一次提交）");
  const lines = String(settled.value.content ?? "").split("\n");
  assert.equal(lines[0], "已使用第 2/2 个 key", `正文渠道 key 位次标注行冠首行（照 src 文案族）：${lines.join("｜")}`);
  assert.ok(
    JSON.stringify(settled.value.sources).includes("m1-302.invalid/rot") &&
      JSON.stringify(settled.value.sources).includes("m2-302.invalid/rot"),
    "PARA-004 合并：两渠道来源并存在场",
  );
  // 与现行逐字段等值：同条目同脚本串行单跑（parallel 省略→池≤1 直通现行流程）hop.key 面全等。
  const s = makePara({
    entries: [rotationEntries()[0]],
    plan: {},
    refIds: ["px1a", "px1b"],
    extraConfig: undefined,
  });
  s.backends.set("openai", createRotationBackend("openai"));
  scriptRotationFetches(s);
  const sSettled = await s.runUntilSettled(s.search());
  assert.equal(sSettled.ok, true);
  assert.deepEqual(s.records[0].hops[0].key, hops[0].key, "轮替成功 hop.key 与现行串行逐字段等值（SRH-001 沿用）");
  assert.equal(
    String(sSettled.value.content).split("\n")[0],
    "已使用第 2/2 个 key",
    "现行串行标注行首行位＝并行渠道正文承载同源（finalizeSuccess 同式）",
  );
});

// ─── 整合轮翻正（#302，#176）：并行×全局代理改道交叉格 ──────────────────────────────────
// 原 SKIP 注（WP-B）：「改道同样在 ctx.fetch 层触发，与 deferred 门台架正交面留整合轮」。
// 本格＝proxyOnly 钉死渠道池×并行：每渠道先经全局代理解析再经 viaGlobal 出站（PX-006 绝不
// 直连），改道面文案串从 src 镜像取（读 runPinnedAware 段与串行钉死路径 pushHop 面）：
//   · 成功跳 path＝「经全局代理」（串行 pushHop 逐字，src/search.js 钉死成功支）；
//   · 不可达判定＝「条目钉死仅代理：全局代理不可用（未配置、不可读或地址无效），未直连出站」
//     （串行钉死不可用支与并行 runPinnedAware 返回串同源）。
// 「与串行同族/逐字段等值」＝并排跑同装配串行版（parallel 省略），hops 可观察面全等。
const GLOBAL_PROXY_REF = "search_chain_global_proxy"; // POSIX 合法名（resolveGlobalProxy 语法门）
const GLOBAL_PROXY_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080"; // 合成脱敏面
/** src 镜像串（同族判据；来源 src/search.js 串行钉死路径与 runPinnedAware 钉死段）。 */
const PX_PINNED_UNAVAILABLE = "条目钉死仅代理：全局代理不可用（未配置、不可读或地址无效），未直连出站";
const PX_VIA_GLOBAL_PATH = "经全局代理";
/** GLOBAL_PROXY_URL 的脱敏目标面（resolveGlobalProxy target＝protocol//host，认证信息不落文案）。 */
const PX_GLOBAL_TARGET = "http://syn-proxy.invalid:8080";

function pinnedEntries() {
  return [
    makeEntry({ id: "y1", type: "tavily", name: "钉死一", credentialRef: refOf("y1"), proxyPin: "proxyOnly" }),
    makeEntry({ id: "y2", type: "openai", name: "钉死二", credentialRef: refOf("y2"), proxyPin: "proxyOnly" }),
  ];
}
const PIN_PLAN = {
  y1: { kind: "ok", sources: makeSources(1, "https://m3-302.invalid/pin1") },
  y2: { kind: "ok", sources: makeSources(1, "https://m4-302.invalid/pin2") },
};

/** 全局代理引用注入（镜像 px-chain-resolve 的 resolve 挂钩写法，条目引用不受影响）。 */
function seedGlobalProxy(h) {
  const orig = h.credentials.resolve.bind(h.credentials);
  h.credentials.resolve = (ref) =>
    ref === GLOBAL_PROXY_REF ? Promise.resolve({ value: GLOBAL_PROXY_URL, source: "test-seed" }) : orig(ref);
}

test("#302 PARA-003 交叉矩阵·并行×全局代理改道·可达面——proxyOnly 钉死池经 viaGlobal 出站，hop path＝串行钉死同族「经全局代理」（整合轮翻正（#302））", async () => {
  const mk = (extraConfig) =>
    makePara({
      entries: pinnedEntries(),
      plan: PIN_PLAN,
      refIds: ["y1", "y2"],
      extraConfig,
    });
  // 串行现行面（同装配仅 parallel 省略——globalProxy 配置在场）——同族判据的现行为参照。
  const ser = mk({ proxyEscalation: true, globalProxy: GLOBAL_PROXY_REF });
  seedGlobalProxy(ser);
  const sp = ser.search();
  await flush(10);
  ser.gate.releaseAll();
  const serSettled = await ser.runUntilSettled(sp);
  assert.equal(serSettled.ok, true, "串行钉死经全局代理成功（现行面在场）");
  const serHops = ser.records[0].hops;
  assert.deepEqual(
    serHops.map((hop) => [hop.entryId, hop.code, hop.path]),
    [["y1", "OK", PX_VIA_GLOBAL_PATH]],
    "现行串行钉死成功跳 path＝「经全局代理」且 FB-001 首个成功即停（PX 同族判据源；y2 零跳）",
  );
  // 并行面：同装配×parallel always。
  const h = mk({ parallel: "always", proxyEscalation: true, globalProxy: GLOBAL_PROXY_REF });
  seedGlobalProxy(h);
  const p = h.search();
  await flush(10);
  assert.ok(h.gate.entered("y1") && h.gate.entered("y2"), "钉死池两渠道并行进场");
  assert.ok(
    h.transport.handles.length >= 2 && h.transport.handles.every((x) => x.opts?.viaGlobal === true),
    "钉死渠道仅经全局代理出站（PX-006：绝不直连——全部句柄 viaGlobal 事实）",
  );
  h.gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true);
  const hops = h.records[0].hops;
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    [
      ["y1", "OK", PX_VIA_GLOBAL_PATH],
      ["y2", "OK", PX_VIA_GLOBAL_PATH],
    ],
    "并行钉死渠道成功跳 path＝串行钉死成功跳同串「经全局代理」＋码＋拖动序（改道文案同族逐字段等值——PARA-003 渠道内行为不变；两渠道都发出故两跳，串行面见上行 FB-001 单跳）",
  );
  assert.ok(
    JSON.stringify(settled.value.sources).includes("m3-302.invalid/pin1") &&
      JSON.stringify(settled.value.sources).includes("m4-302.invalid/pin2"),
    "来源合并正常（两钉死渠道来源并存在场）",
  );
});

test("#302 PARA-003 交叉矩阵·并行×全局代理改道·不可达面——globalProxy 未配置：判定文案与串行逐字节等值＋零出站（整合轮翻正（#302））", async () => {
  const h = makePara({
    entries: pinnedEntries(),
    plan: PIN_PLAN,
    refIds: ["y1", "y2"],
    extraConfig: { parallel: "always", proxyEscalation: true }, // globalProxy 缺省＝未配置
  });
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, false, "钉死池全渠道不可用＝全败终态（FB-004）");
  assert.equal(settled.error?.code, "CHAIN_UPSTREAM_FAILURES", "全败终态码现行形不变");
  const attempts = settled.error?.details?.attempts ?? [];
  assert.deepEqual(
    attempts.map((a) => [a.entryId, a.code, a.reason]),
    [
      ["y1", ENTRY_CODES.NETWORK, PX_PINNED_UNAVAILABLE],
      ["y2", ENTRY_CODES.NETWORK, PX_PINNED_UNAVAILABLE],
    ],
    "钉死不可用判定文案逐字节＝串行钉死路径同串（PX 同族），归因 NETWORK 现行形",
  );
  assert.equal(h.transport.openCount(), 0, "未达代理＝零出站（绝不直连，PX-006）");
  assert.ok(!h.gate.entered("y1") && !h.gate.entered("y2"), "不可用判定零后端调用");
});

// ─── #302 先红（记录面缺陷，#176）：钉死腿经全局代理事实在收敛面丢失 ──────────────────────
// 缺陷①矩阵面（可达面格已钉池面成功跳）：尾巴段与池面共用 runPinnedAware 结构实现
// （PARA-001 parallelMaxProviders 截断后钉死条目可落尾巴），按矩阵纪律一并纳入测试台。
// 疑点②（lead 裁决一并查修）：钉死渠道上游失败腿经 renderChannelFailure 丢
// 「条目钉死仅代理：全局代理失败（target…）」要素——断言照串行钉死失败支文案族逐字
// （src/search.js 钉死 error 支/timeout 支），红确认后随修复一并转绿。
test("#302 PARA-003 交叉矩阵·并行×全局代理改道·上游失败面——钉死腿上游失败：归因文案＝串行钉死失败腿同族逐字＋hop path「经全局代理」（#302 先红）", async () => {
  const expectReason = `条目钉死仅代理：全局代理失败（${PX_GLOBAL_TARGET}，失败阶段：${ENTRY_CODES.NETWORK}）`;
  const mk = (extraConfig) =>
    makePara({
      entries: pinnedEntries(),
      plan: {
        y1: { kind: "fail", code: ENTRY_CODES.NETWORK },
        y2: { kind: "fail", code: ENTRY_CODES.NETWORK },
      },
      refIds: ["y1", "y2"],
      extraConfig,
    });
  // 串行现行面（同装配仅 parallel 省略）：钉死失败腿 continue（FB-003），y1/y2 各自归因后全败终态。
  const ser = mk({ proxyEscalation: true, globalProxy: GLOBAL_PROXY_REF });
  seedGlobalProxy(ser);
  const sp = ser.search();
  await flush(10);
  ser.gate.release("y1"); // 串行逐条推进：y1 失败记录后续 y2 进场。
  await flush(10);
  ser.gate.release("y2");
  const serSettled = await ser.runUntilSettled(sp);
  assert.equal(serSettled.ok, false, "串行钉死池全败＝全败终态（FB-004）");
  assert.equal(serSettled.error?.code, "CHAIN_UPSTREAM_FAILURES", "全败终态码现行形不变");
  // 串行钉死失败腿现行为参照（src/search.js 钉死 error 支）：钉死要素＋脱敏 target 文案族逐字。
  const serAttempts = serSettled.error?.details?.attempts ?? [];
  assert.deepEqual(
    serAttempts.map((a) => [a.entryId, a.code, a.reason]),
    [
      ["y1", ENTRY_CODES.NETWORK, expectReason],
      ["y2", ENTRY_CODES.NETWORK, expectReason],
    ],
    `串行钉死失败腿＝「条目钉死仅代理：全局代理失败（target，失败阶段：code）」族：${JSON.stringify(serAttempts.map((a) => a.reason))}`,
  );
  // 并行面：同装配×parallel always。
  const h = mk({ parallel: "always", proxyEscalation: true, globalProxy: GLOBAL_PROXY_REF });
  seedGlobalProxy(h);
  const p = h.search();
  await flush(10);
  assert.ok(h.gate.entered("y1") && h.gate.entered("y2"), "钉死池两渠道并行进场（经全局代理解析后进场）");
  h.gate.release("y1");
  h.gate.release("y2");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, false, "钉死池全渠道上游失败＝全败终态");
  assert.equal(settled.error?.code, "CHAIN_UPSTREAM_FAILURES", "全败终态码现行形不变");
  const attempts = settled.error?.details?.attempts ?? [];
  assert.deepEqual(
    attempts.map((a) => [a.entryId, a.code, a.reason]),
    [
      ["y1", ENTRY_CODES.NETWORK, expectReason],
      ["y2", ENTRY_CODES.NETWORK, expectReason],
    ],
    "并行钉死失败腿 reason/code 与串行钉死失败腿逐字等值（记录面镜像——PARA-003 渠道内行为不变；缺陷：renderChannelFailure 通用表丢钉死要素）",
  );
  const hops = h.records[0].hops;
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    [
      ["y1", ENTRY_CODES.NETWORK, PX_VIA_GLOBAL_PATH],
      ["y2", ENTRY_CODES.NETWORK, PX_VIA_GLOBAL_PATH],
    ],
    "并行钉死失败跳 path＝「经全局代理」（串行钉死失败支同词源；hops 面与 attempts 面同族）",
  );
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    ser.records[0].hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    "并行钉死失败跳可观察面与串行全等（全败面无 FB-001 成功即停差异）",
  );
  assert.equal(h.transport.openCount(), 2, "两渠道各经全局代理 open 一次（绝不直连，PX-006）");
  assert.ok(h.transport.handles.every((x) => x.opts?.viaGlobal === true), "上游失败面句柄全部 viaGlobal 事实");
});

test("#302 PARA-003 交叉矩阵·并行×全局代理改道·尾巴面——池全败后钉死尾巴条目经 viaGlobal 命中，成功跳 path＝「经全局代理」（#302 先红）", async () => {
  const mk = (extraConfig) =>
    makePara({
      entries: [
        makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
        makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
        makeEntry({ id: "y3", type: "tavily", name: "钉死尾巴", credentialRef: refOf("y3"), proxyPin: "proxyOnly" }),
      ],
      plan: {
        e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
        e2: { kind: "fail", code: ENTRY_CODES.NETWORK },
        y3: { kind: "ok", sources: makeSources(1, "https://m5-302.invalid/tail") },
      },
      refIds: ["e1", "e2", "y3"],
      extraConfig,
    });
  // proxyEscalation 显式关：e1/e2 普通腿零升级（钉死腿与升级开关正交，PX-006 注），
  // 串行/并行对照面只留钉死记录面差异。
  const base = { parallelMaxProviders: 2, proxyEscalation: false, globalProxy: GLOBAL_PROXY_REF };
  // 串行现行面：e1/e2 依次失败 → y3 钉死经全局代理命中（FB-001 首个成功即停）。
  const ser = mk(base);
  seedGlobalProxy(ser);
  const sp = ser.search();
  await flush(10);
  ser.gate.release("e1");
  await flush(10);
  ser.gate.release("e2");
  await flush(10);
  assert.ok(ser.gate.entered("y3"), "串行钉死尾巴条目经全局代理派发");
  ser.gate.release("y3");
  const serSettled = await ser.runUntilSettled(sp);
  assert.equal(serSettled.ok, true, "串行钉死尾巴命中（现行面在场）");
  // 并行面：池 [e1,e2] 全败 → 尾巴 [y3] 钉死经 viaGlobal 命中。
  const h = mk({ ...base, parallel: "always" });
  seedGlobalProxy(h);
  const p = h.search();
  await flush(10);
  assert.ok(h.gate.entered("e1") && h.gate.entered("e2"), "池两渠道并行进场");
  h.gate.release("e1");
  h.gate.release("e2");
  await flush(10);
  assert.ok(h.gate.entered("y3"), "池全败 → 钉死尾巴条目派发（尾巴段与池面共用 runPinnedAware 结构实现）");
  h.gate.release("y3");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "PARA-001 尾巴命中：池全败但钉死尾巴返回结果");
  const hops = h.records[0].hops;
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    [
      ["e1", ENTRY_CODES.NETWORK, "直连"],
      ["e2", ENTRY_CODES.NETWORK, "直连"],
      ["y3", "OK", PX_VIA_GLOBAL_PATH],
    ],
    "钉死尾巴成功跳 path＝「经全局代理」（串行钉死成功支同词源；缺陷①尾巴面：runTail 成功跳误记「直连」）",
  );
  assert.deepEqual(
    hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    ser.records[0].hops.map((hop) => [hop.entryId, hop.code, hop.path]),
    "并行尾巴面跳可观察面与串行全等（PARA-003 渠道内行为不变）",
  );
  assert.ok(
    JSON.stringify(settled.value.sources).includes("m5-302.invalid/tail"),
    "尾巴面钉死命中来源在场",
  );
  assert.equal(h.transport.openCount(), 3, "e1/e2 直连＋y3 经全局代理各一次出站（PX-006 绝不直连）");
});
