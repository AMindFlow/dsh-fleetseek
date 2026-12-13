// sol 第三轮+末批（Refs #88 #86）：联合 fixture——池（#86 credentialRefs）× 全局代理（#88）组合面，
// 禁「只两套各自绿」：px 侧与池侧断言同文件同 harness 交叉验证。覆盖：
//   案A 反例：条目级 globalProxy 族名明文标量两闸 deepEqual（统一闭集保留面）；
//   案B 反例：合法条目 id="proxyPin" 撞 legacy 重复 id 文案 → 写闸返回形不 throw（结构化标记分叉）；
//   批三 safeMsg：大写 scheme×return/throw 双分支、括号回显带端口、无 path；fail-closed 零明文；
//   R1 呈现共用：pin PROXY_ONLY / 升级 / 普通三路由同 finalizer——成功单行双要素、失败恒带 pool 明细；
//   R2 升级不重放：池轮替中失败 candidate 触发升级自该 candidate 恢复——出站序列 A,B,B（非 A,B,A,B）、
//     每 key direct ≤1、升级成功→完成 / 升级失败→终态归因（码归因契约不变）。
//   收敛轮（lead 裁决）：案1 code2 结构化判据续轮（三元池 A,B,B,C / code2∉轮替集停 / esc 超时硬终结+迟到零复活 /
//     宿主 abort 硬取消 / 「已升级且到期」态优先映射）；案2 钉死池耗尽「全部 N 把 key 失败」前缀（不豁免）；
//     案3 safeMsg 完整原值整体遮蔽（引号 userinfo × 宿主原值回显，return/throw 双分支）。
//   sol 终局（lead 裁决）：code2 一次性消费（四元池 C=BAD_RESPONSE/CONTENT_POLICY 反例，旧 code2 不作用后续候选）；
//     终局归因=末次候选自身码+escMeta 全披露（推进面≠记录面）；迟到 res2 手动拨钟真 resolve 后再验终态；
//     A,B,B,C 逐 call ctx.key 身份；续轮后终局 reason 附升级事实（脱敏 target+code2）。
// 全程零真实网络、受控时钟、合成凭据（syn-*.invalid）。
// [对照表 #2·test 字面随基线修] 本文件 6 处终局文案 pin 在 #120 测试分支上漏改回退为旧「升级」字样，
// 与 main ea6084a（#124 文案基线，「重试」族）及规格 PX-007/008/#117 零「升级」义务矛盾；随基线复位。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig } from "../src/config.js";
import {
  ROLE,
  allNodes,
  byRole,
  fire,
  loadSection,
  makeSettingsState,
  one,
  settle,
  act,
  withEnv,
} from "./helpers/settings-panel-v02.js";
import { chainHarness } from "./helpers/search-oracle.js";
import { ENTRY_CODES } from "./helpers/contract.js";
import { stepFail, stepSuccess, stepHang, stepLate } from "./helpers/fake-backend.js";

// ─── 公共常量（与 px-oracle-* / px-cleanup-cross 同口径合成值）────────────────────────
const SYN_GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const SYN_GLOBAL_REF = "search_chain_global_proxy";
const NEXT_URL = "http://next-user:next-pass@next-proxy.invalid:9998";
const REF_A = "synthetic-ref:combo:A";
const REF_B = "synthetic-ref:combo:B";
const REF_C = "synthetic-ref:combo:C";
const REF_D = "synthetic-ref:combo:D";

function clone(v) {
  return structuredClone(v);
}

// ─── 写闸直取（cache-bust 副本，同 pool-oracle-gates 模式）──────────────────────────
async function loadContract(tag) {
  const { Component } = await loadSection(tag);
  return Component.contract;
}

