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
import { mountFetch, makeFetchConfig, assertFetchResultShape, FETCH_PROVIDER_ID } from "./helpers/fetch-oracle.js";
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
    // #245（DR-2）注入面翻钉：链路径前置=宿主 web 行钉死 search-chain（本文件全格 fetchTakeover=true
    // 形态）；适配层/凭据/映射断言逐格不动。
    webPin: FETCH_PROVIDER_ID,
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
  assert.equal(r.statusCode, 200, "FC-002 页面码实机主位 metadata.statusCode（#249/#260 fixture 翻正，回落读取路径行为不变）");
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
  // #245 翻钉注（D-FT9/#221 报告⑤）：锚定 ^ 的 message 断言改容 `CODE: ` 前缀（provider 出口
  // 边界嵌码，类族/码值/details 不动）；文案本体锚定不动。
  assert.match(err.message, /^WEB_PROVIDER_ERROR: 提取商响应缺少最终 URL（协议违例）/);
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

// ── F2 Tavily DR-5 实测义务格（FT-008 修订注：回显形/failed_results/空正文合法/限额码）──────
test("FT-008 修订注 F2 DR-5 回显格：results[].url 同值重过闸、无 response_code 回落自身状态", async () => {
  const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  const reqUrl = "https://pub.example.invalid/docs"; // fixture 回显位 = 请求 URL 同值（G1 保留域）
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchTavilyEchoNoPageCode) });
  const r = await g.m.provider.fetch({ url: reqUrl });
  assertFetchResultShape(r, { kind: "text" });
  assert.equal(r.url, reqUrl, "DR-5 实测：Tavily 回显请求 URL（无独立终址回报）——同值重过闸零豁免");
  assert.equal(r.statusCode, 200, "FT-008 修订注：无 response_code → 回落提取商自身 HTTP 状态");
});

test("FT-008 修订注 F2 带页面码格：response_code 在场优先采用（回落次序第一层）", async () => {
  const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchTavilyEchoWithPageCode) });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.statusCode, 200);
});

test("FT-008 修订注 F2 failed_results 命中请求 URL = 条目失败（禁空正文记成功；vendor 文案零透传）", async () => {
  const g = await gate({ fetchEntries: [legacyEntry({ type: "tavily-extract" })], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  const reqUrl = "https://gone.example.invalid/missing";
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchTavilyFailedResults404) });
  const err = await fetchFails(g, reqUrl);
  const att = lastAttempt(err);
  assert.equal(att.code, ENTRY_CODES.BAD_RESPONSE, "failed_results URL 命中：HTTP 200 面上也是失败（官方义务①）");
  assert.ok(!JSON.stringify(err.details).includes("HTTP error 404"), "failed_results[].error 原文零透传（CFG-003）");
});

test("FT-008 修订注 F2 failed_results 非命中不误伤（同响应其他 URL 失败不影响本 URL 成功）", async () => {
  const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  g.fetchFn.when(TAV_ENDPOINT).responds({
    status: 200,
    body: {
      results: [{ url: URL_PUBLIC, raw_content: "ok body" }],
      failed_results: [{ url: "https://other.example.invalid/x", error: "HTTP error 500" }],
    },
  });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "ok body");
});

test("FT-008 修订注 F2 空正文=合法成功（不得伪造正文；与 FC-002 空正文失败语义分界）", async () => {
  const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: loadFixture(FIXTURE_NAMES.fetchTavilyEchoEmptyContent) });
  const r = await g.m.provider.fetch({ url: "https://pub.example.invalid/docs" });
  assertFetchResultShape(r, { kind: "text" });
  assert.equal(r.body.content, "", "无正文场景原样空串——不得伪造正文（②条款），但结果为合法成功");
});

test("FT-008 修订注 F2 限额码 432/433 → ENTRY_QUOTA（Tavily 面与 402 同族）", async () => {
  for (const status of [432, 433]) {
    const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
    g.fetchFn.when(TAV_ENDPOINT).responds({ status, body: "quota" });
    const err = await fetchFails(g);
    assert.equal(lastAttempt(err).code, ENTRY_CODES.QUOTA, `HTTP ${status} 归额度`);
    assert.match(lastAttempt(err).reason, new RegExp(String(status)));
  }
});

