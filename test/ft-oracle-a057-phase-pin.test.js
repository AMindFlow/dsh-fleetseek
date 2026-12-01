// Refs #135（A-057 busy 样本写读相位序）正向钉固格 —— 按 #176 钉固规范做成「钉固格」，由反向钉翻正而来。
//
// 翻正依据（文件头旧版写明的三步之①，本次执行）：
//   ① 前置 #127（cdp 超时加固，附 busy 窗可达性由 A-058 afterSave 相实证）已关单；
//   ② lead 书面裁定形态＝A-057 整行挪移至 afterSave busy 采样之后（整行挪移，非 busy 子判拆分），
//      即 #135 票面所载骨架相位改动——#134 只修了 reader 侧表层键名笔误，本包治写后读结构根因。
//   今日树＝修正形状在位，本格绿。
//
// 被钉的修正形状：
//   scripts/oracle-style-50.mjs 的 A-057 断言整行＝顶层函数 a057BusyPhase(theme) 体内唯一一处
//   exec("A-057", theme, …)；调用点在双主题 afterSave 相各自 busy 编辑态样本写点之后
//   （labels.busyEditLight 写 → a057BusyPhase("light")；labels.busyEditDark 写 → a057BusyPhase("dark")）。
//   editorPhase 即时相不再含 A-057 exec/busy 读点，原位只留一行指针注释（纯注释，零取数零判定）。
//   断言主体判据、期望值、SkipGap 诚实缺样分支逐字未动——本包只动「所在位置」。
//
// 绿/红语义（正向钉，#176 先红后绿姿势；翻正两态＋变异自证实录见 commit message 与交付记录）：
//   绿 ＝ 修正形状在位（写先于读，A-057 两行有实测机会）。真机侧「A-057 light/dark 由 SKIP 转实测
//        PASS」由 lead 编排的 oracle 实跑确认并登记，本格不代跑真机、不代涂结论。
//   红 ＝ 相位漂移回退：A-057 exec／busy 读点重新落回 editorPhase 体内、调用点挪回同主题 busyEdit
//        写点之前、a057BusyPhase 定义或调用点被增删、SkipGap 退路被摘（诚实缺样不再 SKIP＝涂绿风险）。
//        任何骨架字节改动都先碰 FT-009#6 哈希钉而红，本格随后为那次改动供语义说明；
//        红后停下打回 lead 裁决，走 FT-009#6 豁免＋哈希重钉先例流程，不得就地改断言迁就骨架。
//   哈希基线单源＝FT-009#6（test/ft-oracle-mapping.test.js）；本文件不写任何具体哈希值，避免双源漂移
//   （姿势照 #127 钉固格与旧版本文件头先例）。静态行序＝现单一主流程的执行序；骨架若改非线性调度，
//   任何字节改动先触发 FT-009#6。
//
// 全矩阵覆盖声明（#176#2，A-057 busy 面写/读/行三格全装架，无默默缺席；今日相位序＝写先于读·修正格）：
//   ┌ 格                     │ 写者                                      │ 读者                                        │ 今日相位序          │ 今日行态                       │ 钉=
//   │ labels.busyEditLight   │ afterSave：captureDisabledFamilies("light") │ a057BusyPhase("light")＝afterSave 写点之后     │ 写早于读（修正格）  │ light 行实测有机会（真机待 lead 编排） │ T3
//   │ labels.busyEditDark    │ afterSave：captureDisabledFamilies("dark")  │ a057BusyPhase("dark")＝afterSave 写点之后     │ 写早于读（修正格）  │ dark 行实测有机会（真机待 lead 编排）  │ T4
//   │ labels.createBusy      │ submitEditor("create")＠dataSetup（finishCreate 内 kind 门） │ a057BusyPhase 两调用点（更晚）        │ 写早于读（正确格）  │ 与 busyE 同窗可读                │ T5
//   │ 行级 SKIP 登记（诚实缺样退路，light+dark 两主题行） │ 骨架 SkipGap(!busyE||!busyC)，仍在 a057BusyPhase 体内 │ —                        │ 退路在位          │ busy 窗未采到时仍如实 SKIP        │ T2+T6
//   本格自身零 node:test SKIP（静态格全装架）；未静态覆盖维＝oracle 实跑相输出（A-057 两行由 SKIP 转实测
//   发生在真机运行，由 lead 编排的实跑日志／发布记录如实登记＝验证缺口不涂绿），属真机侧已登记缺口，
//   不在本静态格内重复造 skip 格——登记位置＝骨架 SkipGap 断言（T6 钉其存在）+ 发布记录，非本文件沉默缺席。
//
// 范围红线（lead 裁定 2026-12-01）：零 CATALOG_TEXT 改动、零判据/期望值改动、不新增 SKIP 涂绿；
// 骨架相位改动属 #135 票面所载（FT-009#6 豁免消息串已记，Refs #135）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../scripts/oracle-style-50.mjs", import.meta.url), "utf8");
const LINES = SRC.split("\n");

