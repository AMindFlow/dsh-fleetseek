// Refs #218 — 搜索记录数据层测试（O-SRH-001 / 002 / 003 / 006 / 007）
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./helpers/contract.js";
import { keyedEntry, refOf } from "./helpers/search-oracle.js";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";
import { createChainHarness, createProviderHarness } from "./helpers/chain-harness.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createScriptedBackend, stepSuccess, stepEmpty, stepFail, stepHang, stepLate, stepProgramError } from "./helpers/fake-backend.js";
import { createHostShapeFakeHost } from "./helpers/fake-host.js";
import { hermeticEnvKeys } from "./helpers/assembly-harness.js";
import { makeIssuingBackend, scriptAttempts } from "./helpers/pool-oracle-kit.js";
import { assertNoSecrets, assertNoCredentialUserinfo, collectStrings, createLogCapture } from "./helpers/redact.js";
import { sanitizeLogText, warnSearchLogFailure } from "../src/host-log.js";
import { SKIPPED_MIN_BUDGET, TRANSPORT_CODES, stripSecretClosure, secretClosurePaths } from "../src/constants.js";
import * as constantsMod from "../src/constants.js";
import * as catalogMod from "../src/settings/catalog.js";

const WP_SEARCH = "SRH-218 src/search.js";
const WP_INDEX = "SRH-218 src/index.js";

// 统一合成素材（来自 search-history-oracle.md §0）
const KEY_A = "sk-TEST-218-A";
const KEY_B = "sk-TEST-218-B";
const KEY_C = "sk-TEST-218-C";
const REF_A = "SRH218_KEY_A";
const REF_B = "SRH218_KEY_B";
const REF_C = "SRH218_KEY_C";
const PROXY_REF = "SRH218_PROXY_REF";
const DIRTY_PROXY_URL = "http://srh-user:srh-pass@proxy218.invalid:8080/secret-path?token=srh-token#srh-frag";
const CLEAN_PROXY_ENDPOINT = "http://proxy218.invalid:8080";
const ALL_RAW_SECRETS = [KEY_A, KEY_B, KEY_C, "srh-user", "srh-pass", "srh-token", "srh-frag", "secret-path"];

async function loadSearchMod(t) {
  const res = await tryImportSrc("search.js");
  failIfUnimplemented(t, res, WP_SEARCH, "SRH-001/002/006");
  return res.module;
}

async function loadIndexMod(t) {
  const res = await tryImportSrc("index.js");
  failIfUnimplemented(t, res, WP_INDEX, "SRH-001/002/003/006/007");
  return res.module;
}

async function loadConfigMod(t) {
  const res = await tryImportSrc("config.js");
  failIfUnimplemented(t, res, "SRH-218 src/config.js", "SRH-007");
  return res.module;
}

/** 驱动受控时钟直到 promise 收敛（与 chain-harness.runUntilSettled 同口径）。 */
async function driveClock(clock, promise, maxMs = 120_000) {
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
    await flush(3);
    if (outcome) break;
    if (clock.pending().length === 0) break;
    const due = clock.nextDue();
    clock.advance(Math.max(1, due - clock.now()));
    if (clock.now() - start > maxMs) break;
  }
  await flush(5);
  if (!outcome) {
    throw new Error(`[searchlog-218] 搜索未在受控时间内收敛。pending=${JSON.stringify(clock.pending())}`);
  }
  return outcome;
}

/** 受控时钟延时（可被 signal 中止）。 */
function clockDelay(clock, ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let done = false;
    const onAbort = () => {
      if (done) return;
      done = true;
      clock.clearTimeout(timer);
      const err = new Error("aborted");
      err.name = "AbortError";
      reject(err);
    };
    if (signal?.aborted) return onAbort();
    const timer = clock.setTimeout(() => {
      if (done) return;
      done = true;
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 可按次数/路由脚本化的受控时钟假 fetch（零真实网络、零真实定时器）。 */
function createScriptedClockFetch(clock, handler) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const idx = calls.length;
    const rec = {
      index: idx,
      url: String(url),
      init,
      headers: init.headers ?? {},
      method: init.method ?? "GET",
      signal: init.signal ?? null,
      route: init.route,
      body: init.body,
      startedAt: clock.now(),
    };
    calls.push(rec);
    return handler(rec, {
      delay: (ms) => clockDelay(clock, ms, rec.signal),
      jsonRes: (status, body) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" },
        }),
    });
  };
  fetchFn.calls = calls;
  return fetchFn;
}

/** 构造真实 apply + createHostShapeFakeHost + 持久化载荷捕获。 */
function setupHostAssembly(indexMod, cfg, {
  refs = {},
  records = {},
  clock = createControlledClock({ now: 1_700_000_000_000 }),
  fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) => jsonRes(200, { results: [] })),
  logger,
  extraRows,
  testDeps = {},
} = {}) {
  const host = createHostShapeFakeHost({
    inject: indexMod.inject,
    config: structuredClone(cfg),
    credentials: createFakeCredentials({ refs, records }),
    configSchema: indexMod.Config,
    ...(extraRows ? { extraRows } : {}),
    ...(logger !== undefined ? { logger } : {}),
  });

  const persistedPayloads = [];
  const origEdit = host.editor.edit.bind(host.editor);
  host.editor.edit = async (target, change) => {
    let capturedNext = null;
    const wrappedChange = async (raw, inherited) => {
      const next = await change(raw, inherited);
      capturedNext = structuredClone(next);
      return next;
    };
    await origEdit(target, wrappedChange);
    persistedPayloads.push({ target, payload: capturedNext });
  };

  const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), {
    official: null,
    clock,
    fetch: fetchFn,
    ...testDeps,
  });

  const provider = host.searchRegistrations()[0];
  const readLog = () => host.settingsPort.current().searchLog;

  return { host, cleanup, provider, clock, fetchFn, persistedPayloads, readLog };
}

/** 校验 SRH-001 记录与 hop 的封闭键集与类型约束。 */
function assertClosedRecordShape(record) {
  assert.equal(typeof record, "object");
  assert.ok(record !== null && !Array.isArray(record));
  assert.deepEqual(Object.keys(record).sort(), ["end", "hops", "ms", "q", "ts"]);
  assert.equal(typeof record.ts, "number");
  assert.equal(typeof record.q, "string");
  assert.ok(Array.from(record.q).length <= 160, "q 码点长度 <= 160");
  assert.equal(typeof record.end, "string");
  assert.equal(typeof record.ms, "number");
  assert.ok(record.ms >= 0, "ms >= 0");
  assert.ok(Array.isArray(record.hops));

  for (const hop of record.hops) {
    assert.equal(typeof hop, "object");
    assert.ok(hop !== null && !Array.isArray(hop));
    const expectedKeys = ["code", "entryId", "ms", "name", "out", "path", "type"];
    if (hop.code !== "OK") expectedKeys.push("reason");
    if (Object.hasOwn(hop, "key")) expectedKeys.push("key");
    assert.deepEqual(Object.keys(hop).sort(), expectedKeys.sort(), `hop 封闭键集越界: ${JSON.stringify(hop)}`);
    assert.equal(typeof hop.entryId, "string");
    assert.equal(typeof hop.name, "string");
    assert.equal(typeof hop.type, "string");
    assert.equal(typeof hop.code, "string");
    assert.ok(Number.isInteger(hop.out) && hop.out >= 0, `hop.out 必须为非负整数，实际: ${hop.out}`);
    assert.ok(typeof hop.ms === "number" && hop.ms >= 0, `hop.ms 必须为非负数值，实际: ${hop.ms}`);
    assert.ok(["直连", "自有代理", "经全局代理"].includes(hop.path), `hop.path 非法: ${hop.path}`);
    if (hop.code === "OK") {
      assert.ok(!Object.hasOwn(hop, "reason"), "成功 hop 必须省略 reason 键");
    } else {
      assert.equal(typeof hop.reason, "string", "失败/跳过 hop 必须含 reason 字符串");
    }
    if (Object.hasOwn(hop, "key")) {
      assert.deepEqual(Object.keys(hop.key).sort(), ["index", "size"]);
      assert.ok(Number.isInteger(hop.key.index) && hop.key.index >= 1, `key.index 从 1 起，实际: ${hop.key.index}`);
      assert.ok(Number.isInteger(hop.key.size) && hop.key.size >= 1, `key.size >= 1，实际: ${hop.key.size}`);
    }
  }
}

/** 构建直接运行 createSearchChain 的辅助（捕获 onSearchLog 传入的记录）。 */
function setupChainWithLog(searchMod, spec = {}) {
  const logs = [];
  const entries = spec.entries ?? [];
  const clock = spec.clock ?? createControlledClock({ now: spec.clockNow ?? 1_700_000_000_000 });
  const fetchFn = createFakeFetch({ default: spec.defaultFetch ?? "never", clock });
  const transport = spec.transport ?? createFakeTransportFactory({ fetchImpl: fetchFn });
  const credentials = spec.credentials ?? createFakeCredentials({
    refs: spec.credentialRefs,
    records: spec.credentialRecords,
    failRefReads: spec.failRefReads,
  });
  const logCapture = createLogCapture();
  const seqRef = { n: 0 };
  const backends = new Map();
  if (spec.backends) {
    for (const [k, v] of spec.backends) backends.set(k, v);
  } else {
    for (const type of new Set(entries.map((e) => e.type))) {
      backends.set(type, createScriptedBackend(type, spec.steps ?? {}, seqRef));
    }
  }
  const saved = C.makeSavedConfig(entries, {
    useOfficialDeepSeekSearch: spec.useOfficialDeepSeekSearch ?? false,
    ...(spec.timeoutMs !== undefined ? { timeoutMs: spec.timeoutMs } : {}),
    ...spec.extraConfig,
  });
  const chain = searchMod.createSearchChain({
    getConfig: spec.getConfig ?? (() => saved),
    backends,
    transport,
    credentials,
    env: spec.env ?? {},
    clock,
    log: spec.log ?? logCapture.log,
    onSearchLog: spec.onSearchLog ?? ((rec) => logs.push(rec)),
    ...(spec.sanitizeText !== undefined ? { sanitizeText: spec.sanitizeText } : {}),
  });
  return { chain, clock, fetchFn, transport, credentials, logCapture, logs, backends };
}

// ═══════════════════════════════════════════════════════════════════════════════
// §1 SRH-001 查询级留底记录与形状（O-SRH-001-1 .. O-SRH-001-12）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-001-1：直连失败(11ms) → 池第2/3把经全局代理成功(29ms) → E3未触达；精确记录形状、out=4 与持久化（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  const T0 = 1_700_000_000_000;
  const clock = createControlledClock({ now: T0 });
  const cfg = C.makeSavedConfig(
    [
      { id: "e1", type: "tavily", name: "直连一号", enabled: true, credentialRef: REF_A, proxyPin: "directOnly" },
      { id: "e2", type: "openai", name: "池二号", enabled: true, credentialRefs: [REF_A, REF_B, REF_C] },
      { id: "e3", type: "bing", name: "未触达三号", enabled: true },
    ],
    { useOfficialDeepSeekSearch: false, timeoutMs: 25_000, globalProxy: PROXY_REF },
  );

  const fetchFn = createScriptedClockFetch(clock, async (rec, { delay, jsonRes }) => {
    if (rec.index === 0) {
      // E1 直连 NETWORK 11ms（可证连接相位）
      await delay(11);
      const err = new Error("connect ECONNREFUSED");
      err.code = "ECONNREFUSED";
      err.syscall = "connect";
      throw err;
    }
    if (rec.index === 1) {
      // E2 第1把 401 5ms
      await delay(5);
      return jsonRes(401, { error: { message: "bad key A" } });
    }
    if (rec.index === 2) {
      // E2 第2把 直连 NETWORK 10ms → 触发全局代理改道
      await delay(10);
      const err = new Error("connect ECONNREFUSED");
      err.code = "ECONNREFUSED";
      err.syscall = "connect";
      throw err;
    }
    if (rec.index === 3) {
      // E2 第2把 经全局代理 14ms 成功
      assert.equal(rec.route?.viaGlobal, true, "第4次出站必须走全局代理改道");
      await delay(14);
      return jsonRes(200, {
        status: "completed",
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "ok", annotations: [{ type: "url_citation", url: "https://synthetic-host.invalid/oai", title: "OAI" }] }],
          },
        ],
      });
    }
    throw new Error(`意外的第 ${rec.index + 1} 次出站: ${rec.url}`);
  });

  const { host, cleanup, provider, readLog, persistedPayloads } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [REF_C]: KEY_C, [PROXY_REF]: DIRTY_PROXY_URL },
    clock,
    fetchFn,
  });

  const outcome = await driveClock(clock, provider.search({ query: "合成查询 openai 文档" }));
  assert.equal(outcome.ok, true, "搜索必须成功");
  await flush(5);

  assert.equal(host.editor.calls.length, 1, "持久写必须恰发生 1 次");
  assert.equal(persistedPayloads.length, 1);
  assert.equal(fetchFn.calls.length, 4, "E3 不得出站");

  const logList = readLog();
  assert.equal(logList.length, 1, "searchLog 恰增 1 条");
  const rec = logList[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.ts, T0);
  assert.equal(rec.q, "合成查询 openai 文档");
  assert.equal(rec.ms, 40);
  assert.equal(rec.end, "OK");
  assert.equal(rec.hops.length, 2, "恰 2 跳（E1/E2），E3 无 hop");

  // 用链层单独复跑 E1 失败以取得公共 attempt.reason 真值做逐字等值校验
  const e1Only = setupChainWithLog(searchMod, {
    entries: [{ id: "e1", type: "tavily", name: "直连一号", enabled: true, credentialRef: REF_A, proxyPin: "directOnly" }],
    credentialRefs: { [REF_A]: KEY_A },
    steps: { e1: [stepFail({ code: C.ENTRY_CODES.NETWORK, consumeMs: 11 })] },
  });
  const e1Err = await driveClock(e1Only.clock, e1Only.chain.search({ query: "合成查询 openai 文档" }));
  assert.equal(e1Err.ok, false);
  const expectedE1Reason = sanitizeLogText(e1Err.error.details.attempts[0].reason);

  const [h1, h2] = rec.hops;
  assert.deepEqual(h1, {
    entryId: "e1",
    name: "直连一号",
    type: "tavily",
    code: C.ENTRY_CODES.NETWORK,
    reason: expectedE1Reason,
    out: 1,
    ms: 11,
    path: "直连",
  });
  assert.deepEqual(h2, {
    entryId: "e2",
    name: "池二号",
    type: "openai",
    code: "OK",
    out: 3,
    ms: 29,
    path: "经全局代理",
    key: { index: 2, size: 3 },
  });
  assert.ok(!Object.hasOwn(h2, "reason"), "成功 hop 省略 reason");
  const totalOut = rec.hops.reduce((sum, h) => sum + h.out, 0);
  assert.equal(rec.hops.length, 2, "尝试次数 = 2");
  assert.equal(totalOut, 4, "出站估算 = 4");

  assertNoSecrets(t, rec, ALL_RAW_SECRETS, "O-SRH-001-1 记录");
  const payloads = persistedPayloads.map((p) => p.payload);
  assertNoSecrets(t, JSON.stringify(payloads), ALL_RAW_SECRETS, "O-SRH-001-1 持久载荷");
  assertNoCredentialUserinfo(t, payloads, "O-SRH-001-1 持久载荷 userinfo");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-001-2：三条目各 NETWORK 失败（关改道）5/7/9ms → end=CHAIN_UPSTREAM_FAILURES、ms=21、hops=3（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const T0 = 1_700_000_000_000;
  const clock = createControlledClock({ now: T0 });
  const fetchFn = createFakeFetch({ default: "never", clock });
  fetchFn.when("syn-tavily.invalid").fails({ error: new TypeError("synthetic fetch failed"), delayMs: 5 });
  fetchFn.when("syn-openai.invalid").fails({ error: new TypeError("synthetic fetch failed"), delayMs: 7 });
  fetchFn.when("syn-brave.invalid").fails({ error: new TypeError("synthetic fetch failed"), delayMs: 9 });
  const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
  const backends = new Map([
    ["tavily", makeIssuingBackend("tavily", { url: "https://syn-tavily.invalid/search" })],
    ["openai", makeIssuingBackend("openai", { url: "https://syn-openai.invalid/search" })],
    ["brave", makeIssuingBackend("brave", { url: "https://syn-brave.invalid/search" })],
  ]);
  const entries = [
    keyedEntry("e1", "tavily", "条目一"),
    keyedEntry("e2", "openai", "条目二"),
    keyedEntry("e3", "brave", "条目三"),
  ];
  const { chain, logs } = setupChainWithLog(searchMod, {
    entries,
    clock,
    transport,
    backends,
    credentialRefs: { [refOf("e1")]: KEY_A, [refOf("e2")]: KEY_B, [refOf("e3")]: KEY_C },
    extraConfig: { proxyEscalation: false },
  });

  const outcome = await driveClock(clock, chain.search({ query: "三败测试" }));
  assert.equal(outcome.ok, false);
  const err = outcome.error;
  assert.equal(err.code, C.CHAIN_CODES.UPSTREAM_FAILURES);
  await flush(3);

  assert.equal(fetchFn.calls.length, 3);
  assert.equal(logs.length, 1);
  const rec = logs[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.ts, T0);
  assert.equal(rec.end, err.code);
  assert.equal(rec.ms, 21);
  assert.equal(rec.hops.length, 3);
  assert.deepEqual(rec.hops.map((h) => h.entryId), ["e1", "e2", "e3"]);
  assert.deepEqual(rec.hops.map((h) => h.ms), [5, 7, 9]);
  assert.deepEqual(rec.hops.map((h) => h.out), [1, 1, 1]);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(rec.hops[i].code, C.ENTRY_CODES.NETWORK);
    assert.equal(rec.hops[i].reason, sanitizeLogText(err.details.attempts[i].reason));
  }
});

