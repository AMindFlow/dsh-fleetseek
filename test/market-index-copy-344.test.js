// Issue: #<待补，P1-4>（Refs #344；artifacts/review-062/RELEASE-CHECK-carbon.md P1-4 段 L101-112）
// 缺陷：#344（`50d9dba`）把 README.md 的供应商口径更新为「九家供应商，十种类型。Bing RSS 和 Parallel 免 key」，
// 但 `scripts/make-market-index.mjs` 的 Discover 卡片展示文案（`meta.description.zh/en`）仍硬编码旧口径
// 「八类供应商（含 Firecrawl）」／`from Bing, Brave, Exa, Tavily, OpenAI, Gemini, DeepSeek and Firecrawl`，
// 完全遗漏 Parallel——0.6.2 打 tag 后 DSH Discover 市场卡片会展示错误的供应商清单。
// （`scripts/` 不在 package.json `files` 白名单内，本钉不影响 npm tarball。）
//
// 钉法（复用优先）：镜像 test/ft-209-global-help-tooltip.test.js 的「跨文件漂移钉」——两处文本分列无法单一来源时，
// 以字符级恒等钉防单侧改文案漂移；源码字面量抽取镜像 test/helpers/tooltip-copy-185.js 的 `helpConstantText`
// （`scripts/make-market-index.mjs` 生成即写盘并联网取回线上索引，不可 import，只能源码级抽取）。
//
// 矩阵覆盖（#176 全矩阵纪律，零 SKIP）：以 `src/constants.js` 为分母——
//   G1 供应商名单格：README 九家名单逐字同序，分别出现在脚本 zh 与 en 文案内（9 家 × 2 侧 = 18 格，逐名循环断言）；
//   G2 计数口径格：README「九家供应商，十种类型」计数短语逐字进脚本 zh，且中文数词读数恒等于
//      `TOOL_TYPES` 类型数与 `supplierOfToolType` 归并后的供应商数（zh 侧与 en 侧各一格）；
//   G3 免 key 格：README「Bing RSS 和 Parallel 免 key」逐字进脚本 zh；en 侧两名同现并带 no-key 从句；
//      免 key 名单读数恒等于 `KEYLESS_TYPES`（脚本 zh／en 各一格＋constants↔README 一格）；
//   G4 上游一致性格：README 名单/计数/免 key 与 `src/constants.js` 恒等（防 README 单侧漂移把脚本带偏）。
// 先红后绿（#176）：修复前本文件 G1/G2/G3 全红（脚本缺 Parallel 与十种类型口径），修复脚本后转绿；
// 红绿实证见 docs/project/REGRESSION-EVIDENCE-market-index-parallel.md。零网络、零 DOM、零真实写入。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KEYLESS_TYPES, TOOL_TYPES, supplierOfToolType } from "../src/constants.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const README = path.join(ROOT, "README.md");
const SCRIPT = path.join(ROOT, "scripts", "make-market-index.mjs");

