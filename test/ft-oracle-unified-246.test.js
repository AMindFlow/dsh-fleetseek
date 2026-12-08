// #246（#221）统一条目 / 共 key / 双提取商矩阵。来源（#244 规格包 bf9de86 + #247 基线 0f2ad4f）：
//   firecrawl.md FC-001/FC-002/FC-004；fetch-takeover.md FT-007/FT-008 修订注（DR-5 实测口径）；
//   config-write-gate.md CFG-002/CFG-W-003 修订注；fetch-v040-oracle.md A2/A5/A7/A8/A9 + §3 legacy 矩阵。
// #176 钉固纪律：矩阵逐格枚举、未覆盖格显式 SKIP 注理由、注释标来源条款反查。
// 观测面：normalizeConfig 派生视图、writeConfig 写盘（fake-host settingsPort）、
//   Config["~standard"].validate 写闸、fake-fetch 出站头/体、WebError 码 + details.attempts 诊断。
// 零出站底线：fake-fetch default:"never"——未声明路由的出站 = 全局硬失败（FT-009 无出站门同面）；
//   G1 静态源扫覆盖见 ft-oracle-no-outbound.test.js（本文件不引入真实域名字面量：端点经适配层
//   导出常量引用，FC-004 卫生纪律——真实端点域只准出现在 src 生产源）。
import test from "node:test";
import assert from "node:assert/strict";
import * as constants from "../src/constants.js";
import { ENDPOINT as FC_ENDPOINT } from "../src/fetch/vendors/firecrawl-scrape.js";
import { ENDPOINT as TAV_ENDPOINT } from "../src/fetch/vendors/tavily-extract.js";
import { normalizeConfig, writeConfig, checkFetchWriteGate } from "../src/config.js";
import { tryImportSrc } from "./helpers/impl.js";
import { createControlledClock } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_KEY } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createFakeHost } from "./helpers/fake-host.js";
import { mountFetch, makeFetchConfig, assertFetchResultShape } from "./helpers/fetch-oracle.js";
import { FIXTURE_NAMES, loadFixture } from "./helpers/fixtures.js";

const URL_PUBLIC = "https://pub.example.com/docs"; // G1 放行域（example.com）
const { ENTRY_CODES } = constants;
const UPSTREAM = constants.CHAIN_CODES.UPSTREAM_FAILURES;
const KEY_T = SYNTHETIC_KEY("tav-shared");
const KEY_F = SYNTHETIC_KEY("fc-shared");

/** 搜索条目（九类型目录合法形，#247 基线）。 */
function searchEntry(id, type, over = {}) {
  return { id, type, name: `${id} search`, enabled: true, ...over };
}
/** legacy fetchEntries 行（写闸合法形）。 */
function legacyEntry(over = {}) {
  return { id: "fe-1", type: "tavily-extract", name: "Legacy Tavily", enabled: true, credentialRef: "LEGACY-REF", ...over };
}
function fcEntry(over = {}) {
  return { id: "fc-1", type: "firecrawl-scrape", name: "Legacy Firecrawl", enabled: true, credentialRef: "FC-REF", ...over };
}

/** 链面装载：search entries（含 useForFetch）+ legacy fetchEntries 双输入；兜底腿默认关（逐格显式开）。 */
async function gate({ searchEntries = [], fetchEntries, env = {}, credentials, fetchTakeover = true, fetchOfficialFallback = false } = {}) {
  const res = await tryImportSrc("index.js");
  assert.ok(res.ok, "src/index.js 应可加载");
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const config = makeFetchConfig({
    entries: searchEntries,
    fetchTakeover,
    ...(fetchEntries !== undefined ? { fetchEntries } : {}),
    fetchOfficialFallback,
    allowUnsandboxedPac: true,
  });
  const m = await mountFetch(res.module, config, {
    fetchDeps: {
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      clock,
      env,
      credentials: credentials ?? createFakeCredentials({ refs: {} }),
    },
  });
  assert.ok(m.provider, "fetch provider 必须已注册（FT-001）");
  return { m, fetchFn, clock };
}

const lastAttempt = (err) => err?.details?.attempts?.[err.details.attempts.length - 1] ?? null;
async function fetchFails(g, url = URL_PUBLIC) {
  try {
    await g.m.provider.fetch({ url });
  } catch (err) {
    return err;
  }
  assert.fail("预期拒绝但成功返回");
}

// ── F1 Firecrawl Scrape 适配层格（FC-002 全形态；fixture = firecrawl-scrape-*.json 消费面）────
test("FC-002 F1 成功格：请求形状 {url,formats:[markdown]}+Bearer，终址=metadata.url、sourceURL 禁顶替（A9）", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlSuccess) });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assertFetchResultShape(r, { kind: "text" });
  const call = g.fetchFn.calls[0];
  assert.equal(call.url, FC_ENDPOINT, "FC-001 端点 = /v2/scrape（v2 面）");
  assert.equal(call.method, "POST");
  assert.deepEqual(JSON.parse(call.init.body), { url: URL_PUBLIC, formats: ["markdown"] });
  assert.equal(call.headers.authorization, `Bearer ${KEY_F}`);
  // A9/FC-002：终址取 metadata.url（≠ 请求 URL、≠ sourceURL 回显位——两值都不同以证零顶替）。
  assert.equal(r.url, "https://redirected.example.invalid/final-doc");
  assert.equal(r.statusCode, 200, "FC-002 页面码 data.statusCode");
});

