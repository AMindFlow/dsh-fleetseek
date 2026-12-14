#!/usr/bin/env node
// Issue #43 实机验收面（不在 npm test 内：node --test 只收 test/ 目录；本脚本走独立隔离 Host）。
//
// 复现面（对齐 #43 报告）：隔离 DSH_HOME + profiles/desktop 只装 bundle（@deepseek-ai/dsh-base +
// @deepseek-ai/dsh-web-app）与本 checkout 的 link 插件、空 patch 层，然后按 Desktop 主进程的
// 同款命令行拉起 app 内置 dsh-desktop-host（同版本 Electron/asar，零改动），完成 0.3.x 的
// desktop-auth IPC 握手后走环回 cookie 认证 POST /api/settings/describe：
//   缺陷态（手写 Config 无 meta）：volatileForm 在 schema.meta.volatile 取属性抛 TypeError →
//     settings.describe 返回 gateway/internal → 本脚本红；
//   修复态：result.ok 且命名空间含 search-chain → 本脚本绿。
// 本仓库无 Desktop 二进制时【绝不静默绿】：打印醒目 SKIP 块并 exit 2（CI/巡检必须把 exit 2 当
// 「未验证」而不是「通过」）。
//
// 用法：node scripts/verify-desktop-43.mjs
// 覆盖：DSH_VERIFY_APP=/path/to/DeepSeek Harness.app （默认 /Applications/DeepSeek Harness.app）
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync, realpathSync } from "node:fs";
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
const NODE_BIN_DIR = join(RES, "bin");

const REPO_ROOT = realpathSync(join(fileURLToPath(new URL(".", import.meta.url)), ".."));
// runtime/bin/node 是 shim：`exec "$DSH_DESKTOP_NODE_EXECUTABLE" --expose-internals "$@"`——
// 变量由 Desktop 主进程注入且真身就是 Electron 二进制（ELECTRON_RUN_AS_NODE 模式）。如实复刻。
process.env.DSH_DESKTOP_NODE_EXECUTABLE = process.env.DSH_DESKTOP_NODE_EXECUTABLE ?? ELECTRON;
const WATCHDOG_MS = 420_000; // 全程硬上限
const READY_MS = 180_000; // ready IPC 等待上限（首次 install 后装载含 link 插件）

function fail(msg, code = 1) {
  console.log(`\n[verify-desktop-43] FAIL: ${msg}\n`);
  process.exit(code);
}
function banner(text) {
  console.log(`\n${"=".repeat(72)}\n${text}\n${"=".repeat(72)}\n`);
}

// asar 内路径对普通 fs 不可见（app.asar 是归档文件；只有 Electron 的补丁 fs 能打开其虚拟路径）。
// 入口存在性由 Electron 子进程实证（缺失 → 子进程 ENOENT 提前退出 → 本脚本红），此处只查归档本体。
if (!existsSync(ELECTRON) || !existsSync(ASAR) || !existsSync(NODE_BIN)) {
  banner(
    "SKIP — issue #43 Desktop 实机面未执行（未验证，≠ 通过）\n" +
      `  Electron 主程序: ${existsSync(ELECTRON) ? "OK" : "缺失"} ${ELECTRON}\n` +
      `  app.asar（desktop-host 入口所在归档）: ${existsSync(ASAR) ? "OK" : "缺失"} ${ASAR}\n` +
      `  runtime node: ${existsSync(NODE_BIN) ? "OK" : "缺失"} ${NODE_BIN}\n` +
      "  二进制不在本机 → fail-closed exit 2；巡检/CI 必须把 exit 2 记为 UNVERIFIED，禁止视为通过。",
  );
  process.exit(2);
}

// ── 隔离 DSH_HOME / profiles/desktop（模拟 Desktop 主进程的 profile 布局，空 patch 层） ──────────
const home = mkdtempSync(join(tmpdir(), "dsh-verify-43-"));
const DSH_HOME = join(home, "dsh-home");
const PROFILE = join(DSH_HOME, "profiles", "desktop");
mkdirSync(PROFILE, { recursive: true });
writeFileSync(join(PROFILE, "package.json"), JSON.stringify({
  name: "verify-desktop-43-profile",
  private: true,
  dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-fleetseek"] } },
  dependencies: { "dsh-fleetseek": `link:${REPO_ROOT}` },
}, null, 2) + "\n");
// 注：bundle 必须进 bundles 数组才会装载（link 依赖本身不激活）；装载后包自带 dsh.bundle.patch
// （src/cordis.patch.yml）插入 search-chain 行——正是 #43 现场：该行的 runtime.Config 进 describe。
writeFileSync(join(PROFILE, "cordis.yml"), "[]\n");
writeFileSync(join(PROFILE, "cordis.patch.yml"), "[]\n");

