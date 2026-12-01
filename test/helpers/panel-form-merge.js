// #175 条目4（Refs #175）：merge()/mergeEntry 测试等价面——自 src/client-entry.js 生产契约面
// 摘除后逐字复刻于此。存在理由：settings-panel-v02 的 SET-003 toOps 编码格（重排/字段级 diff/
// D-1 残留剥离）以「表单→合并目标文档」为脚手架喂 toOps；合并语义本身由这些格钉固，语义零漂移。
// 警示（删除生产面的同一理由，勿在此复活）：本面「未知键与既有 apiKey 原样保留（merged 面）」
// 与 constants.js SECRET_KEY_CLOSURE 明文闭集单一事实源相悖——仅测试可见；只准剥表单侧明文
// （SECRET_FIELD 跳键），base 残留 apiKey 的存续是 toOps 字段级 diff（D-1 代价格）的被测对象，
// 严禁再接入生产写路（生产剥离权威唯一：stripSecrets/secretClosureCleanupOps）。
import { clone } from "./settings-panel-v02.js";

const SECRET_FIELD = /^(apikey|api_key|key|secret|token|password|auth|authorization)$/i;
const MANAGED_ENTRY_KEYS = ["id", "type", "name", "enabled", "credentialRef", "credentialRefs", "proxyPin"];
const MANAGED_TOP_KEYS = ["useOfficialDeepSeekSearch", "timeoutMs"];

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function mergeEntry(prior, formEntry) {
  if (!isPlainObject(formEntry)) return formEntry; // 非对象原样交写闸拒绝
  const saved = typeof formEntry.id === "string" ? prior.get(formEntry.id) : undefined;
  // 草稿包含 effective entry 的完整配置，写 user 层时须 materialize base 条目；
  // 仍保留 user 原有 secret/未知字段，再由草稿中的受支持值覆盖。
  const next = saved ? { ...saved } : {};
  for (const [k, value] of Object.entries(formEntry)) {
    if (SECRET_FIELD.test(k)) continue;
    if (MANAGED_ENTRY_KEYS.includes(k) || k === "proxy" || ["string", "number", "boolean"].includes(typeof value)) {
      next[k] = value;
    }
  }
  if (next.credentialRef === "") delete next.credentialRef;
  return next;
}

/** 合并：表单管理字段覆盖 current；未知键与既有 apiKey 原样保留（merged 面）；表单明文字段忽略。 */
export function merge(form, current) {
  const base = isPlainObject(current) ? current : {};
  const f = isPlainObject(form) ? form : {};
  const out = { ...base };
  if (f.entries !== undefined) {
    if (Array.isArray(f.entries)) {
      const prior = new Map();
      if (Array.isArray(base.entries)) {
        for (const e of base.entries) if (isPlainObject(e) && typeof e.id === "string") prior.set(e.id, e);
      }
      out.entries = f.entries.map((fe) => mergeEntry(prior, fe));
    } else {
      out.entries = f.entries; // 非数组原样交写闸
    }
  }
  for (const k of MANAGED_TOP_KEYS) {
    if (f[k] !== undefined) out[k] = f[k];
  }
  return out;
}

export { clone };
