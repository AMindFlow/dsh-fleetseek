// 来源 #295 — 调用记录 fetch 行单行五列制（行高对齐搜索行）先红后绿钉固测试。
// 契约源：GitHub Issue #295（用户直令 2026-12-13）、docs/specs/draft/call-log-identity-oracle.md O-CLI-016（#295 修订注）。
// 可观察面为真实组件的 fake hook-React 产物；真实 Electron Desktop 行高/像素几何与 hover tooltip 呈现归独立实例人工目检（见显式 SKIP 格）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  fixtureEntries,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  openSearchLogList,
  one,
  byRole,
  allNodes,
  textOf,
} from "./helpers/settings-panel-v02.js";
import { CALLLOG_286_SEARCH, CALLLOG_286_FETCH } from "./fixtures/calllog-286.js";
import { FETCH_CODES } from "../src/constants.js";

let tagSeq = 0;

function makeLocaleEnv(initialActive) {
  let active = initialActive;
  const locale = {
    getSnapshot: () => Object.freeze({ active }),
    subscribe() { return () => {}; },
  };
  return { locale };
}

function childTextOnly(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(childTextOnly).join("");
  if (typeof node === "object") return childTextOnly(node.children);
  return "";
}

async function withCallLog(tag, options, fn) {
  const { searchLog = CALLLOG_286_SEARCH, fetchLog = CALLLOG_286_FETCH, localeCode = "zh-CN" } = options ?? {};
  const state = makeSettingsState({
    user: {
      entries: fixtureEntries(),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      searchLogEnabled: true,
      searchLog,
      fetchLog,
    },
  });
  return withEnv(state, async (env) => {
    const view = await loadSection(`calllog295-${tag}-${++tagSeq}`);
    view.h.ctx.locale = makeLocaleEnv(localeCode).locale;
    const tree = await settle(view);
    return fn({ state, view, tree, ...env });
  });
}

