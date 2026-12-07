# 千帆 FleetSeek · 多源网页搜索

**千帆 FleetSeek——出网边界最严格的多源搜索**：把 Bing RSS、Brave、Exa、Tavily、OpenAI、Gemini、DeepSeek 的免费/低额搜索能力组成一条有序回退序列——聚合高额度、始终可用的 web_search；同时每个条目的出网路径独立受控：直连或指定代理，支持 PAC——求值运行在 OS 沙箱内的隔离 worker 进程，拿不到 OS 级隔离时默认拒绝、需面板显式放行（0.3.2 起，见[升级指南](docs/user/upgrade.md)）——**每一次出网路径的改变都可见、可关掉**：全局代理重试默认开启（每个条目的重试开关可关），重试事件以状态行与诊断可见（例外：改道腿失败后池内续轮命中时，该成功结果不携改道事实、仅脱敏日志可见）。密钥只进宿主凭据服务（只写不读），保存即校验、明文自动清零。
**多 provider 降级，确保搜索工具可用且好用**：把 Bing RSS、Brave、Exa、Tavily、OpenAI、Gemini、DeepSeek 的搜索能力组成一条有序降级序列，利用各厂商的免费额度聚合出一个高额度、始终可用的 web_search——结果质量比裸 Bing 网页或 web_fetch 单抓更好，一个厂商没额度、超时或无结果时自动降级到下一个。

为 DeepSeek Harness（DSH）提供搜索 provider 插件「千帆 FleetSeek」。你在设置面板添加、启停和排序条目（条目 = 供应商 × 端点），每次搜索按保存顺序逐个尝试，前一个失败或无结果才降级——不是并行聚合，不给结果掺水。DeepSeek 官方 API 会话可在宿主官方搜索和千帆自定义搜索之间切换。

## 30 秒安装

先取最新发布的完整 commit（官方规则：钉 40 位 commit 才有「更新」能力）：

```bash
git ls-remote https://github.com/AMindFlow/dsh-fleetseek.git 'refs/tags/v*'
# 取最新 v* 的 refs/tags/v<版本>^{} 行的 40 位 SHA（^{} 解引用后的 commit，不是 tag 对象）
```

然后在 DSH 里说：**用 plugin_manager 的 install_bundle 安装 `git+https://github.com/AMindFlow/dsh-fleetseek.git#<SHA>`**。想装好后可在 Discover 里一键更新，把索引源 `https://raw.githubusercontent.com/AMindFlow/dsh-plugin-index/main/market-index.json` 加进插件页「自定义插件索引」。详细前提与回退见 [INSTALL.md](INSTALL.md)。

装好后：启用插件 → 「设置 → 千帆 FleetSeek」添加一个你有凭据的条目（Bing RSS 免 key 可先试）→ 把 `web.searchProvider` 设为 `search-chain` → 新会话搜一次，结果带 `[n]` 编号引用即已生效。

## 特性

- **七类供应商**：OpenAI、Tavily、Exa、Brave、Bing RSS、Gemini、DeepSeek（与宿主官方 DeepSeek 搜索分支共存，可随时切回）。
- **凭据走宿主 credentials 服务**：GUI 不回显明文，不落仓库。
- **条目级网络出口**：每个条目独立配置直连 / `host:port` 代理 / `pac:` PAC 脚本。配了代理的条目**优先走该代理，绝不静默回退直连**（非对称拒绝，隐私承诺可验证）；仅建连相位失败时按条目开关经全局代理重试一次（默认开，条目开关可关；自有代理含 PAC 形态同域），建连成功后的供应商侧业务失败绝不改道；每一次出网路径的改变都可见、可关掉。
- **PAC 沙箱**：用户提供的 PAC 脚本在 vm 隔离环境求值——禁动态生码、原型访问与外部内存对象封固、金丝雀自检失败即拒评；堆 24 MiB 硬限 + 进程 RSS 144 MiB 兜底闸、2 秒墙钟。macOS 上求值进程再套系统级 `sandbox-exec` 包裹；无 OS 级隔离的环境默认不下载、不求值远程 PAC（`PAC_ISOLATION_REQUIRED`），在设置面板显式放行后方可用、条目卡片常显徽标（0.3.2 起，规格 OSB-004）。远程 PAC 在保存时如实提示「内容可被服务器随时更改」。
- **经过对抗性打磨**：12 轮 codex 自动评审（末轮代码+安全双零发现）；真机 oracle 165 场景 PASS 151 / FAIL 0；`npm test` 880 用例。详见[发布验收记录](docs/project/releases/v0.1.0.md)。

