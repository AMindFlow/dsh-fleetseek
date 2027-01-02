# Issue #<待补，P1-4> 交付记录 — 市场索引生成脚本供应商文案漂移（Discover 卡片文案缺 Parallel）

> 反查：`test/market-index-copy-344.test.js`（头行标 `Issue: #<待补，P1-4>`、Refs #344，六格标 G1/G2/G3/G4，#176 登记格式）；先例 [REGRESSION-EVIDENCE-378.md](REGRESSION-EVIDENCE-378.md)／[REGRESSION-EVIDENCE-372.md](REGRESSION-EVIDENCE-372.md)。
> 缺陷来源：[artifacts/review-062/RELEASE-CHECK-carbon.md](../../artifacts/review-062/RELEASE-CHECK-carbon.md) **P1-4 段 L101-112**——#344（`50d9dba`）已把 `README.md:3,23` 更新为「九家供应商，十种类型。Bing RSS 和 Parallel 免 key」，但 `scripts/make-market-index.mjs:22-23` 仍硬编码旧「八类供应商（含 Firecrawl）」／`from Bing, Brave, Exa, Tavily, OpenAI, Gemini, DeepSeek and Firecrawl`。0.6.2 打 tag 后跑该脚本，DSH Discover 市场卡片会展示错误的八家供应商清单。
> 工作包：tree-6fc9dcec637b8c58 / task=market-fix（0.6.2 发布前必修 P1-4 的一半）。分支 `fix/market-index-parallel`，基线 `16ed14b`＝main。
> write scope：`scripts/make-market-index.mjs`（仅 `meta.description.zh/en` 两行＋同步义务注释）、`test/market-index-copy-344.test.js`（新增）、本记录。零触碰 `src/**`、`package.json` version、`test/windows-*`、`src/windows-sandbox.js`（与并行工作包互斥）。零网络写入、零 tag、零 Release、零 npm publish、零索引 PUT、零渠道文案、零 merge。
> **发布面影响：无。** `scripts/` 不在 `package.json` `files` 白名单内（`["README.md","docs/user/","locale/*.json","src/"]`），本改动不改变 npm tarball 内容；仅改变打 tag 后生成的 `artifacts/market-index.json` 展示元数据。
> **规格面：无规格编辑。** 不改任何对外契约／runtime 行为，只把生成脚本的展示文案拉回 README 既有口径，按 [docs/specs/AGENTS.md](../specs/AGENTS.md) 门槛无新行为需固化。

## 1. 现象与根因（一段话）

供应商名单在仓库里有三处口径：`src/constants.js`（机器真相：`TOOL_TYPES` 十类型、`supplierOfToolType` 归并出九家、`KEYLESS_TYPES = ["bing","parallel"]`）、`README.md`（用户可见口径）、`scripts/make-market-index.mjs` 的 `meta.description.zh/en`（DSH Discover 卡片文案，写进公开市场索引 JSON）。#344 追加 Parallel 时只改了前两处，第三处无单一来源、无漂移钉，遂停留在 0.4.0 的八家形态——「八类供应商（含 Firecrawl）」既漏 Parallel 又漏十类型口径，中文侧还用了与 README 不同的「类」量词。宿主侧 `parseMarketIndex` 只校验结构（见 §5 反例），文案错照样 `index OK`，故 CI 全绿也拦不住。

## 2. 变更

| 面 | 前 | 后 |
| --- | --- | --- |
| `meta.description.zh` | `…利用八类供应商（含 Firecrawl）的免费额度聚合出一个高额度、确保可用的 web_search。…` | `…九家供应商，十种类型，利用 Bing RSS、Brave、Exa、Tavily、OpenAI、Gemini、DeepSeek、Firecrawl、Parallel 的免费额度聚合出一个高额度、确保可用的 web_search（Bing RSS 和 Parallel 免 key）。…` |
| `meta.description.en` | `…aggregate free quotas from Bing, Brave, Exa, Tavily, OpenAI, Gemini, DeepSeek and Firecrawl into one high-quota, always-available search tool.` | `…nine providers and ten tool types, aggregating free quotas from Bing RSS, Brave, Exa, Tavily, OpenAI, Gemini, DeepSeek, Firecrawl and Parallel into one high-quota, always-available search tool (Bing RSS and Parallel need no API key).` |
| `meta` 上方注释 | 「正文详情以仓库 README 为准」 | 增三行同步义务注：口径与 `README.md`、`src/constants.js` 同调，改动须同轮跟 README，漂移由 `test/market-index-copy-344.test.js` 钉红 |

其余文案（降级序列语义、代理/PAC 与改道可见性从句）与 `README.md` 的条目行为承诺零改动，只动供应商口径子句。

## 3. 回归锁定测试/矩阵覆盖（#176 登记）

