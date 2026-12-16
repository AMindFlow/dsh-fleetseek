#!/usr/bin/env node
// #302 WP-E 实机验收台架——千帆 FleetSeek 并行搜索（parallel）真实例验收，零付费。
// 承袭 scripts/visual-searchlog-286.mjs 全套编排纪律（骨架逐函数注「承 286 LNNN」反查）：
// 自拥有 profile `~/.dsh/profiles/302live`（幂等重建，KEEP_PROFILE=1 可留）／被测插件 npm pack
// 注入（零 install）／宿主 serve＋headless Chrome CDP 可信输入／明暗双主题／SIGTERM→3s→SIGKILL
// await 清理／任一步失败＝可操作错误＋清理＋exit 1，如实报「实机验证不可得」，不造假证据。
//
// ── 零付费出站纪律（G6 判据源）────────────────────────────────────────────────────────────
// 全部供应商出站指向脚本自起的本地 mock：node http server 绑 127.0.0.1:<随机端口>。
// **改造注（任务书「条目 baseUrl 指向 mock」在本仓库不可得的实证与替代面）**：本插件九类后端
// 端点全部为源码固定常量（src/backends/*.js *_ENDPOINT，全仓零 baseUrl 配置键——HANDLED_ENTRY_FIELDS
// 实证），条目级「baseUrl」不存在；替代面＝条目自有 `proxy` 键（CFG-001 合法字段，normalizeProxy
// 收 http(s) 代理 URL）指向本地 mock：mock 实现 CONNECT 隧道＋TLS MITM（本地 CA，openssl 生成），
// 宿主进程经 NODE_EXTRA_CA_CERTS 信任该 CA（undici/ProxyAgent 同款接受，机制已单独实证）。
// 隧道内按 Host 头分发 openai-compat 形态的搜索结果集（tavily/exa 各自线协议形，2–3 条含
// 标题/URL/正文；两渠道结果集不同；brave 腿恒 500＝任务书「失败腿」条目）。网络层出站 host
// 全 127.0.0.1（CONNECT 目标仅本地 mock；隧道内 TLS 为假端点证书）。
//
// ── 真实搜索触发通道（如实记录，含不可达面）────────────────────────────────────────────────
// 探查结论：① 蓝本 231/286 从未触发过真实搜索调用（searchLog 素材直注入）；② 千帆面板无
// 「测试搜索」类按钮（client-entry.js 全量 data-role 清单实证，仅 调用记录/设置面）；③ dsh CLI
// 无工具调用子命令（--help 实证）。故「真实搜索一次」采用最小真实面＝**伴生 Cordis 插件**
// dsh-live302-trigger（本脚本 npm pack 注入 profile bundles 末位）：经宿主 web seam
// ctx.web.search(request) 发起——宿主选择面钉死 searchProvider="search-chain"（cordis.patch.yml
// web 行），搜索本体 100% 走被测插件真实代码路径（真实并行调度器/传输层/合并层/留底持久化），
// 仅供应商端点为本地 mock（零付费所必需）。触发时序经 profile 内 requests/results 文件轮询。
//
// ── 闸面清单（#302 WP-E G1–G6；全绿才算过，失败 exit 1 如实报）──────────────────────────────
//   G1 面板并行区块（#302 二改随动，SET#302 二改注）：三控件在场（sc-parallel-select 三态＋并行上限
//      ＝parallelMaxProviders 下拉 select（数字输入退役；选项＝「不封顶」＋1…min(5,N)，N＝启用且有
//      凭据条目数与并行池判定同源——mock 装配 3 条目全可用→不封顶/1/2/3）＋快停门槛＝parallelMinResults
//      数字输入）＋三「?」气泡点开冻结文案在场（hover 可信路径）＋三控件同一行几何断言（真实 DOM
//      getBoundingClientRect().top 相等——fake DOM 面⑨⑩ SKIP 的真机补面，如实登记翻正）
//      ＋三「?」气泡矩形不出界锁（#313，Refs #302 二改注④子注，lead 裁决判据：逐泡实测
//      getBoundingClientRect() ≤ 宿主设置对话框可视区（最近 overflow≠visible 祖先容器）∧
//      ≤ 视窗；.sc-panel 盒界余量为参考面；明暗两轮，祖先链 overflow／padding 实测入日志；
//      「快停门槛」气泡修好截图 302-parallel-min-help-*）；明暗双主题
//      截图；并行模式下拉用真实键盘路径（可信点击聚焦＋ArrowDown×2）切「始终并行」并确认落盘（profile
//      配置 parallel:"always" 在场）——补 panel SKIP⑨⑩ 两格。
//   G2 真实并行一次（两场景，结果读自伴生插件 dump＋面板截图＋profile 配置文件 grep 双证）：
//      场景一 mock 两渠道成功；场景二 mock 一渠道 500→content 首行逐字
//      「并行搜索：1/2 个渠道返回结果，1 个渠道失败」。
//      **规格偏差如实注**：场景一（无失败无取消）按 PARA-005 规格与 test/para-terminal-302.test.js
//      冻结格「无失败无取消不冠标注行」——实现（src/search.js L1435「无异常不冠行」）不产出
//      「并行搜索：2/2 个渠道返回结果」首行；本闸按真实行为断言（无标注行＋双渠道来源在场＋
//      留底双 OK 跳），不造假首行。任务书原文期望与规格/实现的冲突在此登记，供 lead 裁决。
//   G3 留底：伴生插件 dump 的活配置 searchLog 记录 par={mode:"always",pool:[两 id],budgetMs,
//      earlyStop:false,fusion:"rrf"} 逐字段在场（tail 为规格合法附加键，原样贴出）；
//      profile 配置文件 grep q 标记＋par 字段双证。
//   G4 记录面板徽标列「已取消」渲染在场：预置一条含 PARA_CANCELLED 跳的记录注入后，聚合卡
//      「已取消 N」badge 渲染断言＋截图（只验渲染，产生面已由单测锁定）。
//   G5 明暗双主题各 ≥3 张 PNG 落盘（artifacts/302/visual/）。
//   G6 全程 mock server 出站计数>0 且宿主日志零 127.0.0.1 以外出站（如实贴计数；lsof 采样辅助
//      ——增量判据：触发前基线快照排除宿主启动期既有长连接，窗内新增非回环远端=0 才算过；
//      run1 归因教训注记见 startLsofSampler）。
//   G7 并行徽标真机锁＋auto 路由真跑格（#302 SRH-005 聚合行渠道列并行徽标追加注 2026-12-16；
//      fake 树测试台 test/para-badge-302.test.js 的真机补面）：①既有 always 场景（r1 记录）列表
//      聚合行渠道列恰「并行」——.sc-type-badge 家族徽标（与 searchlog-kind-badge 同款 className
//      声明面）＋data-final-provider 不设＋五列/110px 定宽零漂移＋行面零单渠道名；②auto 真跑格——
//      parallel:"auto"＋时效词查询（QUERY_AUTO 含独立四位年份→PARA-002 freshness）经宿主
//      ctx.web.search() 触发真实路由判定：记录 par.mode="auto"＋pool≥2＋路由判定事件
//      （ruleId/poolSize；hits=[ruleId] 决策对象封闭键集）＋mock 窗内双渠道 CONNECT（并发出站
//      时间戳证据）＋列表行恰「智能并行」；auto 判定不符预期（被路由判串行）如实红着上报，
//      不软化不硬凑词；③无 par 记录（预置已取消样本）反向锁——渠道列照旧渠道名＋
//      data-final-provider 在场＋零徽标节点。采证完毕切回 always（dark 轮 G1 持久回显判据零语义变化）。
//
// CLI：
//   [--only G1,G3]  只跑选中闸面的断言（采证流程仍全量；缺省＝全跑 G1–G6）。
//   [OUT_DIR]       位参覆盖输出目录（缺省＝<repo>/artifacts/302/visual；同名覆盖＝幂等续跑）。
//   --resolve-only  只走内核解析链打印内核绝对路径后退出（承 286，供主控与 CI 预检）。
// 环境事实（承 286 头注）：本机无系统 Chrome——内核四环解析链（CHROME_BIN→系统 Chrome→
// puppeteer 缓存→npx 自动拉取 chrome-headless-shell@stable）；--lang=zh-CN 钉中文界面。
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import http from "node:http";
import tls from "node:tls";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// #302 G7 随动：PARA-002 纯函数单源（src/parallel-route.js——宿主决策同款模块，零 IO 零网络；
// 契约冻结面 test/para-route-302.test.js）。auto 路由判定 ruleId/hits 采证双源之二：宿主无
// 文件日志面（实跑实证：npx stdout 仅 web URL 行；~/logs/startup-*.log 仅启动失败诊断写入），
// info 事件不可得时以纯函数判定＋live 行为证据（par.mode="auto"＋双渠道 CONNECT）双源如实登记。
import { classifyAutoRoute, PARA_ROUTE_VERSION } from "../src/parallel-route.js";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

// ─── CLI 解析（--only 续跑＋位参 OUT_DIR；承 286 L46-63 改造）──────────────────────────────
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
const GATE_IDS = Object.freeze(["G1", "G2", "G3", "G4", "G5", "G6", "G7"]);
const ONLY_GATES =
  onlyRaw === null
    ? null
    : new Set(onlyRaw.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
const gateSelected = (id) => ONLY_GATES === null || ONLY_GATES.has(id);
const OUT_DIR = outDirArg ? path.resolve(outDirArg) : path.resolve(REPO_ROOT, "artifacts/302/visual");
const PROFILE = "302live";
const PROFILE_DIR = path.join(os.homedir(), ".dsh", "profiles", PROFILE);
const DSH_CLI = "@deepseek-ai/dsh@0.2.2-rc.5";
const DSH_CLI_VERSION = DSH_CLI.slice("@deepseek-ai/dsh@".length);
const KEEP_PROFILE = process.env.KEEP_PROFILE === "1";
const LOG_DIR = mkdtempSync(path.join(os.tmpdir(), "live-302-logs-"));

// ─── 素材常量（#302 WP-E）──────────────────────────────────────────────────────────────────
const ENTRY_A = { id: "mock-tavily-a", type: "tavily", name: "Mock 渠道A（Tavily 形）" };
const ENTRY_B = { id: "mock-exa-b", type: "exa", name: "Mock 渠道B（Exa 形）" };
const ENTRY_C = { id: "mock-brave-c", type: "brave", name: "Mock 失败腿C（Brave 形，恒 500）" };
const POOL_IDS = Object.freeze([ENTRY_A.id, ENTRY_B.id]);
const TAIL_IDS = Object.freeze([ENTRY_C.id]);
const TIMEOUT_MS = 25_000;
const QUERY_1 = "302live 并行验收查询甲（mock 双渠道成功）";
const QUERY_2 = "302live 并行验收查询乙（mock 一渠道 500）";
// #302 徽标真跑格（G7）：auto 真跑查询——含时效信号（独立四位年份 2026→PARA-002 freshness
// 规则→parallel 路由；词表与判定顺序单一来源＝src/parallel-route.js，ruleId 经宿主日志 info
// 事件如实采证）。任务书示例查询逐字；不硬凑词——判定不符预期如实红着上报（G7 判据）。
const QUERY_AUTO = "AI coding assistant comparison 2026 latest benchmarks";
// mock 结果集：渠道A 三条＋渠道B 三条（b3 与 a1 同 URL＝canonical 去重证据；合并后 5 唯一来源）。
const MOCK_RESULTS_A = Object.freeze([
  { url: "https://mock-a-302.invalid/a1", title: "渠道A结果1", content: "渠道A正文一（302live 合成样本）" },
  { url: "https://mock-a-302.invalid/a2", title: "渠道A结果2", content: "渠道A正文二（302live 合成样本）" },
  { url: "https://mock-a-302.invalid/a3", title: "渠道A结果3", content: "渠道A正文三（302live 合成样本）" },
]);
const MOCK_RESULTS_B = Object.freeze([
  { url: "https://mock-b-302.invalid/b1", title: "渠道B结果1", highlights: ["渠道B正文一（302live 合成样本）"] },
  { url: "https://mock-b-302.invalid/b2", title: "渠道B结果2", highlights: ["渠道B正文二（302live 合成样本）"] },
  { url: "https://mock-a-302.invalid/a1", title: "渠道A结果1（渠道B重合项）", highlights: ["重合项正文（去重证据）"] },
]);
// 宿主端点→mock 路由表（隧道内 Host 头分发；证书 SAN 同源）。
const HOST_TAVILY = "api.tavily.com";
const HOST_EXA = "api.exa.ai";
const HOST_BRAVE = "api.search.brave.com";
const MOCK_HOSTS = Object.freeze([HOST_TAVILY, HOST_EXA, HOST_BRAVE]);
// G4 预置记录（SRH-001 形制；仅验「已取消」徽标渲染——产生面已由 test/para-* 单测锁定）。
const BENCH_BASE = 1_700_000_000_000;
const BENCH_CANCELLED_LOG = Object.freeze({
  ts: BENCH_BASE + 100_000,
  q: "302live 预置已取消样本（仅验渲染）",
  end: "OK",
  ms: 30,
  hops: [
    { entryId: ENTRY_A.id, name: ENTRY_A.name, type: ENTRY_A.type, code: "OK", out: 1, ms: 12, path: "自有代理" },
    { entryId: ENTRY_B.id, name: ENTRY_B.name, type: ENTRY_B.type, code: "PARA_CANCELLED", reason: "快停取消（在途）", out: 1, ms: 8, path: "自有代理" },
  ],
});
// 三「?」气泡冻结文案断言子串（client-entry.js L510-512 剥 ** 标记后口径）。
const HELP_SUBSTRINGS = Object.freeze([
  { role: "parallel-help-disclosure", must: ["始终并行＝每次搜索把所有可用条目同时发起", "各自计入供应商用量"] },
  { role: "parallel-max-help-disclosure", must: ["供应商请求数＝问题数×并行条目数", "只有并行渠道全部失败或没有结果时才依次尝试"] },
  { role: "parallel-min-help-disclosure", must: ["取消其余渠道并合并已有结果", "留空 = 关闭 = 等全部渠道返回后再合并"] },
]);

// ─── 内核解析链常量（承 286 L70-71）─────────────────────────────────────────────────────────
const SYSTEM_CHROME_PATHS = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
const PUPPETEER_CACHE_ROOT = path.join(os.homedir(), ".cache", "puppeteer", "chrome-headless-shell");

// ─── 子进程纪律（承 286 L74-142：唯一命名目录；SIGTERM→3s→SIGKILL await 终态；失败如实）───
const liveProcs = [];
const tmpDirs = [];
async function cleanupAll() {
  const procs = liveProcs.splice(0);
  const exits = [];
  for (const p of procs) exits.push(await killProc(p));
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
async function killProc(proc, label) {
  const name = label ?? `pid=${proc.pid}`;
  const report = (code, signal) => {
    console.log(`[live-302] cleanup: ${name} 终态 code=${code} signal=${signal}`);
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
  console.error(`[live-302] 失败：${msg}`);
  console.error("[live-302] 如实报告：实机验证不可得（不造假证据）。");
  await cleanupAll();
  process.exit(1);
}

// OS 选口（承 286 L136-142）：唯一自用端口，绝不碰 desktop profile。
async function pickPort() {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

// ─── 本地 CA＋服务端证书（openssl；SAN 覆盖三 mock 宿主）───────────────────────────────────
function ensureCerts(certDir) {
  mkdirSync(certDir, { recursive: true });
  const caCrt = path.join(certDir, "ca.crt");
  const serverKey = path.join(certDir, "server.key");
  const serverCrt = path.join(certDir, "server.crt");
  if (existsSync(caCrt) && existsSync(serverKey) && existsSync(serverCrt)) {
    return { caCrt, serverKey, serverCrt };
  }
  const run = (args) => execFileSync("openssl", args, { cwd: certDir, stdio: ["ignore", "ignore", "pipe"] });
  run(["req", "-x509", "-newkey", "rsa:2048", "-keyout", "ca.key", "-out", "ca.crt", "-days", "2", "-nodes", "-subj", "/CN=302live-test-ca"]);
  run(["req", "-newkey", "rsa:2048", "-keyout", "server.key", "-out", "server.csr", "-nodes", "-subj", `/CN=${HOST_TAVILY}`]);
  writeFileSync(path.join(certDir, "san.cnf"), `subjectAltName=${MOCK_HOSTS.map((h) => `DNS:${h}`).join(",")}\nbasicConstraints=CA:FALSE\n`);
  run(["x509", "-req", "-in", "server.csr", "-CA", "ca.crt", "-CAkey", "ca.key", "-CAcreateserial", "-out", "server.crt", "-days", "2", "-extfile", "san.cnf"]);
  return { caCrt, serverKey, serverCrt };
}

// ─── 本地 mock 供应商（CONNECT 隧道＋TLS MITM；控制面＋出站计数）──────────────────────────
// 线协议形：tavily=POST /search → {results:[{url,title,content}]}（TAV-002）；exa=POST /search →
// {results:[{url,title,highlights}]}（EXA-001）；brave 腿恒 500（失败腿条目，门控场景不派发）。
// 控制面：GET /__302/state（计数快照）；POST /__302/control {host,fail}（切某宿主成败）。
async function startMock(certs) {
  const state = {
    connects: [], // {host:port, ts}
    requests: [], // {host, method, url, body, status, ts}
    tlsErrors: [],
    plainHits: [], // 非 CONNECT 非控制面的意外明文请求（应为零）
    failHosts: new Set(),
  };
  const serverKey = readFileSync(certs.serverKey);
  const serverCert = readFileSync(certs.serverCrt);
  const respondJson = (res, status, payload) => {
    const body = JSON.stringify(payload);
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
  };
  // 隧道内层应用：按 Host 分发（origin-form 请求）。
  const app = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const host = String(req.headers.host ?? "").split(":")[0];
      const body = Buffer.concat(chunks).toString("utf8");
      let status = 200;
      let payload;
      if (host === HOST_TAVILY) {
        if (state.failHosts.has(host)) {
          status = 500;
          payload = { error: "302live mock failure leg" };
        } else {
          payload = { results: MOCK_RESULTS_A };
        }
      } else if (host === HOST_EXA) {
        if (state.failHosts.has(host)) {
          status = 500;
          payload = { error: "302live mock failure leg" };
        } else {
          payload = { results: MOCK_RESULTS_B };
        }
      } else if (host === HOST_BRAVE) {
        status = 500; // 失败腿条目：恒 500（parallelMaxProviders=2 下尾腿门控场景零派发）。
        payload = { error: "302live mock tail failure leg" };
      } else {
        status = 404;
        payload = { error: "unexpected host" };
        state.plainHits.push({ host, url: req.url, via: "tunnel" });
      }
      state.requests.push({ host, method: req.method, url: req.url, body, status, ts: Date.now() });
      respondJson(res, status, payload);
    });
  });
  app.on("connection", () => {});
  // 外层：控制面（明文）＋ CONNECT 隧道。
  const proxy = http.createServer((req, res) => {
    const u = new URL(req.url, `http://127.0.0.1`);
    if (u.pathname === "/__302/state") {
      respondJson(res, 200, {
        connects: state.connects,
        requests: state.requests,
        tlsErrors: state.tlsErrors,
        plainHits: state.plainHits,
        failHosts: [...state.failHosts],
      });
      return;
    }
    if (u.pathname === "/__302/control" && req.method === "POST") {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const host = String(body.host ?? "");
          if (!MOCK_HOSTS.includes(host)) {
            respondJson(res, 400, { error: `unknown host ${host}` });
            return;
          }
          if (body.fail === true) state.failHosts.add(host);
          else state.failHosts.delete(host);
          respondJson(res, 200, { ok: true, failHosts: [...state.failHosts] });
        } catch (e) {
          respondJson(res, 400, { error: String(e?.message ?? e) });
        }
      });
      return;
    }
    state.plainHits.push({ host: "control-plane", url: req.url, via: "plain" });
    respondJson(res, 404, { error: "unknown control path" });
  });
  proxy.on("connect", (req, clientSocket, head) => {
    state.connects.push({ target: req.url, ts: Date.now() });
    clientSocket.write("HTTP/1.1 200 Connection Established\r\nProxy-Agent: 302live-mock\r\n\r\n");
    let tlsSocket;
    try {
      tlsSocket = new tls.TLSSocket(clientSocket, { isServer: true, key: serverKey, cert: serverCert, ALPNProtocols: ["http/1.1"] });
    } catch (e) {
      state.tlsErrors.push(String(e?.message ?? e));
      clientSocket.destroy();
      return;
    }
    tlsSocket.on("error", (e) => state.tlsErrors.push(String(e?.message ?? e)));
    app.emit("connection", tlsSocket);
    if (head && head.length) tlsSocket.unshift(head);
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  const port = proxy.address().port;
  const close = async () => {
    // 幂等防御：重复 close（process.exit finally 路径）不得抛 ERR_SERVER_NOT_RUNNING；
    // 3s 有界（残留隧道 socket 兜底强关，close 不致挂死收尾）。
    if (proxy.listening) {
      await Promise.race([new Promise((r) => proxy.close(r)), wait(3000).then(() => proxy.destroy())]);
    }
    if (app.listening) await Promise.race([new Promise((r) => app.close(r)), wait(1000)]);
    // 残留隧道 socket 由进程退出兜底（脚本生命周期内唯一监听者）。
  };
  console.log(`[live-302] mock 供应商就绪：http://127.0.0.1:${port}（CONNECT 隧道＋TLS MITM；宿主 ${MOCK_HOSTS.join("、")}）`);
  return { port, baseUrl: `http://127.0.0.1:${port}`, state, close };
}

async function mockControl(mock, host, fail) {
  const res = await fetch(`${mock.baseUrl}/__302/control`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ host, fail }),
  });
  if (!res.ok) throw new Error(`mock 控制面拒绝：HTTP ${res.status} ${await res.text()}`);
  return res.json();
}
async function mockState(mock) {
  const res = await fetch(`${mock.baseUrl}/__302/state`);
  if (!res.ok) throw new Error(`mock 控制面 state 失败：HTTP ${res.status}`);
  return res.json();
}

