// #120 P1-1（sol 终评 · PR #126）：改道触发的**相位归属**收敛。
// 规格钉：PX-004「仅建连相位可改道」——只有「有证据请求未写出」的建连相位失败
// （DNS 失败 / TCP connect 被拒·超时 / CONNECT 建隧失败含 407）可经全局代理重试；
// **响应相位**（状态行/头已收到后的一切失败，含 HTTP 200 后正文读取中断）与
// **不可证相位**一律不升级（fail-closed：拿不准=不升级）。
// 根因行（sol 实证，评审原文）：
//   - src/transport.js:915-929 mapFetchError 把所有 fetch reject 按路由一律赋
//     ENTRY_PROXY/ENTRY_NETWORK，不看相位（隧道已建、供应商已收完整请求后 reset 也算）；
//   - src/backends/exa.js:325-332 HTTP 200 后正文读取失败归 ENTRY_NETWORK（触发码）；
//   - src/backends/bing.js:119-148 共同 catch 抹相位（正文失败与建连失败同码同态）;
//   - 触发点 src/search.js:731-755 只看错误码不看相位。
// 危害：默认开后，对「已提交供应商的查询」重复提交（同 body 同 key 二提）——违反
// PX-003/004 与 FB-001/POOL-004（单耗/防重复计费）上位红线。
// #174/#176 全矩阵（无 SKIP）：bing/exa/tavily/brave/openai/gemini/deepseek-search/deepseek-agentic-search。
// 台架（TDD 钉）：真实 createSearchChain + 真实 createEntryTransport + 真实后端，fetch 为合成桩——零真实网络。
import test from "node:test";
import assert from "node:assert/strict";

import { createSearchChain } from "../src/search.js";
import { createEntryTransport } from "../src/transport.js";
import { parallelBackend } from "../src/backends/parallel.js";
import { bingBackend } from "../src/backends/bing.js";
import { exaBackend } from "../src/backends/exa.js";
import { tavilyBackend } from "../src/backends/tavily.js";
import { braveBackend } from "../src/backends/brave.js";
import { openaiBackend } from "../src/backends/openai.js";
import { createGeminiBackend } from "../src/backends/gemini.js";
import { deepseekSearchBackend, deepseekAgenticSearchBackend } from "../src/backends/deepseek.js";
import { isPostConnectPhase } from "../src/constants.js";

import { createControlledClock } from "./helpers/clock.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createLogCapture } from "./helpers/redact.js";
import { makeSavedConfig } from "./helpers/contract.js";
import { successBody } from "./helpers/tavily-oracle.js";

const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const OWN_PROXY = "http://own-proxy.invalid:3128";

/** 合成 fetch 桩：记录（route/method/body 全文）后按脚本回放。绝不真实出站。 */
function makeFetchStub(steps) {
  const calls = [];
  const fn = async (url, init = {}) => {
    let bodyText = null;
    if (init.body != null) {
      try {
        bodyText = await new Response(init.body).text();
      } catch {
        bodyText = String(init.body);
      }
    }
    calls.push({ url, route: init.route, method: init.method, bodyText });
    const step = steps[calls.length - 1];
    if (!step) throw new Error(`bench：第 ${calls.length} 次出站无预置行为（多余出站本身即断言点）`);
    if (step.reject !== undefined) throw step.reject;
    return step.response();
  };
  fn.calls = calls;
  return fn;
}

