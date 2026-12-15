// Refs #218 — 搜索记录聚合与 19 码分桶矩阵测试（SRH-004）
import test from "node:test";
import assert from "node:assert/strict";
import {
  ENTRY_CODES,
  SKIPPED_NO_KEY,
  CHAIN_CODES,
  CONFIG_CODES,
  makeSavedConfig,
} from "./helpers/contract.js";
import { FETCH_ENTRY_CODES, SKIPPED_MIN_BUDGET, TRANSPORT_CODES } from "../src/constants.js";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createScriptedBackend, stepFail, stepSuccess } from "./helpers/fake-backend.js";
import { createLogCapture } from "./helpers/redact.js";
import { makeIssuingBackend, scriptAttempts } from "./helpers/pool-oracle-kit.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import {
  ROLE,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  one,
  byRole,
  allNodes,
  textOf,
  collectStrings,
  hoverHelpTip,
  openSearchLogList,
} from "./helpers/settings-panel-v02.js";

const KEY_A = "sk-TEST-218-A";
const KEY_B = "sk-TEST-218-B";
const KEY_C = "sk-TEST-218-C";
const REF_A = "SRH218_KEY_A";
const REF_B = "SRH218_KEY_B";
const REF_C = "SRH218_KEY_C";
const PROXY_REF = "SRH218_PROXY_REF";
const PROXY_URL = "http://srh-user:srh-pass@proxy218.invalid:8080/secret-path?token=srh-token#srh-frag";

const ALL_BUCKETS = Object.freeze([
  "超时",
  "网络失败",
  "凭据或权限失败",
  "额度不足",
  "被限流",
  "通道限制",
  "响应异常",
  "代理失败",
  "内容策略拒绝",
  "配置异常",
  "跳过（无凭据/预算下限）",
  // #302 计数随动（Refs #302/#218）：SRH-004 #302 修订注新增行「已取消」入列（非失败桶，紧随「跳过」）
  "已取消",
]);

const CODE_TO_BUCKET_19 = Object.freeze([
  { id: "O-SRH-004-1", code: ENTRY_CODES.TIMEOUT, bucket: "超时" },
  { id: "O-SRH-004-2", code: ENTRY_CODES.NETWORK, bucket: "网络失败" },
  { id: "O-SRH-004-3", code: ENTRY_CODES.CREDENTIALS, bucket: "凭据或权限失败" },
  { id: "O-SRH-004-4", code: ENTRY_CODES.QUOTA, bucket: "额度不足" },
  { id: "O-SRH-004-5", code: ENTRY_CODES.RATE_LIMITED, bucket: "被限流" },
  { id: "O-SRH-004-6", code: ENTRY_CODES.CHANNEL_LIMIT, bucket: "通道限制" },
  { id: "O-SRH-004-7", code: ENTRY_CODES.BAD_RESPONSE, bucket: "响应异常" },
  { id: "O-SRH-004-8", code: ENTRY_CODES.PROXY, bucket: "代理失败" },
  { id: "O-SRH-004-9", code: ENTRY_CODES.CONTENT_POLICY, bucket: "内容策略拒绝" },
  { id: "O-SRH-004-10", code: SKIPPED_NO_KEY, bucket: "跳过（无凭据/预算下限）" },
  { id: "O-SRH-004-11", code: SKIPPED_MIN_BUDGET, bucket: "跳过（无凭据/预算下限）" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.INVALID, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.CREDENTIALS_UNREADABLE, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.SAVE_FAILED, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.PAC_FETCH_FAILED, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.PAC_EVAL_FAILED, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.PAC_ROUTE_FAILED, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.PAC_ISOLATION_REQUIRED, bucket: "配置异常" },
  { id: "O-SRH-004-18", code: CONFIG_CODES.ROW_UNAVAILABLE, bucket: "配置异常" },
]);

let tagCounter = 0;

function deepFreeze(obj) {
  if (obj === null || typeof obj !== "object") return obj;
  Object.freeze(obj);
  for (const val of Object.values(obj)) deepFreeze(val);
  return obj;
}

async function getContract() {
  return withEnv(makeSettingsState(), async () => {
    const view = await loadSection(`agg-contract-${++tagCounter}`);
    return view.rec.Component.contract;
  });
}

async function openPanelWithLog(searchLog, extraUser = {}) {
  const state = makeSettingsState({
    user: {
      entries: [
        { id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" },
        { id: "bing-c", type: "bing", name: "Bing 公开", enabled: true },
      ],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      searchLog,
      ...extraUser,
    },
  });
  return { state, ...await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection(`agg-panel-${++tagCounter}`);
    const tree0 = await settle(view);
    // ⑧b（Refs #231 第七轮）：搜索记录视图化——中心 helper 统一先开视图（设置视图整体 DOM 替换），
    // 本文件凡经此 helper 的格自动获得视图态稳态树（开层零 describe 由契约承接）。
    const tree = await openSearchLogList(view, tree0);
    return { view, tree, fetchStub };
  }) };
}

function makeSingleHopRecord(code, { entryId = "e-1", name = "测试条目", type = "tavily", ts = 1_700_000_000_000 } = {}) {
  const isOk = code === "OK";
  return {
    ts,
    q: `查询_${code}`,
    end: isOk ? "OK" : CHAIN_CODES.UPSTREAM_FAILURES,
    ms: 12,
    hops: [
      {
        entryId,
        name,
        type,
        code,
        ...(isOk ? {} : { reason: `合成原因_${code}` }),
        out: code === SKIPPED_NO_KEY || code === SKIPPED_MIN_BUDGET ? 0 : 1,
        ms: 12,
        path: "直连",
      },
    ],
  };
}

function emptyBucketMap() {
  return Object.fromEntries(ALL_BUCKETS.map((b) => [b, 0]));
}

async function loadSearchMod(t) {
  const res = await tryImportSrc("search.js");
  failIfUnimplemented(t, res, "SRH-218 src/search.js", "SRH-004");
  return res.module;
}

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
    throw new Error(`受控时钟未收敛: pending=${JSON.stringify(clock.pending())}`);
  }
  return outcome;
}