// ─── 伴生触发插件 dsh-live302-trigger（宿主 Cordis 通道；npm pack 注入，零 install）────────
// 职责：等 search-chain provider 注册→轮询 requests 文件→ctx.web.search 真实调用→结果与
// 活配置 dump（searchLog 记录含 par 的宿主原生 JSON 读面）写 results 文件。纯 node 内置，
// 零外部依赖；Config 省略（loader runtime?.Config 可选实证）。
const TRIGGER_PKG = "dsh-live302-trigger";
function triggerSource(opts) {
  const lines = [
    "// dsh-live302-trigger（#302 WP-E 实机验收伴生插件；脚本生成物，不入库）。",
    "// 真实搜索触发通道：宿主 web seam ctx.web.search → 被测插件 search-chain 真实代码路径。",
    "import { existsSync, mkdirSync, readFileSync, writeFileSync } from \"node:fs\";",
    "import { appendFileSync } from \"node:fs\";",
    "import path from \"node:path\";",
    "",
    "export const inject = [\"web\", \"configEditor\"];",
    "",
    `const REQUESTS_FILE = ${JSON.stringify(opts.requestsFile)};`,
    `const RESULTS_DIR = ${JSON.stringify(opts.resultsDir)};`,
    `const STATUS_FILE = ${JSON.stringify(opts.statusFile)};`,
    `const DEADLINE_MS = ${opts.deadlineMs};`,
    "",
    "export function apply(ctx) {",
    "  mkdirSync(RESULTS_DIR, { recursive: true });",
    "  const LOG_FILE = path.join(path.dirname(RESULTS_DIR), \"trigger.log\");",
    "  const logLine = (obj) => { try { appendFileSync(LOG_FILE, JSON.stringify({ ts: Date.now(), ...obj }) + \"\\n\"); } catch {} }",
    "  const processed = new Set();",
    "  const state = { phase: \"waiting-provider\", providers: [], searches: 0, errors: [] };",
    "  const writeStatus = () => {",
    "    try { writeFileSync(STATUS_FILE, JSON.stringify({ ts: Date.now(), pid: process.pid, ...state })); } catch {}",
    "  };",
    "  writeStatus();",
    "  logLine({ ev: \"apply\" });",
    "  const dumpLiveConfig = (toFile) => {",
    "    try {",
    "      const rows = ctx.configEditor.configuration();",
    "      let row = rows.find((r) => String(r?.entry?.id ?? \"\").includes(\"search-chain\"));",
    "      if (!row) {",
    "        row = rows.find((r) => {",
    "          const merged = { ...(r?.inherited ?? {}), ...(r?.override ?? {}) };",
    "          return Array.isArray(merged.entries) && merged.entries.some((e) => e && e.id === \"mock-tavily-a\");",
    "        });",
    "      }",
    "      if (!row) return { error: \"search-chain row not found in configuration()\" };",
    "      const out = {",
    "        entryId: row.entry?.id ?? null,",
    "        documentPath: typeof ctx.configEditor.documentPath === \"string\" ? ctx.configEditor.documentPath : null,",
    "        config: { ...(row.inherited ?? {}), ...(row.override ?? {}) },",
    "      };",
    "      if (toFile) writeFileSync(toFile, JSON.stringify(out, null, 2));",
    "      return out;",
    "    } catch (e) {",
    "      return { error: String(e?.message ?? e) };",
    "    }",
    "  };",
    "  const deadline = Date.now() + DEADLINE_MS;",
    "  const wait = (ms) => new Promise((r) => setTimeout(r, ms));",
    "  let tickSeq = 0;",
    "  const timer = setInterval(async () => {",
    "    try {",
    "      tickSeq += 1;",
    "      const tickT0 = Date.now();",
    "      if (Date.now() > deadline) {",
    "        state.phase = \"deadline\";",
    "        state.errors.push(\"trigger deadline reached\");",
    "        writeStatus();",
    "        return;",
    "      }",
    "      let ids = [];",
    "      try {",
    "        const list = ctx.web.listProviders();",
    "        ids = (list?.search ?? []).map((p) => p?.id).filter(Boolean);",
    "      } catch (e) {",
    "        state.errors.push(`listProviders: ${String(e?.message ?? e)}`);",
    "      }",
    "      state.providers = ids;",
    "      logLine({ ev: \"tick\", n: tickSeq, ms: Date.now() - tickT0, providers: ids });",
    "      if (!ids.includes(\"search-chain\")) {",
    "        state.phase = \"waiting-provider\";",
    "        writeStatus();",
    "        return;",
    "      }",
    "      let reqs = [];",
    "      try {",
    "        if (existsSync(REQUESTS_FILE)) reqs = JSON.parse(readFileSync(REQUESTS_FILE, \"utf8\"));",
    "      } catch (e) {",
    "        state.errors.push(`requests read: ${String(e?.message ?? e)}`);",
    "        writeStatus();",
    "        return;",
    "      }",
    "      if (!Array.isArray(reqs)) return;",
    "      for (const req of reqs) {",
    "        if (!req || typeof req.id !== \"string\" || processed.has(req.id)) continue;",
    "        processed.add(req.id);",
    "        state.phase = `searching:${req.id}`;",
    "        writeStatus();",
    "        const t0 = Date.now();",
    "        const outFile = path.join(RESULTS_DIR, `${req.id}.json`);",
    "        try {",
    "          const init = { query: String(req.query ?? \"\") };",
    "          if (Number.isInteger(req.maxResults) && req.maxResults >= 1) init.maxResults = req.maxResults;",
    "          const result = await ctx.web.search(init);",
    "          writeFileSync(outFile, JSON.stringify({",
    "            id: req.id, ok: true, ts: t0, ms: Date.now() - t0,",
    "            content: typeof result?.content === \"string\" ? result.content : null,",
    "            sources: Array.isArray(result?.sources) ? result.sources : [],",
    "            truncated: result?.truncated === true,",
    "          }, null, 2));",
    "          state.searches += 1;",
    "        } catch (err) {",
    "          writeFileSync(outFile, JSON.stringify({",
    "            id: req.id, ok: false, ts: t0, ms: Date.now() - t0,",
    "            error: { name: err?.name ?? null, code: err?.code ?? null, message: String(err?.message ?? err) },",
    "          }, null, 2));",
    "          state.errors.push(`search ${req.id}: ${String(err?.code ?? err?.name ?? err)}`);",
    "        }",
    "        // 记录持久化有异步滞后（store 队列→宿主 edit→写盘，实跑实证 ≤3s；run6 实跑教训：",
    "        // 搜索解析后立即 dump 必抢跑——活配置只见预置记录）。等本记录在场再 dump（至多 15s）。",
    "        {",
    "          const tDump = Date.now();",
    "          let recFound = false;",
    "          while (Date.now() - tDump < 15_000) {",
    "            try {",
    "              const rows = ctx.configEditor.configuration();",
    "              const row = rows.find((r) => String(r?.entry?.id ?? \"\").includes(\"search-chain\"));",
    "              const cfg = row ? { ...(row.inherited ?? {}), ...(row.override ?? {}) } : null;",
    "              if ((cfg?.searchLog ?? []).some((r) => r?.q === String(req.query ?? \"\"))) {",
    "                recFound = true;",
    "                break;",
    "              }",
    "            } catch {}",
    "            await wait(300);",
    "          }",
    "          logLine({ ev: \"dump-wait\", id: req.id, recFound, ms: Date.now() - tDump });",
    "        }",
    "        try {",
    "          dumpLiveConfig(path.join(RESULTS_DIR, `${req.id}.live-config.json`));",
    "        } catch (e) {",
    "          state.errors.push(`live-config dump ${req.id}: ${String(e?.message ?? e)}`);",
    "        }",
    "      }",
    "      // 状态更新在循环外无条件执行（实跑教训：原置循环内——空 requests 时 search-chain 在场",
    "      // 路径永不写状态，status.json 冻结在注册前快照，waitTriggerReady 永远读旧视图）。",
    "      state.phase = \"idle\";",
    "      writeStatus();",
    "    } catch (e) {",
    "      state.errors.push(String(e?.message ?? e));",
    "      writeStatus();",
    "    }",
    "  }, 250);",
    "  return () => { logLine({ ev: \"dispose\" }); clearInterval(timer); writeStatus(); };",
    "}",
    "",
  ];
  return lines.join("\n");
}

function buildTriggerPackage(packDir, opts) {
  const dir = path.join(packDir, TRIGGER_PKG);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify(
      {
        name: TRIGGER_PKG,
        version: "0.0.1",
        private: true,
        type: "module",
        description: "#302 WP-E 实机验收伴生触发插件（脚本生成物）",
        exports: { ".": "./index.js" },
        dsh: { bundle: { patch: "./cordis.patch.yml" } },
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(path.join(dir, "index.js"), triggerSource(opts));
  writeFileSync(
    path.join(dir, "cordis.patch.yml"),
    [
      "- insert:",
      "    - id: live302-trigger",
      `      name: '${TRIGGER_PKG}'`,
      "      config:",
      `        requestsFile: ${JSON.stringify(opts.requestsFile)}`,
      `        resultsDir: ${JSON.stringify(opts.resultsDir)}`,
      `        statusFile: ${JSON.stringify(opts.statusFile)}`,
      `        deadlineMs: ${opts.deadlineMs}`,
      "",
    ].join("\n"),
  );
  const tgz = execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: dir }).toString().trim().split("\n").pop();
  return path.join(packDir, tgz);
}

// ─── 触发文件助手（脚本侧；轮询伴生插件产物）──────────────────────────────────────────────
const TRIGGER_DIR = path.join(PROFILE_DIR, "live302");
const REQUESTS_FILE = path.join(TRIGGER_DIR, "requests.json");
const RESULTS_DIR = path.join(TRIGGER_DIR, "results");
const STATUS_FILE = path.join(TRIGGER_DIR, "status.json");

function writeRequests(list) {
  mkdirSync(TRIGGER_DIR, { recursive: true });
  writeFileSync(REQUESTS_FILE, JSON.stringify(list, null, 2));
}
async function waitTriggerReady(timeoutMs = 90_000, diag = {}) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const st = JSON.parse(readFileSync(STATUS_FILE, "utf8"));
      if (Array.isArray(st.providers) && st.providers.includes("search-chain")) return st;
      if (st.phase === "deadline") throw new Error(`伴生插件超时：${JSON.stringify(st.errors ?? [])}`);
    } catch (e) {
      if (String(e?.message ?? "").includes("伴生插件超时")) throw e;
    }
    await wait(300);
  }
  // 超时诊断如实 dump：status 原文＋profile node_modules＋宿主日志尾——可操作排错。
  let statusRaw = "缺席";
  try {
    statusRaw = readFileSync(STATUS_FILE, "utf8");
  } catch {}
  let nm = "?";
  try {
    nm = readdirSync(path.join(PROFILE_DIR, "node_modules")).join(",");
  } catch {}
  const logTails = [];
  for (const f of diag.logFiles ?? []) {
    try {
      logTails.push(`${path.basename(f)}尾=${readFileSync(f, "utf8").slice(-600)}`);
    } catch {}
  }
  throw new Error(`伴生插件 ${timeoutMs}ms 未就绪；status=${statusRaw}；node_modules=${nm}${logTails.length ? `；${logTails.join("；")}` : ""}`);
}
async function waitResult(id, timeoutMs = 120_000) {
  const file = path.join(RESULTS_DIR, `${id}.json`);
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {}
    }
    await wait(300);
  }
  let st = null;
  try {
    st = readFileSync(STATUS_FILE, "utf8");
  } catch {}
  throw new Error(`搜索结果 ${id} 未落盘（${timeoutMs}ms）；伴生插件状态=${st ?? "无"}`);
}
function readLiveConfig(id) {
  const file = path.join(RESULTS_DIR, `${id}.live-config.json`);
  if (!existsSync(file)) throw new Error(`活配置 dump 缺失：${file}`);
  return JSON.parse(readFileSync(file, "utf8"));
}
// 活配置 dump 轮询等待（#302 G7 随动）：伴生插件在搜索结果落盘（<id>.json）后才走 dump-wait
// （至多 15s 等记录入活配置）再写 <id>.live-config.json——waitResult 返回时 dump 未必在场
// （run 实跑实证：r3.live-config.json 竞态缺失）。有界轮询＝waitResult 同纪律（非软化：
// 等工件在场，工件缺席如实超时）。
async function waitLiveConfig(id, timeoutMs = 25_000) {
  const file = path.join(RESULTS_DIR, `${id}.live-config.json`);
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (existsSync(file)) {
      try {
        return JSON.parse(readFileSync(file, "utf8"));
      } catch {}
    }
    await wait(300);
  }
  throw new Error(`活配置 dump ${timeoutMs}ms 未落盘：${file}（伴生插件 dump-wait 链异常？trigger.log 尾＝${(() => { try { return readFileSync(path.join(TRIGGER_DIR, "trigger.log"), "utf8").trim().split("\n").slice(-2).join(" | "); } catch { return "读取失败"; } })()}）`);
}

// ─── profile 准备（承 286 L189-273 改造：mock 条目＋web 钉死＋trigger 注入；无 parallel 键）──
function yamlOf(v, ind = 0) {
  const pad = " ".repeat(ind);
  if (Array.isArray(v)) return v.map((x) => `${pad}- ${yamlOf(x, ind + 2).trimStart()}`).join("\n");
  if (v && typeof v === "object")
    return Object.entries(v)
      .map(([k, x]) => (x && typeof x === "object" ? `${pad}${k}:\n${yamlOf(x, ind + 2)}` : `${pad}${k}: ${JSON.stringify(x)}`))
      .join("\n");
  return JSON.stringify(v);
}

