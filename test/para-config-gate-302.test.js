// WP-C 并行三键配置读写双向校验先红锁定测试（#176 先红纪律：本文件负责写到红，实现后转绿；Refs #302）。
//
// 契约来源（单一来源全文）：
//   · docs/specs/draft/parallel-search.md PARA-006（三键条件实体化 + fieldFamily="parallel" 单一族名）；
//   · docs/specs/draft/config-write-gate.md 末尾「#302 并行三键字段族分叉规则」（null 形态矩阵增量：
//     三键 null 各拒绝、定位文案含键名与「必须是」；判据在顶层键名不在值内容——反例格条目 id:"parallel"
//     不得被误分族；toOps 三键豁免 unset、保护键集合并入 FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS 同一单一来源；
//     三键不入 OWN_CONFIG_KEYS、writeConfig 省略=沿用盘值/显式携带=覆写）；
//   · docs/specs/draft/settings-ui.md #302 修订注（面板区块——属本文件第二段之外的 para-panel-302 文件）。
// lead 裁决冻结（实现者按此实现）：
//   parallel ∈ "off"|"auto"|"always"（缺省省略输出省略；显式 "off" 实体化可审计；null/其他值拒）；
//   parallelMaxProviders 正整数 ≤5（缺省省略；null/0/负/小数/字符串/>5 拒）；
//   parallelMinResults 正整数（缺省省略；非法同上拒；无上限）。
//   三键违规 = ConfigError(CONFIG_INVALID) 携 fieldFamily:"parallel"（单一族名覆盖三键）；
//   legacy 违规不挂 fieldFamily、维持既有返回/抛错形逐字不变（分叉判据 = 结构化标记，禁文案关键词）。
//
// 矩阵与记账（#176）：
//   M1 读侧 normalizeConfig 矩阵（本段）——合法/缺省/实体化/非法/null 各格 × 三键 + 反例分族格；
//   M2 写侧镜像（Component.contract.validate/toOps 与读侧同判、fieldFamily 分叉、unset 豁免、
//      懒持久格、writeConfig「省略=沿用盘值」盘形态格、OWN_CONFIG_KEYS 面钉）——微任务 2 落入本文件。
//   反例格与「缺省省略输出无键」格为反向哨兵（今日即绿的纪律钉，防实现矫枉过正/误分族），
//   其余合法与非法格今日红（三键未实现），如实保留（#176 先红）。
// 红线：纯函数直调，零网络零凭据；全部本地样本（helpers 同款合成引用名）。
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeConfig, ConfigError } from "../src/config.js";
import { CONFIG_CODES } from "../src/constants.js"; // 权威码表：INVALID === "CONFIG_INVALID"

const DOC = (over = {}) => ({
  entries: [{ id: "tavily-a", type: "tavily", name: "Tavily 主", enabled: true, credentialRef: "TAVILY_KEY_A" }],
  useOfficialDeepSeekSearch: true,
  timeoutMs: 25000,
  ...over,
});

/** 读侧一格裁决（settings-write-gate 同款 outcome 形态 + #302 结构化族标面）。 */
function readOutcome(sample) {
  try {
    return { ok: true, config: normalizeConfig(structuredClone(sample)) };
  } catch (err) {
    return {
      ok: false,
      isConfigError: err instanceof ConfigError,
      code: err && err.code,
      fieldFamily: err && err.fieldFamily,
      message: String((err && err.message) || err),
    };
  }
}

/** 非法格通用断言：拒 + ConfigError(CONFIG_INVALID) + fieldFamily="parallel" + 定位文案含键名与「必须是」。 */
function assertParallelFamilyReject(name, key, sample) {
  const r = readOutcome(sample);
  assert.equal(r.ok, false, `${name}：必须拒绝（PARA-006 读写双向校验同判之读侧）`);
  assert.equal(r.isConfigError, true, `${name}：必须抛 ConfigError`);
  assert.equal(r.code, CONFIG_CODES.INVALID, `${name}：错误码 CONFIG_INVALID`);
  assert.equal(r.fieldFamily, "parallel", `${name}：新契约字段族结构化标记 fieldFamily="parallel"（禁文案关键词判族）`);
  assert.ok(r.message.includes(key), `${name}：定位文案必须含键名「${key}」：${r.message}`);
  assert.match(r.message, /必须是/, `${name}：可操作原因文案（「必须是」族，CFG-W-002 null 矩阵增量同判据）：${r.message}`);
}

// ─── M1-a parallel 三态枚举 ─────────────────────────────────────────────────────────────
const PARALLEL_VALUES = ["off", "auto", "always"];

for (const v of PARALLEL_VALUES) {
  test(`PARA-006 M1-a：读侧 parallel="${v}" 合法——接受且原样实体化进输出（显式 "off" 可审计；先红 #302）`, () => {
    const out = normalizeConfig(DOC({ parallel: v }));
    assert.equal(out.parallel, v, `输出须携显式值「${v}」（显式携带=实体化，缺省不实体化与显式 off 是两个不同状态）`);
  });
}

