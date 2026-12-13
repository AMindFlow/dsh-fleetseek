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
  openSearchLogList,
  one,
  byRole,
  allNodes,
  textOf,
} from "./helpers/settings-panel-v02.js";
import { ENTRY_CODES, CHAIN_CODES } from "./helpers/contract.js";
import { SKIPPED_MIN_BUDGET } from "../src/constants.js";
import { assertNoSecrets, assertNoCredentialUserinfo } from "./helpers/redact.js";
import { entrySource } from "./helpers/tooltip-copy-185.js";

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
// ⑧b（Refs #231 第七轮）：旧 #231「searchlog-back 退役负钉」随列表视图化翻转——searchlog-back
// 复活为视图返回钮（「← 返回」冻结字面，视图首行居左）。视图在场态恰 1；旧裸「返回」文案钮
// （无箭头，冻结正字面改「搜索记录详情」）仍退役缺席。
function assertBackPresent(tree, label) {
  assert.equal(byRole(tree, "searchlog-back").length, 1, `${label}: searchlog-back 视图返回钮必须恰 1（⑧b 复活，冻结字面「← 返回」）`);
  const backBtns = allNodes(tree).filter((n) => n.type === "button" && leafLabel(n) === "返回");
  assert.equal(backBtns.length, 0, `${label}: 旧裸「返回」文案按钮必须仍全树缺席（#231 退役，冻结正字面改「搜索记录详情」）`);
}

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-A（#231 改版）：点行「详情」→ 浮层在场＋底层列表等值（核心反钉）
// 契约：SRH-005 ①（浮层骨架/aria 三件/data-record-id）＋⑦c/⑦e（详情＋列表双层堆叠）；
// 验收 2a（底层 searchlog-list 与行集与打开前等值——旧「列表隐藏」正钉翻转）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-A（#231 改版 / #273 改名）：点「详情」→ 浮层在场（role=dialog＋aria-modal＋aria-labelledby→「调用记录详情」＋data-record-id 与行一致）＋遮罩在场＋底层列表与行集等值（核心反钉）＋「返回」全树缺席（Refs #231/#273）", async () => {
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
    const { view, tree: tree0 } = await openPanel("005-10-A", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开（详情浮层双层堆叠之底层）
    // 打开前基线：列表容器恰 1、行集 2
    assert.equal(byRole(tree, ROLE.searchLogList).length, 1, "前置：列表容器在场");
    const { after, rowsBefore } = await openDetail(view, tree, 0);

    // 浮层面板与遮罩在场（各恰 1）
    const { panels, backdrops, closes } = overlayOf(after);
    assert.equal(panels.length, 1, "浮层面板 searchlog-detail-panel 必须恰 1 枚");
    assert.equal(backdrops.length, 1, "遮罩容器 searchlog-detail-backdrop 必须恰 1 枚");
    assert.equal(closes.length, 1, "浮层关闭钮 searchlog-detail-close 必须恰 1 枚");
    const panel = panels[0];

    // aria 三件：role=dialog、aria-modal="true"、aria-labelledby→标题文案恰「调用记录详情」（SRH-010）
    assert.equal(panel.props.role, "dialog", "浮层面板必须 role=dialog");
    assert.equal(panel.props["aria-modal"], "true", "浮层面板必须 aria-modal=\"true\"");
    const titleId = panel.props["aria-labelledby"];
    assert.equal(typeof titleId, "string", "浮层面板必须携 aria-labelledby 指向标题节点");
    const titleNode = allNodes(after).find((n) => typeof n?.props?.id === "string" && n.props.id === titleId);
    assert.ok(titleNode, "aria-labelledby 指向的标题节点必须在场");
    assert.equal(textOf(titleNode).trim(), "调用记录详情", "浮层标题冻结正字面必须恰「调用记录详情」（SRH-010，Refs #273）");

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

    // ⑧b（Refs #231 第七轮）：列表去模态化——搜索记录视图非 dialog（整页替换设置页），
    // 仅详情浮层为 dialog → role=dialog 恰 1（旧 ⑦c/⑦e「恰 2（列表层＋详情层）」双层契约作废）。
    const dialogCount = allNodes(after).filter((n) => n?.props?.role === "dialog" || n?.props?.role === "alertdialog").length;
    assert.equal(dialogCount, 1, `⑧b：searchlog 区 role=dialog 必须恰 1（仅详情层；列表为视图非 dialog，实得 ${dialogCount}）`);

    // 「返回」钮全树缺席（#231 退役负钉）
    assertBackPresent(after, "浮层在场态");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-10-B（#231 改版）：浮层内容逐字段等值钉（素材与断言搬自 218 文件旧
// O-SRH-005-10——O-SRH-005-10 等值语义继承：每型跳每字段各断言，注入错值须能杀，#176 口径）
// ＋内容序 DOM 钉（SRH-005 ①：标题→元信息徽标行→查询全文→逐跳行）＋结构层隐私负扫。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-B（#231 改版 ⑦d）：浮层元信息徽标行（时刻/终态/总耗时）＋查询迁移（标题行右侧=存储 q 原样、「查询：」段退役）＋内容序 DOM 钉＋结构层隐私负扫（逐跳等值面迁 ⑦c 表格钉 O-SRH-005-14）（Refs #231）", async (t) => {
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
    const { view, tree: tree0 } = await openPanel("005-10-B", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开（详情浮层双层堆叠之底层）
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

    // ⑦d（Refs #231 第五轮返工）：查询全文自详情 body 移入详情标题行右侧
    //（data-role=searchlog-detail-query）——body 内旧「查询：」全文段退役；查询全文=存储 q 原样
    //（无补齐无前缀；marquee 机制面另钉 O-SRH-005-15）。
    const querySpan = one(after, ROLE.searchLogDetailQuery);
    assert.ok(allNodes(detail).includes(querySpan), "detail-query span 必须位于详情浮层内");
    assert.equal(textOf(querySpan).trim(), "详情三跳_池改道", "查询全文=存储 q 原样（⑦d 迁移，无补齐无前缀）");
    assert.equal(detailText.includes("查询："), false, "⑦d：body 内旧「查询：」全文段必须退役");

    // 内容序 DOM 钉（⑦d 改版）：标题先于元信息徽标行；元信息徽标行先于逐跳表格。
    //（查询居标题行右侧同行——其细粒度位次不入本钉。）
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "浮层必须呈现该记录全部 3 个逐跳行");
    for (const hopNode of hopNodes) {
      assert.ok(nodesInDetail.indexOf(hopNode) > endIdx, "逐跳行必须后于元信息徽标行（内容序 DOM 钉）");
    }

    // 逐跳字段等值面迁至 ⑦c 表格格钉（O-SRH-005-14：九列表头冻结序＋逐 <tr> 九 <td> 逐格字节
    // 等值）——⑦c 徽标行族退役，本格保留元信息徽标行＋查询迁移＋结构层隐私负扫。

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
      const { view, tree: tree0 } = await openPanel(`005-10-C-${mode.name}`, state);
      const tree = await openSearchLogList(view, tree0); // ⑦a：先开列表浮层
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
      assertBackPresent(closed, `${mode.name}关闭后`);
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
    const { view, tree: tree0 } = await openPanel("005-10-D", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开（详情浮层双层堆叠之底层）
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
// O-SRH-005-10-E（#231 ⑥ 翻转/⑦c）：徽标行族退役——hop 行＝原生 <tr> 表格形，全树零
// sc-key-slot-row；名 span 四件套 inline 在 <td> 内承接。
// ⑥ 格翻转依据（⑦c，Refs #231 第五轮返工）：逐跳区由徽标行族（.sc-key-slot-row inline 版）
// 退役为原生 <table>——⑥a（跳行容器 flexWrap:"wrap"）inline 钉格随徽标行族退役（表格承接
// 布局，表容器零横滚由台架 G10 实证）；⑥b 条目名收口四件套（nowrap/hidden/ellipsis/minWidth:0）
// 在 <td> 内继续承接（flex:"0 1 auto" 随 flex 行语境退役——td 由表格列宽约束）。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-10-E（#231 ⑥翻转/⑦c）：徽标行族退役——hop 行＝原生 <tr> 表格形＋全树零 sc-key-slot-row；名 span 四件套 inline 在 <td> 内承接（三型跳矩阵全跳覆盖）（Refs #231）", async () => {
  // 素材：与 O-SRH-005-10-B 同构三型跳齐备（失败/跳过/成功各一）——矩阵全跳逐格覆盖。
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
    const { view, tree: tree0 } = await openPanel("005-10-E", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开（详情浮层双层堆叠之底层）
    const { after } = await openDetail(view, tree, 0);
    const detail = one(after, ROLE.searchLogDetailPanel);
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "素材三型跳（失败/跳过/成功）必须全渲染——矩阵全跳覆盖前提");

    // ⑦c：hop 行迁移至原生 <tr>（元素级契约）；徽标行族全树退役负钉。
    assert.equal(byRole(detail, ROLE.searchLogTable).length, 1, "⑦c：searchlog-table 必须在场（原生表格承载逐跳区）");
    const slotRowNodes = allNodes(detail).filter(
      (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-key-slot-row"),
    );
    assert.equal(slotRowNodes.length, 0, "⑦c：徽标行族退役——详情浮层内 sc-key-slot-row 节点必须全树为零");

    for (const [i, hop] of hopNodes.entries()) {
      const tag = `hop ${i + 1}（${i === 0 ? "失败型" : i === 1 ? "跳过型" : "成功型"}）`;
      // ⑦c：data-role=searchlog-hop 迁移至 <tr>
      assert.equal(hop.type, "tr", `${tag}: hop 行必须为原生 <tr>（⑦c 迁移，实得 ${String(hop.type)}）`);
      // ⑥b 承接：条目名 span（tr 内唯一 sc-card-name）位于 <td> 内，四件套 inline 收口——
      // 单行省略号收口，压过 sc-card-name 的 overflow-wrap:anywhere 竖排路径。
      const nameCells = allNodes(hop).filter(
        (n) => typeof n?.props?.className === "string" && n.props.className.split(/\s+/).includes("sc-card-name"),
      );
      assert.equal(nameCells.length, 1, `${tag}: 跳行必须恰 1 个条目名（sc-card-name）span`);
      const nameSpan = nameCells[0];
      const tdHolder = allNodes(hop).find((n) => n.type === "td" && allNodes(n).includes(nameSpan));
      assert.ok(tdHolder, `${tag}: 条目名 span 必须位于 <td> 内承接（⑦c 表格化）`);
      const st = nameSpan.props?.style ?? {};
      assert.equal(st.whiteSpace, "nowrap", `${tag}: 条目名 span whiteSpace 必须 nowrap（⑥b 承接）`);
      assert.equal(st.overflow, "hidden", `${tag}: 条目名 span overflow 必须 hidden（⑥b 承接）`);
      assert.equal(st.textOverflow, "ellipsis", `${tag}: 条目名 span textOverflow 必须 ellipsis（⑥b 承接）`);
      // minWidth 规格原文为数字 0——假树呈现数字 0 与字符串 "0" 并存（视实现书写），
      // 两形态等价钉（真实 DOM 数字 0→"0px" 同族）；非 0 值（如 "1px"/undefined）须杀。
      assert.ok(
        [0, "0", "0px"].includes(st.minWidth),
        `${tag}: 条目名 span minWidth 必须为 0（⑥b 承接，实得 ${JSON.stringify(st.minWidth)}）`,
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
      const { view, tree: tree0 } = await openPanel("005-11", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开（详情浮层双层堆叠之底层）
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
    const { view, tree: tree0 } = await openPanel("005-12-refresh", {});
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开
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
    const { view, tree: tree0 } = await openPanel("005-12-open-a", {});
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开
    const row0 = byRole(tree, ROLE.searchLogRow)[0];
    const tA = await act(view, () => fire(byRole(row0, ROLE.searchLogDetail)[0], "onClick"));
    assert.equal(overlayOf(tA).panels.length, 1, "前置：面板 A 浮层态打开");
    // 模拟重开面板（新装载=新会话，视图态不得跨面板持久化）
    const panelB = await openPanel("005-12-open-b", {});
    assert.equal(fetchStub.describes().length, 2, "重开面板时刻恰 describe+1（面板 B 初始 load）");
    assert.equal(overlayOf(panelB.tree).panels.length, 0, "重开面板：详情浮层不得持久化（#231 ③/⑦a）");
    assert.equal(overlayOf(panelB.tree).backdrops.length, 0, "重开面板：不得残留详情遮罩节点");
    assert.equal(byRole(panelB.tree, ROLE.searchLogSection).length, 0, "⑦a：面板 B 未开列表浮层——section 不在场（非常驻）");
    assert.equal(byRole(panelB.tree, ROLE.searchLogOpen).length, 1, "⑦a：面板 B 入口钮常驻（标题行）");
    const treeB = await openSearchLogList(view, panelB.tree);
    assert.equal(byRole(treeB, ROLE.searchLogRow).length, 2, "面板 B 开层后列表态行集完整");
  });

  // 3) 本面板成功保存（记录开关）→ load(true) → 浮层消失＋恰 describe+1＋无残留遮罩
  await withEnv(makeState(), async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("005-12-save", {});
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开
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
// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-13（#231 ⑦b）：翻页格——每页 10 条（SEARCH_LOG_PAGE_SIZE=10）；首叶 10 行＋
// 「第 1 / 2 页」逐字＋prev disabled；next→末叶 6 行＋「第 2 / 2 页」＋next disabled；
// 10 条「第 1 / 1 页」双 disabled；零记录控件行整行缺席；load() 三刷新复位第 1 页。
// ─────────────────────────────────────────────────────────────────────────────────────────

function makePageLogs(n) {
  // 倒序 ts（首行=最新）；空 hops 记录（行渲染与 hop 无关，翻页只看行数切片）
  return Array.from({ length: n }, (_, i) => ({
    ts: 1_700_000_010_000 - i * 1000,
    q: `翻页素材_记录${i}`,
    end: i % 2 === 0 ? "OK" : "OK_EMPTY",
    ms: 5,
    hops: [],
  }));
}

test("O-SRH-005-13（#231 ⑦b）：翻页格——16 条素材首叶 10 行＋「第 1 / 2 页」＋prev disabled；next→6 行＋「第 2 / 2 页」＋next disabled；10 条「第 1 / 1 页」双 disabled；零记录控件行缺席；load() 复位第 1 页（Refs #231）", async () => {
  const indicatorText = (tree) => textOf(one(tree, ROLE.searchLogPageIndicator)).trim();

  // 16 条素材：首叶 10 行＋末叶 6 行（⑦f：素材 16 行→10＋6）
  await withEnv(makeSettingsState({ user: makeUser({ searchLog: makePageLogs(16) }) }), async ({ fetchStub }) => {
    const { view, tree: tree0 } = await openPanel("005-13-first", {});
    const tree = await openSearchLogList(view, tree0);
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 10, "⑦b：首叶行数必须=10（每页 10 条切片）");
    assert.equal(indicatorText(tree), "第 1 / 2 页", "⑦b：页码指示冻结形「第 1 / 2 页」逐字");
    assert.equal(one(tree, ROLE.searchLogPagePrev).props.disabled, true, "⑦b：首叶「上一页」disabled 属性必须在场（非仅视觉）");
    assert.equal(Boolean(one(tree, ROLE.searchLogPageNext).props.disabled), false, "⑦b：首叶「下一页」必须可用");

    // next→末叶：6 行＋「第 2 / 2 页」＋next disabled＋prev 可用
    const t2 = await act(view, () => fire(one(tree, ROLE.searchLogPageNext), "onClick"));
    assert.equal(byRole(t2, ROLE.searchLogRow).length, 6, "⑦b：次叶行数=16-10=6");
    assert.equal(indicatorText(t2), "第 2 / 2 页", "⑦b：次叶页码指示「第 2 / 2 页」逐字");
    assert.equal(one(t2, ROLE.searchLogPageNext).props.disabled, true, "⑦b：末叶「下一页」disabled 属性必须在场");
    assert.equal(Boolean(one(t2, ROLE.searchLogPagePrev).props.disabled), false, "⑦b：末叶「上一页」必须可用");

    // load() 复位：次叶手动刷新→回第 1 页（⑦b：searchLogPage 与 searchLogDetailId 同复位点）
    const t3 = await act(view, () => fire(one(t2, ROLE.searchLogRefresh), "onClick"));
    assert.equal(fetchStub.describes().length, 2, "⑦b：复位刷新恰 describe+1");
    assert.equal(indicatorText(t3), "第 1 / 2 页", "⑦b：load() 后必须复位第 1 页");
    assert.equal(byRole(t3, ROLE.searchLogRow).length, 10, "⑦b：复位后首叶 10 行");
  });

  // 10 条素材：单叶「第 1 / 1 页」双 disabled
  await withEnv(makeSettingsState({ user: makeUser({ searchLog: makePageLogs(10) }) }), async () => {
    const { view, tree: tree0 } = await openPanel("005-13-single", {});
    const tree = await openSearchLogList(view, tree0);
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 10, "10 条素材单叶全量");
    assert.equal(indicatorText(tree), "第 1 / 1 页", "⑦b：单叶指示「第 1 / 1 页」逐字");
    assert.equal(one(tree, ROLE.searchLogPagePrev).props.disabled, true, "⑦b：单叶 prev disabled");
    assert.equal(one(tree, ROLE.searchLogPageNext).props.disabled, true, "⑦b：单叶 next disabled");
  });

  // 零记录：控件行整行缺席（prev/indicator/next 全零）＋空态在场
  await withEnv(makeSettingsState({ user: makeUser({ searchLog: [] }) }), async () => {
    const { view, tree: tree0 } = await openPanel("005-13-empty", {});
    const tree = await openSearchLogList(view, tree0);
    assert.equal(byRole(tree, ROLE.searchLogPagePrev).length, 0, "⑦b：零记录翻页控件行整行缺席（prev）");
    assert.equal(byRole(tree, ROLE.searchLogPageIndicator).length, 0, "⑦b：零记录翻页控件行整行缺席（indicator）");
    assert.equal(byRole(tree, ROLE.searchLogPageNext).length, 0, "⑦b：零记录翻页控件行整行缺席（next）");
    assert.equal(byRole(tree, ROLE.searchLogRow).length, 0, "⑦b：零记录无行");
    assert.ok(one(tree, ROLE.searchLogEmpty), "⑦b：零记录空态提示在场");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-14（#231 ⑦c）：详情表格化等值面迁移矩阵——searchlog-table 在场；表头九列冻结序
// 逐字；每 <tr data-role=searchlog-hop> 九 <td> 逐格字节等值（数据列字段集＝原徽标字段集
// 逐字保持：entryId 原样/归因码原样/「12ms」形/「出站 N」含前缀/「第 N/M 把 key」原样/
// reason 原样全文；成功跳空 key/reason→「—」占位）。三型跳逐跳逐格。
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-14（#231 ⑦c）：详情表格化等值面迁移矩阵——表头九列冻结序逐字＋逐 <tr> 九 <td> 逐格字节等值（三型跳全矩阵，任一字段注入错值须杀死）（Refs #231）", async () => {
  // 素材：与 O-SRH-005-10-B 同构三型跳齐备（失败/跳过/成功各一）。
  const logs = [
    {
      ts: 1_700_000_003_000,
      q: "表格等值_三跳记录",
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
    const { view, tree: tree0 } = await openPanel("005-14", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开
    const { after } = await openDetail(view, tree, 0);
    const detail = one(after, ROLE.searchLogDetailPanel);

    // 表格承载：原生 <table>（元素级契约，⑦c）
    const table = one(after, ROLE.searchLogTable);
    assert.ok(allNodes(detail).includes(table), "searchlog-table 必须位于详情浮层内");
    assert.equal(table.type, "table", "⑦c：逐跳区必须为原生 <table>（实得 " + String(table.type) + "）");

    // 表头九列冻结序逐字（DOM 序钉）
    const thCells = allNodes(table).filter((n) => n.type === "th");
    assert.equal(thCells.length, 9, "⑦c：表头必须恰九列");
    assert.deepEqual(
      thCells.map((n) => textOf(n).trim()),
      ["条目名", "entryId", "类型", "归因码", "路径", "耗时", "出站", "key", "reason"],
      "⑦c：表头九列冻结序逐字（DOM 序钉——数据列字段集＝现徽标字段集逐字保持）",
    );

    // 逐 <tr> 九 <td> 逐格字节等值（三型跳全矩阵）
    const hopNodes = byRole(detail, ROLE.searchLogHop);
    assert.equal(hopNodes.length, 3, "三型跳必须全渲染");
    const expectedRows = [
      // hop1 失败型：reason 全文在场；key 空→「—」
      ["直连条目一", "e-direct", "tavily", ENTRY_CODES.NETWORK, "直连", "12ms", "出站 1", "—", "直连失败_合成"],
      // hop2 跳过型：out=0 原值；key 空→「—」
      ["跳过条目二", "e-skip", "openai", SKIPPED_MIN_BUDGET, "直连", "0ms", "出站 0", "—", "低于预算下限_合成"],
      // hop3 成功型：池位次「key 2/3」零换算（翻钉 Refs #292：NAM-008 key 量词「把」退役）；reason 空→「—」（既有空列同族占位）
      ["池改道条目三", "e-pool-esc", "openai", "OK", "经全局代理", "25ms", "出站 3", "key 2/3", "—"],
    ];
    for (const [i, hop] of hopNodes.entries()) {
      const tag = `hop ${i + 1}（${i === 0 ? "失败型" : i === 1 ? "跳过型" : "成功型"}）`;
      assert.equal(hop.type, "tr", `${tag}: 必须为原生 <tr>（⑦c 迁移）`);
      const tds = allNodes(hop).filter((n) => n.type === "td");
      assert.equal(tds.length, 9, `${tag}: 必须恰九 <td>（与表头九列对位）`);
      assert.deepEqual(
        tds.map((n) => textOf(n).trim()),
        expectedRows[i],
        `${tag}: 九格逐格字节等值（entryId 原样/归因码原样/「Nms」形/「出站 N」含前缀/「key N/M」原样/reason 全文——任一字段注入错值须杀死）`,
      );
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-15（#231 ⑦d）：查询 hover 循环滚动（marquee）机制面——detail-query span
// 静止态四件套（maxWidth 360px＋nowrap＋hidden＋ellipsis）；onMouseEnter/onMouseLeave
// 函数在场；初始零 inline animation；PANEL_CSS `@keyframes sc-marquee` 字节在案。
// （真实溢出触发/停复归由台架 G12 实机实证——假树无布局宽度。）
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-15（#231 ⑦d）：marquee 机制面——detail-query 静止态四件套（maxWidth 360px/nowrap/hidden/ellipsis）＋hover 函数在场＋初始零 inline animation＋PANEL_CSS @keyframes sc-marquee 字节在案（Refs #231）", async () => {
  const q = "marquee 素材_查询文本中等长度";
  const logs = [
    { ts: 1_700_000_001_000, q, end: "OK", ms: 10, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 10, path: "直连" }] },
  ];
  const state = makeSettingsState({ user: makeUser({ searchLog: logs }) });

  await withEnv(state, async () => {
    const { view, tree: tree0 } = await openPanel("005-15", state);
    const tree = await openSearchLogList(view, tree0); // ⑦a：列表浮层先开
    const { after } = await openDetail(view, tree, 0);
    const querySpan = one(after, ROLE.searchLogDetailQuery);
    const st = querySpan.props?.style ?? {};

    // 查询文本=存储 q 原样（⑦d：移入标题行右侧，无补齐无前缀）
    assert.equal(textOf(querySpan).trim(), q, "⑦d：query span 文本=存储 q 原样");
    // 静止态四件套：maxWidth 360px（规格字面；React 数字 360 与字符串 "360px" 假树并存等价钉）
    // ＋nowrap＋hidden＋ellipsis（超出部分静止 ellipsis，hover 才启动循环滚动）
    assert.ok(["360px", "360", 360].includes(st.maxWidth), `⑦d：maxWidth 必须 360px 族（实得 ${JSON.stringify(st.maxWidth)}）`);
    assert.equal(st.whiteSpace, "nowrap", "⑦d：whiteSpace 必须 nowrap");
    assert.equal(st.overflow, "hidden", "⑦d：overflow 必须 hidden");
    assert.equal(st.textOverflow, "ellipsis", "⑦d：textOverflow 必须 ellipsis");
    // hover 启停函数在场（onMouseEnter 测 scrollWidth>clientWidth 启/停＋复位）
    assert.equal(typeof querySpan.props.onMouseEnter, "function", "⑦d：onMouseEnter 必须在场（marquee 启动/复位入口）");
    assert.equal(typeof querySpan.props.onMouseLeave, "function", "⑦d：onMouseLeave 必须在场（marquee 停止入口）");
    // 初始零 inline animation（不溢出/未 hover＝无动画静态全文）
    assert.equal(st.animationName, undefined, `⑦d：初始 inline animationName 必须为零（实得 ${JSON.stringify(st.animationName)}）`);

    // PANEL_CSS `@keyframes sc-marquee` 字节在案（at-rule 非 class 选择器——O-SRH-005-7
    // class 级限制的在册扩注口径；名入列册 sc-marquee）
    const src = entrySource();
    assert.ok(src.includes("@keyframes sc-marquee"), "PANEL_CSS 必须含 @keyframes sc-marquee（⑦d 列册名逐字）");
    // ⑧c（Refs #231 第七轮）：marquee 时长分母 40→60（提速 150%）——源码字节钉 `overflow / 60`
    //（@keyframes 字节钉先例同风格）；行为面（实际时长比率 ±20%）归台架 G12 实测。
    assert.ok(src.includes("overflow / 60"), "⑧c：源码必须含 overflow / 60（marquee 时长分母 60，提速 150%）");
    assert.equal(src.includes("overflow / 40"), false, "⑧c：旧分母 overflow / 40 必须废止（被 60 取代）");
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// O-SRH-005-16（#231 ⑦e）：双层堆叠与分层关闭——详情＋列表双层在场；详情 inline zIndex
// 1010 于列表层 z-1000（sc-confirm-backdrop 族 token）之上；Esc 分层两段（详情在场→仅关
// 详情，列表层仍在；再 Esc→关列表层）；×/点遮罩各关各层不穿透。
// （Esc document 级兜底按分层序改判＋焦点回链两跳 activeElement data-role 由台架 G13
// 实机实证——假树无真实焦点；本格 Esc 经各层 dialog onKeyDown 派发，沿 ② 先例，列表层
// dialog 经遮罩子树 role=dialog 定位——模态族完全同构。）
// ─────────────────────────────────────────────────────────────────────────────────────────

test("O-SRH-005-16（⑧b 详情单层）：列表视图化——详情遮罩零 inline zIndex（家族默认 z-1000）；Esc 单段只关详情、视图无详情时 Esc 零动作；详情遮罩点击仅关详情；list-backdrop/list-close 锚退役零节点；searchlog-view/searchlog-back 在场（Refs #231 ⑦e/⑧b）", async () => {
  const logs = [
    { ts: 1_700_000_001_000, q: "详情单层_记录", end: "OK", ms: 10, hops: [{ entryId: "e1", name: "条目一", type: "tavily", code: "OK", out: 1, ms: 10, path: "直连" }] },
  ];
  const makeState2 = () => makeSettingsState({ user: makeUser({ searchLog: logs }) });

  // ── 视图在场＋锚退役＋详情单层＋Esc 单段 ──
  await withEnv(makeState2(), async () => {
    const { view, tree: tree0 } = await openPanel("005-16-single", {});
    const tree = await openSearchLogList(view, tree0);
    // ⑧b 视图在场钉：searchlog-view 视图根恰 1＋searchlog-back 视图返回钮恰 1。
    assert.equal(byRole(tree, ROLE.searchLogView).length, 1, "⑧b：searchlog-view 视图根必须恰 1");
    assert.equal(byRole(tree, ROLE.searchLogBack).length, 1, "⑧b：searchlog-back 视图返回钮必须恰 1");
    // ⑧b 锚退役负钉：列表遮罩/关闭钮锚全树零节点（模态族随去模态化退役）。
    assert.equal(byRole(tree, ROLE.searchLogListBackdrop).length, 0, "⑧b：searchlog-list-backdrop 锚必须全树零节点（列表去模态化退役）");
    assert.equal(byRole(tree, ROLE.searchLogListClose).length, 0, "⑧b：searchlog-list-close 锚必须全树零节点（× 钮随模态退役）");

    const { after } = await openDetail(view, tree, 0);
    // ⑧b 详情单层：仅详情浮层为 dialog（列表为视图非 dialog）；视图不被详情替换。
    assert.equal(overlayOf(after).panels.length, 1, "⑧b：详情层在场（单层）");
    assert.equal(overlayOf(after).backdrops.length, 1, "⑧b：详情遮罩在场");
    assert.equal(byRole(after, ROLE.searchLogView).length, 1, "⑧b：浮层态 searchlog-view 必须仍在（列表不被详情替换）");
    // ⑧b 叠层回归：详情遮罩零 inline zIndex（inline zIndex:1010 退役——⑦e 该句作废，家族默认 z-1000 回归）。
    const detailBackdropZ = one(after, ROLE.searchLogDetailBackdrop);
    assert.equal(detailBackdropZ.props?.style?.zIndex, undefined, `⑧b：详情遮罩必须零 inline zIndex（家族默认 z-1000，实得 ${JSON.stringify(detailBackdropZ.props?.style?.zIndex)}）`);
    assert.equal(byRole(after, ROLE.searchLogListBackdrop).length, 0, "⑧b：浮层态 searchlog-list-backdrop 必须仍零节点");

    // ⑧b Esc 单段：详情在场→仅关详情（视图仍在——视图非模态，Esc 不改视图）。
    const detailPanel = one(after, ROLE.searchLogDetailPanel);
    let ev1 = null;
    const t1 = await act(view, () => {
      ev1 = fireEscape(detailPanel);
    });
    assert.equal(ev1.defaultPrevented, true, "⑧b：Esc 必须 preventDefault（沿例）");
    assert.equal(overlayOf(t1).panels.length, 0, "⑧b：Esc 必须关详情层");
    assert.equal(overlayOf(t1).backdrops.length, 0, "⑧b：Esc 详情遮罩必须离场");
    assert.equal(byRole(t1, ROLE.searchLogView).length, 1, "⑧b：Esc 关详情后视图必须仍在（Esc 不改视图）");
    assert.equal(byRole(t1, ROLE.searchLogSection).length, 1, "⑧b：Esc 关详情后 section 必须仍在（视图未关）");

    // ⑧b 视图无详情时 Esc 零动作正钉：无详情在场→Esc 零动作（视图仍在，防误退）。
    //（⑧b：视图非模态——旧 ⑦ onSearchLogListKeyDown「列表浮层 Esc 关」处理随模态退役。此处钉
    //  「Esc 不改视图」契约：视图即便携 keydown 入口，Escape 亦不得关视图；无入口则零动作为
    //  结构保证——上方锚退役负钉已断言无列表遮罩/dialog 可关。）
    const viewNode = one(t1, ROLE.searchLogView);
    if (typeof viewNode.props.onKeyDown === "function") {
      const t2 = await act(view, () => fireEscape(viewNode));
      assert.equal(byRole(t2, ROLE.searchLogView).length, 1, "⑧b：视图无详情时 Esc 必须零动作（视图仍在，防误退）");
      assert.equal(byRole(t2, ROLE.searchLogSection).length, 1, "⑧b：视图无详情时 Esc 后 section 必须仍在");
    } else {
      // 视图无 keydown 入口——Esc 零动作为结构保证；锚退役负钉（无列表遮罩/dialog）封死该面。
      assert.equal(byRole(t1, ROLE.searchLogView).length, 1, "⑧b：视图仍在（无 Esc 关闭入口，零动作为结构保证）");
    }
  });

  // ── 详情遮罩点击仅关详情（不穿透——列表为视图，无列表遮罩可穿透） ──
  await withEnv(makeState2(), async () => {
    const { view, tree: tree0 } = await openPanel("005-16-backdrop", {});
    const tree = await openSearchLogList(view, tree0);
    const { after } = await openDetail(view, tree, 0);
    const t1 = await act(view, () => fire(one(after, ROLE.searchLogDetailBackdrop), "onClick", { stopPropagation() {}, preventDefault() {} }));
    assert.equal(overlayOf(t1).panels.length, 0, "⑧b：详情遮罩点击必须关详情层");
    assert.equal(byRole(t1, ROLE.searchLogView).length, 1, "⑧b：详情遮罩点击仅关详情（视图仍在）");
    assert.equal(byRole(t1, ROLE.searchLogSection).length, 1, "⑧b：详情遮罩点击后 section 必须仍在（视图未关）");
  });
});
