// Issue #110（Refs #110）· 编辑器提交锁定态的开关承载钉。
//
// 行为规格源为实机探针目录（scripts/oracle-style-50.mjs 目录行，只读）：
//   A-025（SPC-011）：锁定态编辑器内须存在 `.sc-switch-input:disabled + .sc-switch-track` 形态；
//   A-034（SPC-017）：disabled 三档的开关档（轨道+文字 .5、cursor default）在提交在途窗内可采样；
//   A-058（SPC-014/017 v2）：busy 窗内取消同窗禁用，窗外取消可用。
// 本文件只钉其面板渲染树侧的结构事实：三件套相邻兄弟关系（CSS 相邻/普通兄弟选择器的结构前提）、
// 新建表单豁免、在途 disabled=true、释放后编辑器关闭且开关回归可用。样式数值面由实机探针验收。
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

async function openPanel(tag) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

async function step(view, tree, role, filter = {}, prop = "onClick", event = {}) {
  return act(view, () => fire(one(tree, role, filter), prop, event));
}

function editorNode(tree) {
  return one(tree, ROLE.editor);
}

/** 编辑器子树内的启用开关包裹节点（#139 起：可见标签「启用本条目」+ 无障碍名在 input aria-label 两面齐备）。 */
function editorSwitchWrap(tree) {
  const wraps = allNodes(editorNode(tree)).filter((n) => /(^|\s)sc-switch(\s|$)/.test(String((n.props ?? {}).className ?? "")));
  assert.equal(wraps.length, 1, "编辑态编辑器内须恰有一枚启用开关");
  return wraps[0];
}

function switchParts(wrap) {
  const kids = wrap.children ?? [];
  assert.equal(kids.length, 3, "开关须为 input+轨道+文字 三件套");
  const [input, track, label] = kids;
  // 相邻/普通兄弟结构前提：CSS 契约 `.sc-switch-input:disabled + .sc-switch-track`
  // 与 `.sc-switch-input:disabled ~ .sc-switch-label`（A-025/A-034 采样选择器）。
  assert.equal(input.props.className, "sc-switch-input", "三件套首位须为 input（相邻兄弟前提）");
  assert.equal(track.props.className, "sc-switch-track", "input 紧邻轨道");
  assert.equal(label.props.className, "sc-switch-label", "轨道后为文字（普通兄弟前提）");
  return { input: input.props, track: track.props, label };
}

test("#110 编辑态：启用开关三件套在场，无障碍名含条目名，可见标签=「启用本条目」（Refs #139），窗外非禁用", async () => {
  await withEnv(makeSettingsState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("locked-110-open");
    const t = await step(view, tree, ROLE.edit, { entryId: "exa-b" });
    const { input, track, label } = switchParts(editorSwitchWrap(t));
    assert.equal(input.role, "switch");
    assert.equal(input.disabled, false, "窗外（非 busy）开关可用");
    assert.equal(input.checked, one(t, ROLE.enabled, { entryId: "exa-b" }).props.checked, "编辑表单与卡片行开关勾选同源");
    assert.equal(String(input["aria-label"] || "").includes("Exa"), true, "无障碍名含条目身份");
    assert.equal(track["aria-hidden"], "true", "轨道纯装饰");
    // Refs #139（用户裁定推翻 V5-4 此处豁免）：编辑器启用开关补可见标签「启用本条目」——
    // 原「文字 span 零子节点」空标签钉废止，改钉字面；无障碍名全句（上一断言）零动。
    assert.deepEqual(label.children, ["启用本条目"], "文字 span 可见标签=「启用本条目」（Refs #139）");
    assert.equal(one(t, ROLE.editorCancel).props.disabled, false, "窗外取消可用（A-058 DOM 面）");
    assert.equal(fetchStub.mutates().length, 0, "开编辑器零写入");
  });
});

test("#110 新建表单豁免：新增表单内不渲染启用开关（无持久条目，离散提交无从落笔）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("locked-110-create");
    const t = await step(view, tree, ROLE.add);
    const wraps = allNodes(editorNode(t)).filter((n) => (n.props ?? {}).className === "sc-switch");
    assert.equal(wraps.length, 0, "新建态编辑器内不得出现启用开关");
  });
});

test("#110 在途窗内：mutate 挂起期间编辑器开关 disabled=true（锁定三档开关档承载），取消同窗禁用；释放后编辑器关闭", async () => {
  await withEnv(makeSettingsState({ deferMutate: true }), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("locked-110-busy");
    let t = await step(view, tree, ROLE.edit, { entryId: "exa-b" });
    t = await act(view, () =>
      fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Exa 锁定态" } }),
    );
    t = await step(view, t, ROLE.editorSubmit);
    try {
      assert.equal(fetchStub.pendingMutates(), 1, "mutate 应挂起（deferred，不赌定时）");
      const { input } = switchParts(editorSwitchWrap(t));
      assert.equal(input.disabled, true, "busy 窗内开关须 disabled=true（A-025：无 disabled 形态则轨道样本缺失）");
      assert.equal(input.checked, one(t, ROLE.enabled, { entryId: "exa-b" }).props.checked, "禁用仅降态，不改写条目勾选视觉（与行开关同源）");
      assert.equal(one(t, ROLE.editorCancel).props.disabled, true, "busy 窗内取消同窗禁用（A-058 busy 面）");
    } finally {
      fetchStub.releaseMutate();
    }
    const done = await settle(view);
    assert.equal(byRole(done, ROLE.editor).length, 0, "提交成功后编辑器关闭");
    assert.equal(fetchStub.mutates().length, 1, "编辑提交恰一次 mutate（开关不追加写入）");
  });
});
