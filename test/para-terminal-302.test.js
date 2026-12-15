// Refs #302 — WP-B「并行调度＋合并层」先红测试族之四：PARA-005 终态与并行标注（先红后绿，#176 纪律）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-005（终态与并行标注）。
// 冻结串＝PARA-005 规范字面（从规格文档抄录，勿手打；提交前用 grep -F 对 spec 复核字节一致）：
//   zh 主干：`并行搜索：N/M 个渠道返回结果`；条件段：`，X 个渠道失败`、`，Y 个渠道已取消`（失败在前、取消在后）。
//
// ─── 红源登记（#176 先红面）───────────────────────────────────────────────────────────────
// 本分支 src/search.js 无并行路径与标注行 → 各矩阵格并发在场断言干净落红（deferred 门，
// 承 para-mode-302 C2 段纪律）。PARA_CANCELLED 用字符串字面（常量 commit 在姊妹分支）。
// en 冻结串语言 seam 现行实现不存在（FB-002 面为 zh 字面量）→ en 矩阵整体 SKIP（见下）。
// 串行零产生反向格＝v-current 即绿的反向锁定钉（如实登记非先红），并行接线后仍须保持。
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
const QUERY = "并行终态302合成查询";
const PARA_CANCELLED = "PARA_CANCELLED"; // 常量 commit 在姊妹分支，字面断言

// ─── PARA-005 冻结串（zh；N/M/X/Y 代入实数后逐字断言）────────────────────────────────────
const FROZEN_ZH_HEAD = (n, m) => `并行搜索：${n}/${m} 个渠道返回结果`;
const FROZEN_ZH_FAIL = (x) => `，${x} 个渠道失败`;
const FROZEN_ZH_CANCEL = (y) => `，${y} 个渠道已取消`;

// ─── 装置（与 para-budget-302 同族 deferred 门台架；样本内联不共享 helper 文件）────────────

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

function createGateBackend(type, plan, gate, clock) {
  return {
    type,
    async search(ctx) {
      const id = ctx.entry.id;
      gate.events.push(`enter:${id}`);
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
        const err = new Error("合成网关失败（#302 终态门）");
        err.code = p.code ?? ENTRY_CODES.NETWORK;
        throw err;
      }
      return { sources: p.sources ?? [] };
    },
  };
}

function makePara({ entries, plan, refIds = [], extraConfig, timeoutMs = 9000, autoRelease = false }) {
  const clock = createControlledClock({ now: T0 });
  const fetchFn = createFakeFetch({ default: "never", clock });
  const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
  const credentials = createFakeCredentials({ refs: refsFor(...refIds) });
  const logCapture = createLogCapture();
  const records = [];
  const gate = createGate(autoRelease);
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
      throw new Error(`[para-terminal-302] 搜索未在受控时间内收敛。pending=${JSON.stringify(clock.pending())}`);
    }
    return outcome;
  }
  return {
    chain,
    clock,
    transport,
    fetchFn,
    backends,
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

/** 并发在场前提（红源钉：串行只 enter:e1）＋放门收敛。 */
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
// ①首行标注矩阵（zh）：无异常不冠行／有失败／有取消／两者兼有且失败段在前——冻结串逐字断言
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-005 标注矩阵A·无失败无取消不冠标注行——三渠道全成功 content 无并行标注行（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS,
    plan: {
      e1: { kind: "ok", sources: makeSources(1, "https://ta-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(1, "https://ta-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://ta-302.invalid/c") },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p);
  assert.equal(settled.ok, true);
  const content = String(settled.value.content ?? "");
  assert.ok(!content.includes("并行搜索："), `全成功无异常不得冠标注行：${content}`);
});

test("#302 PARA-005 标注矩阵B·有失败——e1 失败两渠道成功：首行冻结串逐字（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS,
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "ok", sources: makeSources(1, "https://tb-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://tb-302.invalid/c") },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p);
  assert.equal(settled.ok, true, "部分成功＝默认成功终态");
  assert.equal(
    String(settled.value.content).split("\n")[0],
    FROZEN_ZH_HEAD(2, 3) + FROZEN_ZH_FAIL(1),
    "首行逐字=『并行搜索：2/3 个渠道返回结果，1 个渠道失败』",
  );
});

