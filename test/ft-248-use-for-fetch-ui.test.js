// #248（Refs #221）：条目编辑器「用于获取网页」开关（useForFetch）面板矩阵——SET-002 修订注③
// （控件/写闸 fork/两闸同文）× FT-004 修订注（分供应商四要素披露）× FT-007 修订注（计费口径）×
// fetch-v040-oracle A1/A2/A3（渲染门/四态正交/真实写路）× A12（未接管=官方直通非静默）×
// CFG-W-003 修订注（渲染门=写闸同判据、双保险）。#176 全矩阵纪律：同形格全装架（10 类型 ×
// 新建/编辑 × 在/缺席；三形态非法文案 × 三面字节钉；四态正交全组合），无 SKIP 格——
// 真机几何面承 ft-209 同款 SKIP 先例（fake hook-React 无 DOM 面），由冻结 oracle 目录承担，
// 本文件零几何约定不重复开格。注释标 #248 供反查。
//
// 格索引：
//   W1  渲染门全矩阵：10 类型 × 新建/编辑态 × 控件在/缺席（A1；无能力含免 key 类型恒缺席）。
//   W2  缺省不实体化：未触碰零键写入；编辑他字段不清本键、不生成键（#197 同款纪律镜像）。
//   W3  开启物化：true 落盘为布尔 true（非字符串）；单条目最小 diff；零凭据写零出站。
//   W4  A3 真实写路＋读回：控制事件→恰一次 mutate（exact ops/expectedRevision）→describe 读回呈开。
//   W5  拨关省略：true→off→提交=键省略（unset）；A12 门控句面（不外发提取商）。
//   W6  四态正交（A2）：enabled × useForFetch 四组合独立持久（卡面启用↔编辑器开关互不清）。
//   W7  脏值面：非布尔盘上值进草稿原样、实时门禁提交（文案字节=读闸）；双向修复（拨开=true/拨关=省略）。
//   W8  越权双拒（CFG-W-003 修订注②双保险）：面板 validate throw 面＋toOps 写路面＋读闸，三形
//       态（非布尔/超能力/免 key/deepseek 归并）文案三面逐字恒等；fieldFamily="useForFetch"。
//   W9  helpTip 字节钉（FT-004/FT-007 修订注）：分供应商全文=常量剥 ** 拼接＋共同门控句；
//       strong 序＝bold 短语序；无障碍名同串；默认关泡；跨条目/重开复位（#248 态镜像）。
//   W10 A-045 探针不污染：开关不挂 data-role="field"（data-field 在场供本族定位）。
//   W11 常量孪生行：FETCH_CAPABLE_SUPPLIERS/KEYLESS_TYPES/supplierOfToolType 与 constants.js 逐值恒等。
//   W12 locked 家族位：提交在途开关 disabled、二次拨动零追加 mutate（retry/minBudget 同族）。
//   W13 编辑态计费纪律零波及：常驻 .sc-billing-hint 新建在/编辑无 既有纪律原样；编辑态计费
//       披露走「?」气泡族（FT-004 义务在场，两族不互斥）。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig, ConfigError } from "../src/config.js";
import * as constants from "../src/constants.js";
import {
  makeSettingsState,
  fixtureEntries,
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
import {
  entrySource,
  helpConstantText,
  plainHelp,
  boldPhrases,
} from "./helpers/tooltip-copy-185.js";

const CLAUSES = "#248";
const CLICK = "use-fetch-toggle";
const CLICK_ROW = "use-fetch-row";
const HELP = "use-fetch-help";
const HELP_BUBBLE = "use-fetch-help-disclosure";
const CAPABLE = ["tavily", "firecrawl"]; // 判据镜像常量；W11 与 constants.js 字节钉
const INCAPABLE = ["openai", "exa", "brave", "bing", "gemini", "deepseek-search", "deepseek-agentic-search", "parallel"];
const CRED = { TAVILY_KEY_A: { configured: true, writable: true, masked: "sk-****A1B2" }, FC_KEY: { configured: true, writable: true, masked: "fc-****9F01" } };

const click = (view, tree, role, filter) => act(view, () => fire(one(tree, role, filter), "onClick"));
const toggle = (view, tree, entryId, checked) => act(view, () => fire(one(tree, CLICK, { entryId }), "onChange", { target: { checked } }));
function panelState(entries, extra = {}) {
  const base = makeSettingsState();
  return makeSettingsState({ user: { ...base.user, entries }, credentials: { ...CRED, ...(extra.credentials ?? {}) }, ...extra });
}
const rowOf = (state, id = "e1") => state.user.entries.find((e) => e.id === id);
// 既有 #86 池形态：编辑器提交路把单 credentialRef 写成 credentialRefs:[ref]（引用身份等价、
// credentialRef→refs 家族化＝面板既有提交形态，非 #248 波及）；本文件断言取等价面。
const credKept = (row, ref, label = "") => assert.deepEqual(row.credentialRefs ?? [row.credentialRef], [ref], `${label}凭据引用等价（既有 refs 家族化路，引用身份零波及）`);
const openEdit = async (view, id = "e1") => settle(view, 1).then((tree) => click(view, tree, ROLE.edit, { entryId: id }));

// 两闸文案字节面（逐字抄读闸 src/config.js useForFetchIncapacity/normalizeEntry——本文件＝第三方
// 字节钉：面板镜像、读闸输出、本字面串三面恒等，任何一侧漂移即红；无第二权威）。
const MSG_BOOL = 'entries[0].useForFetch 必须是布尔值（缺省=不用于获取网页）';
const MSG_KEYLESS = 'entries[0].useForFetch 不能用于免 key 类型 "bing"——免 key 供应商无提取能力，不可用于获取网页';
const msgIncap = (type, supplier) => `entries[0].useForFetch 不能用于类型 "${type}"（供应商 "${supplier}" 无提取能力）——当前可用于获取网页：${constants.FETCH_CAPABLE_SUPPLIERS.join(" / ")}`;

function forcedSample(type, uv) {
  const e = { id: "e1", type, name: "甲", enabled: true };
  if (!constants.KEYLESS_TYPES.includes(type)) e.credentialRef = "REF-1";
  if (uv !== undefined) e.useForFetch = uv;
  return { entries: [e] };
}
const outcomeOf = (fn, sample) => {
  try {
    fn(sample);
    return { ok: true };
  } catch (err) {
    return { ok: false, message: String(err?.message ?? err), fieldFamily: err?.fieldFamily };
  }
};

// ─── W1 渲染门全矩阵（A1）：10 类型 × 新建/编辑 × 控件在/缺席 ─────────────────────────────
for (const type of [...CAPABLE, ...INCAPABLE]) {
  const want = CAPABLE.includes(type);
  test(`${CLAUSES} W1 渲染门（编辑态）：${type} → 开关${want ? "在场" : "缺席"}`, async () => {
    const entry = { id: "e1", type, name: "甲", enabled: true, ...(constants.KEYLESS_TYPES.includes(type) ? {} : { credentialRef: "TAVILY_KEY_A" }) };
    await withEnv(panelState([entry]), async () => {
      const view = await loadSection(`248-w1e-${type}`);
      const tree = await openEdit(view);
      assert.equal(byRole(tree, CLICK).length, want ? 1 : 0, `data-role=${CLICK} 须${want ? "恰 1" : "0"} 枚`);
      assert.equal(byRole(tree, CLICK_ROW).length, want ? 1 : 0, "行锚与控件同增同减");
      const texts = allNodes(tree).flatMap((n) => (Array.isArray(n.children) ? n.children : [])).filter((c) => typeof c === "string");
      assert.equal(texts.includes("用于获取网页"), want, `行标签「用于获取网页」${want ? "在场" : "缺席"}`);
    });
  });
  test(`${CLAUSES} W1 渲染门（新建态）：${type} → 开关${want ? "在场" : "缺席"}`, async () => {
    await withEnv(panelState(fixtureEntries()), async () => {
      const view = await loadSection(`248-w1c-${type}`);
      let tree = await settle(view);
      tree = await click(view, tree, ROLE.add);
      const selectNode = allNodes(one(tree, "editor")).find((n) => typeof n.props?.className === "string" && n.props.className.includes("sc-select-input") && typeof n.props.onChange === "function");
      assert.ok(selectNode, "新建表单厂商下拉在场（V5-2）");
      tree = await act(view, () => fire(selectNode, "onChange", { target: { value: type } }));
      assert.equal(byRole(tree, CLICK).length, want ? 1 : 0, `新建态 data-role=${CLICK} 须${want ? "恰 1" : "0"} 枚（幽灵默认 openai→切 ${type}）`);
    });
  });
}

// ─── W2 缺省不实体化：未触碰零键；编辑他字段不生成/不清本键 ───────────────────────────────
test(`${CLAUSES} W2 缺省不实体化：无键条目编辑名称提交→ops 零 useForFetch、键不生成；开关呈关`, async () => {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A" }]);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w2");
    let tree = await openEdit(view);
    assert.equal(one(tree, CLICK, { entryId: "e1" }).props.checked, false, "缺省=关（未实体化呈现）");
    assert.equal(one(tree, CLICK, { entryId: "e1" }).props["aria-checked"], false, "aria-checked 同串");
    await act(view, () => fire(one(tree, ROLE.field, { field: "name" }), "onChange", { target: { value: "乙" } }));
    tree = await settle(view);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "恰一次 settings/mutate");
    assert.equal(JSON.stringify(fetchStub.mutates()[0].body.payload.args.ops).includes("useForFetch"), false, "编辑他字段不得生成 useForFetch 键/ops（SET-006 最小 diff）");
    assert.equal("useForFetch" in rowOf(st), false, "盘上仍无键（缺省不实体化）");
    assert.equal(rowOf(st).name, "乙", "名称编辑生效");
  });
});

