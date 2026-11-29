// WP87 fetch 接管 sol-87 整改批次回归自测（#87；新增回归钉，非骨架）。
// 蓝图来源：/tmp/sol104-{probes,budget-policy,final-probes,more,isolation-guard,panel-guard}.mjs。
// 覆盖：P0-1 迟到拨号 / P0-2 回报闸 / P0-3 写闸织缝 / P0-4 升档明裁 / P0-5 空 host /
//       P0-6 预算 clamp / P0-7 裁决顺序 / P0-8 组播分类 / P1-1 兜底取消 / P2a CGNAT 边界 / G4 守卫。
// 安全红线：测试零非环回出站——official 腿经注入 officialFetchProvider 桩；G4 守卫经子进程自证。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createFetchChain } from "../src/fetch/chain.js";
import { createFetchProvider } from "../src/fetch/provider.js";
import { gateFetchUrl } from "../src/fetch/ssrf.js";
import { Config } from "../src/index.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import {
  makeSettingsState, withEnv, loadSection, settle, act, fire, one, ROLE, opsOf, secretPathsIn, fixtureEntries,
} from "./helpers/settings-panel-v02.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LEAK = "LEAK-MARKER-SSRF-7f3a";
const TA = "tavily-extract";
const entry = { id: "fe-1", type: TA, name: "fixture", enabled: true, credentialRef: "REF_A" };
const okResp = (item) => new Response(JSON.stringify({ results: [item] }), { status: 200 });

/** 拨号计数器 transport：open 即计数（任何 open = 真实出站，断言面）。 */
function countingTransport(item) {
  let dials = 0;
  return {
    transport: { open: () => { dials += 1; return { fetch: async () => okResp(item), close() {} }; } },
    dials: () => dials,
  };
}

// ───────────────────────────── P0-8 / P2a · SSRF 闸分类面 ─────────────────────────────

test("P0-8 IPv6 组播 ff00::/8 分类缺失修复：ff02::1 / ff00:: 三表面 reject（组播）", async () => {
  for (const u of ["http://[ff02::1]/", "http://[ff00::]/", "http://[ff0a::1]/x"]) {
    await assert.rejects(gateFetchUrl(u), (e) => e.code === "WEB_BLOCKED_URL" && e.details?.word === "组播", `${u} 须按组播拒绝`);
  }
});

test("P2a CGNAT 规格 100.64.0.0/10：64/127 边界 reject、63/128 对照放行", async () => {
  for (const u of ["http://100.64.0.0/", "http://100.64.0.1/", "http://100.127.255.254/"]) {
    await assert.rejects(gateFetchUrl(u), (e) => e.code === "WEB_BLOCKED_URL" && e.details?.word === "保留", `${u} 须按 CGNAT 保留拒绝`);
  }
  for (const u of ["http://100.63.255.255/", "http://100.128.0.0/"]) {
    await gateFetchUrl(u); // 不得拒绝（CGNAT 外）
  }
});

test("IPv4 映射私网 [::ffff:10.0.0.1] reject（私网）", async () => {
  await assert.rejects(gateFetchUrl("http://[::ffff:10.0.0.1]/"), (e) => e.code === "WEB_BLOCKED_URL" && e.details?.word === "私网");
});

// ───────────────────────────── P0-3 · 写闸织入真实 validate 缝 ─────────────────────────────

test("P0-3 Config['~standard'].validate：明文 apiKey REJECTED / 空 credentialRef REJECTED / 合法 PASSED", () => {
  const legal = Config["~standard"].validate({ fetchEntries: [{ id: "fe-1", type: TA, credentialRef: "REF_A" }] });
  assert.ok(!legal.issues, `合法条目须过闸：${legal.issues?.[0]?.message ?? ""}`);
  const secret = Config["~standard"].validate({ fetchEntries: [{ id: "fe-1", type: TA, credentialRef: "REF_A", apiKey: "SYNTH-SECRET" }] });
  assert.ok(secret.issues?.length >= 1, "明文 apiKey 字段必须被 validate 拒");
  assert.match(secret.issues[0].message, /明文 key/);
  const emptyRef = Config["~standard"].validate({ fetchEntries: [{ id: "fe-1", type: TA, credentialRef: "" }] });
  assert.ok(emptyRef.issues?.length >= 1, "空 credentialRef 免 key 形态必须被 validate 拒");
  assert.match(emptyRef.issues[0].message, /必须配置 key/);
});

