// 生产日志通道适配（DSH-006，Refs #114）。
// 装配点（src/index.js apply）单点把宿主 cordis `ctx.logger` 派生为内部 log 注入生产路径；
// 宿主降级形状（ctx.logger 缺席 / 形态不含分级方法）回落 NOOP_LOG，装载不抛。
//
// 内部 log 语义（contract A4/A5/A6 注入面，全程不变）：log(level, message, ...fields)，
//   level ∈ debug|info|warn|error；fields 为脱敏结构化对象（既有调用点纪律）。
// 宿主形态（@deepseek-ai/cordis logger.d.ts 实证）：LoggerService = 可调名服务
//   （ctx.logger(name) → 命名 Logger），本身与命名 Logger 均携带 error/warn/info/debug
//   `(format, ...params)` 分级方法；logger 是根上下文内置服务（Context 构造即装配，
//   子上下文原型继承可达），不经 inject 名单解析——故本适配只做能力探测，不改 inject 声明。
//
// 脱敏红线（CFG-003 + DSH-006；违规 = 阻断性缺陷）：进入宿主通道的每个字符串先过
// sanitizeLogText——代理 URL userinfo → 仅 `scheme://host`（endpointOf 语义）；带查询/片段
// 的原始 URL → 剥除 query/fragment（pacSourceOf 语义）；解析失败的 URL 形态与裸 `user:pass@host`
// → 占位符。凭据解析值与引用名不入日志由各调用点既有纪律保证（POOL-006 序号归因），
// 本面是最后一道形态闸，不替代源侧纪律。日志投递失败不得中断搜索 / fetch 路径（吞异常）。

import { WARN_SAFE_CODES } from "./constants.js";

/** 无操作日志（降级宿主形状回落；亦为单测显式静音面）。 */
export const NOOP_LOG = () => {};

/** 内部 log 的合法分级（与宿主 LoggerService 分级同名同序）。 */
const LEVELS = new Set(["debug", "info", "warn", "error"]);

/** 脱敏置换占位（内部面措辞，非用户可见文案，NAM-001 清单外）。 */
const REDACTED_URL = "[URL已脱敏]";

/** URL 形态 token（scheme://... 到下一个空白/引号/闭合符）。 */
const URL_SHAPE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>）)】\]，。；、]+/gi;

/** 裸凭据端点形态（无 scheme 的 `user:pass@host…`，assertNoCredentialUserinfo 同族）。 */
const BARE_USERINFO = /(^|[\s"'(（【=<<])[\w.~%+-]+:[^\s"'()）】@]+@\S+/g;

/**
 * 字符串级脱敏（宿主通道前的最后一道形态闸）。
 * 无 `://` 且无 `@` 的文本原样返回（快速路径；内部消息多为固定脱敏文案）。
 */
export function sanitizeLogText(text) {
  if (typeof text !== "string") return text;
  if (!text.includes("://") && !text.includes("@")) return text;
  let out = text;
  if (out.includes("://")) {
    out = out.replace(URL_SHAPE, (raw) => {
      try {
        const u = new URL(raw);
        if (u.username || u.password) return `${u.protocol}//${u.host}`; // endpointOf 语义：仅端点
        if (u.search || u.hash) return `${u.origin}${u.pathname}`; // pacSourceOf 语义：无 query/片段
        return raw; // 干净 URL（无凭据无查询）原样，保持可操作性
      } catch {
        return REDACTED_URL; // 解析失败 = 形态不可信，整体置换
      }
    });
  }
  if (out.includes("@")) {
    out = out.replace(BARE_USERINFO, "$1" + REDACTED_URL);
  }
  return out;
}

/** 递归脱敏深度上限与循环防护（日志面负载本就是小结构化对象；超限置换占位不深挖）。 */
const MAX_DEPTH = 6;
const SKIPPED_DEEP = "[深结构已略]";
const SKIPPED_CYCLE = "[循环引用已略]";

function isPlainish(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** 单个日志实参脱敏（字符串净化；纯对象/数组递归；Error 与其他类实例原样交宿主格式化）。 */
function sanitizeArg(value, depth, seen) {
  if (typeof value === "string") return sanitizeLogText(value);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Error) return value;
  if (depth >= MAX_DEPTH) return SKIPPED_DEEP;
  if (seen.has(value)) return SKIPPED_CYCLE;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeArg(v, depth + 1, seen));
  }
  if (isPlainish(value)) {
    const out = {};
    for (const key of Object.keys(value)) out[key] = sanitizeArg(value[key], depth + 1, seen);
    return out;
  }
  return value; // 类实例/函数/符号：宿主 exporter 自行格式化（调用点纪律保证无秘密）
}

/**
 * 能力探测宿主分级面：命名 Logger 优先（宿主内置 `ctx.logger(name)` → 带名字元数据），
 * 调用失败或形态不符则直接用 `ctx.logger` 本身；两者都取不到任何分级方法 → null（降级形状）。
 */
function resolveHostLogger(svc, name) {
  if (!svc || (typeof svc !== "object" && typeof svc !== "function")) return null;
  let target = svc;
  if (typeof svc === "function") {
    try {
      const named = svc(name);
      if (named && (typeof named === "object" || typeof named === "function")) target = named;
    } catch {
      target = svc; // 命名面不可用：服务本身仍可能带分级方法
    }
  }
  const pick = (level) => {
    const fn = target?.[level];
    return typeof fn === "function" ? fn.bind(target) : null;
  };
  for (const level of LEVELS) {
    if (pick(level)) return pick;
  }
  return null;
}

/**
 * 从 cordis 上下文派生生产 log（DSH-006）。
 * @param {any} ctx 宿主上下文（能力探测，不要求 inject 声明 logger）
 * @param {{ name?: string }} [opts] 命名 Logger 名（默认内部标识 `search-chain`，NAM-002：标识符原样）
 * @returns {(level: string, message: string, ...fields: any[]) => void} 脱敏适配 log；降级形状 = NOOP_LOG
 */
export function deriveHostLog(ctx, { name = "search-chain" } = {}) {
  const pick = resolveHostLogger(ctx?.logger, name);
  if (!pick) return NOOP_LOG;
  return (level, message, ...rest) => {
    try {
      const fn = pick(LEVELS.has(level) ? level : "info"); // 未知级并入 info，事件不静默丢失
      if (!fn) return; // 该级缺失：宿主命名面无此方法，事件丢弃但不阻路径
      fn(message === undefined ? undefined : sanitizeArg(message, 0, new Set()),
        ...rest.map((r) => sanitizeArg(r, 0, new Set())));
    } catch {
      // 日志失败不阻路径（宿主 exporter 异常 / 只读面 / 卸载竞态）。
    }
  };
}

/**
 * 搜索留底失败降级告警（SRH-007，Refs #218）：复用白名单闸过滤 err.code 后经 log("warn", ...) 上报，
 * 取码异常与日志调用异常均静默吞掉。
 */
export function warnSearchLogFailure(log, phase, err) {
  let safeCode;
  try {
    const code = err?.code;
    if (typeof code === "string" && WARN_SAFE_CODES.has(code)) {
      safeCode = code;
    }
  } catch {
    safeCode = undefined;
  }
  try {
    log?.("warn", "搜索留底失败", { phase, ...(safeCode ? { code: safeCode } : {}) });
  } catch {
    // 忽略 log 自身抛出的异常，防止二次异常或递归
  }
}
