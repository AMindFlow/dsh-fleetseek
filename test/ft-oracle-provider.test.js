// WP87 fetch 接管 Oracle — FT-001 注册和释放 / FT-002 可用性与调用边界 / FT-003 开关默认关与迁移
// + #245（#221 子包）半开态修复矩阵（DR-2 裁决：available=宿主 web 行钉死判据；钉死∧未接管→官方 HTTP 直连直通）。
// 条款与观测面：docs/specs/draft/fetch-takeover-oracle.md §1（矩阵编号 FT-001#n 对应 test 名 #n）
//   + docs/specs/draft/fetch-v040-oracle.md §1 五格表与 A5 三层门（#245 段）。
// 契约假定：helpers/fetch-oracle.js 头注释 D1（deps.fetchDeps 注入面）+ webPin 注入面（#245）。
// 实现方转绿规则同 helpers/impl.js：只许实现，不许删断言/skip。
// 钉固纪律（#176）：#245 各格注释标「钉固 #245（#221 子包）」；被翻钉的既有格逐个标 #245 并写明理由。
// 残余格（显式不装，理由）：环境变量 DSH_WEB_FETCH_PROVIDER 钉死形态——宿主 env 层不入 configEditor
//   行读，插件侧构造不出该格（fetch-v040-oracle.md §1 残余格注记 / fetch-takeover.md 开放问题 7），
//   归 docs/user 披露项；真实宿主 A6 主路径复验归实机包，本文件全部离线注入面。
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./helpers/contract.js";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createLogCapture } from "./helpers/redact.js";
import {
  FETCH_PROVIDER_ID, HTTP_HOST_ID, createWebSeam, mountFetch, makeFetchConfig,
  assertFetchResultShape, stubSearchChain,
} from "./helpers/fetch-oracle.js";

const WP = "WP87 src/index.js + fetch 链";

function harness({ config, pin, webPin, official } = {}) {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const transport = createFakeTransportFactory({ fetchImpl: fetchFn });
  const credentials = createFakeCredentials();
  const log = createLogCapture();
  return {
    clock,
    fetchFn,
    transport,
    log,
    config,
    fetchDeps: {
      transport,
      clock,
      credentials,
      env: {},
      log,
      ...(official ? { officialFetchProvider: official } : {}),
    },
    pin,
    webPin,
  };
}

// #245：装载注入面统一走 harness.webPin（undefined = 不铺 web 行 = 未钉死形态，与修复前既有行同构）。
function mount(mod, h, extra = {}) {
  return mountFetch(mod, h.config, { fetchDeps: h.fetchDeps, pin: h.pin, webPin: h.webPin, ...extra });
}

async function load(t) {
  const res = await tryImportSrc("index.js");
  if (failIfUnimplemented(t, res, WP, "FT-001/002/003")) return null;
  return res.module;
}

const PUBLIC_URL = "https://pub.example.com/docs?q=SECRETQUERY#SECRETFRAG";
const TAVILY_TYPE = "tavily-extract"; // OQ-O8：常量命名如变，只改这里 + helper
function fetchEntry(over = {}) {
  return { id: "fe-1", type: TAVILY_TYPE, name: "Tavily Extract", enabled: true, credentialRef: "TAVILY_API_KEY", ...over };
}

// ───────────────────────────── FT-001 ─────────────────────────────

test("FT-001#1/#3/#6 apply 恰一 fetch 注册（id=search-chain）、http 未被遮蔽、不写宿主 web 行", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const h = harness({ config: makeFetchConfig() });
  const m = await mount(mod, h, { chain: stubSearchChain() });
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.deepEqual(m.seam.ids(), [HTTP_HOST_ID, FETCH_PROVIDER_ID], "fetch 注册表 = 注册序 [http, search-chain]");
  assert.equal(m.seam.list().fetch.filter((p) => p.id === FETCH_PROVIDER_ID).length, 1);
  assert.equal(m.host.searchRegistrationCount(), 1, "搜索侧注册不受影响（DSH-001/v0.2.0 一致）");
  assert.equal(m.provider.id, FETCH_PROVIDER_ID);
  assert.equal(typeof m.provider.fetch, "function");
  assert.equal(m.httpRef.available(), true, "宿主 http 仍可用（不得遮蔽/注销）");
  const webRowWrites = m.host.editor.calls.filter((c) => JSON.stringify(c).includes("fetchProvider"));
  assert.equal(webRowWrites.length, 0, "插件不得写宿主 web 行（FT-003 两步显式）");
  await m.dispose();
});

