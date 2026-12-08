// #246（#221，DR-5/DR-6）Tavily Extract 适配层——FT-009 第四扩展物之一。
// 职责边界：只承载 Tavily 线协议（请求构造 + 响应 → 通用提取结果面
// { finalUrl, pageStatus, content, hops }）；编排/预算/abort/SSRF 回报闸全部留在 chain（厂商无关）。
// 真源漂移注（DR-5，0.4.0 实机核对）：
//   ① 正常响应无 response_code 字段——pageStatus=undefined，FT-008 statusCode 回落提取商自身 HTTP 状态；
//   ② results[].url 常为请求 URL 回显——回报闸照常逐条过闸（同值重过闸，零豁免逻辑）；
//   ③ 页面 4xx 时该 URL 出现在 failed_results（整体仍 HTTP 200）——命中 = 条目失败（非空正文成功）。
import { ENTRY_CODES } from "../../constants.js";
import { EntryFailure } from "./entry-failure.js";

/** 提取商端点（OQ-O3；与 main 链内常量同值，抽入适配层单点）。 */
export const ENDPOINT = "https://api.tavily.com/extract";

/**
 * 请求构造（与 main 链内联形态逐字节一致）：POST { urls: [url] } + Bearer key。
 * @returns {{ url: string, method: string, headers: Record<string,string>, body: string }}
 */
export function buildRequest(entry, url, key) {
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  return { url: ENDPOINT, method: "POST", headers, body: JSON.stringify({ urls: [url] }) };
}

/**
 * 响应 → 通用提取结果面。requestedUrl 用于 failed_results 命中判定（DR-5③）。
 * 失败以 EntryFailure 抛出（链 catch = 既有降级面）；成功返回：
 *   finalUrl = results[0].url（缺/非字符串 → undefined，P0⑥ 协议违例由 chain 统一裁决——消息单点）；
 *   pageStatus = results[0].response_code（仅有限数字；真实世界恒缺省 → undefined）；
 *   content = raw_content（空字符串 = 成功提取空正文，官方语义，非失败）；
 *   hops = redirect_hops 字符串面（缺省 → []）。
 */
export function mapResponse(parsed, requestedUrl) {
  const failed = Array.isArray(parsed?.failed_results) ? parsed.failed_results : [];
  if (failed.some((f) => f !== null && typeof f === "object" && f.url === requestedUrl)) {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报该 URL 提取失败（failed_results）");
  }
  // #260 记录（#249 T3）：下恒取 results[0] 依据=链恒单 URL 出站（buildRequest urls:[url]）；
  // 批量多 URL 为协议外形态不消费——若未来做批量提取需按 requestedUrl 定位结果项（适配复评交 lead）。
  const item = Array.isArray(parsed?.results) ? parsed.results[0] : undefined;
  if (item === undefined || item === null || typeof item !== "object") {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商响应缺少 results 条目");
  }
  return {
    finalUrl: typeof item.url === "string" ? item.url : undefined,
    pageStatus: Number.isFinite(item.response_code) ? item.response_code : undefined,
    content: typeof item.raw_content === "string" ? item.raw_content : "",
    hops: Array.isArray(item.redirect_hops) ? item.redirect_hops.filter((h) => typeof h === "string") : [],
  };
}
