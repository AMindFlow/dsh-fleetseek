// Refs #286 — B（左条＋类型标签＋All/Search/Fetch 筛选）行为逻辑与先红后绿钉固。
// 契约源：docs/specs/draft/call-log-identity-proposals.md §3.2、
// docs/specs/draft/call-log-identity-oracle.md O-CLI-010–016、search-history.md SRH-003/005/008。
// 可观察面为真实组件的 fake hook-React 产物；零 DOM/CSS/截图证据，不以本文件声称视觉验收。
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
  opsOf,
} from "./helpers/settings-panel-v02.js";
import {
  CALLLOG_286_SEARCH,
  CALLLOG_286_FETCH,
  CALLLOG_286_EXPECTED_FETCH_CELLS,
  CALLLOG_286_NO_FALLBACK_PROVENANCE,
} from "./fixtures/calllog-286.js";
import { CHAIN_CODES, ENTRY_CODES, WEB_CODES } from "../src/constants.js";

let tagSeq = 0;
const FILTER_ROLES = Object.freeze({ all: "searchlog-filter-all", search: "searchlog-filter-search", fetch: "searchlog-filter-fetch" });

function makeLocaleEnv(initialActive) {
  let active = initialActive;
  const locale = {
    getSnapshot: () => Object.freeze({ active }),
    subscribe() { return () => {}; },
  };
  return { locale, switchTo(next) { active = next; } };
}

async function withCallLog(tag, options, fn) {
  const { searchLog = CALLLOG_286_SEARCH, fetchLog = CALLLOG_286_FETCH, localeCode = "zh-CN" } = options ?? {};
  const state = makeSettingsState({ user: {
    entries: fixtureEntries(), useOfficialDeepSeekSearch: true, timeoutMs: 25000,
    searchLogEnabled: true, searchLog, fetchLog,
  } });
  return withEnv(state, async (env) => {
    const view = await loadSection(`calllog286-${tag}-${++tagSeq}`);
    const locale = makeLocaleEnv(localeCode);
    view.h.ctx.locale = locale.locale;
    const tree = await settle(view);
    return fn({ state, view, tree, locale, ...env });
  });
}

function rows(tree) { return byRole(tree, ROLE.searchLogRow); }
function filterButton(tree, name) { return one(tree, FILTER_ROLES[name]); }
async function chooseFilter(view, tree, name) {
  const button = filterButton(tree, name);
  assert.equal(button.type, "button", `${name} filter must be a button`);
  return act(view, () => fire(button, "onClick"));
}
function pageLabel(tree) { return textOf(one(tree, ROLE.searchLogPageIndicator)).trim(); }
// Match #218's leafLabel: caption checks must not combine the button's aria-label/title.
function leafLabel(n) {
  return typeof n?.children?.[0] === "string" ? n.children[0].trim() : textOf(n).trim();
}

