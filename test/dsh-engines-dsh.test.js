// 来源 Issue #373（0.6.2 周期，DSH 0.4.x 兼容声明扩段；承 #303 先例，同一文件反向演进）。
// package.json 的 engines.dsh 原为两段 >=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0，
// 实装 DSH Desktop 0.4.0-rc.2 宿主装载本插件时版本检查被直接拒绝。#373 扩第三段，
// 修正为覆盖 0.2.2-rc.5 到 0.5.0 之前的连续三段区间：
//   >=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0 || >=0.4.0-0 <0.5.0-0
//
// 为什么用两段范围 ">=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0"，而不是单一范围
// ">=0.2.2-rc.5 <0.4.0-0"：semver 的默认规则（satisfies 不带选项）下，预发布版本
// （如 0.3.0-rc.1）只有当范围里有同一 major.minor.patch 的预发布边界时才被放行；
// 单一范围的两个边界都不带 0.3.x 预发布，semver.satisfies("0.3.0-rc.1", …) 会判 false。
// 而宿主装载时的实际检查对预发布是放行的（效果等同 includePrerelease: true）。
// 若只按其中一种规则写范围，另一种规则下判定就会不一致；两段范围让同一条范围串在
// 默认规则与 includePrerelease: true 下对六个版本给出完全相同的判定。本套件按
// 「六个版本 × 两种规则」铺满 12 个断言格（每格一个 test），全部覆盖，不跳过任何一格。
//
// #373 的同一规则推广：每跨一个 minor 边界就加一个以 <X.0.0-0 收尾、下一个以
// >=X.0.0-0 起步的段，使 0.4.x 预发布格（0.4.0-rc.1、0.4.0-rc.2）的默认规则放行依据
// 来自 >=0.4.0-0 这个同 tuple 预发布边界；新上界拒绝格 0.5.0-rc.1 在默认规则下因
// <0.5.0-0 自身给出 0.5.0 tuple 门、再被该比较器判 0.5.0-rc.1 > 0.5.0-0 而拒绝，
// 与 includePrerelease: true 下结果一致。宿主 0.4.0-rc.2 的实际检查源码实证为
// dsh-app-boot/src/plugin-compatibility.ts 的
// semver.satisfies(runtimeVersion, range, { includePrerelease: true })，engines.dsh 单独裁决。
// 矩阵自 12 格增至 20 格（十个版本 × 两种规则），断言只增不减（#176）。
//
// 先红后绿（#176）：本矩阵对旧两段声明判红——0.4.0-rc.1、0.4.0-rc.2、0.4.0、0.4.9
// 四格 × 两种规则共 8 格失败（这正是 0.4.x 宿主拒装的测试面复现）；对 package.json
// engines.dsh 扩为上述三段范围后 20/20 全绿。红绿实证登记于
// docs/project/REGRESSION-EVIDENCE-373.md 与 PR 正文「回归锁定测试/矩阵覆盖」栏。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import semver from "semver";

const PKG = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const RANGE = PKG.engines.dsh;

// 应接受：0.3.x 与 0.4.x 的预发布 / 正式 / 补丁位（0.4.x 段为 #373 新覆盖区间），
// 加 0.2.x 的既有下界版本；应拒绝：下一大版本预发布（#373 后为 0.5.0-rc.1，
// 原上界格 0.4.0-rc.1 随新范围翻转为接受）与低于下界的预发布（0.2.2-rc.4）。
const CASES = [
  { version: "0.3.0-rc.1", want: true },
  { version: "0.3.0", want: true },
  { version: "0.3.9", want: true },
  { version: "0.2.2-rc.5", want: true },
  { version: "0.4.0-rc.1", want: true }, // #373：原上界拒绝格，随 0.4.x 段扩入而翻转为接受
  { version: "0.4.0-rc.2", want: true }, // #373：实机宿主（DSH Desktop 0.4.0-rc.2）版本格
  { version: "0.4.0", want: true }, // #373：0.4.x 正式位
  { version: "0.4.9", want: true }, // #373：0.4.x 补丁位
  { version: "0.5.0-rc.1", want: false }, // #373：新上界拒绝边界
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
