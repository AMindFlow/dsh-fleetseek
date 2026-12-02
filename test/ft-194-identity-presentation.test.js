// Issue #194（Refs #194）· 三表面身份层级呈现——配置行 / Provider / 工具条目 ID 的显性区分。
// Issue #208＋#210（Refs #208 #210）· 呈现收缩（用户直令 2026-12-03）——本文件随两票重钉：
//
// #194 原裁决（Lead 拍板 2026-12-02）＝「澄清呈现＋文档，零迁移」仍成立，#208/#210 只收缩
// 呈现面、非推翻票（宿主契约 describe/mutate 零改动不变，NAM-002 红线值原样不变）：
//   ① #210 条目 ID 徽标（data-role="card-entry-id"）整元素删除——用户实机目检裁决：内部配置 ID
//      （常驻 `id: search_chain_xxx`）不该向用户暴露，撤出用户面、映射细节收进文档。
//      A2 改写为「全 DOM 零在场」反向哨兵＋卡上无任何常驻 ID 文本；A4 改写为「徽标组成员仅
//      状态相关」哨兵（撤除恒显成员后子序回 #194 前形态：把手→名称→类型→状态点，A2/A4 系
//      改写而非误删——留哨兵防徽标/其它恒显成员回流）。徽标组其余成员（N 把/不全局重试/PAC
//      披露）零改动，仍仅状态相关在场。
//   ② #208 父级提示行（data-role="provider-identity-hint"）文案按品牌优先口径重写——商标
//      「千帆 FleetSeek」主语在前，search-chain 定性为宿主配置行契约 ID（NAM-002 值原样）、
//      不随显示名变化（消除「改名漏网」误解）；不再提及徽标、无开发者黑话（原「Provider id 与
//      设置命名空间同值」撤出）。元素/className/data-role 保持在场非空（oracle B-014 家族形态
//      兼容依赖提示行在场非空，勿删元素）。A3 按最终措辞重钉（先红后绿，#176）。
//   ③ B1–B3 describe/mutate 零改动哨兵不动（宿主契约金样，基线 7e04cb6 捕获）；C 组文档格随
//      docs/user/entry-identity.md 重写保持同口径绿（三表面＝行 id / 设置命名空间 / 插件显示名）；
//      C3 并钉 settings-ui.md SET-002 追加的 #208/#210 修订注②（时序口径，#194 注不删史——lead 裁决）。
//
// 先红后绿（#176）：本次重钉先对基线 b8e2918 跑红＝A2（徽标在场违反向哨兵）＋A3（旧文案）＋
// A4（子序含徽标）；src 收缩后转绿。变异自证：绿色态误留徽标（重新挂回 card-entry-id span）
// → A2/A4 精准红、其余格绿；还原后全绿。逐次运行记录见交付报告。
//
// 文案纪律：标识符（`search-chain`）英文原样呈现（NAM-002 红线），解释用中文；商标用仓内规范
// 双语显示名「千帆 FleetSeek」（不用裸 fleetseek）。
// 旧配置兼容（票面硬约束）：本测试同时钉「零新增持久化键」——B 组哨兵的金样即基线字节形，
// 呈现改动若偷写键（describe/mutate 载荷漂移）即红。

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ROLE,
  SECTION_ID,
  act,
  byRole,
  cardOrder,
  fire,
  loadSection,
  makeSettingsState,
  one,
  opsOf,
  settle,
  withEnv,
} from "./helpers/settings-panel-v02.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

