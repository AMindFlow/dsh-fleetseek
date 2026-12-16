// WP-C 并行搜索面板区块先红锁定测试（#176 先红纪律：本文件负责写到红，实现后转绿；Refs #302）。
//
// 契约来源：docs/specs/draft/settings-ui.md 末尾「#302 并行搜索设置区块修订注」＋其
// 「二改注（2026-12-16 维护者目检拍板）」（#302 二改，本文件随动面）——
// 全局区「并行搜索」区块三控件（二改：标签「并行搜索」「并行上限」「快停门槛（可选）」，
// 三控件合并同一行，复用 #262 network-timing-rows 合并行同款家族；二改前=三行、标签
// 「多渠道并行搜索」「并行渠道上限（1–5）」「快停来源数（可选）」，旧字面已随二改退役）：
// 三态 select（data-field="parallel"，选项「关闭/智能判断/始终并行」取值 off/auto/always 逐字）、
// 并行上限下拉 select（data-field="parallelMaxProviders"，二改：选项=「不封顶」＋1…min(5,N)，
// N=启用且有凭据条目数与并行池判定同源；「不封顶」↔键省略；已存值 v∉选项列表且 1≤v≤5 追加列出）、
// 快停门槛数字输入（data-field="parallelMinResults"，placeholder「留空 = 关闭」不变）；
// 拨回「关闭」=键省略=单键 unset op；「?」helpTip 复用 #209 单源家族，三条披露文案字符级逐字不变
// （下方 COPY 常量从 spec 修订注机械剥括提取，非手打：node 提取 JSON.stringify 复核，
// 全角＝/×/半角 " = " 混排形态原样）。
// 寻址纪律：控件面 = 冻结的 data-field 字面（allNodes 谓词，不假设 ROLE/data-role 命名）；
// helpTip 面 = #185 无障碍名纪律（trigger aria-label=剥标记逐字文案），按 aria-label 逐字匹配定位，
// 同样零触发器命名假设——气泡断言 hover 后全树恰一枚 tooltip 且 domText 逐字=同一 COPY（联想性同钉）。
// searchLogBucketOf（PARA-007 聚合呈现）：新增 PARA_CANCELLED→桶「已取消」；既有 19 码全量回归=现表逐字
// （反向哨兵）；本函数桶面 zh 单轨（en 双轨先例只在终态标签表 SEARCH_LOG_END_LABELS_EN，桶名双语渲染
// 同源单串），锁 zh 字面即锁全镜像面。不锁桶总数/桶序（#218 11 桶钉是实现者将改的账）。
// 红线：fake hook-React + withEnv 桩，零真实网络；测试值全合成。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE, makeSettingsState, withEnv, loadSection, settle, act, fire, one, byRole, allNodes, textOf,
} from "./helpers/settings-panel-v02.js";
import { domText } from "./helpers/tooltip-copy-185.js";

// 顶层首行装载 contract（纯函数跨格共享，同 para-config-gate 手法）：必须位于任何 test() 注册之前——
// top-level await 挂起期间 runner 会启动先前已注册的测试，与 importSelfRegister 的 window 桩竞态。
const { Component } = await loadSection("para302-contract");
const { searchLogBucketOf } = Component.contract;

const PARA_KEYS = ["parallel", "parallelMaxProviders", "parallelMinResults"];

// ── spec 逐字 COPY（机械提取自 docs/specs/draft/settings-ui.md :56-58 修订注，剥「」括弧正字）──
const HELP_COPY_PARALLEL = "关闭＝按保存顺序逐个尝试条目（现行行为）。智能判断＝简单查询走顺序尝试，复杂查询把所有可用条目同时发起。始终并行＝每次搜索把所有可用条目同时发起。并发请求会各自计入供应商用量，请留意配额。";
const HELP_COPY_MAX = "一次搜索最多同时发起几个条目，其余条目排队：只有并行渠道全部失败或没有结果时才依次尝试。一次网页搜索工具会查多个问题，供应商请求数＝问题数×并行条目数，并行越多用量越大。";
const HELP_COPY_MIN = "部分渠道返回后，累计去重结果数达到该数量、且已有至少两个渠道返回（含失败或超时）时，取消其余渠道并合并已有结果。留空 = 关闭 = 等全部渠道返回后再合并。";
const PH_MIN = "留空 = 关闭"; // placeholder 逐字（半角 = 带空格，spec 原样；#302 二改：快停门槛仍数字输入，placeholder 不变；
                              // 并行上限原 placeholder「留空 = 不封顶」随下拉化退役，等值面由「不封顶」选项承接，见 ⑤）