// ────────────────────────────────────────────────────────────────────────────────────────
// 案A 反例：条目级 globalProxy 族名明文标量——保留面统一闭集后两闸归一化输出 deepEqual
// ────────────────────────────────────────────────────────────────────────────────────────
test("案A反例：条目级 globalProxy 族名明文（globalProxyUrl）两闸归一化输出 deepEqual（统一闭集）", async (t) => {
  const { validate } = await loadContract("combo-case-a");
  const sample = {
    entries: [
      {
        id: "e1",
        type: "tavily",
        name: "T",
        enabled: true,
        credentialRef: REF_A,
        globalProxyUrl: "http://stock-pass@stock-proxy.invalid:9999", // globalProxy 族名 + 明文标量
        apikey: "legacy-leak", // legacy secret 族名
        globalproxy: "legit_ref", // 合法引用形态（精确键 + POSIX 引用名）→ 保留
        customN: 7, // 闭集外标量 → 保留
      },
    ],
    useOfficialDeepSeekSearch: false,
    timeoutMs: 25000,
  };
  const read = normalizeConfig(clone(sample));
  const write = validate(clone(sample)); // 成功直返归一化配置（#86 包装契约）
  assert.deepEqual(write, read, "两闸归一化输出必须 deepEqual（案A 反例钉）");
  const e = read.entries[0];
  assert.equal("globalProxyUrl" in e, false, "globalProxy 族名明文标量必须被保留面丢弃（统一闭集）");
  assert.equal("apikey" in e, false, "legacy secret 族名必须被保留面丢弃");
  assert.equal(e.globalproxy, "legit_ref", "合法引用形态豁免保留");
  assert.equal(e.customN, 7, "闭集外标量保留");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 案B 反例：合法条目 id="proxyPin" 撞 legacy 重复 id 文案——写闸必须返回形（不 throw）
// ────────────────────────────────────────────────────────────────────────────────────────
test("案B反例：两条 id=\"proxyPin\" → legacy 重复 id 走返回形，不 throw（结构化标记分叉）", async (t) => {
  const { validate } = await loadContract("combo-case-b");
  const sample = {
    entries: [
      { id: "proxyPin", type: "bing", name: "B1", enabled: true },
      { id: "proxyPin", type: "bing", name: "B2", enabled: true },
    ],
    useOfficialDeepSeekSearch: false,
    timeoutMs: 25000,
  };
  let res;
  assert.doesNotThrow(() => {
    res = validate(clone(sample));
  }, "legacy 重复 id（文案撞族名 proxyPin）不得误分叉为 throw（案B 反例钉）");
  assert.equal(res.ok, false, "必须为 legacy 返回形 { ok:false }");
  assert.equal(res.code, "CONFIG_INVALID");
  assert.ok(Array.isArray(res.issues) && res.issues.length > 0, "issues 必须非空");
});

test("案B对照：新族违规（credentialRefs=null）仍 throw，且两闸错误面同挂 fieldFamily 结构化标记", async (t) => {
  const { validate } = await loadContract("combo-case-b2");
  const sample = {
    entries: [{ id: "p1", type: "tavily", name: "T", enabled: true, credentialRefs: null }],
    useOfficialDeepSeekSearch: false,
    timeoutMs: 25000,
  };
  let readErr;
  assert.throws(() => normalizeConfig(clone(sample)), (e) => {
    readErr = e;
    return true;
  });
  assert.equal(readErr?.fieldFamily, "credentialRefs", "读闸 ConfigError 必须挂 fieldFamily");
  let writeErr;
  assert.throws(() => validate(clone(sample)), (e) => {
    writeErr = e;
    return true;
  });
  assert.equal(writeErr?.code, "CONFIG_INVALID", "写闸分叉 throw 保持 CONFIG_INVALID 语义");
  assert.equal(writeErr?.fieldFamily, "credentialRefs", "写闸镜像同挂 fieldFamily（结构化分叉判据）");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 批三 safeMsg：大写 scheme×return/throw 双分支、括号回显带端口、无 path——fail-closed 零明文
// ────────────────────────────────────────────────────────────────────────────────────────
const bingOnly = {
  entries: [{ id: "bing-c", type: "bing", name: "Bing 公开", enabled: true }],
  useOfficialDeepSeekSearch: true,
  timeoutMs: 25000,
};

async function openPanel(tag) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.children);
}
function visibleText(node) {
  return textOf(allNodes(node));
}

async function commitEscalationError(url, tag) {
  const { view, tree } = await openPanel(tag);
  // #142：总闸开关退役——区块保存由地址输入驱动（无地址变更零 mutate）。
  let next = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: url } }));
  next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
  return byRole(next, ROLE.saveError).map(visibleText).join(" ");
}

