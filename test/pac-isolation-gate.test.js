// OSB-004（Refs #152）验收——无 OS 级隔离时远程 PAC 默认拒 + 用户显式放行。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-004 验收 1/2/3/5 与 OSB-001 修订注：
//   T1  默认拒（transport 层）：探测不可用（WP-C 注入不存在 linux helper）→ PAC_ISOLATION_REQUIRED，零下载零 spawn（验收 1）。
//   T2  探测通过透明：darwin probe 通过（注入 stub）→ 包裹 spawn、行为不变，无需放行旗标（验收 3）。
//   T3  放行态直 spawn：linux 探测不可用 + allowUnsandboxedPac:true → execPath 直 spawn（无 -p）求值成功（验收 2）。
//   T4  darwin 探测失败 = 拒：probe:false → 同 T1；带放行 → 直 spawn 成功。
//   T5  链层终态与 reason 两要素（验收 1）；放行态链层成功且后端照常执行。
//   T6  配置键懒持久（验收 5）：缺省不落盘/显式布尔落盘/非布尔 CONFIG_INVALID。
//   T7  面板（验收 6）：缺省关 + 帮助常驻；放行态徽标；拨动 → 单键 ops + revision；搜索面保存零误删。
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import * as C from "./helpers/contract.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createEntryTransport, TransportError } from "../src/transport.js";
import { createSearchChain } from "../src/search.js";
import { normalizeConfig, ConfigError } from "../src/config.js";
import {
  ROLE,
  allNodes,
  byRole,
  fire,
  makeSettingsState,
  one,
  settle,
  act,
  withEnv,
  loadSection,
} from "./helpers/settings-panel-v02.js";
// #185（Refs #185）：验收6 tooltip 格升双层断言（常量层含 **加粗** 零开发记号 / 渲染层分行+strong 零标记）；
// DOM 文本提取改 textContent 等价单遍（分行嵌套结构下的逐字节兼容面）。
import { domText, helpConstantText, DEV_MARKER_RE } from "./helpers/tooltip-copy-185.js";

const TARGET = "https://api.bing.invalid/rss?q=synthetic";

/** 探测不可用形（WP-C：指向不存在的 helper 路径，使真实 linux 适配器探测在 Linux/macOS 均确定失败）。 */
const LINUX_SANDBOX = () => ({
  platform: "linux",
  sandboxExecPath: "/nonexistent/fleetseek-linux-sandbox-helper",
  cache: new Map(),
});

/** darwin 探测注入形（包裹命令零真实执行：spawn 由测试桩接管）。 */
function darwinSandbox(probeResult) {
  return {
    platform: "darwin",
    sandboxExecPath: "/usr/bin/sandbox-exec",
    probe: () => probeResult,
    cache: new Map(),
  };
}

/** 与 test/pac-sandbox.test.js 同款 stub child（单发 S 前缀结局后 close）。 */
function makeStubChildWithOutcome(outcome = "SDIRECT") {
  const child = new EventEmitter();
  child.pid = 42424;
  child.killed = false;
  child.send = (msg) => {
    queueMicrotask(() => {
      child.emit("message", { id: msg.id, outcome });
      child.emit("close", 0, null);
    });
  };
  child.kill = () => { child.killed = true; };
  child.disconnect = () => {};
  return child;
}

function pacEntry(id = "g-pac-e1") {
  return C.makeEntry({ id, type: "bing", name: "远程PAC条目", proxy: { pac: SYNTHETIC_PAC } });
}

