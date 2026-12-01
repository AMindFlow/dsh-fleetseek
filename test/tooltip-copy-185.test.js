// #185（Refs #185 · 用户目检直令）：tooltip/? 气泡文案改版三类新钉格——
// ①分行结构断言：气泡文本按「。；」分句、每句一行 block 行元素（.sc-tip-line），句末标点留本行尾；
// ②strong 渲染断言：常量源文 **加粗** 短语逐条渲染为 <strong>，全程 DOM 节点构建、零 innerHTML；
// ③开发记号零匹配 + 注册册防缺席钉：全部 *_HELP_TEXT 常量入 TOOLTIP_HELP_TEXTS 册（声明面=注册面，
//   新 tooltip 不入册即红——#176 全矩阵原则），且常量值零开发记号（PX-xxx/V5-x/OSB-xxxx/#1xx/「语义见…规格」等）。
// DOM 文本兼容红线（oracle 真机脚本按 DOM 文本探测 copy 格）：渲染后 textContent 语义——
// block 行拼接零换行、strong 子文本原序无缝、标记零残留——domText(bubble) 恒等于剥标记纯文本。
// 判定/默认/写语义零变化；红线承 family：零真实网络、合成凭据、helpers/settings-panel-v02.js 替身。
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
} from "./helpers/settings-panel-v02.js";
import {
  entrySource,
  helpConstantNames,
  helpConstantText,
  tooltipRegistryNames,
  plainHelp,
  splitPlainLines,
  boldPhrases,
  DEV_MARKER_RE,
  domText,
} from "./helpers/tooltip-copy-185.js";

// ────────────────────────────────────────────────────────────────────────────────────────
// 气泡呈现三途径（与既有钉同源）：retry-help 在条目编辑器内（先开编辑）；global/pac 面板直呈。
// ────────────────────────────────────────────────────────────────────────────────────────
async function withPanel(fn) {
  return withEnv(makeSettingsState(), async () => {
    const view = await loadSection("tip185");
    const tree = await settle(view);
    return fn(view, tree);
  });
}

async function hoverBubble(view, tree, triggerRole, bubbleRole, entryId) {
  const trigger = entryId
    ? one(tree, triggerRole, { entryId })
    : allNodes(tree).find((n) => n?.props?.["data-role"] === triggerRole);
  assert.ok(trigger, `「?」触发器在位（data-role=${triggerRole}）`);
  const after = await act(view, () => fire(trigger, "onMouseEnter"));
  const bubbles = byRole(after, bubbleRole);
  assert.equal(bubbles.length, 1, `hover 后气泡恰一枚（data-role=${bubbleRole}）`);
  return { bubble: bubbles[0], treeAfter: after };
}

/** 三气泡统一开合：返回 {bubble, trigger, constantText}。retry 需先开条目编辑器。 */
async function openBubble(spec) {
  return withPanel(async (view, tree) => {
    let t = tree;
    if (spec.editFirst) {
      t = await act(view, () => fire(one(t, ROLE.edit, { entryId: spec.editFirst }), "onClick"));
    }
    const { bubble, treeAfter } = await hoverBubble(view, t, spec.trigger, spec.bubble, spec.entryId);
    const trigger = spec.entryId
      ? one(treeAfter, spec.trigger, { entryId: spec.entryId })
      : allNodes(treeAfter).find((n) => n?.props?.["data-role"] === spec.trigger);
    return { bubble, trigger, constantText: helpConstantText(spec.constant) };
  });
}

const BUBBLES = [
  {
    name: "RETRY_HELP_TEXT（条目编辑器「自动全局代理」?）",
    constant: "RETRY_HELP_TEXT",
    trigger: "retry-help", bubble: "retry-help-disclosure", entryId: "exa-b", editFirst: "exa-b",
  },
  {
    name: "GLOBAL_PROXY_HELP_TEXT（全局代理标题 ?）",
    constant: "GLOBAL_PROXY_HELP_TEXT",
    trigger: "global-proxy-help", bubble: "escalation-disclosure",
  },
  {
    name: "PAC_UNSANDBOXED_HELP_TEXT（「信任所有 PAC」?）",
    constant: "PAC_UNSANDBOXED_HELP_TEXT",
    trigger: "pac-help", bubble: "pac-unsandboxed-help",
  },
];

