#!/usr/bin/env node
// #228（Refs #228，搜索记录面板视觉返工·目检二驳）视觉台架——真 Chromium 截图证据链（测试基建，非产品码）。
//
// 原理：复用 test/helpers/settings-panel-v02.js 台架走 openPanel 真渲染路取**真结构**
//（className/内联 style/文本序列化），拼接 src/client-entry.js 的**真 CSS 字符串**
//（同一 PANEL_CSS 常量正则提取，零第二份复制）＋ --dsw-alias-* 变量兜底表（light/dark 两套
// **近似**色值——几何与形变是真判据，配色以宿主实机目检终验），固定视口 900px 宽出图：
//   列表态（素材含短中文 query／40+ 字符长中文 query／长英文 query／失败无供应商「—」行／
//   填充行使内容超 420px 限高→容器内滚动条在场）× 明暗两主题 ＋ 详情态 × 明暗两主题 ≥4 张 PNG。
// 出图："/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --screenshot=…
// 浏览器缺失时报可操作错误（CHROME_BIN 环境变量可改道）。
// 迭代纪律（派单书）：截图里仍有竖排钮/换行/列不对齐＝继续修，不得交差。
// 终稿 PNG 存主仓 artifacts/agy/visual-228/（可用 argv[2] 改道）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROLE,
  byRole,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  act,
  fire,
  allNodes,
} from "../test/helpers/settings-panel-v02.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT_ARG = process.argv[2];
const OUT_DIR =
  OUT_ARG ??
  path.resolve(REPO_ROOT, "../../dsh-fleetseek/artifacts/agy/visual-228");
const CHROME =
  process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
if (!existsSync(CHROME)) {
  console.error(
    `[visual-228] 浏览器缺失：${CHROME}\n` +
      "  请安装 Google Chrome，或以 CHROME_BIN=/path/to/chrome 指定可执行文件后重跑：\n" +
      "  CHROME_BIN=… node scripts/visual-searchlog-228.mjs",
  );
  process.exit(1);
}
mkdirSync(OUT_DIR, { recursive: true });

// ─── 真 CSS：同一 PANEL_CSS 常量（正则提取，禁复制第二份）────────────────────────────────
const entrySrc = readFileSync(path.join(REPO_ROOT, "src/client-entry.js"), "utf8");
const cssMatch = entrySrc.match(/const PANEL_CSS = `([\s\S]*?)`;/);
if (!cssMatch) {
  console.error("[visual-228] 未能从 src/client-entry.js 提取 PANEL_CSS 常量");
  process.exit(1);
}
const PANEL_CSS = cssMatch[1];