function declarePacOk(fetchFn, outcomeDirective = "DIRECT") {
  fetchFn.when(SYNTHETIC_PAC).responds({
    status: 200,
    body: `function FindProxyForURL(u, h) { return "${outcomeDirective}"; }`,
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
}

async function settleFetch(transport, clock) {
  const p = transport.fetch(TARGET);
  for (let i = 0; i < 12 && clock; i += 1) await flush(clock);
  return p;
}

// ─── T1 默认拒（transport 层） ───────────────────────────────────────────────────────────
test("OSB-004 验收1：探测不可用且未放行 → PAC_ISOLATION_REQUIRED，零 PAC 下载零 spawn", async () => {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const spawns = [];
  const transport = createEntryTransport(pacEntry(), {
    fetch: fetchFn,
    clock,
    spawnProcess: (...args) => { spawns.push(args); return makeStubChildWithOutcome(); },
    sandbox: LINUX_SANDBOX(),
  });
  const err = await transport.fetch(TARGET).then(() => null, (e) => e);
  assert.ok(err instanceof TransportError, `须以 TransportError 终态，实际：${err}`);
  assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
  assert.match(err.message, /无 OS 级隔离/, "message 含拒绝原因（OSB-004 要求：脱敏文案两要素之一）");
  assert.match(err.message, /直连或固定代理|显式放行/, "message 含出路指引（两要素之二）");
  assert.equal(fetchFn.count(SYNTHETIC_PAC), 0, "闸在下载前：PAC 下载请求必须为零");
  assert.equal(spawns.length, 0, "零 worker spawn");
});

// ─── T2 探测通过透明（macOS 现状零变化） ─────────────────────────────────────────────────
test("OSB-004 验收3：darwin 探测通过 → 闸透明，包裹 spawn 行为不变（无放行旗标）", async () => {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  const transport = createEntryTransport(pacEntry("g-pac-e2"), {
    fetch: fetchFn,
    clock,
    spawnProcess: (...args) => { spawns.push(args); return makeStubChildWithOutcome("SDIRECT"); },
    sandbox: darwinSandbox(true),
  });
  await settleFetch(transport, clock);
  assert.equal(spawns.length, 1, "探测通过恰一次包裹 spawn");
  assert.equal(spawns[0][0], "/usr/bin/sandbox-exec", "包裹形态逐字不变（OSB-001 验收1）");
  assert.equal(spawns[0][1][0], "-p");
});

// ─── T3 放行态直 spawn ──────────────────────────────────────────────────────────────────
test("OSB-004 验收2：探测不可用 + allowUnsandboxedPac:true → execPath 直 spawn 求值成功", async () => {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  const transport = createEntryTransport(pacEntry("g-pac-e3"), {
    fetch: fetchFn,
    clock,
    spawnProcess: (...args) => { spawns.push(args); return makeStubChildWithOutcome("SDIRECT"); },
    sandbox: LINUX_SANDBOX(),
    allowUnsandboxedPac: true,
  });
  await transport.fetch(TARGET);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0][0], process.execPath, "放行态 = OSB-001 直 spawn 形态");
  assert.ok(!spawns[0][1].includes("-p"), "直 spawn 不含 -p");
  assert.ok(fetchFn.count(SYNTHETIC_PAC) >= 1, "放行后才下载 PAC");
});

// ─── T4 darwin 探测失败 = 拒（平台名不设防） ─────────────────────────────────────────────
test("OSB-004 设计决定：darwin 但探测失败（嵌套沙箱等）→ 同样默认拒；显式放行 → 直 spawn", async () => {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const spawns = [];
  const transport = createEntryTransport(pacEntry("g-pac-e4"), {
    fetch: fetchFn,
    clock,
    spawnProcess: (...args) => { spawns.push(args); return makeStubChildWithOutcome("SDIRECT"); },
    sandbox: darwinSandbox(false),
  });
  const err = await transport.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED", "判据 = 探测结论，不挂平台名");
  assert.equal(spawns.length, 0);

  const fetchFn2 = createFakeFetch({ default: "never", clock });
  declarePacOk(fetchFn2);
  fetchFn2.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns2 = [];
  const transport2 = createEntryTransport(pacEntry("g-pac-e4b"), {
    fetch: fetchFn2,
    clock,
    spawnProcess: (...args) => { spawns2.push(args); return makeStubChildWithOutcome("SDIRECT"); },
    sandbox: darwinSandbox(false),
    allowUnsandboxedPac: true,
  });
  await transport2.fetch(TARGET);
  assert.equal(spawns2[0][0], process.execPath, "探测失败的 mac 放行后按直 spawn 求值");
});

