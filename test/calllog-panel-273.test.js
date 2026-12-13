// Refs #273 (Refs #270/#271) — 调用记录面板改名（SRH-010 双语）、searchLog∪fetchLog 合并倒序、
// fetch 行三形制徽标＋尝试序列＋耗时、详情浮层、清空两池与帮助两面包先红后绿钉固测试。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  SECTION_SLOT,
  fixtureEntries,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  fireEscape,
  openSearchLogList,
  hoverHelpTip,
  one,
  byRole,
  allNodes,
  textOf,
  opsOf,
  importSelfRegister,
  makeLiveCtx,
  makeHookReact,
} from "./helpers/settings-panel-v02.js";
import { ENTRY_CODES } from "./helpers/contract.js";
import { WEB_CODES, FETCH_CODES } from "../src/constants.js";
import { assertNoSecrets, assertNoCredentialUserinfo } from "./helpers/redact.js";

let tagSeq = 0;

function makeLocaleEnv(initialActive) {
  let active = initialActive;
  const subs = [];
  const locale = {
    getSnapshot: () => Object.freeze({ active }),
    subscribe(fn) {
      subs.push(fn);
      return () => {
        const i = subs.indexOf(fn);
        if (i >= 0) subs.splice(i, 1);
      };
    },
  };
  const switchTo = (nextActive) => {
    active = nextActive;
    for (const fn of [...subs]) fn();
  };
  return { locale, switchTo };
}

async function openPanelWithLocale(tag, locale) {
  const regs = await importSelfRegister(`273-${tag}-${++tagSeq}`);
  assert.equal(regs.length, 1);
  const hook = makeHookReact();
  const product = regs[0].factory((spec) => (spec === "react" ? hook.React : undefined));
  const h = makeLiveCtx();
  const captured = [];
  const origRegister = h.ctx.slots.register.bind(h.ctx.slots);
  h.ctx.slots.register = (registration, Component) => {
    const item = { registration, Component };
    captured.push(item);
    const off = origRegister(registration, Component);
    return () => {
      const idx = captured.indexOf(item);
      if (idx >= 0) captured.splice(idx, 1);
      off();
    };
  };
  h.ctx.locale = locale;
  product.apply(h.ctx);
  const rec = h.mountSlot(SECTION_SLOT);
  assert.ok(rec);
  const view = { h, hook, rec, Component: rec.Component, registration: rec.registration, captured };
  const tree = await settle(view);
  return { view, tree, h };
}

function leafLabel(n) {
  return typeof n?.children?.[0] === "string" ? n.children[0].trim() : textOf(n).trim();
}

function makeBaseUser(overrides = {}) {
  return {
    entries: fixtureEntries(),
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    searchLogEnabled: true,
    ...overrides,
  };
}

