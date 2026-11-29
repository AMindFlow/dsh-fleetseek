// #118 sidebar 品牌分语言（Refs #118，用户反馈驱动）：设置抽屉左侧导航行的本插件条目
// label 按宿主语言面 ctx.locale 取值——中文「千帆」/ 非中文「FleetSeek」；面板内标题
// （SECTION_TITLE「千帆 FleetSeek」组合名）不受影响（O-2 决议仍有效，仅条目位窄空间分语言）。
//
// 语言源＝宿主 ctx.locale（@deepseek-ai/dsh-client-locale：getSnapshot().active 为已解析偏好）。
// 契约（宿主 ui-settings contract/slots.ts 原文）：「the registrant re-registers with fresh text
// on locale change, so the shell never subscribes locale state; the ledger bump doubles as the
// shell's re-render trigger」——语言切换须由 registrant 注销+重注册产生 ledger bump。
//
// 本测走真实装载路径：import 自注册 → factory → apply(ctx 含 fake locale 面) → 经 inject 懒工厂
// 触发 register → 读取 registration.label()。不 mock sectionLabel 内部，钉可观察产物。
import test from "node:test";
import assert from "node:assert/strict";

const SECTION_SLOT = "settings.section";
const SECTION_ID = "search-chain";
const SECTION_TITLE = "千帆 FleetSeek";
const BRAND_ZH = "千帆";
const BRAND_EN = "FleetSeek";

const SRC = new URL("../src/client-entry.js", import.meta.url);
let bust = 0;

/** 装载 client 产物（cache-bust import → __ModuleLoader__.load 自注册 → factory）。无 react：组件降级不影响 label 面。 */
async function loadClientProduct() {
  const selfRegs = [];
  const prev = globalThis.window;
  globalThis.window = { __ModuleLoader__: { load: (r) => selfRegs.push(r) } };
  try {
    await import(`${SRC.href}?v=${++bust}`);
  } finally {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  }
  assert.equal(selfRegs.length, 1, "load 须恰 1 次（[M1]）");
  return selfRegs[0].factory(() => {
    throw new Error("no react");
  });
}

/**
 * 构造 live 形状 ctx（slots.inject/register + effect + 可选 locale 面）。
 * locale 提供时：getSnapshot().active 可控、subscribe 可触发（模拟宿主语言切换）。
 */
function makeCtx(active) {
  const injects = [];
  const regs = [];
  const subs = [];
  const cleanups = [];
  const ctx = {
    slots: {
      inject(name, factory) {
        const rec = { name, factory };
        injects.push(rec);
        return () => {
          const i = injects.indexOf(rec);
          if (i >= 0) injects.splice(i, 1);
        };
      },
      register(registration, Component) {
        const rec = { registration, Component };
        regs.push(rec);
        return () => {
          const i = regs.indexOf(rec);
          if (i >= 0) regs.splice(i, 1);
        };
      },
    },
    effect(fn) {
      const off = fn();
      cleanups.push(off);
    },
  };
  const state = { active };
  if (active !== undefined || arguments.length > 1) {
    ctx.locale = {
      getSnapshot: () => Object.freeze({ active: state.active }),
      subscribe(fn) {
        subs.push(fn);
        return () => {
          const i = subs.indexOf(fn);
          if (i >= 0) subs.splice(i, 1);
        };
      },
    };
  }
  /** 模拟宿主挂载 settings.section 懒工厂 → 触发一次 register。 */
  ctx.mount = () => {
    const rec = injects.find((x) => x.name === SECTION_SLOT);
    assert.ok(rec, `apply 后须经 ctx.slots.inject("${SECTION_SLOT}") 登记区域`);
    rec.factory();
  };
  ctx.setActive = (a) => {
    state.active = a;
  };
  /** 触发宿主语言切换事件（fire subscribe 回调）。 */
  ctx.switchLocale = () => {
    [...subs].forEach((fn) => fn());
  };
  ctx.regs = regs;
  return ctx;
}

const resolveLabel = (registration) =>
  typeof registration.label === "function" ? registration.label() : registration.label;

test("#118 中文环境：sidebar 条目 label 恰为「千帆」（面板标题组合名不在此面）", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx("zh");
  product.apply(ctx);
  ctx.mount();
  assert.equal(ctx.regs.length, 1, "经 inject 回调的 register 须恰 1 次");
  assert.equal(ctx.regs[0].registration.id, SECTION_ID, `区域 id 恒为 ${SECTION_ID}`);
  assert.equal(resolveLabel(ctx.regs[0].registration), BRAND_ZH, "active=zh 时 label 须为「千帆」");
});

test("#118 英文环境：sidebar 条目 label 恰为「FleetSeek」（去 Chain 字样、不采 Qianfan，O-2）", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx("en");
  product.apply(ctx);
  ctx.mount();
  assert.equal(resolveLabel(ctx.regs[0].registration), BRAND_EN, "active=en 时 label 须为「FleetSeek」");
});

test("#118 pt（非中文任意语言）：落到非中文分支「FleetSeek」", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx("pt");
  product.apply(ctx);
  ctx.mount();
  assert.equal(resolveLabel(ctx.regs[0].registration), BRAND_EN, "非 zh 语言一律「FleetSeek」");
});

test("#118 语言面缺席（旧装载面/无 locale harness）：label 退化组合名「千帆 FleetSeek」，不造第二套语言状态", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx(); // 无 locale 面
  product.apply(ctx);
  ctx.mount();
  assert.equal(
    resolveLabel(ctx.regs[0].registration),
    SECTION_TITLE,
    "ctx.locale 缺席时 label 须退化为组合名，与既有无-locale 语义一致",
  );
});

test("#118 语言切换：registrant 注销旧注册并携新文本重注册（ledger bump），label 随语言翻新", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx("zh");
  product.apply(ctx);
  ctx.mount();
  const first = ctx.regs[0].registration;
  assert.equal(resolveLabel(first), BRAND_ZH, "初值 zh→千帆");

  ctx.setActive("en");
  ctx.switchLocale();

  assert.equal(ctx.regs.length, 1, "重注册后活跃登记须恰 1 条（旧注册已 off）");
  const latest = ctx.regs[0].registration;
  assert.notEqual(latest, first, "语言切换须经重新 register 产生 ledger bump（非复用旧 registration 对象）");
  assert.equal(resolveLabel(latest), BRAND_EN, "切换到 en 后 label 须翻新为「FleetSeek」");

  // 切回中文再验证一次，确认 label 读当前语言而非一次性快照。
  ctx.setActive("zh");
  ctx.switchLocale();
  assert.equal(resolveLabel(ctx.regs[0].registration), BRAND_ZH, "切回 zh 后 label 须回到「千帆」");
});

test("#118 登记列表不累积 + 重复 apply 幂等（卸载 cleanup 面的可达断言子集）", async () => {
  const product = await loadClientProduct();
  const ctx = makeCtx("zh");
  product.apply(ctx);
  ctx.mount();
  assert.equal(ctx.regs.length, 1);
  ctx.switchLocale();
  assert.equal(ctx.regs.length, 1, "语言切换不累积登记（off 旧 + reg 新）");
  // 幂等：重复 apply 不双 inject（mounted 键控 ctx.slots）。
  const before = ctx.regs.length;
  product.apply(ctx);
  assert.equal(ctx.regs.length, before, "重复 apply 不新增登记（幂等键）");
});