test("O-SRH-001-3：空结果与跳过/0预算沉默分支均收束 OK_EMPTY，不误报 ALL_KEYS_MISSING（Refs #218, #233 翻正）", async (t) => {
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  // (a) 两条目明确空 sources（3ms + 4ms = 7ms）
  const s1 = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "tavily", "空一"), keyedEntry("e2", "openai", "空二")],
    credentialRefs: { [refOf("e1")]: KEY_A, [refOf("e2")]: KEY_B },
    steps: { e1: [stepEmpty({ consumeMs: 3 })], e2: [stepEmpty({ consumeMs: 4 })] },
  });
  const o1 = await driveClock(s1.clock, s1.chain.search({ query: "空结果" }));
  assert.equal(o1.ok, true);
  assert.deepEqual(o1.value, { sources: [], truncated: false });
  await flush(3);
  assert.equal(s1.logs.length, 1);
  assertClosedRecordShape(s1.logs[0]);
  assert.equal(s1.logs[0].end, "OK_EMPTY");
  assert.equal(s1.logs[0].ms, 7);
  assert.deepEqual(s1.logs[0].hops.map((h) => h.code), ["OK", "OK"]);
  assert.ok(!Object.hasOwn(s1.logs[0].hops[0], "reason"));
  assert.ok(!Object.hasOwn(s1.logs[0].hops[1], "reason"));

  // #233 翻正：原全 SKIPPED_MIN_BUDGET 跳过链已被总预算自动抬升取代，改由 SKIPPED_NO_KEY + OK(empty) 验证跳过 hop（out=0）收束 OK_EMPTY，非 ALL_KEYS_MISSING
  // (b) SKIPPED_NO_KEY + 空结果对照（跳过 hop out=0 → OK_EMPTY，非 ALL_KEYS_MISSING）
  const s2 = setupChainWithLog(searchMod, {
    entries: [
      keyedEntry("e1", "tavily", "缺键一"),
      keyedEntry("e2", "openai", "空二"),
    ],
    credentialRefs: { [refOf("e2")]: KEY_B },
    steps: { e2: [stepEmpty({ consumeMs: 2 })] },
  });
  const o2 = await driveClock(s2.clock, s2.chain.search({ query: "缺键后空结果" }));
  assert.equal(o2.ok, true);
  assert.deepEqual(o2.value, { sources: [], truncated: false });
  await flush(3);
  assert.equal(s2.logs.length, 1);
  assertClosedRecordShape(s2.logs[0]);
  assert.equal(s2.logs[0].end, "OK_EMPTY");
  assert.deepEqual(s2.logs[0].hops.map((h) => h.code), [C.SKIPPED_NO_KEY, "OK"]);
  assert.deepEqual(s2.logs[0].hops.map((h) => h.out), [0, 0]);
  assert.equal(typeof s2.logs[0].hops[0].reason, "string");

  // (c) 预算分配为 0 沉默分支（timeoutMs=1，1条启用，startAt 后时钟推进 0.5ms → remaining=0.5 → floor(0.5/1)=0 → OK_EMPTY，hops=[]）
  const baseClock3 = createControlledClock({ now: 1_700_000_000_000 });
  let nowCalls3 = 0;
  const clock3 = {
    ...baseClock3,
    now() {
      nowCalls3 += 1;
      if (nowCalls3 === 2) baseClock3.advance(0.5);
      return baseClock3.now();
    },
  };
  const s3 = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "tavily", "零预算一")],
    timeoutMs: 1,
    clock: clock3,
  });
  const o3 = await driveClock(s3.clock, s3.chain.search({ query: "零预算" }));
  assert.equal(o3.ok, true);
  assert.deepEqual(o3.value, { sources: [], truncated: false });
  await flush(3);
  assert.equal(s3.logs.length, 1);
  assertClosedRecordShape(s3.logs[0]);
  assert.equal(s3.logs[0].end, "OK_EMPTY");
  assert.deepEqual(s3.logs[0].hops, []);
});

test("O-SRH-001-4：一失败后一挂起/迟到，总预算100ms → end=BUDGET_EXHAUSTED、ms=100、迟到不增改记录（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const { chain, clock, logs } = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "tavily", "失败一"), keyedEntry("e2", "openai", "迟到二")],
    credentialRefs: { [refOf("e1")]: KEY_A, [refOf("e2")]: KEY_B },
    timeoutMs: 100,
    extraConfig: { proxyEscalation: false },
    steps: {
      e1: [stepFail({ code: C.ENTRY_CODES.BAD_RESPONSE, consumeMs: 10 })],
      e2: [stepLate({ sources: [C.makeSource(1)], resolveAfterMs: 150 })],
    },
  });

  const outcome = await driveClock(clock, chain.search({ query: "预算耗尽" }));
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, C.CHAIN_CODES.BUDGET_EXHAUSTED);
  await flush(3);

  assert.equal(logs.length, 1);
  const snapshot = structuredClone(logs[0]);
  assertClosedRecordShape(snapshot);
  assert.equal(snapshot.end, C.CHAIN_CODES.BUDGET_EXHAUSTED);
  assert.equal(snapshot.ms, 100);

  // 拨钟让迟到 promise 完成，确认记录数与内容不变
  clock.advance(200);
  await flush(5);
  assert.equal(logs.length, 1, "迟到结果不得新增记录");
  assert.deepEqual(logs[0], snapshot, "迟到结果不得改写已有记录");
});

test("O-SRH-001-5：首条 CONTENT_POLICY 终止，后条成功陷阱零执行，仅 1 记录（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const { chain, clock, logs, backends } = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "tavily", "策略拒"), keyedEntry("e2", "bing", "成功陷阱")],
    credentialRefs: { [refOf("e1")]: KEY_A },
    steps: {
      e1: [stepFail({ code: C.ENTRY_CODES.CONTENT_POLICY, consumeMs: 4 })],
      e2: [stepSuccess({ sources: [C.makeSource(1)] })],
    },
  });

  const outcome = await driveClock(clock, chain.search({ query: "策略拦截" }));
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, C.CHAIN_CODES.CONTENT_POLICY);
  await flush(3);

  assert.equal(backends.get("bing").callCount("e2"), 0, "后条成功陷阱执行次数必须为 0");
  assert.equal(logs.length, 1);
  const rec = logs[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.end, C.CHAIN_CODES.CONTENT_POLICY);
  assert.equal(rec.hops.length, 1);
  assert.equal(rec.hops[0].code, C.ENTRY_CODES.CONTENT_POLICY);
  assert.equal(rec.hops[0].reason, sanitizeLogText(outcome.error.details.attempts[0].reason));
});

test("O-SRH-001-6：空 entries 与全 disabled 各搜索一次 → end=CHAIN_NOT_CONFIGURED、hops=[]、零出站（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  for (const [label, entries] of [
    ["空 entries", []],
    ["全 disabled", [keyedEntry("e1", "tavily", "停用一", { enabled: false }), C.makeEntry({ id: "e2", type: "bing", enabled: false })]],
  ]) {
    const { chain, clock, logs, fetchFn } = setupChainWithLog(searchMod, { entries });
    const outcome = await driveClock(clock, chain.search({ query: label }));
    assert.equal(outcome.ok, false);
    assert.equal(outcome.error.code, C.CHAIN_CODES.NOT_CONFIGURED);
    await flush(3);

    assert.equal(fetchFn.calls.length, 0, `${label} 必须零出站`);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, C.CHAIN_CODES.NOT_CONFIGURED);
    assert.deepEqual(logs[0].hops, []);
    assert.equal(logs[0].ms, 0);
  }
});

test("O-SRH-001-7：所有 keyed 凭据 absent → end=CHAIN_KEYS_MISSING、hop.code=SKIPPED_NO_KEY、out=0（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  const { chain, clock, logs, fetchFn } = setupChainWithLog(searchMod, {
    entries: [
      { id: "e1", type: "tavily", name: "缺键一", enabled: true, credentialRef: REF_A },
      { id: "e2", type: "openai", name: "缺键二", enabled: true, credentialRefs: [REF_B, REF_C] },
    ],
    credentialRefs: {},
    credentialRecords: {},
    env: {},
  });

  const outcome = await driveClock(clock, chain.search({ query: "全缺key" }));
  assert.equal(outcome.ok, false);
  const err = outcome.error;
  assert.equal(err.code, C.CHAIN_CODES.ALL_KEYS_MISSING);
  assert.equal(err.code, "CHAIN_KEYS_MISSING");
  await flush(3);

  assert.equal(fetchFn.calls.length, 0);
  assert.equal(logs.length, 1);
  const rec = logs[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.end, C.CHAIN_CODES.ALL_KEYS_MISSING);
  assert.equal(rec.hops.length, 2);
  for (let i = 0; i < 2; i += 1) {
    assert.equal(rec.hops[i].code, C.SKIPPED_NO_KEY);
    assert.equal(rec.hops[i].out, 0);
    assert.equal(rec.hops[i].reason, sanitizeLogText(err.details.attempts[i].reason));
  }
});

test("O-SRH-001-8：留底开/关基线对比——六种终态公共结果、首行与 WebError.details.attempts 零变化（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  const projectError = (err) => ({
    name: err.name,
    code: err.code,
    message: err.message,
    details: err.details,
  });

  const scenarios = [
    {
      label: "纯成功",
      spec: () => ({
        entries: [keyedEntry("e1", "tavily", "成功条目")],
        credentialRefs: { [refOf("e1")]: KEY_A },
        steps: { e1: [stepSuccess({ sources: [C.makeSource(1)], content: "正文" })] },
      }),
    },
    {
      label: "空成功",
      spec: () => ({
        entries: [keyedEntry("e1", "tavily", "空条目")],
        credentialRefs: { [refOf("e1")]: KEY_A },
        steps: { e1: [stepEmpty()] },
      }),
    },
    {
      label: "普通失败",
      spec: () => ({
        entries: [keyedEntry("e1", "tavily", "网败"), keyedEntry("e2", "openai", "限流")],
        credentialRefs: { [refOf("e1")]: KEY_A, [refOf("e2")]: KEY_B },
        extraConfig: { proxyEscalation: false },
        steps: {
          e1: [stepFail({ code: C.ENTRY_CODES.NETWORK })],
          e2: [stepFail({ code: C.ENTRY_CODES.RATE_LIMITED })],
        },
      }),
    },
    {
      label: "池耗尽",
      spec: () => ({
        entries: [{ id: "e1", type: "openai", name: "池条目", enabled: true, credentialRefs: [REF_A, REF_B] }],
        credentialRefs: { [REF_A]: KEY_A, [REF_B]: KEY_B },
        steps: {
          e1: [stepFail({ code: C.ENTRY_CODES.CREDENTIALS }), stepFail({ code: C.ENTRY_CODES.QUOTA })],
        },
      }),
    },
    {
      label: "PX改道",
      spec: () => ({
        entries: [keyedEntry("e1", "tavily", "直连改道")],
        credentialRefs: { [refOf("e1")]: KEY_A, [PROXY_REF]: DIRTY_PROXY_URL },
        extraConfig: { globalProxy: PROXY_REF },
        steps: {
          e1: [stepFail({ code: C.ENTRY_CODES.NETWORK }), stepSuccess({ sources: [C.makeSource(2)], content: "代理正文" })],
        },
      }),
    },
    {
      label: "在途超时billingNote",
      spec: () => {
        const b = {
          type: "tavily",
          async search(ctx) {
            await clockDelay(ctx.clock, 200, ctx.signal).catch((abortErr) => {
              const e = new Error("late post-connect");
              e.code = C.ENTRY_CODES.BAD_RESPONSE;
              throw Object.defineProperty(e, Symbol.for("dsh-fleetseek.postConnectPhase"), { value: true });
            });
            return { sources: [] };
          },
        };
        return {
          entries: [keyedEntry("e1", "tavily", "在途超时")],
          credentialRefs: { [refOf("e1")]: KEY_A },
          timeoutMs: 50,
          backends: new Map([["tavily", b]]),
        };
      },
    },
  ];

  for (const sc of scenarios) {
    const offLogs = [];
    const onLogs = [];
    const offRun = setupChainWithLog(searchMod, { ...sc.spec(), onSearchLog: undefined });
    const onRun = setupChainWithLog(searchMod, { ...sc.spec(), onSearchLog: (r) => onLogs.push(r) });

    const offRes = await driveClock(offRun.clock, offRun.chain.search({ query: sc.label }));
    const onRes = await driveClock(onRun.clock, onRun.chain.search({ query: sc.label }));
    await flush(3);

    assert.equal(offLogs.length, 0);
    assert.equal(onLogs.length, 1);
    assert.equal(onRes.ok, offRes.ok, `${sc.label} ok 必须一致`);
    if (offRes.ok) {
      assert.deepEqual(Object.keys(onRes.value), Object.keys(offRes.value), `${sc.label} 成功键集完全不变`);
      assert.deepEqual(onRes.value, offRes.value, `${sc.label} 成功值完全一致`);
      assert.ok(!Object.hasOwn(onRes.value, "hops") && !Object.hasOwn(onRes.value, "ms") && !Object.hasOwn(onRes.value, "searchLog"));
    } else {
      assert.deepEqual(projectError(onRes.error), projectError(offRes.error), `${sc.label} 错误投影与 attempts 完全一致`);
    }
  }
});