// ═══════════════════════════════════════════════════════════════════════════════
// 19 码闭集守卫 + O-SRH-004-1 .. O-SRH-004-11
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-004 闭集守卫：19 码全集与 constants.js 逐项对齐且无重复（Refs #218）", () => {
  const expectedUniverse = [
    ...Object.values(ENTRY_CODES),
    SKIPPED_NO_KEY,
    SKIPPED_MIN_BUDGET,
    ...Object.values(CONFIG_CODES),
  ];
  const testedCodes = CODE_TO_BUCKET_19.map((item) => item.code);

  assert.equal(expectedUniverse.length, 19, "ENTRY_CODES(9) + SKIPPED(2) + CONFIG_CODES(8) 必须恰为 19 码");
  assert.equal(new Set(expectedUniverse).size, 19, "常量宇宙不得有重复码");
  assert.equal(testedCodes.length, 19, "矩阵测试覆盖码数必须恰为 19");
  assert.equal(new Set(testedCodes).size, 19, "矩阵测试覆盖码不得重复");
  assert.deepEqual([...testedCodes].sort(), [...expectedUniverse].sort(), "测试矩阵必须 100% 覆盖 constants.js 全码宇宙");
  // #302 计数随动：十一桶→十二桶（「已取消」入列；断言逻辑零改动，仅数值随动，Refs #302/#218）
  assert.equal(ALL_BUCKETS.length, 12, "规范展示桶共 12 个");
});

for (const { id, code, bucket } of CODE_TO_BUCKET_19.slice(0, 11)) {
  test(`${id}：单跳 code=${code} 精确映射桶「${bucket}」（Refs #218）`, async () => {
    const contract = await getContract();
    assert.equal(typeof contract.searchLogBucketOf, "function", "contract.searchLogBucketOf 必须导出");
    assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

    assert.equal(contract.searchLogBucketOf(code), bucket, `${code} 必须映射为 ${bucket}`);

    const rec = deepFreeze(makeSingleHopRecord(code, { entryId: `e-${code}`, name: `条目-${code}` }));
    const input = deepFreeze([rec]);
    const snapshot = structuredClone(input);

    const agg = contract.aggregateSearchLog(input);
    assert.deepEqual(input, snapshot, "冻结输入不得被修改");
    assert.equal(agg.length, 1);
    const expectedBuckets = emptyBucketMap();
    expectedBuckets[bucket] = 1;
    assert.deepEqual(agg[0].buckets, expectedBuckets, `${code} 仅目标桶计数为 1，其余 10 桶均为 0`);
    assert.equal(agg[0].attempts, 1);

    if (code === ENTRY_CODES.PROXY) {
      assert.notEqual(bucket, "网络失败", "ENTRY_PROXY 必须独立分桶「代理失败」，不得混入「网络失败」");
    }

    // 面板渲染核对：在场展示对应桶与计数
    await withEnv(
      makeSettingsState({
        user: {
          entries: [],
          useOfficialDeepSeekSearch: true,
          timeoutMs: 25000,
          searchLog: [makeSingleHopRecord(code, { entryId: `e-${code}`, name: `条目-${code}` })],
        },
      }),
      async () => {
        const view = await loadSection(`bucket-${code}`);
        const tree0 = await settle(view);
        const tree = await openSearchLogList(view, tree0); // ⑧b：先开搜索记录视图（Refs #231）
        const aggNodes = byRole(tree, ROLE.searchLogAggregate);
        assert.equal(aggNodes.length, 1, "单条目历史应渲染 1 张聚合卡");
        const aggText = textOf(aggNodes[0]);
        assert.ok(aggText.includes(bucket), `聚合卡必须展示桶名「${bucket}」，实得: ${aggText}`);
      },
    );
  });
}

test("O-SRH-004-1..11 & 18 汇总：19 码全投同一条目后 Σ桶计数=19（Refs #218）", async () => {
  const contract = await getContract();
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");
  const records = deepFreeze(
    CODE_TO_BUCKET_19.map(({ code }, idx) =>
      makeSingleHopRecord(code, { entryId: "shared-entry", name: "汇总条目", ts: 1_700_000_000_000 + idx }),
    ),
  );
  const agg = contract.aggregateSearchLog(records);
  assert.equal(agg.length, 1);
  const sum = Object.values(agg[0].buckets).reduce((a, b) => a + b, 0);
  assert.equal(sum, 19, "19 个单跳码全部入桶，Σ桶计数必须为 19");
});

// ═══════════════════════════════════════════════════════════════════════════════
// O-SRH-004-12 .. O-SRH-004-18
// ═══════════════════════════════════════════════════════════════════════════════

