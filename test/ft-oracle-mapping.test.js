// WP87 fetch 接管 Oracle — FT-008 传输/预算/结果映射 + FT-009 首期提取商范围与接口预留。
// 提取商应答体字段面 = OQ-O3 假定（results[].url/raw_content/response_code；更名只改本文件 extractBody）。
// FT-009#7 真实付费调用 = 发布项（本骨架不执行，规格 FT-009 与 lead 裁决一致）。
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";
import { createControlledClock, flush } from "./helpers/clock.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { FETCH_PROVIDER_ID, mountFetch, makeFetchConfig, assertFetchResultShape } from "./helpers/fetch-oracle.js";

const WP = "WP87 fetch 映射（tavily-extract）";
const URL_PUBLIC = "https://pub.example.com/docs";
const MAX_BODY_CHARS = 100_000; // 宿主官方 WEB_FETCH_MAX_BODY_CHARS 常量实证值
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // src/constants.js MAX_RESPONSE_BYTES（提取商响应体上限）

function fetchEntry(over = {}) {
  return { id: "fe-1", type: "tavily-extract", name: "Tavily Extract", enabled: true, credentialRef: "fleetseek/fetch/fe-1", ...over };
}

async function gate(t, { fetchOfficialFallback = false, extra = {} } = {}) {
  const res = await tryImportSrc("index.js");
  if (failIfUnimplemented(t, res, WP, "FT-008/009")) return null;
  const clock = createControlledClock();
  const fetchFn = createFakeFetch({ default: "never", clock });
  const config = makeFetchConfig({ fetchTakeover: true, fetchEntries: [fetchEntry()], fetchOfficialFallback, ...extra });
  // #245（#221 子包）装载注入面翻钉（DR-2）：链路径前置＝宿主 web 行钉死 search-chain；映射断言逐格不动。
  const m = await mountFetch(res.module, config, {
    webPin: FETCH_PROVIDER_ID,
    fetchDeps: {
      transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
      clock, env: {},
      credentials: createFakeCredentials({ refs: { "fleetseek/fetch/fe-1": "sk-synthetic-fe1-KEY-DO-NOT-LOG" } }),
    },
  });
  assert.ok(m.provider, "fetch provider 必须已注册（FT-001）");
  return { m, fetchFn, clock };
}

/** 提取商成功体（OQ-O3 假定面单点）。 */
const extractBody = ({ url = URL_PUBLIC, content = "plain-body", code = 200, hops } = {}) => ({
  status: 200,
  body: {
    results: [{
      url,
      raw_content: content,
      response_code: code,
      ...(hops ? { redirect_hops: hops } : {}),
    }],
  },
});

// ───────────────────────── FT-008 结果映射 ─────────────────────────

test("FT-008#2 body.kind 恒 text：正文/markdown/类 html 全 fixture 不伪造 html 不自创 kind", async (t) => {
  const fixtures = [
    { label: "plain", content: "hello text" },
    { label: "markdown", content: "# 标题\n\n**粗体** 与 [链接](https://x.invalid)" },
    { label: "html-source", content: "<!DOCTYPE html><html><body><p>raw html passthrough</p></body></html>" },
    { label: "empty", content: "" },
  ];
  for (const f of fixtures) {
    const g = await gate(t);
    if (!g) return;
    g.fetchFn.when(/.*/).responds(extractBody({ content: f.content }));
    const res = await g.m.provider.fetch({ url: URL_PUBLIC });
    assertFetchResultShape(res, { kind: "text" });
    assert.ok(["html", "text"].includes(res.body.kind), `宿主封闭联合内取值（${f.label}）`);
    assert.equal(res.body.kind, "text", `提取正文如实 text（${f.label}，D-FT5）`);
    await g.m.dispose();
  }
});