test("FT-008 修订注 F2 results 缺失 = 形状违例 → BAD_RESPONSE（缺 results 条目）", async () => {
  const g = await gate({ fetchEntries: [legacyEntry()], credentials: createFakeCredentials({ refs: { "LEGACY-REF": KEY_T } }) });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: { results: [], failed_results: [{ url: "https://other.example.invalid/x", error: "e" }] } });
  const err = await fetchFails(g);
  assert.match(lastAttempt(err).reason, /results/);
});

// ── F4 派生视图与写路（FT-007 修订注 / fetch-v040-oracle §3 / CFG-002 修订注）────────────
test("FT-007 修订注 F4 canonical 视图行：useForFetch===true 原序派生（type 映射/直通引用/enabled 恒真）", () => {
  const out = normalizeConfig({
    entries: [
      searchEntry("t1", "tavily", { credentialRef: "TAV-REF", useForFetch: true }),
      searchEntry("b1", "bing"),
      searchEntry("fc1", "firecrawl", { credentialRef: "FC-REF", useForFetch: true }),
    ],
  });
  assert.deepEqual(out.fetchEntries, [
    { id: "t1", type: "tavily-extract", name: "t1 search", enabled: true, credentialRef: "TAV-REF" },
    // b1 无开关不派生；firecrawl 搜索类型（#247 九类型基线）→ firecrawl-scrape 派生格转正。
    { id: "fc1", type: "firecrawl-scrape", name: "fc1 search", enabled: true, credentialRef: "FC-REF" },
  ]);
});

test("A2/FT-004 修订注 F4 四态正交：搜索关（enabled:false）+ useForFetch:true 仍可 fetch（视图行 enabled 恒真）", () => {
  const out = normalizeConfig({
    entries: [searchEntry("t1", "tavily", { enabled: false, credentialRef: "TAV-REF", useForFetch: true })],
  });
  assert.equal(out.fetchEntries[0].enabled, true, "fetch 腿在位判据 = useForFetch 开关本身，不看搜索 enabled");
});

test("CFG-002 修订注 F4 池首把：credentialRefs 池形态视图取池首（0.4.0 不轮替）", () => {
  const out = normalizeConfig({
    entries: [searchEntry("t1", "tavily", { credentialRefs: ["POOL-A", "POOL-B"], useForFetch: true })],
  });
  assert.equal(out.fetchEntries[0].credentialRef, "POOL-A");
});

test("§3 F4 确定顺序 + 跨数组同 id 独立：canonical 原序在前、legacy 逐条在后、不按 type/ref 隐性去重", () => {
  const out = normalizeConfig({
    entries: [searchEntry("t1", "tavily", { credentialRef: "TAV-REF", useForFetch: true })],
    fetchEntries: [
      legacyEntry({ id: "t1", credentialRef: "L-OLD" }),
      fcEntry({ id: "f1", credentialRef: "FC-OLD" }),
    ],
  });
  assert.deepEqual(out.fetchEntries.map((r) => [r.id, r.type]), [["t1", "tavily-extract"], ["t1", "tavily-extract"], ["f1", "firecrawl-scrape"]],
    "同 id 跨数组独立（诊断分源）；同供应商不合并（废除隐性去重的正钉）");
  assert.equal(out.fetchEntries[1].credentialRef, "L-OLD", "legacy 行保留自身引用");
});

test("CFG-002 修订注 F4 legacy sharedSearchRefs 首层探测挂载（同供应商搜索池首；跨供应商零挂载；同值不挂）", () => {
  const out = normalizeConfig({
    entries: [
      searchEntry("b1", "bing"), // 免 key 无引用供应商不参与
      searchEntry("t9", "tavily", { credentialRef: "TAV-HEAD" }), // 无 useForFetch 也供 first-layer 探测
      searchEntry("f9", "firecrawl", { credentialRef: "FC-HEAD" }),
    ],
    fetchEntries: [
      legacyEntry({ id: "fe-a", credentialRef: "L-OLD" }), // tavily：应挂 TAV-HEAD
      fcEntry({ id: "fe-b", credentialRef: "FC-HEAD" }),   // 与池首同值：不挂（无信息增量）
      legacyEntry({ id: "fe-c", type: "firecrawl-scrape", credentialRef: "FC-OLD" }), // firecrawl：应挂 FC-HEAD
    ],
  });
  const byId = Object.fromEntries(out.fetchEntries.map((r) => [r.id, r]));
  assert.deepEqual(byId["fe-a"].sharedSearchRefs, ["TAV-HEAD"]);
  assert.equal("sharedSearchRefs" in byId["fe-b"], false, "own ref === 池首 → 不挂");
  assert.deepEqual(byId["fe-c"].sharedSearchRefs, ["FC-HEAD"], "共 key 探测按供应商口径，跨供应商零挂载");
});

