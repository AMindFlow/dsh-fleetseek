// Issue #211（Refs #211）· 用户可见表面统一「千帆 FleetSeek」商标——设置面板开发者黑话家族清零。
// 对象串（同族同句式：商标主语＋发生了什么＋用户下一步）：
//   ① src/client-entry.js :1558 —— describe 成功但投影无 search-chain 配置行时的节级错误文案
//      （SET-007 节级错误槽 role=alert）。触发：describe 回 ok 但 namespaces 无 search-chain 行
//      （helper 注入字段 omitNamespace，Refs #211，默认关闭对既有套件零影响）。
//   ② :1629/:2087/:2165/:2212/:2517 同字面「宿主投影缺少 revision，禁止保存（请重新打开设置）」
//      五格全矩阵（初始挂载读回＋全局代理/PAC 开关/握手开关/编辑器保存四写路二道防线）——
//      lead 裁决（2026-12-03）同包一并清；「revision」为人话「配置版本号」，动作指引保留。
// 本票裁决：search-chain 契约值英文原样保留（NAM-002，可操作性必需——用户要能在宿主配置里
// 核对这一行）；「宿主投影／命名空间」开发者黑话撤出。
//
// 先红后绿（#176）：本文件按改写后文案逐字钉，先对基线 341bc7c/069b329（旧文案）跑红＝E1 逐字
// 格与黑话反向格、E3 运行时格、E4 静态矩阵格；src 改写后转绿。运行记录见交付报告。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

// ─── E3/E4 · revision 黑话家族（lead 裁决 2026-12-03：五处同族串同包一并清，#211）──────────

// 同句式家族改写：商标主语＋发生了什么（「revision」→人话「配置版本号」）＋下一步（原动作保留）。
// 此前全仓零钉（omitRevision 既有格只钉槽形/禁用态，不钉串），本次补钉。
const REV_MISSING_TEXT = "千帆 FleetSeek 未能读取配置版本号，已禁止本次保存——请重新打开设置后重试";

test("E3 保存闸缺版本运行时格（#211 同族改写）：describe 无 revision → 节级错误槽逐字新文案，读即只读不回归", async () => {
  await withEnv(makeSettingsState({ omitRevision: true }), async () => {
    const view = await loadSection("211-e3-revmissing");
    const tree = await settle(view);
    const errors = byRole(tree, "save-error");
    assert.equal(errors.length, 1, "缺 revision 须恰落一个节级错误槽（SET-004 槽形不回归）");
    const text = ownText(errors[0]);
    assert.equal(text, REV_MISSING_TEXT, "#211 同族定稿逐字钉（先红格：基线仍为「宿主投影缺少 revision…」）");
    assert.ok(text.startsWith("千帆 FleetSeek"), "品牌优先：商标主语在句首");
    assert.ok(!text.includes("宿主投影"), "#211：「宿主投影」黑话撤出");
    assert.ok(!/revision/i.test(text), "「revision」开发者黑话换人话「配置版本号」");
    assert.match(text, /重新打开设置/, "原动作指引保留（可读性之外的可操作性不降级）");
  });
});

test("E4 黑话家族静态矩阵格（#211）：src 旧字面零残留，revision 族新串恰 6 处、:1558 串恰 1 处", () => {
  // 六写路二道防线（全局代理/PAC 开关/握手开关/并行开关（#302）/编辑器保存＋初始挂载读回）系守卫后竞速防线，
  // 替身内触发需精确 interleave 不可达——按其同一字面以静态格覆盖全矩阵（#176 矩阵姿态：
  // 运行时格 E1/E3 证呈现面，静态格钉六格同字面全量到位＋旧串清零），非 SKIP：本格即是覆盖。
  const root = fileURLToPath(new URL("..", import.meta.url));
  const src = readFileSync(path.join(root, "src/client-entry.js"), "utf8");
  const count = (hay, needle) => hay.split(needle).length - 1;
  for (const old of ["宿主投影中缺少 search-chain 命名空间", "宿主投影缺少 revision，禁止保存（请重新打开设置）"]) {
    assert.equal(count(src, old), 0, `旧字面「${old}」零残留`);
  }
  assert.equal(count(src, REV_MISSING_TEXT), 6, "revision 族新文案恰 6 处（:2359/:2884/:2961/:3007/:3053/:3466 同形全矩阵，#302 并行写路第 6 处随动）");
  assert.equal(count(src, SECTION_MISSING_TEXT), 1, ":1558 文案恰 1 处（防误复制扩散）");
});