test("O-SRH-004-12：CHAIN_CODES 五实值与 OK/OK_EMPTY/CANCELLED 仅作流水终态徽标，不入失败桶（Refs #218）", async () => {
  const contract = await getContract();
  assert.equal(typeof contract.searchLogBucketOf, "function", "contract.searchLogBucketOf 必须导出");
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const endCodes = [...Object.values(CHAIN_CODES), "OK", "OK_EMPTY", "CANCELLED"];
  assert.equal(Object.values(CHAIN_CODES).length, 5, "CHAIN_CODES 必有 5 个常量值");
  assert.ok(Object.values(CHAIN_CODES).includes(CHAIN_CODES.ALL_KEYS_MISSING), "使用 CHAIN_CODES.ALL_KEYS_MISSING 常量引用");

  for (const code of endCodes) {
    assert.equal(contract.searchLogBucketOf(code), null, `终态码 ${code} 不得映射到任何失败桶`);
  }

  const records = deepFreeze(
    endCodes.map((end, i) => ({
      ts: 1_700_000_000_000 + i * 100,
      q: `终态_${end}`,
      end,
      ms: 5 + i,
      hops: [],
    })),
  );

  const agg = contract.aggregateSearchLog(records);
  assert.deepEqual(agg, [], "hops 为空的纯终态记录不得产出聚合失败桶增量");

  await withEnv(
    makeSettingsState({
      user: {
        entries: [],
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
        searchLog: structuredClone(records),
      },
    }),
    async () => {
      const view = await loadSection("end-badges");
      const tree0 = await settle(view);
      const tree = await openSearchLogList(view, tree0); // ⑧b：先开搜索记录视图（Refs #231）
      const rows = byRole(tree, ROLE.searchLogRow);
      assert.equal(rows.length, endCodes.length, "8 条纯终态记录均应渲染流水行");
      assert.equal(byRole(tree, ROLE.searchLogAggregate).length, 0, "无 hop 时不产生聚合失败卡");
      const badgeTexts = rows.map((r) => textOf(r));
      // 终态徽标应在行中各自语义可辨（不把全部失败归成同一个模糊徽标）
      const okBadge = badgeTexts[endCodes.indexOf("OK")];
      const emptyBadge = badgeTexts[endCodes.indexOf("OK_EMPTY")];
      const cancelBadge = badgeTexts[endCodes.indexOf("CANCELLED")];
      const chainBadges = Object.values(CHAIN_CODES).map((c) => badgeTexts[endCodes.indexOf(c)]);
      assert.notEqual(okBadge, emptyBadge);
      assert.notEqual(okBadge, cancelBadge);
      assert.notEqual(emptyBadge, cancelBadge);
      assert.equal(new Set(chainBadges).size, 5, "5 个 CHAIN_CODES 终态徽标语义应彼此可区分");
    },
  );
});

test("O-SRH-004-13：OK / OK_EMPTY（code='OK' 无 reason）及非池改道成功 out=2（Refs #218）", async () => {
  const contract = await getContract();
  assert.equal(typeof contract.searchLogBucketOf, "function", "contract.searchLogBucketOf 必须导出");
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  assert.equal(contract.searchLogBucketOf("OK"), null, "成功码 OK 不入失败桶");

  const records = deepFreeze([
    {
      ts: 1_700_000_000_200,
      q: "非池改道成功",
      end: "OK",
      ms: 25,
      hops: [{ entryId: "e-esc", name: "改道条目", type: "tavily", code: "OK", out: 2, ms: 25, path: "经全局代理" }],
    },
    {
      ts: 1_700_000_000_100,
      q: "明确空结果",
      end: "OK_EMPTY",
      ms: 10,
      hops: [{ entryId: "e-empty", name: "空结果条目", type: "bing", code: "OK", out: 1, ms: 10, path: "直连" }],
    },
  ]);

  const agg = contract.aggregateSearchLog(records);
  assert.equal(agg.length, 2);

  const escGroup = agg.find((g) => g.entryId === "e-esc");
  assert.deepEqual(escGroup.buckets, emptyBucketMap(), "成功跳失败桶全 0，不得新增改道失败桶");
  assert.equal(escGroup.attempts, 1);
  assert.equal(escGroup.outbound, 2);
  assert.deepEqual(escGroup.paths, { "直连": 0, "自有代理": 0, "经全局代理": 1 });
  assert.deepEqual(escGroup.keyDist, {});

  const emptyGroup = agg.find((g) => g.entryId === "e-empty");
  assert.deepEqual(emptyGroup.buckets, emptyBucketMap());
  assert.equal(emptyGroup.attempts, 1);
  assert.equal(emptyGroup.outbound, 1);
  assert.deepEqual(emptyGroup.paths, { "直连": 1, "自有代理": 0, "经全局代理": 0 });
});