test("FT-001#2/#3 第二个 fetch id 不得出现；装载期 registerFetchProvider 恰一次", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const h = harness({ config: makeFetchConfig() });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  const ids = m.seam.list().fetch.map((p) => p.id);
  assert.deepEqual(ids.filter((id) => id !== HTTP_HOST_ID), [FETCH_PROVIDER_ID], "本插件来源 fetch id 恒 {search-chain}");
  await m.dispose();
});

test("FT-001#2 seam 同构：同 id 重复注册抛 WEB_DUPLICATE_PROVIDER（宿主语义钉）", () => {
  const seam = createWebSeam();
  seam.registerHostHttp();
  seam.registerFetchProvider({ id: FETCH_PROVIDER_ID, available: () => false, fetch: async () => ({}) });
  assert.throws(
    () => seam.registerFetchProvider({ id: FETCH_PROVIDER_ID, available: () => false, fetch: async () => ({}) }),
    (e) => e.code === "WEB_DUPLICATE_PROVIDER",
  );
});

test("FT-001#4/#5 卸载反注册 + 本地监听零残留；重装不抛 WEB_DUPLICATE_PROVIDER 且恰一个", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const h = harness({ config: makeFetchConfig() });
  const m1 = await mount(mod, h);
  assert.ok(m1.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  await m1.dispose();
  assert.ok(!m1.seam.ids().includes(FETCH_PROVIDER_ID), "卸载后 fetch 注册表不含 search-chain");
  const m2 = await mount(mod, h); // 重装 = 反注册后再注册路径
  assert.ok(m2.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.equal(m2.seam.list().fetch.filter((p) => p.id === FETCH_PROVIDER_ID).length, 1, "重装后恰一个");
  await m2.dispose();
  assert.equal(m2.chain.released >= 1, true, "卸载释放 fetch 侧资源（连接/代理出站）");
});

// ───────────────────────────── FT-002 ─────────────────────────────

test("FT-002#1/#2 开关关：available() 同步 false，零网络", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // #245 翻钉注：新判据下本格同时是五格表「auto × false」形态（未钉死隐身 → false），断言值不变。
  const h = harness({ config: makeFetchConfig({ fetchTakeover: false, fetchEntries: [fetchEntry()] }) });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  const v = m.provider.available();
  assert.equal(typeof v, "boolean", "available() 必须同步返回布尔（非 Promise）");
  assert.equal(v, false);
  await flush();
  assert.equal(h.fetchFn.calls.length, 0, "available() 零网络（DSH-002/FT-002）");
  await m.dispose();
});

test("FT-002#3/#4 两步显式启用（钉死∧开关开）：available()=true（含非法配置）；非法在执行期结构化报告", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // #245 翻钉（DR-2）：available() 判据由「开关值」改为「宿主 web 行钉死」——本格形态改为两步显式启用
  //   （webPin=search-chain ∧ fetchTakeover=true，FT-003 修订注），available 断言值不变仍 true；
  //   「开关开而未钉死 → available=false 隐身」由 FT-003#6 翻钉格与 #245 防御格承载。
  // 合法开
  const h1 = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: FETCH_PROVIDER_ID });
  const m1 = await mount(mod, h1);
  assert.ok(m1.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.equal(m1.provider.available(), true);
  await m1.dispose();
  // 非法形状仍 true（判据=钉死行，与 fetch 条目形状正交），执行期拒
  const h2 = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [{ id: "bad" }] }), webPin: FETCH_PROVIDER_ID });
  const m2 = await mount(mod, h2);
  assert.ok(m2.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.equal(m2.provider.available(), true, "available() 只反映宿主钉死行（#245/DR-2 判据），非法配置不吞不改值");
  await assert.rejects(m2.provider.fetch({ url: PUBLIC_URL }), (e) => typeof e?.code === "string", "非法配置必须带码上抛（OQ-O5 集合内）");
  await m2.dispose();
});

