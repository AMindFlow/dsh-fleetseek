# v0.4.2 候选包：隔离安装与人工目检

> **用户执行指引，不是验收记录。** 本候选尚未执行人工原生验证；代理没有安装、启动或目检本候选包。此前 #286 的 0.4.1 warm enable 曾出现 `operation-error`，原因未证实；这是历史风险，不是本候选的实测结论，也不保证重启能修复。没有对应人工目检结果前，不得记为 Native passed，也不得据此发版。

本地候选包：[dsh-fleetseek-0.4.2.tgz](../../artifacts/release-042/dsh-fleetseek-0.4.2.tgz)。source SHA、tree OID、tgz SHA-256 与包内清单见同目录 `manifest.json`。这些是被 `.gitignore` 排除的本机交付物，不在仓库提交中。

## 1. 只启动隔离测试实例

macOS Terminal 中运行以下命令。`HOME` 保持原值；`DSH_HOME` 与 Electron `--user-data-dir` 都必须指向新建的临时目录。**不要复制、软链或指向正式 profile，也不要安装到正式 profile。**

```sh
export TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/fleetseek-042-review.XXXXXX")"
mkdir -p "$TEST_ROOT/dsh-home" "$TEST_ROOT/user-data"
printf '测试目录：%s\n' "$TEST_ROOT"
DSH_HOME="$TEST_ROOT/dsh-home" \
  "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness" \
  --user-data-dir="$TEST_ROOT/user-data"
```

仅浏览界面不需要供应商 API key，也不要发起真实搜索或 Fetch。若首次引导弹出 API Key 流程，点「添加 API Key」后选择「稍后配置」，不要填写真实凭据。

## 2. 安装并启用候选包

1. 打开 DSH **Plugins → Add plugin**。
2. 在“包名或地址”输入框粘贴上方 tgz 的**绝对路径**（例如本机交付路径 `/Users/masterbee/Codesktop/tools/dsh-plugins/dsh-fleetseek-release-042/artifacts/release-042/dsh-fleetseek-0.4.2.tgz`）。
3. 选择安装；安装完成后立即启用 FleetSeek。
4. 确认设置入口：点击左下角账号菜单 → **设置** → 设置页左侧「千帆」（英文界面为「FleetSeek」）→ **「调用记录 / Call Log」**。侧栏名称随语言变化，组合名「千帆 FleetSeek」是插件面板标题，不是侧栏项名。
5. 若启用失败、设置左侧没有对应的「千帆」/「FleetSeek」项，或打开该项后没有「调用记录 / Call Log」面板，立即停下并记录即时错误详情（遮掉个人路径/敏感信息）。不要反复切换或继续目检。

若需确认冷加载，可先保存即时错误详情，再从 macOS 菜单 **DeepSeek Harness → Quit** 完整退出，并以同一 `TEST_ROOT`、相同 `DSH_HOME` 与 `--user-data-dir` 命令重开。macOS 关闭窗口通常只是隐藏应用，不是真退出。此前 #286 的 0.4.1 warm enable `operation-error` 原因未证实；重启只是诊断/冷加载路径，**不保证修复**。重开后若仍启用失败、无对应设置项或没有「调用记录 / Call Log」面板则停止，不继续目检、不发布。

## 3. 可选脱敏记录夹具

已有可安全展示的 search/fetch logs 时直接使用；否则可选用已审的 14 条 `.invalid` 合成样本。夹具文件仅在本机 [manual-seed 文件夹](../../artifacts/release-042/manual-seed/)：在同一 **Plugins → Add plugin** 输入框填该文件夹的**绝对路径**，安装并启用 `dsh-fleetseek-286-private-seed`。

> **危险：**这是配置专用包，会覆盖 FleetSeek 的 `search-chain` 配置。只允许装入刚创建的空测试 profile；绝不能装到正式 profile。无需运行 debug harness，也不要把该夹具重新打入候选 tgz。

## 4. 人工目检清单

只有安装并启用成功，并能从左下角账号菜单 → 设置 → 左侧「千帆」（英文「FleetSeek」）打开「调用记录 / Call Log」后才继续。用合成 `.invalid` 记录；若不满足前置条件即停，并保留真实失败详情。逐项填写；当前状态均为「待用户」，代理没有执行这些检查。

| 检查 | 操作与预期 | 结果（PASS / FAIL / SKIP / 待用户） | 备注 / 脱敏证据 |
| --- | --- | --- | --- |
| 语言与主题 | 中文、英文各看 Light 与 Dark | 待用户 |  |
| 类型与 Fetch 左条 | `All / Search / Fetch` 可用；Fetch 有「网页获取 / Fetch」标签和 3px 业务蓝左条 | 待用户 |  |
| 服务腿与结果状态 | 服务腿徽标保持中性；成功/失败颜色只反映最终结果 | 待用户 |  |
| 合并与筛选 | All、Search、Fetch 显示预期记录；筛选只改变视图 | 待用户 |  |
| 分页与顺序 | 准备 10 条以上记录，检查分页、同时间顺序与切换筛选回第 1 页 | 待用户 |  |
| 详情与焦点 | 打开详情，按 Esc 关闭并确认焦点回到原触发记录/列表位置 | 待用户 |  |
| 刷新复位 | 成功刷新后回到 All、第 1 页 | 待用户 |  |
| 双池清空（所有其他检查完成后最后做，仅一次） | 在任意一个筛选下点一次「清空记录」；确认 `All / Search / Fetch` 都为空且界面明确显示清空范围 | 待用户 |  |

记录本次所测 `sourceSHA`、tgz SHA-256（见本地 manifest）、DSH 版本、测试实例/profile 路径、各项结果和脱敏证据。任何失败或未执行项如实保留；自动测试、旧截图、旧候选包和重启尝试均不能代替本候选的原生验收。需要重做时新开一个空测试 profile；不要手改 managed profile。

## 5. 收尾与回退

完成检查后，从 macOS **DeepSeek Harness → Quit** 真正退出测试实例，再按平时方式回到原正式实例；本流程没有改动正式配置。本次不指导也不要求手动更新正式 profile。先保留测试目录和失败证据供排查，不要直接删除。