test("批三 safeMsg①：大写 scheme × return/throw 双分支归一（小写化），零认证明文", async () => {
  // return 面（save-failed 宿主消息回显）
  const err1 = await withEnv(
    makeSettingsState({
      mutateMode: "save-failed",
      errorEcho: "bad url HTTP://UPPER-USER:UPPER-PASS@upper-host.invalid:7777/path?apiKey=up-q",
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError(NEXT_URL, "combo-safe-upper-ret"),
  );
  assert.ok(err1.includes("http://upper-host.invalid:7777"), `大写 scheme 须归一为小写 protocol//host：${err1}`);
  assert.ok(!err1.includes("UPPER-PASS") && !err1.includes("up-q"), "return 面零 userinfo/query 明文");
  // throw 面（credentials/set 抛错回显）
  const err2 = await withEnv(
    makeSettingsState({
      credentialThrow: "boom at HTTPS://T-USER:T-PASS@t-host.invalid:8888",
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError(NEXT_URL, "combo-safe-upper-throw"),
  );
  assert.ok(err2.includes("https://t-host.invalid:8888"), `throw 面大写 scheme 须归一：${err2}`);
  assert.ok(!err2.includes("T-PASS"), "throw 面零 userinfo 明文");
});

test("批三 safeMsg②：括号回显带端口——尾标点剥离保可读性，userinfo 零明文", async () => {
  const err = await withEnv(
    makeSettingsState({
      mutateMode: "save-failed",
      errorEcho: "see (http://paren-user:paren-pass@paren-host.invalid:9090/a/b)",
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError(NEXT_URL, "combo-safe-paren"),
  );
  assert.ok(err.includes("http://paren-host.invalid:9090"), `括号回显须保留 protocol//host:port：${err}`);
  assert.ok(!err.includes("paren-pass") && !err.includes("/a/b"), "userinfo/path 零明文");
  assert.ok(err.includes("(") && err.includes(")"), "相邻收尾括号不得被吞（尾标点剥离后保原文可读性）");
});

test("批三 safeMsg③：无 path（仅 protocol//host[:port]）归一，userinfo 零明文", async () => {
  const err = await withEnv(
    makeSettingsState({
      mutateMode: "save-failed",
      errorEcho: "at http://nopath-user:nopath-pass@nopath-host.invalid:9999",
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError(NEXT_URL, "combo-safe-nopath"),
  );
  assert.ok(err.includes("http://nopath-host.invalid:9999"), `无 path 形须归一为 protocol//host:port：${err}`);
  assert.ok(!err.includes("nopath-pass"), "userinfo 零明文");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// R1/R2 联合 fixture：池（credentialRefs 2 元）× 全局代理组合
// ────────────────────────────────────────────────────────────────────────────────────────
const GLOBAL_REF = "combo_global_proxy_ref";
const GLOBAL_URL = "http://gp-user:gp-pass@gp-host.invalid:8080";

function poolEntry(id, refs, extra = {}) {
  return { id, type: "tavily", name: "池条目", enabled: true, credentialRefs: refs, ...extra };
}

async function poolHarness(t, clauses, { pin, steps, refs = [REF_A, REF_B], timeoutMs, gate = "explicit", entryExtra } = {}) {
  const store = { [GLOBAL_REF]: GLOBAL_URL };
  for (const r of refs) store[r] = `syn-key:${r.slice(-1)}`;
  // gate=explicit：显式 true（v0.3.0 台架，新模型同受开态）；gate=omit：无键=默认开（#120 基线）。
  const extraConfig = gate === "omit" ? { globalProxy: GLOBAL_REF } : { proxyEscalation: true, globalProxy: GLOBAL_REF };
  if (timeoutMs !== undefined) extraConfig.timeoutMs = timeoutMs;
  return await chainHarness(t, clauses, {
    entries: [poolEntry("p", refs, { ...(pin ? { proxyPin: pin } : {}), ...entryExtra })],
    credentialRefs: store,
    extraConfig,
    useOfficialDeepSeekSearch: false,
    steps: { p: steps },
  });
}

/** 出站路由序列：直连（无 routeOpts）与经全局代理（viaGlobal）逐次判定。 */
function routeSeq(h, entryId) {
  return h.transport
    .handles.filter((x) => x.entry.id === entryId)
    .map((x) => {
      if (x.opts && x.opts.viaGlobal === true) return "gp";
      return x.entry.proxy || x.entry.proxyUrl || x.opts?.proxyUrl ? "own" : "direct";
    });
}

test("R1：pool×proxyOnly 成功——钉死池换 key 命中，首行冠「已使用第 2/2 个 key」（共用 finalizer 补注记），零升级", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: "proxyOnly",
    steps: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝" }), stepSuccess({ sources: [{ url: "https://syn.host/1", title: "t", snippet: "s" }] })],
  });
  const res = await h.runToValue(h.search());
  assert.ok(res.sources.length > 0, "池换 key 命中须返回来源");
  const firstLine = String(res.content ?? "").split("\n")[0];
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(firstLine, /已使用第\s*2\/2\s*个\s*key/, `钉死池成功首行须冠 POOL-006 用量要素（R1 共用 finalizer）：${firstLine}`);
  assert.ok(!/升级|重试|全局代理/.test(firstLine), "钉死路径零重试/升级要素（钉死与自动重试正交，#120 守卫扩展）");
  assert.deepEqual(routeSeq(h, "p"), ["gp", "gp"], "钉死仅代理：两把 key 全经全局代理出站、A 不重提");
  assert.equal(h.executionCount("p"), 2, "A,B 各一次（每 key 提交 ≤1）");
});

test("案2：pool×proxyOnly 失败——钉死池耗尽 reason 补「全部 N 个 key 失败」POOL-006 前缀（不豁免），保留钉死要素+脱敏 target", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: "proxyOnly",
    steps: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝" }), stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 凭据拒绝" })],
  });
  const err = await h.runToError(h.search());
  assert.equal(err.details.attempts.length, 1, "池明细仍按条目单条汇总");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.CREDENTIALS);
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(a.reason, /全部 2 个 key 失败：条目钉死仅(全局)?代理：全局代理失败（http:\/\/gp-host\.invalid:8080，/, `案2 不豁免：池耗尽前缀+钉死要素+脱敏 target：${a.reason}`);
  assert.deepEqual(a.pool, { size: 2, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.CREDENTIALS }] }, "R1：钉死失败 pool 明细不得丢");
  assert.deepEqual(routeSeq(h, "p"), ["gp", "gp"], "A,B 各一次经全局代理出站");
});

