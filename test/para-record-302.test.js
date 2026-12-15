// Refs #302 — WP-B「并行调度＋合并层」先红测试族之五：PARA-007 留底与记录披露（先红后绿，#176 纪律）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-007（留底与记录披露）。
// 留底观察面＝createSearchChain 的 onSearchLog 注入（镜像 searchlog-chain-218 setupChainWithLog 的
// 采集写法——logCapture 同款自建，helper 只读复用）；记录形状封闭集沿用 SRH-001。
//
// ─── 红源登记（#176 先红面）───────────────────────────────────────────────────────────────
// 本分支 src/search.js 无并行路径：①②④格并发在场断言先落红（deferred 门承 para-mode-302）；
// `par` 顶层字段族完全缺席＝①格红源之二。③反向锁定族（省略/off 逐字节零 par）＝v-current 即绿
// 的基线钉（如实登记非先红），并行接线后仍须逐字节保持。
// PARA_CANCELLED 用字符串字面（常量 commit 在姊妹分支 feat/parallel-search-302 侧）。
// 门后端每渠道进场即发一次 ctx.fetch——出站请求数（hop.out 估算口径）有真实账面可核。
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
const QUERY = "并行留底302合成查询";
const PARA_CANCELLED = "PARA_CANCELLED"; // 常量 commit 在姊妹分支，字面断言

// ─── 装置（deferred 门台架＋onSearchLog 留底采集；样本内联）────────────────────────────────

function abortError() {
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

function createGate(autoRelease = false) {
  const deferred = new Map();
  const gate = {
    autoRelease,
    events: [],
    entered(id) {
      return gate.events.includes(`enter:${id}`);
    },
    anySettled() {
      return gate.events.some((e) => e.startsWith("settle:"));
    },
    wait(id) {
      if (gate.autoRelease) return Promise.resolve();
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

function createGateBackend(type, plan, gate) {
  return {
    type,
    async search(ctx) {
      const id = ctx.entry.id;
      gate.events.push(`enter:${id}`);
      // 已取消则零出站直接拒——护住「未出站渠道 out:0」事实面（真实适配器不发已取消的出站）。
      if (ctx.signal?.aborted) throw abortError();
      // 一次真实出站：hop.out 与出站冻结都有实际计数（响应内容不参与门内判定）。
      ctx.fetch("https://rec-302.invalid/ping").catch(() => {});
      const aborted = new Promise((_, reject) => {
        const sig = ctx.signal;
        if (!sig) return;
        const onAbort = () => reject(abortError());
        if (sig.aborted) onAbort();
        else sig.addEventListener("abort", onAbort, { once: true });
      });
      await Promise.race([gate.wait(id), aborted]);
      gate.events.push(`settle:${id}`);
      const p = plan[id];
      if (!p) throw new TypeError(`#302 门格：条目 ${id} 不在 plan（不应被调用）`);
      if (p.kind === "fail") {
        const err = new Error("合成网关失败（#302 留底门）");
        err.code = p.code ?? ENTRY_CODES.NETWORK;
        throw err;
      }
      return { sources: p.sources ?? [] };
    },
  };
}

function makePara({ entries, plan, refIds = [], extraConfig, timeoutMs = 9000, autoRelease = false }) {
  const clock = createControlledClock({ now: T0 });
  const fetchFn = createFakeFetch({ default: { status: 200, body: {} }, clock });
  const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
  const credentials = createFakeCredentials({ refs: refsFor(...refIds) });
  const logCapture = createLogCapture();
  const records = [];
  const gate = createGate(autoRelease);
  const backends = new Map();
  for (const type of new Set(entries.map((e) => e.type))) {
    backends.set(type, createGateBackend(type, plan, gate));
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
      throw new Error(`[para-record-302] 搜索未在受控时间内收敛。pending=${JSON.stringify(clock.pending())}`);
    }
    return outcome;
  }
  return {
    chain,
    clock,
    transport,
    fetchFn,
    logCapture,
    records,
    gate,
    search(signal) {
      return chain.search({ query: QUERY }, signal);
    },
    runUntilSettled,
  };
}

function pool3() {
  return [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "渠道三" }),
  ];
}
const POOL3_REFS = ["e1", "e2"];
const ALWAYS = { parallel: "always" };
const ALWAYS_MIN3 = { parallel: "always", parallelMinResults: 3 };
const ALL_OK = {
  e1: { kind: "ok", sources: makeSources(1, "https://rg-302.invalid/a") },
  e2: { kind: "ok", sources: makeSources(1, "https://rg-302.invalid/b") },
  e3: { kind: "ok", sources: makeSources(1, "https://rg-302.invalid/c") },
};

/** 并发在场前提＋放门收敛。 */
async function settleAll(h, p, releaseOrder) {
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && h.gate.entered("e3"),
    "并行池三渠道必须在任一响应前同时在场",
  );
  if (releaseOrder) {
    for (const id of releaseOrder) {
      h.gate.release(id);
      await flush(5);
    }
  } else {
    h.gate.releaseAll();
  }
  return h.runUntilSettled(p);
}

