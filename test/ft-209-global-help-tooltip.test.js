// Issue #209（Refs #209，用户实机目检直令 2026-12-03）：全局区三处常驻说明文案改「?」tooltip——
// 「DeepSeek 官方 API 使用官方搜索」「回退超时（毫秒）」「直连握手超时」三行行为说明从常驻 p 块迁入
// 面板既有「?」悬浮披露家族（hover/focus 呈现、气泡条件挂载未开不渲染，#142/#145/#161/#185 定版形态）。
//
// 矩阵纪律（#176）：六处同族点位（retry/global-proxy/pac/official/timeout/handshake）同形格一并装架循环——
//   L1 在场格：button.sc-retry-help[data-role=…] 在场且挂 .sc-tip-anchor；未开时气泡零在场（条件挂载既有形态）；
//     三处新点位常驻 p 退役（旧元素 absent）。
//   L2 文本零丢失格：hover 开泡后气泡 textContent 剥标记恒等于常量剥标记纯文本（逐字含标点）；三新点位另逐字
//     对账迁移前常驻 p 原文（「文案内容一字不动」字符级钉）；aria-label=同串；零星号残留；mouseleave 收起。
//   L3 键盘可达格：onFocus 开泡且 aria-describedby 挂 bubble id；onBlur 收且 aria-describedby 卸。
//   L4 单一来源格（源码级静钉）：「?」家族模板（anchor/button/bubble/aria-describedby 挂接/helpBubbleLines 调用）
//     全部收敛唯一 helpTip，零模板复刻；既有六点＋新增三点（Refs #218）恒 helpTip({ 调用；既有六点（FAMILY）常量全入 TOOLTIP_HELP_TEXTS 注册册（#185 矩阵随迁）。
//     变异自证（去掉 aria-describedby 挂接/改 bubble class 应致六处 L3/L2 同红）在交付报告转录，变异不进提交。
//   跨文件漂移钉：client-entry OFFICIAL_HELP_TEXT 剥标记 === src/settings/catalog.js OFFICIAL_HINT（#209 lead 追加
//     裁决：经典脚本零 import 无法单一来源，两处分列以字符级恒等钉防单侧改文案漂移）。
//
// 先红后绿（#176 钉固纪律）：本文件对未改实现先跑红（三新点位 button 缺席、常量缺席抛、L4 模板计数红），
// 实施转绿过程记录在交付报告。零 DOM/零真实网络/合成凭据，替身承 helpers/settings-panel-v02.js（C-1..C-6）。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ROLE,
  allNodes,
  byRole,
  fire,
  act,
  one,
  settle,
  loadSection,
  makeSettingsState,
  withEnv,
  hoverHelpTip,
} from "./helpers/settings-panel-v02.js";
import {
  entrySource,
  helpConstantText,
  tooltipRegistryNames,
  plainHelp,
  domText,
} from "./helpers/tooltip-copy-185.js";
import { OFFICIAL_HINT } from "../src/settings/catalog.js";

// 迁移前三处常驻 p 原文（#204 逐字对齐版，src/client-entry.js 89e1a5d L3165/L3182/L3199 逐字照抄）——
// 「文案内容一字不动」的字符级基线：新常量剥 ** 标记后必与此逐字恒等（L2 格钉）。
const OFFICIAL_P_ORIGINAL = "仅对 DeepSeek 官方 API 会话生效；关闭后相关会话改用下方搜索工具。官方搜索不另按次收费，模型用量仍按 token 计费。";
const TIMEOUT_P_ORIGINAL = "单次搜索的共享总预算；按剩余时间与剩余启用工具数均分给各次尝试，单条超时或失败后在剩余总预算内回退到下一个工具。";
const HANDSHAKE_P_ORIGINAL = "直连与 PAC 判定直连在建连阶段独立计时：超时按直连失败归因，配置了全局代理的条目按各自开关自动经全局代理重试一次；响应阶段的正常慢响应不受影响，代理条目不受本开关影响。";