test("FT-007#3/CFG-004 F4 实体化与读面 legacy 形态零污染：无键不物化；纯 legacy 逐位=盘形", () => {
  const none = normalizeConfig({ entries: [searchEntry("t1", "tavily", { credentialRef: "R" })] });
  assert.equal("fetchEntries" in none, false, "无 legacy 键且无 useForFetch → 视图键不物化");
  const legacyOnly = normalizeConfig({ entries: [], fetchEntries: [legacyEntry()] });
  assert.deepEqual(legacyOnly.fetchEntries, [
    { id: "fe-1", type: "tavily-extract", name: "Legacy Tavily", enabled: true, credentialRef: "LEGACY-REF" },
  ], "纯 legacy（无同供应商搜索条目）视图行与盘形逐位一致（sol87 案2 两闸 deepEqual 基础）");
});

test("FT-007#3 F4 写路永不回写派生行：writeConfig 盘形态恒 legacy-only（含 sharedSearchRefs 绝不上盘）", async () => {
  const host = createFakeHost({ config: makeFetchConfig() });
  const { writeConfig: wc } = await import("../src/config.js");
  await wc(host.settingsPort, {
    entries: [searchEntry("t1", "tavily", { credentialRef: "TAV-REF", useForFetch: true })],
    fetchEntries: [legacyEntry({ credentialRef: "L-OLD" }), fcEntry({ credentialRef: "FC-OLD" })],
  });
  const saved = host.editor.saved();
  assert.equal(saved.entries[0].useForFetch, true, "写路只写 useForFetch 开关");
  assert.deepEqual(saved.fetchEntries.map((r) => r.id), ["fe-1", "fc-1"], "canonical 行 (t1) 绝不入盘");
  assert.equal("sharedSearchRefs" in saved.fetchEntries[0], false, "探测层 = 内存视图物，永不落盘");
});

// ── F5 共 key 解析层序（CFG-002 修订注 / A7 零携带 / R-1 / env·hosted 层）─────────────────
test("A7 F5 canonical 直通格：fetch 腿首层 = 条目自身引用（统一条目模型天然共 key）", async () => {
  const g = await gate({
    searchEntries: [searchEntry("t1", "tavily", { credentialRef: "TAV-REF", useForFetch: true })],
    credentials: createFakeCredentials({ refs: { "TAV-REF": KEY_T } }),
  });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: "b", response_code: 200 }] } });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "b");
  assert.equal(g.fetchFn.calls.length, 1, "零多余读/零多余拨号");
  assert.equal(g.fetchFn.calls[0].headers.authorization, `Bearer ${KEY_T}`);
});

test("CFG-002 修订注 F5 legacy 首层探测：斜杠命名空间未 seed 时经同供应商搜索池首命中", async () => {
  const g = await gate({
    searchEntries: [searchEntry("t9", "tavily", { credentialRef: "TAV-REF" })], // 搜索腿在场即可（不看 useForFetch）
    fetchEntries: [legacyEntry({ credentialRef: "L-OLD" })], // L-OLD 与 slash 层均未 seed——只有首层能命中
    credentials: createFakeCredentials({ refs: { "TAV-REF": KEY_T } }),
  });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: "shared", response_code: 200 }] } });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "shared");
  assert.equal(g.fetchFn.calls[0].headers.authorization, `Bearer ${KEY_T}`, "legacy 条目经搜索侧账户 key 汇合（A7）");
});

test("A7 F5 跨供应商零携带：tavily 失败转 firecrawl，两跳鉴权头互不含对方 key", async () => {
  const g = await gate({
    searchEntries: [searchEntry("t1", "tavily", { credentialRef: "TAV-REF", useForFetch: true })],
    fetchEntries: [fcEntry({ id: "fc-9", credentialRef: "FC-REF" })],
    credentials: createFakeCredentials({ refs: { "TAV-REF": KEY_T, "FC-REF": KEY_F } }),
  });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 401, body: "denied" });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: { success: true, data: { markdown: "fc body", statusCode: 200, metadata: { url: URL_PUBLIC } } } });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "fc body");
  const [tav, fcv] = g.fetchFn.calls;
  assert.equal(tav.headers.authorization.includes(KEY_T), true);
  assert.equal(tav.headers.authorization.includes(KEY_F), false, "tavily 跳零携带 firecrawl key");
  assert.equal(fcv.headers.authorization.includes(KEY_F), true);
  assert.equal(fcv.headers.authorization.includes(KEY_T), false, "firecrawl 跳零携带 tavily key");
});