test("FT-008#3 url=回报最终 URL；缺回报→协议违例拒（P0⑥，原回落拆除）", async (t) => {
  const g1 = await gate(t);
  if (!g1) return;
  const final = "https://pub.example.com/final?redirected=1";
  g1.fetchFn.when(/.*/).responds(extractBody({ url: final }));
  const r1 = await g1.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r1.url, final, "最终 URL 优先");
  await g1.m.dispose();

  const g2 = await gate(t);
  if (!g2) return;
  g2.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ raw_content: "x", response_code: 200 }] } }); // 无 url 字段
  // 修订注（Refs #87，lead 批准骨架行修正）：原「缺回报回落请求 URL」为骨架越权虚构的回落——
  // 规格对 statusCode 有明示回落条款（刻意不对称），url 无；reqUrl 顶替使 FT-005 终闸对未报
  // 来源失效并构成来源谎报。现 = 协议违例直接拒（WEB_PROVIDER_ERROR，gateStage=protocol，不兜底）。
  await assert.rejects(
    g2.m.provider.fetch({ url: URL_PUBLIC }),
    (e) => e.code === "WEB_PROVIDER_ERROR" && e.details?.gateStage === "protocol",
    "提取商不回报最终 URL = 协议违例，直接拒（禁请求 URL 顶替，终闸不得被未报来源绕过）",
  );
  await g2.m.dispose();
});

test("FT-008#4/#5 statusCode：非 2xx 是结果不是异常；缺回报以提取商状态映射", async (t) => {
  const g = await gate(t);
  if (!g) return;
  g.fetchFn.when(/.*/).responds(extractBody({ code: 404, content: "not found page body" }));
  const res = await g.m.provider.fetch({ url: URL_PUBLIC }); // resolve，不 reject
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.content, "not found page body");
  assertFetchResultShape(res);
  await g.m.dispose();

  const g2 = await gate(t);
  if (!g2) return;
  g2.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: "y" }] } }); // 无 response_code
  const r2 = await g2.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r2.statusCode, 200, "缺页面码时以提取商自身状态映射");
  await g2.m.dispose();
});

test("FT-008#6 解码正文 100k 截断两侧边界", async (t) => {
  const left = "字".repeat(MAX_BODY_CHARS); // ASCII 等价可用 "a"；用 ascii 稳
  const ascii = (n) => "a".repeat(n);
  for (const [n, expectTrunc] of [[MAX_BODY_CHARS, false], [MAX_BODY_CHARS + 1, true]]) {
    const g = await gate(t);
    if (!g) return;
    void left;
    g.fetchFn.when(/.*/).responds(extractBody({ content: ascii(n) }));
    const res = await g.m.provider.fetch({ url: URL_PUBLIC });
    assert.equal(res.truncated, expectTrunc, `len=${n} → truncated=${expectTrunc}`);
    assert.ok(res.body.content.length <= MAX_BODY_CHARS, "解码正文不越上限");
    await g.m.dispose();
  }
});

test("FT-008#7 提取商响应体 >2MiB：早停归类提取商失败，不产出伪造/半截正文", async (t) => {
  const g = await gate(t, { fetchOfficialFallback: false });
  if (!g) return;
  const huge = "x".repeat(MAX_RESPONSE_BYTES + 1024);
  g.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: huge, response_code: 200 }] } });
  await assert.rejects(g.m.provider.fetch({ url: URL_PUBLIC }), (e) => {
    assert.ok(typeof e?.code === "string", "超限必须带码（FB-005 异常响应归类）");
    assert.ok(!String(e?.message).includes("xxxxx"), "错误不得回带大块正文");
    return true;
  });
  await g.m.dispose();
});

test("FT-008#8 提取商自身 401/429 → FB-005 归类进链决策（attempts 原码）", async (t) => {
  for (const [status, expectCode] of [[401, "ENTRY_CREDENTIALS"], [429, "ENTRY_RATE_LIMITED"]]) {
    const g = await gate(t, { fetchOfficialFallback: false });
    if (!g) return;
    g.fetchFn.when(/.*/).responds({ status, body: { detail: "vendor auth/rate" } });
    await assert.rejects(g.m.provider.fetch({ url: URL_PUBLIC }), (e) => {
      const dump = `${String(e?.code)} ${JSON.stringify(e?.details ?? {})}`;
      assert.ok(dump.includes(expectCode), `提取商 HTTP ${status} 须归 ${expectCode}（FB-005），实得 ${dump}`);
      return true;
    });
    await g.m.dispose();
  }
});

