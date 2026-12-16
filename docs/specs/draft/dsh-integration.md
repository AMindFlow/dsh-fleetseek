# DSH 集成

本规格定义插件的设置与搜索入口、安装选择和官方 DeepSeek 路由。

## DSH-001 注册和释放搜索 provider

- **要求** dsh 装载名为 `dsh-fleetseek` 的 bundle 时，插件须提供配置行 `id: search-chain`，并注册一个同名 `WebSearchProvider`。卸载须移除设置区域和搜索注册并释放连接资源。重新装载后各只有一个注册项。插件只注册搜索 provider。
- **修订注（实现 PR，Refs #87）**：fetch 接管后插件另经 `ctx.web.registerFetchProvider` 面注册一个 fetch provider（FT-001 注册面）；「只注册搜索 provider」约束的是搜索 seam（fetch provider 不回流 `ctx.web.search`，不产生第二个 `search-chain` 注册项）。卸载一并反注册 fetch provider。
- **来源** [原始需求 R1、R7及新版设置要求 R9](../../project/requirements.md)。
- **验收** 在测试 profile 用 `plugin_manager install_bundle` 装载候选包。检查注册表新增一个 `search-chain`，设置出现对应配置区域。卸载及重装后核对两处注册、连接清理和已有抓取 provider。

## DSH-002 可用性和调用边界

