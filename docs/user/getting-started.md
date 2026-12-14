# 快速开始

本文描述 `main` 当前实现的安装、启用和配置方式。插件把一次搜索按你保存的顺序逐个交给搜索工具，前一个失败或无结果时才降级到下一个。

## 1. 安装

前提：

- 宿主为 DeepSeek Harness（DSH），版本须在 `package.json` 的 `engines.dsh` 范围内（`>=0.2.2-rc.5 <0.3.0-0`，宿主依赖 `0.2.2-rc.5` 组）。该兼容范围已在 0.2.2-rc.5 上实装验证（见 `docs/project/releases/v0.1.0.md`）。
- 包不提交锁文件（`.gitignore` 忽略 `pnpm-lock.yaml`），依赖解析由 DSH 的安装流程完成。

安装方式（选一）：

- **从 GitHub 安装（发布渠道）**：按根目录 [INSTALL.md](../../INSTALL.md) 用发布 tag 解引用后的 40 位完整 commit 安装（`git+https://github.com/AMindFlow/dsh-fleetseek.git#<SHA>`），支持后续「更新」能力。
- **从 npm 安装**：`dsh plugin --profile <profile> add dsh-fleetseek`（或在宿主插件页输入包名 `dsh-fleetseek`）。
- **从 Discover 索引源安装**：在插件市场添加自建索引源 `https://raw.githubusercontent.com/AMindFlow/dsh-plugin-index/main/market-index.json`，选择「千帆 FleetSeek · 网页搜索」。

> **身份说明**：三个渠道现在是同一个包名 `dsh-fleetseek`，宿主识别为同一个插件，不会重复出现两张卡片。历史遗留的 `@amindflow/dsh-search-chain`（0.1.4 及以前）与旧 Git 渠道身份 `dsh-search-chain` 是另一个 bundle：从 0.1.x 升级请按 [upgrade.md](upgrade.md) 的迁移小节先卸载旧身份。旧 npm 包 `@amindflow/dsh-search-chain` 停在 0.1.4 不再更新，已标记 deprecate 指向 `dsh-fleetseek`。

## 2. 启用

安装与启用只做注册，不改动你现有的搜索选择；「选用千帆」这一步由你自己完成（启用规格 DSH-003 的口径：安装只注册 provider，选用时由用户将 `web.searchProvider` 设为 `search-chain`）。按顺序完成：

1. **确认插件已启用**：在宿主插件页确认「千帆 FleetSeek」行在场且处于启用状态（安装向导末步或装完后手动启用均可，被关掉过的重新打开）。插件激活后注册名为 `search-chain` 的搜索 provider（显示名「千帆 FleetSeek」），「设置」页随之出现「千帆 FleetSeek」区域（§3.1）；宿主 fetch 缝在场时还同轮注册一个 fetch provider，宿主未把 web 获取选择为它时它隐身不路由，不显式开启接管不会改变抓取行为（[web_fetch 接管](fetch-takeover.md)）。行名显示随宿主界面语言：中文「千帆 FleetSeek」、英文「FleetSeek」；工程语境（安装命令、npm 包名、目录）仍是包名 `dsh-fleetseek`。
2. **添加条目**：在「设置 → 千帆 FleetSeek」面板添加并保存至少一个可用条目（带 key 的类型要能解析到 key，见 §4）。列表为空或全部条目停用时，整次搜索终态 `CHAIN_NOT_CONFIGURED`（[排错指南](troubleshooting.md)）。
3. **显式选用千帆**：把宿主的 `web.searchProvider` 设为 `search-chain`——在宿主设置的搜索选择里切换，或直接改 profile 补丁，均可。手工修改补丁前先备份；启用与回退都要保留原 `fetchProvider`、已装的其他搜索插件及其他配置。

切换后在新会话验证：结果带 `[n]` 编号引用即走了千帆（同根目录 [INSTALL.md](../../INSTALL.md)「验证装好了」口径）。回退只需把 `web.searchProvider` 改回原值；插件与条目配置原样留在盘上。

走 DeepSeek 官方 API 路由的会话不受第 3 步条目列表状态影响：插件启用且「DeepSeek 官方 API 使用官方搜索」开关未关时，这类会话直接交给宿主官方搜索（见 §5）。

> **存量用户口径**：插件页行名等显示名取包内多语言文件，显示名随包内 locale 刷新，升级即生效、无需迁移。装过旧版的无需任何处理：升级（重装同款安装命令即可）后重启宿主，插件页即显示「千帆 FleetSeek」。

## 3. 配置条目

