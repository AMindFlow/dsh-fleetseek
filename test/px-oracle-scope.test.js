// PX-003 作用域（#120 二轮反转重钉 + 施工图 G1/G2/S1 组）。
// 新模型：条目默认经自有路径出站（自有代理优先且强制）；自有路径**建连相位类**失败后，按条目开关
// 与全局总闸自动经全局代理重试一次（armed 四条件齐备；每次改道可见=PX-007/008，绝不静默红线由事件承担）。
// 推翻一轮「自有代理条目绝不改道」相应条款（spec #120 二轮修订记录②）；#142 再推翻「PAC 整体自治
// 零改道」（PAC_* 建连族纳入触发码族，来源呈现=自有代理）；保留：自有代理（含 PAC）建连成功与响应
// 相位业务失败绝不改道、绝不静默回退直连、一次为限不回退原路径。
// 施工图组：G1 三类条目场景（自有代理例为反转钉）、G2 零打扰、S1 开关关两态零改道。
// 观测面：O5 出站路由（A-PX-1：改道出站 route.viaGlobal===true 或 route.proxyUrl 命中全局代理）、O7/O8。
import test from "node:test";
import assert from "node:assert/strict";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES, CONFIG_CODES, assertWebError, CHAIN_CODES } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";

const CLAUSES = "PX-003/PX-013";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const OWN_PROXY = "http://own-proxy.invalid:3128";
const PAC = "http://syn-pac.invalid:8765/acceleration.pac?v=3";

function routeIsGlobalUpgrade(route) {
  if (!route || typeof route !== "object") return false;
  if (route.viaGlobal === true) return true;
  return typeof route.proxyUrl === "string" && route.proxyUrl.includes("syn-proxy.invalid:8080");
}
function escalationObserved(h, entryId) {
  const viaOpen = h.transport.handles.some((x) => x.entry.id === entryId && routeIsGlobalUpgrade(x.opts));
  const viaRoute = h.fetchFn.calls.some((c) => routeIsGlobalUpgrade(c.init?.route));
  return viaOpen || viaRoute;
}
function globalOpensOf(h, entryId) {
  return h.transport.handles.filter((x) => x.entry.id === entryId && routeIsGlobalUpgrade(x.opts));
}

/** 三类条目场景组：直连 E1、固定自有代理 E2、PAC E3、直连兜底 E4。 */
function threeKindEntries() {
  return [
    keyedEntry("e1", "tavily", "直连条目"),
    keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY }),
    keyedEntry("e3", "bing", "PAC条目", { proxy: { pac: PAC } }),
    keyedEntry("e4", "brave", "兜底直连"),
  ];
}