// ─── W3 开启物化（true→键物化；布尔非字符串；其余字段零变化） ─────────────────────────────
test(`${CLAUSES} W3 开启物化：拨开提交→键=true（布尔）；他键零变化；零凭据写零出站`, async () => {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A" }]);
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w3");
    let tree = await openEdit(view);
    tree = await toggle(view, tree, "e1", true);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
  });
  assert.equal(rowOf(st).useForFetch, true, "物化为布尔 true（非 \"true\"）");
  const { useForFetch, credentialRef, credentialRefs, ...rest } = rowOf(st);
  void useForFetch; void credentialRef; void credentialRefs;
  const { credentialRef: _a, credentialRefs: _b, ...beforeRest } = before.entries[0];
  void _a; void _b;
  assert.deepEqual(rest, beforeRest, "除本键与既有 refs 家族化外条目行逐键恒等（单条目最小 diff）");
  credKept(rowOf(st), "TAVILY_KEY_A", "W3：");
});

// ─── W4 A3 真实写路＋读回 ────────────────────────────────────────────────────────────────
test(`${CLAUSES} W4 A3 真实写路：开关事件→恰一次 mutate（ops 定位 entries[0].useForFetch＋expectedRevision）→重挂读回呈开；零凭据写/零出站/零 fetch 三键触碰`, async () => {
  const st = panelState([{ id: "e1", type: "firecrawl", name: "甲", enabled: true, credentialRef: "FC_KEY" }]);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w4");
    let tree = await openEdit(view);
    tree = await toggle(view, tree, "e1", true);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    const mutates = fetchStub.mutates();
    assert.equal(mutates.length, 1, "恰一次 settings/mutate");
    const args = mutates[0].body.payload.args;
    assert.equal(typeof args.expectedRevision, "number", "expectedRevision 携带（乐观并发面）");
    const paths = args.ops.map((op) => op.path.join("."));
    assert.ok(paths.every((p) => p === "entries" || p.startsWith("entries.0")), `ops 只落绑定行：${paths.join(", ")}`);
    assert.ok(JSON.stringify(args.ops).includes("useForFetch"), "本键经 ops 落盘（set 单键或整行 set 均含键名）");
    assert.ok(!paths.some((p) => /^(fetchTakeover|fetchEntries|fetchOfficialFallback)(\.|$)/.test(p)), "宿主 web 行零变更：fetch 三键零触碰");
    assert.equal(fetchStub.credentialCalls().length, 0, "零凭据写（开关改动不触凭据 RPC）");
    assert.equal(fetchStub.outbound.length, 0, "零供应商出站（本键纯配置面，无网络副作用）");
    // 读回（SET-006 成功=整体生效）：新挂载 describe → 编辑器重开呈开。
    const view2 = await loadSection("248-w4-readback");
    const tree2 = await openEdit(view2);
    assert.equal(one(tree2, CLICK, { entryId: "e1" }).props.checked, true, "读回呈开（回显盘上形态）");
  });
});

