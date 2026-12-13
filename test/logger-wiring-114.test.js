// 生产日志通道接线（DSH-006，Refs #114）。
// 规格依据：docs/specs/draft/dsh-integration.md DSH-006（宿主日志通道接线与降级）——
//   ① 装配点单点从 cordis ctx.logger 派生 log：POOL-006 换 key 事件真实送达宿主（且事件内无
//      key 明文 / 无代理认证 / 无带查询原始 URL，CFG-003 + DSH-006 脱敏红线）；
//   ② ctx.logger 缺席（降级宿主形状）装载与搜索零抛，终态同形；
//   ③ FT-006c 兜底诊断事件经真实装配路径出现在宿主通道（结果通道沿 FT-006 既有钉，本文件不重复）；
//   ④ 注入面（testDeps.log / fetchDeps.log）优先级高于宿主通道（缺省语义不变）。
// 台架复用：既有池台架（pool-oracle-kit：真实 openai 适配器 + fake-fetch 401 脚本 → 真实轮替）、
//   装配台架（hostApply/assembly-harness 的宿主形态替身 + 真实 apply）、fetch 台架（fetch-oracle 形状）。
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./helpers/contract.js";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";
import { hermeticEnvKeys } from "./helpers/assembly-harness.js";
import { createHostShapeFakeHost, makeFakeLogger } from "./helpers/fake-host.js";
import { createControlledClock } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_KEY } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createLogCapture, assertNoCredentialUserinfo, collectStrings } from "./helpers/redact.js";
import {
  assertNoPoolKeys,
  credentialSeedFor,
  refPoolOf,
} from "./helpers/pool-oracle-kit.js";
import { makeFetchConfig } from "./helpers/fetch-oracle.js";
import { deriveHostLog, sanitizeLogText, NOOP_LOG } from "../src/host-log.js";

const WP = "DSH-006 src/index.js + src/host-log.js（Refs #114）";

async function load(t) {
  const res = await tryImportSrc("index.js");
  if (failIfUnimplemented(t, res, WP, "DSH-006")) return null;
  return res.module;
}

/** 池条目 401 全败的装配台架：真实 apply + 宿主形态替身 + 真实生产 openai 适配器（不注入 chain 桩）。 */
function poolAssembly(mod, { logger, letters = "AB" }) {
  const cfg = C.makeSavedConfig(
    [{ id: "p", type: "openai", name: "池条目", enabled: true, credentialRefs: refPoolOf(letters) }],
    { useOfficialDeepSeekSearch: false, timeoutMs: 8000 },
  );
  const fetchFn = createFakeFetch({ default: "never" });
  fetchFn.when(/api\.openai\.com/).responds({ status: 401, body: { error: { message: "synthetic refusal" } } });
  const host = createHostShapeFakeHost({
    inject: mod.inject,
    config: structuredClone(cfg),
    credentials: createFakeCredentials({ refs: credentialSeedFor(letters) }),
    ...(logger === undefined ? {} : { logger }),
  });
  const cleanup = mod.apply(host.ctx, structuredClone(cfg), { official: null, fetch: fetchFn });
  return { host, cleanup, provider: host.searchRegistrations()[0], fetchFn };
}

// ─────────────── ① 池轮替 warn 经装配点真实送达宿主 logger ───────────────

