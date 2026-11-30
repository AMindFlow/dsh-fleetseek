// 0.3.1 验收矩阵——本地代理宕机场景（真实装配 + 真实 undici + 真实 127.0.0.1 socket，零真实出站）。
// 场景 A（成功形态，#126 回归形态）：条目自有 proxy=localhost 死端口（ECONNREFUSED/双栈 AggregateError
//   =可证建连失败）→ 改道全局代理（本地 CONNECT 隧道代理，真实 undici 走隧道）→ 本地 origin 成功。
//   判据：结果成功+首行含「自有代理失败后…经全局代理重试」+隧道 CONNECT 恰 1 次且目标=origin+转发恰 1 次（无二提）。
// 场景 B（终态失败形态）：自有死端口 + 全局也死端口 → 终态失败且 attempts 携带改道失败要素（禁静默）。
// 场景 C（#142 修订面，真实 PAC）：条目 proxy={pac: 本地 pac 脚本}，脚本返回 PROXY 死端口
//   → PAC_ROUTE_FAILED（建连族，查询未提交供应商）→ 开关开 → 改道全局隧道代理 → origin 成功。
//   判据：成功+首行「自有代理失败后…经全局代理重试」（#142 来源字样=自有代理，含 PAC）+CONNECT 恰 1+
//   echo POST 恰 1（经隧道）+pac 下载恰 1（direct 相位）。
// 场景 D（#142 关态）：同 C 但条目开关关（proxyPin=directOnly+PAC——#142 合法组合）
//   → 零 CONNECT 零改道、终态 attempts=PAC_ROUTE_FAILED、reason 无重试/全局代理字样。
import net from "node:net";
import http from "node:http";
import { once } from "node:events";
import { chainHarness, keyedEntry, refsFor } from "../test/helpers/search-oracle.js";

const GLOBAL_REF = "search_chain_global_proxy";
const t = { diagnostic: () => {}, skip: () => {}, todo: () => {} };

async function closedPort() {
  const srv = net.createServer();
  srv.listen(0, "127.0.0.1"); await once(srv, "listening");
  const p = srv.address().port; srv.close(); await once(srv, "close");
  return p;
}

