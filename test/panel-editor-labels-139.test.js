// Issue #139（Refs #139）· 条目编辑器可见文案 + ARIA 呈现三钉（用户实见 0.3.1 构建截图）。
// ①启用开关补可见标签「启用本条目」，且 input aria-label 全句「启用 <name>」零动——可见标签与
//   无障碍名两面齐备（用户裁定推翻 V5-4 对本处的零文案豁免；卡片行开关 B-037 域零可见文案不受影响）；
// ②retry-help 问号=可展开内联说明（button 携 aria-expanded/aria-controls，fire click 展开
//   data-role="retry-help-disclosure" 段=RETRY_HELP_TEXT 全文四要素可见，再 fire 收起节点不渲染；
//   切条目/取消编辑器后收起；title 保留为增益）；
// ③.sc-editor-enabled 样式串规则在场（启用行独立一行、与重试行间距按编辑器既有 8px 系节奏）。
// 判定语义/默认值/写语义零变化——px 判定面与写语义钉承既有 #110/#120 测试，本文件不重复。
// 复用 test/helpers/settings-panel-v02.js 替身；全程零真实网络、零真实定时器、合成凭据。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  allNodes,
  byRole,
  fire,
  makeSettingsState,
  one,
  settle,
  act,
  withEnv,
  loadSection,
} from "./helpers/settings-panel-v02.js";

const DISCLOSURE_ROLE = "retry-help-disclosure";

async function openPanel(tag) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.children);
}

function visibleText(node) {
  return textOf(allNodes(node));
}

function editorNode(tree) {
  return one(tree, ROLE.editor);
}

/** 编辑态编辑器内启用开关（.sc-switch.sc-editor-enabled）包裹节点与三件套。 */
function editorSwitchParts(tree) {
  const wraps = allNodes(editorNode(tree)).filter((n) =>
    /(^|\s)sc-editor-enabled(\s|$)/.test(String((n.props ?? {}).className ?? "")),
  );
  assert.equal(wraps.length, 1, "编辑态编辑器内须恰有一枚启用开关（.sc-editor-enabled）");
  const kids = wraps[0].children ?? [];
  assert.equal(kids.length, 3, "开关须为 input+轨道+文字 三件套（#110 结构前提零回退）");
  const [input, track, label] = kids;
  assert.equal(input.props.className, "sc-switch-input", "三件套首位须为 input（相邻兄弟前提）");
  assert.equal(track.props.className, "sc-switch-track", "input 紧邻轨道");
  assert.equal(label.props.className, "sc-switch-label", "轨道后为文字 span（普通兄弟前提）");
  return { wrap: wraps[0], input: input.props, label };
}

async function openEditorFor(view, tree, entryId) {
  return act(view, () => fire(one(tree, ROLE.edit, { entryId }), "onClick"));
}

