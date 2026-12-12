// Refs #286, #272, #273 — local-stub transport evidence for every rendered fetch matrix row.
// All transport and official-provider calls are injected fakes; no test performs real network I/O.
import test from "node:test";
import assert from "node:assert/strict";
import { CHAIN_CODES, ENTRY_CODES, WEB_CODES } from "../src/constants.js";
import {
  CALLLOG_286_FETCH,
  CALLLOG_286_NO_FALLBACK_PROVENANCE,
} from "./fixtures/calllog-286.js";
import { createFakeCredentials } from "./helpers/fake-credentials.js";
import { createFakeFetch } from "./helpers/fake-fetch.js";
import { createFakeTransportFactory } from "./helpers/fake-transport.js";
import { makeFetchConfig, mountFetch } from "./helpers/fetch-oracle.js";
import * as mod from "../src/index.js";

async function flushWrites() {
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.resolve();
}

function cellOf(record) {
  return {
    kind: record.leg.kind,
    outcome: record.end === "OK" ? "success" : "failure",
  };
}

function extractorFrom(record) {
  const attempt = record.attempts.find(({ leg }) => leg.kind === "extractor");
  return attempt ? { supplierType: attempt.leg.supplierType, entryName: attempt.leg.entryName } : null;
}

function makeOfficialProvider(expected, requests) {
  return {
    async fetch({ url }) {
      requests.push(url);
      if (expected.end !== "OK") {
        const error = new Error("synthetic official transport failure");
        error.code = WEB_CODES.PROVIDER_ERROR;
        throw error;
      }
      return {
        url,
        statusCode: 200,
        body: { kind: "text", content: "x".repeat(expected.bodyBytes) },
        truncated: false,
      };
    },
  };
}

function assertTransportRecordMatchesFixture(actual, expected) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), "transport record uses the UI fixture's exact record fields");
  assert.equal(actual.ts, expected.ts);
  assert.equal(actual.url, expected.url, "the UI fixture URL is already the transport record's SRH-009-sanitized value");
  assert.equal(actual.end, expected.end, "transport terminal state matches this UI row");
  assert.deepEqual(actual.leg, expected.leg, "final transport leg matches this UI row");
  assert.deepEqual(
    actual.attempts.map(({ leg, end }) => ({ leg, end })),
    expected.attempts.map(({ leg, end }) => ({ leg, end })),
    "ordered transport attempts and their terminal codes match this UI row",
  );
  assert.equal(actual.bodyBytes, expected.bodyBytes, "transport-generated body byte count matches this UI row");
  assert.ok(Number.isFinite(actual.ms) && actual.ms >= 0);
  assert.ok(actual.attempts.every(({ ms }) => Number.isFinite(ms) && ms >= 0));
  assert.ok(actual.url.includes(".invalid"));
}

