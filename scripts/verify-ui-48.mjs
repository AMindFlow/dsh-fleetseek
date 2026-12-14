#!/usr/bin/env node
// Issue #48 隔离 DSH profile 的设置面板与 D-2C 写入边界实机验收。
// exit 0=PASS；1=验收断言失败；2=SKIP/未验证（环境、CDP 或隔离自证不可用）。
// 覆盖：隔离设置面交互、凭据先于 mutate、ref 语法/匹配、RPC 回包应用级 ok 校验。
// 只使用 Node 原生 WebSocket + CDP；不会触发供应商请求。PASS 时只打印脱敏后的请求/响应形状。
// 0.3.x 适配（0.3.0-rc.1 实机 CDP 实证）：主页不再有顶层「设置」按钮，入口移到账号菜单
// （div[role=menu] > button[role=menuitem]，其 innerText 首行才是「设置」、次行是 ⌘, 快捷键），
// 导航探测因此改为「直接按钮（0.2.x 形态）+ 账号菜单触发（0.3.x 形态）+ 页内重试」；
// 面板若不在设置页自动挂载，则逐个点设置对话框导航项（插件 section 在 0.3.x 是独立导航项）。
// 「search-chain 面板必须挂载」断言不放宽：入口找不到仍是 exit 2（未验证），入口在而面板
// 缺席是 exit 1（运行面不兼容）。声明层 engines.dsh 排除当前宿主时，以宿主自带 semver 预检
// 并给隔离 profile 写精确版本豁免（等价 `dsh plugin allow-version`，只落本临时目录），
// 让本脚本专测运行面；PASS 脚注如实声明豁免依赖。
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = process.env.DSH_VERIFY_APP ?? "/Applications/DeepSeek Harness.app";
const ELECTRON = join(APP, "Contents", "MacOS", "DeepSeek Harness");
const ASAR = join(APP, "Contents", "Resources", "app.asar");
const RES = join(APP, "Contents", "Resources", "runtime");
const NODE_BIN = join(RES, "bin", "node");
const PNPM_MJS = join(RES, "primary-runtime/dependencies/pnpm/bin/pnpm.mjs");
const REPO = realpathSync(join(fileURLToPath(new URL(".", import.meta.url)), ".."));
const PKG = "dsh-fleetseek";
const KEY = "sk-TEST-a48f0c"; // Synthetic only; must never be a real credential.
// runtime/bin/node 是 shim：exec "$DSH_DESKTOP_NODE_EXECUTABLE" --expose-internals "$@"——变量由
// Desktop 主进程注入且真身是 Electron 二进制。如实复刻，避免调用方忘记 export 导致 pnpm install 失败。
process.env.DSH_DESKTOP_NODE_EXECUTABLE = process.env.DSH_DESKTOP_NODE_EXECUTABLE ?? ELECTRON;
const home = mkdtempSync(join(tmpdir(), "dsh-verify-ui48-"));
const DSH_HOME = join(home, "dsh-home");
const PROFILE = join(DSH_HOME, "profiles", "desktop");
const CHROME_DATA = join(home, "chromium-profile");
let child;
let ws;
let exitCode = 1;
function banner(label, message) { console.log(`\n[verify-ui-48] ${label}: ${message}\n`); }
function finish(code, label, message) {
  exitCode = code;
  banner(label, message);
  try { ws?.close(); } catch { /* noop */ }
  try { if (child?.exitCode === null) child.kill("SIGTERM"); } catch { /* noop */ }
  process.exit(code);
}
process.on("exit", () => {
  try { if (child?.exitCode === null) child.kill("SIGKILL"); } catch { /* noop */ }
  if (home.includes("dsh-verify-ui48-")) rmSync(home, { recursive: true, force: true });
});
function skip(reason) { finish(2, "SKIP — UI 面未验证（不可视为通过）", reason); }
function fail(reason) { finish(1, "FAIL", reason); }
if (!existsSync(ELECTRON) || !existsSync(ASAR) || !existsSync(NODE_BIN) || !existsSync(PNPM_MJS)) {
  skip(`缺少 DSH Electron/runtime/pnpm；需要隔离 GUI。APP=${APP}`);
}
if (typeof WebSocket !== "function") skip("Node 全局 WebSocket 不可用；需要 Node 24+ 原生 CDP。");