test("O-SRH-001-9：官方 DeepSeek 分支与 fetch 接管均零留底增长；account 路由走链并增 1（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  // (a) provider 官方分支对照
  let officialCalls = 0;
  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "自定义Bing", enabled: true }],
    { useOfficialDeepSeekSearch: true, timeoutMs: 5000 },
  );
  const fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) =>
    new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    }),
  );

  // 用真实 apply 挂接，official 注入桩（真实 fetch 接管亦注册）
  const officialStub = {
    id: C.OFFICIAL_ROUTE_ID,
    available: () => true,
    async search() {
      officialCalls += 1;
      return { sources: [C.makeSource(1)], truncated: false, content: "official" };
    },
  };
  let capturedFetchProvider = null;
  const host = createHostShapeFakeHost({
    inject: indexMod.inject,
    config: structuredClone(cfg),
    credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
    configSchema: indexMod.Config,
  });
  host.ctx.web.registerFetchProvider = (fp) => {
    capturedFetchProvider = fp;
    return () => {};
  };
  const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), {
    official: officialStub,
    clock,
    fetch: fetchFn,
  });
  const provider = host.searchRegistrations()[0];

  // 1) 官方路由 + 开关开 → 官方=1，自定义链=0，searchLog 零增长
  const r1 = await provider.search({ query: "官方路线", llmProvider: C.OFFICIAL_ROUTE_ID });
  assert.equal(r1.content, "official");
  assert.equal(officialCalls, 1);
  assert.equal(fetchFn.calls.length, 0);
  await flush(3);
  assert.equal(host.settingsPort.current().searchLog, undefined, "官方路由不得写 searchLog");

  // 2) fetch 接管调用 → searchLog 零增长
  assert.ok(capturedFetchProvider, "fetchProvider 已注册");
  await capturedFetchProvider.fetch({ url: "https://synthetic-host.invalid/doc" }).catch(() => {});
  await flush(3);
  assert.equal(host.settingsPort.current().searchLog, undefined, "fetch 接管不得写 searchLog");

  // 3) deepseek-account 路由 → 走自定义链，searchLog 增 1
  const r2 = await driveClock(clock, provider.search({ query: "账号路线", llmProvider: C.DEEPSEEK_ACCOUNT_ROUTE_ID }));
  assert.equal(r2.ok, true);
  await flush(3);
  const logList = host.settingsPort.current().searchLog;
  assert.equal(logList.length, 1, "account 路由走自定义链，记录增 1");
  assert.equal(logList[0].q, "账号路线");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-001-10：写入两条后卸载/重新 apply，回读仍保留同两条同序同字段（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing条目", enabled: true }],
    { useOfficialDeepSeekSearch: false },
  );
  const fetchFn = createScriptedClockFetch(clock, async () =>
    new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    }),
  );

  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, { clock, fetchFn });
  await driveClock(clock, provider.search({ query: "第一条查询" }));
  clock.advance(10);
  await driveClock(clock, provider.search({ query: "第二条查询" }));
  await flush(5);

  const beforeReload = structuredClone(readLog());
  assert.equal(beforeReload.length, 2);

  // 卸载并重新 apply 到同一持续配置的 host
  await cleanup();
  await host.disposeAll();
  const cleanup2 = indexMod.apply(host.ctx, structuredClone(cfg), { official: null, clock, fetch: fetchFn });
  await flush(3);

  const afterReload = readLog();
  assert.deepEqual(afterReload, beforeReload, "重装后两条记录字段与顺序必须完全一致");

  await cleanup2();
  await host.disposeAll();
});

test("O-SRH-001-10 [SKIP]：真实宿主重启/磁盘 patch 持久性（#176 不可达格，Refs #218）", (t) => {
  t.skip("fake-host 不写真实 cordis.patch.yml 磁盘文件且不跨进程重启，需独立测试 profile 实机补证");
});

test("O-SRH-001-11：启动/取消/异常边界——预取消/getConfig抛/query非法/无码程序错零记录；在途取消CANCELLED；TRANSPORT_RELEASED整态记（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  // (a) 预取消 externalSignal
  {
    const { chain, logs, fetchFn } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "Bing")],
    });
    const ac = new AbortController();
    ac.abort("pre-cancelled");
    await assert.rejects(() => chain.search({ query: "预取消" }, ac.signal), (e) => e?.name === "AbortError");
    await flush(3);
    assert.equal(logs.length, 0, "预取消不得记录");
    assert.equal(fetchFn.calls.length, 0);
  }

  // (b) getConfig 同步抛错
  {
    const { chain, logs } = setupChainWithLog(searchMod, {
      getConfig: () => {
        throw new Error("boom getConfig");
      },
    });
    assert.throws(() => chain.search({ query: "配置读失败" }), /boom getConfig/);
    await flush(3);
    assert.equal(logs.length, 0, "getConfig 同步抛出不得记录");
  }

  // (c) query 非法 TypeError
  {
    const { chain, logs } = setupChainWithLog(searchMod, { entries: [] });
    for (const bad of ["", "   ", 123, null]) {
      assert.throws(() => chain.search({ query: bad }), TypeError);
    }
    await flush(3);
    assert.equal(logs.length, 0, "query 非法同步抛出不得记录");
  }

  // (d) 无码程序违约 Error → 原样暴露且零记录
  {
    const progErr = new TypeError("invariant violation");
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "程序违约")],
      steps: { e1: [stepProgramError({ error: progErr })] },
    });
    const out = await driveClock(clock, chain.search({ query: "程序违约" }));
    assert.equal(out.ok, false);
    assert.equal(out.error, progErr);
    await flush(3);
    assert.equal(logs.length, 0, "无码程序违约不得记录");
  }

  // (e) 在途取消 AbortError → 1 记录 end='CANCELLED'，后续出站 0
  {
    const { chain, clock, logs, backends } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "挂起中"), keyedEntry("e2", "bing", "后续条目")],
      steps: { e1: [stepHang()], e2: [stepSuccess({ sources: [C.makeSource(1)] })] },
    });
    const ac = new AbortController();
    const p = chain.search({ query: "在途取消" }, ac.signal);
    await flush(2);
    clock.advance(12);
    ac.abort("user stop");
    const out = await driveClock(clock, p);
    assert.equal(out.ok, false);
    assert.equal(out.error.name, "AbortError");
    await flush(3);
    assert.equal(backends.get("bing").callCount("e2"), 0, "取消后不得再出站");
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, "CANCELLED");
    assert.equal(logs[0].ms, 12);
  }

  // (f) TRANSPORT_RELEASED → 原样拒绝、1 记录 end='TRANSPORT_RELEASED'、无该码 hop
  {
    const releasedErr = new Error("transport closed");
    releasedErr.code = TRANSPORT_CODES.RELEASED;
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "被释放条目")],
      transport: {
        open() {
          throw releasedErr;
        },
      },
    });
    const out = await driveClock(clock, chain.search({ query: "传输释放" }));
    assert.equal(out.ok, false);
    assert.equal(out.error.code, TRANSPORT_CODES.RELEASED);
    await flush(3);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, TRANSPORT_CODES.RELEASED);
    assert.deepEqual(logs[0].hops, [], "TRANSPORT_RELEASED 不构成 hop");
  }
});

test("O-SRH-001-end-whitelist-reject：非白名单 err.code 从 run() 逃逸时不记录留底且无 warn/秘密泄露（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  // (a) 伪造含秘密前缀的非白名单码与未知自定义码（经 stepProgramError 直接从 run() 拒绝）
  for (const badCode of ["sk-synthetic-218-secret-end", "CUSTOM_UNKNOWN_CODE"]) {
    const err = Object.assign(new Error(`uncaught ${badCode}`), { code: badCode });
    const warnCapture = createLogCapture();
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "非白名单终态")],
      steps: { e1: [stepProgramError({ error: err })] },
      log: warnCapture.log,
    });
    const out = await driveClock(clock, chain.search({ query: `拒绝_${badCode}` }));
    assert.equal(out.ok, false);
    assert.equal(out.error, err, `${badCode}: err 对象须原样暴露`);
    await flush(3);
    assert.equal(logs.length, 0, `${badCode}: 非白名单终态不得写入搜索留底`);
    assert.equal(warnCapture.entries.length, 0, `${badCode}: 不得产生 warn 噪音`);
    assertNoSecrets(t, logs, ["sk-synthetic-218-secret-end"], `${badCode}: logs`);
    assertNoSecrets(t, warnCapture.entries, ["sk-synthetic-218-secret-end"], `${badCode}: warn`);
  }

  // (b) ENTRY_CODES.NETWORK 若绕过 attemptCandidate 直接从 run() 逃逸，同样不得写入 end
  {
    const err = Object.assign(new Error("raw entry network escaped"), { code: C.ENTRY_CODES.NETWORK });
    const warnCapture = createLogCapture();
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [{ id: "e1", type: "bing", name: "跳过钩子", enabled: true, minBudgetMs: 999_999 }],
      timeoutMs: 1000,
      log: (level, msg, meta) => {
        // #233 翻正：原 SKIPPED_MIN_BUDGET 跳过日志退役，改由总预算抬升 info 日志钩子触发 run() 逃逸
        if (level === "info") throw err;
        warnCapture.log(level, msg, meta);
      },
    });
    const out = await driveClock(clock, chain.search({ query: "拒绝_ENTRY_NETWORK" }));
    assert.equal(out.ok, false);
    assert.equal(out.error, err, "ENTRY_CODES.NETWORK 逃逸 err 须原样暴露");
    await flush(3);
    assert.equal(logs.length, 0, "ENTRY_CODES.NETWORK 不得作为查询级 end 留底");
    assert.equal(warnCapture.entries.length, 0, "ENTRY_CODES.NETWORK 拒绝时不得额外产生 warn");
  }
});

for (const pseudoCode of ["OK", "OK_EMPTY", "CANCELLED"]) {
  test(`O-SRH-001-reject-pseudo-${pseudoCode}：run() 拒绝携伪展示终态码 ${pseudoCode}（非 AbortError）时不留底且原错误原样抛且零新增 warn（Refs #218）`, async (t) => {
    const searchMod = await loadSearchMod(t);
    const err = Object.assign(new Error(`pseudo ${pseudoCode}`), { code: pseudoCode });
    assert.equal(err.name, "Error");
    const warnCapture = createLogCapture();
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "伪展示终态拒记")],
      steps: { e1: [stepProgramError({ error: err })] },
      log: warnCapture.log,
    });
    const out = await driveClock(clock, chain.search({ query: `拒绝伪码_${pseudoCode}` }));
    assert.equal(out.ok, false);
    assert.equal(out.error, err, `${pseudoCode}: 原错误对象须原样抛出`);
    await flush(3);
    assert.equal(logs.length, 0, `${pseudoCode}: 伪展示终态拒绝不得写入搜索留底`);
    assert.equal(warnCapture.entries.length, 0, `${pseudoCode}: 不得产生新增 warn`);
  });
}

test("O-SRH-001-end-whitelist-allow：全部白名单终态（OK/OK_EMPTY/CANCELLED/CHAIN_*/TRANSPORT_RELEASED/CONFIG_*）均正常留底（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const seenEnds = new Set();

  // 1) OK
  {
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "成功")],
      steps: { e1: [stepSuccess({ sources: [C.makeSource(1)] })] },
    });
    const out = await driveClock(clock, chain.search({ query: "allow_OK" }));
    assert.equal(out.ok, true);
    await flush(3);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, "OK");
    seenEnds.add(logs[0].end);
  }

  // 2) OK_EMPTY
  {
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "空结果")],
      steps: { e1: [stepEmpty()] },
    });
    const out = await driveClock(clock, chain.search({ query: "allow_OK_EMPTY" }));
    assert.equal(out.ok, true);
    await flush(3);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, "OK_EMPTY");
    seenEnds.add(logs[0].end);
  }

  // 3) CANCELLED
  {
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "取消")],
      steps: { e1: [stepHang()] },
    });
    const ac = new AbortController();
    const p = chain.search({ query: "allow_CANCELLED" }, ac.signal);
    await flush(2);
    ac.abort("cancel");
    const out = await driveClock(clock, p);
    assert.equal(out.ok, false);
    assert.equal(out.error.name, "AbortError");
    await flush(3);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, "CANCELLED");
    seenEnds.add(logs[0].end);
  }

  // 4) 全部 5 个 CHAIN_CODES
  {
    const chainCases = [
      {
        code: C.CHAIN_CODES.NOT_CONFIGURED,
        spec: { entries: [] },
      },
      {
        code: C.CHAIN_CODES.ALL_KEYS_MISSING,
        spec: { entries: [keyedEntry("e1", "tavily", "缺key")] },
      },
      {
        code: C.CHAIN_CODES.UPSTREAM_FAILURES,
        spec: {
          entries: [keyedEntry("e1", "bing", "失败")],
          steps: { e1: [stepFail({ code: C.ENTRY_CODES.NETWORK })] },
        },
      },
      {
        code: C.CHAIN_CODES.BUDGET_EXHAUSTED,
        spec: {
          entries: [keyedEntry("e1", "bing", "先败"), keyedEntry("e2", "bing", "挂起")],
          timeoutMs: 100,
          steps: {
            e1: [stepFail({ code: C.ENTRY_CODES.BAD_RESPONSE, consumeMs: 10 })],
            e2: [stepHang()],
          },
        },
      },
      {
        code: C.CHAIN_CODES.CONTENT_POLICY,
        spec: {
          entries: [keyedEntry("e1", "bing", "策略拒绝")],
          steps: { e1: [stepFail({ code: C.ENTRY_CODES.CONTENT_POLICY })] },
        },
      },
    ];
    for (const tc of chainCases) {
      const { chain, clock, logs } = setupChainWithLog(searchMod, tc.spec);
      const out = await driveClock(clock, chain.search({ query: `allow_${tc.code}` }));
      assert.equal(out.ok, false);
      assert.equal(out.error.code, tc.code);
      await flush(3);
      assert.equal(logs.length, 1, `${tc.code} 须记录 1 条留底`);
      assertClosedRecordShape(logs[0]);
      assert.equal(logs[0].end, tc.code);
      seenEnds.add(logs[0].end);
    }
  }

  // 5) TRANSPORT_CODES.RELEASED
  {
    const err = Object.assign(new Error("transport closed"), { code: TRANSPORT_CODES.RELEASED });
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "传输释放")],
      transport: {
        open() {
          throw err;
        },
      },
    });
    const out = await driveClock(clock, chain.search({ query: "allow_TRANSPORT_RELEASED" }));
    assert.equal(out.ok, false);
    assert.equal(out.error.code, TRANSPORT_CODES.RELEASED);
    await flush(3);
    assert.equal(logs.length, 1);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, TRANSPORT_CODES.RELEASED);
    seenEnds.add(logs[0].end);
  }

  // 6) 全部 CONFIG_CODES 运行时错误从 run() 逃逸
  for (const cfgCode of Object.values(C.CONFIG_CODES)) {
    const err = Object.assign(new Error(`config failure ${cfgCode}`), { code: cfgCode });
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [{ id: "e1", type: "bing", name: "配置错触发", enabled: true, minBudgetMs: 999_999 }],
      timeoutMs: 1000,
      log: (level, _msg, _meta) => {
        // #233 翻正：原 SKIPPED_MIN_BUDGET 跳过日志退役，改由总预算抬升 info 日志钩子触发 run() 逃逸
        if (level === "info") throw err;
      },
    });
    const out = await driveClock(clock, chain.search({ query: `allow_${cfgCode}` }));
    assert.equal(out.ok, false);
    assert.equal(out.error, err);
    await flush(3);
    assert.equal(logs.length, 1, `${cfgCode} 须记录 1 条留底`);
    assertClosedRecordShape(logs[0]);
    assert.equal(logs[0].end, cfgCode);
    seenEnds.add(logs[0].end);
  }

  const expectedEnds = [
    "OK",
    "OK_EMPTY",
    "CANCELLED",
    ...Object.values(C.CHAIN_CODES),
    TRANSPORT_CODES.RELEASED,
    ...Object.values(C.CONFIG_CODES),
  ];
  assert.deepEqual([...seenEnds].sort(), [...new Set(expectedEnds)].sort(), "必须覆盖全部白名单终态值");
});