const hitsOf = (re) => LINES.reduce((acc, l, i) => (re.test(l) ? [...acc, i + 1] : acc), []);
function one(re, what) {
  const hits = hitsOf(re);
  assert.equal(hits.length, 1, `锚点「${what}」应全文唯一，实得 ${hits.length} 处（行 ${JSON.stringify(hits)}）——骨架形状漂移，本格需按文件头绿/红语义复审`);
  return hits[0];
}
function all(re, what) {
  const hits = hitsOf(re);
  assert.ok(hits.length > 0, `锚点「${what}」全文缺席——骨架形状漂移，本格需按文件头绿/红语义复审`);
  return hits;
}
/** 顶层函数体范围（1-based，含端点）：定义行 +1 起到其后首个行首 `}`（本文件顶层函数缩进闭合姿势）。 */
function bodyRange(defLine, what) {
  const idx = LINES.findIndex((l, i) => i >= defLine && /^\}\s*$/.test(l));
  assert.notEqual(idx, -1, `「${what}」(行 ${defLine}) 未找到行首 } 闭合——顶层函数缩进姿势改变，本格需按文件头绿/红语义复审`);
  return { from: defLine + 1, to: idx };
}
const inBody = (ln, body, what) =>
  assert.ok(ln >= body.from && ln <= body.to, `「${what}」(行 ${ln}) 应位于函数体 行${body.from}-${body.to} 内——相位归属已变，翻转条件见文件头`);
/** 函数体内的命中行号（范围受限审计：修正形状要求即时相体内零命中、挪移位内全命中）。 */
const hitsIn = (body, re) =>
  LINES.slice(body.from - 1, body.to).reduce((acc, l, i) => (re.test(l) ? [...acc, body.from + i] : acc), []);
const absentIn = (body, re, what) =>
  assert.deepEqual(hitsIn(body, re), [], `「${what}」应不在函数体 行${body.from}-${body.to} 内，实得行 ${JSON.stringify(hitsIn(body, re))}——A-057 相位漂移回退（见文件头红语义）`);