// ─── T5 链层终态 / reason 两要素 / 放行成功 ──────────────────────────────────────────────
function makeGateChain({ config, sandbox, allowByGate = true }) {
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const spawns = [];
  const backends = new Map([
    ["bing", {
      type: "bing",
      async search(ctx) {
        await ctx.fetch(TARGET, {});
        return { sources: C.makeSources(1), truncated: false };
      },
    }],
  ]);
  const chain = createSearchChain({
    getConfig: () => config,
    backends,
    transport: {
      open: (entry, routeOpts, gateOpts) =>
        createEntryTransport(entry, {
          fetch: fetchFn,
          clock,
          spawnProcess: (...args) => { spawns.push(args); return makeStubChildWithOutcome("SDIRECT"); },
          sandbox,
          // 生产门面同款（index.js）：旗标只从 open 第三参进（每查询快照语义在链层）。
          allowUnsandboxedPac: allowByGate ? gateOpts?.allowUnsandboxedPac === true : false,
        }),
    },
    credentials: createFakeCredentials({ refs: {} }),
    env: {},
    clock,
    log: () => {},
  });
  return { chain, fetchFn, spawns, clock };
}

test("OSB-004 验收1（链层）：未放行 → 终态 CHAIN_UPSTREAM_FAILURES，attempts 原码 + reason 两要素；放行配置 → 照常成功", async () => {
  const base = { entries: [pacEntry("g-pac-chain")], useOfficialDeepSeekSearch: true, timeoutMs: 25000 };
  const denied = makeGateChain({ config: base, sandbox: LINUX_SANDBOX() });
  const err = await denied.chain.search({ query: "synthetic q" }, undefined, base).then(() => null, (e) => e);
  assert.equal(err?.name, "WebError");
  assert.equal(err.code, C.CHAIN_CODES.UPSTREAM_FAILURES);
  const attempt = err.details.attempts.find((a) => a.entryId === "g-pac-chain");
  assert.ok(attempt, "attempts 必须列出被拒条目");
  assert.equal(attempt.code, "PAC_ISOLATION_REQUIRED", "原码保留于 attempts（FB-005）");
  assert.match(attempt.reason, /无 OS 级隔离/, "reason 含拒绝原因（验收 1 两要素一）");
  assert.match(attempt.reason, /直连或固定代理[\s\S]*放行|放行[\s\S]*直连或固定代理/, "reason 含出路（两要素二）");
  assert.equal(denied.fetchFn.count(SYNTHETIC_PAC), 0, "链层同样零下载");
  assert.equal(denied.spawns.length, 0);

  const okConfig = { ...base, allowUnsandboxedPac: true };
  declarePacOk(denied.fetchFn);
  denied.fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const passed = makeGateChain({ config: okConfig, sandbox: LINUX_SANDBOX() });
  declarePacOk(passed.fetchFn);
  passed.fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const res = await passed.chain.search({ query: "synthetic q" }, undefined, okConfig);
  assert.ok(Array.isArray(res.sources) && res.sources.length >= 1, "放行态链层照常出结果");
  assert.equal(passed.spawns[0][0], process.execPath, "链层旗标经 open 第三参透传（配置快照单读面）");
});

// ─── T6 配置键懒持久（验收 5） ───────────────────────────────────────────────────────────
test("OSB-004 验收5：allowUnsandboxedPac 懒持久——缺省不落盘、显式布尔落盘、非布尔 CONFIG_INVALID", () => {
  const entries = C.makeSavedConfig([]).entries;
  const absent = normalizeConfig({ entries });
  assert.equal("allowUnsandboxedPac" in absent, false, "未触碰 → 输出零新键（存量形状不变）");
  assert.equal(normalizeConfig({ entries, allowUnsandboxedPac: true }).allowUnsandboxedPac, true);
  assert.equal(normalizeConfig({ entries, allowUnsandboxedPac: false }).allowUnsandboxedPac, false);
  let err = null;
  try { normalizeConfig({ entries, allowUnsandboxedPac: "yes" }); } catch (e) { err = e; }
  assert.ok(err instanceof ConfigError, "非布尔必须 CONFIG_INVALID");
  assert.equal(err.code, C.CONFIG_CODES.INVALID);
});

// ─── T7 面板（验收 6） ──────────────────────────────────────────────────────────────────
function pacPanelState(overrides = {}) {
  return makeSettingsState({
    ...overrides,
    user: {
      entries: [
        { id: "pp-1", type: "bing", name: "远程PAC条目", enabled: true, proxy: { pac: "http://syn-pac.invalid/x.pac" } },
        { id: "pp-2", type: "bing", name: "直连条目", enabled: true },
      ],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      ...(overrides.user || {}),
    },
  });
}

async function openPanel(tag) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

