// #196 三态 handshakeTimeout（直连握手超时闸）钉固测试矩阵（Refs #195/#196；#176 钉固测试规则）。
//
// 契约来源（全部为既有码/既有形状，零新增公开码）：
//   · 顶层配置键 handshakeTimeout ∈ {"off","relaxed","strict"}；relaxed=3000ms、strict=1000ms
//     握手预算（undici Agent connectTimeout）；默认 relaxed——normalizeConfig 缺键不实体化，
//     消费面把缺键读作 relaxed（#120 proxyEscalation「默认值不落盘不实体化」同款口径）。
//   · 启用态（relaxed/strict）的直连与 PAC 判定直连：transport 在直连 route 上附着 handshake 标记，
//     装配面 createProductionFetch 据此改走 undici fetch + 按模式缓存的 undici Agent
//     （connectTimeout=预算）；off 态维持 Issue #61 口径——globalThis.fetch 逐字节不变。
//     代理/PAC 代理路由零变化（ProxyAgent 池不受本键影响）。
//   · 错误面：握手超时经 ConnectTimeoutError/UND_ERR_CONNECT_TIMEOUT 既有 cause 链族 →
//     transport 归 ENTRY_NETWORK 且相位可证（非 post-connect）→ PX-004 直连态 armed 命中改道。
//     零新增码、零新增相位规则（provableConnectPhase 家族早已含该族——本文件为验证钉非新增面）。
//   · 面板：全局区超时输入旁三态 select（SET-006 家族位）；选项标签中文（关闭/宽松 3 秒/紧张 1 秒）、
//     取值英文标识符（NAM-002）；经既有 mutate 闭集单键落盘 + locked 门。
//
// 矩阵与 SKIP（#176 规则）：
//   M1 normalizeConfig 两闸矩阵（缺键不实体化；三合法值原样保留；非法值 CONFIG_INVALID）；
//   M2 Config schema 面（volatile 在场=describe 投影同步；枚举/缺键回显全等）；
//   M3 dispatcher 矩阵 {off,relaxed,strict} × {直连,PAC直连,固定代理,PAC代理}=12 格，全格构造可达；
//   M4 transport 标记附着矩阵（直连×3 态 + PAC直连×3 态 + 固定代理/PAC代理 无标记钉）；
//   M5 search 快照消费→transport.open 第三参 gateOpts 线程矩阵（含缺键读作 relaxed）；
//   M6 cause 链钉（合成 ConnectTimeoutError → ENTRY_NETWORK 且相位可证）+ PX-004 直连 armed 改道链钉；
//   M7 closed 闸门（卸载后握手 Agent 路由拒绝新建=ENTRY_NETWORK+post-connect 标记；off 放行注记面保留）；
//   M8 生产接线（apply→createProductionChain→真实 transport→注入出站：route.handshake 落 fetchFn 边界）；
//   M9 面板三态控件（默认回显/回显优先序/单键 mutate 落盘/locked 门/toOps unset 保护）；
//   M10 select 两件套样式钉固（#219 补：握手下拉漏挂 sc-select-input 的钉固＋全 select 矩阵，Refs #219）。
//   SKIP：真实黑洞/毒化 DNS 的「握手超时真到点」格——CI 不可构造（#127 T5 口径），以
//   「装配面 connectTimeout 装配钉 + 合成 ConnectTimeoutError 链钉」双段等价覆盖。
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { Agent, ProxyAgent } from "undici";
import { normalizeConfig as normalizeServer, ConfigError } from "../src/config.js";
import { isPostConnectPhase } from "../src/constants.js";
import {
  ENTRY_CODES,
  CONFIG_CODES,
  makeEntry,
  makeSources,
  assertSearchResult,
} from "./helpers/contract.js";
import { DEFAULT_QUERY } from "./helpers/chain-harness.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";
import { createControlledClock } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import { stepSuccess } from "./helpers/fake-backend.js";
import { createLogCapture } from "./helpers/redact.js";
import { tryImportSrc } from "./helpers/impl.js";
import { createHostShapeFakeHost } from "./helpers/fake-host.js";
import {
  ROLE,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  one,
  byRole,
  allNodes,
  opsOf,
} from "./helpers/settings-panel-v02.js";

const CLAUSES = "FT-196";
const MODES = ["off", "relaxed", "strict"];
const EXPECTED_MS = Object.freeze({ relaxed: 3000, strict: 1000 });
const OPTION_LABELS = Object.freeze({ off: "关闭", relaxed: "宽松 3 秒", strict: "紧张 1 秒" });
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const TARGET = "https://api.tavily.invalid/search?q=ft196";

/** 合成 undici 握手超时错误（生产形态：name=ConnectTimeoutError + code=UND_ERR_CONNECT_TIMEOUT）。 */
function connErr() {
  return Object.assign(new Error("synthetic #196 connect timeout"), {
    name: "ConnectTimeoutError",
    code: "UND_ERR_CONNECT_TIMEOUT",
  });
}

/** 取一个确认已关闭的本地端口（bind 后立即释放）——真实出站只打 127.0.0.1 死端口，零真实外网。 */
async function closedPort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  return port;
}

/** globalThis.fetch 探针替身：记录调用并回固定响应（off 态放行面/零泄漏钉）。 */
async function withFetchProbe(fn) {
  const calls = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "fetch");
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ sources: [] }), text: async () => "" };
  };
  try {
    return await fn(calls);
  } finally {
    if (saved) Object.defineProperty(globalThis, "fetch", saved);
    else delete globalThis.fetch;
  }
}

