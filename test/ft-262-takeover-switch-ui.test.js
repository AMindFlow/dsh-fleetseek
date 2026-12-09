// #262（Refs #221）：卡面「接管网页获取」主开关（fetchTakeover）面板矩阵——SET-002 修订注③同族
// 三态纪律 × FT-003（缺省 false 不实体化/两步显式/插件不代写宿主 web 行）× D-FT9/FT-003 修订注
// （半开态=官方直通非报错）× A12（未接管不得写成静默——每格假态均写官方直通去向）× FT-004（披露
// 义务：卡面气泡供应商无关，计费细节在条目气泡）。用户 2026-12-08 截图直令（lead C 裁决）追加
// 布局钉（#264 用户 2026-12-09 目检直令翻正：接管行不再居官方行正下方，而是与「DeepSeek 官方 API
// 使用官方搜索」开关行同容器一行、官方在左接管在右——「紧跟下方」旧钉作废）；「回退超时（毫秒）」与
// 「直连握手超时」同容器一行。#176 同形格纪律：三态×三起点（缺省/显式 true/遗留显式 false）、位置/字节/
// helpTip/阴性面/locked/base 钉残余全装架；注释标 #262 供反查。
// 真机几何面（合并行视觉并排、窄容器换行）承 ft-209/ft-248 同款 SKIP 先例——fake hook-React 无
// DOM 面，由冻结 oracle 截图目录承担，本文件零几何约定不重复开格；三层组合的运行真闸归
// fetch-v040-oracle（本文件=视图侧不嵌套阴性钉）。
//
// 格索引：
//   V1  位置/字节/a11y：接管行与官方搜索行同容器一行（官方左·接管右，role 序强钉；#264 翻正，
//      「紧跟下方」旧钉作废）；标签字节=「接管网页获取」＝
//      docs/user/fetch-takeover.md §1 逐字（文档先行兑现钉）；aria-label 同串；合并行同容器钉。
//   V2  渲染门=常显：零条目在场开关照在（FT-003 主门全局，不依赖条目形态）。
//   V3  缺省=关不实体化：零触碰零键；缺省下拨关（防御格）零 ops 零 mutate。
//   V4  开启物化：ops 字节=[set fetchTakeover:true]＋expectedRevision 钉；读回呈开；重挂读回开。
//   V5  拨关落 false＋三态收敛（#275/候选②，Refs #270 翻正）：统一规则「拨关一律落 false」
//      （沿 searchLogEnabled「拨关写 false」先例）——on→off 落 fetchTakeover:false，其余键逐字节
//      不变；显式 true 拨关=set false；遗留显式 false 拨关防御格=零写、拨开=true、再拨关=set false。
//   V6  编辑他字段不清本键（official/条目启用两路）；V7 fetchEntries/fetchOfficialFallback
//      保留透传面阴性钉（面板写路永不产出二键；开→拨关→取消仅多 fetchTakeover:false，其余键逐字节恒等）。
//   V8  与搜索侧卡面开关正交（互不清、ops 面零耦合）。
//   V9  helpTip 字节钉：常量剥 **＝泡文本＝无障碍名同串；strong 序；入注册册；A12/三开门/
//      供应商无关要素字节；默认关泡；与 official 泡互不串台。
//   V10 卡面接管闸×条目「用于获取网页」闸不嵌套（视图侧阴性）。
//   V11 locked 家族位：在途 disabled、二次拨动零追加（deferMutate 手动释放，R-2 同款）。
//   V12 base 层显式 true 覆盖面（#275/候选②，Refs #270 翻正）：base 显式 true∧user 无键→回显开；
//      拨开零重复写；拨关=user 层落键 fetchTakeover:false 覆盖 base 显式 true，eff 投值关、重挂仍关、
//      写域仅此一键（旧 #262「诚实 unset 读回仍开」残余格作废）。
//   矩阵（#275/候选②，Refs #270，#176）：base（缺省/false/true）× user（缺省/false/true）×（拨开/拨关）
//      逐格逐字节写域钉（18 格全覆＋2 格显式 SKIP）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  one,
  byRole,
  allNodes,
  hoverHelpTip,
  ROLE,
} from "./helpers/settings-panel-v02.js";
import { opsOf } from "./helpers/settings-panel-v02.js";
import {
  entrySource,
  helpConstantText,
  tooltipRegistryNames,
  plainHelp,
  boldPhrases,
  domText,
  DEV_MARKER_RE,
} from "./helpers/tooltip-copy-185.js";