test("①池轮替 warn 真实送达宿主 logger（DSH-006/POOL-006，Refs #114）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  hermeticEnvKeys(t);
  const { host, cleanup, provider, fetchFn } = poolAssembly(mod, {});

  const err = await provider.search({ query: "合成查询 池轮替" }, undefined).then(
    () => null,
    (e) => e,
  );
  assert.ok(err, "2 元池 401 全败必须以搜索终态错误收束");
  assert.equal(err.code, C.CHAIN_CODES.UPSTREAM_FAILURES, "终态码 = FB-004 上游全败");

  assert.ok(host.logger, "前置条件：宿主替身 logger 面在场（真宿主根上下文内置）");
  const rotation = host.logger.records.filter((r) =>
    r.args.some((a) => typeof a === "string" && a.includes("key 轮替")),
  );
  assert.equal(rotation.length, 1, "2 元池一次换 key → 恰一条轮替事件（POOL-006③ 事件数 = 换 key 次数）");
  assert.equal(rotation[0].level, "warn", "轮替事件按 warn 级送达宿主");
  const fields = rotation[0].args[1];
  assert.equal(fields.entryId, "p", "事件含条目 id");
  assert.equal(fields.type, "openai");
  assert.equal(fields.fromIndex, 1, "事件含轮替前池内序号");
  assert.equal(fields.toIndex, 2, "事件含轮替后池内序号");
  assert.equal(fields.code, C.ENTRY_CODES.CREDENTIALS, "事件含 FB-005 分类码");
  assert.equal(fetchFn.calls.length, 2, "台架自证：两把 key 各出站一次（轮替真实发生）");

  // 脱敏红线（DSH-006/CFG-003/POOL-006③）：宿主通道全文无 key 明文、无代理认证、无带查询原始 URL。
  const text = host.logger.text();
  assertNoPoolKeys(assert, text, ["A", "B"], "宿主日志");
  assertNoCredentialUserinfo(t, host.logger.records, "宿主 logger 记录");
  for (const s of collectStrings(host.logger.records)) {
    assert.ok(!/\/\/\S*[?#]\S/.test(s), `宿主日志不得出现带查询/片段的原始 URL（CFG-003）：${s}`);
  }

  await cleanup();
  await host.disposeAll();
});

test("①b 注入面优先：testDeps.log 在场时宿主通道零记录（缺省语义不变）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  hermeticEnvKeys(t);
  const cap = createLogCapture();
  const cfg = C.makeSavedConfig(
    [{ id: "p", type: "openai", name: "池条目", enabled: true, credentialRefs: refPoolOf("AB") }],
    { useOfficialDeepSeekSearch: false, timeoutMs: 8000 },
  );
  const fetchFn = createFakeFetch({ default: "never" });
  fetchFn.when(/api\.openai\.com/).responds({ status: 401, body: { error: { message: "synthetic refusal" } } });
  const host = createHostShapeFakeHost({
    inject: mod.inject,
    config: structuredClone(cfg),
    credentials: createFakeCredentials({ refs: credentialSeedFor("AB") }),
  });
  const cleanup = mod.apply(host.ctx, structuredClone(cfg), { official: null, fetch: fetchFn, log: cap.log });
  await provider_search_expect_rejects(host);
  assert.ok(
    cap.text().includes("key 轮替"),
    "注入面照常收到轮替事件（FT-006#3 注入面先例不回退）",
  );
  assert.equal(host.logger.records.length, 0, "宿主通道不得被注入面之外的第二路写入（单点派生）");
  await cleanup();
  await host.disposeAll();
});

async function provider_search_expect_rejects(host) {
  const provider = host.searchRegistrations()[0];
  const err = await provider.search({ query: "合成查询" }, undefined).then(() => null, (e) => e);
  assert.ok(err, "终态错误必须上抛（DSH-002 原样）");
}

// ─────────────── ② 降级宿主形状（ctx.logger 缺席）零抛 ───────────────

test("②ctx.logger 缺席：装载、搜索、卸载全程零抛且终态同形（DSH-006 降级回落）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  hermeticEnvKeys(t);
  const { host, cleanup, provider } = poolAssembly(mod, { logger: false });
  assert.equal(host.ctx.logger, undefined, "前置条件：降级宿主形状 = ctx.logger 缺席");
  assert.equal(host.logger, undefined, "替身观测面同为缺席");

  const err = await provider.search({ query: "合成查询 降级形状" }, undefined).then(
    () => null,
    (e) => e,
  );
  assert.ok(err, "降级形状下终态错误仍原样上抛（DSH-002）");
  assert.equal(err.code, C.CHAIN_CODES.UPSTREAM_FAILURES, "终态码与 ① 同形（通道缺席不改变结果面）");
  assert.equal(err.details.attempts[0].code, C.ENTRY_CODES.CREDENTIALS, "归因码与 ① 同形");
  await cleanup();
  await host.disposeAll(); // 卸载路径零抛（含 closeAll 缺省面）
});

test("②b 形态不符宿主（无任何分级方法）同样回落，装载不抛", async () => {
  const shaped = { logger: { exporter: () => {} } }; // 有服务体、零分级方法 = 降级形状
  assert.equal(deriveHostLog(shaped), NOOP_LOG, "形态探测：零分级方法 → NOOP_LOG");
  assert.doesNotThrow(() => deriveHostLog(shaped)("warn", "任何消息", { a: 1 }));
  assert.equal(deriveHostLog(undefined), NOOP_LOG);
  assert.equal(deriveHostLog({}), NOOP_LOG);
});

// ─────────────── ③ FT-006c 兜底诊断事件经真实装配路径到达宿主通道 ───────────────

