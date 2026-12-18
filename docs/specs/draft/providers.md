# 首期搜索工具目录

本规格定义设置页能添加的类型，以及各适配规格的入口。每个条目运行一次当前查询，调度与统一结果合同见[降级规格](fallback.md)。

## CAT-001 首期类型

- **要求** 首期须提供以下七种工具类型。DeepSeek 条目可在其编辑页选择 Search API 或 Agentic Search。选择不同类型时，应显示对应的凭据、模型或模式字段及简明计费说明。实际费用按所选服务和账号结算。
- **来源** [用户补充的首期供应商要求 R11](../../project/requirements.md)。
- **验收** 七种类型都可在「添加搜索工具」选择。用替身为每种类型各保存一条并置于首位，从 DSH `web_search` 发起查询，核对对应适配器及其结果。再关闭它并发起查询，核对进入后续启用条目。DeepSeek 两种模式分别复验。

| 类型 | 凭据 | 请求与验收 |
| --- | --- | --- |
| OpenAI | `OPENAI_API_KEY` | [Responses Web Search](openai.md) |
| Tavily | `TAVILY_API_KEY` | [Tavily Basic](tavily.md) |
| Exa | `EXA_API_KEY` | [Exa Search API](exa.md) |
| Brave | `BRAVE_API_KEY` | [Brave Web Search API](brave.md) |
| Bing RSS | 免 key | [Bing RSS](bing.md) |
| Gemini | `GEMINI_API_KEY` | [Google Search grounding](gemini.md) |
| DeepSeek | `DEEPSEEK_API_KEY` | [Search API 与 Agentic Search](deepseek.md) |
| Firecrawl | `FIRECRAWL_API_KEY` | [Search API 与 Scrape 提取](firecrawl.md) |
| Parallel | 免 key | [Parallel Search MCP](#pweb-001-parallel-网页搜索) |

- 修订注（草案，裁决日期 2026-12-08，用户直令 Refs [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)）：目录自 0.4.0 起**新增 Firecrawl**（type id `firecrawl`，凭据 `FIRECRAWL_API_KEY`，请求、映射与计费披露见 [Firecrawl 适配](firecrawl.md)）——**类型 id 八→九**（口径与 `src/constants.js` `TOOL_TYPES` 一致：DeepSeek 两模式各占一个）、**供应商行七→八**（原「七种工具类型」措辞随本注读数）。条目双能力：搜索侧按本目录；宿主 `web` 行锁定为千帆＋`fetchTakeover` 开＋该条目置 `useForFetch` 时，fetch 请求以 `firecrawl-scrape` 参与提取链（[FT-007](fetch-takeover.md#ft-007-fetch-条目模型与凭据边界)/[FT-009](fetch-takeover.md#ft-009-首期提取商范围与接口预留) 修订注；「用于 fetch」开关渲染门见 SET-002 修订注）。**验收格 +1**：Firecrawl 与其余类型同格验证「添加搜索工具」可添加、替身保存并置于首位后 `web_search` 命中其适配器、关闭后进入后续条目；另加 fetch 开关在场格（见 [fetch-v040-oracle.md](fetch-v040-oracle.md) A1）。编辑页须显示其计费说明（免费 1,000 credits/月、社媒 URL 按类型与数据源 2–50cr，FC-003）。**oracle 解除锁定注**：本扩容须同步解除 `scripts/oracle-style-50.mjs` 的锁定（`CATALOG_TEXT` 与 A-044 等格）——经用户 2026-12-08 直令批准解除锁定并重算，逐处 diff 按 O-7 先例留痕、哈希由 #247 重新计算并锁定（[NAM-004](naming-copy.md#nam-004-历史归档例外)/[NAM-005](naming-copy.md#nam-005-oracle-一致性) 同日期修订注）；本规格轮不动哈希值。原条文「七种」「八类型」读数保留历史可读，本注为现行目录唯一解释。（#253 事实修正注，2026-12-08：本注 billing 社媒口径旧读数「5–50cr」非固定价，翻正为「按类型与数据源 2–50cr」，官方 billing 文档核日期 2026-12-08，逐类简表见 [firecrawl.md](firecrawl.md) FC-003。）

- 修订注（[#344](https://github.com/AMindFlow/dsh-fleetseek/issues/344)）在目录末尾追加 Parallel，共九家供应商、十种类型。已有条目和顺序保持不变。手动添加 `parallel` 时显示匿名额度提示，按 CFG-002 和 POOL-010 处理免 key 条目，按 FT-009 隐藏「用于获取网页」开关。

## PWEB-001 Parallel 网页搜索

- **要求** 选中 Parallel 时，通过条目的网络配置向 `https://search.parallel.ai/mcp` 发起一次 `tools/call`，调用 `web_search`。`objective` 为原查询，`search_queries` 数组只含该查询。宿主未提供对话边界，省略可选的会话标识，仅用 User-Agent 标明插件和版本，不读取或发送凭据。按上游顺序返回有效的 HTTP(S) 链接、标题和首个非空摘录，截断由 FB-002 统一处理。
- **来源** [#344 支持免 key 的 Parallel 网页搜索](https://github.com/AMindFlow/dsh-fleetseek/issues/344)。
- **验收** 用替身核对请求和凭据读取次数，确认请求头和请求体均不含会话标识。JSON 与 SSE 样本应得到相同来源。空结果、限流、工具报错和异常响应按 FB-001 至 FB-005 降级，错误不回显查询或响应正文。关闭条目后不向 Parallel 发请求。
