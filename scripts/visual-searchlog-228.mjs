#!/usr/bin/env node
// #228（Refs #228，搜索记录面板视觉返工·目检二驳）视觉台架 v2——**真实例编排＋CDP 截图**。
//
// 验收口径（2026-12-04 用户直令＋宿主 verification.md）：mock/静态 HTML 页面截图不构成对运行中
// 插件的验证；不得仿 React/DOM 或自拼渲染器。本脚本因此改为：
//   1. 独立测试 profile `~/.dsh/profiles/228eyeball`（自拥有，幂等重建，事后清理）——结构照
//      ~/.dsh/profiles/headless/（package.json dsh.profile.bundles＋cordis.yml/cordis.patch.yml＋
//      pnpm-workspace.yaml）；主仓当前树（worktree）经 `npm pack` 解包进其 node_modules/dsh-fleetseek
//      （零 install；artifacts 下 0.3.7 tgz 为 base 树旧包，不含 #228 修复，故自备打包）。
//   2. 素材注入＝profile cordis.patch.yml 的 `search-chain` 行（宿主设置持久层即该层，desktop profile
//      实机记录同形佐证）：≥6 条 SRH-001 形状 searchLog（短中文/40+ 字长中文/长英文/失败无供应商「—」/
//      混合终态＋填充行使限高 420px 溢出→容器内滚动条在场）。零真实供应商出口（searchLog 仅历史呈现）。
//   3. 起真实例：npx @deepseek-ai/dsh@0.2.2-rc.5 --profile 228eyeball --no-open --port 0（宿主自带
//      web 形态，window.__DSH_BOOT__ 由宿主注入）；唯一自用端口（OS 选口）；绝不碰 desktop profile。
//   4. headless Chrome 经 CDP（Input.dispatchMouseEvent 可信输入）驱动**本脚本自拥有的实例**：
//      账号菜单→设置→千帆→列表态截图→点详情→详情态截图；明暗双主题＝cordis.patch.yml `ui-theme`
//      命名空间 preference 配置注入＋实例重启（主题切换走宿主配置，口径允许）。≥4 张 PNG 存主仓
//      artifacts/agy/visual-228/。
//   5. 子进程纪律：唯一命名目录（profile/chrome user-data）与端口（--port 0＋CDP 探口）；绑定执行；
//      结束 await 清理（实例/chrome 进程组 kill＋profile 删除，KEEP_PROFILE=1 可留）；任一步失败＝
//      可操作错误＋清理＋exit 1，如实报「视觉验证不可得」，不造假证据。
// 首启闸门注：新 profile 须注入 ui-settings-account（onboarding 完成）与 ui-settings-general
// （welcomeNoticeVersion 确认「预览版说明」）两行，否则首启遮罩盖住账号菜单入口（实探结论）。
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT_DIR = process.argv[2] ?? path.resolve(REPO_ROOT, "../../dsh-fleetseek/artifacts/agy/visual-228");
const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PROFILE = "228eyeball";
const PROFILE_DIR = path.join(os.homedir(), ".dsh", "profiles", PROFILE);
const DSH_CLI = "@deepseek-ai/dsh@0.2.2-rc.5";
const KEEP_PROFILE = process.env.KEEP_PROFILE === "1";
if (!existsSync(CHROME)) {
  console.error(
    `[visual-228] 浏览器缺失：${CHROME}\n  请安装 Google Chrome 或以 CHROME_BIN=/path/to/chrome 改道后重跑。`,
  );
  process.exit(1);
}
mkdirSync(OUT_DIR, { recursive: true });

