// Issue #88 面板面 + #120 二轮重钉：全局代理区块（PX-011 默认开翻转）+ 条目级双态开关（PX-012 三态退役）+
// T1 问号 tooltip 可达钉 + PX-013 全局区常驻披露钉 + secret 处置（PX-001#2/#3 不变）。
// OQ-5（#117 风格收尾）：全局开关可见标签字面定稿为零括注「失败后经全局代理重试」，
//   默认开语义由 aria-label 全句与 PX-013 常驻披露承担——钉在 PX-011#1 内。
// 翻转要点：全新安装开关呈开（省略=开）；拨开关不配地址保存=成功（组合拒绝废止）；三态单选组退役改双态
// retry-toggle；directOnly+自有 proxy 合法化（控件可用、保存受）；proxyOnly+自有 proxy 维持两闸拒。
// 复用 test/helpers/settings-panel-v02.js 替身（A-PX-4 增补 retry-toggle/retry-help 键，不改既有键）。
// 全程零真实网络、零真实定时器、合成凭据（syn-*.invalid）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  allNodes,
  byRole,
  collectStrings,
  fire,
  leaksIn,
  loadSection,
  makeSettingsState,
  one,
  opsOf,
  settle,
  act,
  withEnv,
} from "./helpers/settings-panel-v02.js";

const SYN_GLOBAL_URL = "http://syn-user:syn-pass@syn-proxy.invalid:8080";
const SYN_GLOBAL_REF = "search_chain_global_proxy";
const OWN_PROXY = "http://p.invalid:9000";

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