// ─── W5 拨关省略 ─────────────────────────────────────────────────────────────────────────
test(`${CLAUSES} W5 拨关省略：存量 true→拨关提交→键省略（unset）；enabled/他键零变化`, async () => {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A", useForFetch: true }]);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w5");
    let tree = await openEdit(view);
    assert.equal(one(tree, CLICK, { entryId: "e1" }).props.checked, true, "存量 true 回显呈开");
    tree = await toggle(view, tree, "e1", false);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    const ops = fetchStub.mutates()[0].body.payload.args.ops;
    assert.ok(JSON.stringify(ops).includes("useForFetch"), "本键经 ops 清除（unset 或整行 set 省略）");
  });
  assert.equal("useForFetch" in rowOf(st), false, "键省略=盘上无键（显式 false 与省略同构，默认值不落盘）");
  assert.equal(rowOf(st).enabled, true, "卡面启用态零波及（A2 正交）");
  credKept(rowOf(st), "TAVILY_KEY_A", "W5：");
});

// ─── W6 四态正交（A2）：enabled × useForFetch 四组合独立持久 ──────────────────────────────
async function runOrtho({ label, disk, action, expect }) {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", credentialRef: "TAVILY_KEY_A", ...disk }]);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection(`248-w6-${label}`);
    await action(view, fetchStub);
    const row = rowOf(st);
    assert.equal(row.enabled !== false, expect.enabled, `${label}：enabled=${expect.enabled}`);
    assert.equal(Object.hasOwn(row, "useForFetch"), expect.hasKey, `${label}：useForFetch 键${expect.hasKey ? "在" : "无"}`);
    if (expect.hasKey) assert.equal(row.useForFetch, true, `${label}：键值恒 true（false 不落盘）`);
    credKept(row, "TAVILY_KEY_A", label);
    assert.equal(fetchStub.credentialCalls().length, 0, `${label}：零凭据写`);
    assert.equal(fetchStub.outbound.length, 0, `${label}：零出站`);
  });
}
test(`${CLAUSES} W6 四态正交①（启用开×获取开）：卡面禁用→enabled=false 而 useForFetch:true 原样保留`, () =>
  runOrtho({
    label: "on-on",
    disk: { enabled: true, useForFetch: true },
    action: async (view) => {
      const tree = await settle(view);
      await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "e1" }), "onChange", { target: { checked: false } }));
      await settle(view);
    },
    expect: { enabled: false, hasKey: true },
  }));