## web_fetch 接管（首期）

默认不接管 `web_fetch`（宿主官方直连，行为与未安装逐位一致）。两步显式开启后，抓取 URL 经提取商出网，披露要素：

- **提取商**：首期仅 Tavily Extract（`tavily-extract`，需 key）。随 URL 并发的是该条目的**鉴权头**与**选定网络路径**（直连/代理/PAC）；**宿主凭据与 Cookie 一律不携带**。
- **SSRF 边界**：发出前过闸，**重定向每一跳都过闸**（含提取商回报的 hop 与最终 URL）；`localhost`、`*.localhost` 与环回/私网/link-local/保留地址段拒绝（含十进制/十六进制/IPv6 等等价写法），原因脱敏可见，被拒路径零出站。
- **兜底语义**：提取路径终态失败时回落宿主官方匿名抓取（`fetchOfficialFallback` 默认开）——官方闸仅 http/https、无内嵌凭据、2048 长度，**不含内网限制**（与官方「可访问内网和本机」一致）；**字面环回/localhost** 目标兜底开时由兜底服务且零向提取商披露，兜底关以 `WEB_BLOCKED_URL` 拒绝；URL 干净而提取商侧终态失败（网络/超时）同样走官方腿；私网/CGNAT/保留/DNS 命中与回报闸命中（含缺最终 URL 的协议违例 `WEB_PROVIDER_ERROR`）= 政策拒绝**不兜底**（兜底开亦拒绝）。
- **两步开启**：设置打开 `fetchTakeover` + 宿主 `web.fetchProvider` 钉为 `search-chain`（插件不代写；手工 patch 前备份、保留原行其余键与 `!!js` 标签）。未钉死时宿主显性报 `WEB_PROVIDER_AMBIGUOUS`，不静默。回退须**关开关且撤钉死**两步都做。钉死办法与错误码逐条见[用户文档 · web_fetch 接管](docs/user/fetch-takeover.md)。
- **预算与计费披露**：启用后 `web_fetch` 总预算复用现有 `timeoutMs`，默认 **25s**（宿主官方直连默认 **30s**）——不新增数值配置面，25s 与 30s 的差异在此披露；兜底腿超时用当时剩余预算（非官方 30s 默认）。Tavily Extract **按次计费**（每次提取消耗 Tavily credit），`TAVILY_API_KEY` 与搜索条目共用一把 key，成本以你的 Tavily 账户套餐为准。

## 已知限制

worker 内存为用户态两层边界 + macOS `sandbox-exec` OS 级包裹（远程 PAC 求值进程）；无系统沙箱的平台默认拒绝远程 PAC 求值、需面板显式放行（见[升级指南](docs/user/upgrade.md)），Linux/Windows 硬隔离跟进在 [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153)。安装三渠道皆可：npm `dsh-fleetseek`、自建市场索引、Git 钉 commit（见 [INSTALL.md](INSTALL.md)）。

## 测试（维护者）

跑全量有两种形态，采集同一文件集（`test/` 目录下的 `*.test.js`，本仓测试文件不跨子目录）：

- `npm test`（主形态，CI 与全量验收基线口径）：`node --test --test-timeout=30000 test/`。**目录参数形态需 Node ≥25**（CI 用 Node 26）；Node 24 宿主下会把目录当 glob 匹配落空，报 `tests 1 fail 1` 假象而非真跑。
- `npm run test:glob`（旁路形态，Node 22–26 通吃）：`node --test --test-timeout=30000 "test/*.test.js"`。glob 由 Node 自身展开，**置引号防 shell 展开差异**（Node 文档建议）；dsh 内嵌 Node 24 的本机与宿主实机用此形态。
- 单文件 `node --test --test-timeout=30000 test/<name>.test.js` 各版本均可，与各 Oracle 规格跑法一致。判据与实证见 [#113](https://github.com/AMindFlow/dsh-fleetseek/issues/113)。

## 文档

用户向：[快速开始](docs/user/getting-started.md) · [排错](docs/user/troubleshooting.md) · [升级](docs/user/upgrade.md) · [web_fetch 接管](docs/user/fetch-takeover.md)。维护者向：[项目文档](docs/README.md) · [协作规则](AGENTS.md) · [路线图](docs/project/roadmap.md)。