test("案2对照：单 key 钉死失败（tried=1）不得出现池字样（POOL-006 豁免边界与普通路径判据对齐）", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: "proxyOnly",
    refs: [REF_A],
    steps: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝" })],
  });
  const err = await h.runToError(h.search());
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.CREDENTIALS);
  assert.match(a.reason, /条目钉死仅代理：全局代理失败（http:\/\/gp-host\.invalid:8080，/, `单 key 维持基准文案：${a.reason}`);
  assert.ok(!/全部/.test(a.reason), "tried=1 不得出现池耗尽字样（判据 tried≥2）");
  assert.deepEqual(a.pool, { size: 1, tried: 1, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }] }, "单引用仍为池形（POOL-007 候选集语义），明细逐位");
});

test("R2：pool×升级成功——出站序列 A,B,B（自失败 candidate 恢复），单行双要素，A 已拒不二提", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: undefined,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepSuccess({ sources: [{ url: "https://syn.host/2", title: "t", snippet: "s" }] }),
    ],
  });
  const res = await h.runToValue(h.search());
  assert.ok(res.sources.length > 0, "升级重试命中须返回来源");
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "序列必须 A,B,B——升级不重放（非 A,B,A,B）");
  assert.equal(h.executionCount("p"), 3, "总提交 = 池规模 2 + 升级重试 1");
  // 单行双要素：N/M 用量与升级事实同一行（第四批红线：不得另起一行 prepend）
  const lines = String(res.content ?? "").split("\n");
  const firstLine = lines[0];
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(firstLine, /已使用第\s*2\/2\s*个\s*key/, `首行须含 POOL-006 用量要素：${firstLine}`);
  assert.match(firstLine, /经全局代理重试/, `首行须含重试事实要素（PX-007 首行约束 #120 重钉）：${firstLine}`);
  assert.ok(lines.length >= 1 && !lines.slice(1).some((l) => /已使用第/.test(l)), "N/M 用量不得另起一行");
  assert.ok(!JSON.stringify(res).includes("gp-pass"), "结果面零认证明文");
});

test("R2：pool×升级失败——B 经 gp 重试仍败 → 终态 NETWORK + 池明细不丢 +「升级失败」要素，序列 A,B,B", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: undefined,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 经全局代理仍凭据拒绝" }),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "序列必须 A,B,B——A 已 401 拒过永不二提");
  assert.equal(h.executionCount("p"), 3, "总提交 = 池规模 2 + 升级重试 1（每 key direct ≤1）");
  assert.equal(err.details.attempts.length, 1, "attempts 按条目单条");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.NETWORK, "升级仍失败记录码恒 NETWORK（码归因契约不变）");
  assert.match(a.reason, new RegExp(`经全局代理重试仍失败（http://gp-host\\.invalid:8080，失败阶段：${ENTRY_CODES.CREDENTIALS}）`), `重试失败要素+脱敏目标+失败阶段（#120 重钉）：${a.reason}`);
  assert.deepEqual(a.pool, { size: 2, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }] }, "R1：升级失败池明细不得丢（直连阶段逐 key 码）");
  assert.match(err.message, /含经全局代理重试仍失败条目/, "终态消息须含重试失败要素（PX-008 #120 重钉）");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 收敛轮案1（lead 裁决）：升级失败续轮 code2 结构化判据——三元池 fixture
// ────────────────────────────────────────────────────────────────────────────────────────
const THREE_REFS = [REF_A, REF_B, REF_C];
const FOUR_REFS = [REF_A, REF_B, REF_C, REF_D];