test("CFG-002 F5 池首不轮替：fetch 腿只用池首把，池内其余 key 零出现（搜索面轮替不受影响）", async () => {
  const KEY_B = SYNTHETIC_KEY("tav-pool-b");
  const g = await gate({
    searchEntries: [searchEntry("t1", "tavily", { credentialRefs: ["POOL-A", "POOL-B"], useForFetch: true })],
    credentials: createFakeCredentials({ refs: { "POOL-A": KEY_T, "POOL-B": KEY_B } }),
  });
  g.fetchFn.when(TAV_ENDPOINT).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: "b", response_code: 200 }] } });
  await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(g.fetchFn.calls[0].headers.authorization, `Bearer ${KEY_T}`);
  assert.ok(!JSON.stringify(g.fetchFn.calls).includes(KEY_B), "0.4.0 fetch 腿不轮替（CFG-002 修订注）");
});

test("R-1/A5 F5 全层未命中 = SKIPPED_NO_KEY 零出站（真宿主等价语法面：strict 引用形）", async () => {
  const g = await gate({
    fetchEntries: [legacyEntry({ credentialRef: "MISSING-REF" })],
    credentials: createFakeCredentials({ refs: {}, strictRefGrammar: true }), // slash 层恒语法未命中（真宿主同形）
  });
  const err = await fetchFails(g);
  assert.equal(lastAttempt(err).code, constants.SKIPPED_NO_KEY);
  assert.equal(g.fetchFn.calls.length, 0, "无 key 零拨号（提取商零出站，兜底另族）");
});

test("A8/env 层 F5 firecrawl 经 FETCH_KEY_ENV_BY_TYPE 受信环境变量解析（TRUSTED 派生单源生效格）", async () => {
  const g = await gate({
    fetchEntries: [fcEntry({ credentialRef: "MISSING-REF" })],
    credentials: createFakeCredentials({ refs: {} }),
    env: { FIRECRAWL_API_KEY: KEY_F },
  });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: { success: true, data: { markdown: "env key body", statusCode: 200, metadata: { url: URL_PUBLIC } } } });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "env key body");
  assert.equal(g.fetchFn.calls[0].headers.authorization, `Bearer ${KEY_F}`);
});

test("CFG-002 F5 同名 DSH 托管层：env 缺席时 hosted ref（同名解析链）命中", async () => {
  const g = await gate({
    fetchEntries: [fcEntry({ credentialRef: "MISSING-REF" })],
    credentials: createFakeCredentials({ refs: { FIRECRAWL_API_KEY: KEY_F } }), // hosted 引用面同名
  });
  g.fetchFn.when(FC_ENDPOINT).responds({ status: 200, body: { success: true, data: { markdown: "hosted body", statusCode: 200, metadata: { url: URL_PUBLIC } } } });
  const r = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "hosted body");
  assert.equal(g.fetchFn.calls[0].headers.authorization, `Bearer ${KEY_F}`);
});

// ── F6 写闸矩阵（CFG-W-003 修订注：useForFetch 字段族，两闸全等）与面板 interim ────────────
const GATE_MATRIX = [
  // [格名, 搜索 type, useForFetch 值（"__absent__"=省略键）, 期望 verdict]
  ["tavily×true（合法）", "tavily", true, "accept"],
  ["firecrawl×true（#247 九类型基线转正格）", "firecrawl", true, "accept"],
  ["tavily×false（合法=显式不参与）", "tavily", false, "accept"],
  ["tavily×省略（合法=缺省关）", "tavily", "__absent__", "accept"],
  ["openai×true（无能力）", "openai", true, "reject"],
  ["exa×true（无能力）", "exa", true, "reject"],
  ["brave×true（无能力）", "brave", true, "reject"],
  ["gemini×true（无能力）", "gemini", true, "reject"],
  ["deepseek-search×true（无能力）", "deepseek-search", true, "reject"],
  ["bing×true（免 key 恒拒）", "bing", true, "reject"],
  ["parallel×true（免 key 恒拒）", "parallel", true, "reject"],
  ['非布尔脏值 "true"（字符串）', "tavily", "true", "reject"],
  ["非布尔脏值 1", "tavily", 1, "reject"],
  ["非布尔脏值 null", "tavily", null, "reject"],
];