// ───────────────────────────── P0-4 · 升档明裁封闭集覆盖 fetchEntries ─────────────────────────────

test("P0-4 secretCleanupOps 覆盖 fetchEntries 族：面板保存产出 fetchEntries[].apiKey unset", async () => {
  const state = makeSettingsState({
    user: {
      entries: [fixtureEntries()[0]],
      fetchEntries: [{ id: "fe-1", type: TA, credentialRef: "REF_A", apiKey: "SYNTH-SECRET" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
  });
  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection("p04-fetch-cleanup");
    const tree = await settle(view);
    await act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.equal(fetchStub.mutates().length, 1, "须恰一次 mutate");
    const ops = opsOf(fetchStub.mutates()[0]);
    const unsetApiKey = ops.filter((o) => o.op === "unset" && Array.isArray(o.path) && o.path[0] === "fetchEntries" && o.path[2] === "apiKey");
    assert.equal(unsetApiKey.length, 1, `fetchEntries[0].apiKey 必须被 unset（升档明裁封闭集）：${JSON.stringify(ops)}`);
    assert.deepEqual(secretPathsIn(ops), [], "ops 不得含秘密键名载荷");
  });
});

// ───────────────────────────── P0-1 · 迟到拨号（凭据/DNS 悬挂，终态后零迟到出站） ─────────────────────────────

test("P0-1 迟到拨号（凭据悬挂）：预算终态后凭据才落定，dials 恒 0", async () => {
  const clock = createControlledClock();
  let complete;
  const pending = new Promise((r) => { complete = r; });
  const { transport, dials } = countingTransport({ url: "https://public.example", raw_content: "OK" });
  const chain = createFetchChain({ clock, credentials: { resolve: () => pending }, transport });
  const p = chain.run({ url: "https://public.example", entries: [entry], budgetMs: 10 });
  const captured = p.then((ok) => { throw new Error("预期链超时终态，却成功：" + JSON.stringify(ok)); }, (e) => e);
  await flush();
  clock.advance(11); // 越过预算 → 条目超时终态
  const err = await captured;
  assert.equal(err.code, "WEB_FETCH_TIMEOUT", "预算耗尽终态码");
  assert.equal(dials(), 0, "终态前零拨号");
  complete({ value: "SYNTHETIC-KEY" }); // 迟到凭据落定
  await flush();
  assert.equal(dials(), 0, "迟到凭据落定后零迟到拨号（P0-1 每个 await 即检查点）");
  chain.release();
});

test("P0-1 迟到拨号（DNS 悬挂变体）：预算终态后 DNS 才落定，dials 恒 0", async () => {
  const clock = createControlledClock();
  let completeLookup;
  const pendingDns = (host) => new Promise((r) => { completeLookup = r; });
  const { transport, dials } = countingTransport({ url: "https://public.example", raw_content: "OK" });
  const chain = createFetchChain({
    clock,
    credentials: { resolve: async () => ({ value: "KEY" }) },
    dns: { lookup: (host) => pendingDns(host) },
    transport,
  });
  const p = chain.run({ url: "https://public.example", entries: [entry], budgetMs: 10 });
  const captured = p.then((ok) => { throw new Error("预期链超时终态，却成功：" + JSON.stringify(ok)); }, (e) => e);
  await flush();
  clock.advance(11);
  const err = await captured;
  assert.equal(err.code, "WEB_FETCH_TIMEOUT", "预算耗尽终态码（DNS 悬挂）");
  assert.equal(dials(), 0, "终态前零拨号（DNS 悬挂）");
  completeLookup(["93.184.216.34"]); // 迟到 DNS 落定（公网）
  await flush();
  assert.equal(dials(), 0, "迟到 DNS 落定后零迟到拨号（P0-1 DNS 变体）");
  chain.release();
});

// ───────────────────────────── P0-2 · 回报闸（public→私网 DNS 注入，零透传零兜底） ─────────────────────────────

test("P0-2 回报闸：public 请求、回报 private（DNS 注入）→ reject 零拨号、正文零透传", async () => {
  const clock = createControlledClock();
  const { transport, dials } = countingTransport({
    url: "https://private.example/secret", raw_content: LEAK, redirect_hops: ["https://private.example/secret"],
  });
  const lookups = [];
  const chain = createFetchChain({
    clock,
    credentials: { resolve: async () => ({ value: "KEY" }) },
    dns: { lookup: async (h) => { lookups.push(h); return [h === "private.example" ? "10.0.0.1" : "93.184.216.34"]; } },
    transport,
  });
  const p = chain.run({ url: "https://public.example", entries: [entry], budgetMs: 1000 });
  const captured = p.then((ok) => { throw new Error("预期回报闸拒绝，却成功：" + JSON.stringify(ok)); }, (e) => e);
  await flush();
  const err = await captured;
  assert.ok(err.code === "WEB_BLOCKED_URL" || err.code === "WEB_INVALID_URL", `回报闸须政策拒绝，实为 ${err.code}`);
  assert.equal(dials(), 1, "仅一次供应商拨号（获取回报），回报闸拒绝后零额外拨号");
  assert.ok(!JSON.stringify(err).includes(LEAK), "正文 LEAK_MARKER 零透传");
  chain.release();
});

test("P0-2 回报闸：redirect_hops 含环回 → reject（逐 hop 过闸）", async () => {
  const clock = createControlledClock();
  const { transport } = countingTransport({ url: "http://127.0.0.1/", raw_content: LEAK, redirect_hops: ["http://127.0.0.1/"] });
  const chain = createFetchChain({
    clock,
    credentials: { resolve: async () => ({ value: "KEY" }) },
    transport,
  });
  const p = chain.run({ url: "https://public.example", entries: [entry], budgetMs: 1000 });
  await assert.rejects(p, (e) => e.code === "WEB_BLOCKED_URL", "环回 hop 须逐闸拒绝");
  chain.release();
});

// ───────────────────────────── P0-5 · 空 host 形态（WHATWG 复活前终态拒绝） ─────────────────────────────

test("P0-5 空 host `http:///secretpath`：终态拒绝，官方腿零拨号", async () => {
  const clock = createControlledClock();
  let officialDials = 0;
  const { transport } = countingTransport({ url: "https://public.example", raw_content: "OK" });
  const provider = createFetchProvider({
    getSwitch: () => true,
    getConfig: () => ({ fetchTakeover: true, fetchEntries: [entry], fetchOfficialFallback: true, timeoutMs: 1000 }),
    fetchDeps: {
      transport, clock, env: {},
      credentials: { resolve: async () => ({ value: "KEY" }) },
      officialFetchProvider: { fetch: async () => { officialDials += 1; return { url: "http://secretpath/", statusCode: 200, body: { kind: "text", content: "X" }, truncated: false }; } },
    },
  }).provider;
  await assert.rejects(provider.fetch({ url: "http:///secretpath" }), (e) => e.code === "WEB_INVALID_URL" || e.code === "WEB_BLOCKED_URL");
  assert.equal(officialDials, 0, "空 host 形态终态拒绝，官方腿零拨号（P0-5 WHATWG 复活拦截）");
});

// ───────────────────────────── P0-6 · 预算 clamp（耗尽零官方拨号） ─────────────────────────────

test("P0-6 预算耗尽：remaining≤0 → WEB_FETCH_TIMEOUT，官方腿零拨号", async () => {
  const clock = createControlledClock();
  let officialDials = 0;
  const { transport } = countingTransport({ url: "https://public.example", raw_content: "OK" });
  // 凭据悬挂使链条目在预算内不推进 → 预算耗尽。
  const pendingCred = new Promise(() => {}); // 永不落定
  const provider = createFetchProvider({
    getSwitch: () => true,
    getConfig: () => ({ fetchTakeover: true, fetchEntries: [entry], fetchOfficialFallback: true, timeoutMs: 10 }),
    fetchDeps: {
      transport, clock, env: {},
      credentials: { resolve: () => pendingCred },
      officialFetchProvider: { fetch: async () => { officialDials += 1; return { url: "x", statusCode: 200, body: { kind: "text", content: "X" }, truncated: false }; } },
    },
  }).provider;
  const p = provider.fetch({ url: "https://public.example" });
  const captured = p.then((ok) => { throw new Error("预期预算耗尽终态，却成功：" + JSON.stringify(ok)); }, (e) => e);
  await flush();
  clock.advance(11); // 越过 10ms 预算
  const err = await captured;
  assert.equal(err.code, "WEB_FETCH_TIMEOUT", "预算耗尽终态码（P0-6）");
  assert.equal(officialDials, 0, "预算耗尽零官方拨号（P0-6 绝不带零预算拨号）");
});

// ───────────────────────────── P0-7 · 裁决顺序（条目 URL 闸先于 key 遍历，双态） ─────────────────────────────

test("P0-7 私网目标 http://10.0.0.1/：有 key 与无 key 双态均 reject，官方腿零拨号", async () => {
  for (const hasKey of [true, false]) {
    const clock = createControlledClock();
    let officialDials = 0;
    const { transport, dials } = countingTransport({ url: "https://public.example", raw_content: "OK" });
    const provider = createFetchProvider({
      getSwitch: () => true,
      getConfig: () => ({ fetchTakeover: true, fetchEntries: [entry], fetchOfficialFallback: true, timeoutMs: 1000 }),
      fetchDeps: {
        transport, clock, env: {},
        credentials: { resolve: async () => (hasKey ? { value: "KEY" } : undefined) },
        officialFetchProvider: { fetch: async () => { officialDials += 1; return { url: "x", statusCode: 200, body: { kind: "text", content: "X" }, truncated: false }; } },
      },
    }).provider;
    await assert.rejects(provider.fetch({ url: "http://10.0.0.1/" }), (e) => e.code === "WEB_BLOCKED_URL", `hasKey=${hasKey} 私网须政策拒绝`);
    assert.equal(officialDials, 0, `hasKey=${hasKey} 私网零官方拨号（P0-7 独立重闸）`);
    assert.equal(dials(), 0, `hasKey=${hasKey} 私网零供应商拨号（P0-7 闸先于 key 遍历）`);
  }
});

// ───────────────────────────── P1-1 · 兜底期取消 → WEB_ABORTED ─────────────────────────────

test("P1-1 兜底期取消：官方腿在途取消映射 WEB_ABORTED（非组合码降级）", async () => {
  const clock = createControlledClock();
  let officialStarted;
  const officialReady = new Promise((r) => { officialStarted = r; });
  // 链条目快速失败（500）→ 官方腿发起；官方腿在途取消。
  const failFetch = async () => new Response("server error", { status: 500 });
  const provider = createFetchProvider({
    getSwitch: () => true,
    getConfig: () => ({ fetchTakeover: true, fetchEntries: [entry], fetchOfficialFallback: true, timeoutMs: 1000 }),
    fetchDeps: {
      transport: { open: () => ({ fetch: failFetch, close() {} }) },
      clock, env: {},
      credentials: { resolve: async () => ({ value: "KEY" }) },
      officialFetchProvider: {
        fetch: async ({ url }, signal) => {
          officialStarted();
          await new Promise((_, reject) => {
            const onAbort = () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); };
            if (signal?.aborted) return onAbort();
            signal?.addEventListener("abort", onAbort, { once: true });
          });
        },
      },
    },
  }).provider;
  const ac = new AbortController();
  const p = provider.fetch({ url: "https://public.example" }, ac.signal);
  const captured = p.then((ok) => { throw new Error("预期取消终态，却成功：" + JSON.stringify(ok)); }, (e) => e);
  await officialReady; // 等官方腿发起
  ac.abort();
  const err = await captured;
  assert.equal(err.code, "WEB_ABORTED", "兜底期取消必须映射 WEB_ABORTED（P1-1）");
  assert.match(err.message, /取消/);
});