/**
 * 面板徽标平台旗标钉桩（OSB-004）：Node 26 自带全局 navigator.platform（随宿主变化）——面板
 * clientPlatformLooksDarwin 读它。钉桩令徽标断言与宿主/CI 平台解耦，双平台各钉一票。
 */
function withNavigator(platform, fn) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { platform }, configurable: true, writable: true });
  const restore = () => {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
  };
  const out = fn();
  return out && typeof out.then === "function" ? out.then((v) => { restore(); return v; }, (e) => { restore(); throw e; }) : (restore(), out);
}

test("OSB-004 验收6：开关缺省关 + tooltip 披露（#156 短标签「信任所有 PAC」）；放行态卡片徽标（PAC×放行）；拨动单键落盘", async () => {
  await withNavigator("Linux x86_64", () => withEnv(pacPanelState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("osb4-default-off");
    const sw = one(tree, "pac-unsandboxed-toggle");
    assert.equal(sw.props.checked, false, "缺省 = 关（默认拒）");
    assert.match(sw.props["aria-label"], /信任所有 PAC/, "#156：无障碍标签含短标签名");
    // #156：常驻段退役——气泡默认不渲染；hover 展开全文；leave 收起（独立状态位）。
    const helpBtn = one(tree, "pac-help");
    // #161（Refs #161）：行=复刻重试行的 .sc-pin-row 三段式；短标签独立 sc-field-label。
    const pacRow = allNodes(tree).find(
      (n) => n.props?.className === "sc-pin-row"
        && allNodes(n).some((c) => c.props?.["data-role"] === "pac-unsandboxed-toggle"),
    );
    assert.ok(pacRow, "#161：开关行复用 .sc-pin-row（开关·短标签·? 三段式）");
    assert.ok(
      allNodes(pacRow).some(
        (n) => n.props?.className === "sc-field-label"
          && [].concat(n.children ?? []).includes("信任所有 PAC"),
      ),
      "短标签为独立 sc-field-label（与自动全局代理行同构）",
    );
    // #161 四轮定版（用户直令）：逐字复刻「自动全局代理」行三段式=开关·短标签·?；气泡零内联
    // （类默认，与 retry-help-disclosure 同一套规则）；定位面提升到行（行 relative、锚点 static）。
    assert.deepEqual(pacRow.props.style, { position: "relative" }, "行=气泡定位面（四版）");
    const kids = allNodes(pacRow).filter((n) => ["sc-field-label", "sc-tip-anchor", "sc-pin-retry-switch"].includes(n.props?.className));
    assert.deepEqual(kids.map((n) => n.props.className), ["sc-pin-retry-switch", "sc-field-label", "sc-tip-anchor"],
      "三段式序=开关·文案·tooltip（用户直令，与编辑器「自动全局代理」行同款）");
    assert.deepEqual(kids[2].props.style, { position: "static" }, "锚点转 static：气泡 left:0 解析到行左缘=列左缘");
    assert.equal(byRole(tree, "pac-unsandboxed-help").length, 0, "气泡默认不渲染（常驻段退役）");
    await act(view, () => fire(helpBtn, "onMouseEnter"));
    const hovered = await settle(view);
    const bubble = one(hovered, "pac-unsandboxed-help");
    assert.equal(bubble.props.role, "tooltip");
    assert.equal(bubble.props.style, undefined, "气泡零内联——与 retry-help-disclosure 同用 .sc-tip-bubble 类默认（四版）");
    // #185（Refs #185）适配：气泡改「每句一行」分行渲染（children=span.sc-tip-line 行元素），
    // 文本提取改 DOM textContent 等价单遍（旧平铺串结构同结果）。
    const bubbleText = domText(bubble);
    // #185 用户目检直令：用户面只讲业务——「语义见规格 OSB-004」开发记号句删除，规格指引翻为反向钉；
    // 风险事实逐字保义（防线三数值、不下载不求值给出路仍在场）。
    assert.doesNotMatch(bubbleText, DEV_MARKER_RE, `#185：气泡渲染文本零开发记号（规格指引退役入注释/测试）：${bubbleText}`);
    assert.match(bubbleText, /24 MiB/, "气泡含进程内防线细节");
    assert.match(bubbleText, /不下载、不求值/, "默认拒语义（风险口径）在场");
    // #185 双层断言——常量层：PAC 常量源文含 **加粗** 成对标记、零开发记号；行结构：每句一行 block 行元素。
    const rawPac = helpConstantText("PAC_UNSANDBOXED_HELP_TEXT");
    assert.match(rawPac, /\*\*[^*]+\*\*/, "#185 常量层：PAC_UNSANDBOXED_HELP_TEXT 须含 **加粗** markdown 标记");
    assert.ok(!DEV_MARKER_RE.test(rawPac), `#185 常量层：PAC 常量零开发记号：${rawPac}`);
    const bubbleLines = (bubble.children ?? []).filter((c) => c?.props?.className === "sc-tip-line");
    assert.ok(bubbleLines.length >= 2, `#185 分行结构：气泡按「。；」分句每句一行（.sc-tip-line），实际行=${bubbleLines.length}`);
    assert.ok(bubbleLines.some((l) => allNodes(l).some((n) => n?.type === "strong")), "#185 strong 渲染：至少一句含 <strong> 强调");
    await act(view, () => fire(one(hovered, "pac-help"), "onMouseLeave"));
    const collapsed = await settle(view);
    assert.equal(byRole(collapsed, "pac-unsandboxed-help").length, 0, "leave 收起零残留");
    const badgeNodes = byRole(tree, "pac-unsandboxed-badge");
    assert.equal(badgeNodes.length, 0, "未放行 → 零徽标");
    // 拨到开：单键 ops + revision + 成功读回后徽标出现。
    await act(view, () => fire(sw, "onChange", { target: { checked: true } }));
    const next = await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "拨动即恰一次 settings/mutate");
    const args = fetchStub.mutates()[0]?.body?.payload?.args ?? {};
    assert.deepEqual(
      args.ops,
      [{ op: "set", path: ["allowUnsandboxedPac"], value: true }],
      "ops 恒为单键 set（globalProxy/凭据族零触碰）",
    );
    assert.equal(typeof args.expectedRevision, "number", "revision 防冲突在位");
    const badges = byRole(next, "pac-unsandboxed-badge");
    assert.equal(badges.length, 1, "放行态：仅 PAC 条目卡片一枚徽标（直连条目零徽标）");
    assert.equal(badges[0].props["data-entry-id"], "pp-1");
  }));
});