- **要求** `available()` 必须同步判断插件是否可接收搜索，且不得发起网络请求。已初始化的插件应允许宿主进入 `search(request, signal)`，在那里按 [DSH-005](#dsh-005-deepseek-官方-api-路由)选路，并报告 [FB-004](fallback.md#fb-004-正常无结果和终态错误)的空配置或其他终态。每次调用处理一个查询，多查询分解由 dsh 工具层执行。
- **来源** [原始需求 R1、R5、R6及新版搜索路由要求 R10](../../project/requirements.md)。
- **验收** 离线调用 `available()`，验证同步返回且无网络流量。随后从 dsh `web_search` 分别触发已配置链、空链和官方分支，核对各自的实际结果或结构化错误。

## DSH-003 显式启用和回退

- **要求** 安装只注册 provider，选用时由用户将 `web.searchProvider` 设为 `search-chain`。启用和回退须保留原 `fetchProvider`、已装的原搜索插件及其他配置，包含 `!!js` 自定义标签的行也须保留。手工修改 profile patch 前须备份。
- **来源** [原始需求 R7](../../project/requirements.md)。
- **验收** 在含 `tavily-bing`、`fetchProvider: http` 和 `!!js` 标签的测试 profile 安装。启用插件后从设置添加条目并发起搜索，再用 `web_fetch` 验证原抓取路径。恢复原搜索选择后进行回归，核对其他行和原插件均保留。

## DSH-004 热重载与发布验收

- **要求** 首期须以候选 bundle 验证真实宿主设置、配置热重载、拖动与停用、官方路由开关、七种搜索工具和回退。实网试验遵守获准的调用预算，记录提交、安装产物、dsh 版本、测试路径和未验证项。
- **来源** [原始需求 R2、R3、R6、R7及新版 R9–R11](../../project/requirements.md)。
- **验收** 用候选包按[设置规格](settings-ui.md)和[首期目录](providers.md)逐项复验。用替身跑完路由矩阵、出站请求次序、停止和错误语义。按批准预算用实际 `web_search` 验证 OpenAI 的固定代理、PAC 和可达条件下的直连，以及各供应商的账号支持与实际用量。Bing 用公开查询验证 RSS，Gemini 按 [GMI-002](gemini.md#gmi-002-宿主展示与发布条件)验收。最后恢复原搜索选择和抓取路径。

## DSH-005 DeepSeek 官方 API 路由

- **要求** 当 [SET-005](settings-ui.md#set-005-deepseek-官方搜索开关)开启且请求的实际模型路由是 dsh 的 DeepSeek 官方 API 时，插件须走宿主对应的服务端搜索路径，沿用官方路由的凭据。关闭开关或当前路由为其他模型时，必须走自定义链。DeepSeek 账号模式、同名自定义模型及第三方兼容端点均走自定义链。
- **要求** 官方分支的结果或错误直接返回。即使官方搜索失败，也须保持此次选择。该分支的请求不消耗自定义条目或其凭据，空自定义链不影响该分支。
- **来源** [用户补充的官方 API 搜索开关 R10](../../project/requirements.md)。 [DeepSeek 服务端搜索计费](https://api-docs.deepseek.com/zh-cn/guides/search/#计费)
- **验收** 用官方 API、DeepSeek 账号、第三方 DeepSeek 兼容路由和普通会话的宿主替身验证开关开、关。只有满足官方路由且开关开启的一组使用宿主官方搜索。在该组注入缺 key 或上游失败，核对工具返回原因，自定义调用数为零。

## DSH-006 宿主日志通道接线与降级

- **要求** 插件生产路径的日志事件——含 [POOL-006](key-pool.md#pool-006-池耗尽归因与轮替事件可见) 的换 key 事件、[FT-006](fetch-takeover.md#ft-006-官方-fetch-兜底开关联动) c 的兜底诊断事件、#120 自动改道与重试 warn（PX-007/008 的结果文案渠道不变，本条只锁定诊断面）——必须在装配点（bundle `apply`）单点从宿主 cordis `ctx.logger` 派生注入：内部 `log(level, message, ...fields)` 的 `debug|info|warn|error` 按同名分级映射到宿主方法，结构化字段随消息透传。宿主 `ctx.logger` 缺席、或其形态不含任何分级方法（降级宿主形状）时，装配必须回落为无操作实现，装载与后续搜索、抓取路径均不得因此抛错。测试注入面（`testDeps.log` / `fetchDeps.log`）优先级高于宿主通道，缺省语义不变。单条日志投递失败（宿主 exporter 异常、只读面、卸载竞态）不得中断搜索或抓取路径。
- **要求** 进入宿主日志通道的每个字符串必须先过插件侧脱敏面：代理 URL 的用户名/口令置换为仅 `scheme://host` 端点（[CFG-003](config-network.md#cfg-003-凭据隔离和脱敏) 的 endpointOf 语义），带查询或片段的原始 URL 剥除 query/fragment（pacSourceOf 语义），解析失败的 URL 形态与裸 `user:pass@host` 形态置换为占位符；凭据解析值与凭据引用名不得进入日志（沿用 [POOL-006](key-pool.md#pool-006-池耗尽归因与轮替事件可见) 序号归因与 [CFG-002](config-network.md#cfg-002-密钥来源和优先级) 纪律，本面是最后一道形态闸，不替代调用点源侧纪律）。日志面出现脱敏违规 = 阻断性缺陷，门禁等同 CFG-003。
- **要求** 日志通道属内部可观测面：不新增用户可见文案（[NAM-001](naming-copy.md#nam-001-用户可见文案的定义) 清单外），不改变结果、错误码与 `details` 形状；`ctx.logger` 的服务名不得加入 bundle `inject` 声明（宿主根上下文内置服务，子上下文原型继承可达；inject 收敛只约束按名单解析的服务）。
- **来源** [GitHub Issue #114](https://github.com/AMindFlow/dsh-fleetseek/issues/114)。此前生产通道为 NOOP 是 #87 交付记录的 sol-87 P1-2「宿主日志通道契约待 lead 另裁」项，本条为 lead 在 #114 的裁决落地。宿主形态依据 = cordis `LoggerService`（`ctx.logger(name)` 命名面与四级方法，签名 `(format, ...params)`）。
- **验收** ① 真实 `apply` + 携带 logger 替身的宿主形态替身：池条目 401 全败触发换 key，替身记录出现「key 轮替」warn 事件且含条目 id、轮替前后池内序号与 FB-005 分类码；记录全文对参与池的合成 key 明文、`user:pass@` 形态与带查询 URL 正则零命中（POOL-006③ / CFG-003 检查面）。② `ctx.logger` 显式缺席（替身开关关闭）：装载、搜索与卸载全程零抛，终态错误与 ① 同码同形。③ fetch 兜底 c 格（提取商全失败 + 兜底开）经真实装配路径在替身记录出现兜底事件，且含插件侧失败原因要素（FT-006c）。④ 既有以 `testDeps.log` / `fetchDeps.log` 注入观测的测试全量零回退。

## DSH-007 client 经典脚本同页重复求值安全

- **要求** `src/client-entry.js` 是宿主以经典脚本（`<script src>`）求值的自注册产物，其顶层必须零声明：除装载链自注册语句所在闭包外，不得向页面全局词法环境或全局对象新增任何名字。同一页面内重复求值本包脚本（升级页内同步、停用再启用、内容有变的重装）时，每次求值必须各自完成恰一次自注册，任何一次求值不得因前次求值的残留失败。若顶层绑定残留导致声明撞名，`SyntaxError: Identifier '<X>' has already been declared` 在求值期抛出且自注册语句执行不到，宿主 loader 只等 `load` 事件（求值期异常走 `window.onerror`，不触发 script error 事件），只能报「loaded without registering `dsh-fleetseek`」——装载缺席且无异常通道，故本禁令是装载安全闸：新增顶层名字即视为破坏同页重复求值安全。
- **来源** [GitHub Issue #336](https://github.com/AMindFlow/dsh-fleetseek/issues/336)。修复前实证 = Node vm 同一上下文双跑同一份产物：run1 注册成功、run2 抛 `SyntaxError: Identifier '<X>' has already been declared`，注册缺席。
- **验收** `test/client-entry-reeval-336.test.js` 三格（node:vm 经典脚本语义求值源码文本，非 ESM import）：① 单跑格——给定 fresh 上下文（`globalThis === window`，`__ModuleLoader__` 替身记录 registrations，navigator/crypto 最小替身），求值一遍，观察 load 恰被调用 1 次且 `id === "dsh-fleetseek"`。② 双跑格——同一上下文对同一源码先后求值两遍（模拟宿主同页二次装载），观察两遍各注册一次（registrations 长度 2）且 run2 零抛；修复前此格 run2 必红（Identifier already declared）。③ 全局零污染负扫格——两次求值后，context 全局对象上因脚本新增的可枚举自有属性集必须为空集；顶层 const/let/class/function/var 的任何泄漏形态（自有属性显形或 run2 撞名）都该红。

## 设计决定

- dsh `0.2.2-rc.5` 的 `WebRuntime` 支持 `registerSearchProvider`、`search(request, signal)` 和显式 provider 选择。显式选择后，复用宿主导出的 `DeepSeekSearchProvider` 和官方凭据/路由配置；不要从插件再调用会选回自身的 `ctx.web.search`。
- 使用 bundle 的 `dsh.bundle.patch` 注册插件。手工修改 `web` 行时按宿主整行替换语义重述原 `fetchProvider`。WP0 实证设置扩展点和实际官方端点的识别方式，发布支持版本以安装验收为准。
- DSH-007（#336）的实现选择：`src/client-entry.js` 整文件封入一个顶层 IIFE——头注释块之后开 `(function () {`，文件末尾闭合 `})();`，除开合两行外原有行零重排、零缩进改动（仓内大量静态孪生钉/字符级钉按源码文本抽取常量，如 `test/ft-oracle-unified-246.test.js`、`test/helpers/tooltip-copy-185.js`，不得连带扰动）。工厂体与自注册调用的可选链短路语义（无 window 环境整体短路）不变；ESM import 面（测试经 cache-bust import 装载）行为不变。
