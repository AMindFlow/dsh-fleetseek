#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const EXPECTED_HELPER_SHA256 = {
  x64: '98ca82fd1a732f8590d0f5fe3dcfb74a764ec33fa14188c18b2f069e10ae0faa',
  arm64: '24643d8f7b672f667a62d5700c68d17f2958d9e4eebf185b6fade1b66e7aa09e',
};

const DEFAULT_GIT_REPO = 'https://github.com/AMindFlow/dsh-fleetseek.git';
const DEFAULT_TIMEOUT_MS = 90000;
const INSTALL_TIMEOUT_MS = 180000;
const PROBE_QUERY = 'wp-060 acceptance query';
const EXPECTED_RESULT_URL = 'https://acceptance.example/wp-060-result';
const EXPECTED_PROVIDER_TITLE = '千帆 FleetSeek';
const SIMULATION_NOTE =
  'Seccomp-BPF simulation intercepts __NR_landlock_create_ruleset, __NR_landlock_add_rule, and __NR_landlock_restrict_self to return EOPNOTSUPP; this simulates a Landlock-disabled environment in userspace and is not a real kernel EOPNOTSUPP.';

const BING_RSS_XML = `<?xml version="1.0" encoding="utf-8" ?>
<rss version="2.0">
  <channel>
    <title>Bing</title>
    <item>
      <title>WP-060 local PAC route acceptance result</title>
      <link>${EXPECTED_RESULT_URL}</link>
      <description>wp-060 acceptance marker</description>
      <pubDate>Wed, 17 Dec 2026 12:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>
`;

