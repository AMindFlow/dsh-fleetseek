// #87 官方兜底腿（D-FT3，Refs #87）。
// lead PR #104 评论#3 批准形态：以精确版本 dependency 安装宿主发布线同包的官方 provider，
// 兜底腿 = 构造宿主公开类 HttpFetchProvider（@deepseek-ai/dsh-web-fetch-http 0.0.1-rc.5），
// 限额/同源重定向/UA/正文限界/超时语义全部随宿主类——本文件只剩薄包装：
//   - 超时取剩余 FB-003 预算（每次调用以剩余毫秒构造 limits.timeoutMs，官方默认 30s 为上限）；
//   - 宿主取消 signal 透传（宿主类经 deadline 组合外部 signal）；
//   - 宿主类 WebError 统一转 OfficialLegError（码直通；含 URL 形态的文案退化为短文本——
//     泄漏红线：官方类个别文案携带 URL 原文，包装层一律不并入）。
// key 零渲染零日志：腿不接触凭据（鉴权只发生在链侧条目头）。
import { HttpFetchProvider } from "@deepseek-ai/dsh-web-fetch-http";
import { WEB_CODES } from "../constants.js";

/** 官方限额（宿主类 Config 缺省值：2048/5e6/1e5/3e4/5 + 产品 UA 缺省）。 */
const OFFICIAL_LIMITS = Object.freeze({
  maxUrlLength: 2048,
  maxResponseBytes: 5_000_000,
  maxBodyChars: 100_000,
  timeoutMs: 30_000,
  maxRedirects: 5,
  userAgent: "deepseek-harness/0.0.1 (+https://github.com/deepseek-ai)",
});

export class OfficialLegError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.details = { attempts: [] };
  }
}

/**
 * 执行一次官方腿抓取（宿主 HttpFetchProvider 公开类，D-FT3 复用不复刻）。
 * @param {string} url
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<{url:string,statusCode:number,body:{kind:string,content:string},truncated:boolean}>}
 */
export async function officialFetch(url, { timeoutMs, signal } = {}) {
  // FB-003 预算联动：腿超时 = 当时剩余预算（封顶官方 30s 缺省；下限 1ms，Node 定时器口径）。
  const clamped = Math.max(1, Math.min(OFFICIAL_LIMITS.timeoutMs, Number.isFinite(timeoutMs) ? timeoutMs : OFFICIAL_LIMITS.timeoutMs));
  const provider = new HttpFetchProvider({ ...OFFICIAL_LIMITS, timeoutMs: clamped });
  try {
    // statusCode 为结果非异常（官方同形）：网络失败/超时/取消/形态政策由宿主类抛 WebError 带码。
    return await provider.fetch({ url }, signal);
  } catch (err) {
    const hostCode = typeof err?.code === "string" ? err.code : WEB_CODES.PROVIDER_ERROR;
    // 泄漏红线：宿主类个别文案含 URL 原文（invalid URL: … / cross-origin redirect to … origin）——
    // 含 URL 形态的消息一律退化为短文本；key 面不受影响（腿不接触凭据）。
    const raw = String(err?.message ?? err);
    const safe = /https?:\/\//i.test(raw) ? "web fetch failed" : raw.slice(0, 200);
    throw new OfficialLegError(hostCode, safe);
  }
}
