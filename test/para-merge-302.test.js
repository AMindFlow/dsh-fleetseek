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