test("O-SRH-001-end-whitelist-source：src/constants.js 导出冻结的 SEARCH_LOG_ENDS 白名单单一事实源（Refs #218）", () => {
  const list = constantsMod.SEARCH_LOG_ENDS;
  assert.ok(Array.isArray(list), "constants.js 必须导出 SEARCH_LOG_ENDS 数组");
  assert.ok(Object.isFrozen(list), "SEARCH_LOG_ENDS 必须为冻结数组");

  const expected = [
    "OK",
    "OK_EMPTY",
    "CANCELLED",
    ...Object.values(C.CHAIN_CODES),
    TRANSPORT_CODES.RELEASED,
    ...Object.values(C.CONFIG_CODES),
  ];
  assert.equal(new Set(list).size, list.length, "SEARCH_LOG_ENDS 不得包含重复成员");
  assert.deepEqual([...list].sort(), [...expected].sort(), "SEARCH_LOG_ENDS 成员必须与契约精确一致");

  for (const forbidden of [...Object.values(C.ENTRY_CODES), C.SKIPPED_NO_KEY, SKIPPED_MIN_BUDGET]) {
    assert.ok(!list.includes(forbidden), `SEARCH_LOG_ENDS 不得包含条目码或跳过标记: ${forbidden}`);
  }

  const rejectSet = constantsMod.SEARCH_LOG_REJECT_CODES;
  assert.ok(rejectSet instanceof Set, "constants.js 必须导出 SEARCH_LOG_REJECT_CODES Set");
  assert.ok(Object.isFrozen(rejectSet), "SEARCH_LOG_REJECT_CODES 必须为冻结 Set");
  const displayOnlyCodes = ["OK", "OK_EMPTY", "CANCELLED"];
  const expectedReject = new Set(list.filter((c) => !displayOnlyCodes.includes(c)));
  assert.deepEqual(
    [...rejectSet].sort(),
    [...expectedReject].sort(),
    "SEARCH_LOG_REJECT_CODES 必须精确等于 SEARCH_LOG_ENDS 减去三展示词（OK/OK_EMPTY/CANCELLED）",
  );
  for (const displayOnly of displayOnlyCodes) {
    assert.ok(!rejectSet.has(displayOnly), `SEARCH_LOG_REJECT_CODES 不得包含展示终态词: ${displayOnly}`);
  }
  assert.equal(
    list.length,
    rejectSet.size + displayOnlyCodes.length,
    "SEARCH_LOG_ENDS 长度必须等于 SEARCH_LOG_REJECT_CODES.size + 3",
  );
});

test("O-SRH-001-12：既有历史 LOCAL_HISTORY_218 永不外流给供应商或结果或 host.call（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const marker = "LOCAL_HISTORY_218";
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "tavily", name: "正常供应商", enabled: true, credentialRef: REF_A }],
    {
      useOfficialDeepSeekSearch: false,
      searchLog: [
        {
          ts: 1_699_999_000_000,
          q: `历史查询 ${marker}`,
          end: "OK",
          ms: 10,
          hops: [{ entryId: "e1", name: `旧名 ${marker}`, type: "tavily", code: "OK", out: 1, ms: 10, path: "直连" }],
        },
      ],
    },
  );
  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) =>
    jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/new", title: "新结果", content: "正文" }] }),
  );
  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A },
    clock,
    fetchFn,
  });

  const res = await driveClock(clock, provider.search({ query: "完全不同的新查询" }));
  assert.equal(res.ok, true);
  await flush(3);

  assert.equal(fetchFn.calls.length, 1);
  assertNoSecrets(t, fetchFn.calls, [marker], "供应商出站不得携带旧历史 marker");
  assertNoSecrets(t, res.value, [marker, "searchLog"], "搜索结果不得包含旧历史或 searchLog");
  assert.equal(host.traps.webSearch, 0);
  assert.equal(host.traps.webFetch, 0);
  assert.equal(readLog().length, 2);

  await cleanup();
  await host.disposeAll();
});

test("P0-a-1 (Refs #218)：apply + Brave 601 字符预检拒绝（零 fetch 出站）→ hop.out === 0", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const fetchFn = createScriptedClockFetch(clock, async (rec) => {
    throw new Error(`Brave 预检拒绝不应触发任何 fetch 出站: ${rec.url}`);
  });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "brave", name: "Brave 预检", enabled: true, credentialRef: REF_A, proxyPin: "directOnly" }],
    { useOfficialDeepSeekSearch: false, proxyEscalation: false },
  );

  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A },
    clock,
    fetchFn,
  });

  const outcome = await driveClock(clock, provider.search({ query: "a".repeat(601) }));
  assert.equal(outcome.ok, false);
  await flush(5);

  assert.equal(fetchFn.calls.length, 0, "Brave 601 字符预检拒绝不得有任何 fetch 出站");
  const logList = readLog();
  assert.equal(logList.length, 1);
  const rec = logList[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.hops.length, 1);
  assert.equal(rec.hops[0].code, C.ENTRY_CODES.CHANNEL_LIMIT);
  assert.equal(rec.hops[0].out, 0);

  await cleanup();
  await host.disposeAll();
});

test("P0-a-2 (Refs #218)：apply + PAC 异步求值/获取拒绝（transport.fetch 内部 resolveRoute 拒绝，零实际出站）→ hop.out === 0", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const fetchFn = createScriptedClockFetch(clock, async (rec, { delay, jsonRes }) => {
    if (rec.url.includes("pac218.invalid")) {
      await delay(3);
      return jsonRes(500, { error: "pac fetch failed" });
    }
    throw new Error(`PAC 获取失败后供应商端点不得出站: ${rec.url}`);
  });
  const cfg = C.makeSavedConfig(
    [
      {
        id: "e1",
        type: "tavily",
        name: "PAC 获取失败",
        enabled: true,
        credentialRef: REF_A,
        proxy: { pac: "http://pac218.invalid/fail.pac" },
        proxyPin: "directOnly",
      },
    ],
    { useOfficialDeepSeekSearch: false, proxyEscalation: false, allowUnsandboxedPac: true },
  );

  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A },
    clock,
    fetchFn,
  });

  const outcome = await driveClock(clock, provider.search({ query: "pac fail query" }));
  assert.equal(outcome.ok, false);
  await flush(5);

  const supplierCalls = fetchFn.calls.filter((c) => c.url.includes("api.tavily.com"));
  assert.equal(supplierCalls.length, 0, "api.tavily.com 必须零出站");
  const logList = readLog();
  assert.equal(logList.length, 1);
  const rec = logList[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.hops.length, 1);
  assert.equal(rec.hops[0].code, C.CONFIG_CODES.PAC_FETCH_FAILED);
  assert.equal(rec.hops[0].out, 0);

  await cleanup();
  await host.disposeAll();
});

test("P0-a-3 (Refs #218)：适配器发出前抛错（backend.search 未调用 ctx.fetch 即抛带码错误）→ hop.out === 0", async (t) => {
  const searchMod = await loadSearchMod(t);
  const { chain, clock, logs } = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "tavily", "前置抛错")],
    credentialRefs: { [refOf("e1")]: KEY_A },
    extraConfig: { proxyEscalation: false },
    backends: new Map([
      [
        "tavily",
        {
          type: "tavily",
          async search() {
            const err = new Error("precheck limit before fetch");
            err.code = C.ENTRY_CODES.CHANNEL_LIMIT;
            throw err;
          },
        },
      ],
    ]),
  });

  const outcome = await driveClock(clock, chain.search({ query: "precheck" }));
  assert.equal(outcome.ok, false);
  await flush(3);

  assert.equal(logs.length, 1);
  const rec = logs[0];
  assertClosedRecordShape(rec);
  assert.equal(rec.hops.length, 1);
  assert.equal(rec.hops[0].code, C.ENTRY_CODES.CHANNEL_LIMIT);
  assert.equal(rec.hops[0].out, 0);
});

test("P0-a-4 (Refs #218)：成功腿 out 等于实际出站请求数而非 index+1 推算", async (t) => {
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  // Case 1: 3-slot pool [A, B, C], key 1 fails 401, key 2 succeeds -> key:{index:2,size:3}, out === 2
  {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createFakeFetch({ default: "never", clock });
    scriptAttempts(fetchFn, { 1: 401, 2: "ok:1" });
    const { chain, logs } = setupChainWithLog(searchMod, {
      entries: [{ id: "e1", type: "openai", name: "池一", enabled: true, credentialRefs: [REF_A, REF_B, REF_C], proxyPin: "directOnly" }],
      clock,
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      backends: new Map([["openai", makeIssuingBackend("openai")]]),
      credentialRefs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [REF_C]: KEY_C },
      extraConfig: { proxyEscalation: false },
    });
    const res = await driveClock(clock, chain.search({ query: "pool-case-1" }));
    assert.equal(res.ok, true);
    await flush(3);
    assert.equal(fetchFn.calls.length, 2);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.deepEqual(logs[0].hops[0].key, { index: 2, size: 3 });
    assert.equal(logs[0].hops[0].out, 2);
  }

  // Case 2: 3-slot pool [A(absent), B, C], slot 2 succeeds on 1st request -> key:{index:2,size:3}, out === 1
  {
    const clock = createControlledClock({ now: 1_700_000_001_000 });
    const fetchFn = createFakeFetch({ default: "never", clock });
    scriptAttempts(fetchFn, { 1: "ok:1" });
    const { chain, logs } = setupChainWithLog(searchMod, {
      entries: [{ id: "e1", type: "openai", name: "池二", enabled: true, credentialRefs: ["SRH218_ABSENT", REF_B, REF_C], proxyPin: "directOnly" }],
      clock,
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      backends: new Map([["openai", makeIssuingBackend("openai")]]),
      credentialRefs: { [REF_B]: KEY_B, [REF_C]: KEY_C },
      extraConfig: { proxyEscalation: false },
    });
    const res = await driveClock(clock, chain.search({ query: "pool-case-2" }));
    assert.equal(res.ok, true);
    await flush(3);
    assert.equal(fetchFn.calls.length, 1);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.deepEqual(logs[0].hops[0].key, { index: 2, size: 3 });
    assert.equal(logs[0].hops[0].out, 1);
  }

  // Case 3: 3-slot pool [A(absent), B, C], slot 2 fails connect + escalates via globalProxy and succeeds -> key:{index:2,size:3}, out === 2
  {
    const clock = createControlledClock({ now: 1_700_000_002_000 });
    const fetchFn = createFakeFetch({ default: "never", clock });
    scriptAttempts(fetchFn, { 1: "network", 2: "ok:1" });
    const { chain, logs } = setupChainWithLog(searchMod, {
      entries: [{ id: "e1", type: "openai", name: "池三", enabled: true, credentialRefs: ["SRH218_ABSENT", REF_B, REF_C] }],
      clock,
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      backends: new Map([["openai", makeIssuingBackend("openai")]]),
      credentialRefs: { [REF_B]: KEY_B, [REF_C]: KEY_C, [PROXY_REF]: DIRTY_PROXY_URL },
      extraConfig: { globalProxy: PROXY_REF, proxyEscalation: true },
    });
    const res = await driveClock(clock, chain.search({ query: "pool-case-3" }));
    assert.equal(res.ok, true);
    await flush(3);
    assert.equal(fetchFn.calls.length, 2);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.equal(logs[0].hops[0].path, "经全局代理");
    assert.deepEqual(logs[0].hops[0].key, { index: 2, size: 3 });
    assert.equal(logs[0].hops[0].out, 2);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// §2 SRH-002 留底隐私闸与截断（O-SRH-002-1 .. O-SRH-002-17）
// ═══════════════════════════════════════════════════════════════════════════════

const SENSITIVE_MATRIX = [
  {
    id: "O-SRH-002-1",
    label: "带 userinfo+path+query+fragment 代理 URL",
    input: `查 ${DIRTY_PROXY_URL} 测试`,
    expectedSanitized: `查 ${CLEAN_PROXY_ENDPOINT} 测试`,
    structuralCheck: true,
    proxyConfig: DIRTY_PROXY_URL,
  },
  {
    id: "O-SRH-002-2",
    label: "无 userinfo 干净代理 URL",
    input: `代理 ${CLEAN_PROXY_ENDPOINT} 连通`,
    expectedSanitized: `代理 ${CLEAN_PROXY_ENDPOINT} 连通`,
    structuralCheck: true,
    proxyConfig: CLEAN_PROXY_ENDPOINT,
  },
  {
    id: "O-SRH-002-3",
    label: "无 userinfo 带 path/query/hash 代理 URL",
    input: "http://proxy218.invalid:8080/secret-path?token=srh-token#srh-frag",
    expectedSanitized: "http://proxy218.invalid:8080/secret-path",
  },
  {
    id: "O-SRH-002-4",
    label: "裸 key 内嵌普通中文句",
    input: `普通中文句 ${KEY_A} 末尾`,
    expectedSanitized: `普通中文句 ${KEY_A} 末尾`,
    structuralCheck: true,
  },
  {
    id: "O-SRH-002-5",
    label: "api_key=... 与 Authorization: Bearer ...",
    input: `api_key=${KEY_A} Authorization: Bearer ${KEY_B}`,
    expectedSanitized: `api_key=${KEY_A} Authorization: Bearer ${KEY_B}`,
  },
  {
    id: "O-SRH-002-6",
    label: "凭据引用名 SRH218_KEY_A",
    input: `使用引用 ${REF_A} 查询`,
    expectedSanitized: `使用引用 ${REF_A} 查询`,
    structuralCheck: true,
  },
  {
    id: "O-SRH-002-7",
    label: "代理引用名 SRH218_PROXY_REF",
    input: `使用全局代理 ${PROXY_REF}`,
    expectedSanitized: `使用全局代理 ${PROXY_REF}`,
    structuralCheck: true,
    globalProxyTest: true,
  },
  {
    id: "O-SRH-002-8",
    label: "三槽池两把可解析（第1把401、第2把成功）",
    input: "普通查询 池隐私",
    expectedSanitized: "普通查询 池隐私",
    poolPrivacyCase: true,
  },
  {
    id: "O-SRH-002-9",
    label: "裸 srh-user:srh-pass@proxy218.invalid",
    input: "裸凭据 srh-user:srh-pass@proxy218.invalid 结束",
    expectedSanitized: "裸凭据 [URL已脱敏] 结束",
  },
  {
    id: "O-SRH-002-10",
    label: "不可解析 http://[bad 与坏认证 URL",
    input: "坏串1 http://[bad 与坏串2 http://srh-user:srh-pass@[bad 末尾",
    expectedSanitized: "坏串1 [URL已脱敏] 与坏串2 [URL已脱敏] 末尾",
  },
  {
    id: "O-SRH-002-11",
    label: "大写 scheme + 非 http socks5 + 多 URL",
    input: "HTTP://srh-user:srh-pass@proxy218.invalid:8080/p?q=1 和 socks5://srh-user:srh-pass@proxy218.invalid:1080/x?a=b",
    expectedSanitized: "http://proxy218.invalid:8080 和 socks5://proxy218.invalid:1080",
  },
  {
    id: "O-SRH-002-12",
    label: "普通链接剥除 query/hash，干净链接原样",
    input: "带参 https://docs218.invalid/page?x=srh-token#srh-frag 干净 https://docs218.invalid/page",
    expectedSanitized: "带参 https://docs218.invalid/page 干净 https://docs218.invalid/page",
  },
];

for (const row of SENSITIVE_MATRIX) {
  test(`${row.id}：${row.label} — 双层隔离（自由文本 q/name/reason 与结构层零秘密）（Refs #218）`, async (t) => {
    const searchMod = await loadSearchMod(t);
    hermeticEnvKeys(t);

    if (row.poolPrivacyCase) {
      // 3-slot pool: slot 1 (REF_A) -> 401, slot 2 absent, slot 3 (REF_B) -> OK
      const fetchFn = createFakeFetch({ default: "never" });
      const clock = createControlledClock({ now: 1_700_000_000_000 });
      const issuing = makeIssuingBackend("openai");
      scriptAttempts(fetchFn, { 1: 401, 2: "ok:1" });
      const logs = [];
      const chain = searchMod.createSearchChain({
        getConfig: () =>
          C.makeSavedConfig(
            [{ id: "e-pool", type: "openai", name: "三槽池条目", enabled: true, credentialRefs: [REF_A, "SRH218_ABSENT", REF_B] }],
            { useOfficialDeepSeekSearch: false },
          ),
        backends: new Map([["openai", issuing]]),
        transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
        credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A, [REF_B]: KEY_B } }),
        env: {},
        clock,
        log: () => {},
        onSearchLog: (r) => logs.push(r),
      });
      const out = await driveClock(clock, chain.search({ query: row.input }));
      assert.equal(out.ok, true);
      await flush(3);
      assert.equal(logs.length, 1);
      const rec = logs[0];
      assertClosedRecordShape(rec);
      assert.deepEqual(rec.hops[0].key, { index: 3, size: 3 }, "index 沿原槽位 3，size=3");
      assert.ok(!Object.hasOwn(rec.hops[0], "reason"), "成功跳无 reason");
      assertNoSecrets(t, rec, [KEY_A, KEY_B], `${row.id} 结构对象`);
      assertNoSecrets(t, JSON.stringify(rec), [KEY_A, KEY_B], `${row.id} JSON 字符串`);
      return;
    }

    // Layer (b): free-text injection on q AND entry.name across success + failure
    for (const outcomeKind of ["success", "fail"]) {
      const { chain, clock, logs } = setupChainWithLog(searchMod, {
        entries: [keyedEntry("e1", "tavily", row.input)],
        credentialRefs: { [refOf("e1")]: KEY_A },
        extraConfig: { proxyEscalation: false },
        steps: {
          e1: [
            outcomeKind === "success"
              ? stepSuccess({ sources: [C.makeSource(1)] })
              : stepFail({ code: C.ENTRY_CODES.NETWORK }),
          ],
        },
      });
      const res = await driveClock(clock, chain.search({ query: row.input }));
      await flush(3);
      assert.equal(logs.length, 1);
      const rec = logs[0];
      assertClosedRecordShape(rec);
      assert.equal(rec.q, Array.from(row.expectedSanitized).slice(0, 160).join(""), `${row.id} (${outcomeKind}) q 闸输出精确匹配`);
      assert.equal(rec.hops[0].name, row.expectedSanitized, `${row.id} (${outcomeKind}) name 闸输出精确匹配`);
      assert.equal(sanitizeLogText(row.input), row.expectedSanitized);
      if (outcomeKind === "fail") {
        assert.equal(rec.hops[0].reason, sanitizeLogText(res.error.details.attempts[0].reason), `${row.id} reason 过闸`);
        assert.ok(!Object.hasOwn(rec, "api_key") && !Object.hasOwn(rec, "Authorization"));
      }
      if (row.id === "O-SRH-002-1" || row.id === "O-SRH-002-9" || row.id === "O-SRH-002-10" || row.id === "O-SRH-002-11") {
        assertNoCredentialUserinfo(t, rec, `${row.id} userinfo 不可命中`);
        assertNoSecrets(t, rec, ["srh-user", "srh-pass", "srh-token", "srh-frag"], `${row.id} 凭据段不可命中`);
      }
    }

    // Layer (a): structural control with clean q/name while secrets live in credentials / proxy / globalProxy
    if (row.structuralCheck) {
      const { chain, clock, logs } = setupChainWithLog(searchMod, {
        entries: [
          keyedEntry("e1", "tavily", "干净条目名", {
            ...(row.proxyConfig ? { proxy: row.proxyConfig } : {}),
          }),
        ],
        credentialRefs: {
          [refOf("e1")]: KEY_A,
          [REF_A]: KEY_A,
          [PROXY_REF]: DIRTY_PROXY_URL,
        },
        extraConfig: row.globalProxyTest ? { globalProxy: PROXY_REF } : { proxyEscalation: false },
        steps: {
          e1: row.globalProxyTest
            ? [stepFail({ code: C.ENTRY_CODES.NETWORK }), stepFail({ code: C.ENTRY_CODES.NETWORK })]
            : [stepFail({ code: C.ENTRY_CODES.NETWORK })],
        },
      });
      const res = await driveClock(clock, chain.search({ query: "干净结构查询" }));
      await flush(3);
      assert.equal(logs.length, 1);
      const rec = logs[0];
      assertClosedRecordShape(rec);
      assertNoSecrets(t, rec, ALL_RAW_SECRETS, `${row.id} 结构负扫（对象）`);
      assertNoSecrets(t, JSON.stringify(rec), ALL_RAW_SECRETS, `${row.id} 结构负扫（JSON）`);
      assertNoCredentialUserinfo(t, rec, `${row.id} 结构负扫 userinfo`);
      if (row.proxyConfig) {
        assert.equal(rec.hops[0].path, "自有代理", "hop 只存 path 词，不复制 proxy URL");
        assert.ok(!JSON.stringify(rec).includes("proxy218.invalid"), "未输入自由文本时代理域名零命中");
      }
      if (row.globalProxyTest) {
        assert.equal(rec.hops[0].reason, sanitizeLogText(res.error.details.attempts[0].reason));
      }
    }
  });
}

