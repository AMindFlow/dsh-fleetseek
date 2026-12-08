// 钉固 #245（#221 子包）：宿主 web 行 fetchProvider 钉死判定器单元矩阵（DR-2 available 判据源）。
// 契约实证：dsh-config-editor configuration() 行形状 Array<{entry, inherited, override}>，
// 行身份 = entry.options.id（dsh-config-editor/src/index.ts L49-70）；有效值 = override 覆盖 inherited。
// 条款面：任何异常/行缺失 → false；零网络零写盘零抛穿（语义同 src/index.js liveOwnConfig 行读家族）。
// #176 纪律：先红后绿（src/fetch/host-pin.js 落地前本文件全红属预期，勿改 skip/删断言）。
import test from "node:test";
import assert from "node:assert/strict";
import { tryImportSrc, failIfUnimplemented } from "./helpers/impl.js";

const WP = "#245 src/fetch/host-pin.js";

async function load(t) {
  const res = await tryImportSrc("fetch/host-pin.js");
  if (failIfUnimplemented(t, res, WP, "钉固 #245（#221 子包）矩阵全格")) return null;
  return res.module;
}

/** 行构造器：宿主形态行 {entry, inherited, override}（行身份 entry.options.id）。 */
function row(id, { inherited = {}, override = {} } = {}) {
  return { entry: { name: id, options: { id } }, inherited, override };
}

const PIN = "search-chain";

// ── 格 1-4：行命中与层覆盖 ─────────────────────────────────────────────

test("#245 格：web 行 inherited 钉 search-chain → true；非钉值/他行钉 → false", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const rows = [row("search-chain", { inherited: { fetchTakeover: true } }), row("web", { inherited: { fetchProvider: PIN } })];
  const check = mod.createHostFetchPinChecker(() => rows);
  assert.equal(check(), true, "web 行 inherited 钉 search-chain → 钉死成立");

  const off = [row("web", { inherited: { fetchProvider: "http" } })];
  assert.equal(mod.createHostFetchPinChecker(() => off)(), false, "web 行钉 http（官方默认基线）→ 未钉死");

  const otherRow = [row("search-chain", { inherited: { fetchProvider: PIN } })];
  assert.equal(
    mod.createHostFetchPinChecker(() => otherRow)(),
    false,
    "行匹配按 entry.options.id==='web'——他行（含本插件行）上的同名键不算钉死",
  );
});

test("#245 格：override 层覆盖 inherited（双向）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  // override 钉死覆盖 inherited 的 http（用户保存钉 search-chain 的典型层形）。
  const on = [row("web", { inherited: { fetchProvider: "http" }, override: { fetchProvider: PIN } })];
  assert.equal(mod.createHostFetchPinChecker(() => on)(), true, "override 覆盖 inherited：钉死成立");
  // override 改回 http 覆盖 inherited 的 search-chain（反向覆盖同样有效）。
  const rev = [row("web", { inherited: { fetchProvider: PIN }, override: { fetchProvider: "http" } })];
  assert.equal(mod.createHostFetchPinChecker(() => rev)(), false, "override 覆盖 inherited：解除钉死");
  // override 在场但无 fetchProvider 键 → inherited 有效。
  const absent = [row("web", { inherited: { fetchProvider: PIN }, override: { otherKey: 1 } })];
  assert.equal(mod.createHostFetchPinChecker(() => absent)(), true, "override 无该键 → inherited 有效");
  // override 显式 undefined 值（宿主实证：own key 可携带 undefined 覆盖）→ 有效值 undefined ≠ 钉死。
  const undef = [row("web", { inherited: { fetchProvider: PIN }, override: { fetchProvider: undefined } })];
  assert.equal(mod.createHostFetchPinChecker(() => undef)(), false, "override 显式 undefined 覆盖 → 未钉死");
});

// ── 格 5-9：降级面（行缺失/端口缺失/异常/形态非法 → false，零抛穿）──────

test("#245 格：行缺失/空行数组 → false（未钉死隐身判据源）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  assert.equal(mod.createHostFetchPinChecker(() => [row("other")])(), false);
  assert.equal(mod.createHostFetchPinChecker(() => [])(), false);
});

test("#245 格：configuration() 抛错 / 非数组 / 行形态非法 → false 不抛穿", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  assert.equal(mod.createHostFetchPinChecker(() => { throw new Error("宿主端口故障"); })(), false, "读失败按 false 降级（DR-2）");
  assert.equal(mod.createHostFetchPinChecker(() => ({ not: "rows" }))(), false, "非数组 → false");
  // 行在场但 entry/options 形态非法（畸形宿主投影）→ 不算命中，不得抛穿。
  assert.equal(mod.createHostFetchPinChecker(() => [{ inherited: { fetchProvider: PIN } }])(), false);
  assert.equal(mod.createHostFetchPinChecker(() => [{ entry: {}, inherited: { fetchProvider: PIN } }])(), false);
  assert.equal(mod.createHostFetchPinChecker(() => [null, undefined, row("web", { inherited: { fetchProvider: PIN } })])(), true, "杂项 null 行不得阻断命中行查找");
});

test("#245 格：源缺失形态（无参/ctx 无 configEditor/configuration 端口非函数）→ 恒 false", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  assert.equal(mod.createHostFetchPinChecker()(), false);
  assert.equal(mod.createHostFetchPinChecker({})(), false);
  assert.equal(mod.createHostFetchPinChecker({ configEditor: {} })(), false);
  assert.equal(mod.createHostFetchPinChecker({ configEditor: { configuration: 42 } })(), false);
});

// ── 格 10-12：注入面形态与零副作用 ──────────────────────────────────────

test("#245 格：注入面双形——configuration 函数直注 与 ctx（ctx.configEditor.configuration）", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const rows = [row("web", { override: { fetchProvider: PIN } })];
  let calls = 0;
  const configuration = () => {
    calls += 1;
    return rows;
  };
  assert.equal(mod.createHostFetchPinChecker(configuration)(), true, "函数直注形");
  assert.equal(mod.createHostFetchPinChecker({ configEditor: { configuration } })(), true, "ctx.configEditor 形");
  assert.equal(mod.createHostFetchPinChecker({ configuration })(), true, "自带 configuration 形");
  assert.equal(calls, 3, "每次判定各读一次 configuration()（live 现读，不缓存）");
});

test("#245 格：零网络零写盘——纯行数组读取，判定器不触 fetch/fs/editor 写口", async (t) => {
  const mod = await load(t);
  if (!mod) return;
  const originalFetch = globalThis.fetch;
  let accessed = [];
  const editor = {
    configuration: () => [row("web", { inherited: { fetchProvider: PIN } })],
    // 任何写口被触碰即炸（Proxy 之外的显式哨兵）。
    edit: () => accessed.push("edit"),
    save: () => accessed.push("save"),
  };
  const check = mod.createHostFetchPinChecker({ configEditor: editor });
  assert.equal(check(), true);
  assert.equal(check(), true, "重复判定稳定（同步只读）");
  assert.deepEqual(accessed, [], "零写盘（FT-003 两步显式红线：判定器不得写宿主行）");
  assert.equal(globalThis.fetch, originalFetch, "判定器不得触碰全局 fetch（零网络由构造保证）");
});
