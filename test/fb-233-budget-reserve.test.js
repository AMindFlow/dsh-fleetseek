// FB-003 #233 Oracle 装架——minBudgetMs 重定义为「保底等待窗口」矩阵（先红后绿，#176 钉固测试纪律；Refs #233）。
//
// 契约来源（单一事实源 = docs/specs/draft/fallback.md「FB-003 预算与取消」改写后「要求」段
// ＋ #233 修订注①–⑧；呈现面 = docs/specs/draft/settings-ui.md #233 修订注）：
//   · 链起点：S = Σ 启用条目 minBudgetMs（缺省/脏值=0，判据沿 #197 消费侧口径）；
//     有效总预算 = max(timeoutMs, S)；仅当 S > timeoutMs 时抬升，链起点恰一条 info 日志事件
//     （要素：timeoutMs 值、Σ 保底值、本轮有效值；无查询词、无凭据）。不抬升不发此事件。
//   · 条目 i（含自身剩余 r 个启用条目、其保底之和 R、当前剩余 remaining）：
//     budgetMs_i = minBudgetMs_i + floor(max(0, remaining − R) / r)——预留优先、余额均分。
//     不变式：实得 ≥ 自身 minBudgetMs；实得 ≤ remaining（条目实耗不超分得预算时）。
//   · 全缺省逐字兼容（反钉，修订注④）：R=0 时公式退化为 floor(remaining/r)——v0.3.7 前公式逐字
//     等值；remaining ≤ 0 停发、budgetMs <= 0 静默 continue 先判面逐字不变（静默=无 attempts 行）。
//   · 跳过面收缩（修订注⑤）：SKIPPED_MIN_BUDGET 新链零生成——门槛跳过 attempts 行、reason
//     「分配预算 Xms < 条目下限 Yms」、warn「search-chain 条目零出站跳过」、CHAIN_BUDGET_EXHAUSTED
//     汇总注「另有 N 条目因条目预算下限零出站跳过」、全下限跳过空成功终态全部不再出现。
//     SKIPPED_NO_KEY 全形态零改动。
//   · 呈现面零改动（修订注⑥，反钉 B3）：SKIPPED_MIN_BUDGET 常量与搜索记录徽标映射
//     「跳过（无凭据/预算下限）」保持——历史流水只生成面清零、呈现不回改。
//   · 零改动清单（修订注⑦，A9 反钉）：条目到期可继续/宿主取消终止形状、ctx.budgetMs 接线、
//     池共享名义值（POOL-004 全缺省公式等值 ⇒ 名义值不变，由 pool 家族既有绿面承担）、
//     在途超时计费注记（ft-197 M4 族零改动保留）、官方分支整体预算。
//   · 面板（settings-ui.md #233 修订注）：「最小预算（毫秒）」标签右侧「?」披露（helpTip 家族
//     单一来源复用），文案逐字（B1）；placeholder「留空 = 禁用」零动（B2）。
//
// ─── Oracle 命名假设（契约未给字面名的面，按 #209/#185 家族惯例钉，歧义提请 lead 裁决）────
//   N-1 新披露位点 data-role：触发器 "minbudget-help"、气泡 "minbudget-help-disclosure"、
//       气泡 id "sc-minbudget-help-disclosure"（retry-help/timeout-help 同族构词）。
//   N-2 抬升 info 事件判据：level==="info" 且为本次搜索日志首事件（「链起点」）；本文件以
//       层级＋三数值包含＋无查询词＋恰一条为判据，不钉消息措辞（规格未给文案）。
//   N-3 有效总预算进 CHAIN_BUDGET_EXHAUSTED 汇总句＝抬升后有效值（「总预算 Xms 已耗尽」既有
//       模板的 X 位取有效值；规格「有效总预算」语义最自然读法，A8-c/M6-a 翻正格按此钉）。
//
// ─── 矩阵格清单与红/绿状态（装架基线 main 2870def，实现仍为 #197 门槛门旧链）──────────────
//  A 族（链消费面，受控时钟＋脚本假后端，仿 ft-197 模式）：
//   A1  全缺省等值族（兼容反钉，当前应绿——如实标注非先红）：
//       A1-a N=1；A1-b N=2 含耗时；A1-c N=3 混合耗时；A1-d N=3 含停用条目；
//       A1-e budgetMs=0 静默跳过形（t=1）；A1-f 总预算耗尽终态＋双静默（t=3, N=5）。
//   A2  保底预留：t=10000, min=[–,8000]，e1 满耗失败 → e1 实得 1000（旧 5000，红）、e2 实得 9000。【红】
//   A3  总预算抬升：t=5000, min=[6000] 单条目 → 实得 6000＋链起点恰一 info 事件（5000/6000/6000）。【红】
//       （旧链在此形：门槛门 5000<6000 跳过 e1 → 空成功终态，零 info）
//   A4  不抬升：t=10000, min=[3000,2000] → 零 info 事件（绿面）＋e1 实得 5500=3000+floor(5000/2)
//       （旧 5000）。【红】
//   A5  预留挤占 0：t=10000, min=[–,10000] → e1 分得 0 静默跳过（零出站、无 attempts 行、
//       不读凭据）、e2 实得 10000；全链 attempts 仅 e2 一行。【红】
//   A6  边界 share=0（remaining==R）：t=10000, min=[5000,5000]，e1 满耗 → e2 实得恰 5000 发出
//       （新旧公式同值⇒兼容边界格，当前应绿——反钉 share=0 仍发出的「≪」误门）。【绿】
//   A7  脏值：A7-a 单条目脏值族 ×5（0/"13000"/-5/true/1.5）按缺省=0、不断链、不发抬升事件
//       （字段面判据沿 #197，旧链同值⇒绿）；A7-b 脏值+有效混合（t=10000, min=["13000"(脏),8000]）
//       → 脏值按 0 参与 Σ 与 R：e1 实得 1000（旧 5000）、无抬升事件（脏值入 Σ 则伪抬升）。【a 绿 / b 红】
//   A8  反向钉（旧门槛门触发组合下新契约零 SKIPPED_MIN_BUDGET 生成面）：
//       A8-a t=10000, min=[–,9000] 快失败链 → e1 实得 500（旧 5000）、e2 实得 9500 发出；
//       A8-b t=10000 三条目 min=[–,9000,–]（旧门必跳过 e2）→ e2 实得 9333 发出、内容首行无
//            「预算下限跳过」要素、无 warn「search-chain 条目零出站跳过」；
//       A8-c 全下限形（t=30000, 双条目 min=100000，旧=全跳过空成功终态）→ 新契约：抬升至
//            200000＋info 事件＋两条目顺发各 100000 均 TIMEOUT→CHAIN_BUDGET_EXHAUSTED，
//            汇总句无「另有 N 条目因条目预算下限零出站跳过」注。【全红】
//   A9  兼容零改动面（修订注⑦反钉）：A9-a 条目到期可继续（含保底参与分配的推导值 6000/4000，
//       旧 5000/5000 ⇒ 红）；A9-b 宿主取消在抬升链上终止形状不变（AbortError 无码＋info 在场）
//       【红】；A9-c 全缺省宿主取消（既有形状复刻，兼容绿钉）。【a/b 红 / c 绿】
//  B 族（呈现面，假树面板，仿 panel-disclosure-copy-175 / ft-209 / settings-panel-v02 模式）：
//   B1  「最小预算（毫秒）」行「?」披露在场＋hover 文案逐字钉＋aria-label 同串＋leave 收起。【红：位点缺席】
//   B2  placeholder「留空 = 禁用」＋标签＋回显零动反钉（M5 族的呈现面补钉）。【绿】
//   B3  searchlog 徽标映射零改动反钉：SKIPPED_MIN_BUDGET 常量在场且映射「跳过（无凭据/预算下限）」
//       逐字仍在（与 SKIPPED_NO_KEY 同桶），呈现面不回改。【绿】
//  显式 SKIP：B-geom 真浏览器 hover 几何/焦点环/读屏面——假树无 DOM/样式面，承 #209 未覆盖格
//   ①②同口径（焦点开泡行为由家族单一来源 helpTip 承担，实施经 L4 静钉即全家族随迁）。
//
// 红态记录（每格一句，装架基线 main 2870def 实测）：
//   A2  旧链 e1 分得 floor(10000/2)=5000，非保底式 1000。
//   A3  旧链门槛门跳过唯一条目（floor(5000/1)=5000 < 6000）→ 空成功终态 resolve，零 info 事件。
//   A4  旧链 e1 分得 5000（floor 均分），非预留式 5500。
//   A5  旧链 e1 以 5000 出站且 e2 被门槛门跳过（floor(9500/1)=9500 < 10000）生成 SKIPPED_MIN_BUDGET。
//   A7-b 旧链无 Σ/R 概念，e1 分得 5000；脏值口径虽同为 0，预留份额缺失。
//   A8-a 旧链 e1 分得 5000，非 floor((10000−9000)/2)=500。
//   A8-b 旧链 e2 分得 floor(9667/2)=4833 < 9000 → 门槛跳过（warn＋attempts 行＋首行要素），零出站。
//   A8-c 旧链全下限跳过 → 空成功终态（本格期望拒绝终态），无抬升、无 info、汇总面旧注在场。
//   A9-a 旧链 e-a 实得 5000/末条 5000，非保底推导 6000/4000。
//   A9-b 旧链门槛门跳过唯一条目（6000 > 5000）→ 立即空成功 resolve，取消路径根本未达（本格红证）。
//   B1  「最小预算（毫秒）」行无「?」触发器（data-role=minbudget-help 缺席）。
// 绿态兼容格（如实标注非先红——兼容反钉，#233 后必须保持绿）：
//   A1-a/A1-b/A1-c/A1-d/A1-e/A1-f、A6、A7-a、A9-c、B2、B3。
//
// 变异自证建议（实施期执行，不入常驻断言，#176）：
//   MUT-1 分配式漏 max(0,·) 钳 → A8-c/A5 剩余<r 时出现负份额红。
//   MUT-2 门槛门残留（budget < min 跳过）→ A6/A8-b 红（边界/挤占形被吞）。
//   MUT-3 Σ 计脏值 → A7-b/A7-a 红（伪抬升 info 出现）。
//   MUT-4 抬升条件写 ≥ → A4/A6/A7-b 红（S==timeoutMs 也发 info）。
import test from "node:test";
import assert from "node:assert/strict";
import { SKIPPED_MIN_BUDGET } from "../src/constants.js";
import {
  ENTRY_CODES,
  CHAIN_CODES,
  makeEntry,
  makeSources,
  assertWebError,
} from "./helpers/contract.js";
import { chainHarness, keyedEntry, refsFor, refOf } from "./helpers/search-oracle.js";
import { DEFAULT_QUERY } from "./helpers/chain-harness.js";
import { stepSuccess, stepFail, stepHang } from "./helpers/fake-backend.js";
import { flush } from "./helpers/clock.js";
import {
  ROLE,
  one,
  byRole,
  allNodes,
  fire,
  act,
  settle,
  loadSection,
  makeSettingsState,
  withEnv,
  hoverHelpTip,
} from "./helpers/settings-panel-v02.js";
import { entrySource, domText } from "./helpers/tooltip-copy-185.js";