钉法复用仓内现成模式（复用优先，2026-11-30 直令）：跨文件字符级恒等钉取自 `test/ft-209-global-help-tooltip.test.js` L209-210「`client-entry` 常量剥标记 === `catalog.js` 常量」的跨文件漂移钉；源码字面量抽取镜像 `test/helpers/tooltip-copy-185.js` 的 `helpConstantText`（`make-market-index.mjs` 一 import 就取回线上索引并写盘，不可 import，只能源码级抽取）。矩阵分母取 `src/constants.js` 读数，不由测试自带常量，扩容时（如第十家供应商）测试自动改要求。

| 格 | 断言面 | 红形态（修复前） | 绿形态（修复后） |
| --- | --- | --- | --- |
| G1-zh | 脚本 `description.zh` 含 README 九家名单**逐字同序**（9 名逐格＋整串同序） | 旧文案只说「八类供应商（含 Firecrawl）」、不列名单，首名「Bing RSS」即缺席 ⇒ 失败 | 命中 ⇒ 通过 |
| G1-en | 脚本 `description.en` 含同名单，按 `… , … and X` 同序（9 名逐格） | 旧名单是八家且首名写作「Bing」非「Bing RSS」，且无 Parallel ⇒ 失败 | 命中 ⇒ 通过 |
| G2-zh | 脚本 `description.zh` 含 README 计数短语「九家供应商，十种类型」逐字 | 现存「八类供应商」⇒ 失败 | 命中 ⇒ 通过 |
| G2-en | 脚本 `description.en` 数词按 constants 读数（`nine`…`ten` 同序） | 无比照数词 ⇒ 失败 | 命中 ⇒ 通过 |
| G3-zh | 脚本 `description.zh` 含 README「Bing RSS 和 Parallel 免 key」逐字 | 无免 key 句 ⇒ 失败 | 命中 ⇒ 通过 |
| G3-en | 脚本 `description.en` 免 key 名单（`KEYLESS_TYPES` 派生展示名）同现＋带 no-key 从句 | 缺 ⇒ 失败 | 命中 ⇒ 通过 |
| G2/G4 读数 | README 数词（中文）恒等于 `TOOL_TYPES.length` 与归并供应商数 | 恒等（README 侧本就正确）⇒ 通过 | 通过 |
| G4 | README 名单／免 key 集与 `src/constants.js` 集合恒等（防 README 单侧漂移把脚本带偏） | 恒等 ⇒ 通过 | 通过 |

矩阵覆盖格清单：九供应商 × {zh,en}＝18 个逐名格（G1 循环内断言）＋计数 2 格＋免 key 3 格＋上游一致 2 格。**SKIP 0 格**——本缺陷不属载体／写路分叉，脚本只有一个展示面，全矩阵天然单列；上游 constants 与 README 各作分母入架，无缺席格。

### 先红后绿实证（mac，Node v26.13.0）

命令：`node --test --test-timeout=30000 test/market-index-copy-344.test.js`（显式文件形，不传目录参数——node24 `--test` 尾斜杠目录坑，#380 同族）。

**红态**（脚本仍旧文案，测试文件已就位）：

```text
✔ G4 上游一致性：README 供应商口径 === src/constants.js 读数（名单同序、计数、免 key） (1.111084ms)
✔ G2/G4 计数读数：README「N家供应商，M种类型」数词恒等于 constants 读数 (0.214ms)
✖ G1 供应商名单漂移钉（zh 侧）：脚本卡片文案含 README 九家名单逐字同序 (0.705792ms)
✖ G1 供应商名单漂移钉（en 侧）：脚本 en 文案含 README 九家名单同序 (0.605666ms)
✖ G2 计数口径漂移钉：脚本 zh 含 README 计数短语逐字；en 数词读数恒等 (0.396792ms)
✖ G3 免 key 口径漂移钉：脚本 zh/en 与 README「Bing RSS 和 Parallel 免 key」恒等 (0.434375ms)

✖ failing tests:
✖ G1 供应商名单漂移钉（zh 侧）… AssertionError [ERR_ASSERTION]: 脚本 description.zh 缺供应商「Bing RSS」（README 口径漂移）
    at file:///…/test/market-index-copy-344.test.js:107:36 { actual: false, expected: true }
✖ G1 供应商名单漂移钉（en 侧）… AssertionError [ERR_ASSERTION]: 脚本 description.en 缺供应商「Bing RSS」（README 口径漂移）
    at file:///…/test/market-index-copy-344.test.js:114:36 { actual: false, expected: true }
✖ G2 计数口径漂移钉… AssertionError [ERR_ASSERTION]: 脚本 description.zh 未随 README 计数口径更新
    at file:///…/test/market-index-copy-344.test.js:119:10 { actual: false, expected: true }
✖ G3 免 key 口径漂移钉… AssertionError [ERR_ASSERTION]: 脚本 description.zh 未随 README 免 key 口径更新
    at file:///…/test/market-index-copy-344.test.js:127:10 { actual: false, expected: true }
```