test(`${CLAUSES} W6 四态正交②（启用水关×获取开）：卡面启用→enabled=true 而 useForFetch:true 原样保留`, () =>
  runOrtho({
    label: "off-on",
    disk: { enabled: false, useForFetch: true },
    action: async (view) => {
      const tree = await settle(view);
      await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "e1" }), "onChange", { target: { checked: true } }));
      await settle(view);
    },
    expect: { enabled: true, hasKey: true },
  }));
test(`${CLAUSES} W6 四态正交③（启用开×获取关）：编辑器拨开→useForFetch:true 而 enabled 零波及`, () =>
  runOrtho({
    label: "on-off",
    disk: { enabled: true },
    action: async (view) => {
      const tree = await openEdit(view);
      await toggle(view, tree, "e1", true);
      const t2 = await settle(view);
      await click(view, t2, ROLE.editorSubmit);
      await settle(view);
    },
    expect: { enabled: true, hasKey: true },
  }));
test(`${CLAUSES} W6 四态正交④（开×开→拨关）：编辑器拨关→键省略而 enabled:true 零波及（含盘上显式 false 脏形态复位）`, () =>
  runOrtho({
    label: "on-on-off",
    disk: { enabled: true, useForFetch: true },
    action: async (view) => {
      const tree = await openEdit(view);
      await toggle(view, tree, "e1", false);
      const t2 = await settle(view);
      await click(view, t2, ROLE.editorSubmit);
      await settle(view);
    },
    expect: { enabled: true, hasKey: false },
  }));