const OPT_LABELS = ["关闭", "智能判断", "始终并行"]; // 三态 select 选项标签逐字（NAM-002）
const OPT_VALUES = ["off", "auto", "always"];

// #302 二改（2026-12-16 维护者目检拍板）标签字面：新字面逐字在场＋旧字面零残留。
// 新字面（spec 二改注①）；旧字面用词干扫描（旧全字面的稳定词干，覆盖任何残留形态）：
const LABELS_NEW = ["并行搜索", "并行上限", "快停门槛（可选）"];
const LABELS_OLD = ["多渠道并行搜索", "并行渠道上限", "快停来源数"];
const NO_CAP_LABEL = "不封顶"; // 二改注③：下拉首项＝「不封顶」＝键省略等值面

/** 面板 state：最小条目层 + 可注入 user/base（回显优先序格用 base 层，#211 R-2 通道）。 */
function panelState(over = {}) {
  const base = makeSettingsState({
    user: { entries: [{ id: "bing-1", type: "bing", name: "Bing 公开", enabled: true }], useOfficialDeepSeekSearch: true, timeoutMs: 25000 },
  });
  return makeSettingsState({
    ...over,
    user: { ...base.user, ...(over.user ?? {}) },
    base: { ...(over.base ?? {}) },
  });
}

/**
 * #302 二改注③ N fixture：N＝「启用且有凭据的搜索条目数」，判据与并行池同源
 * （src/search.js prepareParallelPool 池计数面：启用 ∧ 免 key ∨ 凭据可读）。
 * 本夹具恒带两枚干扰条目以钉死判据严格性：①停用但凭据已配置（不计）②启用但缺凭据（不计）；
 * 计票条目全用需 key 类型（tavily）＋credentials 注册表 configured 形态，免 key 类型歧义零介入。
 * savedMax：盘上已存 parallelMaxProviders（回显/追加枚格用）。
 */
function nState(n, { savedMax } = {}) {
  const entries = [];
  const credentials = {};
  for (let i = 1; i <= n; i++) {
    entries.push({ id: `tav-${i}`, type: "tavily", name: `Tavily ${i}`, enabled: true, credentialRef: `TAVILY_KEY_${i}` });
    credentials[`TAVILY_KEY_${i}`] = { configured: true, writable: true, masked: "sk-****1111" };
  }
  entries.push({ id: "off-cfg", type: "exa", name: "停用已配置", enabled: false, credentialRef: "EXA_KEY_OFF" });
  credentials.EXA_KEY_OFF = { configured: true, writable: true, masked: "sk-****2222" };
  entries.push({ id: "nokey-on", type: "exa", name: "启用缺凭据", enabled: true });
  const user = { entries, useOfficialDeepSeekSearch: true, timeoutMs: 25000 };
  if (savedMax !== undefined) user.parallelMaxProviders = savedMax;
  return makeSettingsState({ user, credentials });
}

/** 冻结寻址面：data-field 恰一枚（控件不存在=0 枚 → 红；命名零假设）。 */
function fieldOf(tree, field) {
  const ns = allNodes(tree).filter((n) => n?.props?.["data-field"] === field);
  assert.equal(ns.length, 1, `data-field="${field}" 控件须恰 1 枚（实得 ${ns.length}——今日区块未实现=预期红）`);
  return ns[0];
}

/** select 的 option 子节点（fake React：type="option"，标签=children 文本）。 */
function optionsOf(sel) {
  return allNodes(sel).filter((n) => n?.type === "option");
}

/** tooltip 气泡（ARIA role="tooltip"——data-role 是实现者选名，不入冻结面，按 role prop 查询）。 */
const tooltips = (tree) => allNodes(tree).filter((n) => n?.props?.role === "tooltip");

// ─── ① 三控件在场与 data-field 字面 ─────────────────────────────────────────────────────
test("SET-#302 ①：全局区并行区块三控件在场——data-field 字面逐字各恰一枚（先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-present");
    const tree = await settle(view);
    for (const f of PARA_KEYS) fieldOf(tree, f);
    // 区块归属：三控件连续位于全局区（在 global-proxy-input 之前——spec「全局区新区块」家族位序锚点）。
    const idx = (pred) => allNodes(tree).findIndex(pred);
    const iSel = idx((n) => n?.props?.["data-field"] === "parallel");
    const iMax = idx((n) => n?.props?.["data-field"] === "parallelMaxProviders");
    const iMin = idx((n) => n?.props?.["data-field"] === "parallelMinResults");
    const iProxy = idx((n) => n?.props?.["data-role"] === ROLE.globalProxyInput);
    // #302 二改注（断言逻辑零改动，message 随动）：三控件同行后文档面渲染序不变，仍 select→max→min。
    assert.ok(iSel >= 0 && iSel < iMax && iMax < iMin, `三控件连续且序＝select→max→min（#302 二改：同一行内文档序不变；实得 ${iSel},${iMax},${iMin}）`);
    if (iProxy >= 0) assert.ok(iMin < iProxy, "并行区块位于全局代理区块之前（文档行序面；代理行缺席时跳过该锚点）");
  });
});

