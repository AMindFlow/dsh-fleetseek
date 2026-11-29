// PX-002 三态语义（#120 二轮重写重钉）：
//   a 态=无键+无引用（默认开但路径未置备）→ 各基线逐位、零重试相关文案、零指引文案（无改变零打扰）；
//   b 态=总闸未显式关+引用字段在场但解析缺失/空白/不可读 + 可升级建连失败 → 零重试出站、
//       文案「失败后自动经全局代理重试已开启，但全局代理凭据未配置或不可读，不会执行重试（+指引）」、零「升级」；
//   c 态=显式 false（kill-switch）→ 同注入基线逐位。
// 组合拒绝废止后，a/b 态配置均合法装载（PX-001 验收2/3，闸层见 px-oracle-gates）。
// Oracle 骨架（工作包 #88 + #120）：实现前新钉跑红属预期。观测面：O5 出站路由、O7 attempts、O8 文案要素。
import test from "node:test";
import assert from "node:assert/strict";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES, assertSearchResult } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";

const CLAUSES = "PX-002";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const OWN_PROXY = "http://own-proxy.invalid:3128";

function escalationObserved(h, entryId) {
  const hit = (o) => {
    if (!o || typeof o !== "object") return false;
    if (o.viaGlobal === true || o.viaGlobalProxy === true) return true;
    return Object.values(o).some((v) => typeof v === "string" && v.includes("syn-proxy.invalid:8080"));
  };
  const viaOpen = h.transport.handles.some((x) => x.entry.id === entryId && hit(x.opts));
  const viaRoute = h.fetchFn.calls.some((c) => hit(c.init?.route));
  return viaOpen || viaRoute;
}

