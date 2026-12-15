// #302 WP-D「auto 启发式路由」纯函数模块——PARA-002 规则表单源实现。
// 规格单一来源：docs/specs/draft/parallel-search.md PARA-002；契约冻结面：test/para-route-302.test.js
// （#176 先红锁定全矩阵）。纪律：零 IO、零网络、零随机、不改写查询串（SRH-002 留底语义）；
// 非字符串入参不抛、落 default-serial；返回 Object.freeze 的 { route, ruleId, hits }，
// hits＝短路点命中 ruleId 的单元素冻结数组，键集封闭（无 query/q/input 回带）。
// 判定顺序＝快速路径族六条逐条（命中即 serial 短路）→ 信号族四条逐条（命中即 parallel 短路，
// 表序 freshness→breadth→compound→crosscheck）→ default-serial 兜底（auto 缺省取保守侧＝现行串行，省用量）。

/** 决策对象形制版本（v1 冻结面值；词表允许小版本迭代，版本号先行钉死）。 */
export const PARA_ROUTE_VERSION = 1;

/** simple-short 阈值：trim 后码点数 ≤4。码点语义（[...str].length，非 UTF-16 单元非字节）；
 *  0 码点（空串/全空格）不判 simple-short，落兜底——测试兜底格钉死。 */
const SHORT_MAX_CODE_POINTS = 4;

// ——词表常量（模块内冻结、不进配置键——PARA-002「方向词表为模块内常量，允许小版本迭代」）——
// 英文词匹配大小写不敏感，且以词边界 \b 防子串误触（如 top⊂laptop、vs⊂vscode 一类灰区）；
// 中文词为子串匹配（「比对」不含「对比」、「单价」不含「价格」等形近灰区由测试反例格钉死）。

/** simple-error-token 报错词族（另有 ()/:: 代码形态，见 matchSimpleErrorToken）。 */
const ERROR_TOKENS = Object.freeze(["error", "exception", "traceback", "panic"]);

/** simple-nav 导航意图词族。 */
const NAV_TOKENS = Object.freeze(["官网", "官方", "下载", "登录", "入口", "首页", "official", "download", "login"]);

/** freshness 时效词族（另含四位年份正则，见 matchFreshness）。 */
const FRESHNESS_TOKENS = Object.freeze(["最新", "最近", "今天", "昨天", "本周", "新闻", "价格", "release", "changelog", "price"]);

/** breadth 对比与广度词族。 */
const BREADTH_TOKENS = Object.freeze(["对比", "推荐", "排名", "排行", "综述", "行业", "有哪些", "vs", "compare", "best", "top"]);

/** crosscheck 交叉验证词族。 */
const CROSSCHECK_TOKENS = Object.freeze(["核实", "求证", "验证", "多方", "交叉", "verify", "confirm"]);

/** simple-site 限定符（含冒号才算；裸词 sites 不触发——测试反例格钉死）。 */
const SITE_QUALIFIER_RE = /site:/i;
/** simple-url 协议开头形态。 */
const URL_PREFIX_RE = /^https?:\/\//i;
/** simple-url www. 形态（裸域名 example.com 不触发——测试反例格钉死）。 */
const WWW_RE = /www\./i;
/** freshness 四位年份（前后不得邻接数字：iPhone 15 等短数字串不触发——测试反例格钉死）。 */
const YEAR_RE = /(?<!\d)\d{4}(?!\d)/;
/** compound 问号计数（全角＋半角）。 */
const QUESTION_MARK_RE = /[?？]/g;
/** compound 子句分隔符（全角逗号/分号＋半角逗号/分号）。 */
const CLAUSE_SEPARATOR_RE = /[，,；;]/;

/**
 * 词表编译：纯 ASCII 字母词编成词边界正则（大小写不敏感），其余（中文词）保留子串匹配。
 * 模块加载期一次性编译，运行期纯查表——零 IO 零随机的确定性面不受影响。
 */
function compileTokenList(tokens) {
  return Object.freeze(
    tokens.map((token) => ({
      token,
      pattern: /^[A-Za-z]+$/.test(token) ? new RegExp(`\\b${token}\\b`, "i") : null,
    })),
  );
}

const COMPILED_ERROR_TOKENS = compileTokenList(ERROR_TOKENS);
const COMPILED_NAV_TOKENS = compileTokenList(NAV_TOKENS);
const COMPILED_FRESHNESS_TOKENS = compileTokenList(FRESHNESS_TOKENS);
const COMPILED_BREADTH_TOKENS = compileTokenList(BREADTH_TOKENS);
const COMPILED_CROSSCHECK_TOKENS = compileTokenList(CROSSCHECK_TOKENS);

function hitAnyToken(text, compiledTokens) {
  return compiledTokens.some(({ token, pattern }) => (pattern ? pattern.test(text) : text.includes(token)));
}

