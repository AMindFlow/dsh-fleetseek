// #247 Firecrawl Search 适配器验收族（Refs #221 DR-4；钉固测试按 #176 纪律，逐格标注来源）。
// 规格依据：docs/specs/draft/firecrawl.md FC-001（/v2/search 请求与映射、错误分类）、
//   FC-004（fixtures/测试域名卫生——本文件零真实端点域字面量，端点自源码常量提取）、
//   fallback.md FB-001（缺 key 零出站/宿主取消）、FB-002（纯来源与顺序）、FB-003（预算与取消覆盖正文）、
//   FB-004（空数组=明确无结果）、FB-005（失败分类，全部既有 ENTRY_* 码）、
//   config-network.md CFG-002/CFG-003（key 边界与脱敏）、providers.md CAT-001 修订注（第九类型）、
//   contract.js A5（{type, search(ctx)} 适配器 seam）/A4（分类器归属）。
//
// #176 矩阵覆盖表（本文件正向格）：请求形状×4 / 映射×5 / 错误分类×3 / 预算取消×6 / 注册分发×1。
// 显式 SKIP 的未覆盖格见文末矩阵缺口格（理由随格注明）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as C from "./helpers/contract.js";
import {
  FIRECRAWL_KEY,
  ENTRY_CODE_VALUES,
  endpointFromSource,
  firecrawlOk,
  hangFirecrawl,
  hangingBodyFetch,
  loadFirecrawlBackend,
  makeFirecrawlCtx,
  routeFirecrawl,
  settle,
  webItem,
} from "./helpers/firecrawl-247-oracle.js";
import { flush, createControlledClock } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_KEY } from "./helpers/fake-fetch.js";
import { loadFixture, FIXTURE_NAMES } from "./helpers/fixtures.js";
import { ENTRY_CODES, MAX_RESPONSE_BYTES } from "../src/constants.js";

// ─── 组 A · FC-001 请求形状 ────────────────────────────────────────────────

test("#247/FC-001 成功路径：恰一次 POST，URL＝源码端点常量（https+/v2/search），Bearer 鉴权，正文 {query,limit}", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FC-001 请求");
  const { ctx, fetch } = makeFirecrawlCtx({ maxResults: 5 });
  routeFirecrawl(fetch, { status: 200, body: firecrawlOk([webItem(1)]) });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, true, String(res.error));
  const ep = endpointFromSource();
  assert.equal(fetch.count(), 1, "一次查询恰一次出站（DSH-002 单查询红线）");
  const call = fetch.calls[0];
  assert.equal(call.url, ep, "出站 URL 须等于适配器端点常量（FC-004：不复制域名字面量）");
  assert.ok(ep.startsWith("https://") && new URL(ep).pathname === "/v2/search", "端点须为 https 的 /v2/search");
  assert.equal(call.method, "POST");
  assert.equal(call.headers.authorization, `Bearer ${FIRECRAWL_KEY}`, "Bearer 鉴权（FC-001，key 只进鉴权头）");
  assert.deepEqual(JSON.parse(call.init.body), { query: ctx.query, limit: 5 });
});

test("#247/FC-001 maxResults 省略→正文无 limit 键；非整数→floor；不得写 null/0", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FC-001 请求");
  const a = makeFirecrawlCtx();
  routeFirecrawl(a.fetch, { status: 200, body: firecrawlOk([]) });
  assert.equal((await settle(fc.search(a.ctx))).ok, true);
  assert.deepEqual(JSON.parse(a.fetch.calls[0].init.body), { query: a.ctx.query }, "未提供 maxResults 时整体省略 limit");
  const b = makeFirecrawlCtx({ maxResults: 3.7 });
  b.fetch.when("/v2/search").responds({ status: 200, body: firecrawlOk([]) });
  assert.equal((await settle(fc.search(b.ctx))).ok, true);
  assert.deepEqual(JSON.parse(b.fetch.calls[0].init.body).limit, 3, "小数上限 floor 后透传（不本地钳制，Exa TODO-EXA-5 同口径）");
});