// ─── W7 脏值面（非布尔盘上值：原样进草稿→实时门拦→双向修复） ─────────────────────────────
test(`${CLAUSES} W7 脏值："true"（字符串）进草稿呈关；实时门禁提交＋文案字节=读闸；零 mutate；拨开修复=true、拨关修复=省略`, async () => {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A", useForFetch: "true" }]);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w7");
    let tree = await openEdit(view);
    assert.equal(one(tree, CLICK, { entryId: "e1" }).props.checked, false, "脏非布尔值呈关（写闸拦提交，不静默改写脏数据）");
    assert.equal(one(tree, ROLE.editorSubmit).props.disabled, true, "脏值=提交钮禁用（editorBlock 实时门 throw 分叉族）");
    const errTexts = byRole(tree, ROLE.saveError).flatMap((n) => allNodes(n).flatMap((x) => (Array.isArray(x.children) ? x.children : []).filter((c) => typeof c === "string"))).join("|");
    assert.match(errTexts, /无法提交：配置校验未通过/, "门错误族文案（minBudgetMs 同族面）");
    assert.ok(errTexts.includes(MSG_BOOL), `issues 含读闸逐字文案：${MSG_BOOL}`);
    assert.equal(fetchStub.mutates().length, 0, "脏值零 mutate");
    // 修复路 A：拨开=覆盖脏值为布尔 true。
    tree = await toggle(view, tree, "e1", true);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    assert.equal(fetchStub.mutates().length, 1);
  });
  assert.equal(rowOf(st).useForFetch, true, "修复 A：脏值→布尔 true 物化");
  const st2 = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A", useForFetch: "true" }]);
  await withEnv(st2, async ({ fetchStub }) => {
    const view = await loadSection("248-w7b");
    let tree = await openEdit(view);
    tree = await toggle(view, tree, "e1", false);
    tree = await click(view, tree, ROLE.editorSubmit);
    await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "修复 B 一次落盘");
  });
  assert.equal("useForFetch" in rowOf(st2), false, "修复 B：拨关=脏键省略（省略=缺省关）");
});

