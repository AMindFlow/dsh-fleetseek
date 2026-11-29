// Issue #88 第三批/第五批修复的链面断言（test(proxy)：不改任何骨架/既有测试）：
// #120 二轮：文案锚点全量「升级」→「重试」重钉（c 组，以下逐字/正则钉已翻红待实施）；OFF 态台架显式 false。
//  ① PX-008 终态 WebError「重试失败」要素双态（armed 重试实际出站且失败 → 带要素；OFF → 逐字 legacy）；
//  ③ proxyOnly 非 NETWORK 相位失败保留原码 + 钉死要素（强制代理事实 + 脱敏目标 + 安全原因）；
//  ⑤ 全局代理 resolve 无预算/取消约束——悬挂 resolve 与剩余预算+宿主取消竞速：耗尽零出站收敛；
//  升裁·空结果可见性（二次整改双通道）：升级已实际出网但空结果 → 后继成功走 issues 通道进成功首行；
//  仅空终态走专用脱敏 warn 日志事件；attempts 码表（对外契约）不塞自造值。
// 全程受控时钟、合成凭据（syn-*.invalid），零真实网络。
import test from "node:test";
import assert from "node:assert/strict";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES, CHAIN_CODES, assertWebError } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";
import { assertNoSecrets } from "./helpers/redact.js";

const CLAUSES = "PX-005/PX-008/PX-006";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";

/** 让全局代理引用的 resolve 永远不返回（模拟凭据服务悬挂）；条目引用不受影响。 */
function hangGlobalResolve(h) {
  const orig = h.credentials.resolve.bind(h.credentials);
  h.credentials.resolve = (ref) => (ref === GLOBAL_REF ? new Promise(() => {}) : orig(ref));
}

function globalOpens(h, entryId) {
  return h.transport.handles.filter((x) => x.entry.id === entryId && x.opts?.viaGlobal === true);
}