const CLAUSES = "#262";
const TOG = "takeover-toggle";
const HELP = "takeover-help";
const BUBBLE = "takeover-help-disclosure";
const WRAP = "network-timing-rows";
const WRAP264 = "official-takeover-rows"; // #264 官方搜索行＋接管行同行容器（官方左·接管右，network-timing-rows 同款家族）
const LABEL = "接管网页获取"; // docs/user/fetch-takeover.md §1 逐字字节（本文件第三方字节钉）
const CRED = { TAVILY_KEY_A: { configured: true, writable: true, masked: "sk-****A1B2" } };

const flip = (view, tree, checked) => act(view, () => fire(one(tree, TOG), "onChange", { target: { checked } }));
const roleSeq = (tree) => allNodes(tree).map((n) => n.props?.["data-role"]).filter(Boolean);
const swOf = (tree) => one(tree, TOG);
const openEdit = async (view, id = "tavily-a") => settle(view, 1).then((tree) => act(view, () => fire(one(tree, ROLE.edit, { entryId: id }), "onClick")));
const fetchPlanePaths = (calls) => calls.flatMap((c) => opsOf(c).map((op) => String(op.path[0])));

// ─── V1 位置/字节/a11y 钉 ───────────────────────────────────────────────────────────────
test(`${CLAUSES} V1 渲染+位置强钉：接管行与官方搜索行同容器同行（#264 官方左·接管右）；标签/无障碍名字节=文档逐字；回退超时与握手超时同容器`, async () => {
  const st = makeSettingsState();
  await withEnv(st, async () => {
    const view = await loadSection("262-v1");
    const tree = await settle(view);
    const sw = swOf(tree);
    assert.equal(sw.props["data-role"], TOG);
    assert.equal(sw.props["aria-label"], LABEL, "无障碍名=可见标签字节（official 行家族判据）");
    assert.equal(sw.props.role, "switch");
    assert.equal(sw.props.checked, false, "缺省=关（FT-003 默认 false，缺键投关）");
    assert.equal(sw.props["aria-checked"], false);
    // 行可见标签字节恰一枚（span.sc-switch-label）
    const labelSpans = allNodes(tree).filter((n) => n.type === "span" && n.props?.className === "sc-switch-label" && domText(n) === LABEL);
    assert.equal(labelSpans.length, 1, "「接管网页获取」可见标签恰一枚");
    // 文档先行兑现钉：docs/user/fetch-takeover.md §1 含同字节串（文档说有的控件此包真实造出）
    const doc = readFileSync(new URL("../docs/user/fetch-takeover.md", import.meta.url), "utf8");
    assert.ok(doc.includes(LABEL) && doc.includes("打开它不会替你改宿主的任何选择"), "文档 §1 第 2 步字面在场（本控件兑现文档口径）");
    // 位置强钉（#264 翻正，用户 2026-12-09 目检直令）：接管行与官方搜索行同合并行容器——
    // wrapper 直属子恰两枚 .sc-official-row，序=官方行在前（左）、接管行在后（右）；两开关之间
    // 仅官方行「?」锚点。旧 #262「接管行居官方行正下方」钉作废（整体移装入同行），role 序
    // 「官方在前」判据保留。
    const roles = roleSeq(tree);
    const iOff = roles.indexOf("official-toggle");
    const iTake = roles.indexOf(TOG);
    const iHelp = roles.indexOf("takeover-help");
    assert.ok(iOff >= 0 && iTake > iOff, "接管开关在场且在官方开关之后（role 序=官方在前）");
    assert.deepEqual(roles.slice(iOff + 1, iTake), ["official-help"], "两开关之间仅官方行「?」锚点——同行左右并排 role 序官方在前（#264；旧 #262「紧跟下方」钉作废）");
    assert.equal(roles[iTake + 1], "takeover-help", "接管行内开关后仅本行「?」锚点（行制式=official 行三段序）");
    // 同容器强钉：两行同为 #264 wrapper 直属子、行类零动、左右序=官方在左接管在右
    const wrap264 = one(tree, WRAP264);
    const rowKids = wrap264.children.filter((c) => c !== null && typeof c === "object");
    assert.equal(rowKids.length, 2, "同行容器直属子恰两枚开关行（一行双字段——network-timing-rows 同款家族）");
    assert.deepEqual(rowKids.map((r) => r.props.className), ["sc-official-row", "sc-official-row"], "两行行类=.sc-official-row 零动（复用零新类）");
    assert.ok(roleSeq(rowKids[0]).includes("official-toggle") && !roleSeq(rowKids[0]).includes(TOG), "首子=官方搜索行（左）");
    assert.ok(roleSeq(rowKids[1]).includes(TOG) && !roleSeq(rowKids[1]).includes("official-toggle"), "次子=接管行（右）");
    // 合并行同容器钉（lead C 裁决）：回退超时行＋握手超时行同 wrapper、行内序不变、后接全局代理
    const iWrap = roles.indexOf(WRAP);
    assert.ok(iHelp < iWrap, "接管行在网络计时合并行之前");
    const wrap = one(tree, WRAP);
    const wroles = roleSeq(wrap);
    assert.equal(wroles.filter((r) => r === "timeout").length, 1, "合并容器内回退超时行恰一");
    assert.equal(wroles.filter((r) => r === "handshake-timeout-row").length, 1, "合并容器内握手超时行恰一");
    assert.ok(wroles.indexOf("timeout") < wroles.indexOf("handshake-timeout-row"), "行内序=回退超时在前（既有文档序零动）");
    assert.ok(wroles.indexOf("timeout") < wroles.indexOf("timeout-help") && wroles.indexOf("timeout-help") < wroles.indexOf("handshake-timeout-row"), "「?」helpTip 原位保留于各自行内（不合并、标签不缩写——超时锚点在超时行容器内、握手行之前）");
    const wtext = allNodes(wrap).map((n) => domText(n)).join("​");
    assert.ok(wtext.includes("回退超时（毫秒）") && wtext.includes("直连握手超时"), "两行标签不缩写同容器在场");
    assert.ok(roles.indexOf("global-proxy-input") > iWrap, "全局代理四行区块在合并行之后（零触碰）");
  });
});