function patchYaml({ theme, mockPort }) {
  const proxyUrl = `http://127.0.0.1:${mockPort}`;
  const doc = [
    // 主题（ui-theme 命名空间 preference：light|dark|system——宿主主题持久层同形）。
    { id: "ui-theme", name: "@deepseek-ai/dsh-client-ui-theme", config: { preference: theme } },
    // 宿主启动期模型列表拉取两行停用（实跑实证：~/.dsh/.credentials.yaml 托管凭据使宿主绕过
    // 环境白名单向 api.deepseek.com 拉模型列表＝G6 违例面；测试 profile 无模型会话需求，停用）。
    { id: "llm-deepseek", name: "@deepseek-ai/dsh-llm-deepseek-api-key", disabled: true },
    { id: "llm-deepseek-account", name: "@deepseek-ai/dsh-llm-deepseek-account", disabled: true },
    // 宿主 web seam：searchProvider 钉死 search-chain（伴生插件触发面的选择确定性；CFG 同形行）。
    { id: "web", name: "@deepseek-ai/dsh-web", config: { searchProvider: "search-chain" } },
    // 插件设置持久层（search-chain 行）：三 mock 条目（条目自有 proxy→本地 mock；#302 二改随动：各带
    // credentialRef——面板卡面「已就绪」判据 entryStatusState==="ready"（parallelPoolReadyCount 的 N
    // 同源判据，卡状态点同判据复用）＝并行上限选项「不封顶/1/2/3」断言的装配前提；运行侧 CFG-002 逐层
    // 链不变：条目引用→env 白名单——ref 未命中 resolve=undefined 合法落空→env 键兜底，搜索实际用键
    // 仍恒为环境变量那把，零变）＋并行上限 2
    // （池=前两条目，第三条目=尾腿）＋searchLogEnabled＋G4 预置记录。**parallel 键初始省略
    // （=off）——G1 经面板真实键盘路径切「始终并行」后由宿主落盘**。
    {
      id: "search-chain",
      name: "dsh-fleetseek",
      config: {
        entries: [
          { id: ENTRY_A.id, type: ENTRY_A.type, name: ENTRY_A.name, enabled: true, proxy: proxyUrl, credentialRef: "MOCK302_TAVILY" },
          { id: ENTRY_B.id, type: ENTRY_B.type, name: ENTRY_B.name, enabled: true, proxy: proxyUrl, credentialRef: "MOCK302_EXA" },
          { id: ENTRY_C.id, type: ENTRY_C.type, name: ENTRY_C.name, enabled: true, proxy: proxyUrl, credentialRef: "MOCK302_BRAVE" },
        ],
        timeoutMs: TIMEOUT_MS,
        searchLogEnabled: true,
        parallelMaxProviders: 2,
        searchLog: [BENCH_CANCELLED_LOG],
      },
    },
    // 首启闸门①：账号 onboarding 完成（承 286 L220-233）——否则首启遮罩盖住账号菜单入口。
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
    // 首启闸门②：「预览版说明」welcome notice 确认（承 286 L234-239）。
    {
      id: "ui-settings-general",
      name: "@deepseek-ai/dsh-client-ui-settings-general",
      config: { welcomeNoticeVersion: "2026-09-28.1" },
    },
  ];
  return yamlOf(doc) + "\n";
}

// ─── 插件依赖解析修复（首轮实跑实证）──────────────────────────────────────────────────────
// cordis-plugin-loader 的 ESM resolver 锚在 **profile 包作用域**（loader lib「native ESM resolver
// anchored in the config project's package scope」）——被测插件的裸导入（undici、
// @deepseek-ai/schemastery、official.js 四包、fetch/official-leg 的 dsh-web-fetch-http）在 profile
// node_modules 不可解析＝装载即 ERR_MODULE_NOT_FOUND（宿主静默吞＝provider 零注册，首轮实跑实证）。
// 修复＝从 npx 缓存的 dsh 树 symlink 七包入 profile node_modules（零 install——纯文件系统链接；
// symlink 目标 realpath 在 npx 缓存树内，其传递依赖自该树解析，与宿主同实例同 realpath）。
const PLUGIN_DEPS = Object.freeze([
  "undici",
  "@deepseek-ai/schemastery",
  "@deepseek-ai/dsh-credentials",
  "@deepseek-ai/dsh-launch-environment",
  "@deepseek-ai/dsh-llm-deepseek",
  "@deepseek-ai/dsh-web-search-deepseek",
  "@deepseek-ai/dsh-web-fetch-http",
]);
function findDshNodeModules() {
  let cacheRoot = "";
  try {
    cacheRoot = path.join(execFileSync("npm", ["config", "get", "cache"]).toString().trim(), "_npx");
  } catch {
    return null;
  }
  let entries;
  try {
    entries = readdirSync(cacheRoot);
  } catch {
    return null;
  }
  for (const h of entries) {
    const pkgJson = path.join(cacheRoot, h, "node_modules", "@deepseek-ai", "dsh", "package.json");
    try {
      const v = JSON.parse(readFileSync(pkgJson, "utf8")).version;
      if (v === DSH_CLI_VERSION) return path.join(cacheRoot, h, "node_modules");
    } catch {}
  }
  return null;
}
function ensureNpxCacheAndDeps() {
  // npx 缓存预热（--version 快命令；缓存缺席时 npx 拉取——与蓝本内核四环④同纪律，零 repo 触碰）。
  try {
    execFileSync("npx", ["-y", DSH_CLI, "--version"], { stdio: "ignore", timeout: 300_000 });
  } catch (e) {
    throw new Error(`npx 预热 dsh CLI 失败：${e.message}`);
  }
  const dshModules = findDshNodeModules();
  if (!dshModules) {
    throw new Error(`npx 缓存内未找到 @deepseek-ai/dsh@${DSH_CLI_VERSION} 树（依赖 symlink 源不可得）`);
  }
  return dshModules;
}
function linkPluginDeps(profileNodeModules, dshModules) {
  for (const dep of PLUGIN_DEPS) {
    const src = path.join(dshModules, dep);
    if (!existsSync(src)) throw new Error(`插件依赖 symlink 源缺失：${src}`);
    const dest = path.join(profileNodeModules, dep);
    mkdirSync(path.dirname(dest), { recursive: true });
    if (!existsSync(dest)) {
      symlinkSync(src, dest, "dir");
      console.log(`[live-302] 依赖 symlink：${dep} → ${src}`);
    }
  }
}

async function prepareProfile(mock) {
  rmSync(PROFILE_DIR, { recursive: true, force: true });
  mkdirSync(path.join(PROFILE_DIR, "node_modules"), { recursive: true });
  mkdirSync(TRIGGER_DIR, { recursive: true });
  mkdirSync(RESULTS_DIR, { recursive: true });
  writeFileSync(
    path.join(PROFILE_DIR, "package.json"),
    JSON.stringify(
      {
        name: `dsh-profile-${PROFILE}`,
        private: true,
        dependencies: {},
        dsh: {
          profile: {
            bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-fleetseek", TRIGGER_PKG],
          },
        },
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
  const packDir = mkdtempSync(path.join(os.tmpdir(), "live-302-pack-"));
  tmpDirs.push(packDir);
  // 被测插件：当前树 npm pack（零 install；承 286 L265-271）。
  const tgz = execFileSync("npm", ["pack", "--pack-destination", packDir], { cwd: REPO_ROOT }).toString().trim().split("\n").pop();
  const dest = path.join(PROFILE_DIR, "node_modules", "dsh-fleetseek");
  mkdirSync(dest, { recursive: true });
  execFileSync("tar", ["-xzf", path.join(packDir, tgz), "-C", dest, "--strip-components=1"]);
  // 伴生触发插件：脚本生成→npm pack→解包（零 install）。
  const triggerTgz = buildTriggerPackage(packDir, {
    requestsFile: REQUESTS_FILE,
    resultsDir: RESULTS_DIR,
    statusFile: STATUS_FILE,
    deadlineMs: 900_000,
  });
  const triggerDest = path.join(PROFILE_DIR, "node_modules", TRIGGER_PKG);
  mkdirSync(triggerDest, { recursive: true });
  execFileSync("tar", ["-xzf", triggerTgz, "-C", triggerDest, "--strip-components=1"]);
  // 裸依赖 symlink（loader profile 作用域解析修复；见上注）。
  linkPluginDeps(path.join(PROFILE_DIR, "node_modules"), ensureNpxCacheAndDeps());
  writeRequests([]);
  console.log(`[live-302] profile 就绪：${PROFILE_DIR}（插件树＝${tgz}；触发插件＝${path.basename(triggerTgz)}）`);
}

// ─── profile 配置文件读面（grep 双证用；宿主重发格式实证后收窄）──────────────────────────
function readPatchText() {
  return readFileSync(path.join(PROFILE_DIR, "cordis.patch.yml"), "utf8");
}
function searchChainBlock(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^- id: ["']?search-chain["']?\s*$/.test(l));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^- id: /.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}
// parallel 落盘值：search-chain 块内 `parallel:` 键（宿主落盘形态实证前宽松读）。
function patchParallelValue(text) {
  const block = searchChainBlock(text);
  if (block === null) return { blockFound: false, keyFound: false, value: null };
  const m = block.match(/^\s*parallel:\s*(.*?)\s*$/m);
  if (!m) return { blockFound: true, keyFound: false, value: null };
  return { blockFound: true, keyFound: true, value: m[1].replace(/^["']|["']$/g, "") };
}
// parallel=always 强制手术（#302 G7 失败隔离杠杆；lead 续单裁决 c）：仅换 search-chain 块内
// `parallel:` 行值，文件其余零触碰（switchThemeInPatch 单行手术同族纪律）。light 宿主已终态时
// 调用（无并发写盘面）。键缺席/块缺席＝G1 首切未落盘或宿主丢键——隔离杠杆不可强造键，如实
// 降级返回（note 入日志；dark 段照实红，不级联杀整矩阵——run3 教训：此处 throw 会跳过 dark/
// G5/G6 报告面）。
function forceParallelAlwaysInPatchText(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^- id: ["']?search-chain["']?\s*$/.test(l));
  if (start < 0) return { text, changed: false, note: "search-chain 行块缺席——隔离杠杆不可用" };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^- id: /.test(lines[i])) {
      end = i;
      break;
    }
  }
  for (let i = start + 1; i < end; i++) {
    const m = lines[i].match(/^(\s*parallel:\s*)(.*?)(\s*)$/);
    if (!m) continue;
    const current = m[2].replace(/^["']|["']$/g, "");
    if (current === "always") return { text, changed: false, note: null };
    lines[i] = `${m[1]}"always"${m[3]}`;
    return { text: lines.join("\n"), changed: true, note: null };
  }
  return { text, changed: false, note: "parallel 键缺席（G1 首切未落盘或宿主丢键）——隔离杠杆不可强造键，dark 段照实红" };
}

// ─── 实例编排（承 286 L276-298：--port 0 OS 选口；stdout 捕 web URL；90s 有界；env 注入）────
// 环境纪律（G6 判据源）：最小环境白名单——绝不透传宿主 shell 的 *API_KEY/*TOKEN 类变量
//（首轮实跑实证：透传 DEEPSEEK_API_KEY 时宿主启动即向 api.deepseek.com 拉模型列表＝真实出站；
// 白名单外一律剥离，仅保留三 mock 凭据与本地 CA）。
const SPAWN_ENV_BASE_KEYS = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "LC_ALL", "TERM", "XPC_SERVICE_NAME", "SSH_AUTH_SOCK"];
function spawnEnv(certs) {
  const env = {};
  for (const k of SPAWN_ENV_BASE_KEYS) {
    if (typeof process.env[k] === "string") env[k] = process.env[k];
  }
  return {
    ...env,
    // 宿主进程信任本地 mock CA（undici/ProxyAgent 经 Node 默认 CA 库合并）。
    NODE_EXTRA_CA_CERTS: certs.caCrt,
    // 宿主产品遥测停用（G6 出站纪律：零宿主遥测出口）。
    DSH_TELEMETRY_DISABLED: "1",
    // 三 mock 条目凭据（环境层兜底解析；mock 忽略其值——零真实凭据）。
    TAVILY_API_KEY: "sk-302live-mock-a",
    EXA_API_KEY: "sk-302live-mock-b",
    BRAVE_API_KEY: "sk-302live-mock-c",
  };
}
async function bootInstance(certs, logName) {
  const outLog = path.join(LOG_DIR, logName);
  const errLog = path.join(LOG_DIR, `${logName}.stderr`);
  const outFd = openSync(outLog, "w");
  const errFd = openSync(errLog, "w");
  const proc = track(
    spawn("npx", ["-y", DSH_CLI, "--profile", PROFILE, "--no-open", "--port", "0"], {
      cwd: os.tmpdir(),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: spawnEnv(certs),
    }),
  );
  let stdoutBuf = "";
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("实例 90s 未打印 web URL")), 90_000);
    proc.stdout.on("data", (d) => {
      const s = d.toString();
      outFdWrite(outFd, s);
      stdoutBuf += s;
      const m = stdoutBuf.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=\S+/);
      if (m) {
        clearTimeout(timer);
        resolve(m[0]);
      }
    });
    proc.stderr.on("data", (d) => outFdWrite(errFd, d.toString()));
    proc.on("exit", (code) => reject(new Error(`实例提前退出 code=${code}: ${stdoutBuf.slice(0, 300)}`)));
  });
  return { proc, url, outLog, errLog };
}
function outFdWrite(fd, s) {
  try {
    writeSync(fd, s);
  } catch {}
}

// ─── CDP 客户端（承 286 L301-408 逐字改造＋ArrowDown 可信键扩展）──────────────────────────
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
  ws.onclose = () => {
    const stuck = [...pending.values()];
    pending.clear();
    for (const p of stuck) p.reject(new Error("CDP socket 已关闭：沉默对端拒绝路径触发"));
  };
  ws.onerror = () => {
    /* close 事件随后到达，由 onclose 统一拒绝 */
  };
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
  const trustedHover = async (pt) => {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
  };
  // 可信方向键（原生 select 键盘导航＝真实键盘路径；rawKeyDown/keyUp 同承 286 trustedEscape 形）。
  const trustedArrow = async (key, vk) => {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  };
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
    const diag = await ev(
      `JSON.stringify({ parallelRows: !!document.querySelector('[data-role="parallel-rows"]'), settings: !!document.querySelector('[data-shortcut-modal="settings"]'), rows: document.querySelectorAll('[data-role="searchlog-row"]').length, url: location.href.slice(0, 48) })`,
    ).catch(() => "diag-failed");
    throw new Error(`等待超时：${label}；现场=${diag}`);
  };
  const clickAndWait = async (rectExpr, waitForExpr, label, { settle = 0, attempts = 4, pollMs = 4000 } = {}) => {
    for (let a = 1; a <= attempts; a++) {
      if (settle) await wait(settle);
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
  return { send, ev, rectOf, trustedClick, trustedHover, trustedArrow, trustedEscape, waitFor, clickAndWait, close: () => ws.close() };
}

// ─── 出图族（承 286 L657-687：元素裁剪图＋section 裁剪图＋viewport 整页图）─────────────────
async function shootElement(cdp, outPng, selector) {
  const rect = await cdp.ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height, vh: window.innerHeight };
  })()`);
  if (!rect) throw new Error(`出图目标缺失：${selector}`);
  await wait(500); // 字体/布局沉降
  const rect2 = await cdp.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, vh: window.innerHeight }; })()`);
  const clip = {
    x: Math.max(0, rect2.x - 12),
    y: Math.max(0, rect2.y - 12),
    width: Math.min(rect2.width + 24, 1920),
    height: Math.min(rect2.height + 24, rect2.vh - Math.max(0, rect2.y - 12) - 4),
    scale: 1,
  };
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", clip });
  writeFileSync(outPng, Buffer.from(data, "base64"));
  console.log(`[live-302] 出图：${outPng}`);
}

async function shootViewport(cdp, outPng) {
  await wait(700);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(outPng, Buffer.from(data, "base64"));
  console.log(`[live-302] 出图：${outPng}`);
}

// ─── 导航链（承 286 L753-787：账号菜单→设置→千帆；等待目标改并行区块）──────────────────────
async function openQianfanSettings(cdp) {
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
    `!!document.querySelector('[data-role="parallel-rows"]')`,
    "千帆区并行搜索区块挂载",
    { settle: 500 },
  );
}