function usage() {
  return [
    'Usage: run-host-acceptance.mjs [options]',
    '',
    'Required:',
    '  --dsh-bin <path>            Path to @deepseek-ai/dsh/lib/bin.js',
    '  --out <path>                Output JSON report path',
    '  --candidate-tgz <path>      Local candidate npm tarball (mutually exclusive with --git-commit)',
    '  --git-commit <40-hex-sha>   40-char git commit SHA (mutually exclusive with --candidate-tgz)',
    '',
    'Optional:',
    `  --arch <x64|arm64>          Target arch (default: ${process.arch})`,
    `  --git-repo <url>            Git repository URL (default: ${DEFAULT_GIT_REPO})`,
    '  --no-landlock-bin <path>    Compiled no-landlock-run binary (required for --negative / --with-negative)',
    '  --negative                  Run only negative seccomp Landlock-disabled check',
    '  --with-negative             Run positive check, then negative seccomp check on same DSH_HOME',
    `  --timeout-ms <ms>           Host + probe phase timeout in ms (default: ${DEFAULT_TIMEOUT_MS})`,
    '  --keep-temp                 Retain temporary directory after completion',
    '  -h, --help                  Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    dshBin: null,
    arch: process.arch === 'x64' ? 'x64' : process.arch === 'arm64' ? 'arm64' : process.arch,
    candidateTgz: null,
    gitCommit: null,
    gitRepo: DEFAULT_GIT_REPO,
    noLandlockBin: null,
    negative: false,
    withNegative: false,
    out: null,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    keepTemp: false,
    help: false,
  };

  const requireValue = (flag, i) => {
    if (i + 1 >= argv.length) {
      throw new Error(`Missing value for ${flag}`);
    }
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--dsh-bin':
        opts.dshBin = requireValue(arg, i);
        i += 1;
        break;
      case '--arch':
        opts.arch = requireValue(arg, i);
        i += 1;
        break;
      case '--candidate-tgz':
        opts.candidateTgz = requireValue(arg, i);
        i += 1;
        break;
      case '--git-commit':
        opts.gitCommit = requireValue(arg, i);
        i += 1;
        break;
      case '--git-repo':
        opts.gitRepo = requireValue(arg, i);
        i += 1;
        break;
      case '--no-landlock-bin':
        opts.noLandlockBin = requireValue(arg, i);
        i += 1;
        break;
      case '--negative':
        opts.negative = true;
        break;
      case '--with-negative':
        opts.withNegative = true;
        break;
      case '--out':
        opts.out = requireValue(arg, i);
        i += 1;
        break;
      case '--timeout-ms': {
        const raw = requireValue(arg, i);
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new Error(`Invalid --timeout-ms: ${raw}`);
        }
        opts.timeoutMs = parsed;
        i += 1;
        break;
      }
      case '--keep-temp':
        opts.keepTemp = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

function validateArgs(opts) {
  if (!opts.dshBin) {
    throw new Error('--dsh-bin is required');
  }
  if (!opts.out) {
    throw new Error('--out is required');
  }
  if (opts.candidateTgz && opts.gitCommit) {
    throw new Error('--candidate-tgz and --git-commit are mutually exclusive');
  }
  if (!opts.candidateTgz && !opts.gitCommit) {
    throw new Error('Exactly one of --candidate-tgz or --git-commit is required');
  }
  if (opts.gitCommit && !/^[0-9a-f]{40}$/i.test(opts.gitCommit)) {
    throw new Error('--git-commit must be a 40-character hexadecimal SHA');
  }
  if (!['x64', 'arm64'].includes(opts.arch)) {
    throw new Error(`--arch must be x64 or arm64 (got: ${opts.arch})`);
  }
  if (opts.negative && opts.withNegative) {
    throw new Error('--negative and --with-negative are mutually exclusive');
  }
  if ((opts.negative || opts.withNegative) && !opts.noLandlockBin) {
    throw new Error('--no-landlock-bin is required when --negative or --with-negative is used');
  }
  if (!existsSync(resolve(opts.dshBin))) {
    throw new Error(`--dsh-bin does not exist: ${opts.dshBin}`);
  }
  if (opts.candidateTgz && !existsSync(resolve(opts.candidateTgz))) {
    throw new Error(`--candidate-tgz does not exist: ${opts.candidateTgz}`);
  }
  if (opts.noLandlockBin) {
    const resolvedNoLandlock = resolve(opts.noLandlockBin);
    if (!existsSync(resolvedNoLandlock)) {
      throw new Error(`--no-landlock-bin does not exist: ${opts.noLandlockBin}`);
    }
    accessSync(resolvedNoLandlock, constants.X_OK);
  }
}

function redactSecrets(text) {
  return String(text).replace(/([?&]token=)[^\s&"']+/gi, '$1[REDACTED]');
}

function writeReport(outPath, report) {
  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  writeFileSync(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}

function parseSha256Sums(content) {
  const map = new Map();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([0-9a-f]{64})\s+(.+)$/i.exec(line);
    if (match) {
      map.set(match[2].trim(), match[1].toLowerCase());
    }
  }
  return map;
}

function parseOsRelease(content) {
  const out = { prettyName: null, id: null, versionId: null };
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key === 'PRETTY_NAME') out.prettyName = val;
    if (key === 'ID') out.id = val;
    if (key === 'VERSION_ID') out.versionId = val;
  }
  return out;
}

async function safeExecText(cmd, args, timeout = 15000) {
  try {
    const { stdout } = await execFileAsync(cmd, args, { timeout, encoding: 'utf8' });
    return stdout.trim();
  } catch {
    return null;
  }
}

async function collectMachineFacts(arch, dshBin) {
  const dshVersion = await safeExecText(process.execPath, [dshBin, '--version']);
  const uname = await safeExecText('uname', ['-srm']);
  const kernelRelease = await safeExecText('uname', ['-r']);
  let osRelease = { prettyName: null, id: null, versionId: null };
  if (existsSync('/etc/os-release')) {
    try {
      osRelease = parseOsRelease(readFileSync('/etc/os-release', 'utf8'));
    } catch {
      // ignore unreadable os-release
    }
  }
  return {
    arch,
    processArch: process.arch,
    nodeVersion: process.version,
    dshVersion,
    uname,
    kernelRelease,
    osRelease,
  };
}

async function reserveFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer();
    srv.unref();
    srv.once('error', rejectPort);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) rejectPort(err);
        else resolvePort(port);
      });
    });
  });
}

function yamlSingleQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function writeProfilePatch({ dshHome, entryId, arch, sourceTag, pacPort }) {
  const patchPath = join(dshHome, 'profiles', 'web', 'cordis.patch.yml');
  mkdirSync(dirname(patchPath), { recursive: true });
  const yaml = [
    '- id: search-chain',
    '  config:',
    '    entries:',
    `      - id: ${entryId}`,
    '        type: bing',
    `        name: ${yamlSingleQuote(`WP-060 acceptance (${arch}/${sourceTag})`)}`,
    '        enabled: true',
    '        proxy:',
    `          pac: http://127.0.0.1:${pacPort}/pac`,
    '    allowUnsandboxedPac: false',
    '- id: web',
    '  config:',
    '    fetchProvider: http',
    '    searchProvider: search-chain',
    '',
  ].join('\n');
  writeFileSync(patchPath, yaml, 'utf8');
  return patchPath;
}

function writeOverlayPatch(overlayPath, probePluginPath) {
  const yaml = [
    '- insert:',
    '    - id: wp060-acceptance-probe',
    `      name: ${yamlSingleQuote(probePluginPath)}`,
    '',
  ].join('\n');
  writeFileSync(overlayPath, yaml, 'utf8');
}

async function startLocalPacAndProxy(secureContext) {
  const state = {
    pacFetches: 0,
    pacPaths: [],
    connects: [],
    tlsRequests: [],
  };

  const openSockets = new Set();
  const trackSocket = (sock) => {
    openSockets.add(sock);
    sock.once('close', () => openSockets.delete(sock));
  };

  const proxyServer = http.createServer((_req, res) => {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('CONNECT ONLY\n');
  });

  proxyServer.on('connect', (req, clientSocket, head) => {
    trackSocket(clientSocket);
    state.connects.push({ target: req.url ?? '' });

    clientSocket.on('error', () => {
      clientSocket.destroy();
    });

    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length > 0) {
      clientSocket.unshift(head);
    }

    const tlsSocket = new tls.TLSSocket(clientSocket, {
      isServer: true,
      secureContext,
    });
    trackSocket(tlsSocket);

    let buffer = Buffer.alloc(0);
    let handled = false;

    tlsSocket.on('error', () => {
      tlsSocket.destroy();
    });

    tlsSocket.on('data', (chunk) => {
      if (handled) return;
      buffer = Buffer.concat([buffer, chunk]);
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) return;

      handled = true;
      const headerText = buffer.subarray(0, headerEnd).toString('utf8');
      const lines = headerText.split('\r\n');
      const requestLine = lines[0] ?? '';
      let hostHeader = null;
      for (let i = 1; i < lines.length; i += 1) {
        const match = /^host:\s*(.+)$/i.exec(lines[i]);
        if (match) {
          hostHeader = match[1].trim();
          break;
        }
      }

      state.tlsRequests.push({ requestLine, hostHeader });

      const bodyBuf = Buffer.from(BING_RSS_XML, 'utf8');
      const responseHead = [
        'HTTP/1.1 200 OK',
        'Content-Type: application/rss+xml; charset=utf-8',
        `Content-Length: ${bodyBuf.length}`,
        'Connection: close',
        '',
        '',
      ].join('\r\n');

      tlsSocket.write(responseHead);
      tlsSocket.write(bodyBuf);
      tlsSocket.end();
    });
  });

  await new Promise((resolveListen, rejectListen) => {
    proxyServer.once('error', rejectListen);
    proxyServer.listen(0, '127.0.0.1', () => resolveListen());
  });
  const proxyPort = proxyServer.address().port;

  const pacServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname !== '/pac') {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found\n');
      return;
    }
    state.pacFetches += 1;
    state.pacPaths.push(req.url || '/pac');
    const pacScript = [
      'function FindProxyForURL(url, host) {',
      `  if (host === "www.bing.com") return "PROXY 127.0.0.1:${proxyPort}";`,
      '  return "DIRECT";',
      '}',
      '',
    ].join('\n');
    res.writeHead(200, { 'content-type': 'application/x-ns-proxy-autoconfig' });
    res.end(pacScript);
  });

  await new Promise((resolveListen, rejectListen) => {
    pacServer.once('error', rejectListen);
    pacServer.listen(0, '127.0.0.1', () => resolveListen());
  });
  const pacPort = pacServer.address().port;

  return {
    state,
    pacPort,
    proxyPort,
    async close() {
      for (const sock of openSockets) {
        try {
          sock.destroy();
        } catch {
          // ignore
        }
      }
      openSockets.clear();
      pacServer.closeAllConnections?.();
      proxyServer.closeAllConnections?.();
      await Promise.all([
        new Promise((res) => pacServer.close(() => res())),
        new Promise((res) => proxyServer.close(() => res())),
      ]);
    },
  };
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  const exited = new Promise((res) => {
    child.once('exit', () => res());
  });
  try {
    child.kill('SIGTERM');
  } catch {
    return;
  }
  const winner = await Promise.race([
    exited.then(() => 'exited'),
    sleep(2000).then(() => 'timeout'),
  ]);
  if (winner === 'timeout' && child.exitCode === null && child.signalCode === null) {
    try {
      child.kill('SIGKILL');
    } catch {
      // ignore
    }
    await Promise.race([exited, sleep(1000)]);
  }
}

