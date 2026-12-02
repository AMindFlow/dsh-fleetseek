# 条目身份：配置行、设置页与 YAML 的对应关系

你在设置页添加了搜索工具，随后到宿主配置页或 profile 的 `cordis.patch.yml` 里找「刚才那条」——这份文档说明要找的是哪个 ID。核心一句话：**`search-chain` 是父级配置行的身份，不是任何工具条目的 ID；每个工具条目有自己的条目 `id`。**

## 三个身份各是什么

| 身份 | 当前值 | 出现在哪 | 可变性 |
| --- | --- | --- | --- |
| 宿主配置行 ID（行 id） | `search-chain` | `cordis.patch.yml` 中 `- id: search-chain` 那一行；宿主配置页的本插件行 | **永久不变**（NAM-002 红线：行 id / 配置命名空间 / Provider id 恒为 `search-chain`） |
| 插件配置命名空间（ns）与 Provider id | `search-chain`（与行 id 同值） | 宿主设置投影的 `namespaces[]`；启用插件时的 `web.searchProvider: search-chain` | **永久不变**（同上红线） |
| 工具条目 ID（entry id） | 每个条目独立，例如 `openai-main`、`openai-back` | 设置页每张卡片上的 `id:` 徽标；`cordis.patch.yml` 里 `entries[]` 每条的 `id` 字段 | 建条目时生成；条目是行内 `entries[]` 的数组元素，**不是独立配置行** |

三处出现的 `search-chain` 都是同一个父级：配置行＝命名空间＝Provider id，是同一个值的三个角色。同类型工具（比如两把 key 的 OpenAI 条目）靠各自的条目 `id` 区分——面板卡片徽标、`entries[].id`、条目凭据引用名 `SEARCH_CHAIN_CREDENTIAL_<条目ID>_<后缀>` 里的中段，指的都是同一个条目 `id`。

## 映射示例：从 cordis.patch.yml 模板到添加两个条目之后

插件模板 [`src/cordis.patch.yml`](../../src/cordis.patch.yml) 的现物（安装时的种子形状，`entries` 为空数组）：

```yaml
- insert:
    - id: search-chain                # ← 配置行 ID（父级）：永久值，不是任何条目的 ID
      name: 'dsh-fleetseek'
      config: { entries: [] }
```

在设置页添加两条同类型的 OpenAI 条目后，行内 `config.entries` 长出两个数组元素（示意，凭据引用与其余键从简）：

```yaml
- insert:
    - id: search-chain                # ← 配置行 ID：仍是它，添加条目不会改这一行
      name: 'dsh-fleetseek'
      config:
        entries:
          - id: openai-main           # ← 条目 ID：与设置页卡片徽标 id: openai-main 一字不差
            type: openai
            name: 'OpenAI 主'
            enabled: true
            credentialRef: SEARCH_CHAIN_CREDENTIAL_OPENAI_MAIN_lz3k9_1
          - id: openai-back           # ← 条目 ID：与另一张卡片的徽标一一对应
            type: openai
            name: 'OpenAI 备'
            enabled: true
            credentialRef: SEARCH_CHAIN_CREDENTIAL_OPENAI_BACK_lz3ka_2
```

对应口诀：**YAML 里先按 `id: search-chain` 找到本插件那一行，再在行内 `entries[]` 里按条目 `id` 找具体条目**；反过来，设置页卡片上的 `id:` 徽标就是它在 `entries[]` 里的 `id`。同类型条目并存时（上例两条都是 `type: openai`），类型名相同不构成歧义，条目 `id` 才是定位依据。

## 设置页与配置页的呈现

- **设置页**（DSH「设置 → 千帆 FleetSeek」区域）：卡片列表上方有一行说明父级关系（这些条目挂在配置行 `search-chain` 之下）；每张卡片带 `id: <条目ID>` 徽标。编辑器打开时属于其卡片内部，对照同一条目 `id` 即可。
- **配置页 / YAML**：宿主按行呈现，本插件的行永远是 `id: search-chain`；条目在行内 `config.entries` 里逐条列出。
- 为澄清身份，面板**不改动任何存储**：`cordis.patch.yml` 的键与取值、读写协议均与澄清前逐字节一致，旧配置原样读取、编辑、保存，无需迁移。

## 条目 ID 的生成与手改纪律

- 面板创建的条目，条目 `id` 自动生成（形如 `search_chain_<时间戳>_<序号>`；示例中的 `openai-main`/`openai-back` 为人可读演示值）。当前面板与编辑器不提供条目 `id` 的编辑入口，以现状为准。
- 手工编辑 YAML 可以给条目起可读 `id`，但必须**唯一**：重复的条目 `id` 会被配置写闸拒绝（保存报错并列出重复的 id）。手改 profile patch 前先备份（见 [快速开始](getting-started.md) 与启用规格的备份纪律）。
- 条目 `id` 与凭据引用同名前缀关联（见上表），换 key 重存会生成新引用，但条目 `id` 不变——它是条目在设置页与 YAML 之间的稳定对应锚点。

## 为什么不能把条目 ID 与配置行 ID 统一（裁决记录）

曾评估「让每个条目拥有独立行 id、与配置行统一」的方案，结论是**不可行**：宿主契约下本插件的配置行 id＝配置命名空间＝Provider id 唯一且永久为 `search-chain`（[naming-copy.md](../specs/draft/naming-copy.md) NAM-002 红线），条目则是行内 `entries[]` 的数组元素而非独立配置行，两级身份无法合并成一个字段；强行统一意味着改行 id（破坏既有配置兼容）或把每个条目发布成独立行（破坏宿主契约与写闸语义）。因此采用的方案是把两级层级在设置页面板显性呈现（父级说明行＋条目 `id` 徽标）并以本文档写清映射——呈现为纯读取，零迁移、零新增持久化键（Refs #194，裁决日期 2026-12-02）。