async function loadMod(t, name) {
  const res = await tryImportSrc(name);
  assert.ok(res.module, `src/${name} 必须可加载（实现期红在此前不可能出现，出现即加载问题）`);
  return res.module;
}

// ─── M0 常量面（单一事实源 src/constants.js）──────────────────────────────────────────

test(`${CLAUSES} M0：constants.js 导出三态枚举与握手预算常量（relaxed=3000/strict=1000；缺省=relaxed）`, async () => {
  const K = await import("../src/constants.js");
  assert.deepEqual([...K.HANDSHAKE_TIMEOUT_MODES], ["off", "relaxed", "strict"], "三态闭集");
  assert.deepEqual({ ...K.HANDSHAKE_TIMEOUT_MS }, { off: 0, relaxed: 3000, strict: 1000 }, "握手预算常量表（off=0 哨兵值，不参与装配）");
  assert.equal(K.DEFAULT_HANDSHAKE_TIMEOUT, "relaxed", "缺省=relaxed（消费面缺键读取的唯一常量源）");
});

// ─── M1 normalizeConfig 两闸矩阵（config.js ↔ client-entry 镜像全等，CFG-W-001 同款）────

const LEGAL = ["off", "relaxed", "strict"];
const ILLEGAL = [
  ["非法字符串", "normal"],
  ["大小写违例", "OFF"],
  ["空白串", ""],
  ["数字", 3000],
  ["null", null],
  ["布尔", true],
  ["数组", ["strict"]],
];

test(`${CLAUSES} M1-a：缺键 = 输出不实体化（#120 口径；两闸全等；现状回归钉+实现后保持）`, () => {
  const out = normalizeServer({ entries: [] });
  assert.equal("handshakeTimeout" in out, false, "缺键不得进输出（默认值不落盘不实体化）");
});

test(`${CLAUSES} M1-b：三合法值显式携带 = 原样保留进输出（配置意图可审计）`, () => {
  for (const mode of LEGAL) {
    const out = normalizeServer({ entries: [], handshakeTimeout: mode });
    assert.equal(out.handshakeTimeout, mode, `显式 ${JSON.stringify(mode)} 必须原样保留`);
  }
});

test(`${CLAUSES} M1-c：非法值 → ConfigError(CONFIG_INVALID)（throw 族）`, () => {
  for (const [label, bad] of ILLEGAL) {
    let err = null;
    try {
      normalizeServer({ entries: [], handshakeTimeout: bad });
    } catch (e) {
      err = e;
    }
    assert.ok(err instanceof ConfigError, `非法 handshakeTimeout（${label}=${JSON.stringify(bad)}）必须抛 ConfigError`);
    assert.equal(err.code, CONFIG_CODES.INVALID, "非法值归 CONFIG_INVALID");
  }
});

test(`${CLAUSES} M1-d：#196 非法值为新契约字段族（fieldFamily 标记 → 面板 validate 走 throw 分叉，proxyEscalation 同族）`, async () => {
  let err = null;
  try {
    normalizeServer({ entries: [], handshakeTimeout: "normal" });
  } catch (e) {
    err = e;
  }
  assert.equal(err && err.fieldFamily, "handshakeTimeout", "必须打 fieldFamily 结构化标记（写闸分叉判据，禁文案关键词）");
  const view = await loadSection("ft196-gate");
  const contract = view.Component.contract;
  let thrown = null;
  try {
    contract.validate({ entries: [], handshakeTimeout: "normal" });
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown, "面板闸对字段族违规必须 throw（与 proxyEscalation 分叉同形，不得回 {ok:false}）");
  assert.equal(thrown.fieldFamily, "handshakeTimeout");
  // 两闸等价（合法 + 缺键 + 非法文案同源）：面板闸成功形态 = 直返归一化配置（#86 包装政策）。
  for (const mode of LEGAL) {
    const a = normalizeServer({ entries: [], handshakeTimeout: mode });
    const b = contract.validate({ entries: [], handshakeTimeout: mode });
    assert.deepEqual(b, a, `两闸输出全等（显式 ${mode}）`);
  }
  assert.deepEqual(contract.validate({ entries: [] }), normalizeServer({ entries: [] }), "两闸输出全等（缺键省略）");
});

// ─── M2 Config schema 面（describe 投影同步 + 缺键回显全等）────────────────────────────

function plainValue(v) {
  if (v !== null && typeof v === "object" && typeof v.get === "function") return plainValue(v.get());
  if (Array.isArray(v)) return v.map(plainValue);
  if (v !== null && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, plainValue(c)]));
  return v;
}

test(`${CLAUSES} M2：Config schema 三态枚举节点在场且 volatile（describe 投影同步）；null/非法枚举拒绝；缺键回显全等`, async (t) => {
  const mod = await loadMod(t, "index.js");
  const node = mod.Config.dict && mod.Config.dict.handshakeTimeout;
  assert.ok(node, "Config.dict 必须含 handshakeTimeout 节点（describe 命名空间投影同步）");
  assert.equal(node.meta && node.meta.volatile, true, "volatile=true（宿主可编辑字段面，allowUnsandboxedPac 同款）");
  const std = mod.Config["~standard"];
  for (const mode of LEGAL) {
    const r = std.validate({ entries: [], handshakeTimeout: mode });
    assert.ok(!r.issues, `合法值 ${mode} 必须过 schema：${JSON.stringify(r.issues)}`);
    assert.deepEqual(plainValue(r.value), { entries: [], handshakeTimeout: mode }, "回显全等（volatile 注入防御）");
  }
  for (const bad of ["normal", 3000, null]) {
    const r = std.validate({ entries: [], handshakeTimeout: bad });
    assert.ok(r.issues && r.issues.length > 0, `非法值 ${JSON.stringify(bad)} 必须出 issues（null 亦拒=写闸缺键闭集同族）`);
  }
  const absent = std.validate({ entries: [] });
  assert.ok(!absent.issues, "缺键装载合法");
  assert.equal("handshakeTimeout" in plainValue(absent.value), false, "缺键不得凭空出现（volatile 注入防御面）");
});