test("#302 PARA-005 标注矩阵C·有取消——快停取消 e3：首行冻结串逐字（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS_MIN3,
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://tc-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(4, "https://tc-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://tc-302.invalid/c") },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p, ["e1", "e2"]); // 双条件成立后 e3 被实现方取消
  assert.equal(settled.ok, true);
  assert.equal(
    String(settled.value.content).split("\n")[0],
    FROZEN_ZH_HEAD(2, 3) + FROZEN_ZH_CANCEL(1),
    "首行逐字=『并行搜索：2/3 个渠道返回结果，1 个渠道已取消』",
  );
});

test("#302 PARA-005 标注矩阵D·两者兼有且失败段在前——e1 失败＋e2 够数快停取消 e3：首行冻结串逐字（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS_MIN3,
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "ok", sources: makeSources(5, "https://td-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://td-302.invalid/c") },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p, ["e1", "e2"]); // 已返回=2（失败计返回）、去重 5≥3 → 取消 e3
  assert.equal(settled.ok, true);
  assert.equal(
    String(settled.value.content).split("\n")[0],
    FROZEN_ZH_HEAD(1, 3) + FROZEN_ZH_FAIL(1) + FROZEN_ZH_CANCEL(1),
    "首行逐字=『并行搜索：1/3 个渠道返回结果，1 个渠道失败，1 个渠道已取消』（失败段在前）",
  );
});

test("SKIP #302 PARA-005 标注矩阵 en 面——`Parallel search: N of M channels returned results` × 追加段四格", (t) => {
  t.skip("待整合轮：现行 FB-002 面为 zh 字面量、语言 seam 不存在；en 冻结串入实现语言面时并入矩阵（#176）");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ②全败 attempts 拖动顺序确定性格：完成时序两打乱 → attempts 等值（拖动序非完成时序）
// ═══════════════════════════════════════════════════════════════════════════════

async function runAllFail(releaseOrder) {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS,
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "fail", code: ENTRY_CODES.QUOTA },
      e3: { kind: "fail", code: ENTRY_CODES.BAD_RESPONSE },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p, releaseOrder);
  assert.equal(settled.ok, false);
  assert.equal(settled.error?.code, "CHAIN_UPSTREAM_FAILURES", "全败终态码不变");
  return settled.error.details.attempts;
}

test("#302 PARA-005 全败 attempts·拖动序两打乱等值格——完成时序 [e1,e2,e3] vs [e3,e1,e2] attempts 等值（红源=无并行路径）", async () => {
  const a1 = await runAllFail(["e1", "e2", "e3"]);
  const a2 = await runAllFail(["e3", "e1", "e2"]);
  assert.deepEqual(a1.map((a) => a.entryId), ["e1", "e2", "e3"], "attempts 按拖动顺序非完成时序");
  assert.deepEqual(a1, a2, "两打乱完成时序 attempts 全串等值（确定性纪律）");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ③PARA_CANCELLED 不入 attempts/failed ＋串行零产生反向断言
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-005 PARA_CANCELLED 不入 attempts·全败 attempts 零 PARA_CANCELLED＋取消场景成功终态无 attempts（红源=无并行路径）", async () => {
  // 格 a：全败（无取消可达——快停双条件需 ≥1 结果）attempts 只有既有归因码。
  const attempts = await runAllFail(["e1", "e2", "e3"]);
  assert.ok(!JSON.stringify(attempts).includes(PARA_CANCELLED), "attempts 零 PARA_CANCELLED（不入列）");
  // 格 b：取消场景为部分成功终态——无 attempts；取消事实仅经留底 hop 承载。
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS_MIN3,
    plan: {
      e1: { kind: "ok", sources: makeSources(5, "https://tf-302.invalid/a") },
      e2: { kind: "ok", sources: makeSources(4, "https://tf-302.invalid/b") },
      e3: { kind: "ok", sources: makeSources(1, "https://tf-302.invalid/c") },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p, ["e1", "e2"]);
  assert.equal(settled.ok, true);
  assert.ok(!Object.hasOwn(settled.value, "attempts"), "成功终态零 attempts——PARA_CANCELLED 更不入列");
  const cancelHop = h.records[0].hops.find((hop) => hop.entryId === "e3");
  assert.equal(cancelHop?.code, PARA_CANCELLED, "取消事实经留底 hop 承载（字面断言，常量在姊妹分支）");
});