let child = null;
function cleanup() {
  if (child && child.exitCode === null && !child.killed) {
    try { child.kill("SIGKILL"); } catch { /* 已退出 */ }
  }
  if (home.includes("dsh-verify-43-")) rmSync(home, { recursive: true, force: true });
}
process.on("exit", cleanup);
const watchdog = setTimeout(() => { cleanup(); fail(`看门狗超时（${WATCHDOG_MS} ms）：Desktop host 未在预算内就绪`); }, WATCHDOG_MS);
watchdog.unref?.();

function run(cmd, args, opts) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("error", reject);
    p.on("close", (code) => resolve({ code, out }));
  });
}

// ── 1) profile 安装（link → 本 checkout；bundles 由 installAnchor 解析在 app.asar 内） ──────────
console.log(`[verify-desktop-43] pnpm install @ ${PROFILE}`);
const inst = await run(NODE_BIN, [PNPM_MJS, "install", "--prefer-offline"], { cwd: PROFILE });
if (inst.code !== 0) {
  console.log(inst.out.slice(-4000));
  fail(`profile pnpm install 失败（exit ${inst.code}）——隔离面未建立，无法宣称修复；见上方输出`);
}

// ── 1b) 依赖副本面证据：固定版本 pin 的 @deepseek-ai/* 副本必须可解析且版本一致（Lead 清单：
//     dsh-web-search-deepseek 等固定副本）。解析位置=隔离 profile 树或 repo 树（link 插件自带树），
//     两处皆缺=装架不完整直接红；exact pin 解析到别的版本也直接红（固定副本被改动）。
{
  const ownDeps = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).dependencies || {};
  const pinned = Object.entries(ownDeps).filter(([name, spec]) => name.startsWith("@deepseek-ai/") && /^[\w.+:-]+$/.test(spec));
  const rows = [];
  for (const [name, spec] of pinned) {
    let found = null;
    for (const [base, tag] of [[PROFILE, "profile"], [REPO_ROOT, "repo"]]) {
      const pj = join(base, "node_modules", ...name.split("/"), "package.json");
      if (existsSync(pj)) {
        try { found = { version: JSON.parse(readFileSync(pj, "utf8")).version, from: tag }; break; } catch { /* 继续找另一棵树 */ }
      }
    }
    if (!found) fail(`固定版本依赖 ${name}@${spec} 在 profile 与 repo 树均不可解析——依赖副本面未建立`);
    if (found.version !== spec) fail(`固定版本依赖 ${name} 解析为 ${found.version}（from ${found.from}），与 pin ${spec} 不一致——固定副本面异常`);
    rows.push(`${name}@${found.version}(${found.from})`);
  }
  console.log(`[verify-desktop-43] 固定版本依赖副本解析：${rows.join(", ")}`);
}

// ── 2) 拉起 Desktop 同款 host 子进程（argv 与本机运行中主进程 ps 原文逐位一致，0.3.0-rc.1 实证） ──
// 0.3.x 私有 IPC 协议（实证自 app.asar 内 dsh-desktop-host/lib/index.js 的 main()）：
//   子进程启动即发 {type:"starting",runId}，随后【阻塞等待】父进程回送 {type:"desktop-auth",secret}
//   ——消息恰好两个键，secret 必须匹配 ^[A-Za-z0-9_-]{43}$（32 字节 base64url）。
//   旧复现面从不发这条握手消息 → 子进程永远不发 ready → 180 s 超时（本次适配的真因）。
//   profile 装载完成后发 {type:"ready",url,injections}；url 为裸环回地址、不再带 token query；
//   HTTP 侧认证即 cookie `dsh-desktop-session=<secret>`（宿主自身就以同一 secret 铸该 peer）。
//   启动异常 → {type:"fatal",message,diagnostic} 随后 exit 1；关停 = 父进程发 {type:"shutdown"}。
let log = "";
const HOST_ARGV = ["--expose-internals", ENTRY, MODULE_DIR, PROFILE, PRIMARY_RUNTIME, PNPM_MJS, NODE_BIN_DIR];

