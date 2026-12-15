// Refs #302 — WP-B「并行调度＋合并层」先红测试族之二：PARA-004 合并与去重。
// 规格单一来源：docs/specs/draft/parallel-search.md「PARA-004 合并与去重」；lead 裁决冻结（2026-12-15）：
//   新纯函数模块 src/parallel-merge.js 导出
//     canonicalizeUrl(url) → canonical 串（scheme 归 https、host 小写去 www. 前缀、path 去尾斜杠、
//       剥跟踪参数 utm_*/gclid/fbclid/ref——ref 只剥 query 参数键不剥 fragment 文本、保留 fragment 与其余 query；
//       非字符串/不可解析 → 抛 TypeError）
//     mergeChannelResults(channels, { k = 60 }) → { sources, backing }
//       channels = [{ entryId, rank（1 起池内拖动序）, sources: [source…] }]（source = 适配器原对象）；
//       先渠道内去重（保首位）再 canonical 跨渠道去重（首次所见保留**原对象引用**，零新增字段）；
//       RRF 排序 score = Σ (n−rank+1)/(k+渠道内名次)；同分决胜：先比最早命中渠道拖动序，再比渠道内名次；
//       backing 为内部事实（背书来源→命中渠道集合），v1 不入留底与返回形——本族**不断言其形制**（勘误 2026-12-15）。
//
// 先红状态（#176 纪律：只写到红，不许实现 src/）：
//   缺模块——`src/parallel-merge.js` 不存在，本文件在 import 期即整体红（ERR_MODULE_NOT_FOUND）。
//   实现绿后以下全部格必须绿；无「矩阵不可达」而缺位的格（不可达格以 t.skip 显式登记，见文末）。
//
// ─── RRF 手算推导表（fixture=test/fixtures/para-merge-302.js；权重式 weight=n−r+1，n=池渠道数=该组渠道数；
//     名次=渠道内 sources 序 1 起；**逐格手算，不以实现反推**）────────────────────────────
// 〔表一〕默认 k=60（n=3 → 权重 A=3、B=2、C=1；去重后 8 个 canonical）：
//   来源        命中（渠道名次）              得分式                 得分（≈）
//   ABC        A4+B4+C4                      3/64+2/64+1/64 = 6/64   0.09375000
//   AB         A2+B2                         3/62+2/62     = 5/62    0.08064516
//   AC         A3+C2                         3/63+1/62     = 249/3906 0.06374808
//   A1         A1                            3/61                    0.04918033
//   BC         B3+C3                         2/63+1/63     = 3/63    0.04761905
//   A2         A5                            3/65                    0.04615385
//   B1         B1                            2/61                    0.03278689
//   C1         C1                            1/61                    0.01639344
//   降序 → 期望 merged = [ABC, AB, AC, A1, BC, A2, B1, C1]（严格递减，无同分）。
//   首次所见（输入按拖动序 A,B,C 处理）→ 原对象引用：ABC=A.sources[3]、AB=A.sources[1]、AC=A.sources[2]、
//   A1=A.sources[0]、BC=B.sources[2]（B 先于 C 所见）、A2=A.sources[4]、B1=B.sources[0]、C1=C.sources[0]。
//   判别力注记：ABC（三路共识，渠内名次均 4）压在 AB（两路共识，名次 2）之前——共识胜过名次；
//   AB 压在 AC 之前——同两路共识、权重差（B=2 > C=1）定序。
// 〔表二〕k=1（放大名次敏感性；n=3 权重仍 3/2/1，分母 = 1+名次）：
//   AB   3/3+2/3   = 5/3   ≈1.666667
//   A1   3/2       = 1.5
//   ABC  3/5+2/5+1/5 = 6/5 = 1.2
//   AC   3/4+1/3   = 13/12 ≈1.083333
//   B1   2/2       = 1
//   BC   2/4+1/4   = 3/4   = 0.75
//   A2   3/6       = 0.5   ┐ 恰同分（决胜格）：最早命中渠道拖动序 A(1) < C(3) → A2 在前
//   C1   1/2       = 0.5   ┘
//   降序 → 期望 merged = [AB, A1, ABC, AC, B1, BC, A2, C1]。
//
// 矩阵不可达格显式 SKIP 登记（#176）：
//   S-1 root path 尾斜杠 canonical 形态（"https://x.invalid/" → 是否收成 "https://x.invalid"）：
//       PARA-004 冻结串只说「path 去尾部斜杠」，未裁 root path 例外——v1 矩阵不钉，留待规格迭代；
//   S-2 maxResults 截断与 truncated：属链层统一截断面（FB-002/PARA-004「合并后由链截断」），
//       mergeChannelResults 的冻结入参面无 maxResults——纯函数不可达（链形由 para-mode/terminal 族钉）。
//
// 红态实现方式（半程 A 段修订）：src/parallel-merge.js 缺席时不用静态 import（整文件 parse 期即挂，
//  SKIP 格都跑不到）——每格测试体内 `await import("../src/parallel-merge.js")` 动态导入，
//  缺模块 = 每执行格合法红（ERR_MODULE_NOT_FOUND），SKIP 格保持登记在场；实现绿后全部转绿。
import test from "node:test";
import assert from "node:assert/strict";
// fixture 静态在场（已按卫生规则 6 登记）；被测模块动态导入见上。
// eslint-disable-next-line no-unused-vars -- merge 体测试段（半程 B）消费
import { PARA_MERGE_CHANNELS, PARA_MERGE_DUP_CHANNELS } from "./fixtures/para-merge-302.js";

