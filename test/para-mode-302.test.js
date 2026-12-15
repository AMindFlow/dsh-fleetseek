// Refs #302 — WP-B「并行调度＋合并层」先红测试族之一：PARA-001 模式与并行池（本文件＝反向锁定族＋常量在场）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-001（模式与并行池）/PARA-005（PARA_CANCELLED 定性）；
// 消费侧口径：parallel 脏值（非 "off"|"auto"|"always" 三值之一的盘上形态）视同 off，绝不断链
// （#197 消费侧脏值口径同族；不依赖 WP-C 读写校验——「消费侧防御」独立成立）。
//
// ─── 基线字面来源与锁定方向（#233 A1 家族同款钉法）─────────────────────────────────────────
// 本文件「反向锁定族」的期望值＝v-current（parallel 未实现形态，feat/parallel-search-302 装架基线
// 10a47fa 探针实测）串行行为的**显式字面固化**：三条目链出站 [e1,e2,e3]、逐条目预算 [3000,4450,8700]
// （timeoutMs 9000，FB-003 全缺省 floor(remaining/r)：floor(9000/3)=3000 → floor(8900/2)=4450 → 8700）、
// content 接管提示全串、全败终态 attempts 全串、全停用 CHAIN_NOT_CONFIGURED、全缺 key CHAIN_KEYS_MISSING。
// 六形态（省略/"off"/脏值 "yes"/1/null/"auto"）在 v-current 下与省略态**逐字节一致**（探针实测 JSON 全等）。
// → 这些格**当前即绿**（如实登记非先红——反向锁定基线钉）；parallel 实现绿后仍须逐字节保持＝真锁定。
// → 本文件唯一先红面＝③ PARA_CANCELLED 常量在场（红源：src/constants.js 未导出该常量）。
// ⚠ auto 格按 v-current 现值域外＝脏值视同 off 钉死；PARA-002 auto 启发式接线后该格期望**由整合轮更新**
//   （用例名已注）。
//
// 矩阵归属注（本文件不含、非缺位）：池构成/上限截断并发格＝para-mode 族 C2 段（deferred 并发门方案已探明：
// backend seam 包 deferred promise，enter/settle 事件流证「两请求任一响应前都在场」，现行串行只 enter:e1
// 即挂起→自然红不挂死）；auto 规则格＝para-route-302；预算/取消细化＝para-budget-302；
// PARA-001 验收④读写双向校验＝para-config-gate-302（WP-C）。
import test from "node:test";
import assert from "node:assert/strict";
import * as constantsMod from "../src/constants.js";
import { createSearchChain } from "../src/search.js";
import { CHAIN_CODES, ENTRY_CODES, makeEntry, makeSources } from "./helpers/contract.js";
import { createChainHarness } from "./helpers/chain-harness.js";
import { refOf, refsFor } from "./helpers/search-oracle.js";
import { stepSuccess, stepEmpty, stepFail } from "./helpers/fake-backend.js";

// ─── 三条目基线装置（v-current 探针实测固化，#302）─────────────────────────────────────────

function baseEntries() {
  return [
    makeEntry({ id: "e1", type: "tavily", name: "条目一", credentialRef: refOf("e1") }),
    makeEntry({ id: "e2", type: "openai", name: "条目二", credentialRef: refOf("e2") }),
    makeEntry({ id: "e3", type: "bing", name: "条目三" }), // bing 免 key 类型（KEY_ENV_BY_TYPE 无）
  ];
}

/** 成功链脚本：e1 网络失败 100ms → e2 明确空 200ms → e3 成功 2 源（FB-002 接管提示形）。 */
const STEPS_SUCCESS = {
  e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 100 })],
  e2: [stepEmpty({ consumeMs: 200 })],
  e3: [stepSuccess({ sources: makeSources(2, "https://locked-host.invalid/doc") })],
};

/** 全败链脚本：e1 网络失败 → e2 空 → e3 响应异常（FB-004 UPSTREAM_FAILURES 形）。 */
const STEPS_ALLFAIL = {
  e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 100 })],
  e2: [stepEmpty({ consumeMs: 200 })],
  e3: [stepFail({ code: ENTRY_CODES.BAD_RESPONSE, consumeMs: 300 })],
};