// ───────────────────────────── G4 · 离线守卫自证（子进程，零交叉污染） ─────────────────────────────

test("G4 守卫拦截真实出站：api.tavily.com 被拒、环回/*.invalid 放行（子进程自证）", () => {
  const script = [
    "await import('./scripts/fetch-offline-guard.mjs');",
    "const probe = async (u, label) => {",
    "  try { await fetch(u); console.log(label + ': UNEXPECTED-SUCCESS'); }",
    "  catch (e) { const m = String(e?.message ?? ''); console.log(label + ': ' + (m.includes('ORACLE-GUARD') ? 'guard-denied' : 'allowed-other:' + m.slice(0, 30))); }",
    "};",
    "await probe('https://api.tavily.com/extract', 'TAVILY');",
    "await probe('http://10.0.0.1/x', 'PRIVATE');",
    "await probe('http://127.0.0.1:1/x', 'LOOPBACK');",
    "await probe('http://a.invalid/x', 'INVALID');",
  ].join("\n");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, encoding: "utf8", timeout: 30000 });
  assert.ok(!r.stderr.includes("AssertionError"), "守卫自证断言失败：" + r.stderr.slice(0, 400));
  assert.match(r.stdout, /TAVILY: guard-denied/, "api.tavily.com 必须被守卫拦截");
  assert.match(r.stdout, /PRIVATE: guard-denied/, "私网 10.0.0.1 必须被守卫拦截");
  assert.ok(!r.stdout.includes("LOOPBACK: guard-denied"), "环回 127.0.0.1 必须放行（不得被守卫拦截）");
  assert.ok(!r.stdout.includes("INVALID: guard-denied"), "*.invalid 必须放行（不得被守卫拦截）");
});

