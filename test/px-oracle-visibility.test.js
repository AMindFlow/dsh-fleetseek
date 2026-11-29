// PX-007 改道成功事件可见性（content 首行状态行/日志/sources 不变）+ PX-008 改道失败事件可见性与终态归属。
// #120 二轮重钉（施工图 c：文案锚点全量「升级」→「重试」）：
//   首行事件描述=「经全局代理重试」，并携来源路径（直连失败后/自有代理失败后，二者可区分）；
//   失败 reason 双段=「直连失败」/「自有代理失败」+「经全局代理重试」+脱敏目标；全用户可见面「升级」零命中（#117）。
//   前置基线=无键（默认开）；「开关 OFF」对照=显式 false（kill-switch）。
// Oracle 骨架（工作包 #88 + #120）：实现前新钉跑红属预期。观测面 O6/O7/O8。
import test from "node:test";
import assert from "node:assert/strict";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES, assertSearchResult, assertWebError, CHAIN_CODES } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";
import { assertNoSecrets } from "./helpers/redact.js";

const CLAUSES = "PX-007/PX-008";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const OWN_PROXY = "http://own-proxy.invalid:3128";

function harness(t, steps2, { off = false, entries, stepsById, cred = {} } = {}) {
  return chainHarness(t, CLAUSES, {
    entries: entries ?? [keyedEntry("e1", "tavily", "直连条目")],
    credentialRefs: { ...refsFor("e1", "e2"), [GLOBAL_REF]: GLOBAL_URL, ...cred },
    // 基线=无键（默认开）；off=显式 false（#120 前置重钉）。
    extraConfig: off ? { proxyEscalation: false, globalProxy: GLOBAL_REF } : { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: stepsById ?? { e1: steps2 },
  });
}

const ESC_OK = [
  stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" }),
  stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/ok?n=1", title: "T1", snippet: "S1" }] }),
];

const OWN_ESC_OK = [
  stepFail({ code: ENTRY_CODES.PROXY, message: "合成代理 TCP 连接被拒（建连相位）" }),
  stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/ok?n=2", title: "T2", snippet: "S2" }] }),
];

// ─── PX-007 改道成功 ─────────────────────────────────────────────────────────────────

test(`${CLAUSES} PX-007 验收1：改道成功后首行含条目名+「经全局代理重试」+来源路径（直连失败后）+脱敏目标；全面向 syn-pass 零检索、零「升级」字样`, async (t) => {
  const h = await harness(t, ESC_OK);
  const res = await h.runToValue(h.search());
  const firstLine = String(res.content ?? "").split("\n")[0];
  assert.match(firstLine, /直连条目/, `首行含实际使用条目名（FB-002 机制）：${firstLine}`);
  assert.match(firstLine, /经全局代理重试/, `首行事件描述=「经全局代理重试」（#120 文案重钉）：${firstLine}`);
  assert.match(firstLine, /直连失败/, `首行含来源路径要素（直连失败后，PX-007 #120 修订）：${firstLine}`);
  assert.match(firstLine, /syn-proxy\.invalid:8080/, `首行含脱敏目标 scheme://host:port：${firstLine}`);
  assert.ok(!/升级/.test(String(res.content ?? "")), "content 零「升级」字样（#117/PX-010 验收1）");
  assertNoSecrets(t, res, ["syn-user", "syn-pass"], "PX-007 content 零认证信息");
  assertNoSecrets(t, h.logCapture.lines.join("\n"), ["syn-user", "syn-pass"], "PX-007 日志零认证信息");
});

test(`${CLAUSES} PX-007 验收2（#120 新增）：自有代理腿改道成功首行携来源路径「自有代理失败后」，与直连来源可区分（PX-007 #120 修订/B2）`, async (t) => {
  const h = await harness(t, null, {
    entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })],
    stepsById: { e2: OWN_ESC_OK },
  });
  const res = await h.runToValue(h.search());
  const firstLine = String(res.content ?? "").split("\n")[0];
  assert.match(firstLine, /固定代理条目/, "首行含实际使用条目名");
  assert.match(firstLine, /经全局代理重试/, "首行含重试事件描述");
  assert.match(firstLine, /自有代理失败/, `首行来源路径=自有代理失败后（与直连来源可区分，B2 判据）：${firstLine}`);
  assert.match(firstLine, /syn-proxy\.invalid:8080/, "首行含脱敏目标");
  assert.ok(!/升级/.test(String(res.content ?? "")), "零「升级」字样");
});