function makeFetchSamples() {
  return [
    {
      ts: 1_700_000_050_000,
      url: "https://docs.example.test/direct?q=ok&api_key=***",
      end: "OK",
      leg: { kind: "official-direct" },
      attempts: [{ leg: { kind: "official-direct" }, end: "OK", ms: 42 }],
      ms: 42,
      bodyBytes: 512,
    },
    {
      ts: 1_700_000_040_000,
      url: "https://docs.example.test/fallback",
      end: "OK",
      leg: { kind: "official-fallback" },
      attempts: [
        { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily 主" }, end: ENTRY_CODES.NETWORK, ms: 18 },
        { leg: { kind: "official-fallback" }, end: "OK", ms: 29 },
      ],
      ms: 47,
      bodyBytes: 1024,
    },
    {
      ts: 1_700_000_030_000,
      url: "https://docs.example.test/firecrawl?token=***",
      end: "OK",
      leg: { kind: "extractor", supplierType: "firecrawl-scrape", entryName: "Firecrawl 备" },
      attempts: [
        { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily 主" }, end: ENTRY_CODES.RATE_LIMITED, ms: 15 },
        { leg: { kind: "extractor", supplierType: "firecrawl-scrape", entryName: "Firecrawl 备" }, end: "OK", ms: 61 },
      ],
      ms: 76,
      bodyBytes: 2048,
    },
    {
      ts: 1_700_000_020_000,
      url: "https://docs.example.test/tavily",
      end: "OK",
      leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily 主" },
      attempts: [
        { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily 主" }, end: "OK", ms: 33 },
      ],
      ms: 33,
      bodyBytes: 256,
    },
    {
      ts: 1_700_000_010_000,
      url: null,
      end: FETCH_CODES.NO_ENTRIES,
      leg: null,
      attempts: [],
      ms: 1,
      bodyBytes: 0,
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────────────────
// 1. SRH-010 / O-FLOG-007-1 & O-FLOG-007-2：双语冻结正字面＋禁词扫描＋动态切换
// ─────────────────────────────────────────────────────────────────────────────────────────

test("#273 SRH-010 双语冻结名称全矩阵：zh「调用记录」/「调用记录详情」与 en「Call Log」/「Call Log Details」及禁词负扫（Refs #270/#273）", async () => {
  const user = makeBaseUser({
    searchLog: [
      { ts: 1_700_000_060_000, q: "legacy search query", end: "OK", ms: 20, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 20, path: "直连" }] },
    ],
    fetchLog: makeFetchSamples(),
  });

  // 1) zh locale
  {
    const state = makeSettingsState({ user });
    const { locale } = makeLocaleEnv("zh-CN");
    await withEnv(state, async () => {
      const { view, tree } = await openPanelWithLocale("zh", locale);
      assert.equal(leafLabel(one(tree, ROLE.searchLogOpen)), "调用记录");
      const opened = await openSearchLogList(view, tree);
      assert.equal(textOf(one(opened, ROLE.searchLogTitle)).trim(), "调用记录");
      assert.ok(textOf(one(opened, ROLE.searchLogSection)).includes("记录调用历史"));

      const detailBtn = byRole(opened, ROLE.searchLogDetail)[0];
      const detailTree = await act(view, () => fire(detailBtn, "onClick"));
      const panel = one(detailTree, ROLE.searchLogDetailPanel);
      const titleNode = allNodes(detailTree).find((n) => n?.props?.id === panel.props["aria-labelledby"]);
      assert.equal(textOf(titleNode).trim(), "调用记录详情");
    });
  }

  // 2) en locale：冻结「Call Log」/「Call Log Details」，零「Activity Log」「Request History」「Search History」「Search Log」「Chain」
  {
    const state = makeSettingsState({ user });
    const { locale, switchTo } = makeLocaleEnv("en");
    await withEnv(state, async () => {
      const { view, tree, h } = await openPanelWithLocale("en", locale);
      assert.equal(leafLabel(one(tree, ROLE.searchLogOpen)), "Call Log");

      const opened = await openSearchLogList(view, tree);
      assert.equal(textOf(one(opened, ROLE.searchLogTitle)).trim(), "Call Log");
      const secText = textOf(one(opened, ROLE.searchLogSection));
      assert.ok(secText.includes("Official Direct · 0 Extractor Outbound"), "en fetch official-direct badge");
      // 翻钉 Refs #292：NAM-008 矩阵第 2 行「Official Fallback」→「Local fetch」
      assert.ok(secText.includes("Local fetch"), "en fetch official-fallback badge");
      assert.ok(secText.includes("tavily-extract · Tavily 主"), "en fetch extractor badge");

      const detailBtn = byRole(opened, ROLE.searchLogDetail)[1];
      const detailTree = await act(view, () => fire(detailBtn, "onClick"));
      const panel = one(detailTree, ROLE.searchLogDetailPanel);
      const titleNode = allNodes(detailTree).find((n) => n?.props?.id === panel.props["aria-labelledby"]);
      assert.equal(textOf(titleNode).trim(), "Call Log Details");

      // NAM-003 / SRH-010 负扫：Call Log 视图 + 详情文本不得出现落选英文名或 Chain
      const combinedEn = [secText, textOf(panel)].join("\n");
      for (const banned of ["Activity Log", "Request History", "Search History", "Search Log"]) {
        assert.equal(combinedEn.includes(banned), false, `en Call Log 不得出现落选词 ${banned}`);
      }
      assert.equal(/\bchain\b/i.test(combinedEn), false, "en Call Log 不得出现 Chain 字样（NAM-003）");

      // 动态切换 locale en → zh：注销重注册后当前视图与详情标题随语言翻新为「调用记录」「调用记录详情」
      switchTo("zh");
      assert.equal(view.captured.length, 1);
      view.Component = view.captured[0].Component;
      const treeAfterSwitch = await settle(view);
      assert.equal(textOf(one(treeAfterSwitch, ROLE.searchLogTitle)).trim(), "调用记录");
      const panelAfterSwitch = one(treeAfterSwitch, ROLE.searchLogDetailPanel);
      const titleAfterSwitch = allNodes(treeAfterSwitch).find((n) => n?.props?.id === panelAfterSwitch.props["aria-labelledby"]);
      assert.equal(textOf(titleAfterSwitch).trim(), "调用记录详情");
    });
  }

  // 3) 空态双语也一致切换
  {
    const state = makeSettingsState({ user: makeBaseUser({ searchLog: [], fetchLog: [] }) });
    const { locale } = makeLocaleEnv("en");
    await withEnv(state, async () => {
      const { view, tree } = await openPanelWithLocale("en-empty", locale);
      const opened = await openSearchLogList(view, tree);
      const emptyText = textOf(one(opened, ROLE.searchLogEmpty));
      assert.ok(!/搜索记录/.test(emptyText), "en 空态不得残留「搜索记录」");
      assert.ok(emptyText.includes("200"), "en 空态须保留 200 上限披露");
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 2. fetch 行三形制徽标＋尝试序列＋耗时 & searchLog∪fetchLog 时间倒序合并＋存量老行读回
// ─────────────────────────────────────────────────────────────────────────────────────────

test("#273 searchLog∪fetchLog 时间倒序合并、fetch 行三形制徽标/尝试序列/耗时、存量 searchLog 老行读回与零迁移（Refs #270/#273）", async () => {
  // 含一条极简存量 searchLog 老行（无 hops、无 type、仅 ts/q）+ 一条标准 searchLog + 5 条交叉时间戳 fetchLog
  const legacySearch = [
    { ts: 1_700_000_045_000, q: "存量标准搜索记录", end: "OK", ms: 31, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 31, path: "直连" }] },
    { ts: 1_700_000_015_000, q: "存量极简老行_无hops" },
  ];
  const fetchLogs = makeFetchSamples();
  const state = makeSettingsState({ user: makeBaseUser({ searchLog: structuredClone(legacySearch), fetchLog: structuredClone(fetchLogs) }) });
  const beforeSearchStr = JSON.stringify(state.user.searchLog);
  const beforeFetchStr = JSON.stringify(state.user.fetchLog);

  await withEnv(state, async () => {
    const { view, tree: tree0 } = await loadSection(`273-merge-${++tagSeq}`).then(async (v) => ({ view: v, tree: await settle(v) }));
    const tree = await openSearchLogList(view, tree0);
    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(rows.length, 7, "2 search + 5 fetch 合并后恰 7 行");

    // 严格时间倒序：50000(fetch direct) > 45000(search std) > 40000(fetch fallback) > 30000(fetch firecrawl) > 20000(fetch tavily) > 15000(search legacy minimal) > 10000(fetch no-entries)
    assert.deepEqual(
      rows.map((r) => r.props["data-ts"]),
      [
        1_700_000_050_000,
        1_700_000_045_000,
        1_700_000_040_000,
        1_700_000_030_000,
        1_700_000_020_000,
        1_700_000_015_000,
        1_700_000_010_000,
      ],
      "searchLog ∪ fetchLog 必须按 ts 严格倒序排列",
    );

    // 校验 fetch 行三形制徽标＋尝试序列＋耗时
    // Row 0: official-direct
    const rDirect = textOf(rows[0]);
    assert.ok(rDirect.includes("官方直通·零提取商出网"), "official-direct 行须呈「官方直通·零提取商出网」徽标");
    assert.ok(rDirect.includes("42ms"), "fetch 行须展示耗时 42ms");
    assert.ok(rDirect.includes("https://docs.example.test/direct?q=ok&api_key=***"), "fetch 行须展示闸后 URL");

    // Row 2: official-fallback（先 extractor 失败再本机获取成功，尝试序列两段齐备）
    // 翻钉 Refs #292：NAM-008 矩阵第 2 行「官方兜底」→「本机获取」
    const rFallback = textOf(rows[2]);
    assert.ok(rFallback.includes("本机获取"), "official-fallback 行须呈「本机获取」徽标");
    assert.ok(rFallback.includes("ENTRY_NETWORK") && rFallback.includes("本机获取✓"), "official-fallback 行尝试序列须体现先失败后本机获取成功");
    assert.ok(rFallback.includes("47ms"), "fetch fallback 行须展示耗时 47ms");

    // Row 3: firecrawl-scrape 提取商条目（先 tavily 限流再 firecrawl 成功）
    const rFirecrawl = textOf(rows[3]);
    assert.ok(rFirecrawl.includes("firecrawl-scrape · Firecrawl 备"), "extractor 行须呈「firecrawl-scrape · 条目名」徽标");
    assert.ok(rFirecrawl.includes("ENTRY_RATE_LIMITED") && rFirecrawl.includes("firecrawl-scrape"), "尝试序列须完整保留两跳轨迹");
    assert.ok(rFirecrawl.includes("76ms"), "fetch firecrawl 行须展示耗时 76ms");

    // Row 4: tavily-extract 提取商条目
    const rTavily = textOf(rows[4]);
    assert.ok(rTavily.includes("tavily-extract · Tavily 主"), "extractor 行须呈「tavily-extract · 条目名」徽标");
    assert.ok(rTavily.includes("33ms"), "fetch tavily 行须展示耗时 33ms");

    // Row 6: 无尝试脚（leg=null, attempts=[]）
    const rEmptyAtt = textOf(rows[6]);
    assert.ok(rEmptyAtt.includes(FETCH_CODES.NO_ENTRIES), "无腿失败行须保留 FETCH_NO_ENTRIES 终态码");
    assert.ok(rEmptyAtt.includes("1ms"), "无腿失败行仍展示耗时");

    // 存量 searchLog 标准行（Row 1）与极简老行（Row 5）读回渲染正常，无 type 迁移
    assert.ok(textOf(rows[1]).includes("存量标准搜索记录") && textOf(rows[1]).includes("Tavily 主"));
    assert.ok(textOf(rows[5]).includes("存量极简老行_无hops"));
    assert.equal(JSON.stringify(state.user.searchLog), beforeSearchStr, "读回渲染不得向存量 searchLog 注入 type 或改动字节");
    assert.equal(JSON.stringify(state.user.fetchLog), beforeFetchStr, "读回渲染不得改动 fetchLog 字节");

    // 搜索聚合卡口径不动：只聚合 searchLog，fetch 错误码绝不混入搜索聚合卡
    const aggCards = byRole(tree, ROLE.searchLogAggregate);
    assert.equal(aggCards.length, 1, "搜索聚合卡只统计 searchLog（1 个 entryId）");
    const aggText = textOf(aggCards[0]);
    assert.ok(aggText.includes("尝试次数 1") && aggText.includes("出站请求数（估算） 1"));
    assert.equal(aggText.includes("被限流"), false, "fetch 的 ENTRY_RATE_LIMITED 不得混入搜索聚合卡");
    assert.equal(aggText.includes("网络失败"), false, "fetch 的 ENTRY_NETWORK 不得混入搜索聚合卡");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 3. fetch 详情浮层（遮罩家族复用、attempts 表、URL/bodyBytes、关闭路、隐私负扫）
// ─────────────────────────────────────────────────────────────────────────────────────────

test("#273 fetch 行详情遮罩浮层（三关闭路、URL/bodyBytes/attempts 表格、隐私负扫）（Refs #270/#273）", async (t) => {
  const fetchLogs = [
    {
      ts: 1_700_000_040_000,
      url: "https://docs.example.test/page?q=hi&api_key=***",
      end: "OK",
      leg: { kind: "official-fallback" },
      attempts: [
        { leg: { kind: "extractor", supplierType: "tavily-extract", entryName: "Tavily 主" }, end: ENTRY_CODES.NETWORK, ms: 18 },
        { leg: { kind: "official-fallback" }, end: "OK", ms: 29 },
      ],
      ms: 47,
      bodyBytes: 1024,
    },
    {
      ts: 1_700_000_010_000,
      url: null,
      end: WEB_CODES.INVALID_URL,
      leg: null,
      attempts: [],
      ms: 2,
      bodyBytes: 0,
    },
  ];
  const state = makeSettingsState({ user: makeBaseUser({ searchLog: [], fetchLog: fetchLogs }) });

  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection(`273-detail-${++tagSeq}`);
    const tree0 = await settle(view);
    const tree = await openSearchLogList(view, tree0);
    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(rows.length, 2);

    // 打开第 1 条（official-fallback）详情浮层
    let after = await act(view, () => fire(byRole(rows[0], ROLE.searchLogDetail)[0], "onClick"));
    const panel = one(after, ROLE.searchLogDetailPanel);
    assert.equal(panel.props.role, "dialog");
    assert.equal(panel.props["aria-modal"], "true");
    assert.equal(textOf(one(after, ROLE.searchLogDetailQuery)).trim(), "https://docs.example.test/page?q=hi&api_key=***");

    const panelText = textOf(panel);
    // 翻钉 Refs #292：NAM-008 矩阵第 2 行「官方兜底」→「本机获取」
    assert.ok(panelText.includes("本机获取"), "详情元信息含获取方式徽标");
    assert.ok(panelText.includes("总耗时 47ms"), "详情元信息含总耗时");
    assert.ok(panelText.includes("正文 1024 字节"), "详情元信息含正文 UTF-8 字节数");

    const hopRows = byRole(panel, ROLE.searchLogHop);
    assert.equal(hopRows.length, 2, "attempts 表含 2 次实际尝试行");
    assert.ok(textOf(hopRows[0]).includes("tavily-extract") && textOf(hopRows[0]).includes(ENTRY_CODES.NETWORK) && textOf(hopRows[0]).includes("18ms"));
    assert.ok(textOf(hopRows[1]).includes("本机获取") && textOf(hopRows[1]).includes("OK") && textOf(hopRows[1]).includes("29ms"));

    // 隐私负扫：无明文 secret 与 userinfo
    assertNoSecrets(t, panel, ["sk-TEST-273-SECRET", "p-secret"], "fetch 详情浮层渲染树");
    assertNoCredentialUserinfo(t, panel, "fetch 详情浮层 userinfo");

    // Esc 关闭
    after = await act(view, () => { fireEscape(one(after, ROLE.searchLogDetailPanel)); });
    assert.equal(byRole(after, ROLE.searchLogDetailPanel).length, 0);

    // 打开第 2 条（无尝试）并点遮罩关闭
    // 翻钉 Refs #292：NAM-008 矩阵第 4 行「未发起任何服务腿尝试」→「未发起任何获取尝试」
    after = await act(view, () => fire(byRole(byRole(after, ROLE.searchLogRow)[1], ROLE.searchLogDetail)[0], "onClick"));
    assert.ok(textOf(one(after, ROLE.searchLogDetailPanel)).includes("未发起任何获取尝试"));
    after = await act(view, () => fire(one(after, ROLE.searchLogDetailBackdrop), "onClick"));
    assert.equal(byRole(after, ROLE.searchLogDetailPanel).length, 0);
    assert.equal(fetchStub.mutates().length, 0, "详情开合零 mutate");
    assert.equal(fetchStub.describes().length, 1, "详情开合零额外 describe");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 4. 仅 fetchLog 有记录态清空两池 + 开关共用 + 帮助两面包 + 两池各 200 上限披露
// ─────────────────────────────────────────────────────────────────────────────────────────

test("#273 仅 fetchLog 非空时清空按钮可用、单次 mutate 清两池；两面包帮助与两池各 200 披露（Refs #270/#273）", async () => {
  const fetchOnlyUser = makeBaseUser({
    searchLog: [],
    fetchLog: makeFetchSamples().slice(0, 2),
    searchLogEnabled: false,
  });
  const state = makeSettingsState({
    base: { searchLog: [{ ts: 1, q: "base-s", end: "OK", ms: 1, hops: [] }], fetchLog: makeFetchSamples().slice(2, 3) },
    user: fetchOnlyUser,
  });

  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection(`273-clear-fetchonly-${++tagSeq}`);
    const tree0 = await settle(view);
    const tree = await openSearchLogList(view, tree0);

    // 禁用提示提及两类调用，且现有 fetchLog 仍可见
    const disabledText = textOf(one(tree, ROLE.searchLogDisabled));
    assert.ok(disabledText.includes("记录已关闭") && /fetch/i.test(disabledText), "禁用提示须说明新搜索与 fetch 均不写入");
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 2);

    // 清空钮必须可用（searchLog=[] 但 fetchLog 非空）
    const clearBtn = one(tree, ROLE.searchLogClear);
    assert.equal(clearBtn.props.disabled, false, "仅 fetchLog 非空时「清空记录」按钮必须可用");

    // 帮助两面包 + 两池各 200 上限披露
    const offOpen = await hoverHelpTip(view, tree, ROLE.searchLogOfficialHelp, ROLE.searchLogOfficialDisclosure);
    const offText = textOf(offOpen.bubble);
    assert.ok(offText.includes("官方 DeepSeek 分支不记录") || offText.includes("官方分支不记录"));
    assert.ok(offText.includes("fetch 官方直通") && offText.includes("提取商出网为零"), "official 气泡须如实说明 fetch 官方直通会记且提取商出网为零");
    let t = await act(view, () => fire(offOpen.trigger, "onMouseLeave"));

    const limOpen = await hoverHelpTip(view, t, ROLE.searchLogLimitHelp, ROLE.searchLogLimitDisclosure);
    const limText = textOf(limOpen.bubble);
    assert.ok(limText.includes("200") && (limText.includes("各自") || limText.includes("分别")), "limit 气泡须披露两池各自最多 200 条");
    t = await act(view, () => fire(limOpen.trigger, "onMouseLeave"));

    // 确认清空：单次 mutate 覆盖两池
    t = await act(view, () => fire(one(t, ROLE.searchLogClear), "onClick"));
    t = await act(view, () => fire(one(t, ROLE.searchLogConfirmClear), "onClick"));
    assert.equal(fetchStub.mutates().length, 1);
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [
      { op: "set", path: ["searchLog"], value: [] },
      { op: "set", path: ["fetchLog"], value: [] },
    ]);
    assert.deepEqual(state.user.searchLog, []);
    assert.deepEqual(state.user.fetchLog, []);
    assert.equal(state.user.searchLogEnabled, false, "清空两池不得改写 searchLogEnabled");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 0);
    assert.ok(one(t, ROLE.searchLogEmpty));
  });
});

test("#273 无关配置保存与开关拨动零触碰 fetchLog（写域隔离保护）（Refs #270/#273）", async () => {
  const initialFetch = makeFetchSamples().slice(0, 2);
  const state = makeSettingsState({
    user: makeBaseUser({
      searchLog: [{ ts: 1, q: "s", end: "OK", ms: 2, hops: [] }],
      fetchLog: structuredClone(initialFetch),
      searchLogEnabled: true,
    }),
  });
  const beforeFetch = JSON.stringify(state.user.fetchLog);

  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection(`273-iso-${++tagSeq}`);
    let tree = await settle(view);
    // 1) 普通设置保存（officialToggle）不得 unset 或改写 fetchLog
    tree = await act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.equal(JSON.stringify(state.user.fetchLog), beforeFetch, "普通设置保存不得触碰 fetchLog");
    assert.equal(fetchStub.mutates().length, 1);
    assert.equal(opsOf(fetchStub.mutates()[0]).some((op) => op.path?.[0] === "fetchLog"), false);

    // 2) 调用记录开关拨关仅写 searchLogEnabled，不动 fetchLog
    tree = await openSearchLogList(view, tree);
    tree = await act(view, () => fire(one(tree, ROLE.searchLogEnabled), "onChange", { target: { checked: false } }));
    assert.equal(JSON.stringify(state.user.fetchLog), beforeFetch, "拨关 searchLogEnabled 不得触碰 fetchLog");
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [{ op: "set", path: ["searchLogEnabled"], value: false }]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// 5. 未覆盖格显式 SKIP（#176 纪律）
// ─────────────────────────────────────────────────────────────────────────────────────────

test("#273 未覆盖格：真实浏览器明暗主题视觉布局与宿主真实 web_fetch 端到端链路 —— SKIP", (t) => {
  t.skip("fake hook-React 替身无 DOM/CSS 布局几何面，且真实宿主 web_fetch 路由端到端归实机验证轮（#277）。");
});