test("FT-008#9 无正文场景不注入占位文本", async (t) => {
  const g = await gate(t);
  if (!g) return;
  g.fetchFn.when(/.*/).responds(extractBody({ code: 204, content: "" }));
  const res = await g.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(res.statusCode, 204);
  assert.equal(res.body.content, "", "无正文 = 空串，不得伪造占位");
  await g.m.dispose();
});

// ───────────────────────── FT-009 首期范围与预留 ─────────────────────────

test("FT-009#2 免 key fetch 条目形态：写闸拒绝且原因可读", async () => {
  const cfgMod = await tryImportSrc("config.js");
  assert.ok(cfgMod.ok);
  const { writeConfig } = cfgMod.module;
  const { createFakeHost } = await import("./helpers/fake-host.js");
  const host = createFakeHost({ config: makeFetchConfig() });
  await assert.rejects(
    cfgMod.module.writeConfig(host.settingsPort, structuredClone(
      makeFetchConfig({ fetchTakeover: true, fetchEntries: [{ id: "fe-k", type: "tavily-extract", name: "T", enabled: true }] }),
    )),
    (e) => e?.code === "CONFIG_INVALID" && /key|凭据|credential/i.test(String(e?.message)),
    "首期 fetch 条目必须要求 key（FT-009 免 key 拒 + 可操作原因）",
  );
  void writeConfig;
});