// G1-helper 盲区覆盖（P1-3 a）：骨架 G1 的 readdirSync(test/) 不递归 test/helpers/，
// fetch-oracle.js 等 helper 实际从未被扫。本自测补扫 helpers 全目录（同骨架判据）。
test("G1-helper 盲区：fetch 面 helper（fetch-oracle + fake-* + clock/redact/contract/impl）无非保留域字面量", () => {
  const RESERVED_DOMAIN = /(^|\.)(invalid|test|localhost|example|example\.com|example\.org|example\.net)$/i;
  const looksDomain = (h) => /^[a-zA-Z][a-zA-Z0-9.-]*$/.test(h) && h.includes(".");
  const helpersDir = join(ROOT, "test", "helpers");
  // 骨架 G1 意图扫 fetch-oracle.js（L20 f === "fetch-oracle.js"），但它在 test/helpers/ 子目录、
  // readdirSync(test/) 不递归 → 从未被扫（P1-3 a 盲区）。此处补扫 fetch 面 helper（非搜索后端 fixture）。
  const fetchHelpers = readdirSync(helpersDir).filter(
    (f) => f === "fetch-oracle.js" || /^fake-.*\.js$/.test(f) || ["clock.js", "redact.js", "contract.js", "impl.js"].includes(f),
  );
  assert.ok(fetchHelpers.length >= 4, `fetch 面 helper 数量异常：${fetchHelpers.join(",")}`);
  for (const f of fetchHelpers) {
    const src = readFileSync(join(helpersDir, f), "utf8");
    for (const m of src.matchAll(/https?:\/\/([^\s"'`)\/?#]+)/g)) {
      const bare = m[1].replace(/^\[([^\]]*)\]$/, "$1").split("@").pop().split(":")[0].replace(/\.+$/, "");
      const ok = !looksDomain(bare) || RESERVED_DOMAIN.test(bare);
      assert.ok(ok, `helpers/${f}: 非保留域出站字面量 ${m[0]}（fetch helper 骨架盲区，P1-3 a）`);
    }
    assert.ok(!/from\s+["']undici["']/.test(src), `helpers/${f}: 不得直接 import undici`);
    assert.ok(!/require\(["']http["']\)\.request|https\.request\(/.test(src), `helpers/${f}: 不得使用原始 http.request`);
  }
});