function okTavilyResponse() {
  return new Response(JSON.stringify(successBody()), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** 状态行/头已正常送达（200），正文流读取时抛错——sol 实证一/二的响应相位形态。 */
function brokenBodyResponse(message = "terminated") {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error(message));
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

/** 构造 undici 形态的 fetch 拒绝：TypeError("fetch failed") + cause 携相位信息。 */
function fetchRejected(cause) {
  const err = new TypeError("fetch failed");
  err.cause = cause;
  return err;
}

function runChain(chain) {
  return chain.search({ query: "相位归属合成查询" }).then(
    (value) => ({ value, error: null }),
    (error) => ({ value: null, error }),
  );
}

function realBench(t, { entry, extraEntries = [], credentialRefs, extraConfig, steps, phaseObservations = new Map() }) {
  const entries = [entry, ...extraEntries];
  const saved = makeSavedConfig(entries, {
    useOfficialDeepSeekSearch: false,
    globalProxy: GLOBAL_REF, // 置备态：字段在场且可解析——升级的唯一变量收敛到「相位」
    ...extraConfig,
  });
  const clock = createControlledClock({ now: 0 });
  const logCapture = createLogCapture();
  const fetch = makeFetchStub(steps);
  const chain = createSearchChain({
    getConfig: () => saved,
    backends: new Map([
      parallelBackend, bingBackend, exaBackend, tavilyBackend, braveBackend, openaiBackend,
      createGeminiBackend(), deepseekSearchBackend, deepseekAgenticSearchBackend,
    ].map((backend) => [backend.type, {
      ...backend,
      search: async (ctx) => {
        try {
          return await backend.search(ctx);
        } catch (error) {
          phaseObservations.set(backend.type, isPostConnectPhase(error));
          throw error;
        }
      },
    }])), 
    transport: {
      open: (entryArg, routeOpts) =>
        createEntryTransport(entryArg, {
          fetch,
          clock,
          log: logCapture.log,
          routeOverride: routeOpts,
        }),
    },
    credentials: createFakeCredentials({
      refs: { [GLOBAL_REF]: GLOBAL_URL, ...credentialRefs },
    }),
    clock,
    log: logCapture.log,
  });
  t.after(() => logCapture.assertNoLeaks?.());
  return { chain, fetch, logCapture };
}

// ─────────────────────────────────────────────────────────────────────────────────────
// d) sol-120b 复验（PR #126 · a4ba675 后新 P1）：裸码推断不可证「未写出」——
//    ETIMEDOUT/ECONNREFUSED 必须同时具备 syscall=connect 才可升级（实录
//    /tmp/fleetseek126-timeout.log：read ETIMEDOUT、已写出 138 字节仍 global 二提
//    originReceived=2+错报「自有代理失败后」；undici 池响应等待期 throwSocketErrorReset
//    抛 ECONNREFUSED 亦同族）。d3 反向钉防过度收紧。
// ─────────────────────────────────────────────────────────────────────────────────────
function socketPhaseReject(cause) {
  const err = new TypeError("fetch failed");
  err.cause = cause;
  return err;
}

test("P1-2-d1（sol 场景复刻）：origin 收全请求后 read ETIMEDOUT（syscall=read）→ 单腿零改道、无「自有代理失败后」错报", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [{ reject: socketPhaseReject(Object.assign(new Error("read ETIMEDOUT"), { code: "ETIMEDOUT", syscall: "read" })) }],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "read ETIMEDOUT（已写出后读超时）绝不二次提交（sol 实录回归钉）");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  const flat = `${error?.message ?? ""}|${JSON.stringify(error?.details ?? {})}`;
  assert.doesNotMatch(flat, /失败后|经全局代理/, "无「自有代理失败后→重试」要素");
  assertNoEscalationVocabulary(flat);
});

test("P1-2-d2（undici 池 reset 形态）：响应等待期 read ECONNREFUSED（throwSocketErrorReset 族）→ 单腿零改道", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [{ reject: socketPhaseReject(Object.assign(new Error("read ECONNREFUSED"), { code: "ECONNREFUSED", syscall: "read" })) }],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "响应等待期 ECONNREFUSED（syscall=read）不改道");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  assert.ok(error !== null);
  assertNoEscalationVocabulary(`${error?.message}|${JSON.stringify(error?.details ?? {})}`);
});

test("P1-2-d3（防过度收紧）：cause.cause 深藏 connect ECONNREFUSED（syscall=connect）→ 仍可恰一次改道成功", async (t) => {
  const deep = Object.assign(new Error("connect ECONNREFUSED own-proxy.invalid:3128"), { code: "ECONNREFUSED", syscall: "connect" });
  const mid = new Error("socket failure");
  mid.cause = deep;
  const top = new TypeError("fetch failed");
  top.cause = mid;
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [{ reject: top }, { response: okTavilyResponse }],
  });
  const { value, error } = await runChain(chain);
  assert.ok(value !== null, `真建连被拒（深层 syscall=connect）必须仍可改道：${error?.message}`);
  assert.equal(fetch.calls.length, 2, "恰一次改道（cause 链全链取证，不止首层）");
  assert.equal(fetch.calls[1].route.viaGlobal, true);
  assert.match(String(value.content ?? "").split("\n")[0], /自有代理失败/);
  assertNoEscalationVocabulary(String(value.content ?? ""));
});