// ── 锚点（断言一律按语义锚，不钉裸行号；#135 挪移后行号整体位移属预期）──
const RE = {
  defEditorPhase: /^async function editorPhase\(theme, doShot\) \{$/,           // editorPhase 定义（体内应零 A-057 取数）
  defA057: /^async function a057BusyPhase\(theme\) \{$/,                         // #135 新增顶层函数：A-057 整行唯一归属
  defCapture: /^async function captureDisabledFamilies\(theme = "light"\) \{$/, // busy 家族采样器定义
  defSubmit: /^async function submitEditor\(kind\) \{$/,                         // createBusy 写者所在函数
  defFinishCreate: /^async function finishCreate\(name, key\) \{$/,              // create 提交路径
  a057Exec: /^\s*await exec\("A-057", theme, async \(\) => \{$/,                 // A-057 唯一 exec 位（挪移后在 a057BusyPhase 体内）
  busyRead: /const busyE = theme === "light" \? labels\.busyEditLight : labels\.busyEditDark; const busyC = labels\.createBusy;/, // #134 更正后读点（#135 随整行同迁）
  skipGap: /^\s*if \(!busyE \|\| !busyC\) throw new SkipGap\(/,                  // 诚实缺样退路（仍在 a057BusyPhase 体内）
  callA057Light: /^\s*await a057BusyPhase\("light"\);$/,                         // #135 light 调用点（afterSave busy 写点之后）
  callA057Dark: /^\s*await a057BusyPhase\("dark"\);$/,                           // #135 dark 调用点（同上）
  pointer: /^\s*\/\/.*A-057.*挪出即时相.*a057BusyPhase.*$/,                       // editorPhase 原位指针注释（纯注释零取数）
  callEditorLight: /^\s*await editorPhase\("light", true\);$/,                   // editorPhase(light) 调用点
  callEditorDark: /^\s*await editorPhase\("dark", false\);$/,                    // editorPhase(dark) 调用点
  callCaptureLight: /fam = await captureDisabledFamilies\("light"\);/,           // afterSave 相（light busy 采样）
  callCaptureDark: /famDark = await captureDisabledFamilies\("dark"\);/,         // afterSave 相（dark busy 采样）
  writeLight: /^\s*labels\.busyEditLight = fam \? fam\.busyLabel : null;$/,      // light busy 样本写点
  writeDark: /^\s*labels\.busyEditDark = famDark \? famDark\.busyLabel : null;$/, // dark busy 样本写点
  busyLabelProducer: /^\s*busyLabel: btn \? \(btn\.textContent \|\| ''\)\.trim\(\) : null,$/, // busy 样本唯一产地
  writeCreateBusy: /if \(kind === "create" && !labels\.createBusy\) labels\.createBusy = b;/, // kind 门唯一写点
  firstCreate: /^\s*await finishCreate\("Oracle Alpha", KEY_A\);$/,              // dataSetup 首个 create 提交
  a058Light: /^\s*await exec\("A-058", "light", async \(\) => \{$/,              // busy 窗可达性实证位（light）
  a058Dark: /^\s*await exec\("A-058", "dark", async \(\) => \{$/,                // busy 窗可达性实证位（dark）
};

test("#135 钉 T1：修正形状锚点存在且唯一 + 写点/调用点全量审计（骨架自卫，防锚点漂移致本格假绿）", () => {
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
  // A-057 单一实现审计（#135）：定义恰一处、exec("A-057") 恰一处、调用点恰两处——整行挪移不许复制成两份。
  assert.equal(hitsOf(RE.defA057).length, 1, "a057BusyPhase 定义必须唯一（复制两份＝双实现漂移温床）");
  assert.equal(hitsOf(RE.a057Exec).length, 1, "exec(\"A-057\") 必须唯一（断言主体单一实现，勿复制两份）");
  assert.deepEqual(hitsOf(/^\s*await a057BusyPhase\(/).sort((a, b) => a - b),
    [one(RE.callA057Light, "callA057Light"), one(RE.callA057Dark, "callA057Dark")].sort((a, b) => a - b),
    "a057BusyPhase 调用点必须恰为 light/dark 两主题 afterSave 各一处");
});

test("#135 钉 T2：A-057 读点已离 editorPhase 即时相、整行落在 a057BusyPhase 体内（exec＋busy 双键读＋SkipGap）", () => {
  const bodyEditor = bodyRange(one(RE.defEditorPhase, "defEditorPhase"), "editorPhase");
  const bodyA057 = bodyRange(one(RE.defA057, "defA057"), "a057BusyPhase");
  // 即时相零残留：exec 位、busy 读点、SkipGap 登记三锚都不许再出现在 editorPhase 体内。
  absentIn(bodyEditor, RE.a057Exec, "exec(\"A-057\", theme)");
  absentIn(bodyEditor, RE.busyRead, "A-057 busy 双键读点（busyE/busyC）");
  absentIn(bodyEditor, RE.skipGap, "A-057 SkipGap 行级登记");
  // 原位指针注释在位且为纯注释行（零取数零判定——留痕不得夹带可执行语句）。
  const ptr = hitsIn(bodyEditor, RE.pointer);
  assert.equal(ptr.length, 1, `editorPhase 原位应恰留一行 A-057 挪移指针注释，实得 ${JSON.stringify(ptr)}`);
  assert.ok(!/exec\(|labels\./.test(LINES[ptr[0] - 1]), `指针注释(行${ptr[0]})含可执行形态＝不再是纯注释留痕：${LINES[ptr[0] - 1].slice(0, 60)}`);
  // 挪移位全命中：三锚均在 a057BusyPhase 体内（断言主体单一实现随整行同迁）。
  inBody(one(RE.a057Exec, "a057Exec"), bodyA057, "exec(\"A-057\", theme)");
  inBody(one(RE.busyRead, "busyRead"), bodyA057, "A-057 busy 双键读点（busyE/busyC）");
  inBody(one(RE.skipGap, "skipGap"), bodyA057, "A-057 SkipGap 行级登记");
});

test("#135 钉 T3：light 链＝写先于读（editorPhase 调用 < busy 采样 < busyEditLight 写 < a057BusyPhase(light)）", () => {
  const lineCallEditor = one(RE.callEditorLight, "callEditorLight");
  const lineCallCapture = one(RE.callCaptureLight, "callCaptureLight");
  const lineWrite = one(RE.writeLight, "writeLight");
  const lineCallA057 = one(RE.callA057Light, "callA057Light");
  const lineRead = one(RE.busyRead, "busyRead"); // 读点现居 a057BusyPhase 体内（T2 已钉）
  assert.ok(lineCallEditor < lineCallCapture && lineCallCapture < lineWrite && lineWrite < lineCallA057,
    `light 链应为 editorPhase 调用(行${lineCallEditor}) < captureDisabledFamilies("light")(行${lineCallCapture}) < busyEditLight 写(行${lineWrite}) < a057BusyPhase("light")(行${lineCallA057})＝修正格；调用点回到写点之前即 #135 缺陷复现（红语义见文件头）`);
  assert.ok(lineRead < lineCallA057, `读点(行${lineRead})在 a057BusyPhase 定义体内、调用点(行${lineCallA057})之后执行＝运行期读在写之后`);
});

test("#135 钉 T4：dark 链＝写先于读（editorPhase 调用 < busy 采样 < busyEditDark 写 < a057BusyPhase(dark)）", () => {
  const lineCallEditor = one(RE.callEditorDark, "callEditorDark");
  const lineCallCapture = one(RE.callCaptureDark, "callCaptureDark");
  const lineWrite = one(RE.writeDark, "writeDark");
  const lineCallA057 = one(RE.callA057Dark, "callA057Dark");
  const lineRead = one(RE.busyRead, "busyRead");
  assert.ok(lineCallEditor < lineCallCapture && lineCallCapture < lineWrite && lineWrite < lineCallA057,
    `dark 链应为 editorPhase 调用(行${lineCallEditor}) < captureDisabledFamilies("dark")(行${lineCallCapture}) < busyEditDark 写(行${lineWrite}) < a057BusyPhase("dark")(行${lineCallA057})＝修正格；调用点回到写点之前即 #135 缺陷复现（红语义见文件头）`);
  assert.ok(lineRead < lineCallA057, `读点(行${lineRead})在 a057BusyPhase 定义体内、调用点(行${lineCallA057})之后执行＝运行期读在写之后（theme 三元取 dark 键）`);
});

test("#135 钉 T5：createBusy＝正确序对照格（submitEditor kind 门写，首个 create 提交早于两主题 a057BusyPhase 调用）", () => {
  const bodySubmit = bodyRange(one(RE.defSubmit, "defSubmit"), "submitEditor");
  inBody(one(RE.writeCreateBusy, "writeCreateBusy"), bodySubmit, "createBusy 唯一写点");
  const bodyFinish = bodyRange(one(RE.defFinishCreate, "defFinishCreate"), "finishCreate");
  all(/await submitEditor\("create"\);/, "submitEditor(\"create\") 调用"); // 存在性
  assert.ok(LINES.slice(bodyFinish.from - 1, bodyFinish.to).some((l) => /await submitEditor\("create"\);/.test(l)),
    "finishCreate 内应有 submitEditor(\"create\")——createBusy 采样的执行路径");
  const lineFirstCreate = one(RE.firstCreate, "firstCreate");
  assert.ok(lineFirstCreate < one(RE.callEditorLight, "callEditorLight"),
    "首个 create 提交（dataSetup）应先于 editorPhase(light)＝createBusy 写早于旧读点（#135 挪移后仍成立＝正确序未被误伤）");
  assert.ok(lineFirstCreate < one(RE.callA057Light, "callA057Light") && lineFirstCreate < one(RE.callA057Dark, "callA057Dark"),
    "createBusy 写（dataSetup 首个 create）应先于两主题 a057BusyPhase 调用＝挪移后 createBusy 侧仍为写先于读");
});

test("#135 钉 T6：诚实缺样退路仍在 a057BusyPhase 体内＋插入位形如票面（写点之后、同主题 A-058 之前）＋busy 窗可达性由 A-058 覆盖", () => {
  const bodyA057 = bodyRange(one(RE.defA057, "defA057"), "a057BusyPhase");
  inBody(one(RE.skipGap, "skipGap"), bodyA057, "A-057 SkipGap 行级登记（诚实缺样退路）");
  const gapMsgLine = LINES[one(RE.skipGap, "skipGap") - 1];
  assert.match(gapMsgLine, /state-unreachable=SKIP gap/, "A-057 SkipGap 登记须含 state-unreachable=SKIP gap 口径（如实登记，不涂绿）");
  const lineCaptureLight = one(RE.callCaptureLight, "callCaptureLight");
  const lineCaptureDark = one(RE.callCaptureDark, "callCaptureDark");
  assert.ok(one(RE.a058Light, "a058Light") > lineCaptureLight, "A-058 light 须在 afterSave busy 采样之后（busy 窗可达性实证位）");
  assert.ok(one(RE.a058Dark, "a058Dark") > lineCaptureDark, "A-058 dark 须在 afterSave busy 采样之后");
  // 票面裁定插入位：busy 写点之后、同主题 A-058 之前（lead 书面裁定；位置漂移＝相位改动偏离票面，停下打回裁决）。
  assert.ok(one(RE.writeLight, "writeLight") < one(RE.callA057Light, "callA057Light") && one(RE.callA057Light, "callA057Light") < one(RE.a058Light, "a058Light"),
    "a057BusyPhase(\"light\") 应落在 busyEditLight 写点之后、A-058 light 之前（#135 票面插入位）");
  assert.ok(one(RE.writeDark, "writeDark") < one(RE.callA057Dark, "callA057Dark") && one(RE.callA057Dark, "callA057Dark") < one(RE.a058Dark, "a058Dark"),
    "a057BusyPhase(\"dark\") 应落在 busyEditDark 写点之后、A-058 dark 之前（#135 票面插入位）");
});
