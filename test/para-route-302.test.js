// #302 WP-D「auto 启发式路由」先红回归锁定测试（#176 纪律：测试先红后绿；本系列提交只负责写到红，
// src/parallel-route.js 落地后应全绿——任何为求绿而弱化断言的改动都违反 #176）。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-002；判定顺序与 ruleId 表为 lead 裁决冻结（Refs #302）：
//   先快速路径族逐条 simple-short→simple-site→simple-quoted→simple-url→simple-error-token→simple-nav
//   （命中即串行短路）→ 再多渠道信号族逐条 freshness→breadth→compound→crosscheck（命中即并行短路）
//   → default-serial 兜底（串行）。hits＝短路点命中 ruleId 的单元素数组。
// 契约面：src/parallel-route.js 导出 PARA_ROUTE_VERSION 与 classifyAutoRoute(query)，返回 Object.freeze 的
//   { route: "serial" | "parallel", ruleId: string, hits: string[] }；纯函数零 IO 零随机、同输入两次深度等值；
//   不改写查询（返回值无 query 字段）；非字符串入参不抛、返回 default-serial 形；英文词表匹配大小写不敏感。
// 本文件第一段＝快速路径族全矩阵（六族各正反例＋simple-short 码点 4/5 边界中英四格）＋兜底格；
// 第二段＝信号族矩阵＋中英混合＋优先级格＋纯函数性/冻结形/零查询泄漏/版本格。
// v1 有意不覆盖（lead 裁决 2026-12-15，不写断言）：locale-mismatch 信号、并行路数分级（裁决不做）。
import test from "node:test";
import assert from "node:assert/strict";

// 动态 import：当前 src/parallel-route.js 不存在——文件加载即 ERR_MODULE_NOT_FOUND，
// 这是先红的合法来源（模块即契约）；实现落地后此处解构接入真实导出，全矩阵应转绿。
const { PARA_ROUTE_VERSION, classifyAutoRoute } = await import("../src/parallel-route.js");

function label(cell) {
  return typeof cell.q === "string" ? JSON.stringify(cell.q) : `非字符串 ${typeof cell.q}`;
}

// 全矩阵循环断言（样本内联，形状 { q, expectRoute, expectRule, desc }，方便补格）：
// 决策对象逐字段等值＝route＋ruleId＋hits=[ruleId] 单元素，一并锁死 hits 形制与零多余字段（含零 query 字段）。
function checkMatrix(cells) {
  for (const cell of cells) {
    test(`#302 ${cell.desc}｜${label(cell)} → ${cell.expectRoute}/${cell.expectRule}`, () => {
      assert.deepEqual(classifyAutoRoute(cell.q), {
        route: cell.expectRoute,
        ruleId: cell.expectRule,
        hits: [cell.expectRule],
      });
    });
  }
}

