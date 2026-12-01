// Refs #127（oracle 超时/失败信息带窗名归因——#127 剩余量）正向钉固格 —— 按 #176 钉固规范做成「钉固格」。
//
// 来源：#127 原始诉求三点——①cdp() 加超时（已由 #142 吸收：45s 硬超时）；③启动前孤儿自检（已由 #165
// 吸收：orphanSelfCheck）；本格钉 ②——超时/无应答错误文本额外携带「当前窗名＋当前断言格」归因：
// 旧错误只有方法名，日志无法直接看出当时正在跑哪个区段（如 v4EditorCases）的哪一行断言、哪个主题。
//
// 绿/红语义（正向钉，先红后绿＝#176 bug 修复 PR 姿势；红态实录见交付记录）：
//   绿 ＝ 归因面在位：cdp 超时 reject 消息含 [窗=… 断言=…] 槽、banner 首句更新 ctxWindow、
//        exec 进入置起 ctxExec 且 finally 还原，且哈希基线仍由 FT-009#6 单源钉——本文件刻意不钉哈希，
//        避免双源漂移（姿势照 ft-oracle-a057-phase-pin.test.js 文件头 :32-33 先例）。实施改动一后＝绿。
//   红 ＝ 骨架形状漂移：归因槽被删／上下文注入点挪位或消失／exec 判定形状（catch→rec PASS/FAIL/SKIP）
//        被动过／mapping 出现第二个对 oracle-style-50.mjs 的哈希基线 assert。红后停下打回 lead 裁决，
//        走 FT-009#6 豁免＋哈希重钉先例流程处理，本格为那次改动供语义说明。
//   变异自证（#176）：临时删 cdp reject 消息的 [窗= 槽 → T1 精准红；还原 → 绿。
//
// 全矩阵覆盖声明（#176#2，注入两格＋消费格＋哈希单源格＋真机格全装架，无默默缺席）：
//   ┌ 格                          │ 钉什么                                              │ 格位        │
//   │ exec()（上下文置起点）      │ 进入置 ctxExec=id·theme、finally 还原＋判定形状零改动│ T2          │
//   │ banner()（上下文更新点）    │ 首句 ctxWindow=label＋模块级声明先于一切调用点      │ T3          │
//   │ cdp()（归因消费点）         │ 超时 reject 消息 [窗=${ctxWindow}…断言=…] 槽＋时长槽不变│ T1        │
//   │ 哈希单源                    │ mapping 全文对 oracle-style-50.mjs 的 sha256 基线 assert 恰一处；本文件零哈希常量│ T4 │
//   │ 真机触发（真实 wedged 超时）│ run 日志错误行实含 [窗=… 断言=…]                     │ T5（显式 SKIP）│
//   T5 SKIP 理由：触发需真机合成/渲染侧 wedged（run-acc13 定案形状），静态格构造不出；真机侧由
//   run-acc 日志按窗名/断言槽如实核对，本静态格不造伪超时格。除 T5 外本格静态格全装架。
import test from "node:test";
import assert from "node:assert/strict";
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

// ── 锚点（断言一律按语义锚，不钉裸行号；本包对骨架的唯一改动＝错误消息归因面，见 FT-009#6 重钉注记）──