test(`${CLAUSES} V2 渲染门=常显：零条目在场接管开关照在（FT-003 主门全局，不依赖条目形态）`, async () => {
  const base = makeSettingsState();
  const st = makeSettingsState({ user: { useOfficialDeepSeekSearch: true, timeoutMs: 25000 } });
  assert.deepEqual(st.user.entries, undefined);
  await withEnv(st, async () => {
    const view = await loadSection("262-v2");
    const tree = await settle(view);
    assert.equal(swOf(tree).props["data-role"], TOG, "零条目=接管开关仍在场（与 useForFetch 能力门不同构）");
    void base;
  });
});

// ─── V3/V4/V5 三态写面 ─────────────────────────────────────────────────────────────────
test(`${CLAUSES} V3 缺省=关不实体化：零触碰零键落盘；缺省态拨关（防御格）零 ops 零 mutate`, async () => {
  const st = makeSettingsState();
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v3");
    let tree = await settle(view);
    assert.equal(st.user.fetchTakeover, undefined, "缺省层无 fetchTakeover 键（FT-003 缺省不补值）");
    tree = await flip(view, tree, false); // 防御格：checked=false 再拨 false
    assert.equal(fetchStub.mutates().length, 0, "缺省下拨关=意图未变化，零 ops 零写盘");
  });
  assert.deepEqual(st.user, before, "盘上零触碰（含 fetchTakeover 不落键）");
});

