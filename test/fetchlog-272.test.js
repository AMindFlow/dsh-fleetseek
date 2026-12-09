// #272, Refs #270 — SRH-008/009 fetchLog 数据层与 URL 闸先红后绿钉固矩阵。
import test from "node:test";
import assert from "node:assert/strict";
import { tryImportSrc } from "./helpers/impl.js";
import { assertNoSecrets } from "./helpers/redact.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { mountFetch, makeFetchConfig } from "./helpers/fetch-oracle.js";

const SECRET_MARKERS = ["u-secret", "p-secret", "tok-secret", "frag-secret", "key-secret"];

async function importUrlGate() {
  const res = await tryImportSrc("fetch/log-url.js");
  if (!res.ok) assert.fail(`SRH-009 URL 专用脱敏闸尚未实现：${res.error?.message ?? "module unavailable"}`);
  assert.equal(typeof res.module.sanitizeFetchLogUrl, "function");
  return res.module.sanitizeFetchLogUrl;
}

function ownRow(host) {
  return host.configuration().find((row) => row.entry?.options?.id === "search-chain");
}

async function flushWrites() {
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

test("#272, Refs #270 SRH-009 URL 专闸：userinfo、fragment、token族与非命中词封闭矩阵", async () => {
  const sanitize = await importUrlGate();
  const cases = [
    ["userinfo/fragment", "https://u-secret:p-secret@fetch.example.test/a/b?x=1#frag-secret", "https://fetch.example.test/a/b?x=1"],
    ["常见复合词", "https://fetch.example.test/a?q=hello&api_key=A&access_token=B&session-id=C&tab=2", "https://fetch.example.test/a?q=hello&api_key=***&access_token=***&session-id=***&tab=2"],
    ["大小写与 camelCase", "https://fetch.example.test/?KEY=A&apiKey=B&accessToken=C&refresh_token=D&client-secret=E&id.token=F&password=G&authorization=H&sig=I&signature=J&ticket=K&credential=L", "https://fetch.example.test/?KEY=***&apiKey=***&accessToken=***&refresh_token=***&client-secret=***&id.token=***&password=***&authorization=***&sig=***&signature=***&ticket=***&credential=***"],
    ["百分号编码/重复/空值", "https://fetch.example.test/p?%61pi%5Fkey=A&token=B&token=C&empty=&q=a%26b", "https://fetch.example.test/p?%61pi%5Fkey=***&token=***&token=***&empty=&q=a%26b"],
    ["非命中整词反钉", "https://fetch.example.test/p?monkey=A&tokenize=B&authentic=C&keynote=D&q=ok", "https://fetch.example.test/p?monkey=A&tokenize=B&authentic=C&keynote=D&q=ok"],
    ["端口/IPv6/path/重复顺序", "https://[2001:db8::1]:8443/%E2%9C%93?b=2&a=1&a=3", "https://[2001:db8::1]:8443/%E2%9C%93?b=2&a=1&a=3"],
  ];
  for (const [name, input, expected] of cases) assert.equal(sanitize(input), expected, name);
  for (const invalid of ["http://[bad", "", "not a url"]) assert.equal(sanitize(invalid), null, `invalid URL must become null: ${invalid}`);
  assert.equal(sanitize("https://fetch.example.test/path?q=ok"), "https://fetch.example.test/path?q=ok", "URL gate preserves path/query unlike sanitizeLogText");
});

test("#272, Refs #270 SRH-008 schema/config: fetchLog volatile、fetchLogEnabled 拒收、配置保留隔离键", async () => {
  const res = await tryImportSrc("index.js");
  assert.equal(res.ok, true, `index module loads: ${res.error?.message ?? ""}`);
  const { Config } = res.module;
  assert.equal(Config.dict.fetchLog?.meta?.volatile, true, "fetchLog is declared volatile");
  const rejected = await Config["~standard"].validate({ fetchLogEnabled: true });
  assert.ok(rejected.issues, "fetchLogEnabled is not a supported second toggle");
  const accepted = await Config["~standard"].validate({ searchLog: [{ ts: 1, q: "legacy" }], fetchLog: [] });
  assert.ok(!accepted.issues);
  assert.deepEqual(accepted.value.searchLog.get(), [{ ts: 1, q: "legacy" }], "legacy searchLog stays unchanged");
  assert.deepEqual(accepted.value.fetchLog.get(), []);
  const c = await import("../src/constants.js");
  assert.equal(c.FETCH_LOG_MAX, 200);
  assert.deepEqual(c.SEARCH_LOG_CONFIG_KEYS, ["searchLog", "searchLogEnabled", "fetchLog"]);
});

test("#272, Refs #270 SRH-008 full JSON negative scan rejects every raw credential marker", () => {
  const safeRecord = {
    ts: 100,
    url: "https://fetch.example.test/a?api_key=***&q=ok",
    end: "OK",
    leg: { kind: "official-direct" },
    attempts: [{ leg: { kind: "official-direct" }, end: "OK", ms: 4 }],
    ms: 4,
    bodyBytes: 0,
  };
  assertNoSecrets(null, JSON.stringify(safeRecord), SECRET_MARKERS, "fetchLog JSON");
  assert.deepEqual(Object.keys(safeRecord).sort(), ["attempts", "bodyBytes", "end", "leg", "ms", "ts", "url"]);
  assert.ok(!JSON.stringify(safeRecord).includes("type"));
});

test("#272, Refs #270 SRH-008 OFF/HALF direct success+failure: one row per routed call and searchLog is byte-stable", async (t) => {
  const modResult = await tryImportSrc("index.js");
  assert.equal(modResult.ok, true, `${modResult.error?.message ?? ""}`);
  const searchLog = [{ ts: 7, q: "legacy exact" }];
  const outcomes = [
    { url: "https://fetch.example.test/path?api_key=key-secret&q=ok#frag-secret", statusCode: 200, body: { kind: "text", content: "héllo" }, truncated: false },
  ];
  let calls = 0;
  const official = {
    async fetch() {
      calls += 1;
      if (calls === 1) return outcomes[0];
      const err = new Error("must never enter fetchLog");
      err.code = "WEB_FETCH_TIMEOUT";
      throw err;
    },
  };
  const config = makeFetchConfig({ fetchTakeover: false, searchLog, searchLogEnabled: true });
  const mounted = await mountFetch(modResult.module, config, {
    webPin: "search-chain",
    fetchDeps: { transport: createFakeTransportFactory(), credentials: {}, officialFetchProvider: official, clock: { now: () => 1000 } },
  });
  try {
    const inputUrl = "https://u-secret:p-secret@fetch.example.test/path?api_key=key-secret&q=ok#frag-secret";
    const success = await mounted.provider.fetch({ url: inputUrl });
    assert.equal(success.body.content, "héllo");
    await assert.rejects(mounted.provider.fetch({ url: inputUrl }), (err) => err.code === "WEB_FETCH_TIMEOUT");
    await flushWrites();
    const own = ownRow(mounted.host);
    const fetchLog = own.override.fetchLog;
    assert.equal(fetchLog.length, 2, "each actually routed direct fetch stores exactly one row");
    assert.equal(fetchLog[0].end, "WEB_FETCH_TIMEOUT");
    assert.equal(fetchLog[1].end, "OK");
    assert.deepEqual(fetchLog[1].leg, { kind: "official-direct" });
    assert.deepEqual(fetchLog[1].attempts, [{ leg: { kind: "official-direct" }, end: "OK", ms: 0 }]);
    assert.equal(fetchLog[1].bodyBytes, Buffer.byteLength("héllo", "utf8"));
    assert.equal(fetchLog[1].url, "https://fetch.example.test/path?api_key=***&q=ok");
    assert.deepEqual({ ...own.inherited, ...own.override }.searchLog, searchLog, "fetch writes cannot mutate existing searchLog");
    assertNoSecrets(null, JSON.stringify(fetchLog), SECRET_MARKERS, "stored fetchLog");
    assert.equal(mounted.host.editor.calls.length, 2, "each completion writes once");
  } finally {
    await mounted.dispose();
  }
});

test("#272, Refs #270 SRH-008 ON fallback: actual extractor failure followed by official success preserves ordered attempt trace", async () => {
  const modResult = await tryImportSrc("index.js");
  assert.equal(modResult.ok, true);
  const fetchFn = createFakeFetch();
  const vendorFailure = new Error("vendor secret must not persist");
  fetchFn.when(/.*/).fails({ error: vendorFailure });
  const fetchEntries = [{ id: "fetch-1", type: "tavily-extract", name: "Tavily Extract", enabled: true, credentialRef: "TAVILY_API_KEY" }];
  const official = { async fetch({ url }) { return { url, statusCode: 200, body: { kind: "text", content: "fallback body" }, truncated: false }; } };
  const mounted = await mountFetch(modResult.module, makeFetchConfig({ fetchTakeover: true, fetchEntries, fetchOfficialFallback: true }), {
    webPin: "search-chain",
    fetchDeps: {
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      credentials: createFakeCredentials({ refs: { TAVILY_API_KEY: "api-key-secret" } }),
      officialFetchProvider: official,
      clock: { now: () => 20 },
    },
  });
  try {
    const output = await mounted.provider.fetch({ url: "https://8.8.8.8/a?token=tok-secret#frag-secret" });
    assert.equal(output.body.content, "fallback body");
    await flushWrites();
    assert.equal(fetchFn.calls.length, 1, "exactly one actual extractor outbound before fallback");
    const [record] = ownRow(mounted.host).override.fetchLog;
    assert.equal(record.end, "OK");
    assert.deepEqual(record.leg, { kind: "official-fallback" });
    assert.deepEqual(record.attempts.map(({ leg, end }) => ({ leg, end })), [
      { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily Extract" }, end: "ENTRY_NETWORK" },
      { leg: { kind: "official-fallback" }, end: "OK" },
    ]);
    assert.equal(record.url, "https://8.8.8.8/a?token=***");
    assertNoSecrets(null, JSON.stringify(record), [...SECRET_MARKERS, "api-key-secret", "vendor secret must not persist"], "fallback fetchLog record");

    fetchFn.reset();
    fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: "https://8.8.8.8/a", raw_content: "extract success", response_code: 200 }] } });
    const extracted = await mounted.provider.fetch({ url: "https://8.8.8.8/a?token=tok-secret#frag-secret" });
    assert.equal(extracted.body.content, "extract success");
    await flushWrites();
    const [extractRecord, fallbackRecord] = ownRow(mounted.host).override.fetchLog;
    assert.deepEqual(extractRecord.leg, { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily Extract" });
    assert.deepEqual(extractRecord.attempts.map(({ leg, end }) => ({ leg, end })), [
      { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily Extract" }, end: "OK" },
    ]);
    assert.equal(extractRecord.bodyBytes, Buffer.byteLength("extract success", "utf8"));
    assert.deepEqual(fallbackRecord.leg, { kind: "official-fallback" }, "later extractor success does not rewrite the preceding fallback trace");
  } finally {
    await mounted.dispose();
  }
});