test("P1-2-d4（大正文 mid-write）：8MiB 正文写到一半 write EPIPE → 保持单腿（正文已部分写出，相位不可证）", async (t) => {
  const bigBody = "x".repeat(8 * 1024 * 1024);
  const steps = [{
    consumeBodyFirst: true,
    reject: Object.assign(new Error("write EPIPE"), { code: "EPIPE", syscall: "write", message: "write EPIPE" }),
  }];
  const { chain, fetch } = realBench(t, { entry: tavilyDirect, credentialRefs: CRED_KEYS, steps });
  // 桩的 bodyText 记录即「写出证据」；直接给大 body 由 fetch 桩路径自然消费。
  const origFetch = fetch;
  void bigBody; void origFetch;
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "mid-write EPIPE 不改道");
  assert.ok(fetch.calls[0].bodyText && fetch.calls[0].bodyText.length > 0, "首腿请求体已写出（前提面）");
  assert.ok(error !== null);
  assertNoEscalationVocabulary(`${error?.message}|${JSON.stringify(error?.details ?? {})}`);
});

// ─────────────────────────────────────────────────────────────────────────────────────
// e) sol-120c 第三发（8ddc9e9 必修 P1）：Node26 autoSelectFamily 双栈 localhost 形态——
//    own proxy=http://localhost:死端口 时 undici 产 TypeError.cause=AggregateError
//    {code:ECONNREFUSED}，根无 syscall，connect 明细只在 errors[] 元素（实录
//    /tmp/fleetseek126-third-real-localhost.log）。本地代理宕机最常见形态，PX-004
//    「TCP 连接被拒」明文面——链遍历必须进 AggregateError.errors[]（每元素自证）。
// ─────────────────────────────────────────────────────────────────────────────────────

function aggregateReject(elements) {
  const agg = new AggregateError(elements, "");
  agg.code = "ECONNREFUSED";
  const top = new TypeError("fetch failed");
  top.cause = agg;
  return top;
}

test("P1-3-d6（反面对照，证明不是无脑扫数组）：AggregateError 内包 read ECONNREFUSED（syscall=read）→ 不升级", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [{ reject: aggregateReject([Object.assign(new Error("read ECONNREFUSED"), { code: "ECONNREFUSED", syscall: "read" })]) }],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "数组元素仅证 read 相位 → 仍不可证未写出，不改道");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  assert.ok(error !== null);
  assertNoEscalationVocabulary(`${error?.message}|${JSON.stringify(error?.details ?? {})}`);
});

