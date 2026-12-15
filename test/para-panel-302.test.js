// WP-C 并行搜索面板区块先红锁定测试（#176 先红纪律：本文件负责写到红，实现后转绿；Refs #302）。
//
// 契约来源：docs/specs/draft/settings-ui.md 末尾「#302 并行搜索设置区块修订注」——
// 全局区新「并行搜索区块」三行：三态 select（data-field="parallel"，选项「关闭/智能判断/始终并行」
// 取值 off/auto/always 逐字）、两数字输入 data-field="parallelMaxProviders"（placeholder「留空 = 不封顶」）/
// data-field="parallelMinResults"（placeholder「留空 = 关闭」）；拨回「关闭」=键省略=单键 unset op；
// 「?」helpTip 复用 #209 单源家族，三条披露文案字符级逐字（下方 COPY 常量从 spec 修订注机械剥括提取，
// 非手打：node 提取 JSON.stringify 复核，全角＝/×/半角 " = " 混排形态原样）。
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
const PH_MAX = "留空 = 不封顶"; // placeholder 逐字（半角 = 带空格，spec 原样）
const PH_MIN = "留空 = 关闭";
const OPT_LABELS = ["关闭", "智能判断", "始终并行"]; // 选项标签逐字（NAM-002）
const OPT_VALUES = ["off", "auto", "always"];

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
    // 区块归属：三行连续位于全局区（在 global-proxy-input 之前——spec「全局区新区块」家族位序锚点）。
    const idx = (pred) => allNodes(tree).findIndex(pred);
    const iSel = idx((n) => n?.props?.["data-field"] === "parallel");
    const iMax = idx((n) => n?.props?.["data-field"] === "parallelMaxProviders");
    const iMin = idx((n) => n?.props?.["data-field"] === "parallelMinResults");
    const iProxy = idx((n) => n?.props?.["data-role"] === ROLE.globalProxyInput);
    assert.ok(iSel >= 0 && iSel < iMax && iMax < iMin, `三行连续且序＝select→max→min（实得 ${iSel},${iMax},${iMin}）`);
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

// ─── ⑤ 两数字输入 placeholder 逐字 ─────────────────────────────────────────────────────
test("SET-#302 ⑤：placeholder 逐字「留空 = 不封顶」「留空 = 关闭」（先红 #302）", async () => {
  await withEnv(panelState(), async () => {
    const view = await loadSection("para302-placeholder");
    const tree = await settle(view);
    assert.equal(fieldOf(tree, "parallelMaxProviders").props.placeholder, PH_MAX);
    assert.equal(fieldOf(tree, "parallelMinResults").props.placeholder, PH_MIN);
    assert.equal(String(fieldOf(tree, "parallelMaxProviders").props.value), "", "缺省回显空=留空态（非 0 非占位值）");
    assert.equal(String(fieldOf(tree, "parallelMinResults").props.value), "", "缺省回显空=关闭态");
  });
});

// ─── ⑥ 非法值实时拒 = 提交 issues 形态（「无法…」＋键名定位，零 mutate）────────────────
for (const [field, bad, note] of [
  ["parallelMaxProviders", "6", "超上限 5（PARA-001 ES 并发取证）"],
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

// ─── SKIP 格（无头不可为，实机轮补——#176 显式记账）─────────────────────────────────────
test("SET-#302 ⑨：并行区块实机几何（行宽/「?」气泡定位/焦点环）——无头不可为，实机轮补", (t) => {
  t.skip("fake hook-React 零 DOM/几何/样式面（仿 ft-233 尾注）；真实浏览器 focus 环与 tooltip 浮层几何属实机轮");
});
test("SET-#302 ⑩：真实浏览器原生输入路径（IME/粘贴触发 onChange＋原生 Enter 提交）——无头不可为，实机轮补", (t) => {
  t.skip("harness 以回调直调模拟事件（B-017 家族口径）；原生事件序列表层无头不可为");
});
