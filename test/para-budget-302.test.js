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
//
// ─── #340 回归锁定来源登记（#176 先红面）──────────────────────────────────────────────────
// 缺陷来源 Issue #340（0.5.1 已发布缺陷，main 0347f29）：runParallelSearch 只在渠道收敛时
// 调用 evaluateEarlyStop()。前两路 120ms 返回并凑够 6 个去重来源时双条件成立，但第三路仍在
// minBudgetMs=3000 的保底等待窗口内，按 PARA-003 不得取消；窗口到期且无新响应后实现没有
// 重新判断快停，第三路一直等到 timeoutMs=25000 才以 ENTRY_TIMEOUT 收敛，搜索未在 3000ms
// 立即快停（par.earlyStop=false）。
// 本文件末尾的 #340 族复用既有 makePara/gate/受控时钟台架（不复制台架）：
//   核心红格＝3 渠道/parallelMinResults=6/timeoutMs=25000/e3 minBudgetMs=3000，
//     e1/e2 于 120ms 返回共 6 个不重复来源、e3 不回：120ms 与 2999ms 不得取消，3000ms 取消并收敛；
//   反向格＝窗口到期但累计去重不足不取消、窗口到期但已返回渠道<2 不取消、窗口到期前全部返回
//     不取消且无残留定时器；
//   多窗口逐到期格＝4 渠道 e3=3000ms/e4=5000ms：3000ms 只取消 e3、e4 受保护，5000ms 再取消 e4；
//     0/3/5 秒多通道＋5 秒渠道第 4 秒正常返回：earlyStop=true 是「发生过快停」事实、不是停止
//     后续重判的锁。
// 红态：修复前（未改 src 的 main 0347f29）核心格/多窗口格在 3000ms 断言处失败（e3/e4 未取消）；
// 反向格锁定「窗口未到期仍保护、条件不满足不取消、提前返回不取消」防过度收紧。红态记录见
// /tmp/red340.log；修复后全族转绿。规格来源：docs/specs/draft/parallel-search.md PARA-003 #340 修订。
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

// ═══════════════════════════════════════════════════════════════════════════════
// #340 回归锁定族（PARA-003：「保底窗口到期且无新响应时重新判断快停」）
//   缺陷来源：Issue #340（见文件头登记）；#176 先红后绿／反查纪律。
//   复用上文 makePara/gate/受控时钟：不复制台架，只在收敛前逐毫秒拨钟取证。
// ═══════════════════════════════════════════════════════════════════════════════

/** #340 逐毫秒拨钟用：只挂结果观察、不自动拨钟（对比 runUntilSettled 的自动驱动）。 */
function trackOutcome(promise) {
  const out = { settled: false, ok: false, value: undefined, error: undefined };
  promise.then(
    (value) => {
      out.settled = true;
      out.ok = true;
      out.value = value;
    },
    (error) => {
      out.settled = true;
      out.ok = false;
      out.error = error;
    },
  );
  return out;
}

/** #340：把受控时钟拨到相对 T0 的偏移并冲刷微任务（未到期的未来定时器不触发）。 */
async function advanceToOffset(h, offsetMs) {
  h.clock.advance(T0 + offsetMs - h.clock.now());
  await flush(10);
}

/** #340：按 entryId 取留底 hop（断言辅助）。 */
function hopOf(record, entryId) {
  return record.hops.find((hop) => hop.entryId === entryId);
}