// ─── 夹具：两条同类型条目（验收核心场景：两把 key 的 openai 条目并存）────────────────────
// B 组哨兵金样按基线 7e04cb6 未改实现实跑捕获（revision=3 固定，rpcId 以占位符脱敏后逐字节比对）。
function sameTypeState() {
  return makeSettingsState({
    user: {
      entries: [
        { id: "openai-main", type: "openai", name: "OpenAI 主", enabled: true, credentialRef: "OPENAI_KEY_MAIN" },
        { id: "openai-back", type: "openai", name: "OpenAI 备", enabled: true, credentialRef: "OPENAI_KEY_BACK" },
      ],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
  });
}

/** 徽标/节点自身可见文本（仅 children 文本叶子，不含 aria-label/title 等 props——同 v02 套件 ownText 口径）。 */
function ownText(node) {
  let out = "";
  const visit = (n) => {
    if (typeof n === "string" || typeof n === "number") out += String(n);
    else if (Array.isArray(n)) n.forEach(visit);
    else if (n && typeof n === "object") visit(n.children);
  };
  visit(node.children);
  return out;
}

/** 请求体逐字节哨兵位形：rpcId 含时间戳与序号（非载荷语义），以占位符脱敏后 stringify。 */
function byteShape(body) {
  return JSON.stringify({ ...body, rpcId: "<rpcId>" });
}

/** 卡内 .sc-card-info 行的子序 data-role 序列（null 占位子节点滤除）——#210 子序哨兵用。 */
function cardInfoRoles(card) {
  let info = null;
  const visit = (n) => {
    if (info || n === null || n === undefined || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const c of n) visit(c); return; }
    if (n.props && n.props.className === "sc-card-info") { info = n; return; }
    visit(n.children);
  };
  visit(card.children);
  assert.ok(info, "卡内须有 .sc-card-info 行容器（R3 骨架前提）");
  const kids = Array.isArray(info.children) ? info.children : [info.children];
  return kids.filter((k) => k !== null && k !== undefined && typeof k === "object")
    .map((k) => (k.props && k.props["data-role"]) || String(k.type));
}

// ═══ A 组 · 面板呈现格（Refs #194 验收核心；#208/#210 收缩后＝徽标撤出＋提示行品牌优先）════

test("A1 面板基座在场：两条同类型 openai 卡片并存、类型徽标同形（同类型前提钉，防 A 组其余格失去语义）", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("194-a1");
    const tree = await settle(view);
    assert.deepEqual(cardOrder(tree), ["openai-main", "openai-back"], "两条同类型条目均须成卡（面板基座可达，真机格不 SKIP）");
    const types = byRole(tree, ROLE.cardType).map((n) => ownText(n));
    assert.deepEqual(types, ["OpenAI", "OpenAI"], "前提：两卡类型呈现同形（同类型条目）");
  });
});

test("A2 反向哨兵（#210 裁决：内部 ID 撤出用户面）：card-entry-id 全 DOM 零在场、卡上无任何常驻 ID 文本", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("210-a2-absent");
    const tree = await settle(view);
    assert.deepEqual(cardOrder(tree), ["openai-main", "openai-back"], "前提：两条卡片在场（#210 撤除的是徽标元素，不是卡片）");
    assert.equal(byRole(tree, "card-entry-id").length, 0, "#210：条目 ID 徽标整元素删除，card-entry-id 全 DOM 零在场");
    for (const { id, other } of [
      { id: "openai-main", other: "openai-back" },
      { id: "openai-back", other: "openai-main" },
    ]) {
      const card = byRole(tree, ROLE.card).find((c) => c.props["data-entry-id"] === id);
      assert.ok(card, `卡片 ${id} 须在场`);
      const visible = ownText(card);
      assert.ok(!visible.includes(id), `#210：卡片可见文本不得含本条条目 id（内部 ID 撤出用户面）：${visible}`);
      assert.ok(!visible.includes(other), `卡片可见文本不得含他条条目 id：${visible}`);
      assert.ok(!/\bid[:：]/.test(visible), `#210：卡片可见文本不得含「id:」形态的常驻 ID 文本：${visible}`);
    }
  });
});

// #208 定稿文案（品牌优先：商标主语在前，search-chain 定性为契约 ID 而非名字；docs/user/
// getting-started.md §3.1 引用须与此逐字一致——#204 对齐纪律，面板先行）。
const HINT_TEXT = "千帆 FleetSeek 的搜索工具统一注册在宿主：宿主配置行的契约 ID 是 search-chain——历史契约值，不会随显示名变化。条目与 cordis.patch.yml 的对应关系见 docs/user/entry-identity.md。";