// 六点位矩阵（trigger/bubble data-role、bubble id、常量名、迁移前常驻 p 退役判据、原文对账）。
const FAMILY = [
  {
    key: "retry", name: "编辑器「自动全局代理」retry ?",
    triggerRole: "retry-help", bubbleRole: "retry-help-disclosure", bubbleId: "sc-retry-help-disclosure",
    constant: "RETRY_HELP_TEXT", editFirst: "exa-b", retired: null, originalPlain: null, // 既有三点：非常驻 p 迁移，无退役件/原文对账面
  },
  {
    key: "global-proxy", name: "「全局代理」区块标题 ?",
    triggerRole: "global-proxy-help", bubbleRole: "escalation-disclosure", bubbleId: "sc-global-proxy-disclosure",
    constant: "GLOBAL_PROXY_HELP_TEXT", editFirst: null, retired: null, originalPlain: null,
  },
  {
    key: "pac", name: "「信任所有 PAC」行 ?",
    triggerRole: "pac-help", bubbleRole: "pac-unsandboxed-help", bubbleId: "sc-pac-unsandboxed-disclosure",
    constant: "PAC_UNSANDBOXED_HELP_TEXT", editFirst: null, retired: null, originalPlain: null,
  },
  {
    key: "official", name: "「DeepSeek 官方 API 使用官方搜索」行 ?",
    triggerRole: "official-help", bubbleRole: "official-help-disclosure", bubbleId: "sc-official-help-disclosure",
    constant: "OFFICIAL_HELP_TEXT", editFirst: null,
    retired: { kind: "roleAbsent", role: "official-hint" }, // 常驻 p.sc-official-hint[data-role=official-hint] 退役
    originalPlain: OFFICIAL_P_ORIGINAL,
  },
  {
    key: "timeout", name: "「回退超时（毫秒）」行 ?",
    triggerRole: "timeout-help", bubbleRole: "timeout-help-disclosure", bubbleId: "sc-timeout-help-disclosure",
    constant: "TIMEOUT_HELP_TEXT", editFirst: null,
    retired: { kind: "hintPInRow", rowRole: "timeout" }, // div[data-role=timeout] 行内常驻 sc-official-hint p 退役
    originalPlain: TIMEOUT_P_ORIGINAL,
  },
  {
    key: "handshake", name: "「直连握手超时」行 ?",
    triggerRole: "handshake-help", bubbleRole: "handshake-help-disclosure", bubbleId: "sc-handshake-help-disclosure",
    constant: "HANDSHAKE_HELP_TEXT", editFirst: null,
    retired: { kind: "hintPInRow", rowRole: "handshake-timeout-row" },
    originalPlain: HANDSHAKE_P_ORIGINAL,
  },
];

/** 面板稳态装载；retry 点位先开条目编辑器（tooltip-copy-185 同款三途径开面）。 */
async function withPoint(spec, fn) {
  return withEnv(makeSettingsState(), async () => {
    const view = await loadSection(`209-${spec.key}`);
    let tree = await settle(view);
    if (spec.editFirst) {
      tree = await act(view, () => fire(one(tree, ROLE.edit, { entryId: spec.editFirst }), "onClick"));
    }
    return fn(view, tree);
  });
}

/** 触发器须挂在 span.sc-tip-anchor 之下（家族形：absolute 气泡的挂载祖先，#145 定版）。 */
function anchorOf(tree, triggerRole) {
  return allNodes(tree).find(
    (n) => n?.props?.className === "sc-tip-anchor"
      && (n.children ?? []).flat().some((c) => c?.props?.["data-role"] === triggerRole),
  );
}

/** 行内常驻 sc-official-hint p 探测（退役判据）。 */
function hintPInRow(tree, rowRole) {
  const row = one(tree, rowRole);
  return allNodes(row).find(
    (n) => n.type === "p" && typeof n.props?.className === "string" && n.props.className.includes("sc-official-hint"),
  );
}

