// #246（#221，DR-1/DR-2/DR-6）Firecrawl Scrape 适配层——FT-009 第四扩展物之二（新增提取商）。
// 职责边界同 tavily-extract.js：只承载 Firecrawl v2 线协议；编排/预算/abort/SSRF 回报闸留 chain。
// 凭据：FIRECRAWL_API_KEY（constants.js FETCH_KEY_ENV_BY_TYPE，与未来 firecrawl 搜索类型共 key，
// DR-2 零新命名空间）。计费：1 credit/页，额度耗尽 = HTTP 402（链状态归类层 → ENTRY_QUOTA）。
import { ENTRY_CODES } from "../../constants.js";
import { EntryFailure } from "./entry-failure.js";

/** 提取商端点（v2 scrape；响应 metadata 仅含最终地址，无逐跳回报——hops 恒 []，终址单跳全闸）。 */
export const ENDPOINT = "https://api.firecrawl.dev/v2/scrape";

/** 请求构造：POST { url, formats: ["markdown"] } + Bearer key。 */
export function buildRequest(entry, url, key) {
  const headers = { "content-type": "application/json" };
  if (key) headers.authorization = `Bearer ${key}`;
  return { url: ENDPOINT, method: "POST", headers, body: JSON.stringify({ url, formats: ["markdown"] }) };
}

const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * 响应 → 通用提取结果面（成功 HTTP 2xx 面上）。失败以 EntryFailure 抛出：
 *   success=false 或 data.error 在场 = 提取商自报抓取失败（BAD_RESPONSE 族；vendor 错误文本
 *   零透传——可能含 URL/查询段，CFG-003 脱敏纪律）；
 *   data 缺失 = 响应形状违例（BAD_RESPONSE）。
 * 输出面：
 *   finalUrl = data.metadata.url（抓取重定向后的最终落点，FT-005 必备——缺/空由 chain 统一
 *   P0⑥ 协议违例拒绝；sourceURL 仅为原始请求回显，不消费零透传——含日志面，回报链单源终址）；
 *   pageStatus = data.metadata.statusCode（Firecrawl 有页面码语义 → FT-008 statusCode 优先采用；
 *   缺失回落提取商自身 HTTP 状态由 chain 兜底）；
 *   content = data.markdown（非字符串 → 空正文）。
 */
export function mapResponse(parsed) {
  if (parsed?.success === false) {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报抓取失败（success=false）");
  }
  const data = isPlain(parsed?.data) ? parsed.data : undefined;
  if (data === undefined) {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商响应缺少 data 条目");
  }
  if (data.error !== undefined && data.error !== null && data.error !== "") {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报抓取失败（data.error）");
  }
  const meta = isPlain(data.metadata) ? data.metadata : {};
  return {
    finalUrl: typeof meta.url === "string" ? meta.url : undefined,
    pageStatus: Number.isFinite(meta.statusCode) ? meta.statusCode : undefined,
    content: typeof data.markdown === "string" ? data.markdown : "",
    hops: [],
  };
}