test("③FT-006c：兜底事件经装配点派生通道送达宿主 logger（fetchDeps 不注入 log）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  hermeticEnvKeys(t);
  const cfg = makeFetchConfig({
    fetchTakeover: true,
    fetchOfficialFallback: true,
    timeoutMs: 8000,
    fetchEntries: [
      { id: "fe-1", type: "tavily-extract", name: "Tavily Extract", enabled: true, credentialRef: "fleetseek/fetch/fe-1" },
    ],
  });
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  fetchFn.when(/.*/).fails({ error: new Error("vendor down") });

  const fetchProviderBox = {};
  const host = createHostShapeFakeHost({
    inject: mod.inject,
    config: structuredClone(cfg),
    // #245（DR-2）注入面翻钉：fetch provider available() 判据=宿主 web 行钉死 search-chain——
    // 本格走链+兜底腿需铺 web 行（装配线断言不动）。
    extraRows: [{ entryId: "web", config: { fetchProvider: "search-chain" } }],
    credentials: createFakeCredentials({ refs: { "fleetseek/fetch/fe-1": SYNTHETIC_KEY("fetch-fe1") } }),
  });
  const web = new Proxy(host.ctx.web, {
    get(target, prop) {
      if (prop === "registerFetchProvider") {
        return (p) => {
          fetchProviderBox.provider = p;
          return () => {};
        };
      }
      return Reflect.get(target, prop);
    },
  });
  const ctx = Object.create(host.ctx, { web: { value: web, enumerable: true } });
  // 关键：fetchDeps 在场但**不含 log**——生产缺省 = 装配点派生的宿主通道（被测接线面）。
  const cleanup = mod.apply(ctx, structuredClone(cfg), {
    chain: { async search() { return { sources: [], truncated: false }; }, release() {} },
    official: null,
    fetch: fetchFn,
    fetchDeps: {
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      clock,
      env: {},
      credentials: createFakeCredentials({ refs: { "fleetseek/fetch/fe-1": SYNTHETIC_KEY("fetch-fe1") } }),
      officialFetchProvider: {
        async fetch(req) {
          return {
            url: req.url,
            statusCode: 200,
            body: { kind: "text", content: "fallback-leg-body-1234" },
            truncated: false,
          };
        },
      },
    },
  });

  const url = "https://pub.example.com/docs";
  const res = await fetchProviderBox.provider.fetch({ url }, undefined);
  assert.equal(res.body.content, "fallback-leg-body-1234", "c 格结果通道：兜底腿正文（结果面沿 FT-006#3 既有钉）");

  const text = host.logger.text();
  // 翻钉 Refs #292：NAM-008 矩阵第 10 行「官方兜底腿」→「本机获取」
  assert.match(text, /本机获取/, "宿主通道须记录本机获取事件（FT-006c 诊断面经本包装线可达）");
  assert.match(text, /vendor down|ENTRY_|提取商/, "诊断事件含插件侧失败原因要素（FT-006c）");
  const levels = host.logger.records.filter((r) => r.args.some((a) => typeof a === "string" && a.includes("本机获取"))).map((r) => r.level);
  assert.ok(levels.includes("warn") && levels.includes("info"), "终态失败 warn + 本机获取完成 info 两事件俱在");

  // 脱敏红线：提取商 key 明文不入宿主通道。
  assert.ok(!text.includes(SYNTHETIC_KEY("fetch-fe1")), "宿主日志不得出现条目 key 明文（CFG-003）");
  assertNoCredentialUserinfo(t, host.logger.records, "fetch 宿主 logger 记录");

  await cleanup();
  await host.disposeAll();
});

// ─────────────── 脱敏闸与分级映射（DSH-006 红线单元面） ───────────────