// ─── M3 createProductionFetch dispatcher 矩阵 12 格 ───────────────────────────────────
// 路线形状 = transport 将产出的 init.route（装配面按 route 选 dispatcher）；真实出站只打
// 127.0.0.1 死端口（零真实外网、毫秒级 ECONNREFUSED），dispatcher 选择在连接发起前已定。

const ROUTE_SHAPES = Object.freeze({
  直连: (mode, dead) => (mode === "off" ? { kind: "direct" } : { kind: "direct", handshake: mode }),
  "PAC直连": (mode, dead) =>
    mode === "off"
      ? { kind: "direct", viaPac: true, pacIndex: 0 }
      : { kind: "direct", viaPac: true, pacIndex: 0, handshake: mode },
  固定代理: (mode, dead) => (mode === "off" ? { kind: "proxy", proxyUrl: `http://127.0.0.1:${dead}` } : { kind: "proxy", proxyUrl: `http://127.0.0.1:${dead}`, handshake: mode }),
  PAC代理: (mode, dead) =>
    mode === "off"
      ? { kind: "https-proxy", viaPac: true, pacIndex: 0, proxyUrl: `http://127.0.0.1:${dead}` }
      : { kind: "https-proxy", viaPac: true, pacIndex: 0, proxyUrl: `http://127.0.0.1:${dead}`, handshake: mode },
});

for (const [shapeName, shapeOf] of Object.entries(ROUTE_SHAPES)) {
  for (const mode of MODES) {
    test(`${CLAUSES} M3[${shapeName}×${mode}]：dispatcher 选择${mode === "off" || shapeName.includes("代理") ? "维持既有口径（回归钉）" : "切换到按模式缓存的 undici Agent"}`, async (t) => {
      const mod = await loadMod(t, "index.js");
      const pf = mod.createProductionFetch();
      const dead = await closedPort();
      const url = `http://127.0.0.1:${dead}/q`;
      const route = shapeOf(mode, dead);
      try {
        if (route.kind === "direct" && mode === "off") {
          // off 态直连（含 PAC 直连）：globalThis.fetch 逐字节不变（#61 口径保持面）。
          await withFetchProbe(async (calls) => {
            const res = await pf(url, { route, method: "POST" });
            assert.equal(res.ok, true);
            assert.equal(calls.length, 1, "off 态直连必须走 globalThis.fetch");
            assert.deepEqual(calls[0].init, { method: "POST" }, "route 标记不得透传给宿主 fetch（init 逐字节=剥离 route 后原样）");
            assert.equal(pf.handshakeAgentCount ?? 0, 0, "off 态零握手 Agent");
          });
        } else if (route.kind === "direct") {
          // 启用态直连：undici + 按模式缓存的 Agent（connectTimeout=预算）；宿主 fetch 零调用。
          await withFetchProbe(async (calls) => {
            await assert.rejects(pf(url, { route }));
            await assert.rejects(pf(url, { route }), "二次调用");
            assert.equal(calls.length, 0, `启用态（${mode}）直连不得走 globalThis.fetch`);
            const list = pf.handshakeAgentList ?? [];
            assert.equal(list.length, 1, "按模式懒建单例：两次出站恰 1 个 Agent");
            assert.equal(list[0].mode, mode);
            assert.equal(list[0].ms, EXPECTED_MS[mode], "Agent.connectTimeout=常量预算（relaxed=3000/strict=1000）");
            assert.ok(list[0].agent instanceof Agent, "dispatcher 必须是 undici Agent");
            assert.ok(!(list[0].agent instanceof ProxyAgent), "直连握手 Agent 不得是 ProxyAgent");
            assert.equal(pf.agentCount, 0, "直连握手路径零 ProxyAgent");
          });
        } else {
          // 代理两形态 × 三模式：ProxyAgent 池口径零变化（handshake 标记即使意外在场也不改变路由）。
          await withFetchProbe(async (calls) => {
            await assert.rejects(pf(url, { route }));
            assert.equal(calls.length, 0, "代理路由零宿主 fetch 泄漏（CFG-001 红线现状钉）");
            assert.equal(pf.agentCount, 1, "代理路由仍走按 proxyUrl 缓存的 ProxyAgent（现状钉）");
            assert.equal(pf.handshakeAgentCount ?? 0, 0, "代理路由零握手 Agent（handshakeTimeout 不影响代理路径）");
          });
        }
      } finally {
        await pf.closeAll();
      }
    });
  }
}

test(`${CLAUSES} M3-z：closeAll 释放握手池（幂等、单 agent 失败不阻塞）；池内计数归零`, async (t) => {
  const mod = await loadMod(t, "index.js");
  const pf = mod.createProductionFetch();
  const dead = await closedPort();
  await withFetchProbe(async () => {
    await assert.rejects(pf(`http://127.0.0.1:${dead}/q`, { route: { kind: "direct", handshake: "strict" } }));
  });
  assert.equal(pf.handshakeAgentCount, 1, "用后恰 1 个握手 Agent");
  await pf.closeAll();
  await pf.closeAll(); // 幂等
  assert.equal(pf.handshakeAgentCount, 0, "closeAll 后握手池清空（CFG-004 卸载不残留连接）");
});