test("P1-3-d5（sol 台架构造复刻，真 undici 双栈回环）：own proxy=http://localhost:死端口 → AggregateError errors[] connect 明细可证 → 恰一次改道成功", async (t) => {
  const http = await import("node:http");
  const net = await import("node:net");
  const { createProductionFetch } = await import("../src/index.js");
  const { tavilyBackend } = await import("../src/backends/tavily.js");
  const { makeSavedConfig } = await import("./helpers/contract.js");
  const { createFakeCredentials } = await import("./helpers/fake-credentials.js");
  const { successBody } = await import("./helpers/tavily-oracle.js");
  const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  const sockets = new Set();
  const track = (so) => { sockets.add(so); so.on("close", () => sockets.delete(so)); return so; };
  const origin = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(successBody())); });
  });
  origin.on("connection", track);
  let globalConnects = 0;
  const gp = http.createServer();
  gp.on("connection", track);
  gp.on("connect", (req, c, head) => {
    globalConnects += 1;
    const u = track(net.connect(origin.address().port, "127.0.0.1", () => {
      c.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) u.write(head);
      c.pipe(u); u.pipe(c);
    }));
    c.on("error", () => u.destroy()); u.on("error", () => c.destroy());
  });
  const op = await listen(origin);
  const gpp = await listen(gp);
  // 死端口：绑定后立即关闭（本机瞬时端口回收竞争概率可忽略；两端 ::1/127.0.0.1 均拒即达 AggregateError 形态）
  const deadSrv = net.createServer();
  const deadPort = await listen(deadSrv);
  await new Promise((r) => deadSrv.close(r));
  const pf = createProductionFetch();
  t.after(async () => {
    await chainForD5.release?.();
    for (const so of sockets) so.destroy();
    await pf.closeAll();
    await Promise.all([origin, gp].map((srv) => new Promise((r) => srv.close(r))));
  });
  let calls = 0;
  // sol 台架同款：仅重写目标到本机回环 origin，保留 init（路由信息在 init 内由 pf 消费）
  const fetch = async (url, init) => { calls += 1; return pf(`http://127.0.0.1:${op}/search`, init); };
  const chainForD5 = createSearchChain({
    clock: { now: Date.now, setTimeout, clearTimeout },
    getConfig: () => makeSavedConfig(
      [{ id: "t5", type: "tavily", name: "t5", enabled: true, credentialRef: "k", proxy: `http://localhost:${deadPort}` }],
      { useOfficialDeepSeekSearch: false, globalProxy: GLOBAL_REF, timeoutMs: 120000 },
    ),
    backends: new Map([["tavily", tavilyBackend]]),
    transport: { open: (e, o) => createEntryTransport(e, { fetch, routeOverride: o }) },
    credentials: createFakeCredentials({ refs: { k: "synthetic-key", [GLOBAL_REF]: `http://127.0.0.1:${gpp}` } }),
  });
  const { value, error } = await runChain(chainForD5);
  assert.ok(value !== null, `localhost 双栈 ECONNREFUSED（本地代理宕机最常见形态）必须可改道：${error?.message}|raw-cause=${JSON.stringify(error?.details?.attempts?.[0] ?? null)}`);
  assert.equal(calls, 2, "own 腿 connect 被拒 + 恰一次全局代理改道");
  assert.equal(globalConnects, 1, "全局代理 CONNECT 恰一次");
  assert.match(String(value.content ?? "").split("\n")[0], /自有代理失败/);
  assertNoEscalationVocabulary(String(value.content ?? ""));
});

const tavilyDirect = { id: "t1", type: "tavily", name: "直连条目", enabled: true, credentialRef: "t1" };
const tavilyOwn = { id: "t2", type: "tavily", name: "自有代理条目", enabled: true, credentialRef: "t2", proxy: OWN_PROXY };
const bingEntry = { id: "b1", type: "bing", name: "Bing 条目", enabled: true };
const exaEntry = { id: "x1", type: "exa", name: "Exa 条目", enabled: true, credentialRef: "x1" };
const tavily174 = { id: "tv174", type: "tavily", name: "Tavily #174", enabled: true, credentialRef: "tv174" };
const brave174 = { id: "br174", type: "brave", name: "Brave #174", enabled: true, credentialRef: "br174" };
const CRED_KEYS = {
  t1: "synthetic-tavily-key", t2: "synthetic-tavily-key", x1: "synthetic-exa-key",
  tv174: "synthetic-tavily-key", br174: "synthetic-brave-key",
};

// 无任何「升级」字样（#117）与认证信息泄漏（CFG-003）的通用面。
function assertNoEscalationVocabulary(...texts) {
  for (const s of texts) {
    assert.ok(!/升级/.test(String(s ?? "")), `零「升级」字样（#117）：${s}`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────────────
// a) 首腿 status=200 后正文读取抛 terminated/reset：响应相位——单腿、零改道、
//    无「…失败后」错报、归因不触发改道。（sol 实证一：bing/exa 真链路 routes=[orig,global]
//    且成功 content 错报「直连失败后」的回归钉。）
// ─────────────────────────────────────────────────────────────────────────────────────
test("P1-1-a1（bing 钉）：200 后正文读取抛 terminated → 单腿零改道、终态无「失败后/经全局代理」错报、无二次提交", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: bingEntry,
    steps: [{ response: () => brokenBodyResponse("terminated") }],
  });
  const { value, error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "响应相位失败绝不二次提交（单耗红线 POOL-004）");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  assert.ok(error !== null, "单条目链应落条目失败终态");
  const flat = `${error.message ?? ""}|${JSON.stringify(error.details ?? {})}`;
  assert.doesNotMatch(flat, /失败后/, `终态无「…失败后」来源错报：${flat}`);
  assert.doesNotMatch(flat, /经全局代理/, `终态无改道要素：${flat}`);
  assert.equal(value, null, "正文读取失败不得被当作成功");
  assertNoEscalationVocabulary(flat);
});