const CLAUSES = "FB-003#233";

// settings-ui.md #233 修订注逐字文案（剥 ** 标记后的渲染面——规格给的就是剥标记正字）。
const MINBUDGET_HELP_COPY =
  "至少保证这段等待时间：轮到该条目时先预留此窗口，余额再均分；总预算自动抬升到不低于各启用条目最小预算之和。留空 = 禁用。";
const TRIGGER_ROLE = "minbudget-help"; // 命名假设 N-1
const BUBBLE_ROLE = "minbudget-help-disclosure"; // 命名假设 N-1
const BUBBLE_ID = "sc-minbudget-help-disclosure"; // 命名假设 N-1

// ─── 日志面判据（命名假设 N-2）─────────────────────────────────────────────────────────
const infoEvents = (h) => h.logCapture.entries.filter((e) => e.level === "info");
const eventText = (e) =>
  `${String(e.message)} ${e.rest.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join(" ")}`;

/** 恰一条链起点抬升 info 事件：三数值要素在场、无查询词、无凭据、为本次日志首事件。 */
function expectRaiseInfo(h, { timeoutMs, sum, effective, label }) {
  const infos = infoEvents(h);
  assert.equal(infos.length, 1, `${label}：抬升时链起点恰一条 info 事件（实得 ${infos.length} 条）`);
  const text = eventText(infos[0]);
  assert.ok(
    text.includes(String(timeoutMs)) && text.includes(String(sum)) && text.includes(String(effective)),
    `${label}：事件要素须含 timeoutMs=${timeoutMs}、Σ 保底=${sum}、有效值=${effective}：${text}`,
  );
  assert.ok(!text.includes("合成查询") && !text.includes(DEFAULT_QUERY), `${label}：事件不得含查询词：${text}`);
  assert.ok(!text.includes("sk-synthetic"), `${label}：事件不得含凭据：${text}`);
  assert.equal(h.logCapture.entries[0].level, "info", `${label}：抬升事件为链起点（本次搜索日志首事件）`);
}

