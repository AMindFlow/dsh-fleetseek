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
import { OWN_CONFIG_KEYS } from "../src/config.js"; // #175 面钉：受保护省略语义的既有键集
import { CONFIG_CODES } from "../src/constants.js"; // 权威码表：INVALID === "CONFIG_INVALID"
import { loadSection } from "./helpers/settings-panel-v02.js"; // M2 写侧 contract 取用（与 settings-write-gate 同源）

/** #302 冻结三键键名（NAM-002；面板 data-field 与持久键名同串）。 */
const PARA_KEYS = ["parallel", "parallelMaxProviders", "parallelMinResults"];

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

// ─── M2 写侧镜像面（lead 微任务 M2 指令 2026-12-15）────────────────────────────────────
// contract 取用方式与 settings-write-gate.test.js 同源（loadSection → Component.contract 纯函数）。
// 契约：三键违规写侧同判——validate 抛错（保存失败语义，#302 修订注分叉规则）携 fieldFamily="parallel"、
// 定位文案逐字=读侧；legacy 违规不挂族标、返回/抛错形逐字不变（分叉判据=结构化标记）。
// toOps 三键豁免 unset（保护键集并入 FETCH_CONFIG_KEYS/GLOBAL_PROXY_KEYS 同一单一来源）。
const { Component } = await loadSection("para-m2-mirror"); // 顶层一次装载：validate/toOps 为纯函数，跨格共享
const { validate, toOps } = Component.contract;

/** 写侧一格裁决（validate：legacy 违规={ok:false} 返回形；新契约族违规=throw；成功=归一化配置）。 */
function panelOutcome(sample) {
  try {
    const r = validate(structuredClone(sample));
    return r && r.ok === false
      ? { ok: false, returned: true, code: r.code, issues: (r.issues ?? []).map((i) => i.message).join("；"), message: (r.issues ?? [{}])[0]?.message ?? "" }
      : { ok: true, config: r };
  } catch (err) {
    return { ok: false, threw: true, isConfigError: err instanceof ConfigError || err?.name === "ConfigError", code: err?.code, fieldFamily: err && err.fieldFamily, message: String((err && err.message) || err) };
  }
}

// M2-① 两闸等值矩阵：8 代表格（合法 off/auto/always ＋ parallel null ＋ max 6 ＋ max 1.5 ＋ min 0 ＋ min "3"）。
for (const v of ["off", "auto", "always"]) {
  test(`PARA-006 M2-①：写侧等值 parallel="${v}"——validate 接受且输出携键＝读侧逐字（先红 #302）`, () => {
    const s = DOC({ parallel: v });
    const p = panelOutcome(s);
    const r = readOutcome(s);
    assert.equal(r.ok, true, `读侧基准：合法值须接受（M1-a 同格）`);
    assert.equal(p.ok, true, `写侧同判：合法值须接受（${v}）`);
    assert.deepEqual(p.config, r.config, "两闸归一化输出全等（CFG-W-001 两闸等价钉的三键延伸）");
    assert.equal(p.config.parallel, v, `写侧输出携显式键 parallel="${v}"（今日 validate 忽略未知键→此断言红）`);
  });
}

for (const [name, key, bad] of [
  ["parallel=null", "parallel", null],
  ["parallelMaxProviders=6（超界）", "parallelMaxProviders", 6],
  ["parallelMaxProviders=1.5（小数）", "parallelMaxProviders", 1.5],
  ["parallelMinResults=0", "parallelMinResults", 0],
  ["parallelMinResults=\"3\"（字符串）", "parallelMinResults", "3"],
]) {
  test(`PARA-006 M2-①：写侧等值 ${name}——双侧同抛 fieldFamily="parallel"＋文案逐字等值（先红 #302）`, () => {
    const s = DOC({ [key]: bad });
    const p = panelOutcome(s);
    const r = readOutcome(s);
    assert.equal(r.ok, false, "读侧必拒（M1 同格）");
    assert.equal(p.ok, false, `写侧同判必拒：${name}`);
    assert.equal(p.threw, true, "新契约字段族违规=抛错形态（保存失败语义，#302 修订注：与 legacy {ok:false} 返回形分叉）");
    assert.equal(p.code, CONFIG_CODES.INVALID, "写侧错误码 CONFIG_INVALID");
    assert.equal(p.fieldFamily, "parallel", `写侧抛错携结构化族标 fieldFamily="parallel"：${p.message}`);
    assert.equal(p.message, r.message, "两闸定位文案逐字相等（#86/#88 镜像纪律：validate 文案逐字=读侧）");
    assert.ok(p.message.includes(key), `定位文案含键名「${key}」：${p.message}`);
    assert.match(p.message, /必须是/, `「必须是」定位族文案：${p.message}`);
  });
}