// ────────────────────────────────────────────────────────────────────────────────────────
// L1 在场格 ×6：「?」触发器在场且挂锚点；未开不渲染（既有气泡条件挂载形态）；三新点位常驻 p 退役。
// ────────────────────────────────────────────────────────────────────────────────────────
for (const spec of FAMILY) {
  test(`#209-L1 在场（${spec.name}）：button.sc-retry-help[data-role=${spec.triggerRole}] 在场挂 .sc-tip-anchor，未开零气泡${spec.retired ? "，常驻说明退役" : ""}`, async () => {
    await withPoint(spec, (view, tree) => {
      const trigger = one(tree, spec.triggerRole);
      assert.equal(trigger.props.className, "sc-retry-help", "触发器沿用家族类 .sc-retry-help（零新 CSS 规则）");
      assert.ok(anchorOf(tree, spec.triggerRole), `「?」须挂在 span.sc-tip-anchor 之下（家族形）`);
      assert.equal(byRole(tree, spec.bubbleRole).length, 0, "未开时气泡零在场（条件挂载、未开不渲染——既有披露形态零动）");
      if (spec.retired?.kind === "roleAbsent") {
        assert.equal(byRole(tree, spec.retired.role).length, 0, `常驻说明元素 data-role=${spec.retired.role} 退役（载体改「?」tooltip，Refs #209）`);
      }
      if (spec.retired?.kind === "hintPInRow") {
        assert.ok(!hintPInRow(tree, spec.retired.rowRole), `div[data-role=${spec.retired.rowRole}] 行内常驻 p.sc-official-hint 退役（文本入 tooltip，Refs #209）`);
      }
    });
  });
}

// ────────────────────────────────────────────────────────────────────────────────────────
// L2 文本零丢失格 ×6：hover 开泡 textContent===常量剥标记逐字；三新点位对账迁移前 p 原文；
//   aria-label 同串；零星号残留；mouseleave 收起（hover 回路闭合）。
// ────────────────────────────────────────────────────────────────────────────────────────
for (const spec of FAMILY) {
  test(`#209-L2 文本零丢失（${spec.name}）：开泡 textContent===剥标记常量逐字${spec.originalPlain ? "===迁移前常驻原文" : ""}；aria-label 同串；leave 收起`, async () => {
    const constantPlain = plainHelp(helpConstantText(spec.constant));
    await withPoint(spec, async (view, tree) => {
      const { trigger, bubble, tree: opened } = await hoverHelpTip(view, tree, spec.triggerRole, spec.bubbleRole);
      assert.equal(bubble.props.role, "tooltip", "气泡 role=tooltip（家族既有语义）");
      assert.equal(bubble.props.id, spec.bubbleId, `气泡 id=${spec.bubbleId}（aria-describedby 挂接目标）`);
      const rendered = domText(bubble);
      assert.equal(rendered, constantPlain, `气泡 textContent=常量剥标记纯文本逐字恒等（含标点，零丢零增）`);
      assert.ok(!rendered.includes("*"), "渲染文本零星号标记残留（读屏/oracle DOM 探测面干净）");
      assert.equal(trigger.props["aria-label"], constantPlain, "无障碍名=剥标记纯文本（与渲染 textContent 同串，#142②/#185 判据随迁）");
      if (spec.originalPlain) {
        assert.equal(constantPlain, spec.originalPlain, "「文案内容一字不动」：常量剥标记===迁移前常驻 p 原文逐字恒等（#204 对齐版基线）");
      }
      const closed = await act(view, () => fire(one(opened, spec.triggerRole), "onMouseLeave"));
      assert.equal(byRole(closed, spec.bubbleRole).length, 0, "mouseleave 收起（hover 开合回路闭合，既有触发面零动）");
    });
  });
}

// ────────────────────────────────────────────────────────────────────────────────────────
// L3 键盘可达格 ×6：onFocus 开 + aria-describedby 挂 bubble id；onBlur 关 + aria-describedby 卸。
// ────────────────────────────────────────────────────────────────────────────────────────
for (const spec of FAMILY) {
  test(`#209-L3 键盘可达（${spec.name}）：onFocus 开泡 aria-describedby=${spec.bubbleId}；onBlur 关并卸挂接`, async () => {
    await withPoint(spec, async (view, tree) => {
      const { trigger, tree: opened } = await hoverHelpTip(view, tree, spec.triggerRole, spec.bubbleRole, { event: "onFocus" });
      assert.equal(trigger.props.tabIndex, 0, "触发器 tabIndex=0（Tab 恒可达，家族既有）");
      assert.equal(trigger.props["aria-describedby"], spec.bubbleId, "开态 aria-describedby 挂 bubble id（读屏可达全文）");
      assert.equal(trigger.props["aria-label"], plainHelp(helpConstantText(spec.constant)), "开态无障碍名不丢（与 bubble 并存同串）");
      const closed = await act(view, () => fire(one(opened, spec.triggerRole), "onBlur"));
      assert.equal(byRole(closed, spec.bubbleRole).length, 0, "onBlur 收起（焦点离开即关）");
      assert.equal(one(closed, spec.triggerRole).props["aria-describedby"], undefined, "闭态 aria-describedby 卸（条件挂接既有形态）");
    });
  });
}