function expectNoInfo(h, label) {
  assert.deepEqual(
    infoEvents(h).map((e) => eventText(e)),
    [],
    `${label}：不抬升（含脏值按 0 计入 Σ）不得发抬升 info 事件`,
  );
}

/** SKIPPED_MIN_BUDGET 新链零生成反向钉（修订注⑤全形态）：日志码表面＋attempts＋汇总注。 */
function assertNoMinBudgetGeneration(h, err = null, value = null) {
  const log = h.logCapture.text();
  assert.ok(!log.includes(SKIPPED_MIN_BUDGET), `日志码表面零 SKIPPED_MIN_BUDGET（新链零生成）：${log}`);
  assert.ok(!log.includes("search-chain 条目零出站跳过"), `warn「search-chain 条目零出站跳过」不得出现：${log}`);
  assert.ok(!log.includes("条目下限"), `归因文案「条目下限」家族不得出现：${log}`);
  if (err) {
    const attempts = JSON.stringify(err.details?.attempts ?? []);
    assert.ok(!attempts.includes(SKIPPED_MIN_BUDGET), `attempts 零 SKIPPED_MIN_BUDGET 行：${attempts}`);
    assert.ok(!String(err.message).includes("零出站跳过"), `终态消息零汇总注「零出站跳过」：${err.message}`);
  }
  if (value) {
    assert.ok(!String(value.content ?? "").includes("预算下限"), `成功首行零「预算下限跳过」要素：${value.content}`);
    assert.ok(!String(value.content ?? "").includes("零出站"), `成功首行零「零出站」要素：${value.content}`);
  }
}

// ═══ A1 全缺省等值族（兼容反钉——全体无 minBudgetMs 时公式逐字等值 floor(remaining/r)；当前应绿）═
test("FB-233-A1a 全缺省等值（绿·兼容反钉）：N=1 实得 = floor(timeoutMs/1)＝timeoutMs", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10001,
    entries: [keyedEntry("e1", "openai", "条目一")],
    credentialRefs: refsFor("e1"),
    steps: { e1: [stepSuccess({ sources: makeSources(1) })] },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 10001, "旧公式 floor(10001/1)=10001");
  expectNoInfo(h, "A1a");
});

test("FB-233-A1b 全缺省等值（绿·兼容反钉）：N=2 含耗时，实得 = floor(remaining/r) 旧公式值", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10001,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二")],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 3000 })],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, Math.floor(10001 / 2), "e1 = floor(10001/2)=5000");
  assert.equal(h.ctxFor("e2").budgetMs, 10001 - 3000, "e2 = floor(剩余 7001/1)=7001");
  expectNoInfo(h, "A1b");
});

