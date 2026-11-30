// PX-006 条目级双态开关（开/关）与 proxyOnly 读兼容 + F 组双态行为矩阵（#120 二轮重钉）。
// 双态：开 ≡ 省略或 "inherit"（默认值不落盘不实体化）；关 ≡ "directOnly"（自有代理条目含义延伸：
// 自有代理失败也不借道全局）。"proxyOnly" 值域读兼容保留（强制经全局代理绝不直连、不受总闸影响），新写停用。
// F 组（施工图）：proxyPin ∈ {省略, inherit, directOnly, proxyOnly} × 总闸 ∈ {省略, false} ×
// 条目路由 ∈ {直连, 自有 proxy, PAC} 有效格（矛盾格 directOnly/proxyOnly+自有 proxy 的闸层判定见
// px-oracle-gates；#142 后 PAC+proxyOnly 闸层拒、PAC+directOnly 合法=assertBothAccept 双闸钉）。行为格判据对照 PX-006/PX-009 七态矩阵。
// 闸层拒绝矩阵见 px-oracle-gates.test.js。
import test from "node:test";
import assert from "node:assert/strict";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES, CONFIG_CODES, assertSearchResult, assertWebError, CHAIN_CODES } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";
import { assertNoSecrets } from "./helpers/redact.js";

const CLAUSES = "PX-006/F组";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const OWN_PROXY = "http://own-proxy.invalid:3128";
const PAC = "http://syn-pac.invalid:8765/acceleration.pac?v=3";

function routeIsGlobalUpgrade(o) {
  if (!o || typeof o !== "object") return false;
  if (o.viaGlobal === true) return true;
  return typeof o.proxyUrl === "string" && o.proxyUrl.includes("syn-proxy.invalid:8080");
}
function globalOpens(h, entryId) {
  return h.transport.handles.filter((x) => x.entry.id === entryId && routeIsGlobalUpgrade(x.opts));
}
function plainOpens(h, entryId) {
  return h.transport.handles.filter((x) => x.entry.id === entryId && !routeIsGlobalUpgrade(x.opts));
}

function harness(t, pin, steps, { gate = "omit", cred = {}, extraEntry = {} } = {}) {
  // gate: omit=总闸省略（默认开）；false=显式 false（kill-switch）；true=显式 true。
  const extraConfig =
    gate === "false"
      ? { proxyEscalation: false, globalProxy: GLOBAL_REF }
      : gate === "true"
        ? { proxyEscalation: true, globalProxy: GLOBAL_REF }
        : { globalProxy: GLOBAL_REF };
  return chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "双态条目", { ...(pin ? { proxyPin: pin } : {}), ...extraEntry })],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL, ...cred },
    extraConfig,
    useOfficialDeepSeekSearch: false,
    steps: { e1: steps },
  });
}

// ─── F 组双态行为矩阵（施工图 F 组：有效格逐格对照）─────────────────────────────────

