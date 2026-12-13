# 中文显示名与文案翻新（品牌落地）

本规格定义 FleetSeek 中文显示名「千帆」的落地口径，以及用户可见文案中 `chain` / 「链」措辞的替换要求、不变量红线与历史归档例外。编号前缀 `NAM-`，不与现有 `DSH-`、`SET-`、`CFG-`、`CFG-W-`、`FB-`、`CAT-`、`GMI-`、`PAC-`、`POOL-`、`FT-`、`PX-` 冲突。来源 Issue：[#102](https://github.com/AMindFlow/dsh-fleetseek/issues/102)。

## NAM-001 用户可见文案的定义

- **要求** 本规格所称「用户可见文案」，指终端用户随安装产物或对外渠道能读到、看到的文本，具体限于：`README.md`、`INSTALL.md`、`docs/user/`（`evidence/` 复测材料除外，见 NAM-004）、设置面板与注册 displayName 文案（`src/client.js`、`src/settings/`、`src/index.js` 中的字符串字面量，含 `src/settings/catalog.js` 的 `SECTION_TITLE` 与官方搜索开关说明、`src/cordis.patch.yml` 的配置行 `name` 字段）、`package.json` 的 `description` 字段、市场索引 headline 与标题/描述文案（`scripts/make-market-index.mjs` 的 `meta.title` / `meta.description`，即 Discover 卡片与详情页展示的文本）。凡不在上述清单内的文本（代码注释、内部日志、测试断言表、`test/`、`docs/specs/official|draft` 本体、`docs/project`、`releases/`）不属于本规格的强制改写对象。
- **来源** [#102 正文「范围（文案层）」](https://github.com/AMindFlow/dsh-fleetseek/issues/102)（README、INSTALL、docs/user/、设置面板与注册 displayName、市场索引 headline、Discover 口径）。
- **验收** 给定 `git grep -l` 按上表清单列文件，与 `git show --stat` 实施 PR 的改动文件清单对照：PR 不得改动清单外文件的用户可见文案；清单内每个文件的改写处均能在 NAM-003 矩阵中找到对应行。

## NAM-002 标识符与配置不变量

- **要求** 本规格的任何改写不得改动以下标识符：provider id、配置命名空间、行 id 一律保持 `search-chain`；npm 包名与仓库名一律保持 `dsh-fleetseek`；错误码族（`CHAIN_*`、`ENTRY_*`、`CONFIG_*`、`PAC_*`、`SKIPPED_NO_KEY`、`TRANSPORT_RELEASED`）、环境变量名、`SEARCH_CHAIN_CREDENTIAL_*` 引用前缀、`web.searchProvider` 取值、代码内导出符号与文件路径一律原样。改写后的文案不得以措辞误导用户去把配置里的 `search-chain` 改成中文或其它值；涉及「把 `web.searchProvider` 设为 `search-chain`」这类指令句时，标识符必须以原样反引号形态出现，且邻近措辞明确指出这是配置取值而非插件显示名。代码注释与内部命名中的 chain/「链」不强制改写。
- **来源** [#102 正文红线](https://github.com/AMindFlow/dsh-fleetseek/issues/102)；[HANDOFF-20261128 · 设计不变量红线](../project/HANDOFF-20261128.md)（行 id / 配置命名空间 / provider id 永久 = `search-chain`）。
- **验收** 实施 PR 合入前跑 `git diff origin/main…HEAD -U0 -- src package.json | grep -E '^[+-]' | grep -v '^[+-]{3}'`，人工核对：`search-chain`、`dsh-fleetseek`、全部错误码与引用前缀在 `-` 行与 `+` 行中逐字节一致（只允许出现在未被改写的行或改写句中原样引用）；`node -e` 读取改后 `package.json` 的 `name` 仍为 `dsh-fleetseek`；`grep -rn 'id: search-chain' src/cordis.patch.yml` 仍然命中。
- 修订注（草案，裁决日期 2026-12-02，Refs #194）：#194 评估过的「工具条目 ID 与配置行 ID 统一」方案经裁决**不可行**，依据即本条红线——配置行 id＝设置命名空间＝Provider id 唯一且永久 `search-chain`，而工具条目 ID 是行内 `config.entries[]` 数组元素的 `id`（条目不是独立配置行），两级身份不可合并为一个字段；强行统一要么改行 id（违反本条红线、破坏既有配置兼容），要么把条目发布成独立行（破坏宿主契约与写闸语义）。#194 采用的方案＝呈现层把两级层级显性区分（设置页面板父级提示行＋条目 ID 徽标，见 settings-ui.md SET-002 同日期修订注）＋用户文档写清映射（docs/user/entry-identity.md），本条红线一字不动，零新增持久化键、零迁移。文档侧呈现纪律与本条一致：标识符（`search-chain`、条目 id 值）英文原样，解释用中文。

## NAM-003 替换矩阵与新闻案口径

- **要求** 实施前必须实跑枚举命令得到完整矩阵，矩阵逐行登记：文件、行号、现文案片段、新措辞。基线枚举命令（在仓库根执行）：

  ```bash
  grep -rn "链\|[Cc]hain" README.md INSTALL.md docs/user/ package.json \
    src/client.js src/settings/ src/index.js scripts/make-market-index.mjs src/cordis.patch.yml \
    | grep -v docs/user/evidence
  ```

  对命中行逐条判定：纯标识符引用（如 `search-chain`、`CHAIN_*`、`createSearchChain`）判「不动」；产品名义 / 编排概念义的 chain/「链」措辞判「改写」，新措辞必须通顺、不含 chain/「链」（引用 `search-chain` 等标识符处除外——标识符原样），且护城河三声称不得降级：**出网边界最严格（配了代理绝不静默换路径）、保存即校验明文清零、凭据 write-only**。术语统一：中文显示名「千帆」，组合展示「千帆 FleetSeek」；「网页搜索链」（产品名义与设置分区显示名）→「千帆 FleetSeek」（O-7 裁决：`SECTION_TITLE` 以组合展示「千帆 FleetSeek」落地，分区显示名以通顺取舍并留痕，草案首版「千帆网页搜索」方案由该裁决取代）；「多源搜索链」→「多源搜索」；「回退链 / 有序链 / 降级链」→「有序回退 / 顺序尝试 / 降级序列」；「条目链 / 工具链」→「条目序列 / 搜索工具」；「链级」→「整次搜索」；「链侧」→「插件侧」；「链路」→「路径」；「走了本链」→「走了千帆」。运行时用户可见 reason 文案（`src/search.js` 终态与降级 reason、`src/official.js` 官方分支 reason）经 O-4 裁决收录进 NAM-001 清单，其「链」措辞按本表在 #86/#88/#87 合入后的最终态上翻新，`troubleshooting.md` 引用行与受影响测试断言同 PR 自洽。市场 headline 采用「出网边界最严格的多源搜索·千帆」型句式（以通顺为准）；英文面一律 `FleetSeek` 并去除 Chain 字样，不采 Qianfan 罗马化（O-2 裁决）。矩阵由本草案首版按基线 `2ad3cb7` 实跑预填（见 NAM-007 附表）；实施 PR 必须以实施当日实跑结果重新对表，行号漂移以内容匹配为准。
- **来源** [#102 语义](https://github.com/AMindFlow/dsh-fleetseek/issues/102)；[裁决评论 issuecomment-7239969703](https://github.com/AMindFlow/dsh-fleetseek/issues/102#issuecomment-7239969703)（定名「千帆」，组合展示「千帆 FleetSeek」，内部标识与包名不动）；护城河三声称出处 [HANDOFF-20261128 · 竞品与渠道巡查](../project/HANDOFF-20261128.md)。
- **验收** 实施后对 NAM-001 清单文件重跑 NAM-003 枚举命令：除标识符原样引用（`search-chain`、`dsh-fleetseek`、错误码族、`createSearchChain` 等代码符号所在行）外，用户可见文案零「链 / chain」残留；逐行对照矩阵，新措辞与矩阵一致或更优且三声称语义不降级；README 首段与市场 headline 中出现「千帆 FleetSeek」组合展示。

## NAM-004 历史归档例外

- **要求** 不可动文件——`scripts/oracle-style-50.mjs` 及其内 `CATALOG_TEXT`、`docs/project/` 历史文件（含 [HANDOFF-20261128.md](../project/HANDOFF-20261128.md)）、`docs/project/releases/*`——中的旧文案一律保留原样，实施 PR 不得顺手改写其中任何 chain/「链」措辞；这些文件是历史事实归档，其旧品牌口径不构成对新文案的约束。`docs/user/evidence/` 复测 fixture 与复测日志同理：日志是历史观测记录，禁止追改；若运行时文案日后翻新，只允许重跑生成新日志，不覆写旧文件。`docs/user/upgrade.md` 迁移小节中引用**当时界面实际显示名**的引号文本（如卸载「网页搜索链 (dsh-search-chain)」卡片名）属操作指认，保留原名并加「（旧版当时显示名）」注，避免升级用户按新名找不到旧卡片。
- **来源** [#102 正文红线「不可动文件」](https://github.com/AMindFlow/dsh-fleetseek/issues/102)；[HANDOFF-20261128 · 不可动文件](../project/HANDOFF-20261128.md)。
- **验收** 实施 PR 的 `git diff origin/main…HEAD --name-only` 不含上述任何文件；`git diff origin/main…HEAD -- docs/user/upgrade.md` 中旧卡片名引号文本仍存在。
- 修订注（草案，裁决日期 2026-12-08，用户直令 Refs [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)）：**用户裁决豁免登记——Firecrawl 进搜索目录的 oracle 解钉**。用户裁决原话大意照录：**2026-12-08 用户直令批准 Firecrawl 进搜索目录，并解钉 `scripts/oracle-style-50.mjs`、重算 oracle-style-50 哈希**（决策链 #221 DR-4；落地规格面＝[providers.md](providers.md) CAT-001 修订注与 [fetch-takeover.md](fetch-takeover.md) FT-007/FT-009 修订注）。执行口径按 **O-7 先例**（NAM-005 验收所载 PR #106 gate-1 导航匹配串豁免同形）：解钉范围＝目录扩容所需最小面（`CATALOG_TEXT` 增 Firecrawl 行、A-044 等目录形状格重算），断言逻辑与判定语义一字不动；**逐处 diff 留痕**由实施 PR 列出并引用该直令；**解钉实施与哈希重钉由 #247 执行**——本轮（#244 规格包）不动任何哈希值，[fetch-takeover-oracle.md](fetch-takeover-oracle.md) FT-009#6 行基线哈希 `7f347309…b0d80` 原样保留、仅加「哈希值待 #247 重钉」括注，[fetch-takeover.md](fetch-takeover.md) FT-009 修订注仅登记裁决不引新哈希。本注是本条「不可动文件」清单中该脚本的**第二个**用户裁决例外（第一个＝O-7 导航匹配串最小同步，已落地 `0e1b588`）；除此之外一律不得顺手改写的红线不变，`docs/project/`、`docs/project/releases/*`、`docs/user/evidence/` 各面的不可动性零变化。

## NAM-005 oracle 一致性

- **要求** 文案改写合入前必须实跑 `node scripts/oracle-style-50.mjs`，输出仍与 `src/` 注册目录一致（oracle 校验的对象是目录/形状，oracle 文件本身不可动，见 NAM-004）。若改写与 oracle 冲突，本条为阻塞项：不得改 oracle 迁就文案，必须停下上报 lead 裁决。唯一豁免 = 下述 O-7 用户裁决批准的导航匹配串最小同步；除此之外，断言逻辑、`CATALOG_TEXT` 与判定语义一字不动。
- **来源** [#102 正文红线](https://github.com/AMindFlow/dsh-fleetseek/issues/102)；`scripts/oracle-style-50.mjs` 头注与 `src/client.js` 头注（改名须同 PR 同步 oracle 并给理由——本工作包不改导出面，不适用该豁免）。
- **验收** PR 描述附实施当日 `node scripts/oracle-style-50.mjs` 的完整结尾输出（PASS 行与退出码 0）。基线 `2ad3cb7` 实跑（草案阶段）：脚本本身 PASS（零 FAIL、14 条 SKIP 如实登记、退出码 0）。**冲突裁决记录（O-7，用户明示批准，PR #106 gate-1 审阅评论）**：`CATALOG_TEXT` 确不含「链」（预判成立）；oracle 脚本按可见文本「网页搜索链」定位设置抽屉分区（`navClick("网页搜索链")` 五处调用与 `sectionSwitchProbe` 的锚定正则分支 `/^(网页搜索链|Web\s*Search\s*Chain)$/i`）。用户裁决＝改名 + oracle 导航匹配串最小同步豁免：`SECTION_TITLE`→「千帆 FleetSeek」；oracle 仅导航匹配串（navClick 文本与锚定正则中的「网页搜索链」分支）允许同步，断言逻辑、`CATALOG_TEXT`、判定语义与其余文本（含注释与 skipAll 消息）一字不动；实施 PR 逐处列 oracle diff 并引用该评论；SET-001 修订注并入 settings-ui.md（CFG-002 先例格式，Refs #102）。NAM-005 对 catalog.js:23 的冻结随之解除。
- 修订注（草案，裁决日期 2026-12-08，用户直令 Refs [#221](https://github.com/AMindFlow/dsh-fleetseek/issues/221)/[#244](https://github.com/AMindFlow/dsh-fleetseek/issues/244)）：本条「唯一豁免＝O-7」自本注起增列为**两例**——第二例＝Firecrawl 进目录（CAT-001 九类型）所需的 oracle 解钉与哈希重算，用户 2026-12-08 直令批准，裁决登记、最小面口径与「实施与哈希重钉归 #247、本轮不动哈希」的边界见 [NAM-004](#nam-004-历史归档例外) 同日期修订注；除此之外「停下上报 lead 裁决」的阻塞纪律不变。

## NAM-006 渠道同步后置

- **要求** 对外渠道同步不属于本规格的验收范围，按 [HANDOFF-20261128 · 发布配方第 4 步](../project/HANDOFF-20261128.md)在发布阶段执行：自建 market-index 替换（NAM-003 的新闻案经 `make-market-index.mjs` 生成后 PUT）、官方 Discussion deepseek-ai/deepseek-harness#14418 正文、dshopen polang233/dsh-plugin-index#830 追评、awesome#19545 落地后按需追。本规格合入仅要求仓库内文案与生成脚本口径一致；线上渠道与新文案的短暂不一致不判违约。
- **来源** [#102 正文「渠道同步在发布阶段执行」](https://github.com/AMindFlow/dsh-fleetseek/issues/102)。
- **验收** 发布阶段验收项（不阻塞本规格 PR）：market-index.json 线上 `title.zh` / `description.zh` 与仓库 `make-market-index.mjs` 一致；Discussion 与 #830 追评含「千帆 FleetSeek」组合展示。

## 设计决定

- 关联 NAM-003：#88 已先行给出对外承诺句「每一次出网路径的改变都可见、可钉死」（[HANDOFF-20261128 · 红线](../project/HANDOFF-20261128.md)），本次新闻案沿用该句不重造；#102 文案翻新在 #88 规格合入后 rebase，rebase 后对全部清单文件做全文翻新（矩阵按 rebase 当日重跑，见 NAM-003），依赖方向取 PR #103 的 PX-010：#102 依赖 #88 的出网承诺措辞定型，反向不依赖。
- 关联 NAM-001：`src/client-entry.js` 为入库的 client 产物镜像（含 `SECTION_TITLE` 与面板文案副本）；实施 PR 需同步该产物的文案镜像，同步方式为重新构建或等量替换，不引入新构建系统。
- 关联 NAM-003：`src/cordis.patch.yml` 配置行 `name: 'dsh-fleetseek'` 属宿主配置行显示名，是否改为「千帆 FleetSeek」以宿主语义核实为前提（行以 `id` 为主键、`name` 仅展示时才可改），核实前保持原样——开放问题 O-3。

## NAM-007 基线矩阵预填（实跑于基线 2ad3cb7）

枚举命令见 NAM-003。判定分三类：**改**（产品名义/概念义措辞）、「例外保留」（历史/操作指认，依 NAM-004）、「不动（纯标识符）」（不计入下表「改」数）。下表「现文案」为片段。

### 按文件处数（判定为「改」的行）

| 文件 | 处数 | 行号 |
| --- | --- | --- |
| README.md | 6 | 1, 3, 4, 6, 19, 26 |
| INSTALL.md | 3 | 37, 51, 52 |
| docs/user/README.md | 1 | 5 |
| docs/user/getting-started.md | 7 | 16, 55, 69, 74, 76, 96, 102 |
| docs/user/troubleshooting.md | 14 | 19, 26, 30, 32, 49, 55, 57, 63, 71, 73, 75, 85, 91, 93 |
| docs/user/upgrade.md | 4（另有 1 处例外保留：7） | 32, 36, 46, 63 |
| package.json | 1 | 6 |
| src/settings/catalog.js | 2 | 23, 150 |
| scripts/make-market-index.mjs | 4 | 18, 19, 22, 23 |
| src/cordis.patch.yml | 0（候选 1 处，开放问题 O-3） | — |
| src/client.js / src/index.js | 0（命中均为注释，依 NAM-002 不强制） | — |
| **合计（改）** | **42** | |

例外保留 2 处：docs/user/upgrade.md:7（旧卡片名操作指认）、docs/user/evidence/*（NAM-004）。纯标识符命中（`search-chain`、`CHAIN_*`、`createSearchChain`、`dsh-search-chain` 等）一律不动，不逐行列举。

### 代表性改写行（完整矩阵实施时补全）

| 文件:行 | 现文案（片段） | 新措辞 |
| --- | --- | --- |
| README.md:1 | `# FleetSeek · 网页搜索链` | `# 千帆 FleetSeek · 多源网页搜索` |
| README.md:3 | `**出网边界最严格的多源搜索链**…组成一条有序回退链` | `**出网边界最严格的多源搜索**…组成一条有序回退序列`（headline 口径：出网边界最严格的多源搜索·千帆） |
| README.md:6 | `搜索 provider 插件「网页搜索链」…宿主官方搜索和自定义链之间切换` | `搜索 provider 插件「千帆 FleetSeek」…宿主官方搜索和千帆自定义搜索之间切换` |
| README.md:19 | `「设置 → 网页搜索链」` | `「设置 → 千帆 FleetSeek」`（与新 `SECTION_TITLE` 一致——O-7 裁决取代首版「千帆网页搜索」；`search-chain` 取值原样） |
| README.md:26 | `原型链与外部内存对象封固` | `原型访问与外部内存对象封固`（技术名词从严规避「链」字，开放问题 O-1） |
| INSTALL.md:37/51 | `「设置 → 网页搜索链」` | `「设置 → 千帆网页搜索」` |
| INSTALL.md:52 | `若走了本链` | `若走了千帆` |
| docs/user/README.md:5 | `代理/PAC 实际链路` | `代理/PAC 实际路径` |
| getting-started.md:16 | 选择「FleetSeek 网页搜索链」 | 选择「千帆 FleetSeek · 网页搜索」（与新闻案 `title.zh` 一致） |
| getting-started.md:55 / upgrade.md:32 | `链侧保留了这一层的代码` | `插件侧保留了这一层的代码` |
| getting-started.md:69/74、troubleshooting.md:71、upgrade.md:63 | `条目链` | `条目序列` |
| getting-started.md:76、catalog.js:150 | `关闭后相关会话改用下方工具链` | `关闭后相关会话改用下方搜索工具` |
| getting-started.md:96 | `PAC 链路真实执行` | `PAC 路径真实执行` |
| getting-started.md:102、upgrade.md:36/46 | `「网页搜索链」区域/面板` | `「千帆网页搜索」区域/面板` |
| troubleshooting.md:19/26/32/49/55/57/63/85 | `链会继续 / 链在它之前已经成功返回 / 链已终止` 等 | `千帆会继续 / 在它之前已经成功返回 / 整次搜索已终止`（逐行以通顺为准） |
| troubleshooting.md:30/91/93 | `链侧证据码 / 链级` | `插件侧证据码 / 整次搜索层面` |
| troubleshooting.md:49/85 | `链不会继续尝试后面的条目 / 链已终止` | `千帆不会继续尝试后面的条目 / 整次搜索已终止`（同行错误码 `CHAIN_CONTENT_POLICY` 原样） |
| troubleshooting.md:73 | `搜索链没有 release 接口` | `搜索编排（`createSearchChain` 返回值）没有 release 接口`（符号原样） |
| troubleshooting.md:75 | 小节标题 `链级终态（CHAIN_*）` | `整次搜索终态（\`CHAIN_*\`）`（码名原样） |
| package.json:6 | `DSH 网页搜索链插件（自定义多供应商回退链）` | `千帆 FleetSeek · DSH 多供应商网页搜索插件（按保存顺序逐个尝试，失败自动降级）` |
| catalog.js:23 | `SECTION_TITLE = "网页搜索链"` | `SECTION_TITLE = "千帆 FleetSeek"`（O-7 裁决：组合展示落地） |
| make-market-index.mjs:18/19 | title `FleetSeek 网页搜索链` / `FleetSeek Web Search Chain` | `千帆 FleetSeek · 网页搜索` / `FleetSeek · Web Search`（O-2 裁决：英文面纯 FleetSeek、去 Chain 字样、不用 Qianfan） |
| make-market-index.mjs:22/23 | `多厂商搜索降级链：…` / `…web_search chain: …` | `多厂商有序降级搜索：…` / `…web_search fallback: …`（三声称不降级） |

### oracle 预判与实跑

`CATALOG_TEXT` 实 grep「链」计 0 处——oracle 校验的目录文本本身无「链」措辞。基线 `2ad3cb7` 实跑 `node scripts/oracle-style-50.mjs`：**PASS，零 FAIL，14 条 SKIP（既有验证缺口如实登记），退出码 0**。但实跑附带发现：oracle 以可见文本「网页搜索链」导航进面板（`navClick("网页搜索链")`、正则含「网页搜索链」），`SECTION_TITLE` 改名会令 oracle 面板不可达整面 skip——NAM-005 冲突项 O-7。经用户裁决（PR #106 gate-1）：catalog.js:23 解冻实施为 `SECTION_TITLE = "千帆 FleetSeek"`，oracle 导航匹配串最小同步豁免（逐处 diff 见实施 PR，Refs #102）。

## 开放问题（gate-1 已裁：用户三裁 O-1/O-2/O-7 + lead 五裁 O-3~O-6，见 PR #106 审阅评论）

- **O-1（用户裁决）**：产品名义与编排概念义的 chain/「链」措辞全改；「链接」等技术通用词由改写者按通顺自然处理，不硬扫零残留；「原型链」（README.md:26）按矩阵取「原型访问」从严规避。矩阵实施日重新对表时按此口径归类。
- **O-2（用户裁决）**：英文面一律 `FleetSeek`，headline/描述去除 Chain 字样；不采 Qianfan 罗马化。
- **O-3（lead 裁）**：`src/cordis.patch.yml` 行 `name` 可改的前提＝实施者在宿主实机确认 `id` 为主键、`name` 纯展示、存量行不被迁移回写；确认不了就不动，文档口径以插件面板/README 为准。实施日结果：无可实机确认的宿主环境（需独立测试 profile 与真实宿主），依裁决保持原样并在 PR 备案。
- **O-4（lead 裁）**：运行时用户可见 reason 文案（`src/search.js` 「全链未获得有效来源」等终态/降级 reason、`src/official.js` 「未回退自定义链」）收录进 NAM-001 清单；实施排最后，在 #86/#88/#87 合入后的最终态上改，并同步 `troubleshooting.md` 引用行与受影响测试断言（同 PR 内自洽）。
- **O-5（lead 裁）**：`src/client-entry.js` 按既有产物镜像义务等量替换（不引入新构建系统：手工等量替换文案字符串镜像），其显示名相关内嵌文案随 `SECTION_TITLE` 新值同步（与 oracle 豁免串同源）。
- **O-6（lead 裁）**：对外渠道在 NAM-006 发布阶段整体切换；getting-started.md:16 等文档先行更新可接受。
- **O-7（用户裁决）**：改名 + oracle 导航匹配串最小同步豁免——`SECTION_TITLE`→「千帆 FleetSeek」（组合展示；分区显示名以「千帆 FleetSeek」落地为准、按通顺取舍并留痕）；oracle 仅导航匹配串（`navClick("网页搜索链")` 五处与锚定正则「网页搜索链」分支）允许同步，断言逻辑/`CATALOG_TEXT`/判定语义一字不动；SET-001 修订注并入 settings-ui.md（CFG-002 先例格式，Refs #102）；NAM-005 对 catalog.js:23 的冻结解除。裁决派生义务：NAM-003 术语表补「网页搜索链」分区→「千帆 FleetSeek」分区映射行（已并入 NAM-003 术语统一句）。
- **O-7 增量修订（用户反馈，2026-11-29，Refs #118）**：设置抽屉 sidebar 条目位的本插件导航品牌分语言——中文环境显示「千帆」、非中文显示「FleetSeek」（条目位窄空间容纳不下组合名；「英文面一律 FleetSeek」的 O-2 口径原样命中）。**面板内标题位的「千帆 FleetSeek」组合展示裁决不受影响**，本修订仅窄化 sidebar `settings.section` `label` 一面；区域 `id`/命名空间/槽名不动（NAM-002 红线）。oracle 导航匹配串按 O-7 同域再豁免最小同步：五处 `navClick` 串同步为三形态顺序尝试（`FleetSeek`→`千帆`→组合名兜底）＋锚定正则加「千帆|FleetSeek」两**精确字面**分支（遵 #102 sol 教训：evaluate 模板内不新增 `\s` 转义，既有 `Web\s*` 分支字节原样）；FT-009#6 哈希重钉随批。SET-001 修订注②并入 settings-ui.md；验证钉 test/settings-brand-locale-118.test.js。
- **O-8（用户裁决，2026-11-30，Refs #142）**：条目级全局代理重试开关用户可见标签字面=**「自动全局代理」**（替换「失败后经全局代理重试」对外标签；`aria-label` 全句「自动全局代理 <name>」随迁；代码标识 `proxyPin`/escalation 族与内部技术代号零动）。全局区块总闸控件退役见 proxy-escalation.md #142 修订注③。钉旧字面的测试面与 oracle 导航串按 O-7 同域最小同步豁免，逐处 diff 见实施 PR。

## NAM-008 用户可见文案黑话退役（腿族、量词与服务名）

- **要求** 「腿」族黑话及其同族量词、服务名必须从用户可见文案全量退役——用户看到这类词看不懂（用户直令 2026-12-13）。用户可见面＝NAM-001 清单（`README.md`、`INSTALL.md`、`docs/user/`（`evidence/` 除外）、设置面板与注册 displayName 文案、`package.json` `description`、市场索引文案），并按 NAM-003 O-4 裁决纳入**运行时用户可见 reason/日志/错误文案**（`src/fetch/provider.js` 等 emit 与错误消息）。改写矩阵（下表）为冻结终版：实施 PR 必须逐句按矩阵改写，行号漂移以内容匹配为准；矩阵未覆盖的同形黑话按「缓做清单」归后续票，不得顺手扩权。
- **来源** [Issue #292 正文与裁决登记评论](https://github.com/AMindFlow/dsh-fleetseek/issues/292)（用户直令 2026-12-13 四项裁决原话照录于评论区）；[NAM-001](#nam-001-用户可见文案的定义)、[NAM-002](#nam-002-标识符与配置不变量)、[NAM-003](#nam-003-替换矩阵与新闻案口径)（O-4 运行时文案收录）、[NAM-004](#nam-004-历史归档例外)、[NAM-005](#nam-005-oracle-一致性)；[#294](https://github.com/AMindFlow/dsh-fleetseek/issues/294)（「链」回潮清扫，门禁收编见本条「防回潮门禁」）。
- **改写矩阵（终版，2026-12-13 冻结）**

  | # | 现词 | 新词（zh） | en | 依据 |
  | --- | --- | --- | --- | --- |
  | 1 | Call Log 列头「服务腿」/「Service Leg」 | 「获取方式」 | Fetch mode | 裁决① |
  | 2 | 「官方兜底」（fetch 服务名徽标/日志/文档） | 「本机获取」（事实核验：宿主本机进程内 `HttpFetchProvider` 抓取） | Local fetch | 裁决②＋事实核验成立（`src/fetch/official-leg.js` 直接构造宿主公开类 `HttpFetchProvider`，`@deepseek-ai/dsh-web-fetch-http`，宿主本机进程内执行抓取） |
  | 3 | 「未启动腿」/「No leg (started)」 | 「未获取」（推荐值，附备选「获取未开始」） | Not fetched | 矩阵建议 |
  | 4 | 「未发起任何服务腿尝试」/「No service leg attempts recorded」 | 「未发起任何获取尝试」 | No fetch attempts recorded | 矩阵建议 |
  | 5 | 「半开/半开态」（用户面） | 「已选择但未接管」（首现保留「官方直通非报错」解释句） | Selected, not taken over | 裁决③（按建议） |
  | 6 | key 量词「把」（卡片徽标「N 把」、槽标签「第 N 把 key」、按钮「新增一把 key」、历史徽标/单元「第 N/M 把」等，全量枚举见 #292 D 节） | 退役：「{n} keys」/「新增 key」/「key N」/「第 N 个 key」 | 同 | 裁决④（把字句介词「把」非量词，豁免并逐处留痕） |
  | 7 | 面板帮助/升级指南「改道腿失败后池内续轮命中…」 | 「指定条目失败后，自动尝试池内下一个可用 key」类通顺句 | 同义 | 矩阵建议 |
  | 8 | 条目配置项说明「开启后 web_fetch 提取腿使用本条目…」（`src/index.js`） | 「开启后 web_fetch 使用本条目获取网页」 | 同义 | 矩阵建议 |
  | 9 | 市场索引 headline（「全腿失败」族，zh＋en） | 「指定搜索失败后，自动尝试下一个可用 key」 | 同义 | 矩阵建议 |
  | 10 | `src/fetch/provider.js` 日志/错误六句逐句 | 以 [#292「改名矩阵（裁决后终版）」第 4 行](https://github.com/AMindFlow/dsh-fleetseek/issues/292)逐句为准：「fetch 提取失败，转本机获取」「本机获取完成」「本机获取取消」「本机获取亦失败」「fetch 预算耗尽，本机获取未发起」（顺手清「含独立重闸」）；现字面六句＝「fetch 提取路径失败，走官方兜底腿（fallback）」「官方兜底腿完成（fallback）」「fetch 预算耗尽（含独立重闸），官方兜底腿未发起」「fetch 已取消（兜底腿发起前）」「…官方兜底腿取消（fallback）」「…官方兜底腿亦失败（fallback）：…」 | — | 裁决②波及面（provider.js 日志/错误字面 ×6） |

- **标识符与配置不动清单**（NAM-002 纪律，逐字节不动）：`fetchLog` 存储字段 `leg`；kind 值 `extractor` / `official-fallback` / `official-direct`（SRH-008 封闭契约）；reason 字面 `fetch-direct-pass`（宿主日志）；配置键 `fetchOfficialFallback`；`src/fetch/official-leg.js` 文件路径与全部代码标识符；「提取商」术语；文档/测试对存储字段的技术引用。代码注释与内部命名中的「腿」不强制改写。
- **保留例外**：单独「兜底」（兜底开/关、不兜底、兜底开关）保留——用户仅裁决服务名「官方兜底」，单独「兜底」为可读中文；「改道」「直通」「提取商」本身可读，保留。只清理「兜底腿」「官方兜底(腿)」这类组合与服务名字面。
- **缓做清单（P2，另立后续票，不在本条强制）**：闸族（回报闸/终闸/官方闸/预供应商闸）、三层门/三层齐、「零提取商出网」徽标、池内续轮/正交/拨号在用户文档的进一步改写。后续票文案不受本条约束，但不得回潮本条已退役字面。
- **防回潮门禁**：实施 PR 落地当日，下列枚举命令转为常设门禁（每次涉及用户可见文案的 PR 必跑，零命中方可合入）：

  ```bash
  grep -rn '腿\|服务腿\|池内续轮\|半开' README.md INSTALL.md docs/user/ package.json \
    scripts/make-market-index.mjs src/client.js src/client-entry.js src/settings/ src/index.js \
    src/fetch/provider.js src/search.js src/official.js | grep -v docs/user/evidence
  ```

  同时把 NAM-003 的「链/chain」枚举命令（见 NAM-003 基线枚举）并入同一门禁——「链」残留已被 `git log -S` 核实为 NAM-003 回潮（「链起点」c5aee19、「自定义搜索链」155f17a，均晚于 NAM-003 清理），[#294](https://github.com/AMindFlow/dsh-fleetseek/issues/294) 清扫后由本门禁防再回潮（收编 #294 建议；两族枚举可并为一条命令或保持两条，见 OQ-NAM008-4）。
  - **白名单行（指认性留痕，非回潮，Refs #292 终审 2026-12-13）**：`src/` 代码注释行（NAM-002 豁免面）；`docs/user/upgrade.md` 旧身份指认行与迁移史注（#294 在册留痕）；`docs/user/upgrade.md`「0.4.2 → 0.4.3」节旧→新对照句（发版说明映射语境，旧词引录仅供指认、不作展示用词）。白名单外出现任一退役字面即按回潮处置。
- **验收**（按 [#292 验收条件](https://github.com/AMindFlow/dsh-fleetseek/issues/292)规格化）：
  1. 实施后对 NAM-001 清单文件＋运行时文案面重跑本条门禁枚举命令：除标识符与技术引用行（不动清单所列）外零「腿/服务腿/池内续轮/半开」命中；「把」按 #292 D 节逐处对照清零（把字句介词豁免，逐处判定留痕）；en 面 `Service Leg` / `No leg` / `rerouted leg` / `Official Fallback` 在 `src/client-entry.js` 与 `scripts/make-market-index.mjs` 零残留；P2 缓做项不计入本条验收。
  2. NAM-004 归档面零改动：`git diff origin/main…HEAD --name-only` 不含归档文件； NAM-005 oracle 一致性：`node scripts/oracle-style-50.mjs` PASS，PR 附完整结尾输出，冲突时停下上报裁决、不得改 oracle 迁就文案。
  3. 引用旧字面的测试/文档同 PR 同步，测试注释标来源 issue 号（AGENTS.md 钉固测试规则）；`docs/user/troubleshooting.md` 逐字引用的日志字面与 `src/fetch/provider.js` 新字面逐字一致。
  4. 真机用户目检：Call Log 两池记录（搜索＋网页获取）、条目编辑器、一条成功 fetch 日志，三处均无黑话（「腿」「官方兜底」服务名字面、「把」量词）。
- 修订注（草案，裁决日期 2026-12-13，Refs [#292](https://github.com/AMindFlow/dsh-fleetseek/issues/292)）：本条冻结用户直令四项裁决——①列头「服务腿」→「获取方式/Fetch mode」；②「官方兜底」→「本机获取」（条件裁决的事实核验成立），单独「兜底」保留、`fetchOfficialFallback` 配置键不动；③「半开/半开态」→「已选择但未接管」，P2 三项拆后续票，「链」残留确认回潮另立 #294；④key 量词「把」全量退役。英文候选经 lead 裁口径写死为 **Local fetch**（取代 #292 正文「实施 review 定稿」的留白，见 OQ-NAM008-1）。实施边界与 [#286](https://github.com/AMindFlow/dsh-fleetseek/issues/286)（Call Log 行辨识度）相邻面（本条矩阵第 1、3、4 行徽标/列头）注意不互相踩写。本条与 NAM-001–007 同属 `naming-copy.md` 草案面，随本文件整体走草案→生效流程。

### NAM-008 开放问题（OQ）

| # | 问题 | 状态 |
| --- | --- | --- |
| OQ-NAM008-1 | 「官方兜底→本机获取」的英文候选定稿 | **已裁（lead 裁，2026-12-13）**：定稿 **Local fetch**；#292 正文「首候选 Local fetch，备选 Host fetch，实施 review 定稿」由本裁取代，Host fetch 废弃，实施 PR 不再复议。 |
| OQ-NAM008-2 | 矩阵第 7/8/9 行 en 列标「同义」的具体英文措辞 | **已裁（2026-12-13，Refs #292）**：定稿与 zh 口径一致的英文措辞——第 7 行 `if a global-proxy retry fails and the next available key in the pool succeeds`（替代 `if a rerouted leg fails but a later pooled key then succeeds`）；第 8 行 `When enabled, web_fetch uses this entry to fetch web pages (shares keys and network routing with search; billed per call)`；第 9 行 `After the designated search fails, automatically try the next available key`（市场索引正文同步第 7 行例外句英文）。 |
| OQ-NAM008-3 | 矩阵第 3 行「未获取」与备选「获取未开始」 | **已裁（2026-12-13，Refs #292）**：采推荐值「未获取」/ `Not fetched`（统一覆盖徽标、摘要与明细表三处，不采用备选「获取未开始」）。 |
| OQ-NAM008-4 | 防回潮门禁载体形态：「腿」族枚举与 NAM-003「链」枚举并为一命令还是保持两命令、并入同一 PR 检查单 | **已裁（2026-12-13，Refs #292）**：两条 grep 命令（NAM-008「腿」族枚举＋NAM-003「链」族枚举）保持分立，载体为 PR 检查单＋交付记录（不改 CI）。 |