test("FB-233-A1c 全缺省等值（绿·兼容反钉）：N=3 混合耗时，逐毫秒命中旧均衡公式链", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 30000,
    entries: [
      keyedEntry("e1", "openai", "条目一"),
      keyedEntry("e2", "tavily", "条目二"),
      keyedEntry("e3", "exa", "条目三"),
    ],
    credentialRefs: refsFor("e1", "e2", "e3"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 4000 })],
      e2: [stepFail({ code: ENTRY_CODES.NETWORK })],
      e3: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 10000, "e1 = floor(30000/3)");
  assert.equal(h.ctxFor("e2").budgetMs, Math.floor((30000 - 4000) / 2), "e2 = floor(26000/2)=13000");
  assert.equal(h.ctxFor("e3").budgetMs, 26000, "e3 = floor(26000/1)");
  expectNoInfo(h, "A1c");
});

test("FB-233-A1d 全缺省等值（绿·兼容反钉）：停用条目不进分母 r，其余等值", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [
      keyedEntry("e1", "openai", "条目一"),
      makeEntry({ id: "e2", type: "tavily", name: "停用二", enabled: false, credentialRef: refOf("e2") }),
      keyedEntry("e3", "exa", "条目三"),
    ],
    credentialRefs: refsFor("e1", "e3"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1000 })],
      e3: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 5000, "r 只数启用条目（e2 停用）：floor(10000/2)");
  assert.equal(h.ctxFor("e3").budgetMs, 9000, "e3 = floor(剩余 9000/1)");
  assert.equal(h.executionCount("e2"), 0, "停用条目零出站（FB-001 零改动）");
  expectNoInfo(h, "A1d");
});

test("FB-233-A1e 全缺省等值（绿·兼容反钉）：budgetMs<=0 静默 continue 先判面逐字不变（无 attempts 行）", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 1,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二")],
    credentialRefs: refsFor("e1", "e2"),
    steps: { e2: [stepSuccess({ sources: makeSources(1) })] },
  });
  await h.runToValue(h.search());
  assert.equal(h.executionCount("e1"), 0, "floor(1/2)=0 → 静默 continue 不发请求（修订注④先判面）");
  assert.equal(h.ctxFor("e2").budgetMs, 1, "e2 = floor(剩余 1/1)");
  assertNoMinBudgetGeneration(h, null, null);
  assert.equal(infoEvents(h).length, 0, "全缺省 Σ=0 不抬升");
});

test("FB-233-A1f 全缺省等值（绿·兼容反钉）：小预算耗尽链——双静默＋耗尽终态逐字不变", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 3,
    entries: [
      keyedEntry("e1", "openai", "条目一"),
      keyedEntry("e2", "tavily", "条目二"),
      keyedEntry("e3", "exa", "条目三"),
      keyedEntry("e4", "brave", "条目四"),
      keyedEntry("e5", "gemini", "条目五"),
    ],
    credentialRefs: refsFor("e1", "e2", "e3", "e4", "e5"),
    steps: {
      e3: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1 })],
      e4: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1 })],
      e5: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1 })],
    },
  });
  const err = await h.runToError(h.search());
  // 旧公式：e1 floor(3/5)=0 静默、e2 floor(3/4)=0 静默、e3=1、e4=1、e5=1 → 时钟推满 3 → 耗尽终态。
  // 满耗等值点（实耗=分得 1ms）到期与失败同刻，由预算计时器先落表 → 两侧同记 ENTRY_TIMEOUT——
  // 兼容面钉的是「新旧同码同终态」，归因本身不在此格语义内。
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [
      { entryId: "e3", code: ENTRY_CODES.TIMEOUT },
      { entryId: "e4", code: ENTRY_CODES.TIMEOUT },
      { entryId: "e5", code: ENTRY_CODES.TIMEOUT },
    ],
  });
  assert.equal(h.executionCount("e1"), 0, "分得 0 静默（无 attempts 行——修订注④）");
  assert.equal(h.executionCount("e2"), 0, "分得 0 静默（无 attempts 行——修订注④）");
  assert.ok(String(err.message).includes("总预算 3ms"), `全缺省无抬升：汇总句总预算仍 timeoutMs=3ms：${err.message}`);
  assertNoMinBudgetGeneration(h, err, null);
  expectNoInfo(h, "A1f");
});

// ═══ A2 保底预留 ═══════════════════════════════════════════════════════════════════════
test("FB-233-A2 保底预留（红）：t=10000 min=[–,8000] → e1=1000（保底预留后余额均分）、e2=9000", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 8000 })],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1000 })], // e1 满耗其 1000ms 分得
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  // e1：r=2, R=8000 → 0 + floor((10000−8000)/2) = 1000（旧均衡公式 5000）
  assert.equal(h.ctxFor("e1").budgetMs, 1000, "e1 实得 = 0 + floor(max(0,10000−8000)/2) = 1000");
  // e2：remaining=9000, r=1, R=8000 → 8000 + floor((9000−8000)/1) = 9000（保底全额＋份额）
  assert.equal(h.ctxFor("e2").budgetMs, 9000, "e2 实得 = 8000 + floor(1000/1) = 9000（≥ 自身保底）");
  expectNoInfo(h, "A2"); // Σ=8000 ≤ 10000 不抬升
  assertNoMinBudgetGeneration(h, null, null);
});

