// sol 第三轮+末批（Refs #88 #86）：联合 fixture——池（#86 credentialRefs）× 全局代理（#88）组合面，
// 禁「只两套各自绿」：px 侧与池侧断言同文件同 harness 交叉验证。覆盖：
//   案A 反例：条目级 globalProxy 族名明文标量两闸 deepEqual（统一闭集保留面）；
//   案B 反例：合法条目 id="proxyPin" 撞 legacy 重复 id 文案 → 写闸返回形不 throw（结构化标记分叉）；
//   批三 safeMsg：大写 scheme×return/throw 双分支、括号回显带端口、无 path；fail-closed 零明文；
//   R1 呈现共用：pin PROXY_ONLY / 升级 / 普通三路由同 finalizer——成功单行双要素、失败恒带 pool 明细；
//   R2 升级不重放：池轮替中失败 candidate 触发升级自该 candidate 恢复——出站序列 A,B,B（非 A,B,A,B）、
//     每 key direct ≤1、升级成功→完成 / 升级失败→终态归因（码归因契约不变）。
// 全程零真实网络、受控时钟、合成凭据（syn-*.invalid）。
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
import { stepFail, stepSuccess } from "./helpers/fake-backend.js";

// ─── 公共常量（与 px-oracle-* / px-cleanup-cross 同口径合成值）────────────────────────
const SYN_GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const SYN_GLOBAL_REF = "search_chain_global_proxy";
const NEXT_URL = "http://next-user:next-pass@next-proxy.invalid:9998";
const REF_A = "synthetic-ref:combo:A";
const REF_B = "synthetic-ref:combo:B";
const KEY_A = "syn-key-A";
const KEY_B = "syn-key-B";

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

async function commitEscalationError(spec, tag) {
  const { view, tree } = await openPanel(tag);
  let next = await act(view, () => fire(one(tree, ROLE.escalationToggle), "onChange", { target: { checked: true } }));
  next = await act(view, () => fire(one(next, ROLE.globalProxyInput), "onChange", { target: { value: NEXT_URL } }));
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
    async () => commitEscalationError({}, "combo-safe-upper-ret"),
  );
  assert.ok(err1.includes("http://upper-host.invalid:7777"), `大写 scheme 须归一为小写 protocol//host：${err1}`);
  assert.ok(!err1.includes("UPPER-PASS") && !err1.includes("up-q"), "return 面零 userinfo/query 明文");
  // throw 面（credentials/set 抛错回显）
  const err2 = await withEnv(
    makeSettingsState({
      credentialThrow: "boom at HTTPS://T-USER:T-PASS@t-host.invalid:8888",
      user: { ...bingOnly, globalProxy: SYN_GLOBAL_REF, proxyEscalation: false },
    }),
    async () => commitEscalationError({}, "combo-safe-upper-throw"),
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
    async () => commitEscalationError({}, "combo-safe-paren"),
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
    async () => commitEscalationError({}, "combo-safe-nopath"),
  );
  assert.ok(err.includes("http://nopath-host.invalid:9999"), `无 path 形须归一为 protocol//host:port：${err}`);
  assert.ok(!err.includes("nopath-pass"), "userinfo 零明文");
});

// ────────────────────────────────────────────────────────────────────────────────────────
// R1/R2 联合 fixture：池（credentialRefs 2 元）× 全局代理组合
// ────────────────────────────────────────────────────────────────────────────────────────
const GLOBAL_REF = "combo_global_proxy_ref";
const GLOBAL_URL = "http://gp-user:gp-pass@gp-host.invalid:8080";

function poolEntry(id, extra = {}) {
  return { id, type: "tavily", name: "池条目", enabled: true, credentialRefs: [REF_A, REF_B], ...extra };
}

async function poolHarness(t, clauses, { pin, steps }) {
  return await chainHarness(t, clauses, {
    entries: [poolEntry("p", pin ? { proxyPin: pin } : {})],
    credentialRefs: { [REF_A]: KEY_A, [REF_B]: KEY_B, [GLOBAL_REF]: GLOBAL_URL },
    extraConfig: { proxyEscalation: true, globalProxy: GLOBAL_REF },
    useOfficialDeepSeekSearch: false,
    steps: { p: steps },
  });
}

/** 出站路由序列：直连（无 routeOpts）与经全局代理（viaGlobal）逐次判定。 */
function routeSeq(h, entryId) {
  return h.transport
    .handles.filter((x) => x.entry.id === entryId)
    .map((x) => (x.opts && x.opts.viaGlobal === true ? "gp" : "direct"));
}

test("R1：pool×proxyOnly 成功——钉死池换 key 命中，首行冠「已使用第 2/2 把 key」（共用 finalizer 补注记），零升级", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: "proxyOnly",
    steps: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝" }), stepSuccess({ sources: [{ url: "https://syn.host/1", title: "t", snippet: "s" }] })],
  });
  const res = await h.runToValue(h.search());
  assert.ok(res.sources.length > 0, "池换 key 命中须返回来源");
  const firstLine = String(res.content ?? "").split("\n")[0];
  assert.match(firstLine, /已使用第\s*2\/2\s*把\s*key/, `钉死池成功首行须冠 POOL-006 用量要素（R1 共用 finalizer）：${firstLine}`);
  assert.ok(!/升级|全局代理/.test(firstLine), "钉死路径零升级要素（钉死与升级正交）");
  assert.deepEqual(routeSeq(h, "p"), ["gp", "gp"], "钉死仅代理：两把 key 全经全局代理出站、A 不重提");
  assert.equal(h.executionCount("p"), 2, "A,B 各一次（每 key 提交 ≤1）");
});

test("R1：pool×proxyOnly 失败——钉死池耗尽，attempts 单条 + 池明细不丢 + 钉死要素", async (t) => {
  const h = await poolHarness(t, "PX-POOL-COMBO", {
    pin: "proxyOnly",
    steps: [stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "A 凭据拒绝" }), stepFail({ code: ENTRY_CODES.CREDENTIALS, message: "B 凭据拒绝" })],
  });
  const err = await h.runToError(h.search());
  assert.equal(err.details.attempts.length, 1, "池明细仍按条目单条汇总");
  const a = err.details.attempts[0];
  assert.equal(a.code, ENTRY_CODES.CREDENTIALS);
  assert.match(a.reason, /条目钉死仅代理：全局代理失败/, "钉死要素保留");
  assert.deepEqual(a.pool, { size: 2, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.CREDENTIALS }] }, "R1：钉死失败 pool 明细不得丢");
  assert.deepEqual(routeSeq(h, "p"), ["gp", "gp"], "A,B 各一次经全局代理出站");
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
  assert.match(firstLine, /已使用第\s*2\/2\s*把\s*key/, `首行须含 POOL-006 用量要素：${firstLine}`);
  assert.match(firstLine, /经全局代理升级/, `首行须含升级事实要素（PX-007 首行约束）：${firstLine}`);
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
  assert.match(a.reason, new RegExp(`经全局代理升级仍失败（http://gp-host\\.invalid:8080，失败阶段：${ENTRY_CODES.CREDENTIALS}）`), `升级失败要素+脱敏目标+失败阶段：${a.reason}`);
  assert.deepEqual(a.pool, { size: 2, tried: 2, outcomes: [{ index: 1, code: ENTRY_CODES.CREDENTIALS }, { index: 2, code: ENTRY_CODES.NETWORK }] }, "R1：升级失败池明细不得丢（直连阶段逐 key 码）");
  assert.match(err.message, /含经全局代理升级仍失败条目/, "终态消息须含升级失败要素（PX-008 可见性）");
});