// ─── M7 closed 闸门（#61 P2 卸载协调口径的启用态半边）────────────────────────────────

test(`${CLAUSES} M7：closeAll 后——启用态直连拒绝新建（ENTRY_NETWORK+post-connect 标记，agentFor-gate 同姿态）；off 态放行注记面保留`, async (t) => {
  const mod = await loadMod(t, "index.js");
  const pf = mod.createProductionFetch();
  const dead = await closedPort();
  await pf.closeAll(); // 先进入卸载态（closed 位 + 池清空），再验两条路由的 closed 后行为。
  await withFetchProbe(async (calls) => {
    // 启用态：closed 后在选择/新建 dispatcher 前显式拒绝——不得在已关闭池上造新 agent。
    let err = null;
    try {
      await pf(`http://127.0.0.1:${dead}/q`, { route: { kind: "direct", handshake: "relaxed" } });
    } catch (e) {
      err = e;
    }
    assert.ok(err, "closed 后启用态直连必须拒绝");
    assert.equal(err.code, ENTRY_CODES.NETWORK, "拒绝复用既有 ENTRY_NETWORK 阶段码（直连归因，零新增码）");
    assert.match(err.message, /卸载/, "文案须明确可操作（与代理面「插件已卸载」同款口径）");
    assert.equal(isPostConnectPhase(err), true, "池已释放 → 标记剥夺改道资格（fail-closed，#120 P1-1 同姿态）");
    assert.equal(pf.handshakeAgentCount ?? 0, 0, "closed 后零新建握手 Agent");
    assert.equal(calls.length, 0, "closed 后启用态直连不得回落到宿主 fetch（不得静默换路径）");
    // off 态（无标记直连）：维持 #61 决策——globalThis.fetch 放行注记面无回归。
    const res = await pf(`http://127.0.0.1:${dead}/q`, { route: { kind: "direct" } });
    assert.equal(res.ok, true, "off 态直连 closed 后仍放行（宿主全局出站无池残留问题）");
    assert.equal(calls.length, 1, "off 态放行=宿主 fetch 恰一次");
  });
});

// ─── M4 transport 标记附着矩阵（含 PAC 真实求值格）────────────────────────────────────

function openCapTransport(transportMod, entry, opts = {}) {
  const clock = createControlledClock({});
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200 };
  };
  const transport = transportMod.createEntryTransport(entry, {
    fetch: fetchFn,
    clock,
    log: createLogCapture().log,
    ...opts,
  });
  return { transport, calls };
}

async function transportMatrix(t) {
  return loadMod(t, "transport.js");
}

test(`${CLAUSES} M4-直连：deps.handshakeTimeout 三态——relaxed/strict 附着标记；off/缺省 route 形状逐字节不变（#61 现状回归钉）`, async (t) => {
  const mod = await transportMatrix(t);
  // off：route = {kind:"direct"} 逐字节形状不变（零新增键——off 全链路逐字节承诺的 transport 半边）。
  {
    const { transport, calls } = openCapTransport(mod, makeEntry({ id: "ft196-d-off", type: "tavily" }), { handshakeTimeout: "off" });
    await transport.fetch(TARGET, {});
    assert.deepEqual(calls[0].init.route, { kind: "direct" }, "off 态 route 形状逐字节不变");
  }
  // 缺省（transport 层未收键）：同样零附着——消费缺省读作 relaxed 的职责在 search 快照消费面（M5）。
  {
    const { transport, calls } = openCapTransport(mod, makeEntry({ id: "ft196-d-none", type: "tavily" }));
    await transport.fetch(TARGET, {});
    assert.deepEqual(calls[0].init.route, { kind: "direct" }, "transport 未收键 = 不附着（默认归消费面）");
  }
  for (const mode of ["relaxed", "strict"]) {
    const { transport, calls } = openCapTransport(mod, makeEntry({ id: `ft196-d-${mode}`, type: "tavily" }), { handshakeTimeout: mode });
    await transport.fetch(TARGET, {});
    assert.equal(calls[0].init.route.kind, "direct");
    assert.equal(calls[0].init.route.handshake, mode, `启用态直连必须携带 handshake=${mode}`);
  }
});

test(`${CLAUSES} M4-固定代理：启用态下固定代理条目 route 不附着 handshake（代理路径零变化回归钉）`, async (t) => {
  const mod = await transportMatrix(t);
  const { transport, calls } = openCapTransport(
    mod,
    makeEntry({ id: "ft196-px", type: "tavily", proxy: "http://syn-proxy.invalid:8080" }),
    { handshakeTimeout: "relaxed" },
  );
  await transport.fetch(TARGET, {});
  const route = calls[0].init.route;
  assert.equal(route.kind, "proxy", "固定代理条目仍按 CFG-001 走代理");
  assert.equal(route.handshake, undefined, "代理 route 不得携带 handshake 标记");
});

