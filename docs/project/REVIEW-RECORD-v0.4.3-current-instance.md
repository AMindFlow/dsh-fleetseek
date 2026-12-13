# v0.4.3 目检记录 — 当前 DSH desktop 实例（正式 profile）

> 按用户 2026-12-13 直令（承接 0.4.2 先例），本候选**不建隔离实例**，直接装入当前 DSH desktop 实例（正式 profile）由用户本人目检。
> **seed 夹具包（`dsh-fleetseek-286-private-seed`）仍禁止装入本 profile**（会覆盖 search-chain 配置与全部真实调用记录）。
> 代理完成了安装与装载验证；**目检全部由用户本人执行**，下表 PASS/FAIL 只能由用户填写。
> **0.4.2 的放行（2026-12-13 01:30）不继承到本树**；本树放行只归属用户当时所见的下述锁定树。

## 本次被检树的锁定信息（代理已核对）

| 项 | 值 |
| --- | --- |
| 候选包 | `dsh-fleetseek-0.4.3.tgz`（47 files / 344,140 bytes） |
| tgz SHA-256 | `2fc821aab054dc7aae7761f7447052b904765027e55cdac4b9307d46fe2fe2ec` |
| 被检树 | 分支 `release/043` commit `039bf57755d6a0487a05ca357732a6695425bf82`（tree `ec08a91e958fe65693ff86f68b479465ac27266e`）；含 #296（`eef48c9`）、#297（`1a54151`）、#298（`9f7699b`）、#299（`6d92320`） |
| 宿主版本 | DSH Desktop 0.2.2-rc.5（满足包 engines `>=0.2.2-rc.5 <0.3.0-0`） |
| 安装结果 | `dsh-fleetseek 0.4.2 → 0.4.3`，warm enable **applied**、`enabled: true`；已装包 `src/client-entry.js` 与仓内 md5 逐字节一致（`e9152c6c…`），新文案在位、旧文案（服务腿/官方兜底）零残留 |
| 安装源变化 | `file:…/release-042/dsh-fleetseek-0.4.2.tgz` → `file:…/release-043/dsh-fleetseek-0.4.3.tgz` |
| 回滚办法 | 设置 → 插件 → 用源 `file:/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-release-042/artifacts/release-042/dsh-fleetseek-0.4.2.tgz` 重装 0.4.2；或还原下方备份文件 |
| 终审 oracle | **全量实机首次跑通**：`scripts/oracle-style-50.mjs` 真机（隔离 Electron＋CDP）165 断言 = **157 PASS / 0 FAIL / 8 SKIP**，exit 0；8 条 SKIP 全部为既案「结构不可达/载体不可达」缺口（A-034 switchLabel 档、A-063 hover 仿真、A-067/B-022 视图卸载载体、B-020 拖拽序、B-026 冲突注入端），非本轮新增；证据目录 `artifacts/oracle-style-50/`。此前 v0.4.1/v0.4.2 两轮递延的「selfcheck＋理由」偏离口径本轮**不再适用**。 |
| 全量测试 | `npm run test:glob` 1812 tests / 1785 pass / **0 fail** / 27 skipped（27 为既有显式目检/真机不可构造格） |
| 数据夹具 | 无需 seed：正式 profile 现有**搜索 34 条 + fetch 58 条**真实记录（92 条 >10，分页/筛选格可用） |
| 清空前备份 | `~/.dsh/profiles/desktop/cordis.patch.yml.bak-043-review-20261213`（sha256 `78db3f4372344506…`；0.4.2 备份 `…bak-042-review-20261213` 仍在） |

## 目检前必做

1. **刷新/重开本实例窗口**（客户端模块按页面加载取包；不刷新仍是 0.4.2 界面）。
2. 判据：设置 → 千帆 → 调用记录，网页获取条目为**单行五列**且详情表列头显示 **「获取方式」** = 0.4.3 界面已生效；若列头仍是「服务腿」，先冷重启（应用菜单 Quit 后重开）再看。
3. 若「千帆/FleetSeek」设置项消失或面板报错：**停止**，把即时错误详情（脱敏）交给代理。

## 目检清单（用户填写）

| 检查 | 操作与预期 | 结果（PASS/FAIL/SKIP/待用户） | 备注 / 脱敏证据 |
| --- | --- | --- | --- |
| 语言与主题 | 中、英文各看 Light 与 Dark | 待用户 | |
| **fetch 行高对齐（#295 重点）** | 调用记录 All 混排：网页获取条目单行五列，行高与搜索条目一致；蓝左条仍在；尝试明细与耗时**悬停「获取方式」列**可见（获取方式 · 尝试次数 · 耗时），行面不再出现 `N次`/`Nms` | 待用户 | |
| **用词翻新（#292 重点）** | 全局找不到「服务腿/官方兜底/未启动腿/半开/N 把」展示字样；徽标显示「本机获取」「未获取」「已选择但未接管」「N keys/新增 key」；英文对应 Local fetch / Not fetched / Fetch mode | 待用户 | 历史旧记录也用新词渲染（kind 存储值不变） |
| 类型与 Fetch 左条 | All/Search/Fetch 可用；Fetch 行有「网页获取/Fetch」标签 + 3px 业务蓝左条 | 待用户 | |
| 合并与筛选 | All/Search/Fetch 显示预期记录；筛选只改视图 | 待用户 | |
| 分页与顺序 | 记录 92 条；检查分页、同时间顺序、切筛选回第 1 页 | 待用户 | |
| 详情与焦点 | fetch 详情浮层保留完整逐跳表与总耗时；Esc 关闭后焦点回原触发记录 | 待用户 | |
| 刷新复位 | 成功刷新后回 All、第 1 页 | 待用户 | |
| 双池清空（**最后、仅一次**） | 任一筛选下点「清空记录」；All/Search/Fetch 均空且界面明示清空范围 | 待用户 | ⚠️ 真实数据；如需恢复用上方备份 |

## 放行记录

- **2026-12-13 18:48（Asia/Shanghai）用户本人宣布「可以，验收通过，发布吧。npm这边做到让我自己 npm login && npm publish 就行」**——放行归属其当时所见的树：`release/043` commit `039bf57`（tgz SHA-256 `2fc821aa…fe2fe2ec`，整体通过、未逐格标注）。npm 发布动作由维护者本人执行（`npm login && npm publish`），代理仅备料至就绪态并验证 dry-run。
- 放行后动作范围（沿 HANDOFF-20261128 配方）：放行记录合 main → tag `v0.4.3`（补附注形制）→ GitHub Release → 自建索引 PUT → 渠道同步（Discussion #14418 正文、dshopen #830 追评）；npm publish 由维护者本人。

## 结论与后续

- 任一项 FAIL：保留现场与错误详情，不发布；修复后**换新候选树重新走全流程**。
- 通过后代理侧收尾：release PR 合 main、tag `v0.4.3`；外发各树另行请示。