// ─── --dsw-alias-* / --dsw-radius-* 兜底表（近似色值，注明近似；几何与形变是真判据）──────
const RADIUS_VARS = {
  "--dsw-radius-xs": "4px",
  "--dsw-radius-sm": "6px",
  "--dsw-radius-md": "8px",
  "--dsw-radius-lg": "10px",
  "--dsw-radius-l": "12px",
  "--dsw-radius-xl": "16px",
  "--dsw-radius-panel": "12px",
  "--dsw-radius-full": "9999px",
};
const LIGHT_ALIASES = {
  "--dsw-alias-label-primary": "#1f2329",
  "--dsw-alias-label-secondary": "#57606a",
  "--dsw-alias-label-tertiary": "#8b949e",
  "--dsw-alias-label-dimmed": "#9aa0a6",
  "--dsw-alias-label-primary-foreground": "#ffffff",
  "--dsw-alias-settings-card-fill": "#ffffff",
  "--dsw-alias-settings-card-stroke": "#d0d7de",
  "--dsw-alias-border-l3": "#d0d7de",
  "--dsw-alias-border-l4": "#e4e8ee",
  "--dsw-alias-bg-layer-1": "#f6f8fa",
  "--dsw-alias-bg-module-platform": "#eaeef2",
  "--dsw-alias-button-primary-fill": "#0969da",
  "--dsw-alias-button-primary-hover": "#0858bc",
  "--dsw-alias-interactive-bg-hover": "#eaeef2",
  "--dsw-alias-interactive-bg-hover-solid": "#eaeef2",
  "--dsw-alias-interactive-bg-hover-danger": "#ffebe9",
  "--dsw-alias-state-business-primary": "#0969da",
  "--dsw-alias-state-success-primary": "#1a7f37",
  "--dsw-alias-state-error-primary": "#cf222e",
  "--dsw-alias-state-idle-primary": "#8b949e",
  "--dsw-alias-switch-thumb": "#ffffff",
  "--dsw-alias-brand-primary": "#0969da",
  "--dsw-focus-ring-color": "#0969da",
  "--dsw-focus-ring-width": "2px",
};
const DARK_ALIASES = {
  "--dsw-alias-label-primary": "#e6edf3",
  "--dsw-alias-label-secondary": "#9198a1",
  "--dsw-alias-label-tertiary": "#6e7681",
  "--dsw-alias-label-dimmed": "#555e68",
  "--dsw-alias-label-primary-foreground": "#0d1117",
  "--dsw-alias-settings-card-fill": "#161b22",
  "--dsw-alias-settings-card-stroke": "#30363d",
  "--dsw-alias-border-l3": "#30363d",
  "--dsw-alias-border-l4": "#21262d",
  "--dsw-alias-bg-layer-1": "#0d1117",
  "--dsw-alias-bg-module-platform": "#1c2128",
  "--dsw-alias-button-primary-fill": "#2f81f7",
  "--dsw-alias-button-primary-hover": "#1f6feb",
  "--dsw-alias-interactive-bg-hover": "#21262d",
  "--dsw-alias-interactive-bg-hover-solid": "#21262d",
  "--dsw-alias-interactive-bg-hover-danger": "#490202",
  "--dsw-alias-state-business-primary": "#2f81f7",
  "--dsw-alias-state-success-primary": "#3fb950",
  "--dsw-alias-state-error-primary": "#f85149",
  "--dsw-alias-state-idle-primary": "#6e7681",
  "--dsw-alias-switch-thumb": "#f0f6fc",
  "--dsw-alias-brand-primary": "#2f81f7",
  "--dsw-focus-ring-color": "#2f81f7",
  "--dsw-focus-ring-width": "2px",
};
const THEME_BODY_BG = { light: "#ffffff", dark: "#0d1117" };

// ─── 渲染树 → HTML 序列化（真结构：className/内联 style/文本/data-* 全量）────────────────
const VOID_TAGS = new Set(["input", "br", "hr", "img", "meta", "link"]);
const SKIP_PROPS = new Set(["key", "children"]);

