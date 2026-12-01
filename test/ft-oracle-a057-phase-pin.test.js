// Refs #135（A-057 busy 样本写读相位序）反向钉固格 —— 按 #176 钉固规范做成「钉固格」。
//
// 本格钉的是「已知缺陷结构仍存在」这一静态事实，不是修复后行为：
//   scripts/oracle-style-50.mjs 骨架当前相位序 = busy 编辑态样本（labels.busyEditLight/busyEditDark）
//   仅由 afterSave 相 captureDisabledFamilies 写入，而 A-057 断言位于 editorPhase 即时相
//   （editorPhase 体内 exec("A-057", theme) 唯一处，light/dark 两主题共用）读同键
//   = 结构性写后读（read-before-write）→ busyE 恒 undefined → A-057 双主题行 state-unreachable=SKIP。
//   该 SKIP 为骨架内 SkipGap 如实登记（#134 结案：reader 键名笔误已修，此为遗留真实根因；
//   v0.3.4 发布记录 12 SKIP 纪律注记＝验证缺口不涂绿）。宿主 busy 窗可达性由 A-058（afterSave 相、
//   fam.busyLabel 同步采样）覆盖，不在本缺陷范围内。
//
// 绿/红语义（反向钉，#174 作为 #176 首例的「反向钉」同款姿势）：
//   绿 ＝ 钉住缺陷结构仍在（A-057 仍 SKIP，相位修正未做）。今日=绿。
//   红 ＝ 预期翻转信号：#127（cdp 超时加固，前置）关单后，busy 子判（或整行）挪入 afterSave
//        采样之后的那次骨架修正，会使 editorPhase 不再含 A-057 busy 读、或写点先于 editorPhase
//        调用点——本格变红。红后同步三步：① 本文件排序断言翻成修复后正确方向（写先于读）；
//        ② oracle 实跑日志确认 A-057 light/dark 由 SKIP 转实测 PASS；③ 哈希重钉走 FT-009#6
//        （ft-oracle-mapping.test.js）豁免流程——任何骨架改动先碰哈希钉，本格为那次改动供语义说明。
//   非上述情形变红 ＝ 未经 #127 裁定的意外骨架相位漂移，停下打回 lead 裁决。
//
// 全矩阵覆盖声明（#176#2，A-057 busy 面写/读/行三格全装架，无默默缺席）：
//   ┌ 格                     │ 写者                                    │ 读者                 │ 今日相位序        │ 今日行态            │ 钉=
//   │ labels.busyEditLight   │ afterSave：captureDisabledFamilies("light") │ editorPhase 即时相  │ 写晚于读（缺陷格）│ light 行 SKIP       │ T3
//   │ labels.busyEditDark    │ afterSave：captureDisabledFamilies("dark")  │ editorPhase 即时相  │ 写晚于读（缺陷格）│ dark 行 SKIP        │ T4
//   │ labels.createBusy      │ submitEditor("create")＠dataSetup（finishCreate 内 kind 门） │ editorPhase 即时相 │ 写早于读（正确格）  │ 行仍因 busyE 缺而 SKIP │ T5
//   │ 行级 SKIP 登记（light+dark 两主题行） │ 骨架 SkipGap(!busyE||!busyC) │ —                  │ 如实登记中        │ 双主题行 SKIP       │ T2+T6
//   本格自身零 node:test SKIP（静态格全装架）；未静态覆盖维＝oracle 实跑相输出（A-057 两行实 SKIP
//   发生在真机运行，按 run 日志/v0.3.4 发布记录如实登记），属真机侧已登记缺口，不在本静态格内
//   重复造 skip 格——登记位置=骨架 SkipGap 断言（T6 钉其存在）+ 发布记录，非本文件沉默缺席。
//
// 范围红线（lead 裁定 2026-12-01）：本包零 oracle 骨架改动、零 CATALOG_TEXT 改动、不新增 SKIP 涂绿。
// 哈希基线由 FT-009#6 单源钉（#165 后骨架已新增 orphanSelfCheck，FT-009#6 已重钉新基线 7f64f7de…，旧 9688eb27… 作废）；本文件刻意不重复钉哈希，
// 避免双源漂移。静态行序＝现单一主流程的执行序；骨架若改非线性调度，任何字节改动先触发 FT-009#6。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../scripts/oracle-style-50.mjs", import.meta.url), "utf8");
const LINES = SRC.split("\n");