// ═══ A3 总预算抬升 ═════════════════════════════════════════════════════════════════════
test("FB-233-A3 总预算抬升（红）：t=5000 min=[6000] → 有效 6000＋链起点恰一 info 事件（5000/6000/6000）", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 5000,
    entries: [keyedEntry("e1", "openai", "条目一", { minBudgetMs: 6000 })],
    credentialRefs: refsFor("e1"),
    steps: { e1: [stepSuccess({ sources: makeSources(1) })] },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 6000, "有效总预算 max(5000,6000)=6000；r=1,R=6000 → 6000+floor(0/1)=6000");
  expectRaiseInfo(h, { timeoutMs: 5000, sum: 6000, effective: 6000, label: "A3" });
  assertNoMinBudgetGeneration(h, null, null);
});

// ═══ A4 不抬升（＋预留式分配值钉）═════════════════════════════════════════════════════
test("FB-233-A4 不抬升（红）：t=10000 min=[3000,2000] → 零 info 事件；e1=3000+floor(5000/2)=5500", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [
      keyedEntry("e1", "openai", "条目一", { minBudgetMs: 3000 }),
      keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 2000 }),
    ],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK })],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 5500, "e1 = 3000 + floor((10000−5000)/2) = 5500（旧 5000）");
  assert.equal(h.ctxFor("e2").budgetMs, 10000, "e2 = 2000 + floor((10000−2000)/1) = 10000");
  expectNoInfo(h, "A4"); // Σ=5000 < 10000：不抬升不发事件
  assertNoMinBudgetGeneration(h, null, null);
});

// ═══ A5 预留挤占 0（静默跳过形——修订注④「如实入账」形）═════════════════════════════════
test("FB-233-A5 预留挤占 0（红）：t=10000 min=[–,10000] → e1 分得 0 静默跳过、e2 实得 10000", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 10000 })],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 500 })], // 新契约下不执行；旧链执行（红证）
      e2: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 500 })],
    },
  });
  const err = await h.runToError(h.search());
  // e1：r=2, R=10000 → 0 + floor(max(0,10000−10000)/2) = 0 → budgetMs<=0 静默 continue（无 attempts 行）。
  assert.equal(h.executionCount("e1"), 0, "e1 分得 0 → 零出站");
  assert.ok(
    !h.credentials.resolveCalls.includes(refOf("e1")),
    "e1 静默跳过在凭据解析前——不读凭据",
  );
  // e2：remaining=10000, r=1, R=10000 → 10000 + floor(0/1) = 10000，全部预算兑现给保底条目。
  assert.equal(h.ctxFor("e2").budgetMs, 10000, "e2 实得 10000");
  assertWebError(err, {
    code: CHAIN_CODES.UPSTREAM_FAILURES,
    attempts: [{ entryId: "e2", code: ENTRY_CODES.NETWORK }], // e1 无任何 attempts 行（静默）
  });
  const log = h.logCapture.text();
  assert.ok(!log.includes('"entryId":"e1"'), `e1 静默=零日志事件（warn 也无）：${log}`);
  expectNoInfo(h, "A5"); // Σ=10000 == timeoutMs 不抬升（> 才抬）
  assertNoMinBudgetGeneration(h, err, null);
});

// ═══ A6 边界 share=0（remaining==R，兼容等值形——当前应绿，反钉「≪」误门）═══════════════
test("FB-233-A6 边界 share=0（绿·兼容反钉）：t=10000 min=[5000,5000]，e1 满耗后 e2 实得恰 5000 发出", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [
      keyedEntry("e1", "openai", "条目一", { minBudgetMs: 5000 }),
      keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 5000 }),
    ],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 5000 })], // e1 满耗其分得
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 5000, "e1 = 5000 + floor((10000−10000)/2) = 5000");
  assert.equal(h.ctxFor("e2").budgetMs, 5000, "remaining==R：e2 = 5000 + floor(0/1) = 5000，share=0 仍发出");
  assert.equal(h.executionCount("e2"), 1, "share=0 不构成任何跳过（门槛门已退役）");
  expectNoInfo(h, "A6"); // Σ=10000 == timeoutMs 不抬升
  assertNoMinBudgetGeneration(h, null, null);
});

// ═══ A7 脏值（按 0 参与 Σ 与 R，绝不断链——字段面判据沿 #197）══════════════════════════
test("FB-233-A7a 脏值=缺省（绿·兼容反钉）：非正整数形态视同 0——按旧均衡发出、不断链、不抬升", async (t) => {
  for (const dirty of [0, "13000", -5, true, 1.5]) {
    const h = await chainHarness(t, CLAUSES, {
      timeoutMs: 10000,
      entries: [keyedEntry("e1", "openai", "条目一", { minBudgetMs: dirty })],
      credentialRefs: refsFor("e1"),
      steps: { e1: [stepSuccess({ sources: makeSources(1) })] },
    });
    await h.runToValue(h.search());
    assert.equal(h.executionCount("e1"), 1, `脏值 ${JSON.stringify(dirty)}：消费侧=禁用、照常发出不断链`);
    assert.equal(h.ctxFor("e1").budgetMs, 10000, `脏值 ${JSON.stringify(dirty)}：按 0 参与 → floor(10000/1)`);
    expectNoInfo(h, `A7a(${JSON.stringify(dirty)})`); // 脏值入 Σ=0 → 不抬升（计脏值则伪抬升红）
    assertNoMinBudgetGeneration(h, null, null);
  }
});