test(`${CLAUSES} V4 开启物化：ops 字节=[set fetchTakeover:true]＋expectedRevision=快照 revision；读回呈开；重挂读回开`, async () => {
  const st = makeSettingsState();
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v4");
    let tree = await settle(view);
    tree = await flip(view, tree, true);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 1, "恰一次 mutate");
    assert.deepEqual(opsOf(mutates[0]), [{ op: "set", path: ["fetchTakeover"], value: true }], "开启 ops 字节钉（仅此一键，值=true 布尔非字符串，零连带）");
    assert.equal(mutates[0].body.payload.args.expectedRevision, 3, "expectedRevision=describe 快照 revision（既有单写者管道零新面）");
    assert.ok(!fetchPlanePaths(fetchStub.mutates()).some((p) => p === "fetchEntries" || p === "fetchOfficialFallback"), "阴性面：写路零 fetch 保留键");
    assert.equal(swOf(tree).props.checked, true, "乐观+读回后呈开");
    assert.equal(swOf(tree).props["aria-checked"], true);
    void st;
    void before;
    // 重挂读回：第二实例 draftFrom 从盘上 true 投开
    const view2 = await loadSection("262-v4-remount");
    const tree2 = await settle(view2);
    assert.equal(swOf(tree2).props.checked, true, "roundtrip：拨开后重挂读回呈开（draftFrom 显式处理）");
  });
  assert.deepEqual(st.user, { ...before, fetchTakeover: true }, "其余键零波及，仅追加 fetchTakeover:true");
});

// #275/候选②，Refs #270：统一规则「拨关一律落 false（沿 searchLogEnabled 先例）」；与「拨开」及缺省不实体化保持正交。
test(`${CLAUSES} V5 拨关落 false＋三态收敛（#275/候选②，Refs #270）：on→off 落 false（其余键不变）；显式 true 拨关=set false；显式 false 防御拨关零写、拨开=true、拨关=false`, async () => {
  // A：缺省起步 on→off 仅落 fetchTakeover:false，其余键逐字节不变
  const stA = makeSettingsState();
  const beforeA = structuredClone(stA.user);
  await withEnv(stA, async ({ fetchStub }) => {
    const view = await loadSection("262-v5a");
    let tree = await settle(view);
    tree = await flip(view, tree, true);
    tree = await flip(view, tree, false);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 2);
    assert.deepEqual(opsOf(mutates[1]), [{ op: "set", path: ["fetchTakeover"], value: false }], "拨关 ops 字节=set false（#275/候选②，沿 searchLogEnabled 拨关写 false 先例）");
    assert.equal(swOf(tree).props.checked, false);
  });
  assert.deepEqual(stA.user, { ...beforeA, fetchTakeover: false }, "on→off 仅落 fetchTakeover:false，其余键逐字节恒等");
  // B：起点显式 true（他处写入），拨关=落键 false
  const stB = makeSettingsState({ user: { entries: undefined, useOfficialDeepSeekSearch: true, timeoutMs: 25000, fetchTakeover: true } });
  stB.user.entries = structuredClone(makeSettingsState().user.entries);
  await withEnv(stB, async ({ fetchStub }) => {
    const view = await loadSection("262-v5b");
    let tree = await settle(view);
    assert.equal(swOf(tree).props.checked, true, "盘上 true 回显开");
    tree = await flip(view, tree, false);
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["fetchTakeover"], value: false }]);
    assert.equal(swOf(tree).props.checked, false);
  });
  assert.equal(Object.hasOwn(stB.user, "fetchTakeover"), true, "拨关后 user 层显式保有 fetchTakeover:false");
  assert.equal(stB.user.fetchTakeover, false);
  // C：显式 false 起点——回显关；再拨关零写；拨开=true；拨关=set false
  const stC = makeSettingsState({ user: { ...structuredClone(makeSettingsState().user), fetchTakeover: false } });
  await withEnv(stC, async ({ fetchStub }) => {
    const view = await loadSection("262-v5c");
    let tree = await settle(view);
    assert.equal(swOf(tree).props.checked, false, "显式 false 回显关（=== true 投值判据）");
    tree = await flip(view, tree, false);
    assert.equal(fetchStub.mutates().length, 0, "显式 false 下再拨关=零 ops 零写（零重复写）");
    tree = await flip(view, tree, true);
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["fetchTakeover"], value: true }], "显式 false→拨开=set true 覆盖");
    tree = await flip(view, tree, false);
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [{ op: "set", path: ["fetchTakeover"], value: false }], "拨关=set false（#275/候选② 统一规则）");
    void tree;
  });
  assert.equal(stC.user.fetchTakeover, false);
});