/** 逐 call 的 key 身份（sol 终局二批③：防换 key 路由数不变的假绿——同形直连/升级序列下 key 错位不可见）。 */
function callKeys(h, entryId) {
  return h.backend("tavily").calls.filter((c) => c.entryId === entryId).map((c) => c.ctx?.key);
}

test("案1：code2∈轮替集 → 剩余候选 fresh direct 续轮（序列 A,B,B,C），升级失败后续轮命中零静默", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: THREE_REFS,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 经全局代理仍凭据拒绝" }),
      stepSuccess({ sources: [{ url: "https://syn.host/3", title: "t", snippet: "s" }] }),
    ],
  });
  const res = await h.runToValue(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp", "direct"], "序列必须 A,B,B,C——code2（credentials）∈ 轮替集 → C fresh direct 续轮");
  assert.equal(h.executionCount("p"), 4, "总提交 = 池规模 3 + 升级重试 1");
  assert.deepEqual(callKeys(h, "p"), ["syn-key:A", "syn-key:B", "syn-key:B", "syn-key:C"], "逐 call key 身份：A,B,B（升级腿同 key 恢复）,C——防换 key 假绿");
  assert.ok(res.sources.length > 0, "C 命中须返回来源");
  const firstLine = String(res.content ?? "").split("\n")[0];
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(firstLine, /已使用第\s*3\/3\s*个\s*key/, `续轮命中首行用量要素（直连形态，无升级要素）：${firstLine}`);
  assert.ok(!/经全局代理(升级|重试)/.test(firstLine), "C 为直连命中——首行无改道要素（守卫扩展）");
  // escMeta 全路径传递禁静默：升级失败→续轮命中事实经脱敏日志承载
  assert.ok(
    h.logCapture.entries.some((e) => e.level === "warn" && e.message === "search-chain 重试失败后续轮命中" && e.rest?.[0]?.target === "http://gp-host.invalid:8080"),
    `升级失败后续轮命中须有脱敏日志事件（target 脱敏）：${JSON.stringify(h.logCapture.entries.map((e) => e.message))}`,
  );
  assert.ok(!h.logCapture.lines.some((l) => l.includes("gp-pass")), "日志面零认证明文");
});

test("案1：code2∉轮替集（escB=NETWORK）→ 池语义停，C 零执行（序列 A,B,B，总提交 3）", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: THREE_REFS,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 经全局代理仍网络失败" }),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "code2=NETWORK ∉ 轮替集 → 停，C 零执行");
  assert.equal(h.executionCount("p"), 3, "总提交 = A,B,B-gp 三次，C 零拨号");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.NETWORK, "对外升级归因恒 NETWORK（两口径分离）");
  assert.match(a.reason, new RegExp(`经全局代理重试仍失败（http://gp-host\\.invalid:8080，失败阶段：${ENTRY_CODES.NETWORK}）`), `失败阶段用 code2（内部口径）：${a.reason}`);
  assert.deepEqual(a.pool, { size: 3, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }] }, "池明细 = 直连阶段逐 key 码（C 未试不入 tried）");
  assert.match(err.message, /含经全局代理重试仍失败条目/);
});

test("案1+第四批：esc 超时 = 硬终结——到期后升级 handle aborted/closed，放迟到 res2 后 C 仍零执行", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: THREE_REFS,
    timeoutMs: 1000,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）", consumeMs: 100 }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败", consumeMs: 100 }),
      stepLate({ sources: [{ url: "https://syn.host/late", title: "t", snippet: "s" }], resolveAfterMs: 2000 }),
    ],
  });
  const err = await h.runToError(h.search());
  // sol 终局二批②（动态化）：runUntilSettled 于 outcome 落定即停拨——迟到 res2 需手动拨钟越过到期点
  // （esc 腿起于 t=200、late 2000ms → 到期 t=2200）让其**真 resolve**，落进已 settle 的 race（done 守卫忽略）。
  h.clock.advance(2000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "esc 腿在途到期 → 硬终结，C 零执行（不可当 code2 轮替续轮）");
  assert.equal(h.executionCount("p"), 3, "迟到 res2 真 resolve 后总提交仍 3——迟到结果零新出站、零复活（非静态推演）");
  const gpHandle = h.transport.handles.filter((x) => x.entry.id === "p")[2];
  assert.equal(gpHandle?.closed, true, "到期后升级 transport handle 必须已 close（在途取消，A6）");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.TIMEOUT, "升级在途到期 = TIMEOUT 归因");
  assert.match(a.reason, /直连失败；经全局代理重试（http:\/\/gp-host\.invalid:8080）在途时条目预算到期（已取消）/, `在途到期文案：${a.reason}`);
  assert.deepEqual(a.pool, { size: 3, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }] }, "池明细不丢（R1）");
  assert.match(err.message, /含经全局代理重试仍失败条目/, "「升级失败」要素保留");
});