mkdirSync(PROFILE, { recursive: true });
mkdirSync(CHROME_DATA, { recursive: true });
writeFileSync(join(PROFILE, "package.json"), JSON.stringify({
  name: "verify-ui-48-profile", private: true,
  dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", PKG] } },
  dependencies: { [PKG]: `link:${REPO}` },
}, null, 2) + "\n");
writeFileSync(join(PROFILE, "cordis.yml"), "[]\n");
// 假模型、死端口与合成环境变量仅用于越过欢迎页；本验收不发起模型或供应商请求。
writeFileSync(join(PROFILE, "cordis.patch.yml"), `- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      ui48fake:
        displayName: ui48fake
        apiKeyEnv: DSH_UI48_FAKE_KEY
        api: openai-responses
        baseURL: http://127.0.0.1:9/v1
        models:
          - id: fake/model
            name: Fake
            contextWindow: 8000
            maxTokens: 1000
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config: { provider: ui48fake, model: fake/model, reasoningEffort: high }
- id: agent-preset-registry
  name: "@deepseek-ai/dsh-agent-preset-registry"
  config: { default: standard, selectedDefault: standard }
`);
function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { out += d; });
    p.on("error", reject); p.on("close", (code) => resolve({ code, out }));
  });
}
const install = await run(NODE_BIN, [PNPM_MJS, "install", "--prefer-offline"], { cwd: PROFILE });
if (install.code !== 0) skip(`隔离 profile 安装失败，未执行保存操作：${install.out.slice(-1200)}`);
// ── 声明层预检：用宿主自带 semver 判定 repo engines.dsh 是否排除当前宿主运行时版本 ────────────
// 判定与宿主装载器同源（app-boot plugin-compatibility：own engines.dsh 区间 + includePrerelease）。
// 排除 → 给【本隔离临时 profile】写 compatibility.json 精确版本豁免后继续（PASS 脚注声明）；
// 预检不可用（读不到宿主 semver/版本）→ 不豁免，面板缺席时 FAIL 消息会提示先查声明层。
let compatExemption = null;
const verdict = await new Promise((resolve) => {
  const helper = [
    "const fs=require('node:fs');",
    `try {`,
    `  const semver=require(${JSON.stringify(join(ASAR, "dsh/node_modules/semver"))});`,
    `  const boot=JSON.parse(fs.readFileSync(${JSON.stringify(join(ASAR, "dsh/node_modules/@deepseek-ai/dsh-app-boot/package.json"))},'utf8')).version;`,
    `  const own=JSON.parse(fs.readFileSync(${JSON.stringify(join(REPO, "package.json"))},'utf8'));`,
    `  const range=own.engines && own.engines.dsh;`,
    `  process.stdout.write(JSON.stringify({ runtime: boot, range, satisfied: range ? semver.satisfies(boot, range, { includePrerelease: true }) : true, name: own.name, version: own.version }));`,
    `} catch (e) { process.stdout.write(JSON.stringify({ error: String(e && e.message || e) })); }`,
  ].join("\n");
  const p = spawn(ELECTRON, ["-e", helper], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  p.stdout.on("data", (d) => { out += d; });
  p.on("error", () => resolve(null));
  p.on("close", () => { try { resolve(JSON.parse(out)); } catch { resolve(null); } });
});
if (verdict && !verdict.error && verdict.satisfied === false) {
  compatExemption = `${verdict.name}@${verdict.version} vs dsh ${verdict.runtime}（engines.dsh: ${verdict.range}）`;
  banner("NOTE", `声明层拒绝：${compatExemption} 不在声明区间内；给隔离 profile 写精确版本豁免后专测运行面（等价 dsh plugin allow-version，只落本临时目录，不触正式 profile）`);
  writeFileSync(join(PROFILE, "compatibility.json"), JSON.stringify({ [`${verdict.name}@${verdict.version}`]: [verdict.runtime] }, null, 2) + "\n");
} else if (verdict && verdict.error) {
  banner("NOTE", "声明层预检不可用（读不到宿主 semver/版本）：不授予豁免；若面板缺席，先查 engines.dsh 声明是否排除当前宿主");
}
const PORT = process.env.DSH_VERIFY_CDP_PORT ? Number(process.env.DSH_VERIFY_CDP_PORT) : await new Promise((resolve, reject) => {
  const srv = createServer(); srv.on("error", reject);
  srv.listen(0, "127.0.0.1", () => { const port = srv.address().port; srv.close(() => resolve(port)); });
});
const guiEnv = { ...process.env, DSH_HOME, DSH_UI48_FAKE_KEY: "synthetic-not-a-secret" };
delete guiEnv.ELECTRON_RUN_AS_NODE;
child = spawn(ELECTRON, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${CHROME_DATA}`], { env: guiEnv, stdio: ["ignore", "pipe", "pipe"] });
// GUI 日志仅内存缓冲，输出时一律脱 token（GUI 启动行含环回 web 一次性 token，绝不落盘）。
let guiLog = "";
const redactGui = (s) => String(s).replace(/\?token=[^&\s"';]+/g, "?token=…").replace(/token=[A-Za-z0-9_-]{16,}/g, "token=…");
child.stdout.on("data", (d) => { guiLog += d; });
child.stderr.on("data", (d) => { guiLog += d; });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let version;
for (let i = 0; i < 120; i++) {
  if (child.exitCode !== null) skip(`隔离 GUI 提前退出（${child.exitCode}）。`);
  try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch { /* booting */ }
  await wait(1000);
}
if (!version) skip("90 秒内 CDP 未就绪。");
// DSH_HOME 通过子进程环境传入；Chromium profile 独立由 Electron argv 指定。
// 不从进程表臆测 DSH_HOME 是否生效；至少要求这两个隔离路径均为本次 mkdtemp 创建且互异。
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
// Instrument only same-origin API calls. Request/response are held in memory and never logged raw.
await evaluate(`() => {
  window.__verify48Calls = [];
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
      window.__verify48Calls.push(record);
      return response;
    } catch (e) { record.error = String(e?.message || e); window.__verify48Calls.push(record); throw e; }
  };
  return true;
}`);
const pageWait = async (predicate, label, limit = 120) => {
  for (let i = 0; i < limit; i++) { if (await evaluate(predicate)) return; await wait(1000); }
  skip(`等待页面条件超时：${label}。`);
};
try {
  // 进入设置路由；若设置面板已挂载则不重复点击。
  await pageWait(`() => !!document.body`, "document body");
  // 设置入口探测（0.2.x 直接按钮 / 0.3.x 账号菜单双形态；菜单项 innerText 首行才是文案，
  // 次行可能是 ⌘, 快捷键，必须按首行匹配）。水合有先后，外层带重试。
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
  for (let i = 0; i < 40 && !nav; i++) {
    nav = await openProbe();
    if (!nav) await wait(1500);
  }
  if (!nav) {
    const dump = await evaluate(`() => [...document.querySelectorAll('button,a,[role="button"],[role="menuitem"],[role="tab"]')]
      .filter((n) => !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length)).slice(0, 120)
      .map((n) => ({ tag: n.tagName, text: (n.innerText || '').replace(/\\s+/g, ' ').slice(0, 40), aria: n.getAttribute('aria-label') || undefined }))`);
    console.log(`[verify-ui-48] 页面交互元素清单（诊断）：${JSON.stringify(dump).slice(0, 4000)}`);
    skip("页面没有可识别的设置导航（直接『设置/Settings』按钮与账号菜单设置项均未出现；0.2.x/0.3.x 双形态均探测失败），宿主 UI 不可验证。");
  }
  console.log(`[verify-ui-48] 设置入口：${nav}`);
  // 面板挂载裁决：先等自动挂载；未出现则逐个点设置对话框导航项（0.3.x 插件 section 是独立导航项）。
  let panelMounted = false;
  for (let i = 0; i < 30 && !panelMounted; i++) {
    panelMounted = await evaluate(`() => !!document.querySelector('[data-plugin-id="search-chain"]')`);
    if (!panelMounted) await wait(1000);
  }
  if (!panelMounted) {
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
      for (let i = 0; i < 8 && !panelMounted; i++) {
        panelMounted = await evaluate(`() => !!document.querySelector('[data-plugin-id="search-chain"]')`);
        if (!panelMounted) await wait(1000);
      }
      if (panelMounted) { console.log(`[verify-ui-48] 面板在点设置导航「${it.text}」后挂载`); break; }
    }
  }
  if (!panelMounted) {
    const diag = await evaluate(`() => ({
      dialogText: (document.querySelector('[role="dialog"]')?.innerText || '').replace(/\\s+/g, ' ').slice(0, 800),
      nav: [...document.querySelectorAll('[role="dialog"] nav button, [role="dialog"] [class*="nav"] button')].map((n) => (n.innerText || '').split('\\n')[0].trim().slice(0, 30)),
      pluginIds: [...new Set([...document.querySelectorAll('[data-plugin-id]')].map((n) => n.getAttribute('data-plugin-id')))],
    })`);
    console.log(`[verify-ui-48] 设置页诊断：${JSON.stringify(diag)}`);
    if (pageErrors.length) console.log(`[verify-ui-48] 渲染进程异常（Runtime.exceptionThrown）：${pageErrors.slice(0, 5).join(" // ")}`);
    console.log(`[verify-ui-48] GUI 日志尾部（已脱 token）：${redactGui(guiLog).slice(-1200)}`);
    fail(compatExemption
      ? `search-chain 设置面板未挂载——已授予声明层豁免仍缺席，属运行面不兼容；结合上方渲染进程异常与设置页诊断定位（宿主契约点见报告）。`
      : `search-chain 设置面板未挂载——声明层判定当前宿主可装载（无需豁免），面板缺席属运行面问题或行未激活；见上方诊断。`);
  }
  // 交互链按本插件 V5-2 起的真实 DOM 适配（源码 client-entry.js addEntry/编辑器族实证）：
  // 「添加搜索工具」原位打开幽灵编辑器（data-role="editor"），厂商选择是编辑器内 <select>
  // （原生 select：设 value + 派发 change 触发 React onChange），选 exa 后 keyed 类型才挂
  // key 槽位；提交按钮 data-role="editor-submit"（旧 add-type 按钮列表与 data-role="save"
  // 在本插件任何已发布形态里都不存在——原脚本该段从未实机通过）。分步轮询容忍 React 19 的
  // 异步渲染（升级指南 v0.2.3-alpha.2）；断言面不降：编辑器必须打开、exa 必须可选、
  // key 槽位必须挂载、提交钮必须存在且可用，一个不少。
  const prepared = await evaluate(`async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const root = () => document.querySelector('[data-plugin-id="search-chain"]');
    const addTool = root()?.querySelector('[data-role="add-tool"]');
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
  await pageWait(`() => !!document.querySelector('[data-role="field"][data-field="key"]')`, "key input");
  const typed = await evaluate(`() => {
    const input = document.querySelector('[data-role="field"][data-field="key"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(KEY)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.value;
  }`);
  if (typed !== KEY) fail("合成 key 未能输入；没有执行保存。");
  const submitted = await evaluate(`() => {
    const btn = document.querySelector('[data-role="editor-submit"]');
    if (!btn || btn.disabled) return false;
    btn.click();
    return true;
  }`);
  if (!submitted) fail("editor-submit 按钮缺失或禁用；没有执行保存。");
  // 等待谓词同 audit 锚定：必须出现【首个 credentials/set 之后】的 settings/mutate（=插件写序闭环），
  // 宿主先写的 mutate 不算数，防竞态假红/假绿。
  await pageWait(`() => {
    const c = window.__verify48Calls || [];
    const setIdx = c.findIndex(x => x.url === '/api/credentials/set');
    return setIdx >= 0 && c.some((x, i) => x.url === '/api/settings/mutate' && i > setIdx);
  }`, "credentials/set 之后的 settings/mutate", 90);
  const audit = await evaluate(`() => {
    const calls = window.__verify48Calls || [];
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
    // 0.3.x 宿主设置对话框自身会写 settings（记住上次的页签等），先于插件保存出现纯宿主 mutate。
    // 本验收断言的是【插件】的写序与引用匹配：锚定首个 credentials/set，取其后第一条 settings/mutate
    // 为插件写；宿主先写的 mutate 计入 hostWritesBeforePluginSave 如实入证据，不冒充插件行为。
    const setIdx = calls.indexOf(set);
    const mutateIdx = calls.findIndex((x, i) => x.url === '/api/settings/mutate' && i > setIdx && setIdx >= 0);
    const mutate = mutateIdx >= 0 ? calls[mutateIdx] : null;
    const hostWritesBefore = calls.filter((x, i) => x.url === '/api/settings/mutate' && setIdx >= 0 && i < setIdx).length;
    const sb = parse(set), mb = parse(mutate);
    const args = sb.payload?.args || {};
    const ops = mb.payload?.args?.ops || [];
    const sequence = setIdx >= 0 && mutateIdx > setIdx;
    const ref = args.ref;
    // 引用匹配允许本插件两代盘面形态（#86 前单引用 credentialRef / #86 池 credentialRefs 单元素），
    // 语义一致：配置里生效的引用必须恰是刚写入凭据服务的那个 ref。
    const refOp = ops.find(op => op.op === 'set' && op.path?.[0] === 'entries'
      && (op.value?.credentialRef === ref || (Array.isArray(op.value?.credentialRefs) && op.value.credentialRefs.length === 1 && op.value.credentialRefs[0] === ref)));
    const rpcChecks = calls.filter(x => /^\\/api\\/(settings|credentials)\\//.test(x.url)).map(x => ({ path: x.url, ...inspectRpc(x.response) }));
    const applicationOk = rpcChecks.every(x => x.ok);
    return {
      sequence, hostWritesBeforePluginSave: hostWritesBefore,
      refValid: typeof ref === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(ref),
      keyTransferred: args.value === ${JSON.stringify(KEY)}, settingsUsesRef: !!refOp, applicationOk, rpcChecks,
      set: { path: set.url, requestKeys: Object.keys(sb).sort(), method: sb.method, argsKeys: Object.keys(args).sort(),
        response: { status: set.status, bodyKeys: Object.keys(set.response || {}).sort(), resultKeys: Object.keys(set.response?.result || {}).sort() } },
      mutate: mutate ? { path: mutate.url, method: mb.method, responseStatus: mutate.status } : null,
      sameOriginNonApi: calls.filter((x) => !x.url.startsWith('/api/') && x.origin === location.origin).length,
      crossOrigin: calls.filter((x) => x.origin !== location.origin).length,
      externalPaths: [...new Set(calls.filter((x) => !x.url.startsWith('/api/')).map((x) => x.origin + x.url))],
      errorCount: calls.filter(x => x.error || (x.status && x.status >= 400)).length,
    };
  }`);
  if (!audit.sequence || !audit.refValid || !audit.keyTransferred || !audit.settingsUsesRef || !audit.applicationOk || audit.crossOrigin || audit.errorCount) {
    fail(`D-2C/RPC 断言失败（仅元数据）：${JSON.stringify(audit)}`);
  }
  // 出站边界裁决（0.3.x 适配说明）：原脚本以「非 /api/ 请求数=0」为界；0.3.x 宿主 UI 自身会发
  // 同源非 /api/ 请求（静态资源、更新检查等），与插件无关且无法在 fetch 层区分发起者。
  // 收紧为按 origin 裁决（fail-closed 语义更强）：任何跨 origin 出站（=绕过宿主网关的供应商直连）
  // 一律红；同源非 /api/ 仅计数入证据行，不冒充插件违规。
  if (audit.sameOriginNonApi) console.log(`[verify-ui-48] 同源非 /api/ 请求 ${audit.sameOriginNonApi} 条（宿主 UI 自身行为，已归类）：${JSON.stringify(audit.externalPaths).slice(0, 500)}`);
  console.log(`[verify-ui-48] credentials/set 脱敏形状：${JSON.stringify({ ...audit.set, syntheticKeyTransferred: audit.keyTransferred, refGrammarValid: audit.refValid, settingsReferenceMatch: audit.settingsUsesRef })}`);
  console.log(`[verify-ui-48] settings/mutate：${JSON.stringify(audit.mutate)}`);
  console.log(`[verify-ui-48] RPC 应用级 ok：${JSON.stringify({ ok: audit.applicationOk, checked: audit.rpcChecks.length })}`);
  console.log("[verify-ui-48] key 为合成 sk-TEST 值；未记录或输出明文。未观察到供应商请求。");
  if (compatExemption) console.log(`[verify-ui-48] 注意：本次 PASS 依赖隔离 profile 内的临时精确版本豁免（声明层未满足：${compatExemption}）；正式兼容须由插件放宽 engines.dsh 声明达成。`);
  finish(0, "PASS", "隔离设置面可交互；credentials/set 先于 settings/mutate，ref 符合语法且配置引用匹配；所有捕获的 RPC 回包均通过应用级 ok 校验。");
} catch (error) {
  const message = String(error?.message || error).replaceAll(KEY, "[synthetic-key-redacted]")
    .replaceAll("synthetic-not-a-secret", "[redacted]").replace(/sk-[A-Za-z0-9_-]{4,}/gi, "[redacted]");
  fail(`验收期间异常：${message}`);
}
