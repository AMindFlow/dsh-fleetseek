// PX-009 存量迁移（#120 二轮重钉）：存量升级=自动进入「默认开」行为（矩阵第 1 行，反转钉）；
// round-trip 收紧为空 diff（默认值不落盘不实体化，二轮验收2 收紧）；降级面读回保留（验收3 不变）。
// 七态矩阵（PX-009 验收1 行为对照）分布钉：第1行=本文件；第2行(PX-002a)=misconfig/visibility；
// 第3行(false kill)=misconfig c态/F组 false 格；第4-6行(显式 true 合法默认态)=trigger 等价钉；
// 第7行(directOnly≡显式 false 逐位)=px-oracle-pin「关态基线」等价钉；第8行(proxyOnly 读兼容)=px-oracle-pin 读兼容组。
// 前提实证结论见 oracle 文档「PX-009 前提」节（成立）。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig, writeConfig } from "../src/config.js";
import { stepSuccess, stepFail } from "./helpers/fake-backend.js";
import { ENTRY_CODES } from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor } from "./helpers/search-oracle.js";
import { createHostShapeFakeHost } from "./helpers/fake-host.js";

const CLAUSES = "PX-009";
const GLOBAL_REF = "search_chain_global_proxy";
const GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";

/** v0.2.0 真实形态存量快照（三网络态 + 超时 + 官方开关，无三新键）。 */
function legacyRaw() {
  return {
    entries: [
      { id: "d1", type: "tavily", name: "直连", enabled: true, credentialRef: "TAV" },
      { id: "p1", type: "exa", name: "固定代理", enabled: true, credentialRef: "EXA", proxy: "http://own-proxy.invalid:3128" },
      { id: "pac1", type: "bing", name: "PAC", enabled: true, proxy: { pac: "http://syn-pac.invalid:8765/acceleration.pac?v=3" } },
    ],
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    foreign_plugin_key: { keep: "me" },
  };
}

test(`${CLAUSES} 验收1（#120 重钉）：存量 fixture 读闸归一化 ≡「默认开、全局代理未配置、全部条目继承」——默认值不实体化（输出省略键）`, () => {
  const out = normalizeConfig(legacyRaw());
  assert.ok(!("proxyEscalation" in out), "存量归一化输出必须省略 proxyEscalation 键（省略=默认开，消费面读作开；#120 反转原「=false」断言）");
  assert.ok(!("globalProxy" in out), "globalProxy 省略");
  for (const e of out.entries) {
    assert.ok(!("proxyPin" in e), `条目 ${e.id} 继承态必须省略 proxyPin 键（不实体化默认值，#120 反转原「=inherit」断言）`);
  }
  // 既有字段零感知
  assert.deepEqual(
    out.entries.map((e) => ({ id: e.id, proxy: e.proxy })),
    [
      { id: "d1", proxy: undefined },
      { id: "p1", proxy: "http://own-proxy.invalid:3128" },
      { id: "pac1", proxy: { pac: "http://syn-pac.invalid:8765/acceleration.pac?v=3" } },
    ],
    "既有键值零变化",
  );
});