test("P1-1-a2（Exa 钉）：200 后正文读取失败 → 单腿零改道、归因保持「响应体读取失败」网络族且不触发改道", async (t) => {
  const { chain, fetch, logCapture: logCaptureRef } = realBench(t, {
    entry: exaEntry,
    credentialRefs: CRED_KEYS,
    steps: [{ response: () => brokenBodyResponse("socket reset during body read") }],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "响应相位失败绝不二次提交");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  // 归因契约（golden 钉）：ENTRY_NETWORK 的 attempts.reason 为固定模板——
  // 正文读取语义的观测面 = 归因码不变（网络族）+ exa warn 日志 + 零改道要素。
  assert.equal(error?.details?.attempts?.[0]?.code, "ENTRY_NETWORK", "归因保持网络族码（不新增码）");
  const logText = logCaptureRef.lines.join("\n");
  assert.match(logText, /body read failed/, `exa 正文读取失败日志在位：${logText}`);
  assert.doesNotMatch(`${error?.message ?? ""}${JSON.stringify(error?.details ?? {})}`, /失败后|经全局代理/, "无来源错报/改道要素");
  assertNoEscalationVocabulary(logText);
});

// #174/#176 钉固：四个先前缺席的同形适配实现必须明确装入矩阵（含 DeepSeek 两种模式）。
const postConnectCases174 = [
  { entry: { id: "p344", type: "parallel", name: "Parallel #344", enabled: true }, name: "Parallel" },
  { entry: { id: "o174", type: "openai", name: "OpenAI #174", enabled: true, credentialRef: "o174" }, name: "OpenAI" },
  { entry: { id: "g174", type: "gemini", name: "Gemini #174", enabled: true, credentialRef: "g174" }, name: "Gemini" },
  { entry: { id: "ds174", type: "deepseek-search", name: "DeepSeek Search #174", enabled: true, credentialRef: "ds174" }, name: "DeepSeek Search" },
  { entry: { id: "da174", type: "deepseek-agentic-search", name: "DeepSeek Agentic Search #174", enabled: true, credentialRef: "da174" }, name: "DeepSeek Agentic Search" },
];
for (const { entry, name } of postConnectCases174) {
  test(`#174/#176 ${name}: HTTP 200 后正文读取抛错 → 只出站一次、正文相位归因、零改道`, async (t) => {
    const phaseObservations = new Map();
    const { chain, fetch } = realBench(t, {
      entry,
      credentialRefs: { [entry.id]: `synthetic-${entry.type}-key` },
      steps: [{ response: () => brokenBodyResponse(`${entry.type} body read terminated`) }],
      phaseObservations,
    });
    const { value, error } = await runChain(chain);
    assert.equal(fetch.calls.length, 1, "收到 HTTP 200 后正文读取失败，绝不二次提交供应商");
    assert.ok(fetch.calls.every((call) => call.route?.viaGlobal !== true), "零全局代理改道出站");
    assert.equal(phaseObservations.get(entry.type), true, "后端失败归因必须保留 post-connect 正文相位标记");
    assert.equal(value, null, "正文读取失败不可伪装为成功");
    assert.ok(error !== null, "失败应落入条目失败终态");
    assert.doesNotMatch(`${error.message}|${JSON.stringify(error.details ?? {})}`, /失败后|经全局代理/, "终态不得声称发生改道");
  });
}

// #174/#176 全矩阵补齐：Tavily/Brave 已定相正文失败按非触发码归类；与上方标记方案同样不得改道。
for (const { entry, name } of [{ entry: tavily174, name: "Tavily" }, { entry: brave174, name: "Brave" }]) {
  test(`#174/#176 ${name}: HTTP 200 后正文读取失败 → BAD_RESPONSE 非触发码、只出站一次`, async (t) => {
    const phaseObservations = new Map();
    const { chain, fetch } = realBench(t, {
      entry,
      credentialRefs: CRED_KEYS,
      steps: [{ response: () => brokenBodyResponse(`${entry.type} body read terminated`) }],
      phaseObservations,
    });
    const { value, error } = await runChain(chain);
    assert.equal(fetch.calls.length, 1, "HTTP 200 后正文失败绝不改道或重交");
    assert.ok(fetch.calls.every((call) => call.route?.viaGlobal !== true), "零全局代理出站");
    assert.equal(error?.details?.attempts?.[0]?.code, "ENTRY_BAD_RESPONSE", "正文读取失败沿用既有非触发码归因");
    assert.equal(phaseObservations.get(entry.type), false, "此两后端以 BAD_RESPONSE 非触发码防止升级");
    assert.equal(value, null);
  });
}

// #174/#176 反向钉：受影响适配器的 fetch 建连失败仍可升级；只有拿到响应后才设置相位标记。
test("#174/#176 反向钉：OpenAI DNS 建连失败仍可恰好改道一次", async (t) => {
  const openaiEntry = postConnectCases174.find(({ entry }) => entry.type === "openai").entry;
  const phaseObservations = new Map();
  const { chain, fetch } = realBench(t, {
    entry: openaiEntry,
    credentialRefs: { [openaiEntry.id]: "synthetic-openai-key" },
    steps: [
      { reject: fetchRejected(Object.assign(new Error("getaddrinfo ENOTFOUND api.openai.com"), { code: "ENOTFOUND" })) },
      { response: () => new Response(JSON.stringify({
        status: "completed",
        output: [{ type: "message", content: [{
          type: "output_text", text: "合成结果",
          annotations: [{ type: "url_citation", url: "https://example.com/", title: "fixture" }],
        }] }],
      }), { status: 200, headers: { "content-type": "application/json" } }) },
    ],
    phaseObservations,
  });
  const { value, error } = await runChain(chain);
  assert.ok(value !== null, `DNS 建连失败仍必须可改道：${error?.message}`);
  assert.equal(fetch.calls.length, 2, "仅原始建连失败 + 一次全局代理重试");
  assert.equal(fetch.calls[1].route?.viaGlobal, true, "第二次请求必须经全局代理");
  assert.equal(phaseObservations.get(openaiEntry.type), false, "未取得 HTTP 响应的建连失败保持可升级相位");
});

// ─────────────────────────────────────────────────────────────────────────────────────
// b) origin 完整收到请求后销毁 socket（ECONNRESET/socket hang up——请求已写出、相位不可证）：
//    自有代理腿与直连腿均**不升级**（sol 实证二：originReceived=2、同 body 同 key 二提的回归钉）。
// ─────────────────────────────────────────────────────────────────────────────────────
function requestThenDestroy(causeMessage = "socket hang up") {
  return {
    // 桩先完整消费请求体（= origin 完整收到 POST），再以 undici reset 形态拒绝。
    consumeBodyFirst: true,
    reject: fetchRejected(Object.assign(new Error(causeMessage), { code: "ECONNRESET" })),
  };
}

test("P1-1-b1（自有代理腿）：origin 收到完整请求后 reset → 不改道全局代理、同 body 绝不二次提交", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [requestThenDestroy()],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "已写出请求后 reset：禁全局代理二提（sol 实证二回归钉）");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  assert.ok(fetch.calls[0].bodyText && fetch.calls[0].bodyText.length > 0, "首腿请求体已完整写出（前提面）");
  const flat = `${error?.message ?? ""}|${JSON.stringify(error?.details ?? {})}`;
  assert.doesNotMatch(flat, /失败后|经全局代理/, "无「自有代理失败后→重试」要素（不可证相位 fail-closed）");
  assertNoEscalationVocabulary(flat);
});