/** 被测纯函数取用面：canonicalizeUrl（缺模块时本行即每格红源）。 */
async function canonicalFns() {
  const mod = await import("../src/parallel-merge.js");
  return mod.canonicalizeUrl;
}

// ─── ① canonicalizeUrl 格阵（PARA-004「canonical URL 跨渠道去重」冻结串逐维度；#302）──────────

test("#302 PARA-004 canonical·scheme 归 https（path 大小写保留）", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(
    canonicalizeUrl("http://scheme-host.test/Docs/Page"),
    "https://scheme-host.test/Docs/Page",
    "http 必须归一为 https；path 段大小写不在剥除面、须原样保留",
  );
});

test("#302 PARA-004 canonical·host 小写（含大写 WWW 归一后剥 www.）", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://MiXeD.Invalid/Path/Keep"), "https://mixed.invalid/Path/Keep");
  assert.equal(
    canonicalizeUrl("https://WWW.Beta.Invalid/b"),
    "https://beta.invalid/b",
    "host 先小写再剥 www. 前缀（大写 WWW 等价）",
  );
});

test("#302 PARA-004 canonical·www. 前缀剥除，www 相似前缀不误剥", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://www.alpha.invalid/a"), "https://alpha.invalid/a");
  assert.equal(
    canonicalizeUrl("https://www2.alpha.invalid/a"),
    "https://www2.alpha.invalid/a",
    "只剥字面 `www.` 段；www2 等子域是独立 host，不得误剥",
  );
});

test("#302 PARA-004 canonical·path 去尾斜杠（query 在场同剥）", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://t.invalid/docs/page/"), "https://t.invalid/docs/page");
  assert.equal(canonicalizeUrl("https://t.invalid/docs/page/?q=1"), "https://t.invalid/docs/page?q=1");
});

test("#302 PARA-004 canonical·utm_* 跟踪参数剥除，其余保留", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(
    canonicalizeUrl("https://u.invalid/p?utm_source=s&utm_medium=m&keep=1"),
    "https://u.invalid/p?keep=1",
  );
});

test("#302 PARA-004 canonical·gclid 剥除", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://g.invalid/p?gclid=x&keep=2"), "https://g.invalid/p?keep=2");
});

test("#302 PARA-004 canonical·fbclid 剥除", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://f.invalid/p?fbclid=y&keep=3"), "https://f.invalid/p?keep=3");
});

test("#302 PARA-004 canonical·ref 作 query 参数键剥除", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://r.invalid/p?ref=news&keep=4"), "https://r.invalid/p?keep=4");
});

test("#302 PARA-004 canonical·ref 在 fragment 文本中不误剥（只剥 query 键）", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(
    canonicalizeUrl("https://f.invalid/p?ref=x#ref-frag-keep"),
    "https://f.invalid/p#ref-frag-keep",
    "ref 只剥 query 参数键；fragment 内的 `ref` 文本是语义内容，原样保留",
  );
});

test("#302 PARA-004 canonical·fragment 保留（文档锚点有语义）", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(canonicalizeUrl("https://a.invalid/doc?q=1#sec-2"), "https://a.invalid/doc?q=1#sec-2");
});

test("#302 PARA-004 canonical·其余 query 保留且参数序稳定（不排序、幂等）", async () => {
  const canonicalizeUrl = await canonicalFns();
  const once = canonicalizeUrl("https://q.invalid/p?b=2&utm_source=x&a=1&gclid=g&c=3");
  assert.equal(once, "https://q.invalid/p?b=2&a=1&c=3", "剩余参数按输入原序保留，不得排序");
  assert.equal(canonicalizeUrl(once), once, "canonical 化幂等（纯函数，序稳定）");
});