test("#247/FB-001/CFG-002 缺 key（undefined/空串/纯空白/非字符串）：零出站且失败", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-001 缺 key");
  for (const key of [undefined, "", "   ", 42, null]) {
    const { ctx, fetch } = makeFirecrawlCtx({ key });
    const res = await settle(fc.search(ctx));
    assert.equal(res.ok, false, `key=${JSON.stringify(key)} 必须失败（不发无鉴权请求）`);
    assert.equal(fetch.count(), 0, `key=${JSON.stringify(key)} 必须零出站（FB-001）`);
  }
});

test("#247/CFG-003 key 只进鉴权头：URL/正文/日志/错误零 key 明文；key 先 trim", async (t) => {
  const fc = await loadFirecrawlBackend(t, "CFG-003 key 边界");
  const { ctx, fetch, log } = makeFirecrawlCtx({ key: `  ${FIRECRAWL_KEY}  ` });
  routeFirecrawl(fetch, { status: 401, body: { success: false, error: `invalid key ${FIRECRAWL_KEY}` } });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, false);
  const call = fetch.calls[0];
  assert.equal(call.headers.authorization, `Bearer ${FIRECRAWL_KEY}`, "首尾空白不得进入 Bearer 头");
  assert.ok(!call.url.includes(FIRECRAWL_KEY), "key 不得进 URL");
  assert.ok(!String(call.init.body).includes(FIRECRAWL_KEY), "key 不得进正文");
  assert.ok(!log.text().includes(FIRECRAWL_KEY), "key 不得进日志（CFG-003）");
  const flat = `${res.error.message}\n${res.error.stack ?? ""}`;
  assert.ok(!flat.includes(FIRECRAWL_KEY), "key 不得进错误 message/stack（CFG-003）");
});

// ─── 组 B · FC-001 结果映射 ────────────────────────────────────────────────

test("#247/FC-001/FB-002 fixture basic：按数组顺序映射 url/title/description→snippet，纯来源零 content", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FC-001 映射");
  const body = loadFixture(FIXTURE_NAMES.firecrawlSearchBasic);
  const { ctx, fetch } = makeFirecrawlCtx();
  routeFirecrawl(fetch, { status: 200, body });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, true, String(res.error));
  const { sources } = res.value;
  assert.deepEqual(sources, [
    { url: "https://example.test/docs/firecrawl-search", title: "Firecrawl 合成样本甲", snippet: "合成描述一：结构与 v2/search 协议一致，内容一律虚构（卫生规则 5）。" },
    { url: "https://api.firecrawl.invalid/notes", title: "Firecrawl 合成样本乙", snippet: "合成描述二（合成供应商主机沿用 api.<supplier>.invalid 形，卫生规则 1）。" },
    { url: "https://host-one.test/third", title: "Firecrawl 合成样本丙" },
  ]);
  assert.ok(!JSON.stringify(res.value).includes("markdown") && !JSON.stringify(res.value).includes("creditsUsed"),
    "markdown/html/metadata/images/news/creditsUsed 一律不搬移（FB-002 纯来源）");
  for (const s of sources) assert.ok(!("content" in s), "sources 永不带 content（FB-002）");
});

test("#247/FB-004 data.web 空数组=明确无结果（resolve 空 sources，不抛）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-004 空结果");
  const { ctx, fetch } = makeFirecrawlCtx();
  routeFirecrawl(fetch, { status: 200, body: loadFixture(FIXTURE_NAMES.firecrawlSearchEmpty) });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, true, "空数组必须报告正常无结果（FC-001）");
  assert.deepEqual(res.value.sources, []);
});

test("#247/FB-002 无效项剔除保序（缺 url/相对址/非 http(s) 剔除，有效项相对顺序不变）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-002 顺序");
  const { ctx, fetch } = makeFirecrawlCtx();
  routeFirecrawl(fetch, {
    status: 200,
    body: firecrawlOk([
      webItem(1),
      { title: "无链接项" },
      { url: "/relative/path", title: "相对址" },
      { url: "ftp://sample.test/x", title: "非 http(s)" },
      webItem(2),
      webItem(3),
    ]),
  });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.sources.map((s) => s.url), [
    "https://sample-1.test/docs",
    "https://sample-2.test/docs",
    "https://sample-3.test/docs",
  ], "有效项按上游数组顺序保留（FB-002）");
});