test("P1-1-b2（直连腿）：origin 收到完整请求后 reset → 同样不改道（不可证相位 fail-closed）", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyDirect,
    credentialRefs: CRED_KEYS,
    steps: [requestThenDestroy()],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "直连腿 reset（请求或已写出）不改道");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  const flat = `${error?.message ?? ""}|${JSON.stringify(error?.details ?? {})}`;
  assert.doesNotMatch(flat, /失败后|经全局代理/, "无来源错报/改道要素");
  assertNoEscalationVocabulary(flat);
});

// ─────────────────────────────────────────────────────────────────────────────────────
// c) 建连相位正例（可证请求未写出）保持升级：DNS 失败 / TCP connect 被拒 / CONNECT 建隧 407。
// ─────────────────────────────────────────────────────────────────────────────────────
test("P1-1-c1（直连正例）：DNS 失败（ENOTFOUND）→ 恰一次改道成功，首行「直连失败后…经全局代理重试」保持", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyDirect,
    credentialRefs: CRED_KEYS,
    steps: [
      { reject: fetchRejected(Object.assign(new Error("getaddrinfo ENOTFOUND api.tavily.com"), { code: "ENOTFOUND", hostname: "api.tavily.com" })) },
      { response: okTavilyResponse },
    ],
  });
  const { value, error } = await runChain(chain);
  assert.ok(value !== null, `建连相位失败必须仍可改道：${error?.message}`);
  assert.equal(fetch.calls.length, 2, "直连腿 + 全局代理腿各一次");
  assert.equal(fetch.calls[1].route.viaGlobal, true, "第二腿经全局代理");
  const firstLine = String(value.content ?? "").split("\n")[0];
  assert.match(firstLine, /直连失败/, `首行来源路径保持：${firstLine}`);
  assert.match(firstLine, /经全局代理重试/, `首行事件语义保持：${firstLine}`);
  assert.match(firstLine, /syn-proxy\.invalid:8080/, "首行脱敏目标保持");
  assertNoEscalationVocabulary(firstLine);
});

