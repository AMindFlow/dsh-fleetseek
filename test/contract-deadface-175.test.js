// #175 条目4（Refs #175）：merge()/mergeEntry 死面删除钉。
// 裁决（lead 复核 + 本包确认）：删除死面（而非改注释保留）。理由：
//   ① 生产零调用方属实——src/client-entry.js 内 merge 仅 contract 冻结面导出（v0.2 编辑器「整单
//      合并」遗面），现行三写路全部以 toOps 路径补丁直落，不经过 merge；
//   ② 其头注释「未知键与既有 apiKey 原样保留（merged 面）」把保留明文的合并语义固化在生产契约面，
//      与 constants.js SECRET_KEY_CLOSURE 明文闭集单一事实源直接矛盾——生产写路的秘密剥离权威唯一
//      （stripSecrets/secretClosureCleanupOps），第二套「保留 apiKey」合并面一旦被接入生产就是明文
//      复灌通道；改注释只能标注陷阱，删除才能让「仅测试可见」成为结构事实。
//   测试侧等价面迁至 test/helpers/panel-form-merge.js（逐字节复刻，settings-panel-v02 的 SET-003
//   toOps 编码格语义零漂移——该组格本身即旧面行为钉）。
// 红线：本文件只断言生产契约面收缩与在面函数不伤及，零出站。
import test from "node:test";
import assert from "node:assert/strict";
import { loadSection } from "./helpers/settings-panel-v02.js";

test("#175-4 死面收缩：contract 不再暴露 merge/mergeEntry（生产契约面无明文保留合并语义的第二事实源）", async () => {
  const { Component } = await loadSection("175-deadface");
  const contract = Component.contract;
  assert.equal("merge" in contract, false, "#175 条目4：merge 死面必须从 contract 摘除（测试等价面在 test/helpers/panel-form-merge.js）");
  assert.equal("mergeEntry" in contract, false, "#175 条目4：mergeEntry 随 merge 同退（其唯一调用方即 merge）");
});

test("#175-4 在面不伤：contract 其余纯函数面逐项在场（防误删过界）", async () => {
  const { Component } = await loadSection("175-deadface-keep");
  const contract = Component.contract;
  for (const k of ["validate", "toOps", "draftCacheApply", "singleEntryDiff", "applyOpsToLayer", "reorderFocusTarget", "entryNameGate", "credFormOf"]) {
    assert.equal(typeof contract[k], "function", `在面函数「${k}」必须保留（生产写路/测试直测仍依赖）`);
  }
  assert.equal(typeof contract.draftCacheGlobalKey, "string", "SET-008 全局草稿键常量保留");
});