test("#247/FC-001 形态异常五连：非 JSON/data.web 缺失/非数组/success:false/全无效→响应失败", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FC-001 形态异常");
  const cases = [
    { body: "not-json{{{" , why: "200 但正文非 JSON" },
    { body: { success: true, data: {} }, why: "data.web 缺失" },
    { body: { success: true, data: { web: "x" } }, why: "data.web 类型错误" },
    { body: { success: false, data: { web: [webItem(1)] } }, why: "success 显式 false" },
    { body: firecrawlOk([{ url: "ftp://sample.test/a" }, { title: "无 url" }]), why: "非空数组无有效来源" },
  ];
  for (const c of cases) {
    const { ctx, fetch } = makeFirecrawlCtx();
    routeFirecrawl(fetch, { status: 200, body: c.body });
    const res = await settle(fc.search(ctx));
    assert.equal(res.ok, false, `${c.why}：必须报告响应失败（FC-001）`);
    assert.equal(res.error.code, ENTRY_CODES.BAD_RESPONSE, `${c.why}：既有码族 BAD_RESPONSE`);
  }
});

test("#247/FB-003 超限：2xx 正文超 MAX_RESPONSE_BYTES → BAD_RESPONSE 含尺寸线索（早停不读满全量）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "响应体上限");
  const { ctx, fetch } = makeFirecrawlCtx();
  const big = { success: true, data: { web: [webItem(1), { url: "https://pad.test/x", description: "x".repeat(MAX_RESPONSE_BYTES) }] } };
  routeFirecrawl(fetch, { status: 200, body: big });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, false, "超限正文不得解析成功");
  assert.equal(res.error.code, ENTRY_CODES.BAD_RESPONSE);
  assert.match(res.error.message, /MB|字节|bytes|上限/i, "诊断须含尺寸线索（tavily 先例）");
});

// ─── 组 C · FC-001/FB-005 错误分类 ─────────────────────────────────────────

test("#247/FC-001/FB-005 状态码分类表：401/403→凭据、402→额度、402 credits 文案、429→限流、429+额度证据→额度、400→通道、5xx→异常响应", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-005 分类");
  const table = [
    [401, ENTRY_CODES.CREDENTIALS],
    [403, ENTRY_CODES.CREDENTIALS],
    [402, ENTRY_CODES.QUOTA],
    [429, ENTRY_CODES.RATE_LIMITED],
    [408, ENTRY_CODES.CHANNEL_LIMIT],
    [400, ENTRY_CODES.CHANNEL_LIMIT],
    [500, ENTRY_CODES.BAD_RESPONSE],
    [503, ENTRY_CODES.BAD_RESPONSE],
  ];
  for (const [status, code] of table) {
    const { ctx, fetch } = makeFirecrawlCtx();
    routeFirecrawl(fetch, { status, body: { success: false, error: "upstream synthetic error" } });
    const res = await settle(fc.search(ctx));
    assert.equal(res.ok, false);
    assert.equal(res.error.code, code, `HTTP ${status} 必须归类 ${code}（FB-005，零新增码）`);
    assert.equal(res.error.status, status);
    assert.ok(ENTRY_CODE_VALUES.includes(res.error.code), "码必须属于既有 ENTRY_* 码族（票面红线）");
  }
  // 429 + insufficient_quota 证据 → 额度优先（FB-005 #12-5 统一规则）
  const q = makeFirecrawlCtx();
  routeFirecrawl(q.fetch, { status: 429, body: { success: false, error: { code: "insufficient_quota" } } });
  const qres = await settle(fc.search(q.ctx));
  assert.equal(qres.error.code, ENTRY_CODES.QUOTA, "额度证据优先于 429 限流（#12-5）");
});

test("#247/FB-005 上游原文与 key 零泄漏：错误=固定模板＋状态码，body 金丝雀与 key 不进 message/stack/日志", async (t) => {
  const fc = await loadFirecrawlBackend(t, "CFG-003 脱敏");
  const canary = "上游原文金丝雀-不得回显";
  const { ctx, fetch, log } = makeFirecrawlCtx();
  routeFirecrawl(fetch, { status: 422, body: `${canary} ${FIRECRAWL_KEY}` });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, false);
  const flat = `${res.error.message}\n${res.error.stack ?? ""}\n${log.text()}`;
  assert.ok(!flat.includes(canary), "上游原始体不得进入任何可观察位置（CFG-003）");
  assert.ok(!flat.includes(FIRECRAWL_KEY), "key 不得进入任何可观察位置（CFG-003）");
  assert.equal(res.error.name, "FirecrawlEntryError");
  assert.equal(res.error.code, ENTRY_CODES.CHANNEL_LIMIT);
});