### 3.1 设置面板

「千帆 FleetSeek」设置区域由插件的 client 产物在启用后自注册到宿主「设置」页，是配置的唯一入口；打开面板、切换开关、排序和保存都不会向任何供应商发请求（面板外观等待实机确认项见 §7）。区域标题下方一行说明：「搜索工具按列表顺序依次尝试，前一个失败时回退到下一个。」自上而下依次是：

- **「DeepSeek 官方 API 使用官方搜索」开关**：官方分支总开关，语义见 §5。标签文本右侧「?」悬停或聚焦呈现披露全文（#209 载体，非常驻提示），原文：「仅对 DeepSeek 官方 API 会话生效；关闭后相关会话改用下方搜索工具。官方搜索不另按次收费，模型用量仍按 token 计费。」
- **「回退超时（毫秒）」数值输入**：读写顶层 `timeoutMs`（预算语义见 §6）；失焦或回车才落盘。标签右侧「?」悬停或聚焦呈现共享总预算语义的披露全文。
- **「直连握手超时」三态下拉**：选项为「关闭」「宽松 3 秒」「紧张 1 秒」，取值即顶层 `handshakeTimeout` 的 `off` / `relaxed` / `strict`，默认「宽松 3 秒」。拨动即以单键落盘，面板零连通性探测；行为见 §6。标签右侧「?」悬停或聚焦呈现直连握手超时行为的披露全文。
- **「全局代理」区块**：地址输入（placeholder「全局代理地址（http(s)://host:port，凭据只写不回显）」）、「保存」按钮与状态行。地址只写不回显；未配置时状态行显示「未配置（保存全局代理地址后，失败的条目才会自动经全局代理重试）」。区块标题旁「?」悬停或聚焦呈现全局代理重试的披露全文。同区块下方是「信任所有 PAC」开关——只在拿不到 OS 级隔离的平台有用，风险说明与条目卡徽标见[升级指南](upgrade.md)。
- **条目卡片列表**：列表顺序就是搜索尝试顺序（§6）。空列表时显示「还没有配置搜索工具，点击下方「添加搜索工具」添加第一条。」
- **「＋ 添加搜索工具」按钮**：点击后在原位展开新建表单；表单打开期间按钮隐藏，关闭后恢复。

条目卡片行从左到右：拖动把手（悬浮提示「拖动排序；也可按方向键调整位置」，键盘聚焦把手后可用上下方向键移动）、名称、类型徽标、徽标组（凭据池规模「N keys」、自动全局代理状态「不全局重试」或「经全局代理」、PAC 披露徽标「无 OS 隔离 · 经用户确认运行」——三者仅对应状态在场才显示，组内无常显成员）、状态点、启用开关（滑轨形，无可见文字）、「编辑」与「移除」按钮。卡片不显示条目 `id`、`search-chain` 等任何内部 ID（#210）。状态点悬浮提示就是条目态：「已关闭」「缺少凭据引用」「已就绪」，判据见 §3.2。卡片列表上方另有一行父级提示，原文：「千帆 FleetSeek 的搜索工具统一注册在宿主：宿主配置行的契约 ID 是 search-chain——历史契约值，不会随显示名变化。条目与 cordis.patch.yml 的对应关系见 docs/user/entry-identity.md。」条目与 `cordis.patch.yml` 行内 `entries[]` 的对应＝列表顺序即数组顺序（拖拽排序即以新顺序落盘）；三表面映射规则见专文[条目身份](entry-identity.md)，此处不重复。

条目编辑器（新建与编辑同一形态）中的字段自上而下：

- 「厂商」下拉与随厂商联动的计费提示（仅新建表单出现；编辑已存条目不能更换厂商）；
- 「名称」：必填，纯空白即报错并禁用「保存」；
- 「凭据引用」：placeholder「例如 TAVILY_API_KEY」；仅需要 key 的类型显示；引用与 key 输入框的关系见 §4.3；
- API key 槽位组：首槽标签「API key（仅写入，不会回显）」，第 2 个 key 起「key N（仅写入，不会回显）」；已存槽 placeholder「已有槽：留空保留」，新槽「新槽：留空丢弃」；「新增 key」按钮逐个添加，每条目至多 8 个 key（池轮替）；
- **「最小预算（毫秒）」**：字段即条目 `minBudgetMs`，placeholder「留空 = 禁用」；标签右侧「?」悬停或聚焦呈现保底等待窗口语义的披露全文；留空、缺省与生效行为见 §6；
- 「自动全局代理」开关：默认开；关闭后该条目绝不借道全局代理，卡片显示「不全局重试」徽标；「?」悬停呈现披露全文；
- 高级区（折叠）「代理」输入：提示原文「留空=直连；填 http(s)://host:port；PAC 填 pac:http(s)://…」，只写不回显。

