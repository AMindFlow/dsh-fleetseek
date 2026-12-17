# 千帆 FleetSeek · 多源网页搜索

**千帆 FleetSeek · 出网边界最严格的多源搜索**：把 Bing RSS、Brave、Exa、Tavily、OpenAI、Gemini、DeepSeek、Firecrawl、Parallel 的免费/低额搜索能力组成一条有序回退序列，聚合高额度、始终可用的 web_search；同时每个条目的出网路径独立受控：直连或指定代理，支持 PAC，求值运行在 OS 沙箱内的隔离 worker 进程，拿不到 OS 级隔离时默认拒绝、需面板显式放行（0.3.2 起，见[升级指南](docs/user/upgrade.md)）。**每一次出网路径的改变都可见、可关掉**：全局代理重试默认开启（每个条目的重试开关可关），重试事件以状态行与诊断可见（例外：经全局代理重试失败后，池内下一个可用 key 命中时，该成功结果不携改道事实、仅脱敏日志可见）。密钥只进宿主凭据服务（只写不读），保存即校验、明文自动清零。
**多 provider 降级，确保搜索工具可用且好用**：把 Bing RSS、Brave、Exa、Tavily、OpenAI、Gemini、DeepSeek、Firecrawl、Parallel 的搜索能力组成一条有序降级序列，利用各厂商的免费额度聚合出一个高额度、始终可用的 web_search，结果质量比裸 Bing 网页或 web_fetch 单抓更好，一个厂商没额度、超时或无结果时自动降级到下一个。

为 DeepSeek Harness（DSH）提供搜索 provider 插件「千帆 FleetSeek」。你在设置面板添加、启停和排序条目（条目 = 供应商 × 端点），每次搜索按保存顺序逐个尝试，前一个失败或无结果才降级——不是并行聚合，不给结果掺水。DeepSeek 官方 API 会话可在宿主官方搜索和千帆自定义搜索之间切换。

## 30 秒安装

先取最新发布的完整 commit（官方规则：固定指定 40 位 commit 才有「更新」能力）：

```bash
git ls-remote https://github.com/AMindFlow/dsh-fleetseek.git 'refs/tags/v*'
# 取最新 v* 的 refs/tags/v<版本>^{} 行的 40 位 SHA（^{} 解引用后的 commit，不是 tag 对象）
```

然后在 DSH 里说：**用 plugin_manager 的 install_bundle 安装 `git+https://github.com/AMindFlow/dsh-fleetseek.git#<SHA>`**。想装好后可在 Discover 里一键更新，把索引源 `https://raw.githubusercontent.com/AMindFlow/dsh-plugin-index/main/market-index.json` 加进插件页「自定义插件索引」。详细前提与回退见 [INSTALL.md](INSTALL.md)。

装好后，启用插件，在「设置 → 千帆 FleetSeek」里点「添加搜索工具」。没有 API key 也可以选 Bing RSS 或 Parallel。保存后把 `web.searchProvider` 设为 `search-chain`，在新会话里搜一次，结果带 `[n]` 编号引用即已生效。

## 特性

