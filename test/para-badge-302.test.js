// 来源 #302 — 调用记录聚合行渠道列「并行徽标」先红锁定测试（#176 先红纪律：本文件写到红，实现后转绿）。
// 契约来源：docs/specs/draft/search-history.md 「#302 修订注」之「SRH-005 聚合行渠道列并行徽标」追加注
//           ＋ docs/specs/draft/parallel-search.md PARA-007（`par` 形制与在场判据——判据逐字引用，不另造）。
// 缺陷面（维护者真机实测）：并行记录的聚合行渠道列现显示拖动序中可见的单渠道名（快停场景即首位渠道名），
// 并行时误导。要求：`par` 在场记录渠道列改显徽标——auto→「智能并行」、always→「并行」；无 `par` 照旧渠道名。
// 装配/渲染台复用调用记录行既有家族（helpers/settings-panel-v02 fake host/hook-React ＋ CALLLOG_286 夹具族，
// 同 test/calllog-rowshape-295.test.js / test/calllog-identity-286.test.js 手法）。红线：零真实网络，测试值全合成。
// en 徽标串本轮不冻结（spec 注：随 FB-002/para 族既有语言 seam 遗留登记，见下方显式 SKIP 格）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  fixtureEntries,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  openSearchLogList,
  byRole,
  allNodes,
  textOf,
} from "./helpers/settings-panel-v02.js";
import { CALLLOG_286_SEARCH } from "./fixtures/calllog-286.js";
import { PARA_CANCELLED } from "../src/constants.js";

let tagSeq = 0;

function makeLocaleEnv(initialActive) {
  let active = initialActive;
  return {
    locale: {
      getSnapshot: () => Object.freeze({ active }),
      subscribe() { return () => {}; },
    },
  };
}

// ── par 夹具（形制逐字=PARA-007/SRH-001 #302 修订注：{mode, pool(拖动序), tail?, budgetMs, earlyStop, fusion}）──
// 快停形态（earlyStop=true，e2 被取消）复刻维护者实测场景：hops 拖动序中唯一可见单渠道跳=首位 e1，
// 现行 searchLogFinalProviderOf 因此显示首位渠道名——即本注要根除的误导面。
const PAR_BASE = 1_700_000_900_000;
function parRecord(offset, q, mode) {
  return {
    ts: PAR_BASE + offset,
    q,
    end: "OK",
    ms: 42,
    hops: [
      { entryId: "para-e1", name: "渠道一", type: "tavily", code: "OK", out: 1, ms: 40, path: "直连" },
      { entryId: "para-e2", name: "渠道二", type: "brave", code: PARA_CANCELLED, reason: "快停取消", out: 1, ms: 12, path: "直连" },
    ],
    par: { mode, pool: ["para-e1", "para-e2"], budgetMs: 9000, earlyStop: true, fusion: "rrf" },
  };
}
const PAR_AUTO = parRecord(2, "par-auto-route.invalid", "auto");
const PAR_ALWAYS = parRecord(1, "par-always-route.invalid", "always");

// 混合列表：两条 par 记录＋两条 286 既有无 par 夹具记录（同列混排——反向锁定与列对齐共台实证）。
const BADGE_LOG = [PAR_AUTO, PAR_ALWAYS, ...CALLLOG_286_SEARCH];

/** 打开调用记录视图，返回稳态树（复用 rowshape-295 withCallLog 手法）。 */
async function withBadgeLog(tag, searchLog, fn) {
  const state = makeSettingsState({
    user: {
      entries: fixtureEntries(),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      searchLogEnabled: true,
      searchLog,
      fetchLog: [],
    },
  });
  return withEnv(state, async (env) => {
    const view = await loadSection(`parabadge302-${tag}-${++tagSeq}`);
    view.h.ctx.locale = makeLocaleEnv("zh-CN").locale;
    const tree = await openSearchLogList(view, await settle(view));
    return fn({ view, tree, ...env });
  });
}

/** 行直接子五列定位（#295 A6 行族锚点）：时刻→标题槽→渠道列→终态→详情钮。 */
function rowCells(row) {
  const cells = row.children.filter(Boolean);
  assert.equal(cells.length, 5, "聚合行必须保持 #295 A6 五列结构（徽标态零增删列）");
  assert.equal(cells[2].props.style?.width, "110px", "渠道列容器 width=110px 定宽对齐契约不动（#286 不挤移既有列）");
  return cells;
}

/** 搜索行按查询文本寻址（渠道列单元格＝第三列，行级定位零 data-role 假设）。 */
function searchRowByQuery(tree, q) {
  const rows = byRole(tree, ROLE.searchLogRow).filter(
    (r) => r.props["data-log-kind"] === "search" && textOf(r).includes(q),
  );
  assert.equal(rows.length, 1, `夹具查询「${q}」须命中恰 1 条搜索聚合行`);
  return rows[0];
}