test("FT-002#5 成功腿：seam 钉死后 fetch 返回映射 WebFetchResult", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // #245 翻钉注：链路径前置补宿主 web 行钉死注入面（DR-2 半开语义下未钉死不再进链），映射断言不动。
  const h = harness({
    config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }),
    pin: FETCH_PROVIDER_ID,
    webPin: FETCH_PROVIDER_ID,
  });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  h.fetchFn.when(/.*/).responds({
    status: 200,
    body: { results: [{ url: PUBLIC_URL, raw_content: "正文-ok", response_code: 200 }] },
  });
  const picked = m.seam.select(h.pin);
  const res = await picked.fetch({ url: PUBLIC_URL });
  assertFetchResultShape(res);
  await m.dispose();
});

test("FT-002#6 取消两时点：WEB_ABORTED + 之后零后续出站", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 时点一：fetch 前已 abort（#245 翻钉注：链路径前置补钉死注入面，取消语义逐格不动——FT-002 红线）
  const hA = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: FETCH_PROVIDER_ID });
  const mA = await mount(mod, hA);
  assert.ok(mA.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(mA.provider.fetch({ url: PUBLIC_URL }, ac.signal),
    // #245 翻钉注（D-FT9/#221 报告⑤）：FetchGateError/FetchWebError 过 provider 出口边界 message
    // 必须嵌 `CODE: ` 前缀（宿主只给 HarnessError 附结构化码）；码值断言不动。
    (e) => e?.code === "WEB_ABORTED" && /^WEB_ABORTED: /.test(String(e?.message)));
  assert.equal(hA.fetchFn.calls.length, 0, "abort 前置于 fetch：零出站");
  await mA.dispose();
  // 时点二：响应体读取中 abort
  const hB = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: FETCH_PROVIDER_ID });
  const mB = await mount(mod, hB);
  assert.ok(mB.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  hB.fetchFn.when(/.*/).hangs();
  const ac2 = new AbortController();
  const p = mB.provider.fetch({ url: PUBLIC_URL }, ac2.signal);
  await flush();
  ac2.abort();
  await assert.rejects(p, (e) => e?.code === "WEB_ABORTED");
  const frozen = hB.fetchFn.calls.length;
  await flush();
  assert.equal(hB.fetchFn.calls.length, frozen, "取消后后续请求数不再增加（FB-003 语义）");
  await mB.dispose();
});

test("FT-002#7 总预算耗尽：拨满 25000ms 超时类码，之后出站冻结", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // #245 翻钉注：链路径前置补钉死注入面，预算语义逐格不动（FT-002 红线）。
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: FETCH_PROVIDER_ID });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  h.fetchFn.when(/.*/).hangs();
  const p = m.provider.fetch({ url: PUBLIC_URL });
  h.clock.advance(25_000 + 1);
  await flush();
  await assert.rejects(p, (e) => ["WEB_FETCH_TIMEOUT", "ENTRY_TIMEOUT", "CHAIN_BUDGET_EXHAUSTED"].includes(e?.code), "OQ-O4：超时终码白名单");
  const frozen = h.fetchFn.calls.length;
  h.clock.advance(10_000);
  await flush();
  assert.equal(h.fetchFn.calls.length, frozen, "预算耗尽后零新出站");
  await m.dispose();
});

test("FT-002#8 单次调用单 URL：一次 fetch 提取商出站 ≤1", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // #245 翻钉注：链路径前置补钉死注入面，单 URL 断言不动。
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: FETCH_PROVIDER_ID });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  h.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: PUBLIC_URL, raw_content: "x", response_code: 200 }] } });
  await m.provider.fetch({ url: PUBLIC_URL });
  assert.ok(h.fetchFn.calls.length <= 1, `一次 fetch 提取商请求必须 ≤1，实得 ${h.fetchFn.calls.length}`);
  await m.dispose();
});

// ───────────────────────────── FT-003 ─────────────────────────────