const hitsOf = (re) => LINES.reduce((acc, l, i) => (re.test(l) ? [...acc, i + 1] : acc), []);
function one(re, what) {
  const hits = hitsOf(re);
  assert.equal(hits.length, 1, `锚点「${what}」应全文唯一，实得 ${hits.length} 处（行 ${JSON.stringify(hits)}）——骨架形状漂移，本格需按文件头三步流程复审`);
  return hits[0];
}
function all(re, what) {
  const hits = hitsOf(re);
  assert.ok(hits.length > 0, `锚点「${what}」全文缺席——骨架形状漂移，本格需按文件头三步流程复审`);
  return hits;
}
/** 顶层函数体范围（1-based，含端点）：定义行 +1 起到其后首个行首 `}`（本文件顶层函数闭合姿势）。 */
function bodyRange(defLine, what) {
  const idx = LINES.findIndex((l, i) => i >= defLine && /^\}\s*$/.test(l));
  assert.notEqual(idx, -1, `「${what}」(行 ${defLine}) 未找到行首 } 闭合——顶层函数缩进姿势改变，本格需按文件头三步流程复审`);
  return { from: defLine + 1, to: idx };
}
const inBody = (ln, body, what) =>
  assert.ok(ln >= body.from && ln <= body.to, `「${what}」(行 ${ln}) 应位于函数体 行${body.from}-${body.to} 内——相位归属已变，翻转条件见文件头`);