// ─── 子进程绑定与清理（verification.md 纪律）──────────────────────────────────────────────
const liveProcs = [];
const tmpDirs = [];
async function cleanupAll() {
  // 审查整改 P2-②：cleanupAll 仅在全部子进程终态（exit）后返回，逐 pid 报退出码。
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
// 审查整改 P2-②：SIGTERM→有界宽限（3s）→SIGKILL→await 终态 exit；沉默对端不得假归。
async function killProc(proc, label) {
  const name = label ?? `pid=${proc.pid}`;
  const report = (code, signal) => {
    console.log(`[visual-228] cleanup: ${name} 终态 code=${code} signal=${signal}`);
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
  console.error(`[visual-228] 失败：${msg}`);
  console.error("[visual-228] 如实报告：视觉验证不可得（不造假证据）。");
  await cleanupAll();
  process.exit(1);
}

async function pickPort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

// ─── profile 准备（幂等重建）──────────────────────────────────────────────────────────────
const BENCH_LOGS = (() => {
  const LONG_ZH =
    "比特币价格暴跌原因深度分析：2025年12月全球加密市场剧烈波动，冷钱包大额链上转账引发社区广泛讨论与监管持续关注";
  const LONG_EN =
    "bitcoin cold wallets moved on-chain amid rising security concerns and regulatory scrutiny in December 2026";
  const B = 1796400000000;
  const logs = [
    // 详情态首行素材：长中文 query＋三型跳齐备（失败/跳过/成功携池位次）→ 供应商=末 OK 跳名。
    {
      ts: B + 9000,
      q: LONG_ZH,
      end: "OK",
      ms: 48,
      hops: [
        { entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "ENTRY_NETWORK", reason: "直连失败", out: 1, ms: 12, path: "直连" },
        { entryId: "exa-b", name: "Exa 备用", type: "exa", code: "SKIPPED_MIN_BUDGET", reason: "低于预算下限", out: 0, ms: 0, path: "直连" },
        { entryId: "pool-entry", name: "OpenAI 主", type: "openai", code: "OK", out: 3, ms: 25, path: "经全局代理", key: { index: 2, size: 3 } },
      ],
    },
    {
      ts: B + 8000,
      q: "比特币 冷钱包 启动",
      end: "OK",
      ms: 35,
      hops: [
        { entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "ENTRY_TIMEOUT", reason: "超时 14ms", out: 1, ms: 14, path: "直连" },
        { entryId: "pool-entry", name: "OpenAI 主", type: "openai", code: "OK", out: 2, ms: 21, path: "直连" },
      ],
    },
    {
      ts: B + 7000,
      q: LONG_EN,
      end: "OK",
      ms: 41,
      hops: [{ entryId: "pool-entry", name: "Tavily 备用", type: "tavily", code: "OK", out: 2, ms: 41, path: "直连" }],
    },
    // 失败无供应商「—」行＋空结果「—」行（混合终态）。
    {
      ts: B + 6000,
      q: "全链失败_无供应商行",
      end: "CHAIN_UPSTREAM_FAILURES",
      ms: 14,
      hops: [{ entryId: "bing-c", name: "Bing 公开", type: "bing", code: "ENTRY_TIMEOUT", reason: "超时 14ms", out: 1, ms: 14, path: "直连" }],
    },
    {
      ts: B + 5000,
      q: "空结果_无供应商行",
      end: "OK_EMPTY",
      ms: 8,
      hops: [{ entryId: "exa-b", name: "Exa 备用", type: "exa", code: "SKIPPED_MIN_BUDGET", reason: "低于预算下限", out: 0, ms: 0, path: "直连" }],
    },
  ];
  // 填充行使流水内容超 420px 限高→容器内滚动条在场（截图自检面）。
  for (let i = 1; i <= 10; i++) {
    logs.push({
      ts: B + i * 100,
      q: `填充查询素材第${i}条_中等长度中文查询文本`,
      end: i % 3 === 0 ? "OK_EMPTY" : "OK",
      ms: 10 + i,
      hops: [
        { entryId: "bing-c", name: "Bing 公开", type: "bing", code: i % 3 === 0 ? "ENTRY_NETWORK" : "OK", out: 1, ms: 10 + i, path: "直连" },
      ],
    });
  }
  return logs;
})();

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
    // 插件设置持久层（search-chain 命名空间＝本插件 cordis 行 config）。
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
        searchLog: BENCH_LOGS,
      },
    },
    // 首启闸门①：账号 onboarding 完成（desktop profile 同形）——否则首启遮罩盖住账号菜单入口。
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
    // 首启闸门②：「预览版说明」welcome notice 确认（WELCOME_NOTICE_VERSION 同值）。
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
  const packDir = mkdtempSync(path.join(os.tmpdir(), "visual-228-pack-"));
  tmpDirs.push(packDir);
  const tgz = execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: REPO_ROOT }).toString().trim().split("\n").pop();
  const dest = path.join(PROFILE_DIR, "node_modules", "dsh-fleetseek");
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", path.join(packDir, tgz), "-C", dest, "--strip-components=1"]);
  console.log(`[visual-228] profile 就绪：${PROFILE_DIR}（插件树＝${tgz}）`);
}