test("O-SRH-004-14：六型 out 矩阵真实链驱动 + 同 entryId 手算聚合对账（attempts=6, outbound=11）（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const contract = await getContract();
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const captured = {};

  // 格 1a：SKIPPED_NO_KEY → 1 hop, out=0
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_001_000 });
    const credentials = createFakeCredentials({ refs: {} });
    const fetchFn = createFakeFetch({ default: "never", clock });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([["tavily", createScriptedBackend("tavily", {})]]);
    const cfg = makeSavedConfig([{ id: "e-skip-key", type: "tavily", name: "缺键条目", enabled: true, credentialRef: REF_A }], {
      useOfficialDeepSeekSearch: false,
      timeoutMs: 25000,
    });
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q1" }));
    assert.equal(res.ok, false);
    assert.equal(logs[0].hops[0].code, SKIPPED_NO_KEY);
    assert.equal(logs[0].hops[0].out, 0);
    assert.equal(typeof logs[0].hops[0].reason, "string");
    captured.skipNoKey = logs[0];
  }

  // #233 翻正：原 SKIPPED_MIN_BUDGET（由总预算自动抬升取代）改由池缺键 SKIPPED_NO_KEY 验证 1 hop, out=0
  // 格 1b：SKIPPED_NO_KEY（池全缺键）→ 1 hop, out=0
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_002_000 });
    const credentials = createFakeCredentials({ refs: {} });
    const fetchFn = createFakeFetch({ default: "never", clock });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([["tavily", createScriptedBackend("tavily", {})]]);
    const cfg = makeSavedConfig(
      [{ id: "e-skip-pool", type: "tavily", name: "池缺键条目", enabled: true, credentialRefs: [REF_A, REF_B] }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000 },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q1b" }));
    assert.equal(res.ok, false);
    assert.equal(logs[0].hops[0].code, SKIPPED_NO_KEY);
    assert.equal(logs[0].hops[0].out, 0);
    assert.equal(typeof logs[0].hops[0].reason, "string");
    captured.skipNoKeyPool = logs[0];
  }

  // 格 2：非池单发失败（实际调用 ctx.fetch）→ 1 hop, out=1
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_003_000 });
    const credentials = createFakeCredentials({ refs: { [REF_A]: KEY_A } });
    const fetchFn = createFakeFetch({ default: "never", clock });
    fetchFn.when("attempt=1").fails({ error: new TypeError("synthetic fetch failed"), delayMs: 5 });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([["tavily", makeIssuingBackend("tavily")]]);
    const cfg = makeSavedConfig(
      [{ id: "e-single-fail", type: "tavily", name: "单发失败条目", enabled: true, credentialRef: REF_A, proxyPin: "directOnly" }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000 },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q2" }));
    assert.equal(res.ok, false);
    assert.equal(fetchFn.calls.length, 1);
    assert.equal(logs[0].hops[0].code, ENTRY_CODES.NETWORK);
    assert.equal(logs[0].hops[0].out, 1);
    assert.equal(logs[0].hops[0].path, "直连");
    captured.singleFail = logs[0];
  }

  // 格 3：池失败（3 把均发出）→ 1 hop, out=3, key={index:3,size:3}
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_004_000 });
    const credentials = createFakeCredentials({ refs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [REF_C]: KEY_C } });
    const fetchFn = createFakeFetch({ default: "never", clock });
    scriptAttempts(fetchFn, { 1: 401, 2: 429, 3: 401 });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([["openai", makeIssuingBackend("openai")]]);
    const cfg = makeSavedConfig(
      [{ id: "e-pool-fail", type: "openai", name: "池失败条目", enabled: true, credentialRefs: [REF_A, REF_B, REF_C], proxyPin: "directOnly" }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000 },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q3" }));
    assert.equal(res.ok, false);
    assert.equal(logs[0].hops.length, 1);
    assert.equal(logs[0].hops[0].out, 3);
    assert.deepEqual(logs[0].hops[0].key, { index: 3, size: 3 });
    assert.equal(typeof logs[0].hops[0].reason, "string");
    captured.poolFail = logs[0];
  }

  // 格 4：池成功（第 2 把命中）→ 1 hop, out=2, key={index:2,size:3}，无 reason
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_005_000 });
    const credentials = createFakeCredentials({ refs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [REF_C]: KEY_C } });
    const fetchFn = createFakeFetch({ default: "never", clock });
    scriptAttempts(fetchFn, { 1: 401, 2: "ok:1" });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([["openai", makeIssuingBackend("openai")]]);
    const cfg = makeSavedConfig(
      [{ id: "e-pool-ok", type: "openai", name: "池成功条目", enabled: true, credentialRefs: [REF_A, REF_B, REF_C], proxyPin: "directOnly" }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000 },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q4" }));
    assert.equal(res.ok, true);
    assert.equal(logs[0].hops.length, 1);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.equal(logs[0].hops[0].out, 2);
    assert.deepEqual(logs[0].hops[0].key, { index: 2, size: 3 });
    assert.equal(Object.hasOwn(logs[0].hops[0], "reason"), false);
    captured.poolOk = logs[0];
  }

  // 格 5：池 + 改道（第 2 把经全局代理命中）→ 1 hop, out=3, path=经全局代理, key={index:2,size:3}
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_006_000 });
    const credentials = createFakeCredentials({
      refs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [REF_C]: KEY_C, [PROXY_REF]: PROXY_URL },
    });
    const fetchFn = createScriptedClockFetch(clock, async (rec, { delay, jsonRes }) => {
      if (rec.index === 0) {
        await delay(5);
        return jsonRes(401, { error: { message: "bad key 1" } });
      }
      if (rec.index === 1) {
        await delay(5);
        const err = new Error("connect ECONNREFUSED");
        err.code = "ECONNREFUSED";
        err.syscall = "connect";
        throw err;
      }
      if (rec.index === 2) {
        assert.equal(rec.route?.viaGlobal, true, "第 3 次出站应经全局代理改道");
        await delay(5);
        return jsonRes(200, {
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "ok", annotations: [{ type: "url_citation", url: "https://synthetic-host.invalid/p5", title: "P5" }] }] }],
        });
      }
      throw new Error(`意外出站 ${rec.index}`);
    });
    const { createEntryTransport } = await import("../src/transport.js");
    const { openaiBackend } = await import("../src/backends/openai.js");
    const log = createLogCapture().log;
    const transport = {
      open: (entry, routeOpts, gateOpts) =>
        createEntryTransport(entry, {
          fetch: fetchFn,
          clock,
          log,
          routeOverride: routeOpts,
          allowUnsandboxedPac: gateOpts?.allowUnsandboxedPac === true,
          handshakeTimeout: gateOpts?.handshakeTimeout,
        }),
    };
    const backends = new Map([["openai", openaiBackend]]);
    const cfg = makeSavedConfig(
      [{ id: "e-pool-esc", type: "openai", name: "池改道条目", enabled: true, credentialRefs: [REF_A, REF_B, REF_C] }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000, globalProxy: PROXY_REF },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q5" }));
    assert.equal(res.ok, true);
    assert.equal(logs[0].hops.length, 1);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.equal(logs[0].hops[0].out, 3);
    assert.equal(logs[0].hops[0].path, "经全局代理");
    assert.deepEqual(logs[0].hops[0].key, { index: 2, size: 3 });
    assert.equal(Object.hasOwn(logs[0].hops[0], "reason"), false);
    captured.poolEsc = logs[0];
  }

  // 格 6：非池改道成功 → 1 hop, out=2, path=经全局代理
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_007_000 });
    const credentials = createFakeCredentials({ refs: { [REF_A]: KEY_A, [PROXY_REF]: PROXY_URL } });
    const fetchFn = createScriptedClockFetch(clock, async (rec, { delay, jsonRes }) => {
      if (rec.index === 0) {
        await delay(5);
        const err = new Error("connect ECONNREFUSED");
        err.code = "ECONNREFUSED";
        err.syscall = "connect";
        throw err;
      }
      if (rec.index === 1) {
        assert.equal(rec.route?.viaGlobal, true, "第 2 次出站应经全局代理改道");
        await delay(5);
        return jsonRes(200, {
          status: "completed",
          output: [{ type: "message", content: [{ type: "output_text", text: "ok", annotations: [{ type: "url_citation", url: "https://synthetic-host.invalid/p6", title: "P6" }] }] }],
        });
      }
      throw new Error(`意外出站 ${rec.index}`);
    });
    const { createEntryTransport } = await import("../src/transport.js");
    const { openaiBackend } = await import("../src/backends/openai.js");
    const log = createLogCapture().log;
    const transport = {
      open: (entry, routeOpts, gateOpts) =>
        createEntryTransport(entry, {
          fetch: fetchFn,
          clock,
          log,
          routeOverride: routeOpts,
          allowUnsandboxedPac: gateOpts?.allowUnsandboxedPac === true,
          handshakeTimeout: gateOpts?.handshakeTimeout,
        }),
    };
    const backends = new Map([["openai", openaiBackend]]);
    const cfg = makeSavedConfig(
      [{ id: "e-single-esc", type: "openai", name: "非池改道条目", enabled: true, credentialRef: REF_A }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000, globalProxy: PROXY_REF },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const res = await driveClock(clock, chain.search({ query: "q6" }));
    assert.equal(res.ok, true);
    assert.equal(logs[0].hops.length, 1);
    assert.equal(logs[0].hops[0].code, "OK");
    assert.equal(logs[0].hops[0].out, 2);
    assert.equal(logs[0].hops[0].path, "经全局代理");
    assert.equal(Object.hasOwn(logs[0].hops[0], "key"), false);
    captured.singleEsc = logs[0];
  }

  // 真实链六型混合列表直接聚合（独立手算对账）
  const sixRealRecords = [
    captured.skipNoKey,
    captured.singleFail,
    captured.poolFail,
    captured.poolOk,
    captured.poolEsc,
    captured.singleEsc,
  ];
  const aggSeparate = contract.aggregateSearchLog(deepFreeze(sixRealRecords));
  assert.equal(aggSeparate.length, 6);
  const totalAttempts = aggSeparate.reduce((s, g) => s + g.attempts, 0);
  const totalOutbound = aggSeparate.reduce((s, g) => s + g.outbound, 0);
  assert.equal(totalAttempts, 6, "六型混合总尝试次数必为 6");
  assert.equal(totalOutbound, 11, "六型混合总出站估算必为 0+1+3+2+3+2=11");

  // 同 entryId 混合六型手算对账（改写为同一 entryId 后注入面板与聚合纯函数）
  const unifiedRecords = deepFreeze(
    sixRealRecords.map((rec, idx) => ({
      ...rec,
      ts: 1_700_000_010_000 + idx * 100,
      hops: rec.hops.map((h) => ({ ...h, entryId: "mix-entry", name: "混合主条目", type: "openai" })),
    })),
  );
  const aggMix = contract.aggregateSearchLog(unifiedRecords);
  assert.equal(aggMix.length, 1);
  const expectedBuckets = emptyBucketMap();
  expectedBuckets["跳过（无凭据/预算下限）"] = 1;
  expectedBuckets["网络失败"] = 1;
  expectedBuckets["凭据或权限失败"] = 1;
  assert.deepEqual(aggMix[0], {
    entryId: "mix-entry",
    name: "混合主条目",
    type: "openai",
    attempts: 6,
    outbound: 11,
    paths: { "直连": 4, "自有代理": 0, "经全局代理": 2 },
    keyDist: { "2": 2, "3": 1 },
    buckets: expectedBuckets,
  });

  // 面板渲染同 entryId 聚合卡：6 次尝试、11 次出站估算
  const { tree } = await openPanelWithLog(structuredClone(unifiedRecords));
  const cardText = textOf(one(tree, ROLE.searchLogAggregate));
  assert.ok(cardText.includes("6"), "聚合卡须显示尝试次数 6");
  assert.ok(cardText.includes("11"), "聚合卡须显示出站请求数（估算）11");
});