test("PARA-006 M2-②：legacy 反例——条目 id=\"parallel\" 重复仍 {ok:false} 返回形、不抛不错族（反向哨兵 #302）", () => {
  const s = DOC({
    entries: [
      { id: "parallel", type: "bing", name: "甲", enabled: true },
      { id: "parallel", type: "tavily", name: "乙", enabled: true, credentialRef: "TAVILY_KEY_B" },
    ],
  });
  const r = readOutcome(s);
  const p = panelOutcome(s);
  assert.equal(r.ok, false);
  assert.equal(r.fieldFamily, undefined, "读侧 legacy 违规无族标");
  assert.equal(p.ok, false);
  assert.equal(p.threw, undefined, "legacy 违规维持既有 {ok:false} 返回形——不得被误分叉成抛错");
  assert.equal(p.returned, true);
  assert.equal(p.code, CONFIG_CODES.INVALID);
  assert.match(p.message, /id 重复/, `legacy issues 文案逐字不变：${p.message}`);
  assert.equal(p.fieldFamily, undefined, "legacy 返回形不得挂 fieldFamily（分叉判据=结构化标记，禁文案关键词）");
});

// M2-③ toOps 三键豁免 unset × 3（保护键集单一来源延伸；ops 触及三键的判据含 set 与 unset 两向）。
const touchesPara = (ops) => ops.filter((o) => PARA_KEYS.includes(o.path[0]));

test("PARA-006 M2-③a：面板保存路径——next 省略三键时 ops 零触碰三键（豁免 unset，他值照存；先红 #302）", () => {
  const ops = toOps(DOC({ entries: [{ id: "bing-c", type: "bing", name: "丙", enabled: true }] }),
    DOC({ parallel: "auto", parallelMaxProviders: 2, parallelMinResults: 3 }));
  assert.deepEqual(touchesPara(ops), [], `他表单保存不得清三键（SRH-007 写隔离矩阵同款纪律）：${JSON.stringify(ops)}`);
  assert.ok(ops.some((o) => o.op === "set" && o.path[0] === "entries"), "表单自身变更照常落 ops（豁免只限三键，不禁正常保存）");
});

test("PARA-006 M2-③b：他表单（全局超时改值）保存——ops 无三键 unset、携 timeoutMs set（先红 #302）", () => {
  const ops = toOps(DOC({ timeoutMs: 30000 }), DOC({ parallel: "auto", parallelMaxProviders: 2 }));
  assert.deepEqual(touchesPara(ops), [], `ops 不得含任何三键操作：${JSON.stringify(ops)}`);
  assert.ok(ops.some((o) => o.op === "set" && o.path[0] === "timeoutMs" && o.value === 30000));
});

test("PARA-006 M2-③c：拨回「关闭」= 单键 unset op——恰 [{unset parallel}]、另两键零操作（先红 #302）", () => {
  const ops = toOps(DOC(), DOC({ parallel: "always", parallelMaxProviders: 2 }));
  const para = touchesPara(ops);
  assert.deepEqual(para, [{ op: "unset", path: ["parallel"] }],
    `「关闭」=键省略=单键 unset（面板冻结面）；parallelMaxProviders 同值/留存不得被顺带 unset：${JSON.stringify(ops)}`);
});

// M2-④ 键集合面钉：三键全合法=恰含三键；缺省=恰无（条件实体化的集合论表述）。
test("PARA-006 M2-④a：normalizeConfig 键集合——三键全合法时输出键集＝缺省键集∪{三键}（先红 #302）", () => {
  const kDefault = Object.keys(normalizeConfig(DOC())).sort();
  const kFull = Object.keys(normalizeConfig(DOC({ parallel: "auto", parallelMaxProviders: 3, parallelMinResults: 2 }))).sort();
  assert.deepEqual(kFull.filter((k) => !kDefault.includes(k)), [...PARA_KEYS].sort(),
    "合法格新增键恰为三键（无多无少；其余条件输出键不受影响）");
  for (const k of PARA_KEYS) assert.ok(kDefault.includes(k) === false, `缺省键集本就不含「${k}」（条件实体化）`);
});

test("PARA-006 M2-④b：OWN_CONFIG_KEYS 不含三键——三键走盘值留存+条件覆写机制，非 OWN 全量 set 面（#175 反向哨兵）", () => {
  for (const k of PARA_KEYS) {
    assert.ok(!OWN_CONFIG_KEYS.includes(k), `「${k}」不得入 OWN_CONFIG_KEYS（省略=沿用盘值语义与 fetch 三键/globalProxy 同机制）`);
  }
});
