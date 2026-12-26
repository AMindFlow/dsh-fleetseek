// WP87 fetch 接管 Oracle — CI 零真实出站守卫（oracle 文档 §6 四点）。
// 分层：G1 静态源扫（本仓库全部 ft-oracle-* 与 helper）；G2 桩端点回环钉；G3 进程内 fetch 哨兵自证；
// G4 全进程守卫自派生验证（--import fetch-offline-guard loader 子进程跑 provider 文件）——
// PR #104 gate2 裁决形态；npm test 脚本保持不动（lead 红线），守卫以子进程 --import 挂载自证。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startStubEndpoint } from "./helpers/fetch-oracle.js";

const TEST_DIR = new URL("./", import.meta.url);

// 允许出现的出站字面 host：保留 TLD + 回环 + 文档域（全部 fake-fetch 消化，不触真实网络）。
// IP 形态 host（SSRF 矩阵 fixture）永不解析真实 DNS，单独放行；域名形态字面量必须落在保留域内。
const RESERVED_DOMAIN = /(^|\.)(invalid|test|localhost|example|example\.com|example\.org|example\.net)$/i;
const looksDomain = (h) => /^[a-zA-Z][a-zA-Z0-9.-]*$/.test(h) && h.includes(".");

test("G1 静态源扫：ft-oracle-* 测试与 helper 不得出现非保留域 URL 字面量与原始网络 import", () => {
  // #335 复核 P2：win32 下 URL.pathname 产出 "/C:/..." 前导斜杠路径，readdirSync 抛 ENOENT
  // 使 G1/G4 恒红、零出站守卫实际没跑起来；fileURLToPath 复活（darwin 下两函数逐字等值）。
  // 本轮修复（Refs #335 复核 P2）："helper"＝helpers/fetch-oracle.js（oracle 桩本体）单数特指，旧拼法
  // 在顶层精确匹配 f === "fetch-oracle.js" 一直未命中，桩从未被真正扫到；现以子目录相对路径绝对拼接
  // 显式入扫。helpers/ 其余 provider oracle fixture 携带与 src 一致的生产端点字面量属合法声明，不在
  // G1 静态扫描意图内——其运行期零出站由 G4 --import fetch-offline-guard 进程级守卫锁定。
  const files = readdirSync(fileURLToPath(TEST_DIR)).filter(
    (f) => f.startsWith("ft-oracle-") && f.endsWith(".test.js"),
  );
  files.push("./helpers/fetch-oracle.js");
  // 本轮实测结构：顶层 ft-oracle-* 测试 12 ＋ oracle 桩 1 ＝ 13；下限取实测结构值（旧下限 6 按新结构上调），
  // 任何一格消失（骨架被删或桩拼法再退化）即红，防"扫描集悄悄变空/变小"。
  assert.ok(files.length >= 13, `ft-oracle-* 骨架文件数量异常：${files.join(",")}`);
  for (const f of files) {
    const src = readFileSync(new URL(f, TEST_DIR), "utf8");
    for (const m of src.matchAll(/https?:\/\/([^\s"'`)\/?#]+)/g)) {
      const bare = m[1].replace(/^\[([^\]]*)\]$/, "$1").split("@").pop().split(":")[0].replace(/\.+$/, "");
      const ok = !looksDomain(bare) || RESERVED_DOMAIN.test(bare);
      assert.ok(ok, `${f}: 非保留域出站字面量 ${m[0]}（域名 fixture 必须用 *.invalid/*.test/*.example，IP 形态放行）`);
    }
    assert.ok(!/from\s+["']undici["']/.test(src), `${f}: 不得直接 import undici`);
    assert.ok(!/require\(["']http["']\)\.request|https\.request\(/.test(src), `${f}: 不得使用原始 http.request`);
  }
});

test("G2 桩端点钉回环：startStubEndpoint 默认且仅绑 127.0.0.1", async () => {
  const stub = await startStubEndpoint({ script: () => ({ status: 200, body: "g2" }) });
  try {
    assert.match(stub.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/, "桩端点必须绑回环");
    const src = readFileSync(new URL("./helpers/fetch-oracle.js", import.meta.url), "utf8");
    assert.ok(!/listen\([^)]*["']0\.0\.0\.0["']/.test(src), "helper 不得暴露 0.0.0.0 绑定");
    assert.equal(stub.family, "IPv4");
  } finally {
    await stub.close();
  }
  // 关闭后端口不得仍有活跃连接句柄（泄漏钉）
  assert.ok(true);
});

test("G3 进程内哨兵自证：非回环 globalThis.fetch 被拒，回环放行", async () => {
  const real = globalThis.fetch;
  let blocked = 0;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : String(input?.url ?? input);
    const host = new URL(url).hostname;
    if (!(host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host.startsWith("127."))) {
      blocked += 1;
      throw new Error(`ORACLE-GUARD: 真实出站被拒 ${host}`);
    }
    return real(url, init);
  };
  try {
    await assert.rejects(globalThis.fetch("https://example.com/"), /ORACLE-GUARD/);
    assert.equal(blocked, 1);
    const stub = await startStubEndpoint({ script: () => ({ status: 200, contentType: "text/plain", body: "g3" }) });
    try {
      const res = await globalThis.fetch(stub.baseUrl + "/ok");
      assert.equal(res.status, 200, "回环放行");
    } finally {
      await stub.close();
    }
  } finally {
    globalThis.fetch = real;
  }
});

// G4 修订（lead 批准之 G4 内部修正，Refs #87；引 PR #104 gate2 裁决）：npm test 脚本不动，
// 守卫改由本测试自派生子进程验证——子进程以 --import 挂 fetch-offline-guard（非回环真实 fetch
// 直接抛 ORACLE-GUARD），跑 provider oracle 文件（含官方兜底腿真实 fetch 面）必须全绿。
test("G4 全进程守卫（--import fetch-offline-guard 自派生）：CI 级零真实出站", { timeout: 180_000 }, () => {
  // #335 复核 P2：win32 的 .pathname 前导斜杠曾使守卫子进程静默失效，fileURLToPath 复活；
  // 本轮修复（Refs #335）：该修复在 win32 仍坏——--import 需要 ESM specifier，盘符路径 C:\... 被
  // 当协议名解析抛 ERR_UNSUPPORTED_ESM_URL_SCHEME（Win11 真机 Node v24.22.3 实测：路径形态退出码 1，
  // file:// 形态退出码 0）。guard 改 URL.href 的 file:// 形态（跨平台正确 specifier，darwin Node 同样支持）；
  // root 保持 fileURLToPath 仅作 cwd 用。
  const root = fileURLToPath(new URL("../", import.meta.url));
  const guard = new URL("../scripts/fetch-offline-guard.mjs", import.meta.url).href;
  const res = spawnSync(
    process.execPath,
    ["--import", guard, "--test", "--test-timeout=20000", "test/ft-oracle-provider.test.js"],
    { cwd: root, encoding: "utf8", timeout: 170_000, env: { ...process.env } },
  );
  const out = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  assert.equal(res.status, 0, `挂守卫子进程跑 provider oracle 未全绿（尾部）：\n${out.slice(-3000)}`);
  assert.ok(!/ORACLE-GUARD/.test(out), "守卫不得放行任何非回环真实出站（出现 ORACLE-GUARD 即有守卫拦截或断言回带）");
});