// ────────────────────────────────────────────────────────────────────────────────────────
// L4 单一来源格（源码级静钉，#176 反「各写各的」）：家族模板唯一 helpTip；既有六点＋新增三点（Refs #218）恒 helpTip({ 调用；
//   既有六点（FAMILY）常量全入 TOOLTIP_HELP_TEXTS（#185 注册册矩阵随迁全覆盖）。变异自证见交付报告。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#209-L4 单一来源：「?」家族模板收敛唯一 helpTip（零模板复刻）＋既有六点＋新增三点（Refs #218）恒经 helpTip＋既有六点（FAMILY）常量入注册册（#185 矩阵）", () => {
  const src = entrySource();
  const count = (needle) => src.split(needle).length - 1;
  assert.equal(count("const helpTip ="), 1, "单一来源辅助恰一处定义（const helpTip =）");
  assert.equal(count('className: "sc-tip-anchor"'), 1, "锚点模板仅 helpTip 一处（CSS 选择器 .sc-tip-anchor 不属本判据）");
  assert.equal(count('className: "sc-retry-help"'), 1, "「?」按钮模板仅 helpTip 一处——六处旧写法复刻清零");
  assert.equal(count('className: "sc-tip-bubble"'), 1, "气泡模板仅 helpTip 一处");
  assert.equal(count('"aria-describedby": open ? bubbleId : undefined'), 1, "aria-describedby 条件挂接逻辑仅 helpTip 一处（行为零回退的单一判据源）");
  assert.equal(count("...helpBubbleLines(text)"), 1, "bubble 渲染调用（#185 分行+strong）仅 helpTip 一处");
  assert.equal(count("helpTip({"), 12, "十二点位恒经 helpTip({…}) 调用——既有六处＋搜索记录三披露位点＋#233 第 10 位点（minbudget-help）＋#248 第 11 位点（use-fetch-help）＋#262 第 12 位点（takeover-help）"); // Refs #218, #233 新增第 10 位点（minbudget-help）, #248 新增第 11 位点（use-fetch-help）, #262 新增第 12 位点（takeover-help，卡面「接管网页获取」气泡，Refs #221）
  const registered = tooltipRegistryNames();
  for (const spec of FAMILY) {
    assert.ok(registered.includes(spec.constant), `${spec.constant} 未入 TOOLTIP_HELP_TEXTS 注册册（#185 防缺席矩阵）`);
  }
});

// 跨文件漂移钉（#209 lead 追加裁决 2）：official 文案两处分列（经典脚本零 import，无法单一来源）——
// 以字符级恒等钉防未来单侧改文案漂移。catalog 侧为裸字符串常量、无前缀/拼接，可直接恒等，无 SKIP 面。
test("#209 跨文件漂移钉：client-entry OFFICIAL_HELP_TEXT 剥标记 === catalog.js OFFICIAL_HINT 逐字恒等（两处分列的字符级同步义务）", () => {
  assert.equal(plainHelp(helpConstantText("OFFICIAL_HELP_TEXT")), OFFICIAL_HINT);
});

// ────────────────────────────────────────────────────────────────────────────────────────
// 未覆盖格显式 SKIP（#176 纪律）：
// ────────────────────────────────────────────────────────────────────────────────────────
test("#209 未覆盖格①：气泡定位/越列几何与 focus-visible 焦点环真浏览器面 —— SKIP", (t) => {
  t.skip("fake hook-React 替身无 DOM/几何/样式面，本测试族零 DOM 约定；气泡定位承 #161 定版（official/pac 行 relative+static 两族形态）为纯版式面，真机格由冻结 oracle 目录既有 SPC-018/A-035/A-036 家族位承担（scripts/oracle-style-50.mjs 一字不搬不改，lead 合入后统一跑）。");
});
test("#209 未覆盖格②：真 Tab 遍历与读屏软件念读无障碍名 —— SKIP", (t) => {
  t.skip("fake 替身无真焦点/读屏通道；键盘可达判据以 onFocus/onBlur 回调开合＋aria-describedby/aria-label 挂接面等价覆盖（L3），触发器 tabIndex=0 已在 L3 钉；真 Tab traversal 属宿主实机核对项（settings-ui.md H 清单口径）。");
});