function escText(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function styleToCss(style) {
  return Object.entries(style)
    .map(([k, v]) => {
      const prop = k.startsWith("--") ? k : k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
      return `${prop}:${v}`;
    })
    .join(";");
}

function serializeNode(node) {
  if (node === null || node === undefined || node === false || node === true) return "";
  if (typeof node === "string" || typeof node === "number") return escText(node);
  if (Array.isArray(node)) return node.map(serializeNode).join("");
  const { type, props, children } = node;
  if (typeof type !== "string") return serializeNode(children); // Fragment/函数组件（本子树不应出现）
  const p = props ?? {};
  const attrs = [];
  if (typeof p.className === "string" && p.className) attrs.push(`class="${escText(p.className)}"`);
  if (p.style && typeof p.style === "object") attrs.push(`style="${escText(styleToCss(p.style))}"`);
  for (const [k, v] of Object.entries(p)) {
    if (SKIP_PROPS.has(k) || k === "className" || k === "style") continue;
    if (typeof v === "function" || v === undefined || v === null) continue;
    if (typeof v === "boolean") {
      if (v) attrs.push(k);
      continue;
    }
    attrs.push(`${k}="${escText(v)}"`);
  }
  const inner = serializeNode(children);
  if (VOID_TAGS.has(type)) return `<${type} ${attrs.join(" ")}>`;
  return `<${type} ${attrs.join(" ")}>${inner}</${type}>`;
}

function serializeSection(tree) {
  const section = allNodes(tree).find((n) => n?.props?.["data-role"] === ROLE.searchLogSection);
  if (!section) throw new Error("渲染树内未找到 searchlog-section 节点");
  return serializeNode(section);
}

// ─── 台架页面组装（真 CSS ＋ 兜底变量表 ＋ 台架专用滚动条可见性规则）──────────────────────
function buildPage(sectionHtml, theme) {
  const aliases = theme === "dark" ? DARK_ALIASES : LIGHT_ALIASES;
  const varLines = Object.entries({ ...RADIUS_VARS, ...aliases })
    .map(([k, v]) => `  ${k}: ${v};`)
    .join("\n");
  // 兜底表未覆盖的 var 名扫描（内联 style 亦参与）——缺失即中性灰兜底＋告警，防静默失配。
  const used = new Set(
    [...`${PANEL_CSS}\n${sectionHtml}`.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)].map((m) => m[1]),
  );
  const missing = [...used].filter((n) => !Object.hasOwn(RADIUS_VARS, n) && !Object.hasOwn(aliases, n));
  if (missing.length) console.warn(`[visual-228] 兜底表缺项（以中性灰近似）：${missing.join(", ")}`);
  const missingLines = missing.map((n) => `  ${n}: #888888;`).join("\n");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
:root {
${varLines}
${missingLines}
}
html, body { margin: 0; padding: 0; }
body {
  background: ${THEME_BODY_BG[theme]};
  color: var(--dsw-alias-label-primary);
  font-family: -apple-system, "PingFang SC", "Helvetica Neue", "Microsoft YaHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  padding: 24px;
}
/* 台架宽度模拟：宿主 settings 面板设计宽 720px（.sc-panel max-width 同值）。 */
.bench-wrap { max-width: 720px; }
${PANEL_CSS}
/* 台架专用（非产品 CSS）：macOS headless 默认 overlay 滚动条截图不可见——以 ::-webkit-scrollbar
   强制经典滚动条，令「容器内滚动条在场」可截图核验；宿主实机滚动条样式归宿主，不受本规则影响。 */
.sc-searchlog-list::-webkit-scrollbar { width: 10px; }
.sc-searchlog-list::-webkit-scrollbar-thumb { background: rgba(128, 128, 128, 0.55); border-radius: 6px; }
.sc-searchlog-list::-webkit-scrollbar-track { background: transparent; }
</style>
</head>
<body>
<div class="bench-wrap">
${sectionHtml}
</div>
</body>
</html>
`;
}

function shoot(html, outPng, height) {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "visual-228-"));
  const htmlPath = path.join(tmpDir, `${path.basename(outPng, ".png")}.html`);
  writeFileSync(htmlPath, html);
  execFileSync(
    CHROME,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--virtual-time-budget=2500",
      "--force-device-scale-factor=2",
      `--window-size=900,${height}`,
      `--screenshot=${outPng}`,
      `file://${htmlPath}`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

// ─── 素材：复现截图变形组合＋填充至超 420px 限高（滚动条在场）────────────────────────────
const BASE_TS = 1_700_000_100_000;
const LONG_ZH =
  "比特币价格暴跌原因深度分析：2025年12月全球加密市场剧烈波动，冷钱包大额链上转账引发社区广泛讨论与监管持续关注";
const LONG_EN =
  "bitcoin cold wallets moved on-chain amid rising security concerns and regulatory scrutiny in December 2026";

function benchLogs() {
  const logs = [
    // A（最新 ts＝详情态首行素材）：长中文 query＋三型跳齐备（失败/跳过/成功携池位次）→ 供应商=末 OK 跳名。
    {
      ts: BASE_TS + 9000,
      q: LONG_ZH,
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "ENTRY_NETWORK", reason: "直连失败", out: 1, ms: 12, path: "直连" },
        { entryId: "exa-b", name: "Exa 备用", type: "exa", code: "SKIPPED_MIN_BUDGET", reason: "低于预算下限", out: 0, ms: 0, path: "直连" },
        { entryId: "pool-entry", name: "OpenAI 主", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
    // B：短中文 query（成功，供应商 OpenAI 主）。
    {
      ts: BASE_TS + 8000,
      q: "比特币 冷钱包 启动",
      end: "OK",
      ms: 35,
      hops: [
        { entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "ENTRY_TIMEOUT", reason: "超时 14ms", out: 1, ms: 14, path: "直连" },
        { entryId: "pool-entry", name: "OpenAI 主", type: "openai", code: "OK", out: 2, ms: 21, path: "直连" },
      ],
    },
    // C：长英文 query（成功，供应商 Tavily 备用）。
    {
      ts: BASE_TS + 7000,
      q: LONG_EN,
      end: "OK",
      ms: 41,
      hops: [
        { entryId: "pool-entry", name: "Tavily 备用", type: "tavily", code: "OK", out: 2, ms: 41, path: "直连" },
      ],
    },
    // D：失败无供应商「—」行（0 个 OK 跳；终态=全部失败）。
    {
      ts: BASE_TS + 6000,
      q: "全链失败_无供应商行",
      end: "CHAIN_UPSTREAM_FAILURES",
      ms: 14,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: "ENTRY_TIMEOUT", reason: "超时 14ms", out: 1, ms: 14, path: "直连" },
      ],
    },
    // E：空成功无 OK 跳「—」行。
    {
      ts: BASE_TS + 5000,
      q: "空结果_无供应商行",
      end: "OK_EMPTY",
      ms: 8,
      hops: [
        { entryId: "exa-b", name: "Exa 备用", type: "exa", code: "SKIPPED_MIN_BUDGET", reason: "低于预算下限", out: 0, ms: 0, path: "直连" },
      ],
    },
  ];
  // 填充行：使流水内容超 420px 限高→容器内滚动条在场（截图自检面）。
  for (let i = 1; i <= 10; i++) {
    logs.push({
      ts: BASE_TS + i * 100,
      q: `填充查询素材第${i}条_中等长度中文查询文本`,
      end: i % 3 === 0 ? "OK_EMPTY" : "OK",
      ms: 10 + i,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: i % 3 === 0 ? "ENTRY_NETWORK" : "OK", out: 1, ms: 10 + i, path: "直连" },
      ],
    });
  }
  return logs;
}