async function verifyWebApi(loginUrl, hostPort, deadline) {
  const loginRes = await fetch(loginUrl, { redirect: 'manual' });
  const setCookies =
    typeof loginRes.headers.getSetCookie === 'function' ? loginRes.headers.getSetCookie() : [];
  const cookiePairs = setCookies
    .map((c) => c.split(';')[0]?.trim())
    .filter((pair) => pair && pair.includes('='));

  if (cookiePairs.length === 0) {
    return {
      ok: false,
      status: loginRes.status,
      hasSearchChain: false,
      providers: [],
      error: `Web login did not return session cookies (HTTP ${loginRes.status})`,
    };
  }

  const cookieHeader = cookiePairs.join('; ');
  const apiUrl = `http://127.0.0.1:${hostPort}/api/web/listProviders`;
  let lastResult = {
    ok: false,
    status: null,
    hasSearchChain: false,
    providers: [],
    error: null,
  };

  const apiDeadline = Math.min(deadline, Date.now() + 15000);
  while (true) {
    try {
      const apiRes = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          Origin: `http://127.0.0.1:${hostPort}`,
          Host: `127.0.0.1:${hostPort}`,
        },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: 'wp060-list',
          method: 'web/listProviders',
          payload: { args: {} },
        }),
      });
      const json = await apiRes.json().catch(() => null);
      const searchList = Array.isArray(json?.result?.value?.search)
        ? json.result.value.search
        : Array.isArray(json?.value?.search)
          ? json.value.search
          : [];
      const providers = searchList.map((p) => ({
        id: p?.id ?? null,
        title: p?.title ?? null,
      }));
      const hasSearchChain = searchList.some(
        (p) => p?.id === 'search-chain' && p?.title === EXPECTED_PROVIDER_TITLE,
      );
      lastResult = {
        ok: apiRes.ok && hasSearchChain,
        status: apiRes.status,
        hasSearchChain,
        providers,
        error: apiRes.ok ? null : `HTTP ${apiRes.status}`,
      };
      if (lastResult.ok) {
        return lastResult;
      }
    } catch (err) {
      lastResult = {
        ok: false,
        status: null,
        hasSearchChain: false,
        providers: [],
        error: String(err?.message ?? err),
      };
    }

    if (Date.now() >= apiDeadline) {
      return lastResult;
    }
    await sleep(200);
  }
}