function pacTransport(transportMod, { id, script, handshakeTimeout }) {
  const clock = createControlledClock({});
  const fetchFn = createFakeFetch({ default: "never", clock });
  fetchFn.when(SYNTHETIC_PAC).responds({
    status: 200,
    body: script,
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const transport = transportMod.createEntryTransport(makeEntry({ id, type: "tavily", proxy: { pac: SYNTHETIC_PAC } }), {
    fetch: fetchFn,
    clock,
    log: createLogCapture().log,
    // 与 network-contract.test.js openTransport 同款求值面（PAC 语义钉与求值闸解耦）。
    allowUnsandboxedPac: true,
    ...(handshakeTimeout !== undefined ? { handshakeTimeout } : {}),
  });
  return { transport, fetchFn };
}

test(`${CLAUSES} M4-PAC直连：脚本给 DIRECT——启用态标记附着（viaPac 形状保留）；off 零附着；PAC 下载请求本身不附着（#61 半边保持）`, async (t) => {
  const mod = await transportMatrix(t);
  const script = `function FindProxyForURL(u, h) { return "DIRECT"; }`;
  for (const mode of ["relaxed", "strict"]) {
    const { transport, fetchFn } = pacTransport(mod, { id: `ft196-pac-${mode}`, script, handshakeTimeout: mode });
    await transport.fetch(TARGET, {});
    const target = fetchFn.calls.find((c) => c.url === TARGET);
    const download = fetchFn.calls.find((c) => c.url === SYNTHETIC_PAC);
    assert.ok(target && download, "PAC 下载与目标请求各恰一次出站");
    assert.equal(target.init.route.kind, "direct");
    assert.equal(target.init.route.viaPac, true, "PAC 派生直连标记保留（R1 现状钉）");
    assert.equal(target.init.route.handshake, mode, "PAC 判定直连同样受握手闸覆盖（#196 口径：含 PAC 直连）");
    assert.equal(download.init.route.handshake, undefined, "PAC 脚本下载请求维持 #61 口径（不附着握手标记）");
  }
  {
    const { transport, fetchFn } = pacTransport(mod, { id: "ft196-pac-off", script, handshakeTimeout: "off" });
    await transport.fetch(TARGET, {});
    const target = fetchFn.calls.find((c) => c.url === TARGET);
    assert.equal("handshake" in target.init.route, false, "off 态 PAC 直连 route 零新增键（逐字节半边）");
  }
});

test(`${CLAUSES} M4-PAC代理：脚本给 PROXY——启用态下代理 route 不附着（代理路径零变化）`, async (t) => {
  const mod = await transportMatrix(t);
  const script = `function FindProxyForURL(u, h) { return "PROXY pac-proxy-a.invalid:3128"; }`;
  const { transport, fetchFn } = pacTransport(mod, { id: "ft196-pacpx", script, handshakeTimeout: "strict" });
  await transport.fetch(TARGET, {});
  const target = fetchFn.calls.find((c) => c.url === TARGET);
  assert.ok(["proxy", "https-proxy"].includes(target.init.route.kind));
  assert.equal(target.init.route.handshake, undefined, "PAC 命中代理的 route 不得携带 handshake");
});

// ─── M5 search 快照消费 → transport.open 第三参（每查询一次）──────────────────────────

async function gateCapture(t, extraConfig) {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("ft196-g1", "tavily", "直连条目")],
    credentialRefs: refsFor("ft196-g1"),
    useOfficialDeepSeekSearch: false,
    steps: {
      "ft196-g1": [stepSuccess({ sources: [{ url: "https://ft196.invalid/ok", title: "t", snippet: "s" }] })],
    },
    ...(extraConfig ? { extraConfig } : {}),
  });
  const orig = h.transport.open.bind(h.transport);
  const gates = [];
  h.transport.open = (entry, route, gate) => {
    gates.push({ entryId: entry.id, route, gate });
    return orig(entry, route);
  };
  return { h, gates };
}

test(`${CLAUSES} M5：快照 handshakeTimeout 经 open 第三参 gateOpts 下发（allowUnsandboxedPac 同族线程）；缺键消费读作 relaxed`, async (t) => {
  for (const [label, extraConfig, expected] of [
    ["off", { handshakeTimeout: "off" }, "off"],
    ["strict", { handshakeTimeout: "strict" }, "strict"],
    ["relaxed 显式", { handshakeTimeout: "relaxed" }, "relaxed"],
    ["缺键（消费面默认）", undefined, "relaxed"],
  ]) {
    const { h, gates } = await gateCapture(t, extraConfig);
    await h.runToValue(h.search());
    assert.equal(gates.length >= 1, true, `${label}：条目须有 open`);
    const gate = gates[0].gate;
    assert.ok(gate && typeof gate === "object", `${label}：open 第三参 gateOpts 必须在场`);
    assert.equal(gate.handshakeTimeout, expected, `${label}：gateOpts.handshakeTimeout 须为 ${expected}`);
    assert.equal(gate.allowUnsandboxedPac, false, "既有旗标零回归（同参同族）");
  }
});

// ─── M6 cause 链钉 + PX-004 直连 armed 改道链钉 ───────────────────────────────────────

test(`${CLAUSES} M6-a：合成 ConnectTimeoutError cause 链 → transport 归 ENTRY_NETWORK 且相位可证（可改道资格）；对照非连接族标 post-connect`, async (t) => {
  const mod = await transportMatrix(t);
  const clock = createControlledClock({});
  {
    const transport = mod.createEntryTransport(makeEntry({ id: "ft196-e1", type: "tavily" }), {
      fetch: async () => {
        throw connErr();
      },
      clock,
      log: createLogCapture().log,
    });
    let err = null;
    try {
      await transport.fetch(TARGET, {});
    } catch (e) {
      err = e;
    }
    assert.ok(err, "握手超时必须以错误上抛");
    assert.equal(err.code, ENTRY_CODES.NETWORK, "直连握手超时归 ENTRY_NETWORK（既有 phase=transport 口径，零新增码）");
    assert.equal(isPostConnectPhase(err), false, "provableConnectPhase=true：不得标 post-connect（PX-004 armed 资格）");
    assert.match(err.message, /直连/, "文案归直连相位（FB-005 区分面）");
  }
  {
    // 对照组：非连接相位证据的失败 → 标 post-connect（不得获得改道资格）——现状回归钉。
    const transport = mod.createEntryTransport(makeEntry({ id: "ft196-e2", type: "tavily" }), {
      fetch: async () => {
        throw new Error("synthetic body read boom");
      },
      clock,
      log: createLogCapture().log,
    });
    let err = null;
    try {
      await transport.fetch(TARGET, {});
    } catch (e) {
      err = e;
    }
    assert.equal(err.code, ENTRY_CODES.NETWORK);
    assert.equal(isPostConnectPhase(err), true, "无连接相位证据 → post-connect 标记（现状钉）");
  }
});