- **九家供应商，十种类型**。Bing RSS 和 Parallel 免 key。Parallel 使用 Search MCP 的匿名额度，仅用于搜索。完整列表见[搜索类型与凭据](docs/user/getting-started.md#41-每个类型使用的环境变量名)。
- **凭据走宿主 credentials 服务**：GUI 不回显明文，不落仓库。
- **条目级网络出口**：每个条目独立配置直连 / `host:port` 代理 / `pac:` PAC 脚本。配了代理的条目**优先走该代理，绝不静默回退直连**（非对称拒绝，隐私承诺可验证）；仅建连相位失败时按条目开关经全局代理重试一次（默认开，条目开关可关；自有代理含 PAC 形态同域），建连成功后的供应商侧业务失败绝不改道；每一次出网路径的改变都可见、可关掉。
- **PAC 沙箱**：用户提供的 PAC 脚本在 vm 隔离环境求值——禁动态生码、原型访问与外部内存对象封固、金丝雀自检失败即拒评；堆 24 MiB 硬限 + 进程 RSS 144 MiB 兜底上限 + 2 秒墙钟（RSS 兜底覆盖 macOS/Linux；Windows 沙箱保留堆硬限与墙钟、不设 RSS 兜底）。macOS 上求值进程再套系统级 `sandbox-exec` 包裹；Linux x64/arm64 上以随包分发的静态 helper 施加 Landlock + seccomp 最小权限面、Windows x64 上以随包 AppContainer helper 施加零特权 OS 级面包裹（文件只读放行宿主授予的运行时目录与插件包根、禁建网、禁创建子进程），均为能力探测通过才启用。无可用 OS 级隔离的环境（如非 x64 的 Windows，或沙箱探测失败）默认不下载、不求值远程 PAC（`PAC_ISOLATION_REQUIRED`），在设置面板显式放行后方可用、条目卡片常显徽标（0.3.2 起，规格 OSB-004）。远程 PAC 在保存时如实提示「内容可被服务器随时更改」。
- **经过对抗性打磨**：12 轮 codex 自动评审（末轮代码+安全双零发现）；真机 oracle 165 场景 PASS 151 / FAIL 0；`npm test` 880 用例。详见[发布验收记录](docs/project/releases/v0.1.0.md)。

## web_fetch 接管

默认不接管 `web_fetch`（宿主官方直连，行为与未安装逐位一致）。启用后，被获取的 URL 经提取商出网。**三步启用、无先后顺序——缺一即「已选择但未接管」：官方直通（宿主官方直连继续服务），不是报错**。披露要素：

- **提取商（两家）**。**Tavily Extract** 与 **Firecrawl Scrape**（`tavily-extract` / `firecrawl-scrape`）复用搜索条目、**与搜索共用同一 key**。只有这两家供应商的条目有「用于获取网页」开关。随 URL 并发的是该条目的**鉴权头**与**选定网络路径**（直连/代理/PAC）。**宿主凭据与 Cookie 一律不携带**。
- **三步启用**：① 在条目编辑器给一个 Tavily 或 Firecrawl 条目打开「用于获取网页」（该条目需有 key，与搜索同一 key）；② 插件设置打开「接管网页获取」（`fetchTakeover`）开关；③ 宿主 web 获取选择 FleetSeek——把宿主 `web` 行的 `fetchProvider` 设为 `search-chain`（插件不代写；手工 patch 前备份、保留原行其余键与 `!!js` 标签）。只选不接管＝官方直通零外发；只接管不选＝隐身不干扰；三个开关都打开，勾选条目的 URL 才真正经提取商出网。回退＝关「接管网页获取」开关一步即可（行为立即回到官方直通），撤销固定设置是独立的另一件事。
- **SSRF 边界**：发出前须校验通过才发出，**重定向每一跳都校验通过**（含提取商回报的 hop 与最终 URL）；`localhost`、`*.localhost` 与环回/私网/link-local/保留地址段拒绝（含十进制/十六进制/IPv6 等等价写法），原因脱敏可见，被拒路径零出站。Tavily Basic 档不回报重定向落点地址（终址存在残余风险，Firecrawl 回报实际落点、终址校验按回报值执行），逐条见用户文档。
- **兜底语义**：提取商侧终态失败（全部勾选条目失败 / 超时 / 预算耗尽）时回落宿主官方匿名抓取（`fetchOfficialFallback` 默认开）——兜底路径只校验 http/https、无内嵌凭据、2048 长度，**不含内网限制**（与官方「可访问内网和本机」一致）；**字面环回/localhost** 目标兜底开时由兜底服务且零向提取商披露，兜底关以 `WEB_BLOCKED_URL` 拒绝；URL 干净而提取商侧终态失败（网络/超时）同样转本机获取；私网/CGNAT/保留/DNS 命中与提取商回报地址校验命中（含缺最终 URL 的协议违例 `WEB_PROVIDER_ERROR`）= 政策拒绝**不兜底**（兜底开亦拒绝）。
- **预算与计费披露**：启用后 `web_fetch` 总预算复用现有 `timeoutMs`，默认 **25s**（宿主官方直连默认 **30s**）——不新增数值配置项，25s 与 30s 的差异在此披露；本机获取超时用当时剩余预算（非官方 30s 默认）。计费（核于 2026-12-08，可能随供应商政策变化，以供应商站点为准）：Tavily 搜索 Basic 1 credit/查询，Extract **每成功提取 5 个 URL 计 1 credit**；Firecrawl 搜索每 10 条结果 2 credits，Scrape **每页返回文档即计 1 credit**，社媒 URL 按类型与数据源另计 **2–50 credits**。两家免费额度均为**每月 1,000 credits**（按月额度，非永久免费），搜索与提取共用同一账户额度池，超出按账号套餐计费。逐类简表与官方文档出处见[用户文档 · web_fetch 接管](docs/user/fetch-takeover.md)。

## 已知限制

worker 内存为用户态边界（堆硬限；macOS/Linux 另有进程 RSS 兜底）+ OS 级包裹（远程 PAC 求值进程）：macOS `sandbox-exec`；Linux x64/arm64 随包静态 helper（Landlock + seccomp）、Windows x64 随包 AppContainer helper（零特权：文件只读放行宿主授予路径、禁建网、禁子进程），均经能力探测。无可用系统沙箱或探测失败默认拒绝远程 PAC 求值、需面板显式放行（见[升级指南](docs/user/upgrade.md)；非 x64 Windows 与 LPAC 等增强仍跟进在 [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153)）。安装三渠道皆可：npm `dsh-fleetseek`、自建市场索引、Git 按固定 commit 安装（见 [INSTALL.md](INSTALL.md)）。

## 测试（维护者）

跑全量有两种形态，采集同一文件集（`test/` 目录下的 `*.test.js`，本仓测试文件不跨子目录）：

- `npm test`（主形态，CI 与全量验收基线口径）：`node --test --test-timeout=30000 test/`。**目录参数形态需 Node ≥25**（CI 用 Node 26）；Node 24 宿主下会把目录当 glob 匹配落空，报 `tests 1 fail 1` 假象而非真跑。
- `npm run test:glob`（旁路形态，Node 22–26 通吃）：`node --test --test-timeout=30000 "test/*.test.js"`。glob 由 Node 自身展开，**置引号防 shell 展开差异**（Node 文档建议）；dsh 内嵌 Node 24 的本机与宿主实机用此形态。
- 单文件 `node --test --test-timeout=30000 test/<name>.test.js` 各版本均可，与各 Oracle 规格跑法一致。判据与实证见 [#113](https://github.com/AMindFlow/dsh-fleetseek/issues/113)。

## 文档

用户向：[快速开始](docs/user/getting-started.md) · [排错](docs/user/troubleshooting.md) · [升级](docs/user/upgrade.md) · [web_fetch 接管](docs/user/fetch-takeover.md)。维护者向：[项目文档](docs/README.md) · [协作规则](AGENTS.md) · [路线图](docs/project/roadmap.md)。
