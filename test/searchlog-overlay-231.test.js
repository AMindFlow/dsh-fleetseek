// Refs #231 — 搜索记录详情浮层家族测试（SRH-005 2026-12-04 目检三驳改版：
// 详情从「面板内元素替换两态」改为「独立遮罩浮层」；底层流水列表不被替换）。
//
// 契约源（唯一）：docs/specs/draft/search-history.md SRH-005「2026-12-04 目检三驳改版，
// Refs #231」条 ①～⑤ ＋验收 2a/2b/2c；逐格语义：docs/specs/draft/search-history-oracle.md
// §5 修订注（O-SRH-005-2 列表在场翻转／O-SRH-005-10 浮层三关闭路／O-SRH-005-11 纯局部态
// 继承／O-SRH-005-12 三刷新时刻浮层消失）。
//
// 先红后绿纪律（#176）：本文件为 #231 新钉，对当前旧 src（面板内元素替换、无遮罩、
// 有「返回」钮）**预期大面积红**——红即本票交付物；不得为过绿改 src。每条断言只钉
// 契约面，数值/字面零自由发挥（全部取自规格冻结字面与存储记录原值）。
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
  fireEscape,
  one,
  byRole,
  allNodes,
  textOf,
} from "./helpers/settings-panel-v02.js";
import { ENTRY_CODES, CHAIN_CODES } from "./helpers/contract.js";
import { SKIPPED_MIN_BUDGET } from "../src/constants.js";
import { assertNoSecrets, assertNoCredentialUserinfo } from "./helpers/redact.js";

let tagSeq = 0;

// 结构层隐私负扫秘密集（承 218 文件 STRUCT_SECRETS_226 口径，合成值）：程序自有秘密
//（池凭据值/带认证代理 URL 本体/认证段/代理域名）。浮层结构用例以无秘密 q/name 运行
//（自由文本注入用例隔离，SRH-002 双层纪律）。
const KEY_A_231 = "sk-TEST-231-A";
const KEY_B_231 = "sk-TEST-231-B";
const PROXY_URL_231 = "http://srh-user:srh-pass@proxy231.invalid:8080/secret-path?token=srh-token#srh-frag";
const STRUCT_SECRETS_231 = [
  KEY_A_231, KEY_B_231, PROXY_URL_231,
  "srh-user", "srh-pass", "srh-token", "srh-frag", "secret-path", "proxy231.invalid",
];

function makeUser(overrides = {}) {
  return {
    entries: fixtureEntries(),
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    searchLogEnabled: true,
    ...overrides,
  };
}

async function openPanel(tag, state) {
  const view = await loadSection(`srh231-${tag}-${++tagSeq}`);
  const tree = await settle(view);
  return { view, tree };
}

function leafLabel(n) {
  return typeof n?.children?.[0] === "string" ? n.children[0].trim() : textOf(n).trim();
}

/** 浮层三件：面板/遮罩/关闭钮（数组形态，计数即断言面）。 */
function overlayOf(tree) {
  return {
    panels: byRole(tree, ROLE.searchLogDetailPanel),
    backdrops: byRole(tree, ROLE.searchLogDetailBackdrop),
    closes: byRole(tree, ROLE.searchLogDetailClose),
  };
}

/** 打开第 rowIdx 行「详情」，返回 { view, tree(开后), rowsBefore(开行集), btn }。 */
async function openDetail(view, tree, rowIdx = 0) {
  const rows = byRole(tree, ROLE.searchLogRow);
  const rowsBefore = rows.map((r) => r.props["data-record-id"]);
  const btn = byRole(rows[rowIdx], ROLE.searchLogDetail)[0];
  assert.ok(btn, `第 ${rowIdx + 1} 行「详情」按钮必须在场`);
  const after = await act(view, () => fire(btn, "onClick"));
  return { after, rowsBefore, btn };
}