// ═══════════════════════════════════════════════════════════════════════════════
// ①par 逐字段格（PARA-007：par = { mode, pool(拖动序), tail?, budgetMs, earlyStop, fusion }）
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-007 par格A·always 无尾巴 earlyStop=false——par 逐字段等值＋tail 空省略该键（红源=无并行路径/无 par 面）", async () => {
  const h = makePara({ entries: pool3(), refIds: POOL3_REFS, extraConfig: ALWAYS, plan: { ...ALL_OK } });
  const settled = await settleAll(h, h.search());
  assert.equal(settled.ok, true);
  const rec = h.records[0];
  assert.deepEqual(
    rec.par,
    { mode: "always", pool: ["e1", "e2", "e3"], budgetMs: 9000, earlyStop: false, fusion: "rrf" },
    "par 逐字段等值（mode/pool 拖动序/budgetMs 有效墙钟/earlyStop 恒在场/fusion）",
  );
  assert.ok(!Object.hasOwn(rec.par, "tail"), "无尾巴段省略该键（空则省略，PARA-007）");
});

test("#302 PARA-007 par格B·earlyStop=true 两态之一——快停场景 par.earlyStop=true（红源=无并行路径/无 par 面）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS_MIN3,
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://rh-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(4, "https://rh-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://rh-302.invalid/c") },
    },
  });
  const settled = await settleAll(h, h.search(), ["e1", "e2"]);
  assert.equal(settled.ok, true);
  assert.equal(h.records[0].par.earlyStop, true, "触发快停的搜索 earlyStop=true 并留存记录（PARA-003）");
  assert.deepEqual(h.records[0].par.pool, ["e1", "e2", "e3"], "pool 仍为全池拖动序（被取消渠道曾在池内）");
});

test("#302 PARA-007 par格C·always＋tail 在场——parallelMaxProviders=2：par.tail=拖动序剩余段（红源=无并行路径/无 par 面）", async () => {
  const entries = [
    ...pool3(),
    makeEntry({ id: "e4", type: "brave", name: "渠道四", credentialRef: refOf("e4") }),
  ];
  const h = makePara({
    entries,
    refIds: ["e1", "e2", "e4"],
    extraConfig: { parallel: "always", parallelMaxProviders: 2 },
    plan: { ...ALL_OK, e4: { kind: "ok", sources: [] } },
  });
  const p = h.search();
  await flush(10);
  assert.ok(
    h.gate.entered("e1") && h.gate.entered("e2") && !h.gate.entered("e3") && !h.gate.entered("e4"),
    "封顶后池=拖动序前 2，尾巴 e3/e4 池任一成功前零调用",
  );
  h.gate.releaseAll();
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, true, "池任一渠道成功＝成功终态");
  const rec = h.records[0];
  assert.deepEqual(
    rec.par,
    { mode: "always", pool: ["e1", "e2"], tail: ["e3", "e4"], budgetMs: 9000, earlyStop: false, fusion: "rrf" },
    "par.tail=拖动序剩余段（PARA-001 尾巴段＋PARA-007 形制）",
  );
  assert.deepEqual(rec.hops.map((hop) => hop.entryId), ["e1", "e2"], "池任一成功：尾巴零出站零 hop（PARA-001）");
});

