// Issue #211（Refs #211）· 用户可见表面统一「千帆 FleetSeek」商标——设置节级错误槽文案改造。
// 对象串：src/client-entry.js :1558（describe 成功但投影无 search-chain 配置行时的节级错误文案，
// SET-007 节级错误槽 role=alert）。本票裁决：商标主语在前＋用户可操作指引，消灭「宿主投影／
// 命名空间」开发者黑话；search-chain 契约值英文原样保留（NAM-002，可操作性必需——用户要能在
// 宿主配置里核对这一行）。触发路径：describe 回 ok 但 namespaces 无 search-chain 行（helper
// 注入字段 omitNamespace，Refs #211，默认关闭对既有套件零影响）。
//
// 先红后绿（#176）：本文件按改写后文案逐字钉，先对基线 341bc7c（旧文案「宿主投影中缺少
// search-chain 命名空间」）跑红＝E1 逐字格与黑话反向格；src 改写后转绿。运行记录见交付报告。
import test from "node:test";
import assert from "node:assert/strict";
import {
  byRole,
  loadSection,
  makeSettingsState,
  settle,
  withEnv,
} from "./helpers/settings-panel-v02.js";

// 定稿文案逐字钉（改文案须与本套件同 commit 更新；句式要点见 E1 的要点格）。
const SECTION_MISSING_TEXT =
  "千帆 FleetSeek 未在宿主注册（宿主配置缺少 search-chain 配置行）——请在插件页确认已启用或重新安装；仍不行见排错指南 docs/user/troubleshooting.md";

/** 错误节点自身可见文本（仅 children 文本叶子，不含 props——与 #194 套件 ownText 同口径）。 */
function ownText(node) {
  let out = "";
  const visit = (n) => {
    if (typeof n === "string" || typeof n === "number") out += String(n);
    else if (Array.isArray(n)) n.forEach(visit);
    else if (n && typeof n === "object") visit(n.children);
  };
  visit(node.children);
  return out;
}

test("E1 节级错误文案（#211 品牌优先改写）：商标主语在前＋可操作＋search-chain 值保留，黑话撤出", async () => {
  await withEnv(makeSettingsState({ omitNamespace: true }), async () => {
    const view = await loadSection("211-e1-sectionerror");
    const tree = await settle(view);
    const errors = byRole(tree, "save-error");
    assert.equal(errors.length, 1, "无 search-chain 配置行须恰落一个节级错误槽（SET-007）");
    const node = errors[0];
    assert.equal(node.props.role, "alert", "节级错误槽 role=alert 槽形不变（SET-007）");
    assert.equal(node.props["data-state"], "error", "data-state=error 槽形不变（SET-007）");
    const text = ownText(node);
    assert.equal(text, SECTION_MISSING_TEXT, "#211 定稿文案逐字钉（先红格：基线仍为旧文案）");
    // 要点格（定稿断言之外的可观察判据，防「绿但要点丢失」）：
    assert.ok(text.startsWith("千帆 FleetSeek"), "品牌优先：商标主语在句首（NAM 口径）");
    assert.match(text, /search-chain/, "契约值英文原样在场（NAM-002，用户可据此核对宿主配置）");
    assert.match(text, /配置行/, "用仓内规范术语「配置行」（entry-identity/面板提示行同口径）");
    assert.match(text, /插件页/, "可操作指引在场（插件页确认启用）");
    assert.match(text, /重新安装/, "可操作指引在场（重装兜底）");
    assert.match(text, /docs\/user\/troubleshooting\.md/, "排错指路在场（票面定稿含文档路径）");
    // 反向格：开发者黑话撤出用户文案。
    assert.ok(!text.includes("宿主投影"), "#211：「宿主投影」黑话撤出");
    assert.ok(!text.includes("命名空间"), "#211：「命名空间」黑话撤出");
  });
});

test("E2 槽位不回归：注入字段默认关闭时错误槽零在场（描述回包正常路径不受 #211 helper 扩展影响）", async () => {
  await withEnv(makeSettingsState(), async () => {
    const view = await loadSection("211-e2-default");
    const tree = await settle(view);
    assert.equal(byRole(tree, "save-error").length, 0, "正常 describe 回包零错误槽（omitNamespace 默认关闭零影响）");
  });
});