// ─── 内核解析链（承 286 L557-654：四环顺序解析，失败信息逐环如实）─────────────────────────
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
async function resolveKernel() {
  const envBin = process.env.CHROME_BIN;
  if (envBin) {
    if (existsSync(envBin)) {
      return { bin: envBin, version: "", source: "①CHROME_BIN", kind: path.basename(envBin) === "chrome-headless-shell" ? "headless-shell" : "chrome" };
    }
    throw new Error(`内核解析链①失败：CHROME_BIN=${envBin} 不存在（显式路径无效，不回退他环）`);
  }
  for (const cand of SYSTEM_CHROME_PATHS) {
    if (existsSync(cand)) return { bin: cand, version: "", source: "②系统Chrome标准路径", kind: "chrome" };
  }
  const cached = scanCachedHeadlessShells();
  if (cached.length > 0) {
    return { ...cached[0], source: `③puppeteer缓存（${cached.length} 版取最高）` };
  }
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

// ─── 闸面 G1–G4（M2 骨架注：断言失败 throw，runGate 记 FAIL 继续其余闸面，矩阵如实汇总）──
// 契约：async (ctx) => void；ctx＝{ cdp, theme, mock, bag, shoot }（runTheme 注入）。
const GATES = {
  // G1 面板并行区块：三控件在场＋三「?」气泡点开冻结文案在场（真实 hover 路径）＋真实键盘路径
  // 切「始终并行」并确认落盘（switch=true 时执行切换；dark 主题只验在场＋持久值回显）。
  // #302 二改随动（SET#302 二改注，2026-12-16 维护者目检拍板）：并行上限＝下拉 select（数字输入
  // 退役，data-field 寻址面不变；选项＝「不封顶」＋1…min(5,N)，N=启用且有凭据条目数与并行池判定
  // 同源）；标签字面三改（并行搜索/并行上限/快停门槛（可选），旧字面零残留）；三控件合并同一行
  // ——真实 DOM 几何断言补 fake DOM ⑨⑩ SKIP 面（test/para-panel-302.test.js L425-429 零几何口径）。
  // #313 随动（Refs #302 二改注④子注，lead 裁决 2026-12-16）：三「?」气泡矩形不出界真机锁——
  // 判据＝真实裁切边界：逐泡实测 getBoundingClientRect() ≤ 宿主设置对话框可视区（最近
  // overflow≠visible 祖先容器）∧ ≤ 视窗（明暗两轮）；.sc-panel 盒界余量为参考面（并行上限
  // 左锚越盒界 10.66px 探入 padding 不裁——已知轻微面，SET#302 子注④登记）；祖先链
  // overflow／padding 实测入日志；「快停门槛」气泡修好截图（302-parallel-min-help-*，
  // 先例 302-parallel-help-* 命名家族）。
  G1: async (ctx) => {
    const { cdp, theme, mock, bag, switchMode } = ctx;
    // run1 教训（失败隔离）：呈现面断言（标签/选项/回显/同行几何）失败不得阻断后续切换与采证
    // 链——否则 parallel 不落盘，G2/G3/G5 级联假红（run1 实测：G1 在①段 throw→未切 always→
    // 串行单跳早停→G2 缺 B 渠道、G3 无 par 字段、G5 dark=1）。此类失败收进 deferred，G1 末
    // 统一如实 throw（红照红，只是让采证先走完——非软化：判据与数值一字不减）。
    const deferred = [];
    // ① 三控件在场（模式 select 三态＋并行上限 select＋快停门槛数字输入；client-entry.js
    // L5020-5095 二改形制）。寻址纪律不变：data-field 键名寻址（parallelMaxProviders 落点由 input
    // 迁 select）。并行上限选项依赖配置异步 load（entries→N 池计数），沿用 dark 回显轮询纪律
    // ≤10s 有界轮询（run7 教训：读早了必得初值），超时以末轮实得如实报。
    const READ_CONTROLS = `JSON.stringify((() => {
      const sel = document.querySelector("#sc-parallel-select");
      const max = document.querySelector('[data-field="parallelMaxProviders"]');
      const min = document.querySelector('[data-field="parallelMinResults"]');
      const rows = document.querySelector('[data-role="parallel-rows"]');
      if (!rows || !sel || !max || !min) return { ok: false, rows: !!rows, sel: !!sel, max: !!max, min: !!min };
      const options = [...sel.querySelectorAll("option")].map((o) => ({ value: o.value, text: (o.textContent || "").trim() }));
      const maxOptions = [...max.querySelectorAll("option")].map((o) => ({ value: o.value, text: (o.textContent || "").trim(), selected: !!o.selected }));
      const labels = [...rows.querySelectorAll("label.sc-timeout-label")].map((l) => (l.textContent || "").trim());
      const top = (el) => Math.round(el.getBoundingClientRect().top * 100) / 100;
      const rowEl = (r) => rows.querySelector('[data-role="' + r + '"]');
      return {
        ok: true,
        value: sel.value,
        options,
        maxOptions,
        labels,
        maxTag: max.tagName,
        minTag: min.tagName,
        minPlaceholder: min.getAttribute("placeholder") ?? null,
        maxField: max.getAttribute("data-field"),
        minField: min.getAttribute("data-field"),
        maxDisabled: max.disabled,
        minDisabled: min.disabled,
        wrapW: Math.round(rows.getBoundingClientRect().width * 100) / 100,
        panelW: Math.round((rows.closest(".sc-panel") ?? rows).getBoundingClientRect().width * 100) / 100,
        tops: { sel: top(sel), max: top(max), min: top(min) },
        rowTops: ["parallel-row", "parallel-max-row", "parallel-min-row"].map((r) => {
          const el = rowEl(r);
          return el ? top(el) : null;
        }),
      };
    })())`;
    let controls = null;
    {
      const t0 = Date.now();
      for (;;) {
        controls = JSON.parse(await cdp.ev(READ_CONTROLS));
        // 收敛判据：配置 load 完成态＝并行上限选项达 N=3 满配（不封顶/1/2/3）——或超时如实末轮。
        if (controls.ok && controls.maxOptions.map((o) => o.text).join("/") === "不封顶/1/2/3") break;
        if (Date.now() - t0 >= 10_000) break;
        await wait(400);
      }
    }
    if (!controls.ok) throw new Error(`G1：并行区块三控件缺失（rows=${controls.rows} select=${controls.sel} max=${controls.max} min=${controls.min}）`);
    const optionValues = controls.options.map((o) => o.value).join(",");
    if (optionValues !== "off,auto,always") deferred.push(new Error(`G1：并行下拉三态必须 off/auto/always（实得 ${optionValues}）`));
    const optionTexts = controls.options.map((o) => o.text).join("/");
    if (optionTexts !== "关闭/智能判断/始终并行") deferred.push(new Error(`G1：并行下拉文案必须 关闭/智能判断/始终并行（实得 ${optionTexts}）`));
    // 二改注①：标签字面三改——新字面逐字恰一枚（scoped 并行区块）；旧字面（多渠道并行搜索/并行
    // 渠道上限/快停来源数）零残留（test/para-panel-302 ⑪ 同判据真机面）。
    const labelsJoined = controls.labels.join("、");
    if (labelsJoined !== "并行搜索、并行上限、快停门槛（可选）") {
      deferred.push(new Error(`G1：并行区块标签字面漂移（实得 ${JSON.stringify(labelsJoined)}；期望「并行搜索、并行上限、快停门槛（可选）」）`));
    }
    // 二改注③：并行上限＝下拉 select（数字输入退役；data-field 寻址面不变）。
    if (controls.maxTag !== "SELECT") {
      deferred.push(new Error(`G1：并行上限控件必须为 SELECT（#302 二改注③：数字输入退役；实得 <${controls.maxTag.toLowerCase()} data-field="${controls.maxField}">）`));
    }
    if (controls.maxField !== "parallelMaxProviders" || controls.minField !== "parallelMinResults") {
      deferred.push(new Error(`G1：字段位漂移（max=${controls.maxField} min=${controls.minField}）`));
    }
    const maxOptLabels = controls.maxOptions.map((o) => o.text).join("/");
    const maxOptValues = controls.maxOptions.map((o) => o.value).join(",");
    if (maxOptLabels !== "不封顶/1/2/3" || maxOptValues !== ",1,2,3") {
      deferred.push(new Error(`G1：并行上限选项集漂移（标签实得 ${JSON.stringify(maxOptLabels)}／值实得 ${JSON.stringify(maxOptValues)}；期望「不封顶/1/2/3」＋",1,2,3"——N=3 池计数同源（mock 装配 3 条目全可用：enabled＋credentialRef 卡面已就绪判据）＋「不封顶」值=空串=键省略等值面；min(5,N)=3）`));
    }
    // N 同源复核（面板侧真机面）：N 判据＝卡面「已就绪」点同源（entryStatusState==="ready"）——
    // mock 装配三条 ready 卡在场则 N=3（选项上界即证）；快停门槛仍数字输入（placeholder 逐字不变）。
    if (controls.minTag !== "INPUT" || controls.minPlaceholder !== "留空 = 关闭") {
      deferred.push(new Error(`G1：快停门槛数字输入漂移（tag=${controls.minTag} placeholder=${JSON.stringify(controls.minPlaceholder)}；期望 INPUT＋「留空 = 关闭」逐字不变）`));
    }
    // 已存值回显：盘上 parallelMaxProviders=2 ∈选项 → 选中「2」（渲染零写、不追加枚）。
    const maxSelected = controls.maxOptions.filter((o) => o.selected).map((o) => o.value).join(",");
    if (maxSelected !== "2") {
      deferred.push(new Error(`G1：并行上限已存值回显失败（选中值实得 ${JSON.stringify(maxSelected)}；期望 "2"=装配盘上 parallelMaxProviders=2 回显选中）`));
    }
    // 二改注②（新增）：三控件同一行几何断言——真实 DOM getBoundingClientRect().top 相等。
    // 这是 fake DOM 面⑨⑩ SKIP（test/para-panel-302.test.js L425-429「零 DOM/几何/样式面」口径）
    // 的真机补面，如实登记翻正。判据＝三控件 top 两两差 <0.5px（子像素取整容差）＋三行容器 top
    // 同判据；实测数值全量入日志（汇报面）。
    const topsArr = [controls.tops.sel, controls.tops.max, controls.tops.min];
    const spread = Math.max(...topsArr) - Math.min(...topsArr);
    console.log(`[live-302] G1[${theme}] 三控件在场：模式 select(${optionValues})＋并行上限 <${controls.maxTag}>(${maxOptLabels}，选中=${maxSelected || "无"})＋快停门槛 <${controls.minTag}>；标签=${labelsJoined}`);
    console.log(`[live-302] G1[${theme}] 同行几何实测（⑨⑩ 真机补面）：控件 top sel=${controls.tops.sel}/max=${controls.tops.max}/min=${controls.tops.min}px（spread=${spread}px）；行容器 top=${controls.rowTops.join("/")}px`);
    if (!(topsArr.every((v) => Number.isFinite(v)) && spread < 0.5)) {
      deferred.push(new Error(`G1：三控件不同行（#302 二改注②；控件 top sel=${controls.tops.sel} max=${controls.tops.max} min=${controls.tops.min}，行容器 top=${JSON.stringify(controls.rowTops)}；容器宽=${controls.wrapW}px/面板宽=${controls.panelW}px，容差 0.5px——若三列最小需求宽（3×240px 控件＋2×12px gap=744px）＞容器宽即产品「宽度收窄」缺位，如实红`));
    }
    const rowSpread = Math.max(...controls.rowTops) - Math.min(...controls.rowTops);
    if (!(controls.rowTops.every((v) => Number.isFinite(v)) && rowSpread < 0.5)) {
      deferred.push(new Error(`G1：并行区块三行容器不同行（行容器 top=${JSON.stringify(controls.rowTops)}；容差 0.5px）`));
    }
    await ctx.shoot(`302-parallel-block-${theme}.png`, "01-parallel-block", "element", '[data-role="parallel-rows"]');
    // 并行上限聚焦态截图（任务书「可加一张下拉展开截图」的如实替代面）：可信点击聚焦后 viewport
    // 出图。如实登记：headless 内核原生 select 弹出面对合成事件不可达（本闸 Tier1 四序列＋滚轮
    // 实验实证同源），展开浮层真机不可得——不造假展开图；展开态的选项面证据＝上方 DOM 选项集
    // 断言（不封顶/1/2/3＋已存值回显，渲染零写）。
    {
      const mpt = await cdp.rectOf(`document.querySelector('[data-field="parallelMaxProviders"]')`);
      if (mpt) {
        await cdp.trustedClick(mpt);
        await wait(300);
        await ctx.shoot(`302-parallel-max-focus-${theme}.png`, "01b-parallel-max-focus", "viewport");
        // blur 防护：若该内核（--headless=new 全量 Chrome）实际渲染了原生弹出面，程序化 blur 收起，
        // 防浮层吞后续可信 hover（CDP evaluate 不受弹出阻塞）。
        await cdp.ev(`(() => { if (document.activeElement?.matches?.("select")) document.activeElement.blur(); return document.activeElement?.tagName ?? null; })()`);
        await wait(200);
      } else {
        console.log(`[live-302] G1[${theme}] 注：并行上限 rect 缺失，聚焦态截图跳过（G5 计数如实）`);
      }
    }
    // ② 三「?」气泡：真实 hover 路径点开→冻结文案在场→移开收起（helpTip 家族：hover/focus 开，
    // 零 click 语义——client-entry.js L1988-2007）。
    for (const { role, must } of HELP_SUBSTRINGS) {
      // 气泡角色→钮角色：parallel-help-disclosure → parallel-help（buttonRole 单一来源家族）。
      const btnSel = `[data-role="${role.replace(/-disclosure$/, "")}"]`;
      await cdp.ev(`(() => { const el = document.querySelector(${JSON.stringify(btnSel)}); if (!el) return false; el.scrollIntoView({ block: "center" }); return true; })()`);
      const pt = await cdp.rectOf(`document.querySelector(${JSON.stringify(btnSel)})`);
      if (!pt) throw new Error(`G1：「?」钮缺失：${btnSel}`);
      await cdp.trustedHover(pt);
      const bubbleSel = `[data-role="${role}"]`;
      const t0 = Date.now();
      let text = null;
      while (Date.now() - t0 < 6000) {
        text = await cdp.ev(`(() => { const el = document.querySelector(${JSON.stringify(bubbleSel)}); return el ? (el.textContent || "").trim() : null; })()`);
        if (text) break;
        await wait(200);
      }
      if (!text) throw new Error(`G1：气泡未点开：${bubbleSel}（hover 后可见性失败）`);
      for (const s of must) {
        if (!text.includes(s)) throw new Error(`G1：气泡冻结文案缺失（${bubbleSel} 须含「${s}」；实得 ${JSON.stringify(text.slice(0, 120))}）`);
      }
      console.log(`[live-302] G1[${theme}] 气泡在场：${bubbleSel}（冻结文案 ${must.length} 段逐段子串命中）`);
      // #313（Refs #302，SET#302 二改注④子注，lead 裁决 2026-12-16）气泡不出界真机锁：
      // 逐泡实测——判据＝真实裁切边界：气泡 rect ≤ 宿主设置对话框可视区（气泡最近
      // overflow≠visible 祖先容器＝对话框内容滚动区）∧ ≤ 视窗（window.innerWidth）；
      // .sc-panel 盒界余量降为参考面（日志入）。祖先链 overflow／对话框 padding 实测值
      // 入日志（实证面：并行上限左锚越盒界 10.66px 探入 padding 不裁——padding 两侧 24px，
      // 已知轻微面登记见 SET#302 子注④）。右列位点「快停门槛」为二改同行移装出界缺陷
      // 修复焦点（align=right 右锚），余两位点为左锚哨兵（rect 不出界＝家族全体不变量）。
      // 失败收 deferred（run1 失败隔离纪律：G1 末统一 throw，采证链先走完）。
      {
        const geo = JSON.parse(await cdp.ev(`JSON.stringify((() => {
          const b = document.querySelector(${JSON.stringify(bubbleSel)});
          if (!b) return null;
          const r2 = (v) => Math.round(v * 100) / 100;
          const rr = (el) => { const x = el.getBoundingClientRect(); return { l: r2(x.left), r: r2(x.right) }; };
          const panel = b.closest(".sc-panel");
          let clipEl = null;
          for (let el = b.parentElement; el && el !== document.body; el = el.parentElement) {
            const cs = getComputedStyle(el);
            if (cs.overflowX !== "visible" || cs.overflowY !== "visible") { clipEl = el; break; }
          }
          const chain = [];
          for (let el = b.parentElement; el && el !== document.body && chain.length < 12; el = el.parentElement) {
            const cs = getComputedStyle(el);
            chain.push({ t: el.tagName.toLowerCase(), dr: el.getAttribute("data-role"), sm: el.getAttribute("data-shortcut-modal"), ov: cs.overflowX + "|" + cs.overflowY, r: rr(el) });
            if (el === clipEl) break;
          }
          const modal = document.querySelector('[data-shortcut-modal="settings"]');
          return {
            bubble: rr(b),
            panel: panel ? rr(panel) : null,
            clip: clipEl ? { ...rr(clipEl), ov: getComputedStyle(clipEl).overflowX + "|" + getComputedStyle(clipEl).overflowY } : null,
            modal: modal ? rr(modal) : null,
            vw: window.innerWidth,
            chain,
          };
        })())`));
        if (!geo || !geo.clip) throw new Error(`G1：气泡裁切容器实证面缺失：${bubbleSel}（bubble/clip 不可得）`);
        const tol = 0.5;
        const okClip = geo.bubble.r <= geo.clip.r + tol && geo.bubble.l >= geo.clip.l - tol;
        const okVw = geo.bubble.r <= geo.vw && geo.bubble.l >= 0;
        const padL = geo.panel ? geo.panel.l - geo.clip.l : null; // 面板左余量（裁切容器左界→面板左界，正值＝padding）
        const padR = geo.panel ? geo.clip.r - geo.panel.r : null; // 面板右余量（面板右界→裁切容器右界，正值＝padding）
        const panelMarginR = geo.panel ? geo.panel.r - geo.bubble.r : null;
        console.log(`[live-302] G1[${theme}] 气泡不出界实测：${bubbleSel} 左右=[${geo.bubble.l},${geo.bubble.r}] 裁切容器=[${geo.clip.l},${geo.clip.r}](${geo.clip.ov}) 视窗vw=${geo.vw} → ${okClip && okVw ? "＝界内" : "＝越界！"}；参考面：.sc-panel=[${geo.panel ? geo.panel.l : "?"},${geo.panel ? geo.panel.r : "?"}] 盒右余量=${panelMarginR === null ? "无" : panelMarginR.toFixed(2) + "px"}${panelMarginR !== null && panelMarginR < 0 ? "（越盒界探入 padding 不裁——已知轻微面，SET#302 子注④登记）" : ""}；对话框 padding 实测 左=${padL === null ? "?" : padL.toFixed(2)}px 右=${padR === null ? "?" : padR.toFixed(2)}px`);
        console.log(`[live-302] G1[${theme}] 气泡祖先链实证：${bubbleSel} ${JSON.stringify(geo.chain)}`);
        if (!okClip || !okVw) {
          deferred.push(new Error(`G1[${theme}]：气泡矩形越出对话框可视区/视窗（${bubbleSel} 左右=[${geo.bubble.l},${geo.bubble.r}]，裁切容器=[${geo.clip.l},${geo.clip.r}]，vw=${geo.vw}，容差 ${tol}px——#313 真机出界缺陷：右列位点须右锚 align="right" 开向）`));
        }
      }
      if (role === "parallel-help-disclosure") {
        await ctx.shoot(`302-parallel-help-${theme}.png`, "02-parallel-help", "viewport");
      }
      if (role === "parallel-min-help-disclosure") {
        // #313：「快停门槛」气泡修好后截图（先例 302-parallel-help-* 命名家族；viewport 全景——
        // 气泡与面板右界同框，出界与否目检可辨）。
        await ctx.shoot(`302-parallel-min-help-${theme}.png`, "02b-parallel-min-help", "viewport");
      }
      // 移开收起（hover 中性的设置对话框标题区）。
      const away = await cdp.rectOf(`document.querySelector('[data-shortcut-modal="settings"]')`);
      if (away) await cdp.trustedHover({ x: away.x, y: Math.max(0, away.y - 200) });
      await wait(300);
    }
    // ③ 切「始终并行」（仅 light 主题执行切换；dark 只验持久值回显）。
    // 路径纪律（如实登记）：先走真实键盘路径（可信点击聚焦＋ArrowDown×2）；headless Chrome 下
    // 原生 select 选项面对 CDP 合成事件不可达（独立实验四序列实证：click+ArrowDown／click+Esc+
    // ArrowDown／click+ArrowDown+Enter／focus+keyDown ArrowDown／滚轮／Space+Arrow+Enter 全部零
    // 反应，同页文本输入可达＝事件面正常、select 导航面缺失）——真实路径不可达时兜底 DOM 值＋
    // 冒泡 change 事件（React select onChange 无 tracker 去重、原生 change 必消费；commitParallel
    // →mutate→宿主写盘链路 100% 真实，落盘断言为真闸）。
    if (switchMode) {
      const before = controls.value;
      await cdp.ev(`(() => { const el = document.querySelector("#sc-parallel-select"); if (!el) return false; el.scrollIntoView({ block: "center" }); return true; })()`);
      const pt = await cdp.rectOf(`document.querySelector("#sc-parallel-select")`);
      if (!pt) throw new Error("G1：并行下拉不可点（rect 缺失）");
      await cdp.trustedClick(pt); // 真实鼠标事件（聚焦）
      await wait(300);
      const focused = await cdp.ev(`document.activeElement?.id ?? null`);
      console.log(`[live-302] G1[${theme}] 可信点击后 activeElement=${focused}（真实鼠标路径）`);
      // 真判据（统一）：profile 配置 parallel:"always" 落盘（commit→mutate→宿主写盘链路 100% 真实）；
      // select 值收敛仅辅助观察（DOM 层置值会被 React 受控重渲打回——实跑实证，不作判据）。
      const pollPersisted = async (ms) => {
        const t1 = Date.now();
        let persisted = { blockFound: false, keyFound: false, value: null };
        while (Date.now() - t1 < ms) {
          persisted = patchParallelValue(readPatchText());
          if (persisted.keyFound && persisted.value === "always") return persisted;
          await wait(400);
        }
        return persisted;
      };
      const uiDump = async () => {
        try {
          return await cdp.ev(
            `JSON.stringify((() => {
              const sel = document.querySelector("#sc-parallel-select");
              const err = document.querySelector('[data-role="save-error"]');
              const ok = document.querySelector('[data-role="save-status"][data-state="saved"]');
              return {
                selectValue: sel?.value ?? null,
                saveError: err ? (err.textContent || "").trim().slice(0, 200) : null,
                savedNotice: ok ? (ok.textContent || "").trim() : null,
              };
            })())`,
          );
        } catch (e) {
          return `dump-failed: ${e?.message ?? e}`;
        }
      };
      const isPersisted = (p) => p.keyFound && p.value === "always";
      // Tier 1：真实键盘路径（可信点击聚焦＋ArrowDown×2——落盘即真）。
      let switchVia = "trustedKeyboard（可信点击＋ArrowDown×2）";
      await cdp.trustedArrow("ArrowDown", 40);
      let persisted = await pollPersisted(6000);
      if (!isPersisted(persisted)) {
        // Tier 2：DOM 置值＋冒泡 change 事件（React onChange 消费；commit→写盘链路全真实；
        // headless 原生 select 选项面 CDP 合成事件不可达——四序列＋滚轮实验实证，如实登记）。
        switchVia = "domChange（如实登记：headless 原生 select 选项面 CDP 合成事件不可达——四序列＋滚轮实验实证；React onChange 消费冒泡 change，落盘链路全真实）";
        console.log(`[live-302] G1[${theme}] 注：Tier1 落盘未达，转 Tier2 ${switchVia}`);
        for (let attempt = 1; attempt <= 3; attempt++) {
          await cdp.ev(`(() => {
            const sel = document.querySelector("#sc-parallel-select");
            if (!sel) return;
            sel.value = "always";
            sel.dispatchEvent(new Event("change", { bubbles: true }));
          })()`);
          persisted = await pollPersisted(6000);
          if (isPersisted(persisted)) break;
          console.log(`[live-302] G1[${theme}] Tier2 第 ${attempt} 轮落盘未达；UI=${await uiDump()}`);
        }
      }
      if (!isPersisted(persisted)) {
        // Tier 3：CDP DOM.setValue（Chrome 原生置值＋原生 change 派发——仍非用户输入面，如实登记）。
        switchVia += "＋cdpDomSetValue（Tier3：Chrome 原生置值＋change 派发）";
        console.log(`[live-302] G1[${theme}] 注：Tier2 未达，转 Tier3 DOM.setValue`);
        try {
          await cdp.send("DOM.enable");
          const doc = await cdp.send("DOM.getDocument");
          const q = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#sc-parallel-select" });
          await cdp.send("DOM.setValue", { nodeId: q.nodeId, value: "always" });
          persisted = await pollPersisted(8000);
        } catch (e) {
          console.error(`[live-302] G1[${theme}] Tier3 DOM.setValue 异常：${e?.message ?? e}`);
        }
      }
      if (!persisted.blockFound) throw new Error("G1：cordis.patch.yml 无 search-chain 行块");
      if (!isPersisted(persisted)) {
        throw new Error(`G1：落盘确认失败——parallel 键实得 ${JSON.stringify(persisted)}（期望 value="always"）；路径=${switchVia}；UI=${await uiDump()}`);
      }
      console.log(`[live-302] G1[${theme}] 切换完成：${before}→always；路径=${switchVia}；落盘确认通过`);
      bag.switchVia = switchVia;
      await ctx.shoot(`302-parallel-after-switch-${theme}.png`, "03-parallel-after-switch", "element", '[data-role="parallel-rows"]');
      console.log(`[live-302] G1[${theme}] 落盘确认：cordis.patch.yml search-chain.parallel="always" 在场`);
      bag.parallelPersisted = true;
    } else {
      // dark：持久值回显（跨主题重启后 select 仍为 always＝落盘持久的 UI 面证据）。
      // 轮询至多 10s（排除面板异步 load 竞态——run7 实跑教训：读早了必得初值）；失败如实 dump。
      let darkValue = controls.value;
      const tD = Date.now();
      while (darkValue !== "always" && Date.now() - tD < 10_000) {
        await wait(500);
        darkValue = await cdp.ev(`document.querySelector("#sc-parallel-select")?.value ?? null`);
      }
      if (darkValue !== "always") {
        const fileBlock = searchChainBlock(readPatchText()) ?? "缺席";
        const fileParallel = /(^|\n)\s*parallel:\s*(\S+)/.exec(fileBlock)?.[2] ?? "缺席";
        const banner = await cdp.ev(
          `(() => {
            const err = document.querySelector('[data-role="save-error"]');
            const alert = document.querySelector('[role="alert"]');
            return JSON.stringify({ saveError: err ? (err.textContent || "").trim().slice(0, 160) : null, alert: alert ? (alert.textContent || "").trim().slice(0, 160) : null });
          })()`,
        );
        throw new Error(`G1[${theme}]：并行下拉回显必须为 always（light 轮已切；实得 ${JSON.stringify(darkValue)}）；dark 文件 parallel=${fileParallel}；面板=${banner}；search-chain 段=${fileBlock.slice(0, 200)}`);
      }
      controls.value = darkValue;
      console.log(`[live-302] G1[${theme}] 持久值回显：select.value="always"（始终并行；轮询 ${Date.now() - tD}ms 内收敛）`);
      await ctx.shoot(`302-parallel-after-switch-${theme}.png`, "03-parallel-persisted", "element", '[data-role="parallel-rows"]');
    }
    // deferred 统一如实 throw（run1 失败隔离纪律：先走完采证链再红，判据数值一字不减）。
    if (deferred.length > 0) {
      throw new Error(`G1：${deferred.length} 项呈现面未过——${deferred.map((e) => e.message).join("；")}`);
    }
  },
  // G2 真实并行一次（两场景；结果读自伴生插件 dump＋mock 计数；面板双证在编排层采图）。
  // 场景一（双渠道成功）：**规格偏差如实断言**——PARA-005＋test/para-terminal-302 冻结格
  // 「无失败无取消不冠标注行」：content 无并行标注行（实现 src/search.js L1435 同口径）。
  // 场景二（一渠道 500）：content 首行逐字「并行搜索：1/2 个渠道返回结果，1 个渠道失败」。
  G2: async (ctx) => {
    const { mock, bag } = ctx;
    // 场景一：双渠道成功。
    const r1 = bag.r1;
    if (!r1) throw new Error("G2：场景一结果缺失（编排层未执行 r1）");
    if (!r1.ok) throw new Error(`G2：场景一搜索失败：${JSON.stringify(r1.error ?? r1)}`);
    if (typeof r1.content === "string" && r1.content.includes("并行搜索")) {
      throw new Error(`G2：场景一（无失败无取消）不得冠并行标注行（PARA-005 冻结口径）；实得首行 ${JSON.stringify(r1.content.split("\n")[0])}`);
    }
    const urls1 = (r1.sources ?? []).map((s) => s?.url).filter(Boolean);
    const hasA = urls1.some((u) => u.includes("mock-a-302.invalid"));
    const hasB = urls1.some((u) => u.includes("mock-b-302.invalid"));
    if (!hasA || !hasB) throw new Error(`G2：场景一来源须双渠道齐备（A=${hasA} B=${hasB}；urls=${JSON.stringify(urls1)}）`);
    const a1Count = urls1.filter((u) => u === "https://mock-a-302.invalid/a1").length;
    if (a1Count !== 1) throw new Error(`G2：canonical 跨渠道去重失效（a1 应恰 1 次；实得 ${a1Count}）`);
    if (urls1.length !== 5) throw new Error(`G2：合并去重后应 5 唯一来源（A3＋B3−重合1；实得 ${urls1.length}：${JSON.stringify(urls1)}）`);
    const st1 = await mockState(mock);
    const c1 = st1.connects.filter((c) => c.target === `${HOST_TAVILY}:443`).length;
    const c2 = st1.connects.filter((c) => c.target === `${HOST_EXA}:443`).length;
    if (c1 < 1 || c2 < 1) throw new Error(`G2：mock 未收到双渠道 CONNECT（tavily=${c1} exa=${c2}）`);
    console.log(`[live-302] G2 场景一：双渠道成功——5 唯一来源（去重生效）、无标注行（规格口径）、mock CONNECT tavily×${c1} exa×${c2}`);
    // 场景二：一渠道 500。
    const r2 = bag.r2;
    if (!r2) throw new Error("G2：场景二结果缺失（编排层未执行 r2）");
    if (!r2.ok) throw new Error(`G2：场景二搜索失败：${JSON.stringify(r2.error ?? r2)}`);
    const firstLine = String(r2.content ?? "").split("\n")[0];
    const expectedLine = "并行搜索：1/2 个渠道返回结果，1 个渠道失败";
    if (firstLine !== expectedLine) {
      throw new Error(`G2：场景二首行必须逐字「${expectedLine}」（实得 ${JSON.stringify(firstLine)}；完整 content=${JSON.stringify(r2.content)}）`);
    }
    const st2 = await mockState(mock);
    const exa500 = st2.requests.filter((q) => q.host === HOST_EXA && q.status === 500).length;
    if (exa500 < 1) throw new Error(`G2：mock 未记录 exa 500 应答（计数=${exa500}）`);
    console.log(`[live-302] G2 场景二：首行逐字「${firstLine}」（mock exa 500×${exa500}）`);
  },
  // G3 留底：par 逐字段（伴生插件活配置 dump＝宿主原生 JSON 读面）＋profile 配置文件 grep 双证。
  G3: async (ctx) => {
    const { bag } = ctx;
    const live = readLiveConfig("r1");
    if (live.error) throw new Error(`G3：活配置 dump 失败：${live.error}`);
    const rec = (live.config?.searchLog ?? []).find((r) => r?.q === QUERY_1);
    if (!rec) throw new Error(`G3：searchLog 无场景一记录（q=${QUERY_1}；条数=${(live.config?.searchLog ?? []).length}）`);
    const par = rec.par;
    if (!par || typeof par !== "object") throw new Error(`G3：记录无 par 字段（${JSON.stringify(rec).slice(0, 200)}）`);
    if (par.mode !== "always") throw new Error(`G3：par.mode 必须 "always"（实得 ${JSON.stringify(par.mode)}）`);
    if (JSON.stringify(par.pool) !== JSON.stringify(POOL_IDS)) {
      throw new Error(`G3：par.pool 必须 ${JSON.stringify(POOL_IDS)}（拖动序；实得 ${JSON.stringify(par.pool)}）`);
    }
    if (typeof par.budgetMs !== "number" || !Number.isFinite(par.budgetMs) || par.budgetMs <= 0) {
      throw new Error(`G3：par.budgetMs 必须正数（实得 ${JSON.stringify(par.budgetMs)}）`);
    }
    if (par.earlyStop !== false) throw new Error(`G3：par.earlyStop 必须 false（parallelMinResults 省略＝快停关；实得 ${JSON.stringify(par.earlyStop)}）`);
    if (par.fusion !== "rrf") throw new Error(`G3：par.fusion 必须 "rrf"（实得 ${JSON.stringify(par.fusion)}）`);
    // hops 拖动序（PARA-007：并发完成时序不入记录）。
    const hopIds = (rec.hops ?? []).map((h) => h?.entryId);
    if (JSON.stringify(hopIds) !== JSON.stringify(POOL_IDS)) {
      throw new Error(`G3：hops 须按拖动序 ${JSON.stringify(POOL_IDS)}（实得 ${JSON.stringify(hopIds)}）`);
    }
    const hopCodes = (rec.hops ?? []).map((h) => h?.code);
    if (hopCodes.some((c) => c !== "OK")) throw new Error(`G3：场景一记录 hops 码须全 OK（实得 ${JSON.stringify(hopCodes)}）`);
    if (rec.end !== "OK") throw new Error(`G3：场景一记录终态须 OK（实得 ${JSON.stringify(rec.end)}）`);
    console.log(`[live-302] G3 par 原样 JSON：${JSON.stringify(par)}`);
    console.log(`[live-302] G3 记录面：end=${rec.end} ms=${rec.ms} hops 拖动序=${JSON.stringify(hopIds)} codes=${JSON.stringify(hopCodes)}`);
    // tail 为规格合法附加键（parallelMaxProviders=2 下第三条目入尾）——原样贴出，不设闸。
    if (par.tail !== undefined) console.log(`[live-302] G3 par.tail（规格合法附加键，原样）：${JSON.stringify(par.tail)}`);
    // 配置文件 grep 双证（宿主重发后的 cordis.patch.yml）。
    const text = readPatchText();
    const block = searchChainBlock(text);
    if (block === null) throw new Error("G3：cordis.patch.yml 无 search-chain 行块");
    if (!block.includes("302live 并行验收查询甲")) throw new Error("G3：配置文件 grep 未见场景一 q 标记（双证失败）");
    if (!block.includes("rrf") || !block.includes("earlyStop") || !block.includes("fusion")) {
      throw new Error("G3：配置文件 grep 未见 par 字段族（rrf/earlyStop/fusion；双证失败）");
    }
    if (live.documentPath !== null && live.documentPath !== path.join(PROFILE_DIR, "cordis.patch.yml")) {
      console.log(`[live-302] G3 注：宿主 documentPath=${live.documentPath}（≠ 预期 profile 路径，如实登记）`);
    } else {
      console.log(`[live-302] G3 documentPath 核对：${live.documentPath ?? "null"}＝profile cordis.patch.yml`);
    }
    console.log("[live-302] G3 配置文件 grep 双证：q 标记＋par 字段族在场");
  },
  // G4 记录面板徽标列「已取消」渲染在场（预置 PARA_CANCELLED 记录注入；只验渲染）。
  G4: async (ctx) => {
    const { cdp } = ctx;
    const badge = JSON.parse(
      await cdp.ev(
        `JSON.stringify((() => {
          const cards = [...document.querySelectorAll('[data-role="searchlog-aggregate"]')];
          for (const c of cards) {
            const badges = [...c.querySelectorAll(".sc-type-badge")].map((b) => (b.textContent || "").trim());
            const hit = badges.find((t) => t.startsWith("已取消"));
            if (hit) return { entryId: c.getAttribute("data-entry-id"), text: hit, badges };
          }
          return null;
        })())`,
      ),
    );
    if (!badge) throw new Error("G4：聚合卡「已取消」徽标不在场（预置 PARA_CANCELLED 记录渲染失败）");
    if (badge.text !== "已取消 1") throw new Error(`G4：「已取消」徽标须为「已取消 1」（预置单跳；实得 ${JSON.stringify(badge.text)}）`);
    console.log(`[live-302] G4 聚合卡徽标在场：entry=${badge.entryId} 徽标列=${JSON.stringify(badge.badges)}`);
    await ctx.shoot(`302-cancelled-badge-${ctx.theme}.png`, "04-cancelled-badge", "element", `[data-role="searchlog-aggregate"][data-entry-id="${ENTRY_B.id}"]`);
  },
  // G7 并行徽标真机锁＋auto 路由真跑格（#302 SRH-005 聚合行渠道列并行徽标追加注——fake 树
  // 测试台 test/para-badge-302.test.js 的真机补面；前提＝G1 已切 always 且 light 采证链已跑：
  // r1/r2/r3 三记录＋auto 场景编排层 bag 采证〔G7-scene〕）。三段证据：①既有 always 场景（r1）
  // 列表聚合行渠道列恰「并行」；②auto 真跑格——记录 par.mode="auto"＋pool≥2＋路由判定事件
  // （ruleId/poolSize）＋mock 窗内双渠道 CONNECT（并发出站时间戳证据）＋列表行恰「智能并行」；
  // ③无 par 记录（预置已取消样本）反向锁。auto 判定不符预期（被路由判串行）如实红着上报，
  // 不软化不硬凑词。
  G7: async (ctx) => {
    const { cdp, bag } = ctx;
    // ── ⓪ 采证链在场（G7-scene 编排段 bag 证据；缺失＝编排段失败，如实报错）──
    if (!bag.r3) throw new Error("G7：auto 场景 r3 结果缺失（G7-scene 编排段未执行或失败）");
    if (!bag.r3.ok) throw new Error(`G7：auto 场景 r3 搜索失败：${JSON.stringify(bag.r3.error ?? bag.r3)}`);
    if (!bag.autoScene || !bag.r3Live) throw new Error("G7：auto 场景采证面缺失（autoScene/r3Live）");
    // ── ① 记录面：par.mode="auto"＋pool≥2（par 全量明细承载＝SRH-001/PARA-007 留底面；活配置
    //     dump＝宿主原生 JSON 读面，与 G3 同源；详情卡零改动——本注不触详情任何字段）。──
    const rec = (bag.r3Live.config?.searchLog ?? []).find((r) => r?.q === QUERY_AUTO);
    if (!rec) throw new Error(`G7：searchLog 无 auto 场景记录（q=${QUERY_AUTO}；条数=${(bag.r3Live.config?.searchLog ?? []).length}）`);
    const par = rec.par;
    if (!par || typeof par !== "object") throw new Error(`G7：auto 场景记录无 par 字段（被路由判串行？判定事件见下；${JSON.stringify(rec).slice(0, 200)}）`);
    if (par.mode !== "auto") throw new Error(`G7：par.mode 必须 "auto"（实得 ${JSON.stringify(par.mode)}）`);
    if (!Array.isArray(par.pool) || par.pool.length < 2) throw new Error(`G7：par.pool 必须 ≥2 渠道（实得 ${JSON.stringify(par.pool)}）`);
    if (rec.end !== "OK") throw new Error(`G7：auto 场景记录终态须 OK（实得 ${JSON.stringify(rec.end)}）`);
    console.log(`[live-302] G7 auto 记录 par 原样 JSON：${JSON.stringify(par)}`);
    // ── ② 路由判定（ruleId/hits 采证双源）：
    //     源一＝PARA-002 纯函数单源——classifyAutoRoute(QUERY_AUTO)（src/parallel-route.js，
    //     宿主决策同款模块；hits=[ruleId] 单元素冻结数组）。源二＝live 行为证据（par.mode=
    //     "auto" 实体化＋双渠道 CONNECT——下方 ①③ 段；串行首成功即 return→exa 零 CONNECT）。
    //     宿主日志 info 事件可得时交叉核对；不可得时如实登记（run 实跑实证：宿主无文件日志面
    //     ——npx stdout 仅 web URL 行、~/logs/startup-*.log 仅启动失败诊断写入），不以纯函数
    //     判定替代行为证据——行为证据缺席照样红。──
    const expectedDecision = classifyAutoRoute(QUERY_AUTO);
    console.log(`[live-302] G7 PARA-002 纯函数判定（规则表单源 v${PARA_ROUTE_VERSION}）：route=${expectedDecision.route} ruleId=${JSON.stringify(expectedDecision.ruleId)} hits=${JSON.stringify(expectedDecision.hits)}`);
    if (expectedDecision.route !== "parallel") {
      throw new Error(`G7：PARA-002 纯函数对 QUERY_AUTO 判 serial（ruleId=${JSON.stringify(expectedDecision.ruleId)}）——查询未命中信号词表，任务书期望不符；如实红着上报，不软化不硬凑词`);
    }
    const routeEv = bag.autoRouteEvent;
    if (routeEv?.found) {
      if (routeEv.mode !== expectedDecision.route || routeEv.ruleId !== expectedDecision.ruleId) {
        throw new Error(`G7：宿主日志判定事件与 PARA-002 纯函数判定不一致（日志 mode=${JSON.stringify(routeEv.mode)} ruleId=${JSON.stringify(routeEv.ruleId)} vs 纯函数 route=${expectedDecision.route} ruleId=${expectedDecision.ruleId}；line=${JSON.stringify(routeEv.line)}）`);
      }
      if (!(Number(routeEv.poolSize) >= 2)) throw new Error(`G7：路由判定 poolSize 须 ≥2（实得 ${JSON.stringify(routeEv.poolSize)}；line=${JSON.stringify(routeEv.line)}）`);
      console.log(`[live-302] G7 路由判定事件（宿主日志）：mode=${routeEv.mode} ruleId=${JSON.stringify(routeEv.ruleId)} poolSize=${routeEv.poolSize}——与纯函数判定一致；原行=${routeEv.line}`);
    } else {
      console.log(`[live-302] G7 注：宿主日志 info 事件面不可得（${routeEv?.error ?? "抽取失败"}）——判定证据＝PARA-002 纯函数单源＋live 行为证据（par.mode="auto"＋双渠道 CONNECT）双源如实登记`);
    }
    // ── ③ 并发出站：mock 窗内双渠道 CONNECT＋时间戳差。并行＝同调度批次发出（search.js
    //     runParallelSearch）；串行首成功即 return built（search.js 串行环）→exa CONNECT 零——
    //     双渠道在场本身即并行判据；差值上界 2000ms＝事件循环/GC 容差（回环 CONNECT 常态差
    //     <100ms），超限＝非并发形，如实红。r3 出站证据＝mock 窗内计数（与 G6 主判据同纪律；
    //     lsof 采样窗覆盖 r1/r2 光程，r3 派发机器与 r1/r2 全同——同一条目 proxy→mock 链）。──
    const win = bag.autoScene.connectsWindow ?? [];
    const conTavily = win.filter((c) => String(c.target ?? "").startsWith(`${HOST_TAVILY}:`));
    const conExa = win.filter((c) => String(c.target ?? "").startsWith(`${HOST_EXA}:`));
    if (conTavily.length < 1 || conExa.length < 1) {
      throw new Error(`G7：mock 窗内缺双渠道 CONNECT（tavily=${conTavily.length} exa=${conExa.length}；窗内 CONNECT 共 ${win.length} 条；窗=[${bag.autoScene.windowStart},${bag.autoScene.windowEnd}]；串行签名＝exa 零——auto 判定串行或池<2，如实红着上报）`);
    }
    const tsDelta = Math.abs(conExa[0].ts - conTavily[0].ts);
    if (!(tsDelta <= 2000)) {
      throw new Error(`G7：双渠道 CONNECT 时间戳差 ${tsDelta}ms 超并行形上界 2000ms（tavily ts=${conTavily[0].ts} exa ts=${conExa[0].ts}——非同批 dispatch，如实红）`);
    }
    console.log(`[live-302] G7 并发出站证据：窗内 CONNECT tavily×${conTavily.length}(ts=${conTavily[0].ts}) exa×${conExa.length}(ts=${conExa[0].ts}) 差=${tsDelta}ms；窗内 CONNECT 总数=${win.length}`);
    // ── ④ 列表行渠道列徽标硬断言（真实 DOM 面；视图应在调用记录列表态——编排段⑧留开）。──
    await cdp.waitFor(`!!document.querySelector('[data-role="searchlog-view"] [data-role="searchlog-list"]')`, "调用记录列表态（G7 DOM 断言前提）", 15_000);
    const probes = {
      always: JSON.parse(await cdp.ev(probeRowChannelExpr(QUERY_1))),
      auto: JSON.parse(await cdp.ev(probeRowChannelExpr(QUERY_AUTO))),
      noPar: JSON.parse(await cdp.ev(probeRowChannelExpr(BENCH_CANCELLED_LOG.q))),
    };
    const badgeShape = (p, label) => {
      if (!p.found) throw new Error(`G7：${label} 聚合行缺失（查询寻址失败）`);
      if (p.cellCount !== 5) throw new Error(`G7：${label} 行五列结构漂移（实得 ${p.cellCount} 列——#295 A6 契约零漂移）`);
      if (Math.abs((p.cellWidth ?? NaN) - 110) > 0.51) throw new Error(`G7：${label} 渠道列宽漂移（实得 ${p.cellWidth}px；期望 110px 定宽——SEARCH_LOG_PROVIDER_STYLE 真机面）`);
      if (p.badges.length !== 1) throw new Error(`G7：${label} 渠道列须恰 1 枚徽标节点（实得 ${p.badges.length}——badge 家族形制）`);
      if (p.badges[0].className !== p.kindBadgeClass) throw new Error(`G7：${label} 徽标 className 与同行「搜索」kind-badge 声明面不同款（实得 ${JSON.stringify(p.badges[0].className)} vs ${JSON.stringify(p.kindBadgeClass)}）`);
      if (p.hasFinalProviderAttr !== false) throw new Error(`G7：${label} 渠道列不得设 data-final-provider（实得 ${JSON.stringify(p.finalProviderAttr)}——裁决：渠道明细以详情浮层逐跳表为准）`);
    };
    // always 态（既有场景断言补充——r1 记录 par.mode="always"）：渠道列恰「并行」。
    const pa = probes.always;
    badgeShape(pa, "always 态（r1）");
    if (pa.text !== "并行") throw new Error(`G7：always 态渠道列渲染文本须恰「并行」（实得 ${JSON.stringify(pa.text)}）`);
    if (pa.badges[0].text !== "并行") throw new Error(`G7：always 态徽标文本须恰「并行」（实得 ${JSON.stringify(pa.badges[0].text)}）`);
    for (const name of [ENTRY_A.name, ENTRY_B.name]) {
      if (pa.rowText.includes(name)) throw new Error(`G7：always 态行面零单渠道名「${name}」——渠道明细以详情为准（SRH-005 徽标注）`);
    }
    // auto 态（真跑格）：渠道列恰「智能并行」。
    const pauto = probes.auto;
    badgeShape(pauto, "auto 态（r3）");
    if (pauto.text !== "智能并行") throw new Error(`G7：auto 态渠道列渲染文本须恰「智能并行」（实得 ${JSON.stringify(pauto.text)}）`);
    if (pauto.badges[0].text !== "智能并行") throw new Error(`G7：auto 态徽标文本须恰「智能并行」（实得 ${JSON.stringify(pauto.badges[0].text)}）`);
    for (const name of [ENTRY_A.name, ENTRY_B.name]) {
      if (pauto.rowText.includes(name)) throw new Error(`G7：auto 态行面零单渠道名「${name}」（同上）`);
    }
    // 反向锁（无 par 记录——预置已取消样本）：渠道列照旧（末 OK 跳条目名）＋data-final-provider
    // 在场＋零徽标节点＋行面零冻结字面（para-badge-302 ③ 反向钉的真机面）。
    const pn = probes.noPar;
    if (!pn.found) throw new Error("G7：无 par 记录（预置已取消样本）聚合行缺失");
    if (pn.hasFinalProviderAttr !== true || pn.finalProviderAttr !== ENTRY_A.name) throw new Error(`G7：无 par 记录渠道列应照旧（data-final-provider=${JSON.stringify(pn.finalProviderAttr)}；期望 ${JSON.stringify(ENTRY_A.name)}＝末 OK 跳条目名）`);
    if (pn.text !== ENTRY_A.name) throw new Error(`G7：无 par 记录渠道列文本应照旧（实得 ${JSON.stringify(pn.text)}）`);
    if (pn.badges.length !== 0) throw new Error(`G7：无 par 行渠道列零徽标节点（反向节点钉；实得 ${pn.badges.length}）`);
    for (const frozen of ["智能并行", "并行"]) {
      if (pn.rowText.includes(frozen)) throw new Error(`G7：无 par 行面零产生冻结字面「${frozen}」（反向字面钉）`);
    }
    console.log(`[live-302] G7 渠道列探针：always 态 text=${JSON.stringify(pa.text)} badge=${JSON.stringify(pa.badges[0])} attr=${pa.hasFinalProviderAttr} 宽=${pa.cellWidth}｜auto 态 text=${JSON.stringify(pauto.text)} badge=${JSON.stringify(pauto.badges[0])} attr=${pauto.hasFinalProviderAttr} 宽=${pauto.cellWidth}｜无 par text=${JSON.stringify(pn.text)} badges=${pn.badges.length} attr=${JSON.stringify(pn.finalProviderAttr)}`);
    // ── ⑤ 两态徽标截图（列表行「并行」/「智能并行」——任务书采证面；元素裁剪图）。──
    const rid1 = await cdp.ev(rowSelForQuery(QUERY_1));
    const rid3 = await cdp.ev(rowSelForQuery(QUERY_AUTO));
    if (!rid1 || !rid3) throw new Error(`G7：行 record-id 缺失（rid1=${JSON.stringify(rid1)} rid3=${JSON.stringify(rid3)}）`);
    await ctx.shoot(`302-para-badge-always-row-${ctx.theme}.png`, "08-para-badge-always-row", "element", `[data-role="searchlog-row"][data-record-id="${rid1}"]`);
    await ctx.shoot(`302-para-badge-auto-row-${ctx.theme}.png`, "09-para-badge-auto-row", "element", `[data-role="searchlog-row"][data-record-id="${rid3}"]`);
    bag.g7Summary = `always 态列表行恰「并行」＋auto 真跑格 ruleId=${expectedDecision.ruleId}（hits=${JSON.stringify(expectedDecision.hits)}；PARA-002 纯函数单源${routeEv?.found ? "＋宿主日志事件一致" : "；宿主日志面不可得如实登记"}）/pool=${par.pool.length}/并发出站 CONNECT 差=${tsDelta}ms/列表行恰「智能并行」＋无 par 反向锁绿`;
  },
};

// select 值轮询（真实键盘路径后的状态收敛确认）。
async function pollValue(cdp, want, timeoutMs) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = await cdp.ev(`document.querySelector("#sc-parallel-select")?.value ?? null`);
    if (v === want) return true;
    await wait(250);
  }
  return false;
}