编辑器动作行为「取消」与「保存」（提交途中显示「保存中…」）。校验不过时错误就地显示在编辑器内，草稿不丢。

### 3.2 配置形状

```json
{
  "entries": [
    { "id": "bing-rss", "type": "bing", "enabled": true },
    { "id": "exa-backup", "type": "exa", "enabled": false, "minBudgetMs": 4000 }
  ],
  "useOfficialDeepSeekSearch": true,
  "timeoutMs": 25000,
  "handshakeTimeout": "relaxed"
}
```

示例里的 `minBudgetMs`（条目级，条目对象内的正整数毫秒）与 `handshakeTimeout`（顶层，`off` | `relaxed` | `strict`）是可选键：显式配置才会写入——默认值不落盘，存量配置没有这两个键照常工作，行为按缺省值读（语义见 §6）。

面板用三态区分条目状态（见 `src/settings/catalog.js` 的 `entryStatus`）：

- **已关闭**：`enabled` 为 `false`。
- **缺凭据引用**：启用的条目需要 key，但没有 `credentialRef`。Bing RSS 免 key，不算缺。
- **就绪**：启用且配置完整。Key 是否有效要在一次真实搜索中验证；这三态都只反映本地配置，不验证 key 有效性。

添加条目后到宿主配置页或 profile 的 `cordis.patch.yml` 里找同一条目时：`search-chain` 是本插件配置行的契约 ID（父级，永久值），**不是**条目的 ID，也不会随插件显示名「千帆 FleetSeek」变化；条目卡片不显示内部 ID，设置页列表顺序就是行内 `entries[]` 的数组顺序（拖拽排序即以新顺序落盘）。三级关系与映射示例见 [条目身份：配置行、设置页与 YAML 的对应关系](entry-identity.md)。

## 4. 凭据

### 4.1 每个类型使用的环境变量名

| 类型 | 环境变量名 |
| --- | --- |
| `openai` | `OPENAI_API_KEY` |
| `tavily` | `TAVILY_API_KEY` |
| `exa` | `EXA_API_KEY` |
| `brave` | `BRAVE_API_KEY` |
| `gemini` | `GEMINI_API_KEY` |
| `deepseek-search`、`deepseek-agentic-search` | `DEEPSEEK_API_KEY` |
| `bing` | 无（免 key） |

### 4.2 四种来源与优先级

请求期对每个**实际准备尝试**的启用条目，按下列顺序解析 key，命中即停止（实现：`src/search.js` 的 `resolveKey`）：