// Matrix guard prevents fixture erosion and pins actual fetchLog shape, ordered attempt traces, and
// externally documented no-fallback provenance. These are synthetic render fixtures, not transport evidence.
test("#286 fixture matrix: schema-valid 14 records, all leg outcomes, fallback order, same-ts tie", () => {
  assert.equal(CALLLOG_286_SEARCH.length + CALLLOG_286_FETCH.length, 14);
  assert.ok([...CALLLOG_286_SEARCH, ...CALLLOG_286_FETCH].every((r) => (r.url ?? r.q).includes(".invalid")));
  assert.ok(CALLLOG_286_SEARCH.some((s) => CALLLOG_286_FETCH.some((f) => s.ts === f.ts)), "fixture includes a same-ts cross-pool tie");
  for (const record of CALLLOG_286_FETCH) {
    assert.deepEqual(Object.keys(record).sort(), ["attempts", "bodyBytes", "end", "leg", "ms", "ts", "url"]);
    assert.ok(record.attempts.length > 0);
    for (const attempt of record.attempts) assert.deepEqual(Object.keys(attempt).sort(), ["end", "leg", "ms"]);
    assert.deepEqual(record.leg, record.attempts.at(-1).leg, "record leg is the final attempt leg");
    assert.ok(record.url.includes(".invalid"));
  }
  for (const cell of CALLLOG_286_EXPECTED_FETCH_CELLS) {
    const matches = CALLLOG_286_FETCH.filter((record) =>
      record.leg.kind === cell.kind && (record.attempts.at(-1).end === "OK") === (cell.outcome === "success"),
    );
    assert.equal(matches.length, cell.count, `${cell.kind} ${cell.outcome} fixture count`);
  }
  const fallbackRecords = CALLLOG_286_FETCH.filter((record) => record.leg.kind === "official-fallback");
  assert.equal(fallbackRecords.length, 4, "four explicit official fallback outcomes are represented");
  for (const record of fallbackRecords) {
    assert.deepEqual(record.attempts.map((attempt) => attempt.leg.kind), ["extractor", "official-fallback"], "extractor failure precedes the official fallback leg");
    assert.ok([ENTRY_CODES.NETWORK, ENTRY_CODES.RATE_LIMITED].includes(record.attempts[0].end));
    if (record.attempts[1].end === "OK") {
      assert.equal(record.end, "OK");
    } else {
      assert.equal(record.attempts[1].end, WEB_CODES.PROVIDER_ERROR);
      assert.equal(record.end, CHAIN_CODES.UPSTREAM_FAILURES, "double-failure row keeps the extraction-chain terminal code");
    }
  }
  const noFallbackRecord = CALLLOG_286_FETCH.find((record) => new URL(record.url).hostname === CALLLOG_286_NO_FALLBACK_PROVENANCE.recordHost);
  assert.equal(CALLLOG_286_NO_FALLBACK_PROVENANCE.fetchOfficialFallback, false);
  assert.match(CALLLOG_286_NO_FALLBACK_PROVENANCE.note, /Synthetic UI fixture/);
  assert.equal(noFallbackRecord.end, CHAIN_CODES.UPSTREAM_FAILURES);
  assert.deepEqual(noFallbackRecord.attempts.map((attempt) => [attempt.leg.kind, attempt.end]), [["extractor", ENTRY_CODES.NETWORK]]);
});

test("#286 B default All keeps merged global time order and stable record IDs across page 1", async () => {
  await withCallLog("all-default", null, async ({ view, tree: initial }) => {
    const tree = await openSearchLogList(view, initial);
    assert.equal(filterButton(tree, "all").props["aria-pressed"], true, "default filter is All");
    assert.equal(filterButton(tree, "search").props["aria-pressed"], false);
    assert.equal(filterButton(tree, "fetch").props["aria-pressed"], false);
    assert.equal(rows(tree).length, 10, "All page size remains 10");
    assert.equal(pageLabel(tree), "第 1 / 2 页");
    const ids = rows(tree).map((row) => row.props["data-record-id"]);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.every((id) => /^(search|fetch)-\d+-\d+$/.test(id)), "record IDs retain kind-ts-globalMergedIndex shape");
    assert.deepEqual(rows(tree).map((row) => row.props["data-ts"]), [...rows(tree)].map((row) => row.props["data-ts"]).sort((a, b) => b - a));
    assert.ok(ids.some((id) => id.endsWith("-1")) && ids.some((id) => id.endsWith("-2")), "same-ts stable tie keeps global indexes");
  });
});

test("#286 All same-ts merge keeps Search before Fetch and preserves source order within each pool", async () => {
  const sameTs = 1_700_000_700_000;
  const searchLog = CALLLOG_286_SEARCH.map((record) => ({ ...record, ts: sameTs }));
  const fetchLog = CALLLOG_286_FETCH.map((record) => ({ ...record, ts: sameTs }));
  const expectedIds = [
    ...searchLog.map((_, index) => `search-${sameTs}-${index}`),
    ...fetchLog.map((_, index) => `fetch-${sameTs}-${searchLog.length + index}`),
  ];
  await withCallLog("same-ts-order", { searchLog, fetchLog }, async ({ view, tree: initial }) => {
    let tree = await openSearchLogList(view, initial);
    assert.equal(rows(tree).length, 10);
    assert.deepEqual(rows(tree).map((row) => row.props["data-record-id"]), expectedIds.slice(0, 10), "Search source rows precede Fetch source rows and each pool retains its input order");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogPageNext), "onClick"));
    assert.deepEqual(rows(tree).map((row) => row.props["data-record-id"]), expectedIds.slice(10), "same-ts Fetch source order continues across the page boundary");
  });
});