function gateSample(type, uv) {
  const e = searchEntry("e1", type, constants.KEYLESS_TYPES.includes(type) ? {} : { credentialRef: "REF-1" });
  if (uv !== "__absent__") e.useForFetch = uv;
  return { entries: [e], useOfficialDeepSeekSearch: true };
}
const outcomeOf = (fn, sample) => {
  try {
    return { ok: true, config: fn(structuredClone(sample)) };
  } catch (err) {
    return { ok: false, message: String(err?.message ?? err) };
  }
};

test("CFG-W-003 修订注 F6 两闸全等矩阵：读闸 normalizeConfig ↔ 写闸 Config[~standard].validate 逐格双向结论全等", async () => {
  const res = await tryImportSrc("index.js");
  assert.ok(res.ok);
  const validate = (s) => {
    const r = res.module.Config["~standard"].validate(s);
    if (r.issues) throw new Error(r.issues.map((i) => i.message).join("|"));
    return r.value;
  };
  for (const [name, type, uv, verdict] of GATE_MATRIX) {
    const sample = gateSample(type, uv);
    const read = outcomeOf(normalizeConfig, sample);
    const write = outcomeOf(validate, sample);
    assert.equal(read.ok, verdict === "accept", `${name}：读闸期望 ${verdict}`);
    assert.equal(write.ok, verdict === "accept", `${name}：写闸期望 ${verdict}（写闸=${write.ok ? "accept" : "reject"} 文案=${write.message ?? ""}）`);
    assert.equal(read.ok, write.ok, `${name}：两闸结论必须逐格全等（CFG-W-003 修订注）`);
    if (!read.ok) {
      assert.match(read.message, /useForFetch/, `${name}：读闸文案含字段定位`);
      assert.match(write.message, /useForFetch/, `${name}：写闸文案含字段定位`);
      if (uv === true && !constants.KEYLESS_TYPES.includes(type)) {
        assert.match(read.message, new RegExp(type), "拒绝原因含可操作要素：供应商无提取能力（type 点名）");
      }
      if (constants.KEYLESS_TYPES.includes(type)) assert.match(read.message, /免\s*key/, "免 key 格文案含「免 key」要素");
    }
  }
});

test("CFG-W-003 修订注 F6 字段族字节钉：fieldFamily=\"useForFetch\"（写闸预检抛出面结构化标记）", () => {
  // incapable×true 与非布尔 null 两形态（null=schemastery 放行面，写闸必须预检同拒，P0-3 防线）。
  for (const uv of [true, null]) {
    try {
      checkFetchWriteGate(gateSample(uv === null ? "tavily" : "openai", uv));
      assert.fail(`useForFetch=${JSON.stringify(uv)} 必须预检抛出`);
    } catch (err) {
      assert.equal(err.constructor.name, "ConfigError");
      assert.equal(err.fieldFamily, "useForFetch", "字段族标记（禁文案关键词判族，#196/#197 同族纪律）");
    }
  }
});

test("F6 合法形态 zod 写路透传：useForFetch:true 原样进 value（保存意图不丢）", async () => {
  const res = await tryImportSrc("index.js");
  const r = res.module.Config["~standard"].validate(gateSample("tavily", true));
  assert.ok(!r.issues, JSON.stringify(r.issues));
  // schemastery Standard Schema 回值 list 面访问器为 .get(0)[0]（节点包装形，非裸数组）。
  const v = r.value;
  const entry0 = v.entries?.get ? v.entries.get(0)[0] : v.entries[0];
  assert.equal(entry0.useForFetch, true);
  const out = normalizeConfig(gateSample("tavily", false));
  assert.equal("useForFetch" in out.entries[0], false, "false=不实体化物化（两态纪律；CFG-W-003 合法格清单缺省/省略/false 等价）");
});