test("FB-233-A7b 脏值混合（红）：t=10000 min=[\"13000\"(脏),8000] → 脏值按 0 入 Σ/R：e1=1000、无抬升", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [
      keyedEntry("e1", "openai", "条目一", { minBudgetMs: "13000" }), // 脏：非正整数 → 视同缺省
      keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 8000 }),
    ],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 1000 })],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  await h.runToValue(h.search());
  // Σ=8000（脏值计 0）≤ 10000 → 不抬升；e1：R=8000, r=2 → 0+floor(2000/2)=1000（脏值入 Σ 则伪抬升红）。
  assert.equal(h.ctxFor("e1").budgetMs, 1000, "脏值按 0 参与 Σ 与 R：e1 = floor((10000−8000)/2) = 1000");
  assert.equal(h.ctxFor("e2").budgetMs, 9000, "e2 = 8000 + floor((9000−8000)/1) = 9000");
  expectNoInfo(h, "A7b");
  assertNoMinBudgetGeneration(h, null, null);
});

// ═══ A8 反向钉：旧门槛门触发组合下，新契约零 SKIPPED_MIN_BUDGET 生成面 ══════════════════
test("FB-233-A8a 反向钉（红）：t=10000 min=[–,9000] 快失败链 → e1=500、e2=9500 发出，全链零跳过码", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 9000 })],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 500 })],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  const value = await h.runToValue(h.search());
  assert.equal(h.ctxFor("e1").budgetMs, 500, "e1 = floor((10000−9000)/2) = 500（旧 5000）");
  assert.equal(h.ctxFor("e2").budgetMs, 9500, "e2 = 9000 + floor((9500−9000)/1) = 9500");
  assert.equal(h.executionCount("e2"), 1, "e2 发出（≥ 自身保底，无任何门可言）");
  expectNoInfo(h, "A8a"); // Σ=9000 ≤ 10000
  assertNoMinBudgetGeneration(h, null, value);
});

test("FB-233-A8b 反向钉（红）：t=10000 三条目 min=[–,9000,–]（旧门必跳过 e2）→ e2 实得 9333 发出", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [
      keyedEntry("e1", "openai", "条目一"),
      keyedEntry("e2", "tavily", "条目二", { minBudgetMs: 9000 }),
      keyedEntry("e3", "exa", "条目三"),
    ],
    credentialRefs: refsFor("e1", "e2", "e3"),
    steps: {
      e1: [stepFail({ code: ENTRY_CODES.NETWORK, consumeMs: 333 })],
      e2: [stepSuccess({ sources: makeSources(1, "https://synthetic-e2.invalid/doc") })],
      e3: [stepSuccess({ sources: makeSources(1, "https://synthetic-e3.invalid/doc") })],
    },
  });
  const value = await h.runToValue(h.search());
  // e1：r=3, R=9000 → floor((10000−9000)/3)=333；e2：remaining=9667, r=2, R=9000 → 9000+floor(667/2)=9333。
  assert.equal(h.ctxFor("e1").budgetMs, 333, "e1 = floor(1000/3) = 333");
  assert.equal(h.ctxFor("e2").budgetMs, 9333, "e2 = 9000 + floor(667/2) = 9333（旧门：4833<9000 跳过零出站）");
  assert.equal(h.executionCount("e2"), 1, "e2 实际出站——旧门槛门的跳过面在新链不存在");
  assert.ok(
    String(value.sources[0]?.url ?? "").includes("synthetic-e2"),
    "成功来自 e2（旧链 e2 被跳过、只能落到 e3）",
  );
  expectNoInfo(h, "A8b"); // Σ=9000 ≤ 10000 不抬升
  assertNoMinBudgetGeneration(h, null, value); // 旧链：warn+attempts 行+首行要素 → 本钉红
});

test("FB-233-A8c 反向钉（红）：全下限形（旧=全跳过空成功终态，退役）→ 抬升 200000＋两条目各 100000 顺发", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 30000,
    entries: [
      makeEntry({ id: "e1", type: "bing", name: "高保底一", enabled: true, minBudgetMs: 100000 }),
      makeEntry({ id: "e2", type: "bing", name: "高保底二", enabled: true, minBudgetMs: 100000 }),
    ],
    steps: {}, // 双条目均挂起至条目预算到期
  });
  const err = await h.runToError(h.search());
  assertWebError(err, {
    code: CHAIN_CODES.BUDGET_EXHAUSTED,
    attempts: [
      { entryId: "e1", code: ENTRY_CODES.TIMEOUT },
      { entryId: "e2", code: ENTRY_CODES.TIMEOUT },
    ],
  });
  assert.equal(h.ctxFor("e1").budgetMs, 100000, "e1 = 100000 + floor((200000−200000)/2) = 100000");
  assert.equal(h.ctxFor("e2").budgetMs, 100000, "e2 = 100000 + floor((100000−100000)/1) = 100000");
  assert.equal(h.executionCount("e1"), 1, "全下限不再是跳过形——两条目都以各自保底发出（旧链零出站）");
  expectRaiseInfo(h, { timeoutMs: 30000, sum: 200000, effective: 200000, label: "A8c" });
  assert.ok(
    String(err.message).includes("总预算 200000ms"),
    `汇总句总预算取抬升后有效值（命名假设 N-3）：${err.message}`,
  );
  assert.ok(!String(err.message).includes("另有"), `汇总注「另有 N 条目因条目预算下限零出站跳过」退役：${err.message}`);
  assertNoMinBudgetGeneration(h, err, null);
});