test("OSB-004 徽标平台旗标：客户端形似 darwin（macOS 系统沙箱在位）→ 放行态也零徽标", async () => {
  await withNavigator("MacIntel", () => withEnv(pacPanelState({ base: { allowUnsandboxedPac: true } }), async () => {
    const { tree } = await openPanel("osb4-mac-no-badge");
    assert.equal(one(tree, "pac-unsandboxed-toggle").props.checked, true, "开关照常回显放行态");
    assert.equal(byRole(tree, "pac-unsandboxed-badge").length, 0, "darwin 客户端零徽标（宿主探测在位，无需披露）");
  }));
});

test("OSB-004 验收6（回显+搜索面保存零误删）：base 层已放行 → 开关开；条目保存 ops 不得触碰本键", async () => {
  const state = pacPanelState({ base: { allowUnsandboxedPac: true } });
  await withNavigator("Linux x86_64", () => withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection("osb4-base-on");
    let tree = await settle(view);
    assert.equal(one(tree, "pac-unsandboxed-toggle").props.checked, true, "base∪user 有效值回显为开");
    assert.equal(one(tree, "pac-unsandboxed-badge").props["data-entry-id"], "pp-1", "base 放行态徽标即时可见");
    // 条目级保存路径（编辑 pp-2 直连条目 → 提交）：任何搜索面 mutate 均不得触碰本键（unset 保护名单）。
    tree = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "pp-2" }), "onClick")).then(() => settle(view));
    await act(view, () => fire(one(tree, ROLE.editorSubmit), "onClick"));
    await settle(view);
    assert.ok(fetchStub.mutates().length >= 0);
    for (const m of fetchStub.mutates()) {
      const ops = m?.body?.payload?.args?.ops ?? [];
      assert.ok(
        !ops.some((op) => Array.isArray(op.path) && op.path[op.path.length - 1] === "allowUnsandboxedPac"),
        `搜索面保存零触碰本键，实得：${JSON.stringify(ops)}`,
      );
    }
  }));
});
