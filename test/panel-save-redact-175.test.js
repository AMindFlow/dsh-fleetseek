// #175 条目2（Refs #175）：三条保存路径失败呈现脱敏统一走 safeMsg——注入含 userinfo 的宿主拒载
// 回显，断言 role=alert 文本零明文。
// 根因（Issue #175 正文）：safeMsg 边界此前只住在 commitEscalation；submitEditor 失败分支缺
//   URL-userinfo 剥离与条目代理明文覆盖（只遮 key/pool 缓冲）；commitDiscrete 全无脱敏而该路 ops
//   含条目 proxy 明文（继承条目整单具化/重排/移除均带 proxy 原值）。宿主拒绝消息回显被拒负载时，
//   明文凭据/代理 userinfo 直入 role=alert。
// 修法：safeMsg 提为同形写路共用边界（commitDiscrete / submitEditor / commitEscalation，另含同形
//   第四路 commitPacUnsandboxed——#176「规则应一致适用而部分缺失」类，全部同形写路一并装架）。
// 遮蔽次序（与 #88 批三案3 同根因）：先会话明文整体字面遮蔽（userinfo 含引号等原始字符时
//   token 正则会劈断残段泄 host/凭据片段），再通用 URL token 归一（fail-closed）。
// SKIP 声明（#176）：commitDiscrete 的 buildOps-throw 支与 finalizeOps 闸支文案来自本地校验闸
//   （路径/字段族形、禁嵌值回显，见 src/config.js invalid() 文案面），非宿主回显面——共用边界已
//   接线（代码级），注入格不适用，见文末 skip 格。
// 红线：全本地桩（同源 fetch 替身）；测试 URL/key 均合成 .invalid，零真实出站、零真实凭据。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE, SYNTH_KEY,
  allNodes, byRole, fire, loadSection, leaksIn, makeSettingsState, one, settle, act, withEnv,
} from "./helpers/settings-panel-v02.js";

// ─── 合成明文（全 .invalid；userinfo/path/query 为泄漏断言锚点）───────────────────────
const PROXY_PLAIN = "http://dv-user:dv-pass@persist-host.invalid:3128/x?q=1";
const QUOTED_PROXY = 'http://q-user:q"p@qhost.invalid:3128'; // userinfo 含原始引号（批三案3 同形）
const SUBMIT_URL = "http://s-user:s-pass@submit-host.invalid:7777/p?apiKey=k-syn-val";
const NEXT_URL = "http://next-user:next-pass@next-proxy.invalid:9998"; // escalation 区块本次输入（既有面）

const entryWith = (extra) => [{ id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A", ...extra }];
const GLOBAL_REF = "search_chain_global_proxy";

function textOf(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.children);
}
function visibleText(node) {
  return textOf(allNodes(node));
}
/** 全部 role=alert（data-role save-error，三写路错误槽共用锚点）呈现文本。 */
function alertText(tree) {
  return byRole(tree, ROLE.saveError).map(visibleText).join(" ");
}

async function openPanel(tag) {
  const view = await loadSection(tag);
  return { view, tree: await settle(view) };
}

// ─── 格A/B · commitDiscrete（离散路：继承条目整单具化 ops 含条目 proxy 明文）─────────────

async function toggleInherited(tag, baseEntries, echo) {
  const state = makeSettingsState({
    base: { entries: baseEntries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    user: {}, // 纯继承世界：开关整单具化 user.entries（整段遮蔽语义）→ ops set 行含 proxy 明文
    mutateMode: "save-failed",
    errorEcho: echo,
  });
  return withEnv(state, async () => {
    const { view, tree } = await openPanel(tag);
    const next = await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "tavily-a" }), "onChange", { target: { checked: false } }));
    return { alert: alertText(next), tree: next, echo };
  });
}

function assertNoPlaintext(alert, echo, masked, tag) {
  assert.ok(alert.includes("保存失败"), `${tag}：宿主拒绝原因须仍呈现（可操作面不受损）：${alert}`);
  assert.ok(alert.includes(masked), `${tag}：脱敏形 protocol//host[:port] 须保留供操作：${alert}`);
  const userinfo = echo.match(/\/\/([^/@]*)@/)?.[1] ?? "‹无userinfo›";
  assert.ok(!alert.includes(userinfo), `${tag}：alert 零 userinfo 明文「${userinfo}」：${alert}`);
  const query = echo.includes("?") ? echo.slice(echo.indexOf("?")) : "";
  if (query) assert.ok(!alert.includes(query), `${tag}：alert 零 query 明文「${query}」：${alert}`);
}

