// #336 client-entry 同页重复求值回归钉（先红后绿；Refs #336，规格草案 DSH-007）
//
// 缺陷实证（GitHub Issue #336）：src/client-entry.js 是宿主以经典脚本（<script src>）求值的
// 自注册产物，顶层声明约 104 个 const/let/function。经典脚本顶层词法声明落在页面全局词法环境
// 且页面存活期间不可清除——同页第二次求值本包脚本（升级页内同步、停用再启用、内容有变的重装）
// 时，V8 声明实例化直接抛 SyntaxError: Identifier '<X>' has already been declared，末尾的
// __ModuleLoader__.load 注册语句执行不到；宿主 loader 只等 load 事件（求值期异常走
// window.onerror，不触发 script error 事件），于是报「loaded without registering "dsh-fleetseek"」。
//
// 本测试用 node:vm 以经典脚本语义（vm.runInContext 求值源码文本，非 ESM import——ESM 模块
// 作用域天然不落全局词法环境，import 面测不到本缺陷）钉三格：
//   ① 单跑格：fresh 上下文跑一遍 → 恰注册一条且 id = 包名（装载基本面，修复前后均绿；
//      红则说明修复破坏了自注册本身）。
//   ② 双跑格（核心钉）：同一上下文对同一源码先后求值两遍（模拟宿主同页二次装载）→ 两遍
//      各注册一次。修复前 run2 必红（SyntaxError: Identifier … already declared）。
//   ③ 全局零污染负扫格：两次求值后，context 全局对象上因脚本新增的可枚举自有属性集为空。
//      修复前必红：顶层 function 声明（makeUniqueGlobalProxyRef）在经典脚本下创建全局对象
//      属性；任何顶层 var/window 写入泄漏同形显形。顶层 const/let 的「全局词法绑定残留」
//      形态不显形于自有属性，由 ② 的 run2 撞名红锁定——两格合起来封死「向全局泄漏名字」
//      的一切形态（修复方式 = 全部顶层声明封入 IIFE，见文件头「约束」块 #336 条）。
//
// window 替身形态沿用 test/settings-client-wire.test.js 的装载面（load 记录 registrations，
// loader 真实面 mode/pendingQueue/load/create，[M2]）；navigator/crypto 给最小替身。
// 修复前红态实证（Node v26.13.0 本机）：run1 注册成功、run2 抛
// SyntaxError: Identifier 'SEARCH_LOG_KIND_SEARCH_BADGE_STYLE' has already been declared。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("../src/client-entry.js", import.meta.url), "utf8");
const PACKAGE_ID = "dsh-fleetseek";

/**
 * 宿主页面环境替身：globalThis === window === backing store；__ModuleLoader__ 替身记录
 * registrations。每次调用给全新上下文（vm.createContext 不可逆，双跑必须共用同一 context）。
 */
function makePage() {
  const g = {};
  g.window = g;
  g.globalThis = g;
  const registrations = [];
  g.__ModuleLoader__ = {
    mode: "queue",
    load: (reg) => {
      registrations.push(reg);
    },
  };
  g.navigator = { platform: "MacIntel" };
  g.crypto = globalThis.crypto;
  const context = vm.createContext(g);
  return { g, context, registrations };
}

/** 经典脚本语义求值一遍（宿主 <script src> 装载面的 vm 等价物）。 */
function evaluate(page) {
  vm.runInContext(SRC, page.context, { filename: "src/client-entry.js" });
}

test("①单跑格：fresh 上下文经典脚本求值一遍 → load 恰 1 次、id=包名、factory 为函数（装载基本面，Refs #336）", () => {
  const page = makePage();
  evaluate(page); // 修复前后都不得抛：求值期异常 = 注册缺席（宿主报 loaded without registering）
  assert.equal(page.registrations.length, 1, `load 须恰 1 次；现 ${page.registrations.length} 次`);
  assert.equal(page.registrations[0].id, PACKAGE_ID, `load 注册 id 恒 = 包名（[M3]）`);
  assert.equal(typeof page.registrations[0].factory, "function", "注册 factory 须为函数（[M1] 产物面在场）");
});

test("②双跑格（核心钉）：同一上下文先后求值两遍（同页重复装载）→ 两遍各注册一次；修复前 run2 红 SyntaxError Identifier already declared（Refs #336）", () => {
  const page = makePage();
  try {
    evaluate(page);
  } catch (e) {
    assert.fail(`run1 不得抛：${e && e.stack}`);
  }
  assert.equal(page.registrations.length, 1, `run1 后须恰注册 1 次；现 ${page.registrations.length} 次`);
  try {
    evaluate(page);
  } catch (e) {
    assert.fail(
      "run2（同页第二次求值）不得抛——顶层声明残留于全局词法环境时，run2 在声明实例化即抛 " +
        `SyntaxError: Identifier … has already been declared，注册语句执行不到（#336 缺陷本体）：` +
        `${e && e.name}: ${e && e.message}`,
    );
  }
  assert.equal(
    page.registrations.length,
    2,
    `两遍各注册一次 → 恰 2 次；现 ${page.registrations.length} 次（升级页内同步/停用再启用/内容有变重装都走此路）`,
  );
  assert.deepEqual(
    page.registrations.map((r) => r.id),
    [PACKAGE_ID, PACKAGE_ID],
    "两遍注册 id 均 = 包名",
  );
});

test("③全局零污染负扫格：两次求值后 context 全局对象新增可枚举自有属性 = 空集（顶层 var/function/写入任何泄漏形态都该红，Refs #336）", () => {
  const page = makePage();
  const before = new Set(Object.keys(page.g));
  // 求值异常不在本格判（属 ② 的核心钉）；本格独立钉「零全局对象写入」——修复前 run2 的
  // SyntaxError 不得让本格借异常跳过扫描变绿，故异常只记录、扫描照做，两断言两格各司其职。
  const evalErrors = [];
  for (let i = 1; i <= 2; i++) {
    try {
      evaluate(page);
    } catch (e) {
      evalErrors.push(`run${i}: ${e && e.name}: ${e && e.message}`);
    }
  }
  const leaked = Object.keys(page.g).filter((k) => !before.has(k));
  assert.deepEqual(
    leaked,
    [],
    "脚本不得向全局对象写入任何名字（#336：顶层零声明——除装载链自注册闭包外，全局对象与" +
      `全局词法环境均不得新增绑定；词法绑定形态由 ② 封死）。泄漏名：${JSON.stringify(leaked)}`,
  );
  assert.deepEqual(evalErrors, [], `两遍求值零异常（异常格详见 ②）：${JSON.stringify(evalErrors)}`);
});