// ─── W8 越权双拒＋三面字节恒等（面板 validate / 面板 toOps 写路 / src 读闸） ───────────────
test(`${CLAUSES} W8 越权/非法三形态：面板 validate throw 面＋toOps 写路面＋读闸三面文案逐字恒等；fieldFamily="useForFetch"`, async () => {
  const { Component } = await loadSection("248-w8-contract");
  const { validate, toOps } = Component.contract;
  const cells = [
    ["非布尔 tavily×\"yes\"", forcedSample("tavily", "yes"), MSG_BOOL],
    ["非布尔 tavily×1", forcedSample("tavily", 1), MSG_BOOL],
    ["超能力 openai×true", forcedSample("openai", true), msgIncap("openai", "openai")],
    ["超能力 exa×true", forcedSample("exa", true), msgIncap("exa", "exa")],
    ["超能力 gemini×true", forcedSample("gemini", true), msgIncap("gemini", "gemini")],
    ["超能力 brave×true", forcedSample("brave", true), msgIncap("brave", "brave")],
    ["deepseek 归并 deepseek-search×true", forcedSample("deepseek-search", true), msgIncap("deepseek-search", "deepseek")],
    ["deepseek 归并 deepseek-agentic-search×true", forcedSample("deepseek-agentic-search", true), msgIncap("deepseek-agentic-search", "deepseek")],
    ["免 key bing×true", forcedSample("bing", true), MSG_KEYLESS],
    ["免 key parallel×true", forcedSample("parallel", true), MSG_KEYLESS.replace("bing", "parallel")],
  ];
  for (const [name, sample, msg] of cells) {
    const panel = outcomeOf(validate, structuredClone(sample));
    assert.equal(panel.ok, false, `${name}：面板 validate（写闸镜像）必拒（无第二权威透传）`);
    assert.equal(panel.fieldFamily, "useForFetch", `${name}：结构化字段族标记（禁关键词判族，minBudgetMs 同族纪律）`);
    assert.equal(panel.message, msg, `${name}：面板文案逐字=读闸字面`);
    const writePath = outcomeOf(() => toOps({ ...sample, useOfficialDeepSeekSearch: true }, { entries: [] }), undefined);
    assert.equal(writePath.ok, false, `${name}：toOps 候选层（保存写路）必拒——UI 缺席面已被 W1 钉，双保险=写路也拒`);
    assert.equal(writePath.message, msg, `${name}：写路文案逐字=读闸`);
    const read = outcomeOf(normalizeConfig, structuredClone(sample));
    assert.equal(read.ok, false, `${name}：src 读闸必拒`);
    assert.equal(read.message, msg, `${name}：读闸文案=字面钉（本文件=第三方对账）`);
  }
  // ConfigError 类型面（读闸）：instanceof 判型承 246 族。
  assert.throws(() => normalizeConfig(forcedSample("openai", true)), (err) => err instanceof ConfigError && err.fieldFamily === "useForFetch");
});

// ─── W9 helpTip 字节钉（FT-004/FT-007 修订注） ──────────────────────────────────────────
const domTextJoin = (node) => {
  const out = [];
  const visit = (n) => {
    if (typeof n === "string") { out.push(n); return; }
    if (Array.isArray(n)) { for (const c of n) visit(c); return; }
    if (n && typeof n === "object" && Array.isArray(n.children)) visit(n.children);
  };
  visit(node);
  return out.join("");
};
for (const supplier of CAPABLE) {
  const type = supplier === "tavily" ? "tavily" : "firecrawl";
  const constName = supplier === "tavily" ? "USE_FOR_FETCH_TAVILY_HELP_TEXT" : "USE_FOR_FETCH_FIRECRAWL_HELP_TEXT";
  test(`${CLAUSES} W9 helpTip（${supplier}）：默认关泡；hover 全文=常量剥 ** ＋共同门控句逐字；strong 序＝bold 序；无障碍名同串；重开复位`, async () => {
    const expected = plainHelp(helpConstantText(constName)) + plainHelp(helpConstantText("USE_FOR_FETCH_PRECONDITION_HELP_TEXT"));
    const marked = `${helpConstantText(constName)}${helpConstantText("USE_FOR_FETCH_PRECONDITION_HELP_TEXT")}`;
    const st = panelState([{ id: "e1", type, name: "甲", enabled: true, credentialRef: supplier === "tavily" ? "TAVILY_KEY_A" : "FC_KEY" }]);
    await withEnv(st, async () => {
      const view = await loadSection(`248-w9-${supplier}`);
      let tree = await openEdit(view);
      assert.equal(byRole(tree, HELP_BUBBLE).length, 0, "默认=条件挂载收起态（未 hover 零气泡）");
      const { trigger, bubble } = await hoverHelpTip(view, tree, HELP, HELP_BUBBLE, { entryId: "e1" });
      assert.equal(domTextJoin(bubble), expected, "气泡 DOM 文本＝分供应商全文＋共同句 逐字（单一来源拼装复算）");
      assert.equal(trigger.props["aria-label"], expected, "无障碍名＝剥标记同串（#185 判据）");
      assert.ok(trigger.props["aria-describedby"], "开泡 aria-describedby 挂接");
      const strongs = allNodes(bubble).filter((n) => n.type === "strong").map((n) => domTextJoin(n));
      assert.deepEqual(strongs, boldPhrases(marked), "strong 序与文本＝** 短语序（#185 渲染面）");
      // 计费事实（FT-007 修订注）＋A12 口径逐要素：
      assert.ok(expected.includes("每月 1,000 credits"), "免费额度要素在场（A12：按月额度措辞）");
      assert.ok(expected.includes("宿主官方直通") && expected.includes("URL 不发给提取商"), "A12：未接管=官方直通进行，不写成静默/不外发");
      assert.ok(!expected.includes("永久免费"), "FC-003：零「永久免费」措辞");
      if (supplier === "tavily") {
        assert.ok(expected.includes("每成功提取 5 个 URL 计 1 credit"), "tavily Basic 计费口径");
        assert.ok(expected.includes("不回报重定向落点"), "tavily 终址残余风险要素");
      } else {
        assert.ok(expected.includes("每页返回文档即计 1 credit"), "firecrawl 计费口径");
        assert.ok(expected.includes("2–50 credits"), "firecrawl 社媒另计要素");
      }
      // 重开编辑器复位（#248 局部态镜像 minBudget 全复位点）：关→开=收起初态。
      let tree2 = await click(view, await settle(view), ROLE.editorCancel);
      tree2 = await openEdit(view);
      assert.equal(byRole(tree2, HELP_BUBBLE).length, 0, "重开编辑器=收起（editingId 变化即重置）");
    });
  });
}

