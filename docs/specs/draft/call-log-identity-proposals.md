# 调用记录（Call Log）fetch 行辨识度增强 · 形态选型草案（Issue #286）

> **状态：选型草图阶段（未实施生产 UI）**。本草案仅提供 3 套有明确差异的候选形态、取舍披露与推荐结论，供用户在审阅后选型；**未修改**任何生产 `src/` 代码、现行规格正文、数据层（`searchLog` / `fetchLog` 分池与 `searchLogEnabled`）或正式用户 profile。
>
> **独立验收 Oracle 对齐**：本分支已 cherry-pick Luna 定稿并经 lead 审阅通过的 [call-log-identity-oracle.md](call-log-identity-oracle.md)（`a1c2698` → 本分支 `b3b59b3`）。本草案仅作为选型门（`O-CLI-001`–`O-CLI-003`）输入，**不把任一候选写成已定规格**；选定后的全部实施验收以该 Oracle 的 `O-CLI-010`–`O-CLI-016` 为准，源码复用细节与最终文案待用户选型后落定。
>
> **设计草图身份声明（`dsh-doc verification.md`）**：`artifacts/286/*.svg` 为直接绘制的**纯矢量 SVG 设计草图（零浏览器、零 DOM、零转换器、零截图脚本）**，每图均显著标注「设计草图 · 非运行验证 / DESIGN SKETCH · NOT RUNTIME VERIFICATION」，**不声称宿主运行时几何已验证，也不替代真实宿主目检**。

---

## 1. 需求来源与现状诊断

### 1.1 需求来源