test("#302 PARA-004 canonical·跟踪参数全剥后不留裸 `?`", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.equal(
    canonicalizeUrl("https://z.invalid/p?utm_source=x&gclid=y&ref=z&fbclid=w"),
    "https://z.invalid/p",
  );
});

test("#302 PARA-004 canonical·非字符串输入抛 TypeError", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.throws(() => canonicalizeUrl(undefined), TypeError);
  assert.throws(() => canonicalizeUrl(42), TypeError);
  assert.throws(() => canonicalizeUrl(null), TypeError);
});

test("#302 PARA-004 canonical·不可解析输入抛 TypeError", async () => {
  const canonicalizeUrl = await canonicalFns();
  assert.throws(() => canonicalizeUrl("not a url"), TypeError);
  assert.throws(() => canonicalizeUrl("https://"), TypeError);
});

// ─── 矩阵不可达格显式 SKIP（#176 登记，见文件头 S-1/S-2 注）───────────────────────────────

test("SKIP #302 PARA-004 canonical·root path 尾斜杠形态（S-1：规格未裁，v1 不钉）", (t) => {
  t.skip("PARA-004 冻结串只裁「path 去尾部斜杠」，未裁 root path（`/` 是否收成空）——v1 矩阵不可达，留待规格迭代（文件头 S-1）");
});

test("SKIP #302 PARA-004·maxResults 截断与 truncated（S-2：纯函数不可达）", (t) => {
  t.skip("截断属链层统一执行面（FB-002 现行语义，PARA-004 冻结入参面无 maxResults）——mergeChannelResults 矩阵不可达，链形归 para-mode/terminal 族（文件头 S-2）");
});

// ─── ② mergeChannelResults 格阵（手算推导表一/表二驱动，#176：期望值先于实现冻结）──────────

/** 被测纯函数取用面：mergeChannelResults（缺模块时即每格红源，同 canonical 段策略）。 */
async function mergeFn() {
  const mod = await import("../src/parallel-merge.js");
  return mod.mergeChannelResults;
}

const CH_A = PARA_MERGE_CHANNELS[0]; // rank 1（权重 3）
const CH_B = PARA_MERGE_CHANNELS[1]; // rank 2（权重 2）
const CH_C = PARA_MERGE_CHANNELS[2]; // rank 3（权重 1）
const DUP_CH = PARA_MERGE_DUP_CHANNELS[0];

/** 表一手算序（文件头〔表一〕）：引用映射 = 输入按拖动序 A,B,C 处理的首次所见对象。 */
const EXPECT_TABLE1_REFS = [
  CH_A.sources[3], // ABC 三路共识（A4+B4+C4，6/64=0.09375）
  CH_A.sources[1], // AB（3/62+2/62=5/62）
  CH_A.sources[2], // AC（3/63+1/62）
  CH_A.sources[0], // A1（3/61）
  CH_B.sources[2], // BC（2/63+1/63，首次所见=B——B 拖动序先于 C）
  CH_A.sources[4], // A2（3/65）
  CH_B.sources[0], // B1（2/61）
  CH_C.sources[0], // C1（1/61）
];
/** 表一手算序的 url 面（首见变体原样——零改写反钉）。 */
const EXPECT_TABLE1_URLS = [
  "https://SHARED.invalid/overlap/abc/?ref=news",
  "https://shared.invalid/overlap/ab",
  "https://shared.invalid/overlap/ac",
  "https://alpha.invalid/docs/a1",
  "https://shared.invalid/overlap/bc?fbclid=fb-synthetic",
  "https://alpha.invalid/docs/a2",
  "https://beta.invalid/docs/b1",
  "https://gamma.invalid/docs/c1",
];
/** 表二手算序（k=1，文件头〔表二〕）：A2=3/6 与 C1=1/2 恰同分 0.5，决胜=最早命中渠道拖动序 A(1)<C(3)。 */
const EXPECT_TABLE2_URLS = [
  "https://shared.invalid/overlap/ab",
  "https://alpha.invalid/docs/a1",
  "https://SHARED.invalid/overlap/abc/?ref=news",
  "https://shared.invalid/overlap/ac",
  "https://beta.invalid/docs/b1",
  "https://shared.invalid/overlap/bc?fbclid=fb-synthetic",
  "https://alpha.invalid/docs/a2", // 同分决胜格：拖 1 在前
  "https://gamma.invalid/docs/c1", // 同分决胜格：拖 3 在后
];

const urlSeq = (sources) => sources.map((s) => s.url);

