// Refs #192（oracle dark busy 短窗确定性漏采——captureDisabledFamilies 采样器「先订阅后触发」修复）正向钉固格。
//
// 来源（lead 定罪立项，两轮低载真机复现逐字同文：load1=1.28 起跳、全程≤2.32，排除负载瞬态）：
//   旧采样器＝点编辑器提交后外部 CDP 轮询（8ms + 每轮 Runtime.evaluate 往返）读提交钮 opacity==="0.4"。
//   light 相历轮命中；dark 相本机确定性 miss → famDark=null → A-057/A-058/A-025 dark 恒 SKIP
//   （A-034 dark 另因 switchLabel 结构消亡恒 SKIP，与采样无关）。差异指向采样窗口与外部轮询
//   时序的错配，而非环境/主题 CSS——修复＝「先订阅后触发」：提交点击之前在页内注入记录器
//   （同构五档提取器 famSrc：rAF 逐帧对账 + MutationObserver 变化即采），settle 后读回变更时间线，
//   以「首个 button.opacity=0.4 帧」构造 fam；外部 8ms 轮询保留为兜底与 pending 截图面。
//   断言判据、期望值、SkipGap 退路、消费方 fam 字段集一律逐字不动——只动采样器实现与函数头注释。
//
// 绿/红语义（正向钉，先红后绿＝#176 bug 修复 PR 姿势；红态实录＝对基线 c9d4ecc 旧骨架的锚点缺失，
//   变异自证与两态记录见 commit message 与交付记录）：
//   绿 ＝ 修正形状在位：记录器注入语句行号早于提交点击语句行号（T1）、五档构造字段与消费方读点
//        逐字同构（T2）、CATALOG 行 sha 不变（T3）、哈希单源不破（T4）、诚实退路仍在（T6）。
//   红 ＝ 采样面形状漂移：注入语句挪到点击之后／记录器提取器与轮询不再同源／五档字段名或消费方
//        读点被动过／CATALOG 行被改／SkipGap 退路被摘。红后停下打回 lead 裁决，走 FT-009#6
//        豁免＋哈希重钉先例流程，不得就地改断言迁就骨架。
//   变异自证（#176）：把 recOn 注入语句临时挪到 clicked 点击语句之后 → T1 精准红；还原 → 绿。
//   哈希基线单源＝FT-009#6（test/ft-oracle-mapping.test.js）；本文件不含 oracle 整文件哈希常量，
//   唯一 64-hex 常量＝CATALOG 行级 sha（T3 的钉对象本身，非文件基线，不违单源）。
//
// 全矩阵覆盖声明（#176#2，采样面修复的六格全装架，无默默缺席）：
//   ┌ 格                │ 钉什么                                                            │ 格位            │
//   │ 先订阅后触发      │ REC_INJ 定义与注入调用行号 < 提交点击行号 < 读回行号 < fam 构造行号 │ T1              │
//   │ 记录器同源        │ 页内 fam = ${famSrc}（与轮询 famGet 同一提取器，fam 逐字段同构）    │ T1              │
//   │ 五档字段对表      │ 构造 7 字段各恰一行 × 消费方读点（a034/a025/A-058 双主题）逐字在位   │ T2              │
//   │ CATALOG 行哈希钉随动│ 该行 sha256 ＝ f7c55bd6…（#253 计费文案事实修正重钉后值；此前＝d21b98a2… #247 A-044 九类型重钉、2a922e1b… #165/#127/#135 各包同值） │ T3              │
//   │ 哈希单源          │ mapping 整文件 sha assert 恰一处；本文件零整文件哈希                │ T4              │
//   │ 诚实 SKIP 退路    │ 四消费方 SkipGap 分支字节原样；fam 恒可为 null（无强制涂绿）        │ T6              │
//   │ 真机活体（dark 四格）│ A-057/A-058/A-025 dark 由 SKIP 转实测 PASS＝真机运行事实，静态格构造不出 │ T5（显式 SKIP）│
//   T5 SKIP 理由：真机 dark busy 窗转实测 PASS 发生在 lead 编排的完整 oracle run（run-192-r{N} 日志入账），
//   本静态格不代跑真机、不代涂结论；验证缺口不涂绿（#176）。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../scripts/oracle-style-50.mjs", import.meta.url), "utf8");
const LINES = SRC.split("\n");