test(`${CLAUSES} M6-b：真 transport + 合成握手超时 → PX-004 直连 armed 一次改道经全局代理成功（复用 px-oracle-trigger 全局代理 fake 形制）`, async (t) => {
  const transportMod = await transportMatrix(t);
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("ft196-x1", "tavily", "直连条目")],
    credentialRefs: { ...refsFor("ft196-x1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
  });
  const outCalls = [];
  const out = async (url, init) => {
    const route = init && init.route;
    outCalls.push(route);
    if (route && route.kind === "direct") throw connErr();
    return { ok: true, status: 200, json: async () => ({ sources: makeSources(1, "https://ft196-invalid-proxy.invalid/doc") }) };
  };
  const echo = {
    type: "tavily",
    calls: [],
    callCount(entryId) {
      return this.calls.filter((c) => c.entryId === entryId).length;
    },
    async search(ctx) {
      this.calls.push({ entryId: ctx.entry && ctx.entry.id });
      const res = await ctx.fetch(TARGET, { method: "POST", headers: {}, signal: ctx.signal });
      const data = await res.json();
      return { sources: data.sources ?? [] };
    },
  };
  h.deps.backends.set("tavily", echo);
  h.backendByType.set("tavily", echo);
  const open = transportMod.createEntryTransport;
  h.transport.open = (entry, routeOpts, gateOpts) =>
    open(entry, {
      fetch: out,
      clock: h.clock,
      log: h.logCapture.log,
      routeOverride: routeOpts,
      handshakeTimeout: gateOpts && gateOpts.handshakeTimeout,
    });
  const res = await h.runToValue(h.search());
  assertSearchResult(t, res);
  assert.equal(outCalls.length, 2, "直连一次失败 + 全局代理改道一次（每条目至多一次，PX-005）");
  assert.equal(outCalls[0] && outCalls[0].kind, "direct");
  assert.equal(outCalls[0] && outCalls[0].handshake, "relaxed", "配置缺省=消费面读作 relaxed → 直连出站携握手标记（线程面链证）");
  assert.equal(outCalls[1] && outCalls[1].viaGlobal, true, "第二跳必须经全局代理改道（PX-004/007 可见面）");
  assert.equal(String(outCalls[1] && outCalls[1].proxyUrl).includes("syn-proxy.invalid:8080"), true);
  assert.equal(echo.callCount("ft196-x1"), 2);
});

// ─── M8 生产接线（真实 apply 装配面）──────────────────────────────────────────────────

test(`${CLAUSES} M8：生产接线 apply→createProductionChain→真实 transport——三态+缺键逐格在 fetchFn 边界可见 route.handshake`, async (t) => {
  const mod = await loadMod(t, "index.js");
  for (const [label, modeKey, expected] of [
    ["off", "off", undefined],
    ["relaxed", "relaxed", "relaxed"],
    ["strict", "strict", "strict"],
    ["缺键", null, "relaxed"],
  ]) {
    const routes = [];
    const rec = async (url, init) => {
      routes.push(init && init.route);
      return { ok: true, status: 200, text: async () => "", json: async () => ({}) };
    };
    const config = {
      entries: [{ id: "ft196-w1", type: "bing", name: "条目甲", enabled: true }],
      useOfficialDeepSeekSearch: false,
      timeoutMs: 60_000,
      ...(modeKey === null ? {} : { handshakeTimeout: modeKey }),
    };
    const host = createHostShapeFakeHost({ inject: mod.inject, config: structuredClone(config) });
    try {
      await mod.apply(host.ctx, structuredClone(config), { fetch: rec });
      const provider = host.searchRegistrations()[0];
      assert.ok(provider && provider.id === "search-chain");
      // bing 后端拿到空 body 的归因不在本格射程（出站 route 才是本钉对象）；失败终态静默吞。
      await provider.search({ query: DEFAULT_QUERY }).then(() => {}, () => {});
      assert.ok(routes.length >= 1, `${label}：生产装配下直连条目必须出站`);
      assert.equal(routes[0].kind, "direct", `${label}：无 proxy 条目直连（CFG-001）`);
      assert.equal(routes[0].handshake, expected, `${label}：生产接线 fetchFn 边界 handshake=${expected}`);
    } finally {
      await host.disposeAll();
    }
  }
});

// ─── M9 面板三态控件（SET-006 家族位）─────────────────────────────────────────────────

function hsState({ user = {}, base = {}, ...rest } = {}) {
  const baseState = makeSettingsState();
  return makeSettingsState({
    ...rest,
    user: { ...baseState.user, ...user },
    base: { ...baseState.base, ...base },
  });
}

async function openPanel(tag, state) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