// ─── V6/V7/V8 波及与阴性面 ─────────────────────────────────────────────────────────────
test(`${CLAUSES} V6 编辑他字段不清本键（official 开关/条目启用两路）；V8 与搜索侧卡面开关正交`, async () => {
  const st = makeSettingsState({ user: { ...structuredClone(makeSettingsState().user), fetchTakeover: true } });
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v6");
    let tree = await settle(view);
    // 路 1：官方搜索开关拨关——ops 仅 useOfficialDeepSeekSearch，fetchTakeover 零波及
    tree = await act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.deepEqual(opsOf(fetchStub.mutates().at(-1)), [{ op: "set", path: ["useOfficialDeepSeekSearch"], value: false }], "搜索侧开关 ops 零耦合接管键");
    assert.equal(st.user.fetchTakeover, true, "盘上接管键不被搜索侧保存清掉（toOps FETCH_CONFIG_KEYS unset 护栏）");
    assert.equal(swOf(tree).props.checked, true, "读回后接管开关仍呈开（V8 正交：搜索侧写不清接管态）");
    // 路 2：条目启用开关拨动——ops 仅条目路径
    tree = await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "tavily-a" }), "onChange", { target: { checked: false } }));
    assert.ok(fetchPlanePaths([fetchStub.mutates().at(-1)]).every((p) => p === "entries"), "条目保存 ops 仅 entries 路径");
    assert.equal(st.user.fetchTakeover, true);
    // V8 反向：接管拨关——ops 仅 fetchTakeover:false，不触搜索侧键（#275/候选②，Refs #270）
    tree = await flip(view, tree, false);
    assert.deepEqual(opsOf(fetchStub.mutates().at(-1)), [{ op: "set", path: ["fetchTakeover"], value: false }]);
    assert.equal(st.user.fetchTakeover, false);
    assert.equal(st.user.useOfficialDeepSeekSearch, false, "接管写不清官方搜索键（正交双向）");
    void tree;
  });
});

test(`${CLAUSES} V7 fetchEntries/fetchOfficialFallback 保留透传面阴性钉：接管写路零产出；开→拨关→编辑器取消其余键逐字节恒等（#275/候选②，Refs #270）`, async () => {
  const st = makeSettingsState({
    user: {
      ...structuredClone(makeSettingsState().user),
      fetchEntries: [{ id: "f1", type: "tavily-extract", name: "取甲", enabled: true, credentialRef: "TAVILY_KEY_A" }],
      fetchOfficialFallback: true,
    },
    credentials: { ...CRED },
  });
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v7");
    let tree = await settle(view);
    tree = await flip(view, tree, true);
    assert.deepEqual(opsOf(fetchStub.mutates()[0]), [{ op: "set", path: ["fetchTakeover"], value: true }], "接管写路仅顶层一键");
    tree = await flip(view, tree, false);
    assert.deepEqual(opsOf(fetchStub.mutates()[1]), [{ op: "set", path: ["fetchTakeover"], value: false }], "拨关落 false（#275/候选②）");
    // 编辑器开→关→取消：零 mutate、其余键逐字节恒等（含 fetch 保留键）
    tree = await openEdit(view);
    tree = await act(view, () => fire(one(tree, ROLE.editorCancel), "onClick"));
    await settle(view);
    assert.equal(fetchStub.mutates().length, 2, "编辑器开/关/取消零追加 mutate");
    assert.equal(fetchStub.outbound.length, 0, "零供应商出站");
    void tree;
  });
  assert.deepEqual(st.user, { ...before, fetchTakeover: false }, "on→拨关→取消全路径后仅落 fetchTakeover:false，其余键逐字节恒等（fetchEntries/fetchOfficialFallback 保留面零触碰，面板永不实体化二键）");
});