test("O-SRH-004-15：严格按 entryId 分组；DeepSeek 两模式独立；不 join 现 entries；同 id 改名取最新记录 name（Refs #218）", async () => {
  const contract = await getContract();
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const records = deepFreeze([
    // 最新记录为 renamed-id 改名后的名称
    {
      ts: 1_700_000_000_500,
      q: "q5",
      end: "OK",
      ms: 10,
      hops: [{ entryId: "renamed-id", name: "新条目名", type: "openai", code: "OK", out: 1, ms: 10, path: "直连" }],
    },
    {
      ts: 1_700_000_000_400,
      q: "q4",
      end: "OK",
      ms: 10,
      hops: [{ entryId: "ds-agentic", name: "DeepSeek 深度", type: "deepseek-agentic-search", code: "OK", out: 1, ms: 10, path: "直连" }],
    },
    {
      ts: 1_700_000_000_300,
      q: "q3",
      end: "OK",
      ms: 10,
      hops: [{ entryId: "ds-search", name: "DeepSeek 经典", type: "deepseek-search", code: "OK", out: 1, ms: 10, path: "直连" }],
    },
    {
      ts: 1_700_000_000_200,
      q: "q2",
      end: "OK",
      ms: 10,
      hops: [{ entryId: "same-name-b", name: "同名卡", type: "openai", code: "OK", out: 1, ms: 10, path: "自有代理" }],
    },
    {
      ts: 1_700_000_000_100,
      q: "q1",
      end: "OK",
      ms: 10,
      hops: [{ entryId: "renamed-id", name: "旧条目名", type: "openai", code: "OK", out: 1, ms: 10, path: "直连" }],
    },
  ]);

  const agg = contract.aggregateSearchLog(records);
  assert.equal(agg.length, 4, "4 个唯一 entryId 必须各自成组（同 type / 同名 / DeepSeek 两模式均不合并）");
  assert.equal(agg.find((g) => g.entryId === "renamed-id").name, "新条目名", "同 entryId 改名取最新记录 name");
  assert.equal(agg.find((g) => g.entryId === "renamed-id").attempts, 2);
  assert.ok(agg.some((g) => g.entryId === "ds-search" && g.type === "deepseek-search"));
  assert.ok(agg.some((g) => g.entryId === "ds-agentic" && g.type === "deepseek-agentic-search"));

  // 即使现行 entries 已完全删除上述条目或同名覆盖，面板聚合视图仍保留历史名与 4 张卡
  const { tree } = await openPanelWithLog(structuredClone(records));
  const aggCards = byRole(tree, ROLE.searchLogAggregate);
  assert.equal(aggCards.length, 4, "删除/改动现行 entries 不得影响历史聚合卡");
  const allAggText = aggCards.map((c) => textOf(c)).join("\n");
  assert.ok(allAggText.includes("新条目名"));
  assert.ok(allAggText.includes("DeepSeek 经典"));
  assert.ok(allAggText.includes("DeepSeek 深度"));
  assert.ok(allAggText.includes("同名卡"));
});