test("#127 钉 T1：cdp() 超时 reject 消息含窗名槽＋断言槽（时长槽与 reject/resolve 路径零改动）", () => {
  const defLine = one(/^function cdp\(method, params = \{\}, ms = 45000\) \{$/, "defCdp（默认超时 45000ms——时长零改动）");
  const body = bodyRange(defLine, "cdp");
  const inBodyLines = LINES.slice(body.from - 1, body.to);
  const timeoutLines = inBodyLines.filter((l) => /reject\(new Error\(`CDP \$\{method\}/.test(l));
  assert.equal(timeoutLines.length, 1, "cdp 体内超时无应答 reject 模板应恰一处");
  const tLine = timeoutLines[0];
  assert.ok(tLine.includes("[窗=${ctxWindow}"), "超时消息须带窗名槽字面量 [窗=$ 加 ctxWindow 注入——无归因=日志分不出区段（Refs #127）");
  assert.ok(tLine.includes('${ctxExec ? " 断言=" + ctxExec : ""}'), '超时消息须带断言槽（ctxExec 空＝exec 外调用时省略，窗名槽仍在）');
  assert.ok(tLine.includes(">${Math.round(ms / 1000)}s"), "超时时长槽须仍为 ms/1000 秒制（时长零改动，#142 语义）");
  assert.ok(inBodyLines.some((l) => l.includes("pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });")),
    "reject/resolve 清算路径须字节原样（本包＝纯错误文本面）");
});

test("#127 钉 T2：exec() 进入置起 ctxExec、finally 还原，且 rec PASS/FAIL/SKIP 判定形状零改动（钉 catch）", () => {
  const defLine = one(/^async function exec\(id, theme, fn\) \{$/, "defExec");
  const body = bodyRange(defLine, "exec");
  const lines = LINES.slice(body.from - 1, body.to);
  const setIdx = lines.findIndex((l) => l.includes("ctxExec = `") && l.includes("${id}") && l.includes("${theme}"));
  assert.notEqual(setIdx, -1, "exec 进入须置 ctxExec=id·theme（id·theme 两段齐全，Refs #127 归因）");
  assert.equal(lines.filter((l) => l.includes("ctxExec = `")).length, 1, "ctxExec 置起点须恰一处（exec 是唯一断言格入口）");
  const tryIdx = lines.findIndex((l) => /^\s*try \{/.test(l));
  const catchIdx = lines.findIndex((l) => /^\s*catch \(err\) \{$/.test(l));
  const finallyIdx = lines.findIndex((l) => l.includes('finally { ctxExec = ""; }'));
  assert.notEqual(finallyIdx, -1, 'exec 须 finally 还原 ctxExec = ""（exec 外超时仅带窗名槽）');
  assert.ok(setIdx < tryIdx && tryIdx < catchIdx && catchIdx < finallyIdx,
    `序须为 置起(${setIdx}) < try(${tryIdx}) < catch(${catchIdx}) < finally(${finallyIdx})——fn 体内超时须可见 ctxExec、离开断言格必还原`);
  // 判定形状钉（rec 三态与 catch 分支字节原样——本包禁改判据/rec 语义）：
  assert.ok(lines.some((l) => l.includes('try { const { measured } = await fn(); rec(id, theme, measured, "PASS"); }')), "PASS 判定行须原样");
  assert.ok(lines.some((l) => l.includes('if (err instanceof SkipGap) rec(id, theme, `state-unreachable: ${err.message}`, "SKIP", err.message);')), "SKIP 判定行须原样");
  assert.ok(lines.some((l) => l.includes('else rec(id, theme, `${(err && err.message) || err}`, "FAIL");')), "FAIL 判定行须原样");
});

test("#127 钉 T3：ctxWindow/ctxExec 模块级声明先于首个 banner 调用点，banner() 体首句更新 ctxWindow（输出模板零改动）", () => {
  // TDZ 自卫：orphanSelfCheck()（:89 处调用）体内 banner() 早于 banner 定义运行（函数提升），
  // let 声明若落在调用点之后就踩 ReferenceError 炸启动——声明位置即正确性的一部分，钉住。
  const declWin = one(/^let ctxWindow = "启动段";$/, 'ctxWindow 模块级声明（初值=启动段）');
  const declExec = one(/^let ctxExec = "";$/, "ctxExec 模块级声明（初值=空串）");
  const firstCall = hitsOf(/^\s*banner\(/)[0];
  assert.ok(firstCall !== undefined, "骨架应存在 banner 调用点");
  assert.ok(declWin < firstCall && declExec < firstCall,
    `ctx 声明（${declWin}/${declExec}）须先于首个 banner 调用（行 ${firstCall}）——否则 TDZ ReferenceError 炸启动段`);
  const defBanner = one(/^function banner\(label, message\) \{/, "defBanner（单行式）");
  const line = LINES[defBanner - 1];
  assert.ok(line.includes("ctxWindow = label;"), "banner 体首句须更新 ctxWindow = label（窗名＝当前区段 banner label）");
  const logIdx = line.indexOf("console.log(");
  assert.ok(logIdx > line.indexOf("ctxWindow = label;"), "ctxWindow 更新须在 console.log 之前＝体首句，不改输出行为");
  assert.ok(line.includes("[oracle-style-50] ${label}: ${message}"), "banner 输出模板须字节原样（纯上下文更新，零输出行为改动）");
});

test("#127 钉 T4：哈希单源声明格——mapping 全文对 oracle-style-50.mjs 的 sha256 基线 assert 恰一处（防双源漂移）", () => {
  const mapSrc = readFileSync(new URL("./ft-oracle-mapping.test.js", import.meta.url), "utf8");
  const hashAsserts = mapSrc.match(/assert\.equal\(sha, "[0-9a-f]{64}"/g) || [];
  assert.equal(hashAsserts.length, 1, "FT-009#6 哈希基线 assert 须在 mapping 全文恰一处（出现第二源＝双源漂移，打回 lead 复审）");
  const hashComputes = mapSrc.match(/createHash\("sha256"\)\.update\(buf\)/g) || [];
  assert.equal(hashComputes.length, 1, "对 oracle-style-50.mjs 的哈希计算在 mapping 亦须恰一处（FT-009#6 本体）");
  // 自指格：本文件刻意零哈希常量——基线由 FT-009#6 单源钉（a057 文件头 :32-33 姿势先例），本格只钉「单源」事实。
  const ownSrc = readFileSync(new URL(import.meta.url), "utf8");
  assert.equal((ownSrc.match(/["'][0-9a-f]{64}["']/g) || []).length, 0, "本文件不得含任何 64-hex 基线常量（防双源漂移）");
});

test("#127 钉 T5：真机触发现场格（真实 wedged 超时致错误行实含 [窗=… 断言=…]）", {
  skip: "#176 显式 SKIP：触发需真机合成/渲染侧 wedged（run-acc13 定案形状），静态格构造不出真实超时现场；真机侧由 run-acc 日志按窗名/断言槽如实核对，本静态格不造伪超时格（Refs #127）。",
}, () => {});