// ─── ② 三态 select 选项标签与取值逐字 ──────────────────────────────────────────────────
test("SET-#302 ②：select 三选项标签「关闭/智能判断/始终并行」与取值 off/auto/always 逐字（NAM-002；先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-options");
    const tree = await settle(view);
    const opts = optionsOf(fieldOf(tree, "parallel"));
    assert.equal(opts.length, 3, "三态 select 恰三选项");
    assert.deepEqual(opts.map((o) => o.props.value), OPT_VALUES, "取值逐字 off/auto/always（持久枚举=PARA-006）");
    assert.deepEqual(opts.map((o) => domText(o)), OPT_LABELS, "选项标签逐字「关闭/智能判断/始终并行」（中文动名词零英文枚举）");
  });
});

// ─── ③ 回显优先序三格：user 显式 > base > 缺省 off ──────────────────────────────────────
test("SET-#302 ③：回显优先序——user 显式合法值＞base 合法值＞缺省 off 三格（先红 #302）", async () => {
  await withEnv(panelState({ user: { parallel: "always" }, base: { parallel: "auto" } }), async () => {
    const tree = await settle(await loadSection("para302-echo-user"));
    assert.equal(String(fieldOf(tree, "parallel").props.value), "always", "user 显式层胜出");
  });
  await withEnv(panelState({ base: { parallel: "auto" } }), async () => {
    const tree = await settle(await loadSection("para302-echo-base"));
    assert.equal(String(fieldOf(tree, "parallel").props.value), "auto", "user 缺省→base 继承层回显");
  });
  await withEnv(panelState(), async () => {
    const tree = await settle(await loadSection("para302-echo-default"));
    assert.equal(String(fieldOf(tree, "parallel").props.value), "off", "双层皆缺→缺省 off（缺省不实体化的回显投影）");
  });
});

// ─── ④ 持久 op：auto/always 单键 set；拨回「关闭」=单键 unset ───────────────────────────
test("SET-#302 ④：拨「始终并行」=单键 set；拨回「关闭」=恰 [{unset parallel}] 另两键零 op（先红 #302）", async () => {
  await withEnv(panelState({ user: { parallel: "always" } }), async ({ fetchStub }) => {
    const view = await loadSection("para302-ops");
    let tree = await settle(view);
    await act(view, () => fire(fieldOf(tree, "parallel"), "onChange", { target: { value: "auto" } }));
    tree = await settle(view);
    const paraOps = (i) => fetchStub.mutates()[i].body.payload.args.ops.filter((o) => PARA_KEYS.includes(o.path[0]));
    assert.equal(fetchStub.mutates().length, 1, "拨动即离散提交恰一次 mutate");
    assert.deepEqual(paraOps(0), [{ op: "set", path: ["parallel"], value: "auto" }], "auto=单键离散落盘（仅一键）");
    await act(view, () => fire(fieldOf(tree, "parallel"), "onChange", { target: { value: "off" } }));
    await settle(view);
    assert.equal(fetchStub.mutates().length, 2, "拨回关闭再恰一次 mutate");
    assert.deepEqual(paraOps(1), [{ op: "unset", path: ["parallel"] }],
      "「关闭」=键省略（缺省不实体化）=单键 unset op——非 set('off')，且不顺带 unset 另两键（#302 面板冻结面）");
  });
});