test("O-SRH-004-16：冻结输入 L 迭代 100 次零变异、输出恒等、零 RPC/timer（Refs #218）", async () => {
  const contract = await getContract();
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const frozenInput = deepFreeze([
    {
      ts: 1_700_000_000_200,
      q: "第二次",
      end: "OK",
      ms: 20,
      hops: [{ entryId: "e2", name: "二号", type: "openai", code: "OK", out: 2, ms: 20, path: "经全局代理", key: { index: 2, size: 3 } }],
    },
    {
      ts: 1_700_000_000_100,
      q: "第一次",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 15,
      hops: [{ entryId: "e1", name: "一号", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "失败", out: 1, ms: 15, path: "直连" }],
    },
  ]);
  const snapshot = structuredClone(frozenInput);

  let timerCalls = 0;
  const origSetTimeout = globalThis.setTimeout;
  const origSetInterval = globalThis.setInterval;
  globalThis.setTimeout = (...args) => {
    timerCalls += 1;
    return origSetTimeout(...args);
  };
  globalThis.setInterval = (...args) => {
    timerCalls += 1;
    return origSetInterval(...args);
  };
  try {
    const firstOut = contract.aggregateSearchLog(frozenInput);
    for (let i = 0; i < 100; i++) {
      const nextOut = contract.aggregateSearchLog(frozenInput);
      assert.deepEqual(nextOut, firstOut, `第 ${i + 1} 次聚合结果必须逐字段恒等`);
      assert.deepEqual(frozenInput, snapshot, "输入 L 不得发生任何原地 sort 或字段变异");
    }
    assert.equal(timerCalls, 0, "纯聚合函数不得注册任何定时器");

    // 面板详情打开/关闭 100 次零 mutate/零额外 describe（Refs #226：原地展开废止，逐跳唯一入口=详情；
    // Refs #231：关闭路由「返回」钮改浮层 × 钮——searchlog-back 格注销，浮层家族关闭路=×/遮罩/Esc）
    const state = makeSettingsState({
      user: {
        entries: [],
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
        searchLog: structuredClone(frozenInput),
      },
    });
    await withEnv(state, async ({ fetchStub }) => {
      const view = await loadSection("agg-100-iter");
      let tree = await settle(view);
      tree = await openSearchLogList(view, tree); // ⑧b：先开搜索记录视图（Refs #231）
      assert.equal(fetchStub.describes().length, 1, "开层零 describe（⑦a）");
      for (let i = 0; i < 100; i++) {
        const detailBtn = byRole(tree, ROLE.searchLogDetail)[0];
        tree = await act(view, () => fire(detailBtn, "onClick"));
        tree = await act(view, () => fire(one(tree, ROLE.searchLogDetailClose), "onClick"));
      }
      assert.equal(fetchStub.mutates().length, 0, "重复详情打开/返回 100 次不得产生 mutate");
      assert.equal(fetchStub.describes().length, 1, "重复详情打开/返回 100 次不得产生额外 describe");
      assert.deepEqual(state.user.searchLog, snapshot, "面板渲染与详情两态不得改动 searchLog");
    });
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.setInterval = origSetInterval;
  }
});