test("A3 父级提示行（#208 品牌优先重写）：provider-identity-hint 在场非空、文案逐字重钉——商标主语在前＋契约 ID 定性＋不再提及徽标", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("208-a3-hint");
    const tree = await settle(view);
    const hint = one(tree, "provider-identity-hint");
    assert.equal(hint.props.className, "sc-official-hint", "家族形不变（sc-official-hint，零新 CSS 规则）");
    const text = ownText(hint);
    assert.ok(text.trim().length > 0, "提示行须在场且非空（oracle B-014 家族形态兼容依赖）");
    assert.equal(text, HINT_TEXT, "#208 定稿文案逐字钉（getting-started §3.1 引用同此，改文案须两处同改）");
    // 要点格（定稿断言之外的可观察判据，防「绿但要点丢失」）：
    assert.ok(text.startsWith("千帆 FleetSeek"), "品牌优先：商标主语在句首（统一呈现双语显示名，NAM 口径）");
    assert.match(text, /search-chain/, "契约值英文原样在场（NAM-002 红线）");
    assert.match(text, /契约\s*ID/, "search-chain 定性为「契约 ID」而非「名字」（#208 裁决）");
    assert.match(text, /不会随显示名变化/, "明示不随插件显示名变化（消除「改名漏网」误解，#208 痛点）");
    assert.match(text, /cordis\.patch\.yml/, "映射载体在场（条目↔YAML）");
    assert.match(text, /entry-identity\.md/, "映射细节指路用户文档（#210：细节收进文档）");
    // 反向格：#210 撤徽标后文案不再自指徽标；#208 撤开发者黑话与旧句。
    assert.ok(!text.includes("徽标"), "#210：徽标已撤出用户面，文案不得再提及徽标");
    assert.ok(!text.includes("Provider id 与设置命名空间同值"), "#208：开发者黑话撤出用户文案");
    assert.ok(!text.includes("统一挂在宿主配置行 search-chain 之下"), "#208：旧措辞（被误读为改名漏网的句式）不得回流");
  });
});

test("A4 徽标组仅状态相关成员（#210 随动）：无状态样本卡子序＝#194 前形态（把手→名称→类型→状态点），组内无恒显成员", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("210-a4-suborder");
    const tree = await settle(view);
    const cards = byRole(tree, ROLE.card);
    assert.equal(cards.length, 2);
    for (const id of ["openai-main", "openai-back"]) {
      const card = cards.find((c) => c.props["data-entry-id"] === id);
      assert.ok(card, `卡片 ${id} 须在场`);
      // #210 撤除恒显徽标后，中性样本（无池/无钉死/未放行 PAC）的卡行子序回 #194 前形态；
      // 徽标组成员（card-pool-size/pin-badge/pac-unsandboxed-badge）仅对应状态在场才渲染
      //（各自行为由 #86/#120/#152 套件钉），面板不存在任何恒显徽标。
      assert.deepEqual(
        cardInfoRoles(card),
        ["drag-handle", "card-name", "card-type", "card-status"],
        `卡片 ${id} 子序须为 #194 前形态：徽标组无常显成员（card-entry-id 已删，防任何恒显徽标回流）`,
      );
    }
    for (const role of ["card-pool-size", "pin-badge", "pac-unsandboxed-badge", "card-entry-id"]) {
      assert.equal(byRole(tree, role).length, 0, `中性样本（无对应状态）下徽标 ${role} 须零在场（徽标组成员仅状态相关）`);
    }
  });
});

test("A5 空态不动：无条目时呈现层零输出变化（提示行随卡列表缺席、零新键写出，旧配置兼容呈现=纯读）", async () => {
  const state = makeSettingsState({ user: { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000 } });
  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection("194-a5");
    const tree = await settle(view);
    one(tree, ROLE.empty);
    assert.equal(byRole(tree, "provider-identity-hint").length, 0, "空列表不得渲染父级提示行（空态既有形状零变化）");
    assert.equal(byRole(tree, "card-entry-id").length, 0, "#210 后全态恒零，空态同样零在场（与 A2 反向哨兵同向）");
    assert.equal(fetchStub.mutates().length, 0, "呈现层纯读：打开面板零 mutate（零新增持久化键的写面证据）");
  });
});