test("#340 PARA-003 保底窗口到期重判·核心红格——3 渠道 parallelMinResults=6/timeoutMs=25000/e3 minBudgetMs=3000：120ms 不取消，3000ms 立即快停收敛、e3=PARA_CANCELLED、earlyStop=true（缺陷来源 #340，#176）", async () => {
  const entries = pool3();
  entries[2].minBudgetMs = 3000;
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    timeoutMs: 25000,
    extraConfig: { parallel: "always", parallelMinResults: 6 },
    plan: {
      e1: { kind: "ok", sources: makeSources(3, "https://core340-e1.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(3, "https://core340-e2.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://core340-e3.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  assert.equal(
    h.gate.calls.find((c) => c.entryId === "e3")?.budgetMs,
    25000,
    "e3 渠道预算=发出时剩余墙钟 25000（对齐式 max(25000, 3000)=25000）",
  );

  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  // e1/e2 各 3 个不重复来源、共 6 ≥ parallelMinResults=6，已返回渠道=2：双条件成立。
  assert.ok(!h.gate.aborted("e3"), "120ms：双条件成立但 e3 的 3000ms 保底窗口未走完，不得取消 e3");
  assert.ok(!h.gate.settled("e3"), "120ms：e3 仍在途");
  assert.equal(out.settled, false, "120ms：保底窗口保护下搜索不得提前收敛");

  await advanceToOffset(h, 2999);
  assert.ok(!h.gate.aborted("e3"), "2999ms：保底窗口差 1ms 未到期，仍不得取消 e3");
  assert.equal(out.settled, false, "2999ms：搜索仍未收敛");

  await advanceToOffset(h, 3000);
  assert.ok(
    h.gate.aborted("e3"),
    "3000ms：保底窗口到期且无新响应，必须重新判断快停并取消 e3（#340 核心红断言）",
  );
  assert.equal(out.settled, true, "3000ms：取消后搜索必须立即收敛，不得等到 timeoutMs=25000");
  assert.equal(out.ok, true, "3000ms：部分成功默认 → 成功终态（PARA-005）");
  assert.equal(h.clock.now(), T0 + 3000, "收敛墙钟=3000ms");
  const record = h.records[0];
  assert.equal(record?.ms, 3000, "留底 ms=3000（原缺陷为拖到 25000）");
  assert.equal(record?.par?.earlyStop, true, "par.earlyStop=true（发生过快停）");
  assert.ok(!h.jsonContains(h.records, "ENTRY_TIMEOUT"), "记录面不得出现 ENTRY_TIMEOUT");
  assert.ok(!h.jsonContains(out.value ?? {}, "ENTRY_TIMEOUT"), "返回面不得出现 ENTRY_TIMEOUT");

  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "OK"],
      ["e3", PARA_CANCELLED],
    ],
    "hops 按拖动序：e1/e2=OK，e3=PARA_CANCELLED",
  );
  const cancelHop = hopOf(record, "e3");
  assert.ok(
    String(cancelHop?.reason ?? "").includes("快停取消"),
    `e3 取消 reason 须为快停取消族：${cancelHop?.reason}`,
  );
  assert.ok(!String(cancelHop?.reason ?? "").includes("宿主取消"), "e3 不是宿主取消（reason 不得含宿主取消）");
  assert.equal(cancelHop?.ms, 3000, "e3 取消跳 ms=3000（窗口到期当刻）");

  const firstLine = String(out.value?.content ?? "").split("\n")[0];
  assert.ok(firstLine.includes("已取消"), `终态首行须含「已取消」：${firstLine}`);
  assert.ok(!firstLine.includes("失败"), `终态首行不得含「失败」：${firstLine}`);
  assert.equal(firstLine, "并行搜索：2/3 个渠道返回结果，1 个渠道已取消", "PARA-005 冻结串首行");
  assert.equal(out.value?.sources?.length, 6, "e1/e2 合计 6 个去重来源保留在成功结果");
  assert.equal(h.clock.pending().length, 0, "收敛后不得留下悬挂定时器");
});

test("#340 PARA-003 保底窗口到期重判·反向格①去重不足——窗口到期双条件①不成立：不得取消 e3，最终 e3=ENTRY_TIMEOUT、earlyStop=false（缺陷来源 #340，#176）", async () => {
  const entries = pool3();
  entries[2].minBudgetMs = 3000;
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    timeoutMs: 9000,
    extraConfig: { parallel: "always", parallelMinResults: 6 },
    plan: {
      e1: { kind: "ok", sources: makeSources(2, "https://rev1-340-a.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(2, "https://rev1-340-b.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://rev1-340-c.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  // e1/e2 已返回=2（条件②成立），累计去重=4<6（条件①不成立）。
  assert.ok(!h.gate.aborted("e3"), "120ms：双条件①不成立不得取消 e3");
  await advanceToOffset(h, 3000);
  assert.ok(!h.gate.aborted("e3"), "3000ms：e3 窗口到期但累计去重 4<6（条件①仍不成立）不得取消");
  assert.equal(out.settled, false, "窗口到期但条件不成立：搜索不得提前收敛");

  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "e1/e2 有来源 → 部分成功终态");
  const record = h.records[0];
  assert.equal(record?.par?.earlyStop, false, "未发生快停：earlyStop=false");
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "零取消：记录无 PARA_CANCELLED");
  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "OK"],
      ["e3", "ENTRY_TIMEOUT"],
    ],
    "e3 最终仍以 ENTRY_TIMEOUT 收敛（真实超时归因，不记 PARA_CANCELLED）",
  );
  assert.equal(record?.ms, 9000, "窗口到期不取消 → 等到整次墙钟 9000ms");
  assert.equal(h.clock.pending().length, 0, "收敛后不得留下悬挂定时器");
});