test(`${CLAUSES} 矩阵第1行（反转钉）：存量升级用户（无键）+已配全局代理引用 → 直连建连失败自动重试恰一次——存量默认态=armed（PX-009 七态矩阵第 1 行）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("d1", "tavily", "直连"), keyedEntry("d2", "bing", "兜底")],
    credentialRefs: { ...refsFor("d1", "d2"), [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { globalProxy: GLOBAL_REF }, // 存量形状：无 proxyEscalation 键
    useOfficialDeepSeekSearch: false,
    steps: {
      d1: [
        stepFail({ code: ENTRY_CODES.NETWORK, message: "合成直连失败" }),
        stepFail({ code: ENTRY_CODES.NETWORK, message: "重试仍失败" }),
      ],
      d2: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/x", title: "t", snippet: "s" }] })],
    },
  });
  await h.runToValue(h.search());
  const viaGlobal = h.transport.handles.filter((x) => x.opts?.viaGlobal === true || String(x.opts?.proxyUrl ?? "").includes("syn-proxy.invalid:8080"));
  assert.equal(viaGlobal.filter((x) => x.entry.id === "d1").length, 1, "存量形状（无键）必须默认开：改道恰一次（第 1 行行为=armed）");
  assert.ok(!/升级/.test(String(JSON.stringify(h.logCapture.lines))), "存量行为面零「升级」字样（#117）");
});

test(`${CLAUSES} PX-002a 行为面（矩阵第 2 行）：存量形状且引用未配置 → 零重试出站、content 零新文案（升级用户无感知的另一半）`, async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    entries: [keyedEntry("d1", "tavily", "直连"), keyedEntry("d2", "bing", "兜底")],
    credentialRefs: refsFor("d1", "d2"),
    extraConfig: {},
    useOfficialDeepSeekSearch: false,
    steps: { d1: [stepFail({ code: ENTRY_CODES.NETWORK })], d2: [stepSuccess({ sources: [{ url: "https://synthetic-host.invalid/x", title: "t", snippet: "s" }] })] },
  });
  const res = await h.runToValue(h.search());
  assert.equal(h.executionCount("d1"), 1, "PX-002a：条目失败仅一次，无重试");
  const viaGlobal = h.transport.handles.filter((x) => x.opts?.viaGlobal === true);
  assert.equal(viaGlobal.length, 0, "PX-002a 零重试出站");
  assert.ok(!/升级|重试|全局代理/.test(String(res.content ?? "")), "无重试状态行（a 态零打扰，#120 文案重钉）");
});

test(`${CLAUSES} 验收2（#120 收紧）：存量快照「读出→保存」round-trip 为空 diff——默认值不落盘，零新增键`, async () => {
  const host = createHostShapeFakeHost({
    inject: ["configEditor"],
    config: { ...legacyRaw() },
  });
  const before = structuredClone(host.settingsPort.current());
  const snapshot = normalizeConfig(structuredClone(before));
  await writeConfig(host.settingsPort, snapshot);
  const after = host.settingsPort.current();
  // 既有键（含他插件键）值变化 = 违规
  for (const k of Object.keys(before)) {
    if (k === "entries") continue;
    assert.deepEqual(after[k], before[k], `round-trip 不得改动既有顶层键 ${k}（PX-009 验收2）`);
  }
  const beforeIds = before.entries.map((e) => e.id).join(",");
  assert.equal(after.entries.map((e) => e.id).join(","), beforeIds, "条目顺序不变");
  for (const b of before.entries) {
    const a = after.entries.find((e) => e.id === b.id);
    for (const [k, v] of Object.entries(b)) {
      assert.deepEqual(a[k], v, `entries[${b.id}].${k} 值零变化`);
    }
  }
  // #120 二轮收紧：新增键允许集 = 空集（默认值不落盘不实体化，与 #87 fetch 三键同模式）。
  for (const k of Object.keys(after)) {
    assert.ok(k in before, `round-trip 空 diff：不得新增任何顶层键，发现「${k}」（PX-009 验收2 #120 收紧）`);
  }
  for (const b of before.entries) {
    const a = after.entries.find((e) => e.id === b.id);
    for (const k of Object.keys(a)) {
      assert.ok(k in b, `round-trip 空 diff：entries[${b.id}] 不得新增键「${k}」（proxyPin/默认值不实体化）`);
    }
  }
});

test(`${CLAUSES} 验收3（降级面，保留）：v0.3.0 保存的三新键 override 经降级面读回无 CONFIG_INVALID；他插件键保留；显式键值保留`, async () => {
  const upgradedOverride = {
    entries: [{ id: "d1", type: "tavily", name: "直连", enabled: true, proxyPin: "proxyOnly" }],
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    proxyEscalation: true,
    globalProxy: "search_chain_global_proxy",
    foreign_plugin_key: { keep: "me" },
  };
  let out;
  assert.doesNotThrow(() => {
    out = normalizeConfig(structuredClone(upgradedOverride));
  }, "含三新键的 override 必须可读（无 CONFIG_INVALID）");
  const host = createHostShapeFakeHost({ inject: ["configEditor"], config: structuredClone(upgradedOverride) });
  await writeConfig(host.settingsPort, out);
  const after = host.settingsPort.current();
  assert.deepEqual(after.foreign_plugin_key, { keep: "me" }, "他插件顶层键原样保留（PX-009 验收3）");
  assert.equal(after.proxyEscalation, true, "显式布尔键经 writeConfig 原样保留（OWN_CONFIG_KEYS 不动，设计决定 PX-009）");
  assert.equal(after.globalProxy, "search_chain_global_proxy", "globalProxy 入自有键集整体替换面");
  assert.equal(after.entries.find((e) => e.id === "d1").proxyPin, "proxyOnly", "proxyOnly 显式值保留（读兼容）");
});