/** v-current 基线字面（探针实测；六形态逐字节一致）。 */
const BASE_OUTBOUND = ["e1", "e2", "e3"];
const BASE_BUDGETS = [
  { entryId: "e1", budgetMs: 3000 },
  { entryId: "e2", budgetMs: 4450 },
  { entryId: "e3", budgetMs: 8700 },
];
const BASE_SUCCESS_RESULT = {
  sources: [
    { url: "https://locked-host.invalid/doc?n=1", title: "合成来源 1", snippet: "合成片段 1" },
    { url: "https://locked-host.invalid/doc?n=2", title: "合成来源 2", snippet: "合成片段 2" },
  ],
  truncated: false,
  content: "已由「条目三」返回结果（此前「条目一」网络失败）",
};
const BASE_ALLFAIL_ATTEMPTS = [
  {
    entryId: "e1",
    entryType: "tavily",
    entryName: "条目一",
    code: "ENTRY_NETWORK",
    reason: "直连网络失败：请检查条目「条目一」所在网络的可达性",
  },
  {
    entryId: "e3",
    entryType: "bing",
    entryName: "条目三",
    code: "ENTRY_BAD_RESPONSE",
    reason: "上游响应异常：响应无法按该条目的适配规格解析",
  },
];
const BASE_NOKEY_ATTEMPTS = [
  {
    entryId: "n1",
    entryType: "tavily",
    entryName: "缺一",
    code: "SKIPPED_NO_KEY",
    reason: "缺少凭据：TAVILY_API_KEY 未配置（条目引用、环境变量与 DSH 托管记录均未提供）",
  },
  {
    entryId: "n2",
    entryType: "openai",
    entryName: "缺二",
    code: "SKIPPED_NO_KEY",
    reason: "缺少凭据：OPENAI_API_KEY 未配置（条目引用、环境变量与 DSH 托管记录均未提供）",
  },
];

function noKeyEntries() {
  return [
    makeEntry({ id: "n1", type: "tavily", name: "缺一", credentialRef: refOf("n-missing-302-a") }),
    makeEntry({ id: "n2", type: "openai", name: "缺二", credentialRef: refOf("n-missing-302-b") }),
  ];
}
function disabledEntries() {
  return [makeEntry({ id: "d1", type: "tavily", name: "停用一", credentialRef: refOf("d1"), enabled: false })];
}

/** 跑一链：返回 { openOrder, budgets, settled }（settled 同 harness runUntilSettled 形）。 */
async function runChain({ steps, extraConfig, entries, ids }) {
  const h = createChainHarness(createSearchChain, {
    entries,
    timeoutMs: 9000,
    steps,
    credentialRefs: refsFor(...ids),
    ...(extraConfig !== undefined ? { extraConfig } : {}),
  });
  const settled = await h.runUntilSettled(h.search());
  return {
    openOrder: [...h.transport.openedEntryIds],
    budgets: h.executions().map((c) => ({ entryId: c.entryId, budgetMs: c.budgetMs })),
    settled,
  };
}

const MODE_FORMS = [
  { label: "省略（缺省不实体化）", cfg: undefined },
  { label: '显式 "off"', cfg: "off" },
  { label: '脏值 "yes"', cfg: "yes" },
  { label: "脏值 1", cfg: 1 },
  { label: "脏值 null", cfg: null },
  { label: '"auto"（v-current 值域外=脏值视同 off）', cfg: "auto", autoNote: true },
];

