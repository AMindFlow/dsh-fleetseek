// #247 Firecrawl 搜索适配器验收助手（仅供 test/firecrawl-search-247.test.js 使用；Refs #221 DR-4）。
// 规格来源：docs/specs/draft/firecrawl.md FC-001（/v2/search 请求与映射）、fallback.md FB-001/002/003/004/005、
// config-network.md CFG-002/CFG-003、contract.js A5。
//
// FC-004 域名纪律（重要）：真实端点域（见 FC-004，本文按纪律不复述）不得出现在测试断言表——
// 本助手与测试一律用 endpointFromSource() 从 src/backends/firecrawl.js 源码常量提取端点，
// 再断言出站 URL 与之相等 + 路径/协议判据（等于「端点＝生产常量且 /v2/search」，不复制域名文本）。
// fixture 主机按卫生规则用 api.firecrawl.invalid（FIXTURE_NAMES 已登记 firecrawlSearch*）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tryImportSrc, failIfUnimplemented } from "./impl.js";
import { createControlledClock } from "./clock.js";
import { createFakeFetch, SYNTHETIC_KEY } from "./fake-fetch.js";
import { createLogCapture } from "./redact.js";
import { ENTRY_CODES } from "./contract.js";

export const FIRECRAWL_WP = "#247 src/backends/firecrawl.js";
export const FIRECRAWL_KEY = SYNTHETIC_KEY("firecrawl");
export const FIRECRAWL_BUDGET_MS = 25000;
export const FIRECRAWL_QUERY = '合成查询 "firecrawl" 文档';

/** 端点单一来源＝适配器源码常量（FC-004：测试零真实端点域字面量）。 */
export function endpointFromSource() {
  const src = readFileSync(new URL("../../src/backends/firecrawl.js", import.meta.url), "utf8");
  const m = /const FIRECRAWL_ENDPOINT = "([^"]+)"/.exec(src);
  assert.ok(m, "适配器须以单行 const FIRECRAWL_ENDPOINT 声明端点（FC-004 提取锚）");
  return m[1];
}

/** 动态形态加载（导出三形态容忍，tavily/exa 先例；type 必须为 firecrawl=CAT-001 第九类型）。 */
export async function loadFirecrawlBackend(t, clauses) {
  const res = await tryImportSrc("backends/firecrawl.js");
  failIfUnimplemented(t, res, FIRECRAWL_WP, clauses);
  const mod = res.module;
  const backend =
    mod.firecrawlBackend ??
    mod.default ??
    (typeof mod.createFirecrawlBackend === "function" ? mod.createFirecrawlBackend() : undefined);
  assert.ok(
    backend && typeof backend.search === "function",
    `${clauses}: src/backends/firecrawl.js 须导出 firecrawlBackend = { type: "firecrawl", search(ctx) }（A5）`,
  );
  assert.equal(backend.type, "firecrawl", `${clauses}: A5 后端 type 须等于 CAT-001 目录 id`);
  return backend;
}

/**
 * A5 上下文构造：默认受控时钟 + 「未声明即抛错」假 fetch（零隐式出站）。
 * key 显式传 undefined/自定义时不做默认补齐（FB-001 缺 key 面用）。
 */
export function makeFirecrawlCtx(opts = {}) {
  const clock = opts.clock ?? createControlledClock();
  const fetch = opts.fetch ?? createFakeFetch({ default: "never", clock });
  const log = createLogCapture();
  const ctx = {
    entry: { id: opts.entryId ?? "fc-entry-1", type: "firecrawl", name: "Firecrawl 合成条目", enabled: true },
    query: opts.query ?? FIRECRAWL_QUERY,
    key: "key" in opts ? opts.key : FIRECRAWL_KEY,
    fetch,
    budgetMs: opts.budgetMs ?? FIRECRAWL_BUDGET_MS,
    signal: opts.signal ?? new AbortController().signal,
    clock,
    log: log.log,
  };
  if ("maxResults" in opts) ctx.maxResults = opts.maxResults;
  return { ctx, fetch, clock, log };
}

/** 路由声明：把 v2/search 出站指向给定响应（端点从源码常量派生匹配）。 */
export function routeFirecrawl(fetch, spec) {
  fetch.when("/v2/search").responds(spec);
}

export function hangFirecrawl(fetch) {
  fetch.when("/v2/search").hangs();
}

/** promise 结局化：resolve/reject 统一成 {ok, value?, error?}，永不外抛。 */
export async function settle(promise) {
  try {
    return { ok: true, value: await promise };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * 正文挂起替身：fetch 立即返回一个 text() 永不落定的响应（正文读取相位预算/取消专用，FB-003）。
 * 返回 calls 记录以便断言恰一次出站。
 */
export function hangingBodyFetch() {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      body: undefined,
      text: () => new Promise(() => {}),
    };
  };
  fetchFn.calls = calls;
  fetchFn.count = () => calls.length;
  return fetchFn;
}

/** ENTRY 码全集（红线：适配器永不产出码族之外的码）。 */
export const ENTRY_CODE_VALUES = Object.freeze(Object.values(ENTRY_CODES));

/** 合成 data.web 项（FC-001 响应形态）。 */
export function webItem(i, over = {}) {
  return {
    url: `https://sample-${i}.test/docs`,
    title: `合成标题 ${i}`,
    description: `合成描述 ${i}`,
    ...over,
  };
}

/**
 * 合成 v2/search 成功包体。#249 实机形：id/creditsUsed 在顶层、data 只含 web（#260 注记）；
 * 本助手仍嵌 data 内——映射只读 data.web，两形零行为差，翻正义务在 fixture 面（FC-004 最小改动）。
 */
export function firecrawlOk(web, over = {}) {
  return { success: true, data: { web, id: "synthetic-id", creditsUsed: 2, ...over } };
}
