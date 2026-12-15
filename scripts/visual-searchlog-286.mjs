#!/usr/bin/env node
// #286（调用记录面板 B 方案：fetch 行左业务蓝条＋类型标签＋All/Search/Fetch 筛选）视觉台架——
// 承袭 scripts/visual-searchlog-231.mjs 全套编排纪律（骨架逐函数注「承 231 LNNN」反查）：
// 自拥有 profile `~/.dsh/profiles/286eyeball`（幂等重建，KEEP_PROFILE=1 可留）／npm pack 解包注入
// （零 install）／宿主 serve＋headless Chrome CDP 可信输入／明暗双主题／SIGTERM→3s→SIGKILL await
// 清理／任一步失败＝可操作错误＋清理＋exit 1，如实报「视觉验证不可得」，不造假证据。
//
// 素材纪律（Refs #286，test/fixtures/calllog-286.js 同形）：profile cordis.patch.yml 的
// `search-chain` 行注入混合 searchLog（6 条 SRH-001 形制）＋fetchLog（8 条：official-direct／
// official-fallback／extractor 三型×成败），ts 交错递减排列（All 视图首页 10 行必含双型混排）。
// 全部 URL 用保留 .invalid 主机名——零真实供应商出口；绝不点「清空」（B7 只验披露文案在场）。
//
// 闸面清单（#286 B1–B7；全部原始 rect/computed 值零容差）：
//   B1 All 混排倒序在场：searchlog-row 的 data-ts 非递增（倒序）且 data-log-kind 双型齐备。
//   B2 筛选链 All→Search→Fetch→All：Search 筛下仅 search 行；Fetch 筛下仅 fetch 行（fetch 行仅
//      Fetch/All 在场）；回 All 双型复现。筛选控件＝searchlog-filter-{all,search,fetch}
//      （client-entry.js L4159-4185，aria-pressed 同步）。
//   B3 「网页获取」badge 在场＋业务蓝左条 computed 色：fetch 行 searchlog-kind-badge
//      [data-log-kind="fetch"] 文本逐字＋行 boxShadow inset 3px 业务蓝＝--dsw-alias-state-
//      business-primary 解析值（client-entry.js L148-152，方案 B）。
//   B4 五列行高一致＋132/110/78px computed 零漂移：全行 rect 高度极差=0；三定宽列（时刻
//      132px／供应商 110px／终态 78px——client-entry.js L213-227/L197-200）全行 computed 宽与
//      列 rect 零漂移（承 231 G5 家族，makeGate 改造）。
//   B5 fetch 详情展开→Esc 收起→document.activeElement 回归触发元素（承 231 G6 先例：关闭后
//      焦点回该行 searchlog-detail 钮，data-record-id 逐字断言）。
//   B6 明暗合计 ≥6 PNG：主循环每主题跑已实现闸面并 shootSection（每主题三节：01-all／02-fetch／
//      03-detail）。子集跑（--only）时流程仍全采证，B6 仅在被选中时计入汇总。
//   B7 清空披露文案在场只验不点：searchlog-clear-scope 文本逐字
//      「同时清空搜索与网页获取，不受筛选限制」（client-entry.js L170/L4104-4105）。
//
// CLI：
//   [--only B1,B3]  只跑选中闸面的断言（采证流程仍全量；缺省＝全跑 B1–B7）。
//   [OUT_DIR]       位参覆盖输出目录（缺省＝<repo>/artifacts/286/visual；同名覆盖＝幂等续跑）。
//   --resolve-only  只走内核解析链打印内核绝对路径后退出（承 231，供主控与 CI 预检）。
// 环境事实（承 231 头注）：本机无系统 Chrome——内核四环解析链（CHROME_BIN→系统 Chrome→
// puppeteer 缓存→npx 自动拉取 chrome-headless-shell@stable）；--lang=zh-CN 钉中文界面。
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