// ─── ⑤ 缺省回显（#302 二改：原「留空」格改写为「不封顶」等值格）──────────────────────────
test("SET-#302 ⑤（#302 二改改写格）：并行上限缺省回显=选中「不封顶」（与原「留空=不封顶」等值面）；快停门槛 placeholder 逐字「留空 = 关闭」（先红 #302）", async () => {
  await withEnv(nState(3), async () => {
    const view = await loadSection("para302-default-echo");
    const tree = await settle(view);
    const sel = fieldOf(tree, "parallelMaxProviders");
    assert.equal(sel.type, "select", "并行上限＝下拉 select（#302 二改：数字输入退役；今日=input=预期红）");
    const opts = optionsOf(sel);
    assert.ok(opts.length >= 1, "选项列表非空且首项=「不封顶」（今日数字输入零 option=预期红）");
    assert.equal(domText(opts[0]), NO_CAP_LABEL, "首项标签逐字「不封顶」（二改注③：留空等值面由该枚承接）");
    assert.equal(String(sel.props.value), String(opts[0].props.value),
      "无已存值→回显选中「不封顶」（=原「留空」缺省投影；「不封顶」↔键省略写路完全等价）");
    const min = fieldOf(tree, "parallelMinResults");
    assert.equal(min.type, "input", "快停门槛仍数字输入（#302 二改注③）");
    assert.equal(min.props.placeholder, PH_MIN, "placeholder 逐字不变（spec 二改注：「留空 = 关闭」不变）");
    assert.equal(String(min.props.value), "", "缺省回显空=关闭态");
  });
});

// ─── ⑥ 非法值实时拒 = 提交 issues 形态（「无法…」＋键名定位，零 mutate）────────────────
// #302 二改注：本组原 max「6」自由输入格随数字输入退役改写——下拉选项集按判据生成（无自由输入面），
// 非法输入在选项生成阶段即结构排除（见 ⑥b）；键面写闸（直写 >5/≤0/非整数拒）不随呈现面变，
// 归 para-config-gate 两闸格零改动。min 格（数字输入仍在场）逐字保留。
for (const [field, bad, note] of [
  ["parallelMinResults", "0", "0=非正整数（留空才是关闭，0 非法）"],
]) {
  test(`SET-#302 ⑥：${field}="${bad}"（${note}）提交拒——零 mutate＋save-error 携键名「无法…」issues 形态（先红 #302）`, async () => {
    await withEnv(panelState(), async ({ fetchStub }) => {
      const view = await loadSection(`para302-bad-${field}`);
      let tree = await settle(view);
      await act(view, () => fire(fieldOf(tree, field), "onChange", { target: { value: bad } }));
      await act(view, () => fire(fieldOf(tree, field), "onBlur", {})); // timeoutCommit 家族纪律：onBlur 提交
      tree = await settle(view);
      assert.equal(fetchStub.mutates().length, 0, "非法值零 mutate（两闸同判之写面：违规=保存失败不落盘）");
      const errs = byRole(tree, ROLE.saveError);
      assert.equal(errs.length, 1, `save-error 面恰一枚（issues 形态入既有错误边界）`);
      const txt = textOf(errs[0]);
      assert.match(txt, /无法提交|无法保存/, `issues 文案「无法提交」形态（CFG-W 全局离散输入家族文案族）：${txt}`);
      assert.ok(txt.includes(field), `错误定位携键名「${field}」（读侧镜像文案含键名）：${txt}`);
    });
  });
}

// ─── ⑥b （#302 二改：原 max 非法值格改写）下拉选项集合法性反向哨兵 ──────────────────────
test("SET-#302 ⑥b（#302 二改：原 max 非法输入格改写）：并行上限选项集全部合法＝「不封顶」∪ 1…min(5,N)——非法值无自由输入面（先红 #302）", async () => {
  await withEnv(nState(2), async () => {
    const view = await loadSection("para302-opt-legal");
    const tree = await settle(view);
    const opts = optionsOf(fieldOf(tree, "parallelMaxProviders"));
    assert.ok(opts.length >= 1, "选项列表非空（今日数字输入零 option=预期红）");
    const labels = opts.map((o) => domText(o));
    assert.equal(labels[0], NO_CAP_LABEL, "首项=「不封顶」");
    for (const l of labels.slice(1)) {
      assert.match(l, /^[1-5]$/, `数值选项标签=1–5 纯数字逐字（选项按判据生成→>5/0/非整数结构不在场，自由输入面退役）：实得「${l}」`);
      assert.ok(labels.filter((x) => x === l).length === 1, `选项标签零重复：「${l}」`);
    }
  });
});

