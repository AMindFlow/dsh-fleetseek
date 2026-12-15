// Refs #302 — WP-B 合并层（PARA-004 canonical 化＋去重＋加权倒数排名融合纯函数）。
// 规格单一来源：docs/specs/draft/parallel-search.md「PARA-004 合并与去重」；lead 裁决冻结 2026-12-15。
//
// 契约面（消费测试 test/para-merge-302.test.js；调度器接线属阶段二 src/search.js，本模块零依赖纯函数）：
//   canonicalizeUrl(url) → canonical 串
//   mergeChannelResults(channels, { k = 60 }) → { sources, backing }
//
// 纪律：
//   - 零改写：merged 元素为首次所见**原对象引用**（零拷贝、零重建、零新增字段；backing 事实
//     永不外挂到 source 对象面——PARA-004 勘误 2026-12-15）；
//   - 确定性：渠道处理序 = 池内拖动序（rank 升序稳定排序），输出序与输入数组序、渠道完成
//     时序均无关（PARA-004「排序整体确定性」）；
//   - backing 为内部事实（背书来源→命中渠道集合），v1 不入留底与返回形（形制不断言）。

/**
 * 跟踪参数剥除面（PARA-004 冻结串）：`utm_*` 前缀族＋`gclid`＋`fbclid`＋`ref`（精确键名）。
 * 键匹配大小写不敏感；只剥 query 参数键，不触 fragment 文本（`#ref-…` 是语义内容，原样保留）。
 */
const TRACKING_PARAM_RE = /^(?:utm_|gclid$|fbclid$|ref$)/i;

/**
 * canonical URL（PARA-004 跨渠道去重键）：
 *   - scheme 归 `https`（WHATWG protocol setter：特殊/非特殊 scheme 跨族赋值为 no-op，
 *     非 http(s) 形态原样透传，不过度设计）；
 *   - host 小写（WHATWG 解析天然小写）并剥字面 `www.` 段（先小写再剥，大写 WWW 等价；
 *     `www2.` 等独立 host 不误剥）；
 *   - path 去尾部斜杠（root path `/` 未获规格裁决——剥成空串后 WHATWG 特殊 scheme 序列化
 *     天然还原 `/`，矩阵 S-1 不钉，零特判）；
 *   - 剥跟踪参数（TRACKING_PARAM_RE，键大小写不敏感），其余参数按输入原序保留（不排序、幂等）；
 *     全剥后不留裸 `?`；干净 query 不重序列化（字节原样透传）；
 *   - fragment 原样保留（parsed.hash 全程不触碰，文档锚点有语义）。
 * @param {unknown} url 待归一 URL
 * @returns {string} canonical 串
 * @throws {TypeError} 非字符串，或 WHATWG URL 解析失败（不可解析）。
 */