// ═══ A9 兼容零改动面（修订注⑦反钉）════════════════════════════════════════════════════
test("FB-233-A9a 条目到期可继续（红）：t=10000 e1 min=2000 挂起 → 到期中止、e2 以剩余 4000 接管", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 10000,
    entries: [keyedEntry("e1", "openai", "条目一", { minBudgetMs: 2000 }), keyedEntry("e2", "tavily", "条目二")],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepHang()],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  const res = await h.runToValue(h.search());
  // e1：r=2, R=2000 → 2000 + floor(8000/2) = 6000（旧 5000）；到期后 e2 = 剩余 4000（旧 5000）。
  assert.equal(h.ctxFor("e1").budgetMs, 6000, "e1 实得 6000（保底 2000＋余额均分 4000）");
  assert.equal(h.ctxFor("e1").signal?.aborted, true, "条目到期须中止在途请求（FB-003 零改动面）");
  const [a, b] = h.executions();
  assert.equal(b.at - a.at, 6000, "到期即续——下一条于超时时刻开始");
  assert.equal(h.ctxFor("e2").budgetMs, 4000, "e2 = floor(剩余 4000/1)（R=0）");
  assertSuccessHandover(res, "条目二");
  expectNoInfo(h, "A9a"); // Σ=2000 ≤ 10000 不抬升
});

test("FB-233-A9b 宿主取消在抬升链上终止形状不变（红）：AbortError 无码＋在途中止＋零续发", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 5000,
    entries: [keyedEntry("e1", "openai", "条目一", { minBudgetMs: 6000 })],
    credentialRefs: refsFor("e1"),
    steps: { e1: [stepHang()] },
  });
  expectRaiseInfo0(h); // 搜索发起前尚无日志
  const ac = new AbortController();
  const p = h.search(undefined, ac.signal);
  await flush(2);
  h.clock.advance(1000); // e1 在途（其有效预算 6000 未到期）
  ac.abort();
  const outcome = await h.runUntilSettled(p);
  assert.equal(outcome.ok, false, "宿主取消以拒绝终止（FB-003 零改动面）");
  assert.equal(outcome.error.name, "AbortError", "宿主取消错误 name=AbortError");
  assert.equal(outcome.error.code, undefined, "宿主取消不带 .code（不属条目分类）");
  assert.equal(h.ctxFor("e1").signal?.aborted, true, "取消传播到在途条目 signal");
  assert.equal(h.ctxFor("e1").budgetMs, 6000, "取消不改变保底分配事实（有效 6000，旧链 5000）");
  expectRaiseInfo(h, { timeoutMs: 5000, sum: 6000, effective: 6000, label: "A9b" });
  const requestsAtCancel = h.fetchFn.count();
  h.clock.advance(30000);
  await flush(3);
  assert.equal(h.fetchFn.count(), requestsAtCancel, "取消后出站请求数不再增加");
});

test("FB-233-A9c 全缺省宿主取消（绿·兼容反钉）：既有终止形状复刻（search-budget 同款）", async (t) => {
  const h = await chainHarness(t, CLAUSES, {
    timeoutMs: 25000,
    entries: [keyedEntry("e1", "openai", "条目一"), keyedEntry("e2", "tavily", "条目二")],
    credentialRefs: refsFor("e1", "e2"),
    steps: {
      e1: [stepHang()],
      e2: [stepSuccess({ sources: makeSources(1) })],
    },
  });
  const ac = new AbortController();
  const p = h.search(undefined, ac.signal);
  await flush(2);
  h.clock.advance(1000);
  ac.abort();
  const outcome = await h.runUntilSettled(p);
  assert.equal(outcome.ok, false, "取消须以拒绝结束");
  assert.equal(outcome.error.name, "AbortError", "取消错误形状逐字不变");
  assert.equal(h.executionCount("e2"), 0, "取消后不得开始后续条目");
  const requestsAtCancel = h.fetchFn.count();
  h.clock.advance(30000);
  await flush(3);
  assert.equal(h.fetchFn.count(), requestsAtCancel, "取消后零续发");
  expectNoInfo(h, "A9c");
});

function assertSuccessHandover(res, entryName) {
  // 轻断言：成功来源＋接管首行标明实际使用条目（FB-002 既有面，此处只作续发事实证）。
  assert.ok(Array.isArray(res.sources) && res.sources.length === 1, "成功来源一条");
  assert.ok(String(res.content ?? "").includes(entryName), `接管提示首行标实际使用条目（${entryName}）`);
}

function expectRaiseInfo0(h) {
  assert.deepEqual(infoEvents(h), [], "搜索未发起——零日志事件");
}

// ═══ B 族：呈现面（假树面板，Refs #233 settings-ui.md 修订注＋fallback.md 修订注⑥）════════
async function withEditor(tag, fn) {
  const state = makeSettingsState({
    user: {
      entries: [{ id: "bing-1", type: "bing", name: "Bing 条目", enabled: true }],
      useOfficialDeepSeekSearch: true,
      timeoutMs: 25000,
    },
  });
  return withEnv(state, async () => {
    const view = await loadSection(tag);
    let tree = await settle(view);
    tree = await act(view, () => fire(one(tree, ROLE.edit, { entryId: "bing-1" }), "onClick"));
    return fn(view, tree);
  });
}