// ─── ⑦ 「?」三条披露文案字符级逐字（#185 无障碍名＝气泡 DOM 文本＝spec 正字三同一）────
for (const [name, copy] of [["parallel", HELP_COPY_PARALLEL], ["parallelMaxProviders", HELP_COPY_MAX], ["parallelMinResults", HELP_COPY_MIN]]) {
  test(`SET-#302 ⑦：并行区块「?」披露——${name} 行 aria-label 与气泡文本逐字=spec 正字（先红 #302）`, async () => {
    await withEnv(panelState(), async () => {
      const view = await loadSection(`para302-help-${name}`);
      const tree = await settle(view);
      const triggers = allNodes(tree).filter((n) => n?.props?.["aria-label"] === copy);
      assert.equal(triggers.length, 1, `无障碍名=逐字文案的 helpTip 触发器须恰 1 枚（#185 单源家族第六/七/八位）`);
      assert.equal(triggers[0].props.className, "sc-retry-help", "触发器复用家族类名（复用优先纪律）");
      assert.equal(tooltips(tree).length, 0, "默认收起零气泡");
      const after = await act(view, () => fire(triggers[0], "onMouseEnter"));
      const bubbles = tooltips(after);
      assert.equal(bubbles.length, 1, "hover 后全树恰一枚 tooltip（联想性：开这枚必出这条文案）");
      assert.equal(domText(bubbles[0]), copy, "气泡 DOM 文本逐字=spec 修订注正字（全角＝/×/半角 = 混排原样，标记零残留）");
      const closed = await act(view, () => fire(triggers[0], "onMouseLeave"));
      assert.equal(tooltips(closed).length, 0, "leave 收起（#142 hover/focus 对称纪律）");
    });
  });
}

// ─── ⑧ searchLogBucketOf：PARA_CANCELLED→「已取消」＋既有码全量回归（contract 见顶部装载）────

test("PARA-007 ⑧a：searchLogBucketOf(\"PARA_CANCELLED\")===「已取消」——非失败桶与跳过同级（先红 #302）", () => {
  assert.equal(searchLogBucketOf("PARA_CANCELLED"), "已取消",
    "PARA_CANCELLED（快停取消其余渠道，PARA-005/007）入桶「已取消」：取消≠失败，不进任何失败桶；"
    + "桶面 zh 单轨（该函数无 en 轨——双轨先例在终态标签表 END_LABELS/_EN，桶名双语渲染同串），锁 zh 字面即锁全镜像");
});

test("PARA-007 ⑧b：既有码全量回归——现 19 码映射表逐字不变＋终态/未知码恒 null（反向哨兵 #302）", () => {
  const EXPECT = {
    ENTRY_TIMEOUT: "超时", ENTRY_NETWORK: "网络失败", ENTRY_PROXY: "代理失败", ENTRY_CREDENTIALS: "凭据或权限失败",
    ENTRY_QUOTA: "额度不足", ENTRY_RATE_LIMITED: "被限流", ENTRY_CHANNEL_LIMIT: "通道限制",
    ENTRY_BAD_RESPONSE: "响应异常", ENTRY_CONTENT_POLICY: "内容策略拒绝",
    CONFIG_INVALID: "配置异常", CONFIG_CREDENTIALS_UNREADABLE: "配置异常", CONFIG_SAVE_FAILED: "配置异常",
    PAC_FETCH_FAILED: "配置异常", PAC_EVAL_FAILED: "配置异常", PAC_ROUTE_FAILED: "配置异常",
    PAC_ISOLATION_REQUIRED: "配置异常", CONFIG_ROW_UNAVAILABLE: "配置异常",
    SKIPPED_NO_KEY: "跳过（无凭据/预算下限）", SKIPPED_MIN_BUDGET: "跳过（无凭据/预算下限）",
  };
  for (const [code, bucket] of Object.entries(EXPECT)) {
    assert.equal(searchLogBucketOf(code), bucket, `既有码「${code}」桶映射逐字不变（#218 账不受 #302 影响）`);
  }
  for (const terminal of ["OK", "OK_EMPTY", "CANCELLED", "CHAIN_NOT_CONFIGURED", "CHAIN_UPSTREAM_FAILURES", "PARA_UNKNOWN_FUTURE_CODE"]) {
    assert.equal(searchLogBucketOf(terminal), null, `终态/链级/未知码「${terminal}」恒 null（不入桶的既有面）`);
  }
});

// ─── ⑪–⑭ #302 二改（2026-12-16 维护者目检拍板）先红格 ──────────────────────────────────

/** fake React 树父指针表（allNodes 扁平面无父信息——同行结构不变量需最近公共祖先，零像素/零 DOM 假设）。 */
function parentMap(tree) {
  const map = new Map();
  const visit = (n, parent) => {
    if (n === null || n === undefined) return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c, parent);
      return;
    }
    if (typeof n !== "object") return;
    map.set(n, parent);
    visit(n.children, n);
  };
  visit(tree, null);
  return map;
}

/** 祖先链（自身起、由深向根）。 */
function ancestorsOf(node, map) {
  const chain = [];
  for (let cur = node; cur != null; cur = map.get(cur) ?? null) chain.push(cur);
  return chain;
}