test("#340 PARA-003 保底窗口到期重判·反向格②已返回渠道<2——2 渠道池 e1 单独够数、e2 窗口 3000ms 到期仍未返回：不得取消 e2，最终 e2=ENTRY_TIMEOUT、earlyStop=false（缺陷来源 #340，#176）", async () => {
  // 2 渠道池：只有 e1 返回（已返回渠道=1<2）；e2 的窗口到期时条件②仍不成立，不得取消。
  // 墙钟 9000ms 到点时 e2 以 ENTRY_TIMEOUT 收敛（真实超时，不记 PARA_CANCELLED）。
  const entries = [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "bing", name: "渠道二", minBudgetMs: 3000 }),
  ];
  const h = makePara({
    entries,
    refIds: ["e1"],
    timeoutMs: 9000,
    extraConfig: { parallel: "always", parallelMinResults: 6 },
    plan: {
      e1: { kind: "ok", sources: makeSources(6, "https://rev2-340-a.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(1, "https://rev2-340-b.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2"),
    "并行池两渠道必须在任一响应前同时在场",
  );
  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(10);
  // 只有 e1 返回（已返回渠道=1<2），即使累计去重 6≥阈值也不得取消 e2。
  assert.ok(!h.gate.aborted("e2"), "120ms：已返回渠道=1<2，不得取消 e2");
  await advanceToOffset(h, 3000);
  assert.ok(
    !h.gate.aborted("e2"),
    "3000ms：e2 的 3000ms 窗口到期，但已返回渠道仍=1<2（条件②不成立），不得取消",
  );
  assert.equal(out.settled, false, "窗口到期但条件②不成立：搜索不得提前收敛");

  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "e1 有来源 → 部分成功终态");
  const record = h.records[0];
  assert.equal(record?.par?.earlyStop, false, "未发生快停：earlyStop=false");
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "零取消：记录无 PARA_CANCELLED");
  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "ENTRY_TIMEOUT"],
    ],
    "e2 最终以 ENTRY_TIMEOUT 收敛（不记 PARA_CANCELLED）",
  );
  assert.equal(record?.ms, 9000, "条件不成立 → 等到整次墙钟 9000ms");
  assert.equal(h.clock.pending().length, 0, "收敛后不得留下悬挂定时器");
});