test("#175-2 格A commitDiscrete：宿主回显条目 proxy 明文（userinfo+query）→ alert 零明文、留脱敏形", async () => {
  const { alert, tree, echo } = await toggleInherited("175-discrete-plain", entryWith({ proxy: PROXY_PLAIN }), `reject payload: ${PROXY_PLAIN}`);
  assertNoPlaintext(alert, echo, "http://persist-host.invalid:3128", "格A");
  assert.ok(!alert.includes("/x?q=1"), `格A：path/query 零明文：${alert}`);
  assert.deepEqual(leaksIn(tree, "dv-pass"), [], "格A：整面板（文本+props）零 dv-pass 泄漏");
});

test("#175-2 格B commitDiscrete：userinfo 含原始引号——字面整体遮蔽必须先于 token 正则（劈断残段=泄漏）", async () => {
  const { alert, tree, echo } = await toggleInherited("175-discrete-quoted", entryWith({ proxy: QUOTED_PROXY }), `see ${QUOTED_PROXY}`);
  assert.ok(alert.includes("保存失败"), `格B：原因面保留：${alert}`);
  assert.ok(alert.includes("http://qhost.invalid:3128"), `格B：完整原值整体归一为脱敏形：${alert}`);
  assert.ok(!alert.includes('q"p') && !alert.includes("q-user"), `格B：引号 userinfo 零明文（token 正则劈断残段不得残留）：${alert}`);
  assert.deepEqual(leaksIn(tree, 'q"p'), [], "格B：整面板零引号 userinfo 泄漏");
  assert.ok(echo.includes(QUOTED_PROXY), "格B 前置：回显确实携带原始含引号 URL");
});

// ─── 格C/D · submitEditor（编辑器路：条目代理明文覆盖 + key 缓冲联合回显）───────────────

async function submitEditorWith(tag, { entry, proxyText, keyText, echo }) {
  const state = makeSettingsState({
    user: { entries: entry, useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    mutateMode: "save-failed",
    errorEcho: echo,
  });
  return withEnv(state, async () => {
    const { view, tree } = await openPanel(tag);
    let t = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
    if (keyText !== undefined) {
      t = await act(view, () => fire(one(t, ROLE.field, { entryId: "tavily-a", field: "key" }), "onChange", { target: { value: keyText } }));
    }
    if (proxyText !== undefined) {
      t = await act(view, () => fire(one(t, "proxy-field", { entryId: "tavily-a" }), "onChange", { target: { value: proxyText } }));
    }
    t = await act(view, () => fire(one(t, ROLE.editorSubmit), "onClick"));
    return { alert: alertText(t), tree: t };
  });
}

test("#175-2 格C submitEditor：宿主回显本次条目 proxy 明文 → editorError 零 userinfo/query、留脱敏形", async () => {
  const { alert } = await submitEditorWith("175-editor-plain", {
    entry: entryWith({}),
    proxyText: SUBMIT_URL,
    echo: `synthetic save failure (echo: ${SUBMIT_URL})`,
  });
  assert.ok(alert.includes("保存失败"), `格C：原因面保留：${alert}`);
  assert.ok(alert.includes("http://submit-host.invalid:7777"), `格C：脱敏形保留：${alert}`);
  assert.ok(!alert.includes("s-pass") && !alert.includes("k-syn-val"), `格C：userinfo/query 零明文：${alert}`);
  assert.ok(!alert.includes("/p?apiKey="), `格C：path 零明文：${alert}`);
});

test("#175-2 格D submitEditor：key 槽明文×引号 proxy 联合回显 → 双缓冲全遮（旧面只遮 key 缓冲）", async () => {
  const { alert, tree } = await submitEditorWith("175-editor-quoted", {
    entry: entryWith({}),
    keyText: SYNTH_KEY,
    proxyText: QUOTED_PROXY,
    echo: `dup: ${SYNTH_KEY} @ ${QUOTED_PROXY}`,
  });
  assert.ok(!alert.includes(SYNTH_KEY), `格D：key 槽明文零回显（旧面既有能力，回归保钉）：${alert}`);
  assert.ok(!alert.includes('q"p') && !alert.includes("q-user"), `格D：条目 proxy 缓冲明文零泄漏（旧面缺口）：${alert}`);
  assert.ok(alert.includes("[redacted]"), `格D：key 遮标形保留：${alert}`);
  assert.ok(alert.includes("http://qhost.invalid:3128"), `格D：proxy 脱敏形保留：${alert}`);
  // 输入框草稿豁免位（key/proxy 只写缓冲 value）之外零泄漏——proxy-field 草稿值是用户刚录入的
  // V5-7 只写缓冲（与 data-field=key 槽同豁免类，非持久值回显）：
  const keyHits = leaksIn(tree, SYNTH_KEY, { allowDraftInput: true });
  assert.deepEqual(keyHits.filter((h) => !h.includes("key")), [], `格D：key 明文只准住 data-field=key 只写槽：${keyHits}`);
  const proxyHits = leaksIn(tree, 'q"p');
  assert.deepEqual(proxyHits.filter((h) => !h.includes("proxy-field")), [], `格D：proxy 明文只准住 proxy-field 只写缓冲，alert 必须全遮：${proxyHits}`);
});

// ─── 格E · commitEscalation 新覆盖：回显含条目 proxy 明文（旧 safeMsg 只遮本次 URL/keys）──

test("#175-2 格E commitEscalation：回显含他条目 proxy 引号明文 → 共用边界零明文（本次 URL 面不回归）", async () => {
  const state = makeSettingsState({
    user: {
      entries: entryWith({ proxy: QUOTED_PROXY }),
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
      proxyEscalation: false,
      globalProxy: GLOBAL_REF,
    },
    mutateMode: "save-failed",
    errorEcho: `conflict: ${NEXT_URL} / ${QUOTED_PROXY}`, // 本次 URL（旧面已遮）×他条目 proxy 明文（旧面缺口）
  });
  const alert = await withEnv(state, async () => {
    const { view, tree } = await openPanel("175-esc-entryproxy");
    let next = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: NEXT_URL } }));
    next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
    return alertText(next);
  });
  assert.ok(alert.includes("http://next-proxy.invalid:9998"), `格E：本次 URL 脱敏面不回归（#88 批三既有语义）：${alert}`);
  assert.ok(!alert.includes('q"p') && !alert.includes("q-user"), `格E：条目 proxy 引号明文零泄漏（token 劈断残段）：${alert}`);
  assert.ok(alert.includes("http://qhost.invalid:3128"), `格E：条目 proxy 脱敏形保留：${alert}`);
});