test("#302 PARA-004 合并·返回形 {sources, backing}（backing 形制不断言，勘误注）", async () => {
  const mergeChannelResults = await mergeFn();
  const res = mergeChannelResults(PARA_MERGE_CHANNELS);
  assert.equal(typeof res, "object");
  assert.ok(Array.isArray(res.sources), "sources 必须为数组");
  assert.ok("backing" in res, "返回面对象须含 backing 键（内部事实在场即可，形制不断言——PARA-004 勘误 2026-12-15）");
});

test("#302 PARA-004 合并·表一 k=60 手算期望序（三路共识 ABC 压两路 AB）", async () => {
  const mergeChannelResults = await mergeFn();
  const { sources } = mergeChannelResults(PARA_MERGE_CHANNELS);
  assert.equal(sources.length, 8, "canonical 跨渠道去重后 8 条（13 输入 −5 重复）");
  assert.deepEqual(urlSeq(sources), EXPECT_TABLE1_URLS, "RRF 降序必须逐格等值文件头〔表一〕（权重 n−r+1、k=60）");
});

test("#302 PARA-004 合并·表二 k=1 手算期望序（A2/C1 恰同分，拖动序决胜）", async () => {
  const mergeChannelResults = await mergeFn();
  const { sources } = mergeChannelResults(PARA_MERGE_CHANNELS, { k: 1 });
  assert.deepEqual(
    urlSeq(sources),
    EXPECT_TABLE2_URLS,
    "k=1 时 A2(3/6) 与 C1(1/2) 同分 0.5——决胜第一层=最早命中渠道拖动序（A=1 < C=3），文件头〔表二〕",
  );
});

test("#302 PARA-004 合并·跨渠道去重保留首次所见原对象引用（8 格映射）", async () => {
  const mergeChannelResults = await mergeFn();
  const { sources } = mergeChannelResults(PARA_MERGE_CHANNELS);
  assert.equal(sources.length, EXPECT_TABLE1_REFS.length);
  for (let i = 0; i < EXPECT_TABLE1_REFS.length; i += 1) {
    assert.strictEqual(sources[i], EXPECT_TABLE1_REFS[i], `merged[${i}] 必须 === 首次所见原对象（零拷贝、零重建）`);
  }
});

test("#302 PARA-004 合并·渠道内去重保首位（字面重复让位）", async () => {
  const mergeChannelResults = await mergeFn();
  const { sources } = mergeChannelResults(PARA_MERGE_DUP_CHANNELS);
  assert.equal(sources.length, 3, "渠内名次 3 的字面重复不产生第三条");
  assert.strictEqual(sources[0], DUP_CH.sources[0], "保首位=首次出现的对象引用");
  assert.ok(!sources.includes(DUP_CH.sources[2]), "重复实例（第二次出现）必须被丢弃");
  assert.deepEqual(urlSeq(sources), [
    "https://dup.invalid/page-a",
    "https://dup.invalid/page-b",
    "https://dup.invalid/page-c",
  ]);
});

test("#302 PARA-004 合并·channels 输入数组序打乱两次，输出 url 序逐字节等值", async () => {
  const mergeChannelResults = await mergeFn();
  const normal = mergeChannelResults(PARA_MERGE_CHANNELS).sources;
  const shuffled1 = mergeChannelResults([CH_C, CH_B, CH_A]).sources; // rank 字段不变
  const shuffled2 = mergeChannelResults([CH_B, CH_C, CH_A]).sources;
  // 冻结面=序确定（同分决胜不依完成/输入时序）；首次所见引用随处理序属实现自由度，不断言。
  assert.deepEqual(urlSeq(shuffled1), urlSeq(normal), "打乱输入数组序（C,B,A）不得改变输出序");
  assert.deepEqual(urlSeq(shuffled2), urlSeq(normal), "打乱输入数组序（B,C,A）不得改变输出序");
});

test("#302 PARA-004 合并·零新增零删改（merged 元素键集合与输入源对象全等）", async () => {
  const mergeChannelResults = await mergeFn();
  const { sources } = mergeChannelResults(PARA_MERGE_CHANNELS);
  for (const s of sources) {
    const expectedKeys = s === CH_A.sources[3]
      ? ["url", "title", "snippet", "publishedAt", "score"] // fixture 私有字段原样透传（首见对象整对象引用）
      : ["url", "title", "snippet"];
    assert.deepEqual(Object.keys(s), expectedKeys, "merged 元素键集合须与输入源对象全等——零新增字段（含 backing 不外挂）");
    assert.ok(!("backing" in s), "背书事实不得回流到 source 对象面（PARA-004 勘误）");
  }
});