/** 最近公共祖先（链序深→根，交集首枚即最深公共节点）。 */
function nearestCommonAncestor(nodes, map) {
  let common = ancestorsOf(nodes[0], map);
  for (const n of nodes.slice(1)) {
    const set = new Set(ancestorsOf(n, map));
    common = common.filter((x) => set.has(x));
  }
  return common[0];
}

// ─── ⑪ 三新标签字面在场＋旧标签字面零残留（#302 二改注①）───────────────────────────────
test("SET-#302 ⑪（#302 二改）：标签「并行搜索」「并行上限」「快停门槛（可选）」各恰一枚 label；旧字面（多渠道并行搜索/并行渠道上限/快停来源数）零残留（先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-labels");
    const tree = await settle(view);
    const labelTexts = allNodes(tree).filter((n) => n?.type === "label").map((l) => domText(l));
    for (const l of LABELS_NEW) {
      assert.equal(labelTexts.filter((t) => t === l).length, 1,
        `新标签逐字「${l}」须恰 1 枚 label 元素命中（#302 二改注①；今日=旧字面在场=预期红）`);
    }
    // 零残留扫描面=渲染文本＋aria-label/title/placeholder（textOf 面）＋全部 props 字符串
    //（aria-label＝可见标签字节同纪律：select aria-label 随标签随动，旧字节残留即红）。
    const stale = [];
    const fullText = textOf(tree);
    for (const old of LABELS_OLD) {
      if (fullText.includes(old)) stale.push(`可见文本/无障碍名面残留「${old}」`);
      for (const n of allNodes(tree)) {
        for (const [k, v] of Object.entries(n.props ?? {})) {
          if (typeof v === "string" && v.includes(old)) stale.push(`props.${k} 残留「${old}」@${n.props["data-role"] ?? String(n.type)}`);
        }
      }
    }
    assert.deepEqual(stale, [], "旧标签字面零残留（#302 二改注①退役面全表面扫）");
  });
});

// ─── ⑫ 三控件同行结构不变量（#302 二改注②；同行判据=同一行容器三子控件，禁像素硬编码）──
test("SET-#302 ⑫（#302 二改）：三控件合并同一行——结构不变量：三控件最近公共祖先=行方向 flex 容器（#262 network-timing-rows 同款 inline-style 家族形）且三控件分支互异（先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-one-row");
    const tree = await settle(view);
    const ctrls = PARA_KEYS.map((f) => fieldOf(tree, f));
    const map = parentMap(tree);
    // 同行判据装配面表达：本 fake DOM 零几何面（⑨⑩ SKIP 先例——无 getBoundingClientRect/样式计算），
    // 像素/top 相等不可为→采结构不变量：三控件最近公共祖先即「同一行容器」；其行方向由该家族
    // 最小 wrapper 的 inline-style 表达（复用先例 #262 network-timing-rows/#264 official-takeover-rows：
    // display:flex＋gap＋flexWrap，窄容器换行；零新 CSS 规则）——零像素值、零具体类名假设。
    const row = nearestCommonAncestor(ctrls, map);
    assert.ok(row, "三控件公共祖先存在（同区块）");
    const style = row.props?.style ?? {};
    assert.equal(style.display, "flex",
      "三控件同一行容器＝行方向 flex（#302 二改注②复用 #262 合并行 inline-style 家族；今日=parallel-rows column 纵排三行=预期红）");
    assert.notEqual(style.flexDirection, "column",
      "公共祖先不得是 column 纵排容器（今日现状=flexDirection:column 三行栈=预期红；同行后该行容器禁 column）");
    // 同一行容器三子控件：各控件所在 row 直接子分支互异（三组标签+控件+「?」各成一支，禁合并坍缩）。
    const branchOf = (n) => {
      let cur = n;
      while (cur != null && map.get(cur) !== row) cur = map.get(cur) ?? null;
      return cur;
    };
    const branches = ctrls.map(branchOf);
    assert.ok(branches.every((b) => b != null), "三控件均在公共祖先 row 之下");
    assert.equal(new Set(branches).size, 3, "同一行容器三子控件（三控件各占独立直接子分支，标签/「?」随控件同支）");
  });
});