// ═══ B 组 · describe/mutate 零改动哨兵（零改动哨兵——非新行为；先红面＝哨兵对未改代码应绿）═
// 钉的是宿主契约信封的基线字节形（client-entry rpc()/mutate args）。键集、id 值、ops、
// expectedRevision 逐字节不变；呈现改动或日后重构若漂移即红（=行为改动被哨兵抓住，须上报而非改哨兵）。

test("B1 零改动哨兵：describe 请求信封逐字节钉（{type,rpcId,method:\"settings/describe\",payload:{args:{}}}，键序含）", async () => {
  await withEnv(sameTypeState(), async ({ fetchStub }) => {
    const view = await loadSection("194-b1");
    await settle(view);
    const describes = fetchStub.describes();
    assert.ok(describes.length >= 1, "挂载须至少一次 describe 读投影");
    assert.equal(
      byteShape(describes[0].body),
      '{"type":"client-request","rpcId":"<rpcId>","method":"settings/describe","payload":{"args":{}}}',
      "describe 信封键序/键集/载荷逐字节不变（C-5 宿主契约；标注=零改动哨兵）",
    );
  });
});

test("B2 零改动哨兵：ns 值与 mutate args 键形不变（ns=search-chain 唯一、args 恰 {ns,ops,expectedRevision}）", async () => {
  await withEnv(sameTypeState(), async ({ fetchStub }) => {
    const view = await loadSection("194-b2");
    const tree = await settle(view);
    await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "openai-back" }), "onChange", { target: { checked: false } }));
    const muts = fetchStub.mutates();
    assert.equal(muts.length, 1, "启用开关离散提交恰一次 mutate（SET-006 既有语义不回归）");
    const args = muts[0].body?.payload?.args;
    assert.equal(args.ns, SECTION_ID, "ns 恒为 search-chain（NAM-002 红线值，写闸目标不变）");
    assert.deepEqual(Object.keys(args), ["ns", "ops", "expectedRevision"], "mutate args 键形不变（键名与键序逐字节）");
    assert.equal(args.expectedRevision, 3, "expectedRevision 取 describe 回包 revision（写闸语义不变）");
  });
});

test("B3 零改动哨兵：离散提交 ops 载荷金样逐字节钉（官方开关/启用开关两写路，基线 7e04cb6 捕获）", async () => {
  // 金样来源：基线 7e04cb6（#196/#197 已含）未改实现实跑捕获；呈现工作包按裁决不得触碰写路，
  // 此格与 B1/B2 共同构成「旧配置可读、可编辑、可保存、载荷零变化」的字节级哨兵。
  await withEnv(sameTypeState(), async ({ fetchStub }) => {
    const view = await loadSection("194-b3");
    const tree = await settle(view);
    await act(view, () => fire(one(tree, ROLE.officialToggle), "onChange", { target: { checked: false } }));
    assert.deepEqual(
      opsOf(fetchStub.mutates()[0]),
      [{ op: "set", path: ["useOfficialDeepSeekSearch"], value: false }],
      "官方开关 ops 金样（SET-005/B-016 既有语义，零改动哨兵）",
    );
  });
  await withEnv(sameTypeState(), async ({ fetchStub }) => {
    const view = await loadSection("194-b3b");
    const tree = await settle(view);
    await act(view, () => fire(one(tree, ROLE.enabled, { entryId: "openai-back" }), "onChange", { target: { checked: false } }));
    assert.deepEqual(
      opsOf(fetchStub.mutates()[0]),
      [{ op: "set", path: ["entries", "1", "enabled"], value: false }],
      "启用开关字段级 set ops 金样（v02 套件 :1428 同款钉，零改动哨兵）",
    );
  });
});

