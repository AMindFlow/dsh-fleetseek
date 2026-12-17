# v0.6.0 Official DSH Host/Web + PAC Routing Acceptance Tooling

Self-contained acceptance harness for verifying `dsh-fleetseek` v0.6.0 installation into an isolated `DSH_HOME` (`web` profile), `helper-linux-<arch>` executable and SHA-256 verification, Host Web API registration (`search-chain`), local PAC + TLS CONNECT proxy routing, and Landlock-disabled negative gating.

## Files

- `no-landlock-run.c`: Seccomp-BPF wrapper mirrored from `.github/workflows/linux-sandbox.yml` that intercepts Landlock syscalls (`landlock_create_ruleset`, `landlock_add_rule`, `landlock_restrict_self`) and returns `EOPNOTSUPP`.
- `probe-plugin.mjs`: Temporary DSH probe plugin loaded via `--patch` overlay (`ctx.web.listProviders()` + `ctx.web.search()`).
- `run-host-acceptance.mjs`: Main orchestrator supporting `--candidate-tgz` or `--git-commit`, plus `--negative` / `--with-negative`.
- `summarize.mjs`: Renders one or more JSON reports into a Markdown summary.

## Build the Seccomp Wrapper (Linux)

```bash
gcc -O2 -Wall -Wextra -o /tmp/no-landlock-run scripts/acceptance-060/no-landlock-run.c
```

## Run Acceptance

### Candidate `.tgz` (positive + negative on the same installed `DSH_HOME`)

```bash
node scripts/acceptance-060/run-host-acceptance.mjs \
  --dsh-bin /path/to/@deepseek-ai/dsh/lib/bin.js \
  --candidate-tgz /path/to/dsh-fleetseek-0.6.0.tgz \
  --with-negative \
  --no-landlock-bin /tmp/no-landlock-run \
  --out /tmp/accept-tgz.json
```

### Git commit source (positive only)

```bash
node scripts/acceptance-060/run-host-acceptance.mjs \
  --dsh-bin /path/to/@deepseek-ai/dsh/lib/bin.js \
  --git-commit <40-hex-sha> \
  --out /tmp/accept-git.json
```

### Negative-only run

```bash
node scripts/acceptance-060/run-host-acceptance.mjs \
  --dsh-bin /path/to/@deepseek-ai/dsh/lib/bin.js \
  --candidate-tgz /path/to/dsh-fleetseek-0.6.0.tgz \
  --negative \
  --no-landlock-bin /tmp/no-landlock-run \
  --out /tmp/accept-neg.json
```

## Summarize Reports

```bash
node scripts/acceptance-060/summarize.mjs /tmp/accept-tgz.json /tmp/accept-git.json
```

## Notes

- All traffic stays local on `127.0.0.1` (ephemeral PAC HTTP server, TLS CONNECT proxy with per-run self-signed cert for `www.bing.com`, and `NODE_EXTRA_CA_CERTS`).
- Session tokens and `Set-Cookie` values are never logged or written to the JSON report.
- Negative mode uses userspace seccomp-BPF simulation of Landlock `EOPNOTSUPP` (recorded in `negative.simulationNote`) and is not a substitute for testing on a real kernel without Landlock if kernel-specific behavior is under audit.