for (const form of MODE_FORMS) {
  const extra = form.cfg === undefined ? undefined : { parallel: form.cfg };
  test(
    `#302 PARA-001 ①反向锁定·parallel=${form.label}·四链形与 v-current 串行基线逐字节等值` +
      (form.autoNote ? "（auto 接线后由整合轮更新）" : "（基线来自 v-current）"),
    async () => {
      const base = { extraConfig: extra, entries: baseEntries(), ids: ["e1", "e2"] };

      // A. 成功链：出站序、逐条目预算序列、返回形（含 content 全串与键集合）。
      const ok = await runChain({ ...base, steps: STEPS_SUCCESS });
      assert.deepEqual(ok.openOrder, BASE_OUTBOUND, "出站顺序必须与 v-current 串行基线等值");
      assert.deepEqual(ok.budgets, BASE_BUDGETS, "逐条目预算序列必须与 v-current FB-003 分配等值");
      assert.equal(ok.settled.ok, true, "成功链须 resolve");
      assert.deepEqual(ok.settled.value, BASE_SUCCESS_RESULT, "返回形逐字节等值（FB-002 接管提示全串）");
      assert.deepEqual(Object.keys(ok.settled.value).sort(), ["content", "sources", "truncated"], "返回形零新增顶层键");

      // B. 全败链：WebError 终态码与 attempts 全串（含 e2 明确空不产 attempts 行的现行形）。
      const bad = await runChain({ ...base, steps: STEPS_ALLFAIL });
      assert.equal(bad.settled.ok, false, "全败链须 reject");
      assert.equal(bad.settled.error?.name, "WebError");
      assert.equal(bad.settled.error?.code, CHAIN_CODES.UPSTREAM_FAILURES);
      assert.deepEqual(bad.settled.error?.details?.attempts, BASE_ALLFAIL_ATTEMPTS, "attempts 全串等值");

      // C. 全停用空列表：FB-004 CHAIN_NOT_CONFIGURED 既有终态（并行注=终态判定逻辑零改动）。
      const off = await runChain({
        extraConfig: extra,
        steps: {},
        entries: disabledEntries(),
        ids: ["d1"],
      });
      assert.equal(off.settled.ok, false);
      assert.equal(off.settled.error?.code, CHAIN_CODES.NOT_CONFIGURED, "全停用走 CHAIN_NOT_CONFIGURED 既有码");
      assert.deepEqual(off.settled.error?.details?.attempts, [], "停用条目零记录（FB-001）");
      assert.deepEqual(off.openOrder, [], "全停用零出站");

      // D. 全缺 key：FB-004 CHAIN_KEYS_MISSING＋SKIPPED_NO_KEY attempts 全串、零出站。
      const noKey = await runChain({ extraConfig: extra, steps: {}, entries: noKeyEntries(), ids: [] });
      assert.equal(noKey.settled.ok, false);
      assert.equal(noKey.settled.error?.code, CHAIN_CODES.ALL_KEYS_MISSING, "全缺 key 走 CHAIN_KEYS_MISSING 既有码");
      assert.deepEqual(noKey.settled.error?.details?.attempts, BASE_NOKEY_ATTEMPTS, "SKIPPED_NO_KEY 全形态零改动");
      assert.deepEqual(noKey.openOrder, [], "缺 key 条目零出站（FB-001）");
    },
  );
}

// ─── ③ PARA_CANCELLED 常量在场与值面（src/constants.js；FB-004/FB-005 并行注＝非失败诊断标记）────

test("#302 PARA-005 常量在场·PARA_CANCELLED === \"PARA_CANCELLED\"（SKIPPED_* 同族形态）", () => {
  assert.ok("PARA_CANCELLED" in constantsMod, "src/constants.js 须导出 PARA_CANCELLED（共享契约先行，WP-B/C/D 共用）");
  assert.equal(constantsMod.PARA_CANCELLED, "PARA_CANCELLED", "值面字面冻结（PARA-005/PARA-007）");
});

test("#302 PARA-005 常量值面·PARA_CANCELLED 不入 ENTRY_CODES 亦不入 CHAIN_CODES（非失败分类）", () => {
  const value = constantsMod.PARA_CANCELLED;
  assert.equal(typeof value, "string", "须为字符串常量（现红源：常量未导出）");
  assert.ok(!Object.values(ENTRY_CODES).includes(value), "FB-005 八类封闭集不动——不入条目级失败分类码集");
  assert.ok(!Object.values(CHAIN_CODES).includes(value), "非链级终态码——不入 CHAIN_CODES");
});