// 来源 #295 — A1 / A4 / A6：fetch 行直接子恰 5 列，顺序与同树搜索行同构，标题槽与三定宽列零漂移
test("#295 A1/A4/A6 fetch 行单行五列结构与同树搜索行同构，标题槽同源且搜索行定宽零漂移", async () => {
  await withCallLog("a1-a4-a6", null, async ({ view, tree: initial }) => {
    const tree = await openSearchLogList(view, initial);
    const rows = byRole(tree, ROLE.searchLogRow);
    const searchRows = rows.filter((r) => r.props["data-log-kind"] === "search");
    const fetchRows = rows.filter((r) => r.props["data-log-kind"] === "fetch");
    assert.ok(searchRows.length >= 1, "All 视图第 1 页须含搜索行");
    assert.ok(fetchRows.length >= 1, "All 视图第 1 页须含 fetch 行");

    const refSearchRow = searchRows[0];
    const searchChildren = refSearchRow.children.filter(Boolean);
    assert.equal(searchChildren.length, 5, "A6 搜索行直接子必须恰 5 列");
    assert.deepEqual(
      searchChildren.map((c) => c.type),
      ["span", "div", "span", "span", "button"],
      "A6 搜索行五列元素类型顺序：时刻 span → 标题槽 div → 供应商 span → 终态 span → 详情 button",
    );
    // A6 搜索行三定宽列反漂移钉
    assert.equal(searchChildren[0].props.style?.width, "132px", "A6 搜索行时刻列 width=132px");
    assert.equal(searchChildren[2].props.style?.width, "110px", "A6 搜索行供应商列 width=110px");
    assert.equal(searchChildren[3].props.style?.width, "78px", "A6 搜索行终态列 width=78px");
    assert.equal(
      searchChildren[1].children.find((n) => typeof n?.props?.className === "string" && n.props.className.includes("sc-card-name"))?.props?.style?.maxWidth,
      "392px",
      "A6 搜索行标题 span maxWidth=392px",
    );

    const searchTitleSlotStyle = searchChildren[1].props.style;
    const searchProviderSlotStyle = searchChildren[2].props.style;

    for (const [idx, fRow] of fetchRows.entries()) {
      const fChildren = fRow.children.filter(Boolean);
      assert.equal(fChildren.length, 5, `A1 fetch 行 #${idx} 直接子必须恰 5 列（单行五列制，不得再两行堆叠）`);
      assert.deepEqual(
        fChildren.map((c) => c.type),
        searchChildren.map((c) => c.type),
        `A1 fetch 行 #${idx} 五列直接子类型顺序必须与搜索行同构`,
      );
      assert.equal(fRow.props.style?.flexWrap, "nowrap", `A1 fetch 行 #${idx} 必须保持 flexWrap:nowrap`);
      assert.match(String(fRow.props.style?.boxShadow || ""), /inset 3px 0 0/, `A1 fetch 行 #${idx} 保持左 3px 业务蓝 inset 条`);

      // Col 0: 时刻 span (132px)
      assert.equal(fChildren[0].props.style?.width, "132px", `fetch 行 #${idx} 时刻列 width=132px`);
      // Col 1: 标题槽 div (SEARCH_LOG_TITLE_SLOT_STYLE 同源)
      assert.deepEqual(
        fChildren[1].props.style,
        searchTitleSlotStyle,
        `A4 fetch 行 #${idx} 标题槽 style 必须与搜索行 SEARCH_LOG_TITLE_SLOT_STYLE 同源`,
      );
      const kindBadges = byRole(fChildren[1], "searchlog-kind-badge");
      assert.equal(kindBadges.length, 1, `fetch 行 #${idx} 标题槽内含 1 个类型徽标`);
      assert.equal(childTextOnly(kindBadges[0]).trim(), "网页获取");
      const urlNode = fChildren[1].children.find(
        (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"),
      );
      assert.ok(urlNode, `fetch 行 #${idx} 标题槽内含 .sc-card-name URL span`);
      assert.equal(urlNode.props.style?.maxWidth, "100%", `fetch 行 #${idx} URL span maxWidth 保持 "100%"`);

      // Col 2: 获取方式槽 span (SEARCH_LOG_PROVIDER_STYLE 110px)
      assert.deepEqual(
        fChildren[2].props.style,
        searchProviderSlotStyle,
        `A2 fetch 行 #${idx} 获取方式槽必须复用 SEARCH_LOG_PROVIDER_STYLE`,
      );
      // Col 3: 终态 span (78px)
      assert.equal(fChildren[3].props.style?.width, "78px", `fetch 行 #${idx} 终态列 width=78px`);
      assert.ok(fChildren[3].props["data-end"] !== undefined, `fetch 行 #${idx} 第 4 列为终态单元格`);
      // Col 4: 详情 button
      assert.equal(fChildren[4].props["data-role"], ROLE.searchLogDetail, `fetch 行 #${idx} 第 5 列为详情按钮`);
    }
  });
});

// 来源 #295 — A2 / A3：110px 获取方式槽内纯文本 fetchlog-leg 含完整 hover title，且行面全树零 fetchlog-attempts / fetchlog-ms
test("#295 A2/A3 fetch 行 110px 纯文本 leg 与 title hover（含 attempts+ms），行面零 fetchlog-attempts/ms 节点", async () => {
  const noLegSample = {
    ts: 1_700_000_020_000,
    url: null,
    end: FETCH_CODES.NO_ENTRIES,
    leg: null,
    attempts: [],
    ms: 3,
    bodyBytes: 0,
  };
  const matrixFetch = [
    CALLLOG_286_FETCH[0], // official-direct (12ms)
    CALLLOG_286_FETCH[2], // official-fallback (14 + 19 = 33ms)
    CALLLOG_286_FETCH[4], // extractor tavily-extract · Tavily Synthetic (14ms)
    CALLLOG_286_FETCH[5], // extractor firecrawl-scrape · Firecrawl Synthetic (14ms)
    noLegSample,          // none (3ms)
  ];

  // 翻钉 Refs #292：NAM-008 矩阵第 2/3 行「官方兜底/未启动腿」→「本机获取/未获取」、en「Official Fallback/No leg started」→「Local fetch/Not fetched」
  const expectedByLocale = {
    "zh-CN": [
      { kind: "official-direct", legText: "官方直通·零提取商出网", attemptsPart: "官方直通✓", msPart: "12ms" },
      { kind: "official-fallback", legText: "本机获取", attemptsPart: "tavily-extract (Tavily Synthetic)✗(ENTRY_NETWORK) → 本机获取✓", msPart: "33ms" },
      { kind: "extractor", legText: "tavily-extract · Tavily Synthetic", attemptsPart: "tavily-extract (Tavily Synthetic)✓", msPart: "14ms" },
      { kind: "extractor", legText: "firecrawl-scrape · Firecrawl Synthetic", attemptsPart: "firecrawl-scrape (Firecrawl Synthetic)✗(ENTRY_NETWORK)", msPart: "14ms" },
      { kind: "none", legText: "未获取", attemptsPart: "无尝试", msPart: "3ms" },
    ],
    "en-US": [
      { kind: "official-direct", legText: "Official Direct · 0 Extractor Outbound", attemptsPart: "Official Direct✓", msPart: "12ms" },
      { kind: "official-fallback", legText: "Local fetch", attemptsPart: "tavily-extract (Tavily Synthetic)✗(ENTRY_NETWORK) → Local fetch✓", msPart: "33ms" },
      { kind: "extractor", legText: "tavily-extract · Tavily Synthetic", attemptsPart: "tavily-extract (Tavily Synthetic)✓", msPart: "14ms" },
      { kind: "extractor", legText: "firecrawl-scrape · Firecrawl Synthetic", attemptsPart: "firecrawl-scrape (Firecrawl Synthetic)✗(ENTRY_NETWORK)", msPart: "14ms" },
      { kind: "none", legText: "Not fetched", attemptsPart: "No attempts", msPart: "3ms" },
    ],
  };

  for (const localeCode of ["zh-CN", "en-US"]) {
    await withCallLog(`a2-a3-${localeCode}`, { searchLog: [], fetchLog: matrixFetch, localeCode }, async ({ view, tree: initial }) => {
      const tree = await openSearchLogList(view, initial);
      // A3: 全树内不得存在 fetchlog-attempts / fetchlog-ms 节点
      assert.equal(byRole(tree, "fetchlog-attempts").length, 0, `${localeCode}: A3 全树不得存在 data-role="fetchlog-attempts"`);
      assert.equal(byRole(tree, "fetchlog-ms").length, 0, `${localeCode}: A3 全树不得存在 data-role="fetchlog-ms"`);

      const rows = byRole(tree, ROLE.searchLogRow);
      const expected = expectedByLocale[localeCode];
      assert.equal(rows.length, expected.length);

      for (const [idx, row] of rows.entries()) {
        const exp = expected[idx];
        const fChildren = row.children.filter(Boolean);
        assert.equal(fChildren.length, 5, `${localeCode} row #${idx}: 单行五列`);
        const slot = fChildren[2];
        assert.equal(slot.props.style?.width, "110px", `${localeCode} row #${idx}: A2 获取方式槽 width==="110px"`);

        const legNodes = byRole(slot, "fetchlog-leg");
        assert.equal(legNodes.length, 1, `${localeCode} row #${idx}: 获取方式槽内恰 1 个 fetchlog-leg`);
        const legNode = legNodes[0];
        assert.equal(legNode.type, "span");
        const legClass = String(legNode.props.className || "").split(/\s+/).filter(Boolean);
        assert.equal(legClass.includes("sc-type-badge"), false, `${localeCode} row #${idx}: leg 行内撤描边盒徽标改纯文本`);
        assert.equal(legNode.props["data-leg-kind"], exp.kind);
        assert.equal(childTextOnly(legNode).trim(), exp.legText, `${localeCode} row #${idx}: leg 文案等于 fixture 期望`);
        assert.equal(
          legNode.props.title,
          `${exp.legText} · ${exp.attemptsPart} · ${exp.msPart}`,
          `${localeCode} row #${idx}: A2 title 含 leg + attempts 摘要字面 + ${exp.msPart}`,
        );
        // A3 补充：行面可见子文本（排除 title）不出现 ms 徽标文本
        const visibleTexts = fChildren.map((c) => childTextOnly(c));
        assert.equal(visibleTexts.some((t) => /\b\d+ms\b/.test(t)), false, `${localeCode} row #${idx}: 行面可见文本不得再展示 ms`);
      }
    });
  }
});

// 来源 #295 — A5：打开 fetch 详情浮层，leg 徽标、attempts 表格与 ms 徽标仍在场（详情路径零回归）
test("#295 A5 打开 fetch 详情浮层，fetchlog-detail-leg、attempts 表与总耗时/单跳 ms 仍在场", async () => {
  await withCallLog("a5-detail", null, async ({ view, tree: initial }) => {
    let tree = await openSearchLogList(view, initial);
    const fallbackRow = byRole(tree, ROLE.searchLogRow).find(
      (r) => r.props["data-log-kind"] === "fetch" && byRole(r, "fetchlog-leg")[0]?.props?.["data-leg-kind"] === "official-fallback",
    );
    assert.ok(fallbackRow, "夹具中存在 official-fallback fetch 行");

    tree = await act(view, () => fire(byRole(fallbackRow, ROLE.searchLogDetail)[0], "onClick"));
    const panel = one(tree, ROLE.searchLogDetailPanel);
    assert.equal(panel.props["data-log-kind"], "fetch");

    // 翻钉 Refs #292：NAM-008 矩阵第 2 行「官方兜底」→「本机获取」
    const detailLeg = one(panel, "fetchlog-detail-leg");
    assert.equal(childTextOnly(detailLeg).trim(), "本机获取");
    const panelText = textOf(panel);
    assert.ok(panelText.includes("总耗时 33ms"), "A5 详情浮层元信息徽标行仍含总耗时 ms 徽标");

    const table = one(panel, ROLE.searchLogTable);
    const hops = byRole(table, ROLE.searchLogHop);
    assert.equal(hops.length, 2, "A5 详情浮层 attempts 表格仍含 2 条尝试行");
    assert.ok(textOf(hops[0]).includes("ENTRY_NETWORK") && textOf(hops[0]).includes("14ms"));
    assert.ok(textOf(hops[1]).includes("本机获取") && textOf(hops[1]).includes("19ms"));
  });
});

// 来源 #295 — 真实 Desktop 行高对齐与原生 title hover 呈现：fake hook-React 不可观测，显式 SKIP
test("#295 真实 DSH Desktop Electron 行高对齐与原生 title tooltip 视觉呈现 — SKIP", (t) => {
  t.skip("fake hook-React 渲染树无浏览器布局几何（行高 px 对齐）与原生 hover tooltip 呈现；由独立 DSH Desktop Electron + 独立 test profile 真机目检。");
});
