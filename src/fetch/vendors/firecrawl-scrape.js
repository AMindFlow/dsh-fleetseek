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

// FC-002（#246）：2xx 面 success=false 的 error 文案命中额度/限流语汇时按 FB-005 归类
//（额度类终态含 402 同判据）；只作归类判据，vendor 原文零透传。
const QUOTA_TEXT_RE = /quota|credit|billing|insufficient|payment|额度|余额/i;
const RATE_TEXT_RE = /rate.?limit|too many|throttl|限流|频繁/i;

/**
 * 响应 → 通用提取结果面（成功 HTTP 2xx 面上）。失败以 EntryFailure 抛出（FC-002）：
 *   success=false = 提取商自报抓取失败——error 文案命中额度/限流语汇 → 对应 FB-005 归类码，
 *   否则 BAD_RESPONSE 族；vendor 错误文本零透传（可能含 URL/查询段，CFG-003 脱敏纪律）；
 *   data 缺失 = 响应形状违例（BAD_RESPONSE）。
 * 输出面：
 *   finalUrl = data.metadata.url（抓取重定向后的最终落点，FT-005/FC-002 必备回报源——缺/空 =
 *   协议违例由 chain 统一 P0⑥ 拒；sourceURL 仅原始请求回显，仅供对账诊断，禁顶替终址零透传）；
 *   pageStatus = data.statusCode（FC-002 页面 HTTP 状态位；「非 2xx 是结果」：页面 404 带正文
 *   = 整体成功解析，404 进结果；缺失回落提取商自身 HTTP 状态由 chain 兜底）；
 *   content = data.markdown（非字符串 → 空正文）。
 */
export function mapResponse(parsed) {
  if (parsed?.success === false) {
    const text = typeof parsed.error === "string" ? parsed.error : "";
    // 归类判据读文案、reason 输出自有文案——vendor 原文零透传（CFG-003 脱敏）。
    if (QUOTA_TEXT_RE.test(text)) throw new EntryFailure(ENTRY_CODES.QUOTA, "提取商回报额度不足（success=false 面）");
    if (RATE_TEXT_RE.test(text)) {
      throw new EntryFailure(ENTRY_CODES.RATE_LIMITED, "提取商回报限流（success=false 面）");
    }
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报抓取失败（success=false）");
  }
  const data = isPlain(parsed?.data) ? parsed.data : undefined;
  if (data === undefined) {
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商响应缺少 data 条目");
  }
  if (data.error !== undefined && data.error !== null && data.error !== "") {
    const text = typeof data.error === "string" ? data.error : String(data.error);
    if (QUOTA_TEXT_RE.test(text)) throw new EntryFailure(ENTRY_CODES.QUOTA, "提取商回报额度不足（data.error 面）");
    if (RATE_TEXT_RE.test(text)) {
      throw new EntryFailure(ENTRY_CODES.RATE_LIMITED, "提取商回报限流（data.error 面）");
    }
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报抓取失败（data.error）");
  }
  const meta = isPlain(data.metadata) ? data.metadata : {};
  const markdown = typeof data.markdown === "string" ? data.markdown.trim() : "";
  if (markdown === "") {
    // FC-002（#246）：「空正文不得产出伪造成功」——success=true 面无正文 = 条目失败（降级/
    // 兜底分支处理），不得伪造 kind:text 空成功结果（A8 空正文格按本判据读数）。
    throw new EntryFailure(ENTRY_CODES.BAD_RESPONSE, "提取商回报空正文（不伪造成功）");
  }
  return {
    finalUrl: typeof meta.url === "string" ? meta.url : undefined,
    // FC-002 页面码位置 = data.statusCode；metadata.statusCode 为真实响应同值位的容错回落。
    pageStatus: Number.isFinite(data.statusCode)
      ? data.statusCode
      : Number.isFinite(meta.statusCode)
        ? meta.statusCode
        : undefined,
    content: data.markdown,
    hops: [],
  };
}