红态读数：脚本侧 4 格全红（＝缺陷本身），上游 2 格绿（＝README/constants 本就一致，缺陷只在脚本侧）——红绿边界与根因诊断逐格吻合。

**绿态**（改完两行文案后，同命令）：

```text
ℹ tests 6
ℹ suites 0
ℹ pass 6
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ duration_ms 63.372417
```

**全量套件（改动后，无既有格变红）**：`node --test --test-timeout=30000 "test/*.test.js"`（`npm run test:glob` 同形）→ `tests 2195 / pass 2140 / fail 0 / skipped 55`，exit=0。55 skip 全为 Windows 专属格在 mac 的既有 SKIP，非本轮新增。

## 4. 离线校验：宿主 `parseMarketIndex` 对产物样例的验收（零网络写入）

宿主随装校验器定位（只读）：`@deepseek-ai/dsh-plugin-market-index@0.4.0-rc.2`，解析到
`/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-plugin-market-index/`（`main = lib/index.js`，导出 `parseMarketIndex`／`marketInstallTarget`／`MarketIndexError`／`MAX_INLINE_ICON_BYTES`；`format 1` 结构、`plugins[].name` 去重、`versions[].source.commit` 40 位钉等校验在 `lib/index.js:284` 起的 `parseMarketIndex`）。宿主 `app.asar` 内的模块只能经 Electron 自带的 Node 运行时读取，故用 `ELECTRON_RUN_AS_NODE=1` 调宿主主二进制。

样例生成（临时目录，`git clone --local`，`--init` 分支＝无 `INDEX_URL` ⇒ 零网络取回、零 PUT，写盘只在 `/tmp`）：

```bash
git clone --local --branch fix/market-index-parallel <repo> /tmp/mi-sample-344
cd /tmp/mi-sample-344 && node scripts/make-market-index.mjs --init
# → /tmp/mi-sample-344/artifacts/market-index.json
#   upsert dsh-fleetseek@0.6.1 → commit 1b05d137f05609b46020f339686dd14879373e57（tag v0.6.1 解引用提交）
#   索引共 1 个插件：dsh-fleetseek
```

（样例仍带 `0.6.1`／`v0.6.1` 提交，因为本轮不动 `package.json` version、不打 tag；0.6.2 正式索引由发布配方第 2 步在 `v0.6.2` tag 就位后另跑，本轮只验文案与结构可通过。）

校验命令（即脚本末尾输出的官方校验命令，逐字照跑）与结果：

```bash
cd /tmp/mi-sample-344 && DSH_INSTALL_DIR="/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh" \
ELECTRON_RUN_AS_NODE=1 "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
  -e "const p=require('node:path').dirname(require.resolve('@deepseek-ai/dsh-plugin-market-index/package.json',{paths:[process.env.DSH_INSTALL_DIR]}));const i=require(p);i.parseMarketIndex(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')),'https://example.com/index.json');console.log('index OK')" \
  -- artifacts/market-index.json
# → index OK
```

产物样例 `sha256(artifacts/market-index.json) = f35c6368d2f494aa9d68d83169ef1ad7743bcfbe2da86cd8184bdc5003ca4277`；样例内 `plugins[0].description.zh` 首串已含「九家供应商，十种类型 …（Bing RSS 和 Parallel 免 key）」，`en` 含「nine providers and ten tool types … (Bing RSS and Parallel need no API key)」。

**反例（说明为何必须有 §3 的钉）**：把同一份样例的 `description.zh/en` 换回修复前的八家旧文案再跑同一条宿主校验命令 → 仍输出 `index OK`。宿主 `parseMarketIndex` 只校结构，不校文案，CI 与宿主双向拦不住文案漂移；唯一拦截点是 `test/market-index-copy-344.test.js`。

## 5. 未验证项与剩余风险

- 未在真机 Discover 页目视确认新卡片文案（需 0.6.2 正式索引落地＋宿主 GUI 登录门，属发布配方后续步骤与 P1-4 步 3 的登录门未验格，本包不覆盖）。
- 未跑带 `INDEX_URL` 的线上取回 upsert 路径（红线禁网络写入）；该路径本轮零改动，样例走 `--init` 分支已覆盖 upsert 之外的写盘与结构面。
- 0.6.2 的 `v0.6.2` tag 未就位，脚本 `:32-33` 的 tag 强校验在本轮无法用 `0.6.2` 验；`v0.6.1` 路径已验通。
- Issue 号定稿后：把本文件与测试头行的 `#<待补，P1-4>` 换成真号并改名 `REGRESSION-EVIDENCE-<号>.md`（lead 裁决）。