test("④sanitizeLogText：userinfo→端点、query/fragment 剥除、不可解析置换、干净 URL 原样", () => {
  assert.equal(
    sanitizeLogText("经代理 http://syn-user:***@syn-proxy.invalid:8080/tunnel?token=*** 失败"),
    "经代理 http://syn-proxy.invalid:8080 失败",
    "代理 userinfo + query → 仅 scheme://host（endpointOf 语义）",
  );
  assert.equal(
    sanitizeLogText("PAC 来源 https://pac.invalid/acceleration.pac?v=3#frag"),
    "PAC 来源 https://pac.invalid/acceleration.pac",
    "带查询/片段原始 URL → 剥除 query/fragment（pacSourceOf 语义）",
  );
  assert.equal(sanitizeLogText("socks5://u:***@h.invalid:1080"), "socks5://h.invalid:1080", "非 http scheme 同样过闸");
  assert.equal(sanitizeLogText("裸端点 syn-user:***@host.invalid 拒绝"), "裸端点 [URL已脱敏] 拒绝", "裸 user:pass@host → 占位符");
  const broken = sanitizeLogText("坏形态 http://[bad url");
  assert.ok(broken.includes("[URL已脱敏]") && !broken.includes("://"), `解析失败 → 占位符（残词无 scheme 无凭据）：${broken}`);
  assert.equal(
    sanitizeLogText("坏 http://syn-user:***@[/bad/x 结束"),
    "坏 [URL已脱敏] 结束",
    "不可解析且携带凭据的形态整体置换",
  );
  assert.equal(
    sanitizeLogText("多 URL http://a:***@p1.invalid:8080 与 https://x.invalid/p?q=1"),
    "多 URL http://p1.invalid:8080 与 https://x.invalid/p",
    "同串多 URL 逐处过闸",
  );
  assert.equal(
    sanitizeLogText("https://api.openai.com/v1/responses 正常"),
    "https://api.openai.com/v1/responses 正常",
    "无凭据无查询的 URL 原样（可操作性）",
  );
  assert.equal(sanitizeLogText("条目「池条目」(p) 直连请求失败（ECONNREFUSED）"), "条目「池条目」(p) 直连请求失败（ECONNREFUSED）");
});

test("⑤deriveHostLog：分级映射 + 字段透传 + 结构化字段深度脱敏 + 投递失败不阻路径", () => {
  const logger = makeFakeLogger();
  const log = deriveHostLog({ logger }, { name: "unit" });
  log("warn", "search-chain key 轮替", { entryId: "p", fromIndex: 1, toIndex: 2, code: "ENTRY_CREDENTIALS" });
  log("debug", "d");
  log("info", "i");
  log("error", "e");
  log("bogus-level", "未知级并入 info");
  assert.deepEqual(
    logger.records.map((r) => r.level),
    ["warn", "debug", "info", "error", "info"],
    "debug/info/warn/error 同名映射；未知级并入 info 不静默丢",
  );
  assert.deepEqual(logger.records[0].args, ["search-chain key 轮替", { entryId: "p", fromIndex: 1, toIndex: 2, code: "ENTRY_CREDENTIALS" }]);
  assert.ok(logger.records.every((r) => r.name === "unit"), "命名 Logger 面（ctx.logger(name)）带名字元数据");

  // 结构化字段内的 URL 形态同样过闸（嵌套数组/对象）。
  log("warn", "路由", { nested: [{ proxy: "http://u:***@p.invalid:8080?x=1" }], endpoint: "p.invalid:8080" });
  const nested = logger.records[5].args[1];
  assert.equal(nested.nested[0].proxy, "http://p.invalid:8080", "字段内 URL 进宿主前过脱敏闸");
  assert.equal(nested.endpoint, "p.invalid:8080", "既有 endpointOf 脱敏面文本原样（零二次加工）");

  // 投递失败（宿主 exporter 抛）不得外抛。
  const boom = { warn: () => { throw new Error("exporter down"); }, info: () => {}, error: () => {}, debug: () => {} };
  assert.doesNotThrow(() => deriveHostLog({ logger: boom })("warn", "任何", { a: 1 }));

  // 部分分级方法面（宿主命名面缺 debug）：该级丢弃不抛，其余照常。
  const partial = { warn: () => {}, info: () => {} };
  const logPartial = deriveHostLog({ logger: partial });
  assert.doesNotThrow(() => logPartial("debug", "无 debug 面"));
});

test("⑥命名面故障回落：ctx.logger 不可调名但自身带分级方法仍可用", () => {
  const records = [];
  const svc = { warn: (m) => records.push(m), info: () => {}, error: () => {}, debug: () => {} };
  // svc 非函数 → 直接用服务本身（不抛、不回落 NOOP）
  const log = deriveHostLog({ logger: svc });
  assert.notEqual(log, NOOP_LOG);
  log("warn", "plain service face");
  assert.deepEqual(records, ["plain service face"]);
  // 可调名但调用抛：回落服务自身的分级方法
  const records2 = [];
  const svc2 = Object.assign(() => { throw new Error("named face down"); }, { warn: (m) => records2.push(m), info: () => {}, error: () => {}, debug: () => {} });
  const log2 = deriveHostLog({ logger: svc2 });
  log2("warn", "fallback to service");
  assert.deepEqual(records2, ["fallback to service"]);
});