// ─── 并行模式 UI 切换（#302 徽标真跑格随动；G1 ③段 Tier 纪律泛化——want="auto"/"always"）──
// 路径纪律如实（G1 ③段同源）：Tier1 真实键盘（可信点击聚焦＋ArrowUp×1——现值 always 上一档即
// auto；headless 原生 select 选项面对 CDP 合成事件不可达——G1 四序列＋滚轮实证，Tier1 常态不达）
// →Tier2 DOM 置值＋冒泡 change（React onChange 消费；commit→mutate→宿主写盘链路 100% 真实）
// →Tier3 CDP DOM.setValue。真判据＝profile 配置 parallel:"<want>" 落盘（patchParallelValue 剥
// 引号比对）；select DOM 值不作判据（React 受控重渲打回——G1 实跑实证）。
async function switchParallelViaUi(cdp, want) {
  await cdp.ev(`(() => { const el = document.querySelector("#sc-parallel-select"); if (!el) return false; el.scrollIntoView({ block: "center" }); return true; })()`);
  const pt = await cdp.rectOf(`document.querySelector("#sc-parallel-select")`);
  if (!pt) throw new Error(`并行下拉不可点（rect 缺失）——无法切 ${want}`);
  await cdp.trustedClick(pt); // 真实鼠标事件（聚焦）
  await wait(300);
  const pollPersisted = async (ms) => {
    const t1 = Date.now();
    let persisted = { blockFound: false, keyFound: false, value: null };
    while (Date.now() - t1 < ms) {
      persisted = patchParallelValue(readPatchText());
      if (persisted.keyFound && persisted.value === want) return persisted;
      await wait(400);
    }
    return persisted;
  };
  const isPersisted = (p) => p.keyFound && p.value === want;
  let via = "trustedKeyboard（可信点击＋ArrowUp×1）";
  await cdp.trustedArrow("ArrowUp", 38);
  let persisted = await pollPersisted(6000);
  if (!isPersisted(persisted)) {
    via = "domChange（如实登记：headless 原生 select 选项面 CDP 合成事件不可达——G1 四序列＋滚轮实证；React onChange 消费冒泡 change，落盘链路全真实）";
    for (let attempt = 1; attempt <= 3; attempt++) {
      await cdp.ev(`(() => {
        const sel = document.querySelector("#sc-parallel-select");
        if (!sel) return;
        sel.value = ${JSON.stringify(want)};
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
      persisted = await pollPersisted(6000);
      if (isPersisted(persisted)) break;
    }
  }
  if (!isPersisted(persisted)) {
    via += "＋cdpDomSetValue（Tier3：Chrome 原生置值＋change 派发）";
    try {
      await cdp.send("DOM.enable");
      const doc = await cdp.send("DOM.getDocument");
      const q = await cdp.send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#sc-parallel-select" });
      await cdp.send("DOM.setValue", { nodeId: q.nodeId, value: want });
      persisted = await pollPersisted(8000);
    } catch {}
  }
  if (!persisted.blockFound || !isPersisted(persisted)) {
    throw new Error(`parallel 落盘确认失败——键实得 ${JSON.stringify(persisted)}（期望 value="${want}"）；路径=${via}`);
  }
  return { via, persisted };
}

// ─── 调用记录视图导航＋行定位（承 286 L772-787 入口链改造）─────────────────────────────────
async function openSearchLogView(cdp) {
  const entryLabel = await cdp.ev(`document.querySelector('[data-role="searchlog-open"]')?.textContent?.trim() ?? null`);
  if (entryLabel !== "调用记录") throw new Error(`入口文案必须为「调用记录」（实得 ${JSON.stringify(entryLabel)}）`);
  await cdp.ev(`document.querySelector('[data-role="searchlog-open"]')?.scrollIntoView({ block: "center" })`);
  await cdp.clickAndWait(
    `document.querySelector('[data-role="searchlog-open"]')`,
    `!!document.querySelector('[data-role="searchlog-view"]') && !!document.querySelector('[data-role="searchlog-section"]')`,
    "调用记录视图打开（整页替换设置视图）",
    { settle: 500 },
  );
  const viewTitle = await cdp.ev(`document.querySelector('[data-role="searchlog-title"]')?.textContent?.trim() ?? null`);
  if (viewTitle !== "调用记录") throw new Error(`视图标题必须为「调用记录」（实得 ${JSON.stringify(viewTitle)}）`);
}

const rowSelForQuery = (q) =>
  `[...document.querySelectorAll('[data-role="searchlog-view"] [data-role="searchlog-row"][data-log-kind="search"]')].find((r) => (r.textContent || "").includes(${JSON.stringify(q)}))?.getAttribute("data-record-id") ?? null`;

// ─── 聚合行渠道列探针（#302 徽标真跑格；真实 DOM 面——fake 树测试台 test/para-badge-302.test.js
// 的真机补面）。字段面：五列结构（row.children）、渠道列（第三列）文本/rect 宽/
// data-final-provider 在场/.sc-type-badge 徽标节点/同行 kind-badge className 比对基准/行面全文
//（零单渠道名与反向字面钉证据面）。判据来源＝SRH-005 徽标注（spec 单一来源；行级定位零
// data-role 假设——渠道列＝行第三子元素，#295 A6 五列锚点）。
const probeRowChannelExpr = (q) => `JSON.stringify((() => {
  const row = [...document.querySelectorAll('[data-role="searchlog-view"] [data-role="searchlog-row"][data-log-kind="search"]')].find((r) => (r.textContent || "").includes(${JSON.stringify(q)}));
  if (!row) return { found: false };
  const cells = [...row.children];
  const cell = cells[2];
  const kind = row.querySelector('[data-role="searchlog-kind-badge"]');
  const rect = cell ? cell.getBoundingClientRect() : null;
  return {
    found: true,
    cellCount: cells.length,
    cellWidth: rect ? Math.round(rect.width * 100) / 100 : null,
    text: cell ? (cell.textContent || "").trim() : null,
    hasFinalProviderAttr: cell ? cell.hasAttribute("data-final-provider") : null,
    finalProviderAttr: cell ? cell.getAttribute("data-final-provider") : null,
    badges: cell ? [...cell.querySelectorAll(".sc-type-badge")].map((b) => ({ text: (b.textContent || "").trim(), className: b.className })) : [],
    kindBadgeClass: kind ? kind.className : null,
    rowText: (row.textContent || "").trim(),
  };
})())`;

// ─── auto 路由判定事件抽取（#302 徽标真跑格采证面）────────────────────────────────────────
// search.js PARA-002 info 事件「search-chain auto 路由判定」{parallel,mode,ruleId,poolSize}
//（无查询词、无凭据——与 FB-003 起点对齐事件同纪律）。宿主日志行形为宿主侧包装（本轮首张
// 真机抽取面——宽松抽取：标记行→逐字段正则；抽取失败原行随错误如实入诊断）。ruleId/hits
// 采证面：hits=[ruleId] 单元素冻结数组（parallel-route.js decision() 键集封闭），日志携
// ruleId 即 hits 唯一元素。
function scanAutoRouteEvent(logFiles) {
  for (const f of logFiles) {
    let text = "";
    try {
      text = readFileSync(f, "utf8");
    } catch {
      continue;
    }
    const line = text.split("\n").find((l) => l.includes("auto 路由判定"));
    if (!line) continue;
    const pick = (key) => {
      const m = line.match(new RegExp(`["']?${key}["']?\\s*[:=]\\s*("(?:[^"\\\\]|\\\\.)*"|[^,}\\s]+)`));
      if (!m) return null;
      try {
        return JSON.parse(m[1]);
      } catch {
        return m[1].replace(/^["']|["']$/g, "");
      }
    };
    return { found: true, file: path.basename(f), line: line.trim().slice(0, 500), parallel: pick("parallel"), mode: pick("mode"), ruleId: pick("ruleId"), poolSize: pick("poolSize") };
  }
  return { found: false, error: "宿主日志（light stdout/stderr）无「search-chain auto 路由判定」事件行" };
}

// 调用记录视图刷新（真实用户路径：视图「刷新」钮＝refreshSearchLog＝load(true) 重读配置——
// run6/run7 实证：视图为面板模型快照，配置落盘后不点刷新永不见新记录）。
async function refreshSearchLogView(cdp) {
  await cdp.ev(`document.querySelector('[data-role="searchlog-refresh"]')?.scrollIntoView({ block: "center" })`);
  const pt = await cdp.rectOf(`document.querySelector('[data-role="searchlog-refresh"]')`);
  if (!pt) throw new Error("调用记录「刷新」钮缺失（rect 缺失）");
  await cdp.trustedClick(pt);
  await wait(600);
}

// 记录落盘等待（run6 实跑教训：store 队列→宿主 edit→写盘有异步滞后 ≤3s；面板视图挂载读快照，
// 抢跑打开必见旧态）。真判据＝patch 文件内该 q 记录在场，超时如实抛（区分「记录未持久化」与
// 「视图快照旧」两类根因）。
async function waitForPatchRecord(q, timeoutMs = 20_000) {
  const t0 = Date.now();
  let text = "";
  while (Date.now() - t0 < timeoutMs) {
    text = readPatchText();
    if (text.includes(q)) return true;
    await wait(400);
  }
  throw new Error(`记录 ${timeoutMs}ms 未落盘（q=${JSON.stringify(q.slice(0, 40))}…）；patch 文件 search-chain 段=${(searchChainBlock(text) ?? "缺席").slice(0, 300)}`);
}

async function openRowDetail(cdp, recordId) {
  await cdp.clickAndWait(
    `document.querySelector('[data-role="searchlog-view"] [data-role="searchlog-detail"][data-record-id="${recordId}"]')`,
    `!!document.querySelector('[data-role="searchlog-detail-panel"]') && !!document.querySelector('[data-role="searchlog-detail-backdrop"]')`,
    "详情浮层＋遮罩在场",
    { settle: 300 },
  );
}
async function closeRowDetail(cdp) {
  await cdp.trustedEscape();
  await cdp.waitFor(`!document.querySelector('[data-role="searchlog-detail-panel"]')`, "详情浮层收起");
}

// ─── 返回设置视图（条件式；#302 G7 随动）——调用记录视图在场才点「← 返回」，缺席＝已在设置
// 视图（采证链中途失败后的状态如实承接，不假设视图态）。
async function backToSettingsIfInView(cdp, label) {
  const inView = await cdp.ev(`!!document.querySelector('[data-role="searchlog-back"]')`);
  if (!inView) {
    console.log(`[live-302] ${label}：调用记录视图不在场（已在设置视图或别态），跳过返回点击`);
    return false;
  }
  await cdp.clickAndWait(
    `document.querySelector('[data-role="searchlog-back"]')`,
    `!!document.querySelector('[data-role="parallel-rows"]')`,
    `${label}（返回设置视图）`,
    { settle: 400 },
  );
  return true;
}

// ─── UI 状态普查（诊断面；#302 G7 随动）——闸面失败时 DOM 状态快照（dark G1 帮助钮缺失/
// searchlog-open null 根因排查面）。零断言语义，纯采证；失败入诊断日志不改判定。
const UI_CENSUS_EXPR = `JSON.stringify((() => {
  const q = (s) => !!document.querySelector(s);
  const err = document.querySelector('[data-role="save-error"]');
  const nav = performance.getEntriesByType?.("navigation")?.[0] ?? null;
  return {
    readyState: document.readyState,
    url: location.href.slice(0, 60),
    navType: nav?.type ?? null,
    navStartAgoMs: nav ? Math.round(performance.now()) : null,
    bootMark: typeof window.__DSH_BOOT__ !== "undefined",
    settingsModal: q('[data-shortcut-modal="settings"]'),
    modalCount: document.querySelectorAll("[data-shortcut-modal]").length,
    parallelRows: q('[data-role="parallel-rows"]'),
    parallelSelect: q("#sc-parallel-select"),
    parallelHelpBtn: q('[data-role="parallel-help"]'),
    parallelMaxSelect: q('[data-field="parallelMaxProviders"]'),
    searchlogOpen: q('[data-role="searchlog-open"]'),
    searchlogView: q('[data-role="searchlog-view"]'),
    saveError: err ? (err.textContent || "").trim().slice(0, 120) : null,
    bodyChildren: document.body?.children?.length ?? 0,
  };
})())`;
async function dumpUiCensus(cdp, label) {
  try {
    console.error(`[live-302] 诊断(${label}) UI 状态普查：${await cdp.ev(UI_CENSUS_EXPR)}`);
  } catch (e) {
    console.error(`[live-302] 诊断(${label}) UI 状态普查异常：${e?.message ?? e}`);
  }
}

// ─── lsof 出站采样（G6 辅助；宿主 node pid 取自伴生插件 status）────────────────────────────
// run1 归因教训：本采样器在 r1 之后才起动、且把宿主启动期既有长连接（宿主自身账号/平台通道，
// 如 platform.deepseek.com——反向 DNS 实证 60.204.2.5 落华为云 WAF 池＝宿主基础设施、非被测插件
// 供应商出站面）误计为「光程中出站」＝错误归因 FAIL。改造（非软化）：①远端全址登记 ip:port
// （归因面）；②触发搜索前快照基线，判据＝窗内**新增**非回环远端（插件供应商出站必须全走 mock，
// 任何新增非回环即违例——增量语义不弱于全量：全量中既有连接不再冒名，新连接一个不漏）；基线层
// 如实登记不吞。基线未采到时保守用全量判。
function remoteHostOf(addr) {
  if (addr.startsWith("[")) {
    const j = addr.indexOf("]");
    return j >= 0 ? addr.slice(0, j + 1) : addr;
  }
  const i = addr.lastIndexOf(":");
  return i >= 0 ? addr.slice(0, i) : addr;
}
function startLsofSampler(pid) {
  const remotes = new Set();
  let baseline = null;
  let available = true;
  const sampleOnce = () => {
    try {
      const out = execFileSync("lsof", ["-nP", "-i", "TCP", "-a", "-p", String(pid)], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      for (const line of out.split("\n")) {
        const i = line.indexOf("->");
        if (i < 0) continue;
        const addr = line.slice(i + 2).trim().split(/\s+/)[0] ?? "";
        if (addr) remotes.add(addr);
      }
    } catch (e) {
      available = false; // lsof 缺席/失败：如实降级（G6 主判据＝mock 计数＋宿主日志扫描）
    }
  };
  const timer = setInterval(sampleOnce, 1500);
  return {
    remotes,
    // 基线快照：触发搜索前立即采一次（启动期既有长连接入此层）。
    snapshotBaseline: () => {
      sampleOnce();
      baseline = new Set(remotes);
    },
    baselineList: () => (baseline ? [...baseline] : null),
    // 窗内新增（基线排除）；无基线＝全量（保守严判）。
    freshList: () => (baseline ? [...remotes].filter((r) => !baseline.has(r)) : [...remotes]),
    isAvailable: () => available,
    stop: () => clearInterval(timer),
  };
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0", "*"]);
function scanHostLogsForEgress(logFiles) {
  const hits = [];
  for (const f of logFiles) {
    let text = "";
    try {
      text = readFileSync(f, "utf8");
    } catch {
      continue;
    }
    for (const m of text.matchAll(/https?:\/\/[^\s"'`()<>[\]]+/g)) {
      const url = m[0];
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        host = "";
      }
      if (!LOOPBACK_HOSTS.has(host)) hits.push({ file: path.basename(f), url, host });
    }
  }
  return hits;
}

// ─── 主题编排（承 286 L725-856 改造：light＝G1 切换＋G2/G3/G4 采证；dark＝持久回显＋采证）──
async function runThemePass({ theme, mock, certs, bag, kernel, switchMode, logTag }) {
  const cdpPort = await pickPort();
  const chromeDir = mkdtempSync(path.join(os.tmpdir(), `live-302-chrome-${theme}-`));
  tmpDirs.push(chromeDir);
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
  const inst = await bootInstance(certs, logTag);
  let cdp = null;
  try {
    cdp = await connectCdp(cdpPort);
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: inst.url });
    await cdp.waitFor(`typeof window.__DSH_BOOT__ !== "undefined" && document.readyState === "complete"`, "GUI boot");
    // #302 G7 随动（dark 段失败隔离诊断）：设置打开链失败→UI 状态普查＋现场截图入日志/盘
    // （零断言语义），再如实重抛。
    try {
      await openQianfanSettings(cdp);
    } catch (e) {
      console.error(`[live-302] ${theme} 设置打开链失败：${e?.message ?? e}`);
      await dumpUiCensus(cdp, `${theme}-settings-open`);
      try {
        const failPng = path.join(OUT_DIR, `302-settings-open-fail-${theme}.png`);
        await shootViewport(cdp, failPng);
        console.error(`[live-302] ${theme} 设置打开失败现场截图落盘：${failPng}`);
      } catch (se) {
        console.error(`[live-302] ${theme} 设置打开失败截图不可得：${se?.message ?? se}`);
      }
      throw e;
    }
    const shoot = async (name, section, mode, selector) => {
      const file = path.join(OUT_DIR, name);
      if (mode === "viewport") await shootViewport(cdp, file);
      else if (mode === "element") await shootElement(cdp, file, selector);
      else throw new Error(`未知出图模式：${mode}`);
      bag.shots.push({ theme, section, file });
    };
    const ctx = { cdp, theme, mock, bag, shoot, switchMode };
    // detailFn（#302 G7 随动）：可选取证据面摘要入矩阵（G7 汇总行携带 ruleId/并发差/列表行文本
    // ——矩阵自含证据）；缺省维持原「断言通过」通详。
    const runGate = async (id, fn, detailFn) => {
      if (!gateSelected(id)) return;
      try {
        await fn(ctx);
        bag.matrix.push({ id, theme, status: "PASS", detail: detailFn ? detailFn() : "断言通过（实测值见 stdout）" });
        console.log(`[live-302] ${id}[${theme}] PASS`);
      } catch (e) {
        bag.matrix.push({ id, theme, status: "FAIL", detail: e?.message ?? String(e) });
        console.error(`[live-302] ${id}[${theme}] FAIL：${e?.message ?? e}`);
        // 失败诊断面（#302 G7 随动）：UI 状态普查＋现场截图入日志/盘（零断言语义——根因排查
        // 采证；截图不入 bag.shots——G5 计数语义不变）。
        await dumpUiCensus(ctx.cdp, `${id}[${theme}]`);
        try {
          const failPng = path.join(OUT_DIR, `302-gate-fail-${id}-${theme}.png`);
          await shootViewport(ctx.cdp, failPng);
          console.error(`[live-302] ${id}[${theme}] 失败现场截图落盘：${failPng}`);
        } catch (se) {
          console.error(`[live-302] ${id}[${theme}] 失败截图不可得：${se?.message ?? se}`);
        }
      }
    };
    await runGate("G1", () => GATES.G1(ctx));
    if (theme === "dark") {
      // dark 采证③（G5 dark ≥3 第三张）：调用记录视图（dark 文件携带光程落盘的 3 条记录——
      // 跨主题持久面证据）。采证失败不阻断（G5 计数如实）。
      try {
        await openSearchLogView(cdp);
        await refreshSearchLogView(cdp);
        await wait(800);
        await ctx.shoot(`302-searchlog-${theme}.png`, "06-searchlog-view-dark", "viewport");
      } catch (e) {
        console.error(`[live-302] dark 调用记录采证失败（G5 计数如实）：${e?.message ?? e}`);
      }
    }
    if (theme === "light") {
      // ── G2/G3 采证流（无论闸面选中与否均执行：伴生插件真实搜索两次＋面板双证）──────────
      // 早探（非致命）：挂载状态如实早暴露——失败不阻断（waitTriggerReady 终判＋全量诊断）。
      {
        const t0 = Date.now();
        let last = "缺席";
        while (Date.now() - t0 < 20_000) {
          try {
            last = readFileSync(STATUS_FILE, "utf8");
            if (JSON.parse(last).providers?.includes("search-chain")) {
              console.log(`[live-302] 伴生插件早探就绪：${last.slice(0, 140)}`);
              last = null;
              break;
            }
          } catch {}
          await wait(400);
        }
        if (last !== null) console.error(`[live-302] 早探 20s 未就绪：status=${last}`);
      }
      await waitTriggerReady(90_000, { logFiles: [inst.outLog, inst.errLog] });
      const st0 = await mockState(mock);
      bag.exaBefore = st0.requests.filter((q) => q.host === HOST_EXA).length;
      // 宿主 node pid（伴生插件 status）→ lsof 采样窗口覆盖两场景。run1 归因教训：起动提前到
      // 触发前＋基线快照（启动期宿主既有长连接入基线层，不再冒名「光程出站」），G6 判据＝窗内
      // 新增非回环远端（插件供应商出站必须全走 mock——增量语义不弱于全量：新连接一个不漏）。
      let sampler = null;
      try {
        const st = JSON.parse(readFileSync(STATUS_FILE, "utf8"));
        if (typeof st.pid === "number") {
          sampler = startLsofSampler(st.pid);
          sampler.snapshotBaseline();
        }
      } catch {}
      // 场景一：双渠道成功。
      writeRequests([{ id: "r1", query: QUERY_1, maxResults: 8 }]);
      bag.r1 = await waitResult("r1");
      // 面板双证①：r1 行＋详情。
      try {
        await waitForPatchRecord(QUERY_1);
        await openSearchLogView(cdp);
        await refreshSearchLogView(cdp);
        await cdp.waitFor(
          `(() => { const r = ${rowSelForQuery(QUERY_1)}; return !!r; })()`,
          "调用记录视图内场景一行在场",
          15_000,
        );
        const rid1 = await cdp.ev(rowSelForQuery(QUERY_1));
        await openRowDetail(cdp, rid1);
        await shoot(`302-searchlog-r1-detail-${theme}.png`, "05-searchlog-r1-detail", "viewport");
        await closeRowDetail(cdp);
        // #302 徽标真跑格（既有 always 场景断言补充，SRH-005 徽标注）：r1 记录（par.mode="always"）
        // 列表聚合行渠道列探针——触发时点采证（硬断言在 G7 闸：文本恰「并行」＋徽标家族＋
        // data-final-provider 不设＋五列/110px 零漂移＋行面零单渠道名）。
        const probeAlways = JSON.parse(await cdp.ev(probeRowChannelExpr(QUERY_1)));
        bag.alwaysRowProbeAtR1 = probeAlways;
        console.log(`[live-302] G7 采证 always 态（r1 触发时点）渠道列：text=${JSON.stringify(probeAlways.text)} badges=${JSON.stringify(probeAlways.badges)} hasFinalProviderAttr=${probeAlways.hasFinalProviderAttr} cellWidth=${probeAlways.cellWidth}`);
      } catch (e) {
        bag.matrix.push({ id: "G2-panel", theme, status: "FAIL", detail: `场景一面板采证失败：${e?.message ?? e}` });
      }
      // 场景二：切 exa 失败腿→搜索→首行断言素材。
      await mockControl(mock, HOST_EXA, true);
      writeRequests([
        { id: "r1", query: QUERY_1, maxResults: 8 },
        { id: "r2", query: QUERY_2, maxResults: 8 },
      ]);
      bag.r2 = await waitResult("r2");
      if (sampler) {
        sampler.stop();
        bag.lsofRemotes = [...sampler.remotes];
        bag.lsofBaseline = sampler.baselineList();
        bag.lsofFresh = sampler.freshList();
        bag.lsofAvailable = sampler.isAvailable();
      }
      // 面板双证②：场景二整页（聚合卡「已取消」＋r2 行同屏）。
      try {
        await waitForPatchRecord(QUERY_2);
        // 视图为面板模型快照（run7 实证：关视图重开也不重载模型）——点「刷新」钮（真实用户路径）
        // 经 load(true) 重读配置。
        await refreshSearchLogView(cdp);
        await cdp.waitFor(
          `(() => { const r = ${rowSelForQuery(QUERY_2)}; return !!r; })()`,
          "调用记录视图内场景二行在场",
          15_000,
        );
        await shoot(`302-searchlog-${theme}.png`, "06-searchlog-view", "viewport");
        const rid2 = await cdp.ev(rowSelForQuery(QUERY_2));
        await openRowDetail(cdp, rid2);
        await shoot(`302-searchlog-r2-detail-${theme}.png`, "07-searchlog-r2-detail", "viewport");
        await closeRowDetail(cdp);
      } catch (e) {
        bag.matrix.push({ id: "G2-panel", theme, status: "FAIL", detail: `场景二面板采证失败：${e?.message ?? e}` });
      }
      await runGate("G2", () => GATES.G2(ctx));
      await runGate("G3", () => GATES.G3(ctx));
      await runGate("G4", () => GATES.G4(ctx));
      // ── #302 徽标真跑格（G7 采证流）：auto 真跑格＋两态锁 ────────────────────────────────
      // 时序纪律：G1 切 always→r1/r2 采证（always 态）→G7 auto 段：返回设置视图（条件式，
      // 采证链中途失败后状态如实承接）→切 auto（G1 ③段 Tier 纪律泛化 switchParallelViaUi——
      // domChange→真实写盘链路，select 点击不可达为 G1 实证老坑）→r3 真实触发（宿主
      // ctx.web.search）→采证→切回 always。auto 判定不符预期如实红着上报（G7）。
      // 失败隔离（lead 裁决续单 c）：本段无论怎么红不级联污染 dark——切回失败时主流程 dark
      // 写盘侧文件手术强制 parallel=always（隔离杠杆，落盘面其余零触碰；G7-restore 红照红）。
      try {
        await backToSettingsIfInView(cdp, "G7 auto 段返回设置视图");
        const swAuto = await switchParallelViaUi(cdp, "auto");
        console.log(`[live-302] G7 auto 切换完成：always→auto；路径=${swAuto.via}；落盘确认通过`);
        // 场景二失败腿复位（exa 500→健康）：r3 auto 格双渠道成功形（与场景一同基线——mock
        // 控制面为脚本自有杠杆，复位＝回初始装配态，非软化）。
        await mockControl(mock, HOST_EXA, false);
        const stBefore = await mockState(mock);
        bag.autoScene = { windowStart: Date.now(), connectsBefore: stBefore.connects.length, connectsWindow: [] };
        writeRequests([{ id: "r3", query: QUERY_AUTO, maxResults: 8 }]);
        bag.r3 = await waitResult("r3");
        // 活配置 dump 竞态修复（lead 续单 a）：伴生插件先写 <id>.json 再走 dump-wait（≤15s）
        // 后写 <id>.live-config.json——有界轮询等工件在场（waitResult 同纪律）。
        bag.r3Live = await waitLiveConfig("r3");
        await waitForPatchRecord(QUERY_AUTO);
        const stAfter = await mockState(mock);
        bag.autoScene.connectsWindow = stAfter.connects.slice(bag.autoScene.connectsBefore);
        bag.autoScene.windowEnd = Date.now();
        bag.autoRouteEvent = scanAutoRouteEvent([inst.outLog, inst.errLog]);
        // 面板采证：调用记录视图→刷新→r3 行在场（G7 闸执行渠道列徽标硬断言＋两态截图）。
        await openSearchLogView(cdp);
        await refreshSearchLogView(cdp);
        await cdp.waitFor(
          `(() => { const r = ${rowSelForQuery(QUERY_AUTO)}; return !!r; })()`,
          "调用记录视图内 auto 场景行在场",
          15_000,
        );
      } catch (e) {
        bag.matrix.push({ id: "G7-scene", theme, status: "FAIL", detail: `auto 真跑采证失败：${e?.message ?? e}` });
        console.error(`[live-302] G7-scene[${theme}] FAIL：auto 真跑采证失败：${e?.message ?? e}`);
        await dumpUiCensus(cdp, "G7-scene");
      }
      await runGate("G7", () => GATES.G7(ctx), () => bag.g7Summary);
      // 切回 always（dark 轮持久回显判据——零语义变化）。失败隔离：UI 链失败如实红（G7-restore），
      // 主流程 dark 写盘侧文件手术兜底强制 parallel=always——dark 段不被 G7 红级联污染。
      try {
        await backToSettingsIfInView(cdp, "G7 切回段返回设置视图");
        const swBack = await switchParallelViaUi(cdp, "always");
        console.log(`[live-302] G7 切回 always 完成：路径=${swBack.via}；落盘确认通过`);
      } catch (e) {
        bag.matrix.push({ id: "G7-restore", theme, status: "FAIL", detail: `切回 always 失败：${e?.message ?? e}` });
        console.error(`[live-302] G7-restore[${theme}] FAIL：切回 always 失败：${e?.message ?? e}（隔离杠杆：主流程 dark 写盘侧将文件手术强制 parallel=always）`);
        await dumpUiCensus(cdp, "G7-restore");
      }
      // 光程末文件态诊断（run6 dark G1 parallel 丢失排查）：patch 文件 search-chain 段——
      // parallel 在场？记录条数与 q 列表。为「光程内文件丢 parallel」根因提供直接证据。
      try {
        const endBlock = searchChainBlock(readPatchText()) ?? "";
        const endParallel = /(^|\n)\s*parallel:\s*(\S+)/.exec(endBlock);
        const endRecs = [...endBlock.matchAll(/q:\s*(.+)/g)].map((m) => m[1].trim().slice(0, 34));
        console.log(`[live-302] 光程末文件态：parallel=${endParallel?.[2] ?? "缺席"}；记录数=${endRecs.length}；q=${JSON.stringify(endRecs)}`);
      } catch (e) {
        console.error(`[live-302] 光程末诊断异常：${e?.message ?? e}`);
      }
    }
  } finally {
    try {
      cdp?.close();
    } catch {}
    await killProc(chrome, `chrome-${theme}`);
    await killProc(inst.proc, `instance-${theme}`);
    // 硬清扫（手工实跑教训：npx 包装被杀时 node 子实例可能瞬态存活并污染下一主题轮）：
    // 按唯一 profile 名 pkill 兜底，确保主题轮间零残留实例。
    try {
      execFileSync("pkill", ["-f", `--profile ${PROFILE}`], { stdio: "ignore" });
    } catch {}
    await wait(500);
  }
}

function printMatrix(matrix) {
  console.log("[live-302] 闸面矩阵：");
  for (const r of matrix) {
    console.log(`[live-302]   ${r.id} [${r.theme}] ${r.status}：${r.detail}`);
  }
}

// ─── 主循环（承 286 L866-916 改造：--only 子集＋G5/G6 汇总＋矩阵如实 exit 1）──────────────
if (ONLY_GATES) {
  const unknown = [...ONLY_GATES].filter((id) => !GATE_IDS.includes(id));
  if (unknown.length > 0) {
    console.error(`[live-302] --only 含未知闸面：${unknown.join(",")}（合法＝${GATE_IDS.join("/")}）`);
    process.exit(1);
  }
}
if (RESOLVE_ONLY) {
  try {
    const kernel = await resolveKernel();
    console.log(`[live-302] 内核解析链 ${kernel.source}：${kernel.bin}`);
    console.log(`[live-302] 内核类型：${kernel.kind}${kernel.version ? `；版本：${kernel.version}` : ""}`);
  } catch (e) {
    console.error(`[live-302] 内核解析失败：${e.message}`);
    console.error("[live-302] 如实报告：实机验证不可得：内核不可得。");
    process.exit(1);
  }
  process.exit(0);
}
mkdirSync(OUT_DIR, { recursive: true });
const bag = { matrix: [], shots: [] };
const hostLogFiles = [];
let mock = null;
try {
  const kernel = await resolveKernel();
  console.log(`[live-302] 内核解析链 ${kernel.source}：${kernel.bin}（${kernel.kind}）`);
  const certDir = mkdtempSync(path.join(os.tmpdir(), "live-302-certs-"));
  tmpDirs.push(certDir);
  const certs = ensureCerts(certDir);
  console.log(`[live-302] 本地 CA/证书就绪：${certDir}`);
  mock = await startMock(certs);
  await prepareProfile(mock);
  // light 轮：初始 patch（无 parallel 键）由 prepareProfile 已写？——prepareProfile 未写 patch
  //（mockPort 依赖）；此处补写。
  writeFileSync(path.join(PROFILE_DIR, "cordis.patch.yml"), patchYaml({ theme: "light", mockPort: mock.port }));
  // DEBUG 分支（LIVE302_DEBUG=1）：只验伴生插件挂载与最小环境出站纪律，如实 dump 后退出。
  if (process.env.LIVE302_DEBUG === "1") {
    const inst = await bootInstance(certs, "host-debug.log");
    hostLogFiles.push(path.join(LOG_DIR, "host-debug.log"), path.join(LOG_DIR, "host-debug.log.stderr"));
    const t0 = Date.now();
    let st = null;
    while (Date.now() - t0 < 45_000) {
      try {
        st = JSON.parse(readFileSync(STATUS_FILE, "utf8"));
        if (st.providers?.includes("search-chain")) break;
      } catch {}
      await wait(500);
    }
    console.log(`[live-302][debug] node_modules=${readdirSync(path.join(PROFILE_DIR, "node_modules")).join(",")}`);
    console.log(`[live-302][debug] status.json=${st ? JSON.stringify(st) : "缺席（伴生插件未挂载或 apply 未达）"}`);
    // 搜索复现段（记录持久化排错）：伴生插件就绪后真实搜索一次，dump 活配置 searchLog＋patch 文件。
    if (st?.providers?.includes("search-chain")) {
      try {
        writeRequests([{ id: "dbg1", query: "debug 复现记录持久化查询", maxResults: 8 }]);
        const res = await waitResult("dbg1", 60_000);
        console.log(`[live-302][debug] 搜索 ok=${res.ok} ms=${res.ms} sources=${(res.sources ?? []).length} content=${JSON.stringify(res.content)}`);
        const live = readLiveConfig("dbg1");
        const recs = live.config?.searchLog ?? [];
        console.log(`[live-302][debug] 活配置 searchLog 条数=${recs.length}；dbg1 记录在场=${recs.some((r) => r?.q === "debug 复现记录持久化查询")}`);
        const block = searchChainBlock(readPatchText());
        console.log(`[live-302][debug] patch 文件：searchLog 段在场=${block?.includes("searchLog") ?? false}；dbg1 q 在场=${block?.includes("debug 复现记录持久化查询") ?? false}`);
      } catch (e) {
        console.error(`[live-302][debug] 搜索复现失败：${e?.message ?? e}`);
      }
    }
    const dbgHits = scanHostLogsForEgress(hostLogFiles);
    console.log(`[live-302][debug] 宿主日志非回环 URL 命中=${dbgHits.length}${dbgHits.length ? `：${JSON.stringify(dbgHits.slice(0, 8))}` : ""}`);
    let dbgLog = "";
    try {
      dbgLog = readFileSync(path.join(TRIGGER_DIR, "trigger.log"), "utf8");
    } catch {}
    console.log(`[live-302][debug] trigger.log 尾三行：${dbgLog.trim().split("\n").slice(-3).join(" | ")}`);
    await killProc(inst.proc, "debug-instance");
    await mock.close();
    console.log(`[live-302][debug] 日志目录=${LOG_DIR}`);
    process.exit(st?.providers?.includes("search-chain") && dbgHits.length === 0 ? 0 : 1);
  }
  console.log("[live-302] 主题 light：起实例→G1（切换）→G2/G3/G4 采证");
  await runThemePass({ theme: "light", mock, certs, bag, kernel, switchMode: true, logTag: "host-light.log" });
  hostLogFiles.push(path.join(LOG_DIR, "host-light.log"), path.join(LOG_DIR, "host-light.log.stderr"));
  // dark 轮：宿主重发后的 cordis.patch.yml 只换主题（parallel/searchLog 宿主落盘面零触碰）。
  const patched = readPatchText();
  const darkText0 = switchThemeInPatch(patched, "dark");
  if (darkText0 === null) {
    throw new Error("dark 轮主题手术失败：宿主重发文件中未找到 ui-theme preference 行（不降级整文件重写——避免触碰落盘面）");
  }
  // #302 G7 失败隔离杠杆（lead 续单裁决 c）：light 轮切回 always 的 UI 链失败（G7-restore 红）时，
  // dark 写盘侧文件手术强制 parallel=always——仅 search-chain 块 parallel 值行，落盘面其余零触碰；
  // light 宿主已终态（runThemePass finally 已杀实例＋pkill 兜底，无并发写盘面）。UI 链失败仍入
  // 矩阵如实红（红照红，判据一字不减）；dark 段不被 G7 红级联污染。
  const forced = forceParallelAlwaysInPatchText(darkText0);
  if (forced.changed) console.log("[live-302] dark 写盘隔离杠杆生效：parallel 值 UI 链未达——文件手术强制 always（仅 search-chain 块 parallel 行，落盘面其余零触碰）");
  else if (forced.note) console.error(`[live-302] dark 写盘隔离杠杆未生效：${forced.note}（dark 段照实红，矩阵其余面照常报告）`);
  const darkText = forced.text;
  writeFileSync(path.join(PROFILE_DIR, "cordis.patch.yml"), darkText);
  {
    const dBlock = searchChainBlock(darkText) ?? "";
    const dParallel = /(^|\n)\s*parallel:\s*(\S+)/.exec(dBlock)?.[2] ?? "缺席";
    const dRecs = [...dBlock.matchAll(/q:\s*(.+)/g)].length;
    console.log(`[live-302] dark 文件写盘：parallel=${dParallel}；记录数=${dRecs}（switchThemeInPatch 零触碰落盘面）`);
  }
  console.log("[live-302] 主题 dark：起实例→G1 持久回显＋采证");
  await runThemePass({ theme: "dark", mock, certs, bag, kernel, switchMode: false, logTag: "host-dark.log" });
  hostLogFiles.push(path.join(LOG_DIR, "host-dark.log"), path.join(LOG_DIR, "host-dark.log.stderr"));
  // G5：明暗双主题各 ≥3 PNG。
  if (gateSelected("G5")) {
    const byTheme = { light: [], dark: [] };
    for (const s of bag.shots) (byTheme[s.theme] ??= []).push(s.file);
    const missing = bag.shots.filter((s) => !existsSync(s.file)).map((s) => s.file);
    const okLight = byTheme.light.length >= 3;
    const okDark = byTheme.dark.length >= 3;
    const pass = okLight && okDark && missing.length === 0;
    bag.matrix.push({
      id: "G5",
      theme: "—",
      status: pass ? "PASS" : "FAIL",
      detail: `light=${byTheme.light.length} dark=${byTheme.dark.length}（各需 ≥3；缺盘 ${missing.length} 张${missing.length ? `：${missing.join("、")}` : ""}）`,
    });
  }
  // G6：mock 出站计数>0＋宿主日志零 127.0.0.1 以外出站（lsof 采样辅助）。
  if (gateSelected("G6")) {
    const st = await mockState(mock);
    const outbound = st.connects.length + st.requests.length;
    const logHits = scanHostLogsForEgress(hostLogFiles);
    const remotesAll = bag.lsofRemotes ?? [];
    const baseline = bag.lsofBaseline;
    const fresh = bag.lsofFresh ?? remotesAll; // 基线未采得＝如实全量严判（不豁免）。
    const freshNonLoopback = fresh.filter((r) => !LOOPBACK_HOSTS.has(remoteHostOf(r)));
    const baselineNonLoopback = (baseline ?? []).filter((r) => !LOOPBACK_HOSTS.has(remoteHostOf(r)));
    const details = [
      `mock 出站计数：CONNECT=${st.connects.length} 请求=${st.requests.length}（合计 ${outbound}；TLS 错误=${st.tlsErrors.length} 意外明文=${st.plainHits.length}）`,
      `宿主日志非回环 URL 命中=${logHits.length}${logHits.length ? `：${JSON.stringify(logHits.slice(0, 5))}` : ""}`,
      bag.lsofAvailable
        ? `lsof 采样（全址登记）：窗内新增远端=${JSON.stringify(fresh)}（非回环新增=${freshNonLoopback.length}）；触发前基线既有远端=${JSON.stringify(baseline ?? "未采得（全量严判）")}（其中非回环 ${baselineNonLoopback.length} 枚＝宿主启动期既有长连接面，如实登记不归因于光程）`
        : "lsof 采样不可得（如实降级；主判据＝mock 计数＋日志扫描）",
    ];
    const pass = outbound > 0 && logHits.length === 0 && freshNonLoopback.length === 0;
    bag.matrix.push({ id: "G6", theme: "—", status: pass ? "PASS" : "FAIL", detail: details.join("；") });
    console.log(`[live-302] G6 计数如实：${details.join("；")}`);
  }
  printMatrix(bag.matrix);
  const failed = bag.matrix.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    await fail(`${failed.length} 项闸面未过：${failed.map((r) => `${r.id}[${r.theme}]`).join("、")}（矩阵见上；不软化断言）`);
  }
  console.log(`[live-302] 完成：矩阵全绿；PNG → ${OUT_DIR}`);
} catch (e) {
  await fail(e?.message ?? String(e));
} finally {
  try {
    await mock?.close();
  } catch {}
}

// 主题手术：宿主重发文件中只换 ui-theme 块 preference 值（parallel/searchLog 落盘面零触碰）。
function switchThemeInPatch(text, theme) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^- id: ["']?ui-theme["']?\s*$/.test(l));
  if (start < 0) return null;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^- id: /.test(lines[i])) break;
    const m = lines[i].match(/^(\s*preference:\s*)(.*?)(\s*)$/);
    if (m) {
      lines[i] = `${m[1]}${JSON.stringify(theme)}${m[3]}`;
      return lines.join("\n");
    }
  }
  return null;
}
