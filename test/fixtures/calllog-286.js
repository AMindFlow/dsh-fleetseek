// Refs #286 — sanitized synthetic render fixture, independently checked against #272/#273 local-stub transport output.
// The samples themselves are not transport-generated; test/calllog-transport-286.test.js creates all matrix rows through the provider.
// Every sample URL uses a reserved .invalid hostname; no credentials or real network endpoints are used.
import { CHAIN_CODES, ENTRY_CODES, WEB_CODES } from "../../src/constants.js";

const BASE = 1_700_000_000_000;

const leg = (kind, supplierType, entryName) => ({ kind, ...(supplierType ? { supplierType } : {}), ...(entryName ? { entryName } : {}) });
const extractor = (type = "tavily-extract", name = "Tavily Synthetic") => leg("extractor", type, name);
const traceAttempt = (attemptLeg, end, ms) => ({ leg: attemptLeg, end, ms });
const fetchRecord = (id, tsOffset, end, attempts, bodyBytes = end === "OK" ? 128 : 0) => ({
  ts: BASE + tsOffset,
  url: `https://${id}.invalid/path?q=synthetic`,
  end,
  leg: attempts.at(-1)?.leg ?? null,
  attempts,
  ms: attempts.reduce((total, attempt) => total + attempt.ms, 0),
  bodyBytes,
});
const direct = (id, tsOffset, outcome) => fetchRecord(
  id,
  tsOffset,
  outcome === "success" ? "OK" : WEB_CODES.PROVIDER_ERROR,
  [traceAttempt(leg("official-direct"), outcome === "success" ? "OK" : WEB_CODES.PROVIDER_ERROR, 12)],
);
const extractorOnly = (id, tsOffset, outcome, supplierType = "tavily-extract", entryName = "Tavily Synthetic") => fetchRecord(
  id,
  tsOffset,
  outcome === "success" ? "OK" : CHAIN_CODES.UPSTREAM_FAILURES,
  [traceAttempt(extractor(supplierType, entryName), outcome === "success" ? "OK" : ENTRY_CODES.NETWORK, 14)],
);
const fallback = (id, tsOffset, outcome, extractorEnd = ENTRY_CODES.NETWORK) => fetchRecord(
  id,
  tsOffset,
  outcome === "success" ? "OK" : CHAIN_CODES.UPSTREAM_FAILURES,
  [
    traceAttempt(extractor(extractorEnd === ENTRY_CODES.RATE_LIMITED ? "firecrawl-scrape" : "tavily-extract", extractorEnd === ENTRY_CODES.RATE_LIMITED ? "Firecrawl Synthetic" : "Tavily Synthetic"), extractorEnd, 14),
    traceAttempt(leg("official-fallback"), outcome === "success" ? "OK" : WEB_CODES.PROVIDER_ERROR, 19),
  ],
);

export const CALLLOG_286_SEARCH = [
  { ts: BASE + 500_000, q: "synthetic-search-success.invalid", end: "OK", ms: 20, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: "OK", out: 1, ms: 20, path: "直连" }] },
  { ts: BASE + 400_000, q: "synthetic-search-failure.invalid", end: CHAIN_CODES.UPSTREAM_FAILURES, ms: 31, hops: [{ entryId: "tavily-a", name: "Tavily 主", type: "tavily", code: ENTRY_CODES.NETWORK, reason: "Synthetic network failure", out: 0, ms: 31, path: "直连" }] },
];

export const CALLLOG_286_FETCH = [
  direct("direct-ok", 600_000, "success"),
  direct("direct-fail", 550_000, "failure"),
  fallback("fallback-ok", 500_000, "success"),
  fallback("fallback-fail", 450_000, "failure"),
  extractorOnly("extractor-ok", 400_000, "success"),
  extractorOnly("extractor-fail", 350_000, "failure", "firecrawl-scrape", "Firecrawl Synthetic"),
  direct("direct-ok-2", 300_000, "success"),
  direct("direct-fail-2", 250_000, "failure"),
  fallback("fallback-ok-2", 200_000, "success", ENTRY_CODES.RATE_LIMITED),
  fallback("fallback-fail-2", 150_000, "failure", ENTRY_CODES.RATE_LIMITED),
  extractorOnly("extractor-ok-2", 100_000, "success", "firecrawl-scrape", "Firecrawl Synthetic"),
  extractorOnly("extractor-fail-2", 50_000, "failure"),
];

// External test provenance, deliberately not added to the fetchLog record schema. Both synthetic
// extractor-only failures model fetchOfficialFallback:false, so absent official attempts are not
// ambiguous. test/calllog-transport-286.test.js independently generates both traces through the provider.
export const CALLLOG_286_NO_FALLBACK_PROVENANCE = Object.freeze({
  recordHost: "extractor-fail.invalid",
  recordHosts: Object.freeze(["extractor-fail.invalid", "extractor-fail-2.invalid"]),
  fetchOfficialFallback: false,
  note: "Synthetic UI fixtures: fallback disabled for each listed record; each one-extractor attempt fails with ENTRY_NETWORK and no official fallback attempt is expected.",
});

export const CALLLOG_286_EXPECTED_FETCH_CELLS = Object.freeze([
  { kind: "official-direct", outcome: "success", count: 2 },
  { kind: "official-direct", outcome: "failure", count: 2 },
  { kind: "official-fallback", outcome: "success", count: 2 },
  { kind: "official-fallback", outcome: "failure", count: 2 },
  { kind: "extractor", outcome: "success", count: 2 },
  { kind: "extractor", outcome: "failure", count: 2 },
]);
