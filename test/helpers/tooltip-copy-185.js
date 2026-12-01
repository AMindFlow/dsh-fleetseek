// #185（Refs #185，用户目检直令）：tooltip 文案双层断言的「常量层」抽取助手（仅测试用，不属于实现）。
//
// 为什么源码抽取而非 import：src/client-entry.js 是经典脚本、零 import、零导出（React 只经宿主
// factory require 取得），tooltip 常量不对外暴露；而 #185 要求「常量含 markdown 标记 / 渲染后 DOM
// 文本无标记」双层断言——常量层必须从源码抽取字面量。本助手只做读取与拆分，不模拟渲染。
//
// 与实现的镜像面（改动须同步看 src/client-entry.js 的 splitHelpLines/parseHelpInline/helpPlainText）：
//   plainHelp       ↔ helpPlainText（剥 ** 标记，单行串）
//   splitPlainLines ↔ splitHelpLines（「。」「；」后分行，标点留行尾）
//   inlineBold      ↔ parseHelpInline（只支持 **bold**，返回 [{bold,text}] 段序列）
// 镜像仅供测试独立推导期望值；渲染真相仍以 hover 后 vdom 为准（tooltip-copy-185.test.js 结构钉）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** src/client-entry.js 绝对路径（worktree 根相对，零 cwd 依赖）。 */
export const ENTRY_SRC = path.join(fileURLToPath(new URL("../..", import.meta.url)), "src", "client-entry.js");

/** 读实现源码（测试侧唯一真相面：常量、注册册、渲染记号都从这里抽）。 */
export const entrySource = () => readFileSync(ENTRY_SRC, "utf8");

/** 常量声明面：全部 `const XXX_HELP_TEXT =` 标识符（注册册防缺席钉的分母）。 */
export const helpConstantNames = (src = entrySource()) =>
  [...src.matchAll(/^const ([A-Z][A-Z0-9_]*_HELP_TEXT) =/gm)].map((m) => m[1]);

/** 抽单个常量的字符串字面量拼接值（多段 `"…" + "…"` 逐段 JSON.parse 保转义原义）。 */
export const helpConstantText = (name, src = entrySource()) => {
  const at = src.indexOf(`const ${name} =`);
  if (at === -1) throw new Error(`常量 ${name} 缺席（源码抽取失败）`);
  const end = src.indexOf(";\n", at);
  if (end === -1) throw new Error(`常量 ${name} 终止分号缺席`);
  const chunk = src.slice(at, end);
  const lits = [...chunk.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
  if (lits.length === 0) throw new Error(`常量 ${name} 无字符串字面量可抽`);
  return lits.join("");
};

/** 注册册面：`const TOOLTIP_HELP_TEXTS = [ … ];` 内的标识符清单（防矩阵缺席的分子）。 */
export const tooltipRegistryNames = (src = entrySource()) => {
  const m = src.match(/const TOOLTIP_HELP_TEXTS = \[([^\]]*)\];/);
  if (!m) throw new Error("注册册 TOOLTIP_HELP_TEXTS 缺席（#185 钉：全部 tooltip 常量必须入册）");
  return m[1].split(",").map((s) => s.trim()).filter(Boolean);
};

/** 镜像 helpPlainText：剥 ** 标记为纯文本（无障碍名/渲染 textContent 期望值基座）。 */
export const plainHelp = (text) => text.split("**").join("");

/** 镜像 splitHelpLines：「。」「；」后分行，句末标点保留在本行尾；尾段无标点也成行。 */
export const splitPlainLines = (plain) => {
  const lines = [];
  let buf = "";
  for (const ch of plain) {
    buf += ch;
    if (ch === "。" || ch === "；") { lines.push(buf); buf = ""; }
  }
  if (buf !== "") lines.push(buf);
  return lines;
};

/** 镜像 parseHelpInline：**bold** 段序列（偶数个 ** 前提；奇数按原文——入册钉先验偶数）。 */
export const inlineBold = (line) => {
  const segs = [];
  let bold = false;
  let rest = line;
  for (;;) {
    const i = rest.indexOf("**");
    if (i === -1) {
      if (rest !== "") segs.push({ bold, text: rest });
      return segs;
    }
    if (i > 0) segs.push({ bold, text: rest.slice(0, i) });
    bold = !bold;
    rest = rest.slice(i + 2);
  }
};

/** 常量源文里的加粗短语序列（strong 渲染钉的期望集）。 */
export const boldPhrases = (text) => inlineBold(text).filter((s) => s.bold).map((s) => s.text);

/**
 * 开发记号探测正则（#185：用户面只讲业务）——规格代号（PX-xxx/V5-x/FB-0xx/OSB-xxxx/NAM-xxx/
 * FT-xxx/CFG-xxx/SPC-xxx/SET-xxx/DPC-xxx/issue 号 #1xx 等）与元话术（「语义见」「裁决」「规格」）。
 * 只用于常量值断言；代码注释允许保留记号（注释非用户面，#185 明示）。
 */
export const DEV_MARKER_RE = /(PX-\d|V5-\d|FB-\d|OSB-\d|NAM-\d|FT-\d|CFG-\d|SPC-\d|SET-\d|DPC-\d|#\d|语义见|裁决|规格)/;

/** vdom 单遍文本（=DOM textContent 语义：block 行拼接零换行、strong 子文本原序、标记零残留）。 */
export const domText = (node) => {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(domText).join("");
  return domText(node.children);
};