test("第四批②：escB 在途瞬间宿主 abort → 立即 cancelled（硬），C 零执行、迟到零复活", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: THREE_REFS,
    timeoutMs: 1000,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）", consumeMs: 100 }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败", consumeMs: 100 }),
      stepLate({ sources: [{ url: "https://syn.host/late2", title: "t", snippet: "s" }], resolveAfterMs: 5000 }),
    ],
  });
  const ac = new AbortController();
  const p = h.search({ query: "合成查询" }, ac.signal);
  // 分段拨钟 + 微任务落定，直至升级腿在途（late 计时器挂起）：初始微任务窗（key 解析）也吸收进拨钟节奏
  for (let i = 0; i < 6 && !routeSeq(h, "p").includes("gp"); i++) {
    h.clock.advance(100);
    await new Promise((r) => setImmediate(r));
  }
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "abort 时点必须恰为升级腿在途");
  ac.abort();
  const err = await h.runToError(p);
  // sol 终局二批②（动态化）：abort 在 t≈200（late 5000ms → 到期 t≈5200）——手动拨钟越过到期点让迟到
  // res2 真 resolve，再验终态：cancelled 链不复活、零新出站。
  h.clock.advance(6000);
  await new Promise((r) => setImmediate(r));
  assert.equal(err.name, "AbortError", "宿主取消 = 立即 cancelled（race 内即时收敛，无 await 后再拨）");
  assert.equal(h.executionCount("p"), 3, "C 零执行；迟到 res2 真 resolve 后仍零新出站");
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp"], "迟到结果不得追加出站");
});

test("第四批③：已升级且到期——escMeta 态主循环先认，禁被纯 timeout 备态压成「未升级」", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: THREE_REFS,
    timeoutMs: 1000,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）", consumeMs: 100 }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败", consumeMs: 100 }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 经全局代理仍凭据拒绝", consumeMs: 100 }),
      stepHang(),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp", "direct"], "code2（credentials）∈ 轮替集 → C 续轮（在途到期）");
  assert.equal(h.executionCount("p"), 4);
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.TIMEOUT);
  assert.match(a.reason, /直连失败；经全局代理重试（http:\/\/gp-host\.invalid:8080）仍失败（失败阶段：ENTRY_CREDENTIALS）后剩余候选条目预算到期（已取消）/, `「已重试且到期」态文案（重试事实+code2+到期，#120 重钉）：${a.reason}`);
  assert.ok(!/未执行全局代理(升级|重试)/.test(a.reason), "禁被纯 timeout 备态压成「未重试」");
  assert.deepEqual(a.pool, { size: 3, tried: 3, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }, { index: 3, code: ENTRY_CODES.TIMEOUT }] }, "C 在途到期计入 tried（POOL-005①b）");
  assert.match(err.message, /含经全局代理重试仍失败条目/);
});

// ────────────────────────────────────────────────────────────────────────────────────────
// sol 终局 P1-①（lead 裁决）：code2 一次性消费——四元池反例，后续候选按本轮直连码，旧 code2 不作用
// ────────────────────────────────────────────────────────────────────────────────────────
test("sol终局 P1-①：四元池 C=BAD_RESPONSE——本轮直连码判硬终结，旧 code2（CREDENTIALS）不得续 D", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: FOUR_REFS,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 经全局代理仍凭据拒绝" }),
      stepFail({ code: ENTRY_CODES.BAD_RESPONSE, message: "C 上游响应异常" }),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp", "direct"], "code2 一次性消费 → C 按本轮码 BAD_RESPONSE 判硬终结");
  assert.equal(h.executionCount("p"), 4, "D 零执行（B 的旧 code2=CREDENTIALS 不得使 C 的 BAD_RESPONSE 续 D）");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.BAD_RESPONSE, "终局记录 = 末次候选（C）自身码，非升级腿 code2（推进面≠记录面）");
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(a.reason, new RegExp(`全部 3 个 key 失败：.*经全局代理重试（http://gp-host\\.invalid:8080）仍失败（失败阶段：${ENTRY_CODES.CREDENTIALS}）`), `池耗尽前缀（末码口径）+升级事实（脱敏 target+code2）：${a.reason}`);
  assert.deepEqual(a.pool, { size: 4, tried: 3, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }, { index: 3, code: ENTRY_CODES.BAD_RESPONSE }] }, "attempts 止于 C（tried=3），D 未试不入 tried");
  assert.match(err.message, /含经全局代理重试仍失败条目/);
});

