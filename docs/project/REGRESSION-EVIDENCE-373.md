# Issue #373 交付记录 — engines.dsh 扩段覆盖 DSH 0.4.x（实机 DSH Desktop 0.4.0-rc.2）

> 反查：`test/dsh-engines-dsh.test.js`（#176 登记格式）；先例 #303 / PR #305 / [v0.4.4 发布记录](releases/v0.4.4.md)。
> 工作包：#373（WP1 engines 面）。write scope：`package.json`（仅 `engines.dsh` 行）、`test/dsh-engines-dsh.test.js`、`scripts/verify-engines-373.mjs`、本记录。

## 1. 结论（STEP 1 契约调查：版本面-only，非真实契约破坏）

用 `dsh-doc` skill 对实装宿主（DSH Desktop **0.4.0-rc.2**，`@deepseek-ai/dsh@0.4.0-rc.2`，app.asar 只读源码 + `cordis_inspect` 运行时双证）逐项核对插件使用面，全部无契约破坏：

| 契约面 | 0.4.0-rc.2 证据（只读） | 判定 |
| --- | --- | --- |
| 版本检查逻辑（engines.dsh） | `@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts`：`semver.satisfies(runtime, range, { includePrerelease: true })`，`engines.dsh` 单独裁决、空/非法范围拒绝一切；调用点 `dsh-plugin-manager/lib/index.js`（`evaluatePluginCompatibility` × 安装/装载/升级页多路）。与 #303 时代语义逐字一致 | 与测试头注规则同源，扩段即修 |
| 注册/装载接口 | `dsh-web/src/index.ts` `registerSearchProvider(provider): () => void`、`registerFetchProvider`；live `cordis_inspect` host `web` 服务签名逐字一致 | 不变 |
| 配置行读取 | host 服务目录 `configEditor.configuration(): Array<{entry; inherited; override; inserted}>`（插件按 `r.entry` 同一性匹配行 + `official.js` 的 `r.entry.options.id`，`cordis-plugin-loader/src/config/entry.ts` 的 `options.id` 仍在） | 不变 |
| 设置插槽与写路 | 客户端 Slots：`settings.section` 实时在（registration `{id, order, label}`，`settings.section.view` Factory 渲染，插件新 id 与出厂项并排）；host `settings` 服务 `describe/mutate/update/replace` 实时在；`dsh-api-settings-controller` 在位；`credentials` 抽象服务与 `credentialsController @Remote describe/set/unset` 在位 | 不变 |
| Cordis API 面 | 插件 `inject = ["web","configEditor","credentials","agents"]` 四服务 0.4.0-rc.2 全部在位；源码无 `ctx.on/once`（避开 cordis-event-options）、无 `timer` 注入（避开 cordis-std-timer）、无 `agentLoop.create/agentCarrier/associate` 键面（避开 agent-loop-create / agent-carrier / cordis-associate-colon） | 无命中 |
| bundle patch / 客户端 manifest | `dsh.bundle.patch`（`bundlePatchPaths/readBundlePatches`，dsh-app-boot）与 `dsh.client.immediately/platform/inject`（`dsh-client-modules/lib/index.js` 校验分支）读取逻辑在位；`ctx.locale` 面 `dsh-client-locale` `ctx.provide('locale', …)` 在位 | 不变 |
| LLM map 声明（v0.4.0-alpha.3） | 插件不向宿主 `dsh-llm` 声明 map 条目；官方分支复用**自带固定副本** `dsh-llm-deepseek@0.2.2-rc.5`（解析到插件私有 node_modules，不触宿主包） | 不适用 |
| 升级指南 v0.3.0-alpha.1→v0.4.0-rc.2 全目录 | 逐条对照（v0.3.0-alpha.1×1、v0.3.0-rc.1×1、v0.3.0-rc.2×11、v0.3.0-rc.3×5、v0.3.0-rc.4×13、v0.4.0-alpha.1×12、v0.4.0-alpha.2×15、v0.4.0-alpha.3×1，共 59 条摘要逐条比对本插件使用面）：零命中；跳过理由＝插件不触碰 session persistence/fork、forge、workspace、compaction、CUA、pi-ai 目录、workflow/Ralph、tools 注册表选择等条目所指面 | 零命中 |

## 2. 变更

- `package.json` `engines.dsh`（仅此一行）：
  - 前：`>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0`
  - 后：`>=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0 || >=0.4.0-0 <0.5.0-0`
  - 段界保持同 tuple 预发布边界（`>=X.0.0-0 … <X.0.0-0` 衔接），使两种 semver 规则对全部矩阵格判定一致（规则推导见测试头注；`<0.5.0-0` 对 `0.5.0-rc.1` 的拒绝在两种规则下同判 false）。
- `test/dsh-engines-dsh.test.js`：12 格 → **20 格**（10 版本 × 2 规则），断言只增不减；头注来源改标 #373（承 #303）并登记先红后绿（#176）。
- `scripts/verify-engines-373.mjs`：新增 #373 实机脚本（适配承 v0.4.4 两个实机脚本的已验证形态，只增断言不放宽；exit 0/1/2 三态语义不变，2=UNVERIFIED）。

## 3. 回归锁定测试/矩阵覆盖（#176 登记）

矩阵格 before→after（每格在两种规则——默认 与 `includePrerelease:true`——下各一断言，两规则判定逐格相同）：

