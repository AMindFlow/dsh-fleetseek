// #302（Refs [#302](https://github.com/AMindFlow/dsh-fleetseek/issues/302)＋[#218](https://github.com/AMindFlow/dsh-fleetseek/issues/218)；
// #176 先红纪律：本文件负责写到红，实现转绿后与 searchlog-agg-218 十一桶→十二桶计数随动同批 commit）——
// 「已取消」桶徽标列列序落地与聚合面回归锁。
//
// 规格来源：docs/specs/draft/search-history.md SRH-004＋末尾「#302 修订注」——
//   `PARA_CANCELLED` → 展示桶「已取消」/ `Canceled`（与「跳过（无凭据/预算下限）」同为非失败桶；
//   `out` 仍入出站请求数估算）；「SRH-004 全码展示矩阵**新增行**」。
//   docs/specs/draft/parallel-search.md PARA-007——「失败分桶矩阵**新增一行**——`PARA_CANCELLED` →
//   展示桶「已取消」（与「跳过（无凭据/预算下限）」同为非失败桶；`out` 仍计入出站请求数（估算）口径）」。
//
// 列序裁决（本包落地面）：SRH-004 映射表行序＝SEARCH_LOG_BUCKET_ORDER 既有列序——十失败桶在前、
// 非失败桶「跳过（无凭据/预算下限）」压尾（#218 桶序语义）；#302 修订注为 SRH-004 表「新增行」（追加于
// 「跳过」行之后），同族非失败桶入尾部家族 →「已取消」追加于「跳过（无凭据/预算下限）」之后、徽标列末位。
// 既有 11 桶前缀零漂移（与 WP-C「既有 19 码零漂移」纪律同源）。
//
// 注：PARA_CANCELLED 常量本体在 src/constants.js（WP-B #320 已入 main）；本文件沿用字符串字面
// "PARA_CANCELLED"——与 src/client-entry.js SEARCH_LOG_BUCKET_MAP 键、para-panel-302.test.js ⑧a 及
// WP-B 测试族（para-record-302 等）同形，字面即冻结面。PARA_CANCELLED 跳的真实链产生面（快停/宿主取消）
// 由 para-record-302/para-terminal-302 测试族承载，本包以合成记录钉呈现面（见尾注 SKIP 格）。
// 红线：fake hook-React + withEnv 桩，零真实网络；测试值全合成。
import test from "node:test";
import assert from "node:assert/strict";
import {
  ENTRY_CODES,
  SKIPPED_NO_KEY,
  CHAIN_CODES,
  CONFIG_CODES,
} from "./helpers/contract.js";
import { SKIPPED_MIN_BUDGET } from "../src/constants.js";
import {
  ROLE,
  makeSettingsState,
  withEnv,
  loadSection,
  settle,
  one,
  byRole,
  allNodes,
  textOf,
  openSearchLogList,
} from "./helpers/settings-panel-v02.js";

const PARA_CANCELLED = "PARA_CANCELLED"; // 字符串字面＝冻结面（常量本体属 WP-B，见头注）

// 十二桶终列序面（SRH-004 表行序＋#302 新增行追加尾部）：十失败桶＋非失败家族 [跳过, 已取消]。
const FAILURE_BUCKETS = Object.freeze([
  "超时",
  "网络失败",
  "代理失败",
  "凭据或权限失败",
  "额度不足",
  "被限流",
  "通道限制",
  "响应异常",
  "内容策略拒绝",
  "配置异常",
]);
const SKIP_BUCKET = "跳过（无凭据/预算下限）";
const CANCELED_BUCKET = "已取消";
const ALL_BUCKETS_12 = Object.freeze([...FAILURE_BUCKETS, SKIP_BUCKET, CANCELED_BUCKET]);

// 契约首行装载（同 para-panel-302 手法：top-level await 必须位于任何 test() 注册之前）。
const { Component } = await loadSection("bucket-order-302-contract");
const { searchLogBucketOf, aggregateSearchLog } = Component.contract;

function zeroBuckets() {
  return Object.fromEntries(ALL_BUCKETS_12.map((b) => [b, 0]));
}