// ─── 主流程：真渲染路取列表态/详情态真结构 → 明暗两主题出图 ───────────────────────────────
const state = makeSettingsState({
  user: {
    entries: [
      { id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" },
      { id: "exa-b", type: "exa", name: "Exa 备用", enabled: true },
      { id: "bing-c", type: "bing", name: "Bing 公开", enabled: true },
    ],
    useOfficialDeepSeekSearch: true,
    timeoutMs: 25000,
    searchLog: benchLogs(),
    searchLogEnabled: true,
  },
});

let listHtml = null;
let detailHtml = null;
await withEnv(state, async () => {
  const view = await loadSection("visual-228");
  let tree = await settle(view);
  listHtml = serializeSection(tree);
  const rows = byRole(tree, ROLE.searchLogRow);
  if (rows.length === 0) throw new Error("台架素材未渲染出流水行");
  tree = await act(view, () => fire(byRole(rows[0], ROLE.searchLogDetail)[0], "onClick"));
  detailHtml = serializeSection(tree);
});

const jobs = [
  ["list-light", listHtml, "light", 1250],
  ["list-dark", listHtml, "dark", 1250],
  ["detail-light", detailHtml, "light", 1000],
  ["detail-dark", detailHtml, "dark", 1000],
];
const written = [];
for (const [name, html, theme, height] of jobs) {
  const outPng = path.join(OUT_DIR, `228-${name}.png`);
  shoot(buildPage(html, theme), outPng, height);
  written.push(outPng);
  console.log(`[visual-228] 出图：${outPng}`);
}
console.log(`[visual-228] 完成：${written.length} 张 PNG → ${OUT_DIR}`);