test("O-SRH-004-17：诚实口径正负字面钉（含尝试次数/出站请求数（估算）/供应商计费不可见，零禁字）（Refs #218）", async () => {
  const forbiddenPhrases = [
    "额度消耗",
    "已消耗额度",
    "实际费用",
    "已扣费",
    "真实额度",
    "还原原始查询",
    "查看未截断原文",
    "完整原始查询",
  ];

  const states = [
    {
      label: "有记录态",
      user: {
        entries: [],
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
        searchLog: [
          makeSingleHopRecord(ENTRY_CODES.QUOTA, { entryId: "e-q", name: "额度条目" }),
          makeSingleHopRecord("OK", { entryId: "e-ok", name: "成功条目", ts: 1_700_000_000_500 }),
        ],
      },
    },
    {
      label: "空态",
      user: { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000, searchLog: [] },
    },
    {
      label: "关闭态",
      user: { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000, searchLogEnabled: false, searchLog: [] },
    },
  ];

  for (const st of states) {
    await withEnv(makeSettingsState({ user: st.user }), async () => {
      const view = await loadSection(`copy-${st.label}`);
      let tree = await settle(view);
      tree = await openSearchLogList(view, tree); // ⑧b：先开搜索记录视图（Refs #231）

      // 依次打开 3 个 tooltip 收集全部披露文案
      const helpPairs = [
        [ROLE.searchLogBillingHelp, ROLE.searchLogBillingDisclosure],
        [ROLE.searchLogOfficialHelp, ROLE.searchLogOfficialDisclosure],
        [ROLE.searchLogLimitHelp, ROLE.searchLogLimitDisclosure],
      ];
      const collectedSections = [];
      collectedSections.push(one(tree, ROLE.searchLogSection));

      for (const [helpRole, discRole] of helpPairs) {
        const opened = await hoverHelpTip(view, tree, helpRole, discRole);
        collectedSections.push(one(opened.tree, ROLE.searchLogSection));
        tree = await act(view, () => fire(opened.trigger, "onMouseLeave"));
      }

      // 有记录态：点第 1 行「详情」进详情视图再扫（Refs #226 修订：「展开」=进详情视图，原地展开废止）
      const detailBtns = byRole(tree, ROLE.searchLogDetail);
      if (st.label === "有记录态") {
        assert.ok(detailBtns.length > 0, "有记录态必须有「详情」按钮");
        const detailTree = await act(view, () => fire(detailBtns[0], "onClick"));
        collectedSections.push(one(detailTree, ROLE.searchLogSection));
      }

      const fullTexts = collectedSections.map((sec) => textOf(sec)).join("\n");
      const allStrings = collectedSections.flatMap((sec) => collectStrings(sec));
      const combined = [fullTexts, ...allStrings].join("\n");

      if (st.label === "有记录态") {
        assert.ok(fullTexts.includes("尝试次数"), `${st.label} 必须包含「尝试次数」`);
        assert.ok(fullTexts.includes("出站请求数（估算）"), `${st.label} 必须包含「出站请求数（估算）」`);
        assert.ok(fullTexts.includes("额度不足"), "「额度不足」是规范失败桶，必须允许展示");
      }
      assert.ok(
        combined.includes("供应商计费不可见") || (combined.includes("不可见") && combined.includes("计费")),
        `${st.label} 披露句必须说明供应商计费不可见`,
      );
      assert.ok(
        combined.includes("尝试") && combined.includes("出站") && (combined.includes("轮换") || combined.includes("改道") || combined.includes("不等") || combined.includes("≠")),
        `${st.label} 披露句必须说明尝试次数与出站请求数差异`,
      );

      for (const bad of forbiddenPhrases) {
        assert.ok(!combined.includes(bad), `${st.label} 搜索记录区（含 tooltip/展开）不得出现禁字「${bad}」`);
      }

      // 独立标签不得写成「额度」或「消耗」（「额度不足」允许）
      for (const node of collectedSections.flatMap((s) => allNodes(s))) {
        const leaf = typeof node.children?.[0] === "string" && node.children.length === 1 ? node.children[0].trim() : "";
        assert.notEqual(leaf, "额度", "独立标签不得写成「额度」");
        assert.notEqual(leaf, "消耗", "独立标签不得写成「消耗」");
      }
    });
  }
});

test("O-SRH-004-18：8 个 CONFIG_CODES 归「配置异常」，反向矩阵（TRANSPORT_RELEASED / 全局 CONFIG_*）零 hop 零桶（Refs #218）", async (t) => {
  const contract = await getContract();
  const searchMod = await loadSearchMod(t);
  assert.equal(typeof contract.searchLogBucketOf, "function", "contract.searchLogBucketOf 必须导出");
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const configCodeValues = Object.values(CONFIG_CODES);
  assert.equal(configCodeValues.length, 8, "CONFIG_CODES 必为 8 个码");

  for (const code of configCodeValues) {
    assert.equal(contract.searchLogBucketOf(code), "配置异常", `${code} 必须映射为「配置异常」`);
    const rec = deepFreeze(makeSingleHopRecord(code, { entryId: `cfg-${code}`, name: `配置_${code}` }));
    const agg = contract.aggregateSearchLog(deepFreeze([rec]));
    const expected = emptyBucketMap();
    expected["配置异常"] = 1;
    assert.deepEqual(agg[0].buckets, expected, `${code} 仅「配置异常」=1`);
  }

  // 反向矩阵 1：TRANSPORT_RELEASED → 无桶且在真实链下记录 hops=[]、end=TRANSPORT_RELEASED
  assert.equal(contract.searchLogBucketOf(TRANSPORT_CODES.RELEASED), null, "TRANSPORT_RELEASED 不得入失败桶");
  {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_020_000 });
    const releaseErr = Object.assign(new Error("transport released"), { code: TRANSPORT_CODES.RELEASED });
    const backends = new Map([["bing", createScriptedBackend("bing", { "b-1": [{ kind: "programError", error: releaseErr }] })]]);
    const cfg = makeSavedConfig([{ id: "b-1", type: "bing", name: "Bing", enabled: true }], { useOfficialDeepSeekSearch: false });
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport: createFakeTransportFactory({ fetchImpl: createFakeFetch({ default: "never", clock }) }),
      credentials: createFakeCredentials({}),
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const out = await driveClock(clock, chain.search({ query: "released" }));
    assert.equal(out.ok, false);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].end, TRANSPORT_CODES.RELEASED);
    assert.deepEqual(logs[0].hops, [], "TRANSPORT_RELEASED 不得构成 hop");
    assert.deepEqual(contract.aggregateSearchLog(logs), [], "TRANSPORT_RELEASED 不得产生失败桶增量");
  }

  // 反向矩阵 2：无条目上下文全局 getConfig 抛出 CONFIG_* 8 码 → 零记录、零 hop、零桶
  for (const cfgCode of configCodeValues) {
    const logs = [];
    const clock = createControlledClock({ now: 1_700_000_030_000 });
    const cfgErr = Object.assign(new Error(`global ${cfgCode}`), { code: cfgCode });
    const chain = searchMod.createSearchChain({
      getConfig: () => {
        throw cfgErr;
      },
      backends: new Map(),
      transport: createFakeTransportFactory({ fetchImpl: createFakeFetch({ default: "never", clock }) }),
      credentials: createFakeCredentials({}),
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    await assert.rejects(async () => chain.search({ query: "global-cfg-err" }), (e) => e === cfgErr);
    assert.equal(logs.length, 0, `全局 getConfig 抛 ${cfgCode} 时不得产生留底记录/hop/桶`);
  }
});

test("O-SRH-004-18 [SKIP]：fetch 链 ENTRY_BLOCKED_URL 不进搜索留底（#176 不可达格，Refs #218）", (t) => {
  assert.equal(FETCH_ENTRY_CODES.BLOCKED_URL, "ENTRY_BLOCKED_URL");
  t.skip("ENTRY_BLOCKED_URL 仅 fetch 接管链可达，不在搜索链留底与 SRH-004 19 码失败域内（Refs #218 / #176）");
});

