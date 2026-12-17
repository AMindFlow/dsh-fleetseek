import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const name = 'wp060-acceptance-probe';
export const inject = ['web'];

function writeJsonAtomic(outPath, payload) {
  mkdirSync(dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, outPath);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function serializeError(err) {
  return {
    name: err?.name ?? 'Error',
    code: err?.code ?? null,
    message: String(err?.message ?? err),
    details: err?.details ?? null,
  };
}

export async function apply(ctx) {
  const outPath = process.env.WP060_PROBE_OUT;
  if (!outPath) {
    throw new Error('WP060_PROBE_OUT environment variable is required');
  }

  const query = process.env.WP060_PROBE_QUERY || 'wp-060 acceptance query';
  const rawWaitMs = Number(process.env.WP060_PROBE_WAIT_MS);
  const waitMs = Number.isFinite(rawWaitMs) && rawWaitMs > 0 ? rawWaitMs : 15000;
  const pollIntervalMs = 150;

  const startedAt = Date.now();
  const deadline = startedAt + waitMs;
  let attempts = 0;
  let providers = null;
  let lastListError = null;
  let foundSearchChain = false;

  while (true) {
    attempts += 1;
    try {
      const result = await ctx.web.listProviders();
      providers = result ?? null;
      lastListError = null;
      if (result?.search?.some((p) => p.id === 'search-chain')) {
        foundSearchChain = true;
        break;
      }
    } catch (err) {
      lastListError = err;
    }

    if (Date.now() >= deadline) {
      break;
    }
    await sleep(pollIntervalMs);
  }

  if (!foundSearchChain) {
    const durationMs = Date.now() - startedAt;
    const message = lastListError
      ? `Timed out after ${waitMs}ms waiting for search-chain provider; last listProviders error: ${String(lastListError?.message ?? lastListError)}`
      : `Timed out after ${waitMs}ms waiting for search-chain provider`;
    writeJsonAtomic(outPath, {
      ok: false,
      attempts,
      providers,
      durationMs,
      error: {
        name: 'TimeoutError',
        code: 'PROBE_PROVIDER_TIMEOUT',
        message,
        details: null,
      },
    });
    return;
  }

  try {
    const value = await ctx.web.search({ query, maxResults: 10 });
    writeJsonAtomic(outPath, {
      ok: true,
      attempts,
      providers,
      value,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    writeJsonAtomic(outPath, {
      ok: false,
      attempts,
      providers,
      durationMs: Date.now() - startedAt,
      error: serializeError(err),
    });
  }
}
