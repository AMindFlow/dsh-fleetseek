// #175 条目5（Refs #175 · lead 裁决选 A「收窄文案」）：全局代理披露文案与已裁决例外对齐。
// 落差（Issue #175 正文条目5）：GLOBAL_PROXY_HELP_TEXT 承诺「每一次改道在结果首行与诊断中可见」，
// 而 sol 收敛轮 lead 裁决（src/search.js:522-526 实装）明定：改道腿失败后池内续轮命中时，成功
// 返回形为 FB-004 固定形状、不加键——「升级失败→续轮命中」事实由脱敏日志承载，首行不携。
// 裁决 A = 收窄文案如实反映该例外，零行为改动，与 FB-004 固定形裁决零冲突。
// 钉形（不钉整串防文案微调脆断，同 px-panel 要素口径）：①旧承诺缺席；②例外在场且与裁决同义；
// ③正常可见性承诺不回归（收窄非删除）；④既有要素面存活抽查（默认开/可关/零「升级」字样）。
// 红线：零出站（helpers 桩）；本文件只读呈现面。
import test from "node:test";
import assert from "node:assert/strict";
import { ROLE, one, allNodes, fire, act, loadSection, makeSettingsState, settle, withEnv } from "./helpers/settings-panel-v02.js";
// #185（Refs #185）：本族格升双层断言——常量层（源码抽取：含 **加粗** 标记、零开发记号）+
// 渲染层（aria-label/分行文本零 markdown 残留）。#175 事实钉（例外句、默认开、可关、零升级）逐字承旧。
import { helpConstantText, DEV_MARKER_RE } from "./helpers/tooltip-copy-185.js";