// ─── CLI 解析（--only 续跑＋位参 OUT_DIR；承 231 L86-95 改造）──────────────────────────────
const ARGV = process.argv.slice(2);
const RESOLVE_ONLY = ARGV.includes("--resolve-only");
let onlyRaw = null;
let outDirArg = null;
for (let i = 0; i < ARGV.length; i++) {
  const a = ARGV[i];
  if (a === "--only") onlyRaw = ARGV[++i] ?? "";
  else if (a.startsWith("--only=")) onlyRaw = a.slice("--only=".length);
  else if (!a.startsWith("--") && outDirArg === null) outDirArg = a;
}
const GATE_IDS = Object.freeze(["B1", "B2", "B3", "B4", "B5", "B6", "B7"]);
const ONLY_GATES =
  onlyRaw === null
    ? null
    : new Set(onlyRaw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
const gateSelected = (id) => ONLY_GATES === null || ONLY_GATES.has(id);
const OUT_DIR = outDirArg ? path.resolve(outDirArg) : path.resolve(REPO_ROOT, "artifacts/286/visual");
const PROFILE = "286eyeball";
const PROFILE_DIR = path.join(os.homedir(), ".dsh", "profiles", PROFILE);
const DSH_CLI = "@deepseek-ai/dsh@0.2.2-rc.5";
const KEEP_PROFILE = process.env.KEEP_PROFILE === "1";

// ─── 内核解析链常量（承 231 L97-99；解析函数 M2 落位）─────────────────────────────────────
const SYSTEM_CHROME_PATHS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
const PUPPETEER_CACHE_ROOT = path.join(os.homedir(), ".cache", "puppeteer", "chrome-headless-shell");

// ─── 子进程纪律（承 231 L202-261：唯一命名目录；SIGTERM→3s→SIGKILL await 终态；失败如实）───
const liveProcs = [];
const tmpDirs = [];
async function cleanupAll() {
  // cleanupAll 仅在全部子进程终态（exit）后返回，逐 pid 报退出码。
  const procs = liveProcs.splice(0);
  const exits = [];
  for (const p of procs) exits.push(await killProc(p));
  // npx 派生子进程兜底（进程组 kill 不覆盖时按唯一 profile 名清）
  try {
    execFileSync("pkill", ["-f", `--profile ${PROFILE}`], { stdio: "ignore" });
  } catch {}
  for (const d of tmpDirs.splice(0)) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {}
  }
  if (!KEEP_PROFILE) {
    try {
      rmSync(PROFILE_DIR, { recursive: true, force: true });
    } catch {}
  }
  return exits;
}
function track(proc) {
  liveProcs.push(proc);
  return proc;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// SIGTERM→有界宽限（3s）→SIGKILL→await 终态 exit；沉默对端不得假归。
async function killProc(proc, label) {
  const name = label ?? `pid=${proc.pid}`;
  const report = (code, signal) => {
    console.log(`[visual-286] cleanup: ${name} 终态 code=${code} signal=${signal}`);
    return { code, signal };
  };
  if (proc.exitCode !== null || proc.signalCode !== null) return report(proc.exitCode, proc.signalCode);
  const exited = new Promise((resolve) => proc.once("exit", (code, signal) => resolve({ code, signal })));
  try {
    process.kill(-proc.pid, "SIGTERM");
  } catch {}
  try {
    proc.kill("SIGTERM");
  } catch {}
  const grace = await Promise.race([exited, wait(3000).then(() => null)]);
  if (grace) return report(grace.code, grace.signal);
  try {
    process.kill(-proc.pid, "SIGKILL");
  } catch {}
  try {
    proc.kill("SIGKILL");
  } catch {}
  return report(...Object.values(await exited));
}
async function fail(msg) {
  console.error(`[visual-286] 失败：${msg}`);
  console.error("[visual-286] 如实报告：视觉验证不可得（不造假证据）。");
  await cleanupAll();
  process.exit(1);
}

// OS 选口（承 231 L263-269）：唯一自用端口，绝不碰 desktop profile。
async function pickPort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

// ─── 素材（#286 混合样本；形状照 test/fixtures/calllog-286.js SRH-001 形制，零真实出口）────
// search 行：{ ts, q, end, ms, hops:[{ entryId, name, type, code, out, ms, path, reason? }] }
// fetch 行：{ ts, url, end, leg, attempts:[{ leg, end, ms }], ms, bodyBytes }
// ts 交错递减（BASE+600k…+340k）：All 首页（SEARCH_LOG_PAGE_SIZE=10，client-entry.js L137）
// 必含双型混排（B1）；Search 筛 6 行／Fetch 筛 8 行均单页（B2 免翻页）。
const BENCH_BASE = 1_700_000_000_000;
const benchLeg = (kind, supplierType, entryName) => ({
  kind,
  ...(supplierType ? { supplierType } : {}),
  ...(entryName ? { entryName } : {}),
});
const benchAttempt = (leg, end, ms) => ({ leg, end, ms });
const benchFetchRec = (id, tsOffset, end, attempts, bodyBytes) => ({
  ts: BENCH_BASE + tsOffset,
  url: `https://${id}.invalid/path?q=synthetic-286`,
  end,
  leg: attempts.at(-1)?.leg ?? null,
  attempts,
  ms: attempts.reduce((total, attempt) => total + attempt.ms, 0),
  bodyBytes,
});
const BENCH_SEARCH_LOGS_286 = [
  { ts: BENCH_BASE + 580_000, q: "合成搜索成功样本.invalid", end: "OK", ms: 20, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 20, path: "直连" }] },
  { ts: BENCH_BASE + 520_000, q: "synthetic-search-english-sample.invalid", end: "OK", ms: 18, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 18, path: "直连" }] },
  // 失败无 OK 跳→最终供应商列「—」（SRH-001 形制）
  { ts: BENCH_BASE + 480_000, q: "合成搜索失败样本（无成功跳）.invalid", end: "CHAIN_UPSTREAM_FAILURES", ms: 31, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "ENTRY_NETWORK", reason: "Synthetic network failure", out: 0, ms: 31, path: "直连" }] },
  { ts: BENCH_BASE + 440_000, q: "比特币价格暴跌原因深度分析：2025年12月全球加密市场剧烈波动，冷钱包大额链上转账引发社区广泛讨论与监管持续关注", end: "OK", ms: 22, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 22, path: "直连" }] },
  { ts: BENCH_BASE + 400_000, q: "synthetic long english query sample about decentralized web fetch pipelines.invalid", end: "OK", ms: 21, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 21, path: "直连" }] },
  { ts: BENCH_BASE + 360_000, q: "合成搜索失败样本二.invalid", end: "WEB_PROVIDER_ERROR", ms: 25, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "WEB_PROVIDER_ERROR", reason: "Synthetic provider error", out: 0, ms: 25, path: "直连" }] },
];
const BENCH_FETCH_LOGS_286 = [
  // official-direct 成／败
  benchFetchRec("direct-ok", 600_000, "OK", [benchAttempt(benchLeg("official-direct"), "OK", 12)], 128),
  benchFetchRec("direct-fail", 540_000, "WEB_PROVIDER_ERROR", [benchAttempt(benchLeg("official-direct"), "WEB_PROVIDER_ERROR", 12)], 0),
  benchFetchRec("direct-ok-2", 380_000, "OK", [benchAttempt(benchLeg("official-direct"), "OK", 12)], 128),
  benchFetchRec("direct-fail-2", 340_000, "WEB_PROVIDER_ERROR", [benchAttempt(benchLeg("official-direct"), "WEB_PROVIDER_ERROR", 12)], 0),
  // official-fallback 成／败（extractor 腿先行失败→official 腿收尾；leg=末跳）
  benchFetchRec("fallback-ok", 560_000, "OK", [benchAttempt(benchLeg("extractor", "tavily-extract", "Tavily Synthetic"), "ENTRY_NETWORK", 14), benchAttempt(benchLeg("official-fallback"), "OK", 19)], 128),
  benchFetchRec("fallback-fail", 460_000, "CHAIN_UPSTREAM_FAILURES", [benchAttempt(benchLeg("extractor", "firecrawl-scrape", "Firecrawl Synthetic"), "ENTRY_RATE_LIMITED", 14), benchAttempt(benchLeg("official-fallback"), "WEB_PROVIDER_ERROR", 19)], 0),
  // extractor-only 成／败
  benchFetchRec("extractor-fail", 500_000, "CHAIN_UPSTREAM_FAILURES", [benchAttempt(benchLeg("extractor", "tavily-extract", "Tavily Synthetic"), "ENTRY_NETWORK", 14)], 0),
  benchFetchRec("extractor-ok", 420_000, "OK", [benchAttempt(benchLeg("extractor", "firecrawl-scrape", "Firecrawl Synthetic"), "OK", 14)], 128),
];

