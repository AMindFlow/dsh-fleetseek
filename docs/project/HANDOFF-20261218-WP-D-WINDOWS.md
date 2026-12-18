# HANDOFF 2026-12-18：WP-D Windows AppContainer 实施

**触发条件：Windows 11 实例到位后，新会话从这里开始实施 #335。** WP-D0 #357 已完结，四项维护者裁决已记录；现在不需要重复问，也不要重做阶段 0 探针。

## 0. 现状（做到「只差 Windows 11 实例」）

- 需求： [#153](https://github.com/AMindFlow/dsh-fleetseek/issues/153) Windows AppContainer；实现工作包： [#335](https://github.com/AMindFlow/dsh-fleetseek/issues/335)（Project #1 Inbox / P0）。
- WP-D0： [#357](https://github.com/AMindFlow/dsh-fleetseek/issues/357) 已关闭（PR #359 合入 `80eb1c8`；roadmap 补齐 `6051891`），Project #1 Status Done。证据报告：[SPIKE-20261218-WP-D0-WINDOWS.md](SPIKE-20261218-WP-D0-WINDOWS.md)。**A5–A7 部分成立；A8 未验证（仅官方 Electron 44.11.5 代样正向）；不是 OSB-006 验收达成。**
- 规格：[pac-worker-os-sandbox.md](../specs/draft/pac-worker-os-sandbox.md) OSB-006/007/008（仍 draft；Windows 未实现）。
- **维护者裁决（2026-12-18）已全定**，原文与三平台用户预期速查：[WP-D-DECISIONS-AND-EXPECTATIONS.md](WP-D-DECISIONS-AND-EXPECTATIONS.md)。要点：
  1. libuv 1.52.1 的 `stdio:'pipe'` spawn 挂起接受为已知残余；判据是未实际建成子进程，允许 2000 ms 墙钟兜底；待 libuv 1.53+ 再复验 EPERM。
  2. ACL：安装/首次启用时宿主侧对 runtime 目录＋插件包根一次性授 ALL APPLICATION PACKAGES（S-1-15-2-1）RX；不授用户目录、不授 `C:\` 卷根（用 preserve-symlinks flags）；卸载/停用回收；无权授权→探测失败→OSB-004 默认拒绝。
  3. 接受 AppContainer 自有 AC 存储（`AC` 与 `AC\Temp`）可写为例外。
  4. 不新增 Windows 原生 RSS 数据源；Windows RSS 看门狗沿用现状 `rssDisabled`。
- **唯一缺的外部资源：Windows 11 实例。** 它同时是 Windows 11 真机抽查和真实 DSH Windows 安装形态验证的前提。其他需要实测的格（非管理员 ACL 授权边界、LPAC 等）没有独立待裁决项，按 OSB-008 矩阵在新会话实施时补齐。
- 注意：WP-D 已按维护者裁决解除对 #357 的 blocked-by；仍保持 Inbox/P0，别自行改成 Ready。不要进入 0.6.x 发版动作。

## 1. 先读哪些

1. [WP-D-DECISIONS-AND-EXPECTATIONS.md](WP-D-DECISIONS-AND-EXPECTATIONS.md)：四项裁决 + 三平台表现预期；后续验收与用户说明以它为准。
2. [SPIKE-20261218-WP-D0-WINDOWS.md](SPIKE-20261218-WP-D0-WINDOWS.md) §0、§9、§10：已测结论与未验证格。
3. [pac-worker-os-sandbox.md](../specs/draft/pac-worker-os-sandbox.md)：OSB-006 Windows 面、OSB-007 探测、OSB-008 矩阵，及其中的裁决注。
4. `src/transport.js`（`PAC_SANDBOX_PLATFORMS`、`resolvePacWorkerSpawnSpec`、`defaultProbeSandbox`）、`src/linux-sandbox.js`（Linux 适配器样板）、`src/pac-eval-worker.js`、`test/pac-sandbox.test.js`、`test/pac-platform-dispatch-333.test.js`、`test/pac-isolation-gate.test.js`、`test/linux-pac-sandbox-334.test.js`。
5. `scripts/spike/windows-wp-d0/`（探针、结果、README）与 `.github/workflows/wp-d0-windows-357.yml` 只是阶段 0 证据，不是生产实现。

## 2. 新会话开工顺序（建议）

1. **确认资源**：拿 Windows 11 实例的版本、管理员/标准用户身份、可用的真实 DSH Windows 安装形态（安装目录、app.asar/resources/Electron-as-node 路径）。先读主题规格和旧报告，先别重跑全套。
2. **先补最关键未知**：Windows 11 上的 A5–A8 复测（尤其真实 DSH Windows 安装形态的读面、非管理员 ACL 授权边界、LPAC 差异）。记录已有探针能复用的部分和需要新增的部分。
3. **按 #335 范围实现**：AppContainer 零 capability 直落；Job Object（`ActiveProcessLimit=1`、`KILL_ON_JOB_CLOSE`，不得用 PROCESS_MEMORY 限制）；最小读面与 ACL 方案；继承 IPC；沿 OSB-007 探测与 OSB-004 默认拒绝接缝接入；不影响 macOS/Linux 现有行为。
4. **验收**：按 OSB-008 与裁决口径做 Windows Server CI 主矩阵＋Windows 11 真机抽查；跑 `test/pac-sandbox.test.js` 可移植子集及新增 Windows 测试；写交付记录、未验证项与回退/清理步骤。
5. 按仓库规则（AGENTS.md）用独立 worktree/分支、PR、审阅（当前提交）、CI 绿后合入；实现/测试/脚本派给 subagent，主会话做裁决、审阅与对外动作。不要碰发版动作（发版必须维护者人工目视放行）。

## 3. 贯穿始终的红线

- 不要为了通过验收而静默放宽 OSB-006：零 capability、无包装壳、PID 语义、无 loopback 豁免、默认拒绝探测失败。
- 不得把阶段 0 的局部成功当 OSB-006/008 验收；缺格即不得宣布通过。
- 裁决已针对已知残余定口径：Windows 的 `bind/listen` 可成功（判宿主不可建立）、AC 私有存储可写、libuv pipe 挂起为已知残余、无原生 RSS 数据源。不要把这几条重新当新问题问用户。
- 若 Windows 11 上发现新的事实推翻了裁决前提，停下来报告，不改红线自行闯过。
- 已有修改范围：#357 没改 `src/`/`test/`/设置/`package.json files`；WP-D 才是生产实现。