for (const [name, bad] of [
  ["null", null],
  ["0", 0],
  ["负数 -1", -1],
  ["小数 1.5", 1.5],
  ["字符串 \"AUTO\"（枚举门外）", "AUTO"],
  ["空字符串", ""],
  ["布尔 true", true],
  ["数字 3", 3],
  ["数组", ["off"]],
]) {
  test(`PARA-006 M1-a：读侧 parallel=${name} 拒——fieldFamily="parallel"＋键名定位（先红 #302）`, () => {
    assertParallelFamilyReject(`parallel ${name}`, "parallel", DOC({ parallel: bad }));
  });
}

// ─── M1-b parallelMaxProviders（正整数 ≤5）─────────────────────────────────────────────
for (const v of [1, 3, 5]) {
  test(`PARA-006 M1-b：读侧 parallelMaxProviders=${v} 合法——接受且原样进输出（先红 #302）`, () => {
    const out = normalizeConfig(DOC({ parallelMaxProviders: v }));
    assert.equal(out.parallelMaxProviders, v);
  });
}

for (const [name, bad] of [
  ["null", null],
  ["0", 0],
  ["负数 -2", -2],
  ["小数 1.5", 1.5],
  ["字符串 \"3\"", "3"],
  ["超界 6（上限 5，PARA-001 ES 并发取证）", 6],
  ["超界 100", 100],
  ["布尔 true", true],
  ["对象", {}],
]) {
  test(`PARA-006 M1-b：读侧 parallelMaxProviders=${name} 拒——fieldFamily="parallel"＋键名定位（先红 #302）`, () => {
    assertParallelFamilyReject(`parallelMaxProviders ${name}`, "parallelMaxProviders", DOC({ parallelMaxProviders: bad }));
  });
}

// ─── M1-c parallelMinResults（正整数，无上限）──────────────────────────────────────────
for (const v of [1, 2, 1000000]) {
  test(`PARA-006 M1-c：读侧 parallelMinResults=${v} 合法——接受且原样进输出（先红 #302）`, () => {
    const out = normalizeConfig(DOC({ parallelMinResults: v }));
    assert.equal(out.parallelMinResults, v);
  });
}

for (const [name, bad] of [
  ["null", null],
  ["0", 0],
  ["负数 -3", -3],
  ["小数 2.5", 2.5],
  ["字符串 \"3\"", "3"],
  ["布尔 true", true],
]) {
  test(`PARA-006 M1-c：读侧 parallelMinResults=${name} 拒——fieldFamily="parallel"＋键名定位（先红 #302）`, () => {
    assertParallelFamilyReject(`parallelMinResults ${name}`, "parallelMinResults", DOC({ parallelMinResults: bad }));
  });
}

// ─── M1-d 懒持久读侧（反向哨兵，今日应绿——防实现矫枉过正把缺省实体化）──────────────────
test("PARA-006 M1-d：读侧缺省省略——normalizeConfig 输出无三键（缺省值不实体化；反向哨兵 #302）", () => {
  const out = normalizeConfig(DOC());
  for (const k of ["parallel", "parallelMaxProviders", "parallelMinResults"]) {
    assert.ok(!(k in out), `未携带的键「${k}」不得进输出（PARA-006 条件实体化；#196/#197 默认值不落盘同款口径）`);
  }
});

// ─── M1-e 反例格：判据在顶层键名不在值内容（PX 反例同形，防误分族）─────────────────────
test("PARA-006 M1-e：条目 id=\"parallel\"＋顶层 parallel=\"auto\" 合法——双侧接受、不误分族不误拒（反向哨兵 #302）", () => {
  const out = normalizeConfig(DOC({
    entries: [{ id: "parallel", type: "bing", name: "撞名条目", enabled: true }],
    parallel: "auto",
  }));
  assert.equal(out.entries[0].id, "parallel", "条目 id 撞族名是合法值内容，不得误拒");
  assert.equal(out.parallel, "auto", "顶层合法 parallel 正常实体化（先红：三键未实现时此断言红）");
});

test("PARA-006 M1-e：条目 id=\"parallel\" 重复 id 违规=legacy 形态——不挂 fieldFamily 不误分族（反向哨兵 #302）", () => {
  const r = readOutcome(DOC({
    entries: [
      { id: "parallel", type: "bing", name: "甲", enabled: true },
      { id: "parallel", type: "tavily", name: "乙", enabled: true, credentialRef: "TAVILY_KEY_B" },
    ],
  }));
  assert.equal(r.ok, false, "重复 id 必拒（CFG-W-002 既有面）");
  assert.equal(r.code, CONFIG_CODES.INVALID);
  assert.equal(r.fieldFamily, undefined, "legacy 违规不得挂 fieldFamily——id 值撞族名不得被误分族（#88 反例同款判据：结构化标记非文案关键词）");
  assert.match(r.message, /id 重复/, `legacy 文案面逐字不变（既有钉）：${r.message}`);
});

// M2（写侧镜像 contract.validate/toOps、unset 豁免、writeConfig 盘形态、OWN_CONFIG_KEYS 面钉）
// ＝下一微任务落入本文件（lead 微任务制指令 2026-12-15）；本段先红=读侧矩阵。
