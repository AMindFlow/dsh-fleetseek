// #333 / #153 — WP-B：OSB-007 逐平台探测构造表（resolvePacWorkerSpawnSpec）验收与注入缝 Oracle。
// 覆盖规格 docs/specs/draft/pac-worker-os-sandbox.md OSB-001 / OSB-004 / OSB-007：
//   A1/A2  linux/win32 注入 adapter probe=true → 未放行也透明、原样透传 command/args
//   A3     linux/win32 注入 adapter probe=false → 未放行 PAC_ISOLATION_REQUIRED（零下载零 spawn）；放行 direct；probeCalls===1
//   A4     probe 抛错 → false 并缓存（未放行拒、放行 direct、probeCalls===1）；真值按 Boolean 归一
//   A5     build 返回 null → direct 且 probeCalls===0
//   A6     共享 cache 跨两个 transport（不同 URL）probe 只调一次（true/false 同验）
//   A7     共享 Map 同路径同 exec/worker，linux probe=true 与 win32 probe=false 不串（cache.size===2，key 含两平台名）
//   A8     同平台换 sandboxExecPath / execPath / workerPath 各触发新探测，相同四元组复用不再探
//   D1/D2  darwin 默认适配器 + flat probe true/false 行为逐字节不变
//   L1/L3  无 adapter 的 linux/win32（即使传 flat probe:()=>true）与未知平台均跳过探测落 direct
//   Z1     闸只读 sandboxed 布尔反向钉（非 darwin 假 adapter 探针 true 未放行也通过）
//   Z5     临时改写 process.platform 验证不传 sandbox 时缺省读 process.platform 落 direct
//   #335 扩 win32 格（W335-D*，全平台可跑、注入 fake）：win32 适配器存在性、helper 路径解析
//   arm64→null→direct、win32 探测失败→direct→OSB-004、win32 shim 工厂注入面等价。
//   L1/Z5 的 win32 格在真实 win32 CI 上因「win32=无适配器」前提被 #335 失效而整格 SKIP（注明）。
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as C from "./helpers/contract.js";
import { createFakeFetch, SYNTHETIC_PAC } from "./helpers/fake-fetch.js";
import { buildPacSandboxProfile, createEntryTransport, PAC_SANDBOX_PLATFORMS, TransportError } from "../src/transport.js";
import {
  buildLinuxPacSandboxProfile,
  defaultLinuxProbe,
  resolveLinuxSandboxHelperPath,
} from "../src/linux-sandbox.js";
// #335（Refs #335）：win32 适配器工件——路径解析 arm 与探针 false 口径在本文件以单测＋注入格覆盖；
// shim 协议层全平台格见 test/windows-helper-335.test.js。
import {
  defaultWindowsProbe,
  resolveWindowsSandboxHelperPath,
} from "../src/windows-sandbox.js";

const TARGET = "https://api.tavily.invalid/pac-dispatch-333?q=synthetic";
const PAC_WORKER_FILE = fileURLToPath(new URL("../src/pac-eval-worker.js", import.meta.url));
const DIRECT_ARGS = [`--max-old-space-size=24`, PAC_WORKER_FILE];

function makeStubChildWithOutcome(outcome = "SDIRECT") {
  const child = new EventEmitter();
  child.pid = 42333;
  child.killed = false;
  child.send = (msg) => {
    queueMicrotask(() => {
      child.emit("message", { id: msg.id, outcome });
      child.emit("close", 0, null);
    });
  };
  child.kill = () => {
    child.killed = true;
  };
  child.disconnect = () => {};
  return child;
}

function pacEntry(id = "e-pac-333") {
  return C.makeEntry({ id, type: "tavily", proxy: { pac: SYNTHETIC_PAC } });
}

function declarePacOk(fetchFn, directive = "DIRECT") {
  fetchFn.when(SYNTHETIC_PAC).responds({
    status: 200,
    body: `function FindProxyForURL(u, h) { return "${directive}"; }`,
    headers: { "content-type": "application/x-ns-proxy-autoconfig" },
  });
}

function makeFakeAdapter({ command, argsFactory, probeResult, onBuild, onProbe }) {
  let buildCalls = 0;
  let probeCalls = 0;
  const adapter = {
    build(common) {
      buildCalls += 1;
      onBuild?.(common);
      const args = argsFactory(common);
      return {
        command,
        args,
        probeData: {
          sandboxExecPath: common.sandboxExecPath,
          profile: `fake-profile:${command}`,
          execRealpath: common.execPath,
          workerPath: common.workerPath,
          workerRealpath: common.workerPath,
        },
      };
    },
    probe(probeData) {
      probeCalls += 1;
      onProbe?.(probeData);
      if (typeof probeResult === "function") return probeResult(probeData);
      return probeResult;
    },
  };
  return {
    adapter,
    counts: () => ({ buildCalls, probeCalls }),
  };
}