// ——快速路径族匹配器（入参＝trim 后查询串；命中即 serial 短路）——

/** 极短查询：trim 后码点数 1..4（0 码点放行至兜底，不得判短）。 */
function matchSimpleShort(text) {
  if (text.length === 0) return false;
  return [...text].length <= SHORT_MAX_CODE_POINTS;
}

/** site: 限定符。 */
function matchSimpleSite(text) {
  return SITE_QUALIFIER_RE.test(text);
}

/** 成对引号：直引号 "…" 出现 ≥2 枚，或中文弯引号 “…” 成对。引号集合冻结——「」不算（测试反例格钉死）。 */
function matchSimpleQuoted(text) {
  const straightQuotes = text.match(/"/g);
  if (straightQuotes !== null && straightQuotes.length >= 2) return true;
  return text.includes("“") && text.includes("”");
}

/** URL 形态：http(s):// 开头（http 居中含 http 字样不触发——测试反例格钉死）或含 www.。 */
function matchSimpleUrl(text) {
  return URL_PREFIX_RE.test(text) || WWW_RE.test(text);
}

/** 报错串/代码标识符形态：报错词命中，或 ()/:: 代码形态。 */
function matchSimpleErrorToken(text) {
  if (hitAnyToken(text, COMPILED_ERROR_TOKENS)) return true;
  return text.includes("()") || text.includes("::");
}

/** 导航式查询：导航意图词命中。 */
function matchSimpleNav(text) {
  return hitAnyToken(text, COMPILED_NAV_TOKENS);
}

// ——多渠道信号族匹配器（命中即 parallel 短路；表序即优先级）——

/** 时效信号：时效词命中，或独立四位年份。 */
function matchFreshness(text) {
  if (hitAnyToken(text, COMPILED_FRESHNESS_TOKENS)) return true;
  return YEAR_RE.test(text);
}

/** 对比与广度信号。 */
function matchBreadth(text) {
  return hitAnyToken(text, COMPILED_BREADTH_TOKENS);
}

/** 复合多问：问号（全角/半角）≥2 枚，或逗号/分号分隔 ≥3 个非空子句（单逗号 2 子句、单问号不触发——测试反例格钉死）。 */
function matchCompound(text) {
  const questionMarks = text.match(QUESTION_MARK_RE);
  if (questionMarks !== null && questionMarks.length >= 2) return true;
  const clauses = text.split(CLAUSE_SEPARATOR_RE).filter((part) => part.trim().length > 0);
  return clauses.length >= 3;
}

/** 交叉验证信号。 */
function matchCrosscheck(text) {
  return hitAnyToken(text, COMPILED_CROSSCHECK_TOKENS);
}

// ——规则表（数组序＝判定序，冻结防运行期改写；命中即短路）——

const FAST_PATH_RULES = Object.freeze([
  { ruleId: "simple-short", route: "serial", match: matchSimpleShort },
  { ruleId: "simple-site", route: "serial", match: matchSimpleSite },
  { ruleId: "simple-quoted", route: "serial", match: matchSimpleQuoted },
  { ruleId: "simple-url", route: "serial", match: matchSimpleUrl },
  { ruleId: "simple-error-token", route: "serial", match: matchSimpleErrorToken },
  { ruleId: "simple-nav", route: "serial", match: matchSimpleNav },
]);

const SIGNAL_RULES = Object.freeze([
  { ruleId: "freshness", route: "parallel", match: matchFreshness },
  { ruleId: "breadth", route: "parallel", match: matchBreadth },
  { ruleId: "compound", route: "parallel", match: matchCompound },
  { ruleId: "crosscheck", route: "parallel", match: matchCrosscheck },
]);

/** 决策对象：冻结 { route, ruleId, hits }，hits＝[ruleId] 单元素冻结数组；键集封闭，零查询回带。 */
function decision(route, ruleId) {
  return Object.freeze({ route, ruleId, hits: Object.freeze([ruleId]) });
}

/**
 * auto 启发式路由判定（PARA-002 纯函数）。
 * @param {unknown} query 用户查询串；非字符串不抛、直接落 default-serial（不做类型强转）。
 * @returns {{ route: "serial" | "parallel", ruleId: string, hits: string[] }} 冻结决策对象。
 */
export function classifyAutoRoute(query) {
  if (typeof query !== "string") return decision("serial", "default-serial");
  const text = query.trim();
  for (const rule of FAST_PATH_RULES) {
    if (rule.match(text)) return decision(rule.route, rule.ruleId);
  }
  for (const rule of SIGNAL_RULES) {
    if (rule.match(text)) return decision(rule.route, rule.ruleId);
  }
  return decision("serial", "default-serial");
}