test("FT-009#6 scripts/oracle-style-50.mjs 零改动基线钉", () => {
  const buf = readFileSync(new URL("../scripts/oracle-style-50.mjs", import.meta.url));
  const sha = createHash("sha256").update(buf).digest("hex");
  // 基线推进（Refs #102，O-7 用户裁决豁免，PR #106 gate-1 评论；#102-sol P1 修订）：相对旧基线
  // 7f347309aa7b8c57…的唯一差异＝导航匹配串最小同步——navClick("网页搜索链")→
  // navClick("千帆 FleetSeek") 五处 + sectionSwitchProbe 锚定正则的「网页搜索链」分支→
  // **精确字面**「千帆 FleetSeek」（该正则位于 evaluate 模板字面量内，`\s` 被模板求值消费为 s，
  // 空白容错正则浏览器实收为千帆s*——含空格标题匹配失效、自身分区排除被破坏，sol 实跑对照坐实；
  // 精确字面语义等价且更严，英文分支 Web\s* 为 base 原样未扩豁免）；
  // 再推进（Refs #110，lead 批准越权骨架修订，用户反馈驱动）：相对 4644bed3b7e2ac65… 的唯一差异
  // ＝ A-058 light reader 侧一行键名更正——`labels.cancelEnabledLight`（字面驼峰笔误，全文件从未
  // 写入该键，读值恒 undefined → 该行 FAIL 与 DOM 无关；写读两行 blame 均 b132e6a 先于本任务）→
  // `labels["cancelEnabledlight"]`（与写侧 :1540 `labels["cancelEnabled"+theme]`@editorPhase("light")
  // 实拼键同键；闭包内无 theme 变量故取字面），行内附根因注释，判定语义、期望值与其余字节零变化。
  // A-057 同族 busyEdit 驼峰笔误本包不动（恒 SKIP 语义可容忍，0.3.1 队列单评时序稳定性）。
  // 再推进（Refs #118，lead 派单指名 O-7 同域豁免）：相对 d010c31a… 的唯一差异＝sidebar 品牌分
  // 语言后的导航匹配串最小同步——sectionSwitchProbe 锚定正则加「千帆|FleetSeek」两精确字面分支
  // （遵 #102 教训：evaluate 模板内不新增任何 `\s` 转义；既有 Web\s* 分支字节原样）＋五处
  // navClick("千帆 FleetSeek") 调用串同步为三形态顺序尝试（FleetSeek→千帆→组合名兜底；navClick
  // 系 innerText 全等匹配，label 语言化后单串在两语言下必失配，顺序尝试为豁免内最小实现，
  // navClick 实现与判定语义零改动）。断言逻辑、CATALOG_TEXT、skipAll 消息与其余字节零变化。
  // 再推进（Refs #134，lead 书面裁定照 #110 先例重钉；派单期编号 #132 与 docs 包 PR 号撞号，lead 改裁 #134）：
  // 相对 3c822c0c… 的唯一差异＝#134 A-057 reader fix 两点——
  // ① A-057 探针读取侧一行键名更正：`labels["busyEdit" + theme]`（theme 小写实证：editorPhase 调用点
  // 2263/2398 → 键 busyEditlight/busyEditdark 全文件从未写入 → 恒 undefined，与 #110 同族笔误）→
  // `theme === "light" ? labels.busyEditLight : labels.busyEditDark`（写侧 :2273/:2411 驼峰字面同键；
  // 本闭包有 theme 形参，故无需像 #110 那样退化为单主题字面量），行内附根因与可达性注释；
  // ② :2281 的 #110 注记末句销账（lead 裁定注记编辑，#110/#118 同流程）：「A-057 同族 busyEdit 笔误维持
  // 不动…」→「已由 #134 修复；相位序限制另见 backlog issue」——纯注释文字，判定零变化。
  // 判据、期望值、CATALOG_TEXT、skipAll 消息、骨架相位与其余字节零变化。
  // FT-009 内容红线（CATALOG_TEXT 不混入 fetch 目录）继续由 FT-009#6b 独立钉合。
  // 再推进（Refs #142，lead 裁定照 #110/#134 先例重钉；用户 2026-11-30 明示「oracle 超半小时直接杀」）：
  // 相对 2b6b7fb5… 的唯一差异=驱动取数面三处止损，断言语义/判据/期望值/CATALOG_TEXT/skipAll 消息零变化——
  // ① page target 启动竞态：CDP version 就绪后单次查询改轮询 60s+失败枚举 targets（连续两次整轮 SKIP 实证）；
  // ② cdp() 逐命令硬超时（默认 45s，evaluate=页面 timeout+15s 对齐）+unionShot/sectionShot 等素材截图
  //    无应答降级 return false——run-acc13 定案形状：captureScreenshot 合成侧 wedged 永无回包整轮挂 3.5h
  //    （侧路 CDP 会话 Runtime.evaluate 正常、DOM 存活，渲染 JS 无恙=纯合成侧 wedged）；
  // ③ 看门狗：全量超 ORACLE_MAX_MIN（默认 25 分钟）finish(2, TIMEOUT) 止损，二段 30s 强退兜底；
  // ④ run-acc14（真跑实证 A-034 light 误判 FAIL 后 lead 裁决）：a034Phase switchLabel 档改走目录
  //    failPolicy 内建 state-unreachable=SKIP gap 语义——编辑器 switch 家族 .sc-switch-label 成员已因
  //    V5-4（A-026 note 先例）与 #142 用户直令结构性消亡；其余四档（button/action/input/track）仍全部
  //    实测通过才可豁免，switchLabel 若未来重现则判据原样生效。判据/期望值仍零变化。
  // 本批三处均为驱动传输/生命周期层，无任何断言移动、无判定语义变化（逐处 diff 见 PR #143）。
  // 再推进（Refs #165，#127 残留项，用户 2026-11-30 直令「提个 issue，下版本做」——本 issue 即骨架改动
  // 裁决载体）：相对 9688eb27… 的唯一差异＝脚本入口、本轮 mkdtempSync 与隔离实例启动之前新增
  // orphanSelfCheck() 两段纯观测自检（只报告不杀）：①`ps -Axo pid,etime,args` 按 dsh-oracle-style50-
  // 前缀过滤，banner 逐条输出历次崩溃孤儿的 PID/存活时长/命令行摘要；②os.tmpdir() 下同前缀残留目录
  // 列表只报路径；同内容写 ART_DIR/orphan-selfcheck.log（本轮 run 日志孤儿段）。两行 import 增
  // spawnSync/readdirSync。零 kill、零删除、零判定与 exit 码改变（假孤儿实测：植入 2 进程+3 目录→
  // 横幅进程 2 条+目录 5 条（含历史 2）且 run 日志同含、oracle 跑完植入进程仍存活；拔除后 0/0）；
  // 断言语义、判据、期望值、CATALOG_TEXT（该行 sha256 前后一致 2a922e1b…）、skipAll 消息、
  // 骨架相位与其余字节零变化。
  // 再推进（Refs #127，#142/#165 吸收后剩余量，lead 裁决走 FT-009#6 豁免＋哈希重钉先例流程）：
  // 相对 7f64f7de… 的唯一差异＝驱动错误消息归因面三处——
  // ① ctxWindow/ctxExec 两个模块级变量（声明位早于 orphanSelfCheck 调用点：banner 系函数提升先于定义
  //    运行，let 晚声明会踩 TDZ ReferenceError 炸启动段——由 ft-oracle-cdp-ctx-127.test.js T3 语义锚钉）；
  // ② banner/exec 各一行上下文更新（banner 体首句 ctxWindow = label 顺带更新、输出行为零改动；exec 进入
  //    置 ctxExec = id·theme、finally 还原——rec PASS/FAIL/SKIP 的 catch 判定形状字节原样，判定零改动）；
  // ③ cdp 超时 reject 消息尾追加 [窗=… 断言=…] 槽（exec 外调用时断言槽省略、窗名槽仍在）——
  // 纯错误文本，判据、期望值、exit 码、CATALOG_TEXT（该行 sha256 前后一致 2a922e1b…，已实际复核）、
  // skipAll 消息、看门狗、orphanSelfCheck、骨架相位与其余字节零变化。
  // 再推进（Refs #135，lead 书面裁定整行挪移＝本票票面所载骨架相位改动，非漂移）：
  // 相对 b5540c01… 的唯一差异＝A-057 整行从 editorPhase 即时相挪出、包为顶层 a057BusyPhase(theme)，
  // 并在双主题 afterSave busy 写点之后各调用一次（labels.busyEditLight 写 → a057BusyPhase("light")、
  // labels.busyEditDark 写 → a057BusyPhase("dark")，两处均在同主题 A-058 之前）——#134 修的是 reader 侧
  // 键名笔误，本包治其遗留根因＝写后读结构（busy 编辑态样本历来仅由 afterSave 相 captureDisabledFamilies
  // 写入，即时相读点恒 undefined → A-057 light/dark 两行历轮恒 SkipGap=SKIP）。断言主体 16 行逐字节未动
  // （脚本级行多重集复核＝相对 b5540c01… 零行删除，仅新增 7 行骨架行：Refs 注释头、函数首尾各一行、
  // editorPhase 原位指针注释一行、两主题调用点各一行、一空行）；判据、期望值、目录行数（--selfcheck
  // 103＝A 65＋B 38 前后一致）、CATALOG_TEXT（该行 sha256 前后一致 2a922e1b…，已实际复核）、skipAll 消息、
  // 看门狗、orphanSelfCheck 与其余字节零变化。rec 记录顺序中 A-057 两行随之移至 afterSave 位
  // （行内容语义不变）。相位序形状由 ft-oracle-a057-phase-pin.test.js 正向钉（哈希单源＝本格，不双钉）。
  // 再推进（Refs #192，lead 书面裁定采样面修复，判定语义零改动）：相对 3aea144f… 的唯一差异＝
  // captureDisabledFamilies 采样器机制＋函数头注释——旧版点提交后外部 8ms 轮询（≤150 轮）读提交钮
  // opacity=0.4；dark busy 窗实测仅 ≈1ms 级（页内观察器两轮低载实录：busy 于点击后 ≈3ms 开启、
  // ≈3-4ms 后首个外部样本已见编辑器卸载；light 窗 ≈69ms 故历轮命中，dark 150/150 轮全 null＝
  // A-057/A-058/A-025 dark 恒 SKIP 根因）。现改为提交点击之前注入页内记录器（famSrc 五档提取器
  // rAF 逐帧对账＋MutationObserver 变化即采，与轮询 famGet 逐字同源；settle 后读回变更时间线，以
  // 首个 button.opacity=0.4 帧构造 fam——字段集与旧 fam 同码同形），外部轮询保留为兜底与 pending
  // 截图面（记录器不可用时行为＝旧语义零回归）。断言判据、期望值、SkipGap 退路、消费方 fam 读点、
  // 双主题调用点、CATALOG_TEXT（该行 sha256 仍 2a922e1b…，已实际复核）、目录 103 行（--selfcheck
  // 前后一致）、skipAll 消息、看门狗、orphanSelfCheck 与其余字节零变化。形状钉＝
  // test/ft-oracle-dark-busy-192.test.js（T1 注入序/T2 五档对表/T3 目录行/T6 诚实退路；
  // 哈希单源＝本格，不双钉）。
  // 再推进（Refs #205，lead 书面裁定：台架防节流启动加固，判定语义零改动）：相对 09600393… 的
  // 唯一差异＝宿主 spawn（:204）args 在两既有旗标后追加防节流三旗标——
  // --disable-backgrounding-occluded-windows／--disable-renderer-backgrounding／
  // --disable-background-timer-throttling——＋spawn 行上方紧邻 Refs #205 因由注释（macOS App Nap/
  // occlusion 节流冻结渲染定时器→CDP evaluate >45s 无应答触发 #142 硬超时防线；活体尸检三份：
  // CPU≈0% kevent/mach_msg 纯等待、frontmost=Safari；<45s 可恢复 39s 近失集＝同签名，
  // artifacts/oracle-style-50/ 之 run-main-final-20261202-212149／run-main-final2-20261202-213813／
  // run-bisect197-20261202-214640）。三旗标为 Chromium 启动面旗标，判定/断言/流程/exit 码、
  // 目录 103 行（--selfcheck 前后一致）、CATALOG_TEXT（该行 sha256 前后一致
  // 2a922e1b70b8d9820ed58f8b902e6f802cb4bbbbd8da35d9e28153bdd6cf5166，已实际复核）、skipAll 消息、
  // 看门狗、orphanSelfCheck 与其余字节零变化。形状钉＝test/ft-oracle-antithrottle-205.test.js
  // （T1 五旗标逐旗标命名＋Refs #205 注释/T2 零第 6 旗标哨兵/T3 CATALOG 行不变/T4 哈希单源；
  // 真机零 wedge＝T5 显式 SKIP 由 lead 编排实战轮入账）。哈希单源＝本格，不双钉。
  // 再推进（Refs #221 DR-4/#247，用户 2026-12-08 直令批准解钉——providers.md CAT-001 oracle 解钉注
  // 与 NAM-004 修订注 fa13eb6；本包＝票面所载目录扩容同步，非漂移）：相对 511a0b05… 的唯一差异
  // ＝ A-044 九类型扩容四处——① CATALOG_TEXT（:389 唯一行）A-044 行 expected.light：
  //   "exactly 8 ordered values …deepseek-agentic-search"→"exactly 9 ordered values …, firecrawl"、
  //   选项名列表尾部 +Firecrawl、"including Exa then Bing"→"including Exa then Bing then Firecrawl"；
  //   ② 同行 notes 追加「Firecrawl 每 10 条结果 2 credits 且社媒 URL 5–50 credits（#247 九类型，
  //   Refs #221）」口径句（ billing 原文逐厂商核对清单随目录顺延）；③ A-044 exec 块（≈:1522）
  //   expected 数组追加第九行 ["firecrawl","Firecrawl","搜索按每 10 条结果 2 credits 计费，
  //   社媒 URL 按次 5–50 credits 另计。"]（与 src/client-entry.js CATALOG_UI 第九行逐字同文）；
  //   ④ 同块 measured 汇总串 "8 ordered …Exa→Bing"→"9 ordered …Exa→Bing→Firecrawl"。
  // A-045 与其余 102 行断言、判据、期望值、skipAll 消息、骨架相位、看门狗、orphanSelfCheck 与
  // 其余字节零变化；--selfcheck 目录 103 行（A 65＋B 38）前后一致；CATALOG_TEXT 行 sha256 由
  // 2a922e1b… 重钉为 d21b98a2…（antithrottle-205/dark-busy-192 T3/T4 随动）。哈希单源＝本格，不双钉。
  // 再推进（Refs #253，父 #221，lead 派单纯文案事实修正包；NAM-004 用户直令口径沿用，NAM-005 纪律：
  // oracle 只动文案值与注记，判定逻辑零改）：相对 1df3f293… 的唯一差异＝A-044 行计费文案两处同步——
  // ① CATALOG_TEXT（:389 唯一行）A-044 notes 口径句「Firecrawl 每 10 条结果 2 credits 且社媒 URL
  //   5–50 credits（#247 九类型，Refs #221）」→「…社媒 URL 按类型与数据源 2–50 credits（#247 九类型，
  //   Refs #221/#253）」（官方 firecrawl-docs/billing.mdx 核实：社媒 provider-routed URL 非固定 5–50，
  //   按目标类型与数据源 2–50 不等，核日期 2026-12-08；#253 文案事实修正，非目录扩张）；
  // ② A-044 exec 块（:1532）expected 第九行 billing 串「社媒 URL 按次 5–50 credits 另计。」→
  //   「社媒 URL 按类型与数据源 2–50 credits 另计。」（与 src/client-entry.js CATALOG_UI 第九行逐字同文；
  //   test/settings-panel-add-edit-v5.test.js V5_6_BILLING_HINTS.firecrawl 三处同文同步）。
  // A-044 expected.light/dark 不含 billing 数值串零改动；其余 102 行断言、判据、期望值、skipAll 消息、
  // 骨架相位、看门狗、orphanSelfCheck 与其余字节零变化；--selfcheck 目录 103 行（A 65＋B 38）前后一致；
  // CATALOG_TEXT 行 sha256 由 d21b98a2… 重钉为 f7c55bd6…（antithrottle-205/dark-busy-192 T3/T4 随动）。
  // 哈希单源＝本格，不双钉。
  // #344 提案（参照 #247）：A-044 的 expected.light 和 notes 增补 Parallel，exec 末尾追加第十项及额度提示，
  // measured 同步数量与顺序。删除未使用的 meta.model 字段，其余目录数据与判定逻辑不变。
  // CATALOG_TEXT 行 sha256 由 f7c55bd6… 更新为 77a9389a…，整文件由 dc1f51bb… 更新为 a3152d36…。
  assert.equal(sha, "a3152d3644b4ec6275c47b2d0fc61d4230a9983b5e6a139731ff3ee042f5981c",
    "FT-009 红线：设置面板 oracle 与 CATALOG_TEXT 零改动（CATALOG_TEXT 内嵌目录不含 fetch 类型）；豁免＝#102 O-7 导航匹配串 + #110 A-058 reader 侧键名更正 + #118 sidebar 品牌分语言导航匹配串同步 + #134 A-057 reader 侧键名更正与 #110 注记销账 + #142 驱动层四处止损（page target 轮询/cdp 硬超时与截图降级/25 分钟看门狗/A-034 switchLabel 结构消亡档 SKIP 化）+ #165 启动前孤儿自检（orphanSelfCheck 两段纯观测：ps 前缀过滤 + tmpdir 残留目录列表，零 kill/零删除/exit 码不受影响，Refs #165）+ #127 cdp 超时错误带窗名/断言归因（banner/exec 上下文注入，判定语义零改动）+ #135 A-057 整行挪至 afterSave（写后读真修，相位改动属票面）+ #192 busy 窗采样器先订阅后触发（采样面真修，断言语义零改动）+ #205 宿主防节流三旗标（启动面加固）+ #247 CAT-001 九类型 A-044 解钉重钉（票面所载目录扩容，用户 2026-12-08 直令，NAM-004/O-7 先例，Refs #221）+ #253 A-044 计费文案事实修正（notes 口径句与 exec 第九元素同步官方 billing 口径，NAM-005 只动文案值与注记、判定逻辑零改，Refs #221）。#344 提案见上方变更记录（逐处 diff 见 PR，Refs #102/#110/#118/#134/#142/#165/#127/#135/#192/#205/#247/#253）");
});