// ─── A1: linux 注入假 adapter probe=true ──────────────────────────────────────
test("A1: linux 注入假 adapter probe=true → 未放行也透明、原样透传包裹 command/args", async () => {
  const fetchFn = createFakeFetch({ default: "never" });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  let seenCommon = null;
  let seenProbeData = null;

  const { adapter, counts } = makeFakeAdapter({
    command: "/opt/fleetseek/linux-sandbox-helper",
    argsFactory: (common) => ["--landlock", "--seccomp", common.execPath, "--max-old-space-size=24", common.workerPath],
    probeResult: true,
    onBuild: (c) => { seenCommon = c; },
    onProbe: (d) => { seenProbeData = d; },
  });

  const transport = createEntryTransport(pacEntry("a1-linux"), {
    fetch: fetchFn,
    spawnProcess: (cmd, args, opts) => {
      spawns.push({ cmd, args, opts });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "linux",
      cache: new Map(),
      platforms: { linux: adapter },
    },
  });

  const res = await transport.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, "/opt/fleetseek/linux-sandbox-helper");
  assert.deepEqual(spawns[0].args, [
    "--landlock",
    "--seccomp",
    process.execPath,
    "--max-old-space-size=24",
    PAC_WORKER_FILE,
  ]);
  assert.equal(counts().probeCalls, 1);
  assert.ok(counts().buildCalls >= 1);
  assert.ok(fetchFn.count(SYNTHETIC_PAC) >= 1);

  assert.equal(seenCommon.execPath, process.execPath);
  assert.equal(seenCommon.workerPath, PAC_WORKER_FILE);
  assert.equal(seenCommon.sandboxExecPath, resolveLinuxSandboxHelperPath());
  assert.ok("cwd" in seenCommon);
  assert.equal(seenProbeData.execRealpath, process.execPath);
  assert.equal(seenProbeData.workerPath, PAC_WORKER_FILE);
  assert.equal(seenProbeData.workerRealpath, PAC_WORKER_FILE);
  assert.equal(seenProbeData.sandboxExecPath, resolveLinuxSandboxHelperPath());
  assert.equal(typeof seenProbeData.profile, "string");
});

// ─── A2: win32 注入假 adapter probe=true ──────────────────────────────────────
test("A2: win32 注入假 adapter probe=true → 未放行也透明、原样透传包裹 command/args", async () => {
  const fetchFn = createFakeFetch({ default: "never" });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];

  const { adapter, counts } = makeFakeAdapter({
    command: "C:\\fleetseek\\win-appcontainer-launcher.exe",
    argsFactory: (common) => ["--appcontainer", "--exec", common.execPath, common.workerPath],
    probeResult: true,
  });

  const transport = createEntryTransport(pacEntry("a2-win32"), {
    fetch: fetchFn,
    spawnProcess: (cmd, args, opts) => {
      spawns.push({ cmd, args, opts });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "win32",
      cache: new Map(),
      platforms: { win32: adapter },
    },
  });

  const res = await transport.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, "C:\\fleetseek\\win-appcontainer-launcher.exe");
  assert.deepEqual(spawns[0].args, ["--appcontainer", "--exec", process.execPath, PAC_WORKER_FILE]);
  assert.equal(counts().probeCalls, 1);
  assert.ok(counts().buildCalls >= 1);
  assert.ok(fetchFn.count(SYNTHETIC_PAC) >= 1);
});

// ─── A3: linux/win32 注入 adapter probe=false ─────────────────────────────────
for (const platform of ["linux", "win32"]) {
  test(`A3 (${platform}): 注入 adapter probe=false → 未放行 PAC_ISOLATION_REQUIRED；同 cache 放行 → direct；probeCalls===1`, async () => {
    const cache = new Map();
    const { adapter, counts } = makeFakeAdapter({
      command: `/fake/${platform}-wrapper`,
      argsFactory: (common) => ["--wrap", common.workerPath],
      probeResult: false,
    });

    // 1) 未放行：PAC_ISOLATION_REQUIRED，零下载零 spawn，probeCalls===1
    const fetchDenied = createFakeFetch({ default: "never" });
    const spawnsDenied = [];
    const deniedTransport = createEntryTransport(pacEntry(`a3-deny-${platform}`), {
      fetch: fetchDenied,
      spawnProcess: (cmd, args) => {
        spawnsDenied.push({ cmd, args });
        return makeStubChildWithOutcome("SDIRECT");
      },
      sandbox: {
        platform,
        cache,
        platforms: { [platform]: adapter },
      },
    });

    const err = await deniedTransport.fetch(TARGET).then(() => null, (e) => e);
    assert.ok(err instanceof TransportError);
    assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
    assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
    assert.equal(spawnsDenied.length, 0);
    assert.equal(counts().probeCalls, 1, `${platform} probe 必须被调用 1 次（避免未调用假绿）`);

    // 2) 同 cache 加 allowUnsandboxedPac: true → direct spawn，probeCalls 仍为 1
    const fetchAllowed = createFakeFetch({ default: "never" });
    declarePacOk(fetchAllowed);
    fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawnsAllowed = [];
    const allowedTransport = createEntryTransport(pacEntry(`a3-allow-${platform}`), {
      fetch: fetchAllowed,
      spawnProcess: (cmd, args) => {
        spawnsAllowed.push({ cmd, args });
        return makeStubChildWithOutcome("SDIRECT");
      },
      sandbox: {
        platform,
        cache,
        platforms: { [platform]: adapter },
      },
      allowUnsandboxedPac: true,
    });

    const res = await allowedTransport.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawnsAllowed.length, 1);
    assert.equal(spawnsAllowed[0].cmd, process.execPath);
    assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
    assert.equal(counts().probeCalls, 1);
  });
}

