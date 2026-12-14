# 调用记录（Call Log）fetch 行辨识度增强 · 形态选型草案（Issue #286）

> **状态：方案 B 已由用户选定；行为规格与实现正在同一 Issue #286 工作包中落地，Neon 负责可见筛选控件、种类标签与样式/确认披露 markup。** 本草案保留选型理由与边界；尚不宣称原生 Desktop 焦点、几何、辅助技术或明暗主题实机验收完成。数据层（`searchLog` / `fetchLog` 分池与 `searchLogEnabled`）不变。
>
> **独立验收 Oracle 对齐**：本分支已 cherry-pick Luna 定稿并经 lead 审阅通过的 [call-log-identity-oracle.md](call-log-identity-oracle.md)（`a1c2698` → 本分支 `b3b59b3`）。用户确认方案 B（左条＋类型标签＋筛选）后，本 Oracle §4 O-CLI-010–016 作为实施验收；筛选行为在本草案 §3.2 与 `search-history.md` #286 修订注冻结。
>
> **设计草图与未做宿主观感验证声明**：本机交付的 `artifacts/286/*.svg` 为直接绘制的**纯矢量 SVG 设计草图（零浏览器、零 DOM、零转换器、零截图脚本）**，每图顶部均显著标注「设计草图 · 非运行验证 / DESIGN SKETCH · NOT RUNTIME VERIFICATION」。**本轮未做宿主观感验证、未宣称任何运行态验收或宿主几何已验证**；后续一切实验与实机验证按用户 2026-12-12 直令，一律在**独立 DSH Desktop Electron 原生实例＋自有独立 test profile** 中进行（不以 Safari 或 Web host 替代）。

---

## 1. 需求来源与现状诊断

### 1.1 需求来源