test("FT-003#1/#2 三键默认：键缺失即默认，自动选择命中 http，装载零写盘", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const h = harness({ config: makeFetchConfig() }); // 三键全缺省
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.equal(m.provider.available(), false, "默认 fetchTakeover=false → available false（红线：默认不接管；#245 新判据下宿主 base 默认钉 http 同样 false）");
  assert.equal(m.seam.select().id, HTTP_HOST_ID, "默认下自动选择 = 宿主 http");
  assert.equal(m.host.editor.calls.length, 0, "装载不得写盘（含三新键，FT-003#1）");
  await m.dispose();
});

test("FT-003#6 #245 翻钉：开关开而未钉死 → available()=false 隐身，自动选择恰一命中 http（AMBIGUOUS 不再触发）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 钉固 #245（#221 子包）翻钉（原格钉 D-FT2「显性 AMBIGUOUS」，被 DR-2/FT-003 修订注推翻）：
  // 理由：实证「两向皆炸」（#221 报告①③，用户现场故障），D-FT9 改判据为宿主钉死——未钉死时
  // available()=false、隐身不被路由，WEB_PROVIDER_AMBIGUOUS 不再由本插件触发（oracle §1 五格表第 3 格）。
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }) });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001，未注册即红属预期）");
  assert.equal(m.provider.available(), false, "未钉死隐身：available 判据 = 宿主 web 行钉死（DR-2）");
  assert.equal(m.seam.select().id, HTTP_HOST_ID, "AMBIGUOUS 不再触发=未钉死 available=false 隐身（#245 矩阵格）");
  await m.dispose();
});

// ─────────────── 钉固 #245（#221 子包）：半开态修复矩阵（fetch-v040-oracle.md §1 五格表 + A5） ───────────────
// 五格表（DR-2 翻正后预期）：
//   ① search-chain ∧ false → 半开态官方 HTTP 直连直通，供应商零出站（M1）
//   ② auto       ∧ false → http（FT-002#1/#2 与 FT-003#1/#2 承载，值不变）
//   ③ auto       ∧ true  → http，AMBIGUOUS 不再触发（FT-003#6 翻钉格承载）
//   ④ http       ∧ true  → http，插件隐身，供应商零调用（M2）
//   ⑤ search-chain ∧ true → search-chain 选中（M3 + FT-002#5）
// 防御与降级格：未钉死 ∧ true 的 fetch 直调 = 防御性 CHAIN_NOT_CONFIGURED（M4）；读失败降级 false（M5）；
// override 层双向 live 现读（M6）。A5 三层门：任一层假＝零供应商出站（M1 供应商面 + M3 条目层格）。