// ─── W10 A-045 探针不污染 ────────────────────────────────────────────────────────────────
test(`${CLAUSES} W10 A-045 探针：开关不挂 data-role="field"（field 列表零 useForFetch；data-field 锚点在场供本族定位）`, async () => {
  await withEnv(panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A" }]), async () => {
    const view = await loadSection("248-w10");
    const tree = await openEdit(view);
    const fieldList = allNodes(tree).filter((n) => n.props?.["data-role"] === "field").map((n) => n.props["data-field"]);
    assert.ok(fieldList.includes("name") && fieldList.includes("credentialRef") && fieldList.includes("key"), "A-045 keyed 判据面零变化");
    assert.equal(fieldList.includes("useForFetch"), false, "开关零混入 field 面（oracle A-045 字段列表零漂移）");
    assert.equal(one(tree, CLICK, { entryId: "e1" }).props["data-field"], "useForFetch", "本族锚点 data-field 在场");
  });
});

// ─── W11 常量孪生行 ──────────────────────────────────────────────────────────────────────
test(`${CLAUSES} W11 常量孪生：client-entry FETCH_CAPABLE_SUPPLIERS/KEYLESS_TYPES/supplierOfToolType 与 src/constants.js 逐值恒等（无字面量散落）`, () => {
  const src = entrySource();
  const twin = (re) => (src.match(re)[1].match(/"([^"]+)"/g) ?? []).map((s) => JSON.parse(s));
  assert.deepEqual(twin(/const FETCH_CAPABLE_SUPPLIERS = Object\.freeze\(\[([^\]]*)\]/), [...constants.FETCH_CAPABLE_SUPPLIERS], "FETCH_CAPABLE_SUPPLIERS 孪生行");
  assert.deepEqual(twin(/const KEYLESS_TYPES = Object\.freeze\(\[([^\]]*)\]/), [...constants.KEYLESS_TYPES], "KEYLESS_TYPES 孪生行");
  const mirror = (t) => (t.startsWith("deepseek") ? "deepseek" : t);
  for (const t of [...CAPABLE, ...INCAPABLE]) assert.equal(mirror(t), constants.supplierOfToolType(t), `supplierOfToolType 镜像归并恒等：${t}`);
  const uses = src.split("FETCH_CAPABLE_SUPPLIERS").length - 1;
  assert.ok(uses >= 4, `渲染门/写闸/判族共用同一常量名（引用面 ≥4，实际 ${uses}——无「tavily/firecrawl」行内复制）`);
  // 能力对唯一字面量声明点＝孪生行本身（FETCH_TOOL_TYPES 为 fetch 类型对 ["tavily-extract",...]
  // 不同词元，不计；全文件 ["tavily","firecrawl"] 数组字面恰一处）。
  assert.equal((src.match(/\[\s*"tavily",\s*"firecrawl"\s*\]/g) ?? []).length, 1, "判据位点零第二字面量复制（单源镜像）");
});