async function disclosureText(tag) {
  const state = makeSettingsState({
    user: { entries: [{ id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" }], useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
  });
  return withEnv(state, async () => {
    const view = await loadSection(tag);
    const tree = await settle(view);
    // 全文的可判定承载 =「?」触发器 aria-label（#145 口径，同 px-panel:378 锚点）。
    const help = allNodes(tree).find((n) => n && n.props && n.props["data-role"] === "global-proxy-help");
    assert.ok(help, "全局代理标题须带「?」触发器（data-role=global-proxy-help）");
    return { full: String(help.props["aria-label"] ?? ""), tree };
  });
}

test("#175-5 旧承诺缺席：披露文案不再说「每一次改道都在结果首行可见」（与 FB-004 固定形裁决冲突面）", async () => {
  const { full } = await disclosureText("175-5-absent");
  assert.ok(full.length > 0, "aria-label 全文须在场");
  assert.doesNotMatch(full, /每一次改道[^。；]*可见/, `条目5 裁决A：不得保留「每一次改道…可见」全称承诺：${full}`);
  assert.doesNotMatch(full, /每一次[^。；]*首行[^。；]*可见/, `条目5 裁决A：不得承诺「每一次…首行…可见」：${full}`);
});

test("#175-5 例外在场：经全局代理重试失败后池内下一个可用 key 命中→该成功不携改道事实、仅脱敏日志可见（与裁决同义）", async () => {
  const { full } = await disclosureText("175-5-exception");
  // 翻钉 Refs #292：NAM-008 矩阵第 7 行退役「改道腿/池内续轮」
  assert.match(full, /例外[^。；]*池内下一个可用\s*key\s*命中[^。；]*仅脱敏日志可见/, `条目5：例外须如实入文案（sol 收敛轮 lead 裁决面）：${full}`);
});

test("#175-5 正常承诺不回归：常规改道仍在结果首行与诊断可见（收窄非删除），px-panel 要素4 同宽正则保绿", async () => {
  const { full } = await disclosureText("175-5-keep");
  assert.match(full, /改道[^。；]{0,12}可见/, `正常可见性承诺须在位（px-panel:384/px-panel:359 同款宽正则）：${full}`);
  // 既有要素面存活抽查（防文案重写误伤）：默认开／条目可关／零「升级」字样（#117 全量口径）。
  assert.match(full, /默认(开启|开)/, "要素1（#120）默认开启不得被文案重写误伤");
  assert.match(full, /条目可在编辑器单独关闭/, "要素3（#142）可关语义不得被误伤");
  assert.ok(!/升级/.test(full), `零「升级」字样（#117）：${full}`);
  // #185 双层断言（呈现面改版不破事实钉）：常量层含 **加粗**、零开发记号；渲染层（aria-label）零标记残留。
  const rawGlobal = helpConstantText("GLOBAL_PROXY_HELP_TEXT");
  assert.match(rawGlobal, /\*\*[^*]+\*\*/, "#185 常量层：GLOBAL_PROXY_HELP_TEXT 须含 **加粗** markdown 标记");
  assert.ok(!DEV_MARKER_RE.test(rawGlobal), `#185 常量层：GLOBAL_PROXY_HELP_TEXT 零开发记号：${rawGlobal}`);
  assert.ok(!full.includes("*") && !full.includes("\n"), "#185 渲染层：aria-label 零 markdown 残留零换行");
});

// ─── #175 条目5 lead 追加裁决（待裁决观察 1 → 同步收窄）：PX-012 retry-help 同形面 ────────
// 全称承诺与已裁决例外的落差缺陷只修一处=再造矩阵缺席（#176 全矩阵原则）。同形面=条目编辑器
// 「自动全局代理」问号 RETRY_HELP_TEXT（data-role=retry-help，aria-label=全句，#145 口径）。

async function retryHelpText(tag) {
  const state = makeSettingsState({
    user: { entries: [{ id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" }], useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
  });
  return withEnv(state, async () => {
    const view = await loadSection(tag);
    let tree = await settle(view);
    // retry-help 在条目编辑器网络设置区（editorEntry 上下文）——先开编辑（同 editor-labels 流）。
    tree = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
    const btn = one(tree, ROLE.retryHelp, { entryId: "tavily-a" });
    return String(btn.props["aria-label"] ?? "");
  });
}

test("#175-5b PX-012 tooltip 同形面：旧全称承诺缺席（每一次改道…可见 与 FB-004 固定形裁决冲突）", async () => {
  const help = await retryHelpText("175-5b-absent");
  assert.ok(help.length > 0, "retry-help aria-label 全句须在场");
  assert.doesNotMatch(help, /每一次改道[^。；]*可见/, `条目5 同步收窄：PX-012 不得保留「每一次改道…可见」全称承诺：${help}`);
});

test("#175-5b PX-012 tooltip 同形面：已裁决例外在场且与 GLOBAL_PROXY 口径同义，要素4 宽正则不回归", async () => {
  const help = await retryHelpText("175-5b-keep");
  // 翻钉 Refs #292：NAM-008 矩阵第 7 行退役「改道腿/池内续轮」
  assert.match(help, /例外[^。；]*池内下一个可用\s*key\s*命中[^。；]*仅脱敏日志可见/, `条目5 同步收窄：例外句须与裁决同义入文案：${help}`);
  assert.match(help, /改道[^。；]{0,12}可见/, `正常可见性承诺不回归（px-panel:359/editor-labels:102 同款宽正则）：${help}`);
  assert.match(help, /关闭=仅当前路径/, "PX-012「关闭=仅当前路径」尾句不得被文案重写误伤");
  assert.ok(!/升级/.test(help), `零「升级」字样（#117）：${help}`);
  // #185 双层断言（PX-012 同形面）：常量层含 **加粗**、零开发记号；渲染层（aria-label）零标记残留。
  const rawRetry = helpConstantText("RETRY_HELP_TEXT");
  assert.match(rawRetry, /\*\*[^*]+\*\*/, "#185 常量层：RETRY_HELP_TEXT 须含 **加粗** markdown 标记");
  assert.ok(!DEV_MARKER_RE.test(rawRetry), `#185 常量层：RETRY_HELP_TEXT 零开发记号：${rawRetry}`);
  assert.ok(!help.includes("*") && !help.includes("\n"), "#185 渲染层：aria-label 零 markdown 残留零换行");
});