test("O-SRH-004-19：认证 URL entryId 的搜索记录聚合分组键与展示值恒等于存储闸后值，不还原、不与现行配置 join（Refs #218）", async (t) => {
  const searchMod = await loadSearchMod(t);
  const contract = await getContract();
  assert.equal(typeof contract.aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  const rawId1 = "https://u1:p1@synthetic-agg-entry.invalid:8443/p1?k=sk-synthetic-a1";
  const rawId2 = "https://u2:p2@synthetic-agg-entry.invalid:8443/p2?k=sk-synthetic-a2";
  const postGateId = "https://synthetic-agg-entry.invalid:8443";

  const logs = [];
  const runSearch = async ({ rawId, name, credRef, credKey, ts, query }) => {
    const clock = createControlledClock({ now: ts });
    const credentials = createFakeCredentials({ refs: { [credRef]: credKey } });
    const fetchFn = createFakeFetch({ default: "never", clock });
    const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
    const backends = new Map([
      ["tavily", createScriptedBackend("tavily", { [rawId]: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/ok", title: "OK" }], consumeMs: 5 })] })],
    ]);
    const cfg = makeSavedConfig(
      [{ id: rawId, type: "tavily", name, enabled: true, credentialRef: credRef }],
      { useOfficialDeepSeekSearch: false, timeoutMs: 25000 },
    );
    const chain = searchMod.createSearchChain({
      getConfig: () => cfg,
      backends,
      transport,
      credentials,
      env: {},
      clock,
      log: createLogCapture().log,
      onSearchLog: (r) => logs.push(r),
    });
    const out = await driveClock(clock, chain.search({ query }));
    assert.equal(out.ok, true);
    await flush(3);
  };

  await runSearch({
    rawId: rawId1,
    name: "存储记录名称一",
    credRef: REF_A,
    credKey: KEY_A,
    ts: 1_700_000_010_000,
    query: "agg-entryId-1",
  });
  await runSearch({
    rawId: rawId2,
    name: "存储记录名称二",
    credRef: REF_B,
    credKey: KEY_B,
    ts: 1_700_000_020_000,
    query: "agg-entryId-2",
  });

  assert.equal(logs.length, 2);
  // 存储按 ts 降序，records[0] 为最新记录
  const records = deepFreeze([logs[1], logs[0]]);
  assert.equal(records[0].hops[0].entryId, postGateId);
  assert.equal(records[1].hops[0].entryId, postGateId);

  const agg = contract.aggregateSearchLog(records);
  assert.equal(agg.length, 1, "同一脱敏端点 entryId 必须合并为单个聚合分组");
  assert.equal(agg[0].attempts, 2);
  assert.equal(agg[0].entryId, records[0].hops[0].entryId, "agg.entryId 必须恒等于存储闸后值");
  assert.equal(agg[0].name, records[0].hops[0].name, "agg.name 必须取存储记录名称，不得与现行配置 join");
  assert.notEqual(agg[0].name, "现行配置冲突名称不得出现");

  // 渲染面板：现行配置 user.entries 含同闸后 id 及原始认证 URL id，均不得影响聚合卡展示
  const forbidden = ["u1", "p1", "sk-synthetic-a1", "u2", "p2", "sk-synthetic-a2", "现行配置冲突名称不得出现"];
  await withEnv(
    makeSettingsState({
      user: {
        entries: [
          { id: postGateId, type: "tavily", name: "现行配置冲突名称不得出现", enabled: true },
          { id: rawId1, type: "tavily", name: "现行配置冲突名称不得出现", enabled: true },
        ],
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
        searchLog: structuredClone(records),
      },
    }),
    async () => {
      const view = await loadSection("agg-auth-entryId");
      let tree = await settle(view);
      tree = await openSearchLogList(view, tree); // ⑧b：先开搜索记录视图（Refs #231）

      const aggNodes = byRole(tree, ROLE.searchLogAggregate);
      assert.equal(aggNodes.length, 1, "面板应渲染 1 张聚合卡");
      const aggCard = aggNodes[0];
      const cardText = textOf(aggCard);
      const cardAll = [cardText, ...collectStrings(aggCard)].join("\n");

      assert.equal(aggCard.props["data-entry-id"], agg[0].entryId);
      assert.equal(records[0].hops[0].entryId, agg[0].entryId);
      assert.ok(cardText.includes(agg[0].name), `聚合卡必须展示存储名称「${agg[0].name}」`);
      for (const bad of forbidden) {
        assert.ok(!cardAll.includes(bad), `聚合卡不得还原或 join 出「${bad}」`);
      }

      // 详情浮层校验 hop 展示也恒等于存储闸后值（Refs #226：原地展开废止，逐跳唯一入口=详情；
      // Refs #231：详情容器语义面迁至浮层，关闭路由「返回」钮改浮层 × 钮）
      const rows = byRole(tree, ROLE.searchLogRow);
      assert.equal(rows.length, 2, "两条记录应渲染两行流水");
      for (const row of rows) {
        const detailBtn = byRole(row, ROLE.searchLogDetail)[0];
        let detailTree = await act(view, () => fire(detailBtn, "onClick"));
        const hops = byRole(detailTree, ROLE.searchLogHop);
        assert.equal(hops.length, 1, "每条记录详情视图呈现自身单 hop");
        for (const hopNode of hops) {
          assert.equal(hopNode.props["data-entry-id"], postGateId);
          const hopAll = [textOf(hopNode), ...collectStrings(hopNode)].join("\n");
          for (const bad of forbidden) {
            assert.ok(!hopAll.includes(bad), `流水 hop 不得还原或 join 出「${bad}」`);
          }
        }
        detailTree = await act(view, () => fire(one(detailTree, ROLE.searchLogDetailClose), "onClick"));
        tree = detailTree;
      }
    },
  );
});