1. **条目引用**：条目的 `credentialRef`，通过宿主凭据服务 `resolve(ref)` 读取，取返回对象的 `value`。
2. **进程环境变量**：上表中对应的环境变量。
3. **DSH 托管引用**：以该环境变量名作为引用名，执行宿主凭据服务的 `resolve(环境变量名)`。
4. **旧版 YAML 顶层项**（仅 `openai`、`tavily`、`deepseek`）：插件侧保留了这一层的代码（`src/search.js` 的 `resolveKey`），但生产装配没有传入旧版 YAML 数据源，**v0.1 不自动导入旧 YAML**。旧 YAML 里的 key 请在配置表单手动重建：写入条目引用、环境变量或托管引用。TODO（发布验收）：[Issue #13](https://github.com/AMindFlow/dsh-fleetseek/issues/13)（以 Issue 当前内容为准）。

纯空白的值视为未提供。宿主凭据服务返回 `undefined` 时同样视为未提供。以上三层都没有 key 的条目会记为 `SKIPPED_NO_KEY` 并跳过，不发出请求。

注意：条目引用的优先级高于环境变量。如果合法引用指向的是旧 key，即使环境变量是正确的，也不会被使用。解决办法是在设置面板重新保存该条目的 key 生成新引用，或改填其他合法引用。

### 4.3 面板中提供 key

在条目编辑器中输入新 key 并保存。面板将明文只发送到同源 `/api/credentials/set` 请求，使用生成的 `SEARCH_CHAIN_CREDENTIAL_<条目 ID>_<唯一后缀>` 引用；只有 credentials/set 成功后才提交带 `credentialRef` 的配置。`credentialRef` 必须符合 `^[A-Za-z_][A-Za-z0-9_]*$`，旧式含冒号引用无效。留空 key 表示保留当前引用，不会清空凭据。

凭据引用是写入时新建的，替换 key 不会删除旧引用；移除条目也不会删除宿主凭据，因为同一凭据可能被其他条目或插件复用。若不在面板输入 key，也可继续使用环境变量或已有合法托管引用（见第 4.2 节）。

## 5. DeepSeek 官方分支

当 DSH 会话使用 DeepSeek 官方 API 的路由（`deepseek-official`）且 `useOfficialDeepSeekSearch` 未被设为 `false` 时，搜索交给宿主的 DeepSeek 官方搜索，不经过本插件的条目序列。其余情况都走条目序列，包括：

- 账号模式会话（`deepseek-account`）；
- `useOfficialDeepSeekSearch` 设为 `false` 的情况。

官方分支会**读取**宿主 `web-search-deepseek` 配置行的活配置（key、`baseURL`、`model` 等，每次搜索现读一次，行内改动从下一次搜索起生效），并把这些值直接交给宿主的官方搜索组件使用；但本插件**不写回宿主配置行，也不写宿主凭据记录**——对该行只读不写。如果该行未挂载或宿主组件无法加载，搜索返回 `WEB_PROVIDER_UNAVAILABLE`，**不会回退到条目序列**。这种情况下可在宿主插件设置中启用该行，或把 `useOfficialDeepSeekSearch` 设为 `false` 改用条目序列。

面板开关右侧「?」悬停或聚焦呈现披露全文（#209 载体，非常驻提示），原文：仅对 DeepSeek 官方 API 会话生效；关闭后相关会话改用下方搜索工具。官方搜索不另按次收费，模型用量仍按 token 计费。

## 6. 搜索如何降级，以及 `timeoutMs`

- 只尝试启用的条目，按列表顺序逐个执行，串行、每个条目最多提交一次。
- 第一个返回有效来源的条目结束搜索。返回空结果（明确没有结果）时继续下一个条目。
- 条目失败、超时或缺 key 时记录原因并继续下一个条目。
- 如果前面有条目被跳过或失败，成功结果的 `content` 第一行会写明实际使用的条目，例如 `已由「Exa」返回结果（此前「Tavily」…）`。Bing RSS 只返回来源，不返回供应商生成的正文。

**总预算**：`timeoutMs` 是一次搜索的总预算，默认 25000 毫秒。预算分配是**预留优先**：搜索起点先把每个启用条目配置的 `minBudgetMs` 全额预留，轮到某条目时，它先拿到自己预留的保底窗口，超出「该条目及其之后全部启用条目」保底之和的余额，再按这些条目均分（向下取整）。因此慢条目配了保底后不会被「稍微晚一点」挤掉；前面条目被跳过或提前出结果，省下的预算照旧流向后面的条目。还有一条自动对齐：各启用条目保底之和超过 `timeoutMs` 时，本轮实际总预算自动抬升到保底之和，搜索起点发一条脱敏 info 日志写明三个数（配置值、保底之和、实际生效值）。反过来这也意味着：给慢条目配大保底会挤占快条目的份额——保底只留给真正需要长时间尽力搜索的供应商。

**条目最小预算 `minBudgetMs`**（条目级，可选）：正整数毫秒，留空/缺省 = 禁用；面板字段「最小预算（毫秒）」（§3.1，标签旁「?」有逐字说明）。它是该条目的**保底等待窗口**：只要整次搜索总预算还没耗尽，轮到它时至少保证这段等待时间才会因预算被记超时——尽力深挖、耗时久的 provider 不会因分配被平均而浪费额度。总预算随各条目保底自动对齐（见上）；相应地，未配保底的靠前条目在极端配置下（剩余时间已不够分）可能本轮分得 0 预算而静默让位，全部预算兑现给保底条目。**预算不足不产生任何跳过记录**：v0.3.8 起本插件不再输出 `SKIPPED_MIN_BUDGET`，该码只在 0.3.6–0.3.7 的搜索历史流水里作为历史出现。

**直连握手超时 `handshakeTimeout`**（顶层，三态）：面板行「直连握手超时」，选项「关闭 / 宽松 3 秒 / 紧张 1 秒」对应 `off` / `relaxed` / `strict`，**默认 `relaxed`**。仅对直连路由生效——直连与 PAC 判定为直连的建连在建连阶段独立计时：`relaxed` 给 3 秒握手预算、`strict` 给 1 秒；建连超出握手预算按直连失败归因（attempts 记 `ENTRY_NETWORK`），此时若已保存全局代理地址且该条目「自动全局代理」开着，会自动改道全局代理重发一次（每条目至多一次、仍受剩余总预算约束、改道在结果与诊断中可见）。响应阶段的正常慢响应不受影响；已经走代理的路由不受本键影响。`"off"` 完全维持旧行为：不另设握手超时。默认值不落盘——存量配置没有这个键时行为即默认 relaxed，配置形状不变。

**maxResults**：来自 DSH 的请求参数。

- 请求给出整数 `maxResults` 时，来源超过该数量会被截断，结果的 `truncated` 为 `true`。小于 1 的值按 1 处理。
- 请求未给出 `maxResults`（或不是整数）时**不截断**，返回全部有效来源，`truncated` 为 `false`。

## 7. 已知限制（当前版本）

以下每条都对照 `main` 提交 `05c97ac` 的实现核对过：

- **代理配置可填、PAC 路径真实执行，但"经代理出站"本身在 v0.1 不可用**。拆开说：
  - 配置与解析全部生效：`proxy` 三形态校验（`src/config.js` 的 `normalizeProxy`）、代理分类（`src/transport.js` 的 `classifyProxy`，`http:`/`https:` 为固定代理）已合并。
  - PAC 会真实执行：首次出站前以**直连** GET 下载 PAC（查询参数原样保留，响应上限 2 MiB），在隔离 `vm` 中求值 `FindProxyForURL`，按顺序选第一个受支持指令（`DIRECT`、`PROXY host:port`、`HTTPS host:port`；`SOCKS` 等被跳过）。注意助手子集：vm 只注入 `isPlainHostName`、`dnsDomainIs`、`shExpMatch` 三个助手（`src/transport.js` 的 `evaluatePac`），脚本只能使用它们和标准 `url`/`host` 参数；引用 `isInNet`、`dnsResolve` 等其他常见助手会因未定义而求值失败，记 `PAC_EVAL_FAILED`。失败按条目级降级，原码进 `attempts`（`PAC_FETCH_FAILED` / `PAC_EVAL_FAILED` / `PAC_ROUTE_FAILED`；0.3.2 起另有前置校验 `PAC_ISOLATION_REQUIRED`——无 OS 级隔离时默认拒下载拒求值，见[升级指南](upgrade.md)）。
  - 但生产装配（`src/index.js` 的 `productionFetch`）零依赖、未接代理分发器：**凡最终需要经代理出站的路由（固定代理 URL，或 PAC 命中 `PROXY`/`HTTPS` 指令）都显式失败、零出站、绝不静默改走直连**；条目记 `ENTRY_PROXY` 并降级到下一条目。只有直连条目、以及 PAC 返回 `DIRECT` 的请求能正常出站。
  - 本节结论有本地 headless 复测支撑（只连回环地址，无真实供应商）：fixture [evidence/proxy-retest-v0.1.mjs](evidence/proxy-retest-v0.1.mjs)，输出 [evidence/proxy-retest-v0.1.log](evidence/proxy-retest-v0.1.log)。复测与上述描述一致，未发现额外缺陷；代理分发器接入前的版本，代理条目请停用或改直连。
- **响应体上限 2 MiB**（`src/constants.js` 的 `MAX_RESPONSE_BYTES`，PAC 与七家供应商正文共用；bing 适配器的 `MAX_BODY_BYTES` 是该常量的别名，同值）：超限立即停止读取。供应商 2xx 正文超限按异常响应记 `ENTRY_BAD_RESPONSE`（原因含尺寸线索），PAC 超限记 `PAC_FETCH_FAILED`。
- **设置页的「千帆 FleetSeek」区域**：由 client 产物自注册完整设置面板；操作只读/写入本插件配置和宿主凭据 Remote，不发起供应商请求。目标 DSH 版本的面板外观和 Remote 回包仍待隔离 profile 实机确认（见第 3.1 节）。
- **v0.1 不自动导入旧版 YAML 凭据**（见第 4.2 节；TODO 见 [Issue #13](https://github.com/AMindFlow/dsh-fleetseek/issues/13)）。
- **额度判定中的 `QUOTA_LIMITED` 待证认**。它在代码中作为额度证据码出现，但来源是第三方文档，尚未取得实机样本。Gemini 在 429 下按消息含 `quota` 判为额度的做法也是待复核的临时口径。详见 [排错指南](troubleshooting.md)。
- 本页不包含真实供应商的实网验收结果。

## 下一步

- 搜索失败或结果异常：看 [排错指南](troubleshooting.md)。
- 从旧版本升级：看 [升级指南](upgrade.md)。