// ─────────────────────────────────────────────────────────────────────────────────────────
// ⑤ proxyOnly + 悬挂 resolve：钉死路径同受剩余预算约束——截止即收敛，零出站（无直连、无代理）。
// ─────────────────────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} 第五批⑤：proxyOnly 悬挂 resolve → 预算截止收敛「全局代理不可用」、零出站`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "钉死条目", { proxyPin: "proxyOnly" })],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 4000,
    steps: { e1: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/p", title: "p", snippet: "s" }] })] },
  });
  hangGlobalResolve(h);
  const err = await h.runToError(h.search());
  assert.equal(h.transport.openCount(), 0, "悬挂 resolve 截止后零出站（无直连、无代理）");
  assert.equal(h.executionCount("e1"), 0, "零执行");
  assertWebError(err, { code: CHAIN_CODES.BUDGET_EXHAUSTED, attempts: [{ entryId: "e1", code: ENTRY_CODES.NETWORK }] });
  assert.match(err.details.attempts[0].reason, /钉死仅(全局)?代理.*全局代理不可用|钉死仅(全局)?代理.*剩余预算不足/, `原因须为预算/不可用收敛面：${err.details.attempts[0].reason}`);
  assertNoSecrets(t, err, ["syn-user", "syn-pass"], "失败文本脱敏");
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// ⑤ 升级路径 + 悬挂 resolve：直连失败后升级 resolve 与剩余预算竞速——耗尽按预算要素文案收敛、
//    零升级出站；终态 attempts 携带双要素（直连失败 + 剩余预算不足）。
// ─────────────────────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} 第五批⑤：重试悬挂 resolve → 耗尽零重试出站、原因逐字「直连失败；剩余预算不足，未执行全局代理重试」（c 组重钉）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目")],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 4000,
    steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" })] },
  });
  hangGlobalResolve(h);
  const err = await h.runToError(h.search());
  assert.equal(globalOpens(h, "e1").length, 0, "悬挂 resolve 截止后零重试出站");
  assert.equal(h.executionCount("e1"), 1, "直连执行恰 1 次（无升级重试）");
  assertWebError(err, { code: CHAIN_CODES.BUDGET_EXHAUSTED, attempts: [{ entryId: "e1", code: ENTRY_CODES.NETWORK }] });
  assert.equal(
    err.details.attempts[0].reason,
    "直连失败；剩余预算不足，未执行全局代理重试",
    "重试耗尽面原因逐字（双要素，#120 c 组文案重钉）",
  );
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// ① PX-008 终态「升级失败」要素双态：
//    ON 态（升级实际出站且失败）→ WebError 消息含「含经全局代理升级仍失败条目」；
//    OFF 态（纯直连失败）→ 消息逐字 legacy（无升级要素）。
// ─────────────────────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} 第三批①：终态 WebError「升级失败」要素双态——ON 带要素、OFF 逐字 legacy`, async (t) => {
  // ON 态：直连失败 → 升级出站 → 升级上游 401（CREDENTIALS）。
  const on = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目")],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "合成 401" })] },
  });
  const errOn = await on.runToError(on.search());
  assert.ok(globalOpens(on, "e1").length >= 1, "ON 态升级实际出站");
  // 升级失败以 NETWORK 落码（原相位保留在原因文本；PX-008：不得压 ENTRY_PROXY 给条目自有代理）。
  assertWebError(errOn, { code: CHAIN_CODES.UPSTREAM_FAILURES, attempts: [{ entryId: "e1", code: ENTRY_CODES.NETWORK }] });
  assert.match(errOn.message, /含经全局代理重试仍失败条目/, `armed 态终态消息须含「重试失败」要素（c 组重钉）：${errOn.message}`);
  assert.match(errOn.details.attempts[0].reason, new RegExp(`经全局代理重试仍失败（http://syn-proxy\\.invalid:8080，失败阶段：${ENTRY_CODES.CREDENTIALS}）`), "attempts 原因含重试改道事实 + 原相位（c 组重钉）");

  // OFF 态：显式 false（#120 重钉：「开关 OFF」前置必须显式 false，无键在新模型=开）。
  const off = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目")],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: false, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK })] },
  });
  const errOff = await off.runToError(off.search());
  assert.equal(
    errOff.message,
    "整次搜索未获得有效来源：尝试过的条目均失败或被跳过（见 details.attempts 的逐条原因）",
    "OFF 态终态消息逐字 legacy（无升级要素）",
  );
  assert.ok(!/升级/.test(errOff.message), "OFF 态消息零升级字样");
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// ③ proxyOnly 非 NETWORK 相位失败：保留原码（不压 NETWORK/ENTRY_PROXY）+ 钉死要素（强制代理事实+脱敏目标+安全原因）。
// ─────────────────────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} 第三批③：proxyOnly 非 NETWORK 相位（CREDENTIALS）保留原码与钉死要素`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "钉死条目", { proxyPin: "proxyOnly" })],
    credentialRefs: { ...refsFor("e1"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: { e1: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "合成 401" })] },
  });
  const err = await h.runToError(h.search());
  assert.ok(globalOpens(h, "e1").length >= 1, "proxyOnly 经全局代理出站（未达代理≠回退直连）");
  assertWebError(err, { code: CHAIN_CODES.UPSTREAM_FAILURES, attempts: [{ entryId: "e1", code: ENTRY_CODES.CREDENTIALS }] });
  const reason = err.details.attempts[0].reason;
  assert.match(reason, /条目钉死仅(全局)?代理：全局代理失败（http:\/\/syn-proxy\.invalid:8080，/, "钉死要素：强制代理事实 + 脱敏目标（#117 口径可含「全局」）");
  assert.match(reason, /凭据或权限被上游拒绝/, "保留原相位的安全原因（非 NETWORK 泛化文案）");
  assert.equal(err.details.attempts[0].code, ENTRY_CODES.CREDENTIALS, "非 NETWORK 相位原码保留");
  assertNoSecrets(t, err, ["syn-user", "syn-pass"], "失败文本脱敏");
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 二次整改·空结果可见性双通道（lead 明裁；ESCALATED_EMPTY 撤出 attempts 码表）：
//   ① 后继成功：事实经 issues 通道进入成功结果首行；
//   ② 仅空终态：返回形锁死（FB-004），专用脱敏 warn 日志事件承载；
//   ③ 全表面码表正则钉：任何表面（结果/错误/日志）不得出现 ESCALATED_EMPTY。
// ─────────────────────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} 二次整改①：重试空结果 + 后继成功 → 成功首行带出「重试路径返回空结果」要素（issues 通道，c 组重钉）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目"), keyedEntry("e2", "exa", "兜底条目")],
    credentialRefs: { ...refsFor("e1", "e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepSuccess({ sources: [] })],
      e2: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/q", title: "q", snippet: "s" }] })],
    },
  });
  const result = await h.runToValue(h.search());
  assert.ok(globalOpens(h, "e1").length >= 1, "e1 升级路径实际出网");
  assert.equal(result.sources.length, 1, "后继 e2 成功来源在场");
  assert.ok(typeof result.content === "string", "成功结果带 content 首行（接管提示面）");
  const firstLine = result.content.split("\n")[0];
  assert.match(firstLine, /重试路径返回空结果/, `首行含空结果要素（c 组重钉）：${firstLine}`);
  assert.match(firstLine, /http:\/\/syn-proxy\.invalid:8080/, "要素含脱敏目标");
  assert.match(firstLine, /「升级条目」/, "要素指明条目");
  assertNoSecrets(t, result, ["syn-user", "syn-pass"], "成功文本脱敏");
});