function buildAssertions(mode, { webApi, probe, traffic, allowUnsandboxedPac }) {
  const assertions = [];
  const push = (name, ok, expected, actual) => {
    assertions.push({ name, ok: Boolean(ok), expected, actual });
  };

  push(
    'allowUnsandboxedPac is false',
    allowUnsandboxedPac === false,
    false,
    allowUnsandboxedPac,
  );
  push(
    'Web API returned search-chain provider',
    webApi?.ok === true && webApi?.hasSearchChain === true,
    { ok: true, hasSearchChain: true, title: EXPECTED_PROVIDER_TITLE },
    { ok: webApi?.ok ?? false, hasSearchChain: webApi?.hasSearchChain ?? false, providers: webApi?.providers ?? [] },
  );

  if (mode === 'positive') {
    push('probe.ok is true', probe?.ok === true, true, probe?.ok ?? null);
    push(
      'probe returned expected acceptance result URL',
      probe?.value?.sources?.[0]?.url === EXPECTED_RESULT_URL,
      EXPECTED_RESULT_URL,
      probe?.value?.sources?.[0]?.url ?? null,
    );
    push('PAC fetched at least once', (traffic?.pacFetches ?? 0) >= 1, '>= 1', traffic?.pacFetches ?? 0);
    push(
      'CONNECT tunnel established to www.bing.com:443',
      (traffic?.connects?.length ?? 0) >= 1 &&
        traffic.connects.every((c) => c.target === 'www.bing.com:443'),
      'at least 1 CONNECT to www.bing.com:443',
      traffic?.connects ?? [],
    );
    push(
      'TLS request routed to Bing RSS endpoint with Host www.bing.com',
      (traffic?.tlsRequests?.length ?? 0) >= 1 &&
        String(traffic.tlsRequests[0]?.requestLine ?? '').includes(
          '/search?q=wp-060+acceptance+query&format=rss',
        ) &&
        traffic.tlsRequests[0]?.hostHeader === 'www.bing.com',
      {
        requestLineIncludes: '/search?q=wp-060+acceptance+query&format=rss',
        hostHeader: 'www.bing.com',
      },
      traffic?.tlsRequests?.[0] ?? null,
    );
  } else {
    push('probe.ok is false', probe?.ok === false, false, probe?.ok ?? null);
    push(
      'probe.error.code is CHAIN_UPSTREAM_FAILURES',
      probe?.error?.code === 'CHAIN_UPSTREAM_FAILURES',
      'CHAIN_UPSTREAM_FAILURES',
      probe?.error?.code ?? null,
    );
    push(
      'probe.error.details.attempts[0].code is PAC_ISOLATION_REQUIRED',
      probe?.error?.details?.attempts?.[0]?.code === 'PAC_ISOLATION_REQUIRED',
      'PAC_ISOLATION_REQUIRED',
      probe?.error?.details?.attempts?.[0]?.code ?? null,
    );
    push('zero PAC fetches', (traffic?.pacFetches ?? -1) === 0, 0, traffic?.pacFetches ?? null);
    push('zero CONNECT requests', (traffic?.connects?.length ?? -1) === 0, 0, traffic?.connects?.length ?? null);
    push('zero TLS requests', (traffic?.tlsRequests?.length ?? -1) === 0, 0, traffic?.tlsRequests?.length ?? null);
  }

  return assertions;
}

