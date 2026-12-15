// #302 WP-E 实机验收回归锁定（Refs #302；#176 先红纪律：本文件负责写到红，实现后转绿）。
//
// 来源（实跑实证，2026-12-15）：scripts/live-acceptance-302.mjs 实机验收 G1——面板提交
// parallel 经宿主 dsh-settings.write → isVolatilePath(Config, ["parallel"]) 为 false →
// saveError「Config field "parallel" is not volatile」→ 并行三键面板写路在真实宿主不可落盘
// （panel SKIP⑨⑩ 不可达）。根因＝src/index.js Config schema 未声明并行三键（PARA-006 契约
// 字段漏 schema 镜像；面板孪生闸 client-entry validate 与读闸 config.js normalizeConfig 均在，
// 唯宿主 volatile 声明缺位）。
//
// 宿主判据同源（@deepseek-ai/dsh-settings lib/index.js isVolatilePath，0.2.2-rc.5 实证）：
//   function isVolatilePath(schema, path) {
//     if (schema.meta.volatile) return true;
//     const [key, ...rest] = path;
//     const child = key === undefined ? undefined : schema.dict?.[key];
//     return child !== undefined && isVolatilePath(child, rest);
//   }
// 本测试逐字复刻该判据对 Config 求值——三键须在场且 volatile（宿主写面可编辑）。
//
// 矩阵与记账（#176）：三键同族结构一律入格（M1 在场+volatile × 三键）；对照格＝既有 volatile
// 先例（handshakeTimeout，正控）＋未声明键（负控）；validate 合法/非法形态格。
// 红线：纯函数直调，零网络零凭据。
import test from "node:test";
import assert from "node:assert/strict";
import { Config } from "../src/index.js";

/** 宿主 dsh-settings isVolatilePath 逐字同源复刻（见头注）。 */
function isVolatilePath(schema, path) {
  if (schema.meta.volatile) return true;
  const [key, ...rest] = path;
  const child = key === undefined ? undefined : schema.dict?.[key];
  return child !== undefined && isVolatilePath(child, rest);
}

test("#302 WP-E 并行三键 Config schema 在场且 volatile（宿主 dsh-settings.write 写面判据同源）", () => {
  for (const key of ["parallel", "parallelMaxProviders", "parallelMinResults"]) {
    assert.ok(Config.dict?.[key] !== undefined, `${key} 未在 Config schema 声明（宿主写面必拒）`);
    assert.ok(isVolatilePath(Config, [key]), `${key} 非 volatile——宿主 dsh-settings.write 将拒面板提交（实跑 saveError 实证）`);
  }
});

test("#302 WP-E 对照格：既有 volatile 先例正控＋未声明键负控", () => {
  assert.ok(isVolatilePath(Config, ["handshakeTimeout"]), "handshakeTimeout 既有 volatile 先例应正控");
  assert.ok(!isVolatilePath(Config, ["noSuchParallelKey"]), "未声明键必须非 volatile（负控）");
});

test("#302 WP-E schema validate 三键合法形态放行、非法值拒绝", () => {
  const std = Config["~standard"];
  const base = { entries: [] };
  for (const mode of ["off", "auto", "always"]) {
    const r = std.validate({ ...base, parallel: mode });
    assert.equal(r.issues, undefined, `parallel:"${mode}" 应放行（实得 ${JSON.stringify(r.issues ?? null)}）`);
  }
  const bad = std.validate({ ...base, parallel: "sometimes" });
  assert.ok(bad.issues !== undefined, "parallel 非法值应拒（枚举外）");
  const badMax = std.validate({ ...base, parallelMaxProviders: 6 });
  assert.ok(badMax.issues !== undefined, "parallelMaxProviders>5 应拒（PARA-006 上限）");
});