// ── 锚点（行号实录 2026-12-01 树；rebase 到含 #165 的新基线后按当前树实测订正——orphanSelfCheck 定义 :58，其后各锚点整体 +38 行；仅作注释，断言一律按语义锚，不钉裸行号）──
const RE = {
  defEditorPhase: /^async function editorPhase\(theme, doShot\) \{$/,           // :1531
  defCapture: /^async function captureDisabledFamilies\(theme = "light"\) \{$/, // :882
  defSubmit: /^async function submitEditor\(kind\) \{$/,                         // :1029
  defFinishCreate: /^async function finishCreate\(name, key\) \{$/,              // :1007
  a057Exec: /^\s*await exec\("A-057", theme, async \(\) => \{$/,                 // :1618
  busyRead: /const busyE = theme === "light" \? labels\.busyEditLight : labels\.busyEditDark; const busyC = labels\.createBusy;/, // :1621（#134 更正后读点）
  skipGap: /^\s*if \(!busyE \|\| !busyC\) throw new SkipGap\(/,                  // :1628（行级 SKIP 登记；旧注释 :1591 在旧树即差一线，随实测一并订正）
  callEditorLight: /^\s*await editorPhase\("light", true\);$/,                   // :2340
  callEditorDark: /^\s*await editorPhase\("dark", false\);$/,                    // :2475
  callCaptureLight: /fam = await captureDisabledFamilies\("light"\);/,           // :2347（afterSave 相）
  callCaptureDark: /famDark = await captureDisabledFamilies\("dark"\);/,         // :2485（afterSave 相）
  writeLight: /^\s*labels\.busyEditLight = fam \? fam\.busyLabel : null;$/,      // :2350
  writeDark: /^\s*labels\.busyEditDark = famDark \? famDark\.busyLabel : null;$/, // :2488
  busyLabelProducer: /^\s*busyLabel: btn \? \(btn\.textContent \|\| ''\)\.trim\(\) : null,$/, // :899（busy 样本唯一产地）
  writeCreateBusy: /if \(kind === "create" && !labels\.createBusy\) labels\.createBusy = b;/, // :1042（kind 门唯一写点）
  firstCreate: /^\s*await finishCreate\("Oracle Alpha", KEY_A\);$/,              // :2245（dataSetup，首个 create 提交）
  a058Light: /^\s*await exec\("A-058", "light", async \(\) => \{$/,              // :2351（busy 窗可达性已由 afterSave 相 A-058 覆盖）
  a058Dark: /^\s*await exec\("A-058", "dark", async \(\) => \{$/,                // :2489
};

test("#135 钉 T1：A-057 相位序结构锚点存在且唯一 + 写点全量审计（骨架自卫，防锚点漂移致本格假绿）", () => {
  for (const [what, re] of Object.entries(RE)) one(re, `${what}(${RE[what]})`);
  // busy 样本写键全量审计：除声明的两个 afterSave 写点外，任何形式（含 #110/#134 教训的
  // labels["busyEdit"+theme] 拼接形态）的第二个写点都不许存在——写点增删=相位序语义变化。
  const busyWrites = LINES.flatMap((l, i) => (/labels\.busyEdit\w*\s*=[^=]/.test(l) ? [i + 1] : []));
  assert.deepEqual(busyWrites.sort((a, b) => a - b), [one(RE.writeLight, "writeLight"), one(RE.writeDark, "writeDark")],
    "labels.busyEdit* 写点必须恰为 afterSave 相两行（多余写点=相位序已动，翻转条件见文件头）");
  const createWrites = hitsOf(/labels\.createBusy\s*=[^=]/);
  assert.deepEqual(createWrites, [one(RE.writeCreateBusy, "writeCreateBusy")], "labels.createBusy 写点必须恰为 submitEditor 内 kind 门一行");
  // busy 样本唯一产地：busyLabel 字段仅由 captureDisabledFamilies 的提交窗采样构造
  const bodyCapture = bodyRange(one(RE.defCapture, "defCapture"), "captureDisabledFamilies");
  inBody(one(RE.busyLabelProducer, "busyLabelProducer"), bodyCapture, "busy 样本唯一产地 busyLabel 采样");
});

test("#135 钉 T2：A-057 读点在 editorPhase 即时相（exec 唯一处＋busy 双键读＋SkipGap 均在 editorPhase 体内）", () => {
  const bodyEditor = bodyRange(one(RE.defEditorPhase, "defEditorPhase"), "editorPhase");
  inBody(one(RE.a057Exec, "a057Exec"), bodyEditor, "exec(\"A-057\", theme)");
  inBody(one(RE.busyRead, "busyRead"), bodyEditor, "A-057 busy 双键读点（busyE/busyC）");
  inBody(one(RE.skipGap, "skipGap"), bodyEditor, "A-057 SkipGap 行级登记");
});

test("#135 钉 T3：busyEditLight＝afterSave 相写、editorPhase(light) 之后——light 行结构性写后读", () => {
  const lineRead = one(RE.busyRead, "busyRead"); // 即时相读点（T2 已钉在 editorPhase 体内）
  const lineCallEditor = one(RE.callEditorLight, "callEditorLight");
  const lineCallCapture = one(RE.callCaptureLight, "callCaptureLight");
  const lineWrite = one(RE.writeLight, "writeLight");
  assert.ok(lineRead <= lineCallEditor, `读点(行${lineRead})在 editorPhase("light")(行${lineCallEditor}) 调用期内＝即时相读`);
  assert.ok(lineCallEditor < lineCallCapture && lineCallCapture < lineWrite,
    `light 链应为 editorPhase 调用(行${lineCallEditor}) < captureDisabledFamilies("light")(行${lineCallCapture}) < busyEditLight 写(行${lineWrite})＝写后读缺陷结构；序变即翻转（#127 后挪入 afterSave 时本格红，翻正流程见文件头）`);
});

test("#135 钉 T4：busyEditDark＝afterSave 相写、editorPhase(dark) 之后——dark 行结构性写后读", () => {
  const lineRead = one(RE.busyRead, "busyRead");
  const lineCallEditor = one(RE.callEditorDark, "callEditorDark");
  const lineCallCapture = one(RE.callCaptureDark, "callCaptureDark");
  const lineWrite = one(RE.writeDark, "writeDark");
  assert.ok(lineRead <= lineCallEditor, `读点(行${lineRead})在 editorPhase("dark")(行${lineCallEditor}) 调用期内＝即时相读（同文件单读点，theme 三元取 dark 键）`);
  assert.ok(lineCallEditor < lineCallCapture && lineCallCapture < lineWrite,
    `dark 链应为 editorPhase 调用(行${lineCallEditor}) < captureDisabledFamilies("dark")(行${lineCallCapture}) < busyEditDark 写(行${lineWrite})＝写后读缺陷结构；序变即翻转（翻正流程见文件头）`);
});

test("#135 钉 T5：createBusy＝正确序对照格（submitEditor kind 门写，首个 create 提交早于 editorPhase(light)）", () => {
  const bodySubmit = bodyRange(one(RE.defSubmit, "defSubmit"), "submitEditor");
  inBody(one(RE.writeCreateBusy, "writeCreateBusy"), bodySubmit, "createBusy 唯一写点");
  const bodyFinish = bodyRange(one(RE.defFinishCreate, "defFinishCreate"), "finishCreate");
  all(/await submitEditor\("create"\);/, "submitEditor(\"create\") 调用"); // 存在性
  assert.ok(LINES.slice(bodyFinish.from - 1, bodyFinish.to).some((l) => /await submitEditor\("create"\);/.test(l)),
    "finishCreate 内应有 submitEditor(\"create\")——createBusy 采样的执行路径");
  assert.ok(one(RE.firstCreate, "firstCreate") < one(RE.callEditorLight, "callEditorLight"),
    "首个 create 提交（dataSetup）应先于 editorPhase(light)＝createBusy 写早于读（本格今日即正确序，#127 修正不应破坏此序；若翻转后变红=正确序被误伤，复审）");
});

test("#135 钉 T6：行级 SKIP 登记在骨架内＋busy 窗可达性由 afterSave 相 A-058 覆盖（#135 范围仅限 A-057 相位）", () => {
  const gapMsgLine = LINES[one(RE.skipGap, "skipGap") - 1];
  assert.match(gapMsgLine, /state-unreachable=SKIP gap/, "A-057 SkipGap 登记须含 state-unreachable=SKIP gap 口径（如实登记，不涂绿）");
  const lineCaptureLight = one(RE.callCaptureLight, "callCaptureLight");
  const lineCaptureDark = one(RE.callCaptureDark, "callCaptureDark");
  assert.ok(one(RE.a058Light, "a058Light") > lineCaptureLight, "A-058 light 须在 afterSave busy 采样之后（busy 窗可达性实证位）");
  assert.ok(one(RE.a058Dark, "a058Dark") > lineCaptureDark, "A-058 dark 须在 afterSave busy 采样之后");
});