async function runHostPhase({
  mode,
  dshBin,
  dshHome,
  arch,
  sourceTag,
  overlayPath,
  certPath,
  secureContext,
  noLandlockBin,
  tempDir,
  timeoutMs,
}) {
  const result = {
    ok: false,
    allowUnsandboxedPac: false,
    ...(mode === 'negative' ? { simulationNote: SIMULATION_NOTE } : {}),
    webApi: null,
    probe: null,
    traffic: null,
    assertions: [],
    hostExitCode: null,
    hostLogsTail: [],
    error: null,
  };

  let servers = null;
  let child = null;

  try {
    servers = await startLocalPacAndProxy(secureContext);
    const entryId = `accept-pac-${arch}-${sourceTag}`;
    const profilePatchPath = writeProfilePatch({
      dshHome,
      entryId,
      arch,
      sourceTag,
      pacPort: servers.pacPort,
    });
    const configuredAllow = /^ {4}allowUnsandboxedPac:\s*(true|false)\s*$/m.exec(
      readFileSync(profilePatchPath, 'utf8'),
    );
    result.allowUnsandboxedPac = configuredAllow ? configuredAllow[1] === 'true' : null;

    const hostPort = await reserveFreePort();
    const probeOutPath = join(tempDir, `probe-${mode}.json`);
    const probeWaitMs = Math.min(30000, Math.max(5000, Math.floor(timeoutMs * 0.5)));

    const hostArgs = [
      dshBin,
      '--profile',
      'web',
      '--patch',
      overlayPath,
      '--no-open',
      '--port',
      String(hostPort),
    ];

    const cmd = mode === 'negative' ? noLandlockBin : process.execPath;
    const args = mode === 'negative' ? [process.execPath, ...hostArgs] : hostArgs;

    child = spawn(cmd, args, {
      env: {
        ...process.env,
        DSH_HOME: dshHome,
        NODE_EXTRA_CA_CERTS: certPath,
        WP060_PROBE_OUT: probeOutPath,
        WP060_PROBE_QUERY: PROBE_QUERY,
        WP060_PROBE_WAIT_MS: String(probeWaitMs),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const logLines = [];
    let loginUrl = null;
    let resolveLogin = null;
    const loginPromise = new Promise((res) => {
      resolveLogin = res;
    });

    let childExited = false;
    let exitInfo = { code: null, signal: null };
    child.once('exit', (code, signal) => {
      childExited = true;
      exitInfo = { code, signal };
      result.hostExitCode = code;
      if (resolveLogin) {
        resolveLogin(null);
        resolveLogin = null;
      }
    });

    const onChunk = (chunk) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        if (!rawLine) continue;
        const match = /dsh web:\s*(https?:\/\/127\.0\.0\.1:\d+\/\?token=\S+)/.exec(rawLine);
        if (match && !loginUrl) {
          loginUrl = match[1];
          if (resolveLogin) {
            resolveLogin(loginUrl);
            resolveLogin = null;
          }
        }
        const safeLine = redactSecrets(rawLine);
        logLines.push(safeLine);
        if (logLines.length > 60) {
          logLines.shift();
        }
      }
    };

    child.stdout.on('data', onChunk);
    child.stderr.on('data', onChunk);

    const deadline = Date.now() + timeoutMs;

    const detectedUrl = await Promise.race([
      loginPromise,
      sleep(Math.max(1000, deadline - Date.now())).then(() => 'timeout'),
    ]);

    if (detectedUrl === 'timeout') {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for "dsh web:" URL`);
    }
    if (!detectedUrl) {
      throw new Error(
        `DSH host exited prematurely (code=${exitInfo.code}, signal=${exitInfo.signal}) before emitting "dsh web:" URL`,
      );
    }

    result.webApi = await verifyWebApi(detectedUrl, hostPort, deadline);

    while (true) {
      if (existsSync(probeOutPath)) {
        try {
          result.probe = JSON.parse(readFileSync(probeOutPath, 'utf8'));
          break;
        } catch {
          // retry briefly in case of transient read glitch
        }
      }
      if (childExited && !existsSync(probeOutPath)) {
        throw new Error(
          `DSH host exited (code=${exitInfo.code}, signal=${exitInfo.signal}) before writing probe output`,
        );
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for probe output at ${probeOutPath}`);
      }
      await sleep(100);
    }

    result.traffic = {
      pacFetches: servers.state.pacFetches,
      pacPaths: [...servers.state.pacPaths],
      connects: [...servers.state.connects],
      tlsRequests: [...servers.state.tlsRequests],
    };
    result.hostLogsTail = logLines;

    result.assertions = buildAssertions(mode, {
      webApi: result.webApi,
      probe: result.probe,
      traffic: result.traffic,
      allowUnsandboxedPac: result.allowUnsandboxedPac,
    });
    result.ok = result.assertions.every((a) => a.ok);
  } catch (err) {
    result.error = String(err?.message ?? err);
    if (servers && !result.traffic) {
      result.traffic = {
        pacFetches: servers.state.pacFetches,
        pacPaths: [...servers.state.pacPaths],
        connects: [...servers.state.connects],
        tlsRequests: [...servers.state.tlsRequests],
      };
    }
    result.ok = false;
  } finally {
    await stopChildProcess(child);
    if (servers) {
      await servers.close();
    }
  }

  return result;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(usage());
      process.exit(0);
    }
    validateArgs(opts);
  } catch (err) {
    console.error(`Argument error: ${err.message}\n`);
    console.error(usage());
    process.exit(2);
  }

  const dshBin = resolve(opts.dshBin);
  const noLandlockBin = opts.noLandlockBin ? resolve(opts.noLandlockBin) : null;
  const candidateTgz = opts.candidateTgz ? resolve(opts.candidateTgz) : null;
  const installSpec = candidateTgz ? candidateTgz : `git+${opts.gitRepo}#${opts.gitCommit}`;
  const sourceTag = candidateTgz ? 'tgz' : 'git';
  const mode = opts.withNegative ? 'with-negative' : opts.negative ? 'negative' : 'positive';
  const runPositive = !opts.negative;
  const runNegative = opts.negative || opts.withNegative;

  const report = {
    schemaVersion: 1,
    ok: false,
    timestamp: new Date().toISOString(),
    arch: opts.arch,
    mode,
    source: candidateTgz
      ? { type: 'candidate-tgz', spec: installSpec, candidateTgz, sourceTag }
      : {
          type: 'git-commit',
          spec: installSpec,
          gitRepo: opts.gitRepo,
          gitCommit: opts.gitCommit,
          sourceTag,
        },
    machine: null,
    install: {
      ok: false,
      exitCode: null,
      durationMs: null,
      profilePackage: null,
      packageVersion: null,
      helper: null,
      error: null,
    },
    positive: null,
    negative: null,
    error: null,
  };

  let tempDir = null;

  try {
    report.machine = await collectMachineFacts(opts.arch, dshBin);

    tempDir = mkdtempSync(join(tmpdir(), 'wp060-accept-'));
    const dshHome = join(tempDir, 'dsh-home');
    mkdirSync(dshHome, { recursive: true });

    const installStart = Date.now();
    try {
      await execFileAsync(
        process.execPath,
        [dshBin, 'plugin', '--profile', 'web', 'add', installSpec],
        {
          env: { ...process.env, DSH_HOME: dshHome },
          timeout: INSTALL_TIMEOUT_MS,
          encoding: 'utf8',
          maxBuffer: 10 * 1024 * 1024,
        },
      );
      report.install.exitCode = 0;
    } catch (err) {
      report.install.exitCode = typeof err?.code === 'number' ? err.code : 1;
      report.install.durationMs = Date.now() - installStart;
      throw new Error(
        `DSH plugin install failed (exit=${report.install.exitCode}): ${String(err?.stderr || err?.message || err)}`,
      );
    }
    report.install.durationMs = Date.now() - installStart;

    const profilePkgPath = join(dshHome, 'profiles', 'web', 'package.json');
    if (!existsSync(profilePkgPath)) {
      throw new Error(`Missing profile package.json: ${profilePkgPath}`);
    }
    const profilePkg = JSON.parse(readFileSync(profilePkgPath, 'utf8'));
    const dependency = profilePkg?.dependencies?.['dsh-fleetseek'] ?? null;
    const bundles = Array.isArray(profilePkg?.dsh?.profile?.bundles)
      ? profilePkg.dsh.profile.bundles
      : [];
    const hasFleetseekDependency = typeof dependency === 'string' && dependency.length > 0;
    const hasFleetseekBundle = bundles.includes('dsh-fleetseek');
    report.install.profilePackage = {
      dependency,
      bundles,
      hasFleetseekDependency,
      hasFleetseekBundle,
    };
    if (!hasFleetseekDependency || !hasFleetseekBundle) {
      throw new Error(
        `Profile package.json missing dsh-fleetseek dependency or bundle entry (dep=${dependency}, bundles=${JSON.stringify(bundles)})`,
      );
    }

    const pkgDir = join(dshHome, 'profiles', 'web', 'node_modules', 'dsh-fleetseek');
    const installedPkgPath = join(pkgDir, 'package.json');
    if (!existsSync(installedPkgPath)) {
      throw new Error(`Missing installed dsh-fleetseek package.json: ${installedPkgPath}`);
    }
    const installedPkg = JSON.parse(readFileSync(installedPkgPath, 'utf8'));
    report.install.packageVersion = installedPkg?.version ?? null;
    if (report.install.packageVersion !== '0.6.0') {
      throw new Error(`Expected dsh-fleetseek version 0.6.0, got ${report.install.packageVersion}`);
    }

    const helperName = `helper-linux-${opts.arch}`;
    const helperPath = join(pkgDir, 'src', 'linux-sandbox', helperName);
    const helperExists = existsSync(helperPath);
    let helperExecutable = false;
    let helperSha256 = null;
    if (helperExists) {
      try {
        accessSync(helperPath, constants.X_OK);
        helperExecutable = true;
      } catch {
        helperExecutable = false;
      }
      helperSha256 = createHash('sha256').update(readFileSync(helperPath)).digest('hex');
    }

    const expectedSha256 = EXPECTED_HELPER_SHA256[opts.arch];
    const installedSumsPath = join(pkgDir, 'src', 'linux-sandbox', 'SHA256SUMS');
    const installedSums = existsSync(installedSumsPath)
      ? parseSha256Sums(readFileSync(installedSumsPath, 'utf8'))
      : null;
    const installedSumsSha256 = installedSums?.get(helperName) ?? null;

    const repoSumsPath = fileURLToPath(
      new URL('../../src/linux-sandbox/SHA256SUMS', import.meta.url),
    );
    const repoSums = existsSync(repoSumsPath)
      ? parseSha256Sums(readFileSync(repoSumsPath, 'utf8'))
      : null;
    const repoSumsSha256 = repoSums?.get(helperName) ?? null;

    const sha256MatchesExpected = helperSha256 === expectedSha256;
    const sha256MatchesInstalledSums =
      installedSumsSha256 !== null && helperSha256 === installedSumsSha256;
    const sha256MatchesRepoSums = repoSumsSha256 === null ? null : helperSha256 === repoSumsSha256;

    report.install.helper = {
      name: helperName,
      exists: helperExists,
      executable: helperExecutable,
      sha256: helperSha256,
      expectedSha256,
      installedSumsSha256,
      repoSumsSha256,
      sha256MatchesExpected,
      sha256MatchesInstalledSums,
      sha256MatchesRepoSums,
    };

    if (!helperExists || !helperExecutable) {
      throw new Error(
        `Helper binary ${helperName} invalid (exists=${helperExists}, executable=${helperExecutable})`,
      );
    }
    if (!sha256MatchesExpected || !sha256MatchesInstalledSums || sha256MatchesRepoSums === false) {
      throw new Error(
        `Helper SHA256 mismatch for ${helperName}: actual=${helperSha256}, expected=${expectedSha256}, installedSums=${installedSumsSha256}, repoSums=${repoSumsSha256}`,
      );
    }

    report.install.ok = true;

    const keyPath = join(tempDir, 'key.pem');
    const certPath = join(tempDir, 'cert.pem');
    await execFileAsync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-subj',
        '/CN=www.bing.com',
        '-addext',
        'subjectAltName=DNS:www.bing.com',
      ],
      { timeout: 30000 },
    );

    const secureContext = tls.createSecureContext({
      key: readFileSync(keyPath),
      cert: readFileSync(certPath),
    });

    const probePluginPath = fileURLToPath(new URL('./probe-plugin.mjs', import.meta.url));
    if (!existsSync(probePluginPath)) {
      throw new Error(`Missing probe plugin at ${probePluginPath}`);
    }
    const overlayPath = join(tempDir, 'overlay.yml');
    writeOverlayPatch(overlayPath, probePluginPath);

    if (runPositive) {
      report.positive = await runHostPhase({
        mode: 'positive',
        dshBin,
        dshHome,
        arch: opts.arch,
        sourceTag,
        overlayPath,
        certPath,
        secureContext,
        noLandlockBin,
        tempDir,
        timeoutMs: opts.timeoutMs,
      });
    }

    if (runNegative) {
      report.negative = await runHostPhase({
        mode: 'negative',
        dshBin,
        dshHome,
        arch: opts.arch,
        sourceTag,
        overlayPath,
        certPath,
        secureContext,
        noLandlockBin,
        tempDir,
        timeoutMs: opts.timeoutMs,
      });
    }

    report.ok =
      report.install.ok === true &&
      (!runPositive || report.positive?.ok === true) &&
      (!runNegative || report.negative?.ok === true);
  } catch (err) {
    report.error = String(err?.message ?? err);
    if (!report.install.ok && !report.install.error) {
      report.install.error = report.error;
    }
    report.ok = false;
  } finally {
    if (tempDir && !opts.keepTemp) {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }
  }

  writeReport(opts.out, report);
  process.exit(report.ok ? 0 : 1);
}

await main();