// ─── V9 helpTip 字节钉 ────────────────────────────────────────────────────────────────
test(`${CLAUSES} V9 helpTip 单一来源：常量剥 **=泡文本=无障碍名同串；strong 序；入注册册；A12/三层门/供应商无关字节要素；默认关泡；与 official 泡互不串台`, async () => {
  const constText = helpConstantText("TAKEOVER_HELP_TEXT");
  const expected = plainHelp(constText);
  assert.ok(tooltipRegistryNames().includes("TAKEOVER_HELP_TEXT"), "入 TOOLTIP_HELP_TEXTS 注册册（#185 防缺席矩阵）");
  assert.ok(!DEV_MARKER_RE.test(expected), "用户面零开发记号（#185）");
  // 文案要素字节（brief 三件套＋A12）：
  assert.ok(expected.includes("三层全真") && expected.includes("才会经第三方提取商出网"), "三层门关系字节钉");
  assert.ok(expected.includes("按宿主官方直通继续服务") && expected.includes("也不报错"), "半开=官方直通非报错（D-FT9；A12 不得写静默）");
  assert.ok(expected.includes("不区分供应商") && expected.includes("用于获取网页"), "供应商无关＋计费细节指路条目气泡");
  assert.ok(expected.includes("不会替你改宿主的选择"), "FT-003 插件不代写宿主 web 行口径");
  assert.ok(!expected.includes("静默"), "A12 红线：假态一律写官方直通去向，禁「静默」");
  const st = makeSettingsState();
  await withEnv(st, async () => {
    const view = await loadSection("262-v9");
    const tree = await settle(view);
    assert.equal(byRole(tree, BUBBLE).length, 0, "默认=条件挂载收起态");
    const { trigger, bubble, tree: tree2 } = await hoverHelpTip(view, tree, HELP, BUBBLE);
    assert.equal(domText(bubble), expected, "泡 DOM 文本＝常量剥 ** 同串（单一来源）");
    assert.equal(trigger.props["aria-label"], expected, "无障碍名=剥标记同串（#185）");
    assert.ok(trigger.props["aria-describedby"], "开泡 aria-describedby 挂接");
    const strongs = allNodes(bubble).filter((n) => n.type === "strong").map((n) => domText(n));
    assert.deepEqual(strongs, boldPhrases(constText), "strong 序与文本＝** 短语序（#185 渲染面）");
    assert.equal(byRole(tree2, "official-help-disclosure").length, 0, "official 泡未开——接管位点独立状态位互不串台");
  });
});