/** 「返回」退役负钉：searchlog-back 格全树缺席（ROLE 注销后以字面串查询）＋无「返回」文案按钮。 */
function assertBackRetired(tree, label) {
  assert.equal(byRole(tree, "searchlog-back").length, 0, `${label}: searchlog-back 格必须全树缺席（#231 注销）`);
  const backBtns = allNodes(tree).filter((n) => n.type === "button" && leafLabel(n) === "返回");
  assert.equal(backBtns.length, 0, `${label}: 「返回」文案按钮必须全树缺席（#231 退役，冻结正字面改「搜索记录详情」）`);
}

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-A（#231 改版）：点行「详情」→ 浮层在场＋底层列表等值（核心反钉）
// 契约：SRH-005 ①（浮层骨架/aria 三件/data-record-id）＋③（role=dialog 遮罩同时 ≤1）；
// 验收 2a（底层 searchlog-list 与行集与打开前等值——旧「列表隐藏」正钉翻转）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-A（#231 改版）：点「详情」→ 浮层在场（role=dialog＋aria-modal＋aria-labelledby→「搜索记录详情」＋data-record-id 与行一致）＋遮罩在场＋底层列表与行集等值（核心反钉）＋「返回」全树缺席（Refs #231）", async () => {
  const logs = [
    {
      ts: 1_700_000_003_000,
      q: "浮层在场_三跳记录",
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "e-direct", name: "直连条目一", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "直连失败_合成", out: 1, ms: 12, path: "直连" },
        { entryId: "e-skip", name: "跳过条目二", type: "openai", code: SKIPPED_MIN_BUDGET, reason: "低于预算下限_合成", out: 0, ms: 0, path: "直连" },
        { entryId: "e-pool-esc", name: "池改道条目三", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
    {
      ts: 1_700_000_001_000,
      q: "第二行_失败记录",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 9,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: ENTRY_CODES.TIMEOUT, reason: "超时 9ms", out: 1, ms: 9, path: "直连" },
      ],
    },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });

  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-10-A", state);
    // 打开前基线：列表容器恰 1、行集 2
    assert.equal(byRole(tree, ROLE.searchLogList).length, 1, "前置：列表容器在场");
    const { after, rowsBefore } = await openDetail(view, tree, 0);

    // 浮层面板与遮罩在场（各恰 1）
    const { panels, backdrops, closes } = overlayOf(after);
    assert.equal(panels.length, 1, "浮层面板 searchlog-detail-panel 必须恰 1 枚");
    assert.equal(backdrops.length, 1, "遮罩容器 searchlog-detail-backdrop 必须恰 1 枚");
    assert.equal(closes.length, 1, "浮层关闭钮 searchlog-detail-close 必须恰 1 枚");
    const panel = panels[0];

    // aria 三件：role=dialog、aria-modal="true"、aria-labelledby→标题文案恰「搜索记录详情」
    assert.equal(panel.props.role, "dialog", "浮层面板必须 role=dialog");
    assert.equal(panel.props["aria-modal"], "true", "浮层面板必须 aria-modal=\"true\"");
    const titleId = panel.props["aria-labelledby"];
    assert.equal(typeof titleId, "string", "浮层面板必须携 aria-labelledby 指向标题节点");
    const titleNode = allNodes(after).find((n) => typeof n?.props?.id === "string" && n.props.id === titleId);
    assert.ok(titleNode, "aria-labelledby 指向的标题节点必须在场");
    assert.equal(textOf(titleNode).trim(), "搜索记录详情", "浮层标题冻结正字面必须恰「搜索记录详情」（#231 入册）");

    // data-record-id 与所点行一致（稳定定位不变）
    const rows = byRole(tree, ROLE.searchLogRow);
    assert.equal(panel.props["data-record-id"], rows[0].props["data-record-id"], "浮层 data-record-id 必须与所点行一致");

    // 弹层骨架复用既有模态族（复用优先直令，SRH-005 ①）：遮罩 .sc-confirm-backdrop、
    // 面板面 .sc-dialog（不得复用 .sc-confirm 固定近白表面）、关闭钮 .sc-confirm-close。
    const backdropCls = String(backdrops[0].props.className || "").split(/\s+/);
    assert.ok(backdropCls.includes("sc-confirm-backdrop"), "遮罩必须复用 sc-confirm-backdrop 族（#231 ①）");
    const panelCls = String(panel.props.className || "").split(/\s+/);
    assert.ok(panelCls.includes("sc-dialog"), "浮层面板面必须复用 sc-dialog 族（#231 ①）");
    assert.equal(panelCls.includes("sc-confirm"), false, "浮层面板面不得复用 sc-confirm 固定近白表面（#231 ①：浮层内为主题感知面）");
    const closeCls = String(closes[0].props.className || "").split(/\s+/);
    assert.ok(closeCls.includes("sc-confirm-close"), "关闭钮必须复用 sc-confirm-close 族（#231 ①）");

    // 核心反钉（验收 2a，旧「列表隐藏」正钉翻转）：底层列表容器与行集与打开前等值
    assert.equal(byRole(after, ROLE.searchLogList).length, 1, "浮层打开后底层列表容器必须仍在场（不被替换，#231 核心反钉）");
    assert.deepEqual(
      byRole(after, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
      rowsBefore,
      "浮层打开后底层行集必须与打开前等值（#231 核心反钉）",
    );

    // 与清空确认模态不叠合（#231 ③ 负钉）：searchlog 区 role=dialog 遮罩同时 ≤1
    const dialogCount = allNodes(after).filter((n) => n?.props?.role === "dialog" || n?.props?.role === "alertdialog").length;
    assert.ok(dialogCount <= 1, `searchlog 区 role=dialog 遮罩同时必须 ≤1（实得 ${dialogCount}）`);

    // 「返回」钮全树缺席（#231 退役负钉）
    assertBackRetired(after, "浮层在场态");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-B（#231 改版）：浮层内容逐字段等值钉（素材与断言搬自 218 文件旧
// O-SRH-005-10——O-SRH-005-10 等值语义继承：每型跳每字段各断言，注入错值须能杀，#176 口径）
// ＋内容序 DOM 钉（SRH-005 ①：标题→元信息徽标行→查询全文→逐跳行）＋结构层隐私负扫。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-B（#231 改版）：浮层内容=存储记录全貌逐字段等值零换算（时刻/终态/总耗时徽标、查询全文=存储 q 原样、三型跳逐字段值等值＋内容序 DOM 钉＋结构层隐私负扫）（Refs #231）", async (t) => {
  // 素材（搬自 218 文件旧 O-SRH-005-10，e9a3c6d 修订）：首记录 3 跳=成功跳＋失败跳＋跳过跳
  // 三型齐备，含池位次与改道腿。
  const logs = [
    {
      ts: 1_700_000_003_000,
      q: "详情三跳_池改道",
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "e-direct", name: "直连条目一", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "直连失败_合成", out: 1, ms: 12, path: "直连" },
        { entryId: "e-skip", name: "跳过条目二", type: "openai", code: SKIPPED_MIN_BUDGET, reason: "低于预算下限_合成", out: 0, ms: 0, path: "直连" },
        { entryId: "e-pool-esc", name: "池改道条目三", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
    {
      ts: 1_700_000_001_000,
      q: "第二行_失败记录",
      end: CHAIN_CODES.UPSTREAM_FAILURES,
      ms: 9,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: ENTRY_CODES.TIMEOUT, reason: "超时 9ms", out: 1, ms: 9, path: "直连" },
      ],
    },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });

  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-10-B", state);
    const { after } = await openDetail(view, tree, 0);
    const detail = one(after, ROLE.searchLogDetailPanel);
    const nodesInDetail = allNodes(detail);

    // 内容序 DOM 钉（#231 ①）：标题 h2→元信息徽标行→查询全文→逐跳行
    const titleId = detail.props["aria-labelledby"];
    const titleNode = nodesInDetail.find((n) => typeof n?.props?.id === "string" && n.props.id === titleId);
    assert.ok(titleNode, "标题节点必须在浮层内");
    assert.ok(nodesInDetail.indexOf(titleNode) >= 0, "标题节点必须在浮层容器内");

    // 元信息徽标行：时刻/终态/总耗时（auto 宽，保持徽标族=完整信息面，#231 ①）
    const detailText = textOf(detail);
    const expectedTsLabel = new Date(1_700_000_003_000).toISOString().replace("T", " ").slice(0, 19) + "Z";
    assert.ok(detailText.includes(expectedTsLabel), "浮层时刻必须为存储 ts 的渲染值");
    const endBadge = nodesInDetail.find((n) => n.props?.["data-end"] === "OK");
    assert.ok(endBadge, "浮层终态徽标（data-end=OK）在场");
    assert.ok(textOf(endBadge).includes("成功"), "终态徽标标签=成功（存储 end 码展示映射）");
    assert.ok(detailText.includes("总耗时 48ms"), "浮层总耗时=存储 ms 原值");
    const endIdx = nodesInDetail.indexOf(endBadge);

    // 查询全文=存储 q 原样（无补齐；标题节点之后）
    assert.ok(detailText.includes("查询：详情三跳_池改道"), "浮层查询全文=存储 q 原样（无补齐）");
    const queryNodeIdx = nodesInDetail.findIndex((n) => typeof n.children?.[0] === "string" && n.children[0].startsWith("查询："));
    assert.ok(queryNodeIdx > nodesInDetail.indexOf(titleNode), "查询全文必须后于标题（内容序 DOM 钉）");
    assert.ok(queryNodeIdx > endIdx, "查询全文必须后于元信息徽标行（内容序 DOM 钉）");

    // 逐跳 3 行（失败/跳过/成功三型齐备）逐字段值等值、每字段各自断言（#231 ①：markup 与
    // #226 版详情视图逐字段等值，零新判定零换算；漏型或漏字段不算钉，任一字段注入错值须杀死）。
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "浮层必须呈现该记录全部 3 个逐跳行");
    for (const hopNode of hopNodes) {
      assert.ok(nodesInDetail.indexOf(hopNode) > queryNodeIdx, "逐跳行必须后于查询全文（内容序 DOM 钉）");
    }

    const badgeTextsOf = (hopNode) =>
      allNodes(hopNode)
        .filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-type-badge"))
        .map((n) => textOf(n));
    const nameTextOf = (hopNode) => {
      const cell = allNodes(hopNode).find((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"));
      assert.ok(cell, "hop 行必须具条目名单元格");
      return textOf(cell);
    };
    const reasonTextsOf = (hopNode) =>
      allNodes(hopNode)
        .filter((n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-proxy-hint"))
        .map((n) => textOf(n));

    // hop1 失败型：条目名/type/code/reason 在场/ms/路径词/out 逐字段精确值
    assert.equal(nameTextOf(hopNodes[0]), "直连条目一", "hop1 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[0]),
      ["e-direct", "tavily", ENTRY_CODES.NETWORK, "直连", "12ms", "出站 1"],
      "hop1 徽标面精确值序列（entryId/type/code/路径词/ms/out——任一字段注入错值须被杀死）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[0]), ["直连失败_合成"], "hop1 reason 在场（失败跳）精确值");

    // hop2 跳过型：reason 在场（跳过跳）、out=0 原值（跳过=0）
    assert.equal(nameTextOf(hopNodes[1]), "跳过条目二", "hop2 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[1]),
      ["e-skip", "openai", SKIPPED_MIN_BUDGET, "直连", "0ms", "出站 0"],
      "hop2 徽标面精确值序列（跳过型：out=0 原值）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[1]), ["低于预算下限_合成"], "hop2 reason 在场（跳过跳）精确值");

    // hop3 成功型（池位次＋改道腿）：池位次「第 N/M 把」零换算；成功跳 reason 键不存在→零渲染
    assert.equal(nameTextOf(hopNodes[2]), "池改道条目三", "hop3 条目名精确值");
    assert.deepEqual(
      badgeTextsOf(hopNodes[2]),
      ["e-pool-esc", "openai", "OK", "经全局代理", "25ms", "出站 3", "第 2/3 把 key"],
      "hop3 徽标面精确值序列（成功型：池位次 N/M 零换算＋改道腿路径词＋code=OK）",
    );
    assert.deepEqual(reasonTextsOf(hopNodes[2]), [], "成功跳省略 reason：reason 键不存在→零渲染（存储封闭集成功本无 reason 键，浮层不新造）");

    // 结构层隐私负扫（承 218 文件旧 O-SRH-005-10 P1-3 纪律，SRH-002/Oracle §2/§8.1）：
    // 浮层态渲染树（props＋文本）与记录 JSON 负扫程序自有秘密；本用例以无秘密 q/name 运行。
    assertNoSecrets(t, detail, STRUCT_SECRETS_231, "O-SRH-005-10-B 浮层渲染树（props＋文本）");
    assertNoSecrets(t, JSON.stringify(detail), STRUCT_SECRETS_231, "O-SRH-005-10-B 浮层渲染树 JSON（键名面）");
    assertNoSecrets(t, state.user.searchLog, STRUCT_SECRETS_231, "O-SRH-005-10-B 记录 JSON");
    assertNoSecrets(t, JSON.stringify(state.user.searchLog), STRUCT_SECRETS_231, "O-SRH-005-10-B 记录 JSON 字符串");
    assertNoCredentialUserinfo(t, detail, "O-SRH-005-10-B 浮层 userinfo");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-C（#231 改版）：三关闭路 ×／点遮罩／Esc 逐一（验收 2a／#231 ②）——
// 任一路：浮层与遮罩节点均消失、列表原样；「返回」钮全树缺席负钉。
// Esc 派发沿确认弹窗既有用例做法（O-SRH-003-4 先例：dialog onKeyDown key=Escape），
// 并实证 preventDefault＋stopPropagation（#231 ②契约面）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-C（#231 改版）：三关闭路 ×／点遮罩／Esc 逐一触发——浮层与遮罩节点均消失、列表原样、「返回」全树缺席（Refs #231）", async () => {
  const closeModes = [
    {
      name: "点击 × 关闭钮",
      trigger: (t) => {
        fire(one(t, ROLE.searchLogDetailClose), "onClick");
      },
    },
    {
      name: "点击遮罩",
      trigger: (t) => {
        // 遮罩 onClick 挂遮罩容器自身（#231 ②）——backdrop 节点 fire click
        fire(one(t, ROLE.searchLogDetailBackdrop), "onClick", { stopPropagation() {}, preventDefault() {} });
      },
    },
    {
      name: "按 Escape 键",
      trigger: (t) => {
        // dialog 节点 onKeyDown（沿 onSearchLogConfirmKeyDown 先例）；preventDefault＋stopPropagation 实证
        const ev = fireEscape(one(t, ROLE.searchLogDetailPanel));
        assert.equal(ev.defaultPrevented, true, "Esc 必须 preventDefault（#231 ②）");
        assert.equal(ev.propagationStopped, true, "Esc 必须 stopPropagation（#231 ②）");
      },
    },
  ];

  const logs = [
    { ts: 1_700_000_002_000, q: "关闭路_成功记录", end: "OK", ms: 30, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 30, path: "直连" }] },
    { ts: 1_700_000_001_000, q: "关闭路_失败记录", end: CHAIN_CODES.UPSTREAM_FAILURES, ms: 9, hops: [{ entryId: "e2", name: "条目二", type: "bing", code: ENTRY_CODES.NETWORK, reason: "合成失败", out: 1, ms: 9, path: "直连" }] },
  ];

  for (const mode of closeModes) {
    const state = makeSettingsState({ user: makeUser({ searchLog: structuredClone(logs) }) });
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree } = await openPanel(`005-10-C-${mode.name}`, state);
      const { after, rowsBefore } = await openDetail(view, tree, 0);
      assert.equal(overlayOf(after).panels.length, 1, `${mode.name}: 前置——浮层必须打开`);

      const closed = await act(view, () => mode.trigger(after));

      // 浮层与遮罩节点均消失
      assert.equal(overlayOf(closed).panels.length, 0, `${mode.name}: 关闭后浮层面板必须消失`);
      assert.equal(overlayOf(closed).backdrops.length, 0, `${mode.name}: 关闭后遮罩节点必须消失`);
      // 列表原样
      assert.equal(byRole(closed, ROLE.searchLogList).length, 1, `${mode.name}: 关闭后列表容器原样在场`);
      assert.deepEqual(
        byRole(closed, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
        rowsBefore,
        `${mode.name}: 关闭后行集与打开前等值（列表原样）`,
      );
      // 「返回」钮全树缺席负钉
      assertBackRetired(closed, `${mode.name}关闭后`);
      // 关闭路纯局部态：零 mutate（describe 亦不得新增——打开/关闭全程仅初始 1 次）
      assert.equal(fetchStub.mutates().length, 0, `${mode.name}: 关闭路零 mutate`);
      assert.equal(fetchStub.describes().length, 1, `${mode.name}: 打开/关闭零额外 describe`);
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-D（#231 改版）：面板内点击不关闭（stopPropagation 钉，验收 2a）——
// 浮层面板节点 fire click，浮层仍在；stopPropagation 调用实证（#231 ②：浮层面板节点
// 点击必须 stopPropagation 不外溢，否则冒泡至遮罩容器 onClick 误关闭）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-D（#231 改版）：浮层面板内点击不关闭（stopPropagation 钉）——dialog 节点 fire click 后浮层与遮罩仍在、列表原样（Refs #231）", async () => {
  const logs = [
    { ts: 1_700_000_001_000, q: "面板内点击_记录", end: "OK", ms: 12, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 12, path: "直连" }] },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });
  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-10-D", state);
    const { after, rowsBefore } = await openDetail(view, tree, 0);
    assert.equal(overlayOf(after).panels.length, 1, "前置：浮层必须打开");

    const ev = {
      defaultPrevented: false,
      propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
    };
    const still = await act(view, () => fire(one(after, ROLE.searchLogDetailPanel), "onClick", ev));

    assert.equal(ev.propagationStopped, true, "浮层面板节点点击必须 stopPropagation（#231 ②，不外溢至遮罩）");
    assert.equal(overlayOf(still).panels.length, 1, "面板内点击后浮层必须仍在（不关闭）");
    assert.equal(overlayOf(still).backdrops.length, 1, "面板内点击后遮罩必须仍在（不关闭）");
    assert.deepEqual(
      byRole(still, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
      rowsBefore,
      "面板内点击后底层列表原样",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-E（#231 目检再驳追补⑥）：窄窗布局纪律 inline 面——逐跳行容器 flexWrap:wrap
// ＋条目名 span 单行省略号收口（⑥a/⑥b；⑥c 面板零横滚归真实例台架 G10）。
// 根因（用户 desktop 非全屏窄窗实测截图实证，2026-12-04 第四轮再驳）：旧实现跳行无 wrap＋
// 条目名 span 裸 sc-card-name（其 CSS overflow-wrap:anywhere 被压缩到单字宽）→ 名称逐字竖排、
// 面板出横滚动条。假树教训入册：短 ID 素材测不出真实数据宽度——台架素材侧已同步补长
// entryId＋长归因码跳（scripts/visual-searchlog-231.mjs BENCH_LOGS）＋窄窗档 960×1400。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-E（#231 目检再驳追补⑥）：窄窗布局纪律 inline 面——逐跳行容器 flexWrap:wrap＋条目名 span 省略号收口五声明（矩阵全跳覆盖逐跳逐格断言，不许只钉首格）（Refs #231）", async () => {
  // 素材：与 O-SRH-005-10-B 同构三型跳齐备（失败/跳过/成功各一）——假树断言只钉 inline
  // 布局面（等值语义零动，⑥条：纯呈现层 inline 布局面修订），矩阵全跳逐格覆盖。
  const logs = [
    {
      ts: 1_700_000_003_000,
      q: "窄窗纪律_三跳记录",
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "e-direct", name: "直连条目一", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "直连失败_合成", out: 1, ms: 12, path: "直连" },
        { entryId: "e-skip", name: "跳过条目二", type: "openai", code: SKIPPED_MIN_BUDGET, reason: "低于预算下限_合成", out: 0, ms: 0, path: "直连" },
        { entryId: "e-pool-esc", name: "池改道条目三", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });

  await withEnv(state, async () => {
    const { view, tree } = await openPanel("005-10-E", state);
    const { after } = await openDetail(view, tree, 0);
    const detail = one(after, ROLE.searchLogDetailPanel);
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "素材三型跳（失败/跳过/成功）必须全渲染——矩阵全跳覆盖前提");

    for (const [i, hop] of hopNodes.entries()) {
      const tag = `hop ${i + 1}（${i === 0 ? "失败型" : i === 1 ? "跳过型" : "成功型"}）`;
      // ⑥a：逐跳行容器 inline flexWrap:"wrap"——宽度不足整行自然换行，禁横向溢出
      assert.equal(
        hop.props?.style?.flexWrap,
        "wrap",
        `${tag}: 跳行容器 inline 样式必须含 flexWrap:"wrap"（⑥a，实得 ${JSON.stringify(hop.props?.style?.flexWrap)}）`,
      );
      // ⑥b：条目名 span（跳行内唯一 sc-card-name 单元格）inline 收口五声明——
      // 单行省略号收口，压过 sc-card-name 的 overflow-wrap:anywhere 竖排路径
      const nameCells = allNodes(hop).filter(
        (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"),
      );
      assert.equal(nameCells.length, 1, `${tag}: 跳行必须恰 1 个条目名（sc-card-name）单元格`);
      const st = nameCells[0].props?.style ?? {};
      assert.equal(st.whiteSpace, "nowrap", `${tag}: 条目名 span whiteSpace 必须 nowrap（⑥b）`);
      assert.equal(st.overflow, "hidden", `${tag}: 条目名 span overflow 必须 hidden（⑥b）`);
      assert.equal(st.textOverflow, "ellipsis", `${tag}: 条目名 span textOverflow 必须 ellipsis（⑥b）`);
      assert.equal(st.flex, "0 1 auto", `${tag}: 条目名 span flex 必须 0 1 auto（⑥b）`);
      // minWidth 规格原文为数字 0——假树呈现数字 0 与字符串 "0" 并存（视实现书写），
      // 两形态等价钉（真实 DOM 数字 0→"0px" 同族）；非 0 值（如 "1px"/undefined）须杀。
      assert.ok(
        [0, "0", "0px"].includes(st.minWidth),
        `${tag}: 条目名 span minWidth 必须为 0（⑥b，实得 ${JSON.stringify(st.minWidth)}）`,
      );
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-11（#231 改版）：纯局部态钉（O-SRH-005-11 工具改挂浮层）——浮层打开全程
// describe 增量=0、mutate=0、无新 timer；关闭后行集一致（#231 ③继承）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-11（#231 改版）：浮层打开/停留/关闭全程纯局部态——describe/mutate 增量=0、零新 timer；关闭后行集一致（Refs #231）", async () => {
  const logs = [
    { ts: 1_700_000_002_000, q: "纯局部态_记录甲", end: "OK", ms: 20, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 20, path: "直连" }] },
    { ts: 1_700_000_001_000, q: "纯局部态_记录乙", end: "OK_EMPTY", ms: 8, hops: [] },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });
  let timerRegs = 0;
  const origSetTimeout = globalThis.setTimeout;
  const origSetInterval = globalThis.setInterval;
  globalThis.setTimeout = (...args) => { timerRegs += 1; return origSetTimeout(...args); };
  globalThis.setInterval = (...args) => { timerRegs += 1; return origSetInterval(...args); };
  try {
    await withEnv(state, async ({ fetchStub }) => {
      const { view, tree } = await openPanel("005-11", state);
      assert.equal(fetchStub.describes().length, 1);
      const rows = byRole(tree, ROLE.searchLogRow);
      assert.equal(rows.length, 2);
      const rowIdsBefore = rows.map((r) => r.props["data-record-id"]);

      const descBefore = fetchStub.describes().length;
      const mutBefore = fetchStub.mutates().length;
      const timerBefore = timerRegs;

      // 打开浮层（第 1 行）
      let t = await act(view, () => fire(byRole(rows[0], ROLE.searchLogDetail)[0], "onClick"));
      assert.equal(overlayOf(t).panels.length, 1, "浮层必须在场");
      // 停留（再沉降重渲染，浮层数据全部来自已加载投影）
      t = await settle(view, 4);
      assert.equal(overlayOf(t).panels.length, 1, "停留期间浮层持续在场");
      assert.equal(overlayOf(t).backdrops.length, 1, "停留期间遮罩持续在场");
      // 关闭（× 路）
      t = await act(view, () => fire(one(t, ROLE.searchLogDetailClose), "onClick"));

      assert.equal(fetchStub.describes().length, descBefore, "浮层打开/停留/关闭全程 describe 增量必须=0");
      assert.equal(fetchStub.mutates().length, mutBefore, "浮层打开/停留/关闭全程 mutate 必须=0");
      assert.equal(timerRegs, timerBefore, "浮层打开/停留/关闭全程零新 timer");
      assert.equal(overlayOf(t).panels.length, 0, "关闭后浮层不在场");
      assert.equal(overlayOf(t).backdrops.length, 0, "关闭后遮罩不在场");
      assert.deepEqual(
        byRole(t, ROLE.searchLogRow).map((r) => r.props["data-record-id"]),
        rowIdsBefore,
        "关闭后列表态恢复、行集与打开前一致",
      );
    });
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.setInterval = origSetInterval;
  }
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-12（#231 改版）：三刷新时刻（openPanel 重开/本面板成功保存/手动刷新）
// 浮层消失＋各恰 describe+1＋无残留遮罩（O-SRH-005-12 改版；#231 ③：searchLogDetailId
// 仍为面板局部态，三刷新时刻经既有 load() 收口点复位）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-12（#231 改版）：三刷新时刻（手动刷新/重开面板/本面板成功保存）浮层均消失、无残留遮罩且各恰 describe+1（Refs #231）", async () => {
  const makeState = () =>
    makeSettingsState({
      user: makeUser({
        searchLog: [
          { ts: 1_700_000_002_000, q: "刷新复位_记录甲", end: "OK", ms: 20, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 20, path: "直连" }] },
          { ts: 1_700_000_001_000, q: "刷新复位_记录乙", end: "OK_EMPTY", ms: 8, hops: [] },
        ],
      }),
    });

  // 1) 手动「刷新」：浮层打开态 → 刷新 → 浮层消失＋恰 describe+1＋无残留遮罩
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-refresh", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    let t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(overlayOf(t).panels.length, 1, "前置：浮层态打开");
    assert.equal(fetchStub.describes().length, 1);
    t = await act(view, () => fire(one(t, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "手动刷新必须恰 describe+1");
    assert.equal(overlayOf(t).panels.length, 0, "手动刷新必须令浮层消失（#231 ③复位）");
    assert.equal(overlayOf(t).backdrops.length, 0, "手动刷新后不得残留遮罩节点");
    assert.equal(byRole(t, ROLE.searchLogList).length, 1, "手动刷新后列表容器唯一");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 2, "列表态行集完整");
  });

  // 2) 重开面板（视图态不持久化：新装面板直接列表态起，无浮层无遮罩，初始 load 恰 describe+1）
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-open-a", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    const tA = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(overlayOf(tA).panels.length, 1, "前置：面板 A 浮层态打开");
    // 模拟重开面板（新装载=新会话，视图态不得跨面板持久化）
    const panelB = await openPanel("005-12-open-b", {});
    assert.equal(fetchStub.describes().length, 2, "重开面板时刻恰 describe+1（面板 B 初始 load）");
    assert.equal(overlayOf(panelB.tree).panels.length, 0, "重开面板必须列表态起（浮层不持久化，#231 ③）");
    assert.equal(overlayOf(panelB.tree).backdrops.length, 0, "重开面板不得残留遮罩节点");
    assert.equal(byRole(panelB.tree, ROLE.searchLogRow).length, 2, "面板 B 列表态行集完整");
  });

  // 3) 本面板成功保存（记录开关）→ load(true) → 浮层消失＋恰 describe+1＋无残留遮罩
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("005-12-save", {});
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    let t = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(overlayOf(t).panels.length, 1, "前置：浮层态打开");
    t = await act(view, () => fire(one(t, ROLE.searchLogEnabled), "onChange", { target: { checked: false }, currentTarget: { checked: false } }));
    assert.equal(fetchStub.mutates().length, 1, "开关保存必须发出 mutate");
    assert.equal(fetchStub.describes().length, 2, "本面板成功保存后必须恰 describe+1");
    assert.equal(overlayOf(t).panels.length, 0, "成功保存后必须令浮层消失（#231 ③复位）");
    assert.equal(overlayOf(t).backdrops.length, 0, "成功保存后不得残留遮罩节点");
    assert.equal(byRole(t, ROLE.searchLogList).length, 1, "保存后列表容器唯一");
    assert.equal(byRole(t, ROLE.searchLogRow).length, 2, "保存后列表态行集完整");
    assert.equal(one(t, ROLE.searchLogEnabled).props.checked, false, "开关保存态正确回显");
  });
});