test("#286 transport matrix: every one of the 12 UI fetch rows has an independently generated local-stub record", async () => {
  assert.equal(CALLLOG_286_FETCH.length, 12);
  assert.deepEqual(
    [...new Set(CALLLOG_286_FETCH.map((record) => `${cellOf(record).kind}:${cellOf(record).outcome}`))].sort(),
    ["extractor:failure", "extractor:success", "official-direct:failure", "official-direct:success", "official-fallback:failure", "official-fallback:success"],
  );

  const provenanceHosts = CALLLOG_286_NO_FALLBACK_PROVENANCE.recordHosts;
  assert.deepEqual(provenanceHosts, ["extractor-fail.invalid", "extractor-fail-2.invalid"]);
  assert.equal(CALLLOG_286_NO_FALLBACK_PROVENANCE.fetchOfficialFallback, false);
  for (const host of provenanceHosts) {
    const fixtureRecord = CALLLOG_286_FETCH.find((record) => new URL(record.url).hostname === host);
    assert.ok(fixtureRecord, `no-fallback provenance identifies ${host}`);
    assert.deepEqual(fixtureRecord.attempts.map(({ leg }) => leg.kind), ["extractor"]);
  }

  for (const expected of CALLLOG_286_FETCH) {
    const { kind, outcome } = cellOf(expected);
    const extractor = extractorFrom(expected);
    const fetchFn = createFakeFetch();
    const officialCalls = [];
    if (extractor && kind === "extractor" && outcome === "success") {
      const body = extractor.supplierType === "firecrawl-scrape"
        ? { success: true, data: { metadata: { url: expected.url, statusCode: 200 }, markdown: "x".repeat(expected.bodyBytes) } }
        : { results: [{ url: expected.url, raw_content: "x".repeat(expected.bodyBytes), response_code: 200 }] };
      fetchFn.when(/.*/).responds({ status: 200, body });
    } else if (extractor?.supplierType === "firecrawl-scrape" && expected.attempts[0].end === ENTRY_CODES.RATE_LIMITED) {
      fetchFn.when(/.*/).responds({ status: 200, body: { success: false, error: "synthetic rate limit" } });
    } else if (extractor) {
      fetchFn.when(/.*/).fails({ error: new Error("synthetic extractor transport failure") });
    }

    const config = kind === "official-direct"
      ? makeFetchConfig({ fetchTakeover: false })
      : makeFetchConfig({
          fetchTakeover: true,
          fetchEntries: [{ id: "fetch-1", type: extractor.supplierType, name: extractor.entryName, enabled: true, credentialRef: "TAVILY_API_KEY" }],
          fetchOfficialFallback: kind === "official-fallback",
        });
    const mounted = await mountFetch(mod, config, {
      webPin: "search-chain",
      fetchDeps: {
        transport: createFakeTransportFactory({ fetchImpl: fetchFn }),
        credentials: createFakeCredentials({ refs: { TAVILY_API_KEY: "synthetic-secret" } }),
        officialFetchProvider: makeOfficialProvider(expected, officialCalls),
        clock: { now: () => expected.ts },
        dns: { async lookup() { return ["8.8.8.8"]; } },
      },
    });
    try {
      if (outcome === "success") {
        const result = await mounted.provider.fetch({ url: expected.url });
        assert.equal(Buffer.byteLength(result.body.content, "utf8"), expected.bodyBytes, `${kind}/${outcome} returned fixture-sized body`);
      } else {
        await assert.rejects(mounted.provider.fetch({ url: expected.url }));
      }
      await flushWrites();

      const rows = mounted.host.configuration().find((row) => row.entry?.options?.id === "search-chain")?.override?.fetchLog;
      assert.equal(rows?.length, 1, `${kind}/${outcome} produced one terminal fetchLog row`);
      assertTransportRecordMatchesFixture(rows[0], expected);
      assert.equal(fetchFn.calls.length, extractor ? 1 : 0, `${kind}/${outcome} extractor outbound count`);
      assert.equal(officialCalls.length, kind === "official-direct" || kind === "official-fallback" ? 1 : 0, `${kind}/${outcome} official outbound count`);
      if (kind === "extractor" && outcome === "failure") {
        assert.equal(rows[0].end, CHAIN_CODES.UPSTREAM_FAILURES);
        assert.deepEqual(rows[0].attempts.map(({ leg }) => leg.kind), ["extractor"], "fallback-disabled failures are terminal after the extractor attempt");
      }
    } finally {
      await mounted.dispose();
    }
  }
});

// O-CLI-015 boundary: raw source URLs remain confined to the existing SRH-009 data-layer tests.
test("#286 O-CLI-015: rendered fixture contains only sanitized synthetic URLs", () => {
  for (const record of CALLLOG_286_FETCH) {
    const url = new URL(record.url);
    assert.ok(url.hostname.endsWith(".invalid"));
    assert.equal(url.username, "");
    assert.equal(url.password, "");
    assert.equal(url.hash, "");
    assert.ok(!/[?&](?:api[_-]?key|access[_-]?token|token|password)=([^*&]+)/i.test(url.search));
  }
});