test("sol终局 P1-①：四元池 C=CONTENT_POLICY——终止类按本轮码断链，旧 code2 不得续 D", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    refs: FOUR_REFS,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝（直连）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 直连网络失败" }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 经全局代理仍凭据拒绝" }),
      stepFail({ code: ENTRY_CODES.CONTENT_POLICY, message: "C 上游内容策略拒绝" }),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["direct", "direct", "gp", "direct"], "C 已拨号、按本轮码 CONTENT_POLICY 判终局");
  assert.equal(h.executionCount("p"), 4, "D 零执行（终止类不降级，FB-001/FB-005）");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.CONTENT_POLICY, "终局记录 = C 的 CONTENT_POLICY（esc 只供升级事实呈现）");
  // 来源 #292：NAM-008 key 量词「把」退役
  assert.match(a.reason, new RegExp(`全部 3 个 key 失败：.*经全局代理重试（http://gp-host\\.invalid:8080）仍失败（失败阶段：${ENTRY_CODES.CREDENTIALS}）`), `终止类 reason 仍带池前缀+升级事实：${a.reason}`);
  assert.deepEqual(a.pool, { size: 4, tried: 3, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }, { index: 3, code: ENTRY_CODES.CONTENT_POLICY }] }, "attempts 止于 C（tried=3）");
  assert.match(a.reason, /内容策略/, "内容策略终态要素保留（reason 带终止类归因文案）");
  assert.match(err.message, /上游内容策略明确拒绝（条目「池条目」），整次搜索已终止/, "终止类专用终态消息（FB-001；升级事实经 reason/issues 承载，不并入该消息）");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 收敛轮案3（lead 裁决）：safeMsg 兜底遮蔽补全——userinfo 含引号合法 URL × 宿主原值回显
// ────────────────────────────────────────────────────────────────────────────────────────
const QUOTED_URL = 'http://qu"ote:qpass@quote-host.invalid:7777/leak/path?apiKey=qq-secret';

