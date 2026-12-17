// #344 / PWEB-001：生产装配走假 fetch，协议和取消用合成响应。
import test from "node:test";
import assert from "node:assert/strict";
import pkg from "../package.json" with { type: "json" };
import * as plugin from "../src/index.js";
import { parallelBackend } from "../src/backends/parallel.js";
import { ENTRY_CODES, MAX_RESPONSE_BYTES } from "../src/constants.js";
import { hostApply } from "./helpers/assembly-harness.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { makeEntry, makeSavedConfig } from "./helpers/contract.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { FIXTURE_NAMES, loadFixture } from "./helpers/fixtures.js";

const query = "合成查询 & 示例";
const entry = makeEntry({ id: "p344", type: "parallel" });
const rpc = loadFixture(FIXTURE_NAMES.parallelSearch);
const sources = [
  { url: "https://docs.test/one", title: "合成文档", snippet: "首段" },
  { url: "http://docs.test/two", title: "合成示例" },
];

function setup(t, response, enabled = true) {
  const fetch = createFakeFetch();
  fetch.when("/mcp").responds(response);
  fetch.when("/search?").responds({ body: loadFixture(FIXTURE_NAMES.bingResults) });
  const config = makeSavedConfig([{ ...entry, enabled }, makeEntry({ type: "bing" })],
    { useOfficialDeepSeekSearch: false });
  const { host, provider } = hostApply(plugin, config, { fetch, clock: createControlledClock() });
  t.after(() => host.disposeAll());
  return { host, fetch, provider };
}

test("PWEB-001/FB-002 免 key 出站一次，保留原查询，来源由链统一截断", async (t) => {
  const { host, fetch, provider } = setup(t, { body: rpc });
  const result = await provider.search({ query, maxResults: 1 });
  assert.deepEqual(result.sources, sources.slice(0, 1));
  assert.equal(result.truncated, true);
  assert.equal(host.credentials.totalReads(), 0);
  assert.equal(fetch.count(), 1);
  const { url, method, headers, init } = fetch.calls[0];
  assert.equal(url, "https://search.parallel.ai/mcp");
  assert.equal(method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(headers["content-type"], "application/json");
  assert.match(headers.accept, /application\/json/);
  assert.match(headers.accept, /text\/event-stream/);
  assert.equal(headers["user-agent"], `dsh-fleetseek/${pkg.version}`);
  for (const key of ["authorization", "x-api-key", "cookie"]) assert.equal(headers[key], undefined);
  const session = headers["x-parallel-session-id"];
  assert.match(session, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i);
  assert.deepEqual(JSON.parse(init.body), {
    jsonrpc: "2.0", id: 1, method: "tools/call",
    params: { name: "web_search", arguments: { objective: query, search_queries: [query], session_id: session } },
  });
});

test("PWEB-001 SSE 跨块读取，忽略通知，解析文本块，拿到结果后关闭流", async () => {
  const text = JSON.stringify(rpc.result.structuredContent);
  const message = { ...rpc, result: { content: [{ type: "text", text: "合成提示" }, { type: "text", text }] } };
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      const bytes = new TextEncoder().encode(
        ': keepalive\r\n\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n' +
        `event: message\r\ndata: ${JSON.stringify(message)}\r\n\r\n`);
      const split = bytes.findIndex((byte) => byte > 127) + 1;
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
    },
    cancel() { cancelled = true; },
  });
  const fetch = async () => new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8" } });
  assert.deepEqual(await parallelBackend.search({ query, entry, fetch, maxResults: 1 }), { sources });
  assert.equal(cancelled, true);
});

test("PWEB-001/FB-001 停用时跳过，明确空结果、工具报错、限流时降级到下一条", async (t) => {
  for (const [enabled, response] of [
    [false, { body: rpc }],
    [true, { body: { ...rpc, result: { structuredContent: { results: [] } } } }],
    [true, { body: { ...rpc, result: { isError: true, content: [{ type: "text", text: query }] } } }],
    [true, { status: 429, body: query }],
  ]) {
    const { fetch, provider } = setup(t, response, enabled);
    const out = await provider.search({ query });
    assert.equal(out.sources[0].url, "https://docs-one.host.test/api/reference?src=bing-fixture");
    assert.equal(fetch.count("/mcp"), Number(enabled));
    assert.equal(fetch.count("/search?"), 1);
  }
});

test("PWEB-001/FB-004 仅明确的空数组视为无结果", async () => {
  for (const results of [[], null, [{ url: "file:///invalid" }]]) {
    const body = { ...rpc, result: { structuredContent: { results } } };
    const fetch = createFakeFetch({ default: { status: 200, body } });
    const pending = parallelBackend.search({ entry, query, fetch });
    if (results?.length === 0) assert.deepEqual(await pending, { sources: [] });
    else await assert.rejects(pending, { code: ENTRY_CODES.BAD_RESPONSE });
  }
});

test("PWEB-001/FB-005 失败分类，不回显查询或响应", async () => {
  const secret = `合成上游正文 ${query}`;
  for (const [status, body, code] of [
    [403, secret, ENTRY_CODES.CREDENTIALS],
    [402, secret, ENTRY_CODES.QUOTA],
    [429, secret, ENTRY_CODES.RATE_LIMITED],
    [429, "insufficient_quota", ENTRY_CODES.QUOTA],
    [400, secret, ENTRY_CODES.CHANNEL_LIMIT],
    [503, secret, ENTRY_CODES.BAD_RESPONSE],
    [200, secret, ENTRY_CODES.BAD_RESPONSE],
    [200, { ...rpc, id: 2 }, ENTRY_CODES.BAD_RESPONSE],
    [200, { jsonrpc: "2.0", id: 1, error: { code: -32603, message: secret } }, ENTRY_CODES.BAD_RESPONSE],
    [200, { ...rpc, result: { isError: true, content: [{ type: "text", text: secret }] } }, ENTRY_CODES.BAD_RESPONSE],
    [200, { ...rpc, padding: "x".repeat(MAX_RESPONSE_BYTES) }, ENTRY_CODES.BAD_RESPONSE],
  ]) {
    const fetch = createFakeFetch({ default: { status, body } });
    await assert.rejects(parallelBackend.search({ entry, query, fetch }), (err) => {
      assert.equal(err.code, code);
      assert.doesNotMatch(err.stack, /合成查询|合成上游正文/);
      return true;
    });
    assert.equal(fetch.count(), 1);
  }
});

test("PWEB-001/FB-003 预算到期与宿主取消均中断挂起的响应体", async () => {
  for (const timeout of [true, false]) {
    const clock = createControlledClock();
    const host = new AbortController();
    let cancelled = false;
    const fetch = async () => new Response(new ReadableStream({ cancel() { cancelled = true; } }));
    const pending = parallelBackend.search({ query, entry, fetch, clock, budgetMs: 50, signal: host.signal });
    await flush();
    if (timeout) clock.advance(50);
    else host.abort();
    await assert.rejects(pending, timeout ? { code: ENTRY_CODES.TIMEOUT } : { name: "AbortError" });
    assert.equal(cancelled, true);
    assert.deepEqual(clock.pending(), []);
  }
});
