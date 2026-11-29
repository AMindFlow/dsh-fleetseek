// #119 详情页页面策略前向合规声明（Refs #119，lead 派单施工包）。
//
// 调研定案（lead，2026-11-29）：宿主 0.2.2-rc.5 详情页不通用投影 Config schema——
// 三槽注册制（plugins.bundle.config / plugins.row.config / plugins.item），本插件零注册，
// 故本声明现状零画面变化，属**前向合规**：configure({ auto: false }, fiber) 声明本插件
// 不参与自动生成配置页；宿主将来消费该声明即即刻合规。
//
// 形状合同（官方样板，src/index.js apply 内）：
//   if (typeof ctx.inject === "function") {
//     ctx.inject(["settings"], (child) => {
//       if (child.settings?.configure === undefined) return;
//       child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
//     });
//   }
// 约束四钉（本文件）：①顶层 export const inject（装载包列表，[M4] 语义）恒不含 "settings"
// 且四项原样；②settings 桩在场 → configure 恰 1 次且 fiber=本插件 fiber、policy={auto:false}；
// ③child.settings 缺席（无该服务面宿主形状）→ 降级静默，apply 不抛；④卸载 → effect disposer
// 被调（configure 返回的释放函数随 child.effect 生命周期释放）。
import test from "node:test";
import assert from "node:assert/strict";
import * as C from "./helpers/contract.js";
import { createHostShapeFakeHost } from "./helpers/fake-host.js";

const WP = "WP1/DSH-001 装载面";

async function loadIndex(t) {
  const { tryImportSrc, failIfUnimplemented } = await import("./helpers/impl.js");
  const res = await tryImportSrc("index.js");
  if (failIfUnimplemented(t, res, WP, "DSH-001/#119")) return null;
  return res.module;
}

/** 最小装载 deps（无出站语义诉求：chain/official 桩 + fetchDeps 空面挡生产 DNS）。 */
const deps = () => ({
  chain: { async search() { return { sources: [], truncated: false }; }, release() {} },
  official: { async search() { return { answer: "", sources: [] }; }, release() {} },
  fetchDeps: {},
});

test("#119 钉①：顶层 export const inject 恒四项、不含 settings（装载包列表语义 [M4] 不动摇）", async (t) => {
  const mod = await loadIndex(t);
  if (!mod) return;
  assert.deepEqual(
    [...mod.inject].sort(),
    ["agents", "configEditor", "credentials", "web"].sort(),
    "顶层 inject 四项原样：web/configEditor/credentials/agents",
  );
  assert.ok(!mod.inject.includes("settings"), "顶层 inject 不得混入 settings（子级注入声明与装载列表分面）");
});

test("#119 钉②：settings 桩在场 → configure 恰 1 次、policy={auto:false}、fiber=本插件 fiber", async (t) => {
  const mod = await loadIndex(t);
  if (!mod) return;
  const config = C.makeSavedConfig([]);
  const host = createHostShapeFakeHost({ inject: mod.inject, config: structuredClone(config) });
  await Promise.resolve(mod.apply(host.ctx, structuredClone(config), deps()));
  assert.ok(host.settingsService, "替身默认挂 settings 服务桩");
  assert.equal(
    host.settingsService.configureCalls.length,
    1,
    "configure 恰 1 次——真宿主对同 fiber 重复注册抛，声明必须恰一次（子级 effect 面）",
  );
  const call = host.settingsService.configureCalls[0];
  assert.deepEqual(call.policy, { auto: false }, "页面策略：auto=false（不自配自动生成页）");
  assert.equal(call.fiber, host.fiber, "configure 目标 fiber 必须是本插件装载 fiber");
});

test("#119 钉③：child.settings 缺席（无该服务面宿主形状）→ 能力探测降级，apply 正常完成不抛", async (t) => {
  const mod = await loadIndex(t);
  if (!mod) return;
  const config = C.makeSavedConfig([]);
  const host = createHostShapeFakeHost({
    inject: mod.inject,
    config: structuredClone(config),
    settingsStub: false,
  });
  await Promise.resolve(mod.apply(host.ctx, structuredClone(config), deps()));
  assert.equal(host.settingsService, undefined, "无桩形状：child.settings 不可得");
  assert.equal(host.searchRegistrationCount(), 1, "降级不影响主注册流程（search provider 照常注册）");
});

test("#119 钉④：卸载 → configure disposer 经 child.effect 生命周期被调（恰一次释放）", async (t) => {
  const mod = await loadIndex(t);
  if (!mod) return;
  const config = C.makeSavedConfig([]);
  const host = createHostShapeFakeHost({ inject: mod.inject, config: structuredClone(config) });
  await Promise.resolve(mod.apply(host.ctx, structuredClone(config), deps()));
  assert.equal(host.settingsService.disposals, 0, "装载期间 disposer 不被调");
  await host.disposeAll();
  assert.equal(host.settingsService.disposals, 1, "卸载须调 configure 返回的 disposer 恰一次");
  assert.equal(host.searchRegistrationCount(), 0, "同批卸载：provider 反注册不受影响（主生命周期原样）");
});