- **GitHub Issue [#286](https://github.com/AMindFlow/dsh-fleetseek/issues/286)**：`ui(call-log): fetch 行辨识度增强——「看不出哪些是 fetch」（0.4.2 候选）`（Refs #270 / #273 / #283）。
- **用户实机人工目视原话**（[v0.4.1 发版备料记录 §8](../../project/releases/v0.4.1.md)）：
  - 用户 2026-12-11 人工目视 0.4.1 正式树时指出：「**没看出哪些是 fetch**」。
  - 同次实测记录显示正式环境已有百级 `searchLog` 记录与少量 `fetchLog` 记录并存（原文：`searchLog 池并存 ts 行 137（百级）`）；两池按时间倒序合并展示时，少量 fetch 行既缺乏显式种类标识，也易在混合列表中被大量搜索记录淹没。

### 1.2 源码现状与核心建模问题（`src/client-entry.js` 基线 `a8293ff`）

只读核对 `src/client-entry.js`（L1507–1514、L4147–4229、L4262–4435）：

1. **「调用种类」与「获取方式」是两个正交维度**：
   - `fetch` 行（L4147ff）在 URL 下方已有**获取方式**徽标（`tavily-extract · Tavily 主`、`官方兜底`、`官方直通·零提取商出网`、`未启动腿`），但全行缺少统一的**调用种类**标识。
   - `search` 行（L4199ff）为单行五列（`时刻 132px` / `查询标题` / `最终供应商 110px` / `终态 78px` / `详情`），同样无调用种类文字；`data-log-kind="fetch"` 仅为机器可读 DOM 属性，并非用户可见文案。
   - 绝不能把 `supplierType` / `provider` 当作 fetch 种类标识；尤其**「官方直通」（`official-direct`）无论成功或失败，仍必须显式认作 fetch**。
2. **可观察目标**：
   - **不看 URL 形态、不点进详情**即可直接区分每条记录是 `search` 还是 `fetch`；
   - **不以颜色作为唯一类型信号**（必须提供显式文字与可访问名称）；
   - **所有获取方式徽标保持中性**（复用 `.sc-type-badge` 中性描边与次级色），列表的成功绿与失败红**仅归终态列**，严禁把成功绿赋给「官方直通」或 fetch 种类强调色；
   - **详情展开态只增标题栏调用类型标签**，其余元信息徽标、表格与结果码全部维持现行中性样式（与 `src/client-entry.js:4381-4431` 一致，不擅自重着绿红）。

---

## 2. 约束边界与文案/复用基线

| 约束维度 | 规则来源 | 本提案口径 |
| --- | --- | --- |
| **数据层与脱敏处理零改动** | #286 / [O-CLI-015](call-log-identity-oracle.md) / [SRH-008](search-history.md#srh-008-fetchlog-独立调用留底)–[SRH-009](search-history.md#srh-009-searchlogenabled-共用开关与-url-专用脱敏闸) | `searchLog`、`fetchLog`、`searchLogEnabled` 的键、结构、容量（各自 200）、不加 `type`、零迁移与单次双池清空语义均不动。UI 只消费已通过 SRH-009 脱敏处理的 URL，不增加第二道渲染侧脱敏关卡。 |
| **既有三定宽列边界（`O-CLI-016`）** | [O-CLI-016](call-log-identity-oracle.md) / [SRH-005](search-history.md#srh-005-设置页搜索记录区呈现与刷新语义) | 仅**搜索行**保持既有三定宽列（时刻 `132px` / 最终供应商 `110px` / 终态 `78px`）及左右缘对齐；**fetch 行原本无 `110px` 最终供应商列，无需新增虚构列**，仅保持其适用的时刻/终态列几何且不被新增标识挤压或移位。 |
| **复用优先与 Token 退化约束（#161）** | AGENTS「复用优先 #161」 / [settings-panel-style-lock.md](settings-panel-style-lock.md) | 已选方案 B 从现行 `.sc-searchlog-row`、`.sc-type-badge`、`.sc-button-secondary`、`.sc-dialog` / `.sc-confirm-backdrop` 起步（方案 C 仅作对照，使用官方 `SPC-028` 分段控件）。颜色仅使用已证宿主 `--dsw-alias-*` token（fetch 种类强调色取 `--dsw-alias-state-business-primary` 蓝）；**方案 B 不承诺浅蓝整行背景**——仅在目标 DSH Desktop Electron 实证透明 `color-mix` 或已证宿主 token 兼容时才可考虑，未证兼容则严格退回标准卡底＋左业务蓝条＋蓝字/蓝框，左条使用 `inset` / 伪元素实现、不挤占任何列宽。Neon 实施复用落点须对照这些现存控件与样式族。 |
| **双语与 NAM-003 口径** | [O-CLI-003](call-log-identity-oracle.md) / [NAM-003](naming-copy.md#nam-003-替换矩阵与新闻案口径) / [SRH-010](search-history.md#srh-010-调用记录双语面板名称) | 面板标题冻结「调用记录 / Call Log」，详情标题冻结「调用记录详情 / Call Log Details」；**调用种类冻结为「搜索 / 网页获取」与 `Search / Fetch`**；新增可见文案零「链 / Chain」。 |
| **默认合并时间序与分页** | [O-CLI-013](call-log-identity-oracle.md) | 默认基线为两池合并时间倒序 + 同 `ts` 稳定顺序（`searchLog` 原序先于 `fetchLog` 原序）+ 每页 10 条。凡可能隐藏另一池或改变合并顺序的方案均在 §3 显式披露取舍，未经用户明确选中并同步修订规格，不得改变默认合并顺序。 |

---

## 3. 候选三形态方案与取舍披露（`O-CLI-001`）

### 3.1 方案对比总表

| 维度 | 基线（v0.4.1 现状） | 方案 A：132px 时刻单元格内堆叠种类＋时刻 | **方案 B：合并时间序 + 业务蓝左条与 All/Search/Fetch 筛选（已选）** | 方案 C：分池分段视图（官方 SPC-028） |
| --- | --- | --- | --- | --- |
| **默认合并时间序 & 同 `ts` 稳定性** | 保持 | **完全保持**（零筛选、零隐藏） | **默认 `All` 态完全保持**；顶部 `All / Search / Fetch` 筛选条已确认保留，切到单一类型仅在视图中隐藏另一池（纯局部态，不改数据或存储） | **不保持（改变默认呈现）**：拆为 `搜索` / `网页获取` 双池页签，隐藏非当前池并失去跨池时间交错序；**仅用户明确选中并同步修订 SRH-005 后才允许** |
| **调用种类 vs 获取方式分离** | 缺失种类标识 | 种类=既有 `132px` 时刻单元格内顶部 `搜索 / 网页获取`（`Search / Fetch`）徽标（fetch 蓝字/蓝框），时刻排其下方；获取方式=次行中性 `.sc-type-badge` | 种类=左侧 3px 业务蓝伪元素条（不挤列）+ 标题前内联 `搜索 / 网页获取`（`Search / Fetch`）蓝字/蓝框徽标（标准卡底、不承诺浅蓝底）；获取方式=次行中性 `.sc-type-badge` | 种类=顶部分段页签（`搜索` / `网页获取`）；获取方式=行内中性 `.sc-type-badge` |
| **非颜色冗余识别通道** | 无 | 显式文字 + 固定行首格内顶置结构 | 显式文字 + 3px 左缘结构条（不依赖单一颜色） | 显式页签标题 + `aria-selected` 选中态 + 池计数 |
| **与 `O-CLI-016` 列对齐兼容性** | 基线 | **不新增行前外部定宽列**，时刻单元格保持原 `132px` 宽度与左缘位置，**满足 `O-CLI-016`**；**取舍**：搜索行因单元格内两行堆叠而略增行高（注：若改为行前另加定宽列会移位时刻列，违反 `O-CLI-016`，仅用户同意修规才可选） | **满足 `O-CLI-016`**：左条走 `inset` / 伪元素不挤列，时刻/供应商/终态既有对应列零移位 | 满足单池内对应列对齐；搜索页保留三定宽列，网页获取页无供应商列 |
| **详情展开态变化范围** | 标题无种类标 | **仅在标题栏新增调用类型标签**；元信息徽标、表格与结果码全沿现行中性样式（不重着绿红） | 同左；底层列表保持左蓝条辨识 | 同左；关闭详情回焦原行「详情」，返回回焦「调用记录」入口 |

### 3.2 方案 B 已确认交互边界（Issue #286）

用户已明确选择 **方案 B（左条＋类型标签＋All/Search/Fetch 筛选）**。以下行为为实现与验收合同，不再是待批准建议：

1. **清空记录语义不变（双池同清）**：无论当前筛选态为何，按钮文字逐字保持「清空记录」/ `Clear Log`；其 `aria-label` 与 `title` 必须明确双池范围且不因筛选态而误导；另须常显 `data-role="searchlog-clear-scope"` 可见披露，且按钮附近与确认态均明确「同时清空搜索与网页获取，不受筛选限制」/ `Clears Search and Fetch, regardless of filter`。筛选仅改变视图，不得改为单池清空（SRH-003 / SRH-008 单次双池清空契约）。
2. **搜索聚合卡（`aggregates`）归属**：聚合卡只统计 `searchLog`（SRH-004）；`All` / `Search` 显示，`Fetch` 隐藏，避免 fetch-only 行视图仍顶着搜索统计。
3. **筛选、身份与分页**：
   - 默认筛选为 `All`，保持合并时间倒序和同 `ts` 稳定顺序；记录 ID 在完整合并序列上先分配，再筛选与分页，因而跨筛选保持身份；详情始终从完整未筛选集合解析。
   - 切换 `All / Search / Fetch` 筛选时，页码归 1 并关闭旧详情；每页最多 10 条。
   - 成功刷新/加载与成功清空后，筛选复位为 `All`、页码归 1；任何筛选操作本身不得写入配置。清空成功仍一次同时置空两池。
4. **筛选空态**：当被选池为 0 条，即使另一池有记录，必须展示该池专属空态（沿用 `searchlog-empty`，并可机器识别当前空态范围），区别于双池皆空的全局空态。
5. **类型提示与冻结文案**：列表行类型为 `搜索 / 网页获取` 与 `Search / Fetch`；获取方式徽标保持现有中性样式。可见标签加业务蓝左条，但不得改变既有三列几何。清空按钮仍逐字为 `清空记录` / `Clear Log`；清空范围披露如第 1 条。

### 3.3 各方案一句话择优参考

- **方案 A（132px 时刻格内堆叠种类＋时刻）**：零新增顶部控件、完全保留默认合并时间序、不移位时刻列（守 `O-CLI-016`），代价是搜索行略增高度，且存量搜索多时仍需翻页定位 fetch。
- **方案 B（用户已选：合并时间序 + 3px 业务蓝左条 + 内联种类标 + All/Search/Fetch 筛选）**：默认保持搜索→网页获取时间因果，兼顾余光级左条辨识与一键直达 fetch；采用标准卡底＋伪元素左条不挤列（不承诺未证浅蓝底色）；筛选为本地视图态，合同见 §3.2。
- **方案 C（官方 SPC-028 分池页签）**：默认落「搜索」页签＋可见 fetch 计数，双池 200 配额语义最直白、fetch 行最宽裕，但改变默认合并呈现并丢失跨池时间交错视角，须用户明确批准修订 SRH-005。

---

## 4. 纯矢量 SVG 设计草图清单（本地交付，未做宿主观感验证）

全部草图以纯 XML/SVG 交付（零浏览器、零 DOM、零转换器），每张图顶部显著标注「设计草图 · 非运行验证 / DESIGN SKETCH · NOT RUNTIME VERIFICATION」，统一使用 Oracle §2 的 **14 条 `.invalid` 合成夹具**（第 1 页 10 条含搜索成败空与 fetch 3 获取方式×成败 6 格及 `09:16:50Z` 相邻同 `ts` 对；第 2 页 4 条以续页摘要列出）。

> 注：`artifacts/` 目录在 `.gitignore` 中，以下路径为仓库相对路径，仅作本地人工目视交付，不随 Git 远端追踪；早期曾用 shell 浏览器生成的初版 8 条夹具 PNG 及 `manifest.json` 已归档至 `artifacts/286/obsolete/`（附 `DEPRECATED.md` 明确废弃），对应脚本已删除。

- **列表对比图（基线 vs A vs B★ vs C · 明/暗 × 中/英）**：
  - `artifacts/286/compare-zh-light.svg`
  - `artifacts/286/compare-zh-dark.svg`
  - `artifacts/286/compare-en-light.svg`
  - `artifacts/286/compare-en-dark.svg`
- **详情展开态示意（`fetch-2` 官方兜底接力 · 仅标题增种类标签、其余全中性 · 明/暗 × 中/英）**：
  - `artifacts/286/detail-compare-zh-light.svg`
  - `artifacts/286/detail-compare-zh-dark.svg`
  - `artifacts/286/detail-compare-en-light.svg`
  - `artifacts/286/detail-compare-en-dark.svg`

---

## 5. 选定后的验证环境与验收对齐（用户 2026-12-12 直令）

方案 B 已选定，实施验收严格按 [call-log-identity-oracle.md](call-log-identity-oracle.md) 执行；尚未实际验证的 UI/native 格必须保留缺口与 SKIP：

- **A 档自动测试**：`npm run test:glob` 覆盖 `O-CLI-010`–`O-CLI-016` 可自动化断言及 `#176` 先红后绿回归锁定测试（3 获取方式×成败 6 格可达格、双语/ARIA、14 条跨页与同 `ts` 稳定序、详情焦点回链、写隔离与零迁移；不可达格按 Oracle §2 显式标 `SKIP` 与原因）。
- **H 档宿主实机实验与人工目视（2026-12-12 用户直令）**：用户原话——「**我是用 dsh desktop 的，你的实验和验证都应该启动单独的 dsh 实例做**」。今后一切实验与视觉/宿主验证必须使用**独立 DSH Desktop Electron 原生实例＋自有独立 test profile**（绝不触碰正式 desktop profile，**不用 Safari 或 Web host 替代**）；独立实例启动隔离契约以 Luna-desktop 核对定稿为准。若验收时尚未具备符合该契约的独立 DSH Desktop 实例，实机视觉格**明确标记 `SKIP` 并注因**，不以设计草图或假 DOM 冒报通过。

---

## 6. 选型决定记录（`O-CLI-002` / `O-CLI-003`）

1. 用户选择：**方案 B（左条＋类型标签＋筛选）**；All/Search/Fetch 筛选条保留，不采用 B-lite。
2. 用户确认交互：筛选只影响显示；切换筛选重置页码，成功 refresh/load 与 clear 后回 All；Fetch 筛选隐藏 search 聚合；当前池空时显示池专属空态；Clear 仍清两池并明示不受筛选限制。
3. 类型字面：中文「**搜索 / 网页获取**」，英文 **`Search / Fetch`**；清空按钮冻结「**清空记录 / Clear Log**」。清空范围可见披露与确认文案为「同时清空搜索与网页获取，不受筛选限制」/ `Clears Search and Fetch, regardless of filter`。
