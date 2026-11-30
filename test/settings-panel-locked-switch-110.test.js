// Issue #110（Refs #110）· 编辑器提交锁定态的开关承载钉。#142 收敛重钉：
// 编辑器「启用本条目」开关整行退役（与卡片行重复，Refs #142），锁定三档的开关承载由条目级
// 「自动全局代理」开关（retry-toggle，input+轨道相邻兄弟形态不变）承担。
//
// 行为规格源为实机探针目录（scripts/oracle-style-50.mjs 目录行，只读）：
//   A-025（SPC-011）：面板内须存在 `.sc-switch-input:disabled + .sc-switch-track` 形态；
//   A-034（SPC-017）：disabled 三档的开关档（轨道 .5、cursor default）在提交在途窗内可采样；
//   A-058（SPC-014/017 v2）：busy 窗内取消同窗禁用，窗外取消可用。
// 本文件只钉其面板渲染树侧的结构事实：自动全局代理开关的 input+轨道相邻兄弟关系（CSS 相邻兄弟
// 选择器的结构前提）、编辑器内零启用开关、新建表单零启用开关、在途 disabled=true、释放后编辑器关闭。
// 样式数值面由实机探针验收。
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

function visibleTextOf(node) {
  return allNodes(node)
    .map((n) => (typeof n === "string" ? n : typeof n?.children === "string" ? n.children : ""))
    .join("");
}

/** 编辑器内启用开关包裹节点（#142 退役后恒零枚——编辑器内不得出现 .sc-switch 包裹）。 */
function editorEnableSwitchWraps(tree) {
  return allNodes(editorNode(tree)).filter((n) => (n.props ?? {}).className === "sc-switch");
}

/** 编辑器内「自动全局代理」开关的 input+轨道（锁定三档的开关承载，Refs #142）。 */
function retrySwitchParts(tree) {
  const input = one(tree, ROLE.retryToggle);
  assert.equal(input.props.className, "sc-switch-input", "承载首位须为 input（相邻兄弟前提）");
  const wrap = allNodes(editorNode(tree)).find((n) => allNodes(n).some((x) => x === input) && String((n.props ?? {}).className ?? "").includes("sc-pin-retry-switch"));
  assert.ok(wrap, "input 须有开关包裹（含轨道相邻兄弟）");
  const track = allNodes(wrap).find((n) => (n.props ?? {}).className === "sc-switch-track");
  assert.ok(track, "input 紧邻轨道（A-025 采样选择器结构前提）");
  return { input: input.props, track: track.props };
}

test("#142 编辑态：启用开关行退役（编辑器零启用开关），自动全局代理开关承载在场、窗外非禁用", async () => {
  await withEnv(makeSettingsState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("locked-142-open");
    const t = await step(view, tree, ROLE.edit, { entryId: "exa-b" });
    assert.equal(editorEnableSwitchWraps(t).length, 0, "编辑器内零启用开关（#139①/#110 编辑器承载域退役，Refs #142）");
    assert.ok(!visibleTextOf(editorNode(t)).includes("启用本条目"), "编辑器内「启用本条目」字面零残留");
    const { input, track } = retrySwitchParts(t);
    assert.equal(input.role, "switch");
    assert.equal(input.disabled, false, "窗外（非 busy）自动全局代理开关可用");
    assert.ok(String(input["aria-label"] || "").startsWith("自动全局代理"), "无障碍名以「自动全局代理」起头（Refs #142）");
    assert.equal(track["aria-hidden"], "true", "轨道纯装饰");
    // 卡片行启用开关不受影响（enabled 仅经卡片行离散提交）。
    assert.equal(one(t, ROLE.enabled, { entryId: "exa-b" }).props.role, "switch", "卡片行启用开关在场");
    assert.equal(one(t, ROLE.editorCancel).props.disabled, false, "窗外取消可用（A-058 DOM 面）");
    assert.equal(fetchStub.mutates().length, 0, "开编辑器零写入");
  });
});

test("#142 新建表单：新增表单内不渲染启用开关（无持久条目，离散提交无从落笔）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("locked-142-create");
    const t = await step(view, tree, ROLE.add);
    assert.equal(editorEnableSwitchWraps(t).length, 0, "新建态编辑器内不得出现启用开关");
  });
});

test("#142 在途窗内：mutate 挂起期间自动全局代理开关 disabled=true（锁定三档开关档承载迁移），取消同窗禁用；释放后编辑器关闭", async () => {
  await withEnv(makeSettingsState({ deferMutate: true }), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("locked-142-busy");
    let t = await step(view, tree, ROLE.edit, { entryId: "exa-b" });
    t = await act(view, () =>
      fire(one(t, ROLE.field, { field: "name" }), "onChange", { target: { value: "Exa 锁定态" } }),
    );
    t = await step(view, t, ROLE.editorSubmit);
    try {
      assert.equal(fetchStub.pendingMutates(), 1, "mutate 应挂起（deferred，不赌定时）");
      const { input } = retrySwitchParts(t);
      assert.equal(input.disabled, true, "busy 窗内承载开关须 disabled=true（A-025：无 disabled 形态则轨道样本缺失）");
      assert.equal(one(t, ROLE.editorCancel).props.disabled, true, "busy 窗内取消同窗禁用（A-058 busy 面）");
      assert.equal(editorEnableSwitchWraps(t).length, 0, "busy 窗内编辑器仍零启用开关（退役不回退）");
    } finally {
      fetchStub.releaseMutate();
    }
    const done = await settle(view);
    assert.equal(byRole(done, ROLE.editor).length, 0, "提交成功后编辑器关闭");
    assert.equal(fetchStub.mutates().length, 1, "编辑提交恰一次 mutate（退役开关不追加写入）");
  });
});