test("SET-002 修订注③ F6 面板终钉：合法形态两闸等价 + 常量孪生行同步；拒绝格=面板显式化（#248 落地）", async () => {
  const { loadSection } = await import("./helpers/settings-panel-v02.js");
  const { Component } = await loadSection("unified246-gates");
  const { validate } = Component.contract;
  // ① 常量孪生行（client-entry 写域只准同步此行——静态断言）：
  const src = (await import("node:fs")).readFileSync(new URL("../src/client-entry.js", import.meta.url), "utf8");
  const twin = src.match(/const FETCH_TOOL_TYPES = \[([^\]]*)\]/)[1].match(/"([^"]+)"/g).map((s) => JSON.parse(s));
  assert.deepEqual(twin, [...constants.FETCH_TOOL_TYPES], "面板常量与 src/constants.js 同步（fetch 类型两类型）");
  // ② 合法形态面板两闸结论等价（accept 格双向全等）：
  for (const [name, type, uv] of [["true", "tavily", true], ["省略", "tavily", "__absent__"], ["false", "tavily", false]]) {
    const read = outcomeOf(normalizeConfig, gateSample(type, uv));
    const panel = outcomeOf((s) => validate(structuredClone(s)), gateSample(type, uv));
    assert.equal(read.ok && panel.ok, true, `合法格 ${name}：两闸都须 accept`);
  }
  // ③ 拒绝格终钉（#248 显式化落地——本行随 #246 预览预告翻红，翻钉注记 #248）：面板镜像不再
  //    「未知键透传」interim，normalizeEntry 显式判族（fieldFamily="useForFetch" throw 分叉，
  //    minBudgetMs 同族）；两闸拒绝结论全等且文案逐字一致（CFG-W-003 修订注两闸同文）。
  //    面板控件矩阵/四态正交/helpTip 字节钉/A3 实写路见 test/ft-248-use-for-fetch-ui.test.js。
  const panelReject = outcomeOf((s) => validate(structuredClone(s)), gateSample("openai", true));
  assert.equal(panelReject.ok, false, "#248 终钉：openai×true 面板显式拒绝（interim 透传面退役）");
  assert.match(panelReject.message, /useForFetch/, "面板拒绝文案含字段定位");
  const readReject = outcomeOf(normalizeConfig, gateSample("openai", true));
  assert.equal(readReject.ok, false, "src 读闸恒拒");
  assert.equal(panelReject.message, readReject.message, "两闸拒绝文案逐字一致（写闸镜像无第二权威）");
});

test("A5 F6 SKIP 格：宿主钉层三层门半开矩阵（host pinned ∧ fetchTakeover ∧ useForFetch 组合真值表）",
  { skip: "宿主钉层 = #245 available()/官方直通组装面语义，在本包写域外（provider.js 不碰）；本包两层门（takeover + 派生视图 + 无 key 零拨号）已由 F5/R-1 格与本文件承担" }, () => {});

test("SET-002 修订注③ 原 SKIP 格转正（#248 显式化落地）：面板控件锚点与 helpTip 注册册静态反缺席钉", async () => {
  // 原 SKIP 理由「面板控件与显式化归 #249 WP-E」随 #248 落地转正：控件矩阵/四态正交/helpTip
  // 字节钉/A3 实写路全矩阵在 test/ft-248-use-for-fetch-ui.test.js（#176 全矩阵纪律）；本格降级为
  // 静态反缺席钉——控件锚点/显式化处理/helpTip 注册三特征若被回退即红（跨文件缺席哨）。
  const src = (await import("node:fs")).readFileSync(new URL("../src/client-entry.js", import.meta.url), "utf8");
  assert.match(src, /"data-role": "use-fetch-toggle"/, "控件锚点 data-role=use-fetch-toggle 在场");
  assert.match(src, /"data-field": "useForFetch"/, "字段锚点 data-field=useForFetch 在场（A-045 field 列表不污染：不挂 data-role=field）");
  assert.match(src, /FETCH_CAPABLE_SUPPLIERS\.includes\(supplierOfToolType\(/, "渲染门=FETCH_CAPABLE_SUPPLIERS 单源判据（无常量字面量复制）");
  assert.match(src, /HANDLED_ENTRY_FIELDS = \[[^\]]*"useForFetch"\]/, "HANDLED_ENTRY_FIELDS 已摘入 useForFetch（#246 协调注闭环）");
  assert.match(src, /TOOLTIP_HELP_TEXTS = \[[^\]]*USE_FOR_FETCH_TAVILY_HELP_TEXT[^\]]*USE_FOR_FETCH_FIRECRAWL_HELP_TEXT[^\]]*\]/, "helpTip 两条入注册册（#185 矩阵反缺席）");
});