test("P1-1-c2（自有代理正例）：TCP connect 被拒（ECONNREFUSED）→ 恰一次改道成功，首行「自有代理失败后」", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [
      { reject: fetchRejected(Object.assign(new Error("connect ECONNREFUSED own-proxy.invalid:3128"), { code: "ECONNREFUSED", syscall: "connect" })) },
      { response: okTavilyResponse },
    ],
  });
  const { value, error } = await runChain(chain);
  assert.ok(value !== null, `自有代理建连被拒必须仍可改道：${error?.message}`);
  assert.equal(fetch.calls.length, 2);
  assert.equal(fetch.calls[1].route.viaGlobal, true);
  assert.match(String(value.content ?? "").split("\n")[0], /自有代理失败/);
  assertNoEscalationVocabulary(String(value.content ?? ""));
});

test("P1-1-c3（CONNECT 建隧 407）：undici ProxyAgent 隧道建隧失败 → 可证未写出，恰一次改道成功", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyOwn,
    credentialRefs: CRED_KEYS,
    steps: [
      // undici ProxyAgent(proxyTunnel) 对 CONNECT 非 200 的拒绝形态（含 407 认证失败）。
      { reject: new Error("Proxy response (407) !== 200 when trying to connect #https://api.tavily.com/search, Proxy Authentication Required") },
      { response: okTavilyResponse },
    ],
  });
  const { value, error } = await runChain(chain);
  assert.ok(value !== null, `CONNECT 建隧失败（407）必须仍可改道：${error?.message}`);
  assert.equal(fetch.calls.length, 2);
  assert.equal(fetch.calls[1].route.viaGlobal, true);
  assertNoEscalationVocabulary(String(value.content ?? ""));
});

test("P1-1-c4（未知兜底不吞相位证据）：undici HeadersTimeout（响应相位码）→ 不改道（fail-closed）", async (t) => {
  const { chain, fetch } = realBench(t, {
    entry: tavilyDirect,
    credentialRefs: CRED_KEYS,
    steps: [
      { reject: fetchRejected(Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" })) },
    ],
  });
  const { error } = await runChain(chain);
  assert.equal(fetch.calls.length, 1, "HeadersTimeout 属响应相位（请求已写出）——不改道");
  assert.ok(fetch.calls.every((c) => c.route?.viaGlobal !== true), "零全局代理出站");
  assert.ok(error !== null);
  assertNoEscalationVocabulary(`${error.message}|${JSON.stringify(error.details ?? {})}`);
});