// ─── 整合轮翻正（#302，#176）：par格D auto 态 ─────────────────────────────────────────────
// 原 SKIP 注（WP-B）：「par.mode=auto 依赖 PARA-002 路由接线」——main 已含并行调度器与
// PARA-002 路由接线，翻正为真断言双格。auto 决策 ruleId 语料由 para-route-302 钉，本族只钉
// par 留底承载面（PARA-007）。查询经 classifyAutoRoute 实跑核过：串行面=default-serial 兜底、
// 并行面=freshness 时效信号（任务例「A 对比 B 最新」同款要素）。
const AUTO_SERIAL_Q = "开源 项目 贡献 指南"; // default-serial 兜底（无快路径命中、无多渠道信号）
const AUTO_PARALLEL_Q = "A 对比 B 最新进展"; // freshness→parallel（对比＝breadth 要素同在场）

test("#302 PARA-007 par格D·auto＋default-serial 查询——串行直通零 par，记录与 off 态同形（整合轮翻正（#302））", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "auto" },
    autoRelease: true, // auto 判串行＝直通：门即时放行，e1 成功即停
    plan: {
      e1: { kind: "ok", sources: makeSources(1, "https://ra-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(1, "https://ra-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://ra-302.invalid/c") },
    },
  });
  const settled = await h.runUntilSettled(h.chain.search({ query: AUTO_SERIAL_Q }));
  assert.equal(settled.ok, true);
  const rec = h.records[0];
  assert.deepEqual(
    Object.keys(rec).sort(),
    ["end", "hops", "ms", "q", "ts"],
    "auto 判串行：SRH-001 封闭字段集零 par 键（PARA-001 直通面——判定串行不建并行层）",
  );
  assert.ok(!Object.hasOwn(rec, "par"), "auto＋default-serial 零 par（与省略/off 逐字节同形纪律一致）");
  assert.deepEqual(rec.hops.map((hop) => hop.entryId), ["e1"], "串行 FB-001 首个成功即停（直通＝现行串行零改动）");
  assert.ok(!h.gate.entered("e2"), "判串行：后续渠道零调用");
});

test("#302 PARA-007 par格D·auto＋并行判定查询——par.mode=auto＋pool 在场，除 mode 外与 always 面逐字段等值（整合轮翻正（#302））", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: { parallel: "auto" },
    plan: { ...ALL_OK },
  });
  const settled = await settleAll(h, h.chain.search({ query: AUTO_PARALLEL_Q }));
  assert.equal(settled.ok, true);
  assert.deepEqual(
    h.records[0].par,
    { mode: "auto", pool: ["e1", "e2", "e3"], budgetMs: 9000, earlyStop: false, fusion: "rrf" },
    "par.mode=auto（判定态原样留底）＋pool 拖动序在场；budgetMs/earlyStop/fusion 与 par格A 逐字段等值、tail 空省略",
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// ②hops 拖动序确定性格：并发的完成时序不进入记录（确定性纪律）
// ═══════════════════════════════════════════════════════════════════════════════

async function hopsWithReleaseOrder(order) {
  const h = makePara({ entries: pool3(), refIds: POOL3_REFS, extraConfig: ALWAYS, plan: { ...ALL_OK } });
  const settled = await settleAll(h, h.search(), order);
  assert.equal(settled.ok, true);
  return h.records[0].hops;
}

test("#302 PARA-007 hops·拖动序确定性格——完成时序 [e3,e2,e1] vs [e2,e1,e3] 打乱两次 hops 逐字节等值（红源=无并行路径）", async () => {
  const hopsA = await hopsWithReleaseOrder(["e3", "e2", "e1"]);
  const hopsB = await hopsWithReleaseOrder(["e2", "e1", "e3"]);
  assert.deepEqual(hopsA.map((hop) => hop.entryId), ["e1", "e2", "e3"], "hops 按拖动顺序排列");
  assert.equal(JSON.stringify(hopsA), JSON.stringify(hopsB), "两打乱完成时序 hops 逐字节等值");
  for (const hop of hopsA) assert.equal(hop.code, "OK", "成功跳 code=OK 现行语义");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ③反向锁定族：parallel 省略／"off" 记录逐字节零 par（v-current 即绿，接线后仍须保持）
// ═══════════════════════════════════════════════════════════════════════════════

async function serialRecord(extraConfig) {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig,
    autoRelease: true,
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "ok", sources: makeSources(2, "https://ri-302.invalid/a") },
    },
  });
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, true, "串行两跳链成功（e1 失败→e2 成功）");
  return h.records[0];
}