test("O-SRH-002 reason 真实链路径（缺凭据 SKIPPED_NO_KEY + PX 改道 target）与任意文本 SKIP（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  // 真实链 reason：缺凭据 + PX 改道带 dirty globalProxy URL
  const { chain, clock, logs } = setupChainWithLog(searchMod, {
    entries: [
      { id: "e-miss", type: "tavily", name: `条目 ${REF_A}`, enabled: true, credentialRef: REF_A },
      keyedEntry("e-px", "tavily", "改道条目"),
    ],
    credentialRefs: { [refOf("e-px")]: KEY_A, [PROXY_REF]: DIRTY_PROXY_URL },
    extraConfig: { globalProxy: PROXY_REF },
    steps: {
      "e-px": [stepFail({ code: C.ENTRY_CODES.NETWORK }), stepFail({ code: C.ENTRY_CODES.BAD_RESPONSE })],
    },
  });
  const res = await driveClock(clock, chain.search({ query: "reason 链钉" }));
  assert.equal(res.ok, false);
  await flush(3);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].hops[0].reason, sanitizeLogText(res.error.details.attempts[0].reason));
  assert.equal(logs[0].hops[1].reason, sanitizeLogText(res.error.details.attempts[1].reason));
  assertNoSecrets(t, logs[0], ALL_RAW_SECRETS, "真实链 reason 不含秘密");
  assertNoCredentialUserinfo(t, logs[0], "真实链 reason 无 userinfo");

  // 直接单元测试任意不能由真实链自产 reason 生成的脏文本（sanitizeLogText）
  const arbitraryDirty = "任意原因 srh-user:srh-pass@proxy218.invalid http://[bad HTTP://srh-user:srh-pass@proxy218.invalid:8080/p?q=1";
  const cleaned = sanitizeLogText(arbitraryDirty);
  assert.equal(cleaned, "任意原因 [URL已脱敏] [URL已脱敏] http://proxy218.invalid:8080");
});

test("O-SRH-002 [SKIP]：任意不可自产 reason 字符串的真实链注入（#176 不可构造格，Refs #218）", (t) => {
  t.skip("源侧自产 reason 不生成任意自由文本（如裸 user:pass@host / http://[bad），已在上方对真实链 reason 与 sanitizeLogText 分别验证");
});

test("O-SRH-002-13：ASCII 与汉字长度 159/160/161/1000 精确截断至 160，无省略号（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  for (const ch of ["a", "汉"]) {
    for (const len of [159, 160, 161, 1000]) {
      const marker161 = "Z";
      const input = len <= 160 ? ch.repeat(len) : `${ch.repeat(160)}${marker161}${ch.repeat(len - 161)}`;
      const { chain, clock, logs } = setupChainWithLog(searchMod, {
        entries: [keyedEntry("e1", "bing", "Bing")],
        steps: { e1: [stepSuccess({ sources: [C.makeSource(1)] })] },
      });
      await driveClock(clock, chain.search({ query: input }));
      await flush(3);
      const q = logs[0].q;
      const expected = len <= 160 ? input : ch.repeat(160);
      assert.equal(q, expected, `${ch} len=${len} 存储 q 精确匹配`);
      assert.ok(Array.from(q).length <= 160);
      if (len > 160) {
        assert.ok(!q.includes(marker161), "不得出现第 161 个字符 marker");
        assert.ok(!q.endsWith("...") && !q.endsWith("…"), "存储截断不得追加省略号");
      }
    }
  }
});

test("O-SRH-002-14：Unicode emoji/组合音标/ZWJ 家庭字符 159/160 码点边界不切代理对（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  const cases = [
    ["159汉字+emoji+尾标", `${"汉".repeat(159)}😀尾`],
    ["158ASCII+combining+尾", `${"a".repeat(158)}e\u0301尾`],
    ["157汉字+ZWJ家庭+尾", `${"中".repeat(157)}👩\u200D👩\u200D👧\u200D👦尾`],
  ];

  for (const [label, input] of cases) {
    const { chain, clock, logs } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "bing", "Bing")],
      steps: { e1: [stepSuccess({ sources: [C.makeSource(1)] })] },
    });
    await driveClock(clock, chain.search({ query: input }));
    await flush(3);
    const q = logs[0].q;
    const expected = Array.from(sanitizeLogText(input)).slice(0, 160).join("");
    assert.equal(q, expected, `${label} 按 Array.from 码点截断`);
    assert.ok(Array.from(q).length <= 160);
    assert.ok(!/[\uD800-\uDBFF]$/.test(q) && !/^[\uDC00-\uDFFF]/.test(q), `${label} 不得切开 UTF-16 代理对`);
  }
});

test("O-SRH-002-15：searchLogEnabled=false 预置两条 L → 成功/失败两次搜索零写、字节不变（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const presetLog = [
    { ts: 1_699_000_000_000, q: "旧一", end: "OK", ms: 5, hops: [] },
    { ts: 1_699_000_000_100, q: "旧二", end: "OK_EMPTY", ms: 6, hops: [] },
  ];
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    { useOfficialDeepSeekSearch: false, searchLogEnabled: false, searchLog: structuredClone(presetLog) },
  );
  const clock = createControlledClock({ now: 1_700_000_000_000 });
  let failMode = false;
  const fetchFn = createScriptedClockFetch(clock, async () => {
    if (failMode) throw new TypeError("net fail");
    return new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    });
  });
  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, { clock, fetchFn });
  const beforeBytes = JSON.stringify(readLog());

  await driveClock(clock, provider.search({ query: "关闭态成功" }));
  failMode = true;
  await driveClock(clock, provider.search({ query: "关闭态失败" }));
  await flush(5);

  assert.equal(host.editor.calls.length, 0, "E=false 时 editor 写计数必须为 0");
  assert.equal(JSON.stringify(readLog()), beforeBytes, "已有 searchLog 字节必须完全不变");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-002-16：160 边界长脏 URL 必须先 sanitize 后截断（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const prefix = "前".repeat(130);
  const dirtyLong = `${prefix}http://srh-user:srh-pass@proxy218.invalid:8080/${"x".repeat(100)}?token=srh-token#srh-frag`;
  const { chain, clock, logs } = setupChainWithLog(searchMod, {
    entries: [keyedEntry("e1", "bing", "Bing")],
    steps: { e1: [stepSuccess({ sources: [C.makeSource(1)] })] },
  });

  await driveClock(clock, chain.search({ query: dirtyLong }));
  await flush(3);

  const q = logs[0].q;
  const expected = Array.from(sanitizeLogText(dirtyLong)).slice(0, 160).join("");
  assert.equal(q, expected, "必须先 sanitizeLogText 再按 160 码点截断");
  assert.ok(q.includes("http://proxy218.invalid:8080"), "先 sanitize 后端点应完整保留在 160 内");
  assert.ok(!q.includes("srh-user") && !q.includes("srh-pass") && !q.includes("srh-token"));
});

test("O-SRH-002-17：并发查询捕获每次持久写载荷——无先存明文再覆写净化（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "tavily", name: "干净Tavily", enabled: true, credentialRef: REF_A }],
    { useOfficialDeepSeekSearch: false, globalProxy: PROXY_REF },
  );
  const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
    await delay(5);
    return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
  });
  const { host, cleanup, provider, persistedPayloads } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A, [PROXY_REF]: DIRTY_PROXY_URL },
    clock,
    fetchFn,
  });

  const p1 = provider.search({ query: "并发洁净查询一" });
  const p2 = provider.search({ query: "并发洁净查询二" });
  await driveClock(clock, Promise.all([p1, p2]));
  await flush(5);

  assert.equal(persistedPayloads.length, 2, "两次并发查询恰 2 次持久写");
  for (const [i, item] of persistedPayloads.entries()) {
    assertNoSecrets(t, item.payload, ALL_RAW_SECRETS, `第 ${i + 1} 次持久写载荷`);
    assertNoSecrets(t, JSON.stringify(item.payload), ALL_RAW_SECRETS, `第 ${i + 1} 次持久写载荷 JSON`);
    assertNoCredentialUserinfo(t, item.payload, `第 ${i + 1} 次持久写载荷 userinfo`);
  }

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-002-17 [SKIP]：真实磁盘文件闸后载荷检查（#176 不可达格，Refs #218）", (t) => {
  t.skip("fake-host 不写真实 patch 文件到磁盘，真实磁盘副本需独立测试 profile 实机补证");
});

test("O-SRH-002-18：SRH-002 entryId 自由文本过闸不截断（Refs #218 / c720e0a）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const suffix = "x".repeat(170);
  const rawEntryId = `${DIRTY_PROXY_URL} ${suffix}`;
  const expectedSanitizedId = `${CLEAN_PROXY_ENDPOINT} ${suffix}`;

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const cfg = C.makeSavedConfig(
    [{ id: rawEntryId, type: "tavily", name: "脏ID条目", enabled: true, credentialRef: REF_A, proxyPin: "directOnly" }],
    { useOfficialDeepSeekSearch: false, proxyEscalation: false },
  );
  const fetchFn = createScriptedClockFetch(clock, async () => {
    const err = new Error("connect ECONNREFUSED");
    err.code = "ECONNREFUSED";
    err.syscall = "connect";
    throw err;
  });

  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A },
    clock,
    fetchFn,
  });

  const outcome = await driveClock(clock, provider.search({ query: "entryId 过闸不截断" }));
  assert.equal(outcome.ok, false);
  await flush(5);

  const searchLog = readLog();
  assert.equal(searchLog.length, 1);
  assertClosedRecordShape(searchLog[0]);
  assert.equal(outcome.error.details.attempts[0].entryId, rawEntryId, "公共 attempts[0].entryId 必须保持原始未脱敏值");
  assert.equal(searchLog[0].hops[0].entryId, expectedSanitizedId, "searchLog[0].hops[0].entryId 必须过闸脱敏且不截断至 160 码点");
  assert.ok(Array.from(searchLog[0].hops[0].entryId).length > 160, "闸后 entryId 长度必须 > 160");
  assertNoSecrets(t, searchLog[0].hops[0].entryId, ["srh-user", "srh-pass", "srh-token", "srh-frag", "secret-path"], "hop.entryId 无凭据段");
  assertNoCredentialUserinfo(t, searchLog[0], "searchLog[0] 无 userinfo");

  await cleanup();
  await host.disposeAll();
});

