# 路线图

首个可发布里程碑暂用 `v0.1.0`。工作包、负责人和进度通过 [GitHub Projects](../workflow/github.md#github-projects)管理。

| 阶段 | 交付 | 完成条件 |
| --- | --- | --- |
| 宿主验证与共享契约 | 在测试 profile 验证设置区域、凭据与有序配置读写、官方 DeepSeek 路由及搜索结果展示接口 | 能从 DSH 设置打开插件区域，用合成数据保存与重读顺序和开关，官方分支有可调用的宿主入口。产出共享请求、结果、配置与测试契约 |
| 首期并行开发 | 实现设置交互、逐条传输、排序执行和七类工具适配 | [SET-001 至 SET-005](../specs/draft/settings-ui.md#set-001-设置入口与列表)的操作可验证。支持任意启用顺序，并覆盖停用、无 key、超时、失败及全部无结果 |
| 宿主装配与发布 | 在真正 DSH 工具中连接设置、官方开关与搜索链，交付候选包和使用说明 | [DSH-004](../specs/draft/dsh-integration.md#dsh-004-热重载与发布验收) 验收通过。Gemini 须完成 [GMI-002](../specs/draft/gemini.md#gmi-002-宿主展示与发布条件) 的展示验证。记录各适配器的实机结果、用量及回退 |
| 后续用量 | 设计 R8 提示 | 根据实际计量数据确定可核对的提示方式 |

Gemini 展示验证与其余适配器开发可以并行。Bing RSS 已用公开查询验证返回格式，候选包还须复查目标网络及错误行为。

## 状态

- **v0.1.0 已发布（2026-11-27）**：前三阶段完成，验收记录见 [releases/v0.1.0.md](releases/v0.1.0.md)。DSH-004 热重载与发布验收经真机 oracle（run-31）与官方 profile 实装验收；GMI-002 展示验证在真机 run 系列完成。
- **v0.2.0 已发布（2026-11-28）**：更名 FleetSeek 身份三端合一（#85/#89），PAC worker OS 级沙箱（#64）入列，npm 裸名首发、旧 scope 名全量 deprecate；发布配方首次成文于 [HANDOFF-20261128.md](HANDOFF-20261128.md)。
- **v0.3.0 可发布态（2026-11-29）**：四工作包全入 main——#86 多 key 池轮替（credentialRefs 0-8）、#88 全局代理升级（默认关/条目可钉/升级可见）、#87 宿主 web_fetch 接管（FT-001…009）、#102 千帆品牌与去「链」文案翻新（NAM 系列）；附 #108 根 index.ts 清理。附注 tag v0.3.0=798b79f、tarball 与本地市场索引已冻结，九项发布验收矩阵通过（含真机 oracle 165 行 FAIL 恰 #110 三样式案、Tavily Extract 实调终验）。**外部发布（npm/GitHub Release/索引 PUT）按用户逐项批准推进**。
- 0.3.1 队列：#110 面板锁定态三样式（A-025/A-034/A-058）、#113 test 脚本 Node 24 兼容 glob、#114 生产日志通道 ctx.logger 接线、config-write-gate.md:75 fetchFace→fieldFamily 勘误、schema 五面探针长期回归移植、宿主不投影长 schema description 的披露面评估。
- 后续：R8 用量提示、市场索引渠道运营（PUT 已入发布配方）。