// ─── ⑬ 并行上限下拉选项判据三格（#302 二改注③：N=3／存值 5＞N=2 追加／N=0）─────────────
test("SET-#302 ⑬a（#302 二改）：N=3（启用且有凭据条目，与并行池判定同源）→选项=不封顶/1/2/3；停用已配置与启用缺凭据两枚干扰项不计入 N（先红 #302）", async () => {
  await withEnv(nState(3), async () => {
    const tree = await settle(await loadSection("para302-max-opts-n3"));
    const sel = fieldOf(tree, "parallelMaxProviders");
    assert.equal(sel.type, "select", "并行上限＝下拉 select（#302 二改；今日=input=预期红）");
    assert.deepEqual(optionsOf(sel).map((o) => domText(o)), [NO_CAP_LABEL, "1", "2", "3"],
      "选项=「不封顶」＋1…min(5,N)，N=3；升序；干扰条目（停用已配置/启用缺凭据）零计入（先红 #302）");
  });
});

test("SET-#302 ⑬b（#302 二改）：盘上已存值 5∉选项列表且 5≤5、N=2→追加列出 5 并回显选中，渲染零写（不偷改配置）（先红 #302）", async () => {
  await withEnv(nState(2, { savedMax: 5 }), async ({ fetchStub }) => {
    const view = await loadSection("para302-max-opts-stale5");
    const tree = await settle(view);
    const sel = fieldOf(tree, "parallelMaxProviders");
    assert.equal(sel.type, "select", "并行上限＝下拉 select（#302 二改；今日=input=预期红）");
    const opts = optionsOf(sel);
    assert.deepEqual(opts.map((o) => domText(o)), [NO_CAP_LABEL, "1", "2", "5"],
      "选项=不封顶/1/2＋已存值追加枚 5（二改注③：v∉选项列表且 1≤v≤5 额外列出 v）");
    const opt5 = opts.find((o) => domText(o) === "5");
    assert.equal(String(sel.props.value), String(opt5.props.value), "已存值 5 回显选中追加枚（配置原样，不偷改）");
    assert.equal(fetchStub.mutates().length, 0, "渲染面零写（不偷改配置：装载/沉降全程零 mutate）");
  });
});

test("SET-#302 ⑬c（#302 二改）：N=0（无启用有凭据条目）→只列「不封顶」（先红 #302）", async () => {
  await withEnv(nState(0), async () => {
    const tree = await settle(await loadSection("para302-max-opts-n0"));
    const sel = fieldOf(tree, "parallelMaxProviders");
    assert.equal(sel.type, "select", "并行上限＝下拉 select（#302 二改；今日=input=预期红）");
    assert.deepEqual(optionsOf(sel).map((o) => domText(o)), [NO_CAP_LABEL],
      "N=0→仅「不封顶」一枚（二改注③边界；干扰条目不计 N）");
  });
});

// ─── ⑭ 写路等值（#302 二改注③：「不封顶」↔键省略，与原「留空」写路完全等价）────────────
test("SET-#302 ⑭（#302 二改）：并行上限选「2」→恰 [{set parallelMaxProviders=2 数值}]；选「不封顶」→恰 [{unset}] 另两键零 op（先红 #302）", async () => {
  await withEnv(nState(3), async ({ fetchStub }) => {
    const view = await loadSection("para302-max-write-equiv");
    let tree = await settle(view);
    const paraOps = (i) => fetchStub.mutates()[i].body.payload.args.ops.filter((o) => PARA_KEYS.includes(o.path[0]));
    const pick = (t, label) => {
      const opts = optionsOf(fieldOf(t, "parallelMaxProviders"));
      const o = opts.find((x) => domText(x) === label);
      assert.ok(o, `选项「${label}」须在列（今日数字输入零 option=预期红）`);
      return o;
    };
    const opt2 = pick(tree, "2");
    await act(view, () => fire(fieldOf(tree, "parallelMaxProviders"), "onChange", { target: { value: opt2.props.value } }));
    tree = await settle(view);
    assert.equal(fetchStub.mutates().length, 1, "下拉拨动即离散提交恰一次 mutate（select 语义：onChange 即提交，无需失焦）");
    assert.deepEqual(paraOps(0), [{ op: "set", path: ["parallelMaxProviders"], value: 2 }],
      "选「2」=单键 set 数值 2（数值化落盘 PARA-006——非字符串「2」）");
    const optNo = pick(tree, NO_CAP_LABEL);
    await act(view, () => fire(fieldOf(tree, "parallelMaxProviders"), "onChange", { target: { value: optNo.props.value } }));
    tree = await settle(view);
    assert.equal(fetchStub.mutates().length, 2, "选「不封顶」再恰一次 mutate");
    assert.deepEqual(paraOps(1), [{ op: "unset", path: ["parallelMaxProviders"] }],
      "「不封顶」=键省略=单键 unset op——与原「留空」提交等值（#302 二改注③写路等值），且不顺带 unset 另两键");
  });
});

