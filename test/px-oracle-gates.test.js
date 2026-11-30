// PX-001（读闸默认/两闸拒绝矩阵）· PX-002 验收1（闸层，#120 反转=组合拒绝废止）· PX-006 双态开关值域（#120 二轮）。
// #120 二轮重钉（docs/specs/draft/proxy-escalation.md 施工图）：
//   ①默认开：省略=开、默认值不落盘不实体化（输出=输入子集，#87 fetch 三键同模式）；
//   ②组合拒绝废止：「proxyEscalation=true 且 globalProxy 缺失」两闸同拒整体废止，四组合格全受；
//   ③directOnly+自有 proxy 合法化（写闸接受=「关」态存储形态）；proxyOnly+自有 proxy 维持两闸拒；
//   ④proxyPin 值域读兼容（四值合法），仅新写停用 proxyOnly。
// Oracle 骨架（工作包 #88 + #120）：实现前新钉跑红属预期。观测面：O1 normalizeConfig、O2 写闸镜像。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../src/config.js";
import { loadSection } from "./helpers/settings-panel-v02.js";

const CLAUSES = "PX-001/PX-002/PX-006";
const GLOBAL_REF = "search_chain_global_proxy";
const OWN_PROXY = "http://own-proxy.invalid:3128";
const PAC_FORM = { pac: "http://syn-pac.invalid/x.pac" };

function normResult(sample) {
  try {
    return { ok: true, config: normalizeConfig(structuredClone(sample)) };
  } catch (err) {
    return { ok: false, message: String(err?.message || err) };
  }
}

async function gatePair(tag) {
  const { Component } = await loadSection(tag);
  return {
    read: normResult,
    write: (sample) => {
      try {
        Component.contract.validate(structuredClone(sample));
        return { ok: true };
      } catch (err) {
        return { ok: false, message: String(err?.message || err) };
      }
    },
  };
}

function assertBothReject(gates, sample, label, whereRe) {
  const r = gates.read(sample);
  const w = gates.write(sample);
  assert.equal(r.ok, false, `${label}：读闸必须拒绝`);
  assert.equal(w.ok, false, `${label}：写闸必须拒绝（CFG-W-001 等价钉）`);
  if (whereRe) {
    assert.match(r.message, whereRe, `读闸错误文本须定位字段（${label}）`);
    assert.match(w.message, whereRe, `写闸错误文本须定位字段（${label}）`);
  }
}

function assertBothAccept(gates, sample, label) {
  const r = gates.read(sample);
  const w = gates.write(sample);
  assert.equal(r.ok, true, `${label}：读闸必须接受（不得过度收紧）——${r.message ?? ""}`);
  assert.equal(w.ok, true, `${label}：写闸必须接受（不得过度收紧）——${w.message ?? ""}`);
}

// ─── PX-001 验收1（#120 反转重钉）：存量无键 = 默认开，且默认值不实体化 ──────────────

test(`${CLAUSES}：存量无三新键配置 → 读闸输出省略 proxyEscalation 键（默认开、不实体化）、globalProxy 省略、条目省略 proxyPin（PX-001 验收1 重钉 / PX-006 验收4）`, () => {
  const out = normalizeConfig({
    entries: [
      { id: "a", type: "tavily", name: "A", enabled: true, credentialRef: "T" },
      { id: "b", type: "bing", name: "B", enabled: true, proxy: { pac: "http://syn-pac.invalid/x.pac" } },
    ],
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
  });
  assert.ok(!("proxyEscalation" in out), "省略输入的归一化输出必须省略 proxyEscalation 键（默认值不落盘不实体化，PX-001 #120 重钉）——消费面把省略读作开");
  assert.ok(!("globalProxy" in out), "globalProxy 未配置时必须省略（PX-001 验收1）");
  for (const e of out.entries) {
    assert.ok(!("proxyPin" in e), `存量条目 ${e.id} 的归一化输出必须省略 proxyPin 键（inherit=默认值不实体化，PX-006 验收4 #120 重钉）`);
  }
});

test(`${CLAUSES}：显式输入保留——proxyEscalation 显式 true/false 原样保留布尔；proxyPin 显式 "inherit" 与省略输出同构（省略）、显式 directOnly/proxyOnly 原样保留（PX-001 要求 / PX-006 验收4）`, () => {
  const base = { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000 };
  const on = normalizeConfig({ ...base, proxyEscalation: true, globalProxy: GLOBAL_REF });
  assert.equal(on.proxyEscalation, true, "显式 true 原样保留（PX-001 要求）");
  const off = normalizeConfig({ ...base, proxyEscalation: false });
  assert.equal(off.proxyEscalation, false, "显式 false 原样保留（kill-switch 意图显式可审计）");

  const legacyEntry = { id: "a", type: "bing", name: "A", enabled: true };
  const omitted = normalizeConfig({ ...base, entries: [structuredClone(legacyEntry)] });
  const explicitInherit = normalizeConfig({ ...base, entries: [{ ...legacyEntry, proxyPin: "inherit" }] });
  assert.deepEqual(explicitInherit.entries[0], omitted.entries[0], "显式 \"inherit\" 与省略的归一化输出同构=输出均省略该键（PX-006 验收4）");
  for (const pin of ["directOnly", "proxyOnly"]) {
    const out = normalizeConfig({ ...base, entries: [{ ...legacyEntry, proxyPin: pin }] });
    assert.equal(out.entries[0].proxyPin, pin, `显式 "${pin}" 输出原样保留（PX-006 要求）`);
  }
});

// ─── PX-001 验收4：proxyEscalation / globalProxy 非法形态两闸同拒（矩阵行类型判定不变）──