export function canonicalizeUrl(url) {
  if (typeof url !== "string") {
    throw new TypeError(`canonicalizeUrl：URL 必须为字符串，实得 ${url === null ? "null" : typeof url}`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch (err) {
    throw new TypeError(`canonicalizeUrl：URL 不可解析：${JSON.stringify(url)}`, { cause: err });
  }
  parsed.protocol = "https:";
  // host 已被 WHATWG 解析小写；剥字面 `www.` 段（剥后须余非空，防「www.」裸前缀赋空 host 抛错）。
  if (parsed.hostname.startsWith("www.") && parsed.hostname.length > "www.".length) {
    parsed.hostname = parsed.hostname.slice("www.".length);
  }
  // path 去尾斜杠（root path → 空串 → WHATWG 序列化天然还原 `/`，S-1 不钉不特判）。
  const pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname !== parsed.pathname) parsed.pathname = pathname;
  // query 剥跟踪参数：仅发生剥除时才重序列化（URLSearchParams 迭代序=输入原序，不排序）；
  // 全剥置空串，不留裸 `?`。
  const entries = [...parsed.searchParams];
  const kept = entries.filter(([key]) => !TRACKING_PARAM_RE.test(key));
  if (kept.length !== entries.length) {
    parsed.search = kept.length > 0 ? new URLSearchParams(kept).toString() : "";
  }
  return parsed.toString();
}

/**
 * 合并渠道结果（PARA-004 全流水线）：
 *   ① 渠道内去重：同渠道内 canonical 相同的重复 URL 保首位；
 *   ② canonical 跨渠道去重：首次所见保留**原对象引用**（处理序=池内拖动序，确定性）；
 *   ③ RRF 排序：score = Σ weight/(k＋渠道内名次)，weight = n − r + 1（n=池渠道数、
 *      r=渠道池内拖动序，1 起；k 缺省 60=RRF 原论文值，Cormack/Clarke/Büttcher SIGIR'09）。
 *      对象被跨渠道去重让位后，各渠道仍恰贡献一次命中（得分跨渠道累加——多路共识压名次）；
 *   ④ 同分决胜：先比「最早命中该来源的渠道池内拖动序」（升序），再比该渠道内名次（升序）
 *      ——整体确定性，与渠道完成时序无关。
 * @param {{ entryId: string, rank: number, sources: object[] }[]} channels 渠道数组
 *   （rank=池内拖动序 1 起；sources=适配器原对象数组，数组序即渠道内名次）
 * @param {{ k?: number }} [opts] RRF 平滑常数（缺省 60）
 * @returns {{ sources: object[], backing: Map<string, { source: object, score: number, hits: { entryId: string, rank: number, inRank: number }[] }> }}
 *   sources=RRF 降序的合并来源（原对象引用）；backing=内部事实（canonical→背书来源与命中渠道
 *   集合，去重与排序的推导依据），形制属实现自由度，v1 不入留底与返回形断言。
 * @throws {TypeError} 任一 source.url 非字符串或不可解析（经 canonicalizeUrl 上抛）。
 */
export function mergeChannelResults(channels, { k = 60 } = {}) {
  const pool = Array.isArray(channels) ? channels : [];
  const n = pool.length;
  // 处理序=池内拖动序（rank 升序；稳定排序，同 rank 保持数组原序）——首次所见引用与
  // 决胜事实全部由该确定序导出，与输入数组序、完成时序无关。
  const ordered = pool
    .map((channel, index) => ({ channel, index }))
    .sort((a, b) => a.channel.rank - b.channel.rank || a.index - b.index);

  /** canonical → 合并事实（source=首次所见原对象引用；hits=命中渠道集合，背书事实内部承载）。 */
  const facts = new Map();

  for (const { channel } of ordered) {
    const weight = n - channel.rank + 1;
    const seenInChannel = new Set();
    let inRank = 0;
    for (const source of channel.sources) {
      inRank += 1;
      const canonical = canonicalizeUrl(source.url);
      if (seenInChannel.has(canonical)) continue; // ① 渠道内去重保首位
      seenInChannel.add(canonical);
      let fact = facts.get(canonical);
      if (!fact) {
        // ② 跨渠道去重：首次所见（处理序=拖动序）保留原对象引用，零拷贝零重建。
        // firstRank/firstInRank=最早命中渠道的拖动序与该渠道内名次（同分决胜第一/二层）。
        fact = { source, score: 0, hits: [], firstRank: channel.rank, firstInRank: inRank };
        facts.set(canonical, fact);
      }
      // ③ RRF：对象让位不抹命中事实——每渠道对每 canonical 恰贡献一次命中。
      fact.score += weight / (k + inRank);
      fact.hits.push({ entryId: channel.entryId, rank: channel.rank, inRank });
    }
  }

  // ④ 排序：得分降序 → 最早命中渠道拖动序升序 → 该渠道内名次升序（全等情形由稳定排序
  // 兜底保持 Map 插入序=拖动序，输出仍确定）。
  const merged = [...facts.values()].sort(
    (a, b) => b.score - a.score || a.firstRank - b.firstRank || a.firstInRank - b.firstInRank,
  );
  return {
    sources: merged.map((fact) => fact.source),
    backing: facts,
  };
}