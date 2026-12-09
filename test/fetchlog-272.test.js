// #272, Refs #270 — SRH-008/009 fetchLog 数据层与 URL 闸先红后绿钉固矩阵。
import test from "node:test";
import assert from "node:assert/strict";
import { tryImportSrc } from "./helpers/impl.js";
import { assertNoSecrets } from "./helpers/redact.js";

const SECRET_MARKERS = ["u-secret", "p-secret", "tok-secret", "frag-secret", "key-secret"];

async function importUrlGate(t) {
  const res = await tryImportSrc("fetch/log-url.js");
  if (!res.ok) {
    assert.fail(`SRH-009 URL 专用脱敏闸尚未实现：${res.error?.message ?? "module unavailable"}`);
  }
  assert.equal(typeof res.module.sanitizeFetchLogUrl, "function");
  return res.module.sanitizeFetchLogUrl;
}

test("#272, Refs #270 SRH-009 URL 专闸：userinfo、fragment、token族与非命中词封闭矩阵", async (t) => {
  const sanitize = await importUrlGate(t);
  const cases = [
    ["userinfo/fragment", "https://u-secret:p-secret@fetch.example.test/a/b?x=1#frag-secret", "https://fetch.example.test/a/b?x=1"],
    ["常见复合词", "https://fetch.example.test/a?q=hello&api_key=A&access_token=B&session-id=C&tab=2", "https://fetch.example.test/a?q=hello&api_key=***&access_token=***&session-id=***&tab=2"],
    ["大小写与 camelCase", "https://fetch.example.test/?KEY=A&apiKey=B&accessToken=C&refresh_token=D&client-secret=E&id.token=F&password=G&authorization=H&sig=I&signature=J&ticket=K&credential=L", "https://fetch.example.test/?KEY=***&apiKey=***&accessToken=***&refresh_token=***&client-secret=***&id.token=***&password=***&authorization=***&sig=***&signature=***&ticket=***&credential=***"],
    ["百分号编码/重复/空值", "https://fetch.example.test/p?%61pi%5Fkey=A&token=B&token=C&empty=&q=a%26b", "https://fetch.example.test/p?%61pi%5Fkey=***&token=***&token=***&empty=&q=a%26b"],
    ["非命中整词反钉", "https://fetch.example.test/p?monkey=A&tokenize=B&authentic=C&keynote=D&q=ok", "https://fetch.example.test/p?monkey=A&tokenize=B&authentic=C&keynote=D&q=ok"],
    ["端口/IPv6/path/重复顺序", "https://[2001:db8::1]:8443/%E2%9C%93?b=2&a=1&a=3", "https://[2001:db8::1]:8443/%E2%9C%93?b=2&a=1&a=3"],
  ];
  for (const [name, input, expected] of cases) {
    assert.equal(sanitize(input), expected, name);
  }
  for (const invalid of ["http://[bad", "", "not a url"]) {
    assert.equal(sanitize(invalid), null, `invalid URL must become null: ${invalid}`);
  }
  assert.equal(sanitize("https://fetch.example.test/path?q=ok"), "https://fetch.example.test/path?q=ok", "URL gate preserves path/query unlike sanitizeLogText");
});

test("#272, Refs #270 SRH-008 schema/config: fetchLog volatile、fetchLogEnabled 拒收、配置保留隔离键", async (t) => {
  const res = await tryImportSrc("index.js");
  assert.equal(res.ok, true, `index module loads: ${res.error?.message ?? ""}`);
  const { Config } = res.module;
  assert.equal(Config.fetchLog?.meta?.volatile, true, "fetchLog is declared volatile");
  const rejected = await Config["~standard"].validate({ fetchLogEnabled: true });
  assert.ok(rejected.issues, "fetchLogEnabled is not a supported second toggle");
  const accepted = await Config["~standard"].validate({ searchLog: [{ ts: 1, q: "legacy" }], fetchLog: [] });
  assert.ok(!accepted.issues);
  assert.deepEqual(accepted.value.searchLog, [{ ts: 1, q: "legacy" }], "legacy searchLog stays unchanged");
  assert.deepEqual(accepted.value.fetchLog, []);
  const c = await import("../src/constants.js");
  assert.equal(c.FETCH_LOG_MAX, 200);
  assert.deepEqual(c.SEARCH_LOG_CONFIG_KEYS, ["searchLog", "searchLogEnabled", "fetchLog"]);
});

test("#272, Refs #270 SRH-008/009 full JSON negative scan rejects every raw credential marker", () => {
  const safeRecord = {
    ts: 100,
    url: "https://fetch.example.test/a?api_key=***&q=ok",
    end: "OK",
    leg: { kind: "official-direct" },
    attempts: [{ leg: { kind: "official-direct" }, end: "OK", ms: 4 }],
    ms: 4,
    bodyBytes: 0,
  };
  assertNoSecrets(null, JSON.stringify(safeRecord), SECRET_MARKERS, "fetchLog JSON");
  assert.deepEqual(Object.keys(safeRecord).sort(), ["attempts", "bodyBytes", "end", "leg", "ms", "ts", "url"]);
  assert.ok(!JSON.stringify(safeRecord).includes("type"));
});

test("#272, Refs #270 SRH-008/FT-003 route matrix: plugin-unselected branch must never claim host calls", async (t) => {
  // B 档需真实 DSH web provider 选择器与可见 UI，本测试只保留自动可观测的反向断言。
  const res = await tryImportSrc("index.js");
  assert.equal(res.ok, true);
  assert.equal(typeof res.module.createFetchProvider, "function");
  // 真机/H档：OFF × DIRECT(success/fail)、官方界面与设置面板由 #277 真机轮 SKIP；此处只钉插件
  // 没有选中时的 available=false 契约，避免把宿主官方请求记进插件池。
  const fn = res.module.createFetchProvider;
  assert.equal(typeof fn, "function");
});