// ─── A4: probe 抛错 → false 并缓存；Boolean 归一 ───────────────────────────────
test("A4: probe 抛错 → 视为 false 并缓存，未放行拒、放行 direct，probeCalls===1", async () => {
  const cache = new Map();
  const { adapter, counts } = makeFakeAdapter({
    command: "/fake/linux-helper",
    argsFactory: (common) => ["--wrap", common.workerPath],
    probeResult: () => {
      throw new Error("landlock_restrict_self: EOPNOTSUPP");
    },
  });

  const fetchDenied = createFakeFetch({ default: "never" });
  const spawnsDenied = [];
  const deniedTransport = createEntryTransport(pacEntry("a4-throw-deny"), {
    fetch: fetchDenied,
    spawnProcess: (cmd, args) => {
      spawnsDenied.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "linux", cache, platforms: { linux: adapter } },
  });

  const err = await deniedTransport.fetch(TARGET).then(() => null, (e) => e);
  assert.ok(err instanceof TransportError);
  assert.equal(err.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
  assert.equal(spawnsDenied.length, 0);
  assert.equal(counts().probeCalls, 1);
  assert.equal([...cache.values()][0], false, "抛错须在 cache 写入布尔 false");

  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsAllowed = [];
  const allowedTransport = createEntryTransport(pacEntry("a4-throw-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawnsAllowed.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "linux", cache, platforms: { linux: adapter } },
    allowUnsandboxedPac: true,
  });

  await allowedTransport.fetch(TARGET);
  assert.equal(spawnsAllowed.length, 1);
  assert.equal(spawnsAllowed[0].cmd, process.execPath);
  assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
  assert.equal(counts().probeCalls, 1);
});

test("A4b: probe 返回值按 Boolean 归一并写入布尔缓存", async () => {
  const truthyCache = new Map();
  const truthy = makeFakeAdapter({
    command: "/fake/linux-truthy",
    argsFactory: () => ["--ok"],
    probeResult: "yes",
  });
  const fetch1 = createFakeFetch({ default: "never" });
  declarePacOk(fetch1);
  fetch1.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns1 = [];
  const t1 = createEntryTransport(pacEntry("a4b-truthy"), {
    fetch: fetch1,
    spawnProcess: (cmd, args) => { spawns1.push({ cmd, args }); return makeStubChildWithOutcome("SDIRECT"); },
    sandbox: { platform: "linux", cache: truthyCache, platforms: { linux: truthy.adapter } },
  });
  await t1.fetch(TARGET);
  assert.equal(spawns1[0].cmd, "/fake/linux-truthy");
  assert.strictEqual([...truthyCache.values()][0], true);

  const falsyCache = new Map();
  const falsy = makeFakeAdapter({
    command: "/fake/linux-falsy",
    argsFactory: () => ["--no"],
    probeResult: 0,
  });
  const fetch2 = createFakeFetch({ default: "never" });
  const t2 = createEntryTransport(pacEntry("a4b-falsy"), {
    fetch: fetch2,
    spawnProcess: () => makeStubChildWithOutcome("SDIRECT"),
    sandbox: { platform: "linux", cache: falsyCache, platforms: { linux: falsy.adapter } },
  });
  const err = await t2.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.strictEqual([...falsyCache.values()][0], false);
});

// ─── A5: build 返回 null → direct 且 probeCalls===0 ───────────────────────────
test("A5: build 返回 null → direct 且 probeCalls===0（零缓存写入）", async () => {
  let probeCalls = 0;
  let buildCalls = 0;
  const cache = new Map();
  const nullAdapter = {
    build() {
      buildCalls += 1;
      return null;
    },
    probe() {
      probeCalls += 1;
      return true;
    },
  };

  // 未放行 → PAC_ISOLATION_REQUIRED 且零探测
  const fetchDenied = createFakeFetch({ default: "never" });
  const tDenied = createEntryTransport(pacEntry("a5-null-deny"), {
    fetch: fetchDenied,
    spawnProcess: () => makeStubChildWithOutcome("SDIRECT"),
    sandbox: { platform: "linux", cache, platforms: { linux: nullAdapter } },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(probeCalls, 0);
  assert.ok(buildCalls >= 1);
  assert.equal(cache.size, 0);

  // 放行 → direct 且零探测
  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  const tAllowed = createEntryTransport(pacEntry("a5-null-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawns.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "linux", cache, platforms: { linux: nullAdapter } },
    allowUnsandboxedPac: true,
  });
  await tAllowed.fetch(TARGET);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, process.execPath);
  assert.deepEqual(spawns[0].args, DIRECT_ARGS);
  assert.equal(probeCalls, 0);
  assert.equal(cache.size, 0);
});

// ─── A6: 共享 cache 跨两个 transport（不同 URL）probe 只调一次（true/false 同验） ──
for (const probeOutcome of [true, false]) {
  test(`A6 (probe=${probeOutcome}): 共享 cache 跨两个 transport（不同 URL）probe 只调一次`, async () => {
    const cache = new Map();
    const { adapter, counts } = makeFakeAdapter({
      command: "/fake/linux-helper",
      argsFactory: (common) => ["--wrap", common.workerPath],
      probeResult: probeOutcome,
    });
    const spawns = [];
    const expectedCmd = probeOutcome ? "/fake/linux-helper" : process.execPath;

    for (const seq of ["url-1", "url-2"]) {
      const fetchFn = createFakeFetch({ default: "never" });
      declarePacOk(fetchFn);
      const url = `${TARGET}&seq=${seq}`;
      fetchFn.when(url).responds({ status: 200, body: { ok: true } });
      const transport = createEntryTransport(pacEntry(`a6-${probeOutcome}-${seq}`), {
        fetch: fetchFn,
        spawnProcess: (cmd, args) => {
          spawns.push({ cmd, args });
          return makeStubChildWithOutcome("SDIRECT");
        },
        sandbox: { platform: "linux", cache, platforms: { linux: adapter } },
        allowUnsandboxedPac: !probeOutcome,
      });
      const res = await transport.fetch(url);
      assert.equal(res.status, 200);
    }

    assert.equal(counts().probeCalls, 1, "跨两个 transport 共享 cache 时 probe 只调 1 次");
    assert.equal(spawns.length, 2);
    assert.equal(spawns[0].cmd, expectedCmd);
    assert.equal(spawns[1].cmd, expectedCmd);
  });
}

// ─── A7: 同一共享 Map、同路径同 exec/worker，linux true 与 win32 false 不串 ──
test("A7: 同一共享 Map、同路径同 exec/worker，linux probe=true 与 win32 probe=false 不串", async () => {
  const sharedCache = new Map();
  const sharedSandboxExecPath = "/shared/sandbox-bin";
  const sharedExecPath = "/shared/node";
  const sharedWorkerPath = "/shared/worker.js";

  const linuxMock = makeFakeAdapter({
    command: "/fake/linux-helper",
    argsFactory: (common) => ["--linux", common.workerPath],
    probeResult: true,
  });
  const win32Mock = makeFakeAdapter({
    command: "/fake/win32-helper",
    argsFactory: (common) => ["--win32", common.workerPath],
    probeResult: false,
  });

  const platforms = { linux: linuxMock.adapter, win32: win32Mock.adapter };

  // linux: probe=true → 未放行也通过，包裹 spawn
  const fetchLinux = createFakeFetch({ default: "never" });
  declarePacOk(fetchLinux);
  fetchLinux.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsLinux = [];
  const tLinux = createEntryTransport(pacEntry("a7-linux"), {
    fetch: fetchLinux,
    spawnProcess: (cmd, args) => {
      spawnsLinux.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "linux",
      sandboxExecPath: sharedSandboxExecPath,
      execPath: sharedExecPath,
      workerPath: sharedWorkerPath,
      cache: sharedCache,
      platforms,
    },
  });
  await tLinux.fetch(TARGET);
  assert.equal(spawnsLinux.length, 1);
  assert.equal(spawnsLinux[0].cmd, "/fake/linux-helper");
  assert.equal(linuxMock.counts().probeCalls, 1);

  // win32: 同路径同 Map，probe=false → 不串 linux 的 true，落 PAC_ISOLATION_REQUIRED
  const fetchWin32 = createFakeFetch({ default: "never" });
  const spawnsWin32 = [];
  const tWin32 = createEntryTransport(pacEntry("a7-win32"), {
    fetch: fetchWin32,
    spawnProcess: (cmd, args) => {
      spawnsWin32.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "win32",
      sandboxExecPath: sharedSandboxExecPath,
      execPath: sharedExecPath,
      workerPath: sharedWorkerPath,
      cache: sharedCache,
      platforms,
    },
  });
  const winErr = await tWin32.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(winErr?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(spawnsWin32.length, 0);
  assert.equal(win32Mock.counts().probeCalls, 1);

  // 再跑一次 linux，验证未被 win32 污染
  const fetchLinux2 = createFakeFetch({ default: "never" });
  declarePacOk(fetchLinux2);
  fetchLinux2.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsLinux2 = [];
  const tLinux2 = createEntryTransport(pacEntry("a7-linux-2"), {
    fetch: fetchLinux2,
    spawnProcess: (cmd, args) => {
      spawnsLinux2.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "linux",
      sandboxExecPath: sharedSandboxExecPath,
      execPath: sharedExecPath,
      workerPath: sharedWorkerPath,
      cache: sharedCache,
      platforms,
    },
  });
  await tLinux2.fetch(TARGET);
  assert.equal(spawnsLinux2[0].cmd, "/fake/linux-helper");
  assert.equal(linuxMock.counts().probeCalls, 1);

  assert.equal(sharedCache.size, 2);
  const keys = [...sharedCache.keys()].map(String);
  assert.ok(keys.some((k) => k.includes("linux")), `cache key 应含 linux，实际：${JSON.stringify(keys)}`);
  assert.ok(keys.some((k) => k.includes("win32")), `cache key 应含 win32，实际：${JSON.stringify(keys)}`);
});

// ─── A8: 同平台换 sandboxExecPath / execPath / workerPath 各触发新探测 ──────────────
test("A8: 同平台换 sandboxExecPath 或 execPath 或 workerPath 各触发新探测、相同四元组复用不再探", async () => {
  const cache = new Map();
  const { adapter, counts } = makeFakeAdapter({
    command: "/fake/linux-helper",
    argsFactory: (common) => ["--wrap", common.workerPath],
    probeResult: true,
  });

  async function runTuple({ sandboxExecPath, execPath, workerPath }, tag) {
    const fetchFn = createFakeFetch({ default: "never" });
    declarePacOk(fetchFn);
    fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
    const t = createEntryTransport(pacEntry(`a8-${tag}`), {
      fetch: fetchFn,
      spawnProcess: () => makeStubChildWithOutcome("SDIRECT"),
      sandbox: {
        platform: "linux",
        sandboxExecPath,
        execPath,
        workerPath,
        cache,
        platforms: { linux: adapter },
      },
    });
    const res = await t.fetch(TARGET);
    assert.equal(res.status, 200);
  }

  await runTuple({ sandboxExecPath: "/sbx/1", execPath: "/node/1", workerPath: "/worker/1.js" }, "1a");
  assert.equal(counts().probeCalls, 1);

  // 相同四元组复用不再探
  await runTuple({ sandboxExecPath: "/sbx/1", execPath: "/node/1", workerPath: "/worker/1.js" }, "1b");
  assert.equal(counts().probeCalls, 1);

  // 换 sandboxExecPath → 新探测
  await runTuple({ sandboxExecPath: "/sbx/2", execPath: "/node/1", workerPath: "/worker/1.js" }, "2");
  assert.equal(counts().probeCalls, 2);

  // 换 execPath → 新探测
  await runTuple({ sandboxExecPath: "/sbx/1", execPath: "/node/2", workerPath: "/worker/1.js" }, "3");
  assert.equal(counts().probeCalls, 3);

  // 换 workerPath → 新探测
  await runTuple({ sandboxExecPath: "/sbx/1", execPath: "/node/1", workerPath: "/worker/2.js" }, "4");
  assert.equal(counts().probeCalls, 4);

  // 再次复用已探测的四元组 → 不再探
  await runTuple({ sandboxExecPath: "/sbx/2", execPath: "/node/1", workerPath: "/worker/1.js" }, "2b");
  assert.equal(counts().probeCalls, 4);
  assert.equal(cache.size, 4);
});

// ─── D1: darwin + probe=true → 未放行透明、包裹 args 逐字节 ──────────────────────
test("D1: darwin + flat probe=true → 未放行透明、包裹 args 与 buildPacSandboxProfile 逐字节一致", async () => {
  const fetchFn = createFakeFetch({ default: "never" });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  let probeCalls = 0;

  const built = buildPacSandboxProfile({
    execPath: process.execPath,
    workerPath: PAC_WORKER_FILE,
    cwd: process.cwd(),
  });
  assert.ok(built);

  const transport = createEntryTransport(pacEntry("d1-darwin"), {
    fetch: fetchFn,
    spawnProcess: (cmd, args) => {
      spawns.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "darwin",
      sandboxExecPath: "/usr/bin/sandbox-exec",
      probe: () => {
        probeCalls += 1;
        return true;
      },
      cache: new Map(),
    },
  });

  const res = await transport.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(probeCalls, 1);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, "/usr/bin/sandbox-exec");
  assert.deepEqual(spawns[0].args, [
    "-p",
    built.profile,
    realpathSync(process.execPath),
    "--max-old-space-size=24",
    PAC_WORKER_FILE,
  ]);
});

// ─── D2: darwin + probe=false → 未放行拒、放行 direct ────────────────────────────
test("D2: darwin + flat probe=false → 未放行 PAC_ISOLATION_REQUIRED；放行 direct", async () => {
  const cache = new Map();
  let probeCalls = 0;

  const fetchDenied = createFakeFetch({ default: "never" });
  const spawnsDenied = [];
  const tDenied = createEntryTransport(pacEntry("d2-deny"), {
    fetch: fetchDenied,
    spawnProcess: (cmd, args) => {
      spawnsDenied.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "darwin",
      probe: () => {
        probeCalls += 1;
        return false;
      },
      cache,
    },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
  assert.equal(spawnsDenied.length, 0);
  assert.equal(probeCalls, 1);

  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsAllowed = [];
  const tAllowed = createEntryTransport(pacEntry("d2-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawnsAllowed.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "darwin",
      probe: () => {
        probeCalls += 1;
        return false;
      },
      cache,
    },
    allowUnsandboxedPac: true,
  });
  await tAllowed.fetch(TARGET);
  assert.equal(spawnsAllowed.length, 1);
  assert.equal(spawnsAllowed[0].cmd, process.execPath);
  assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
  assert.equal(probeCalls, 1);
});

// ─── L1: win32 无 adapter（仅传 flat probe:()=>true）→ 零 probe、直 spawn ───
// #335 注：win32 生产适配器落地后，「win32=无适配器平台」前提仅在 helper 路径不可解析的宿主成立
// （win32+arm64 无产物；darwin/linux 上的 win32 模拟经 build 的 process.platform guard 一律 null，
// 与 #335 前行为逐字节一致）；真实 win32 CI 上前提失效（适配器存在且探针可过），整格 SKIP 注明。
for (const platform of ["win32"]) {
  test(
    `L1 (${platform}): 无 adapter（仅传 flat probe:()=>true）→ 零 probe、零 cache、未放行拒、放行 direct`,
    {
      skip:
        process.platform === "win32"
          ? "#335 win32 生产适配器已落地，『win32=无适配器』前提在真实 win32 失效；win32 分派形态由 windows-pac-sandbox-335 与 W335-D* 注入格覆盖"
          : false,
    },
    async () => {
    let probeCalls = 0;
    const cache = new Map();

    const fetchDenied = createFakeFetch({ default: "never" });
    const spawnsDenied = [];
    const tDenied = createEntryTransport(pacEntry(`l1-deny-${platform}`), {
      fetch: fetchDenied,
      spawnProcess: (cmd, args) => {
        spawnsDenied.push({ cmd, args });
        return makeStubChildWithOutcome("SDIRECT");
      },
      sandbox: {
        platform,
        probe: () => {
          probeCalls += 1;
          return true;
        },
        cache,
      },
    });
    const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
    assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
    assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
    assert.equal(spawnsDenied.length, 0);
    assert.equal(probeCalls, 0);
    assert.equal(cache.size, 0);

    const fetchAllowed = createFakeFetch({ default: "never" });
    declarePacOk(fetchAllowed);
    fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawnsAllowed = [];
    const tAllowed = createEntryTransport(pacEntry(`l1-allow-${platform}`), {
      fetch: fetchAllowed,
      spawnProcess: (cmd, args) => {
        spawnsAllowed.push({ cmd, args });
        return makeStubChildWithOutcome("SDIRECT");
      },
      sandbox: {
        platform,
        probe: () => {
          probeCalls += 1;
          return true;
        },
        cache,
      },
      allowUnsandboxedPac: true,
    });
    const res = await tAllowed.fetch(TARGET);
    assert.equal(res.status, 200);
    assert.equal(spawnsAllowed.length, 1);
    assert.equal(spawnsAllowed[0].cmd, process.execPath);
    assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
    assert.equal(probeCalls, 0);
    assert.equal(cache.size, 0);
  });
}

// ─── L3: 未知平台 direct ────────────────────────────────────────────────────────
test("L3: 未知平台（无 adapter）→ 零 probe、零 cache、未放行拒、放行 direct", async () => {
  let probeCalls = 0;
  const cache = new Map();

  const fetchDenied = createFakeFetch({ default: "never" });
  const tDenied = createEntryTransport(pacEntry("l3-deny"), {
    fetch: fetchDenied,
    spawnProcess: () => makeStubChildWithOutcome("SDIRECT"),
    sandbox: {
      platform: "freebsd",
      probe: () => {
        probeCalls += 1;
        return true;
      },
      cache,
    },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(probeCalls, 0);
  assert.equal(cache.size, 0);

  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  const tAllowed = createEntryTransport(pacEntry("l3-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawns.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "freebsd",
      probe: () => {
        probeCalls += 1;
        return true;
      },
      cache,
    },
    allowUnsandboxedPac: true,
  });
  await tAllowed.fetch(TARGET);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, process.execPath);
  assert.deepEqual(spawns[0].args, DIRECT_ARGS);
  assert.equal(probeCalls, 0);
  assert.equal(cache.size, 0);
});

// ─── L1b: linux 有生产 adapter，仍不得借用 flat sandbox.probe ───────────────────
test("L1b (linux): 有生产 adapter 但仍不得借用 flat sandbox.probe:()=>true（缺helper时拒/放行direct）", async () => {
  let flatProbeCalls = 0;
  const cache = new Map();

  const fetchDenied = createFakeFetch({ default: "never" });
  const spawnsDenied = [];
  const tDenied = createEntryTransport(pacEntry("l1b-linux-deny"), {
    fetch: fetchDenied,
    spawnProcess: (cmd, args) => {
      spawnsDenied.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "linux",
      sandboxExecPath: "/nonexistent/fleetseek-linux-sandbox-helper",
      probe: () => {
        flatProbeCalls += 1;
        return true;
      },
      cache,
    },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
  assert.equal(spawnsDenied.length, 0);
  assert.equal(flatProbeCalls, 0, "flat sandbox.probe 为 darwin 专用，linux 不得借用");
  assert.equal(cache.size, 1);

  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsAllowed = [];
  const tAllowed = createEntryTransport(pacEntry("l1b-linux-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawnsAllowed.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "linux",
      sandboxExecPath: "/nonexistent/fleetseek-linux-sandbox-helper",
      probe: () => {
        flatProbeCalls += 1;
        return true;
      },
      cache,
    },
    allowUnsandboxedPac: true,
  });
  const res = await tAllowed.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(spawnsAllowed.length, 1);
  assert.equal(spawnsAllowed[0].cmd, process.execPath);
  assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
  assert.equal(flatProbeCalls, 0);
});

// ─── Z1: 闸只读布尔反向钉 ───────────────────────────────────────────────────────
test("Z1: 闸只读 sandboxed 布尔反向钉（非 darwin 假 adapter probe=true 未放行也通过）", async () => {
  const fetchFn = createFakeFetch({ default: "never" });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawns = [];
  const { adapter, counts } = makeFakeAdapter({
    command: "/fake/custom-os-sandbox",
    argsFactory: (common) => ["--sandbox", common.workerPath],
    probeResult: true,
  });

  const transport = createEntryTransport(pacEntry("z1-bool-gate"), {
    fetch: fetchFn,
    spawnProcess: (cmd, args) => {
      spawns.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: {
      platform: "openbsd",
      cache: new Map(),
      platforms: { openbsd: adapter },
    },
  });

  const res = await transport.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(counts().probeCalls, 1);
  assert.equal(spawns.length, 1);
  assert.equal(spawns[0].cmd, "/fake/custom-os-sandbox");
  assert.deepEqual(spawns[0].args, ["--sandbox", PAC_WORKER_FILE]);
});

// ─── Z5: 缺省读 process.platform 分派（win32 无 adapter 落 direct） ────────────────
// #335 注：同 L1——真实 win32 上「win32=无适配器」前提失效，整格 SKIP 注明；darwin/linux 的
// win32 模拟经 build guard 与 #335 前行为逐字节一致，照常跑。
for (const simulatedPlatform of ["win32"]) {
  test(
    `Z5 (${simulatedPlatform}): 不传 sandbox 时缺省读 process.platform → 未放行拒、放行 direct`,
    {
      skip:
        process.platform === "win32"
          ? "#335 win32 生产适配器已落地，『win32=无适配器』前提在真实 win32 失效；win32 分派形态由 windows-pac-sandbox-335 与 W335-D* 注入格覆盖"
          : false,
    },
    async () => {
    const origDesc = Object.getOwnPropertyDescriptor(process, "platform");
    assert.ok(origDesc, "process.platform descriptor 必须存在");
    try {
      Object.defineProperty(process, "platform", {
        value: simulatedPlatform,
        configurable: true,
      });
      assert.equal(process.platform, simulatedPlatform);

      const fetchDenied = createFakeFetch({ default: "never" });
      const spawnsDenied = [];
      const tDenied = createEntryTransport(pacEntry(`z5-deny-${simulatedPlatform}`), {
        fetch: fetchDenied,
        spawnProcess: (cmd, args) => {
          spawnsDenied.push({ cmd, args });
          return makeStubChildWithOutcome("SDIRECT");
        },
      });
      const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
      assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
      assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
      assert.equal(spawnsDenied.length, 0);

      const fetchAllowed = createFakeFetch({ default: "never" });
      declarePacOk(fetchAllowed);
      fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
      const spawnsAllowed = [];
      const tAllowed = createEntryTransport(pacEntry(`z5-allow-${simulatedPlatform}`), {
        fetch: fetchAllowed,
        spawnProcess: (cmd, args) => {
          spawnsAllowed.push({ cmd, args });
          return makeStubChildWithOutcome("SDIRECT");
        },
        allowUnsandboxedPac: true,
      });
      const res = await tAllowed.fetch(TARGET);
      assert.equal(res.status, 200);
      assert.equal(spawnsAllowed.length, 1);
      assert.equal(spawnsAllowed[0].cmd, process.execPath);
      assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
    } finally {
      Object.defineProperty(process, "platform", origDesc);
    }
  });
}

// #351: Z5b 通过真实能力探针（defaultLinuxProbe）判定当前宿主/内核是否具备隔离能力，不以平台或环境变量静态假定。
test("Z5b (linux): 不传 sandbox 时缺省读 process.platform 分派 linux 生产适配器", async () => {
  const origDesc = Object.getOwnPropertyDescriptor(process, "platform");
  assert.ok(origDesc, "process.platform descriptor 必须存在");
  try {
    Object.defineProperty(process, "platform", {
      value: "linux",
      configurable: true,
    });
    assert.equal(process.platform, "linux");

    const fetchFn = createFakeFetch({ default: "never" });
    declarePacOk(fetchFn);
    fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
    const spawns = [];
    const transport = createEntryTransport(pacEntry("z5b-linux-default"), {
      fetch: fetchFn,
      spawnProcess: (cmd, args) => {
        spawns.push({ cmd, args });
        return makeStubChildWithOutcome("SDIRECT");
      },
    });
    const out = await transport.fetch(TARGET).then(
      (res) => ({ ok: true, res }),
      (err) => ({ ok: false, err }),
    );
    const expectedHelper = resolveLinuxSandboxHelperPath();
    const built = expectedHelper
      ? buildLinuxPacSandboxProfile({ execPath: process.execPath, workerPath: PAC_WORKER_FILE })
      : null;
    const capable = Boolean(
      expectedHelper &&
        built &&
        defaultLinuxProbe({
          sandboxExecPath: expectedHelper,
          profile: built.profile,
          execRealpath: built.execRealpath,
          workerPath: PAC_WORKER_FILE,
        }),
    );
    if (capable) {
      assert.equal(out.ok, true, `Linux 宿主缺省路径应通过真实探测并包裹 spawn：${out.err?.message}`);
      assert.equal(out.res?.status, 200);
      assert.equal(fetchFn.count(SYNTHETIC_PAC), 1);
      assert.equal(spawns.length, 1);
      assert.equal(spawns[0].cmd, expectedHelper);
      assert.equal(spawns[0].args[0], built.profile);
      assert.equal(spawns[0].args[1], realpathSync(process.execPath));
      assert.equal(spawns[0].args[2], "--max-old-space-size=24");
      assert.equal(spawns[0].args[3], PAC_WORKER_FILE);
    } else {
      assert.equal(out.ok, false);
      assert.equal(out.err?.code, "PAC_ISOLATION_REQUIRED");
      assert.equal(fetchFn.count(SYNTHETIC_PAC), 0);
      assert.equal(fetchFn.count(TARGET), 0);
      assert.equal(spawns.length, 0);
    }
  } finally {
    Object.defineProperty(process, "platform", origDesc);
  }
});

// ─── #335（Refs #335）：win32 分派扩格（全平台可跑；注入 fake，不依赖 Windows 产物）──────────

/** win32 shim 工厂假件：记录工件入参，send→message→close 全链路可收敛。 */
function makeFakeWinShimFactory() {
  const calls = [];
  const factory = (win32) => {
    calls.push(win32);
    const shim = new EventEmitter();
    shim.pid = null; // ack 前 null（对齐生产 shim 语义：watchdog/RSS 块自然跳过）
    shim.sent = [];
    shim.send = (msg) => {
      shim.sent.push(msg);
      queueMicrotask(() => {
        shim.emit("message", { id: msg.id, outcome: "SDIRECT" });
        shim.emit("close", 0);
      });
    };
    shim.kill = () => {};
    return shim;
  };
  return { factory, calls };
}

test("W335-D1: win32 适配器存在——PAC_SANDBOX_PLATFORMS.win32 build/probe 齐备且 probe=defaultWindowsProbe", () => {
  assert.ok(Object.hasOwn(PAC_SANDBOX_PLATFORMS, "win32"), "#335 后 win32 必须有生产适配器");
  const win32 = PAC_SANDBOX_PLATFORMS.win32;
  assert.equal(typeof win32.build, "function");
  assert.equal(typeof win32.probe, "function");
  assert.equal(win32.probe, defaultWindowsProbe);
});

test("W335-D2: win32 helper 路径解析——x64 有产物路径，arm64/其余架构 null（→ direct → OSB-004）", () => {
  const x64 = resolveWindowsSandboxHelperPath("x64");
  assert.equal(typeof x64, "string");
  assert.ok(x64.includes("windows-sandbox"));
  assert.ok(x64.includes("helper-win32-x64.exe"));
  assert.equal(resolveWindowsSandboxHelperPath("arm64"), null, "win32+arm64 无产物 → null");
  assert.equal(resolveWindowsSandboxHelperPath("ia32"), null);
  assert.equal(resolveWindowsSandboxHelperPath(""), null);
});

test("W335-D3: win32 helper 路径不可解析（sandboxExecPath null，arm64 同形）→ build null → direct → OSB-004、零 probe 零 cache", async () => {
  const cache = new Map();

  const fetchDenied = createFakeFetch({ default: "never" });
  const spawnsDenied = [];
  const tDenied = createEntryTransport(pacEntry("w335-d3-deny"), {
    fetch: fetchDenied,
    spawnProcess: (cmd, args) => {
      spawnsDenied.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "win32", sandboxExecPath: null, cache },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
  assert.equal(spawnsDenied.length, 0);
  assert.equal(cache.size, 0, "build null 必须零 probe 零 cache");

  const fetchAllowed = createFakeFetch({ default: "never" });
  declarePacOk(fetchAllowed);
  fetchAllowed.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnsAllowed = [];
  const tAllowed = createEntryTransport(pacEntry("w335-d3-allow"), {
    fetch: fetchAllowed,
    spawnProcess: (cmd, args) => {
      spawnsAllowed.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "win32", sandboxExecPath: null, cache },
    allowUnsandboxedPac: true,
  });
  const res = await tAllowed.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(spawnsAllowed.length, 1);
  assert.equal(spawnsAllowed[0].cmd, process.execPath);
  assert.deepEqual(spawnsAllowed[0].args, DIRECT_ARGS);
  assert.equal(cache.size, 0);
});

test("W335-D4: win32 sandboxExecPath 空串 → build null → direct → OSB-004、零 cache", async () => {
  const cache = new Map();
  const fetchDenied = createFakeFetch({ default: "never" });
  const spawns = [];
  const tDenied = createEntryTransport(pacEntry("w335-d4-deny"), {
    fetch: fetchDenied,
    spawnProcess: (cmd, args) => {
      spawns.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    sandbox: { platform: "win32", sandboxExecPath: "", cache },
  });
  const err = await tDenied.fetch(TARGET).then(() => null, (e) => e);
  assert.equal(err?.code, "PAC_ISOLATION_REQUIRED");
  assert.equal(fetchDenied.count(SYNTHETIC_PAC), 0);
  assert.equal(spawns.length, 0);
  assert.equal(cache.size, 0);
});

test("W335-D5: win32 shim 工厂注入面等价——spawnSpec.win32 透传、工厂收到工件、send/message/close 全链路收敛、不经 spawnProcess", async () => {
  const helperExe = "C:\\fleetseek\\helper-win32-x64.exe";
  const execRealpath = "C:\\nodejs\\node.exe";
  const launchConfig = Buffer.from(
    JSON.stringify({ mode: "launch", exe: execRealpath, argv: ["--preserve-symlinks-main"], profileName: "fsk335testr0" }),
  ).toString("base64");
  let buildCalls = 0;
  let probeCalls = 0;
  const adapter = {
    build(common) {
      buildCalls += 1;
      return {
        platform: "win32",
        command: helperExe,
        args: [],
        probeData: {
          sandboxExecPath: helperExe,
          execRealpath,
          workerPath: common.workerPath,
          workerRealpath: PAC_WORKER_FILE,
        },
        win32: { helperExe, launchConfig, execRealpath, workerRealpath: PAC_WORKER_FILE },
      };
    },
    probe() {
      probeCalls += 1;
      return true;
    },
  };
  const { factory, calls } = makeFakeWinShimFactory();
  const fetchFn = createFakeFetch({ default: "never" });
  declarePacOk(fetchFn);
  fetchFn.when(TARGET).responds({ status: 200, body: { ok: true } });
  const spawnCalls = [];
  const transport = createEntryTransport(pacEntry("w335-d5"), {
    fetch: fetchFn,
    spawnProcess: (cmd, args) => {
      spawnCalls.push({ cmd, args });
      return makeStubChildWithOutcome("SDIRECT");
    },
    spawnWindowsSandboxWorker: factory,
    sandbox: { platform: "win32", cache: new Map(), platforms: { win32: adapter } },
  });
  const res = await transport.fetch(TARGET);
  assert.equal(res.status, 200);
  assert.equal(buildCalls, 2, "闸＋runPacWorker 各 build 一次（与 A2 同形）");
  assert.equal(probeCalls, 1, "探测结论缓存复用");
  assert.equal(spawnCalls.length, 0, "win32 分支不得经 spawnProcess");
  assert.equal(calls.length, 1, "shim 工厂只被 runPacWorker 调用一次");
  assert.deepEqual(calls[0], { helperExe, launchConfig, execRealpath, workerRealpath: PAC_WORKER_FILE });
  assert.equal(fetchFn.callsFor(TARGET)[0]?.init?.route?.kind, "direct");
});

test("W335-D6: win32 探测失败 → direct → OSB-004（defaultWindowsProbe 单元口径：非法/缺失输入一律 false 永不抛）", () => {
  // 分派层 probe=false→direct→OSB-004 已由 A3（win32 注入格）覆盖；此处锁定生产探针的 false 口径。
  assert.equal(defaultWindowsProbe(), false);
  assert.equal(defaultWindowsProbe({}), false);
  assert.equal(
    defaultWindowsProbe({
      sandboxExecPath: "/nonexistent/fleetseek-335-dispatch.exe",
      execRealpath: "C:\\nodejs\\node.exe",
      workerRealpath: PAC_WORKER_FILE,
    }),
    false,
  );
  assert.equal(
    defaultWindowsProbe({ sandboxExecPath: "C:\\bad\nhelper.exe", execRealpath: "C:\\nodejs\\node.exe", workerRealpath: PAC_WORKER_FILE }),
    false,
  );
});