test("#247/#12-26 P1-1：带码传输错误原样上抛（ENTRY_PROXY 不压成 ENTRY_NETWORK）；无码→ENTRY_NETWORK", async (t) => {
  const fc = await loadFirecrawlBackend(t, "P1-1 带码透传");
  const coded = makeFirecrawlCtx();
  const err = new Error("synthetic proxy failure");
  err.code = ENTRY_CODES.PROXY;
  coded.fetch.when("/v2/search").fails({ error: err });
  const cres = await settle(fc.search(coded.ctx));
  assert.equal(cres.error.code, ENTRY_CODES.PROXY, "已带码错误原样上抛（不压平）");
  const plain = makeFirecrawlCtx();
  plain.fetch.when("/v2/search").fails({ error: new Error("synthetic network failure") });
  const pres = await settle(fc.search(plain.ctx));
  assert.equal(pres.error.code, ENTRY_CODES.NETWORK, "无码传输故障归直连网络兜底（FB-005）");
});

// ─── 组 D · FB-003 预算与取消 ──────────────────────────────────────────────

test("#247/FB-001/FB-003 宿主信号预先中止：零出站、无码 AbortError（不得降级）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 预中止");
  const ctrl = new AbortController();
  ctrl.abort(new Error("合成宿主取消"));
  const { ctx, fetch } = makeFirecrawlCtx({ signal: ctrl.signal });
  routeFirecrawl(fetch, { status: 200, body: firecrawlOk([webItem(1)]) });
  const res = await settle(fc.search(ctx));
  assert.equal(res.ok, false);
  assert.equal(fetch.count(), 0, "已取消不得再请求");
  assert.equal(res.error.name, "AbortError");
  assert.ok(!("code" in res.error), "宿主取消错误不得携带可降级 ENTRY_* 码（FB-001）");
});

test("#247/FB-003 在途中止：fetch 被中止、不重试、无码 AbortError", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 在途中止");
  const ctrl = new AbortController();
  const { ctx, fetch } = makeFirecrawlCtx({ signal: ctrl.signal });
  hangFirecrawl(fetch);
  const pending = settle(fc.search(ctx));
  await flush();
  assert.equal(fetch.count(), 1);
  ctrl.abort(new Error("合成宿主取消"));
  const res = await pending;
  await flush();
  assert.equal(res.error.name, "AbortError");
  assert.ok(!("code" in res.error));
  assert.equal(fetch.count(), 1, "取消后不得重试（FB-003）");
});

test("#247/FB-003 预算到期（受控时钟拨动）→ ENTRY_TIMEOUT", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 预算");
  const { ctx, fetch, clock } = makeFirecrawlCtx({ budgetMs: 5000 });
  hangFirecrawl(fetch);
  const pending = settle(fc.search(ctx));
  await flush();
  clock.advance(5001);
  const res = await pending;
  assert.equal(res.error.code, ENTRY_CODES.TIMEOUT, "预算内未收到响应=单项超时");
});

test("#247/FB-003 预算≤0/非数值：零出站即 TIMEOUT（无可用时间不得发请求）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 零预算");
  for (const budgetMs of [0, -1, NaN]) {
    const { ctx, fetch } = makeFirecrawlCtx({ budgetMs });
    const res = await settle(fc.search(ctx));
    assert.equal(res.ok, false, `budgetMs=${budgetMs} 必须失败`);
    assert.equal(fetch.count(), 0, `budgetMs=${budgetMs} 必须零出站`);
    assert.equal(res.error.code, ENTRY_CODES.TIMEOUT);
  }
});