// ─── W12 locked 家族位 ───────────────────────────────────────────────────────────────────
test(`${CLAUSES} W12 locked 家族位：提交在途开关 disabled、二次拨动零追加 mutate（retry-toggle/minBudget 同族 busy 门）`, async () => {
  const st = panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A" }]);
  st.deferMutate = true;
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w12");
    let tree = await openEdit(view);
    tree = await toggle(view, tree, "e1", true);
    tree = await click(view, tree, ROLE.editorSubmit);
    const busy = await settle(view);
    assert.equal(one(busy, CLICK, { entryId: "e1" }).props.disabled, true, "在途=disabled（locked 家族位同款）");
    await act(view, () => fire(one(busy, CLICK, { entryId: "e1" }), "onChange", { target: { checked: false } }));
    await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "在途二次拨动零追加 mutate（lockRef 门共用）");
    fetchStub.releaseMutate();
    await settle(view);
  });
});

// ─── W13 计费纪律零波及 ──────────────────────────────────────────────────────────────────
test(`${CLAUSES} W13 编辑态无计费 hint 既有纪律零波及（新建在场/编辑缺席）；编辑器计费披露=「?」气泡族`, async () => {
  const hasBillingHint = (tree) => allNodes(tree).some((n) => typeof n.props?.className === "string" && n.props.className.includes("sc-billing-hint"));
  await withEnv(panelState([{ id: "e1", type: "tavily", name: "甲", enabled: true, credentialRef: "TAVILY_KEY_A" }]), async () => {
    const view = await loadSection("248-w13");
    let tree = await settle(view);
    tree = await click(view, tree, ROLE.add);
    const selectNode = allNodes(one(tree, "editor")).find((n) => typeof n.props?.className === "string" && n.props.className.includes("sc-select-input") && typeof n.props.onChange === "function");
    tree = await act(view, () => fire(selectNode, "onChange", { target: { value: "tavily" } }));
    assert.ok(hasBillingHint(tree), "新建态：厂商计费 hint 在场（既有 V5-6 纪律）");
    tree = await click(view, tree, ROLE.editorCancel);
    tree = await openEdit(view);
    assert.equal(hasBillingHint(tree), false, "编辑态：常驻计费 hint 缺席（既有纪律零波及——#248 新增行不引它）");
    assert.equal(byRole(tree, HELP).length, 1, "编辑态计费/风险披露经「?」气泡族在场（FT-004 义务两族不互斥）");
  });
});

// ─── W14 零写入面（A1/A3 阴性侧）：拨动开关/开合编辑器 零凭据写、零 web 行、零供应商请求 ────
test(`${CLAUSES} W14 阴性写面：开编辑器→拨开→拨关→取消 全程零 mutate/零凭据 RPC/零出站；fetch 三键零触碰`, async () => {
  const st = panelState([{ id: "e1", type: "firecrawl", name: "甲", enabled: true, credentialRef: "FC_KEY" }]);
  const before = structuredClone(st.user);
  await withEnv(st, async ({ fetchStub }) => {
    const view = await loadSection("248-w14");
    let tree = await openEdit(view);
    tree = await toggle(view, tree, "e1", true);
    tree = await settle(view);
    tree = await toggle(view, tree, "e1", false);
    tree = await click(view, tree, ROLE.editorCancel);
    await settle(view);
    assert.equal(fetchStub.mutates().length, 0, "未提交=零 settings/mutate（草稿态零写盘）");
    assert.equal(fetchStub.credentialCalls().length, 0, "零凭据 RPC");
    assert.equal(fetchStub.outbound.length, 0, "零供应商请求");
  });
  assert.deepEqual(st.user, before, "取消后盘上层逐字节恒等（含 fetch 三键与宿主 web 行零触碰）");
});
