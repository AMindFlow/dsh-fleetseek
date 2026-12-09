#!/usr/bin/env node
// #231（Refs #231，调用记录面板目检三驳改版：详情独立遮罩浮层＋行整体设计）视觉台架——
// **真实例编排＋CDP 截图**，整体承袭 v228（scripts/visual-searchlog-228.mjs，随本票删除）
// 全部编排纪律：自拥有 profile／npm pack 解包注入／宿主 serve＋CDP 可信输入／明暗双主题／
// SIGTERM→3s→SIGKILL await 清理／失败如实报「视觉验证不可得」／首启闸门两行配置／素材注入。
// 坐标点击纪律（⑧ 教训，G11 首挂诊断）：宿主设置面板自带 overflowY 内滚容器（document 不滚，docH=winH）——
// ⑧ 视图化后翻页钮等沉入容器深处，坐标点击（rectOf→trustedClick）落空（elementFromPoint=null、rect.y>winH）；
// clickAndWait 每步先 scrollIntoView({block:"center"}) 再 rectOf 点击（⑦ 浮层时代 fixed 贴 viewport 不暴露，⑧ 视图化暴露）。
//
// 验收口径（2026-12-04 用户直令＋宿主 verification.md）：mock/静态 HTML 页面截图不构成对运行中
// 插件的验证；不得仿 React/DOM 或自拼渲染器。本脚本：
//   1. 独立测试 profile `~/.dsh/profiles/231eyeball`（自拥有，幂等重建，事后清理）——结构照
//      ~/.dsh/profiles/headless/（package.json dsh.profile.bundles＋cordis.yml/cordis.patch.yml＋
//      pnpm-workspace.yaml）；主仓当前树（worktree）经 `npm pack` 解包进其 node_modules/dsh-fleetseek
//      （零 install；artifacts 下旧 tgz 不含 #231 改版，故自备打包）。
//   2. 素材注入＝profile cordis.patch.yml 的 `search-chain` 行（宿主设置持久层即该层，desktop profile
//      实机记录同形佐证）：≥6 条 SRH-001 形状 searchLog（短中文/40+ 字长中文/长英文/失败无供应商「—」/
//      混合终态＋填充行使限高 420px 溢出→容器内滚动条在场）。零真实供应商出口（searchLog 仅历史呈现）。
//   3. 起真实例：npx @deepseek-ai/dsh@0.2.2-rc.5 --profile 231eyeball --no-open --port 0（宿主自带
//      web 形态，window.__DSH_BOOT__ 由宿主注入）；唯一自用端口（OS 选口）；绝不碰 desktop profile。
//   4. headless Chrome 经 CDP（Input.dispatchMouseEvent/dispatchKeyEvent 可信输入）驱动**本脚本自
//      拥有的实例**：账号菜单→设置→千帆→「调用记录」入口钮→视图态截图（⑧b 整页视图，明暗各一）→翻页闸
//      （G11）→点第 1 行「详情」→浮层态截图（详情单层，视图在底层）→浮层在场采证（G1–G5/G10 表格版/G12）→
//      三关闭路（G6/7/8）→详情单层（G13：zIndex 1000＋Esc 单段）＋返回回链（G13b 三段）。≥4 张 PNG 存主仓
//      artifacts/agy/visual-231/。
//   5. 子进程纪律：唯一命名目录（profile/chrome user-data）与端口（--port 0＋CDP 探口）；绑定执行；
//      结束 await 清理（实例/chrome 进程组 kill＋profile 删除，KEEP_PROFILE=1 可留）；任一步失败＝
//      可操作错误＋清理＋exit 1，如实报「视觉验证不可得」，不造假证据。
//
// 闸表面清单（SRH-005 ⑤ 新增硬闸＋继承闸，浮层在场态采证；全部原始 rect/computed 值零容差）：
//   G1 浮层四边对 viewport 居中：水平与垂直中心偏差均为 0（零容差；不取整掩盖 sub-pixel 漂移）。
//   G2 遮罩 computed background-color 在场（非 transparent；.sc-confirm-backdrop 族 rgba(15,16,19,0.45)）。
//   G3 行整体设计硬闸：行 computed background-color ≠ transparent 且 border-radius>0 且 padding-top>0。
//   G4 浮层在场态列表行数与打开前相等（底层列表不被替换——旧两态「列表隐藏」废止的实机佐证）。
//   G5 三定宽列（时刻 132px／供应商 110px／终态 78px）全行 rect 极差=0——列表态与浮层态各测一次
//      （继承闸＋第六轮定宽纠偏：时刻列 ts span 收编进定宽对齐家族，规格④增注 242ea96）。
//   G6 Esc 关闭（dialog keydown）后键盘焦点回该行「详情」钮（document.activeElement data-role 断言）。
//   G7 × 关闭钮（searchlog-detail-close）关闭路再验＋焦点回「详情」钮。
//   G8 点遮罩关闭路再验（遮罩容器自身 onClick）。
//   G9 出图 ≥4 张：列表×2（明/暗）＋浮层×2（明/暗）（⑧b 口径——列表态＝整页视图态）。
//   G10（表格版，⑦c/⑦f）：表头九列逐字＋DOM 序 ∧ 表容器与 dialog 零横向溢出 ∧ 表头行 sticky ∧
//      hop <tr> 行计数沿用（⑥a/⑥b inline 钉格随徽标行族退役——表格承接 ⑥ 语义）。
//   G11 翻页闸（⑦b/⑦f）：素材 16 行→首叶 10 行＋「第 1 / 2 页」逐字＋prev disabled→翻叶 6 行＋
//      「第 2 / 2 页」＋next disabled→回首叶（详情目标行所在叶）。
//   G12 查询 marquee 闸（⑦d）：静止态四件套 computed（360px/nowrap/hidden/ellipsis）＋hover 溢出态
//      inline animation（sc-marquee/infinite/alternate）启动＋移开停止复位清空（首行长 ID 素材 q>40
//      汉字→必溢出 360px；不溢出态零 animation 由假树 15 格钉）。
//   G13 详情单层闸（⑧b）：详情遮罩 computed zIndex=1000（家族默认，inline 1010 退役）∧ Esc 单段只关
//      详情（视图仍在）∧ G13b 返回回链三段 activeElement（searchlog-back→searchlog-detail→searchlog-open）。
//
// 首启闸门注：新 profile 须注入 ui-settings-account（onboarding 完成）与 ui-settings-general
// （welcomeNoticeVersion 确认「预览版说明」）两行，否则首启遮罩盖住账号菜单入口（实探结论）。
// 环境事实：web 设置列固定 ~575px 与窗宽无关（v228 实探结论，承袭）。
//
// 环境纪律（内核解析链，Refs #231，用户批准 2026-12-04）：本机 Google Chrome 已被移除
//（全机无任何 Chromium 内核）——可 CDP 驱动内核按四环顺序解析，失败信息逐环如实：
//   ① CHROME_BIN 环境变量（存在性校验；显式路径无效＝当环即错，不静默回退他环）
//   ② 系统 Chrome 标准路径（/Applications/Google Chrome.app/Contents/MacOS/Google Chrome）
//   ③ 扫 ~/.cache/puppeteer/chrome-headless-shell/ 已缓存内核（多版本取最高）
//   ④ 自动拉取 npx --yes @puppeteer/browsers install --path ~/.cache/puppeteer
//      chrome-headless-shell@stable（timeout 300s；npx 只进 npm 缓存，repo 零触碰、不装系统
//      软件；用户批准之独立测试内核方案。--path 显式钉缓存位——CLI 默认下载位＝cwd（repo 内），
//      钉 path 后布局与③环扫描根同构）。
// 启动参数按内核类型分档：full Chrome 保留 --headless=new；chrome-headless-shell 自带
// headless（去 --headless=new 免未知旗标噪音）；--remote-debugging-port/--no-sandbox/
// window-size 等旗标两档同持；CDP 用法两档一致（trusted Input／captureScreenshot／
// Emulation.setEmulatedMedia 均兼容）。--resolve-only 开关：只走解析链打印内核绝对路径
// 后退出（供主控与 CI 预检，不起任何实例）。
// 语言纪律（Refs #231，lead CDP 探针实证）：宿主界面语言随浏览器语言——headless-shell 无系统
// 语言环境时默认 en-US（UI 全英文，中文选择器永不命中）；两档内核同加 --lang=zh-CN
// --accept-lang=zh-CN,zh，本台架选择器与目检图面均须中文界面。
// 窄窗档理由（Refs #231 目检再驳追补⑥，2026-12-04）：用户真实场景＝dsh desktop 非全屏窄窗
// （实测逻辑窗宽 ~813px）——窗宽档 1920×1600 → **960×1400 非全屏真实档**（dialog 宽
// min(560px, 100vw-32px) 不变，宽度不足场景必现）；素材集必含长 entryId＋长归因码跳
// （BENCH_LOGS 长 ID 溢出素材）；G10 表格版（⑦c）＝表头九列逐字 ∧ 表容器与 dialog 零横向溢出 ∧
// 表头 sticky（⑥a/⑥b inline 钉格随徽标行族退役——表格承接）。长 ID 素材必须居首行＝唯一点击
// 目标（BENCH_LOGS ts=全列表最大值——否则 G10/G12 与浮层 PNG 拍不到长 ID 场景；其 q>40 汉字
// 同时是 G12 marquee 溢出前提）。素材共 16 条（6 基础＋10 填充）→ 首叶 10＋次叶 6（G11）。
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const RESOLVE_ONLY = process.argv.slice(2).includes("--resolve-only");
const OUT_DIR =
  process.argv[2] && !process.argv[2].startsWith("--")
    ? process.argv[2]
    : path.resolve(REPO_ROOT, "../../dsh-fleetseek/artifacts/agy/visual-231");