// ────────────────────────────────────────────────────────────────────────────────────────
// ① 启用开关可见标签「启用本条目」+ aria-label 全句两面齐备（Refs #139）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#139① 编辑器启用开关：可见标签=「启用本条目」，aria-label 全句「启用 <name>」零动", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-139-1");
    const t = await openEditorFor(view, tree, "exa-b");
    const { input, label } = editorSwitchParts(t);
    assert.equal(textOf(label), "启用本条目", "①：启用开关可见标签字面=「启用本条目」（Refs #139，用户裁定推翻 V5-4 此处豁免）");
    assert.equal(input["aria-label"], "启用 Exa 备用", "①：aria-label 全句「启用 <name>」零动（无障碍名面不回归）");
    assert.equal(input.role, "switch");
    // 卡片行开关域（B-037）零回退：非编辑态作用域仍零可见文案，aria-label 全句仍在。
    const card = one(tree, ROLE.card, { entryId: "bing-c" });
    const cardSwitch = allNodes(card).find((n) => String((n.props ?? {}).className ?? "").split(" ").includes("sc-switch")
      && !String((n.props ?? {}).className ?? "").includes("sc-editor-enabled")
      && !allNodes(n).some((x) => x !== n && String((x.props ?? {}).className ?? "").includes("sc-editor-enabled")));
    assert.ok(cardSwitch, "卡片行启用开关须在场");
    assert.equal(textOf(cardSwitch), "", "①边界：卡片行开关零可见文案（V5-4/B-037 域零动）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ② 问号=可展开内联说明：aria-expanded/aria-controls、展开四要素可见、再 fire 收起。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#139② retry-help：aria-expanded 初始 false→click 展开 disclosure（四要素全文可见）→再 click 收起不渲染", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-139-2");
    let t = await openEditorFor(view, tree, "exa-b");
    let help = one(t, ROLE.retryHelp, { entryId: "exa-b" });
    assert.equal(help.props["aria-expanded"], false, "②：初始 aria-expanded=false");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：初始不渲染 disclosure 节点");
    assert.ok(typeof help.props.title === "string" && help.props.title.length > 0, "②：title 保留为增益");
    assert.equal(help.props.title, help.props["aria-label"], "②：title 与无障碍名同串（全句不歧义）");
    // 展开
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onClick"));
    help = one(t, ROLE.retryHelp, { entryId: "exa-b" });
    assert.equal(help.props["aria-expanded"], true, "②：展开后 aria-expanded=true");
    const dis = byRole(t, DISCLOSURE_ROLE);
    assert.equal(dis.length, 1, "②：展开时 disclosure 节点恰一枚");
    assert.equal(dis[0].props.id, help.props["aria-controls"], "②：aria-controls 指向 disclosure 节点 id");
    const dtext = visibleText(dis[0]);
    assert.match(dtext, /自有代理[^。；]{0,10}优先/, "②要素1：自有代理优先");
    assert.match(dtext, /仅一次|重试一次/, "②要素2：仅一次");
    assert.match(dtext, /前提|已配置/, "②要素3：置备前提");
    assert.match(dtext, /(改道|重试|可见)/, "②要素4：逐事件可见");
    assert.equal(dtext, help.props["aria-label"], "②：disclosure 内容=RETRY_HELP_TEXT 全文（与无障碍名同串）");
    // 收起
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onClick"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：再 fire 收起——节点不渲染（非隐藏）");
    assert.equal(one(t, ROLE.retryHelp, { entryId: "exa-b" }).props["aria-expanded"], false, "②：收起后 aria-expanded 同步回 false");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ②续 生命周期：展开态是编辑器局部草稿态——切条目、取消编辑器后收起（不持久）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#139③ 展开态生命周期：切条目收起；取消编辑器后重开收起（零持久配置键）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-139-3");
    let t = await openEditorFor(view, tree, "exa-b");
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onClick"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 1, "前置：exa-b 编辑器内 disclosure 已展开");
    // 切条目：编辑 bing-c → 在编条目变化，disclosure 收起、新条目按钮 aria-expanded=false
    t = await openEditorFor(view, t, "bing-c");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：切条目后 disclosure 收起");
    assert.equal(one(t, ROLE.retryHelp, { entryId: "bing-c" }).props["aria-expanded"], false, "③：切条目后新条目按钮 aria-expanded=false");
    // 取消编辑器 → 编辑器关闭；重开 exa-b → 收起初态
    t = await openEditorFor(view, t, "exa-b");
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onClick"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 1, "前置：exa-b 再展开");
    t = await act(view, () => fire(one(t, ROLE.editorCancel), "onClick"));
    assert.equal(byRole(t, ROLE.editor).length, 0, "③：取消后编辑器关闭");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：取消后 disclosure 不渲染");
    t = await openEditorFor(view, t, "exa-b");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：重开同条目 disclosure 收起（取消≡丢弃展开态）");
    assert.equal(one(t, ROLE.retryHelp, { entryId: "exa-b" }).props["aria-expanded"], false, "③：重开后 aria-expanded=false");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ④ 样式串钉：.sc-editor-enabled 规则在场（启用行间距 8px 系，编辑器既有节奏；照样式串断言先例）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#139④ 样式串：.sc-editor-enabled 规则在场且走 8px 间距系（既有 token/节奏，零新数值发明）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { tree } = await openPanel("labels-139-4");
    const styleNode = allNodes(tree).find((n) => n.type === "style" && (n.props ?? {})["data-sc-style"] === "panel");
    assert.ok(styleNode, "面板样式节点须在场");
    const css = textOf(styleNode);
    const rule = css.match(/\.sc-editor-enabled\s*\{[^}]*\}/);
    assert.ok(rule, "④：.sc-editor-enabled 须有 CSS 规则（此前零规则致两开关行视觉粘连，Refs #139）");
    assert.match(rule[0], /margin-top:\s*8px/, "④：启用行独立一行——与重试行距在 14px 行距上补 8px（.sc-advanced > .sc-field 同档）");
  });
});