// ═══ C 组 · 文档与规格面（票面验收：用户文档说明三表面对应；裁决结论入档）═══════════════

test("C1 用户文档：docs/user/entry-identity.md 在场，三级映射＋cordis.patch.yml 模板映射示例齐备", async () => {
  const doc = read("docs/user/entry-identity.md");
  assert.match(doc, /search-chain/, "文档须原样呈现行 id / ns 值（NAM-002）");
  assert.match(doc, /cordis\.patch\.yml/, "文档须以 cordis.patch.yml 为映射载体");
  assert.match(doc, /entries/, "文档须写出 entries[] 数组层的条目位置（条目是行内元素非独立行）");
  assert.match(doc, /id: search-chain/, "映射示例须含配置行原句形（读 src/cordis.patch.yml 现物）");
  assert.match(doc, /openai-main/, "映射示例须含两条同类型条目之一的 id（验收核心场景）");
  assert.match(doc, /openai-back/, "映射示例须含两条同类型条目之二的 id");
  assert.match(doc, /永久|不可变|NAM-002/, "文档须写明行 id/ns 红线口径（永久不变）");
  assert.match(doc, /重复/, "文档须写明条目 id 唯一性约束（YAML 手改纪律，写闸拒重复）");
});

test("C2 用户文档挂链：docs/user/README.md 索引与 getting-started.md 指路在场（用户可达性）", async () => {
  assert.match(read("docs/user/README.md"), /entry-identity\.md/, "README 索引须收录身份映射文档");
  assert.match(read("docs/user/getting-started.md"), /entry-identity\.md/, "快速开始须指路身份映射（添加条目后的下一步）");
});

test("C3 规格修订注：SET-002/NAM-002 各入裁决注（#194 注）＋SET-002 追加 #208/#210 修订注②（时序口径，#194 注不删史）", async () => {
  const set = read("docs/specs/draft/settings-ui.md");
  const nam = read("docs/specs/draft/naming-copy.md");
  assert.match(set, /修订注（草案，裁决日期 2026-12-02，Refs #194）/, "SET-002 修订注（草案口径＋裁决日期＋Refs）");
  assert.match(nam, /修订注（草案，裁决日期 2026-12-02，Refs #194）/, "NAM-002 修订注（草案口径＋裁决日期＋Refs）");
  assert.match(set, /统一[^。；]*不可行/, "SET-002 注须记录「条目 ID 与配置行 ID 统一」不可行的裁决结论");
  assert.match(nam, /统一[^。；]*不可行/, "NAM-002 注同步记录裁决（不可行依据＝行 id＝ns 唯一红线、条目为行内数组元素）");
  // #208/#210 追加注（lead 裁决 2026-12-03：spec 矛盾由本包补；追加不删史，呈现描述以修订注时序为准）：
  assert.match(set, /修订注②（草案，裁决日期 2026-12-03，用户直令 Refs #208 #210）/, "SET-002 须追加 #208/#210 修订注②（草案＋裁决日期＋用户直令＋Refs）");
  assert.ok(set.includes("已于 #210 撤出用户面"), "注②须写明 card-entry-id 徽标已撤出用户面（#210 用户直令：内部 ID 撤出面板）");
  assert.ok(set.includes("以修订注时序为准"), "注②须落「呈现描述以修订注时序为准」口径（注①不删史保历史可读）");
});

test("C4 文档映射与面板一致：文档称呼与面板口径互指（#208/#210 后：面板＝品牌优先父级提示行、不显示内部 ID；文档＝行 id/命名空间/显示名＋顺序映射）", async () => {
  const doc = read("docs/user/entry-identity.md");
  // 从简断言：三表面称呼齐备——设置页面板、配置页/宿主行、YAML 文件各自的称呼在场。
  for (const word of ["设置", "配置行", "条目"]) {
    assert.ok(doc.includes(word), `文档须出现三表面称呼「${word}」`);
  }
  assert.match(doc, /Provider|provider/, "文档须写明 Provider id 与行 id/ns 的同值关系");
});