test("案3：userinfo 含引号 × 宿主原值回显（return 面）——完整原值整体遮蔽，残段零泄", async () => {
  const err1 = await withEnv(
    makeSettingsState({
      mutateMode: "save-failed",
      errorEcho: `echo: ${QUOTED_URL}`,
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError(QUOTED_URL, "combo-safe-quoted-ret"),
  );
  assert.ok(err1.includes("http://quote-host.invalid:7777"), `完整原值须归一为 protocol//host：${err1}`);
  assert.ok(!err1.includes("qpass") && !err1.includes("/leak") && !err1.includes("qq-secret"), "残段零 path/query/凭据明文（token 劈断面封死）");
  assert.ok(!err1.includes(QUOTED_URL) && !err1.includes('qu"ote'), "完整原值与原始 userinfo 零留存");
});

test("案3：userinfo 含引号 × 宿主原值回显（throw 面）——同一共享 safeMsg 函数再验，零 mutate", async () => {
  await withEnv(
    makeSettingsState({
      credentialThrow: `rpc failed at ${QUOTED_URL}`,
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async ({ fetchStub }) => {
      const err2 = await commitEscalationError(QUOTED_URL, "combo-safe-quoted-throw");
      assert.ok(err2.includes("http://quote-host.invalid:7777"), `throw 面完整原值须归一：${err2}`);
      assert.ok(!err2.includes("qpass") && !err2.includes("/leak") && !err2.includes("qq-secret"), "throw 面残段零明文");
      assert.ok(!err2.includes(QUOTED_URL), "完整原值零留存");
      assert.equal(fetchStub.mutates().length, 0, "throw 路径零 mutate");
    },
  );
});

// ────────────────────────────────────────────────────────────────────────────────────────
// #120 新增 B 组（施工图）：池 × 自有代理触发腿——无键（默认开）台架；
// 自有代理腿 ENTRY_PROXY 建连族=armed 触发（PX-004 第 12 行）；改道腿复用失败 candidate 的 ctx.key
// （B1：key 单耗）；全程零纯直连出站；未知兜底/响应相位在自有腿零改道（B5/B6）。
// 台架判据 own=条目自有路由、gp=全局路由、direct=纯直连。
// ────────────────────────────────────────────────────────────────────────────────────────
const OWN_URL = "http://own-proxy.invalid:3128";
const OWN_EXTRA = { proxy: OWN_URL };

test("CB组B1：无键+池两 key+自有代理——candidate A 建连族失败 → 改道腿同 key=A 经全局一次、零纯直连；成功首行含来源=自有代理+重试要素", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO-B", {
    gate: "omit",
    entryExtra: OWN_EXTRA,
    steps: [
      stepFail({ code: ENTRY_CODES.PROXY, message: "A 自有代理 CONNECT 隧道被拒（建连相位）" }),
      stepSuccess({ sources: [{ url: "https://syn.host/b1", title: "t", snippet: "s" }] }),
    ],
  });
  const res = await h.runToValue(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["own", "gp"], "自有代理腿一次+改道一次，无纯直连、无重放");
  assert.deepEqual(callKeys(h, "p"), ["syn-key:A", "syn-key:A"], "B1：改道腿必须复用失败 candidate 的 ctx.key（key 单耗，不多耗 B）");
  assert.equal(h.executionCount("p"), 2, "总提交 2（自有 1+改道 1）");
  const firstLine = String(res.content ?? "").split("\n")[0];
  assert.match(firstLine, /自有代理失败/, `首行来源路径要素=自有代理失败后（PX-007 #120）：${firstLine}`);
  assert.match(firstLine, /经全局代理重试/, `首行重试事件要素：${firstLine}`);
  assert.ok(!JSON.stringify(res).includes("gp-pass"), "结果面零认证明文");
});

test("CB组B4：改道腿失败（code2=CREDENTIALS∈轮替集）→ 候选 B 续轮仍走自有路由、条目改道一次性（B 不再二次改道）、终态 attempts 携来源双要素+池明细", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO-B", {
    gate: "omit",
    entryExtra: OWN_EXTRA,
    steps: [
      stepFail({ code: ENTRY_CODES.PROXY, message: "A 自有代理建连失败" }),
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 经全局代理凭据拒绝（code2）" }),
      stepFail({ code: ENTRY_CODES.PROXY, message: "B 自有代理建连失败" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "永不被执行（改道一次性）" }),
    ],
  });
  const err = await h.runToError(h.search());
  assert.deepEqual(routeSeq(h, "p"), ["own", "gp", "own"], "序列 own(A),gp(A),own(B)——B 续轮自有路由且不再改道（一次为限）");
  assert.deepEqual(callKeys(h, "p"), ["syn-key:A", "syn-key:A", "syn-key:B"], "逐 call key：A,A,B——改道一次性后 B 只自有一次");
  assert.equal(h.executionCount("p"), 3, "B 的改道腿零执行");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.PROXY, "终态按末次候选自有建连失败码落定");
  assert.match(a.reason, /自有代理/, `reason 含自有代理来源要素：${a.reason}`);
  assert.match(a.reason, /重试/, `reason 披露已发生过一次全局重试（改道可见不静默）：${a.reason}`);
  assert.ok(!/升级/.test(a.reason), "reason 零「升级」字样");
  assert.deepEqual(a.pool?.outcomes?.map((o) => o.code), [ENTRY_CODES.PROXY, ENTRY_CODES.PROXY], "池明细保留两候选自有腿原码");
});

test("CB组B6守卫：自有代理腿未知兜底 ENTRY_NETWORK（无阶段无状态码）→ 零全局改道、池按原码语义停轮（未知兜底触发仅限直连态）", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO-B", {
    gate: "omit",
    entryExtra: OWN_EXTRA,
    steps: [
      stepFail({ code: ENTRY_CODES.NETWORK, message: "A 未知失败（分类兜底）" }),
      stepFail({ code: ENTRY_CODES.NETWORK, message: "B 不得被执行（非轮替码停池）" }),
    ],
  });
  const err = await h.runToError(h.search()).catch(() => null);
  assert.ok(err, "池按 ENTRY_NETWORK 原码语义停轮 → 终态 WebError");
  assert.deepEqual(routeSeq(h, "p"), ["own"], "自有腿未知兜底零全局改道（B6）：仅自有路由一次");
  assert.equal(h.executionCount("p"), 1, "零改道执行、零轮替续投（非轮替类原码停池）");
});

test("CB组B5守卫：自有代理腿响应相位失败（401/429）→ 轮替照常、全程零全局路由出站", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO-B", {
    gate: "omit",
    entryExtra: OWN_EXTRA,
    steps: [
      stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 自有代理 401" }),
      stepFail({ code: ENTRY_CODES.RATE_LIMITED, message: "B 自有代理 429" }),
    ],
  });
  await h.runToError(h.search()).catch(() => {});
  assert.deepEqual(routeSeq(h, "p"), ["own", "own"], "响应相位零改道（PX-003 要求1 保留面）");
});
