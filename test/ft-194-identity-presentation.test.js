// Issue #194（Refs #194）· 三表面身份层级呈现——配置行 / Provider / 工具条目 ID 的显性区分。
//
// 票面落差：用户在设置页添加搜索工具后，到宿主配置页与 profile 的 cordis.patch.yml 找同一条目时，
// 把固定行 id `search-chain`（＝配置行 id＝settings ns＝Provider id，NAM-002 红线永久值）误认为
// 工具条目 ID；面板此前不呈现任何层级的身份文本，条目对应全靠推断。
//
// 裁决（Lead 拍板 2026-12-02，用户口径）＝「澄清呈现＋文档，零迁移」：
//   ① 面板两级显性区分：父级提示行（data-role="provider-identity-hint"，复用 sc-official-hint 家族形）
//      ＋条目 ID 徽标（data-role="card-entry-id"，复用 sc-type-badge 家族形，子序＝徽标组后、状态点前，
//      pac-unsandboxed-badge 同形先例，oracle A-061「name→badges→status dot」兼容）；
//   ② 描述/变更投影面（describe/mutate RPC 信封，client-entry :866 rpc()/「:863 describe 形状」）
//      =宿主契约，零行为改动——本文件以「零改动哨兵」格钉死，非新行为；
//   ③ 用户文档 docs/user/entry-identity.md 写三级映射（行 id＝ns `search-chain` → entries[] 各自 id）
//      ＋spec 修订注（settings-ui.md SET-002 / naming-copy.md NAM-002，Refs #194）记录
//      「条目 ID 与配置行 ID 统一不可行」的裁决结论。
//
// 先红后绿（#176 姿势）：commit1 留档时红＝A2/A3/A4（呈现缺席）＋C1–C4（文档/修订注缺席）；
// 绿＝A1（同类型前提钉）＋A5（空态不回归，兼呈现纯读写面证据）＋B1–B3（零改动哨兵——如实标注：
// 钉既有宿主契约的基线字节形，对未改代码应绿，非新行为；B3 金样即未改实现实跑捕获，
// describe 信封/mutate args/两写路 ops 与之逐字节一致）。真机面板格：既有 panel 测试基座
// （helpers/settings-panel-v02.js，零 DOM fake-hook-React）可达，A 组走该基座，无 SKIP 格。
//
// 变异自证记录（lead 纪律 ≥1 格）：实施后将徽标文本临时改为父级 id（两条卡片徽标同显
// `search-chain`）→ A2/A4 两格须红（可辨识度被误呈现捕获）；还原后全绿。逐次运行记录见交付报告。
//
// 文案纪律：标识符（`search-chain`、条目 id 值）英文原样呈现（NAM-002 红线），解释用中文。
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

// ═══ A 组 · 面板呈现格（Refs #194 验收核心：两条同类型条目无歧义区分定位）═══════════════

test("A1 面板基座在场：两条同类型 openai 卡片并存、类型徽标同形（同类型前提钉，防 A 组其余格失去语义）", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("194-a1");
    const tree = await settle(view);
    assert.deepEqual(cardOrder(tree), ["openai-main", "openai-back"], "两条同类型条目均须成卡（面板基座可达，真机格不 SKIP）");
    const types = byRole(tree, ROLE.cardType).map((n) => ownText(n));
    assert.deepEqual(types, ["OpenAI", "OpenAI"], "前提：两卡类型呈现同形（同类型条目）");
  });
});

test("A2 条目 ID 徽标：每条卡片各自 data-role=card-entry-id 徽标、id 值原样在场（NAM-002 标识符英文原样）", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("194-a2");
    const tree = await settle(view);
    for (const id of ["openai-main", "openai-back"]) {
      const badge = one(tree, "card-entry-id", { entryId: id });
      const text = ownText(badge);
      assert.ok(text.includes(id), `条目 ${id} 的徽标可见文本须原样含条目 id（NAM-002 红线：标识符原样）：${text}`);
      assert.ok(!text.includes("search-chain"), `条目徽标可见文本不得出现父级行 id（防止 search-chain 被误呈现为条目 ID）：${text}`);
    }
    assert.equal(byRole(tree, "card-entry-id").length, 2, "徽标须逐条目恰一（两卡两徽标）");
  });
});