// ─── ⑮ #302 真机出界修复（Refs #313，SET#302 二改注④子注）：气泡开向随锚点位 ─────────────
// 缺陷：②合并同行后「快停门槛（可选）」锚点移至行右列，缺省左锚气泡（.sc-tip-bubble left:0
// 起向右展开 max-width 340px）越面板可视界被裁（维护者真机目检实拍 2026-12-16）。修法=该位点
// helpTip align="right"（右锚修饰 .sc-tip-bubble-right，#266 家族既有能力，与 #262 handshake/
// #264 takeover 右侧先例字节同款）——装配面可观察判据=开泡后气泡类面；ft-209 L5 静态源码格
// 另钉 align 字面计数随动。两位点（并行搜索/并行上限＝行左/中列）开向不变钉（左锚对照组）。
test("SET-#302 ⑮（#302 气泡不出界子注，Refs #313）：快停门槛位点 helpTip align=right——开泡气泡携右锚修饰 sc-tip-bubble-right（与 #262/#264 右侧先例字面字节同款）；并行搜索/并行上限两位点开向不变=仅左锚 sc-tip-bubble（先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-align");
    const tree = await settle(view);
    // 寻址纪律同 ⑦：aria-label=spec 逐字文案定位触发器，零命名假设。
    const triggerOf = (copy) => {
      const t = allNodes(tree).filter((n) => n?.props?.["aria-label"] === copy);
      assert.equal(t.length, 1, `无障碍名=逐字文案的 helpTip 触发器须恰 1 枚（#302 区块三「?」）`);
      return t[0];
    };
    const clsOf = (b) => String(b.props.className ?? "").split(/\s+/).filter(Boolean);
    // 快停门槛＝parallel-rows 第三列（右列位点，渲染期列位静态已知）→ align=right → 右锚修饰。
    const minTrig = triggerOf(HELP_COPY_MIN);
    const minOpened = await act(view, () => fire(minTrig, "onMouseEnter"));
    const minBubbles = tooltips(minOpened);
    assert.equal(minBubbles.length, 1, "hover 后全树恰一枚 tooltip");
    const minCls = clsOf(minBubbles[0]);
    assert.ok(minCls.includes("sc-tip-bubble"), "气泡基底类 sc-tip-bubble 恒在场（家族形态零回退）");
    assert.ok(minCls.includes("sc-tip-bubble-right"),
      "快停门槛＝行右列位点——helpTip align=right，气泡须携右锚修饰 sc-tip-bubble-right"
      + "（与 #262 handshake/#264 takeover 右侧先例字面字节同款；今日缺省左锚＝预期红，Refs #313 真机出界缺陷）");
    await act(view, () => fire(minTrig, "onMouseLeave"));
    // 并行搜索/并行上限（行左/中列）开向不变＝缺省左锚：类面逐字节仅 sc-tip-bubble，禁分侧修饰。
    for (const [copy, name] of [[HELP_COPY_PARALLEL, "并行搜索"], [HELP_COPY_MAX, "并行上限"]]) {
      const trig = triggerOf(copy);
      const opened = await act(view, () => fire(trig, "onMouseEnter"));
      const bs = tooltips(opened);
      assert.equal(bs.length, 1, `${name}位点 hover 后全树恰一枚 tooltip`);
      assert.deepEqual(clsOf(bs[0]), ["sc-tip-bubble"],
        `${name}位点开向不变——仅左锚 sc-tip-bubble（#302 二改：该位点居行左/中列，左锚不越面板右界；禁任何分侧修饰）`);
      await act(view, () => fire(trig, "onMouseLeave"));
    }
  });
});

// ─── SKIP 格（无头不可为，实机轮补——#176 显式记账）─────────────────────────────────────
test("SET-#302 ⑨：并行区块实机几何（行宽/「?」气泡定位/焦点环）——无头不可为，实机轮补", (t) => {
  t.skip("fake hook-React 零 DOM/几何/样式面（仿 ft-233 尾注）；真实浏览器 focus 环与 tooltip 浮层几何属实机轮。"
    + "真机锁见 scripts/live-acceptance-302.mjs G1 同行断言（#302 二改）");
});
test("SET-#302 ⑩：真实浏览器原生输入路径（IME/粘贴触发 onChange＋原生 Enter 提交）——无头不可为，实机轮补", (t) => {
  t.skip("harness 以回调直调模拟事件（B-017 家族口径）；原生事件序列表层无头不可为。"
    + "真机锁见 scripts/live-acceptance-302.mjs G1 同行断言（#302 二改）");
});