/** 数词读数表（测试侧推导：计数短语用中文数词／en 用英文数词，均从 constants 读数反查期望串）。 */
const CN_NUM = Object.freeze({ 6: "六", 7: "七", 8: "八", 9: "九", 10: "十", 11: "十一", 12: "十二" });
const EN_NUM = Object.freeze({ 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten", 11: "eleven", 12: "twelve" });

// —— 真相面 A：README.md 的供应商口径（用户可见文案唯一基准，L3/L4 名单、L23 计数与免 key 句）——

const readme = () => readFileSync(README, "utf8");

/** README 有序供应商展示名清单（首段「把 X、Y… 的免费/低额搜索能力」逐字切片）。 */
export const readmeSuppliers = (src = readme()) => {
  const m = src.match(/：把 ([^。]+?) 的免费\/低额搜索能力/u);
  if (!m) throw new Error("README 供应商名单缺席（钉式失效，须先核对 README 首段措辞）");
  return m[1].split("、");
};

/** README 计数短语原文（「九家供应商，十种类型」）。 */
export const readmeCountPhrase = (src = readme()) => {
  const m = src.match(/([一二三四五六七八九十]+)家供应商，([一二三四五六七八九十]+)种类型/u);
  if (!m) throw new Error("README 计数短语缺席（钉式失效）");
  return m[0];
};

/** README 免 key 句原文（「Bing RSS 和 Parallel 免 key」）。 */
export const readmeKeylessPhrase = (src = readme()) => {
  const m = src.match(/([A-Za-z][A-Za-z ]* 和 [A-Za-z][A-Za-z ]*) 免 key/u);
  if (!m) throw new Error("README 免 key 句缺席（钉式失效）");
  return m[0];
};

/** README 展示名 → 英文侧展示名（README 名单本就是英文专名，en 文案按同序列举）。 */
const joinEn = (names) => (names.length <= 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

// —— 真相面 B：scripts/make-market-index.mjs 的 meta.description 字面量（源码级抽取，不可 import）——

const scriptSource = () => readFileSync(SCRIPT, "utf8");

/** 抽 `meta.description` 的单个语言面字面量（单行单引号串；镜像 helpers/tooltip-copy-185.js helpConstantText）。 */
export const scriptDescription = (lang, src = scriptSource()) => {
  const at = src.indexOf("description: {");
  if (at === -1) throw new Error("脚本 meta.description 缺席");
  const block = src.slice(at, src.indexOf("},", at));
  const m = block.match(new RegExp(`${lang}: '((?:[^'\\\\\\n]|\\\\.)*)'`, "u"));
  if (!m) throw new Error(`脚本 description.${lang} 字面量缺席`);
  return JSON.parse(`"${m[1].replace(/\\'/gu, "'")}"`);
};

// —— 真相面 C：src/constants.js 的机器读数（矩阵分母）——

const suppliersFromConstants = () => [...new Set(TOOL_TYPES.map(supplierOfToolType))];
/** constants 类型 id → README 展示名（`bing` ↔ 「Bing RSS」按前缀匹配；两侧互为分母防漏）。 */
const displayOfSupplier = (supplier, names) => {
  const hit = names.find((name) => name.toLowerCase().startsWith(supplier));
  if (!hit) throw new Error(`供应商 ${supplier} 在 README 名单无展示名（README/constants 漂移）`);
  return hit;
};

test("G4 上游一致性：README 供应商口径 === src/constants.js 读数（名单同序、计数、免 key）", () => {
  const names = readmeSuppliers();
  const suppliers = suppliersFromConstants();
  assert.equal(names.length, suppliers.length, "README 供应商数与 constants 归并供应商数漂移");
  assert.deepEqual([...names.map((n) => n.toLowerCase().split(" ")[0])].sort(), [...suppliers].sort(), "README 供应商集合与 constants 集合漂移");
  const keyless = KEYLESS_TYPES.map((t) => displayOfSupplier(supplierOfToolType(t), names));
  assert.deepEqual(readmeKeylessPhrase().replace(/ 免 key$/u, "").split(" 和 "), keyless, "README 免 key 名单与 KEYLESS_TYPES 漂移");
});

test("G2/G4 计数读数：README「N家供应商，M种类型」数词恒等于 constants 读数", () => {
  const phrase = readmeCountPhrase();
  const [suppliersCn, typesCn] = phrase.split("，").map((seg) => seg.replace(/[家种](供应商|类型)$/u, ""));
  assert.equal(CN_NUM[suppliersFromConstants().length], suppliersCn, "README 供应商数词与 constants 读数漂移");
  assert.equal(CN_NUM[TOOL_TYPES.length], typesCn, "README 类型数词与 TOOL_TYPES 读数漂移");
});

test("G1 供应商名单漂移钉（zh 侧）：脚本卡片文案含 README 九家名单逐字同序", () => {
  const names = readmeSuppliers();
  const zh = scriptDescription("zh");
  for (const name of names) assert.ok(zh.includes(name), `脚本 description.zh 缺供应商「${name}」（README 口径漂移）`);
  assert.ok(zh.includes(names.join("、")), "脚本 description.zh 的供应商列举与 README 不同序");
});

test("G1 供应商名单漂移钉（en 侧）：脚本 en 文案含 README 九家名单同序", () => {
  const names = readmeSuppliers();
  const en = scriptDescription("en");
  for (const name of names) assert.ok(en.includes(name), `脚本 description.en 缺供应商「${name}」（README 口径漂移）`);
  assert.ok(en.includes(joinEn(names)), "脚本 description.en 的供应商列举与 README 不同序");
});

test("G2 计数口径漂移钉：脚本 zh 含 README 计数短语逐字；en 数词读数恒等", () => {
  assert.ok(scriptDescription("zh").includes(readmeCountPhrase()), "脚本 description.zh 未随 README 计数口径更新");
  const en = scriptDescription("en");
  assert.match(en, new RegExp(`\\b${EN_NUM[suppliersFromConstants().length]}\\b.*\\b${EN_NUM[TOOL_TYPES.length]}\\b`, "u"), "脚本 description.en 供应商/类型数词与 constants 读数漂移");
});

test("G3 免 key 口径漂移钉：脚本 zh/en 与 README「Bing RSS 和 Parallel 免 key」恒等", () => {
  const names = readmeSuppliers();
  const keyless = KEYLESS_TYPES.map((t) => displayOfSupplier(supplierOfToolType(t), names));
  assert.ok(scriptDescription("zh").includes(readmeKeylessPhrase()), "脚本 description.zh 未随 README 免 key 口径更新");
  const en = scriptDescription("en");
  assert.ok(en.includes(joinEn(keyless)), `脚本 description.en 缺免 key 名单「${joinEn(keyless)}」`);
  assert.match(en, /no API key/iu, "脚本 description.en 缺免 key 口径表述");
});