test("#247/FB-003 正文读取相位同样受预算与取消约束（text() 挂起）", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 正文相位");
  // 预算到期
  {
    const clock = makeFirecrawlCtx().clock;
    const fetch = hangingBodyFetch();
    const { ctx } = makeFirecrawlCtx({ fetch, clock, budgetMs: 8000 });
    const pending = settle(fc.search(ctx));
    await flush();
    assert.equal(fetch.count(), 1);
    clock.advance(8001);
    const res = await pending;
    assert.equal(res.error.code, ENTRY_CODES.TIMEOUT, "正文挂起时预算到期=TIMEOUT（FB-003 覆盖正文）");
  }
  // 宿主取消
  {
    const ctrl = new AbortController();
    const fetch = hangingBodyFetch();
    const { ctx } = makeFirecrawlCtx({ fetch, signal: ctrl.signal });
    const pending = settle(fc.search(ctx));
    await flush();
    ctrl.abort(new Error("合成宿主取消"));
    const res = await pending;
    assert.equal(res.error.name, "AbortError");
    assert.ok(!("code" in res.error));
  }
});

test("#247/FB-003 计时器卫生：成功结局后受控时钟无残留计时", async (t) => {
  const fc = await loadFirecrawlBackend(t, "FB-003 卫生");
  const { ctx, fetch, clock } = makeFirecrawlCtx();
  routeFirecrawl(fetch, { status: 200, body: firecrawlOk([webItem(1)]) });
  assert.equal((await settle(fc.search(ctx))).ok, true);
  assert.equal(clock.pending().length, 0, "预算计时须在结局后清理（防孤儿计时器）");
});

// ─── 组 E · CAT-001 第九类型注册分发 ───────────────────────────────────────

test("#247/CAT-001 生产注册表：链按 entry.type=firecrawl 分发到本适配器（index.js apply 真装配）", async (t) => {
  const idx = await import("../src/index.js");
  const { hostApply } = await import("./helpers/assembly-harness.js");
  const cfg = C.makeSavedConfig(
    [C.makeEntry({ id: "fc-e1", type: "firecrawl", name: "Firecrawl 注册格" })],
    { useOfficialDeepSeekSearch: false },
  );
  const fetch = createFakeFetch({ default: "never" });
  fetch.when("/v2/search").responds({ status: 200, body: firecrawlOk([webItem(1), webItem(2)]) });
  process.env.FIRECRAWL_API_KEY = SYNTHETIC_KEY("firecrawl");
  try {
    const { provider, host } = hostApply(idx, cfg, { fetch, clock: createControlledClock() });
    const out = await provider.search({ query: "合成注册查询", maxResults: 3, llmProvider: "custom-model-route" });
    assert.equal(fetch.count(), 1, "恰一次 firecrawl 出站（type 分发命中注册行）");
    assert.ok(fetch.calls[0].url.endsWith("/v2/search"), "命中的是 firecrawl 适配器（/v2/search）");
    assert.equal(fetch.calls[0].headers.authorization, `Bearer ${SYNTHETIC_KEY("firecrawl")}`, "env 回退 key 注入（KEY_ENV_BY_TYPE.firecrawl）");
    assert.equal(out.sources.length, 2);
    await host.disposeAll();
  } finally {
    delete process.env.FIRECRAWL_API_KEY;
  }
});

// ─── #176 矩阵缺口（显式 SKIP，理由随格注明）──────────────────────────────

test("#247 矩阵缺口：真机/代理/真实付费格不在 CI 覆盖（显式 SKIP）", { skip: "FC-001 验收「配置了代理及直连的替身各一次请求」的代理路由面归 transport/链层既有代理矩阵（px-phase-attribution 等）；真实调用与实机 CAT-001 验收格（web_search 命中、置首位、关闭）归 #221 实机编排（lead，用户批准次数内，WP-G）。CI 零真实出网红线（ft-oracle-no-outbound）要求本文件不出网。" }, () => {});

// 静态钉：测试文件自身不得出现真实端点域（FC-004 验收「静态扫描 fixture/test 目录零命中」的自证格）。
{
  const files = [
    "./firecrawl-search-247.test.js",
    "./helpers/firecrawl-247-oracle.js",
    "../test/fixtures/firecrawl/search-basic.json",
    "../test/fixtures/firecrawl/search-empty.json",
  ];
  for (const f of files) {
    const src = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.ok(!src.includes("api." + "firecrawl" + ".dev"), `FC-004 域名纪律：${f} 不得含真实端点域字面量`);
  }
}