/** 徽标列桶名序列：聚合卡内 sc-type-badge span 按 DOM 序，文本形「<桶名> <计数>」者取桶名。 */
function bucketBadgeSeq(aggCard) {
  const seq = [];
  for (const n of allNodes(aggCard)) {
    if (n?.type !== "span" || n?.props?.className !== "sc-type-badge") continue;
    const text = textOf(n).trim();
    for (const name of ALL_BUCKETS_12) {
      if (!text.startsWith(`${name} `)) continue;
      const count = Number(text.slice(name.length + 1));
      if (Number.isInteger(count) && count > 0) seq.push(name);
    }
  }
  return seq;
}

/** 并行形三跳记录（SRH-001 并行 hops 纪律：按拖动顺序）：失败跳＋跳过跳＋取消跳同 entryId。 */
function makeParaThreeHopRecord() {
  return {
    ts: 1_700_000_000_000,
    q: "查询_已取消桶列序",
    end: CHAIN_CODES.UPSTREAM_FAILURES,
    ms: 30,
    hops: [
      { entryId: "para-e1", name: "并行条目", type: "tavily", code: ENTRY_CODES.TIMEOUT, reason: "合成原因_超时", out: 1, ms: 25, path: "直连" },
      { entryId: "para-e1", name: "并行条目", type: "bing", code: SKIPPED_NO_KEY, reason: "合成原因_跳过", out: 0, ms: 0, path: "直连" },
      { entryId: "para-e1", name: "并行条目", type: "openai", code: PARA_CANCELLED, reason: "合成原因_快停取消", out: 1, ms: 30, path: "直连" },
    ],
  };
}

function makeSingleHopRecord(code, out) {
  return {
    ts: 1_700_000_000_000,
    q: `查询_${code}`,
    end: code === "OK" ? "OK" : CHAIN_CODES.UPSTREAM_FAILURES,
    ms: 12,
    hops: [
      {
        entryId: "e-302",
        name: "测试条目",
        type: "tavily",
        code,
        ...(code === "OK" ? {} : { reason: `合成原因_${code}` }),
        out,
        ms: 12,
        path: "直连",
      },
    ],
  };
}

// ─── ① 徽标列「已取消」在场＋列序=非失败桶家族尾部（紧跟「跳过」、居末位）───────────────────

test("O-SRH-004-#302 ①：聚合卡徽标列「已取消」在场，列序=非失败桶家族尾部——紧跟「跳过」之后居末位（先红 #302）", async () => {
  await withEnv(
    makeSettingsState({
      user: {
        entries: [], // 聚合不与现行配置 join（SRH-004），entries 空不影响
        useOfficialDeepSeekSearch: true,
        timeoutMs: 25000,
        searchLog: [makeParaThreeHopRecord()],
      },
    }),
    async () => {
      const view = await loadSection("bucket-order-302-dom");
      const tree0 = await settle(view);
      const tree = await openSearchLogList(view, tree0); // ⑧b：先开搜索记录视图（Refs #231）
      const cards = byRole(tree, ROLE.searchLogAggregate);
      assert.equal(cards.length, 1, "单条目历史应渲染 1 张聚合卡");
      const seq = bucketBadgeSeq(cards[0]);

      // ①a 在场：徽标列必须含「已取消」（今日未扩列=预期红）
      assert.ok(
        seq.includes(CANCELED_BUCKET),
        `徽标列必须含「已取消」桶徽标（实得列序 ${JSON.stringify(seq)}）`,
      );

      // ①b 失败桶锚点在场（超时跳），作为「失败桶在前」的序锚
      assert.ok(seq.includes("超时"), `失败桶「超时」徽标须在场作序锚（实得 ${JSON.stringify(seq)}）`);

      // ①c 列序：非失败家族＝[跳过, 已取消] 相邻同族，且「已取消」居徽标列末位
      //（#302 修订注「新增行」追加于 SRH-004 表尾「跳过」行之后；既有 11 桶前缀零漂移）
      const nonFailSeq = seq.filter((b) => b === SKIP_BUCKET || b === CANCELED_BUCKET);
      assert.deepEqual(nonFailSeq, [SKIP_BUCKET, CANCELED_BUCKET],
        `非失败桶家族须为 [跳过, 已取消] 相邻序（实得 ${JSON.stringify(nonFailSeq)}）`);
      assert.equal(seq[seq.length - 1], CANCELED_BUCKET,
        `「已取消」须为徽标列末位（#302 新增行追加表尾；实得 ${JSON.stringify(seq)}）`);

      // ①d 失败桶全数先于非失败家族（SRH-004 桶序语义：十失败桶在前、非失败家族压尾）
      const lastFailIdx = seq.reduce((acc, b, i) => (FAILURE_BUCKETS.includes(b) ? i : acc), -1);
      const firstNonFailIdx = seq.findIndex((b) => b === SKIP_BUCKET || b === CANCELED_BUCKET);
      assert.ok(lastFailIdx >= 0 && lastFailIdx < firstNonFailIdx,
        `非失败桶家族须位于全部失败桶之后（实得 ${JSON.stringify(seq)}）`);

      // ①e 徽标字面＋计数：「已取消 1」（计数=PARA_CANCELLED 跳数）
      const cardText = textOf(cards[0]);
      assert.ok(cardText.includes(`${CANCELED_BUCKET} 1`),
        `聚合卡须展示「已取消 1」桶徽标字面（实得: ${cardText}）`);
    },
  );
});