const hitsOf = (re) => LINES.reduce((acc, l, i) => (re.test(l) ? [...acc, i + 1] : acc), []);
function one(re, what) {
  const hits = hitsOf(re);
  assert.equal(hits.length, 1, `锚点「${what}」应全文唯一，实得 ${hits.length} 处（行 ${JSON.stringify(hits)}）——骨架形状漂移，本格按文件头走 FT-009#6 豁免流程复审`);
  return hits[0];
}
/** 顶层函数体范围（1-based，含端点）：定义行 +1 起到其后首个行首 `}`（本文件顶层函数闭合姿势）。 */
function bodyRange(defLine, what) {
  const idx = LINES.findIndex((l, i) => i >= defLine && /^\}\s*$/.test(l));
  assert.notEqual(idx, -1, `「${what}」(行 ${defLine}) 未找到行首 } 闭合——顶层函数缩进姿势改变，本格需复审`);
  return { from: defLine + 1, to: idx };
}
const inBody = (ln, body, what) =>
  assert.ok(ln >= body.from && ln <= body.to, `「${what}」(行 ${ln}) 应位于函数体 行${body.from}-${body.to} 内——采样器形状已变，翻转条件见文件头`);
const hitsIn = (body, re) =>
  LINES.slice(body.from - 1, body.to).reduce((acc, l, i) => (re.test(l) ? [...acc, body.from + i] : acc), []);