const PROFILE = "231eyeball";
const PROFILE_DIR = path.join(os.homedir(), ".dsh", "profiles", PROFILE);
const DSH_CLI = "@deepseek-ai/dsh@0.2.2-rc.5";
const KEEP_PROFILE = process.env.KEEP_PROFILE === "1";

// ─── 内核解析链（Refs #231 环境纪律，四环顺序解析，失败信息逐环如实；见头注）───────────────
const SYSTEM_CHROME_PATHS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
const PUPPETEER_CACHE_ROOT = path.join(os.homedir(), ".cache", "puppeteer", "chrome-headless-shell");

function versionOf(v) {
  return (v.match(/\d+(?:\.\d+)*/g) ?? []).map(Number);
}
function compareVersionsDesc(a, b) {
  const va = versionOf(a.version);
  const vb = versionOf(b.version);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
/** ③ 环：扫 ~/.cache/puppeteer/chrome-headless-shell/ 已缓存内核（递归找可执行 chrome-headless-shell）。 */
function scanCachedHeadlessShells() {
  const out = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (e.isFile() && e.name === "chrome-headless-shell") {
        const m = /\d+\.\d+\.\d+\.\d+/.exec(p);
        out.push({ bin: p, version: m ? m[0] : "", kind: "headless-shell" });
      }
    }
  };
  visit(PUPPETEER_CACHE_ROOT);
  return out.sort(compareVersionsDesc);
}