// ─── profile 准备（承 231 L359-442 改造：searchLog＋fetchLog 双注入；ui-theme 同名空间）────
function yamlOf(v, ind = 0) {
  const pad = " ".repeat(ind);
  if (Array.isArray(v)) return v.map((x) => `${pad}- ${yamlOf(x, ind + 2).trimStart()}`).join("\n");
  if (v && typeof v === "object")
    return Object.entries(v)
      .map(([k, x]) => (x && typeof x === "object" ? `${pad}${k}:\n${yamlOf(x, ind + 2)}` : `${pad}${k}: ${JSON.stringify(x)}`))
      .join("\n");
  return JSON.stringify(v);
}

function patchYaml(preference) {
  const doc = [
    // 主题（ui-theme 命名空间 preference：light|dark|system——宿主主题持久层同形）。
    { id: "ui-theme", name: "@deepseek-ai/dsh-client-ui-theme", config: { preference } },
    // 插件设置持久层（search-chain 命名空间＝本插件 cordis 行 config；#286：searchLog＋fetchLog 双注入）。
    {
      id: "search-chain",
      name: "dsh-fleetseek",
      config: {
        entries: [
          { id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true },
          { id: "exa-b", type: "exa", name: "Exa 备用", enabled: true },
          { id: "bing-c", type: "bing", name: "Bing 公开", enabled: true },
        ],
        useOfficialDeepSeekSearch: false,
        timeoutMs: 25000,
        searchLogEnabled: true,
        searchLog: BENCH_SEARCH_LOGS_286,
        fetchLog: BENCH_FETCH_LOGS_286,
      },
    },
    // 首启闸门①：账号 onboarding 完成（desktop profile 同形；承 231 L389-402）——否则首启遮罩盖住账号菜单入口。
    {
      id: "ui-settings-account",
      name: "@deepseek-ai/dsh-client-ui-settings-account",
      config: {
        version: 1,
        step: "done",
        purpose: "both",
        process: "standard",
        completion: "completed",
        usage: "detailed",
        developerTools: true,
      },
    },
    // 首启闸门②：「预览版说明」welcome notice 确认（承 231 L403-408）。
    {
      id: "ui-settings-general",
      name: "@deepseek-ai/dsh-client-ui-settings-general",
      config: { welcomeNoticeVersion: "2026-09-28.1" },
    },
  ];
  return yamlOf(doc) + "\n";
}