// ═══════════════════════════════════════════════════════════════════════════════
// §3 SRH-003 容量上限与写入序列化（O-SRH-003-1 / 003-2 / 003-8）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-003-1：经真实链逐次写入 201 条 → 199/200/200 边界，最终 Q_201..Q_2、Q_1 淘汰（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const T0 = 1_700_000_000_000;
  const clock = createControlledClock({ now: T0 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    { useOfficialDeepSeekSearch: false },
  );
  const fetchFn = createScriptedClockFetch(clock, async () =>
    new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    }),
  );
  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, { clock, fetchFn });

  for (let i = 1; i <= 201; i += 1) {
    clock.advance(1);
    const out = await driveClock(clock, provider.search({ query: `Q_${i}` }));
    assert.equal(out.ok, true);
    await flush(3);
    if (i === 199) assert.equal(readLog().length, 199, "第 199 条边界应为 199");
    if (i === 200) assert.equal(readLog().length, 200, "第 200 条边界应为 200");
  }

  const finalLog = readLog();
  assert.equal(finalLog.length, 200, "第 201 条写入后仍为 200 条");
  assert.equal(finalLog[0].q, "Q_201");
  assert.equal(finalLog[199].q, "Q_2");
  assert.ok(!finalLog.some((r) => r.q === "Q_1"), "最旧的 Q_1 必须出局");

  // 读取不改变淘汰顺序
  assert.equal(readLog()[0].q, "Q_201");
  assert.equal(readLog()[199].q, "Q_2");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-003-2：同 ts 稳定次序与并发完成倒置仍按起始 ts 降序（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const T0 = 1_700_000_000_000;
  const clock = createControlledClock({ now: T0 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
    { useOfficialDeepSeekSearch: false, timeoutMs: 10_000 },
  );
  const fetchFn = createScriptedClockFetch(clock, async (rec, { delay, jsonRes }) => {
    const body = JSON.parse(String(rec.body));
    if (body.query === "长查询先发后完") await delay(50);
    else if (body.query === "短查询后发先完") await delay(5);
    return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "ok", content: "c" }] });
  });
  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, {
    refs: { [REF_A]: KEY_A },
    clock,
    fetchFn,
  });

  // (a) 两查询同 ts 启动，依次完成
  await driveClock(clock, provider.search({ query: "同刻A" }));
  await driveClock(clock, provider.search({ query: "同刻B" }));
  await flush(3);
  const afterSameTs = readLog();
  assert.equal(afterSameTs.length, 2);
  assert.equal(afterSameTs[0].ts, T0);
  assert.equal(afterSameTs[1].ts, T0);
  assert.deepEqual(
    afterSameTs.map((r) => r.q),
    ["同刻B", "同刻A"],
    "同 ts 新写入前插居首（SRH-001 边界⑤）",
  );

  // (b) 长查询先发于 T0+10（耗50ms完于T0+60），短查询后发于 T0+20（耗5ms完于T0+25）
  clock.advance(10); // T0+10
  const pLong = provider.search({ query: "长查询先发后完" });
  await flush(2);
  clock.advance(10); // T0+20
  const pShort = provider.search({ query: "短查询后发先完" });
  await driveClock(clock, Promise.all([pLong, pShort]));
  await flush(5);

  const finalLog = readLog();
  assert.equal(finalLog.length, 4);
  assert.equal(finalLog[0].q, "短查询后发先完", "ts 更大（T0+20）排在最前");
  assert.equal(finalLog[1].q, "长查询先发后完", "ts 次大（T0+10）排在第二，不按完成时刻倒排");
  assert.ok(finalLog[0].ts > finalLog[1].ts);
  assert.deepEqual(
    finalLog.map((r) => r.q),
    ["短查询后发先完", "长查询先发后完", "同刻B", "同刻A"],
    "最终记录按起始 ts 降序、同 ts 新写入前插居首",
  );

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-003-8：同 tick 3 并发 + 相隔 0/100/1999/2000ms 4 查询 = 7 写 7 记录，零 timer（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  // 监测是否注册任何属于留底的全局 setTimeout/setInterval（透传原函数并计数）
  let globalTimerCalls = 0;
  const origSetTimeout = globalThis.setTimeout;
  const origSetInterval = globalThis.setInterval;
  t.mock.method(globalThis, "setTimeout", (...args) => {
    globalTimerCalls += 1;
    return origSetTimeout(...args);
  });
  t.mock.method(globalThis, "setInterval", (...args) => {
    globalTimerCalls += 1;
    return origSetInterval(...args);
  });

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    { useOfficialDeepSeekSearch: false },
  );
  const fetchFn = createScriptedClockFetch(clock, async () =>
    new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    }),
  );

  // 模拟异步延时的 editor.edit 以验证 promise queue 串行化不丢并发
  const { host, cleanup, provider, readLog } = setupHostAssembly(indexMod, cfg, { clock, fetchFn });
  const realEdit = host.editor.edit.bind(host.editor);
  let activeEdits = 0;
  let maxConcurrentEdits = 0;
  host.editor.edit = async (target, change) => {
    activeEdits += 1;
    maxConcurrentEdits = Math.max(maxConcurrentEdits, activeEdits);
    await Promise.resolve();
    try {
      return await realEdit(target, change);
    } finally {
      activeEdits -= 1;
    }
  };

  // 同 tick 并发 3 次
  await driveClock(clock, Promise.all([
    provider.search({ query: "同tick-1" }),
    provider.search({ query: "同tick-2" }),
    provider.search({ query: "同tick-3" }),
  ]));
  await flush(5);
  assert.equal(host.editor.calls.length, 3);
  assert.equal(readLog().length, 3);
  assert.equal(maxConcurrentEdits, 1, "串行写队列不得并发重叠 editor.edit");
  assert.equal(clock.pending().length, 0, "留底不得挂起任何 timer");

  // 相隔 0 / 100 / 1999 / 2000ms 完成 4 次
  for (const delta of [0, 100, 1999, 2000]) {
    if (delta > 0) clock.advance(delta);
    await driveClock(clock, provider.search({ query: `间隔-${delta}` }));
    await flush(5);
  }

  assert.equal(host.editor.calls.length, 7, "7 次查询恰 7 次持久写（无 2s 批写窗口）");
  assert.equal(readLog().length, 7, "7 次查询恰 7 条记录（零丢失）");
  assert.equal(clock.pending().length, 0, "无残留 timer");
  assert.equal(globalTimerCalls, 0, "留底不得注册任何全局 setTimeout/setInterval");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-003-8 [SKIP]：进程 kill/断电耐久（#176 不可达格，Refs #218）", (t) => {
  t.skip("node 内存替身不模拟进程 kill 与断电写盘，需独立测试 profile 实机补证");
});

// ═══════════════════════════════════════════════════════════════════════════════
// §6 SRH-006 失败不阻断与静默纪律（O-SRH-006-1 .. O-SRH-006-7）
// ═══════════════════════════════════════════════════════════════════════════════

function assertSafeLogWarn(t, records, { expectedCount = 1 } = {}) {
  const warns = records.filter((r) =>
    r.level === "warn" && r.args.some((a) => typeof a === "string" && a.includes("留底失败")),
  );
  assert.equal(warns.length, expectedCount, `留底失败 warn 数量应为 ${expectedCount}，实际 ${warns.length}`);
  for (const w of warns) {
    for (const a of w.args) {
      assert.ok(!(a instanceof Error), "warn 参数不得直接传递 Error 实例");
    }
    const text = w.args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    assert.ok(!/[\r\n]/.test(text), `warn 必须单行无 CR/LF，实际: ${JSON.stringify(text)}`);
    assertNoSecrets(t, w.args, ALL_RAW_SECRETS, "留底失败 warn 不得含任何秘密");
    assertNoCredentialUserinfo(t, w.args, "留底失败 warn 不得含 userinfo");
  }
}

test("O-SRH-006-1：留底取数端抛带秘密 Error，链读取正常 → 结果/错与耗时不变、恰 1 单行安全 warn（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const runScenario = async (mode, failSearch) => {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
      {
        useOfficialDeepSeekSearch: false,
        proxyEscalation: false,
        ...(mode === "baseline" ? { searchLogEnabled: false } : {}),
      },
    );
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
      await delay(7);
      if (failSearch) return jsonRes(500, { error: "bad" });
      return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
    });
    const host = createHostShapeFakeHost({
      inject: indexMod.inject,
      config: structuredClone(cfg),
      credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
      configSchema: indexMod.Config,
    });
    let configReads = 0;
    const origConfig = host.editor.configuration.bind(host.editor);
    host.editor.configuration = () => {
      configReads += 1;
      // 第 1 次读取供 dispatchSearch 取链配置（正常），第 2 次留底取数端抛带秘密 Error
      if (mode === "fault" && configReads >= 2) {
        throw new Error(`read crash ${KEY_A}\n${DIRTY_PROXY_URL}`);
      }
      return origConfig();
    };
    const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), { official: null, clock, fetch: fetchFn });
    const provider = host.searchRegistrations()[0];
    const tStart = clock.now();
    const res = await driveClock(clock, provider.search({ query: "取数故障查询 秘密内容" }));
    const elapsed = clock.now() - tStart;
    await flush(5);
    await cleanup();
    await host.disposeAll();
    return { res, elapsed, logger: host.logger, readCount: configReads };
  };

  for (const failSearch of [false, true]) {
    const base = await runScenario("baseline", failSearch);
    const fault = await runScenario("fault", failSearch);
    assert.equal(fault.elapsed, base.elapsed, "耗时与基线完全相同");
    assert.equal(fault.res.ok, base.res.ok);
    if (base.res.ok) {
      assert.deepEqual(fault.res.value, base.res.value);
    } else {
      assert.deepEqual(
        { name: fault.res.error.name, code: fault.res.error.code, message: fault.res.error.message, details: fault.res.error.details },
        { name: base.res.error.name, code: base.res.error.code, message: base.res.error.message, details: base.res.error.details },
      );
    }
    assert.equal(fault.readCount, 2, "取数失败后不得重试");
    assertSafeLogWarn(t, fault.logger.records, { expectedCount: 1 });
    assert.ok(!fault.logger.text().includes("取数故障查询"), "warn 不得回显查询原文");
  }
});

test("O-SRH-006-2：sanitizeText 抛出带秘密异常 → 搜索结果/错与基线一致、零半净化写、至多 1 warn（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);

  for (const failSearch of [false, true]) {
    const run = async (withFault) => {
      const logs = [];
      const { chain, clock, logCapture } = setupChainWithLog(searchMod, {
        entries: [keyedEntry("e1", "tavily", "Tavily")],
        credentialRefs: { [refOf("e1")]: KEY_A },
        extraConfig: { proxyEscalation: false },
        steps: {
          e1: [failSearch ? stepFail({ code: C.ENTRY_CODES.NETWORK, consumeMs: 5 }) : stepSuccess({ sources: [C.makeSource(1)], consumeMs: 5 })],
        },
        onSearchLog: withFault ? (r) => logs.push(r) : undefined,
        ...(withFault
          ? {
              sanitizeText: () => {
                throw new Error(`sanitize boom ${KEY_A}\n${DIRTY_PROXY_URL}`);
              },
            }
          : {}),
      });
      const res = await driveClock(clock, chain.search({ query: "sanitize 故障查询" }));
      await flush(3);
      return { res, logs, logCapture };
    };

    const base = await run(false);
    const fault = await run(true);
    assert.equal(fault.res.ok, base.res.ok);
    if (base.res.ok) assert.deepEqual(fault.res.value, base.res.value);
    else assert.equal(fault.res.error.code, base.res.error.code);

    assert.equal(fault.logs.length, 0, "sanitize 抛错不得落入半净化记录");
    const warns = fault.logCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(warns.length, 1, "每次失败恰 1 条留底失败 warn");
    assertNoSecrets(t, warns, ALL_RAW_SECRETS, "O-SRH-006-2 warn");
    assert.ok(!fault.logCapture.text().includes("sanitize boom"), "warn 不得透出原始 err.message");
  }
});

test("O-SRH-006-3：持久写同步 throw 与 Promise.reject（含代理认证URL/key/换行）→ 不影响搜索、恰 1 写尝试、1 单行安全 warn（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  for (const mode of ["sync-throw", "async-reject"]) {
    for (const failSearch of [false, true]) {
      const cfg = C.makeSavedConfig(
        [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
        { useOfficialDeepSeekSearch: false, proxyEscalation: false },
      );

      const runOne = async (enabled) => {
        const clock = createControlledClock({ now: 1_700_000_000_000 });
        const runCfg = enabled ? cfg : { ...cfg, searchLogEnabled: false };
        const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
          await delay(6);
          if (failSearch) return jsonRes(500, { error: "upstream err" });
          return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
        });
        const host = createHostShapeFakeHost({
          inject: indexMod.inject,
          config: structuredClone(runCfg),
          credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
          configSchema: indexMod.Config,
        });
        let editCalls = 0;
        if (enabled) {
          host.editor.edit = (..._args) => {
            editCalls += 1;
            const err = new Error(`persist fail ${DIRTY_PROXY_URL}\r\n${KEY_A} ${REF_A}`);
            if (mode === "sync-throw") throw err;
            return Promise.reject(err);
          };
        }
        const cleanup = indexMod.apply(host.ctx, structuredClone(runCfg), { official: null, clock, fetch: fetchFn });
        const provider = host.searchRegistrations()[0];
        const t0 = clock.now();
        const res = await driveClock(clock, provider.search({ query: "写失败查询" }));
        const ms = clock.now() - t0;
        await flush(5);
        await cleanup();
        await host.disposeAll();
        return { res, ms, editCalls, logger: host.logger };
      };

      const base = await runOne(false);
      const fault = await runOne(true);
      assert.equal(fault.ms, base.ms);
      assert.equal(fault.res.ok, base.res.ok);
      if (base.res.ok) assert.deepEqual(fault.res.value, base.res.value);
      else assert.equal(fault.res.error.code, base.res.error.code);

      assert.equal(fault.editCalls, 1, `${mode} 不得重试持久写`);
      assertSafeLogWarn(t, fault.logger.records, { expectedCount: 1 });
      assert.ok(!fault.logger.text().includes("写失败查询"), "warn 不得回显查询原文");
    }
  }
});

test("P0-b-1 (Refs #218)：editor.edit 拒绝携注入形 err.code（如 sk-synthetic-218-secret-in-code）→ code 不入 warn 载荷（仅留 phase），合法大写枚举码 SETTINGS_CONFLICT 正常保留", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  for (const [injectedCode, expectCodeKept] of [
    ["sk-synthetic-218-secret-in-code", false],
    ["SETTINGS_CONFLICT", true],
  ]) {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
      { useOfficialDeepSeekSearch: false, proxyEscalation: false },
    );
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
      await delay(5);
      return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
    });
    const host = createHostShapeFakeHost({
      inject: indexMod.inject,
      config: structuredClone(cfg),
      credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
      configSchema: indexMod.Config,
    });
    host.editor.edit = () => {
      const err = new Error(`persist fail ${DIRTY_PROXY_URL}\r\n${KEY_A}`);
      err.code = injectedCode;
      return Promise.reject(err);
    };
    const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), { official: null, clock, fetch: fetchFn });
    const provider = host.searchRegistrations()[0];
    const res = await driveClock(clock, provider.search({ query: "p0b-1 查询" }));
    assert.equal(res.ok, true);
    await flush(5);

    assertSafeLogWarn(t, host.logger.records, { expectedCount: 1 });
    const warnRec = host.logger.records.find(
      (r) => r.level === "warn" && r.args.some((a) => typeof a === "string" && a.includes("留底失败")),
    );
    const payload = warnRec.args.find((a) => a && typeof a === "object");
    if (expectCodeKept) {
      assert.deepEqual(payload, { phase: "persist", code: "SETTINGS_CONFLICT" });
    } else {
      assert.deepEqual(payload, { phase: "persist" });
      assert.equal(Object.hasOwn(payload, "code"), false);
      assert.ok(!host.logger.text().includes("sk-synthetic-218-secret-in-code"), "注入形 err.code 不得出现在 warn 文本中");
    }

    await cleanup();
    await host.disposeAll();
  }
});

test("P0-b-2 (Refs #218)：search.js sanitizeText / onSearchLog 抛错携注入形 err.code → code 被枚举闸丢弃、合法大写枚举码保留", async (t) => {
  const searchMod = await loadSearchMod(t);

  for (const phase of ["sanitize", "persist"]) {
    for (const [injectedCode, expectCodeKept] of [
      ["sk-synthetic-218-secret-in-code", false],
      ["CONFIG_SAVE_FAILED", true],
    ]) {
      const makeErr = () => {
        const err = new Error(`${phase} boom ${KEY_A}\n${DIRTY_PROXY_URL}`);
        err.code = injectedCode;
        return err;
      };
      const { chain, clock, logCapture } = setupChainWithLog(searchMod, {
        entries: [keyedEntry("e1", "tavily", "Tavily")],
        credentialRefs: { [refOf("e1")]: KEY_A },
        extraConfig: { proxyEscalation: false },
        steps: { e1: [stepSuccess({ sources: [C.makeSource(1)], consumeMs: 5 })] },
        ...(phase === "sanitize"
          ? {
              sanitizeText: () => {
                throw makeErr();
              },
            }
          : {
              onSearchLog: () => Promise.reject(makeErr()),
            }),
      });

      const res = await driveClock(clock, chain.search({ query: "p0b-2 查询" }));
      assert.equal(res.ok, true);
      await flush(5);

      const warns = logCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
      assert.equal(warns.length, 1);
      const payload = warns[0].rest[0];
      if (expectCodeKept) {
        assert.deepEqual(payload, { phase, code: "CONFIG_SAVE_FAILED" });
      } else {
        assert.deepEqual(payload, { phase });
        assert.equal(Object.hasOwn(payload, "code"), false);
        assert.ok(!logCapture.text().includes("sk-synthetic-218-secret-in-code"), "注入形 err.code 不得出现在日志文本中");
      }
    }
  }
});