test(`${CLAUSES} 二次整改②：仅空终态 → 返回形锁死 + 专用 warn 日志事件（entryId+脱敏 target+要素）且脱敏`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目"), keyedEntry("e2", "exa", "兜底条目")],
    credentialRefs: { ...refsFor("e1", "e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepSuccess({ sources: [] })],
      e2: [stepSuccess({ sources: [] })],
    },
  });
  const result = await h.runToValue(h.search());
  assert.ok(globalOpens(h, "e1").length >= 1, "e1 升级路径实际出网");
  assert.deepEqual(result, { sources: [], truncated: false }, "仅空终态返回形 FB-004 锁死（不加键）");
  const warn = h.logCapture.entries.filter((e) => e.level === "warn" && e.message === "search-chain 全局代理重试空结果");
  assert.equal(warn.length, 1, "恰 1 条专用 warn 事件");
  const payload = warn[0].rest[0];
  assert.equal(payload.entryId, "e1", "事件带 entryId");
  assert.equal(payload.target, "http://syn-proxy.invalid:8080", "事件带脱敏 target");
  assert.equal(payload.note, "重试路径返回空结果", "事件带要素文本（c 组重钉）");
  assertNoSecrets(t, h.logCapture, ["syn-user", "syn-pass"], "日志面脱敏");
  // 后继无成功（空终态）→ issues 不进结果（无形可进），warn 为唯一可见面。
  assert.equal(typeof result.content, "undefined", "空终态无 content（形状锁死）");
});

test(`${CLAUSES} 二次整改③：全表面正则钉——ESCALATED_EMPTY 不出现在结果/错误/日志任何表面`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目"), keyedEntry("e2", "exa", "兜底条目")],
    credentialRefs: { ...refsFor("e1", "e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepSuccess({ sources: [] })],
      e2: [stepSuccess({ sources: [] })],
    },
  });
  const result = await h.runToValue(h.search());
  const surfaces = [
    JSON.stringify(result),
    h.logCapture.text(),
    h.logCapture.entries.map((e) => JSON.stringify(e)).join("\n"),
  ];
  for (const s of surfaces) {
    assert.ok(!s.includes("ESCALATED_EMPTY"), `表面不得出现自造码（attempts 码表对外契约）：${s.slice(0, 200)}`);
  }
  // 失败终态面同钉：e2 改失败 → WebError details 亦无自造码。
  const h2 = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e1", "tavily", "升级条目"), keyedEntry("e2", "exa", "兜底条目")],
    credentialRefs: { ...refsFor("e1", "e2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    timeoutMs: 8000,
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK }), stepSuccess({ sources: [] })],
      e2: [stepFail({ code: ENTRY_CODES.QUOTA, message: "合成 402" })],
    },
  });
  const err = await h2.runToError(h2.search());
  const errSurfaces = [JSON.stringify(err.details), err.message, h2.logCapture.text()];
  for (const s of errSurfaces) {
    assert.ok(!s.includes("ESCALATED_EMPTY"), `错误表面不得出现自造码：${String(s).slice(0, 200)}`);
  }
  // e1 升级空结果不计失败、不留 attempts（对外码表零污染）：attempts 仅 e2。
  assert.deepEqual(
    err.details.attempts.map((a) => a.entryId),
    ["e2"],
    "升级空结果不产生 attempts 记录（码表对外契约）",
  );
});