function startHost() {
  const secret = randomBytes(32).toString("base64url"); // 恰 43 字符，满足宿主 desktop-auth 校验
  child = spawn(ELECTRON, HOST_ARGV, {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", DSH_HOME },
    stdio: ["ipc", "pipe", "pipe"],
  });
  const c = child;
  let fatal = null;
  c.stdout.on("data", (d) => { log += d; });
  c.stderr.on("data", (d) => { log += d; });
  c.on("exit", (code, sig) => { log += `\n[host exited code=${code} sig=${sig}]\n`; });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`等待 {type:'ready'} IPC 超时（${READY_MS} ms）`)), READY_MS);
    c.on("message", (m) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "starting") {
        try { c.send({ type: "desktop-auth", secret }); } catch (e) { clearTimeout(t); reject(e); }
        return;
      }
      if (m.type === "fatal") { fatal = String(m.message).slice(0, 500); return; }
      if (m.type === "ready" && typeof m.url === "string") {
        clearTimeout(t);
        resolve({ url: new URL(m.url), cookie: `dsh-desktop-session=${secret}` });
      }
    });
    c.on("exit", (code) => { clearTimeout(t); reject(new Error(`host 提前退出 code=${code}${fatal ? `；fatal: ${fatal}` : ""}`)); });
    c.on("error", reject);
  }).catch((e) => { console.log(log.slice(-12000)); fail(`Desktop host 未就绪：${e.message}`); });
}

function stopHost() {
  const c = child;
  if (!c || c.exitCode !== null) return Promise.resolve();
  try { c.send({ type: "shutdown" }); } catch { /* 尽力而为 */ }
  return new Promise((r) => { c.once("exit", r); setTimeout(r, 3000); });
}