test(`${CLAUSES} M9-a：三态 select 在场（超时行家族位）；缺省回显 relaxed；选项=中文标签×英文取值（NAM-002）`, async (t) => {
  await withEnv(hsState(), async () => {
    const { tree } = await openPanel("ft196-p-a");
    const sel = one(tree, "handshake-timeout");
    assert.equal(sel.props.value, "relaxed", "缺键回显=有效缺省 relaxed（消费面同口径）");
    assert.equal(sel.props.disabled, false, "非锁定态可交互");
    const options = byRole(tree, "handshake-option");
    assert.deepEqual(options.map((n) => String(n.props.value)), ["off", "relaxed", "strict"], "取值=英文标识符（NAM-002）");
    assert.deepEqual(options.map((n) => n.children.map(String).join("")), ["关闭", "宽松 3 秒", "紧张 1 秒"], "选项标签=中文三态");
    // SET-006 家族位：位于全局超时行（data-role=timeout）与全局代理区块之间（DOM 展平序钉）。
    const flat = allNodes(tree).filter((n) => n.props && typeof n.props["data-role"] === "string");
    const at = (role) => flat.findIndex((n) => n.props["data-role"] === role);
    assert.ok(at("handshake-timeout-row") > at("timeout"), "控件行在全局超时行之后");
    assert.ok(at("handshake-timeout-row") !== -1 && at("handshake-timeout-row") < at("global-proxy-input"), "控件行在全局代理区块之前");
  });
});

test(`${CLAUSES} M9-b：回显优先序 user > base > 缺省 relaxed（allowUnsandboxedPac 同款投影）`, async (t) => {
  await withEnv(hsState({ base: { handshakeTimeout: "strict" } }), async () => {
    const { tree } = await openPanel("ft196-p-b1");
    assert.equal(one(tree, "handshake-timeout").props.value, "strict", "base 层显式值回显");
  });
  await withEnv(hsState({ user: { handshakeTimeout: "off" }, base: { handshakeTimeout: "strict" } }), async () => {
    const { tree } = await openPanel("ft196-p-b2");
    assert.equal(one(tree, "handshake-timeout").props.value, "off", "user 层覆盖 base");
  });
  await withEnv(hsState({ user: { handshakeTimeout: "tencent" } }), async () => {
    const { tree } = await openPanel("ft196-p-b3");
    assert.equal(one(tree, "handshake-timeout").props.value, "relaxed", "盘上脏值回显兜到缺省（回显面不抛、不空值）");
  });
});

test(`${CLAUSES} M9-c：拨动态 = 单键 mutate 恰一次（ops 闭集形状 + expectedRevision）；读回回显；零凭据写零出站`, async (t) => {
  await withEnv(hsState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("ft196-p-c");
    const sel = one(tree, "handshake-timeout");
    await act(view, () => fire(sel, "onChange", { target: { value: "strict" } }));
    const tree2 = await settle(view);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 1, "拨动即恰一次 settings/mutate");
    const args = mutates[0].body.payload.args;
    assert.deepEqual(args.ops, [{ op: "set", path: ["handshakeTimeout"], value: "strict" }], "单键 set（经既有 mutate 闭集）");
    assert.equal(typeof args.expectedRevision, "number", "乐观并发面 expectedRevision 在场");
    assert.equal(one(tree2, "handshake-timeout").props.value, "strict", "成功读回回显");
    assert.equal(fetchStub.credentialCalls().length, 0, "零凭据写（PROXY-011 同款纪律）");
  });
});

test(`${CLAUSES} M9-d：locked 门——提交在途控件 disabled 且二次拨动零追加 mutate（既有 busy 门复用）`, async (t) => {
  await withEnv(hsState({ deferMutate: true }), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("ft196-p-d");
    const sel = one(tree, "handshake-timeout");
    await act(view, () => fire(sel, "onChange", { target: { value: "strict" } }));
    const busyTree = await settle(view);
    assert.equal(one(busyTree, "handshake-timeout").props.disabled, true, "在途=disabled（locked 门同族）");
    const sel2 = one(busyTree, "handshake-timeout");
    await act(view, () => fire(sel2, "onChange", { target: { value: "off" } }));
    const t2 = await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "在途二次拨动零追加 mutate（lockRef 门）");
    fetchStub.releaseMutate();
    const tree3 = await settle(view);
    assert.equal(one(tree3, "handshake-timeout").props.disabled, false, "释放后解锁回可交互");
  });
});

test(`${CLAUSES} M9-e：toOps unset 保护——他表单保存不得清 handshakeTimeout（GLOBAL_PROXY_KEYS 同族护栏）`, async (t) => {
  await withEnv(hsState(), async () => {
    const view = await loadSection("ft196-p-e");
    const contract = view.Component.contract;
    const entries = [makeEntry({ id: "a", type: "bing" })];
    const next = { entries: structuredClone(entries), useOfficialDeepSeekSearch: true, timeoutMs: 25000 };
    const current = {
      entries: structuredClone(entries),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      handshakeTimeout: "strict",
      proxyEscalation: false,
      globalProxy: "gp_ref",
      allowUnsandboxedPac: true,
    };
    const ops = contract.toOps(next, current);
    const unprotected = ops.filter(
      (o) => o.op === "unset" && String(o.path) === "handshakeTimeout",
    );
    assert.equal(unprotected.length, 0, "未触碰的 handshakeTimeout 不得被 unset（懒持久键，同 proxyEscalation）");
    // 同族护栏现状钉（零回归）。
    for (const key of ["proxyEscalation", "globalProxy", "allowUnsandboxedPac"]) {
      assert.equal(ops.filter((o) => o.op === "unset" && String(o.path) === key).length, 0, `${key} 既有护栏`);
    }
  });
});

