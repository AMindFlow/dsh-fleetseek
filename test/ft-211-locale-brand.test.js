// Issue #211（Refs #211）· 显示名机制归位——宿主显示面商标「千帆 FleetSeek」经导出 locale 生效。
// O-3 核实结论（lead 裁决 2026-12-03 采纳）：cordis.patch.yml 行 name 为模块装载 specifier
// （宿主 @deepseek-ai/cordis-plugin-loader entry.ts:228 import(options.name)），不可作显示名改；
// 宿主插件页/详情页行取 @deepseek-ai/dsh-app-boot package-meta.ts:179/:126-142/:183 消费面：
// `{specifier}/locale/en.json` 为种子 → 同目录逐语言读 meta.title/meta.description →
// 缺省回退 package.json name。本包此前无 locale 导出→显示名回退到包名（#211 商标断层真因）。
// 本套件＝机制首装格（#176 姿态）：locale 两文件在场＋JSON 合法＋meta 值逐字钉；
// package.json 导出/files 声明钉（此前 locale 面零钉，先红后绿）。
//
// O-2 拍板（lead 2026-12-03）：zh title「千帆 FleetSeek」、en title「FleetSeek」（NAM O-2
// 英文面既有口径，不采 Qianfan 罗马化）；description 按 package.json description 双语拆两文，
// zh 抄现 description、en 对应一句（不自创卖点词，英文句首大写其余小写、专有名词除外）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

const PKG = JSON.parse(read("package.json"));
const ZH_FILE = "locale/zh.json";
const EN_FILE = "locale/en.json";
const ZH_TITLE = "千帆 FleetSeek"; // NAM 组合展示口径（naming-copy.md O-7）
const EN_TITLE = "FleetSeek"; // NAM O-2：英文面一律 FleetSeek，去 Chain 字样

test("L1 locale 文件在场＋JSON 合法＋meta.title 逐字钉（zh「千帆 FleetSeek」/ en「FleetSeek」，O-2 拍板）", () => {
  const zh = JSON.parse(read(ZH_FILE));
  const en = JSON.parse(read(EN_FILE));
  assert.equal(zh.meta.title, ZH_TITLE, "zh meta.title 逐字钉（宿主按 locale 消费，插件页 zh 行名即此值）");
  assert.equal(en.meta.title, EN_TITLE, "en meta.title 逐字钉（NAM O-2 英文面口径）");
  // description 双语拆两文：zh 抄 package.json description 现文（逐字），en 对应一句。
  assert.equal(zh.meta.description, PKG.description, "zh meta.description 与 package.json description 逐字一致（lead 口径：zh 抄现文）");
  assert.equal(
    en.meta.description,
    "FleetSeek · Multi-provider web search plugin for DSH (tries providers in saved order, falls back on failure)",
    "en meta.description 逐字钉（对应中文现文，不自创卖点词；宿主句首大写规范）",
  );
  // 反向格（NAM O-2 红线）：英文面零 Chain 字样、不采 Qianfan 罗马化。
  assert.ok(!/chain/i.test(EN_FILE + JSON.stringify(en)), "en 面零 Chain 字样（NAM O-2）");
  assert.ok(!/qianfan/i.test(JSON.stringify(en)), "en 面不采 Qianfan 罗马化（NAM O-2）");
});

test("L2 package.json 声明钉：./locale/*.json 导出模式＋files 收录（宿主静默试读的装载面）", () => {
  // 宿主消费面（package-meta.ts:179/:128）：`${specifier}/locale/${文件名}` 经包 exports 解析——
  // 通配模式 "./locale/*.json" 是 en.json 种子与 zh.json 逐语言读的唯一入口；缺声明则
  // resolver 解析失败→silent 回退 package.json name（本次缺陷形态），必须钉死。
  assert.equal(PKG.exports["./locale/*.json"], "./locale/*.json", "locale 通配导出声明（宿主静默试读入口）");
  assert.ok(PKG.files.includes("locale/*.json"), "files 收录 locale/*.json（发布包含两文件，packed 面不缺）");
  assert.ok(PKG.files.includes("src/"), "既有 files 项不回归（src/ 仍在）");
});

test("L3 装载自证：locale 目录恰含语言文件且文件名满足宿主语言 id 校验", () => {
  // 宿主消费面（package-meta.ts:126-135）：对 en.json 所在目录 readdir 全目录逐 .json 读取，
  // 文件名须为语言 id（:130 LANGUAGE_ID 校验）；多语言扩展时同步扩此格。
  const names = readdirSync(path.join(ROOT, "locale")).sort();
  assert.deepEqual(names, ["en.json", "zh.json"], "locale 目录恰含 en/zh 两语言文件（LANGUAGE_ID 文件名形）");
  for (const n of names) assert.match(n, /^([a-z]{2}(?:-[A-Za-z0-9]+)*)\.json$/, "语言 id 文件名（宿主 :130 校验面）");
});