// ─── ② 聚合计数：PARA_CANCELLED 跳入「已取消」桶、不入任何失败桶；out 仍入出站估算 ───────────

test("O-SRH-004-#302 ②：含 PARA_CANCELLED 跳的链记录聚合——计数入「已取消」不入失败桶，out 仍入出站估算，非取消记录「已取消」列在场为 0（先红 #302）", () => {
  assert.equal(typeof searchLogBucketOf, "function", "contract.searchLogBucketOf 必须导出");
  assert.equal(typeof aggregateSearchLog, "function", "contract.aggregateSearchLog 必须导出");

  // ②a 仅取消跳记录：已取消=1，失败桶与跳过全 0；attempts=1、outbound=1（out 仍入出站估算）
  const cancelledOnly = {
    ts: 1_700_000_000_100,
    q: "查询_仅取消跳",
    end: "OK", // 终态不入桶（O-SRH-004-12 既有面）；取消跳经 out 如实入出站
    ms: 8,
    hops: [
      { entryId: "para-e2", name: "并行条目二", type: "tavily", code: PARA_CANCELLED, reason: "合成原因_宿主取消", out: 1, ms: 8, path: "直连" },
    ],
  };
  const aggA = aggregateSearchLog([cancelledOnly]);
  assert.equal(aggA.length, 1);
  assert.deepEqual(aggA[0].buckets, { ...zeroBuckets(), [CANCELED_BUCKET]: 1 },
    "仅取消跳记录：「已取消」=1，其余 11 桶（含失败桶与跳过）全 0——取消≠失败（PARA-005/007）");
  assert.equal(aggA[0].attempts, 1, "取消跳计入尝试次数");
  assert.equal(aggA[0].outbound, 1, "out 仍入出站请求数（估算）口径（#302 修订注）");

  // ②b 混合记录（失败＋跳过＋取消）：三桶各 1，其余 9 桶 0；attempts=3、outbound=1+0+1=2
  const aggB = aggregateSearchLog([makeParaThreeHopRecord()]);
  assert.equal(aggB.length, 1);
  assert.deepEqual(aggB[0].buckets, {
    ...zeroBuckets(),
    "超时": 1,
    [SKIP_BUCKET]: 1,
    [CANCELED_BUCKET]: 1,
  }, "混合记录：超时/跳过/已取消各 1，其余 9 桶全 0");
  assert.equal(aggB[0].attempts, 3);
  assert.equal(aggB[0].outbound, 2, "出站估算=Σout=1+0+1=2（跳过跳 out=0、取消跳出站事实如实）");

  // ②c 非取消记录（SKIPPED_NO_KEY 单跳）：「已取消」列在场且为 0——跳过计数不泄漏进取消桶
  //（扩列后聚合形恒 12 键；今日 11 键缺位=预期红）
  const aggC = aggregateSearchLog([makeSingleHopRecord(SKIPPED_NO_KEY, 0)]);
  assert.deepEqual(aggC[0].buckets, { ...zeroBuckets(), [SKIP_BUCKET]: 1 },
    "非取消记录：「跳过」=1、「已取消」=0 且列在场——取消桶不得吸收跳过计数（今日 11 键缺位=预期红）");
});