test(`${CLAUSES} PX-007 验收3：未经改道的直连成功首行无重试字样（与 v0.2.0 呈现一致）`, async (t) => {
  const h = await harness(t, [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/ok", title: "T", snippet: "S" }] })]);
  const res = await h.runToValue(h.search());
  const head = String(res.content ?? "").split("\n")[0];
  assert.ok(!/升级|全局代理|重试/.test(head), `直连成功首行不得含改道字样（G2 零打扰的呈现面半边）：${head}`);
});

test(`${CLAUSES} PX-007 验收3：改道成功的 sources 与无改道基线逐字段一致（改道信息不进 sources）`, async (t) => {
  const base = [{ url: "https://synthetic-host.invalid/ok?n=1", title: "T1", snippet: "S1" }];
  const hOn = await harness(t, [
    stepFail({ code: ENTRY_CODES.NETWORK }),
    stepSuccess({ sources: structuredClone(base) }),
  ]);
  const hOff = await harness(t, [stepSuccess({ sources: structuredClone(base) })], { off: true });
  const [on, off] = [await hOn.runToValue(hOn.search()), await hOff.runToValue(hOff.search())];
  assert.deepEqual(on.sources, off.sources, "sources 与无改道基线逐字段一致（PX-007 验收3）");
  for (const s of on.sources) {
    assert.deepEqual(Object.keys(s).sort(), Object.keys(off.sources[0]).sort(), "sources 不新增代理字段");
  }
  assertSearchResult(t, on);
});

test(`${CLAUSES} PX-007 日志：改道事件记录条目 id 与脱敏目标、零「升级」字样（调试日志面）`, async (t) => {
  const h = await harness(t, ESC_OK);
  await h.runToValue(h.search());
  const joined = h.logCapture.lines.join("\n");
  assert.match(joined, /e1/, "日志含条目 id");
  assert.match(joined, /syn-proxy\.invalid:8080/, "日志含脱敏目标");
  assert.ok(!/升级/.test(joined), "调试日志零「升级」字样（#117 全用户可见面）");
  assertNoSecrets(t, joined, ["syn-user", "syn-pass"], "PX-007 日志脱敏（CFG-003）");
});

// ─── PX-008 改道失败 ─────────────────────────────────────────────────────────────────

const ESC_FAIL = [
  stepFail({ code: ENTRY_CODES.NETWORK, message: "合成直连失败" }),
  stepFail({ code: ENTRY_CODES.NETWORK, message: "改道路由连接被拒" }),
];

test(`${CLAUSES} PX-008 验收1：仅一条目改道失败 → attempts 恰一条、码 ENTRY_NETWORK、reason 双段（直连失败；经全局代理重试）、零「升级」命中、零认证`, async (t) => {
  const h = await harness(t, ESC_FAIL);
  const err = await h.runToError(h.search());
  assertWebError(err, { code: CHAIN_CODES.UPSTREAM_FAILURES, attempts: [{ entryId: "e1", code: ENTRY_CODES.NETWORK }] });
  assert.equal(err.details.attempts.length, 1, "改道失败不另记第二条 attempts（条目内重试设计决定）");
  const reason = err.details.attempts[0].reason;
  assert.match(reason, /直连失败/, `reason 段1：直连失败事实（PX-008 验收1 #120 双段钉）：${reason}`);
  assert.match(reason, /经全局代理重试.*仍失败|重试仍失败/, `reason 段2：须经「全局代理」+「重试」表述（#120 文案重钉）：${reason}`);
  assert.match(reason, /syn-proxy\.invalid:8080/, "reason 含脱敏目标与失败阶段");
  assert.ok(!/升级/.test(reason), `reason 零「升级」字样（PX-008 验收1 #120：命中即红）：${reason}`);
  assertNoSecrets(t, err, ["syn-user", "syn-pass"], "PX-008 零认证信息");
  assert.notEqual(err.details.attempts[0].code, ENTRY_CODES.PROXY, "不压 ENTRY_PROXY（裁决 c 保留：全局代理失败不用自有代理建连失败码）");
});

test(`${CLAUSES} PX-008 验收2：前序条目改道失败、后继成功 → FB-002 首行接管概括含「重试失败」要素、零「升级」`, async (t) => {
  const h = await harness(t, null, {
    entries: [keyedEntry("e1", "tavily", "关态前序"), keyedEntry("e2", "bing", "接管者")],
    stepsById: {
      e1: ESC_FAIL,
      e2: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/t", title: "T", snippet: "S" }] })],
    },
  });
  const res = await h.runToValue(h.search());
  const firstLine = String(res.content ?? "").split("\n")[0];
  assert.match(firstLine, /关态前序/, "接管提示列出前序条目");
  assert.match(firstLine, /重试失败/, `对该条目的一字概括含「重试失败」要素（PX-008 验收2 #120 重钉）：${firstLine}`);
  assert.ok(!/升级/.test(firstLine), `接管首行零「升级」字样：${firstLine}`);
});

test(`${CLAUSES} PX-008 验收3：总闸显式 false 同注入 → reason 无重试字样；两态 reason 可区分（不产生静默）`, async (t) => {
  const hOn = await harness(t, ESC_FAIL);
  const hOff = await harness(t, [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成直连失败" })], { off: true });
  const on = await hOn.runToError(hOn.search());
  const off = await hOff.runToError(hOff.search());
  assert.ok(!/升级|重试/.test(off.details.attempts[0].reason), "kill-switch：reason 零改道字样（PX-002 c 态基线逐位）");
  assert.match(on.details.attempts[0].reason, /重试/, "总闸开（默认）：reason 含重试段");
  assert.notEqual(on.details.attempts[0].reason, off.details.attempts[0].reason, "两态文案可区分（PX-008 验收3）");
});