// ─── 实例编排 ─────────────────────────────────────────────────────────────────────────────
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

// ─── CDP 客户端（Node 全局 WebSocket；可信输入事件）───────────────────────────────────────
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
  // 审查整改 P2-②：socket close/error 拒绝路径——沉默对端不得永久 pending。
  ws.onclose = () => {
    const stuck = [...pending.values()];
    pending.clear();
    for (const p of stuck) p.reject(new Error("CDP socket 已关闭：沉默对端拒绝路径触发"));
  };
  ws.onerror = () => {
    /* close 事件随后到达，由 onclose 统一拒绝 */
  };
  // 审查整改 P2-②：显式超时（默认 15s）——超时即拒绝并清 pending。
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
  const waitFor = async (expr, label, ms = 20_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (await ev(expr)) return true;
      await wait(300);
    }
    // 失败诊断：把现场状态并入错误（rows/空态/dialog/URL），供可操作排错。
    const diag = await ev(
      `JSON.stringify({ rows: document.querySelectorAll('[data-role="searchlog-row"]').length, empty: !!document.querySelector('[data-role="searchlog-empty"]'), dialog: !!document.querySelector('[data-shortcut-modal="settings"]'), section: !!document.querySelector('[data-role="searchlog-section"]'), url: location.href.slice(0, 48) })`,
    ).catch(() => "diag-failed");
    throw new Error(`等待超时：${label}；现场=${diag}`);
  };
  // 动画竞态稳定层：菜单/导航入场动画期间坐标会漂—— settle 后重测 rect 再可信点击；
  // 未达目标态则重试（最多 attempts 轮），全败抛可操作错误。
  const clickAndWait = async (rectExpr, waitForExpr, label, { settle = 0, attempts = 4, pollMs = 4000 } = {}) => {
    for (let a = 1; a <= attempts; a++) {
      if (settle) await wait(settle);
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
  return { send, ev, rectOf, trustedClick, waitFor, clickAndWait, close: () => ws.close() };
}

async function shootSection(cdp, outPng) {
  const rect = await cdp.ev(`(() => {
    const el = document.querySelector('[data-role="searchlog-section"]');
    if (!el) return null;
    el.scrollIntoView({ block: "start" });
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, vh: window.innerHeight };
  })()`);
  if (!rect) throw new Error("searchlog-section 不可测（缺失）");
  await wait(700); // 字体/布局沉降
  const rect2 = await cdp.ev(`(() => { const r = document.querySelector('[data-role="searchlog-section"]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, vh: window.innerHeight }; })()`);
  const clip = {
    x: Math.max(0, rect2.x - 8),
    y: Math.max(0, rect2.y - 8),
    width: Math.min(rect2.width + 16, 1920),
    height: Math.min(rect2.height + 16, rect2.vh - Math.max(0, rect2.y - 8) - 8),
    scale: 1,
  };
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip });
  writeFileSync(outPng, Buffer.from(data, "base64"));
  console.log(`[visual-228] 出图：${outPng}`);
}