test("FT-009#6b CATALOG_TEXT 不混入 fetch 目录：oracle-style-50 内容面钉", () => {
  const src = readFileSync(new URL("../scripts/oracle-style-50.mjs", import.meta.url), "utf8");
  assert.ok(!src.includes("tavily-extract"), "CATALOG_TEXT 不得混入 fetch 类型（FT-009#3 设置目录口径）");
});

test("FT-009#4 端到端三态（成功/提取商失败/超限）经链语义齐备", async (t) => {
  // 成功
  const ok = await gate(t);
  if (!ok) return;
  ok.fetchFn.when(/.*/).responds(extractBody({ content: "ok-body" }));
  const r = await ok.m.provider.fetch({ url: URL_PUBLIC });
  assert.equal(r.body.content, "ok-body");
  await ok.m.dispose();
  // 失败（网络级）
  const bad = await gate(t);
  if (!bad) return;
  bad.fetchFn.when(/.*/).fails({ error: new Error("vendor 500") });
  await assert.rejects(bad.m.provider.fetch({ url: URL_PUBLIC }));
  await flush();
  await bad.m.dispose();
  // 超限在 FT-008#7 专项，去重不重复。
});

// ───────────────── FT-008 修订注 F3 statusCode 回落次序 ─────────────────
// #246（#221）增量 + #249/#260 实机翻正注：页面码实机主位 = data.metadata.statusCode（真实响应
// 仅此位）；data.statusCode 为兼容回落位（码内读取次序 data 先 metadata 后不动，行为零改动）。
// 回落次序 = 厂商页面码（两位置任一）→ 提取商自身 HTTP 状态。Tavily 面 response_code
// 必须为有限数才采用（FT-008 修订注回落第一层的形态门），脏形态不顶替自身状态。
test("FT-008 修订注 F3 statusCode 回落次序：页面码位分叉/优先级/形态门", async (t) => {
  const fcGate = () => gate(t, { extra: { fetchEntries: [fetchEntry({ type: "firecrawl-scrape" })] } });
  const fc = (data) => ({ status: 200, body: { success: true, data: { markdown: "body", metadata: { url: URL_PUBLIC }, ...data } } });

  await t.test("metadata.statusCode=404（真实响应位）单独在场 → 404（容错回落层）", async () => {
    const g = await fcGate();
    g.fetchFn.when(/.*/).responds(fc({ metadata: { url: URL_PUBLIC, statusCode: 404 } }));
    const r = await g.m.provider.fetch({ url: URL_PUBLIC });
    assert.equal(r.statusCode, 404);
  });
  await t.test("data.statusCode=404 与 metadata.statusCode=200 共存 → 404（FC-002 位优先）", async () => {
    const g = await fcGate();
    g.fetchFn.when(/.*/).responds(fc({ statusCode: 404, metadata: { url: URL_PUBLIC, statusCode: 200 } }));
    const r = await g.m.provider.fetch({ url: URL_PUBLIC });
    assert.equal(r.statusCode, 404);
  });
  await t.test("页面码两缺 → 回落提取商自身 HTTP 状态", async () => {
    const g = await fcGate();
    g.fetchFn.when(/.*/).responds(fc({}));
    const r = await g.m.provider.fetch({ url: URL_PUBLIC });
    assert.equal(r.statusCode, 200);
  });
  await t.test("Tavily response_code 非有限数（字符串脏形）→ 弃用，回落自身状态", async () => {
    const g = await gate(t);
    g.fetchFn.when(/.*/).responds({ status: 200, body: { results: [{ url: URL_PUBLIC, raw_content: "b", response_code: "404" }] } });
    const r = await g.m.provider.fetch({ url: URL_PUBLIC });
    assert.equal(r.statusCode, 200, "形态门：Number.isFinite 不过 = 脏值不进结果映射");
  });
});
