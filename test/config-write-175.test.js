// #175 条目1（Refs #175）：writeConfig 对 proxyEscalation/globalProxy「省略≠删除」对称性钉。
// 根因（Issue #175 正文）：两键在 OWN_CONFIG_KEYS 中 = 「输入省略即从 override 层删除盘上既有值」，
//   与自家 fetch 三键「省略≠删除」（sol-87b 批2① lead 裁决，ft-regression-sol87.test.js 批2① 钉格）
//   待遇不对称，并与 #142 裁决③（存量显式 false 仍生效）相悖——任何经 writeConfig 的保存只要
//   输入省略该键，就把盘上显式 false / 全局代理引用抹掉。当前生产零调用方 = 潜伏缺陷。
// 修法（Issue 正文给定二选一，取「摘出 OWN_CONFIG_KEYS」）：两键改走 fetch 三键同款懒持久面——
//   输入省略 = 沿用既有盘值；显式携带 = 规范化值覆写；盘上无键且输入省略 = 零新键。
//   摘出而非补「沿用盘值」分支的理由：fetch 三键的沿用机制恰是「不进 OWN_CONFIG_KEYS，merged 盘值
//   天然留存、normalized 条件化覆写」；摘出后两族同机制同事实源，不再存在第二套合并语义。
// 守 #142 裁决③：存量显式 false 经「省略保存」原样存活（格①）；显式携带覆写不受损（格②③）。
// 红线：全部本地桩（createFakeHost），零真实出站；测试值均为合成引用名。
import test from "node:test";
import assert from "node:assert/strict";
import { writeConfig, OWN_CONFIG_KEYS } from "../src/config.js";
import { createFakeHost } from "./helpers/fake-host.js";

const REF_A = "search_chain_global_proxy";
const REF_B = "another_global_proxy_ref";

/** 三自有键基线（normalizeConfig 恒实体化面）。 */
const DOC = (over = {}) => ({
  entries: [{ id: "d1", type: "tavily", name: "直连", enabled: true, credentialRef: "TAV" }],
  useOfficialDeepSeekSearch: true,
  timeoutMs: 25000,
  ...over,
});

test("#175-1 省略≠删除：盘上 proxyEscalation=false + globalProxy 引用 → 输入省略两键，盘值原样沿用（#142 裁决③）", async () => {
  const host = createFakeHost({
    inject: ["configEditor"],
    config: DOC({ proxyEscalation: false, globalProxy: REF_A }),
  });
  const snap = await writeConfig(host.settingsPort, {
    entries: [{ id: "d1", type: "tavily", name: "直连改", enabled: true, credentialRef: "TAV" }],
    useOfficialDeepSeekSearch: true,
    timeoutMs: 1234,
  });
  const after = host.settingsPort.current();
  assert.equal(after.proxyEscalation, false, "proxyEscalation 存量显式 false 必须沿用（输入未携带 ≠ 删除；#142 裁决③）");
  assert.equal(after.globalProxy, REF_A, "globalProxy 引用必须沿用（输入未携带 ≠ 删除）");
  assert.equal(after.entries[0].name, "直连改", "对照面：恒实体化自有键覆写仍生效");
  assert.equal(after.timeoutMs, 1234, "对照面：timeoutMs 覆写仍生效");
  assert.equal(snap.proxyEscalation, false, "读回快照同步呈 false（生效语义可见，非仅盘上留存）");
  assert.equal(snap.globalProxy, REF_A, "读回快照呈引用形态");
});

test("#175-1 反向钉：显式携带必须覆写盘值（省略与显式携带不得同义，防矫枉过正）", async () => {
  const host = createFakeHost({
    inject: ["configEditor"],
    config: DOC({ proxyEscalation: true, globalProxy: REF_A }),
  });
  await writeConfig(host.settingsPort, DOC({ proxyEscalation: false, globalProxy: REF_B }));
  const after = host.settingsPort.current();
  assert.equal(after.proxyEscalation, false, "显式 false 必须覆写盘上 true");
  assert.equal(after.globalProxy, REF_B, "显式新引用必须覆写盘上旧引用");

  const host2 = createFakeHost({
    inject: ["configEditor"],
    config: DOC({ proxyEscalation: false, globalProxy: REF_A }),
  });
  await writeConfig(host2.settingsPort, DOC({ proxyEscalation: true }));
  const after2 = host2.settingsPort.current();
  assert.equal(after2.proxyEscalation, true, "显式 true 必须覆写盘上 false（kill-switch 意图可审计）");
  assert.equal(after2.globalProxy, REF_A, "本轮未携带 globalProxy → 盘值沿用（同机制对称）");
});

test("#175-1 零新键对称面：盘上无两键 + 输入省略 → 不产生新键（对齐 FT-007#3 未触碰零新键）", async () => {
  const host = createFakeHost({ inject: ["configEditor"], config: DOC() });
  await writeConfig(host.settingsPort, DOC({ timeoutMs: 4321 }));
  const after = host.settingsPort.current();
  assert.ok(!("proxyEscalation" in after), "未触碰不得实体化 proxyEscalation 键（默认值不落盘，PX-009 收紧同族）");
  assert.ok(!("globalProxy" in after), "未触碰不得实体化 globalProxy 键");
});

test("#175-1 剥离面不回填：盘上 globalProxy 为旧版明文 + 输入省略 → 仍被 secret 闭集剥离（沿用≠豁免明文）", async () => {
  const host = createFakeHost({
    inject: ["configEditor"],
    config: DOC({ globalProxy: "http://u:p@legacy-host.invalid:1234" }),
  });
  await writeConfig(host.settingsPort, DOC({ timeoutMs: 4321 }));
  const after = host.settingsPort.current();
  assert.equal(after.globalProxy, undefined, "明文形态不在「沿用」保护范围：最终待写结构仍过 stripSecretClosure（CFG-003）");
});

test("#175-1 面钉固：OWN_CONFIG_KEYS 摘出 proxyEscalation/globalProxy（恒实体化键留、条件实体化键摘）", () => {
  assert.ok(!OWN_CONFIG_KEYS.includes("proxyEscalation"), "#175 条目1：proxyEscalation 条件实体化，必须摘出整体替换面");
  assert.ok(!OWN_CONFIG_KEYS.includes("globalProxy"), "#175 条目1：globalProxy 条件实体化，必须摘出整体替换面");
  for (const k of ["entries", "useOfficialDeepSeekSearch", "timeoutMs"]) {
    assert.ok(OWN_CONFIG_KEYS.includes(k), `恒实体化自有键「${k}」保留在整体替换面（删除-覆写等价的不变式）`);
  }
});
