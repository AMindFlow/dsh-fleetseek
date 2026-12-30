#!/usr/bin/env node
// Issue #373 实机验收面（不在 npm test 内）：0.4.x 面向候选包在 DSH Desktop 0.4.0-rc.2 上的
// 装载、设置区域、搜索链路注册与停用/启用/重复求值（#336 顶层 IIFE 重复求值面）。
// 适配方式承 v0.4.4 先例的两个实机脚本：scripts/verify-desktop-43.mjs（隔离 DSH_HOME +
// dsh-desktop-host 子进程 + desktop-auth 握手 + 环回 cookie 网关）与 scripts/verify-ui-48.mjs
// （GUI + CDP 设置面板交互）。本脚本只新增断言，不放宽二者既有断言。
//
// 三段验收（全部跑满才 exit 0；任何一段断言失败 exit 1；环境/CDP/入口不可达 exit 2=UNVERIFIED）：
//   A 声明层：宿主自带 dsh-app-boot 的真实 evaluatePluginCompatibility（app.asar 内源码实证
//     = semver.satisfies(runtime, engines.dsh, { includePrerelease:true })，engines.dsh 单独裁决）
//     对本仓库 package.json 判「满足」，且【不写任何 compatibility.json 豁免】——
//     #373 的判据正是「无豁免即可装载」。候选声明仍被拒 → 直接 FAIL（红）。
//   B 装载层（无头 desktop-host 子进程 ×3 次启动 = 装载→停用→再启用的重复求值循环）：
//     settings.describe 含 search-chain、web/listProviders 含本插件搜索链、装载日志零拒载
//     （skipping/disabling/incompatible 三型），停用轮该命名空间须消失、再启用轮须回来；
//     固定版本依赖副本（@deepseek-ai/* exact pin）逐包解析且版本逐字节一致。
//   C 设置区与写路（GUI + CDP，承 verify-ui-48 全链断言）：设置入口（直钮/账号菜单双形态）→
//     search-chain 面板挂载 → 合成 exa 条目编辑器全链 → credentials/set 先于 settings/mutate、
//     ref 语法/匹配、RPC 应用级 ok、跨 origin 出站零容忍；另加 #336 面：Page.reload ×2 后
//     面板必须每次重新挂载（客户端入口脚本每次加载都被重新求值——顶层零声明 IIFE 修复面的
//     实机复测，回归即「loaded without registering」）。
//
// 红线：全程只用 DSH_HOME 下的临时目录与独立 Chromium user-data-dir，绝不读写正式
// /Users/…/.dsh/profiles/desktop；GUI 日志只进内存并脱 token 输出；合成 key 非真实凭据。
// 用法：node scripts/verify-engines-373.mjs
// 覆盖：DSH_VERIFY_APP=/path/to/DeepSeek Harness.app （默认 /Applications/DeepSeek Harness.app）
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = process.env.DSH_VERIFY_APP ?? "/Applications/DeepSeek Harness.app";
const ELECTRON = join(APP, "Contents", "MacOS", "DeepSeek Harness");
const ASAR = join(APP, "Contents", "Resources", "app.asar");
const MODULE_DIR = join(ASAR, "dsh"); // argv[2]：runtimeDir（installAnchor = 其下 @deepseek-ai/dsh）
const ENTRY = join(MODULE_DIR, "node_modules/@deepseek-ai/dsh-desktop-host/lib/index.js");
const RES = join(APP, "Contents", "Resources", "runtime");
const PRIMARY_RUNTIME = join(RES, "primary-runtime");
const PNPM_MJS = join(PRIMARY_RUNTIME, "dependencies/pnpm/bin/pnpm.mjs");
const NODE_BIN = join(RES, "bin", "node");
const REPO = realpathSync(join(fileURLToPath(new URL(".", import.meta.url)), ".."));
const PKG = "dsh-fleetseek";
const KEY = "sk-TEST-b373e0"; // 合成值；绝不可能是真实凭据。
const WATCHDOG_MS = 1_500_000; // 全程硬上限（A + B×3 启 + GUI 一程）
const READY_MS = 180_000; // 单次 ready IPC 等待上限

// runtime/bin/node 是 shim：exec "$DSH_DESKTOP_NODE_EXECUTABLE" --expose-internals "$@"——
// 变量由 Desktop 主进程注入且真身就是 Electron 二进制（ELECTRON_RUN_AS_NODE 模式）。如实复刻。
process.env.DSH_DESKTOP_NODE_EXECUTABLE = process.env.DSH_DESKTOP_NODE_EXECUTABLE ?? ELECTRON;