test("#302 PARA-005 串行零产生反向格——parallel 省略全败链 attempts/留底零 PARA_CANCELLED（反向锁定钉：v-current 即绿，如实登记非先红）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: undefined, // 省略 parallel＝off
    autoRelease: true, // 串行直通：门即时放行，无需在场性断言
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e3: { kind: "fail", code: ENTRY_CODES.BAD_RESPONSE },
    },
  });
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, false);
  assert.equal(settled.error?.code, "CHAIN_UPSTREAM_FAILURES");
  assert.ok(
    !JSON.stringify([settled.error.details, h.records]).includes(PARA_CANCELLED),
    "串行与 off 态零产生 PARA_CANCELLED（PARA-005 反向锁定面，接线后仍须成立）",
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// ④全空成功终态格（FB-004 语义不变：OK_EMPTY）
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-005 全空成功格——三渠道明确空结果：sources=[] truncated=false 留底 OK_EMPTY 无标注行（红源=无并行路径）", async () => {
  const h = makePara({
    entries: pool3(),
    refIds: POOL3_REFS,
    extraConfig: ALWAYS,
    plan: {
      e1: { kind: "ok", sources: [] },
      e2: { kind: "ok", sources: [] },
      e3: { kind: "ok", sources: [] },
    },
  });
  const p = h.search();
  const settled = await settleAll(h, p);
  assert.equal(settled.ok, true, "全渠道明确空＝成功终态（无失败不报错）");
  assert.deepEqual(settled.value, { sources: [], truncated: false }, "全空返回形不变（content 省略）");
  assert.equal(h.records[0]?.end, "OK_EMPTY", "留底终态 OK_EMPTY");
});

// ═══════════════════════════════════════════════════════════════════════════════
// ⑤整合轮翻正（#302，#176）：尾巴命中首行标注格＋正文渠道 POOL key 位次标注行格。
//   · 尾巴格 N/M 判据＝PARA-005 冻结要素「N=有结果渠道数；M=实际发出渠道数（不含
//     SKIPPED_NO_KEY）」——池全败（2 发出）＋尾巴首发命中（1 发出）：M=2+1=3、N=1，
//     与实现 runTail「dispatched=poolLength+(i+1)」面互证一致（spec 与实现无冲突）。
//   · key 位次格＝PARA-005 修订面「渠道归属行（POOL key 位次）仍由正文渠道自身现行文本
//     承载，与并行标注行各占一行」；文案照 src（NAM-008「把」退役→「已使用第 N/M 个 key」）。
// ═══════════════════════════════════════════════════════════════════════════════

