# 条目身份：配置行、设置页与 YAML 的对应关系

你在设置页添加了搜索工具，随后到宿主配置页或 profile 的 `cordis.patch.yml` 里找「刚才那条」——这份文档说明找它的正确方式。核心一句话：**`search-chain` 是父级配置行的契约 ID，不是任何工具条目的 ID，也不会随插件显示名「千帆 FleetSeek」变化。**

## 三个身份各是什么

| 身份 | 当前值 | 出现在哪 | 可变性 |
| --- | --- | --- | --- |
| 宿主配置行 ID（行 id） | `search-chain` | `cordis.patch.yml` 中 `- id: search-chain` 那一行；宿主配置页的本插件行 | **永久不变**（NAM-002 红线：行 id / 设置命名空间 / Provider id 恒为 `search-chain`） |
| 设置命名空间（ns）与 Provider id | `search-chain`（与行 id 同值） | 宿主设置投影的 `namespaces[]`；启用插件时的 `web.searchProvider: search-chain` | **永久不变**（同上红线，历史契约值） |
| 插件显示名 | 千帆 FleetSeek | 宿主「设置」页的本插件区域标题、插件列表中的插件名 | 可随产品演进变化；**不改变上面两个契约值**——`search-chain` 不是改名漏网（Refs #208） |

三处出现的 `search-chain` 都是同一个父级：配置行＝命名空间＝Provider id，是同一个契约值的三个角色。工具条目在数据结构里仍各有自己的条目 `id`：`cordis.patch.yml` 行内 `entries[]` 每条的 `id` 字段就是它，凭据引用名 `SEARCH_CHAIN_CREDENTIAL_<条目ID>_<后缀>` 的中段也是它——它是机器契约标识与排错诊断里的稳定锚点，不再是用户需要辨认的名字。

## 面板不显示内部 ID：条目对应靠顺序（#210 裁决）

条目卡片上没有任何常驻 ID 文本（用户直令 2026-12-03：内部配置 ID 撤出用户面，Refs #210）。设置页条目与 `cordis.patch.yml` 行内 `entries[]` 的对应关系是**顺序**：

- 设置页列表顺序就是 `entries[]` 的数组顺序——面板拖拽排序即以新顺序重写落盘；
- 排错诊断的 `details.attempts` 也按同一顺序列出各条目（读法见[排错指南](troubleshooting.md)）；
- 同类型条目并存时（比如两个 key 的 OpenAI 条目），按名称＋顺序定位即可，无需条目 `id`。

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
          - id: openai-main           # ← 条目 ID：对应设置页列表第一条卡片（顺序即数组序）
            type: openai
            name: 'OpenAI 主'
            enabled: true
            credentialRef: SEARCH_CHAIN_CREDENTIAL_OPENAI_MAIN_lz3k9_1
          - id: openai-back           # ← 条目 ID：对应列表第二条卡片
            type: openai
            name: 'OpenAI 备'
            enabled: true
            credentialRef: SEARCH_CHAIN_CREDENTIAL_OPENAI_BACK_lz3ka_2
```

对应口诀：**YAML 里先按 `id: search-chain` 找到本插件那一行，再按设置页列表顺序在行内 `entries[]` 里定位**——第一条卡是 `entries[]` 的第一个元素，以此类推。同类型条目并存时（上例两条都是 `type: openai`），类型名相同不构成歧义，名称＋顺序就是定位依据。

## 设置页与配置页的呈现

- **设置页**（DSH「设置 → 千帆 FleetSeek」区域）：卡片列表上方有一行父级提示，说清显示名「千帆 FleetSeek」与契约 ID `search-chain` 的关系（文案原文见[快速开始](getting-started.md) §3.1）；卡片本身不显示条目 `id`、`search-chain` 等任何内部 ID。编辑器打开时属于其卡片内部。
- **配置页 / YAML**：宿主按行呈现，本插件的行永远是 `id: search-chain`；条目在行内 `config.entries` 里逐条列出，顺序与设置页列表一致。
- 为澄清身份，面板**不改动任何存储**：`cordis.patch.yml` 的键与取值、读写协议均与澄清前逐字节一致，旧配置原样读取、编辑、保存，无需迁移。

## 条目 ID 的生成与手改纪律

- 面板创建的条目，条目 `id` 自动生成（形如 `search_chain_<时间戳>_<序号>`；示例中的 `openai-main`/`openai-back` 为人可读演示值）。当前面板与编辑器不提供条目 `id` 的编辑入口，以现状为准；面板也不显示它——它是 YAML、凭据与诊断层之间的稳定标识，不是用户需要辨认的名字。
- 手工编辑 YAML 可以给条目起可读 `id`，但必须**唯一**：重复的条目 `id` 会被配置写入校验拒绝（保存报错并列出重复的 id）。手改 profile patch 前先备份（见 [快速开始](getting-started.md) 与启用规格的备份纪律）。
- 条目 `id` 与凭据引用同名前缀关联（见上文），换 key 重存会生成新引用，但条目 `id` 不变——它是条目在 YAML、凭据与排错诊断之间的稳定对应锚点。

## 为什么不能把条目 ID 与配置行 ID 统一（裁决记录）

曾评估「让每个条目拥有独立行 id、与配置行统一」的方案，结论是**不可行**：宿主契约下本插件的配置行 id＝配置命名空间＝Provider id 唯一且永久为 `search-chain`（[naming-copy.md](../specs/draft/naming-copy.md) NAM-002 红线），条目则是行内 `entries[]` 的数组元素而非独立配置行，两级身份无法合并成一个字段；强行统一意味着改行 id（破坏既有配置兼容）或把每个条目发布成独立行（破坏宿主契约与配置写入校验语义）。呈现方案随之两段演进：#194（裁决日期 2026-12-02）以「父级说明行＋条目 `id` 徽标」做两级显性区分；#210＋#208（用户直令 2026-12-03）收缩呈现——内部 ID 撤出面板视觉（徽标删除），父级提示行重写为品牌优先口径（显示名「千帆 FleetSeek」与契约 ID `search-chain` 一句说清），条目对应改由上文顺序规则与本文档承担。全程纯读呈现，零迁移、零新增持久化键（Refs #194 #208 #210）。