test("#340 PARA-003 保底窗口到期重判·反向格③窗口到期前全部返回——不取消、earlyStop=false、零 PARA_CANCELLED、结束后无悬挂定时器（缺陷来源 #340，#176）", async () => {
  const entries = pool3();
  entries[2].minBudgetMs = 5000;
  const h = makePara({
    entries,
    refIds: POOL3_REFS,
    timeoutMs: 9000,
    extraConfig: { parallel: "always", parallelMinResults: 3 },
    plan: {
      e1: { kind: "ok", sources: makeSources(3, "https://rev3-340-a.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(3, "https://rev3-340-b.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://rev3-340-c.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  assert.ok(!h.gate.aborted("e3"), "120ms：双条件成立但 e3 的 5000ms 保底窗口未到期，不得取消");

  await advanceToOffset(h, 200);
  h.gate.release("e3");
  await flush(10);
  assert.ok(!h.gate.aborted("e3"), "窗口到期前 e3 正常返回：不得取消 e3");
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "全部返回：成功终态");
  const record = h.records[0];
  assert.equal(record?.par?.earlyStop, false, "窗口到期前全部返回：earlyStop=false");
  assert.ok(!h.jsonContains(h.records, PARA_CANCELLED), "零取消：无 PARA_CANCELLED");
  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "OK"],
      ["e3", "OK"],
    ],
    "三跳全部 OK（无取消）",
  );
  assert.equal(record?.ms, 200, "提前全部返回：ms=200（未到 5000ms 窗口）");
  assert.equal(h.clock.pending().length, 0, "提前返回后须清理窗口定时器：结束后 clock.pending() 长度为 0");
});

test("#340 PARA-003 保底窗口到期重判·多窗口逐到期——4 渠道 e3 minBudgetMs=3000/e4=5000：3000ms 只取消 e3、e4 仍受保护，5000ms 再取消 e4、earlyStop=true、ms=5000、两跳 PARA_CANCELLED（第一次取消后仍须继续逐到期重判；缺陷来源 #340，#176）", async () => {
  const entries = [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "渠道三", minBudgetMs: 3000 }),
    makeEntry({ id: "e4", type: "exa", name: "渠道四", credentialRef: refOf("e4"), minBudgetMs: 5000 }),
  ];
  const h = makePara({
    entries,
    refIds: ["e1", "e2", "e4"],
    timeoutMs: 25000,
    extraConfig: { parallel: "always", parallelMinResults: 6 },
    plan: {
      e1: { kind: "ok", sources: makeSources(3, "https://mw340-e1.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(3, "https://mw340-e2.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://mw340-e3.invalid/doc") },
      e4: { kind: "ok", sources: makeSources(1, "https://mw340-e4.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3") && h.gate.entered("e4"),
    "并行池四渠道必须在任一响应前同时在场",
  );
  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  assert.ok(!h.gate.aborted("e3") && !h.gate.aborted("e4"), "120ms：e3/e4 的保底窗口都未到期，不得取消");
  assert.equal(out.settled, false, "120ms：e3/e4 仍在途，搜索未收敛");

  await advanceToOffset(h, 3000);
  assert.ok(h.gate.aborted("e3"), "3000ms：e3 的 3000ms 窗口到期必须取消 e3");
  assert.ok(!h.gate.aborted("e4"), "3000ms：e4 的 5000ms 窗口未到期，仍受保护不得取消");
  assert.equal(out.settled, false, "3000ms：e4 仍在途，搜索未收敛");

  await advanceToOffset(h, 5000);
  assert.ok(
    h.gate.aborted("e4"),
    "5000ms：e4 窗口到期必须继续重判并取消 e4（不能因第一次取消就停止后续重判）",
  );
  assert.equal(out.settled, true, "5000ms：两路取消后立即收敛");
  assert.equal(out.ok, true, "终态成功（部分成功默认）");
  assert.equal(h.clock.now(), T0 + 5000, "收敛墙钟=5000ms");
  const record = h.records[0];
  assert.equal(record?.ms, 5000, "留底 ms=5000");
  assert.equal(record?.par?.earlyStop, true, "par.earlyStop=true");
  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "OK"],
      ["e3", PARA_CANCELLED],
      ["e4", PARA_CANCELLED],
    ],
    "两跳 PARA_CANCELLED（拖动序）＋e1/e2 OK",
  );
  for (const id of ["e3", "e4"]) {
    assert.ok(
      String(hopOf(record, id)?.reason ?? "").includes("快停取消"),
      `${id} 取消 reason 须为快停取消族：${hopOf(record, id)?.reason}`,
    );
  }
  assert.ok(!h.jsonContains(h.records, "ENTRY_TIMEOUT"), "记录面不得出现 ENTRY_TIMEOUT");
  const firstLine = String(out.value?.content ?? "").split("\n")[0];
  assert.equal(firstLine, "并行搜索：2/4 个渠道返回结果，2 个渠道已取消", "PARA-005 首行冻结串");
  assert.ok(firstLine.includes("已取消") && !firstLine.includes("失败"), "首行含已取消、不含失败");
  assert.equal(h.clock.pending().length, 0, "终态后不得留下悬挂定时器");
});

test("#340 PARA-003 保底窗口到期重判·0/3/5 秒多通道逐到期＋第 4 秒正常返回——e3 0s 立即取消、e4 3s 取消、e5 5s 保护内第 4 秒 OK；earlyStop 是事实不是锁，ms=4000、两跳 PARA_CANCELLED（缺陷来源 #340，#176）", async () => {
  const entries = [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "零秒保底", minBudgetMs: 0 }),
    makeEntry({ id: "e4", type: "exa", name: "三秒保底", credentialRef: refOf("e4"), minBudgetMs: 3000 }),
    makeEntry({ id: "e5", type: "brave", name: "五秒保底", credentialRef: refOf("e5"), minBudgetMs: 5000 }),
  ];
  const h = makePara({
    entries,
    refIds: ["e1", "e2", "e4", "e5"],
    timeoutMs: 25000,
    extraConfig: { parallel: "always", parallelMinResults: 6 },
    plan: {
      e1: { kind: "ok", sources: makeSources(3, "https://mw035-340-e1.invalid/doc") },
      e2: { kind: "ok", sources: makeSources(3, "https://mw035-340-e2.invalid/doc") },
      e3: { kind: "ok", sources: makeSources(1, "https://mw035-340-e3.invalid/doc") },
      e4: { kind: "ok", sources: makeSources(1, "https://mw035-340-e4.invalid/doc") },
      e5: { kind: "ok", sources: makeSources(1, "https://mw035-340-e5.invalid/doc") },
    },
  });
  const p = h.search();
  const out = trackOutcome(p);
  await flush(10);
  assert.ok(
    h.gate.entered("e1") &&
      h.gate.entered("e2") &&
      h.gate.entered("e3") &&
      h.gate.entered("e4") &&
      h.gate.entered("e5"),
    "并行池五渠道必须在任一响应前同时在场",
  );
  await advanceToOffset(h, 120);
  h.gate.release("e1");
  await flush(5);
  h.gate.release("e2");
  await flush(10);
  assert.ok(h.gate.aborted("e3"), "120ms：双条件成立，0 秒保底不受窗口保护，必须立即被取消");
  assert.ok(!h.gate.aborted("e4"), "120ms：3 秒保底未到期，仍受保护");
  assert.ok(!h.gate.aborted("e5"), "120ms：5 秒保底未到期，仍受保护");
  assert.equal(out.settled, false, "120ms：e4/e5 仍在途，搜索未收敛");
  assert.equal(h.clock.now(), T0 + 120, "0 秒渠道取消发生在双条件成立当刻 120ms");

  await advanceToOffset(h, 3000);
  assert.ok(
    h.gate.aborted("e4"),
    "3000ms：3 秒保底窗口到期必须取消 e4（earlyStop=true 不得是阻止后续重判的锁）",
  );
  assert.ok(!h.gate.aborted("e5"), "3000ms：5 秒保底未到期，仍不得取消 e5");
  assert.equal(out.settled, false, "3000ms：e5 仍在途，搜索不得收敛");

  await advanceToOffset(h, 4000);
  h.gate.release("e5");
  await flush(10);
  assert.equal(out.settled, true, "4000ms：e5 正常返回后搜索收敛");
  assert.equal(out.ok, true, "终态成功");
  assert.equal(h.clock.now(), T0 + 4000, "整次搜索在 4000ms 结束（非 5000ms 窗口/25000ms 墙钟）");
  const record = h.records[0];
  assert.equal(record?.ms, 4000, "留底 ms=4000");
  assert.equal(record?.par?.earlyStop, true, "发生过快停：par.earlyStop=true");
  assert.deepEqual(
    record?.hops?.map((hop) => [hop.entryId, hop.code]),
    [
      ["e1", "OK"],
      ["e2", "OK"],
      ["e3", PARA_CANCELLED],
      ["e4", PARA_CANCELLED],
      ["e5", "OK"],
    ],
    "0s/3s 两跳 PARA_CANCELLED；5s 渠道第 4 秒正常返回=OK 不计取消",
  );
  for (const id of ["e3", "e4"]) {
    assert.ok(
      String(hopOf(record, id)?.reason ?? "").includes("快停取消"),
      `${id} 取消 reason 须为快停取消族：${hopOf(record, id)?.reason}`,
    );
  }
  assert.equal(hopOf(record, "e5")?.ms, 4000, "e5 正常返回跳 ms=4000");
  assert.ok(!h.jsonContains(h.records, "ENTRY_TIMEOUT"), "记录面不得出现 ENTRY_TIMEOUT");
  const firstLine = String(out.value?.content ?? "").split("\n")[0];
  assert.equal(firstLine, "并行搜索：3/5 个渠道返回结果，2 个渠道已取消", "PARA-005 首行冻结串");
  assert.ok(firstLine.includes("已取消") && !firstLine.includes("失败"), "首行含已取消、不含失败");
  assert.equal(out.value?.sources?.length, 7, "e1/e2 6 源＋e5 第 4 秒返回 1 源=7 源");
  assert.equal(h.clock.pending().length, 0, "第 4 秒全部返回后须清理 5 秒窗口定时器，不得悬挂");
});