// ── 3) settings.describe：#43 崩溃面直测（声明层被 engines.dsh 拒载时，以隔离 profile 内的
//     精确版本豁免复测运行面——豁免只写进本临时 profile，等价 `dsh plugin allow-version`） ──────
// 环回网关线格式（本机实机实测原文，两级报错 schema 自证）：
//   请求 POST /api/settings/describe，body = {type:"client-request", rpcId:string, method:string,
//                                              payload:{args:{…}}}   ← Remote payload 恰含一个 plain-object args
//   响应 = {type:"server-response", rpcId, result:{ok, value|error{code,message,details}}}
//   ——#43 缺陷态即 result.error.code = "gateway/internal"（且 message 非本脚本负载畸形所致）。
let usedExemption = false;
let declarationRejection = null;
let finalNamespaces = null;
let finalPassLog = "";
for (let pass = 1; pass <= 2; pass++) {
  const passLogStart = log.length; // 本轮宿主日志起点（豁免路径下第 1 轮的拒载行会留在累积 log 里）
  console.log(`[verify-desktop-43] 启动 dsh-desktop-host（第 ${pass} 次，ELECTRON_RUN_AS_NODE + 同版本 asar + desktop-auth 握手）…`);
  const { url, cookie } = await startHost();
  const origin = `${url.protocol}//${url.host}`;
  const res = await fetch(`${origin}/api/settings/describe`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify({ type: "client-request", rpcId: "verify-43", method: "settings/describe", payload: { args: {} } }),
  });
  const lastRaw = await res.text(); // 响应是逐命名空间 refs 大对象：解析必须全文，展示才截断
  let parsed = null;
  try { parsed = JSON.parse(lastRaw); } catch { /* 下方红 */ }
  if (!parsed) { console.log(log.slice(-12000)); fail(`describe 响应不可解析（HTTP ${res.status}）：${lastRaw.slice(0, 3000)}`); }

  const ok = parsed.ok === true || parsed.result?.ok === true;
  if (!ok) {
    const txt = JSON.stringify(parsed);
    banner("FAIL — #43 复现确认（修复前预期形态）");
    console.log(txt.slice(0, 4000));
    if (/gateway\/internal/.test(txt)) console.log("→ settings.describe = gateway/internal（#43 报告原文一致）");
    if (/Cannot read properties of undefined \(reading 'volatile'\)/.test(txt)) {
      console.log("→ 崩溃签名命中 volatileForm 读取位：schema.meta.volatile（手写 Config 无 meta）");
    }
    console.log(`--- host log tail ---\n${log.slice(-2500)}`);
    fail("settings.describe 非 ok：settings-form 契约未修复");
  }

  const flat = [];
  (function dig(v) {
    if (v === null || typeof v !== "object") return;
    if (typeof v.ns === "string") flat.push(v.ns);
    if (typeof v.namespace === "string") flat.push(v.namespace);
    for (const c of Object.values(v)) dig(c);
  })(parsed);
  const namespaces = [...new Set(flat)];
  if (namespaces.some((ns) => ns.includes("search-chain"))) { finalNamespaces = namespaces; finalPassLog = log.slice(passLogStart); break; }

  // search-chain 缺席：先区分「#43 契约面」与「宿主声明层按 engines.dsh 拒载」。后者宿主会在 stderr
  // 打明确理由；此时 #43 契约断言无从谈起，向隔离 profile 授予精确版本豁免（compatibility.json，
  // 语义等价 `dsh plugin allow-version`，只落本临时目录）后重启复测运行面。
  const incompatible = log.match(/Plugin (\S+) is incompatible with dsh ([0-9A-Za-z.+-]+):/);
  const refused = /skipping profile bundle|disabling profile plugin/.test(log);
  if (incompatible && refused && pass === 1) {
    declarationRejection = incompatible[0];
    banner(`声明层拒载（非 #43 契约面）：${declarationRejection}`);
    console.log("→ engines.dsh 声明把当前宿主版本排除在装载之外；grant 精确版本豁免仅用于隔离运行面复测：");
    console.log(`  写入 ${join(PROFILE, "compatibility.json")} = ${JSON.stringify({ [incompatible[1]]: [incompatible[2]] })}`);
    writeFileSync(join(PROFILE, "compatibility.json"), JSON.stringify({ [incompatible[1]]: [incompatible[2]] }, null, 2) + "\n");
    usedExemption = true;
    await stopHost();
    continue;
  }
  banner("FAIL — describe.ok 但 search-chain 命名空间缺席");
  console.log(`发现命名空间：${JSON.stringify(namespaces)}\n（无 volatile 字段 ⇒ volatileForm=undefined ⇒ describe 静默丢行，同属 #43 症状；亦可能是行未激活，见下方宿主日志）`);
  console.log(`--- host log tail ---\n${log.slice(-4000)}`);
  fail("search-chain 未出现在 settings.describe 结果中");
}
if (!finalNamespaces) fail("内部错误：验收循环未产出裁决");

// 新声明（engines.dsh 含 0.3.x，#303/edda0f7）下的装载裁决：产出裁决那一轮的宿主日志必须零拒载痕迹。
// 豁免路径下同理——豁免后那一轮也必须干净，否则「装载行」名不副实。
{
  const refusals = finalPassLog.match(/skipping profile bundle|disabling profile plugin|is incompatible with dsh/gi);
  if (refusals) {
    console.log(`--- 产出裁决轮 host 日志尾部 ---\n${finalPassLog.slice(-4000)}`);
    fail(`装载日志仍有拒载/禁用行（${JSON.stringify([...new Set(refusals)])}）——describe 有行与其矛盾，裁决不可信`);
  }
  console.log("[verify-desktop-43] 产出裁决轮的装载日志无 skipping/disabling/incompatible 行");
  console.log("[verify-desktop-43] HttpFetchProvider 注册面证据：search-chain 行进 describe ⇒ src/index.js 的全部 import（含 dsh-web-search-deepseek/dsh-web-fetch-http 固定副本）与 apply() 完整执行未抛——apply 抛出或依赖不可导入的行不落命名空间");
}

clearTimeout(watchdog);
banner("PASS — issue #43 Desktop 实机面：settings.describe ok 且 search-chain 命名空间在场");
console.log(`命名空间：${JSON.stringify(finalNamespaces)}`);
try { child.send({ type: "shutdown" }); } catch { /* 尽力而为 */ }
setTimeout(() => { child.kill("SIGTERM"); process.exit(0); }, 1500);