- **GitHub Issue [#286](https://github.com/AMindFlow/dsh-fleetseek/issues/286)**：`ui(call-log): fetch 行辨识度增强——「看不出哪些是 fetch」（0.4.2 候选）`（Refs #270 / #273 / #283）。
- **用户实机目检原话**（[v0.4.1 发版备料记录 §8](../../project/releases/v0.4.1.md)）：
  - 用户 2026-12-11 目检 0.4.1 正式树时指出：「**没看出哪些是 fetch**」。
  - 同次实测记录显示正式环境已有百级 `searchLog` 记录与少量 `fetchLog` 记录并存（原文：`searchLog 池并存 ts 行 137（百级）`）；两池按时间倒序合并展示时，少量 fetch 行既缺乏显式种类标识，也易在混合列表中被大量搜索记录淹没。

### 1.2 源码现状与核心建模问题（`src/client-entry.js` 基线 `a8293ff`）

只读核对 `src/client-entry.js`（L1507–1514、L4147–4229、L4262–4435）：

1. **「调用种类」与「服务腿」是两个正交维度**：
   - `fetch` 行（L4147ff）在 URL 下方已有**服务腿**徽标（`tavily-extract · Tavily 主`、`官方兜底`、`官方直通·零提取商出网`、`未启动腿`），但全行缺少统一的**调用种类**标识。
   - `search` 行（L4199ff）为单行五列（`时刻 132px` / `查询标题` / `最终供应商 110px` / `终态 78px` / `详情`），同样无调用种类文字；`data-log-kind="fetch"` 仅为机器可读 DOM 属性，并非用户可见文案。
   - 绝不能把 `supplierType` / `provider` 当作 fetch 种类标识；尤其**「官方直通」（`official-direct`）无论成功或失败，仍必须显式认作 fetch**。
2. **可观察目标**：
   - **不看 URL 形态、不点进详情**即可直接区分每条记录是 `search` 还是 `fetch`；
   - **不以颜色作为唯一类型信号**（必须提供显式文字与可访问名称）；
   - **所有服务腿徽标保持中性**（复用 `.sc-type-badge` 中性描边与次级色），**成功绿与失败红仅用于终态列（及详情结果码）**，严禁把成功绿赋给「官方直通」或 fetch 种类强调色（避免在 `official-direct × FAIL` 格出现绿框配红错的语义误导）。

---

## 2. 约束边界与文案/复用基线

| 约束维度 | 规则来源 | 本提案口径 |
| --- | --- | --- |
| **数据层与脱敏闸零改动** | #286 / [O-CLI-015](call-log-identity-oracle.md) / [SRH-008](search-history.md#srh-008-fetchlog-独立调用留底)–[SRH-009](search-history.md#srh-009-searchlogenabled-共用开关与-url-专用脱敏闸) | `searchLog`、`fetchLog`、`searchLogEnabled` 的键、结构、容量（各自 200）、不加 `type`、零迁移与单次双池清空语义均不动。UI 只消费已通过 SRH-009 脱敏闸的 URL，不增加第二道渲染侧脱敏闸。 |
| **既有三定宽列边界** | [O-CLI-016](call-log-identity-oracle.md) / [SRH-005](search-history.md#srh-005-设置页搜索记录区呈现与刷新语义) | 仅**搜索行**保持其既有三定宽列（时刻 `132px` / 最终供应商 `110px` / 终态 `78px`）；**fetch 行原本无 `110px` 最终供应商列，无需新增虚构列**，仅保持其适用的时刻/终态列几何。 |
| **复用优先（#161）** | AGENTS「复用优先 #161」 / [settings-panel-style-lock.md](settings-panel-style-lock.md) | 候选均从现行 `.sc-searchlog-row`、`.sc-type-badge`、`.sc-button-secondary`、`.sc-dialog` / `.sc-confirm-backdrop` 起步（方案 C 对照风格锁定表已实证的官方 `SPC-028` 分段控件）；颜色仅计划使用宿主 `--dsw-alias-*` 语义 token（fetch 种类强调色取 `--dsw-alias-state-business-primary` 蓝，成功绿/失败红只归终态）。具体源码复用与 CSS 落点待用户选型后实施确定。 |
| **双语与 NAM-003 口径** | [O-CLI-003](call-log-identity-oracle.md) / [NAM-003](naming-copy.md#nam-003-替换矩阵与新闻案口径) / [SRH-010](search-history.md#srh-010-调用记录双语面板名称) | 面板标题冻结「调用记录 / Call Log」，详情标题冻结「调用记录详情 / Call Log Details」；**调用种类中文推荐「搜索 / 网页获取」（短标签「获取」列为可选备选），英文推荐 `Search / Fetch`**；新增可见文案零「链 / Chain」。最终冻结字串以用户选择为准。 |
| **默认合并时间序与分页** | [O-CLI-013](call-log-identity-oracle.md) | 默认基线为两池合并时间倒序 + 同 `ts` 稳定顺序（`searchLog` 原序先于 `fetchLog` 原序）+ 每页 10 条。凡可能隐藏另一池或改变合并顺序的方案均在 §3 显式披露取舍，未经用户明确选中并同步修订规格，不得改变默认合并顺序。 |

---

## 3. 候选三形态方案与取舍披露（`O-CLI-001`）

### 3.1 方案对比总表

| 维度 | 基线（v0.4.1 现状） | 方案 A：固定行首类型标签 | **方案 B：合并时间序 + 整行轻量区分与可选筛选（★ 推荐）** | 方案 C：分池分段视图（官方 SPC-028） |
| --- | --- | --- | --- | --- |
| **默认合并时间序 & 同 `ts` 稳定性** | 保持 | **完全保持**（零筛选、零隐藏） | **默认「全部」态完全保持**；若保留顶部可选筛选条（`全部 / 搜索 / 网页获取`），切到单一类型会隐藏另一池（纯局部视图态，不改存储）；若用户不希望出现任何隐藏机制，可直接选 **B-lite（去掉筛选条）** | **不保持（改变默认呈现）**：拆为 `搜索` / `网页获取` 双池页签，隐藏非当前池并失去跨池时间交错序；**仅用户明确选中并同步修订 SRH-005 后才允许** |
| **调用种类 vs 服务腿分离** | 缺失种类标识 | 种类=行首定宽 `搜索 / 网页获取`（`Search / Fetch`）徽标；服务腿=次行中性 `.sc-type-badge` | 种类=蓝色 3px 左色条 + 微底色 + 标题前内联 `搜索 / 网页获取`（`Search / Fetch`）徽标；服务腿=次行中性 `.sc-type-badge` | 种类=顶部分段页签（`搜索` / `网页获取`）；服务腿=行内中性 `.sc-type-badge` |
| **非颜色冗余识别通道** | 无 | 显式文字 + 固定行首列位 | 显式文字 + 3px 左缘结构条 + 微底色（不依赖单一颜色） | 显式页签标题 + `aria-selected` 选中态 + 独立池提示 |
| **大量搜索中定位少量 fetch** | 低（需翻页寻找） | 低（仍需逐页翻找） | **高**（带筛选条时一键切「网页获取」直达；B-lite 则与 A 同属翻页查找） | **高**（直接切「网页获取」页签并清晰呈现各自 `N / 200` 配额） |
| **空间占用与窄屏风险分析（理论设计评估，未作宿主实测）** | 基线 | 行首新增定宽种类列会压缩窄列标题与 fetch 次行横向余量，且行首子节点变更需同步关注既有列表对齐逻辑 | 不新增行首独立定宽列（左色条与内联前缀归入行壳/内容列），对既有时刻/终态列占位影响较小；若带筛选条会增加顶部一行高度 | 页签内每行无需重复类型前缀，且 fetch 页无供应商列，行内横向空间最宽裕；顶部增加分段控件一行高度 |
| **详情展开态与焦点回链** | 标题无种类标 | 详情标题旁增 `搜索 / 网页获取`（`Search / Fetch`）种类徽标；底层列表、三关闭路与焦点回链维持 SRH-005 | 同左；底层列表保留左色条辨识 | 同左；关闭详情焦点回原行「详情」，返回焦点回「调用记录」入口 |

### 3.2 各方案简要说明

- **方案 A（固定行首类型标签）**：变动最收敛、完全不引入新交互态，在每行最左提供固定宽度 `搜索 / 网页获取`（或短标 `获取`，EN：`Search / Fetch`）徽标；fetch 徽标用宿主业务蓝强调，服务腿全中性。适合偏好「零新增顶部控件、绝对最小改动」的用户。
- **方案 B（合并时间序 + 整行轻量区分与可选筛选 · ★ 推荐）**：
  - 兼顾「一眼认出 fetch」与「默认保留搜索→获取时间因果」两项目标：fetch 行用 3px 蓝色左缘强调条 + 极淡同色系底色 + 标题前内联 `网页获取 / Fetch` 徽标，与搜索行拉开清晰层次；次行服务腿（`extractor` / `official-direct` / `official-fallback`）全部保持中性描边，成功绿/失败红只出现在终态列。
  - 顶部附**可选**快捷筛选条（`全部 / 搜索 / 网页获取`），在存量搜索远多于 fetch 时可一键直达 fetch；若用户偏好极简头部或不想引入过滤隐藏，可直接选 **B-lite**（仅保留行级区分，不加筛选条）。
- **方案 C（官方 SPC-028 分池分段视图）**：与底层 `searchLog` / `fetchLog` 各自 200 条独立池的模型最一致，fetch 行横向空间最宽裕；代价是默认拆分合并时间序并隐藏另一池，必须由用户明确拍板接受此取舍并同步修订 SRH-005 后才能实施。

---

## 4. 纯矢量 SVG 设计草图清单（对齐 Oracle §2 14 条 `.invalid` 夹具）

全部设计草图直接以纯 XML/SVG 交付（零浏览器、零 DOM、零转换器），**每张图顶部均显著标注「设计草图 · 非运行验证 / DESIGN SKETCH · NOT RUNTIME VERIFICATION」**，并统一使用 Oracle §2 的 **14 条 `.invalid` 合成夹具**：
- **第 1 页（10 条）**：覆盖搜索（成功 / 空结果 / 全源失败）与 **fetch 3 服务腿 × 成败全 6 格**（`extractor × OK`、`extractor × FAIL`、`official-fallback × OK`、`official-fallback × FAIL`、`official-direct × OK`、`official-direct × FAIL`），并在 `2026-12-11 09:16:50Z` 处含相邻同 `ts` 对（`search-2` 先于 `fetch-3`）。
- **第 2 页（4 条）**：在翻页栏（`第 1 / 2 页` / `Page 1 / 2`）下方以续页摘要列出剩余 4 条 `.invalid` 记录（搜索×2 + 网页获取×2）。

### 4.1 现行候选 SVG 绝对路径（`artifacts/286/`，gitignored）

- **列表对比图（基线 vs 方案 A vs 方案 B★ vs 方案 C · 明/暗 × 中/英）**：
  - 浅色 / 中文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/compare-zh-light.svg`
  - 暗色 / 中文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/compare-zh-dark.svg`
  - 浅色 / 英文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/compare-en-light.svg`
  - 暗色 / 英文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/compare-en-dark.svg`
- **详情展开态示意（`fetch-2` 官方兜底接力浮层 · 方案 A / B★ / C · 明/暗 × 中/英）**：
  - 浅色 / 中文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/detail-compare-zh-light.svg`
  - 暗色 / 中文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/detail-compare-zh-dark.svg`
  - 浅色 / 英文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/detail-compare-en-light.svg`
  - 暗色 / 英文：`/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-286/artifacts/286/detail-compare-en-dark.svg`

### 4.2 早期产物废弃披露

- 早期曾由未提交脚本 `scripts/visual-calllog-286-proposals.mjs` 经本地 `chrome-headless-shell` 生成的 27 张初版 8 条夹具 PNG 及 `manifest.json`，**已删除该脚本**并将旧产物归档至 `artifacts/286/obsolete/`（附 `DEPRECATED.md` 明确废弃），不再作为候选或任何验证材料。

---

## 5. 选定后的验收对齐与验证路径（不作超纲承诺）

待用户选定形态并进入实施后，严格按 [call-log-identity-oracle.md](call-log-identity-oracle.md) 执行：
- **A 档自动测试**：`npm run test:glob` 覆盖 `O-CLI-010`–`O-CLI-016` 可自动化断言及 `#176` 先红后绿钉固测试（全矩阵 6 格可达格、双语/ARIA、14 条跨页与同 `ts` 稳定序、焦点回链、写隔离与零迁移；不可达格按 Oracle §2 显式标 `SKIP` 与原因）。
- **H 档宿主实机目检**：遵循 `dsh-doc verification.md`，优先使用已连接的独立测试 profile GUI 实机验收（不从 shell 另起独立浏览器、不新起 GUI 服务器、不碰正式 desktop profile）；若验收时无可用实机 GUI 工具，对应人工视觉格**明确标记 `SKIP` 并注因**，不以设计草图或假 DOM 冒充通过。

---

## 6. 待用户拍板项（`O-CLI-002` / `O-CLI-003`）

1. **选择形态**：**方案 A** / **方案 B（★ 推荐，请确认保留筛选条或采用 B-lite 去筛选条）** / **方案 C（分池页签，需同步确认接受拆分默认混合时间序并修订 SRH-005）**。
2. **确认类型标签文案**：中文默认推荐「**搜索 / 网页获取**」（备选短标签「**搜索 / 获取**」），英文推荐 **`Search / Fetch`**。