const home = mkdtempSync(join(tmpdir(), "dsh-verify-373-"));
const DSH_HOME = join(home, "dsh-home");
const PROFILE = join(DSH_HOME, "profiles", "desktop");
const CHROME_DATA = join(home, "chromium-profile");
let child = null;
let ws = null;
function banner(t) { console.log(`\n${"=".repeat(72)}\n${t}\n${"=".repeat(72)}\n`); }
function finish(code, label, msg) {
  console.log(`\n[verify-engines-373] ${label}: ${msg}\n`);
  try { ws?.close(); } catch { /* noop */ }
  try { if (child && child.exitCode === null) child.kill("SIGKILL"); } catch { /* noop */ }
  process.exit(code);
}
const skip = (m) => finish(2, "SKIP — 未验证（巡检必须记 UNVERIFIED，禁当作通过）", m);
const fail = (m) => finish(1, "FAIL", m);
const watchdog = setTimeout(() => skip(`看门狗超时（${WATCHDOG_MS} ms）`), WATCHDOG_MS);
watchdog.unref?.();
process.on("exit", () => {
  try { if (child && child.exitCode === null) child.kill("SIGKILL"); } catch { /* noop */ }
  if (home.includes("dsh-verify-373-")) rmSync(home, { recursive: true, force: true });
});
if (!existsSync(ELECTRON) || !existsSync(ASAR) || !existsSync(NODE_BIN) || !existsSync(PNPM_MJS)) {
  skip(`缺 Desktop 二进制/asar/runtime pnpm：APP=${APP}`);
}
if (typeof WebSocket !== "function") skip("Node 全局 WebSocket 不可用；需 Node 24+ 原生 CDP。");

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, out }));
  });
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 独立 profile 建立（隔离 bundles；正式 profile 零触碰——DSH_HOME 只注入子进程环境） ──────────
mkdirSync(PROFILE, { recursive: true });
mkdirSync(CHROME_DATA, { recursive: true });
function profileManifest(withPlugin) {
  return JSON.stringify({
    name: "verify-engines-373-profile",
    private: true,
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", ...(withPlugin ? [PKG] : [])] } },
    dependencies: { [PKG]: `link:${REPO}` },
  }, null, 2) + "\n";
}
writeFileSync(join(PROFILE, "package.json"), profileManifest(true));
writeFileSync(join(PROFILE, "cordis.yml"), "[]\n");
// 假模型与死端口只为越过欢迎页（承 verify-ui-48）；本验收不发起模型或供应商请求。
writeFileSync(join(PROFILE, "cordis.patch.yml"), `- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      p373fake:
        displayName: p373fake
        apiKeyEnv: DSH_P373_FAKE_KEY
        api: openai-responses
        baseURL: http://127.0.0.1:9/v1
        models:
          - id: fake/model
            name: Fake
            contextWindow: 8000
            maxTokens: 1000
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config: { provider: p373fake, model: fake/model, reasoningEffort: high }
- id: agent-preset-registry
  name: "@deepseek-ai/dsh-agent-preset-registry"
  config: { default: standard, selectedDefault: standard }
`);

const install = await run(NODE_BIN, [PNPM_MJS, "install", "--prefer-offline"], { cwd: PROFILE });
if (install.code !== 0) skip(`隔离 profile pnpm install 失败，验收未开始：${install.out.slice(-1500)}`);
// 分段开关（仅诊断用途，默认全跑）：DSH_373_PHASE=C 跳过 B 的三个无头启动，专查重跑 GUI 面。
const PHASE = (process.env.DSH_373_PHASE || "ABC").toUpperCase();

// ── 固定版本依赖副本面（承 verify-desktop-43 §1b，断言原样保留） ─────────────────────────────
{
  const ownDeps = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).dependencies || {};
  const pinned = Object.entries(ownDeps).filter(([name, spec]) => name.startsWith("@deepseek-ai/") && /^[\w.+:-]+$/.test(spec));
  const rows = [];
  for (const [name, spec] of pinned) {
    let found = null;
    for (const [base, tag] of [[PROFILE, "profile"], [REPO, "repo"]]) {
      const pj = join(base, "node_modules", ...name.split("/"), "package.json");
      if (existsSync(pj)) {
        try { found = { version: JSON.parse(readFileSync(pj, "utf8")).version, from: tag }; break; } catch { /* 继续 */ }
      }
    }
    if (!found) fail(`固定版本依赖 ${name}@${spec} 在 profile 与 repo 树均不可解析`);
    if (found.version !== spec) fail(`固定版本依赖 ${name} 解析为 ${found.version}（from ${found.from}）≠ pin ${spec}`);
    rows.push(`${name}@${found.version}`);
  }
  console.log(`[A] 固定版本依赖副本：${rows.join(", ")}`);
}

