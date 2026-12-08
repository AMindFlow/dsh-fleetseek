// Refs #205（oracle 宿主防节流加固——macOS App Nap/occlusion 节流 wedged 事故真修）正向钉固格。
//
// 来源（lead 定罪立项，活体尸检三份，全部在 artifacts/oracle-style-50/）：
//   ①run-main-final-20261202-212149（树 7e04cb6，高载伴生）：dark 相 A-020 后 CDP evaluate >45s
//     无应答，#142 cdp 硬超时防线 exit 1（中断前 85P/0F）；
//   ②run-main-final2-20261202-213813（树 cbfe7d1，load1 全程<2.2）：light 相 A-020 后同栈点 wedge
//     （中断前 27P/0F）——负载假说破产；
//   ③run-bisect197-20261202-214640（revert-#197 诊断树，完整 157/0/8）：轮中亦现 19→39s 可恢复
//     静默集，尸检三帧＝被测实例全进程 CPU≈0%、栈停 kevent/mach_msg 纯等待、frontmost=Safari
//     （宿主窗非焦点）。
//   定罪＝macOS 对非焦点/被遮挡 Electron 窗口的后台节流与 App Nap：宿主窗入后台→渲染定时器冻结
//   →CDP Runtime.evaluate 永不返回；stall <45s 可恢复（③实证 39s 近失集＝同签名）、>45s 触发
//   防线（①②实证）。台架自诞生即用裸启动（仅 remote-debugging-port＋user-data-dir，脚本 :204），
//   从未加防节流旗标——白天焦点态未露馅，夜间人类活跃期成锤。
//   修复＝spawn args 追加防节流三旗标（--disable-backgrounding-occluded-windows /
//   --disable-renderer-backgrounding / --disable-background-timer-throttling）＋ spawn 行上方
//   Refs #205 因由注释。判定语义、断言、流程、exit 码零改动。
//
// 绿/红语义（正向钉，先红后绿＝#176 bug 修复 PR 姿势；红态实录＝对未改骨架 :204 裸启动两旗标态，
//   T1/T2 精准红，变异自证与两态记录见 commit message 与交付记录）：
//   绿 ＝ 防节流面在位：spawn args 恰含两既有旗标＋三防节流旗标（T1 逐旗标命名断言，顺序不钉）、
//        spawn 行上方紧邻注释含 Refs #205（T1）、args 无任何第 6 旗标（T2）、CATALOG 行 sha 不变
//        （T3）、整文件哈希基线仍由 FT-009#6 单源钉（T4）。
//   红 ＝ 防节流面漂移：任一旗标缺失／出现额外新增旗标／spawn 锚点漂移／Refs #205 注释摘除／
//        CATALOG 行被动过。红后停下打回 lead 裁决，走 FT-009#6 豁免＋哈希重钉先例流程，
//        不得就地改断言迁就骨架。
//   变异自证（#176）：临时删除任一防节流旗标 → T1 对应旗标断言精准红（消息点名该旗标）；
//   还原 → cmp 与基线逐字节一致 → 绿。
//
// 全矩阵覆盖声明（#176#2，旗标钉／哨兵／CATALOG 不变／哈希单源／真机活体五格全装架，无默默缺席）：
//   ┌ 格                │ 钉什么                                                                │ 格位            │
//   │ spawn 旗标钉      │ spawn args 恰含 2 既有＋3 防节流旗标（语义锚定位、顺序不钉）＋Refs #205 注释 │ T1     │
//   │ 无其他新增旗标哨兵│ spawn args 数组旗标全集＝5 旗标封闭集，零第 6 项；数组恰 5 项          │ T2              │
//   │ CATALOG 行哈希钉随动│ 该行 sha256 ＝ f7c55bd6…（#253 计费文案事实修正重钉后值；此前＝d21b98a2… #247 A-044 九类型重钉、2a922e1b… #165/#127/#135/#192 各包登记值） │ T3              │
//   │ 哈希单源          │ mapping 整文件 sha assert 恰一处；本文件零整文件哈希                   │ T4              │
//   │ 真机活体          │ 完整 oracle 轮（人类活跃/夜间时段最佳）零 wedge＝CDP evaluate 全 <45s 应答 │ T5（显式 SKIP）│
//   T5 SKIP 理由：验收事实是合并后真机实战轮的运行事实（157/0/8 且零 wedge，run 日志入账），
//   由 lead 编排实战轮入账；本静态格不代跑真机、不代涂结论；验证缺口不涂绿（#176）。
//   哈希基线单源＝FT-009#6（test/ft-oracle-mapping.test.js）；本文件不含 oracle 整文件哈希常量，
//   唯一 64-hex 常量＝CATALOG 行级 sha（T3 的钉对象本身，非文件基线，不违单源）。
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