/** 各自可升级建连失败注入（G1 前置）：直连=ENTRY_NETWORK 传输族；自有代理=ENTRY_PROXY 建连族；PAC=PAC_*。 */
function allConnectFailSteps() {
  return {
    e1: [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" }), stepFail({ code: ENTRY_CODES.NETWORK, message: "改道后仍失败" })],
    e2: [
      stepFail({ code: ENTRY_CODES.PROXY, message: "合成代理 TCP 连接被拒（建连相位）", cause: Object.assign(new Error("synthetic connect ECONNREFUSED via own proxy"), { code: "ECONNREFUSED" }) }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理重试仍失败" }),
    ],
    e3: [stepFail({ code: CONFIG_CODES.PAC_FETCH_FAILED, message: "PAC 桩不可达（下载失败）" }), stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理重试仍失败" })],
    e4: [stepFail({ code: ENTRY_CODES.NETWORK, message: "兜底也失败" }), stepFail({ code: ENTRY_CODES.NETWORK, message: "兜底改道仍失败" })],
  };
}

// ─── G1（PX-003 验收1 反转钉）：无键+引用——三类条目各自建连失败 ───────────────────────

test(`${CLAUSES} G1（#142 重钉）：无键（默认开）+引用在场，直连/固定自有代理/PAC 三类条目各自建连失败 → 三类各改道恰一次且改道腿实收；总闸显式 false 态零改道（PX-003 验收1/4 #142 重钉）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: threeKindEntries(),
    credentialRefs: { ...refsFor("e1", "e2", "e4"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF }, // 无键=开（#120 默认翻转）
    useOfficialDeepSeekSearch: false,
    steps: allConnectFailSteps(),
  });
  await h.runToError(h.search()).catch(() => {});
  assert.equal(globalOpensOf(h, "e1").length, 1, "直连态 E1 建连失败必须改道恰一次（PX-003 验收1）");
  assert.equal(escalationObserved(h, "e1"), true, "E1 改道腿须实收（出站可观察）");
  assert.equal(globalOpensOf(h, "e2").length, 1, "固定自有代理 E2 建连族失败必须改道恰一次（PX-003 验收1 #120 反转钉：推翻一轮「零请求」断言）");
  assert.equal(escalationObserved(h, "e2"), true, "E2 改道腿须实收（自有代理失败后经全局代理重试）");
  assert.equal(globalOpensOf(h, "e3").length, 1, "#142：PAC 条目 PAC_* 建连族失败必须改道恰一次（推翻一轮「PAC 自治零请求」）");
  assert.equal(escalationObserved(h, "e3"), true, "#142：E3 改道腿须实收（自有代理=含 PAC 形态统一呈现）");
  assert.equal(h.executionCount("e1"), 2, "E1 直连一次+改道一次，无第三次");
  assert.equal(h.executionCount("e2"), 2, "E2 自有代理一次+改道一次，无第三次（一次为限）");
  assert.equal(h.executionCount("e3"), 2, "#142：E3 PAC 一次+改道一次，无第三次（一次为限）");
});

test(`${CLAUSES} G1 对照：总闸显式 false（kill-switch）同注入 → 直连/自有代理两类条目零改道、各基线逐位（PX-003 验收4）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: threeKindEntries(),
    credentialRefs: { ...refsFor("e1", "e2", "e4"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: false, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: allConnectFailSteps(),
  });
  await h.runToError(h.search()).catch(() => {});
  for (const id of ["e1", "e2", "e3", "e4"]) {
    assert.equal(escalationObserved(h, id), false, "总闸显式 false：零自动改道出站（PX-002 kill-switch）");
    assert.equal(h.executionCount(id), 1, "总闸关：各条目恰一次执行，v0.2.0 行为面逐位");
  }
});

// ─── G2（PX-013 零打扰钉）：成功搜索与基线逐字节一致 ─────────────────────────────────

test(`${CLAUSES} G2：无键+引用在场，三类条目成功搜索（无失败）→ content 与「无键+无引用」基线逐字节一致，零打扰（PX-013 存量受影响面零打扰钉）`, async (t) => {
  const successSteps = {
    e1: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/g2?n=1", title: "g", snippet: "s" }] })],
    e2: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/g2?n=2", title: "g", snippet: "s" }] })],
    e3: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/g2?n=3", title: "g", snippet: "s" }] })],
  };
  async function run(extra) {
    const h = await chainHarness(t, CLAUSES, {
      entries: threeKindEntries().slice(0, 3),
      credentialRefs: { ...refsFor("e1", "e2"), ...extra.cred },
      extraConfig: extra.cfg,
      useOfficialDeepSeekSearch: false,
      steps: successSteps,
    });
    const res = await h.runToValue(h.search());
    return { content: res.content, sources: res.sources, escalations: h.transport.handles.filter((x) => routeIsGlobalUpgrade(x.opts)).length };
  }
  const withRef = await run({ cred: { [GLOBAL_REF]: GLOBAL_URL }, cfg: { globalProxy: GLOBAL_REF } });
  const baseline = await run({ cred: {}, cfg: {} });
  assert.equal(withRef.content, baseline.content, "矩阵第 2 行用户（无键+已配引用）成功搜索 content 必须与基线逐字节一致（PX-013 零打扰）");
  assert.deepEqual(withRef.sources, baseline.sources, "sources 逐字段一致");
  assert.equal(withRef.escalations, 0, "成功路径零改道出站");
});

// ─── PX-003 要求1/2：自有代理优先——成功与响应相位失败绝不改道、不回退直连 ────────────

test(`${CLAUSES}：自有代理条目成功搜索 / 响应相位失败（401/429/5xx）/ 预算到期 / 内容策略 → 一律零改道、不回退直连（PX-003 要求1/验收2 保留面 + B5）`, async (t) => {
  const cases = [
    ["成功", [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/own", title: "o", snippet: "s" }] })]],
    ["401 凭据或权限", [stepFail({ code: ENTRY_CODES.CREDENTIALS })]],
    ["429 限流", [stepFail({ code: ENTRY_CODES.RATE_LIMITED })]],
    ["5xx 异常响应", [stepFail({ code: ENTRY_CODES.BAD_RESPONSE })]],
    ["预算到期", [stepFail({ code: ENTRY_CODES.TIMEOUT, message: "合成预算到期" })]],
    ["内容策略", [stepFail({ code: ENTRY_CODES.CONTENT_POLICY })]],
  ];
  for (const [label, steps] of cases) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })],
      credentialRefs: { ...refsFor("e2"), [GLOBAL_REF]: GLOBAL_URL },
      extraConfig: { globalProxy: GLOBAL_REF }, // 无键=开
      useOfficialDeepSeekSearch: false,
      steps: { e2: steps },
    });
    await (label === "成功" ? h.runToValue(h.search()) : h.runToError(h.search()).catch(() => {}));
    assert.equal(escalationObserved(h, "e2"), false, `自有代理条目「${label}」路径绝不借道全局代理（PX-003 要求1：仅建连相位失败例外）`);
    assert.equal(h.executionCount("e2"), 1, `「${label}」不产生改道重试执行`);
  }
});