test("#302 PARA-007 反向锁定格·省略/off 记录逐字节零 par——封闭字段集无 par 键且两形态 JSON 全等（反向锁定钉：v-current 即绿，如实登记非先红）", async () => {
  const recOmit = await serialRecord(undefined);
  const recOff = await serialRecord({ parallel: "off" });
  assert.deepEqual(Object.keys(recOmit).sort(), ["end", "hops", "ms", "q", "ts"], "SRH-001 封闭字段集：零 par 键");
  assert.ok(!Object.hasOwn(recOmit, "par") && !Object.hasOwn(recOff, "par"), "off/省略零 par");
  assert.equal(JSON.stringify(recOmit), JSON.stringify(recOff), "省略与显式 off 记录逐字节全等（PARA-001 反向面）");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ④被取消渠道 hops 承载：快停在途 out≥1 格＋未出站 out:0＋reason「宿主取消」格
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-007 取消hop格A·快停在途渠道 out≥1——被取消渠道 hop 承载出站事实（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS_MIN3,
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://rj-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(4, "https://rj-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://rj-302.invalid/c") },
    },
  });
  const settled = await settleAll(h, h.search(), ["e1", "e2"]);
  assert.equal(settled.ok, true);
  const cancelHop = h.records[0].hops.find((hop) => hop.entryId === "e3");
  assert.ok(cancelHop, "被取消渠道必有 hop（事实经留底承载）");
  assert.equal(cancelHop.code, PARA_CANCELLED, "在途取消按 PARA_CANCELLED 记录（字面，常量在姊妹分支）");
  assert.ok(cancelHop.out >= 1, `在途中止渠道出站事实 out≥1（如实承载）：实际 out=${cancelHop.out}`);
});

test("#302 PARA-007 取消hop格B·宿主取消未出站渠道 out=0＋reason「宿主取消」——起点即 abort 三渠道全部承载（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS,
    plan: { ...ALL_OK },
  });
  const ac = new AbortController();
  const p = h.search(ac.signal);
  ac.abort(); // 池起点前即取消：已计划渠道按 PARA_CANCELLED 承载 out:0 事实
  const settled = await h.runUntilSettled(p);
  assert.equal(settled.ok, false);
  assert.equal(settled.error?.name, "AbortError", "宿主取消终态 CANCELLED 现行形不变");
  assert.equal(h.records[0]?.end, "CANCELLED");
  const hops = h.records[0].hops;
  assert.deepEqual(hops.map((hop) => hop.entryId), ["e1", "e2", "e3"], "已计划渠道全承载且按拖动序");
  for (const hop of hops) {
    assert.equal(hop.code, PARA_CANCELLED, `渠道 ${hop.entryId} 在途/未出站取消记 PARA_CANCELLED`);
    assert.equal(hop.out, 0, `渠道 ${hop.entryId} 未出站事实 out:0 如实承载（PARA-007）`);
    assert.ok(String(hop.reason).includes("宿主取消"), `reason=「宿主取消」（PARA-007）：${hop.reason}`);
  }
});