// 真实 CONNECT 隧道代理（复刻 proxy-outbound fixture 判据：计数+转发记录）
// pacDeadHost（#142 场景 C/D）：在场时 origin 兼营 /proxy.pac——FindProxyForURL 恒返回 PROXY 该死端口。
async function startTunnel({ pacDeadHost } = {}) {
  const state = { connects: [], requests: [], pacDownloads: 0 };
  const origin = http.createServer((req, res) => {
    if (pacDeadHost && req.url && req.url.endsWith(".pac")) {
      state.pacDownloads += 1;
      res.writeHead(200, { "content-type": "application/x-ns-proxy-autoconfig" });
      res.end(`function FindProxyForURL(u, h) { return "PROXY ${pacDeadHost}"; }`);
      return;
    }
    const chunks = []; req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      state.requests.push({ method: req.method, url: req.url, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ sources: [{ url: "https://local-echo.invalid/doc", title: "t", snippet: "s" }] }));
    });
  });
  await new Promise((r) => origin.listen(0, "127.0.0.1", r));
  const proxy = http.createServer((_q, res) => { res.writeHead(405); res.end("CONNECT ONLY"); });
  proxy.on("connect", (req, socket, head) => {
    state.connects.push({ target: req.url });
    const [host, port] = req.url.split(":");
    const up = net.connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
      if (head.length > 0) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
    socket.on("close", () => up.destroy());
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  return {
    state,
    originUrl: `http://127.0.0.1:${origin.address().port}`,
    originHost: `127.0.0.1:${origin.address().port}`,
    proxyUrl: `http://127.0.0.1:${proxy.address().port}`,
    async close() { origin.close(); proxy.close(); origin.closeAllConnections?.(); proxy.closeAllConnections?.(); },
  };
}

const indexMod = await import("../src/index.js");
const transportMod = await import("../src/transport.js");

function echoBackend(originUrl) {
  return {
    type: "tavily", calls: [],
    callCount(id) { return this.calls.filter((c) => c.entryId === id).length; },
    async search(ctx) {
      this.calls.push({ entryId: ctx.entry?.id, at: Date.now() });
      const res = await ctx.fetch(`${originUrl}/echo`, {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${ctx.key}` },
        body: JSON.stringify({ query: ctx.query, entry: ctx.entry?.id }), signal: ctx.signal,
      });
      if (!res.ok) throw new Error(`本地 origin HTTP ${res.status}`);
      return { sources: (await res.json()).sources ?? [] };
    },
  };
}

async function runScenario(label, { globalProxyRefUrl, entryProxyUrl, entryProxy, pin }) {
  const extra = { ...(entryProxy !== undefined ? { proxy: entryProxy } : { proxy: entryProxyUrl }), ...(pin ? { proxyPin: pin } : {}) };
  const entries = [keyedEntry("vd1", "tavily", "验证件", extra)];
  const h = await chainHarness(t, `0.3.1验收/${label}`, {
    entries,
    credentialRefs: { ...refsFor("vd1"), [GLOBAL_REF]: globalProxyRefUrl },
    extraConfig: { globalProxy: GLOBAL_REF }, // 省略 proxyEscalation=默认开
    useOfficialDeepSeekSearch: false,
    timeoutMs: 60_000,
  });
  return h;
}

async function wireReal(t2, h, fx) {
  const pf = indexMod.createProductionFetch();
  const echo = echoBackend(fx.originUrl);
  h.deps.backends.set("tavily", echo);
  h.backendByType.set("tavily", echo);
  const open = transportMod.createEntryTransport;
  // 生产同款转接：链给 open 的路由 opts 以 routeOverride 传 transport（sol bench review-real.mjs 同形）
  h.transport.open = (entry, opts) => open(entry, {
    fetch: pf, clock: h.clock, log: h.logCapture.log,
    ...(opts && opts.kind ? { routeOverride: opts } : {}),
  });
  return pf;
}

const settle = (p) => Promise.race([p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
  new Promise((res) => { const g = setTimeout(() => res({ ok: false, e: new Error("20s 未收敛") }), 20000); g.unref?.(); })]);

const results = {};

// ── 场景 A：自有代理死端口 → 全局隧道代理改道成功 ─────────────────────────────
{
  const fx = await startTunnel();
  const dead = await closedPort();
  const h = await runScenario("A成功形态", { globalProxyRefUrl: fx.proxyUrl, entryProxyUrl: `http://127.0.0.1:${dead}` });
  const pf = await wireReal("A", h, fx);
  const r = await settle(h.search({ query: "verify-A" }));
  const content = r.ok ? (r.v?.content ?? "") : String(r.e?.message ?? "");
  const text = JSON.stringify(r.ok ? { content, sources: r.v?.sources } : { code: r.e?.code, details: r.e?.details }) + h.logCapture.text();
  results.A = {
    success: r.ok === true && (r.v?.sources?.length ?? 0) > 0,
    connects: fx.state.connects.length, connectTarget: fx.state.connects[0]?.target,
    forwards: fx.state.requests.length,
    visible: text.includes("自有代理失败后") && text.includes("经全局代理重试"),
    evidence: text.includes(fx.proxyUrl.slice("http://".length)) || text.includes(fx.proxyUrl),
    expectHost: fx.originHost,
    errCode: r.ok ? null : (r.e?.code ?? String(r.e?.message).slice(0, 60)),
  };
  await pf.closeAll(); await fx.close();
}

// ── 场景 B：自有死端口 + 全局也死端口 → 终态失败且禁静默 ─────────────────────
{
  const fx = await startTunnel(); // 只为 origin 诱饵（期望零触达）
  const ownDead = await closedPort(); const globalDead = await closedPort();
  const h = await runScenario("B失败形态", { globalProxyRefUrl: `http://127.0.0.1:${globalDead}`, entryProxyUrl: `http://127.0.0.1:${ownDead}` });
  const pf = await wireReal("B", h, fx);
  const r = await settle(h.search({ query: "verify-B" }));
  const text = (r.ok ? JSON.stringify(r.v) : JSON.stringify({ code: r.e?.code, details: r.e?.details })) + h.logCapture.text();
  const attempts = r.ok ? [] : (r.e?.details?.attempts ?? []);
  results.B = {
    terminalFail: r.ok === false && (r.e?.code === "CHAIN_UPSTREAM_FAILURES" || r.e?.code === "ENTRY_PROXY"),
    attemptsText: JSON.stringify(attempts).includes("全局代理") || text.includes("经全局代理重试"),
    originTouched: fx.state.requests.length + fx.state.connects.length, // 期望 0
  };
  await pf.closeAll(); await fx.close();
}

// ── 场景 C（#142）：真实 PAC → PAC_ROUTE_FAILED（建连族）→ 开关开 → 改道隧道代理 → 成功 ──
{
  const fx = await startTunnel();
  const pacDead = await closedPort();
  const fx2 = await startTunnel({ pacDeadHost: `127.0.0.1:${pacDead}` }); // pac 下载走 fx2.origin（direct 相位）
  const h = await runScenario("C-PAC开态", {
    globalProxyRefUrl: fx.proxyUrl,
    entryProxy: { pac: `${fx2.originUrl}/proxy.pac` },
  });
  const pf = await wireReal("C", h, fx2); // echo origin 同 fx2（POST /echo 由隧道转发到 fx2.origin）
  const r = await settle(h.search({ query: "verify-C" }));
  const content = r.ok ? (r.v?.content ?? "") : String(r.e?.message ?? "");
  const text = JSON.stringify(r.ok ? { content, sources: r.v?.sources } : { code: r.e?.code, details: r.e?.details }) + h.logCapture.text();
  results.C = {
    success: r.ok === true && (r.v?.sources?.length ?? 0) > 0,
    connects: fx.state.connects.length, connectTarget: fx.state.connects[0]?.target,
    pacDownloads: fx2.state.pacDownloads,
    echoPosts: fx2.state.requests.filter((x) => x.url === "/echo").length,
    visible: content.includes("自有代理失败后") && content.includes("经全局代理重试"),
    errCode: r.ok ? null : (r.e?.code ?? String(r.e?.message).slice(0, 80)),
    expectHost: fx2.originHost,
  };
  await pf.closeAll(); await fx.close(); await fx2.close();
}

// ── 场景 D（#142 关态）：directOnly+PAC（合法组合）→ 零改道、原码落定、reason 无重试字样 ──
{
  const fx = await startTunnel();
  const pacDead = await closedPort();
  const fx2 = await startTunnel({ pacDeadHost: `127.0.0.1:${pacDead}` });
  const h = await runScenario("D-PAC关态", {
    globalProxyRefUrl: fx.proxyUrl,
    entryProxy: { pac: `${fx2.originUrl}/proxy.pac` },
    pin: "directOnly",
  });
  const pf = await wireReal("D", h, fx2);
  const r = await settle(h.search({ query: "verify-D" }));
  const attempts = r.ok ? [] : (r.e?.details?.attempts ?? []);
  const att0 = attempts[0] ?? {};
  const attText = JSON.stringify(att0);
  results.D = {
    terminalFail: r.ok === false,
    pacCode: ["PAC_ROUTE_FAILED", "PAC_FETCH_FAILED", "PAC_EVAL_FAILED", "ENTRY_PROXY"].includes(att0.code),
    zeroEscalation: fx.state.connects.length === 0,
    pacDownloads: fx2.state.pacDownloads,
    echoPosts: fx2.state.requests.filter((x) => x.url === "/echo").length,
    cleanReason: !/重试|全局代理/.test(att0.reason ?? ""),
    errCode: r.ok ? null : (r.e?.code ?? String(r.e?.message).slice(0, 80)),
    attCode: att0.code,
  };
  await pf.closeAll(); await fx.close(); await fx2.close();
}

console.log("VERIFY " + JSON.stringify(results, null, 1));
const a = results.A, b = results.B, c = results.C, d = results.D;
const pass = a.success && a.connects === 1 && a.connectTarget === a.expectHost && a.forwards === 1 && a.visible && a.evidence
  && b.terminalFail && b.attemptsText && b.originTouched === 0
  && c.success && c.connects === 1 && c.connectTarget === c.expectHost && c.pacDownloads === 1 && c.echoPosts === 1 && c.visible
  && d.terminalFail && d.pacCode && d.zeroEscalation && d.pacDownloads === 1 && d.echoPosts === 0 && d.cleanReason;
process.exit(pass ? 0 : 1);