// ─── V10 视图侧不嵌套阴性钉 ────────────────────────────────────────────────────────────
test(`${CLAUSES} V10 卡面接管闸与条目「用于获取网页」能力闸不嵌套：接管关态编辑器能力控件照在、两闸写面零耦合（运行真闸归 fetch-v040-oracle）`, async () => {
  const st = makeSettingsState({
    user: { ...structuredClone(makeSettingsState().user), entries: [{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A", useForFetch: true }] },
    credentials: { ...CRED },
  });
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v10");
    let tree = await settle(view);
    assert.equal(swOf(tree).props.checked, false, "接管=关（盘上无键）");
    tree = await openEdit(view, "e1");
    assert.equal(one(tree, "use-fetch-toggle").props.checked, true, "接管关≠条目能力闸隐藏：useForFetch 控件照在照呈开（两闸独立，非嵌套）");
    tree = await act(view, () => fire(one(tree, ROLE.editorCancel), "onClick"));
    tree = await flip(view, tree, true);
    assert.deepEqual(opsOf(fetchStub.mutates().at(-1)), [{ op: "set", path: ["fetchTakeover"], value: true }], "接管写零触 entries 路径");
    assert.equal(st.user.entries[0].useForFetch, true, "接管开零改条目 useForFetch");
    void tree;
  });
});

// ─── V11 locked 家族位 ────────────────────────────────────────────────────────────────
test(`${CLAUSES} V11 locked 家族位：mutate 在途开关 disabled、二次拨动零追加（R-2 deferMutate 手动释放）`, async () => {
  const st = makeSettingsState({ deferMutate: true });
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v11");
    let tree = await settle(view);
    tree = await flip(view, tree, true);
    assert.equal(swOf(tree).props.disabled, true, "在途 disabled（official/retry 同族）");
    await act(view, () => {}); // 再沉降一次：保持 locked 窗口
    const locked = swOf(tree);
    if (typeof locked.props.onChange === "function") locked.props.onChange({ target: { checked: false } }); // lockRef 早退路径
    await settle(view);
    assert.equal(fetchStub.pendingMutates(), 1, "在途恰一枚 mutate");
    fetchStub.releaseMutate();
    tree = await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "在途期二次拨动零追加 mutate（lockRef.current 早退）");
    assert.equal(swOf(tree).props.checked, true, "释放读回呈开");
  });
});

// ─── V12 base 层显式 true 覆盖格（#275/候选②，Refs #270 翻正）──────────────────────────────────
test(`${CLAUSES} V12（#275/候选②，Refs #270）base 显式 true∧user 无键：回显开；拨开零重复写；拨关→user 层落 false、eff 投值关、重挂仍关、写域仅一键`, async () => {
  const st = makeSettingsState({ base: { fetchTakeover: true } });
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("262-v12");
    let tree = await settle(view);
    assert.equal(swOf(tree).props.checked, true, "base 有效值投开（effFetchTakeover：user 无键→读 base，hasOwn 优先家族判据）");
    tree = await flip(view, tree, true);
    assert.equal(fetchStub.mutates().length, 0, "有效已开再拨开=零 ops 零写（officialToggleChange 同款有效值对照防重复写）");
    assert.equal(Object.hasOwn(st.user, "fetchTakeover"), false, "拨开零重复写不落键");
    tree = await flip(view, tree, false);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 1, "拨关恰一次 mutate");
    assert.deepEqual(opsOf(mutates[0]), [{ op: "set", path: ["fetchTakeover"], value: false }], "拨关 ops 字节=[set fetchTakeover:false]（#275/候选②：显式 false 覆盖 base 显式 true）");
    assert.deepEqual(fetchPlanePaths(mutates), ["fetchTakeover"], "写域仅 fetchTakeover 一键（零连带 fetchEntries/fetchOfficialFallback/宿主 web 行）");
    assert.equal(swOf(tree).props.checked, false, "读回呈关：user 显式 false 覆盖 base 显式 true（eff 投值关）");
    assert.equal(swOf(tree).props["aria-checked"], false);
    // 防御再拨关：已投关后再次拨关零重复写
    tree = await flip(view, tree, false);
    assert.equal(fetchStub.mutates().length, 1, "覆盖生效后再次拨关=零重复写");
    // 重挂读回：第二实例从盘上 base:true + user:false 仍投关
    const view2 = await loadSection("262-v12-remount");
    const tree2 = await settle(view2);
    assert.equal(swOf(tree2).props.checked, false, "roundtrip：重挂读回仍呈关（user:false 稳定压住 base:true）");
    void tree;
  });
  assert.deepEqual(st.user, { ...before, fetchTakeover: false }, "user 层落键 fetchTakeover:false，其余键逐字节恒等");
  assert.deepEqual(st.base, { fetchTakeover: true }, "base 层只读不变");
});

