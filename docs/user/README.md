# 用户文档

本目录面向安装和使用 dsh-fleetseek 的用户。内容以当前提交实现为准；与开发规格（`docs/specs/draft/`）不一致的地方，以本目录为准描述实际行为。

- [快速开始](getting-started.md)：安装、启用与显式选用、设置面板逐行对照真实文案、配置条目的字段含义（含顶层 `handshakeTimeout` 直连握手超时上限与条目级 `minBudgetMs` 保底等待窗口）、凭据来源与优先级、DeepSeek 官方分支、`maxResults` 语义，以及当前已知限制（含代理/PAC 实际路径与响应体 2 MiB 上限）。
- [条目身份映射](entry-identity.md)：配置行 `search-chain`（行 id＝配置命名空间＝Provider id，永久值）与每个工具条目自己的 `id` 是什么关系；设置页、配置页与 profile YAML 三表面如何一一对应，附 `cordis.patch.yml` 模板的映射示例。
- [排错指南](troubleshooting.md)：按错误码查看现象和可操作的处理办法，并说明如何读取 `details.attempts`。
- [web_fetch 接管](fetch-takeover.md)：三步启用与「宿主选择 × 接管开关」行为表（已选择但未接管＝官方直通非报错）、出网披露要素（两家提取商、随 URL 并发内容、不携带项）、逐供应商计费与免费额度口径（核日期 2026-12-08）、SSRF 逐跳边界、兜底语义与残余风险披露，以及宿主 `fetchProvider` 固定设置办法与手工 patch 备份。
- [升级指南](upgrade.md)：从 0.x 开发版升级到本版时的变化、影响和手动检查清单。
- [evidence/](evidence/)：文档结论的本地复测材料。[proxy-retest-v0.1.mjs](evidence/proxy-retest-v0.1.mjs) 是只连回环地址的 headless fixture，[proxy-retest-v0.1.log](evidence/proxy-retest-v0.1.log) 是其输出（代理零出站、PAC 直连下载、2 MiB 上限、指令选择）。
- [项目文档](../README.md)：规格、路线图和开发协作规则（面向维护者）。