// ─── 格F · commitPacUnsandboxed（同形第四写路，#176 全同形装架）─────────────────────────

test("#175-2 格F commitPacUnsandboxed：拨动开关失败回显条目 proxy 明文 → alert 零明文（同形路同步装架）", async () => {
  const state = makeSettingsState({
    user: { entries: entryWith({ proxy: PROXY_PLAIN }), useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    mutateMode: "save-failed",
    errorEcho: `rejected: ${PROXY_PLAIN}`,
  });
  const alert = await withEnv(state, async () => {
    const { view, tree } = await openPanel("175-pac-plain");
    const next = await act(view, () => fire(one(tree, "pac-unsandboxed-toggle"), "onChange", { target: { checked: true } }));
    return alertText(next);
  });
  assert.ok(alert.includes("http://persist-host.invalid:3128"), `格F：脱敏形保留：${alert}`);
  assert.ok(!alert.includes("dv-pass") && !alert.includes("/x?q=1"), `格F：userinfo/path/query 零明文：${alert}`);
});

// ─── 格G · RPC 抛异常面（throw 支与 return 支同界——#88 批三「双分支」义务的新写路扩展）──

test("#175-2 格G commitDiscrete RPC 抛异常：fetch throw 消息回显 proxy 明文 → catch 面同界零明文", async () => {
  const state = makeSettingsState({
    base: { entries: entryWith({ proxy: PROXY_PLAIN }), useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    user: {},
    mutateThrow: `host crashed on: ${PROXY_PLAIN}`, // 同源 fetch 抛 TypeError（消息含回显）
  });
  const alert = await withEnv(state, async () => {
    const { view, tree } = await openPanel("175-discrete-throw");
    const next = await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "tavily-a" }), "onChange", { target: { checked: false } }));
    return alertText(next);
  });
  assert.ok(alert.includes("http://persist-host.invalid:3128"), `格G：脱敏形保留：${alert}`);
  assert.ok(!alert.includes("dv-pass") && !alert.includes("/x?q=1"), `格G：throw 面零明文：${alert}`);
});

// ─── 格H · 可操作原因面不受损（防过度遮蔽）+ 格I · 非回显支 SKIP ─────────────────────────

test("#175-2 格H 可操作原因透传：无回显的常规保存失败文案逐字保留（safeMsg 不吞普通文本）", async () => {
  const state = makeSettingsState({
    base: { entries: entryWith({}), useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
    user: {},
    mutateMode: "save-failed", // errorEcho 缺省空 → 消息 = "synthetic save failure"
  });
  const alert = await withEnv(state, async () => {
    const { view, tree } = await openPanel("175-discrete-plainreason");
    const next = await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "tavily-a" }), "onChange", { target: { checked: false } }));
    return alertText(next);
  });
  assert.ok(alert.includes("保存失败：synthetic save failure"), `格H：普通原因逐字透传（不得误伤可读性）：${alert}`);
});

test("#175-2 格I commitDiscrete buildOps-throw/finalizeOps 闸支：本地校验闸文案面（非宿主回显）", {
  skip: "#176 显式 SKIP：该两支文案来自本地校验闸（src/config.js invalid() 路径/字段族形，禁嵌值回显），构造不出宿主回显注入面；共用 safeMsg 接线为代码级覆盖（修复提交逐支落点），本文件不建伪注入格。",
}, () => {});