// ─── #275/候选②（Refs #270/#176）全矩阵：base(缺省/false/true) × user(缺省/false/true) × (拨开/拨关) ─
test("#275/候选②（Refs #270）全矩阵：base 缺省/false/true × user 缺省/false/true × 拨开/拨关 逐格逐字节写域钉", async (t) => {
  const BASE_CASES = [
    { label: "base=缺省", base: {} },
    { label: "base=false", base: { fetchTakeover: false } },
    { label: "base=true", base: { fetchTakeover: true } },
  ];
  const USER_CASES = [
    { label: "user=缺省", patch: {} },
    { label: "user=false", patch: { fetchTakeover: false } },
    { label: "user=true", patch: { fetchTakeover: true } },
  ];
  const ACTIONS = [
    { label: "拨开", target: true },
    { label: "拨关", target: false },
  ];

  let idx = 0;
  for (const bCase of BASE_CASES) {
    for (const uCase of USER_CASES) {
      for (const actCase of ACTIONS) {
        const cellId = ++idx;
        await t.test(`#275/候选② 矩阵格 ${cellId}: ${bCase.label} ∧ ${uCase.label} → ${actCase.label}`, async () => {
          const baseObj = structuredClone(bCase.base);
          const baseUser = structuredClone(makeSettingsState().user);
          const st = makeSettingsState({
            base: baseObj,
            user: { ...baseUser, ...uCase.patch },
          });
          const before = structuredClone(st.user);
          const effBefore = (Object.hasOwn(uCase.patch, "fetchTakeover") ? uCase.patch.fetchTakeover : baseObj.fetchTakeover) === true;

          await withEnv(st, async ({ fetchStub }) => {
            const view = await loadSection(`275-m-${cellId}`);
            let tree = await settle(view);
            assert.equal(swOf(tree).props.checked, effBefore, `初始回显=${effBefore}`);
            assert.equal(swOf(tree).props["aria-checked"], effBefore);

            tree = await flip(view, tree, actCase.target);
            const mutates = fetchStub.mutates();
            if (effBefore === actCase.target) {
              assert.equal(mutates.length, 0, "有效态未变化=零 ops 零写盘（含缺省不实体化与零重复写）");
              assert.equal(swOf(tree).props.checked, effBefore);
              assert.deepEqual(st.user, before, "盘上 user 层逐字节恒等");
            } else {
              assert.equal(mutates.length, 1, "跨态切换=恰一次 mutate");
              assert.deepEqual(
                opsOf(mutates[0]),
                [{ op: "set", path: ["fetchTakeover"], value: actCase.target }],
                `ops 逐字节=[set fetchTakeover:${String(actCase.target)}]`,
              );
              assert.deepEqual(fetchPlanePaths(mutates), ["fetchTakeover"], "写域仅 fetchTakeover 一键，零波及他键与宿主 web 行");
              assert.equal(swOf(tree).props.checked, actCase.target, `读回=${actCase.target}`);
              assert.equal(swOf(tree).props["aria-checked"], actCase.target);
              assert.deepEqual(st.user, { ...before, fetchTakeover: actCase.target }, "user 层仅更新 fetchTakeover 布尔值，其余键逐字节恒等");
              assert.deepEqual(st.base, baseObj, "base 层只读不变");

              const view2 = await loadSection(`275-m-${cellId}-remount`);
              const tree2 = await settle(view2);
              assert.equal(swOf(tree2).props.checked, actCase.target, "重挂读回与生效态一致");
            }
          });
        });
      }
    }
  }

  await t.test("#275/候选② 矩阵未覆盖格①：脏值（非布尔）输入与写闸拦截", (st) => {
    st.skip("非布尔脏值（如 fetchTakeover:'x'）写闸拒收已由 test/ft-regression-sol87.test.js 覆盖；本 UI 矩阵限定合法缺省/false/true 三态（#275/候选②，Refs #270，#176）");
  });
  await t.test("#275/候选② 矩阵未覆盖格②：真机宿主 cordis configEditor base⊕user 实盘落盘与浏览器 DOM 渲染", (st) => {
    st.skip("fake hook-React 与内存替身不运行真实宿主 cordis configEditor YAML 落盘与真机 DOM，须由独立测试 profile 实机补证（#275/候选②，Refs #270，#176）");
  });
});