// ─── M10 select 两件套样式钉固（Refs #219）────────────────────────────────────────────
// #219：握手下拉 className 只挂 "sc-input"，漏挂既有类 "sc-select-input"（厂商下拉
// L~2877 同款两件套，样式单一来源在 client-entry 样式块 .sc-select-input），落回原生
// 箭头渲染。矩阵口径：全 src/client-entry.js 静态 grep `createElement("select"` 恰三处
// ——厂商下拉（编辑器，仅 editorIsCreate 渲染）、握手下拉（全局区常驻）与并行三态 select
// （全局区常驻，#302 家族位随动）；两形态均可渲染覆盖 = 矩阵全装架，零 SKIP。编辑态
// 编辑器（editorIsCreate=false）厂商下拉不渲染、树内无该 select 节点，无格可钉——留痕即
// 「未覆盖形态注因」口径（#176）。

/** 渲染树内全部 select 节点（与静态 createElement("select") 扫查同口径的渲染面枚举）。 */
function selectNodes(tree) {
  return allNodes(tree).filter((n) => n && n.type === "select");
}

/** 矩阵同形断言：树内每个 select 节点都必须 sc-input + sc-select-input 两件套（Refs #219）。 */
function assertSelectPair(tree, form, expectedCount) {
  const sels = selectNodes(tree);
  assert.equal(sels.length, expectedCount, `${form}：渲染面 select 节点数与静态扫查一致（矩阵计数钉）`);
  for (const n of sels) {
    const cls = String(n.props.className ?? "");
    const label = n.props["data-role"] ?? n.props.id ?? n.props["data-entry-id"] ?? "unknown";
    const classes = cls.split(/\s+/);
    assert.ok(classes.includes("sc-input"), `${form} select(${label})：保留 sc-input（现状 className="${cls}"）`);
    assert.ok(
      classes.includes("sc-select-input"),
      `${form} select(${label})：须挂既有类 sc-select-input——与厂商下拉同样式单一来源（Refs #219，现状 className="${cls}"）`,
    );
  }
}

test(`${CLAUSES} M10-a：握手下拉 className 含 sc-select-input（两件套补挂钉，Refs #219）`, async (t) => {
  await withEnv(hsState(), async () => {
    const { tree } = await openPanel("ft196-p-10a");
    const sel = one(tree, "handshake-timeout");
    assert.equal(sel.props.id, "sc-handshake-select", "反查身份钉：节点即 #196 握手 select");
    const classes = String(sel.props.className ?? "").split(/\s+/);
    assert.ok(classes.includes("sc-input"), `sc-input 在场（现状钉，零回退）`);
    assert.ok(classes.includes("sc-select-input"), `#219 钉：补挂 sc-select-input（现状 className="${sel.props.className}"）`);
  });
});

test(`${CLAUSES} M10-b：矩阵同形格——全渲染 select 两件套（默认面板 3 格 + 新建编辑器 4 格，Refs #219/#302）`, async (t) => {
  await withEnv(hsState(), async () => {
    // 形态①：默认面板——握手下拉 ×1（全局区常驻，SET-006 家族位）＋并行三态 select ×1＋并行上限下拉 ×1
    // （全局区常驻，#302 家族位；#302 二改：并行上限数字输入退役→下拉，同区块同行——计数钉随动）。
    const { view, tree } = await openPanel("ft196-p-10b");
    assertSelectPair(tree, "默认面板", 3);
    // 形态②：打开新建编辑器——厂商下拉 ×1（editorIsCreate）+ 握手下拉 ×1 + 并行 select ×1＋并行上限下拉 ×1 = 4 节点全两件套。
    const next = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
    assert.ok(one(next, ROLE.editor), "新建编辑器已打开（形态②前置）");
    assertSelectPair(next, "新建编辑器打开", 4);
  });
});

// ─── SKIP（显式留痕，#127 T5 口径）────────────────────────────────────────────────────

test(`${CLAUSES} S1：真实黑洞/毒化 DNS 的握手超时「真到点」格——CI 不可构造，显式 SKIP`, (t) => {
  t.skip(
    "#196 黑洞主机（TCP SYN 无响应）依赖真实网络条件（毒化 DNS/黑洞 IP 在 CI 不可确定性构造，#127 T5 同款口径）；" +
      "等价覆盖=装配面钉（M3：Agent.connectTimeout=3000/1000 常量装配）＋相位链钉（M6：合成 ConnectTimeoutError cause 链 → ENTRY_NETWORK 可证相位 → PX-004 改道）。",
  );
});

// ─── 变异自证（mutation self-proof）───────────────────────────────────────────────────
// 红→绿之间的最小反例自检：若实现「off 也附着标记」或「relaxed 值被实体化进 normalizeConfig 输出」，
// 对应用例必须在变异态转红。实现期以 git stash/手改验证后在交付记录入账；此格钉的是
// 「缺键不实体化」与「off 零附着」两条最脆弱纪律的反向哨兵数据位。

test(`${CLAUSES} Z：反向哨兵——off 的 route 零新增键 + 缺键零实体化（变异即红的两条例程钉的合并面）`, async (t) => {
  // off 全链路逐字节承诺：normalizeConfig 输出、transport route、globalThis.fetch init 三处零新键。
  const out = normalizeServer({ entries: [], handshakeTimeout: "off" });
  assert.equal(out.handshakeTimeout, "off", "显式 off 是用户意图，必须可审计保留（与「缺键省略」互不混淆）");
  assert.equal("handshakeTimeout" in normalizeServer({ entries: [] }), false, "缺键与显式 off 是两个不同状态（不实体化默认）");
  const mod = await transportMatrix(t);
  const { transport, calls } = openCapTransport(mod, makeEntry({ id: "ft196-z", type: "tavily" }), { handshakeTimeout: "off" });
  await transport.fetch(TARGET, {});
  assert.deepEqual(Object.keys(calls[0].init.route), ["kind"], "off route 键集恰为 [kind]（任何附着=变异红）");
});
