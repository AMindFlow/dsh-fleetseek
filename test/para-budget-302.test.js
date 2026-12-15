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
import { createSearchChain } from "../src/search.js";
import { makeEntry, makeSavedConfig, makeSources, ENTRY_CODES } from "./helpers/contract.js";
import { refOf, refsFor } from "./helpers/search-oracle.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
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