| 版本 | 旧两段范围判定（默认/预发布） | 新三段范围判定 | want | 状态 |
| --- | --- | --- | --- | --- |
| 0.2.2-rc.5 | true/true | true/true | true | 保持 |
| 0.2.2-rc.4 | false/false | false/false | false | 保持 |
| 0.3.0-rc.1 | true/true | true/true | true | 保持 |
| 0.3.0 | true/true | true/true | true | 保持 |
| 0.3.9 | true/true | true/true | true | 保持 |
| 0.4.0-rc.1 | **false/false** | true/true | true | 翻转账（红→绿核心格） |
| 0.4.0-rc.2 | **false/false** | true/true | true | 新增（实机宿主版本） |
| 0.4.0 | **false/false** | true/true | true | 新增 |
| 0.4.9 | **false/false** | true/true | true | 新增 |
| 0.5.0-rc.1 | false/false | false/false | false | 新增上界拒绝边界 |

无 SKIP 格（20/20 全执行）。

### 先红后绿实证（Node v26，`node --test --test-timeout=30000 test/dsh-engines-dsh.test.js`）

红态（新测试 × **旧**两段声明，`engines.dsh = ">=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0"`）：

```text
ℹ tests 20  ℹ pass 12  ℹ fail 8
失败 8 格 = {0.4.0-rc.1, 0.4.0-rc.2, 0.4.0, 0.4.9} × {默认规则, includePrerelease 规则}
示例：AssertionError: 默认规则：semver.satisfies("0.4.9", ">=0.2.2-rc.5 <0.3.0-0 || >=0.3.0-0 <0.4.0-0") 应为 true
     false !== true
（8 格全为「0.4.x 应接受而旧声明判拒」——正是 0.4.x 宿主拒装缺陷的测试面复现；exit=1）
```

绿态（同一测试 × 新三段声明）：

```text
ℹ tests 20  ℹ pass 20  ℹ fail 0（exit=0）
```

全量回归：`npm test` → **tests 2169 / pass 2116 / fail 0 / skipped 53**（本机实测；skipped 为既有显式人工目视/真机不可构造格）。

## 4. 实机验证（DSH Desktop 0.4.0-rc.2，`scripts/verify-engines-373.mjs`）

全程独立临时目录（`mktemp dsh-verify-373-*` 下 DSH_HOME + 独立 Chromium user-data-dir），**正式 `desktop` profile 零触碰**；实机候选=本分支工作树（link）。两态输出实录（无 token、合成 key 不落盘）：

- **A 声明层：PASS**。宿主**真实裁决函数**（asar 内 `dsh-app-boot/lib/index.js` 的 `evaluatePluginCompatibility`，非复刻）判 `dsh-fleetseek@0.6.1` 对新 `engines.dsh` 在 runtime `0.4.0-rc.2` 下**满足**，且隔离 profile 内无 `compatibility.json`——**零豁免可装载**（旧声明下此段即红，属脚本设计）。固定版本依赖副本 5 包逐包解析且与 pin 一致。
- **B 装载层：PASS 3/3**。隔离 `dsh-desktop-host`（desktop-auth 握手 + 环回 cookie 网关）三轮启动：装载轮 `settings.describe` 含 `search-chain`、`web/listProviders` 含本插件链、宿主日志零 `skipping/disabling/incompatible` 行；停用轮（bundle 摘除）命名空间缺席且宿主无异常；再启用轮命名空间与链注册复原。= 装载→停用→再启用的声明层/注册面重复求值在 0.4.0-rc.2 上一致（#336 IIFE 修复面的宿主侧）。
- **C GUI 面：未验证（exit 2，按设计停手）**。隔离 profile（无账号）下打包 GUI 60 s 内 `dsh-app://app/` 页未出 `document body`（CDP 诊断：单 page target、GUI 日志止于更新检查/staging user id——0.4.0-rc.2 首启登录/欢迎闸需人工交互）。已脚本绿的 #336 部分=B 段宿主侧重复求值；浏览器侧客户端入口重复求值由 `test/client-entry-reeval-336.test.js` 离线锁定（在 0 fail 全量内）。
- 全跑实录：`EXIT=2`（A/B 全绿 + C 未验证）；重跑诊断 `DSH_373_PHASE=C` 同判。

### 剩余人工 GUI 步骤（隔离 profile 登录后，可复跑 `node scripts/verify-engines-373.mjs` 全跑或 `DSH_373_PHASE=C`）

1. 隔离实例完成 DeepSeek 账号登录/首启授权后，脚本 C 段自动续跑：设置入口 → `settings.section` 千帆 FleetSeek 区域挂载 → 合成 exa 条目保存（`credentials/set` 先于 `settings/mutate`、ref 语法/匹配、RPC 应用级 ok、跨 origin 零容忍）。
2. `Page.reload ×2` 面板重新挂载断言（客户端入口每次加载重新求值——#336 顶层 IIFE 面的浏览器侧实机复测）。
3. 人工补充（脚本未覆盖面）：插件升级页对停用/启用/再次评估的 UI 呈现（本包已在 B 段覆盖其宿主裁决面）。

## 5. 未验证项与剩余风险

- C 段 GUI 交互链在 0.4.0-rc.2 打包 GUI 上未跑通（首启需人工登录）；0.3.0-rc.1 先例全绿，`settings.section` 契约与写路 RPC 在 0.4.0-rc.2 的宿主侧实时在位（§1 表），风险=低-中。回退：人工按 §4 步骤复跑，无需改代码。
- 供应商真实出站搜索链（付费）未在本包实机执行——与 v0.4.4 先例同口径；`web/listProviders` 注册面与设置写路已覆盖链路两端，出站段由既有 oracle/巡检承担。
- Windows/Linux 宿主面不适用（本次仅声明区间扩展，无平台代码变化；`src/windows-sandbox/*` 他包所有，零触碰）。
- `#216` 冻结面零触碰；`version` 字段未动（0.6.1 面值保留，发版另走发布配方）。