test("#272, Refs #270 SRH-008 independent fetchLog capacity caps to 200 newest terminal calls", { timeout: 5000 }, async () => {
  const modResult = await tryImportSrc("index.js");
  assert.equal(modResult.ok, true);
  const searchLog = [{ ts: 1, q: "preserve byte exact" }];
  const mounted = await mountFetch(modResult.module, makeFetchConfig({ fetchTakeover: false, searchLog, searchLogEnabled: true }), {
    webPin: "search-chain",
    fetchDeps: { transport: createFakeTransportFactory(), credentials: {}, officialFetchProvider: { async fetch({ url }) { return { url, statusCode: 200, body: { kind: "text", content: "x" }, truncated: false }; } } },
  });
  try {
    for (let i = 1; i <= 201; i += 1) await mounted.provider.fetch({ url: `https://fetch.example.test/${i}` });
    for (let i = 0; i < 50 && mounted.host.editor.calls.length < 201; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const records = ownRow(mounted.host).override.fetchLog;
    assert.equal(mounted.host.editor.calls.length, 201, "all sequential writes settle");
    assert.equal(records.length, 200);
    assert.equal(records[0].url, "https://fetch.example.test/201");
    assert.equal(records.at(-1).url, "https://fetch.example.test/2");
    assert.deepEqual({ ...ownRow(mounted.host).inherited, ...ownRow(mounted.host).override }.searchLog, searchLog, "separate pool retains searchLog exactly");
  } finally {
    await mounted.dispose();
  }
});

test("#272, Refs #270 SRH-008 persistence queue is best-effort and never awaited by web_fetch", { timeout: 2500 }, async () => {
  const modResult = await tryImportSrc("index.js");
  assert.equal(modResult.ok, true);
  const mounted = await mountFetch(modResult.module, makeFetchConfig({ fetchTakeover: false, searchLogEnabled: true }), {
    webPin: "search-chain",
    fetchDeps: { transport: createFakeTransportFactory(), credentials: {}, officialFetchProvider: { async fetch({ url }) { return { url, statusCode: 200, body: { kind: "text", content: "fast" }, truncated: false }; } } },
  });
  let releaseWrite;
  let markEditStarted;
  const writeStarted = new Promise((resolve) => { markEditStarted = resolve; });
  const blocked = new Promise((resolve) => { releaseWrite = resolve; });
  const originalEdit = mounted.host.editor.edit.bind(mounted.host.editor);
  mounted.host.editor.edit = async (...args) => { markEditStarted(); await blocked; return originalEdit(...args); };
  let watchdog;
  try {
    const answer = await Promise.race([
      mounted.provider.fetch({ url: "https://fetch.example.test/" }).then((result) => ({ result })),
      new Promise((resolve) => { watchdog = setTimeout(() => resolve({ timeout: true }), 500); }),
    ]);
    assert.equal(answer.timeout, undefined, "fetch result must settle while config editor write remains blocked");
    assert.equal(answer.result.body.content, "fast");
    await writeStarted;
  } finally {
    clearTimeout(watchdog);
    releaseWrite();
    await flushWrites();
    await mounted.dispose();
  }
  assert.equal(mounted.host.editor.calls.length, 1);
  assert.equal(ownRow(mounted.host).override.fetchLog.length, 1);
});

test("#272, Refs #270 SRH-008 开关关闭零写；URL 闸后仍不持久化任何路由外宿主请求", async (t) => {
  const modResult = await tryImportSrc("index.js");
  assert.equal(modResult.ok, true);
  let calls = 0;
  const mounted = await mountFetch(modResult.module, makeFetchConfig({ fetchTakeover: false, searchLog: [{ ts: 9, q: "keep" }], searchLogEnabled: false }), {
    webPin: "search-chain",
    fetchDeps: { transport: createFakeTransportFactory(), credentials: {}, officialFetchProvider: { async fetch() { calls += 1; return { url: "https://fetch.example.test/", statusCode: 200, body: { content: "ok" } }; } } },
  });
  try {
    await mounted.provider.fetch({ url: "https://fetch.example.test/?token=hidden" });
    await flushWrites();
    assert.equal(calls, 1);
    assert.equal(mounted.host.editor.calls.length, 0, "disabled common switch means no fetchLog writes");
    assert.deepEqual({ ...ownRow(mounted.host).inherited, ...ownRow(mounted.host).override }.searchLog, [{ ts: 9, q: "keep" }]);
    await t.test("B-tier 官方界面与宿主 selector 实机确认", (st) => st.skip("归 #277 真机轮"));
  } finally {
    await mounted.dispose();
  }
});

test("#272, Refs #270 SRH-008/FT-003 route matrix: plugin-unselected branch must never claim host calls", async (t) => {
  const res = await tryImportSrc("fetch/provider.js");
  assert.equal(res.ok, true);
  assert.equal(typeof res.module.createFetchProvider, "function");
  let records = 0;
  const fetcher = res.module.createFetchProvider({ getWebPin: () => false, getConfig: () => ({}), fetchDeps: { transport: createFakeTransportFactory(), credentials: {}, onFetchLog: () => { records += 1; } } });
  assert.equal(fetcher.provider.available(), false);
  await assert.rejects(fetcher.provider.fetch({ url: "https://docs.example.test/" }));
  assert.equal(records, 0, "unselected/unpinned host calls must not produce plugin records");
  fetcher.chain.release();
  await t.test("B-tier 宿主真实 provider 选择/面板可视验收", (st) => st.skip("归 #277 真机轮"));
});