// ── 锚点与旗标对表（断言按语义锚，不钉裸行号、不钉旗标顺序；本包对骨架的唯一改动＝:204 spawn args
//    三防节流旗标＋spawn 行上方 Refs #205 注释，其余字节零变化）──
const RE = {
  spawnCall: /^child = spawn\(ELECTRON, \[/, // 宿主启动唯一 spawn（事故定罪点，票面 :204）
  refsComment: /^\s*\/\/.*Refs #205/,        // spawn 行上方因由注释
};
// 既有两旗标（裸启动原物，逐字节原样）＋防节流三旗标（#205 追加，字面量精确串）。
const FLAGS = {
  "既有 --remote-debugging-port": /`--remote-debugging-port=\$\{PORT\}`/,
  "既有 --user-data-dir": /`--user-data-dir=\$\{CHROME_DATA\}`/,
  "防节流 --disable-backgrounding-occluded-windows": /`--disable-backgrounding-occluded-windows`/,
  "防节流 --disable-renderer-backgrounding": /`--disable-renderer-backgrounding`/,
  "防节流 --disable-background-timer-throttling": /`--disable-background-timer-throttling`/,
};
// 封闭集（T2 哨兵）：spawn args 数组里 -- 开头旗标名的全集，恰此五个、零其他。
const EXPECTED_FLAG_NAMES = [
  "--remote-debugging-port",
  "--user-data-dir",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
];

/** 从 spawn 调用行提取 args 数组体（第一个 `]` 即 args 数组闭合——数组内无方括号、无逗号嵌套）。 */
function spawnArgsBody(line) {
  const m = LINES[line - 1].match(/spawn\(ELECTRON,\s*\[([^\]]*)\]/);
  assert.ok(m, `spawn 调用行(行${line}) args 数组提取失败——调用形状漂移（非 \`spawn(ELECTRON, [...]\` 姿势），本格按文件头走豁免复审`);
  return m[1];
}

test("#205 钉 T1：spawn args 恰含三防节流旗标＋两既有旗标（语义锚、顺序不钉）＋行上方 Refs #205 注释", () => {
  const lSpawn = one(RE.spawnCall, "spawnCall（宿主启动点，票面 :204）");
  const body = spawnArgsBody(lSpawn);
  // 逐旗标命名断言：变异自证的「对应格精准红」＝删除任一旗标时本循环首个失败消息点名该旗标。
  for (const [what, re] of Object.entries(FLAGS)) {
    assert.ok(re.test(body), `spawn args 必须含「${what}」——缺失＝#205 防节流面破损（App Nap/occlusion wedged 事故复发形状，事故链见文件头）`);
  }
  // spawn 行上方紧邻注释块必须记 Refs #205 因由（追加面自我说明的骨架内凭证）。
  let l = lSpawn - 1;
  const block = [];
  while (l >= 1 && /^\s*\/\//.test(LINES[l - 1])) { block.unshift(LINES[l - 1]); l--; }
  assert.ok(block.length >= 1, `spawn 行(行${lSpawn})上方必须有紧邻注释块（#205 票面：追加旗标须记因由）`);
  assert.ok(block.some((s) => RE.refsComment.test(s)), `spawn 上方注释块必须含 Refs #205 行（实得 ${block.length} 行注释无此 Refs）`);
});

test("#205 钉 T2：无其他新增旗标哨兵——spawn args 旗标全集＝5 旗标封闭集，数组恰 5 项零第 6 项", () => {
  const lSpawn = one(RE.spawnCall, "spawnCall（宿主启动点，票面 :204）");
  const body = spawnArgsBody(lSpawn);
  const items = body.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  assert.equal(items.length, EXPECTED_FLAG_NAMES.length,
    `spawn args 数组应恰 ${EXPECTED_FLAG_NAMES.length} 项（2 既有＋3 防节流，零其他），实得 ${items.length} 项：${JSON.stringify(items)}`);
  const names = [...body.matchAll(/--[\w-]+/g)].map((m) => m[0]).sort();
  assert.deepEqual(names, [...EXPECTED_FLAG_NAMES].sort(),
    `spawn args 旗标全集必须＝票面五旗标封闭集（顺序不钉），实得 ${JSON.stringify(names)}——任何第 6 旗标＝豁免面外的启动面漂移，打回 lead 裁决`);
});

test("#205 钉 T3：CATALOG_TEXT 行 sha 不变格（本包红线：目录零改动；#247/#253 按直令重钉后新基线）", () => {
  const idx = hitsOf(/^const CATALOG_TEXT = /);
  assert.equal(idx.length, 1, "CATALOG_TEXT 行应唯一");
  const sha = createHash("sha256").update(LINES[idx[0] - 1] + "\n").digest("hex");
  // #247 翻钉（Refs #221 DR-4，用户 2026-12-08 直令；NAM-004 fa13eb6/O-7 先例）：唯一差异＝A-044 行
  // 九类型扩容（见 ft-oracle-mapping FT-009#6 翻钉记录）；旧值 2a922e1b…＝#165/#127/#135/#192 世代
  // 各包登记值（启动面加固仍不触目录，本红线语义＝此后启动面改动不得再触此行）。
  // 再翻钉（Refs #253，纯文案事实修正包，NAM-005 只动文案值与注记、判定逻辑零改）：唯一差异＝A-044
  // notes 计费口径句「社媒 URL 5–50」→「社媒 URL 按类型与数据源 2–50」（官方 billing.mdx 核日期
  // 2026-12-08）；红线语义不变＝启动面/采样面改动仍不得触此行，文案触行只准 #253 这一类事实修正。
  assert.equal(sha, "f7c55bd600fbe87f2440fad091ba11081c77b2d26df1484bd5d67386fc131740",
    "CATALOG 行 sha256 必须与 #247/#253 重钉后各包登记值同值（启动面加固不触目录）");
});

test("#205 钉 T4：哈希单源声明格——oracle 整文件 sha 基线单源＝FT-009#6；本文件零整文件哈希", () => {
  const mapSrc = readFileSync(new URL("./ft-oracle-mapping.test.js", import.meta.url), "utf8");
  const hashAsserts = mapSrc.match(/assert\.equal\(sha, "[0-9a-f]{64}"/g) || [];
  assert.equal(hashAsserts.length, 1, "FT-009#6 哈希基线 assert 须在 mapping 全文恰一处（出现第二源＝双源漂移，打回 lead 复审）");
  const ownSrc = readFileSync(new URL(import.meta.url), "utf8");
  const ownHashes = ownSrc.match(/["'][0-9a-f]{64}["']/g) || [];
  assert.equal(ownHashes.length, 1, "本文件唯一 64-hex 常量＝CATALOG 行级 sha（T3 钉对象）；不得含 oracle 整文件哈希（防双源漂移）");
  assert.ok(ownHashes[0].includes("f7c55bd6"), "本文件唯一 64-hex 常量必须是 CATALOG 行 sha（#253 重钉后），不是文件基线");
});

test("#205 钉 T5：真机活体格（人类活跃/夜间时段完整 oracle 轮零 wedge——CDP evaluate 全 <45s 应答）", {
  skip: "#176 显式 SKIP：零 wedge 是合并后真机实战轮的运行事实（完整 157 PASS/0 FAIL/8 SKIP、夜间人类活跃期跑最佳——若夜间轮仍零 wedge 即实战验证，Refs #205 票面验收），由 lead 编排实战轮入账；静态格不代跑真机、不代涂结论（#176）。",
}, () => {});