test("O-SRH-006-4：logger=false 降级宿主重放读/过闸/写异常与卸载 → 零抛出、无 console 噪声（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const consoleWarns = [];
  const consoleErrors = [];
  t.mock.method(console, "warn", (...args) => consoleWarns.push(args));
  t.mock.method(console, "error", (...args) => consoleErrors.push(args));

  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
    { useOfficialDeepSeekSearch: false, proxyEscalation: false },
  );

  // 1) persist throw with logger: false
  {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) => jsonRes(500, {}));
    const host = createHostShapeFakeHost({
      inject: indexMod.inject,
      config: structuredClone(cfg),
      credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
      configSchema: indexMod.Config,
      logger: false,
    });
    host.editor.edit = async () => {
      throw new Error("persist boom");
    };
    const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), { official: null, clock, fetch: fetchFn });
    const out = await driveClock(clock, host.searchRegistrations()[0].search({ query: "降级写失败" }));
    assert.equal(out.ok, false);
    assert.equal(out.error.code, C.CHAIN_CODES.UPSTREAM_FAILURES);
    await flush(5);
    await cleanup();
    await host.disposeAll();
  }

  // 2) sanitize throw with logger: false (via testDeps.searchLogSanitize)
  {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) =>
      jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "ok", content: "c" }] }),
    );
    const host = createHostShapeFakeHost({
      inject: indexMod.inject,
      config: structuredClone(cfg),
      credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
      configSchema: indexMod.Config,
      logger: false,
    });
    const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), {
      official: null,
      clock,
      fetch: fetchFn,
      searchLogSanitize: () => {
        throw new Error("sanitize boom");
      },
    });
    const out = await driveClock(clock, host.searchRegistrations()[0].search({ query: "降级过闸失败" }));
    assert.equal(out.ok, true);
    await flush(5);
    await cleanup();
    await host.disposeAll();
  }

  // 3) read throw with logger: false
  {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { jsonRes }) =>
      jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "ok", content: "c" }] }),
    );
    const host = createHostShapeFakeHost({
      inject: indexMod.inject,
      config: structuredClone(cfg),
      credentials: createFakeCredentials({ refs: { [REF_A]: KEY_A } }),
      configSchema: indexMod.Config,
      logger: false,
    });
    let reads = 0;
    const origConfig = host.editor.configuration.bind(host.editor);
    host.editor.configuration = () => {
      reads += 1;
      if (reads >= 2) throw new Error("read boom");
      return origConfig();
    };
    const cleanup = indexMod.apply(host.ctx, structuredClone(cfg), { official: null, clock, fetch: fetchFn });
    const out = await driveClock(clock, host.searchRegistrations()[0].search({ query: "降级取数失败" }));
    assert.equal(out.ok, true);
    await flush(5);
    await cleanup();
    await host.disposeAll();
  }

  assert.equal(consoleWarns.length, 0, "不得回退到 console.warn");
  assert.equal(consoleErrors.length, 0, "不得回退到 console.error");
});

test("O-SRH-006-5：logger.warn 自身抛错与缺 warn 仅 info 形态 → 不阻断、不降级借 info 补写（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    { useOfficialDeepSeekSearch: false },
  );

  // (a) warn 自身抛出
  {
    let warnCalls = 0;
    const throwingLogger = {
      warn() {
        warnCalls += 1;
        throw new Error("logger warn crashed");
      },
      info() {},
      debug() {},
      error() {},
    };
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createScriptedClockFetch(clock, async () =>
      new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
        status: 200,
        headers: { "content-type": "application/xml" },
      }),
    );
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, { clock, fetchFn, logger: throwingLogger });
    host.editor.edit = async () => {
      throw new Error("persist fail");
    };
    const out = await driveClock(clock, provider.search({ query: "warn抛错" }));
    assert.equal(out.ok, true);
    await flush(5);
    assert.equal(warnCalls, 1, "warn 抛错不得引发递归重试");
    await cleanup();
    await host.disposeAll();
  }

  // (b) 缺 warn 仅 info
  {
    const infoLogs = [];
    const infoOnlyLogger = {
      info(...args) {
        infoLogs.push(args);
      },
    };
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const fetchFn = createScriptedClockFetch(clock, async () =>
      new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
        status: 200,
        headers: { "content-type": "application/xml" },
      }),
    );
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, { clock, fetchFn, logger: infoOnlyLogger });
    host.editor.edit = async () => {
      throw new Error("persist fail");
    };
    const out = await driveClock(clock, provider.search({ query: "仅info无warn" }));
    assert.equal(out.ok, true);
    await flush(5);
    assert.ok(!infoLogs.some((args) => JSON.stringify(args).includes("留底失败")), "缺 warn 时不得借 info 制造第二事件");
    await cleanup();
    await host.disposeAll();
  }
});

test("O-SRH-006-6：留底成功路径零日志噪音（与 E=false 基线日志逐条逐字段一致）（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const runWithEnabled = async (enabled) => {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [
        { id: "e1", type: "tavily", name: "直连败", enabled: true, credentialRef: REF_A },
        { id: "e2", type: "openai", name: "池改道成", enabled: true, credentialRefs: [REF_A, REF_B] },
      ],
      { useOfficialDeepSeekSearch: false, globalProxy: PROXY_REF, searchLogEnabled: enabled },
    );
    const fetchFn = createScriptedClockFetch(clock, async (rec, { jsonRes }) => {
      if (rec.index === 0) return jsonRes(500, {});
      if (rec.index === 1) return jsonRes(401, {});
      if (rec.index === 2) {
        const err = new Error("connect ECONNREFUSED");
        err.code = "ECONNREFUSED";
        err.syscall = "connect";
        throw err;
      }
      return jsonRes(200, {
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text: "ok", annotations: [{ type: "url_citation", url: "https://synthetic-host.invalid/o", title: "O" }] }] }],
      });
    });
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, {
      refs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [PROXY_REF]: DIRTY_PROXY_URL },
      clock,
      fetchFn,
    });
    await driveClock(clock, provider.search({ query: "静默基线对比" }));
    await flush(5);
    const records = structuredClone(host.logger.records);
    await cleanup();
    await host.disposeAll();
    return records;
  };

  const offRecords = await runWithEnabled(false);
  const onRecords = await runWithEnabled(true);
  assert.deepEqual(onRecords, offRecords, "成功留底不得增加任何 info/debug/warn 噪音");
});

test("O-SRH-006-7：持久写悬挂时不阻塞 search() 在受控时点 settle，延后拒绝只记 1 warn 且无 unhandledRejection（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.off("unhandledRejection", onUnhandled));

  const T0 = 1_700_000_000_000;
  const clock = createControlledClock({ now: T0 });
  const cfg = C.makeSavedConfig(
    [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    { useOfficialDeepSeekSearch: false },
  );
  const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay }) => {
    await delay(3);
    return new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    });
  });

  const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, { clock, fetchFn });
  let rejectPersist;
  host.editor.edit = () =>
    new Promise((_resolve, reject) => {
      rejectPersist = reject;
    });

  // 搜索仅需 3ms；写悬挂未释放前 search() 必须已完成 settle
  const out = await driveClock(clock, provider.search({ query: "悬挂写测试" }));
  assert.equal(out.ok, true);
  assert.equal(clock.now() - T0, 3, "search() 必须在 3ms 时立即 settle，不等待悬挂写");
  assert.equal(typeof rejectPersist, "function", "此时 persist 仍处于悬挂态");
  assert.equal(host.logger.records.filter((r) => JSON.stringify(r).includes("留底失败")).length, 0);

  // 释放并拒绝延后写
  rejectPersist(new Error(`deferred reject ${KEY_A}\n${DIRTY_PROXY_URL}`));
  await flush(5);

  assertSafeLogWarn(t, host.logger.records, { expectedCount: 1 });
  assert.equal(unhandled.length, 0, "延后拒绝不得产生 unhandledRejection");

  await cleanup();
  await host.disposeAll();
});

// ═══════════════════════════════════════════════════════════════════════════════
// §7 SRH-007 服务端写域隔离与 Schema 声明（O-SRH-007-25 / O-SRH-007-29）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-007-25：留底写只触碰本 search-chain 行且只改 searchLog；保留 searchLogEnabled 与未知 sentinel 且不复活 inherited（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const inheritedHistory = [{ ts: 1_699_000_000_000, q: "继承历史", end: "OK", ms: 4, hops: [] }];
  const cfg = {
    entries: [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    useOfficialDeepSeekSearch: false,
    timeoutMs: 12_345,
    proxyEscalation: true,
    globalProxy: PROXY_REF,
    handshakeTimeout: "strict",
    allowUnsandboxedPac: true,
    fetchTakeover: false,
    fetchEntries: [],
    fetchOfficialFallback: true,
    searchLogEnabled: true,
    searchLog: inheritedHistory,
    otherPluginSentinel: { keep: 123, nested: ["ok"] },
  };
  const extraRows = [{ entryId: "web-search-deepseek", config: { apiKeyEnv: "DEEPSEEK_API_KEY", customMarker: "stay" } }];

  const clock = createControlledClock({ now: 1_700_000_000_000 });
  const fetchFn = createScriptedClockFetch(clock, async () =>
    new Response("<rss><channel><item><title>B</title><link>https://synthetic-host.invalid/b</link></item></channel></rss>", {
      status: 200,
      headers: { "content-type": "application/xml" },
    }),
  );

  const { host, cleanup, provider, persistedPayloads } = setupHostAssembly(indexMod, cfg, {
    clock,
    fetchFn,
    extraRows,
  });

  // 1) override 初始空时触发搜索
  await driveClock(clock, provider.search({ query: "隔离写一" }));
  await flush(5);

  assert.equal(host.editor.calls.length, 1);
  assert.equal(host.editor.calls[0].target, host.entry, "写目标必须是本 search-chain Entry，而非 fiber 或其他行");
  assert.notEqual(host.editor.calls[0].target, host.fiber);

  const rows = host.editor.configuration();
  const extraRow = rows.find((r) => r.entry.options.id === "web-search-deepseek");
  assert.deepEqual(extraRow.override, {}, "其他宿主行 override 零触碰");
  assert.deepEqual(extraRow.inherited, { apiKeyEnv: "DEEPSEEK_API_KEY", customMarker: "stay" });

  // 确认 override 仅写入 searchLog，未把 normalizeConfig 整个覆盖进去
  const written1 = persistedPayloads[0].payload;
  assert.deepEqual(Object.keys(written1), ["searchLog"], "初始空 override 时只写 searchLog 一键");

  // 2) 模拟用户 override 已有其他键 + 清空后的 searchLog: []（不得复活 inheritedHistory！）
  await host.editor.edit(host.entry, () => ({
    entries: [{ id: "e1", type: "bing", name: "Bing", enabled: true }],
    searchLogEnabled: true,
    otherPluginSentinel: { keep: 123, nested: ["ok"] },
    searchLog: [],
  }));
  const beforeSecond = structuredClone(host.editor.configuration().find((r) => r.entry === host.entry).override);
  clock.advance(50);
  await driveClock(clock, provider.search({ query: "清空后再搜" }));
  await flush(5);

  const afterSecond = host.editor.configuration().find((r) => r.entry === host.entry).override;
  for (const k of Object.keys(beforeSecond)) {
    if (k === "searchLog") continue;
    assert.equal(JSON.stringify(afterSecond[k]), JSON.stringify(beforeSecond[k]), `既有键 ${k} 必须逐字节保留（包括 searchLogEnabled 与 sentinel）`);
  }
  assert.equal(afterSecond.searchLog.length, 1, "raw.searchLog=[] 时不得复活 inheritedHistory");
  assert.equal(afterSecond.searchLog[0].q, "清空后再搜");

  await cleanup();
  await host.disposeAll();
});

test("O-SRH-007-29：Config schema volatile 声明 + normalizeConfig 剥离两键 + secret 闭集保留 hops[].key（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  const configMod = await loadConfigMod(t);

  // 1) Schema 节点存在且 meta.volatile === true
  assert.ok(indexMod.Config?.dict?.searchLog, "Config.dict.searchLog 必须存在");
  assert.equal(indexMod.Config.dict.searchLog.meta?.volatile, true, "searchLog 必须声明 .volatile()");
  assert.ok(indexMod.Config?.dict?.searchLogEnabled, "Config.dict.searchLogEnabled 必须存在");
  assert.equal(indexMod.Config.dict.searchLogEnabled.meta?.volatile, true, "searchLogEnabled 必须声明 .volatile()");

  // 2) Config["~standard"].validate：缺省不实体化，在场保留，null 拒绝
  const omittedRes = indexMod.Config["~standard"].validate({});
  assert.ok(!omittedRes.issues);
  assert.ok(!("searchLog" in omittedRes.value), "缺省时不得注入 searchLog");
  assert.ok(!("searchLogEnabled" in omittedRes.value), "缺省时不得注入 searchLogEnabled");

  const nullLogRes = indexMod.Config["~standard"].validate({ searchLog: null });
  assert.ok(nullLogRes.issues?.length > 0, "searchLog: null 必须被写闸拒绝");
  const nullEnabledRes = indexMod.Config["~standard"].validate({ searchLogEnabled: null });
  assert.ok(nullEnabledRes.issues?.length > 0, "searchLogEnabled: null 必须被写闸拒绝");

  const validWithLog = indexMod.Config["~standard"].validate({
    entries: [],
    searchLogEnabled: false,
    searchLog: [{ ts: 1, q: "q", end: "OK", ms: 1, hops: [] }],
  });
  assert.ok(!validWithLog.issues, `合法含留底配置必须过 schema: ${JSON.stringify(validWithLog.issues)}`);

  // 3) normalizeConfig 不输出 searchLog / searchLogEnabled（DD-3），raw 原样不动
  const raw = {
    entries: [],
    searchLogEnabled: true,
    searchLog: [{ ts: 1, q: "q", end: "OK", ms: 1, hops: [{ entryId: "e1", name: "池", type: "openai", code: "OK", out: 2, ms: 5, path: "直连", key: { index: 2, size: 3 } }] }],
    unknownSentinel: "keep",
  };
  const rawCopy = structuredClone(raw);
  const normalized = configMod.normalizeConfig(raw);
  assert.deepEqual(raw, rawCopy, "normalizeConfig 不得修改 raw");
  assert.ok(!Object.hasOwn(normalized, "searchLog"), "normalizeConfig 不透传 searchLog");
  assert.ok(!Object.hasOwn(normalized, "searchLogEnabled"), "normalizeConfig 不透传 searchLogEnabled");

  // 4) stripSecretClosure 与 secretClosurePaths 保留 searchLog[].hops[].key，同时仍清其他位置 secret
  const docWithSecrets = {
    entries: [{ id: "e1", type: "openai", name: "OAI", enabled: true, apiKey: KEY_A }],
    searchLog: [
      {
        ts: 100,
        q: "池测试",
        end: "OK",
        ms: 10,
        hops: [
          {
            entryId: "e1",
            name: "OAI",
            type: "openai",
            code: "OK",
            out: 2,
            ms: 10,
            path: "直连",
            key: { index: 2, size: 3 },
          },
        ],
      },
    ],
  };
  const paths = secretClosurePaths(docWithSecrets).map((p) => p.join("."));
  assert.ok(paths.includes("entries.0.apiKey"), "仍须捕获 entries[].apiKey");
  assert.ok(!paths.some((p) => p.startsWith("searchLog.")), "不得将 searchLog[].hops[].key 判定为 secret 路径");

  const stripped = stripSecretClosure(docWithSecrets);
  assert.equal(stripped.entries[0].apiKey, undefined, "entries[].apiKey 必须被剥离");
  assert.deepEqual(stripped.searchLog[0].hops[0].key, { index: 2, size: 3 }, "hops[].key 必须完整保留");
});