test("#286 selected B exposes one visible type tag per rendered row", async () => {
  await withCallLog("kind-badges", null, async ({ view, tree: initial }) => {
    const tree = await openSearchLogList(view, initial);
    for (const row of rows(tree)) {
      const badges = byRole(row, "searchlog-kind-badge");
      assert.equal(badges.length, 1, "each row exposes exactly one semantic kind tag");
      assert.equal(textOf(badges[0]).trim(), row.props["data-log-kind"] === "fetch" ? "网页获取" : "搜索");
    }
  });
});

test("#286 filters operate on merged records, reset paging, preserve IDs, and never write settings", async () => {
  await withCallLog("filter-pages", null, async ({ view, tree: initial, fetchStub }) => {
    let tree = await openSearchLogList(view, initial);
    let mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "fetch");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Fetch does not mutate settings");
    assert.equal(filterButton(tree, "fetch").props["aria-pressed"], true);
    assert.equal(rows(tree).length, 10);
    assert.equal(pageLabel(tree), "第 1 / 2 页");
    const fetchIds = rows(tree).map((row) => row.props["data-record-id"]);
    assert.ok(fetchIds.every((id) => id.startsWith("fetch-")));
    assert.ok(fetchIds.some((id) => !id.endsWith("-0") && !id.endsWith("-1")), "filtered IDs must not be reindexed from zero");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogPageNext), "onClick"));
    assert.equal(rows(tree).length, 2);
    assert.equal(pageLabel(tree), "第 2 / 2 页");
    mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "search");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Search does not mutate settings");
    assert.equal(pageLabel(tree), "第 1 / 1 页", "filter change resets page to 1");
    assert.equal(rows(tree).length, 2);
    assert.ok(rows(tree).every((row) => row.props["data-record-id"].startsWith("search-")));
    mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "all");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting All does not mutate settings");
    assert.equal(rows(tree).length, 10);
    assert.equal(pageLabel(tree), "第 1 / 2 页");
  });
});

test("#286 Fetch-only hides search aggregates and detail resolves by global identity", async () => {
  await withCallLog("fetch-detail", null, async ({ view, tree: initial, fetchStub }) => {
    let tree = await openSearchLogList(view, initial);
    const aggregateCount = byRole(tree, ROLE.searchLogAggregate).length;
    assert.ok(aggregateCount > 0, "All keeps search aggregates");
    const mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "fetch");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Fetch does not mutate settings");
    assert.equal(byRole(tree, ROLE.searchLogAggregate).length, 0, "Fetch-only hides search-only aggregates");
    const row = rows(tree).find((candidate) => candidate.props["data-ts"] === 1_700_000_600_000);
    assert.ok(row, "newest direct fetch remains in Fetch view");
    const recordId = row.props["data-record-id"];
    tree = await act(view, () => fire(byRole(row, ROLE.searchLogDetail)[0], "onClick"));
    const panel = one(tree, ROLE.searchLogDetailPanel);
    assert.equal(panel.props["data-record-id"], recordId, "detail lookup remains against the unfiltered full list");
    assert.equal(panel.props["data-log-kind"], "fetch");
  });
});

