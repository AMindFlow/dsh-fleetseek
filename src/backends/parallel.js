// PWEB-001（#344）：Parallel Search MCP 免 key 通道，仅用于网页搜索。
import { randomUUID } from "node:crypto";
import manifest from "../../package.json" with { type: "json" };
import { ENTRY_CODES } from "../constants.js";
import { classifyUpstreamFailure } from "../search.js";
import { KeylessEntryError, isAbsoluteHttpUrl, readBodyText, searchKeyless } from "./keyless.js";

const SESSION_ID = randomUUID();
const REQUEST_ID = 1;

export const parallelBackend = {
  type: "parallel",
  search(ctx) {
    return searchKeyless(ctx, "Parallel", buildRequest, readSources);
  },
};

function buildRequest(query) {
  return {
    url: "https://search.parallel.ai/mcp",
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "user-agent": `${manifest.name}/${manifest.version}`,
      "x-parallel-session-id": SESSION_ID,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: REQUEST_ID,
      method: "tools/call",
      params: {
        name: "web_search",
        arguments: { objective: query, search_queries: [query], session_id: SESSION_ID },
      },
    }),
  };
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// JSON 或 SSE。SSE 同一事件的 data 行以换行拼接，跳过通知和其他请求的回复。
// 收到对应回复即返回，避免长连接继续占用条目预算。
async function readEventStream(chunks) {
  let pending = "";
  let data = [];
  for await (const chunk of chunks) {
    const lines = chunk.split("\n");
    lines[0] = pending + lines[0];
    pending = lines.pop();
    for (const raw of lines) {
      const line = raw.replace(/\r$/, "");
      if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      if (!line && data.length) {
        const message = parseJson(data.join("\n"));
        if (message?.id === REQUEST_ID) return message;
        data = [];
      }
    }
  }
  if (pending.startsWith("data:")) data.push(pending.slice(5).trimStart());
  return parseJson(data.join("\n"));
}

async function readSources(chunks, response) {
  const headers = response.headers;
  const contentType = headers?.get?.("content-type") ?? headers?.["content-type"] ?? "";
  const reply = /^text\/event-stream\b/i.test(contentType)
    ? await readEventStream(chunks)
    : parseJson(await readBodyText(chunks));
  const result = reply?.result;
  if (reply?.jsonrpc !== "2.0" || reply.id !== REQUEST_ID) {
    throw new KeylessEntryError(ENTRY_CODES.BAD_RESPONSE, "Parallel 未返回匹配的搜索响应");
  }
  if (reply.error || !result || result.isError) {
    const upstreamCode = reply.error?.data?.code ?? reply.error?.code ?? result?.structuredContent?.error?.code;
    const code = classifyUpstreamFailure({ phase: "response", upstreamCode });
    throw new KeylessEntryError(code, code === ENTRY_CODES.QUOTA
      ? "Parallel 匿名额度不足，请稍后重试"
      : "Parallel 搜索调用失败，请稍后重试");
  }

  let results = result.structuredContent?.results;
  if (!Array.isArray(results) && Array.isArray(result.content)) {
    for (const block of result.content) {
      if (block?.type !== "text" || typeof block.text !== "string") continue;
      results = parseJson(block.text)?.results;
      if (Array.isArray(results)) break;
    }
  }
  if (!Array.isArray(results)) {
    throw new KeylessEntryError(ENTRY_CODES.BAD_RESPONSE, "Parallel 响应缺少搜索结果列表");
  }

  const sources = [];
  for (const item of results) {
    if (typeof item?.url !== "string" || !isAbsoluteHttpUrl(item.url)) continue;
    const source = { url: item.url.trim() };
    if (typeof item.title === "string" && item.title.trim()) source.title = item.title.trim();
    if (Array.isArray(item.excerpts)) {
      const text = item.excerpts.find((value) => typeof value === "string" && value.trim());
      if (text) source.snippet = text.trim();
    }
    sources.push(source);
  }
  if (results.length && !sources.length) {
    throw new KeylessEntryError(ENTRY_CODES.BAD_RESPONSE, "Parallel 搜索结果均无有效链接");
  }
  return sources;
}