// ────────────────────────────────────────────────────────────────────────────────────────
// ③-1 注册册防矩阵缺席（#176 全矩阵原则）：常量声明面与 TOOLTIP_HELP_TEXTS 注册面一一对应；
//     三个已知气泡常量必在册；值面同钉（注册的就是声明的那个串）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#185③ 注册册防缺席：*_HELP_TEXT 声明面=注册面一一对应，三已知气泡必在册（新 tooltip 不入册=红）", () => {
  const declared = helpConstantNames();
  const registered = tooltipRegistryNames();
  for (const known of ["RETRY_HELP_TEXT", "GLOBAL_PROXY_HELP_TEXT", "PAC_UNSANDBOXED_HELP_TEXT"]) {
    assert.ok(declared.includes(known), `已知气泡常量 ${known} 缺席声明面`);
  }
  assert.deepEqual(
    [...registered].sort(), [...declared].sort(),
    `注册册与声明面矩阵落差（#185 防缺席钉）：声明=${declared} 注册=${registered}`,
  );
  const src = entrySource();
  for (const name of registered) {
    assert.ok(
      new RegExp(`const TOOLTIP_HELP_TEXTS = \\[[^\\]]*\\b${name}\\b[^\\]]*\\];`).test(src),
      `注册册须按标识符引用 ${name}（值复制不算入册）`,
    );
  }
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ③-2 全 tooltip 常量入册开发记号零匹配（用户面只讲业务；注释可留记号，常量值不可）＋
//     加粗标记在场且成对（双层断言之常量层：常量含 markdown 标记）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#185③ 开发记号零匹配 + ** 标记成对在场：全 tooltip 常量逐条入网（PX-xxx/V5-x/OSB-xxxx/#1xx/「语义见…规格」等全零）", () => {
  for (const name of tooltipRegistryNames()) {
    const text = helpConstantText(name);
    assert.ok(!DEV_MARKER_RE.test(text), `${name} 含开发记号（命中=${String(text.match(DEV_MARKER_RE))}）：${text}`);
    assert.ok(!/[\n\r]/.test(text), `${name} 源文须单行——分行由渲染层完成（DOM textContent 红线）`);
    const stars = (text.match(/\*\*/g) ?? []).length;
    assert.ok(stars >= 2 && stars % 2 === 0, `${name} 必含成对 ** 加粗标记（#185 双层断言·常量层），实际 **×${stars}：${text}`);
    for (const seg of boldPhrases(text)) {
      assert.ok(seg.length > 0 && !seg.includes("**"), `${name} 加粗短语形状异常：「${seg}」`);
    }
  }
});

// ────────────────────────────────────────────────────────────────────────────────────────
// ① 分行结构断言 ×3：hover 后气泡 children 全为 .sc-tip-line block 行元素，
//   行数=按「。；」分句数，句末标点留本行尾，行间零换行符（textContent 拼接无缝）。
// ────────────────────────────────────────────────────────────────────────────────────────
for (const spec of BUBBLES) {
  test(`#185① 分行结构（${spec.name}）：每句一行 .sc-tip-line，句末标点留行尾，零换行零标记`, async () => {
    const { bubble, constantText } = await openBubble(spec);
    const plain = plainHelp(constantText);
    const lines = splitPlainLines(plain);
    assert.ok(lines.length >= 2, `前置：常量按「。；」应分出多行，实际 ${lines.length}`);
    const kids = bubble.children ?? [];
    assert.equal(kids.length, lines.length, `行数=分句数（期望 ${lines.length}，实际 ${kids.length}）`);
    kids.forEach((line, i) => {
      assert.equal(line?.type, "span", `第${i + 1}行须为 block 行元素 span`);
      assert.equal(line?.props?.className, "sc-tip-line", `第${i + 1}行 className=.sc-tip-line`);
      const lineText = domText(line);
      assert.equal(lineText, lines[i], `第${i + 1}行文本=对应分句：${lineText}`);
      assert.ok(/[。；]$/.test(lineText), `第${i + 1}行句末标点留本行尾：${lineText}`);
      assert.ok(!/[\n\r*]/.test(lineText), `行内零换行零星号标记：${lineText}`);
    });
    // DOM 文本兼容红线：气泡整体 textContent=剥标记纯文本，无缝零换行（oracle copy 格探测面）。
    assert.equal(domText(bubble), plain, "渲染后气泡 textContent=剥标记纯文本（拼接无缝，oracle DOM 探测零差异）");
    assert.ok(!domText(bubble).includes("*"), "渲染后零星号残留");
  });
}

// ────────────────────────────────────────────────────────────────────────────────────────
// ② strong 渲染断言 ×3 + 无障碍名同串：常量加粗短语逐条渲染为 <strong>（同序同文本）；
//   「?」aria-label=剥标记纯文本（与渲染 textContent 同串——#142② 同串判据随迁不破）。
// ────────────────────────────────────────────────────────────────────────────────────────
for (const spec of BUBBLES) {
  test(`#185② strong 渲染（${spec.name}）：**短语**→<strong> 同序同文本；aria-label=剥标记同串`, async () => {
    const { bubble, trigger, constantText } = await openBubble(spec);
    const expected = boldPhrases(constantText);
    assert.ok(expected.length >= 1, `前置：常量含加粗短语，实际 0`);
    const strongs = allNodes(bubble).filter((n) => n?.type === "strong");
    assert.equal(strongs.length, expected.length, `<strong> 数=加粗短语数（期望 ${expected.length}，实际 ${strongs.length}）`);
    strongs.forEach((n, i) => {
      assert.equal(domText(n), expected[i], `第${i + 1}枚 strong 文本=常量短语：${domText(n)}`);
    });
    assert.equal(trigger.props["aria-label"], plainHelp(constantText), "无障碍名=剥标记纯文本（与渲染 textContent 同串）");
    assert.ok(!String(trigger.props["aria-label"]).includes("*"), "无障碍名零星号残留（读屏面不被标记污染）");
  });
}

// ────────────────────────────────────────────────────────────────────────────────────────
// ②续 实现红线：零 innerHTML/dangerouslySetInnerHTML（气泡文本只经 createElement 节点构建）。
// ────────────────────────────────────────────────────────────────────────────────────────
test("#185② 实现红线：client-entry.js 零 innerHTML/dangerouslySetInnerHTML（markdown 解析只产 DOM 节点）", () => {
  const src = entrySource();
  assert.ok(!src.includes("innerHTML"), "innerHTML 零在场（注入面零）");
  assert.ok(!src.includes("dangerouslySetInnerHTML"), "dangerouslySetInnerHTML 零在场");
  assert.ok(src.includes('React.createElement("strong"'), "加粗经 createElement(\"strong\") 节点构建");
});
