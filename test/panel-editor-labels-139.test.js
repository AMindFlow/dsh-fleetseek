// Issue #139 → #142（Refs #142）· 条目编辑器可见文案 + ARIA 呈现三钉（用户复验裁决 2026-11-30）。
// ①编辑器「启用本条目」开关行整行退役（#139 注①被 #142 推翻：与卡片行启用开关重复）——
//   编辑器内零 .sc-editor-enabled 节点、零「启用本条目」字面；卡片行开关（V5-4/B-037 零可见文案域）零动；
// ②retry-help 问号=hover/聚焦即现说明（#142 推翻 #139 注①的点击展开形态）——
//   onMouseEnter/onFocus 呈现 data-role="retry-help-disclosure"（内容=RETRY_HELP_TEXT 精简四要素、与无障碍名同串），
//   onMouseLeave/onBlur 收起不渲染；click 不再切换 disclosure；title 保留为增益；
// ③.sc-editor-enabled 样式规则随开关行退役（零残留）。
// 判定语义/默认值/写语义零变化——px 判定面与写语义钉承既有 #110/#120/#142 测试，本文件不重复。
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
// #185：DOM textContent 等价单遍文本（分行嵌套结构防重复计数）+ 常量层抽取（双层断言用）。
import { domText, helpConstantText } from "./helpers/tooltip-copy-185.js";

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

// #185（Refs #185）：气泡改「每句一行」嵌套结构（bubble→.sc-tip-line→strong）后，
// textOf(allNodes()) 会把嵌套文本重复计数——改 DOM textContent 等价单遍递归。
// 对旧平铺结构（气泡直接携全文串）两法逐字节同结果，既有断言原义承旧零翻案。
function visibleText(node) {
  return domText(node);
}

function editorNode(tree) {
  return one(tree, ROLE.editor);
}

async function openEditorFor(view, tree, entryId) {
  return act(view, () => fire(one(tree, ROLE.edit, { entryId }), "onClick"));
}

