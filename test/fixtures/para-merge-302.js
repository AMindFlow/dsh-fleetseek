// Refs #302 — PARA-004 合并与去重 fixture（docs/specs/draft/parallel-search.md PARA-004；lead 裁决冻结 2026-12-15）。
//
// 内容：并行合并层的三渠道合成来源样本——重叠关系为排序推导而设：
//   A∩B、A∩C、B∩C 两两重叠各一，A∩B∩C 三路重叠一，A/B/C 独有各一；
//   重叠 URL 的跨渠道变体覆盖 canonical 归一化维度（http→https、host 大小写、www. 前缀、
//   path 尾斜杠、utm_*/gclid/fbclid/ref 跟踪参数），合并后必须归并为同一 canonical。
// 渠道内重复样本（PARA_MERGE_DUP_CHANNELS）另置一格：同渠道内**字面相同 URL** 出现两次，
// 锁定「渠道内去重保首位」（规格口径下字面重复在两种去重读法中结论一致，不引入读法歧义）。
//
// 期望排序/得分的手算推导表在消费测试 test/para-merge-302.test.js 头部注释（#176：手算锁定，
// 不许用实现反推期望）。
//
// 卫生（test/fixtures/README.md 规则 1–4）：全部 host 为保留域 .invalid；零凭据、零真实域名、
// 零 sk- 形状串。source 对象即「适配器原对象」替身——合并层须原样引用返回（零新增字段面）。

/** 造合成来源（id 全局唯一，便于逐格反查）。extra 携带渠道私有字段，供「零新增/零删改」格反查。 */
const src = (url, id, extra = {}) => ({
  url,
  title: `合成来源 ${id}`,
  snippet: `合成片段 ${id}`,
  ...extra,
});

/**
 * 三渠道合并主 fixture。rank = 池内拖动序（1 起，PARA-004 权重式 n−r+1 的 r）。
 * 渠道内名次 = sources 数组序（1 起）——各渠道无重复，名次与数组下标一一对应，便于手算。
 */
export const PARA_MERGE_CHANNELS = [
  {
    // 拖动序 1（n=3 时权重 3）
    entryId: "para-merge-a",
    rank: 1,
    sources: [
      src("https://alpha.invalid/docs/a1", 1), // A 独有，渠内名次 1
      src("https://shared.invalid/overlap/ab", 2), // A∩B，名次 2（B 侧为 canonical 变体）
      src("https://shared.invalid/overlap/ac", 3), // A∩C，名次 3（C 侧为 canonical 变体）
      // A∩B∩C，名次 4：B/C 侧均为 canonical 变体；extra 私有字段供零新增格反查。
      src("https://SHARED.invalid/overlap/abc/?ref=news", 4, { publishedAt: "2026-01-04T00:00:00Z", score: 0.9 }),
      src("https://alpha.invalid/docs/a2", 5), // A 独有，名次 5（k=1 格中与 C1 恰同分，锁决胜）
    ],
  },
  {
    // 拖动序 2（权重 2）
    entryId: "para-merge-b",
    rank: 2,
    sources: [
      src("https://beta.invalid/docs/b1", 6), // B 独有，名次 1
      src("http://www.SHARED.invalid/overlap/ab?utm_source=newsletter", 7), // canonical=…/overlap/ab
      src("https://shared.invalid/overlap/bc?fbclid=fb-synthetic", 8), // B∩C，名次 3
      src("https://shared.invalid/overlap/abc?gclid=g-synthetic&utm_medium=email", 9), // canonical=…/overlap/abc
    ],
  },
  {
    // 拖动序 3（权重 1）
    entryId: "para-merge-c",
    rank: 3,
    sources: [
      src("https://gamma.invalid/docs/c1", 10), // C 独有，名次 1（k=1 格中与 A2 恰同分，锁决胜）
      src("https://www.shared.invalid/overlap/ac?gclid=g-synthetic", 11), // canonical=…/overlap/ac
      src("https://shared.invalid/overlap/bc", 12), // canonical 同 B 侧 bc
      src("https://shared.invalid/overlap/abc", 13), // canonical 同 A/B 侧 abc
    ],
  },
];

/**
 * 渠道内重复格 fixture：单渠道（rank 1），d20 的字面相同 URL 在名次 3 再现（不同对象实例）。
 * 期望：渠道内去重保首位——merged 首元素 === sources[0]（首次所见对象引用），d20dup 不出现在输出。
 */
export const PARA_MERGE_DUP_CHANNELS = [
  {
    entryId: "para-merge-dup",
    rank: 1,
    sources: [
      src("https://dup.invalid/page-a", 20),
      src("https://dup.invalid/page-b", 21),
      src("https://dup.invalid/page-a", 22), // 字面重复（渠内名次 3）——保首位，本对象须被丢弃
      src("https://dup.invalid/page-c", 23),
    ],
  },
];