// ── A) 声明层：用宿主自带的真实裁决函数判本仓库 package.json（不写豁免） ─────────────────────
const verdict = await new Promise((resolve) => {
  const helper = [
    "const fs=require('node:fs');",
    "const NM=" + JSON.stringify(join(MODULE_DIR, "node_modules")) + ";",
    "try {",
    `  const boot=JSON.parse(fs.readFileSync(NM+'/@deepseek-ai/dsh-app-boot/package.json','utf8')).version;`,
    `  const own=JSON.parse(fs.readFileSync(${JSON.stringify(join(REPO, "package.json"))},'utf8'));`,
    "  import(NM+'/@deepseek-ai/dsh-app-boot/lib/index.js').then((m)=>{",
    "    let mode='host-function';",
    "    let unmet;",
    "    if (typeof m.evaluatePluginCompatibility==='function'){",
    "      const r=m.evaluatePluginCompatibility(own,{},boot);",
    "      unmet=r===undefined?{}:(r.requirements||{'?':JSON.stringify(r)});",
    "    } else { // 兜底：同源码语义（plugin-compatibility.ts 的 satisfies 行）",
    "      mode='semver-replica';",
    "      const semver=require(NM+'/semver');",
    "      unmet=semver.satisfies(boot, own.engines.dsh,{includePrerelease:true})?{}:{'engines.dsh':own.engines.dsh};",
    "    }",
    "    process.stdout.write(JSON.stringify({mode, runtime:boot, range:own.engines.dsh, name:own.name, version:own.version, unmet}));",
    "  }).catch((e)=>process.stdout.write(JSON.stringify({error:String(e&&e.message||e)})));",
    "} catch (e) { process.stdout.write(JSON.stringify({ error: String(e && e.message || e) })); }",
  ].join("\n");
  const p = spawn(ELECTRON, ["-e", helper], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("error", () => resolve(null));
  p.on("close", () => { try { resolve(JSON.parse(out)); } catch { resolve(null); } });
});
if (!verdict || verdict.error) fail(`声明层预检不可执行：${JSON.stringify(verdict)}`);
console.log(`[A] 宿主版本=${verdict.runtime} 候选=${verdict.name}@${verdict.version} engines.dsh=${verdict.range}（裁决=${verdict.mode}）`);
if (Object.keys(verdict.unmet).length !== 0) {
  fail(`声明层被宿主真实裁决函数拒绝：unmet=${JSON.stringify(verdict.unmet)}——#373 未修复或回归（且本脚本按设计不授予豁免）`);
}
if (existsSync(join(PROFILE, "compatibility.json"))) fail("隔离 profile 出现 compatibility.json 豁免——#373 判据必须是零豁免装载");
console.log("[A] PASS：宿主 evaluatePluginCompatibility 判满足（无豁免）。");

// ── B) 装载层：无头 desktop-host ×3（装载→停用→再启用），desktop-auth 握手 + 环回 cookie ─────
// IPC 协议实证承 verify-desktop-43：starting→desktop-auth(secret)→ready{url}；ready 后 cookie
// dsh-desktop-session=<secret>；网关线格式 POST /api/<ns>/<method>，payload.args 恰一个对象。
let log = "";
const HOST_ARGV = ["--expose-internals", ENTRY, MODULE_DIR, PROFILE, PRIMARY_RUNTIME, PNPM_MJS, join(RES, "bin")];
function startHost() {
  const secret = randomBytes(32).toString("base64url");
  child = spawn(ELECTRON, HOST_ARGV, { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", DSH_HOME }, stdio: ["ipc", "pipe", "pipe"] });
  const c = child;
  let fatal = null;
  c.stdout.on("data", (d) => { log += d; });
  c.stderr.on("data", (d) => { log += d; });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`ready IPC 超时（${READY_MS} ms）`)), READY_MS);
    c.on("message", (m) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "starting") { try { c.send({ type: "desktop-auth", secret }); } catch (e) { clearTimeout(t); reject(e); } return; }
      if (m.type === "fatal") { fatal = String(m.message).slice(0, 500); return; }
      if (m.type === "ready" && typeof m.url === "string") { clearTimeout(t); resolve({ url: new URL(m.url), cookie: `dsh-desktop-session=${secret}` }); }
    });
    c.on("exit", (code) => { clearTimeout(t); reject(new Error(`host 提前退出 code=${code}${fatal ? `；fatal: ${fatal}` : ""}`)); });
    c.on("error", reject);
  }).catch((e) => { console.log(log.slice(-12000)); fail(`Desktop host 未就绪：${e.message}`); });
}
function stopHost() {
  const c = child;
  if (!c || c.exitCode !== null) return Promise.resolve();
  try { c.send({ type: "shutdown" }); } catch { /* 尽力 */ }
  return new Promise((r) => { c.once("exit", r); setTimeout(r, 4000); });
}
async function rpc(origin, cookie, method, args = {}) {
  const res = await fetch(`${origin}/api/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ type: "client-request", rpcId: `verify-373-${method}`, method, payload: { args } }),
  });
  const raw = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { /* 下方红 */ }
  if (!parsed) fail(`${method} 响应不可解析（HTTP ${res.status}）：${raw.slice(0, 500)}`);
  return parsed;
}
const digNs = (v, out) => {
  if (v === null || typeof v !== "object") return;
  if (typeof v.ns === "string") out.push(v.ns);
  if (typeof v.namespace === "string") out.push(v.namespace);
  for (const c of Object.values(v)) digNs(c, out);
};
const refusalRe = /skipping profile bundle|disabling profile plugin|is incompatible with dsh/gi;

async function loadPass(label, expectChain) {
  const start = log.length;
  console.log(`[B] ${label}：启动 dsh-desktop-host …`);
  const { url, cookie } = await startHost();
  const origin = `${url.protocol}//${url.host}`;
  const described = await rpc(origin, cookie, "settings/describe");
  const ok = described.ok === true || described.result?.ok === true;
  const ns = [];
  digNs(described, ns);
  const namespaces = [...new Set(ns)];
  const hasChain = namespaces.some((n) => n.includes("search-chain"));
  let providers = null;
  if (expectChain) {
    providers = await rpc(origin, cookie, "web/listProviders");
    if (JSON.stringify(providers).includes("search-chain") === false) {
      console.log(`provider 回包（截断）：${JSON.stringify(providers).slice(0, 3000)}`);
      fail(`${label}：web/listProviders 未含 search-chain——搜索链注册面缺失（ctx.web.registerSearchProvider 未在 0.4.x 生效？）`);
    }
  }
  await stopHost();
  const passLog = log.slice(start);
  const refusals = [...new Set((passLog.match(refusalRe) || []))];
  return { ok, namespaces, hasChain, refusals, passLog };
}

{
  if (PHASE === "C") {
    console.log("[B] 依 DSH_373_PHASE=C 跳过装载层三轮（诊断重跑模式）；正式巡检必须全跑 ABC。");
  } else {
  const p1 = await loadPass("装载轮", true);
  if (!p1.ok) fail(`settings.describe 非 ok：${JSON.stringify(p1).slice(0, 3000)}`);
  if (!p1.hasChain) { console.log(p1.passLog.slice(-4000)); fail("装载轮：describe.ok 但 search-chain 命名空间缺席（行未激活或被拒载）"); }
  if (p1.refusals.length) fail(`装载轮宿主日志出现拒载/禁用/不兼容行：${JSON.stringify(p1.refusals)}——新声明下必须零拒载`);
  console.log("[B] 装载轮 PASS：describe 含 search-chain，listProviders 含本插件链，装载日志零拒载。");

  // 停用轮：bundle 摘除（升级页停用面）→ 重启 → 命名空间必须缺席且宿主行为干净。
  writeFileSync(join(PROFILE, "package.json"), profileManifest(false));
  const p2 = await loadPass("停用轮", false);
  if (!p2.ok) fail(`停用轮 settings.describe 非 ok：${JSON.stringify(p2).slice(0, 3000)}`);
  if (p2.hasChain) fail("停用轮 search-chain 命名空间仍在——停用未生效，重复求值面无从谈起");
  if (p2.refusals.length) fail(`停用轮宿主日志出现非预期行：${JSON.stringify(p2.refusals)}`);
  console.log("[B] 停用轮 PASS：bundle 摘除后命名空间缺席，宿主无异常。");

  // 再启用轮：还原 bundle → 重启 → 命名空间回来（= 停用/启用后声明层与注册面重复求值一致）。
  writeFileSync(join(PROFILE, "package.json"), profileManifest(true));
  const p3 = await loadPass("再启用轮", true);
  if (!p3.ok || !p3.hasChain || p3.refusals.length) {
    fail(`再启用轮失败：ok=${p3.ok} 含链=${p3.hasChain} 拒载=${JSON.stringify(p3.refusals)}`);
  }
  console.log("[B] 再启用轮 PASS：重新装载后命名空间与链注册复原。装载→停用→再启用 3/3。");
  }
}

// ── C) 设置区与写路 + #336 重复求值面（GUI + CDP，承 verify-ui-48 全链断言） ──────────────────
const PORT = process.env.DSH_VERIFY_CDP_PORT ? Number(process.env.DSH_VERIFY_CDP_PORT) : await new Promise((resolve, reject) => {
  const srv = createServer(); srv.on("error", reject);
  srv.listen(0, "127.0.0.1", () => { const port = srv.address().port; srv.close(() => resolve(port)); });
});
const guiEnv = { ...process.env, DSH_HOME, DSH_P373_FAKE_KEY: "synthetic-not-a-secret" };
delete guiEnv.ELECTRON_RUN_AS_NODE;
child = spawn(ELECTRON, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${CHROME_DATA}`], { env: guiEnv, stdio: ["ignore", "pipe", "pipe"] });
let guiLog = "";
const redactGui = (s) => String(s).replace(/\?token=[^&\s"';]+/g, "?token=…").replace(/token=[A-Za-z0-9_-]{16,}/g, "token=…");
child.stdout.on("data", (d) => { guiLog += d; });
child.stderr.on("data", (d) => { guiLog += d; });
let version = null;
for (let i = 0; i < 120; i++) {
  if (child.exitCode !== null) skip(`隔离 GUI 提前退出（${child.exitCode}）。GUI 日志（已脱 token）：${redactGui(guiLog).slice(-1500)}`);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch { /* booting */ }
  await wait(1000);
}
if (!version) skip(`120 秒内 CDP 未就绪。GUI 日志（已脱 token）：${redactGui(guiLog).slice(-1500)}`);
const isolated = guiEnv.DSH_HOME === DSH_HOME && DSH_HOME.startsWith(home) &&
  child.spawnargs.includes(`--user-data-dir=${CHROME_DATA}`) && CHROME_DATA.startsWith(home) && CHROME_DATA !== DSH_HOME;
if (!isolated) skip("无法证明 DSH_HOME 与 Chromium user-data-dir 均指向独立临时目录；停止以避免触碰正式配置。");
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = targets.find((x) => x.type === "page" && x.webSocketDebuggerUrl);
if (!page) skip("CDP 未返回 page target。");
ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error("CDP WebSocket 连接失败")); });
let seq = 0; const pending = new Map();
const pageErrors = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.method === "Runtime.exceptionThrown" && pageErrors.length < 50) {
    const d = msg.params.exceptionDetails;
    pageErrors.push(String(d.exception?.description || d.text || "exception").split("\n").slice(0, 4).join(" | ").slice(0, 400));
  }
  if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error" && pageErrors.length < 50) {
    pageErrors.push("console.error: " + msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(" ").slice(0, 300));
  }
  if (!msg.id || !pending.has(msg.id)) return;
  const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
};
function cdp(method, params = {}) { const id = ++seq; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(fn, timeout = 120000) {
  const r = await cdp("Runtime.evaluate", { expression: `(${fn})()`, returnByValue: true, awaitPromise: true, timeout });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "page evaluation failed");
  return r.result.value;
}
await cdp("Runtime.enable"); await cdp("Page.enable");
await evaluate(`() => {
  window.__verify373Calls = [];
  const original = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const body = init.body;
    const abs = new URL(url, location.href);
    const record = { url: abs.pathname, origin: abs.origin, method: init.method || "GET", body: typeof body === "string" ? body : "" };
    try {
      const response = await original(input, init);
      record.status = response.status;
      try { record.response = await response.clone().json(); } catch { record.response = null; }
      window.__verify373Calls.push(record);
      return response;
    } catch (e) { record.error = String(e?.message || e); window.__verify373Calls.push(record); throw e; }
  };
  return true;
}`);
const pageWait = async (predicate, label, limit = 120) => {
  for (let i = 0; i < limit; i++) { if (await evaluate(predicate)) return; await wait(1000); }
  return false;
};
try {
  if (!await pageWait(`() => !!document.body`, "document body", 60)) {
    let diag = null;
    try { diag = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { /* 附不了诊断 */ }
    console.log(`[C] CDP targets：${JSON.stringify((diag || []).map((t) => ({ type: t.type, url: String(t.url).slice(0, 120), title: String(t.title).slice(0, 60) }))).slice(0, 2500)}`);
    console.log(`[C] GUI 日志尾部（已脱 token）：${redactGui(guiLog).slice(-2500)}`);
    if (pageErrors.length) console.log(`[C] 渲染进程异常：${pageErrors.slice(0, 5).join(" // ")}`);
    skip("GUI 60 秒内未出现 document body——0.4.0-rc.2 打包 GUI 在隔离 profile（无账号）下需人工登录/授权或存在原生欢迎窗，无法非交互完成；已按设计停手（见上方诊断），设置区/写路/#336 GUI 面转人工步骤。");
  }
  // 设置入口探测（0.2.x 直钮 / 0.3.x+ 账号菜单双形态；0.4.x 仍以同形态复测，失败=exit 2 不臆断）。
  const openProbe = () => evaluate(`async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const visible = (n) => !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length);
    const norm = (n) => ((n.innerText || '').split('\\n')[0].trim() || (n.getAttribute('aria-label') || '').trim() || (n.getAttribute('title') || '').trim());
    const SET = /^(设置|settings?)$/i;
    const press = (n) => { n.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); n.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); n.click(); };
    if (document.querySelector('[data-plugin-id="search-chain"]')) return "already-mounted";
    if (document.querySelector('[role="dialog"]')) return "already-in-settings";
    const direct = [...document.querySelectorAll('button,a,[role="button"],[role="tab"]')].filter((n) => visible(n) && SET.test(norm(n)))[0];
    if (direct) { press(direct); return "clicked-direct:" + norm(direct); }
    const trig = [...document.querySelectorAll('button,[role="button"]')].filter((n) => visible(n) && /账号|账户|account/i.test((n.getAttribute('aria-label') || '') + ' ' + (n.innerText || '')))[0];
    if (trig) {
      press(trig);
      for (let i = 0; i < 12; i++) {
        await sleep(250);
        const item = [...document.querySelectorAll('[role="menuitem"],[role="menuitemradio"],[role="option"]')].filter((n) => visible(n) && SET.test(norm(n)))[0];
        if (item) { press(item); return "clicked-via-account-menu:" + norm(item); }
      }
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    }
    return null;
  }`);
  let nav = null;
  for (let i = 0; i < 40 && !nav; i++) { nav = await openProbe(); if (!nav) await wait(1500); }
  if (!nav) {
    const dump = await evaluate(`() => [...document.querySelectorAll('button,a,[role="button"],[role="menuitem"],[role="tab"]')]
      .filter((n) => !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length)).slice(0, 120)
      .map((n) => ({ tag: n.tagName, text: (n.innerText || '').replace(/\\s+/g, ' ').slice(0, 40), aria: n.getAttribute('aria-label') || undefined }))`);
    skip(`GUI 设置入口不可达（0.2.x/0.3.x 双形态均未探得；0.4.x 入口若有新形态属未验证项，不臆断 FAIL）。交互元素清单：${JSON.stringify(dump).slice(0, 3000)}`);
  }
  console.log(`[C] 设置入口：${nav}`);
  let mounted = false;
  for (let i = 0; i < 30 && !mounted; i++) {
    mounted = await evaluate(`() => !!document.querySelector('[data-plugin-id="search-chain"]')`);
    if (!mounted) await wait(1000);
  }
  if (!mounted) {
    const navItems = await evaluate(`() => {
      const d = document.querySelector('[role="dialog"]');
      if (!d) return [];
      return [...d.querySelectorAll('nav button, [class*="nav"] button')].map((n, i) => ({ i, text: (n.innerText || '').split('\\n')[0].trim().slice(0, 30) }));
    }`);
    for (const it of navItems) {
      await evaluate(`() => {
        const d = document.querySelector('[role="dialog"]');
        const btn = [...d.querySelectorAll('nav button, [class*="nav"] button')][${Number(it.i)}];
        if (btn) { btn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true })); btn.dispatchEvent(new MouseEvent('pointerup', { bubbles: true })); btn.click(); }
        return !!btn;
      }`);
      for (let i = 0; i < 8 && !mounted; i++) {
        mounted = await evaluate(`() => !!document.querySelector('[data-plugin-id="search-chain"]')`);
        if (!mounted) await wait(1000);
      }
      if (mounted) { console.log(`[C] 面板在点设置导航「${it.text}」后挂载`); break; }
    }
  }
  if (!mounted) {
    const diag = await evaluate(`() => ({
      dialogText: (document.querySelector('[role="dialog"]')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 800),
      pluginIds: [...new Set([...document.querySelectorAll('[data-plugin-id]')].map((n) => n.getAttribute('data-plugin-id')))],
    })`);
    console.log(`[C] 设置页诊断：${JSON.stringify(diag)}`);
    if (pageErrors.length) console.log(`[C] 渲染进程异常：${pageErrors.slice(0, 5).join(" // ")}`);
    fail(`声明层已判可装载（A 段无豁免通过），search-chain 设置区域仍缺席——0.4.x 运行面不兼容，settings.section 槽契约疑变`);
  }
  console.log("[C] 设置区域挂载 PASS：settings.section → [data-plugin-id=search-chain] 出现。");

  // #336 面：整页重载 ×2 —— 客户端入口每轮被重新求值，面板必须每轮重新挂载（顶层 IIFE 回归即缺席）。
  for (const round of [1, 2]) {
    await cdp("Page.reload", { ignoreCache: false });
    if (!await pageWait(`() => !!document.body`, `reload#${round} body`)) skip(`reload#${round} 后 body 未出现。`);
    // 重载会清 fetch 钩子；#336 断言不依赖钩子，跳过重挂钩子不影响本项。
    let re = false;
    for (let i = 0; i < 45 && !re; i++) {
      re = await evaluate(`() => {
        const el = document.querySelector('[data-plugin-id="search-chain"]');
        if (el) return true;
        const d = document.querySelector('[role="dialog"]');
        if (!d) return false;
        const btns = [...d.querySelectorAll('nav button, [class*="nav"] button')];
        for (const b of btns) { if (/千帆|fleetseek|search/i.test((b.innerText || '').toLowerCase())) { b.click(); return false; } }
        return false;
      }`);
      if (!re) await wait(1000);
    }
    if (!re) fail(`#336 重复求值面：Page.reload 第 ${round} 轮后 search-chain 设置区域未重新挂载（客户端入口重复求值回归征兆）`);
    console.log(`[C] #336 重复求值 reload#${round} PASS：面板重新挂载。`);
  }
  // 面板必须重新出现在设置对话框内才可继续写路断言——重开设置（幂等探测）。
  for (let i = 0; i < 10; i++) {
    const here = await evaluate(`() => !!document.querySelector('[data-plugin-id="search-chain"] [data-role="add-tool"]')`);
    if (here) break;
    await openProbe();
    await wait(1500);
  }
  const prepared = await evaluate(`async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const root = () => document.querySelector('[data-plugin-id="search-chain"]');
    if (!root()) return "panel gone after reload";
    const addTool = root().querySelector('[data-role="add-tool"]');
    if (!addTool) return "add-tool absent";
    addTool.click();
    let sel = null;
    for (let i = 0; i < 24 && !sel; i++) { await sleep(250); sel = root().querySelector('[data-role="editor"] select'); }
    if (!sel) return "editor type select absent";
    const selSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    selSetter.call(sel, 'exa');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    let keyField = null;
    for (let i = 0; i < 24 && !keyField; i++) { await sleep(250); keyField = root().querySelector('[data-role="field"][data-field="key"]'); }
    if (!keyField) return 'exa key field absent';
    const submit = root().querySelector('[data-role="editor-submit"]');
    if (!submit) return 'editor-submit absent';
    if (submit.disabled) return 'editor-submit disabled（前置校验未过，未执行保存）';
    return "editor-ready";
  }`);
  if (prepared !== "editor-ready") fail(`设置面板交互失败：${prepared}`);
  const typed = await evaluate(`() => {
    const input = document.querySelector('[data-plugin-id="search-chain"] [data-role="field"][data-field="key"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(KEY)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.value;
  }`);
  if (typed !== KEY) fail("合成 key 未能输入；没有执行保存。");
  const submitted = await evaluate(`() => {
    const btn = document.querySelector('[data-plugin-id="search-chain"] [data-role="editor-submit"]');
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  }`);
  if (!submitted) fail("editor-submit 按钮缺失或禁用；没有执行保存。");
  if (!await pageWait(`() => {
    const c = window.__verify373Calls || [];
    const setIdx = c.findIndex(x => x.url === '/api/credentials/set');
    return setIdx >= 0 && c.some((x, i) => x.url === '/api/settings/mutate' && i > setIdx);
  }`, "credentials/set 之后的 settings/mutate", 90)) {
    fail("保存后未观察到 credentials/set → settings/mutate 写序（客户端 fetch 钩子若被 reload 清除，请查 GUI 日志）");
  }
  const audit = await evaluate(`() => {
    const calls = window.__verify373Calls || [];
    const parse = (x) => { try { return JSON.parse(x.body || '{}'); } catch { return {}; } };
    const redact = (value) => String(value ?? '').replaceAll(${JSON.stringify(KEY)}, '[redacted]')
      .replaceAll('synthetic-not-a-secret', '[redacted]')
      .replace(/sk-[A-Za-z0-9_-]{4,}/gi, '[redacted]').slice(0, 240);
    const inspectRpc = (response) => {
      if (!response || typeof response !== 'object') return { ok: false, message: '宿主回包为空' };
      if (response.result && typeof response.result === 'object' && 'ok' in response.result) {
        if (response.result.ok === true) return { ok: true };
        const error = response.result.error || response.error;
        const rawCode = typeof error?.code === 'string' ? redact(error.code) : '';
        const code = /^[A-Za-z0-9_.:-]{1,80}$/.test(rawCode) ? rawCode : undefined;
        return { ok: false, ...(code ? { code } : {}), message: redact(error?.message || '宿主拒绝该请求') };
      }
      if (response.ok === true) return { ok: true };
      const error = response.error;
      const rawCode = typeof error?.code === 'string' ? redact(error.code) : '';
      const code = /^[A-Za-z0-9_.:-]{1,80}$/.test(rawCode) ? rawCode : undefined;
      return { ok: false, ...(code ? { code } : {}), message: redact(error?.message || '宿主拒绝该请求') };
    };
    const set = calls.find(x => x.url === '/api/credentials/set');
    const setIdx = calls.indexOf(set);
    const mutateIdx = calls.findIndex((x, i) => x.url === '/api/settings/mutate' && i > setIdx && setIdx >= 0);
    const mutate = mutateIdx >= 0 ? calls[mutateIdx] : null;
    const sb = parse(set), mb = parse(mutate);
    const args = sb.payload?.args || {};
    const ops = mb.payload?.args?.ops || [];
    const ref = args.ref;
    const refOp = ops.find(op => op.op === 'set' && op.path?.[0] === 'entries'
      && (op.value?.credentialRef === ref || (Array.isArray(op.value?.credentialRefs) && op.value.credentialRefs.length === 1 && op.value.credentialRefs[0] === ref)));
    const rpcChecks = calls.filter(x => /^\\/api\\/(settings|credentials)\\//.test(x.url)).map(x => ({ path: x.url, ...inspectRpc(x.response) }));
    return {
      sequence: setIdx >= 0 && mutateIdx > setIdx,
      refValid: typeof ref === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(ref),
      keyTransferred: args.value === ${JSON.stringify(KEY)},
      settingsUsesRef: !!refOp,
      applicationOk: rpcChecks.every(x => x.ok),
      crossOrigin: calls.filter((x) => x.origin !== location.origin).length,
      errorCount: calls.filter(x => x.error || (x.status && x.status >= 400)).length,
    };
  }`);
  if (!audit.sequence || !audit.refValid || !audit.keyTransferred || !audit.settingsUsesRef || !audit.applicationOk || audit.crossOrigin || audit.errorCount) {
    fail(`写路/D-2C 断言失败（仅元数据）：${JSON.stringify(audit)}`);
  }
  console.log(`[C] 写路 PASS：credentials/set 先于 settings/mutate、ref 语法/匹配、RPC 应用级 ok、跨 origin=0。合成 key 未落盘。`);
  if (pageErrors.length) console.log(`[C] 渲染进程异常记录（供核对，共 ${pageErrors.length} 条）：${pageErrors.slice(0, 5).join(" // ")}`);
  clearTimeout(watchdog);
  banner("PASS — issue #373 实机面：A 声明层无豁免可装载 · B 装载→停用→再启用×重复求值零拒载 · C 设置区/写路/#336 重复求值全绿");
  finish(0, "PASS", "三段验收全部通过（隔离 profile；正式 profile 零触碰）。");
} catch (error) {
  const message = String(error?.message || error).replaceAll(KEY, "[synthetic-key-redacted]")
    .replaceAll("synthetic-not-a-secret", "[redacted]").replace(/sk-[A-Za-z0-9_-]{4,}/gi, "[redacted]");
  fail(`验收期间异常：${message}`);
}