// ── 锚点（断言一律按语义锚，不钉裸行号；本包对骨架的唯一改动＝captureDisabledFamilies 采样机制＋函数头注释）──
const RE = {
  defCapture: /^async function captureDisabledFamilies\(theme = "light"\) \{$/,          // 采样器定义
  famSrcDef: /^  const famSrc = `\(\) => \{ const E = /,                                 // 五档提取器模板（记录器与轮询同源）
  famGetDerived: /^  const famGet = `\(\$\{famSrc\}\)\(\)`;$/,                           // 轮询取数面＝同一提取器包裹
  recInjDef: /^  const REC_INJ = `/,                                                     // 记录器注入模板定义
  recOnCall: /^  const recOn = await evaluate\(REC_INJ/,                                 // 注入调用＝订阅语句
  clicked: /if \(!b \|\| b\.disabled\) return false; b\.click\(\); return true; \}`, 30000\);/, // 提交点击语句（采样窗触发点）
  recReadDef: /^  const REC_READ = `/,                                                   // 读回模板定义
  recReadCall: /^  const rec = await evaluate\(REC_READ/,                                // settle 后读回语句
  pollLoop: /for \(let i = 0; i < 150; i\+\+\)/,                                         // 外部轮询兜底环（≤150 次原样）
  pollHit: /\{ famPoll = famP; await captureSaveSample\(theme, "pending"\); break; \}/,  // 轮询命中＝兜底样本+pending 截图面
  recBusyPick: /if \(x && x\.s && x\.s\.button && x\.s\.button\.opacity === "0\.4"\) \{ fam = x\.s; break; \}/, // 首个 busy 帧构造 fam
  famFallback: /^  if \(!fam\) fam = famPoll;( \/\/.*)?$/,                                // 兜底回落（记录器不可用时＝旧语义零回归）
  famNullInit: /^  let fam = null;( \/\/.*)?$/,                                          // 诚实缺样：fam 恒可为 null（行尾注释可选）
  famReturn: /^  return fam;$/,                                                          // 唯一出口
  famLoopReset: /^\s*fam = null;$/,                                                      // 旧骨架残形守卫：轮询逐轮重置形态不得复活（fam 判定权已交记录器）
  rafLoop: /requestAnimationFrame\(tick\);/,                                             // 记录器 rAF 逐帧对账（页内）
  moObserve: /mo\.observe\(el, \{ attributes: true, attributeFilter: \["class", "style", "disabled", "data-state"\], characterData: true, childList: true, subtree: true \}\)/, // 记录器 MO 变化即采（页内）
  recFamShared: /const fam = \$\{famSrc\};/,                                             // 记录器提取器与轮询同源声明
  stopCleanup: /window\.__dsh192stop/,                                                   // 页内记录器自清理句柄（零残留）
};
// fam 五档构造字段（与基线 famGet 逐字节同）×消费方读点（逐字节原样，本包零改动）对表：
const CONSTRUCT = {
  button: /^\s*return \{ button: btn \? \{ opacity: getComputedStyle\(btn\)\.opacity, cursor: getComputedStyle\(btn\)\.cursor \} : null,$/,
  action: /^\s*action: act \? \{ opacity: getComputedStyle\(act\)\.opacity, cursor: getComputedStyle\(act\)\.cursor \} : null,$/,
  busyLabel: /^\s*busyLabel: btn \? \(btn\.textContent \|\| ''\)\.trim\(\) : null,$/,
  submitDisabled: /^\s*submitDisabled: btn \? btn\.disabled : false,$/,
  input: /^\s*input: get\(E \+ ' \[data-role="field"\]\[data-field="name"\]'\),$/,
  track: /^\s*track: get\(E \+ ' \.sc-switch-input:disabled \+ \.sc-switch-track'\),$/,
  switchLabel: /^\s*switchLabel: get\(E \+ ' \.sc-switch:has\(\.sc-switch-input:disabled\) \.sc-switch-label'\) \};$/,
};
const CONSUME = {
  "A-034 chk(button)": /^\s*chk\("button", famObj\.button, "0\.4"\);$/,
  "A-034 chk(action)": /^\s*chk\("action", famObj\.action, "0\.4"\);$/,
  "A-034 chk(input)": /^\s*chk\("input", famObj\.input, "0\.6"\);$/,
  "A-034 chk(track)": /^\s*chk\("track", famObj\.track, "0\.5"\);$/,
  "A-034 chk(switchLabel)": /^\s*chk\("switchLabel", famObj\.switchLabel, "0\.5"\);$/,
  "A-025 famObj.track": /^\s*const t = famObj\.track;$/,
  "A-058 light submitDisabled": /^\s*if \(!fam\.submitDisabled\) mis\.push\("提交钮 busy 未 disabled"\);$/,
  "A-058 light action": /^\s*if \(!fam\.action\) mis\.push\("取消钮样本缺失"\);$/,
  "A-058 light busyLabel": /^\s*if \(!\["保存中…", "保存中"\]\.includes\(String\(fam\.busyLabel \|\| ""\)\.trim\(\)\)\) mis\.push\(/,
  "A-058 dark submitDisabled": /if \(!famDark\.submitDisabled\) throw new Error\("busy 提交钮未 disabled（dark）"\);/,
  "A-058 dark busyLabel": /\["保存中…", "保存中"\]\.includes\(String\(famDark\.busyLabel \|\| ""\)\.trim\(\)\)/,
};
const SKIP_RETREAT = {
  "A-034 SkipGap": /^\s*if \(!famObj\) throw new SkipGap\("locked 保存窗口未采到（state-unreachable；点击后 locked 同步置位窗口过短）"\);$/,
  "A-025 SkipGap": /^\s*if \(!famObj\) throw new SkipGap\("locked 保存窗口未采到（与 A-034 同窗口）"\);$/,
  "A-058 light SkipGap": /^\s*if \(!fam\) throw new SkipGap\("commit in-flight 窗口未采到（点击后 busy 同步窗口过短，state-unreachable=SKIP gap）"\);$/,
  "A-058 dark SkipGap": /^\s*if \(!famDark\) throw new SkipGap\("commit in-flight 窗口未采到（state-unreachable=SKIP gap）"\);$/,
};

test("#192 钉 T1：先订阅后触发——注入行号<点击行号<读回行号< fam 构造行号，且记录器与轮询同源提取器", () => {
  const body = bodyRange(one(RE.defCapture, "defCapture"), "captureDisabledFamilies");
  const lFamSrc = one(RE.famSrcDef, "famSrcDef");
  const lFamGet = one(RE.famGetDerived, "famGetDerived");
  const lInjDef = one(RE.recInjDef, "recInjDef");
  const lInject = one(RE.recOnCall, "recOnCall（订阅：记录器注入调用）");
  const lClick = one(RE.clicked, "clicked（触发：编辑器提交点击）");
  const lReadDef = one(RE.recReadDef, "recReadDef");
  const lRead = one(RE.recReadCall, "recReadCall（settle 后读回）");
  const lPoll = one(RE.pollLoop, "pollLoop（外部轮询兜底 ≤150 原样）");
  one(RE.pollHit, "pollHit（轮询命中→famPoll+pending，兜底面在位）");
  const lBusy = one(RE.recBusyPick, "recBusyPick（首个 busy 帧构造 fam）");
  const lBack = one(RE.famFallback, "famFallback（记录器不可用→轮询兜底＝旧语义）");
  const lRet = one(RE.famReturn, "famReturn");
  for (const [what, ln] of [["famSrcDef", lFamSrc], ["famGetDerived", lFamGet], ["recInjDef", lInjDef], ["recOnCall", lInject], ["clicked", lClick], ["recReadDef", lReadDef], ["recReadCall", lRead], ["pollLoop", lPoll], ["recBusyPick", lBusy], ["famFallback", lBack], ["famReturn", lRet]]) inBody(ln, body, what);
  // 核心语义锚：订阅语句必须早于触发语句（窗口一开必被接住），读回与 fam 构造必须晚于触发。
  assert.ok(lFamSrc < lInjDef && lInjDef < lInject && lInject < lClick,
    `记录器注入(行${lInject})必须早于提交点击(行${lClick})＝先订阅后触发；挪到点击之后＝#192 漏采缺陷复现（红语义见文件头）`);
  assert.ok(lClick < lPoll && lPoll < lRead && lRead < lBusy && lBusy < lBack && lBack < lRet,
    `序须为 点击(行${lClick}) < 轮询兜底(行${lPoll}) < 读回(行${lRead}) < busy 帧构造(行${lBusy}) < 兜底回落(行${lBack}) < return(行${lRet})`);
  // 旧骨架残形守卫：轮询内 fam=null 逐轮重置形态不得复活（fam 判定权已交记录器）。
  assert.deepEqual(hitsIn(body, RE.famLoopReset), [], "轮询 fam=null 逐轮重置残形不得出现在新采样器内");
  // 记录器页内形状：rAF 逐帧 + MutationObserver 变化即采 + 与轮询同一提取器（fam 逐字段同构的构造保证）。
  const injRange = { from: lInjDef, to: lInject };
  assert.ok(hitsIn(injRange, RE.recFamShared).length === 1, "记录器必须内嵌 `${famSrc}` 同源提取器（非同源=fam 形状漂移温床）");
  assert.ok(hitsIn(injRange, RE.rafLoop).length >= 1, "记录器须含 rAF 逐帧对账");
  assert.ok(hitsIn(injRange, RE.moObserve).length === 1, "记录器须对 editor 子树挂 attributes/characterData/childList MutationObserver");
  assert.ok(hitsIn(injRange, RE.stopCleanup).length >= 1, "记录器须带 __dsh192stop 自清理句柄（页内零残留）");
});

test("#192 钉 T2：fam 五档构造字段各恰一行（与基线逐字节同）× 消费方读点逐字在位（判定语义零改动的结构对表）", () => {
  const body = bodyRange(one(RE.defCapture, "defCapture"), "captureDisabledFamilies");
  for (const [field, re] of Object.entries(CONSTRUCT)) {
    const hits = hitsIn(body, re);
    assert.deepEqual(hits.length, 1, `构造字段「${field}」在采样器体内应恰一行（逐字节原样），实得 ${JSON.stringify(hits)}`);
  }
  for (const [what, re] of Object.entries(CONSUME)) one(re, what);
});

test("#192 钉 T3：CATALOG_TEXT 行 sha 不变格（本包红线：目录零改动；#247/#253 按直令重钉后新基线）", () => {
  const idx = hitsOf(/^const CATALOG_TEXT = /);
  assert.equal(idx.length, 1, "CATALOG_TEXT 行应唯一");
  const sha = createHash("sha256").update(LINES[idx[0] - 1] + "\n").digest("hex");
  // #247 翻钉（Refs #221 DR-4，用户 2026-12-08 直令；NAM-004 fa13eb6/O-7 先例）：唯一差异＝A-044 行
  // 九类型扩容（见 ft-oracle-mapping FT-009#6 翻钉记录）；旧值 2a922e1b…＝#165/#127/#135 世代各包
  // 登记值（采样器修复仍不触目录，本红线语义＝此后采样面改动不得再触此行）。
  // 再翻钉（Refs #253，纯文案事实修正包，NAM-005 只动文案值与注记、判定逻辑零改）：唯一差异＝A-044
  // notes 计费口径句「社媒 URL 5–50」→「社媒 URL 按类型与数据源 2–50」（官方 billing.mdx 核日期
  // 2026-12-08）；红线语义不变＝采样面改动仍不得触此行，文案触行只准 #253 这一类事实修正。
  assert.equal(sha, "f7c55bd600fbe87f2440fad091ba11081c77b2d26df1484bd5d67386fc131740",
    "CATALOG 行 sha256 必须与 #247/#253 重钉后各包登记值同值（采样器修复不触目录）");
});

test("#192 钉 T4：哈希单源声明格——oracle 整文件 sha 基线单源＝FT-009#6；本文件零整文件哈希", () => {
  const mapSrc = readFileSync(new URL("./ft-oracle-mapping.test.js", import.meta.url), "utf8");
  const hashAsserts = mapSrc.match(/assert\.equal\(sha, "[0-9a-f]{64}"/g) || [];
  assert.equal(hashAsserts.length, 1, "FT-009#6 哈希基线 assert 须在 mapping 全文恰一处（出现第二源＝双源漂移，打回 lead 复审）");
  const ownSrc = readFileSync(new URL(import.meta.url), "utf8");
  const ownHashes = ownSrc.match(/["'][0-9a-f]{64}["']/g) || [];
  assert.equal(ownHashes.length, 1, "本文件唯一 64-hex 常量＝CATALOG 行级 sha（T3 钉对象）；不得含 oracle 整文件哈希（防双源漂移）");
  assert.ok(ownHashes[0].includes("f7c55bd6"), "本文件唯一 64-hex 常量必须是 CATALOG 行 sha（#253 重钉后），不是文件基线");
});

test("#192 钉 T5：真机活体格（dark 相 A-057/A-058/A-025 由 SKIP 转实测 PASS＋A-034 dark 仍仅 switchLabel SKIP）", {
  skip: "#176 显式 SKIP：dark busy 窗转实测发生在真机完整 oracle run（达标形状 157 PASS/0 FAIL/8 SKIP，run-192-r{N} 日志），由 lead 编排真机轮入账；静态格不代跑真机、不代涂结论（Refs #192）。",
}, () => {});

test("#192 钉 T6：诚实 SKIP 退路四分支逐字节原样＋fam 恒可为 null（无强制涂绿）", () => {
  for (const [what, re] of Object.entries(SKIP_RETREAT)) one(re, what);
  const body = bodyRange(one(RE.defCapture, "defCapture"), "captureDisabledFamilies");
  inBody(one(RE.famNullInit, "famNullInit"), body, "fam=null 诚实缺样初值");
  inBody(one(RE.famReturn, "famReturn"), body, "fam 唯一出口");
  // fam 赋值全量审计：体内对 fam 的赋值只许三形＝null 初值、busy 帧构造、兜底回落（多余涂绿通道=红；
  // 页内 `const fam = ${famSrc}` 记录器别名不在判定位，负向断言排除）。
  const famAssign = hitsIn(body, /(?<!const )\bfam\s*=[^=]/);
  assert.equal(famAssign.length, 3, `fam 赋值行应恰 3 处（null 初值/busy 帧/兜底回落），实得 ${JSON.stringify(famAssign)}`);
  assert.ok(hitsIn(body, RE.recBusyPick).length === 1 && hitsIn(body, RE.famFallback).length === 1, "busy 帧构造与兜底回落各恰一处");
});