/** 四环解析链：①CHROME_BIN → ②系统 Chrome 标准路径 → ③puppeteer 缓存 → ④自动拉取。 */
async function resolveKernel() {
  // ① CHROME_BIN 环境变量（存在性校验；显式路径无效＝当环即错，不静默回退）
  const envBin = process.env.CHROME_BIN;
  if (envBin) {
    if (existsSync(envBin)) {
      return { bin: envBin, version: "", source: "①CHROME_BIN", kind: path.basename(envBin) === "chrome-headless-shell" ? "headless-shell" : "chrome" };
    }
    throw new Error(`内核解析链①失败：CHROME_BIN=${envBin} 不存在（显式路径无效，不回退他环）`);
  }
  // ② 系统 Chrome 标准路径
  for (const cand of SYSTEM_CHROME_PATHS) {
    if (existsSync(cand)) return { bin: cand, version: "", source: "②系统Chrome标准路径", kind: "chrome" };
  }
  // ③ puppeteer 缓存扫描（多版本取最高）
  const cached = scanCachedHeadlessShells();
  if (cached.length > 0) {
    return { ...cached[0], source: `③puppeteer缓存（${cached.length} 版取最高）` };
  }
  // ④ 自动拉取 chrome-headless-shell@stable（npx 只进 npm 缓存，repo 零触碰；timeout 300s）。
  // --path 显式钉 ~/.cache/puppeteer：CLI 默认下载位＝cwd（repo 内），违「repo 零触碰」纪律；
  // 钉 path 后布局＝~/.cache/puppeteer/chrome-headless-shell/<platform>-<version>/，与③环扫描根同构。
  let pullStdout = "";
  let pullStderr = "";
  try {
    pullStdout = execFileSync(
      "npx",
      ["--yes", "@puppeteer/browsers", "install", "--path", PUPPETEER_CACHE_ROOT, "chrome-headless-shell@stable"],
      { timeout: 300_000, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (e) {
    throw new Error(
      `内核解析链④失败：拉取 chrome-headless-shell@stable 未成功：${e.message}；stderr 摘要=${String(e.stderr ?? "").slice(0, 400)}`,
    );
  }
  // 解析 stdout 拿路径；解析不出（CLI 输出形态差异）则回退缓存重扫兜底
  const stdoutPaths = [...pullStdout.matchAll(/\/[^\s'"]*chrome-headless-shell[^\s'"]*/g)].map((m) => m[0]);
  for (const p of stdoutPaths) {
    if (!existsSync(p)) continue;
    let isDir = false;
    try {
      isDir = statSync(p).isDirectory();
    } catch {}
    if (!isDir && path.basename(p) === "chrome-headless-shell") {
      const m = /\d+\.\d+\.\d+\.\d+/.exec(p);
      return { bin: p, version: m ? m[0] : "", source: "④拉取（stdout 路径）", kind: "headless-shell" };
    }
    if (isDir) {
      try {
        if (readdirSync(p).includes("chrome-headless-shell")) {
          const m = /\d+\.\d+\.\d+\.\d+/.exec(p);
          return { bin: path.join(p, "chrome-headless-shell"), version: m ? m[0] : "", source: "④拉取（stdout 路径）", kind: "headless-shell" };
        }
      } catch {}
    }
  }
  const afterPull = scanCachedHeadlessShells();
  if (afterPull.length > 0) {
    return { ...afterPull[0], source: "④拉取（缓存重扫兜底）" };
  }
  throw new Error(
    `内核解析链④失败：拉取命令未报错但缓存与 stdout 均无内核路径；stdout 摘要=${pullStdout.slice(0, 400)}；stderr 摘要=${pullStderr.slice(0, 400)}`,
  );
}

// ─── 子进程绑定与清理（verification.md 纪律；承袭 v228）───────────────────────────────────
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
    console.log(`[visual-231] cleanup: ${name} 终态 code=${code} signal=${signal}`);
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
  console.error(`[visual-231] 失败：${msg}`);
  console.error("[visual-231] 如实报告：视觉验证不可得（不造假证据）。");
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

// ─── profile 准备（幂等重建；素材承袭 v228）────────────────────────────────────────────────
const BENCH_LOGS = (() => {
  const LONG_ZH =
    "比特币价格暴跌原因深度分析：2025年12月全球加密市场剧烈波动，冷钱包大额链上转账引发社区广泛讨论与监管持续关注";
  const LONG_EN =
    "bitcoin cold wallets moved on-chain amid rising security concerns and regulatory scrutiny in December 2026";
  const B = 1796400000000;
  const logs = [
    // 浮层态首行素材：长中文 query＋三型跳齐备（失败/跳过/成功携池位次）→ 供应商=末 OK 跳名。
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
    // ⑥ 窄窗长 ID 溢出素材（用户真实数据形，2026-12-04 目检再驳追补）：entryId
    // `search_chain_mwzclkw2_1` 级＋归因码 `SKIPPED_MIN_BUDGET` 级＋长 reason——合宽可超
    // 面板内容宽；窄窗档 960×1400 下宽度不足场景必现（G10 硬闸观测面）。
    // ts=全列表最大值（B+9500＞既有最大 B+9000）＝最新记录＝流水倒序首行＝台架唯一
    // 浮层点击目标（规格 ⑥ 补钉 2f0188b：否则 G10 与浮层 PNG 拍不到长 ID 换行场景）。
    // 字段形状与既有跳同构（键序照抄既有素材：失败/跳过跳 entryId/name/type/code/reason/
    // out/ms/path；成功跳 …/out/ms/path/key）。
    {
      ts: B + 9500,
      // q>40 汉字（保留「长ID溢出素材_」前缀）：G12 marquee 溢出前提（360px maxWidth 必溢出）
      // ＋⑥ 窄窗逐跳行布局纪律验证语义承袭。
      q: "长ID溢出素材_窄窗逐跳行布局纪律验证：长条目编号与长归因码组合宽度超出面板内容宽度时逐跳行整行换行与条目名单行省略必须同时成立且查询文本溢出时悬停启动循环滚动动画移开停止复位",
      end: "OK_EMPTY",
      ms: 3698,
      hops: [
        { entryId: "search_chain_mwzclkw2_1", name: "OpenAI 主", type: "openai", code: "SKIPPED_MIN_BUDGET", reason: "低于预算下限", out: 0, ms: 0, path: "直连" },
        { entryId: "search_chain_mwzcu8lr_3", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 3698, path: "自有代理", key: { index: 1, size: 1 } },
        { entryId: "search_chain_mwzclkw2_1", name: "OpenAI 主", type: "openai", code: "ENTRY_NETWORK", reason: "上游返回 429 Too Many Requests，限流退避窗口超出预算下限，本跳终止归因码原样透传", out: 1, ms: 120, path: "直连" },
      ],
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
  const packDir = mkdtempSync(path.join(os.tmpdir(), "visual-231-pack-"));
  tmpDirs.push(packDir);
  const tgz = execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: REPO_ROOT }).toString().trim().split("\n").pop();
  const dest = path.join(PROFILE_DIR, "node_modules", "dsh-fleetseek");
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", path.join(packDir, tgz), "-C", dest, "--strip-components=1"]);
  console.log(`[visual-231] profile 就绪：${PROFILE_DIR}（插件树＝${tgz}）`);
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
  // 可信 hover（mouseMoved——G12 marquee onMouseEnter/onMouseLeave 承接）。
  const trustedHover = async (pt) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
  };
  // 可信 Escape 键（rawKeyDown/keyUp；浮层 dialog 节点 onKeyDown 承接——先例＝确认弹窗族）。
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
  // 未达目标态则重试（最多 attempts 轮），全败抛可操作错误。
  const clickAndWait = async (rectExpr, waitForExpr, label, { settle = 0, attempts = 4, pollMs = 4000 } = {}) => {
    for (let a = 1; a <= attempts; a++) {
      if (settle) await wait(settle);
      // ⑧ 教训（G11 首挂诊断）：宿主设置面板自带 overflowY 内滚容器（document 不滚，docH=winH）——
      // ⑧ 视图化后翻页钮等沉入容器深处，rectOf 返 viewport 坐标但元素被容器裁剪（elementFromPoint
      // =null、rect.y>winH），坐标点击落空。⑦ 浮层时代不暴露（浮层 fixed 贴 viewport），⑧ 视图化暴露。
      // scrollIntoView 先把元素滚入视野（内滚容器内），再 rectOf 点击——G14/G13b 等凡坐标点击处自然受益。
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
  console.log(`[visual-231] 出图：${outPng}`);
}

// 浮层态出图：浮层为 viewport 居中 fixed 面（遮罩 inset:0）——section 裁剪会切掉浮层，
// 故浮层态用整 viewport 截图（无 clip）。
async function shootViewport(cdp, outPng) {
  await wait(700); // 字体/布局沉降
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(outPng, Buffer.from(data, "base64"));
  console.log(`[visual-231] 出图：${outPng}`);
}

// 三定宽列几何闸（承 v228 双列＋第六轮定宽纠偏三列）：时刻列（132px）／供应商列（110px）／
// 终态列（78px）——**原始 rect 零容差**（不取整掩盖：sub-pixel 漂移如实失败；第五轮增注教训：
// ⑦ 列表 dialog 分数起点暴露比例数字 2.1px，定宽列＝唯一可靠对齐法）；实测极差上报 stdout。
// 列表态与浮层态各测一次。时刻列 ts span 无 data 属性——按行首元素子定位（第一列）。
const geomProbeFor = (attr) =>
  `[...document.querySelectorAll('[data-role="searchlog-row"] [${attr}]')].map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.right, r.width]; })`;
const timeColProbe =
  `[...document.querySelectorAll('[data-role="searchlog-row"]')].map((row) => { const el = row.firstElementChild; if (!el) return null; const r = el.getBoundingClientRect(); return [r.x, r.right, r.width]; }).filter(Boolean)`;
function makeGate(cdp) {
  const spreadOf = (xs) => Math.max(...xs) - Math.min(...xs);
  return async (label) => {
    const timePairs = JSON.parse(await cdp.ev(`JSON.stringify(${timeColProbe})`));
    const provPairs = JSON.parse(await cdp.ev(`JSON.stringify(${geomProbeFor("data-final-provider")})`));
    const endPairs = JSON.parse(await cdp.ev(`JSON.stringify(${geomProbeFor("data-end")})`));
    const gate = (pairs, wantWidth, colLabel) => {
      const wSpread = spreadOf(pairs.map((p) => p[2]));
      const xSpread = spreadOf(pairs.map((p) => p[0]));
      const rSpread = spreadOf(pairs.map((p) => p[1]));
      console.log(
        `[visual-231] ${label}/${colLabel}原始几何实测极差（零容差）：width=${wSpread} x=${xSpread} right=${rSpread}（${pairs.length} 行）`,
      );
      if (pairs.some((p) => p[2] !== wantWidth)) {
        throw new Error(`${label}/${colLabel}宽度未全行一致 ${wantWidth}px（原始 rect）：${JSON.stringify(pairs)}`);
      }
      if (xSpread !== 0 || rSpread !== 0) {
        throw new Error(`${label}/${colLabel}左右缘未全行一致（原始零容差）：x 极差=${xSpread} right 极差=${rSpread}`);
      }
    };
    gate(timePairs, 132, "时刻列");
    gate(provPairs, 110, "供应商列");
    gate(endPairs, 78, "终态列");
  };
}

async function runTheme(theme, kernel) {
  writeFileSync(path.join(PROFILE_DIR, "cordis.patch.yml"), patchYaml(theme));
  const { proc: inst, url } = await bootInstance();
  const cdpPort = await pickPort();
  const chromeDir = mkdtempSync(path.join(os.tmpdir(), `visual-231-chrome-${theme}-`));
  tmpDirs.push(chromeDir);
  // 启动参数按内核类型分档（Refs #231 环境纪律）：full Chrome 保留 --headless=new；
  // chrome-headless-shell 自带 headless（去 --headless=new 免未知旗标噪音）；其余旗标两档同持。
  // 语言纪律（Refs #231，lead CDP 探针实证）：宿主界面语言随浏览器语言——headless-shell 无系统
  // 语言环境时默认 en-US，本台架的选择器（aria-label="账号菜单"等）与目检图面均须中文界面；
  // full Chrome 档带上是双保险，不依赖系统语言。
  const chromeFlags = [
    ...(kernel.kind === "headless-shell" ? [] : ["--headless=new"]),
    "--no-first-run",
    "--no-default-browser-check",
    "--no-sandbox",
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${chromeDir}`,
    "--lang=zh-CN",
    "--accept-lang=zh-CN,zh",
    "--window-size=960,1400",
    "--force-device-scale-factor=2",
    "about:blank",
  ];
  const chrome = track(spawn(kernel.bin, chromeFlags, { detached: true, stdio: "ignore" }));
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
      `!!document.querySelector('[data-role="searchlog-open"]')`,
      "千帆区调用记录入口钮挂载（⑧a：贴邻标题，section 不常驻设置视图）",
      { settle: 500 },
    );
    // G14(a) 入口钮贴邻闸（⑧a）：「调用记录」钮紧贴一级标题右缘（禁靠右对齐）——入口钮
    // rect.left ≤ 标题 rect.right + 12px（阈值 12px，承 gap 8px＋容差）。设置视图态实测。
    const g14a = JSON.parse(
      await cdp.ev(`JSON.stringify((() => {
        const btn = document.querySelector('[data-role="searchlog-open"]');
        if (!btn) return null;
        const title = btn.parentElement && btn.parentElement.querySelector("h3");
        if (!title) return null;
        const b = btn.getBoundingClientRect(), t = title.getBoundingClientRect();
        return { gap: b.left - t.right };
      })())`),
    );
    if (!g14a) throw new Error("G14(a)：入口钮或标题不可测");
    if (g14a.gap > 12) {
      throw new Error(`G14(a) 入口钮未贴邻（⑧a 禁靠右对齐）：入口钮 rect.left - 标题 rect.right = ${g14a.gap}px > 12px 阈值`);
    }
    console.log(`[visual-231] G14(a) 通过：入口钮贴邻标题右缘（gap=${g14a.gap}px ≤ 12px，⑧a 禁靠右）`);
    // ⑧b 入口链：标题行「调用记录」钮 → 调用记录视图（整页替换设置视图）。入口钮可能位于
    // 设置面板折叠线下——先滚入视野再可信点击。
    const entryLabel = await cdp.ev(`document.querySelector('[data-role="searchlog-open"]')?.textContent?.trim() ?? null`);
    if (entryLabel !== "调用记录") throw new Error(`入口文案必须为「调用记录」（实得 ${JSON.stringify(entryLabel)}）`);
    await cdp.ev(`document.querySelector('[data-role="searchlog-open"]')?.scrollIntoView({ block: "center" })`);
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-open"]')`,
      `!!document.querySelector('[data-role="searchlog-view"]') && !!document.querySelector('[data-role="searchlog-section"]')`,
      "调用记录视图打开（⑧b 入口链——整页替换设置视图）",
      { settle: 500 },
    );
    const viewTitle = await cdp.ev(`document.querySelector('[data-role="searchlog-title"]')?.textContent?.trim() ?? null`);
    if (viewTitle !== "调用记录") throw new Error(`视图标题必须为「调用记录」（实得 ${JSON.stringify(viewTitle)}）`);
    await cdp.waitFor(
      `document.querySelectorAll('[data-role="searchlog-view"] [data-role="searchlog-row"]').length >= 6`,
      "调用记录视图内流水行素材在场",
    );

    // 视图内行作用域（⑧b：G2/G3/G4 行族闸对象改 searchlog-view 内行；首叶 10 行）
    const scopedRows = '[data-role="searchlog-view"] [data-role="searchlog-row"]';

    // ── 视图态（G5 三定宽列一次＋G9 出图〔列表 PNG＝整页视图态〕＋G11 翻页闸）───────────────
    await shootSection(cdp, path.join(OUT_DIR, `231-list-${theme}.png`));
    const gateGeom = makeGate(cdp);
    await gateGeom("列表态");
    // G11 翻页闸（⑦b/⑦f）：素材 16 行→首叶 10 行＋「第 1 / 2 页」逐字＋prev disabled；
    // 翻叶→6 行＋「第 2 / 2 页」＋next disabled；回叶→首叶（详情目标行＝首叶最新记录）。
    const rowsFirst = await cdp.ev(`document.querySelectorAll('${scopedRows}').length`);
    if (rowsFirst !== 10) throw new Error(`G11：首叶行数必须=10（实得 ${rowsFirst}）`);
    const ind1 = await cdp.ev(`document.querySelector('[data-role="searchlog-page-indicator"]')?.textContent?.trim() ?? null`);
    if (ind1 !== "第 1 / 2 页") throw new Error(`G11：首页指示必须逐字「第 1 / 2 页」（实得 ${JSON.stringify(ind1)}）`);
    const prevDis1 = await cdp.ev(`document.querySelector('[data-role="searchlog-page-prev"]')?.disabled === true`);
    if (!prevDis1) throw new Error("G11：首叶「上一页」disabled 必须在场");
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-page-next"]')`,
      `document.querySelectorAll('${scopedRows}').length === 6`,
      "翻至次叶（G11）",
      { settle: 300 },
    );
    const ind2 = await cdp.ev(`document.querySelector('[data-role="searchlog-page-indicator"]')?.textContent?.trim() ?? null`);
    if (ind2 !== "第 2 / 2 页") throw new Error(`G11：次叶指示必须逐字「第 2 / 2 页」（实得 ${JSON.stringify(ind2)}）`);
    const nextDis2 = await cdp.ev(`document.querySelector('[data-role="searchlog-page-next"]')?.disabled === true`);
    if (!nextDis2) throw new Error("G11：末叶「下一页」disabled 必须在场");
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-page-prev"]')`,
      `document.querySelectorAll('${scopedRows}').length === 10`,
      "回至首叶（G11，详情目标行所在叶）",
      { settle: 300 },
    );
    console.log("[visual-231] G11 通过：首叶 10 行「第 1 / 2 页」→ 次叶 6 行「第 2 / 2 页」→ 回首叶（边界 disabled 在场）");
    // G4 前置：打开前流水行数（视图内首叶——浮层在场态等值比对基线，切片语义）
    const rowsBefore = await cdp.ev(`document.querySelectorAll('${scopedRows}').length`);

    // ── 点第 1 行「详情」→ 浮层态（⑧b：视图仍在底层）───────────────────────
    await cdp.clickAndWait(
      `document.querySelector('${scopedRows} [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]') && !!document.querySelector('[data-role="searchlog-detail-backdrop"]')`,
      "详情浮层＋遮罩在场（视图在底层）",
      { settle: 300 },
    );
    // G9 浮层态出图（viewport 居中 fixed 面——整 viewport 截图）
    await shootViewport(cdp, path.join(OUT_DIR, `231-overlay-${theme}.png`));

    // G1 浮层四边对 viewport 居中：水平与垂直中心偏差均为 0（零容差；实测值上报）
    const center = await cdp.ev(`(() => {
      const el = document.querySelector('[data-role="searchlog-detail-panel"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { dx: (r.x + r.width / 2) - window.innerWidth / 2, dy: (r.y + r.height / 2) - window.innerHeight / 2, vw: window.innerWidth, vh: window.innerHeight };
    })()`);
    if (!center) throw new Error("浮层面板不可测（缺失）");
    console.log(`[visual-231] 浮层居中断言实测：dx=${center.dx} dy=${center.dy}（viewport ${center.vw}x${center.vh}）`);
    if (center.dx !== 0 || center.dy !== 0) {
      throw new Error(`浮层未对 viewport 居中（零容差）：水平偏差=${center.dx} 垂直偏差=${center.dy}`);
    }

    // G2 遮罩 computed background-color 在场（非 transparent）
    const backdropBg = await cdp.ev(`(() => {
      const el = document.querySelector('[data-role="searchlog-detail-backdrop"]');
      if (!el) return null;
      return getComputedStyle(el).backgroundColor;
    })()`);
    if (backdropBg === null) throw new Error("遮罩节点不可测（缺失）");
    console.log(`[visual-231] 遮罩 computed background-color=${backdropBg}`);
    if (backdropBg === "rgba(0, 0, 0, 0)" || backdropBg === "transparent" || backdropBg === "") {
      throw new Error(`遮罩 computed background-color 为 transparent（G2 失败）：${backdropBg}`);
    }

    // G4 浮层在场态列表行数与打开前相等（视图不被详情替换——切片语义：首叶 10 行）
    const rowsDuring = await cdp.ev(`document.querySelectorAll('${scopedRows}').length`);
    console.log(`[visual-231] 行数等值断言：打开前=${rowsBefore} 浮层在场=${rowsDuring}`);
    if (rowsDuring !== rowsBefore) {
      throw new Error(`浮层在场态列表行数与打开前不等（G4 失败）：${rowsBefore} → ${rowsDuring}`);
    }

    // G3 行整体设计硬闸（⑧b：视图内行）：行 computed background-color ≠ transparent 且 border-radius>0 且 padding-top>0
    const rowStyles = JSON.parse(
      await cdp.ev(`JSON.stringify([...document.querySelectorAll('${scopedRows}')].map((el) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, radius: parseFloat(cs.borderTopLeftRadius), padTop: parseFloat(cs.paddingTop) };
      }))`),
    );
    for (const [i, rs] of rowStyles.entries()) {
      if (rs.bg === "rgba(0, 0, 0, 0)" || rs.bg === "transparent") {
        throw new Error(`第 ${i + 1} 行 computed background-color 为 transparent（G3 行整体设计硬闸失败）`);
      }
      if (!(rs.radius > 0)) throw new Error(`第 ${i + 1} 行 border-radius 未 >0（G3）：${rs.radius}`);
      if (!(rs.padTop > 0)) throw new Error(`第 ${i + 1} 行 padding-top 未 >0（G3）：${rs.padTop}`);
    }
    console.log(`[visual-231] 行整体设计硬闸通过：${rowStyles.length} 行 bg=${rowStyles[0]?.bg} radius=${rowStyles[0]?.radius} padTop=${rowStyles[0]?.padTop}`);

    // G5 浮层态三定宽列 rect 极差=0（第二次测量；时刻/供应商/终态三列）
    await gateGeom("浮层态");

    // ── G10 表格版硬闸（⑦c/⑦f）：表头九列在场（逐字＋DOM 序）∧ 表容器与 dialog 零横向溢出
    // ∧ 表头行 sticky ∧ hop <tr> 行计数闸沿用（⑥a/⑥b inline 钉格随徽标行族退役——表格承接 ⑥ 语义）。
    const g10Th = JSON.parse(
      await cdp.ev(`JSON.stringify([...document.querySelectorAll('[data-role="searchlog-table"] th')].map((el) => (el.textContent || "").trim()))`),
    );
    const TH_NINE = ["条目名", "entryId", "类型", "归因码", "路径", "耗时", "出站", "key", "reason"];
    if (JSON.stringify(g10Th) !== JSON.stringify(TH_NINE)) {
      throw new Error(`G10 表头九列逐字/序失败：${JSON.stringify(g10Th)} ≠ ${JSON.stringify(TH_NINE)}`);
    }
    const g10Hops = await cdp.ev(`document.querySelectorAll('[data-role="searchlog-hop"]').length`);
    if (g10Hops !== 3) throw new Error(`G10：hop <tr> 行计数必须=3（素材三跳，实得 ${g10Hops}）`);
    const g10Sticky = await cdp.ev(`(() => {
      const th = document.querySelector('[data-role="searchlog-table"] th');
      return th ? getComputedStyle(th).position : null;
    })()`);
    if (g10Sticky !== "sticky") throw new Error(`G10 表头 sticky 失败：computed position=${JSON.stringify(g10Sticky)}`);
    const g10Overflow = JSON.parse(
      await cdp.ev(`JSON.stringify((() => {
        const panel = document.querySelector('[data-role="searchlog-detail-panel"]');
        const table = document.querySelector('[data-role="searchlog-table"]');
        const holder = table ? table.parentElement : null;
        return {
          panel: panel ? { sw: panel.scrollWidth, cw: panel.clientWidth } : null,
          holder: holder ? { sw: holder.scrollWidth, cw: holder.clientWidth } : null,
        };
      })())`),
    );
    if (!g10Overflow.panel || !g10Overflow.holder) throw new Error("G10：表容器/面板不可测（缺失）");
    if (g10Overflow.panel.sw > g10Overflow.panel.cw) {
      throw new Error(`G10 dialog 零横滚失败：scrollWidth=${g10Overflow.panel.sw} > clientWidth=${g10Overflow.panel.cw}（dialog 横向溢出）`);
    }
    if (g10Overflow.holder.sw > g10Overflow.holder.cw) {
      throw new Error(`G10 表容器零横滚失败：scrollWidth=${g10Overflow.holder.sw} > clientWidth=${g10Overflow.holder.cw}（表容器横向溢出）`);
    }
    console.log(
      `[visual-231] G10（表格版）通过：表头九列逐字＋sticky＋hop 3 行＋dialog/表容器零横滚（panel ${g10Overflow.panel.sw}<=${g10Overflow.panel.cw}，holder ${g10Overflow.holder.sw}<=${g10Overflow.holder.cw}）`,
    );

    // ── G12 查询 marquee 硬闸（⑦d）：静止态四件套 computed ＋ hover 溢出态 inline animation
    // 启动（sc-marquee/infinite/alternate）＋ 移开停止复位清空。首行长 ID 素材 q>40 汉字→必溢出
    // 360px maxWidth（onMouseEnter 测 scrollWidth>clientWidth 启动）。
    const g12Static = JSON.parse(
      await cdp.ev(`JSON.stringify((() => {
        const el = document.querySelector('[data-role="searchlog-detail-query"]');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { maxWidth: cs.maxWidth, whiteSpace: cs.whiteSpace, overflow: cs.overflow, textOverflow: cs.textOverflow };
      })())`),
    );
    if (!g12Static) throw new Error("G12：detail-query span 不可测（缺失）");
    if (
      g12Static.maxWidth !== "360px" ||
      g12Static.whiteSpace !== "nowrap" ||
      g12Static.overflow !== "hidden" ||
      g12Static.textOverflow !== "ellipsis"
    ) {
      throw new Error(`G12 静止态四件套失败：${JSON.stringify(g12Static)}`);
    }
    // ⑧c 溢出宽必须在静止态（hover 前）测——首挂教训：hover 溢出态产品把 span 置
    // width=fullWidth＋overflow:visible（marquee 滚动所需），scrollWidth===clientWidth 溢出恒 0。
    // 静止态＝maxWidth 360px 裁剪态，与产品 onMouseEnter handler 取值时机一致。
    const g12StaticOverflow = JSON.parse(
      await cdp.ev(`JSON.stringify((() => { const el = document.querySelector('[data-role="searchlog-detail-query"]'); return (el.scrollWidth||0)-(el.clientWidth||0); })())`),
    );
    const g12Pt = await cdp.rectOf(`document.querySelector('[data-role="searchlog-detail-query"]')`);
    if (!g12Pt) throw new Error("G12：detail-query 中心点不可测");
    await cdp.trustedHover(g12Pt);
    await cdp.waitFor(
      `(() => { const el = document.querySelector('[data-role="searchlog-detail-query"]'); return !!el && el.style.animationName === "sc-marquee"; })()`,
      "hover 溢出态 inline animationName=sc-marquee（G12）",
    );
    const g12Anim = JSON.parse(
      await cdp.ev(`JSON.stringify((() => { const el = document.querySelector('[data-role="searchlog-detail-query"]'); return { name: el.style.animationName, iter: el.style.animationIterationCount, dir: el.style.animationDirection }; })())`),
    );
    if (g12Anim.name !== "sc-marquee" || g12Anim.iter !== "infinite" || g12Anim.dir !== "alternate") {
      throw new Error(`G12 inline animation 声明失败：${JSON.stringify(g12Anim)}（须 sc-marquee/infinite/alternate）`);
    }
    // ⑧c 时长实测：animationDuration 必须 =(静止溢出宽/60)s ±20%（分母 60，提速 150%；⑦ 为 /40）。
    // dur＝产品 hover 时设置的 animationDuration（=静止溢出/60）；溢出宽取静止态实测 g12StaticOverflow
    //（hover 前测——hover 溢出态 span width=fullWidth 致 scrollWidth===clientWidth 溢出恒 0）。
    const g12DurSec = JSON.parse(
      await cdp.ev(`JSON.stringify((() => parseFloat(document.querySelector('[data-role="searchlog-detail-query"]').style.animationDuration)||0)())`),
    );
    if (!(g12StaticOverflow > 0)) throw new Error(`G12/⑧c：静止溢出宽必须 >0（实得 ${g12StaticOverflow}）`);
    const g12Expect = g12StaticOverflow / 60;
    const g12Ratio = g12DurSec / g12Expect;
    if (!(g12Ratio >= 0.8 && g12Ratio <= 1.2)) {
      throw new Error(`G12/⑧c：animationDuration=${g12DurSec}s 与 (静止溢出宽/60)s=${g12Expect.toFixed(2)}s 比率 ${g12Ratio.toFixed(2)} 超 ±20%（分母须 60，提速 150%）`);
    }
    console.log(`[visual-231] G12/⑧c 时长实测：静止溢出=${g12StaticOverflow}px 时长=${g12DurSec}s（溢出/60=${g12Expect.toFixed(2)}s 比率=${g12Ratio.toFixed(2)} ±20%）`);
    // 移开停止＋复位（mouseleave 停＋复位 translate）
    await cdp.trustedHover({ x: 16, y: 16 });
    await cdp.waitFor(
      `(() => { const el = document.querySelector('[data-role="searchlog-detail-query"]'); return !!el && el.style.animationName === ""; })()`,
      "移开停止复位 animationName 清空（G12）",
    );
    console.log("[visual-231] G12 通过：静止四件套＋hover sc-marquee/infinite/alternate 启动＋移开复位清空");

    // G14(b) 查询贴邻闸（⑧c）：详情标题行查询 span 紧贴 h2（撤右对齐自距 marginLeft:auto）——
    // 查询 span rect.left ≤ h2 rect.right + 12px（阈值 12px，承 gap 12px）。详情打开态实测。
    const g14b = JSON.parse(
      await cdp.ev(`JSON.stringify((() => {
        const q = document.querySelector('[data-role="searchlog-detail-query"]');
        if (!q) return null;
        // ⑧ 教训：查询 span 被 maxWidth 360px wrapper div 包裹（marquee 滚动所需），h2 是 wrapper
        // 的兄弟（详情标题行 [h2, wrapper→q]），不再是 q.parentElement 的后代——从 q 逐层上溯找同行
        // h2（旧版 q.parentElement.querySelector("h2") 在 ⑧ 结构恒 null，G14(b) 首挂暴露）。
        let h2 = null;
        for (let el = q.parentElement; el && el !== document.body && !h2; el = el.parentElement) {
          h2 = el.querySelector("h2");
        }
        if (!h2) return null;
        const qr = q.getBoundingClientRect(), hr = h2.getBoundingClientRect();
        return { gap: qr.left - hr.right };
      })())`),
    );
    if (!g14b) throw new Error("G14(b)：查询 span 或 h2 不可测");
    if (g14b.gap > 12) {
      throw new Error(`G14(b) 查询未贴邻（⑧c 撤右对齐自距）：查询 span rect.left - h2 rect.right = ${g14b.gap}px > 12px 阈值`);
    }
    console.log(`[visual-231] G14(b) 通过：查询 span 贴邻 h2（gap=${g14b.gap}px ≤ 12px，⑧c 撤右对齐自距）`);

    // ── G6 Esc 关闭 → 焦点回「详情」钮＋视图仍在（⑧b：行集不变）───────────────────
    // 浮层打开即 dialog tabIndex:-1 ref 聚焦（规格 ②）；为键事件落点确定性，先显式聚焦 dialog
    // 再发可信 Escape（rawKeyDown/keyUp）。
    await cdp.ev(`(() => { const el = document.querySelector('[data-role="searchlog-detail-panel"]'); if (el && el.focus) el.focus(); return true; })()`);
    await cdp.trustedEscape();
    await cdp.waitFor(
      `!document.querySelector('[data-role="searchlog-detail-panel"]') && !document.querySelector('[data-role="searchlog-detail-backdrop"]')`,
      "Esc 关闭浮层＋遮罩",
    );
    await cdp.waitFor(
      `!!document.querySelector('[data-role="searchlog-view"]')`,
      "Esc 后视图仍在（⑧b：行集不变——视图不被详情替换）",
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-detail"`,
      "Esc 关闭后焦点回「详情」钮（G6）",
    );
    console.log("[visual-231] G6 通过：Esc 关闭详情后视图仍在（行集不变）＋document.activeElement data-role=searchlog-detail");

    // ── G7 × 关闭路再验＋焦点回钮＋列表层仍在 ────────────────────────────────────────────────
    await cdp.clickAndWait(
      `document.querySelector('${scopedRows} [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "重开详情浮层（× 路前置）",
      { settle: 300 },
    );
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-detail-close"]')`,
      `!document.querySelector('[data-role="searchlog-detail-panel"]') && !document.querySelector('[data-role="searchlog-detail-backdrop"]')`,
      "× 关闭浮层＋遮罩（G7）",
      { settle: 200 },
    );
    await cdp.waitFor(
      `!!document.querySelector('[data-role="searchlog-view"]')`,
      "× 关闭后视图仍在（⑧b：行集不变）",
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-detail"`,
      "× 关闭后焦点回「详情」钮（G7）",
    );
    console.log("[visual-231] G7 通过：× 关闭后视图仍在（行集不变）＋document.activeElement data-role=searchlog-detail");

    // ── G8 点遮罩关闭路再验（遮罩容器自身 onClick；点击落点＝浮层外遮罩面）＋列表层仍在 ──────
    await cdp.clickAndWait(
      `document.querySelector('${scopedRows} [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "重开详情浮层（遮罩路前置）",
      { settle: 300 },
    );
    // 浮层居中宽 min(780px, 100vw-32px)：viewport 左上角 (16,16) 必在浮层外、详情遮罩内（⑧b z-1000）。
    await cdp.trustedClick({ x: 16, y: 16 });
    await cdp.waitFor(
      `!document.querySelector('[data-role="searchlog-detail-panel"]') && !document.querySelector('[data-role="searchlog-detail-backdrop"]')`,
      "点遮罩关闭浮层＋遮罩（G8）",
    );
    await cdp.waitFor(
      `!!document.querySelector('[data-role="searchlog-view"]')`,
      "点遮罩关闭后视图仍在（⑧b：行集不变）",
    );
    console.log("[visual-231] G8 通过：点遮罩后浮层与遮罩节点均消失＋视图仍在（行集不变）");

    // ── G13 详情单层硬闸（⑧b）：列表去模态化——详情遮罩 computed zIndex=1000（家族默认；
    // inline zIndex:1010 退役，z-1000 对抗源消失）∧ Esc 单段只关详情（视图仍在）。 ──
    await cdp.clickAndWait(
      `document.querySelector('${scopedRows} [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "重开详情浮层（G13 前置）",
      { settle: 300 },
    );
    // ⑧b 叠层回归：详情遮罩 computed zIndex=1000（家族默认——inline 1010 退役）。
    const g13Z = JSON.parse(
      await cdp.ev(`JSON.stringify((() => {
        const d = document.querySelector('[data-role="searchlog-detail-backdrop"]');
        return { detail: d ? getComputedStyle(d).zIndex : null };
      })())`),
    );
    if (g13Z.detail !== "1000") {
      throw new Error(`G13/⑧b 详情单层 zIndex 失败：detail=${JSON.stringify(g13Z.detail)}（家族默认 1000，inline 1010 退役）`);
    }
    // ⑧b Esc 单段：只关详情（视图仍在——视图非模态，Esc 不改视图）。
    await cdp.ev(`(() => { const el = document.querySelector('[data-role="searchlog-detail-panel"]'); if (el && el.focus) el.focus(); return true; })()`);
    await cdp.trustedEscape();
    await cdp.waitFor(
      `!document.querySelector('[data-role="searchlog-detail-panel"]') && !!document.querySelector('[data-role="searchlog-view"]')`,
      "G13/⑧b：Esc 单段只关详情（视图仍在）",
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-detail"`,
      "G13 焦点回链：activeElement=searchlog-detail",
    );
    console.log("[visual-231] G13 通过：详情单层 zIndex=1000（家族默认）＋Esc 单段只关详情（视图仍在）＋焦点回 searchlog-detail");

    // ── G13b 返回回链（⑧b）：三段 activeElement 逐段——进视图→searchlog-back；详情关→
    // searchlog-detail；点「← 返回」→searchlog-open。 ──
    // 前置：回设置视图（若现处视图态）——点「← 返回」。
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-back"]')`,
      `!!document.querySelector('[data-role="searchlog-open"]')`,
      "G13b 前置：回设置视图",
      { settle: 300 },
    );
    // 段 1：进视图（点入口钮）→焦点落返回钮（⑧b 进视图焦点落返回钮）。
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-open"]')`,
      `!!document.querySelector('[data-role="searchlog-view"]')`,
      "G13b 段 1 前置：进视图",
      { settle: 300 },
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-back"`,
      "G13b 段 1：进视图焦点落返回钮（activeElement=searchlog-back）",
    );
    // 段 2：开详情→Esc 关→焦点回「详情」钮（activeElement=searchlog-detail）。
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-view"] [data-role="searchlog-row"] [data-role="searchlog-detail"]')`,
      `!!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "G13b 段 2 前置：开详情",
      { settle: 300 },
    );
    await cdp.ev(`(() => { const el = document.querySelector('[data-role="searchlog-detail-panel"]'); if (el && el.focus) el.focus(); return true; })()`);
    await cdp.trustedEscape();
    await cdp.waitFor(
      `!document.querySelector('[data-role="searchlog-detail-panel"]')`,
      "G13b 段 2：关详情",
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-detail"`,
      "G13b 段 2：详情关焦点回「详情」钮（activeElement=searchlog-detail）",
    );
    // 段 3：点「← 返回」→回设置→焦点回入口钮（⑧b trigger ref 承前）。
    await cdp.clickAndWait(
      `document.querySelector('[data-role="searchlog-back"]')`,
      `!!document.querySelector('[data-role="searchlog-open"]')`,
      "G13b 段 3：点「← 返回」回设置",
      { settle: 300 },
    );
    await cdp.waitFor(
      `document.activeElement && document.activeElement.getAttribute("data-role") === "searchlog-open"`,
      "G13b 段 3：点「← 返回」焦点回入口钮（activeElement=searchlog-open）",
    );
    console.log("[visual-231] G13b 通过：返回回链三段 activeElement（searchlog-back→searchlog-detail→searchlog-open）");

    cdp.close();
  } finally {
    await killProc(chrome);
    await killProc(inst);
  }
}

// ─── 主流程 ───────────────────────────────────────────────────────────────────────────────
// --resolve-only：只走内核解析链打印绝对路径后退出（供主控与 CI 预检，不起任何实例）。
if (RESOLVE_ONLY) {
  try {
    const kernel = await resolveKernel();
    console.log(`[visual-231] 内核解析链 ${kernel.source}：${kernel.bin}`);
    console.log(`[visual-231] 内核类型：${kernel.kind}${kernel.version ? `；版本：${kernel.version}` : ""}`);
  } catch (e) {
    console.error(`[visual-231] 内核解析失败：${e.message}`);
    console.error("[visual-231] 如实报告：视觉验证不可得：内核不可得。");
    process.exit(1);
  }
  process.exit(0);
}
mkdirSync(OUT_DIR, { recursive: true });
try {
  const kernel = await resolveKernel();
  console.log(`[visual-231] 内核解析链 ${kernel.source}：${kernel.bin}（${kernel.kind}）`);
  await prepareProfile();
  for (const theme of ["light", "dark"]) {
    console.log(`[visual-231] 主题 ${theme}：起实例→CDP 截图＋浮层采证`);
    await runTheme(theme, kernel);
  }
  console.log(`[visual-231] 完成：4 张 PNG（列表×2＋浮层×2）→ ${OUT_DIR}`);
} catch (e) {
  await fail(e?.message ?? String(e));
}
await cleanupAll();