/** b 态台架：无键（默认开）+globalProxy 字段在场（cred 决定引用解析结果）。 */
// [对照表 #3·oracle 台架 bug 修] 原实现凭据种子恒为 refsFor("e1")——自有代理腿用例的条目是 e2，
// 其 credentialRef 不在种子内 → 条目被 SKIPPED_NO_KEY（零执行），被测链语义不可达、
// executionCount===1 断言在正确实现下亦不可满足。按规格意图（台架为「指定条目」置备 key）
// 修正为按实际条目 id 生成种子；默认态（e1）行为逐位不变。
async function harnessB(t, steps, credSeed, { entries, extraConfig } = {}) {
  const entryList = entries ?? [keyedEntry("e1", "tavily", "直连条目")];
  return chainHarness(t, CLAUSES, {
    entries: entryList,
    credentialRefs: { ...refsFor(...entryList.map((e) => e.id)), ...credSeed },
    extraConfig: extraConfig ?? { globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps,
  });
}

// ─── b 态：无键（默认开）+引用缺失/空白/不可读 + 直连建连失败 ─────────────────────────

test(`${CLAUSES} b态：无键+引用缺失 + 直连网络失败 → 零重试出站、原因明示「已开启…不会执行重试」与指引、零「升级」字样（PX-002 验收2 #120 重钉：默认开后 b 态成为存量默认可能态）`, async (t) => {
  const h = await harnessB(t, { e1: [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 解析失败" })] }, {});
  const err = await h.runToError(h.search());
  assert.equal(escalationObserved(h, "e1"), false, "全局代理不可读时不得有任何重试出站（PX-002）");
  assert.equal(h.executionCount("e1"), 1, "仅直连尝试一次，不得静默重试");
  const reason = err.details.attempts[0].reason;
  assert.match(
    reason,
    /失败后(自动)?经全局代理重试.*(已开启|开启).*(未配置|不可读).*(不会执行重试|未执行重试)|不会执行重试/,
    `reason 必须明示重试未执行原因（PX-002 b 态新文案），实际：${reason}`,
  );
  assert.match(reason, /(设置|重新保存).*(全局代理|代理地址)/, "须给可操作指引（用户原话：配一个能正常连上的代理地址）");
  assert.ok(!/升级/.test(reason), `b 态文案零「升级」字样（#117）：${reason}`);
});

test(`${CLAUSES} b态：引用解析为纯空白值 → 同「不可读」语义，零重试出站、明示文案（验收2 空白形）`, async (t) => {
  const h = await harnessB(t, { e1: [stepFail({ code: ENTRY_CODES.NETWORK })] }, { [GLOBAL_REF]: "   " });
  const err = await h.runToError(h.search());
  assert.equal(escalationObserved(h, "e1"), false, "空白值不得被当作可用代理出站");
  assert.match(err.details.attempts[0].reason, /不会执行重试|未执行重试/, "空白引用等同不可读语义");
  assert.ok(!/升级/.test(err.details.attempts[0].reason), "零「升级」字样");
});

test(`${CLAUSES} b态：凭据服务对引用抛错（不可读形）→ 零重试出站、文案含「不可读」、遵守 CFG-002 分界不新增静默（边角）`, async (t) => {
  const h = await harnessB(t, { e1: [stepFail({ code: ENTRY_CODES.NETWORK })] }, { [GLOBAL_REF]: GLOBAL_URL });
  const origResolve = h.credentials.resolve.bind(h.credentials);
  h.credentials.resolve = async (ref) => {
    if (ref === GLOBAL_REF) throw new Error("synthetic credential store unreadable");
    return origResolve(ref);
  };
  const err = await h.runToError(h.search());
  assert.equal(escalationObserved(h, "e1"), false, "解析抛错时不得重试出站");
  assert.match(err.details.attempts[0].reason, /不可读/, "文案区分「不可读」要素");
  assert.ok(!JSON.stringify(err).includes("syn-pass"), "错误面零秘密（CFG-003）");
});

test(`${CLAUSES} b态（自有代理腿）：无键+引用缺失 + 自有代理建连族失败 → 零重试出站、b 态同文案要素（PX-002 b 态 × PX-003 建连族）`, async (t) => {
  const h = await harnessB(
    t,
    { e2: [stepFail({ code: ENTRY_CODES.PROXY, message: "合成 CONNECT 隧道建立失败" })] },
    {},
    { entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })] },
  );
  const err = await h.runToError(h.search());
  assert.equal(escalationObserved(h, "e2"), false, "路径未置备时自有代理腿零重试出站");
  assert.equal(h.executionCount("e2"), 1, "零改道即单次执行");
  assert.match(err.details.attempts[0].reason, /不会执行重试|未执行重试/, "自有代理腿 b 态同文案要素");
  assert.match(err.details.attempts[0].reason, /自有代理/, `reason 段1 来源路径=自有代理：${err.details.attempts[0].reason}`);
});

test(`${CLAUSES} 验收3：总闸开（默认）+引用可用但直连成功 → 结果照常返回、零重试出站、无重试文案（验收3）`, async (t) => {
  const h = await harnessB(t, { e1: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/x", title: "t", snippet: "s" }] })] }, {
    [GLOBAL_REF]: GLOBAL_URL,
  });
  const res = await h.runToValue(h.search());
  assertSearchResult(t, res, { entryName: undefined });
  assert.equal(escalationObserved(h, "e1"), false, "直连成功不得产生重试出站（PX-002 验收3）");
  assert.equal(h.executionCount("e1"), 1);
  assert.ok(!JSON.stringify(res).includes("重试") && !JSON.stringify(res).includes("升级"), "结果面零改道文案（改变未发生，零打扰）");
});

// ─── a 态：无键+无引用=存量默认态——零文案、各基线逐位（PX-002a 新用例）───────────────

test(`${CLAUSES} a态（PX-002a）：无键+无引用，直连 DNS 失败 → 零重试出站、attempts 逐位=「无 globalProxy 字段」基线、零重试/指引文案（默认开不置备静默合法）`, async (t) => {
  async function run(withForeignField) {
    const h = await chainHarness(t, CLAUSES, {
      entries: [keyedEntry("e1", "tavily", "直连条目")],
      credentialRefs: refsFor("e1"), // 无 GLOBAL_REF 凭据
      extraConfig: withForeignField ? { globalProxy: GLOBAL_REF } : {}, // 字段在场但引用未配置 / 连字段都省略
      useOfficialDeepSeekSearch: false,
      steps: { e1: [stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" })] },
    });
    const err = await h.runToError(h.search());
    return {
      reason: err.details.attempts[0].reason,
      escalations: escalationObserved(h, "e1"),
      executions: h.executionCount("e1"),
    };
  }
  const fieldOnly = await run(true);
  const fullyOmitted = await run(false);
  assert.equal(fieldOnly.escalations, false, "零重试出站（两态解析皆失败，无可用路由）");
  assert.equal(fullyOmitted.escalations, false, "全省略零重试出站");
  // [对照表 #1·test 字面随规格修] 规格 PX-002 两态判据=「引用名字段是否在场」：字段缺失= a 态
  // （基线逐位、零文案）；字段在场+解析未配置（凭据缺失）= b 态——规格 PX-002b 明列「凭据缺失」
  // 为解析失败形态，且本文件「b态：无键+引用缺失」同 fixture 已钉 b 态文案。原断言把字段在场子例
  // 钉成 a 态基线（deepEqual 全省略），与规格及同文件 b 态用例互斥、任何规格合规实现不可同时满足；
  // 随规格修正：a 态零文案钉仅对字段省略形态成立，字段在场子例按 b 态断言。
  assert.ok(!/重试|全局代理|设置/.test(fullyOmitted.reason), `a 态（字段省略）reason 纯基线形态：${fullyOmitted.reason}`);
  assert.match(fieldOnly.reason, /不会执行重试|未执行重试/, "字段在场+引用解析未配置 = b 态（PX-002b）：明示不执行重试");
  assert.ok(!/升级/.test(fieldOnly.reason), `b 态文案零「升级」字样（#117）：${fieldOnly.reason}`);
});

test(`${CLAUSES} a态（自有代理形态）：无键+无引用 + 自有代理建连族失败 → 零改道、基线逐位（施工图 PX-002 验收1 后半）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("e2", "exa", "固定代理条目", { proxy: OWN_PROXY })],
    credentialRefs: refsFor("e2"),
    extraConfig: {},
    useOfficialDeepSeekSearch: false,
    steps: { e2: [stepFail({ code: ENTRY_CODES.PROXY, message: "合成代理 DNS 失败（建连相位）" })] },
  });
  const err = await h.runToError(h.search());
  assert.equal(escalationObserved(h, "e2"), false, "未置备：自有代理腿零改道");
  assert.equal(h.executionCount("e2"), 1, "单次执行");
  assert.ok(!/重试|全局代理/.test(err.details.attempts[0].reason), "a 态 reason 零改道字样");
});

// ─── c 态：显式 false（kill-switch）——同注入基线逐位（PX-002 验收2 c 态钉）────────────

test(`${CLAUSES} c态：显式 false+引用在场，直连/自有代理两态各自可升级失败 → 零重试出站、reason 与 a 态基线逐位一致（kill-switch 可关承诺）`, async (t) => {
  for (const [id, extra, step] of [
    ["d1", {}, stepFail({ code: ENTRY_CODES.NETWORK, message: "合成 DNS 失败" })],
    ["p1", { proxy: OWN_PROXY }, stepFail({ code: ENTRY_CODES.PROXY, message: "合成代理建连失败" })],
  ]) {
    async function run(extraConfig) {
      const h = await chainHarness(t, CLAUSES, {
        entries: [keyedEntry(id, id === "d1" ? "tavily" : "exa", "关闸条目", { ...extra })],
        credentialRefs: { ...refsFor(id), [GLOBAL_REF]: GLOBAL_URL },
        extraConfig,
        useOfficialDeepSeekSearch: false,
        steps: { [id]: [step] },
      });
      const err = await h.runToError(h.search());
      return { reason: err.details.attempts[0].reason, escalations: escalationObserved(h, id), executions: h.executionCount(id) };
    }
    const kill = await run({ proxyEscalation: false, globalProxy: GLOBAL_REF });
    const base = await run({});
    assert.equal(kill.escalations, false, "c 态 kill-switch 零重试出站");
    assert.deepEqual(kill.reason, base.reason, "c 态与 a 态基线逐位（kill-switch 行为=v0.2.0）");
  }
});
