// 脱敏 fixture 加载器。目录规则见 test/fixtures/README.md。
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES_DIR = path.resolve(fileURLToPath(new URL("../fixtures/", import.meta.url)));

/** fixture 相对路径 → 绝对路径（防止越界）。 */
export function fixturePath(name) {
  const abs = path.resolve(FIXTURES_DIR, name);
  if (abs !== FIXTURES_DIR && !abs.startsWith(FIXTURES_DIR + path.sep)) {
    throw new Error(`fixture 越界: ${name}`);
  }
  return abs;
}

/** 加载 fixture：.json 解析为对象，其余返回文本。 */
export function loadFixture(name) {
  const abs = fixturePath(name);
  const text = readFileSync(abs, "utf8");
  if (abs.endsWith(".json")) return JSON.parse(text);
  return text;
}

/** 列出全部 fixture 相对路径（不含 README.md，供完整性/卫生检查）。 */
export function listFixtures(dir = FIXTURES_DIR, prefix = "") {
  const out = [];
  for (const e of readdirSync(dir)) {
    const abs = path.join(dir, e);
    const rel = prefix ? `${prefix}/${e}` : e;
    if (statSync(abs).isDirectory()) out.push(...listFixtures(abs, rel));
    else if (e !== "README.md") out.push(rel);
  }
  return out.sort();
}

export const FIXTURE_NAMES = {
  parallelSearch: "parallel/search.json",
  bingResults: "bing/rss-with-items.xml",
  bingEmpty: "bing/rss-empty.xml",
  bingNotRss: "bing/block-not-rss.html",
  bingMalformed: "bing/rss-malformed.xml",
  resultBasic: "results/search-result-basic.json",
  bingUpstream: "upstream/bing-outcomes.json",
  upstreamErrors: "upstream/http-outcomes.json",
  savedConfig: "chain/saved-config.json",
  // #247（Refs #221）：Firecrawl v2/search 合成样本（正常/明确空结果；卫生规则 6 登记）。
  // #260 实机形翻正（#249）：顶层 [success,data,id,creditsUsed]、data 只含 web、项瘦形补 position。
  firecrawlSearchBasic: "firecrawl/search-basic.json",
  firecrawlSearchEmpty: "firecrawl/search-empty.json",
  // #246（#221）fetch 提取商响应样本（FT-009 fixture 面补账 + DR-5 漂移形 + DR-1 Firecrawl）。
  // #260 实机形翻正（#249）：scrape 页面码主位 metadata.statusCode（去 data.statusCode 位）；
  // tavily 项 [url,title,raw_content,images]、成功形恒含 failed_results 键。
  fetchTavilyEchoWithPageCode: "fetch/tavily-extract-echo-with-page-code.json",
  fetchTavilyEchoNoPageCode: "fetch/tavily-extract-echo-no-page-code.json",
  fetchTavilyFailedResults404: "fetch/tavily-extract-failed-results-404.json",
  fetchTavilyEchoEmptyContent: "fetch/tavily-extract-echo-empty-content.json",
  fetchFirecrawlSuccess: "fetch/firecrawl-scrape-success.json",
  fetchFirecrawlPage404: "fetch/firecrawl-scrape-page-404.json",
  fetchFirecrawlEmptyMarkdown: "fetch/firecrawl-scrape-empty-markdown.json",
  fetchFirecrawlHttp402: "fetch/firecrawl-scrape-http-402.json",
  fetchFirecrawlHttp429: "fetch/firecrawl-scrape-http-429.json",
  fetchFirecrawlSuccessFalse: "fetch/firecrawl-scrape-success-false.json",
  fetchFirecrawlNoFinalUrl: "fetch/firecrawl-scrape-no-final-url.json",
  // #276 Exa /contents: official-doc shapes plus redacted live response.
  exaContentsDocSuccess: "exa-contents-doc-success.json",
  exaContentsDocError: "exa-contents-doc-error.json",
  exaContentsLiveRedacted: "exa-contents-live-redacted.json",
  // #286 sanitized synthetic UI samples; generated transport evidence lives in test/calllog-transport-286.test.js.
  calllog286: "calllog-286.js",
  // #302（PARA-004）合并层三渠道重叠/独有来源与渠道内重复样本（卫生规则 6 登记）。
  paraMerge302: "para-merge-302.js",
};