const F_NETWORK = stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败（直连建连族）" });
const F_PROXY_CONNECT = stepFail({ code: ENTRY_CODES.PROXY, message: "合成自有代理建连失败（ENTRY_PROXY 族）" });
const F_PAC = stepFail({ code: CONFIG_CODES.PAC_FETCH_FAILED, message: "PAC 桩不可达" });
// #142：PAC 纳入改道面——armed 格改道腿需第二步（改道后仍失败注入）。
const F_PAC_ESC = [F_PAC, stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理重试仍失败" })];

const F_CELLS = [
  // [标题, pin, 总闸格, 路由格, 注入步, 预期改道次数, 备注]
  ["省略×省略×直连", null, "omit", "direct", F_NETWORK, 1, "默认开 armed：改道恰一次（G1 矩阵格）"],
  ["省略×省略×自有proxy", null, "omit", "own", F_PROXY_CONNECT, 1, "建连族默认改道（PX-003 反转矩阵格）"],
  ["省略×省略×PAC", null, "omit", "pac", F_PAC_ESC, 1, "#142：PAC_* 建连族纳入触发码族，改道恰一次"],
  ["省略×false×直连", null, "false", "direct", F_NETWORK, 0, "kill-switch 零改道"],
  ["省略×false×自有proxy", null, "false", "own", F_PROXY_CONNECT, 0, "kill-switch 零改道（自有腿）"],
  ["省略×false×PAC", null, "false", "pac", F_PAC, 0, "kill-switch+PAC 恒零"],
  ["inherit×省略×直连", "inherit", "omit", "direct", F_NETWORK, 1, "显式 inherit 与省略同构（PX-006 双态同构格）"],
  ["inherit×省略×自有proxy", "inherit", "omit", "own", F_PROXY_CONNECT, 1, "同上（自有腿改道）"],
  ["inherit×false×直连", "inherit", "false", "direct", F_NETWORK, 0, "显式 inherit+关闸零改道"],
  ["directOnly×省略×直连", "directOnly", "omit", "direct", F_NETWORK, 0, "条目开关关：零改道（PX-006）"],
  ["directOnly×省略×自有proxy", "directOnly", "omit", "own", F_PROXY_CONNECT, 0, "关态自有代理条目：失败也不借道（含义延伸格）"],
  ["directOnly×false×直连", "directOnly", "false", "direct", F_NETWORK, 0, "双关零改道"],
  ["directOnly×false×自有proxy", "directOnly", "false", "own", F_PROXY_CONNECT, 0, "双关零改道（自有腿）"],
];

for (const [label, pin, gate, route, step, escExpected, note] of F_CELLS) {
  test(`${CLAUSES} F组 ${label}：可升级建连失败注入 → 改道出站恰 ${escExpected} 次、失败按原码落定、零「升级」字样（${note}）`, async (t) => {
    const extraEntry = route === "own" ? { proxy: OWN_PROXY } : route === "pac" ? { proxy: { pac: PAC } } : {};
    const h = await harness(t, pin, Array.isArray(step) ? step : [step], { gate, extraEntry });
    const err = await h.runToError(h.search());
    assert.equal(globalOpens(h, "e1").length, escExpected, `${label}：全局路由 transport.open 次数须=${escExpected}（armed 四条件判定，PX-001 要求2）`);
    assert.equal(h.executionCount("e1"), 1 + escExpected, `${label}：执行次数=自有路径 1 + 改道 ${escExpected}`);
    assert.equal(err.details.attempts.length, 1, "attempts 按条目一条");
    if (route === "pac" && escExpected === 0) {
      assert.equal(err.details.attempts[0].code, CONFIG_CODES.PAC_FETCH_FAILED, "PAC 零改道格维持原码降级面（FB-006）");
    } else if (route === "pac") {
      assert.equal(err.details.attempts[0].code, ENTRY_CODES.NETWORK, "#142：PAC armed 格终码=改道腿注入码（PAC_FETCH 段在 reason 双段中可见）");
      assert.match(err.details.attempts[0].reason, /自有代理/, "#142：来源路径字样=自有代理");
    } else {
      assert.equal(typeof err.details.attempts[0].reason, "string", "attempts 携 reason 文本");
      assert.ok(!/升级/.test(err.details.attempts[0].reason), `reason 零「升级」字样（#117）：${err.details.attempts[0].reason}`);
    }
    if (escExpected === 0 && route !== "pac") {
      assert.equal(plainOpens(h, "e1").length, 1, "零改道格自有路径恰一次出站");
    }
  });
}

// proxyOnly 两格（F 组）：强制代理不侵于总闸——省略/false 两格均经全局代理出站、直连零出站。
for (const gate of ["omit", "false", "true"]) {
  test(`${CLAUSES} F组 proxyOnly×${gate}×直连条目：成功搜索仍强制经全局代理出站、直连零出站（读兼容格不受总闸影响，PX-006 要求3）`, async (t) => {
    const h = await harness(t, "proxyOnly", [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/po", title: "p", snippet: "s" }] })], { gate });
    const res = await h.runToValue(h.search());
    assertSearchResult(t, res);
    assert.ok(globalOpens(h, "e1").length >= 1, `总闸=${gate} 不剥夺 proxyOnly 强制代理（PX-006 要求3）`);
    assert.equal(plainOpens(h, "e1").length, 0, "proxyOnly 绝不直连");
  });
}

// ─── 「关」态 = directOnly 的 v0.2.0 逐位等价（双态存储复用：关=directOnly 落盘）────────

test(`${CLAUSES}：directOnly（无键+引用在场）与显式 false 关闸与「无键+无引用」基线三者形状逐位一致（PX-009 矩阵第 3/6 行 + 双态存储等价）`, async (t) => {
  async function shape(gate) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry("e1", "tavily", "条目", { proxyPin: "directOnly" })],
      credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
      extraConfig:
        gate === "kill" ? { proxyEscalation: false, globalProxy: GLOBAL_REF } : gate === "a" ? {} : { globalProxy: GLOBAL_REF },
      useOfficialDeepSeekSearch: false,
      timeoutMs: 1234,
      steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK })] },
    });
    await h.runToError(h.search()).catch(() => {});
    return {
      executions: h.executions().map((c) => ({ entryId: c.entryId, budgetMs: c.budgetMs })),
      opens: h.transport.handles.map((x) => ({ id: x.entry.id, viaGlobal: routeIsGlobalUpgrade(x.opts) })),
      closed: h.transport.allClosed(),
    };
  }
  const aState = await shape("a"); // 无键+无引用=v0.2.0 形态基线
  assert.deepEqual(await shape("kill"), aState, "关=显式 false+directOnly 与基线逐位（PX-006 要求2 / PX-002 c 态）");
  assert.deepEqual(await shape("on"), aState, "directOnly+总闸开（无键）仍与基线逐位——关的必须是条目开关（PX-006 双态定义）");
});