/** 渠道列内徽标节点候选（徽标在列内或列元素本身两种形制均承接）。 */
function badgeNodesIn(cell) {
  return allNodes(cell).filter(
    (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-type-badge"),
  );
}

// ─── ① auto → 「智能并行」（先红：现显示拖动序首位渠道名）─────────────────────────────
test("#302 徽标格①·zh par.mode=auto——渠道列恰「智能并行」＋行面零单渠道名（先红 #302）", async () => {
  await withBadgeLog("auto", BADGE_LOG, ({ tree }) => {
    const row = searchRowByQuery(tree, PAR_AUTO.q);
    const cells = rowCells(row);
    assert.equal(textOf(cells[2]).trim(), "智能并行", "auto 记录渠道列渲染文本恰冻结字面「智能并行」（等值钉，includes 不算钉）");
    for (const name of ["渠道一", "渠道二"]) {
      assert.equal(textOf(row).includes(name), false, `行面零单渠道名「${name}」——渠道明细以详情为准（spec SRH-005 徽标注）`);
    }
    // 标题槽类型标签零改动（「搜索」kind-badge 家族面不动——同 calllog-identity-286 行族纪律）。
    const kindBadges = byRole(row, "searchlog-kind-badge");
    assert.equal(kindBadges.length, 1, "徽标态不得增删标题槽类型标签");
    assert.equal(textOf(kindBadges[0]).trim(), "搜索");
  });
});

// ─── ② always → 「并行」（先红）──────────────────────────────────────────────────────
test("#302 徽标格②·zh par.mode=always——渠道列恰「并行」（先红 #302）", async () => {
  await withBadgeLog("always", BADGE_LOG, ({ tree }) => {
    const row = searchRowByQuery(tree, PAR_ALWAYS.q);
    const cells = rowCells(row);
    assert.equal(textOf(cells[2]).trim(), "并行", "always 记录渠道列渲染文本恰冻结字面「并行」（等值钉）");
    for (const name of ["渠道一", "渠道二"]) {
      assert.equal(textOf(row).includes(name), false, `行面零单渠道名「${name}」（同上）`);
    }
  });
});

// ─── ③ 无 par 反向锁定（v-current 即绿——反向锁定钉，如实登记非先红，para-record-302 同族先例）──
test("#302 徽标格③·无 par 记录渠道列照旧＋行面零「并行」字面零徽标节点——auto 判串行直通/关闭态/历史旧记录同面（反向锁定钉 #302）", async () => {
  const noParLog = [
    ...CALLLOG_286_SEARCH, // OK 跳名态＋无 OK 跳「—」占位态（286 夹具两态齐）
    { ...PAR_AUTO, par: undefined, q: "legacy-nopar.invalid", ts: PAR_BASE + 3 }, // 剥 par 键=历史旧记录同形（auto 判串行直通记录=PARA-007 零 par 面）
  ];
  delete noParLog[2].par;
  await withBadgeLog("no-par", noParLog, ({ tree }) => {
    const probes = [
      { q: CALLLOG_286_SEARCH[0].q, cellText: "Tavily 主", label: "末 OK 跳条目名照旧" },
      { q: CALLLOG_286_SEARCH[1].q, cellText: "—", label: "无 OK 跳「—」占位照旧" },
      { q: "legacy-nopar.invalid", cellText: "渠道一", label: "零 par 键旧记录照旧（末 OK 跳名——无 par 即非徽标域，判据唯一）" },
    ];
    for (const p of probes) {
      const row = searchRowByQuery(tree, p.q);
      const cells = rowCells(row);
      assert.equal(textOf(cells[2]).trim(), p.cellText, p.label);
      const rowText = textOf(row);
      for (const frozen of ["智能并行", "并行"]) {
        assert.equal(rowText.includes(frozen), false, `无 par 行面零产生冻结字面「${frozen}」（反向字面钉）`);
      }
      assert.equal(badgeNodesIn(cells[2]).length, 0, "无 par 行渠道列零徽标节点（反向节点钉）");
    }
  });
});

// ─── ④ 徽标 class 与既有「搜索/网页获取」badge 家族同款（先红：现无徽标节点）────────────
test("#302 徽标格④·徽标 className 与同行「搜索」kind-badge 类声明同款——badge 家族复用零新选择器（先红 #302）", async () => {
  await withBadgeLog("family", BADGE_LOG, ({ tree }) => {
    for (const rec of [PAR_AUTO, PAR_ALWAYS]) {
      const row = searchRowByQuery(tree, rec.q);
      const cells = rowCells(row);
      const badges = badgeNodesIn(cells[2]);
      assert.equal(badges.length, 1, `${rec.par.mode} 记录渠道列须恰 1 枚徽标节点（badge 家族形制）`);
      const kindBadge = byRole(row, "searchlog-kind-badge")[0];
      assert.ok(kindBadge, "同行标题槽「搜索」kind-badge 在场（家族比对基准）");
      const fam = String(kindBadge.props.className).split(/\s+/).filter(Boolean).sort().join(" ");
      const cls = String(badges[0].props.className).split(/\s+/).filter(Boolean).sort().join(" ");
      assert.equal(cls, fam, `${rec.par.mode} 徽标 className 声明面与「搜索/网页获取」kind-badge 同款（.sc-type-badge 家族复用，零新选择器——spec SRH-005 徽标注）`);
    }
  });
});

// ─── ⑤ en 徽标串格：显式 SKIP（seam 遗留登记，v0.5.0 §4 第 2 条 PARA-005 en 矩阵同款先例）──
test("#302 徽标格⑤·en locale 徽标串矩阵 — SKIP", (t) => {
  t.skip("en 徽标串本轮不冻结（search-history.md SRH-005 徽标注「en 面」段：随 FB-002/para 族既有语言 seam 遗留登记）；en 语言面统一落地时两串 en 候选并入同一矩阵补格（#176）。");
});