test("FC-002 F1 页面 404 带正文 = 结果（非 2xx 是结果；statusCode 优先厂商页面码）", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlPage404) });
  const r = await g.m.provider.fetch({ url: "https://gone.example.invalid/missing" });
  assertFetchResultShape(r, { kind: "text" });
  assert.equal(r.statusCode, 404, "页面码 404 进结果，不转条目失败");
  assert.ok(String(r.body.content).includes("404 page body"));
});

test("FC-002 F1 额度：HTTP 402 → ENTRY_QUOTA（FC-002 额度类终态；FB-005 归类）", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 402, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlHttp402) });
  const err = await fetchFails(g);
  assert.equal(err.code, UPSTREAM);
  assert.equal(lastAttempt(err).code, ENTRY_CODES.QUOTA);
  assert.match(lastAttempt(err).reason, /402/);
});

test("FC-002 F1 限流：HTTP 429 → ENTRY_RATE_LIMITED", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 429, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlHttp429) });
  const err = await fetchFails(g);
  assert.equal(lastAttempt(err).code, ENTRY_CODES.RATE_LIMITED);
});

test("FC-002 F1 success=false 通用文案 → BAD_RESPONSE，vendor 原文零透传（CFG-003 脱敏）", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlSuccessFalse) });
  const err = await fetchFails(g);
  const att = lastAttempt(err);
  assert.equal(att.code, ENTRY_CODES.BAD_RESPONSE);
  assert.ok(!String(err.message + JSON.stringify(err.details)).includes("Invalid formats parameter"),
    "FC-002：error 文案只作归类判据，诊断面零透传原文");
});

test("FC-002 F1 success=false / data.error 额度与限流语汇 → FB-005 对应归类码", async () => {
  const cases = [
    [{ success: false, error: "Insufficient credits for this workspace" }, ENTRY_CODES.QUOTA],
    [{ success: false, error: "rate_limit exceeded, slow down" }, ENTRY_CODES.RATE_LIMITED],
    [{ data: { error: "quota exhausted" } }, ENTRY_CODES.QUOTA],
    [{ data: { error: "Too many requests, throttled" } }, ENTRY_CODES.RATE_LIMITED],
  ];
  for (const [body, code] of cases) {
    const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
    g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body });
    const err = await fetchFails(g);
    assert.equal(lastAttempt(err).code, code, JSON.stringify(body));
  }
});

test("FC-002 F1 缺终址 = 协议违例（P0⑥）：gateStage=protocol、禁 reqUrl 顶替、正文零透传", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlNoFinalUrl) });
  const err = await fetchFails(g);
  assert.equal(err.code, "WEB_PROVIDER_ERROR");
  assert.equal(err.details.gateStage, "protocol");
  assert.match(err.message, /^提取商响应缺少最终 URL（协议违例）/);
  assert.ok(!JSON.stringify(err.details).includes("Synthetic body"), "P0⑥：正文零透传");
});

test("FC-002 F1 空正文不得伪造成功（A8 空正文格；与 Tavily 合法空正文语义分界见 F2）", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchFirecrawlEmptyMarkdown) });
  const err = await fetchFails(g);
  assert.equal(lastAttempt(err).code, ENTRY_CODES.BAD_RESPONSE);
  assert.match(lastAttempt(err).reason, /空正文/);
});

test("FC-002 F1 data 缺失 = 形状违例 → BAD_RESPONSE；5xx → NETWORK", async () => {
  const g = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: { success: true } });
  assert.equal(lastAttempt(await fetchFails(g)).code, ENTRY_CODES.BAD_RESPONSE);
  const g2 = await gate({ fetchEntries: [fcEntry()], credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }) });
  g2.fetchFn.when(FC_ENDPOINT).responds({ status: 503, body: "upstream down" });
  assert.equal(lastAttempt(await fetchFails(g2)).code, ENTRY_CODES.NETWORK);
});

test("A9 F1 回报终址私网 = 全闸拒（回报视同不可信输入；正文零透传、兜底腿零拨号）", async () => {
  // 兜底腿开着也必须不兜底（gateStage=reported 优先于 fallback）。
  const g = await gate({
    fetchEntries: [fcEntry()],
    credentials: createFakeCredentials({ refs: { "FC-REF": KEY_F } }),
    fetchOfficialFallback: true,
  });
  g.fetchFn.when(FC_ENDPOINT).responds({
    status: 200,
    body: { success: true, data: { markdown: "leak body", metadata: { url: "http://10.1.2.3/x" } } },
  });
  const err = await fetchFails(g);
  assert.equal(err.code, "WEB_BLOCKED_URL");
  assert.equal(err.details.gateStage, "reported");
  assert.ok(!JSON.stringify(err).includes("leak body"));
  assert.equal(g.fetchFn.calls.length, 1, "仅提取商一跳——本地兜底腿零拨号");
});