// ——第一段：快速路径族六族正反例（#176 全矩阵；反例＝近似但不触发，且落到正确去向）——
const FAST_MATRIX = [
  // simple-short：trim 后码点数 ≤4 判串行（码点非字节非 UTF-16 单元）
  { q: "北京天气", desc: "simple-short 正例：中文恰 4 字＝4 码点边界内", expectRoute: "serial", expectRule: "simple-short" },
  { q: "gpt4", desc: "simple-short 正例：英文恰 4 码点边界内", expectRoute: "serial", expectRule: "simple-short" },
  { q: "  gpt4  ", desc: "simple-short 正例：首尾空白 trim 后恰 4 码点", expectRoute: "serial", expectRule: "simple-short" },
  { q: "🐍🐍🐍🐍", desc: "simple-short 正例：4 码点＝4 字符（UTF-16 为 8 单元，锁码点语义）", expectRoute: "serial", expectRule: "simple-short" },
  { q: "react", desc: "simple-short 反例：英文恰 5 码点越界不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  { q: "杭州天气好", desc: "simple-short 反例：中文恰 5 字＝5 码点越界不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // simple-site：含 site: 判串行
  { q: "site:zhihu.com 程序员 薪资 分享", desc: "simple-site 正例：含 site: 限定符", expectRoute: "serial", expectRule: "simple-site" },
  { q: "sites 域名 建站 教程", desc: "simple-site 反例：裸词 sites 无冒号不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // simple-quoted：含成对引号「"…"」或「“…”」判串行（引号集合冻结，其余括号不算）
  { q: "\"深度学习 入门\" 书单", desc: "simple-quoted 正例：成对直引号", expectRoute: "serial", expectRule: "simple-quoted" },
  { q: "“红楼梦 解读” 系列", desc: "simple-quoted 正例：成对中文弯引号", expectRoute: "serial", expectRule: "simple-quoted" },
  { q: "「红楼梦」人物关系介绍", desc: "simple-quoted 反例：「」不在冻结引号集→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // simple-url：http(s):// 开头或含 www. 判串行
  { q: "https://example.com/blog/post", desc: "simple-url 正例：https:// 开头", expectRoute: "serial", expectRule: "simple-url" },
  { q: "www.example.org 备案 查询", desc: "simple-url 正例：含 www.", expectRoute: "serial", expectRule: "simple-url" },
  { q: "example.com 域名 续费", desc: "simple-url 反例：裸域名无协议无 www. 不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  { q: "协议 http 与 https 演进", desc: "simple-url 反例：http 非开头带 :// 不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // simple-error-token：报错词（error/exception/traceback/panic 等）或 ()/:: 代码形态判串行
  { q: "error C2220 编译失败 原因", desc: "simple-error-token 正例：含报错词 error", expectRoute: "serial", expectRule: "simple-error-token" },
  { q: "panic: index out of range", desc: "simple-error-token 正例：含报错词 panic", expectRoute: "serial", expectRule: "simple-error-token" },
  { q: "std::vector 内存泄漏 分析", desc: "simple-error-token 正例：:: 代码形态", expectRoute: "serial", expectRule: "simple-error-token" },
  { q: "useState() 用法 入门", desc: "simple-error-token 正例：() 代码形态且先于表尾 simple-nav", expectRoute: "serial", expectRule: "simple-error-token" },
  { q: "npm run build 配置 webpack", desc: "simple-error-token 反例：命令串无报错词无代码形态→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // simple-nav：导航意图词（官网/官方/下载/登录/入口/首页/official/download/login 等）判串行
  { q: "微信支付 官网", desc: "simple-nav 正例：官网", expectRoute: "serial", expectRule: "simple-nav" },
  { q: "github official site", desc: "simple-nav 正例：official 大小写不敏感（site 无冒号不误触 simple-site）", expectRoute: "serial", expectRule: "simple-nav" },
  { q: "Chrome 浏览器 下载 入口", desc: "simple-nav 正例：下载＋入口", expectRoute: "serial", expectRule: "simple-nav" },
  { q: "微信 支付 流程 说明", desc: "simple-nav 反例：支付话题无导航词→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  { q: "铁路 客运 时刻表 查询", desc: "simple-nav 反例：时刻表非导航词表成员→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
];
checkMatrix(FAST_MATRIX);

// ——第一段：兜底格 default-serial（无信号普通查询＋空串/空格/非字符串不抛、返回 default-serial 形）——
const FALLBACK_MATRIX = [
  { q: "北京 故宫 开放时间", desc: "兜底格：无信号普通查询", expectRoute: "serial", expectRule: "default-serial" },
  { q: "", desc: "兜底格：空串不抛（短查询阈值含 0 码点也不得判 simple-short）", expectRoute: "serial", expectRule: "default-serial" },
  { q: "   ", desc: "兜底格：全空格不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: "\t\n  ", desc: "兜底格：制表/换行空白不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: null, desc: "兜底格：null 非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: undefined, desc: "兜底格：undefined 非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: 0, desc: "兜底格：数字 0（falsy 陷阱）非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: 123, desc: "兜底格：数字非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: {}, desc: "兜底格：对象非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
  { q: ["最新"], desc: "兜底格：数组含信号词也不做类型强转", expectRoute: "serial", expectRule: "default-serial" },
  { q: true, desc: "兜底格：布尔非字符串不抛", expectRoute: "serial", expectRule: "default-serial" },
];
checkMatrix(FALLBACK_MATRIX);

// ——第二段：多渠道信号族四族正反例（命中即并行短路；反例＝近似但不触发，落到正确去向）——
const SIGNAL_MATRIX = [
  // freshness：最新/最近/今天/昨天/本周/新闻/release/changelog/价格/price/四位年份
  { q: "最新 iPhone 评测", desc: "freshness 正例：最新", expectRoute: "parallel", expectRule: "freshness" },
  { q: "2024 考研 时间 安排", desc: "freshness 正例：四位年份", expectRoute: "parallel", expectRule: "freshness" },
  { q: "vite CHANGELOG 变更 内容", desc: "freshness 正例：changelog 大写命中（英文词表大小写不敏感）", expectRoute: "parallel", expectRule: "freshness" },
  { q: "单价 计算 公式", desc: "freshness 反例：单价≠价格不触发→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  { q: "iPhone 15 参数 配置", desc: "freshness 反例：两位数字非四位年份→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // breadth：vs/对比/推荐/排名/排行/综述/行业/有哪些/compare/best/top
  { q: "Python 对比 Java 优劣", desc: "breadth 正例：对比", expectRoute: "parallel", expectRule: "breadth" },
  { q: "best practices 微服务 落地", desc: "breadth 正例：best 大小写不敏感", expectRoute: "parallel", expectRule: "breadth" },
  { q: "适合 小学生 的 课外书 有哪些", desc: "breadth 正例：有哪些", expectRoute: "parallel", expectRule: "breadth" },
  { q: "React 与 Vue 的差异", desc: "breadth 反例：与≠vs 且无对比词→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // compound：≥2 个问号，或逗号/分号分隔 ≥3 子句
  { q: "北京 明天 限行 吗？上海 呢？", desc: "compound 正例：两枚全角问号", expectRoute: "parallel", expectRule: "compound" },
  { q: "How to tune a query? serial or parallel?", desc: "compound 正例：两枚 ASCII 问号", expectRoute: "parallel", expectRule: "compound" },
  { q: "限行 政策，外地 车牌，进京 证 办理", desc: "compound 正例：逗号分隔 3 子句", expectRoute: "parallel", expectRule: "compound" },
  { q: "系统 重启；磁盘 扩容；网络 割接", desc: "compound 正例：分号分隔 3 子句", expectRoute: "parallel", expectRule: "compound" },
  { q: "北京 天气，上海 气温", desc: "compound 反例：单逗号 2 子句不足→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  { q: "北京 今晚 下雪 吗？", desc: "compound 反例：单问号不足→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // crosscheck：核实/求证/验证/多方/交叉/verify/confirm
  { q: "求证 这条 传闻 真实性", desc: "crosscheck 正例：求证", expectRoute: "parallel", expectRule: "crosscheck" },
  { q: "Verify this claim", desc: "crosscheck 正例：Verify 首字母大写命中（大小写不敏感）", expectRoute: "parallel", expectRule: "crosscheck" },
  { q: "多方 信源 比对 该 消息", desc: "crosscheck 正例：多方（且比对≠对比不误入 breadth）", expectRoute: "parallel", expectRule: "crosscheck" },
  { q: "检查 这个 数据 来源", desc: "crosscheck 反例：检查非词表成员→无信号兜底", expectRoute: "serial", expectRule: "default-serial" },
  // 中英混合样本（按判定顺序规则断言：freshness 表序先于 breadth）
  { q: "最新 release notes 对比", desc: "中英混合格：freshness 先命中短路，breadth 不再参与", expectRoute: "parallel", expectRule: "freshness" },
];
checkMatrix(SIGNAL_MATRIX);

// ——第二段：优先级格（冻结判定顺序：快速路径族＞信号族；信号族内按表序 freshness→breadth→compound→crosscheck）——
const PRIORITY_MATRIX = [
  { q: "site:news.com 最新", desc: "优先级格：快速路径 simple-site 短路信号 freshness", expectRoute: "serial", expectRule: "simple-site" },
  { q: "最新的 手机 对比 推荐", desc: "优先级格：双信号同现表序前者胜＝freshness 前于 breadth", expectRoute: "parallel", expectRule: "freshness" },
  { q: "官网 最新 新闻 发布", desc: "优先级格：快速路径 simple-nav 短路信号 freshness", expectRoute: "serial", expectRule: "simple-nav" },
  { q: "\"RAG\" 与 \"Agent\" 对比", desc: "优先级格：快速路径 simple-quoted 短路信号 breadth", expectRoute: "serial", expectRule: "simple-quoted" },
  { q: "最新 政策 有哪些 调整，落地 细则，执行 口径？", desc: "优先级格：三信号同现表序首位 freshness 短路", expectRoute: "parallel", expectRule: "freshness" },
  { q: "iPhone 对比 小米，性能 发热，系统 流畅", desc: "优先级格：breadth 表序前于 compound 短路", expectRoute: "parallel", expectRule: "breadth" },
  { q: "核实 政策 口径，执行 细节，影响 范围", desc: "优先级格：compound 表序前于 crosscheck 短路", expectRoute: "parallel", expectRule: "compound" },
];
checkMatrix(PRIORITY_MATRIX);

// ——第二段：hits 形制格（短路点命中 ruleId 的单元素数组，三去向各一格；逐字段等值另由矩阵循环全格覆盖）——
test("#302 hits 形制：快速路径／信号／兜底三去向均为单元素 ruleId 数组", () => {
  assert.deepEqual(classifyAutoRoute("微信支付 官网").hits, ["simple-nav"]);
  assert.deepEqual(classifyAutoRoute("最新 iPhone 评测").hits, ["freshness"]);
  assert.deepEqual(classifyAutoRoute("北京 故宫 开放时间").hits, ["default-serial"]);
});

// ——第二段：纯函数确定性格（同输入两次调用深度等值，deepStrictEqual 语义）——
test("#302 纯函数确定性：同输入两次调用深度等值", () => {
  for (const q of [
    "北京天气",
    "最新 release notes 对比",
    "核实 政策 口径，执行 细节，影响 范围",
    "https://example.com/blog/post",
    "site:news.com 最新",
    "",
    null,
  ]) {
    assert.deepEqual(classifyAutoRoute(q), classifyAutoRoute(q));
  }
});

// ——第二段：冻结性格格（返回对象与其嵌套 hits 数组均 Object.isFrozen，覆盖三去向）——
test("#302 冻结形：返回对象含嵌套 hits 数组均 Object.isFrozen", () => {
  for (const q of ["微信支付 官网", "最新 iPhone 评测", "北京 故宫 开放时间"]) {
    const res = classifyAutoRoute(q);
    assert.ok(Object.isFrozen(res), "返回对象必须冻结");
    assert.ok(Array.isArray(res.hits) && Object.isFrozen(res.hits), "嵌套 hits 数组必须冻结");
  }
});

// ——第二段：零查询改写通道的可观察面（返回值不含 query 字段，键集恰为 {route, ruleId, hits}）——
test("#302 返回值零查询泄漏：无 query/q/input 字段且键集封闭", () => {
  for (const q of ["最新 iPhone 评测", "site:zhihu.com 程序员 薪资 分享", null]) {
    const res = classifyAutoRoute(q);
    assert.ok(!("query" in res) && !("q" in res) && !("input" in res), "决策对象不得回带查询词");
    assert.deepEqual(Object.keys(res).sort(), ["hits", "route", "ruleId"]);
  }
});

// ——第二段：版本格（v1 冻结面值；词表可小版本迭代但版本号先行钉死）——
test("#302 PARA_ROUTE_VERSION 冻结面值为 1", () => {
  assert.equal(typeof PARA_ROUTE_VERSION, "number");
  assert.equal(PARA_ROUTE_VERSION, 1);
});
