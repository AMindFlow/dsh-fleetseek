# v0.4.2 目检记录 — 当前 DSH desktop 实例（正式 profile）

> 按用户 2026-12-13 直令，本候选**不建隔离实例**，直接装入当前 DSH desktop 实例（正式 profile）由用户本人目检。
> 本偏离仅适用于插件候选包本身；**seed 夹具包（`dsh-fleetseek-286-private-seed`）仍禁止装入本 profile**（会覆盖 search-chain 配置与全部真实调用记录）。
> 代理完成了安装与装载验证；**目检全部由用户本人执行**，下表 PASS/FAIL 只能由用户填写。

## 本次被检树的锁定信息（代理已核对）

| 项 | 值 |
| --- | --- |
| 候选包 | `dsh-fleetseek-0.4.2.tgz`（47 files / 343,679 bytes，与 manifest 逐项一致） |
| tgz SHA-256 | `fc1c421040bf3e20ccaa7721a763bfa724f5c087d620fbf167243ee888e273f4` |
| sourceSHA | `2b0f6a5ef145ecd2f53e8b20dc37385718c77edf`（tree OID `f6c6407…` 已核对） |
| 宿主版本 | DSH Desktop 0.2.2-rc.5（满足包 engines `>=0.2.2-rc.5 <0.3.0-0`） |
| 安装结果 | `dsh-fleetseek 0.4.1 → 0.4.2`，warm enable **applied**，`include:search-chain` enabled + fiberPhase active，**未复现 #286 的 `operation-error`** |
| 安装源变化 | `github:AMindFlow/dsh-fleetseek#a6e5bfb…` → `file:…/release-042/dsh-fleetseek-0.4.2.tgz`（已在此记录原源） |
| 回滚办法 | 设置 → 插件 → 用原源 `github:AMindFlow/dsh-fleetseek#a6e5bfb9107a978af81dbc1aeeadb2bdf7902270` 重装 0.4.1；或整体还原下方备份文件 |
| 数据夹具 | 无需 seed：正式 profile 现有**搜索 34 条 + fetch 55 条**真实记录，分页/筛选格可用 |
| 清空前备份 | `~/.dsh/profiles/desktop/cordis.patch.yml.bak-042-review-20261213`（sha256 `1c584032…`，与当时原文件一致） |

## 目检前必做

1. **刷新/重开本实例窗口**（客户端模块按页面加载取包；不刷新可能仍是 0.4.1 的界面）。
2. 判据：设置 → 千帆 → 调用记录 页面出现 **All / Search / Fetch 类型筛选** = 0.4.2 界面已生效；若没有，先冷重启（应用菜单 Quit 后重开）再看。
3. 若仍无「千帆/FleetSeek」设置项或无「调用记录」面板：**停止**，把即时错误详情（脱敏）交给代理。

## 目检清单（用户填写）

| 检查 | 操作与预期 | 结果（PASS/FAIL/SKIP/待用户） | 备注 / 脱敏证据 |
| --- | --- | --- | --- |
| 语言与主题 | 中、英文各看 Light 与 Dark | 待用户 | |
| 类型与 Fetch 左条 | All/Search/Fetch 可用；Fetch 行有「网页获取/Fetch」标签 + 3px 业务蓝左条 | 待用户 | |
| 服务腿与结果状态 | 服务腿徽标中性；红绿只反映最终结果 | 待用户 | |
| 合并与筛选 | All/Search/Fetch 显示预期记录；筛选只改视图 | 待用户 | |
| 分页与顺序 | 记录 >10（现 89 条）；检查分页、同时间顺序、切筛选回第 1 页 | 待用户 | |
| 详情与焦点 | 打开详情 → Esc 关闭 → 焦点回原触发记录/列表位置 | 待用户 | |
| 刷新复位 | 成功刷新后回 All、第 1 页 | 待用户 | |
| 双池清空（**最后、仅一次**） | 任一筛选下点「清空记录」；All/Search/Fetch 均空且界面明示清空范围 | 待用户 | ⚠️ 本实例是真实数据；如需恢复用上方备份 |

## 放行记录

- **2026-12-13 01:30 用户本人宣布「目检通过，可以发布」**，放行归属其当时所见的树：sourceSHA `2b0f6a5`、tgz SHA-256 `fc1c4210…e273f4`（整体通过，未逐格标注）。
- 放行后动作范围：PR 合 main（仅文档/放行记录提交）→ tag `v0.4.2` → GitHub Release → **npm 由维护者手工 `npm login && npm publish`** → 市场索引 PUT → 渠道同步。

## 结论与后续

- 用户目检整体通过并放行本树（2026-12-13 01:30）；放行不继承到任何其他树。
- 目检若任一项 FAIL：保留现场与错误详情，不发布；修复后**换新候选树重新走全流程**。