test("A3 父级提示行：卡列表上方 data-role=provider-identity-hint 在场，写明父级配置行 search-chain 与条目 ID 的两级关系", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("194-a3");
    const tree = await settle(view);
    const hint = one(tree, "provider-identity-hint");
    const text = ownText(hint);
    assert.match(text, /search-chain/, "提示行须原样呈现父级行 id / ns 值 `search-chain`（NAM-002：标识符英文原样）");
    assert.match(text, /条目\s*ID/, "提示行须出现「条目 ID」措辞，把两级身份命名区分");
    assert.match(text, /cordis\.patch\.yml/, "提示行须指向 YAML 载体（cordis.patch.yml），支撑三表面对应");
    assert.match(text, /entry-identity\.md/, "提示行须挂用户文档指路（票面验收：文档说明对应关系）");
  });
});

test("A4 可辨识度（验收核心）：两条同类型卡片各自文本含本条 id、不含他条 id——面板面可无歧义区分定位", async () => {
  await withEnv(sameTypeState(), async () => {
    const view = await loadSection("194-a4");
    const tree = await settle(view);
    const cards = byRole(tree, ROLE.card);
    assert.equal(cards.length, 2);
    for (const { id, other } of [
      { id: "openai-main", other: "openai-back" },
      { id: "openai-back", other: "openai-main" },
    ]) {
      const card = cards.find((c) => c.props["data-entry-id"] === id);
      assert.ok(card, `卡片 ${id} 须在场`);
      const visible = ownText(card);
      assert.ok(visible.includes(id), `卡片 ${id} 可见文本须含本条条目 ID 徽标：${visible}`);
      assert.ok(!visible.includes(other), `卡片 ${id} 可见文本不得含他条条目 id（区分定位判据）：${visible}`);
    }
    const badges = byRole(tree, "card-entry-id").map(ownText);
    assert.notEqual(badges[0], badges[1], "两条同类型条目的徽标文本必须互异（歧义=红；变异自证即打在此判据）");
  });
});

test("A5 空态不动：无条目时呈现层零输出变化（提示行随卡列表缺席、零新键写出，旧配置兼容呈现=纯读）", async () => {
  const state = makeSettingsState({ user: { entries: [], useOfficialDeepSeekSearch: true, timeoutMs: 25000 } });
  await withEnv(state, async ({ fetchStub }) => {
    const view = await loadSection("194-a5");
    const tree = await settle(view);
    one(tree, ROLE.empty);
    assert.equal(byRole(tree, "provider-identity-hint").length, 0, "空列表不得渲染父级提示行（空态既有形状零变化）");
    assert.equal(byRole(tree, "card-entry-id").length, 0, "空列表零徽标");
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

test("C3 规格修订注：SET-002/NAM-002 各入裁决注（草案口径＋裁决日期 2026-12-02＋Refs #194）", async () => {
  const set = read("docs/specs/draft/settings-ui.md");
  const nam = read("docs/specs/draft/naming-copy.md");
  assert.match(set, /修订注（草案，裁决日期 2026-12-02，Refs #194）/, "SET-002 修订注（草案口径＋裁决日期＋Refs）");
  assert.match(nam, /修订注（草案，裁决日期 2026-12-02，Refs #194）/, "NAM-002 修订注（草案口径＋裁决日期＋Refs）");
  assert.match(set, /统一[^。；]*不可行/, "SET-002 注须记录「条目 ID 与配置行 ID 统一」不可行的裁决结论");
  assert.match(nam, /统一[^。；]*不可行/, "NAM-002 注同步记录裁决（不可行依据＝行 id＝ns 唯一红线、条目为行内数组元素）");
});

test("C4 文档映射与面板一致：文档呈现的两级称呼与面板文本互指（面板=条目 ID 徽标＋父级提示；文档=行 id/条目 id）", async () => {
  const doc = read("docs/user/entry-identity.md");
  // 从简断言：三表面称呼齐备——设置页面板、配置页/宿主行、YAML 文件各自的称呼在场。
  for (const word of ["设置", "配置行", "条目"]) {
    assert.ok(doc.includes(word), `文档须出现三表面称呼「${word}」`);
  }
  assert.match(doc, /Provider|provider/, "文档须写明 Provider id 与行 id/ns 的同值关系");
});