test(`${CLAUSES} B6：固定代理条目无阶段无状态码未知失败（分类兜底 ENTRY_NETWORK）→ 零改道（B6 未知兜底限直连态，PX-004 表自有代理腿仅 ENTRY_PROXY 触发）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })],
    credentialRefs: { ...refsFor("e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: { e2: [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成失败（无阶段、无状态码、无 cause）" })] },
  });
  await h.runToError(h.search()).catch(() => {});
  assert.equal(escalationObserved(h, "e2"), false, "自有代理腿未知兜底 ENTRY_NETWORK 不触发改道（B6：未知兜底限直连态）");
  assert.equal(h.executionCount("e2"), 1, "零改道即单次执行");
});

// ─── B4（链层）：自有代理建连失败 → 改道腿再失败：一次、不回退、双段可见 ──────────────

test(`${CLAUSES} B4：自有代理建连失败后经全局代理重试再失败 → 总执行 ≤2、不回退自有路径、reason 双段（来源=自有代理+重试仍失败+脱敏目标）、归因 ENTRY_NETWORK、零认证明文（PX-008 #120 修订 + B4）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })],
    credentialRefs: { ...refsFor("e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: {
      e2: [
        stepFail({ code: ENTRY_CODES.PROXY, message: "合成 CONNECT 隧道被拒" }),
        stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理重试连接被拒" }),
      ],
    },
  });
  const err = await h.runToError(h.search());
  assert.equal(h.executionCount("e2"), 2, "一次为限：自有代理一次+改道一次，无第三次");
  const opens = h.transport.handleFor("e2");
  assert.ok(opens.length <= 2, `transport.open 至多自有路由+改道路由两次，实际 ${opens.length}`);
  assert.equal(globalOpensOf(h, "e2").length, 1, "改道恰一次（不回退自有路径再试）");
  assertWebError(err, { code: CHAIN_CODES.UPSTREAM_FAILURES, attempts: [{ entryId: "e2", code: ENTRY_CODES.NETWORK }] });
  assert.equal(err.details.attempts.length, 1, "attempts 按条目恰一条（PX-008 设计决定）");
  const reason = err.details.attempts[0].reason;
  assert.match(reason, /自有代理失败|自有代理建连失败/, `reason 段1 须标来源路径=自有代理（PX-008 #120 修订）：${reason}`);
  assert.match(reason, /经全局代理重试仍失败/, `reason 段2 须含「经全局代理重试」仍失败事实（PX-008 验收1 #120 重钉）：${reason}`);
  assert.match(reason, /syn-proxy\.invalid:8080/, "reason 含全局代理脱敏目标 scheme://host:port");
  assert.ok(!/升级/.test(reason), `reason 零「升级」字样（#117）：${reason}`);
  assert.ok(!JSON.stringify(err).includes("syn-pass"), "错误面零认证明文（CFG-003）");
  assert.ok(!JSON.stringify(err).includes(OWN_PROXY.replace(/^http:\/\//, "")), "错误面零自有代理 URL 明文");
});

// ─── #142：PAC 纳入改道面——建连族失败按开关改道；关态零改道、reason 纯自有路径 ─────────

test(`${CLAUSES}（#142）：PAC 条目 PAC_ROUTE_FAILED（建连族）+开关开 → 改道恰一次、来源呈现=自有代理、重试仍失败终态双段、零全局代理明文；开关关（directOnly+PAC）→ 零改道、单次执行、reason 无重试字样`, async (t) => {
  // 开态：改道恰一次并可见。
  const on = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e3", "bing", "PAC条目", { proxy: { pac: PAC } })],
    credentialRefs: { [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: { e3: [stepFail({ code: CONFIG_CODES.PAC_ROUTE_FAILED }), stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理重试仍失败" })] },
  });
  const errOn = await on.runToError(on.search());
  assert.equal(globalOpensOf(on, "e3").length, 1, "#142：PAC 建连族失败改道恰一次（PX-003 #142 修订）");
  assert.equal(on.executionCount("e3"), 2, "PAC 一次+改道一次，无第三次（一次为限）");
  assert.match(JSON.stringify(errOn.details.attempts), /自有代理/, "来源路径字样=「自有代理」（PAC 归自有代理口径呈现，#142）");
  assert.match(JSON.stringify(errOn.details.attempts), /重试/, "reason 含重试段（PX-007/008 改道可见，绝不静默）");
  assert.ok(!JSON.stringify(errOn).includes(GLOBAL_URL), "错误面零全局代理明文（CFG-003）");
  assert.ok(!JSON.stringify(errOn).includes("升级"), "零「升级」字样（#117 口径）");
  // 关态：directOnly+PAC（#142 合法化组合）零改道。
  const off = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e3", "bing", "PAC条目", { proxy: { pac: PAC }, proxyPin: "directOnly" })],
    credentialRefs: { [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: { e3: [stepFail({ code: CONFIG_CODES.PAC_ROUTE_FAILED })] },
  });
  const errOff = await off.runToError(off.search());
  assertWebError(errOff, {
    code: CHAIN_CODES.UPSTREAM_FAILURES,
    attempts: [{ entryId: "e3", code: CONFIG_CODES.PAC_ROUTE_FAILED }],
  });
  assert.equal(escalationObserved(off, "e3"), false, "directOnly+PAC 绝不借道全局代理（PX-006 双态「关」语义，#142 写域一致）");
  assert.equal(off.executionCount("e3"), 1, "关态单次执行");
  assert.ok(!/重试|全局代理/.test(errOff.details.attempts[0].reason), `关态 reason 纯自有路径形态：${errOff.details.attempts[0].reason}`);
});

// ─── 开关关两态（S1）：directOnly 直连/自有代理各零改道、基线逐位 ─────────────────────

test(`${CLAUSES} S1：条目开关关（directOnly）两态——直连条目 DNS 失败 / 自有代理条目建连失败 → 零改道、reason 纯自有路径形态、单次执行（开关关零改道例×2，施工图 S1 组）`, async (t) => {
  for (const [id, extra, step] of [
    ["d1", {}, stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" })],
    ["p1", { proxy: OWN_PROXY }, stepFail({ code: ENTRY_CODES.PROXY, message: "合成代理 DNS 失败（建连相位）" })],
  ]) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry(id, id === "d1" ? "tavily" : "exa", "关态条目", { proxyPin: "directOnly", ...extra })],
      credentialRefs: { ...refsFor(id), [GLOBAL_REF]: GLOBAL_URL },
      extraConfig: { globalProxy: GLOBAL_REF }, // 无键=总闸开，关的必须是条目开关
      useOfficialDeepSeekSearch: false,
      steps: { [id]: [step] },
    });
    const err = await h.runToError(h.search());
    assert.equal(escalationObserved(h, id), false, "directOnly 绝不借道全局代理（PX-006 双态「关」语义）");
    assert.equal(h.executionCount(id), 1, "关态零改道重试执行");
    assert.match(err.details.attempts[0].code, /^ENTRY_/, "失败按原分类码落定");
    assert.ok(!/重试|全局代理/.test(err.details.attempts[0].reason), `关态 reason 纯自有路径形态：${err.details.attempts[0].reason}`);
  }
});

// ─── PX-003 要求2：改道不改宿主/OS 代理配置 ─────────────────────────────────────────

test(`${CLAUSES}：改道不改宿主/OS 代理配置（要求2，边界桩：进程环境代理变量零改动）`, async (t) => {
  const before = { ...process.env };
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "直连条目")],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepFail({ code: ENTRY_CODES.NETWORK })] },
  });
  await h.runToError(h.search()).catch(() => {});
  for (const k of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
    assert.equal(process.env[k], before[k], `宿主/OS 代理环境变量 ${k} 不得被改动（PX-003 要求2）`);
  }
});