async function runTheme(theme) {
  writeFileSync(path.join(PROFILE_DIR, "cordis.patch.yml"), patchYaml(theme));
  const { proc: inst, url } = await bootInstance();
  const cdpPort = await pickPort();
  const chromeDir = mkdtempSync(path.join(os.tmpdir(), `visual-228-chrome-${theme}-`));
  tmpDirs.push(chromeDir);
  const chrome = track(
    spawn(
      CHROME,
      [
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${chromeDir}`,
        "--window-size=1920,1600",
        "--force-device-scale-factor=2",
        "about:blank",
      ],
      { detached: true, stdio: "ignore" },
    ),
  );
  try {
    const cdp = await connectCdp(cdpPort);
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url });
    await cdp.waitFor(`typeof window.__DSH_BOOT__ !== "undefined" && document.readyState === "complete"`, "GUI boot");
    // 账号菜单→设置（可信输入；首启遮罩已由 profile 闸门行解除）
    await cdp.clickAndWait(
      `[...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") || "") === "账号菜单")`,
      `!!document.querySelector('[role=menu]')`,
      "账号菜单展开",
      { settle: 500 },
    );
    await cdp.clickAndWait(
      `[...document.querySelectorAll("[role=menuitem], [role=menu] button, [role=menu] li, [role=option]")].find((e) => /^设置/.test((e.textContent || "").trim()))`,
      `!!document.querySelector('[data-shortcut-modal="settings"]')`,
      "设置对话框打开",
      { settle: 400 },
    );
    await cdp.clickAndWait(
      `[...document.querySelectorAll('[data-shortcut-modal="settings"] button, [data-shortcut-modal="settings"] [role=tab], [data-shortcut-modal="settings"] a')].find((e) => /千帆/.test(e.textContent || ""))`,
      `!!document.querySelector('[data-role="searchlog-section"]')`,
      "千帆区搜索记录 section 挂载",
      { settle: 500 },
    );
    await cdp.waitFor(`document.querySelectorAll('[data-role="searchlog-row"]').length >= 6`, "流水行素材在场");
    await shootSection(cdp, path.join(OUT_DIR, `228-list-${theme}.png`));
    // 几何断言层（lead 裁 2026-12-04＋二次裁＋审阅整改 P2-③）：供应商列（110px）与终态列（78px）
    // 双硬闸——**原始 rect 零容差**（不取整掩盖：sub-pixel 漂移如实失败）；实测极差上报 stdout。
    const geomProbe = `[...document.querySelectorAll('[data-role="searchlog-row"] [data-final-provider]')].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.right, r.width]; })`;
    const endProbe = geomProbe.replace("[data-final-provider]", "[data-end]");
    const provPairs = JSON.parse(await cdp.ev(`JSON.stringify(${geomProbe})`));
    const endPairs = JSON.parse(await cdp.ev(`JSON.stringify(${endProbe})`));
    const spreadOf = (xs) => Math.max(...xs) - Math.min(...xs);
    const gate = (pairs, wantWidth, label) => {
      const wSpread = spreadOf(pairs.map((p) => p[2]));
      const xSpread = spreadOf(pairs.map((p) => p[0]));
      const rSpread = spreadOf(pairs.map((p) => p[1]));
      console.log(
        `[visual-228] ${label}原始几何实测极差（零容差）：width=${wSpread} x=${xSpread} right=${rSpread}（${pairs.length} 行）`,
      );
      if (pairs.some((p) => p[2] !== wantWidth)) {
        throw new Error(`${label}宽度未全行一致 ${wantWidth}px（原始 rect）：${JSON.stringify(pairs)}`);
      }
      if (xSpread !== 0 || rSpread !== 0) {
        throw new Error(`${label}左右缘未全行一致（原始零容差）：x 极差=${xSpread} right 极差=${rSpread}`);
      }
    };
    gate(provPairs, 110, "供应商列");
    gate(endPairs, 78, "终态列");
    // 详情态：点首行「详情」→ 详情面板在场 → 出图
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-row"] [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "详情面板在场",
      { settle: 300 },
    );
    await shootSection(cdp, path.join(OUT_DIR, `228-detail-${theme}.png`));
    cdp.close();
  } finally {
    await killProc(chrome);
    await killProc(inst);
  }
}

// ─── 主流程 ───────────────────────────────────────────────────────────────────────────────
try {
  await prepareProfile();
  for (const theme of ["light", "dark"]) {
    console.log(`[visual-228] 主题 ${theme}：起实例→CDP 截图`);
    await runTheme(theme);
  }
  console.log(`[visual-228] 完成：4 张 PNG → ${OUT_DIR}`);
} catch (e) {
  await fail(e?.message ?? String(e));
}
await cleanupAll();