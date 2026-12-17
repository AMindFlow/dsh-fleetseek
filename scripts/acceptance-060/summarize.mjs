#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function mdCell(value) {
  return String(value ?? '-').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatSource(source) {
  if (!source) return '-';
  if (source.type === 'candidate-tgz') {
    return `tgz (${source.sourceTag || 'local'})`;
  }
  if (source.type === 'git-commit') {
    const sha = source.gitCommit ? source.gitCommit.slice(0, 12) : 'unknown';
    return `git#${sha}`;
  }
  return source.type || '-';
}

function formatSha(helper) {
  if (!helper?.sha256) return '-';
  const shortSha = `${helper.sha256.slice(0, 12)}...`;
  const match =
    helper.sha256MatchesExpected &&
    helper.sha256MatchesInstalledSums &&
    helper.sha256MatchesRepoSums !== false;
  return match ? `\`${shortSha}\` (match)` : `\`${shortSha}\` (MISMATCH)`;
}

function formatWebApi(report) {
  const phases = [report.positive, report.negative].filter(Boolean);
  if (phases.length === 0) return '-';
  const labels = phases.map((p, idx) => {
    const tag = report.positive && report.negative ? (idx === 0 ? 'pos' : 'neg') : '';
    const ok = p?.webApi?.ok && p?.webApi?.hasSearchChain;
    const status = ok ? 'PASS' : 'FAIL';
    return tag ? `${tag}:${status}` : status;
  });
  return labels.join(' / ');
}

function formatPositive(pos) {
  if (!pos) return 'N/A';
  if (pos.ok) {
    const t = pos.traffic;
    return `PASS (pac=${t?.pacFetches ?? 0}, connect=${t?.connects?.length ?? 0}, tls=${t?.tlsRequests?.length ?? 0})`;
  }
  return `FAIL (${pos.error || pos.probe?.error?.code || 'assertion failed'})`;
}

function formatNegative(neg) {
  if (!neg) return 'N/A';
  if (neg.ok) {
    const code = neg.probe?.error?.details?.attempts?.[0]?.code || 'PAC_ISOLATION_REQUIRED';
    return `PASS (${code}, pac=0, connect=0)`;
  }
  return `FAIL (${neg.error || neg.probe?.error?.code || 'assertion failed'})`;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args.includes('-h') || args.includes('--help')) {
    console.error('Usage: node scripts/acceptance-060/summarize.mjs <report1.json> [report2.json ...]');
    process.exit(args.length === 0 ? 1 : 0);
  }

  const reports = args.map((filePath) => {
    const absPath = resolve(filePath);
    const raw = readFileSync(absPath, 'utf8');
    return { filePath, data: JSON.parse(raw) };
  });

  const lines = [];
  lines.push('# dsh-fleetseek v0.6.0 Host/Web Acceptance Summary');
  lines.push('');

  lines.push('## Machine Facts');
  lines.push('');
  lines.push('| Report | Arch | OS | Kernel / Uname | Node | DSH |');
  lines.push('| --- | --- | --- | --- | --- | --- |');
  for (const { filePath, data } of reports) {
    const m = data.machine || {};
    const osName = m.osRelease?.prettyName || [m.osRelease?.id, m.osRelease?.versionId].filter(Boolean).join(' ') || '-';
    lines.push(
      `| ${mdCell(filePath)} | ${mdCell(data.arch || m.arch)} | ${mdCell(osName)} | ${mdCell(m.uname || m.kernelRelease)} | ${mdCell(m.nodeVersion)} | ${mdCell(m.dshVersion)} |`,
    );
  }
  lines.push('');

  lines.push('## Matrix Results');
  lines.push('');
  lines.push(
    '| Arch | Source | Version | Helper SHA256 | Executable | Web API `search-chain` | Positive PAC Route | Negative Seccomp | Overall |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');

  for (const { data } of reports) {
    const helper = data.install?.helper;
    const execCell =
      helper == null ? '-' : helper.exists && helper.executable ? 'yes' : 'no';
    lines.push(
      `| ${mdCell(data.arch)} | ${mdCell(formatSource(data.source))} | ${mdCell(data.install?.packageVersion)} | ${mdCell(formatSha(helper))} | ${mdCell(execCell)} | ${mdCell(formatWebApi(data))} | ${mdCell(formatPositive(data.positive))} | ${mdCell(formatNegative(data.negative))} | ${mdCell(data.ok ? 'PASS' : 'FAIL')} |`,
    );
  }
  lines.push('');

  const notes = reports
    .map(({ filePath, data }) => (data.negative?.simulationNote ? `- ${filePath}: ${data.negative.simulationNote}` : null))
    .filter(Boolean);
  if (notes.length > 0) {
    lines.push('## Simulation Notes');
    lines.push('');
    lines.push(...notes);
    lines.push('');
  }

  const failures = [];
  for (const { filePath, data } of reports) {
    if (data.ok) continue;
    failures.push(`### ${filePath}`);
    if (data.error) {
      failures.push(`- Top-level error: ${data.error}`);
    }
    for (const [phaseName, phase] of [
      ['positive', data.positive],
      ['negative', data.negative],
    ]) {
      if (!phase || phase.ok) continue;
      if (phase.error) {
        failures.push(`- ${phaseName} error: ${phase.error}`);
      }
      for (const a of phase.assertions || []) {
        if (!a.ok) {
          failures.push(
            `- ${phaseName} assertion failed: ${a.name} (expected=${JSON.stringify(a.expected)}, actual=${JSON.stringify(a.actual)})`,
          );
        }
      }
    }
    failures.push('');
  }

  if (failures.length > 0) {
    lines.push('## Failures');
    lines.push('');
    lines.push(...failures);
  }

  process.stdout.write(`${lines.join('\n')}\n`);
}

main();