test(`${CLAUSES}：proxyEscalation 非布尔含 null（"true"/0/{}/{})两闸同拒并定位字段；缺省语义改「默认开」不改类型判定（PX-001 验收4，并入 CFG-W-002 矩阵）`, async () => {
  const gates = await gatePair("px001-switch");
  for (const bad of [null, "true", 0, {}, []]) {
    assertBothReject(
      gates,
      { entries: [], proxyEscalation: bad, globalProxy: GLOBAL_REF, useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
      `proxyEscalation=${JSON.stringify(bad)}`,
      /proxyEscalation/,
    );
  }
});

test(`${CLAUSES}：globalProxy 明文 URL/非 POSIX 名两闸同拒并定位字段；合法 POSIX 引用名两闸同受（PX-001 验收4）`, async () => {
  const gates = await gatePair("px001-ref");
  for (const bad of [
    "http://syn-user:syn-pass@syn-proxy.invalid:8080", // 明文 URL（含 :// 与 userinfo）
    "syn-proxy.invalid:8080", // 无 scheme 也非 POSIX 标识符
    "bad ref",
    "bad:ref",
    true,
    123,
  ]) {
    assertBothReject(
      gates,
      { entries: [], proxyEscalation: false, globalProxy: bad, useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
      `globalProxy=${JSON.stringify(bad)}`,
      /globalProxy/,
    );
  }
  assertBothAccept(
    gates,
    { entries: [], proxyEscalation: true, globalProxy: GLOBAL_REF, useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    "合法组合（开关开+POSIX 引用名）",
  );
});

// ─── PX-001 验收2/3 + PX-002 验收1（#120 反转重钉）：组合拒绝废止，四组合格两闸全受 ───

test(`${CLAUSES}：组合拒绝废止（#120）——「无键+无引用」「无键+有引用」「显式 false+无引用」「显式 true+无引用」四组合格两闸同受（PX-001 验收2/3、PX-002 要求3）`, async () => {
  const gates = await gatePair("px001-combo");
  const cells = [
    [{}, "a 态：无键+无引用（默认开但路径未置备，PX-002a）"],
    [{ globalProxy: GLOBAL_REF }, "无键+有引用（armed 默认态）"],
    [{ proxyEscalation: false }, "c 态：显式 false+无引用（PX-002 允许格）"],
    [{ proxyEscalation: true }, "显式 true+无引用（旧「终态拒绝」格，#120 废止=合法默认态）"],
    [{ proxyEscalation: true, globalProxy: GLOBAL_REF }, "显式 true+有引用"],
    [{ proxyEscalation: false, globalProxy: GLOBAL_REF }, "显式 false+有引用（kill-switch 保留引用）"],
  ];
  for (const [extra, label] of cells) {
    assertBothAccept(gates, { entries: [], ...extra, useOfficialDeepSeekSearch: true, timeoutMs: 25000 }, label);
  }
});

// ─── PX-006 值域两闸矩阵（#120 双态改写：directOnly+自有 proxy 受、proxyOnly+自有 proxy 拒）──

test(`${CLAUSES}：proxyPin 值域外（"bounce"/null/0/{}）与「新写停用不硬拒值域」并存——proxyOnly 属值域（读兼容），非法值两闸同拒并定位 entries[i].proxyPin（PX-006 验收4）`, async () => {
  const gates = await gatePair("px006-badpin");
  for (const bad of ["bounce", null, 0, {}, true]) {
    assertBothReject(
      gates,
      {
        entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxyPin: bad }],
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
      },
      `proxyPin=${JSON.stringify(bad)}`,
      /entries\[0\]\.proxyPin/,
    );
  }
});

test(`${CLAUSES}：directOnly + 自有 proxy（字符串形）两闸同受（#120 合法化反转：双态「关」态自有代理条目存储形态，PX-006 要求2）`, async () => {
  const gates = await gatePair("px006-directonly-ok");
  assertBothAccept(
    gates,
    {
      entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxy: OWN_PROXY, proxyPin: "directOnly" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
    "directOnly+自有 proxy（关态存储形态）",
  );
});

test(`${CLAUSES}：proxyOnly + 自有 proxy（字符串形）维持两闸同拒并定位（PX-006 要求2 保留面：自有代理优先强制、强制全局互斥）`, async () => {
  const gates = await gatePair("px006-proxyonly-reject");
  assertBothReject(
    gates,
    {
      entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxy: OWN_PROXY, proxyPin: "proxyOnly" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
    "proxyOnly+自有 proxy（矛盾格）",
    /entries\[0\]\.proxyPin/,
  );
});

test(`${CLAUSES}：pin+PAC 组合按 #142 收敛——directOnly+PAC 两闸同受（PAC 纳入改道面，「关」态合法）；proxyOnly+PAC 两闸同拒（强制全局与自有代理矛盾保留）`, async () => {
  const gates = await gatePair("px006-pac-mixed");
  assertBothAccept(
    gates,
    {
      entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxy: structuredClone(PAC_FORM), proxyPin: "directOnly" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
    "directOnly+PAC（#142 合法化：PAC 条目开关「关」态）",
  );
  assertBothReject(
    gates,
    {
      entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxy: structuredClone(PAC_FORM), proxyPin: "proxyOnly" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
    "proxyOnly+PAC",
    /entries\[0\]\.proxyPin/,
  );
});

test(`${CLAUSES}：显式 proxyPin="inherit" + 自有 proxy 必须两闸同受（不得过度收紧，CFG-W-001 双向等价）`, async () => {
  const gates = await gatePair("px006-inherit-ok");
  assertBothAccept(
    gates,
    {
      entries: [{ id: "a", type: "bing", name: "A", enabled: true, proxy: OWN_PROXY, proxyPin: "inherit" }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
    "inherit（显式默认值）+自有 proxy",
  );
});