/** 家族形判据：触发器须挂 span.sc-tip-anchor 之下（ft-209 anchorOf 同款）。 */
function anchorOf(tree, triggerRole) {
  return allNodes(tree).find(
    (n) =>
      n?.props?.className === "sc-tip-anchor" &&
      (n.children ?? []).flat().some((c) => c?.props?.["data-role"] === triggerRole),
  );
}

test("FB-233-B1 面板披露（红）：「最小预算（毫秒）」标签右侧「?」在场＋hover 文案逐字钉＋aria-label 同串＋leave 收起", async () => {
  await withEditor("233-B1", async (view, tree) => {
    const trigger = one(tree, TRIGGER_ROLE);
    assert.equal(trigger.props.className, "sc-retry-help", "披露触发器沿用家族类 .sc-retry-help（helpTip 单一来源复用）");
    assert.ok(anchorOf(tree, TRIGGER_ROLE), "「?」须挂 span.sc-tip-anchor（#209 家族形）");
    assert.equal(byRole(tree, BUBBLE_ROLE).length, 0, "未开时气泡零在场（条件挂载既有形态）");
    // 标签右侧：稳态文档序中标签文本节点先于触发器（#209 同款包裹行形态判据）。
    const nodes = allNodes(tree);
    const labelIdx = nodes.findIndex(
      (n) => n?.props?.className === "sc-field-label" && JSON.stringify(n.children ?? "").includes("最小预算（毫秒）"),
    );
    assert.ok(labelIdx >= 0, "标签「最小预算（毫秒）」在场（三段式行零动）");
    const triggerIdx = nodes.findIndex((n) => n?.props?.["data-role"] === TRIGGER_ROLE);
    assert.ok(labelIdx < triggerIdx, "「?」在标签文本之后（标签右侧点位）");
    const { trigger: t2, bubble, tree: opened } = await hoverHelpTip(view, tree, TRIGGER_ROLE, BUBBLE_ROLE);
    assert.equal(bubble.props.role, "tooltip", "气泡 role=tooltip（家族既有）");
    assert.equal(bubble.props.id, BUBBLE_ID, `气泡 id=${BUBBLE_ID}（命名假设 N-1）`);
    const rendered = domText(bubble);
    assert.equal(rendered, MINBUDGET_HELP_COPY, "披露文案逐字钉（settings-ui.md #233 修订注原句，零丢零增）");
    assert.ok(!rendered.includes("*"), "渲染零 markdown 残留（#185 渲染层判据）");
    assert.equal(t2.props["aria-label"], MINBUDGET_HELP_COPY, "无障碍名=逐字文案同串（#185 判据）");
    assert.equal(t2.props.tabIndex, 0, "tabIndex=0（键盘 focus 同达，家族既有）");
    const closed = await act(view, () => fire(one(opened, TRIGGER_ROLE), "onMouseLeave"));
    assert.equal(byRole(closed, BUBBLE_ROLE).length, 0, "mouseleave 收起（回路闭合）");
  });
});

test("FB-233-B2 字段面零动反钉（绿）：placeholder「留空 = 禁用」＋标签＋回显逐字不变（#233 只加披露不动字段）", async () => {
  await withEditor("233-B2", (view, tree) => {
    const field = one(tree, ROLE.field, { field: "minBudgetMs" });
    assert.equal(field.props.placeholder, "留空 = 禁用", "placeholder 逐字零动（#197 M5-a 面保持）");
    assert.equal(field.props.value, "", "缺省不实体化——空串回显");
    assert.equal(field.props.disabled, false, "非 locked 不禁用");
    assert.equal(field.props.type, "text", "字段形零动");
  });
});

test("FB-233-B3 徽标映射零改动反钉（绿）：SKIPPED_MIN_BUDGET 常量与「跳过（无凭据/预算下限）」映射仍在（修订注⑥呈现面）", () => {
  // 呈现面不回改（历史流水只生成面清零）：常量单源＋搜索记录桶映射逐字钉。
  assert.equal(SKIPPED_MIN_BUDGET, "SKIPPED_MIN_BUDGET", "归因码常量在场且值钉（src/constants.js 单源）");
  const src = entrySource();
  assert.match(
    src,
    /SKIPPED_MIN_BUDGET:\s*"跳过（无凭据\/预算下限）"/,
    "搜索记录徽标映射 SKIPPED_MIN_BUDGET→「跳过（无凭据/预算下限）」逐字仍在（呈现面零改动，修订注⑥）",
  );
  assert.match(
    src,
    /SKIPPED_NO_KEY:\s*"跳过（无凭据\/预算下限）"/,
    "同桶 SKIPPED_NO_KEY 映射逐字仍在（SKIPPED_NO_KEY 全形态零改动）",
  );
});

// ─── 显式 SKIP（#176 纪律）─────────────────────────────────────────────────────────────
test("FB-233 未覆盖格：「?」披露气泡定位/越列几何与 focus-visible 焦点环真浏览器面 —— SKIP", (t) => {
  t.skip("fake hook-React 替身无 DOM/几何/样式面；新位点按 #209 复用单一来源 helpTip 家族即继承 #161 定版定位与键盘回路（ft-209 L4 源码静钉＋L3 家族格覆盖行为面），几何面承 #209 未覆盖格①②同口径由真机冻结 oracle 目录承担。");
});
