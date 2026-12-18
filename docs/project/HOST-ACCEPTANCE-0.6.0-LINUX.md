# v0.6.0 官方 DSH Host/Web 安装与 PAC 选路验收（Linux x64 + arm64）

> Issue [#353](https://github.com/AMindFlow/dsh-fleetseek/issues/353)，承接 #351。验收快照：main `f427e594d5d0c558cbd17249ccf3ba02021353ee`（2026-12-17）；文档合入后的 main `c33c1323e91149047e01329e9f55d7fcba862b23` 又复跑同一 workflow（run 50192665749，success）。本记录是发布前的验收取证；发布执行已于 2026-12-18 另行完成，见 [v0.6.0 发布记录](releases/v0.6.0.md) §5。

**结论：四格安装验收通过**（x64／arm64 × npm 候选 tgz／固定 40 位 Git 提交），且 x64／arm64 的「隔离不可用」负向均为默认拒绝、零 PAC 下载。正式环境范围是 **DeepSeek 官方 npm Host + 本地 Web UI**，不是 Desktop/Electron。

原始证据（workflow 上传 artifact 下载后原样入库）：[npm-x64.json](evidence/v0.6.0-host-acceptance/npm-x64.json)、[git-x64.json](evidence/v0.6.0-host-acceptance/git-x64.json)、[npm-arm64.json](evidence/v0.6.0-host-acceptance/npm-arm64.json)、[git-arm64.json](evidence/v0.6.0-host-acceptance/git-arm64.json)；文件校验见 [SHA256SUMS](evidence/v0.6.0-host-acceptance/SHA256SUMS)。

## 环境、安装入口与判据

- **Host**：`@deepseek-ai/dsh@0.3.0-rc.3`（官方 npm 包，`npm install --ignore-scripts --prefix` 装进各 job 的 `$RUNNER_TEMP/dsh-host`；README 的 `npx @deepseek-ai/dsh web` 用同一 npm 包的同一 CLI 入口）。启动 `node .../@deepseek-ai/dsh/lib/bin.js --profile web --no-open --port <port>`；stdout 的 token URL 只用于本机 loopback 登录，报告日志已脱敏（`token=[REDACTED]`）。用登录 cookie `POST /api/web/listProviders` 得 HTTP 200 和 `search-chain`／「千帆 FleetSeek」。
- **Runtime / OS**：Node v24.22.3（`actions/setup-node`）、DSH 0.3.0-rc.3。GitHub Actions runner `ubuntu-24.04`（x64）和 `ubuntu-24.04-arm`（arm64），两者报告均为 **Ubuntu 24.04.5 LTS**、内核 **7.0.0-1020-azure**；`uname` 分别为 `x86_64`／`aarch64`。共四份报告都在 `machine` 字段记录。
- **安装来源**：同一 job 从其 checkout 的该 commit 现打 `npm pack --ignore-scripts` → `dsh-fleetseek-0.6.0.tgz`，用 `dsh plugin --profile web add <tgz>`；另一格用 `dsh plugin --profile web add git+https://github.com/AMindFlow/dsh-fleetseek.git#f427e5…`。两格各建隔离 `DSH_HOME`/临时 profile，不碰用户 profile 或凭据；`Bing` 条目免 key。profile `package.json` 实际记录 `file:/home/runner/.../dsh-fleetseek-0.6.0.tgz` 或 `github:AMindFlow/dsh-fleetseek#f427e…`，报告 `install.profilePackage` 留证。
- **开关**：profile 的 `search-chain.config.allowUnsandboxedPac=false` 写入并回读为 `false`；四份报告的正向与负向证据都如此。本条不是靠开关放行。
- **PAC/测试代理**：每次运行在 `127.0.0.1` 起 PAC HTTP server，`FindProxyForURL` 对 `www.bing.com` 返回 `PROXY 127.0.0.1:<proxy>`；本地 CONNECT 代理在 `www.bing.com:443` 的 TLS 隧道里回一份可被 Bing 适配器解析的 RSS（自签证书，Host 只经 `NODE_EXTRA_CA_CERTS` 信任）。实际 `ctx.web.search({query:'wp-060 acceptance query'})` 经运行中 Host 的 FleetSeek `search-chain` provider 出结果：

| 架构 | 安装来源 | 实际版本 | helper 可执行 | helper sha256 | 实际路径证据 |
| --- | --- | --- | --- | --- | --- |
| x64 | npm 候选 tgz | 0.6.0 | 是 | `98ca82fd1a732f8590d0f5fe3dcfb74a764ec33fa14188c18b2f069e10ae0faa` | Web API HTTP 200／`search-chain`；PAC fetch 1 次；CONNECT `www.bing.com:443` 1 次；TLS `GET /search?q=wp-060+acceptance+query&format=rss HTTP/1.1`；结果 `https://acceptance.example/wp-060-result` |
| x64 | 固定 Git 提交 | 0.6.0 | 是 | `98ca82fd1a732f8590d0f5fe3dcfb74a764ec33fa14188c18b2f069e10ae0faa` | 同上（PAC 1／CONNECT 1／TLS 1） |
| arm64 | npm 候选 tgz | 0.6.0 | 是 | `24643d8f7b672f667a62d5700c68d17f2958d9e4eebf185b6fade1b66e7aa09e` | 同上（PAC 1／CONNECT 1／TLS 1） |
| arm64 | 固定 Git 提交 | 0.6.0 | 是 | `24643d8f7b672f667a62d5700c68d17f2958d9e4eebf185b6fade1b66e7aa09e` | 同上（PAC 1／CONNECT 1／TLS 1） |

四份报告的 `install.helper.sha256MatchesExpected`、`sha256MatchesInstalledSums`、`sha256MatchesRepoSums` 均为 `true`，`executable=true`，`packageVersion=0.6.0`；正向 `assertions` 均为 7/7 通过：开关 false、Web API 见 `search-chain`、`probe.ok=true`、来源 URL 正确、PAC 至少一次、CONNECT 均为 `www.bing.com:443`、隧道请求行含该查询及 `format=rss`。这说明真实请求走了 PAC→测试代理，而不是只看页面显示成功。

## 隔离不可用负向（同一 npm 候选安装）

x64 和 arm64 在正向之后，用同一 `DSH_HOME` 的 npm 候选安装，把 Host 套进 `scripts/acceptance-060/no-landlock-run.c` 的 seccomp-BPF 包装（把 `landlock_create_ruleset`／`landlock_add_rule`／`landlock_restrict_self` 返回 `EOPNOTSUPP`）再跑同一 `ctx.web.search`：

- `probe.ok=false`；`error.code=CHAIN_UPSTREAM_FAILURES`；逐条 `error.details.attempts[0].code=PAC_ISOLATION_REQUIRED`（「当前运行环境无 OS 级隔离」）。
- `pacFetches=0`、`connects=0`、`tlsRequests=0`；`allowUnsandboxedPac=false`；负向 `assertions` 8/8 通过。两架构同值。
- **模拟标注**：这是 seccomp 模拟「Landlock 不可用」，不是真实无 Landlock 内核的 EOPNOTSUPP；本报告不把它当作后者证据。

## 构建闸门与测试（#351）在最终 main 的复核

- `linux-sandbox` run [50067945847](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50067945847) conclusion `success`（head `f427e59`）。`linux-sandbox-release-build (x64)` 与 `(arm64)` 均在固定工具链下重建并通过：`rebuilt_sha256=committed_sha256=packed_sha256=manifest_sha256` = x64 `98ca82fd…0faa`、arm64 `24643d8f…aa09e`；工具链 Node v24.22.3／npm 11.19.1／GCC `13.3.0-6ubuntu2~24.04.2`（Ubuntu 13.3.0），容器与 apt 包版本按 workflow 锁定。
- `linux-sandbox compat` 的 ubuntu2404 与 debian12 两个 job（Node 24.22.3 与 Electron 44.11.5 as-node 四格）均设 `FLEETSEEK_LINUX_SANDBOX_REQUIRED=1`：**2085 tests / 2048 pass / 0 fail / 37 skip**；各自 Landlock-disabled 负向：**10 tests / 5 pass / 0 fail / 5 skip**。`Z5b` 按真实能力判成功/默认拒绝，不以 skip 变绿。
- 本机 Node v26.13.0 的 `npm run test:glob`（#351 后）：**2085 / 2045 pass / 0 fail / 40 skip**；本地 arm64 Ubuntu 24.04 容器固定工具链的重建校验与 required 门控也通过（历史过程见 #351/#353）。

## 未验证与边界

- **未取得／未运行官方 Linux Desktop（Electron）产物**：本次是官方 npm Host + 本地 Web UI；不能冒充 Desktop/Electron 的正式安装验收；它单列未验证，不阻塞 Host/Web。Electron 仅出现在 compat 测试的 as-node 运行器里。
- **未验 Discover／市场索引安装**：四格是直接装 npm 候选 tgz 或固定 Git 提交，不是发布后索引 `source.commit` 的 Discover 路径。没有 tag、Release、npm publish 或索引写入。
- 未验真实外网 Bing/真实供应商、真实用户 PAC/网络；本地测试代理故意截获 `www.bing.com`，只证明按 PAC 脚本选路和 Host/entry 实际出站链。
- 未验 Debian 等其它发行版上的 Host 安装、其它 DSH 版本/兼容范围、Windows；真实无 Landlock 内核上的 Host 负向也未验（负向是 seccomp 模拟）。
- 完成后只证明已列快照；`v0.6.0` tag、GitHub Release、市场索引与 npm publish 均须维护者另行人工放行后才执行。

复跑：workflow [`.github/workflows/linux-host-acceptance-060.yml`](../../.github/workflows/linux-host-acceptance-060.yml)（`workflow_dispatch`；可传 40 位 `git_commit`），脚本 [`scripts/acceptance-060/`](../../scripts/acceptance-060/)；`run-host-acceptance.mjs` 生成四格 JSON，`summarize.mjs` 出摘要。本次 run [50067981453](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50067981453) conclusion `success`；artifact：x64 [17122662367](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50067981453/artifacts/17122662367)、arm64 [17124435580](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50067981453/artifacts/17124435580)。