test("O-SRH-007-29 [SKIP]：真实宿主 volatile 原地更新不重挂与 patch/revision 广播（#176 不可达格，Refs #218）", (t) => {
  t.skip("fake-host 不模拟 dsh-settings _commitVolatile 与 patch revision 广播，需独立测试 profile 实机补证");
});

// ═══════════════════════════════════════════════════════════════════════════════
// §8 Round 3 补充验收：P0-b warn 枚举白名单 + getter 防御 + entryId 载荷矩阵（Refs #218）
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-006-warn-whitelist：仅枚举白名单 WARN_SAFE_CODES 可入 warn.code，全大写秘密拒入（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  // (a) 注入全大写伪 code（旧正则会误放行）与前缀型秘密 code → code 不得入 warn 载荷
  for (const injectedCode of ["SYNTHETIC218SECRET", "sk-synthetic-218-secret"]) {
    // a-1: 直接经 warnSearchLogFailure
    const directCapture = createLogCapture();
    const err = new Error(`boom ${KEY_A}`);
    err.code = injectedCode;
    warnSearchLogFailure(directCapture.log, "persist", err);
    const directWarns = directCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(directWarns.length, 1, `direct warn 数量=1 (${injectedCode})`);
    const directPayload = directWarns[0].rest[0];
    assert.equal(directPayload.phase, "persist");
    assert.equal(Object.hasOwn(directPayload, "code"), false, `注入 code=${injectedCode} 不得入 warn 载荷`);
    assert.ok(!directCapture.text().includes(injectedCode), `日志文本不得含 ${injectedCode}`);

    // a-2: 经真实 createSearchChain onSearchLog 拒绝路径
    const { chain, clock, logCapture } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "tavily", "Tavily")],
      credentialRefs: { [refOf("e1")]: KEY_A },
      extraConfig: { proxyEscalation: false },
      steps: { e1: [stepSuccess({ sources: [C.makeSource(1)], consumeMs: 5 })] },
      onSearchLog: () => Promise.reject(Object.assign(new Error("persist fail"), { code: injectedCode })),
    });
    const chainRes = await driveClock(clock, chain.search({ query: "whitelist-chain" }));
    assert.equal(chainRes.ok, true);
    await flush(5);
    const chainWarns = logCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(chainWarns.length, 1);
    assert.equal(Object.hasOwn(chainWarns[0].rest[0], "code"), false);
    assert.ok(!logCapture.text().includes(injectedCode));

    // a-3: 经真实 setupHostAssembly editor.edit 拒绝路径
    const hostClock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
      { useOfficialDeepSeekSearch: false, proxyEscalation: false },
    );
    const fetchFn = createScriptedClockFetch(hostClock, async (_rec, { delay, jsonRes }) => {
      await delay(5);
      return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
    });
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, {
      refs: { [REF_A]: KEY_A },
      clock: hostClock,
      fetchFn,
    });
    host.editor.edit = () => Promise.reject(Object.assign(new Error("edit reject"), { code: injectedCode }));
    const hostRes = await driveClock(hostClock, provider.search({ query: "whitelist-host" }));
    assert.equal(hostRes.ok, true);
    await flush(5);
    assertSafeLogWarn(t, host.logger.records, { expectedCount: 1 });
    const warnRec = host.logger.records.find(
      (r) => r.level === "warn" && r.args.some((a) => typeof a === "string" && a.includes("留底失败")),
    );
    const hostPayload = warnRec.args.find((a) => a && typeof a === "object");
    assert.equal(hostPayload.phase, "persist");
    assert.equal(Object.hasOwn(hostPayload, "code"), false);
    assert.ok(!host.logger.text().includes(injectedCode));
    await cleanup();
    await host.disposeAll();
  }

  // (b) 合法枚举全族抽样 + 冲突/settings 码 → 原样保留 code
  const legalCodes = [
    constantsMod.ENTRY_CODES.NETWORK,
    constantsMod.FETCH_ENTRY_CODES.BLOCKED_URL,
    constantsMod.SKIPPED_NO_KEY,
    constantsMod.SKIPPED_MIN_BUDGET,
    constantsMod.CHAIN_CODES.UPSTREAM_FAILURES,
    constantsMod.CONFIG_CODES.SAVE_FAILED,
    constantsMod.FETCH_CODES.CONFIG,
    constantsMod.WEB_CODES.PROVIDER_ERROR,
    constantsMod.TRANSPORT_CODES.RELEASED,
    "PAC_FETCH_FAILED",
    "SETTINGS_CONFLICT",
    "CONFIG_CONFLICT",
    "settings/conflict",
    "settings/invalid",
  ];
  for (const code of legalCodes) {
    const cap = createLogCapture();
    warnSearchLogFailure(cap.log, "persist", { code });
    const warns = cap.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(warns.length, 1, `合法码 ${code} 应产生 1 条 warn`);
    assert.deepEqual(warns[0].rest[0], { phase: "persist", code }, `合法码 ${code} 必须原样保留在 warn 载荷`);
  }
});

test("O-SRH-006-warn-whitelist-source：constantsMod.WARN_SAFE_CODES 为冻结 Set 且覆盖全常量族与冲突码（Refs #218）", () => {
  assert.ok(constantsMod.WARN_SAFE_CODES instanceof Set, "constants.WARN_SAFE_CODES 必须导出且为 Set");
  assert.equal(Object.isFrozen(constantsMod.WARN_SAFE_CODES), true, "WARN_SAFE_CODES 必须被 Object.freeze 冻结");

  const expectedCodes = new Set([
    "PAC_FETCH_FAILED",
    "PAC_EVAL_FAILED",
    "PAC_ROUTE_FAILED",
    "PAC_ISOLATION_REQUIRED",
    "SETTINGS_CONFLICT",
    "CONFIG_CONFLICT",
    "settings/conflict",
    "settings/invalid",
  ]);

  for (const [exportName, exportVal] of Object.entries(constantsMod)) {
    if (exportName === "WARN_SAFE_CODES") continue;
    if (exportName.endsWith("_CODES") && exportVal && typeof exportVal === "object") {
      for (const v of Object.values(exportVal)) {
        if (typeof v === "string") expectedCodes.add(v);
      }
    } else if (exportName.startsWith("SKIPPED_") && typeof exportVal === "string") {
      expectedCodes.add(exportVal);
    }
  }

  for (const v of Object.values(catalogMod.CONFIG_CODES)) expectedCodes.add(v);
  expectedCodes.add(catalogMod.CONFLICT_CODE);

  for (const code of expectedCodes) {
    assert.ok(constantsMod.WARN_SAFE_CODES.has(code), `WARN_SAFE_CODES 必须包含 ${code}`);
  }
});

test("O-SRH-006-throwing-code-getter：err.code getter 抛错在 sanitize / persist / read 三相全吞且不产生未捕获拒绝（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  const searchMod = await loadSearchMod(t);
  hermeticEnvKeys(t);

  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.off("unhandledRejection", onUnhandled));

  function makeThrowingCodeErr(msg) {
    const err = new Error(msg);
    Object.defineProperty(err, "code", {
      get() {
        throw new Error("getter-boom");
      },
      enumerable: true,
      configurable: true,
    });
    return err;
  }

  // (a) sanitize 相：sanitizeText 抛出带炸弹 code getter 的 Error
  {
    const { chain, clock, logs, logCapture } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "tavily", "Tavily")],
      credentialRefs: { [refOf("e1")]: KEY_A },
      extraConfig: { proxyEscalation: false },
      steps: { e1: [stepSuccess({ sources: [C.makeSource(1)], consumeMs: 5 })] },
      sanitizeText: () => {
        throw makeThrowingCodeErr("sanitize");
      },
    });
    const res = await driveClock(clock, chain.search({ query: "ok" }));
    assert.equal(res.ok, true, "sanitize 相 getter 抛错不得阻断搜索");
    await flush(5);
    assert.equal(logs.length, 0);
    const warns = logCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(warns.length, 1, "sanitize 相恰 1 条 warn");
    assert.deepEqual(warns[0].rest[0], { phase: "sanitize" });
    assert.equal(Object.hasOwn(warns[0].rest[0], "code"), false);
  }

  // (b) persist 相：同步 throw、Promise.reject 及 setupHostAssembly editor.edit 同步/异步抛错
  for (const mode of ["sync", "async"]) {
    const { chain, clock, logCapture } = setupChainWithLog(searchMod, {
      entries: [keyedEntry("e1", "tavily", "Tavily")],
      credentialRefs: { [refOf("e1")]: KEY_A },
      extraConfig: { proxyEscalation: false },
      steps: { e1: [stepSuccess({ sources: [C.makeSource(1)], consumeMs: 5 })] },
      onSearchLog: () => {
        const err = makeThrowingCodeErr(`persist-${mode}`);
        if (mode === "sync") throw err;
        return Promise.reject(err);
      },
    });
    const res = await driveClock(clock, chain.search({ query: "ok" }));
    assert.equal(res.ok, true, `persist (${mode}) getter 抛错不得阻断搜索`);
    await flush(5);
    const warns = logCapture.entries.filter((e) => e.level === "warn" && String(e.message).includes("留底失败"));
    assert.equal(warns.length, 1, `persist (${mode}) 恰 1 条 warn`);
    assert.deepEqual(warns[0].rest[0], { phase: "persist" });
    assert.equal(Object.hasOwn(warns[0].rest[0], "code"), false);
  }

  for (const mode of ["sync", "async"]) {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
      { useOfficialDeepSeekSearch: false, proxyEscalation: false },
    );
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
      await delay(5);
      return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
    });
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, {
      refs: { [REF_A]: KEY_A },
      clock,
      fetchFn,
    });
    host.editor.edit = () => {
      const err = makeThrowingCodeErr(`edit-persist-${mode}`);
      if (mode === "sync") throw err;
      return Promise.reject(err);
    };
    const res = await driveClock(clock, provider.search({ query: "ok" }));
    assert.equal(res.ok, true, `host editor.edit (${mode}) getter 抛错不得阻断搜索`);
    await flush(5);
    assertSafeLogWarn(t, host.logger.records, { expectedCount: 1 });
    const warnRec = host.logger.records.find(
      (r) => r.level === "warn" && r.args.some((a) => typeof a === "string" && a.includes("留底失败")),
    );
    const payload = warnRec.args.find((a) => a && typeof a === "object");
    assert.deepEqual(payload, { phase: "persist" });
    assert.equal(Object.hasOwn(payload, "code"), false);
    await cleanup();
    await host.disposeAll();
  }

  // (c) read 相：首次 configuration() 供搜索读取正常，留底 append 取数时抛带炸弹 code getter 的 Error
  {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: "e1", type: "tavily", name: "Tavily", enabled: true, credentialRef: REF_A }],
      { useOfficialDeepSeekSearch: false, proxyEscalation: false },
    );
    const fetchFn = createScriptedClockFetch(clock, async (_rec, { delay, jsonRes }) => {
      await delay(5);
      return jsonRes(200, { results: [{ url: "https://synthetic-host.invalid/ok", title: "T", content: "c" }] });
    });
    const { host, cleanup, provider } = setupHostAssembly(indexMod, cfg, {
      refs: { [REF_A]: KEY_A },
      clock,
      fetchFn,
    });
    let configReads = 0;
    const origConfig = host.editor.configuration.bind(host.editor);
    host.editor.configuration = () => {
      configReads += 1;
      // liveOwnConfig 会把 configuration() 自身抛出的异常包装为 ConfigError(CONFIG_ROW_UNAVAILABLE)；
      // 返回带抛错 entry getter 的行，使异常在 rows.find(...) 处抛出并直达 warnSearchLogFailure("read", err)。
      if (configReads >= 2) {
        return [{ get entry() { throw makeThrowingCodeErr("read"); } }];
      }
      return origConfig();
    };
    const res = await driveClock(clock, provider.search({ query: "ok" }));
    assert.equal(res.ok, true, "read 相 getter 抛错不得阻断搜索");
    await flush(5);
    assertSafeLogWarn(t, host.logger.records, { expectedCount: 1 });
    const warnRec = host.logger.records.find(
      (r) => r.level === "warn" && r.args.some((a) => typeof a === "string" && a.includes("留底失败")),
    );
    const payload = warnRec.args.find((a) => a && typeof a === "object");
    assert.deepEqual(payload, { phase: "read" });
    assert.equal(Object.hasOwn(payload, "code"), false);
    await cleanup();
    await host.disposeAll();
  }

  assert.equal(unhandled.length, 0, "全三相信令 getter 抛错不得产生任何 unhandledRejection");
});

test("O-SRH-002-entryId-matrix-payload：三形态 entryId 经真实写入捕获载荷均过闸，公共 attempts 保留原值（Refs #218）", async (t) => {
  const indexMod = await loadIndexMod(t);
  hermeticEnvKeys(t);

  const cases = [
    {
      label: "纯标识 e1",
      rawEntryId: "e1",
      expectedPostGate: "e1",
      forbidden: [KEY_A],
    },
    {
      label: "完整认证 URL",
      rawEntryId: "https://srh-m-user:srh-m-pass@synthetic-entry.invalid:8443/secret/path?apiKey=sk-synthetic-m1#frag",
      expectedPostGate: "https://synthetic-entry.invalid:8443",
      forbidden: ["srh-m-user", "srh-m-pass", "sk-synthetic-m1", "secret/path", "frag", KEY_A],
    },
    {
      label: "非认证带查询 URL",
      rawEntryId: "https://synthetic-entry.invalid/v1/search?apiKey=sk-synthetic-m2&q=test",
      expectedPostGate: "https://synthetic-entry.invalid/v1/search",
      forbidden: ["sk-synthetic-m2", "q=test", KEY_A],
    },
  ];

  for (const item of cases) {
    const clock = createControlledClock({ now: 1_700_000_000_000 });
    const cfg = C.makeSavedConfig(
      [{ id: item.rawEntryId, type: "tavily", name: `条目-${item.label}`, enabled: true, credentialRef: REF_A, proxyPin: "directOnly" }],
      { useOfficialDeepSeekSearch: false, proxyEscalation: false },
    );
    const fetchFn = createScriptedClockFetch(clock, async () => {
      const err = new Error("connect ECONNREFUSED");
      err.code = "ECONNREFUSED";
      err.syscall = "connect";
      throw err;
    });

    const { host, cleanup, provider, persistedPayloads } = setupHostAssembly(indexMod, cfg, {
      refs: { [REF_A]: KEY_A },
      clock,
      fetchFn,
    });

    const outcome = await driveClock(clock, provider.search({ query: `entryId-matrix-${item.label}` }));
    assert.equal(outcome.ok, false, `${item.label} 应失败以产生 attempts`);
    await flush(5);

    assert.equal(persistedPayloads.length, 1, `${item.label} 恰 1 次 editor.edit 写入`);
    const payload = persistedPayloads[0].payload;
    assertClosedRecordShape(payload.searchLog[0]);
    assert.equal(
      payload.searchLog[0].hops[0].entryId,
      item.expectedPostGate,
      `${item.label} 落盘写入载荷 hops[0].entryId 必须为闸后值`,
    );
    assertNoSecrets(t, payload, item.forbidden, `${item.label} 持久写载荷无秘密`);
    assertNoCredentialUserinfo(t, payload, `${item.label} 持久写载荷无 userinfo`);
    assert.equal(outcome.error.details.attempts[0].entryId, item.rawEntryId, `${item.label} 公共 attempts[0].entryId 必须保留原始值`);

    await cleanup();
    await host.disposeAll();
  }
});