async function prepareProfile() {
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  mkdirSync(path.join(PROFILE_DIR, "node_modules"), { recursive: true });
  writeFileSync(
    path.join(PROFILE_DIR, "package.json"),
    JSON.stringify(
      {
        name: `dsh-profile-${PROFILE}`,
        private: true,
        dependencies: {},
        dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-fleetseek"] } },
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(path.join(PROFILE_DIR, "cordis.yml"), "[]\n");
  writeFileSync(
    path.join(PROFILE_DIR, "pnpm-workspace.yaml"),
    "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n",
  );
  // 当前树打包（零 install）：npm pack 尊重 files 字段；解包进 profile node_modules。
  const packDir = mkdtempSync(path.join(os.tmpdir(), "visual-286-pack-"));
  tmpDirs.push(packDir);
  const tgz = execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: REPO_ROOT }).toString().trim().split("\n").pop();
  const dest = path.join(PROFILE_DIR, "node_modules", "dsh-fleetseek");
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", path.join(packDir, tgz), "-C", dest, "--strip-components=1"]);
  console.log(`[visual-286] profile 就绪：${PROFILE_DIR}（插件树＝${tgz}）`);
}

// ─── 实例编排（承 231 L445-467：--port 0 OS 选口；stdout 捕 web URL；90s 有界）────────────
async function bootInstance() {
  const proc = track(
    spawn("npx", ["-y", DSH_CLI, "--profile", PROFILE, "--no-open", "--port", "0"], {
      cwd: os.tmpdir(),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );
  let stdoutBuf = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("实例 90s 未打印 web URL")), 90_000);
    proc.stdout.on("data", (d) => {
      stdoutBuf += d.toString();
      const m = stdoutBuf.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    proc.on("exit", (code) => reject(new Error(`实例提前退出 code=${code}: ${stdoutBuf.slice(0, 300)}`)));
  });
  return { proc, url };
}

// ─── CDP 客户端（承 231 L470-580 逐字改造：Node 全局 WebSocket；可信输入事件）─────────────
async function connectCdp(cdpPort) {
  let list = null;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      list = await res.json();
      if (list?.length) break;
    } catch {}
    await wait(250);
  }
  const page = list?.find((t) => t.type === "page");
  if (!page) throw new Error(`CDP ${cdpPort} 无 page target`);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  let idSeq = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
  };
  // socket close/error 拒绝路径——沉默对端不得永久 pending。
  ws.onclose = () => {
    const stuck = [...pending.values()];
    pending.clear();
    for (const p of stuck) p.reject(new Error("CDP socket 已关闭：沉默对端拒绝路径触发"));
  };
  ws.onerror = () => {
    /* close 事件随后到达，由 onclose 统一拒绝 */
  };
  // 显式超时（默认 15s）——超时即拒绝并清 pending。
  const send = (method, params = {}, timeoutMs = 15_000) =>
    new Promise((resolve, reject) => {
      const id = ++idSeq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP ${method} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;
  const rectOf = (expr) =>
    ev(`(() => { const el = ${expr}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const trustedClick = async (pt) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  };
  // 可信 hover（mouseMoved——承 231 G12 marquee 先例）。
  const trustedHover = async (pt) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
  };
  // 可信 Escape 键（rawKeyDown/keyUp；详情浮层 dialog 节点 onKeyDown 承接——承 231 G6/G13 先例）。
  const trustedEscape = async () => {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
  };
  const waitFor = async (expr, label, ms = 20_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await ev(expr)) return true;
      await wait(300);
    }
    // 失败诊断：把现场状态并入错误（rows/空态/浮层/遮罩/dialog/URL），供可操作排错。
    const diag = await ev(
      `JSON.stringify({ rows: document.querySelectorAll('[data-role="searchlog-row"]').length, empty: !!document.querySelector('[data-role="searchlog-empty"]'), overlay: !!document.querySelector('[data-role="searchlog-detail-panel"]'), backdrop: !!document.querySelector('[data-role="searchlog-detail-backdrop"]'), dialog: !!document.querySelector('[data-shortcut-modal="settings"]'), section: !!document.querySelector('[data-role="searchlog-section"]'), view: !!document.querySelector('[data-role="searchlog-view"]'), open: !!document.querySelector('[data-role="searchlog-open"]'), url: location.href.slice(0, 48) })`,
    ).catch(() => "diag-failed");
    throw new Error(`等待超时：${label}；现场=${diag}`);
  };
  // 动画竞态稳定层：菜单/导航入场动画期间坐标会漂—— settle 后重测 rect 再可信点击；
  // 未达目标态则重试（最多 attempts 轮），全败抛可操作错误（承 231 L557-578，含内滚容器教训）。
  const clickAndWait = async (rectExpr, waitForExpr, label, { settle = 0, attempts = 4, pollMs = 4000 } = {}) => {
    for (let a = 1; a <= attempts; a++) {
      if (settle) await wait(settle);
      // scrollIntoView 先把元素滚入视野（宿主设置面板 overflowY 内滚容器），再 rectOf 点击。
      await ev(`(() => { const el = ${rectExpr}; if (!el) return false; el.scrollIntoView({ block: "center", behavior: "instant" }); return true; })()`);
      const pt = await rectOf(rectExpr);
      if (!pt) {
        await wait(300);
        continue;
      }
      await trustedClick(pt);
      const t0 = Date.now();
      while (Date.now() - t0 < pollMs) {
        if (await ev(waitForExpr)) return true;
        await wait(250);
      }
    }
    throw new Error(`点击未达目标态：${label}（attempts=${attempts}）`);
  };
  return { send, ev, rectOf, trustedClick, trustedHover, trustedEscape, waitFor, clickAndWait, close: () => ws.close() };
}

// ─── 闸面 B1–B7（M1 骨架 stub；M3＝B1–B4、M4＝B5–B7 落位实装）────────────────────────────
// 契约：async (ctx) => void；断言失败 throw（runTheme 记 FAIL 并继续其余闸面，如实汇总）。
// ctx＝{ cdp, theme, shoot(sectionName), rowSel 等 runTheme 注入的采证助手 }。
const GATES = {
  B1: async (ctx) => {
    throw new Error("闸 B1 未实现（All 混排倒序在场）");
  },
  B2: async (ctx) => {
    throw new Error("闸 B2 未实现（筛选链 All→Search→Fetch→All）");
  },
  B3: async (ctx) => {
    throw new Error("闸 B3 未实现（网页获取 badge＋业务蓝左条）");
  },
  B4: async (ctx) => {
    throw new Error("闸 B4 未实现（五列行高一致＋132/110/78 零漂移）");
  },
  B5: async (ctx) => {
    throw new Error("闸 B5 未实现（fetch 详情 Esc 焦点回归）");
  },
  // B6 为主循环汇总闸（PNG 计数），不占 GATES 执行位；此处仅注册以走统一选择/校验逻辑。
  B6: async (ctx) => {
    throw new Error("闸 B6 未实现（明暗合计 ≥6 PNG 汇总）");
  },
  B7: async (ctx) => {
    throw new Error("闸 B7 未实现（清空披露文案在场只验不点）");
  },
};

// ─── 内核解析与主题编排（M2 落位：resolveKernel 承 231 L101-201；runTheme 承 231 L648-780）──
async function resolveKernel() {
  throw new Error("resolveKernel 未实现（M2：承 231 L101-201 四环解析链）");
}
async function runTheme(theme, kernel, bag) {
  throw new Error("runTheme 未实现（M2：承 231 L648-780）");
}

function printMatrix(matrix) {
  console.log("[visual-286] 闸面矩阵：");
  for (const r of matrix) {
    console.log(`[visual-286]   ${r.id} [${r.theme}] ${r.status}：${r.detail}`);
  }
}

// ─── 主循环（承 231 L1100-1125 改造：--only 子集＋B6 汇总＋矩阵如实 exit 1）────────────────
if (ONLY_GATES) {
  const unknown = [...ONLY_GATES].filter((id) => !GATE_IDS.includes(id));
  if (unknown.length > 0) {
    console.error(`[visual-286] --only 含未知闸面：${unknown.join(",")}（合法＝${GATE_IDS.join("/")}）`);
    process.exit(1);
  }
}
if (RESOLVE_ONLY) {
  try {
    const kernel = await resolveKernel();
    console.log(`[visual-286] 内核解析链 ${kernel.source}：${kernel.bin}`);
    console.log(`[visual-286] 内核类型：${kernel.kind}${kernel.version ? `；版本：${kernel.version}` : ""}`);
  } catch (e) {
    console.error(`[visual-286] 内核解析失败：${e.message}`);
    console.error("[visual-286] 如实报告：视觉验证不可得：内核不可得。");
    process.exit(1);
  }
  process.exit(0);
}
mkdirSync(OUT_DIR, { recursive: true });
const matrix = [];
const SHOTS = []; // { theme, section, file }——runTheme 每主题三节采证（01-all／02-fetch／03-detail）
try {
  const kernel = await resolveKernel();
  console.log(`[visual-286] 内核解析链 ${kernel.source}：${kernel.bin}（${kernel.kind}）`);
  await prepareProfile();
  for (const theme of ["light", "dark"]) {
    console.log(`[visual-286] 主题 ${theme}：起实例→CDP 截图＋闸面采证`);
    await runTheme(theme, kernel, { matrix, shots: SHOTS });
  }
  // B6：明暗合计 ≥6 PNG（每主题三节；同名覆盖＝幂等续跑）。
  if (gateSelected("B6")) {
    const uniqueFiles = new Set(SHOTS.map((s) => s.file));
    const missing = SHOTS.filter((s) => !existsSync(s.file)).map((s) => s.file);
    const pass = uniqueFiles.size >= 6 && missing.length === 0;
    matrix.push({
      id: "B6",
      theme: "—",
      status: pass ? "PASS" : "FAIL",
      detail: `合计 ${uniqueFiles.size} PNG（需 ≥6；缺盘 ${missing.length} 张${missing.length ? `：${missing.join("、")}` : ""}）`,
    });
  }
  printMatrix(matrix);
  const failed = matrix.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    await fail(`${failed.length} 项闸面未过：${failed.map((r) => `${r.id}[${r.theme}]`).join("、")}（矩阵见上；不软化断言）`);
  }
  console.log(`[visual-286] 完成：矩阵全绿；PNG → ${OUT_DIR}`);
} catch (e) {
  await fail(e?.message ?? String(e));
}