// ─── ③ 既有 19 码桶映射全量回归格（#218 账不受 #302 影响）──────────────────────────────────

const CODE_TO_BUCKET_19 = Object.freeze([
  { code: ENTRY_CODES.TIMEOUT, bucket: "超时" },
  { code: ENTRY_CODES.NETWORK, bucket: "网络失败" },
  { code: ENTRY_CODES.CREDENTIALS, bucket: "凭据或权限失败" },
  { code: ENTRY_CODES.QUOTA, bucket: "额度不足" },
  { code: ENTRY_CODES.RATE_LIMITED, bucket: "被限流" },
  { code: ENTRY_CODES.CHANNEL_LIMIT, bucket: "通道限制" },
  { code: ENTRY_CODES.BAD_RESPONSE, bucket: "响应异常" },
  { code: ENTRY_CODES.PROXY, bucket: "代理失败" },
  { code: ENTRY_CODES.CONTENT_POLICY, bucket: "内容策略拒绝" },
  { code: SKIPPED_NO_KEY, bucket: SKIP_BUCKET },
  { code: SKIPPED_MIN_BUDGET, bucket: SKIP_BUCKET },
  { code: CONFIG_CODES.INVALID, bucket: "配置异常" },
  { code: CONFIG_CODES.CREDENTIALS_UNREADABLE, bucket: "配置异常" },
  { code: CONFIG_CODES.SAVE_FAILED, bucket: "配置异常" },
  { code: CONFIG_CODES.PAC_FETCH_FAILED, bucket: "配置异常" },
  { code: CONFIG_CODES.PAC_EVAL_FAILED, bucket: "配置异常" },
  { code: CONFIG_CODES.PAC_ROUTE_FAILED, bucket: "配置异常" },
  { code: CONFIG_CODES.PAC_ISOLATION_REQUIRED, bucket: "配置异常" },
  { code: CONFIG_CODES.ROW_UNAVAILABLE, bucket: "配置异常" },
]);

test("O-SRH-004-#302 ③：既有 19 码桶映射全量回归——映射逐字不变＋单跳聚合恰一桶且「已取消」列在场为 0（先红 #302）", () => {
  const universe = [
    ...Object.values(ENTRY_CODES),
    SKIPPED_NO_KEY,
    SKIPPED_MIN_BUDGET,
    ...Object.values(CONFIG_CODES),
  ];
  assert.equal(universe.length, 19, "ENTRY_CODES(9) + SKIPPED(2) + CONFIG_CODES(8) 必须恰为 19 码");
  assert.equal(CODE_TO_BUCKET_19.length, 19, "回归格须覆盖 19 码");

  for (const { code, bucket } of CODE_TO_BUCKET_19) {
    // ③a 映射面：searchLogBucketOf 逐字不变（#218 账不受 #302 影响）
    assert.equal(searchLogBucketOf(code), bucket, `既有码「${code}」桶映射逐字不变`);

    // ③b 聚合形面：单跳记录恰命中一桶，其余 11 桶（含「已取消」）全 0——12 键形在场
    const agg = aggregateSearchLog([makeSingleHopRecord(code, code === SKIPPED_NO_KEY || code === SKIPPED_MIN_BUDGET ? 0 : 1)]);
    assert.equal(agg.length, 1);
    assert.deepEqual(agg[0].buckets, { ...zeroBuckets(), [bucket]: 1 },
      `「${code}」单跳聚合：恰「${bucket}」=1，其余 11 桶（含「已取消」）全 0`);
  }
});

// ─── SKIP 格（呈现面之外的真实链产生面属并行 WP 包——#176 显式记账）────────────────────────

test("O-SRH-004-#302 [SKIP]：PARA_CANCELLED 跳真实链产生面（快停/宿主取消）——属 para-record-302/para-terminal-302 测试族，本包钉呈现面", (t) => {
  t.skip("PARA_CANCELLED 由并行调度器产生（WP-B #320 已入 main）；本包锁 SRH-004 呈现面（桶映射/聚合计数/徽标列序），真实链格随 para-record-302/para-terminal-302 测试族验收");
});