// 来源 Issue #303（用户直令 2026-12-14，DSH 0.3.x 兼容声明修正）。
// package.json 的 engines.dsh 原先只写 >=0.2.2-rc.5 <0.3.0-0，DSH 0.3.x 宿主装载本插件时
// 版本检查不通过。修正为覆盖 0.2.2-rc.5 到 0.4.0 之前的连续区间。
//
// 为什么用两段范围 ">=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0"，而不是单一范围
// ">=0.2.2-rc.5 <0.4.0-0"：semver 的默认规则（satisfies 不带选项）下，预发布版本
// （如 0.3.0-rc.1）只有当范围里有同一 major.minor.patch 的预发布边界时才被放行；
// 单一范围的两个边界都不带 0.3.x 预发布，semver.satisfies("0.3.0-rc.1", …) 会判 false。
// 而宿主装载时的实际检查对预发布是放行的（效果等同 includePrerelease: true）。
// 若只按其中一种规则写范围，另一种规则下判定就会不一致；两段范围让同一条范围串在
// 默认规则与 includePrerelease: true 下对六个版本给出完全相同的判定。本套件按
// 「六个版本 × 两种规则」铺满 12 个断言格（每格一个 test），全部覆盖，不跳过任何一格。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import semver from "semver";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const RANGE = PKG.engines.dsh;

// 应接受：0.3.x 预发布 / 正式 / 补丁位（本次要新覆盖的区间），加 0.2.x 的既有下界版本；
// 应拒绝：下一大版本预发布（0.4.0-rc.1）与低于下界的预发布（0.2.2-rc.4）。
const CASES = [
  { version: "0.3.0-rc.1", want: true },
  { version: "0.3.0", want: true },
  { version: "0.3.9", want: true },
  { version: "0.2.2-rc.5", want: true },
  { version: "0.4.0-rc.1", want: false },
  { version: "0.2.2-rc.4", want: false },
];

const RULES = [
  { label: "默认规则", options: undefined },
  { label: "includePrerelease 规则", options: { includePrerelease: true } },
];

for (const { version, want } of CASES) {
  for (const { label, options } of RULES) {
    test(`engines.dsh 对 ${version} 判${want ? "接受" : "拒绝"}（${label}）`, () => {
      assert.equal(
        semver.satisfies(version, RANGE, options),
        want,
        `${label}：semver.satisfies("${version}", "${RANGE}"${options ? ", { includePrerelease: true }" : ""}) 应为 ${want}`,
      );
    });
  }
}