test("#286 bilingual filter controls and selected-pool empty state are observable", async () => {
  for (const localeCode of ["zh-CN", "en-US"]) {
    await withCallLog(`empty-${localeCode}`, { searchLog: [], localeCode }, async ({ view, tree: initial, fetchStub }) => {
      let tree = await openSearchLogList(view, initial);
      const labels = Object.values(FILTER_ROLES).map((role) => textOf(one(tree, role)).trim());
      const clearButton = one(tree, ROLE.searchLogClear);
      const clearScope = one(tree, "searchlog-clear-scope");
      if (localeCode === "zh-CN") {
        assert.deepEqual(labels, ["全部", "搜索", "网页获取"]);
        assert.equal(leafLabel(clearButton), "清空记录");
        assert.equal(textOf(clearScope).trim(), "同时清空搜索与网页获取，不受筛选限制");
        assert.match(clearButton.props["aria-label"], /搜索.*网页获取/);
        assert.match(clearButton.props.title, /搜索.*网页获取/);
      } else {
        assert.deepEqual(labels, ["All", "Search", "Fetch"]);
        assert.equal(leafLabel(clearButton), "Clear Log");
        assert.equal(textOf(clearScope).trim(), "Clears Search and Fetch, regardless of filter");
        assert.match(clearButton.props["aria-label"], /search.*fetch/i);
        assert.match(clearButton.props.title, /search.*fetch/i);
      }
      const mutatesBeforeFilter = fetchStub.mutates().length;
      tree = await chooseFilter(view, tree, "search");
      assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Search does not mutate settings in either locale");
      assert.equal(textOf(one(tree, "searchlog-clear-scope")).trim(), localeCode === "zh-CN" ? "同时清空搜索与网页获取，不受筛选限制" : "Clears Search and Fetch, regardless of filter", "clear-scope disclosure persists under filters");
      assert.equal(rows(tree).length, 0);
      const empty = one(tree, ROLE.searchLogEmpty);
      assert.match(textOf(empty), localeCode === "zh-CN" ? /筛选|搜索.*暂无|没有搜索/ : /filter|search.*no records|no search/i, "empty selected pool has a dedicated state, distinct from global empty");
      assert.equal(byRole(tree, ROLE.searchLogList).length, 1, "filtered empty state keeps the list view mounted");
    });
  }
});

test("#286 refresh resets page; clearing from Fetch page 2 remains dual-pool", async () => {
  await withCallLog("refresh-clear", null, async ({ state, view, tree: initial, fetchStub }) => {
    let tree = await openSearchLogList(view, initial);
    let mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "fetch");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Fetch does not mutate settings");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogPageNext), "onClick"));
    assert.equal(pageLabel(tree), "第 2 / 2 页");
    const describeBeforeRefresh = fetchStub.describes().length;
    const mutateBeforeRefresh = fetchStub.mutates().length;
    tree = await act(view, () => fire(one(tree, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, describeBeforeRefresh + 1);
    assert.equal(fetchStub.mutates().length, mutateBeforeRefresh);
    assert.equal(filterButton(tree, "all").props["aria-pressed"], true);
    assert.equal(pageLabel(tree), "第 1 / 2 页");

    mutatesBeforeFilter = fetchStub.mutates().length;
    tree = await chooseFilter(view, tree, "fetch");
    assert.equal(fetchStub.mutates().length, mutatesBeforeFilter, "selecting Fetch does not mutate settings");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogPageNext), "onClick"));
    assert.equal(pageLabel(tree), "第 2 / 2 页", "clear is initiated from Fetch page 2");
    assert.equal(textOf(one(tree, "searchlog-clear-scope")).trim(), "同时清空搜索与网页获取，不受筛选限制", "visible scope disclosure remains explicit in Fetch filter");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogClear), "onClick"));
    assert.ok(textOf(tree).includes("同时清空搜索与网页获取，不受筛选限制"), "clear confirmation includes the exact frozen Chinese scope copy");
    tree = await act(view, () => fire(one(tree, ROLE.searchLogConfirmClear), "onClick"));
    const clearOps = opsOf(fetchStub.mutates().at(-1));
    assert.deepEqual(clearOps, [
      { op: "set", path: ["searchLog"], value: [] },
      { op: "set", path: ["fetchLog"], value: [] },
    ], "filtering never narrows clear to a single pool");
    assert.equal(state.user.searchLog.length, 0);
    assert.equal(state.user.fetchLog.length, 0);
    assert.equal(filterButton(tree, "all").props["aria-pressed"], true, "successful clear returns to All");
    assert.equal(byRole(tree, ROLE.searchLogEmpty).length, 1);
    assert.equal(byRole(tree, ROLE.searchLogPageIndicator).length, 0, "empty cleared list unmounts pagination; page 1 is not observable after clear");
    assert.equal(allNodes(tree).some((node) => node.props?.["data-record-id"]), false);
  });
});

// #176 explicit SKIP: native focus restoration and pixel/layout/accessibility-tree evidence are not
// observable in the fake hook-React harness. Neon/native desktop validation owns those H-grade cells.
test("#286 native focus restoration and real visual/accessibility evidence — SKIP", (t) => {
  t.skip("fake hook-React has no browser DOM, layout geometry, native focus manager, or host accessibility tree; verify on the separately approved native Desktop harness.");
});