// ────────────────────────────────────────────────────────────────────────────────────────
// ① 启用开关行退役（Refs #142，推翻 #139 注①）：编辑器内零启用开关；卡片行开关域零动。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#142① 编辑器启用开关行退役：编辑器零 .sc-editor-enabled/零「启用本条目」；卡片行开关两面零动", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-142-1");
    const t = await openEditorFor(view, tree, "exa-b");
    const wraps = allNodes(editorNode(t)).filter((n) =>
      /(^|\s)sc-editor-enabled(\s|$)/.test(String((n.props ?? {}).className ?? "")),
    );
    assert.equal(wraps.length, 0, "①：编辑器内 .sc-editor-enabled 节点零枚（整行退役，Refs #142）");
    const editorText = visibleText(editorNode(t));
    assert.ok(!editorText.includes("启用本条目"), "①：「启用本条目」字面零残留");
    const switchWraps = allNodes(editorNode(t)).filter((n) => String((n.props ?? {}).className ?? "").split(" ").includes("sc-switch"));
    assert.equal(switchWraps.length, 0, "①：编辑器内零启用开关包裹（sc-switch 域随退役清零）");
    // 卡片行开关域（B-037/V5-4）零回退：仍在场、aria 全句、零可见文案。
    const card = one(t, ROLE.card, { entryId: "exa-b" });
    const cardInput = one(t, ROLE.enabled, { entryId: "exa-b" });
    assert.equal(cardInput.props["aria-label"], "启用 Exa 备用", "①边界：卡片行 aria-label 全句「启用 <name>」零动");
    assert.equal(cardInput.props.role, "switch");
    const cardSwitch = allNodes(card).find((n) => String((n.props ?? {}).className ?? "").split(" ").includes("sc-switch"));
    assert.ok(cardSwitch, "①边界：卡片行启用开关须在场");
    assert.equal(textOf(cardSwitch), "", "①边界：卡片行开关零可见文案（V5-4/B-037 域零动）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ② 问号=hover/聚焦呈现（Refs #142）：enter/focus 即现，leave/blur 收起；click 不切换；
//    内容=精简四要素全文（与无障碍名同串）；title 增益同串；零 aria-expanded 点击语义。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#142② retry-help：hover/聚焦呈现 disclosure（四要素全文=无障碍名同串），leave/blur 收起，click 不切换", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-142-2");
    let t = await openEditorFor(view, tree, "exa-b");
    let help = one(t, ROLE.retryHelp, { entryId: "exa-b" });
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：初始不渲染 disclosure 节点");
    // #148（round-3 翻钉）：原生 title 退役——用户复验实见原生悬浮窗与自定义 tooltip 重叠；
    // 全文唯一承载=aria-label（同串判据随迁 aria），title 属性零在场。
    assert.ok(help.props.title === undefined, "②（#148）：原生 title 零在场（与自定义 tooltip 重叠退役）");
    assert.ok(typeof help.props["aria-label"] === "string" && help.props["aria-label"].length > 0, "②：aria-label 全文承载（无障碍名不歧义）");
    assert.equal(help.props["aria-expanded"], undefined, "②：点击展开语义退役——零 aria-expanded 属性（Refs #142）");
    // hover 呈现
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onMouseEnter"));
    help = one(t, ROLE.retryHelp, { entryId: "exa-b" });
    const dis = byRole(t, DISCLOSURE_ROLE);
    assert.equal(dis.length, 1, "②：hover（onMouseEnter）disclosure 恰一枚");
    const dtext = visibleText(dis[0]);
    assert.match(dtext, /自有代理（含 PAC）或直连优先/, "②要素1：自有代理（含 PAC）或直连优先——#142 净室评审 P2-1 收紧字面钉");
    assert.match(dtext, /仅建连失败/, "②要素2：仅建连失败才改道（查询未发出前）");
    assert.match(dtext, /重试一次/, "②要素2b：经全局代理重试一次（仅一次）");
    assert.match(dtext, /全局代理[^。；]{0,8}已配置|未配置[^。；]{0,6}不改道/, "②要素3：全局代理需已配置");
    assert.match(dtext, /(改道|重试)[^。；]{0,12}可见/, "②要素4：每次改道在结果与诊断可见");
    assert.match(dtext, /关闭=仅当前路径/, "②要素5：关闭语义");
    assert.ok(!/总闸|默认开|升级/.test(dtext), "②：文案精简——零总闸句、零「升级」字样（Refs #142/#117）");
    assert.equal(dtext, help.props["aria-label"], "②：disclosure 内容=RETRY_HELP_TEXT 全文（与无障碍名同串）");
    // #185 双层断言——常量层：RETRY_HELP_TEXT 源文含 **加粗** 标记；渲染层：气泡 textContent 零标记残留
    // （加粗只落 <strong> 节点，剥标记后与无障碍名同串——上行等值判据随迁零破坏）。
    assert.match(helpConstantText("RETRY_HELP_TEXT"), /\*\*[^*]+\*\*/, "#185 常量层：RETRY_HELP_TEXT 须含 **加粗** markdown 标记");
    assert.ok(!dtext.includes("*"), `#185 渲染层：气泡文本零 markdown 残留：${dtext}`);
    assert.ok(!dtext.includes("\n"), "#185 渲染层：分行拼接零换行（DOM textContent 兼容红线）");
    // leave 收起
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onMouseLeave"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：onMouseLeave 收起——节点不渲染（非隐藏）");
    // 键盘聚焦同路
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onFocus"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 1, "②：onFocus 呈现（无 hover 环境的可达性同路）");
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onBlur"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：onBlur 收起");
    // click 不再切换（#142：click 语义整体退役——button 上不存在 onClick 回调，非「回调在但无效」）
    const helpAfter = one(t, ROLE.retryHelp, { entryId: "exa-b" });
    assert.equal(helpAfter.props.onClick, undefined, "②：button 无 onClick 回调（点击展开形态退役，Refs #142）");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "②：非 hover/非 focus 态 disclosure 不在场");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ②续 生命周期：呈现态是渲染局部态——切条目、取消编辑器后收起（零持久配置键）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#142③ 呈现态生命周期：切条目收起；取消编辑器后重开收起（零持久配置键）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("labels-142-3");
    let t = await openEditorFor(view, tree, "exa-b");
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onMouseEnter"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 1, "前置：exa-b 编辑器内 disclosure 已呈现");
    // 切条目：编辑 bing-c → 在编条目变化，呈现态退役
    t = await openEditorFor(view, t, "bing-c");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：切条目后 disclosure 收起");
    // 再呈现 → 取消编辑器 → 编辑器关闭、disclosure 不渲染；重开为收起初态
    t = await openEditorFor(view, t, "exa-b");
    t = await act(view, () => fire(one(t, ROLE.retryHelp, { entryId: "exa-b" }), "onMouseEnter"));
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 1, "前置：exa-b 再呈现");
    t = await act(view, () => fire(one(t, ROLE.editorCancel), "onClick"));
    assert.equal(byRole(t, ROLE.editor).length, 0, "③：取消后编辑器关闭");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：取消后 disclosure 不渲染");
    t = await openEditorFor(view, t, "exa-b");
    assert.equal(byRole(t, DISCLOSURE_ROLE).length, 0, "③：重开同条目 disclosure 收起初态");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ④ 样式串退役钉（Refs #142）：.sc-editor-enabled 规则随开关行整行退役，样式串零残留。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#142④ 样式串：.sc-editor-enabled 规则退役零残留（随 #139④ 开关行一并注销）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { tree } = await openPanel("labels-142-4");
    const styleNode = allNodes(tree).find((n) => n.type === "style" && (n.props ?? {})["data-sc-style"] === "panel");
    assert.ok(styleNode, "面板样式节点须在场");
    const css = textOf(styleNode);
    assert.ok(!css.includes(".sc-editor-enabled"), "④：.sc-editor-enabled 样式规则零残留（Refs #142 退役）");
  });
});