test("#245 M1 五格①半开态（钉死 search-chain ∧ fetchTakeover=false）：官方 HTTP 直连直通四输入逐位、供应商零、开关不被代开", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const served = [];
  const official = {
    async fetch(req, signal) {
      served.push({ url: req?.url, aborted: signal?.aborted ?? false });
      if (String(req?.url).includes("/boom")) {
        throw Object.assign(new Error("official leg boom"), { name: "WebError", code: "WEB_PROVIDER_ERROR" });
      }
      return {
        url: req.url,
        statusCode: String(req.url).includes("/missing-404") ? 404 : 200,
        body: { kind: "html", content: "official-direct-body" },
        truncated: false,
      };
    },
  };
  const h = harness({
    config: makeFetchConfig({ fetchTakeover: false, fetchEntries: [fetchEntry()] }),
    webPin: FETCH_PROVIDER_ID,
    official,
  });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.provider.available(), true, "钉死即选中：available 判据=宿主 web 行钉死，fetchTakeover=false 不再制造半开硬错（#221 现场根因）");
  const picked = m.seam.select(FETCH_PROVIDER_ID); // 修复前此句即 WEB_PROVIDER_CONFIGURED_UNAVAILABLE 硬错（宿主 resolveProvider L305-329 实证）＝本格红证点
  assert.equal(picked.id, FETCH_PROVIDER_ID, "宿主钉死后选择成功（硬错态消除）");
  // 验收四输入（FT-003 修订注·验收新增半开格）：公网成功/非 2xx/localhost/私网逐位＝官方直通
  for (const url of [PUBLIC_URL, "https://pub.example.com/missing-404", "http://127.0.0.1:9/loopback", "http://10.0.0.1/private"]) {
    const res = await picked.fetch({ url });
    const last = served[served.length - 1];
    assert.equal(last.url, url, "直通腿收到原始 url——不过提取商腿形态预闸/SSRF 全闸（官方『可访问内网和本机』语义，行为=官方 http provider）");
    assert.equal(res.url, url, "官方腿结果原样返回（不映射、不伪造提取商字段）");
    assert.equal(res.statusCode, url.includes("/missing-404") ? 404 : 200, "非 2xx 是结果非异常（宿主语义同形）");
    assertFetchResultShape(res, { kind: "html" });
  }
  // 官方腿异常原样上抛（不包复合码、不吞原因）
  const boom = await picked.fetch({ url: "https://pub.example.com/boom" }).then(() => null, (e) => e);
  assert.equal(boom?.code, "WEB_PROVIDER_ERROR", "官方腿异常原样上抛");
  assert.equal(boom?.message, "official leg boom", "异常文案原样（官方腿失败非提取商侧责任，不并入链侧口径）");
  // 三层门红线（A5）：直通 ≠ 自动开接管——供应商面恒零、开关值不动；新增 SRH-008 仅写自身 fetchLog。
  assert.equal(h.fetchFn.calls.length, 0, "提取商请求恒零（半开直通零供应商出站）");
  assert.equal(h.transport.openCount(), 0, "供应商 transport.open 零调用（#245 矩阵格断言）");
  assert.equal(m.host.configuration().find((r) => r.entry === m.host.entry)?.inherited?.fetchTakeover ?? false, false,
    "fetchTakeover=false 恒真断言：直通不得以替用户开开关造绿（DR-2 测试红线）");
  await flush();
  assert.equal(m.host.editor.calls.length, 5, "四个成功与一个失败的真实半开调用各只写一条 fetchLog，不修改 web 行/开关");
  assert.equal(m.host.configuration().find((r) => r.entry === m.host.entry)?.override?.fetchLog?.length, 5, "半开态五次 routed fetch 恰留五条记录");
  await m.dispose();
});

test("#245 M2 五格④（web 行钉 http ∧ fetchTakeover=true）：插件 available=false 隐身、http 服务、供应商零调用", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: HTTP_HOST_ID });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.provider.available(), false, "宿主 base 默认钉 http 本身即钉死且非 search-chain → 隐身（FT-003 修订注『缺省值判定不变』）");
  assert.equal(m.seam.select(HTTP_HOST_ID).id, HTTP_HOST_ID, "http 服务本行（官方默认基线形态零感知）");
  assert.equal(h.fetchFn.calls.length, 0, "供应商零调用");
  assert.equal(h.transport.openCount(), 0, "供应商 transport.open 零调用");
  await m.dispose();
});

test("#245 M3 五格⑤（钉死 ∧ fetchTakeover=true）：链选中走现行提取路径；条目层假（无启用条目）→ 终态带码零出站（A5）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 层全真（钉死 ∧ 开关 ∧ 启用条目）→ 现行链路径逐字节不动
  const h = harness({
    config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }),
    webPin: FETCH_PROVIDER_ID,
    official: { async fetch() { throw new Error("直通腿不得在接管态被调用"); } },
  });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.seam.select(FETCH_PROVIDER_ID).id, FETCH_PROVIDER_ID, "钉死 ∧ 开关开 = 选中本插件");
  h.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: PUBLIC_URL, raw_content: "正文-ok", response_code: 200 }] } });
  const res = await m.provider.fetch({ url: PUBLIC_URL });
  assertFetchResultShape(res);
  assert.equal(res.body.content, "正文-ok", "五格⑤走现行提取路径（提取商命中，非直通腿）");
  await m.dispose();
  // A5：第三层假（开关开但无启用条目）→ 零供应商出站、终态带码
  const h2 = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry({ enabled: false })] }), webPin: FETCH_PROVIDER_ID });
  const m2 = await mount(mod, h2);
  await assert.rejects(m2.provider.fetch({ url: PUBLIC_URL }),
    (e) => String(e?.code).startsWith("CHAIN_") || String(e?.code).startsWith("FETCH_"), "A5：条目层假=零外发、显性带码终态");
  assert.equal(h2.fetchFn.calls.length, 0, "A5：条目层假时提取商监听恒零");
  await m2.dispose();
});

