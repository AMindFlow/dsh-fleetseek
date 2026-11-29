// PX-010 出网承诺文案（#120 二轮翻转重钉）：上位句「每一次出网路径的改变都可见、可关掉」；
// 新口径三要素=①默认开启 ②条目开关可关 ③改道（重试）事件可见且总闸可关；
// 旧口径清零：「默认关闭」「可钉死仅直连或仅代理」零残留；全局代理/出网文案窗口「升级」零命中（#117）。
// 注：「钉死」一词在 web_fetch provider 语境（撤钉死/钉死办法）合法保留，不在禁用面。
// Oracle 骨架（工作包 #88 + #120）：README 属实施侧改写对象，本钉当前红属预期。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLAUSES = "PX-010";
const readme = readFileSync(path.join(fileURLToPath(new URL("..", import.meta.url)), "README.md"), "utf8");
const lines = readme.split("\n");
// 引用类行（含 markdown URL 语法、指向 upgrade.md 等标识符路径者）不参与「升级」文案判定（PX-010 验收1 括号面）。
const proseLines = lines.filter((l) => !/\]\((docs|http)[^)]*\)/.test(l));

test(`${CLAUSES} 验收1（#120 翻转）：上位句「可见、可关掉」存在且新口径三要素齐备（默认开启 / 条目开关可关 / 改道可见且总闸可关）`, () => {
  const head = lines.slice(0, 80).join("\n");
  assert.match(head, /(出网路径|路径的改变|改变).{0,24}可见、可关掉/, "上位句须改口径为「都可见、可关掉」（PX-010 #120 上位句）");
  const claim = proseLines.filter((l) => /(出网路径|全局代理|自动.*重试|重试)/.test(l) && !/^\s*$/.test(l)).join("\n");
  assert.match(claim, /默认(开启|开)/, "新三要素1：全局代理重试默认开启（#120 反转，原「默认关闭」要素废止）");
  assert.match(claim, /(条目|每个条目).{0,16}(开关|可关)|开关可关/, "新三要素2：条目级开关可关");
  assert.match(claim, /(重试|改道).{0,16}可见|可见.{0,16}(总闸|全局开关)|总闸可关/, "新三要素3：改道事件可见且总闸可关");
});

test(`${CLAUSES} 验收1/2（#120 反转）：旧口径清零——「默认关闭」「可钉死仅直连或仅代理」零残留；无「自动全条目」类夸大`, () => {
  assert.ok(!/默认(关闭|OFF|关\b)/.test(readme), `「默认关闭」旧要素零残留（#120 反转）：命中行=${(lines.find((l) => /默认(关闭|OFF|关\b)/.test(l)) ?? "").trim().slice(0, 60)}`);
  assert.ok(!/可钉死仅直连或仅代理|钉死仅直连或仅代理/.test(readme), "旧钉死三要素句零残留（PX-010 #120）");
  assert.ok(!/自动(为?)?(全部|所有)条目/.test(readme), "不得出现「自动全条目」失实表述（PX-010 验收2 保留）");
});

test(`${CLAUSES} 验收1（#117/#120）：全局代理/出网文案窗口「升级」零命中（用户可见面统一「重试」；标识符/文档 URL 行除外）`, () => {
  const hits = proseLines.filter((l) => /(出网|全局代理|代理|重试|钉)/.test(l) && /升级/.test(l));
  assert.deepEqual(hits, [], `全局代理相关文案零「升级」字样：\n${hits.map((l) => l.trim().slice(0, 80)).join("\n")}`);
});
