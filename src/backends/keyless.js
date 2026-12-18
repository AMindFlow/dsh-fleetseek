// Bing RSS 与 Parallel 共用的免 key 请求生命周期（FB-002/003/005、CFG-003）。
import {
  ENTRY_CODES, MAX_RESPONSE_BYTES, bodyTooLargeMessage, carriesPassthroughCode, markPostConnectPhase,
} from "../constants.js";
import { classifyUpstreamFailure } from "../search.js";

export class KeylessEntryError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "KeylessEntryError";
    this.code = code;
  }
}

/** 只把原查询交给请求构造器。供应商返回完整来源，截断由搜索层统一处理。 */
export async function searchKeyless(ctx, label, buildRequest, readSources) {
  const { signal: host, clock = globalThis, budgetMs } = ctx;
  if (host?.aborted) throw hostCancelledError();
  const query = String(ctx.query ?? "");
  if (!query.trim()) throw new Error(`${label} 适配器契约违约：query 非空是出站前置（FB-001）`);
  const { url, ...init } = buildRequest(query);
  const budget = new AbortController();
  const signal = host ? AbortSignal.any([host, budget.signal]) : budget.signal;
  const timer = Number.isFinite(budgetMs) && budgetMs > 0
    ? clock.setTimeout(() => budget.abort(), budgetMs)
    : null;
  let response;
  try {
    response = await ctx.fetch(url, { ...init, signal });
    const chunks = readChunks(response, signal, label);
    const status = Number(response.status);
    if (!(status >= 200 && status < 300)) throw await httpFailure(label, status, chunks, signal);
    const sources = await readSources(chunks, response);
    signal.throwIfAborted();
    return { sources };
  } catch (err) {
    if (budget.signal.aborted) {
      throw new KeylessEntryError(ENTRY_CODES.TIMEOUT, `${label} 条目预算到期，在途请求已取消（FB-003）`);
    }
    if (host?.aborted) throw hostCancelledError();
    // PX-004：保留建连失败原码。已收到响应头或无法证明请求尚未送达时禁止改道重发。
    if (carriesPassthroughCode(err)) throw response ? markPostConnectPhase(err) : err;
    if (err?.name === "AbortError") throw hostCancelledError();
    throw markPostConnectPhase(new KeylessEntryError(
      ENTRY_CODES.NETWORK, `${label} 网络失败，请检查条目网络与代理配置（FB-005）`,
    ));
  } finally {
    if (timer !== null) clock.clearTimeout(timer);
  }
}

function hostCancelledError() {
  const err = new Error("宿主取消了本次搜索（FB-003：在途操作已取消，不再请求）");
  err.name = "AbortError";
  return err;
}

// 非 2xx 先扫描额度标记。超限或读体失败保留 HTTP 分类，绝不回显响应正文。
async function httpFailure(label, status, chunks, signal) {
  let upstreamCode;
  try {
    upstreamCode = (await readBodyText(chunks)).match(/insufficient_quota|QUOTA_LIMITED/)?.[0];
  } catch {
    signal.throwIfAborted();
  }
  const code = classifyUpstreamFailure({ status, upstreamCode });
  const reason = {
    [ENTRY_CODES.QUOTA]: "额度不足，请检查可用额度",
    [ENTRY_CODES.CREDENTIALS]: "访问受限，请检查条目网络环境与启用状态",
    [ENTRY_CODES.RATE_LIMITED]: "被限流，请稍后重试",
    [ENTRY_CODES.CHANNEL_LIMIT]: "请求参数被拒绝，请检查条目的通道设置",
    [ENTRY_CODES.BAD_RESPONSE]: "上游响应异常，请稍后重试",
  }[code];
  return new KeylessEntryError(code, `${label} ${reason}（HTTP ${status}，FB-005）`);
}

export async function readBodyText(chunks) {
  let text = "";
  for await (const chunk of chunks) text += chunk;
  return text;
}

// 逐块限长。中止、超限或 SSE 提前返回时终止底层流，兼容仅提供 text() 的响应。
async function* readChunks(response, signal, label) {
  const tooLarge = () => new KeylessEntryError(ENTRY_CODES.BAD_RESPONSE,
    `${label} ${bodyTooLargeMessage(MAX_RESPONSE_BYTES)}`);
  const reader = response.body?.getReader?.();
  const { promise: aborted, reject } = Promise.withResolvers();
  const onAbort = () => reject(signal.reason);
  let done = false;
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", onAbort, { once: true });
    if (!reader) {
      const text = await Promise.race([response.text(), aborted]);
      if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw tooLarge();
      yield text;
      return;
    }
    const decoder = new TextDecoder();
    let total = 0;
    for (;;) {
      const part = await Promise.race([reader.read(), aborted]);
      if (part.done) {
        done = true;
        yield decoder.decode();
        return;
      }
      const bytes = typeof part.value === "string" ? new TextEncoder().encode(part.value) : part.value;
      total += bytes.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw tooLarge();
      yield decoder.decode(bytes, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    if (reader && !done) {
      try { reader.cancel().catch(() => {}); } catch { /* 取消失败不覆盖原错。 */ }
    }
  }
}

export function isAbsoluteHttpUrl(value) {
  const url = URL.parse(value);
  return url?.protocol === "http:" || url?.protocol === "https:";
}