test("#245 M4 防御格：未钉死 ∧ fetchTakeover=true 直调 fetch → CHAIN_NOT_CONFIGURED（message 嵌 CODE: 前缀）、零出站", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 钉固 #245：宿主选择期已挡未钉死路由，插件侧该直调仅防御面可达——
  // 抛既有 CHAIN_NOT_CONFIGURED 类码（不新设码），message 前缀嵌 `CODE: `（#221 报告⑤：宿主只给
  // HarnessError 附结构化码，自定义错误码需在文案内自嵌）。
  const served = [];
  const official = { async fetch(req) { served.push(req?.url); return { url: req.url, statusCode: 200, body: { kind: "text", content: "x" }, truncated: false }; } };
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), official });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.provider.available(), false, "未钉死 available=false（隐身判据）");
  h.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: PUBLIC_URL, raw_content: "x", response_code: 200 }] } });
  await assert.rejects(m.provider.fetch({ url: PUBLIC_URL }),
    (e) => e?.code === "CHAIN_NOT_CONFIGURED" && /^CHAIN_NOT_CONFIGURED: /.test(String(e?.message)),
    "防御性拒绝：既有码 + message 前缀嵌 ASCII 码字样（D-FT9/#221 报告⑤）");
  assert.equal(h.fetchFn.calls.length, 0, "防御拒绝先于任何提取商出站");
  assert.equal(h.transport.openCount(), 0, "防御拒绝零 transport.open");
  assert.equal(served.length, 0, "防御拒绝零兜底腿拨号");
  await m.dispose();
});

test("#245 M5 降级格：configuration() 读失败 → available=false、fetch 防御拒绝、零抛穿（fail-closed）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 钉固 #245（DR-2 ④）：判据读失败按 false 降级（与现行 available 降级同构），绝不因读不到而私自接管出站。
  const served = [];
  const official = { async fetch(req) { served.push(req?.url); return { url: req.url, statusCode: 200, body: { kind: "text", content: "x" }, truncated: false }; } };
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: { throws: true }, official });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.provider.available(), false, "读失败 → false（零抛穿：宿主 listProviders/select 不得被插件拖崩）");
  h.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: PUBLIC_URL, raw_content: "x", response_code: 200 }] } });
  await assert.rejects(m.provider.fetch({ url: PUBLIC_URL }),
    (e) => e?.code === "CHAIN_NOT_CONFIGURED", "读失败按未钉死处理：防御性带码拒绝，不出站（env 钉死残余同族口径）");
  assert.equal(h.fetchFn.calls.length, 0, "降级零提取商出站");
  assert.equal(served.length, 0, "降级零兜底腿拨号");
  await m.dispose();
});

test("#245 M6 provider 面 override 层：override 覆盖 inherited 双向 live 现读（不缓存）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // 钉固 #245：行有效值 = override 覆盖 inherited（dsh-config-editor configuration() 行形状实证）；
  // 每次判定现读 configuration()——保存后下一次判定即新值（CFG-004 同族）。判定器单元矩阵见
  // ft-oracle-provider-hostpin.test.js；本格钉 index.js 装配接线后的 provider 面端到端。
  const h = harness({ config: makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()] }), webPin: { inherited: { fetchProvider: "http" } } });
  const m = await mount(mod, h);
  assert.ok(m.provider, "fetch provider 必须已注册于 fetch registry（FT-001）");
  assert.equal(m.provider.available(), false, "inherited=http（宿主 base 默认钉）→ 未钉死");
  const webRow = m.host.configuration().find((r) => r.entry?.options?.id === "web");
  assert.ok(webRow, "web 行在场（装载注入面）");
  await m.host.editor.edit(webRow.entry, async () => ({ fetchProvider: FETCH_PROVIDER_ID }));
  assert.equal(m.provider.available(), true, "override 钉 search-chain 覆盖 inherited http → 立即生效（用户经设置面板钉死的层形）");
  await m.host.editor.edit(webRow.entry, async () => ({ fetchProvider: "http" }));
  assert.equal(m.provider.available(), false, "override 反向覆盖解除钉死 → 立即隐身");
  await m.dispose();
});