// ─── proxyOnly 读兼容语义保留组（v0.3.0 行为面原样保留，仅文案锚点按 #120 校准）────────

test(`${CLAUSES} 读兼容：proxyOnly 请求实经全局代理出站、直连零出站；代理断开 → 失败含「钉死仅…代理」+脱敏目标、直连零出站、零「重试」字样（读兼容语义保留）`, async (t) => {
  const ok = await harness(t, "proxyOnly", [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/p", title: "p", snippet: "s" }] })]);
  const res = await ok.runToValue(ok.search());
  assertSearchResult(t, res);
  assert.ok(globalOpens(ok, "e1").length >= 1, "proxyOnly 必须经 globalProxy 引用解析出的代理出站（PX-006 要求3）");
  assert.equal(plainOpens(ok, "e1").length, 0, "proxyOnly 绝不直连");

  const down = await harness(t, "proxyOnly", [stepFail({ code: ENTRY_CODES.NETWORK, message: "经全局代理请求失败" })]);
  const err = await down.runToError(down.search());
  assert.equal(globalOpens(down, "e1").length >= 1, true, "失败例亦须经代理（未达代理≠回退直连）");
  assert.equal(plainOpens(down, "e1").length, 0, "代理失败绝不回退直连（PX-006 要求3 保留）");
  // #120 引文口径「条目钉死仅全局代理」；v0.3.0 实文「钉死仅代理」——两受，行为硬锚（#117 统稿可收紧，见交付报告保守钉注）。
  assert.match(err.details.attempts[0].reason, /钉死仅(全局)?代理|仅(全局)?代理：全局代理(不可用|失败)/, `原因须含钉死仅全局代理要素：${err.details.attempts[0].reason}`);
  assert.match(err.details.attempts[0].reason, /syn-proxy\.invalid:8080/, "原因含脱敏目标 scheme://host:port");
  assert.ok(!/重试/.test(err.details.attempts[0].reason), "proxyOnly 强制代理非「自动重试」，文案不得用重试表述（PX-006 要求3）");
  assertNoSecrets(t, err, ["syn-user", "syn-pass"], "PX-006 proxyOnly 失败文本脱敏");
  // 归因码守 PX-008 预留面：不得压 ENTRY_PROXY（保留给条目自有代理）。
  assert.notEqual(err.details.attempts[0].code, ENTRY_CODES.PROXY, "全局代理失败不得压 ENTRY_PROXY（PX-008/lead 裁决 c）");
});

test(`${CLAUSES} 读兼容：proxyOnly + 引用未配置 → 零出站、原因明示不可用；总闸省略/显式 false 两格亦绝不直连（正交保留，PX-009 矩阵第 7 行）`, async (t) => {
  for (const gate of ["omit", "false"]) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry("e1", "tavily", "读兼容条目", { proxyPin: "proxyOnly" })],
      credentialRefs: refsFor("e1"), // 无 GLOBAL_REF
      extraConfig: gate === "false" ? { proxyEscalation: false, globalProxy: GLOBAL_REF } : { globalProxy: GLOBAL_REF },
      useOfficialDeepSeekSearch: false,
      steps: { e1: [stepSuccess({ sources: [] })] },
    });
    const err = await h.runToError(h.search());
    assert.equal(h.executionCount("e1"), 0, `proxyOnly 代理解析失败零执行（总闸=${gate}）`);
    assert.equal(h.transport.openCount(), 0, "零出站（无直连、无代理）");
    assert.match(err.details.attempts[0].reason, /钉死仅(全局)?代理|全局代理.*(不可用|未配置)/, "原因明示不可用");
  }
});

// ─── 省略=开 的存储侧同构（行为面）：省略与显式 inherit 改道行为一致 ─────────────────

test(`${CLAUSES}：省略与显式 "inherit" 在同一自有代理注入下行为逐位一致（双态同构：开≡省略≡inherit）`, async (t) => {
  async function shape(pin) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry("e1", "exa", "同构条目", { ...(pin ? { proxyPin: pin } : {}), proxy: OWN_PROXY })],
      credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
      extraConfig: { globalProxy: GLOBAL_REF },
      useOfficialDeepSeekSearch: false,
      steps: {
        e1: [
          F_PROXY_CONNECT,
          stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/iso", title: "i", snippet: "s" }] }),
        ],
      },
    });
    const res = await h.runToValue(h.search());
    return {
      escalated: globalOpens(h, "e1").length,
      executions: h.executionCount("e1"),
      content: res.content,
    };
  }
  const omitted = await shape(null);
  const explicit = await shape("inherit");
  assert.deepEqual(explicit, omitted, "显式 inherit 与省略行为逐位一致（PX-006 双态同构）");
  assert.equal(omitted.escalated, 1, "前置：省略态默认开确实改道一次（默认翻转基线）");
});