// ────────────────────────────────────────────────────────────────────────────────────────
// 1) PX-011#1（#120 翻转重钉）：全新安装开关呈开（省略=默认开、不实体化）；拨开关不配地址保存 →
//    成功落盘显式 true（组合拒绝废止，PX-002 a 态合法）、零凭据、零出站、状态仍呈「未配置」。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-011#1（#120 翻转）：全新安装开关呈 ON（省略=开）；拨开关不配地址保存=成功、显式 true 落盘、零凭据零出站、状态「未配置」", async () => {
  await withEnv(makeSettingsState(), async ({ fetchStub, state }) => {
    const { view, tree } = await openPanel("px-panel-1");
    const toggle = one(tree, ROLE.escalationToggle);
    assert.equal(toggle.props.checked, true, "全新安装（无键）开关须呈开（#120 默认翻转，原「须 OFF」断言废止）");
    assert.equal(state.user.proxyEscalation, undefined, "宿主存量无键=默认开，读取不实体化");
    assert.ok(visibleText(one(tree, ROLE.globalProxyStatus)).includes("未配置"), "全局代理状态须呈「未配置」");
    assert.ok(byRole(tree, ROLE.saveError).length === 0, "初始无错误节点（旧「拨到开即 alert」阻断面废止）");
    // OQ-5 定稿钉（Refs #117，lead 裁）：面板 switch 用户可见标签零括注=「失败后经全局代理重试」；
    // 「默认开」语义只保留在无障碍名（aria-label 全句）与 PX-013 首屏常驻披露两处，标签面不重复。
    const switchWrap = allNodes(tree).find((n) => String(n.props?.className ?? "").split(" ").includes("sc-escalation-switch"));
    assert.ok(switchWrap, "须有全局代理开关包裹节点（.sc-escalation-switch）");
    assert.equal(textOf(switchWrap), "失败后经全局代理重试", "OQ-5：可见标签字面零括注（不带「（默认开）」）");
    assert.ok(!/默认开/.test(textOf(switchWrap)), "OQ-5：标签面零「默认开」字样（默认信息归 aria-label 与常驻披露）");
    assert.equal(toggle.props["aria-label"], "失败后经全局代理重试（默认开）", "OQ-5：aria-label 维持全句（可访问面完整描述）");
    let next = await act(view, () => fire(toggle, "onChange", { target: { checked: false } }));
    next = await act(view, () => fire(one(next, ROLE.escalationToggle), "onChange", { target: { checked: true } }));
    assert.equal(one(next, ROLE.escalationToggle).props.checked, true, "开关为草稿字段：拨动即反映");
    next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
    assert.equal(byRole(next, ROLE.saveError).length, 0, "拨到开不配地址=合法保存（组合拒绝废止，PX-002 a 态），零错误节点");
    const mutes = fetchStub.mutates();
    assert.ok(mutes.length >= 1, "用户拨动过开关即显式落盘（PX-001 验收6：本区块保存写显式布尔键）");
    const ops = opsOf(mutes[mutes.length - 1]);
    assert.ok(
      ops.some((op) => op.op === "set" && op.path.join("/") === "proxyEscalation" && op.value === true),
      "拨到开保存须落盘显式 true（禁止「拨到开却省略」的歧义形态）",
    );
    assert.equal(state.user.proxyEscalation, true, "宿主 user 层开关显式落 true");
    assert.equal(fetchStub.credentialSets().length, 0, "零地址零 credentials/set");
    assert.equal(fetchStub.outbound.filter((u) => u.includes("syn-proxy")).length, 0, "面板对代理零连通性探测（PX-011#5）");
    assert.ok(visibleText(one(next, ROLE.globalProxyStatus)).includes("未配置"), "保存后状态仍呈「未配置」+指引语义（b 态呈现面）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 2) PX-011#2 + PX-001#2：保存带认证合成 URL → 凭据恰 1 次（原值一次）、mutate 体零明文、
//    引用落盘、状态呈脱敏目标、输入清空、重开无回显、凭据先写次序、零出站。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-011#2/PX-001#2：保存带认证 URL → 凭据恰 1 次先于 mutate、落盘仅引用、状态脱敏、重开无回显、零出站", async () => {
  await withEnv(makeSettingsState(), async ({ fetchStub, state, consoleStub }) => {
    const { view, tree } = await openPanel("px-panel-2");
    let next = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: SYN_GLOBAL_URL } }));
    next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
    const sets = fetchStub.credentialSets();
    assert.equal(sets.length, 1, "凭据恰写入 1 次");
    const setStrings = collectStrings(sets[0].body);
    assert.equal(setStrings.filter((s) => s === SYN_GLOBAL_URL).length, 1, "凭据服务收到原 URL 恰 1 次");
    const setRef = setStrings.find((s) => s !== SYN_GLOBAL_URL && /^search_chain_global_proxy[a-z0-9_]*$/.test(s));
    assert.match(setRef, /^search_chain_global_proxy_[a-z0-9]+$/, "凭据引用为唯一引用名（前缀+唯一尾）");
    assert.notEqual(setRef, SYN_GLOBAL_REF, "二次整改P0-B：首存不得写默认引用名（真唯一，防双面板并发首存撞名）");
    const mutes = fetchStub.mutates();
    assert.equal(mutes.length, 1, "恰 1 次 settings/mutate");
    const mutStrings = collectStrings(mutes[0].body);
    assert.ok(!mutStrings.some((s) => s.includes("syn-pass") || s.includes("syn-user")), "mutate 请求体零凭据明文");
    assert.ok(!mutStrings.some((s) => s.includes("://")), "mutate 请求体零明文 URL");
    assert.equal(sets[0].seq < mutes[0].seq, true, "次序：credentials/set 先于 settings/mutate");
    assert.equal(state.user.globalProxy, setRef, "宿主 user 层 globalProxy 仅落引用名（与凭据写入同 ref 原子切换）");
    const statusText = visibleText(one(next, ROLE.globalProxyStatus));
    assert.match(statusText, /http:\/\/syn-proxy\.invalid:8080/, "状态指示呈脱敏 scheme://host:port");
    assert.equal(one(next, ROLE.globalProxyInput).props.value, "", "保存成功后输入框清空");
    assert.equal(leaksIn(next, "syn-pass").length, 0, "渲染树零 syn-pass 泄漏");
    assert.equal(leaksIn(next, "syn-user").length, 0, "渲染树零 syn-user 泄漏");
    assert.ok(!consoleStub.text().includes("syn-pass"), "日志零明文（O8）");
    assert.equal(fetchStub.outbound.filter((u) => u.includes("syn-proxy")).length, 0, "面板对全局代理零连通性探测（PX-011#5）");
    const view2 = await loadSection("px-panel-2b");
    const tree2 = await settle(view2);
    assert.equal(one(tree2, ROLE.globalProxyInput).props.value, "", "重开面板输入框为空（无回显）");
    assert.equal(leaksIn(tree2, "syn-pass").length, 0, "重开面板零 syn-pass 泄漏");
    assert.ok(visibleText(one(tree2, ROLE.globalProxyStatus)).includes("已配置"), "重开后状态面呈「已配置」");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 3) PX-011#3：非 HTTP(S) 输入 → 拒绝保存、错误定位「全局代理」、草稿保留、零 mutate、零凭据（SET-004）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-011#3：非 HTTP(S) 输入拒绝保存——错误定位「全局代理」、草稿保留、零写入", async () => {
  await withEnv(makeSettingsState(), async ({ fetchStub }) => {
    const { view, tree } = await openPanel("px-panel-3");
    let next = await act(view, () => fire(one(tree, ROLE.globalProxyInput), "onChange", { target: { value: "ftp://syn-proxy.invalid" } }));
    next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
    const errText = byRole(next, ROLE.saveError).map(visibleText).join(" ");
    assert.ok(errText.includes("全局代理"), "错误须定位「全局代理」字段");
    assert.equal(one(next, ROLE.globalProxyInput).props.value, "ftp://syn-proxy.invalid", "草稿输入值保留");
    assert.equal(fetchStub.mutates().length, 0, "语法拒绝零 settings/mutate");
    assert.equal(fetchStub.credentialSets().length, 0, "语法拒绝零 credentials/set");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 3b) PX-011#4（#120 新增）：拨总闸到关保存 → 显式 false 落盘；关态区块呈 kill-switch 范围句
//     （含「自有代理的条目」要素）；重开回读 OFF。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-011#4（#120）：总闸拨到关保存 → 显式 false 落盘、重开回读 OFF、区块呈 kill-switch 范围句（含自有代理条目要素）", async () => {
  const state = makeSettingsState({ user: { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000, proxyEscalation: true, globalProxy: SYN_GLOBAL_REF } });
  await withEnv(state, async ({ fetchStub }) => {
    const { view, tree } = await openPanel("px-panel-3b");
    assert.equal(one(tree, ROLE.escalationToggle).props.checked, true, "预置 true 回读开");
    let next = await act(view, () => fire(one(tree, ROLE.escalationToggle), "onChange", { target: { checked: false } }));
    next = await act(view, () => fire(one(next, ROLE.escalationSave), "onClick"));
    const ops = opsOf(fetchStub.mutates().at(-1));
    assert.ok(
      ops.some((op) => op.op === "set" && op.path.join("/") === "proxyEscalation" && op.value === false),
      "关态保存须显式 false 落盘（kill-switch 显式可审计）",
    );
    assert.ok(
      !ops.some((op) => op.path.join("/").includes("globalProxy")),
      "关总闸不得动 globalProxy 引用（kill-switch 保留地址，重开即用）",
    );
    const sectionText = visibleText(allNodes(next));
    assert.match(sectionText, /关闭后.*(不|均不)(自动)?.*经全局代理重试/, "须呈 kill-switch 范围句（PX-013 常驻要素）");
    assert.match(sectionText, /自有代理/, "范围句须含「含配了自有代理的条目」要素（#120 语义）");
    const view2 = await loadSection("px-panel-3b2");
    const tree2 = await settle(view2);
    assert.equal(one(tree2, ROLE.escalationToggle).props.checked, false, "重开回读 OFF（显式 false 持久）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 4) PX-001#3：user 层预置全局代理明文 → 任意变更保存路径一并清零（set 值与 mutate 体零明文）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-001#3：user 层预置全局代理明文 → 无关离散保存一并清零，零明文出站", async () => {
  const state = makeSettingsState({ user: { entries: [{ id: "bing-x", type: "bing", name: "Bing", enabled: true }], useOfficialDeepSeekSearch: true, timeoutMs: 25000, globalProxy: SYN_GLOBAL_URL } });
  await withEnv(state, async ({ fetchStub, state: st }) => {
    const { view, tree } = await openPanel("px-panel-4");
    const statusText = visibleText(one(tree, ROLE.globalProxyStatus));
    assert.ok(!statusText.includes("syn-pass"), "状态面不呈明文（只写不回读）");
    let next = await act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    const mutes = fetchStub.mutates();
    assert.ok(mutes.length >= 1, "官方开关离散保存发生");
    const mutStrings = collectStrings(mutes[0].body);
    assert.ok(!mutStrings.some((s) => s.includes("syn-pass") || s.includes(":8080")), "mutate 请求体零全局代理明文");
    assert.equal(st.user.globalProxy, undefined, "保存后 user 层明文全局代理被清零（unset）");
    assert.equal(leaksIn(next, "syn-pass").length, 0, "渲染树零明文泄漏");
    // PX-001 验收6 后半：非本区块保存不得增删 proxyEscalation 键。
    const ops = opsOf(mutes[0]);
    assert.ok(!ops.some((op) => op.path.join("/") === "proxyEscalation"), "他区块保存不触碰 proxyEscalation 键（PX-001 验收6）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 5) PX-012#1（#120 重钉）：新建条目双态开关默认开（=省略不落盘、无「继承」字样、默认态零徽标）；
//    拨到关保存 → directOnly 落盘 + 卡片徽标「不全局重试」；拨回开保存 → proxyPin 键退钉。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012#1（#120 重钉）：新建条目开关默认开、保存不落盘 proxyPin、无「继承」字样、默认态零徽标；关→directOnly+徽标「不全局重试」；开→退钉省略", async () => {
  await withEnv(makeSettingsState(), async ({ state }) => {
    const { view, tree } = await openPanel("px-panel-5");
    let next = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
    const ghostId = one(next, ROLE.field, { field: "name" }).props["data-entry-id"];
    const sw = one(next, ROLE.retryToggle, { entryId: ghostId });
    assert.equal(sw.props.checked, true, "新建条目开关默认呈开（=省略=默认开）");
    assert.ok(!visibleText(one(next, ROLE.editor)).includes("继承"), "编辑器零「继承」字样（三态语义退役，PX-012 要求2）");
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const saved = state.user.entries.find((e) => e.id === ghostId);
    assert.ok(saved, "新条目落盘");
    assert.ok(!Object.prototype.hasOwnProperty.call(saved, "proxyPin"), "开=默认值不落盘（PX-006 双态：开≡省略）");
    assert.equal(byRole(next, ROLE.pinBadge, { entryId: ghostId }).length, 0, "默认态（开）卡片零徽标（PX-012 要求5）");
    // 拨到关保存 → directOnly 落盘 + 徽标。
    next = await act(view, () => fire(one(next, ROLE.edit, { entryId: ghostId }), "onClick"));
    assert.equal(one(next, ROLE.retryToggle, { entryId: ghostId }).props.checked, true, "回读默认开");
    next = await act(view, () => fire(one(next, ROLE.retryToggle, { entryId: ghostId }), "onChange", { target: { checked: false } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    assert.equal(state.user.entries.find((e) => e.id === ghostId).proxyPin, "directOnly", "关态落盘 directOnly（双态存储复用，PX-006 要求2）");
    assert.match(visibleText(one(next, ROLE.pinBadge, { entryId: ghostId })), /不全局重试/, "关态卡片徽标「不全局重试」（PX-012 要求5）");
    // 拨回开保存 → 退钉（键省略）。
    next = await act(view, () => fire(one(next, ROLE.edit, { entryId: ghostId }), "onClick"));
    assert.equal(one(next, ROLE.retryToggle, { entryId: ghostId }).props.checked, false, "回读关态");
    next = await act(view, () => fire(one(next, ROLE.retryToggle, { entryId: ghostId }), "onChange", { target: { checked: true } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    assert.ok(!Object.prototype.hasOwnProperty.call(state.user.entries.find((e) => e.id === ghostId), "proxyPin"), "开态保存退钉（directOnly 键移除，默认值不落盘）");
    assert.equal(byRole(next, ROLE.pinBadge, { entryId: ghostId }).length, 0, "退钉后卡片无徽标");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 6) PX-012#2（#120 翻转）：自有代理条目开关可用（默认可拨、关=directOnly 合法落盘）；
//    PAC 条目开关禁用 + 「PAC 路由自治，本开关不适用」；两者默认保存均不生成 proxyPin。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012#2（#120 翻转）：自有代理条目开关可用可关（关=directOnly 合法）；PAC 条目禁用+自治提示；默认保存零 proxyPin", async () => {
  const entries = [
    { id: "exa-prox", type: "exa", name: "Exa 代理", enabled: true, proxy: OWN_PROXY },
    { id: "bing-pac", type: "bing", name: "Bing PAC", enabled: true, proxy: { pac: "http://syn-pac.invalid:8765/a.pac" } },
  ];
  await withEnv(makeSettingsState({ user: { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 } }), async ({ state }) => {
    const { view, tree } = await openPanel("px-panel-6");
    // 自有代理条目：开关在场且可用（原「钉死控件禁用+钉死不适用」断言废止——#120 PX-012 验收3 反转）。
    let next = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "exa-prox" }), "onClick"));
    const sw = one(next, ROLE.retryToggle, { entryId: "exa-prox" });
    assert.ok(!sw.props.disabled, "自有代理条目「经全局代理重试」开关必须可用（#120 反转：自有代理失败可改道）");
    assert.equal(sw.props.checked, true, "自有代理条目默认开");
    next = await act(view, () => fire(one(next, ROLE.retryToggle, { entryId: "exa-prox" }), "onChange", { target: { checked: false } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const savedOwn = state.user.entries.find((e) => e.id === "exa-prox");
    assert.equal(savedOwn.proxyPin, "directOnly", "自有代理+directOnly=「关」态合法落盘（PX-006 要求2 合法化）");
    // PAC 条目：禁用 + 自治提示 + 保存零 proxyPin。
    next = await act(view, () => fire(one(next, ROLE.edit, { entryId: "bing-pac" }), "onClick"));
    const pacSw = one(next, ROLE.retryToggle, { entryId: "bing-pac" });
    assert.equal(pacSw.props.disabled, true, "PAC 条目开关禁用（PAC 自治，PX-012 验收4）");
    assert.match(visibleText(one(next, ROLE.editor)), /PAC.*(自治|不适用)/, "PAC 条目提示「PAC 路由自治，本开关不适用」");
    next = await act(view, () => fire(one(next, ROLE.field, { field: "name", entryId: "bing-pac" }), "onChange", { target: { value: "Bing PAC 改" } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const savedPac = state.user.entries.find((e) => e.id === "bing-pac");
    assert.ok(!Object.prototype.hasOwnProperty.call(savedPac, "proxyPin"), "PAC 保存永不生成 proxyPin 字段（PX-012 验收4）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 7) PX-012#3：编辑他条目不改变已存钉死值（ops 不含无关条目 proxyPin 变更）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012#3：编辑他条目保存不触及他条目已存钉死值", async () => {
  const entries = [
    { id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" },
    { id: "exa-b", type: "exa", name: "Exa 备用", enabled: true, proxyPin: "proxyOnly" },
  ];
  await withEnv(makeSettingsState({ user: { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 } }), async ({ fetchStub, state }) => {
    const { view, tree } = await openPanel("px-panel-7");
    let next = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
    next = await act(view, () => fire(one(next, ROLE.field, { field: "name", entryId: "tavily-a" }), "onChange", { target: { value: "Tavily 主改" } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const mutes = fetchStub.mutates();
    assert.ok(mutes.length >= 1, "改名保存发生");
    const ops = opsOf(mutes[mutes.length - 1]);
    assert.ok(!ops.some((op) => op.path.join("/").includes("entries/1") && op.path[op.path.length - 1] === "proxyPin"), "ops 不含条目 1（exa-b）的 proxyPin 变更");
    const saved = state.user.entries.find((e) => e.id === "exa-b");
    assert.equal(saved.proxyPin, "proxyOnly", "他条目已存钉死值不变");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 8) PX-012#4（#120 翻转）：directOnly + 自有 proxy = 合法「关」态——读取不崩溃、开关可用呈关、
//    改名保存被接受落盘（原「两闸同拒」断言废止）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012#4（#120 翻转）：directOnly+自有 proxy 合法化——读取不崩溃、开关可用呈关、保存被接受并保留 directOnly", async () => {
  const entries = [
    { id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A", proxy: OWN_PROXY, proxyPin: "directOnly" },
  ];
  await withEnv(makeSettingsState({ user: { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 } }), async ({ fetchStub, state }) => {
    const { view, tree } = await openPanel("px-panel-8");
    let next = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-a" }), "onClick"));
    const sw = one(next, ROLE.retryToggle, { entryId: "tavily-a" });
    assert.ok(!sw.props.disabled, "关态自有代理条目开关可用（PX-012 要求3：控件对自有代理条目不禁用）");
    assert.equal(sw.props.checked, false, "directOnly 回读为关");
    next = await act(view, () => fire(one(next, ROLE.field, { field: "name", entryId: "tavily-a" }), "onChange", { target: { value: "Tavily 关态改" } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    assert.equal(byRole(next, ROLE.saveError).length, 0, "两闸须接受关态自有代理组合（#120 合法化，原拒绝断言废止）");
    const saved = state.user.entries.find((e) => e.id === "tavily-a");
    assert.equal(saved.name, "Tavily 关态改", "保存成功落盘");
    assert.equal(saved.proxyPin, "directOnly", "未拨开关不改关态存储形态");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 8b) PX-012#4 保留面：proxyOnly + 自有 proxy 矛盾格——读取不崩溃、保存仍被写闸拒绝并定位 proxyPin。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012#4 保留面：proxyOnly+自有 proxy 矛盾组合读取不崩溃；保存仍被两闸拒绝并定位 entries[i].proxyPin", async () => {
  const entries = [
    { id: "tavily-x", type: "tavily", name: "Tavily 矛盾", enabled: true, credentialRef: "TAVILY_KEY_A", proxy: OWN_PROXY, proxyPin: "proxyOnly" },
  ];
  await withEnv(makeSettingsState({ user: { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 } }), async ({ fetchStub, state }) => {
    const { view, tree } = await openPanel("px-panel-8b");
    let next = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "tavily-x" }), "onClick"));
    next = await act(view, () => fire(one(next, ROLE.field, { field: "name", entryId: "tavily-x" }), "onChange", { target: { value: "不该落盘" } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const errText = byRole(next, ROLE.saveError).map(visibleText).join(" ");
    assert.match(errText, /proxyPin/, "矛盾组合错误须定位 entries[i].proxyPin（PX-006 要求2 保留）");
    assert.equal(fetchStub.mutates().length, 0, "写闸拒绝零 settings/mutate");
    assert.equal(state.user.entries.find((e) => e.id === "tavily-x").name, "Tavily 矛盾", "拒绝后条目内容未变");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 8c) PX-012 验收3：legacy proxyOnly（无自有代理）条目——徽标「经全局代理」、开关可用呈开；
//     拨到关保存 → 退钉成功（读兼容值可被用户迁出，不再新写）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-012 验收3（#120）：legacy proxyOnly 条目徽标「经全局代理」、开关可用；拨关保存退钉 directOnly", async () => {
  const entries = [
    { id: "legacy-po", type: "bing", name: "Legacy 仅全局", enabled: true, proxyPin: "proxyOnly" },
  ];
  await withEnv(makeSettingsState({ user: { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 } }), async ({ state }) => {
    const { view, tree } = await openPanel("px-panel-8c");
    assert.match(visibleText(one(tree, ROLE.pinBadge, { entryId: "legacy-po" })), /经全局代理/, "proxyOnly 徽标统一「经全局代理」口径（PX-012 要求5，#117 措辞）");
    let next = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "legacy-po" }), "onClick"));
    const sw = one(next, ROLE.retryToggle, { entryId: "legacy-po" });
    assert.ok(!sw.props.disabled, "proxyOnly 读兼容条目开关可见可拨（拨动即退出钉死语义）");
    next = await act(view, () => fire(one(next, ROLE.retryToggle, { entryId: "legacy-po" }), "onChange", { target: { checked: false } }));
    next = await act(view, () => fire(one(next, ROLE.editorSubmit), "onClick"));
    const saved = state.user.entries.find((e) => e.id === "legacy-po");
    assert.equal(saved.proxyPin, "directOnly", "proxyOnly 拨关 → directOnly 落盘（迁出 legacy 值，新写停用 proxyOnly）");
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 9) T1（#120 新增）：条目编辑器问号 tooltip——键盘聚焦可达（button/a[tabIndex] 形态）、
//    无障碍文本四要素齐备（触发面/仅一次/关闭=仅当前路径/全局开关+默认开）、零「升级」。
// ────────────────────────────────────────────────────────────────────────────────────────
test("T1（#120）：retry-help 问号键盘聚焦可达（ROLE=button 形态），无障碍名含四要素、零「升级」字样", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { view, tree } = await openPanel("px-panel-t1");
    let next = await act(view, () => fire(one(tree, ROLE.add), "onClick"));
    const ghostId = one(next, ROLE.field, { field: "name" }).props["data-entry-id"];
    const help = one(next, ROLE.retryHelp, { entryId: ghostId });
    const focusable = help.tagName === "button" || (help.tagName === "a" && help.props.href !== undefined) || (typeof help.props.tabIndex === "number" && help.props.tabIndex >= 0);
    assert.ok(focusable, `tooltip 触发器须键盘聚焦可达（button/a/tabIndex≥0），实际 tag=${help.tagName} tabIndex=${help.props.tabIndex}`);
    const a11y = String(help.props["aria-label"] ?? help.props.title ?? "") || visibleText(help);
    assert.match(a11y, /直连.*自有代理|自有代理.*直连/, "要素1：触发面=直连或自有代理建连失败");
    assert.match(a11y, /重试一次/, "要素2：经全局代理重试一次（一次为限）");
    assert.match(a11y, /关闭.{0,4}(=|即|表示)?.{0,4}仅当前路径|仅当前路径/, "要素3：关闭=仅当前路径");
    assert.match(a11y, /(全局|总闸).{0,12}(默认开|设置)|默认开/, "要素4：全局开关说明（默认开）");
    // 规格 PX-012 四要素同步（sol 终评非阻塞①）：条目自身代理优先／全局代理需已配置／逐事件可见。
    assert.match(a11y, /自有代理[^。；]{0,10}优先/, "要素5（PX-012）：条目自身代理优先");
    assert.match(a11y, /建连成功[^。；]{0,20}业务失败[^。；]{0,8}绝不改道|业务失败[^。；]{0,8}绝不改道/, "要素6（PX-003/P1-1）：建连成功后的供应商侧业务失败绝不改道");
    assert.match(a11y, /全局代理[^。；]{0,8}已配置|已配置[^。；]{0,10}才[^。；]{0,6}改道/, "要素7（PX-002 置备前提）：全局代理需已配置");
    assert.match(a11y, /(改道|重试)[^。；]{0,12}可见/, "要素8（PX-007）：每次改道在结果与诊断可见");
    assert.ok(!/升级/.test(a11y), `tooltip 零「升级」字样（#117）：${a11y}`);
  });
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 10) PX-013（#120 新增）：全局区常驻披露——无需任何触发条件/失败事件/重开会话，初始渲染即含
//     默认开、经全局代理重试、总闸可关范围（含自有代理条目）、改道可见四要素；零「升级」。
// ────────────────────────────────────────────────────────────────────────────────────────
test("PX-013（#120）：全局区首屏常驻披露=四要素齐备（默认开/经全局代理重试/总闸可关范围含自有代理/改道可见），零「升级」", async () => {
  await withEnv(makeSettingsState(), async () => {
    const { tree } = await openPanel("px-panel-13");
    const text = visibleText(allNodes(tree));
    assert.match(text, /默认开/, "要素1：默认开（#120 翻转）");
    assert.match(text, /经全局代理重试/, "要素2：「经全局代理重试」事件语义");
    assert.match(text, /(总闸|全局开关|关闭后).*(自有代理|可关)|可关/, "要素3：总闸可关且范围含自有代理条目");
    assert.match(text, /(重试|改道).{0,16}(可见|状态行|诊断)|可见/, "要素4：改道事件在结果与诊断可见");
    // 规格 PX-011 常驻披露四要素同步（sol 终评非阻塞①）：自有代理优先／置备前提／业务失败不改道。
    assert.match(text, /优先走自有代理|自有代理[^。；]{0,12}优先/, "要素5（PX-011）：自有代理优先");
    assert.match(text, /建连成功[^。；]{0,24}业务失败[^。；]{0,8}绝不改道|业务失败[^。；]{0,8}绝不改道/, "要素6（PX-003/P1-1）：业务失败绝不改道");
    assert.match(text, /全局代理地址[^。；]{0,8}已配置|未配置[^。；]{0,6}不改道/, "要素7（PX-002 置备前提）：全局代理已配置方可改道");
    assert.ok(!/升级/.test(text), "全局区零「升级」字样（#117 全量重钉）");
  });
});