test("#302 PARA-005 尾巴命中首行标注格——池全败→尾巴首条成功：首行「并行搜索：1/3 个渠道返回结果，2 个渠道失败」逐字（整合轮翻正（#302））", async () => {
  const entries = [
    makeEntry({ id: "e1", type: "tavily", name: "渠道一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "渠道二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e4", type: "brave", name: "尾巴四", credentialRef: refOf("e4") }),
  ];
  const h = makePara({
    entries,
    plan: {
      e1: { kind: "fail", code: ENTRY_CODES.NETWORK },
      e2: { kind: "fail", code: ENTRY_CODES.QUOTA },
      e4: { kind: "ok", sources: makeSources(1, "https://tg-302.invalid/tail") },
    },
    refIds: ["e1", "e2", "e4"],
    extraConfig: { parallel: "always", parallelMaxProviders: 2 }, // 池＝前 2（e1,e2），尾巴＝[e4]
    autoRelease: true,
  });
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, true, "池全败→尾巴段成功＝FB-001 首个有结果即停（PARA-001 尾巴语义）");
  assert.equal(
    String(settled.value.content).split("\n")[0],
    FROZEN_ZH_HEAD(1, 3) + FROZEN_ZH_FAIL(2),
    "尾巴命中首行逐字＝「并行搜索：1/3 个渠道返回结果，2 个渠道失败」：N=有结果渠道数 1、M=实际发出 3（池 2＋尾巴已发出 1，PARA-005 冻结要素）",
  );
  assert.equal(
    String(settled.value.content).split("\n")[0],
    `并行搜索：1/3 个渠道返回结果，2 个渠道失败`,
    "冻结串直书对照同款（FROZEN 拼装与规范字面互证）",
  );
  assert.deepEqual(h.records[0].hops.map((hop) => hop.entryId), ["e1", "e2", "e4"], "hops 拖动序：尾巴命中跳在池段跳后（PARA-007 确定性）");
  assert.deepEqual(h.records[0].par.tail, ["e4"], "par.tail 留底尾巴段构成");
});

// scripted 轮替后端（fetch 层按 key 定结局；每候选 key 恰好一次 ctx.fetch 出站——承本族
// 「样本内联不共享 helper」纪律，与 para-budget-302 整合轮同款自建，不跨文件引私货）。
const ROT_URL = (key) => `https://rot-302.invalid/search?k=${encodeURIComponent(key ?? "")}`;
const rotMatch = (owner) => ((u) => String(u).includes(encodeURIComponent(SYNTHETIC_KEY(owner))));

function createRotationBackend(type, content) {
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
      return { sources: Array.isArray(body?.sources) ? body.sources : [], content };
    },
  };
}

test("#302 PARA-005 正文渠道 POOL key 位次标注行格——并行标注行＋「已使用第 2/2 个 key」各占一行，正文随后（整合轮翻正（#302））", async () => {
  const h = makePara({
    entries: [
      makeEntry({ id: "c1", type: "openai", name: "正文渠道", credentialRefs: [refOf("pc1a"), refOf("pc1b")] }),
      makeEntry({ id: "c2", type: "bing", name: "纯来源渠道" }),
      makeEntry({ id: "c3", type: "tavily", name: "失败渠道", credentialRef: refOf("c3") }),
    ],
    plan: {
      c2: { kind: "ok", sources: makeSources(1, "https://kb-302.invalid/solo") },
      c3: { kind: "fail", code: ENTRY_CODES.NETWORK },
    },
    refIds: ["pc1a", "pc1b", "c3"],
    extraConfig: ALWAYS,
    autoRelease: true,
  });
  h.fetchFn.when(rotMatch("pc1a")).responds({ status: 401, body: { error: { message: "synthetic" } } });
  h.fetchFn.when(rotMatch("pc1b")).responds({ status: 200, body: { sources: makeSources(1, "https://kb-302.invalid/body") } });
  h.backends.set("openai", createRotationBackend("openai", "并行正文渠道文本"));
  const settled = await h.runUntilSettled(h.search());
  assert.equal(settled.ok, true);
  const lines = String(settled.value.content).split("\n");
  assert.equal(
    lines[0],
    FROZEN_ZH_HEAD(2, 3) + FROZEN_ZH_FAIL(1),
    "行1＝并行标注行（有结果 2/发出 3＋失败 1，冻结串条件段序）",
  );
  assert.equal(lines[1], "已使用第 2/2 个 key", "行2＝正文渠道 POOL key 位次标注行（照 src 文案族，与标注行各占一行）");
  assert.equal(lines[2], "并行正文渠道文本", "行3＝正文渠道自身正文承接（PARA-004 正文取拖动序最前有正文渠道）");
  const c1hop = h.records[0].hops.find((hop) => hop.entryId === "c1");
  assert.deepEqual(c1hop.key, { index: 2, size: 2 }, "c1 hop key 位次字段与标注行同源");
  assert.equal(c1hop.code, "OK");
  assert.ok(
    JSON.stringify(settled.value.sources).includes("kb-302.invalid/body") &&
      JSON.stringify(settled.value.sources).includes("kb-302.invalid/solo"),
    "两来源渠道合并共存（标注行格不伤合并面）",
  );
});
