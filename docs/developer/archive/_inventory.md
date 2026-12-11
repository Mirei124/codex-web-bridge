# 阶段 0 · 开发者文档盘点

盘点基线为 2026-12-11 的提交 `88febf1`（标签 `v1.0.0.alpha1`）。表中覆盖当时 `docs/developer/` 的全部 141 个文件，盘点表自身为本轮新增。现行类表示已有入口、维护职责或行为说明，仍须按条与代码核对。所有建议去向均相对于 `docs/developer/`，尚未执行。

## 两层目录的关系

| 目录名         | docs/ 顶层文件 | developer/ 文件 | 同相对路径的重复文件及内容差异 |
| -------------- | -------------: | --------------: | ------------------------------ |
| design         |              0 |               1 | 无文件对                       |
| history        |              0 |               5 | 无文件对                       |
| implementation |              0 |             100 | 无文件对                       |
| product        |              0 |              19 | 无文件对                       |
| validation     |              0 |              11 | 无文件对                       |

已对照工作树（含隐藏文件）、Git 跟踪清单及提交 `6425c6d` 的重命名记录。该提交把旧路径下的文档迁入 developer/，部分同时修订。当前五个顶层目录均为空，Git 不记录空目录，新检出无需清理。建议保留 developer/ 一侧为开发文档入口，本地空目录在获准后可移除。没有需要双向合并的文件，也无需为旧路径建立平行入口。

[总索引](../../README.md)区分用户和开发者入口。[产品索引](../product/README.md)指定确认规格、群协作专项规格与交付清单；[仓库约定](../../../AGENTS.md)另指向进度表和架构。迁移时需同步修订这些引用，保留有效的规格编号、未完成工单和验收边界。

## 核实样例与试点边界

旧知识库说明写有“无删除”；[运行时历史服务](../../../apps/server/src/runtime/knowledge/history.ts)已读取回收站，[界面](../../../apps/web/src/workbench/features/knowledge/history-panel.tsx)也有历史与回收站入口。应在试点中按操作分别说明删除、恢复和历史，不沿用旧限制。知识库文件之外，还应参考远端资料库、Cron 写入来源、工具 schema、现行产品规格；跨模块文档原文只归档一次。试点代码入口另见[公共契约](../../../packages/runtime-core/src/knowledge-contracts.ts)、[服务端工具](../../../apps/server/src/runtime/knowledge/tools.ts)及[运行时测试](../../../apps/server/src/runtime/knowledge.test.ts)。

> ⚠️ 待确认：请确认顶层空目录处理建议。各主题的行为、平台支持、IPC 和用户步骤待各阶段逐条核实，本表不认证旧文档中的实现声明。

## 分类与建议去向

交付记录 73 份；产品决策 15 份；其他 12 份；现行 20 份；验收与发布记录 21 份。每个文件只计入一个主主题，跨模块影响在标题或试点说明中体现。历史实现与验收原文保留，按主题核实后将长期结论写入对应模块。

### 工程与协作（18）

| 文件                                                                                                                  | 类别     | 内容                                 | 建议去向                                                             |
| --------------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | -------------------------------------------------------------------- |
| [README.md](../README.md)                                                                                             | 现行     | 开发者指南                           | 原位保留并复核                                                       |
| [architecture.md](../architecture.md)                                                                                 | 现行     | Architecture                         | 原位保留并复核                                                       |
| [development.md](../development.md)                                                                                   | 现行     | 从源码运行与构建                     | 原位保留并复核                                                       |
| [engineering-conventions.md](../engineering-conventions.md)                                                           | 现行     | Engineering Conventions              | 原位保留并复核                                                       |
| [history/code-structure-refinement.md](../history/code-structure-refinement.md)                                       | 交付记录 | R1–R7 结构调整记录                   | archive/history/code-structure-refinement.md                         |
| [history/product-status-2026-11-15.md](../history/product-status-2026-11-15.md)                                       | 交付记录 | 当前功能与交付缺口核对               | archive/history/product-status-2026-11-15.md                         |
| [implementation/2026-11-23-module-delivery.md](../implementation/2026-11-23-module-delivery.md)                       | 其他     | 模块实施与验收方案                   | archive/implementation/2026-11-23-module-delivery.md                 |
| [implementation/2026-11-24-progress-and-collaboration.md](../implementation/2026-11-24-progress-and-collaboration.md) | 现行     | 开发进度与协作流程                   | 先保留活动入口，迁移工单和清单并更新 AGENTS.md 后再归档              |
| [implementation/2026-11-24-workbench-delivery.md](../implementation/2026-11-24-workbench-delivery.md)                 | 现行     | 最新规格的实施与验收入口             | 先保留活动入口，迁移工单和清单并更新 AGENTS.md 后再归档              |
| [implementation/semi-refactor-master-todo.md](../implementation/semi-refactor-master-todo.md)                         | 交付记录 | Semi Design 工作台重构进度           | archive/implementation/semi-refactor-master-todo.md                  |
| [product/2026-11-23-module-scope.md](../product/2026-11-23-module-scope.md)                                           | 产品决策 | 工作台模块定位与版本范围             | archive/product/2026-11-23-module-scope.md；提炼至 decisions/        |
| [product/2026-11-24-confirmed-workbench.md](../product/2026-11-24-confirmed-workbench.md)                             | 产品决策 | 工作台产品规格 · 2026-11-24 确认版   | archive/product/2026-11-24-confirmed-workbench.md；提炼至 decisions/ |
| [product/README.md](../product/README.md)                                                                             | 现行     | 产品需求讨论入口                     | 入口职责移交开发者 README 后归档原文                                 |
| [product/background.md](../product/background.md)                                                                     | 其他     | 背景与推进约定                       | archive/product/background.md                                        |
| [product/gugu-feature-confirmation.md](../product/gugu-feature-confirmation.md)                                       | 其他     | GuGu 功能确认清单                    | archive/product/gugu-feature-confirmation.md                         |
| [product/pending-decisions.md](../product/pending-decisions.md)                                                       | 产品决策 | 未决事项清单                         | archive/product/pending-decisions.md；提炼至 decisions/              |
| [product/requirements-round-2.md](../product/requirements-round-2.md)                                                 | 产品决策 | 第二轮：对象关系、协作流程与界面方向 | archive/product/requirements-round-2.md；提炼至 decisions/           |
| [source-map.md](../source-map.md)                                                                                     | 现行     | Source Map                           | 原位保留并复核                                                       |

### 工作台与 Desktop（21）

| 文件                                                                                                                                          | 类别           | 内容                                   | 建议去向                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------- | --------------------------------------------------------------------------- |
| [design/dashboard-layout-2026-11-19.md](../design/dashboard-layout-2026-11-19.md)                                                             | 其他           | Dashboard 四栏设计依据                 | archive/design/dashboard-layout-2026-11-19.md                               |
| [implementation/2026-11-24-first-run-entry.md](../implementation/2026-11-24-first-run-entry.md)                                               | 交付记录       | 1a 首启入口 · 规格 01                  | archive/implementation/2026-11-24-first-run-entry.md                        |
| [implementation/2026-12-08-client-notifications.md](../implementation/2026-12-08-client-notifications.md)                                     | 交付记录       | 2026-12-08 客户端通知                  | archive/implementation/2026-12-08-client-notifications.md                   |
| [implementation/2026-12-08-linux-electron-notification-acceptance.md](../implementation/2026-12-08-linux-electron-notification-acceptance.md) | 验收与发布记录 | 2026-12-08 Linux Electron 原生通知验收 | archive/implementation/2026-12-08-linux-electron-notification-acceptance.md |
| [implementation/2026-12-08-pending-work.md](../implementation/2026-12-08-pending-work.md)                                                     | 交付记录       | 工作台待处理与来源请求                 | archive/implementation/2026-12-08-pending-work.md                           |
| [implementation/2026-12-08-quick-navigation.md](../implementation/2026-12-08-quick-navigation.md)                                             | 交付记录       | 工作台快速导航                         | archive/implementation/2026-12-08-quick-navigation.md                       |
| [implementation/2026-12-09-detached-workbench-windows.md](../implementation/2026-12-09-detached-workbench-windows.md)                         | 交付记录       | 2026-12-09 Electron 独立窗口           | archive/implementation/2026-12-09-detached-workbench-windows.md             |
| [implementation/2026-12-10-semi-closure.md](../implementation/2026-12-10-semi-closure.md)                                                     | 交付记录       | 2026-12-10 Semi S1–S7 收尾             | archive/implementation/2026-12-10-semi-closure.md                           |
| [implementation/2026-12-11-macos-notification-acceptance.md](../implementation/2026-12-11-macos-notification-acceptance.md)                   | 验收与发布记录 | macOS Electron 原生通知验收            | archive/implementation/2026-12-11-macos-notification-acceptance.md          |
| [implementation/desktop-runtime.md](../implementation/desktop-runtime.md)                                                                     | 现行           | Electron 桌面检查点                    | archive/implementation/desktop-runtime.md；核实后提炼至桌面与工作台模块     |
| [implementation/semi-b4-work.md](../implementation/semi-b4-work.md)                                                                           | 交付记录       | B4 可调整导航与原生展示                | archive/implementation/semi-b4-work.md                                      |
| [implementation/semi-b5-work.md](../implementation/semi-b5-work.md)                                                                           | 交付记录       | B5 功能导航与会话恢复                  | archive/implementation/semi-b5-work.md                                      |
| [implementation/semi-refactor-audit.md](../implementation/semi-refactor-audit.md)                                                             | 其他           | Semi 迁移：S0 审计与 S1 方案           | archive/implementation/semi-refactor-audit.md                               |
| [implementation/semi-unified-dock-plan.md](../implementation/semi-unified-dock-plan.md)                                                       | 其他           | 可调整导航与原生视图                   | archive/implementation/semi-unified-dock-plan.md                            |
| [implementation/trial-refinement.md](../implementation/trial-refinement.md)                                                                   | 交付记录       | 首轮试用优化结果                       | archive/implementation/trial-refinement.md                                  |
| [product/demo-implementation.md](../product/demo-implementation.md)                                                                           | 其他           | 纯界面 Demo                            | archive/product/demo-implementation.md                                      |
| [product/desktop-runtime-evaluation.md](../product/desktop-runtime-evaluation.md)                                                             | 产品决策       | 桌面壳评估：Tauri 与 Electron          | archive/product/desktop-runtime-evaluation.md；提炼至 decisions/            |
| [validation/desktop-actual-validation-2026-11-21.md](../validation/desktop-actual-validation-2026-11-21.md)                                   | 验收与发布记录 | 真实 Electron 应用验收（2026-11-21）   | archive/validation/desktop-actual-validation-2026-11-21.md                  |
| [validation/semi-b4-validation.md](../validation/semi-b4-validation.md)                                                                       | 验收与发布记录 | B4 最终验证记录                        | archive/validation/semi-b4-validation.md                                    |
| [validation/semi-b5-validation.md](../validation/semi-b5-validation.md)                                                                       | 验收与发布记录 | B5 导航模式验证                        | archive/validation/semi-b5-validation.md                                    |
| [validation/semi-refactor-s1-validation.md](../validation/semi-refactor-s1-validation.md)                                                     | 验收与发布记录 | S1 基础批验证与复跑入口                | archive/validation/semi-refactor-s1-validation.md                           |

### 引擎与配置（13）

| 文件                                                                                                                            | 类别           | 内容                                   | 建议去向                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| [history/cc-switch-integration-notes.md](../history/cc-switch-integration-notes.md)                                             | 其他           | cc-switch 服务端复用核对               | archive/history/cc-switch-integration-notes.md                           |
| [implementation/2026-11-25-engine-diagnostics.md](../implementation/2026-11-25-engine-diagnostics.md)                           | 交付记录       | 1a 执行设备诊断 · 规格 02、46          | archive/implementation/2026-11-25-engine-diagnostics.md                  |
| [implementation/2026-11-25-native-import-preview.md](../implementation/2026-11-25-native-import-preview.md)                     | 交付记录       | 1a 原生配置导入预览 · 规格 02          | archive/implementation/2026-11-25-native-import-preview.md               |
| [implementation/2026-11-25-shared-engine-configuration.md](../implementation/2026-11-25-shared-engine-configuration.md)         | 交付记录       | 1a 共享配置编辑 · 规格 02              | archive/implementation/2026-11-25-shared-engine-configuration.md         |
| [implementation/2026-12-05-startup-configuration-conflicts.md](../implementation/2026-12-05-startup-configuration-conflicts.md) | 交付记录       | 1d 启动前配置冲突 · 规格 43、09–12、58 | archive/implementation/2026-12-05-startup-configuration-conflicts.md     |
| [implementation/2026-12-08-claude-native-import.md](../implementation/2026-12-08-claude-native-import.md)                       | 交付记录       | Claude 完整原生配置导入                | archive/implementation/2026-12-08-claude-native-import.md                |
| [implementation/chatgpt-auth-import.md](../implementation/chatgpt-auth-import.md)                                               | 交付记录       | Codex ChatGPT 登录导入                 | archive/implementation/chatgpt-auth-import.md                            |
| [implementation/claude-adapter-notes.md](../implementation/claude-adapter-notes.md)                                             | 其他           | Claude 执行层接入预研                  | archive/implementation/claude-adapter-notes.md                           |
| [implementation/engine-capabilities.md](../implementation/engine-capabilities.md)                                               | 其他           | Codex 引擎能力核对                     | archive/implementation/engine-capabilities.md                            |
| [implementation/engine-configuration.md](../implementation/engine-configuration.md)                                             | 现行           | 应用自有引擎配置                       | archive/implementation/engine-configuration.md；核实后提炼至引擎配置模块 |
| [implementation/semi-execution-preferences-validation.md](../implementation/semi-execution-preferences-validation.md)           | 验收与发布记录 | 会话执行偏好 E1/E2 验证                | archive/implementation/semi-execution-preferences-validation.md          |
| [implementation/semi-s2-execution-options-plan.md](../implementation/semi-s2-execution-options-plan.md)                         | 其他           | S2 会话菜单：model / effort 最小方案   | archive/implementation/semi-s2-execution-options-plan.md                 |
| [validation/semi-u1-validation.md](../validation/semi-u1-validation.md)                                                         | 验收与发布记录 | U1 导入来源验证                        | archive/validation/semi-u1-validation.md                                 |

### 发行与构建（6）

| 文件                                                                                                      | 类别           | 内容                             | 建议去向                                                                  |
| --------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------- | ------------------------------------------------------------------------- |
| [history/delivery-reorganization.md](../history/delivery-reorganization.md)                               | 交付记录       | 三种交付物的结构整理与旧版清理   | archive/history/delivery-reorganization.md                                |
| [implementation/2026-12-10-fb283c6-test-release.md](../implementation/2026-12-10-fb283c6-test-release.md) | 验收与发布记录 | fb283c6 双平台测试版             | release/records/2026-12-10-fb283c6-test-release.md                        |
| [implementation/2026-12-10-s7-linux-release.md](../implementation/2026-12-10-s7-linux-release.md)         | 验收与发布记录 | 2026-12-10 S7 Linux x64 实包验收 | release/records/2026-12-10-s7-linux-release.md                            |
| [implementation/2026-12-10-s7-macos-release.md](../implementation/2026-12-10-s7-macos-release.md)         | 验收与发布记录 | 2026-12-10 S7 macOS arm64 实包   | release/records/2026-12-10-s7-macos-release.md                            |
| [implementation/delivery-runtime.md](../implementation/delivery-runtime.md)                               | 现行           | 交付运行时                       | archive/implementation/delivery-runtime.md；核实后提炼至release/ 发布流程 |
| [implementation/node24-runtime.md](../implementation/node24-runtime.md)                                   | 交付记录       | Node 24 runtime migration        | archive/implementation/node24-runtime.md                                  |

### Server 与运行时（4）

| 文件                                                                                        | 类别     | 内容                 | 建议去向                                                                   |
| ------------------------------------------------------------------------------------------- | -------- | -------------------- | -------------------------------------------------------------------------- |
| [history/runtime-rewrite.md](../history/runtime-rewrite.md)                                 | 交付记录 | 模块化运行时重写方案 | archive/history/runtime-rewrite.md                                         |
| [implementation/authorization-management.md](../implementation/authorization-management.md) | 现行     | 授权管理工作区       | archive/implementation/authorization-management.md；核实后提炼至运行时模块 |
| [implementation/local-runtime.md](../implementation/local-runtime.md)                       | 现行     | 本机真实运行时原型   | archive/implementation/local-runtime.md；核实后提炼至运行时模块            |
| [implementation/zero-argument-startup.md](../implementation/zero-argument-startup.md)       | 交付记录 | 浏览器版默认启动     | archive/implementation/zero-argument-startup.md                            |

### Agent（9）

| 文件                                                                                                          | 类别     | 内容                                 | 建议去向                                                              |
| ------------------------------------------------------------------------------------------------------------- | -------- | ------------------------------------ | --------------------------------------------------------------------- |
| [implementation/2026-11-26-agent-creation-draft.md](../implementation/2026-11-26-agent-creation-draft.md)     | 交付记录 | 1b Agent 创建草稿 · 规格 03          | archive/implementation/2026-11-26-agent-creation-draft.md             |
| [implementation/2026-12-02-existing-agent-details.md](../implementation/2026-12-02-existing-agent-details.md) | 交付记录 | 1b 已有 Agent 详情 · 规格 03、04、05 | archive/implementation/2026-12-02-existing-agent-details.md           |
| [implementation/2026-12-08-agent-archive.md](../implementation/2026-12-08-agent-archive.md)                   | 交付记录 | 规格 66 Agent 归档与恢复             | archive/implementation/2026-12-08-agent-archive.md                    |
| [implementation/2026-12-08-agent-manual-pause.md](../implementation/2026-12-08-agent-manual-pause.md)         | 交付记录 | 规格 35 Agent 手动暂停与恢复         | archive/implementation/2026-12-08-agent-manual-pause.md               |
| [implementation/2026-12-08-agent-startup-prompt.md](../implementation/2026-12-08-agent-startup-prompt.md)     | 交付记录 | Agent 启动提示词与固定目录回归       | archive/implementation/2026-12-08-agent-startup-prompt.md             |
| [implementation/2026-12-08-agent-tool-selection.md](../implementation/2026-12-08-agent-tool-selection.md)     | 交付记录 | 规格 05 Agent 工具清单               | archive/implementation/2026-12-08-agent-tool-selection.md             |
| [implementation/2026-12-10-agent-memory.md](../implementation/2026-12-10-agent-memory.md)                     | 交付记录 | Agent 基础记忆与近期会话背景         | archive/implementation/2026-12-10-agent-memory.md                     |
| [implementation/agent-configuration.md](../implementation/agent-configuration.md)                             | 现行     | Agent 提示词与 Memory 文件           | archive/implementation/agent-configuration.md；核实后提炼至Agent 模块 |
| [implementation/waiting-lease-investigation.md](../implementation/waiting-lease-investigation.md)             | 其他     | Codex 等待与 Agent 执行位调查        | archive/implementation/waiting-lease-investigation.md                 |

### 会话与项目工作区（15）

| 文件                                                                                                                      | 类别           | 内容                                    | 建议去向                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------- | ----------------------------------------------------------------- |
| [implementation/2026-12-02-quick-conversation-entry.md](../implementation/2026-12-02-quick-conversation-entry.md)         | 交付记录       | 1b 新聊天入口 · 规格 03、08             | archive/implementation/2026-12-02-quick-conversation-entry.md     |
| [implementation/2026-12-05-first-turn-acceptance.md](../implementation/2026-12-05-first-turn-acceptance.md)               | 验收与发布记录 | 1d 首轮执行与离线验收                   | archive/implementation/2026-12-05-first-turn-acceptance.md        |
| [implementation/2026-12-05-fixed-conversation-directory.md](../implementation/2026-12-05-fixed-conversation-directory.md) | 交付记录       | 1c 固定会话工作目录 · 规格 08–10、13–15 | archive/implementation/2026-12-05-fixed-conversation-directory.md |
| [implementation/2026-12-08-conversation-reading.md](../implementation/2026-12-08-conversation-reading.md)                 | 交付记录       | 普通会话阅读位置                        | archive/implementation/2026-12-08-conversation-reading.md         |
| [implementation/2026-12-08-conversation-unread.md](../implementation/2026-12-08-conversation-unread.md)                   | 交付记录       | 普通会话活动、未读与待处理              | archive/implementation/2026-12-08-conversation-unread.md          |
| [implementation/2026-12-08-conversation-workspace.md](../implementation/2026-12-08-conversation-workspace.md)             | 交付记录       | 2026-12-08 普通会话工作区               | archive/implementation/2026-12-08-conversation-workspace.md       |
| [implementation/2026-12-08-path-references.md](../implementation/2026-12-08-path-references.md)                           | 交付记录       | 2026-12-08 文件与目录路径引用           | archive/implementation/2026-12-08-path-references.md              |
| [implementation/2026-12-08-project-conversations.md](../implementation/2026-12-08-project-conversations.md)               | 交付记录       | 2026-12-08 项目会话管理                 | archive/implementation/2026-12-08-project-conversations.md        |
| [implementation/2026-12-09-conversation-images.md](../implementation/2026-12-09-conversation-images.md)                   | 交付记录       | 2026-12-09 普通会话图片                 | archive/implementation/2026-12-09-conversation-images.md          |
| [implementation/2026-12-10-preview-addresses.md](../implementation/2026-12-10-preview-addresses.md)                       | 交付记录       | 2026-12-10 工作区预览地址               | archive/implementation/2026-12-10-preview-addresses.md            |
| [implementation/project-workspace.md](../implementation/project-workspace.md)                                             | 交付记录       | 项目与右侧文件/Git 工作区               | archive/implementation/project-workspace.md                       |
| [validation/semi-b2-validation.md](../validation/semi-b2-validation.md)                                                   | 验收与发布记录 | B2 primary unified dock validation      | archive/validation/semi-b2-validation.md                          |
| [validation/semi-u4-validation.md](../validation/semi-u4-validation.md)                                                   | 验收与发布记录 | U4 / M1–M3 实现与独立验收               | archive/validation/semi-u4-validation.md                          |
| [validation/semi-u5-validation.md](../validation/semi-u5-validation.md)                                                   | 验收与发布记录 | U5 项目目录默认名称验证                 | archive/validation/semi-u5-validation.md                          |
| [validation/semi-workspace-dock-validation.md](../validation/semi-workspace-dock-validation.md)                           | 验收与发布记录 | Workspace dock B1 验证                  | archive/validation/semi-workspace-dock-validation.md              |

### 浏览器（5）

| 文件                                                                                                                                  | 类别           | 内容                               | 建议去向                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| [implementation/2026-12-08-browser-return.md](../implementation/2026-12-08-browser-return.md)                                         | 交付记录       | 2026-12-08 浏览器归还              | archive/implementation/2026-12-08-browser-return.md                     |
| [implementation/2026-12-08-browser-takeover-requests.md](../implementation/2026-12-08-browser-takeover-requests.md)                   | 交付记录       | 2026-12-08 Agent 主动浏览器接管    | archive/implementation/2026-12-08-browser-takeover-requests.md          |
| [implementation/2026-12-08-electron-browser-return-acceptance.md](../implementation/2026-12-08-electron-browser-return-acceptance.md) | 验收与发布记录 | 2026-12-08 Electron 多标签归还验收 | archive/implementation/2026-12-08-electron-browser-return-acceptance.md |
| [implementation/2026-12-10-browser-handoff-verification.md](../implementation/2026-12-10-browser-handoff-verification.md)             | 验收与发布记录 | 2026-12-10 浏览器接管和归还复验    | archive/implementation/2026-12-10-browser-handoff-verification.md       |
| [implementation/embedded-browser.md](../implementation/embedded-browser.md)                                                           | 现行           | 同机 Electron 浏览器               | archive/implementation/embedded-browser.md；核实后提炼至浏览器模块      |

### 远端、Worker 与连接（13）

| 文件                                                                                                        | 类别           | 内容                                   | 建议去向                                                                 |
| ----------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------- | ------------------------------------------------------------------------ |
| [implementation/2026-12-08-device-diagnostics.md](../implementation/2026-12-08-device-diagnostics.md)       | 验收与发布记录 | 设备详情诊断复验                       | archive/implementation/2026-12-08-device-diagnostics.md                  |
| [implementation/2026-12-10-primary-server-switch.md](../implementation/2026-12-10-primary-server-switch.md) | 交付记录       | 2026-12-10 Electron 主服务切换         | archive/implementation/2026-12-10-primary-server-switch.md               |
| [implementation/2026-12-10-worker-lifecycle.md](../implementation/2026-12-10-worker-lifecycle.md)           | 交付记录       | 2026-12-10 Worker 设备生命周期         | archive/implementation/2026-12-10-worker-lifecycle.md                    |
| [implementation/2026-12-10-worker-registration.md](../implementation/2026-12-10-worker-registration.md)     | 交付记录       | 2026-12-10 登记已有 Worker             | archive/implementation/2026-12-10-worker-registration.md                 |
| [implementation/2026-12-10-worker-ssh.md](../implementation/2026-12-10-worker-ssh.md)                       | 交付记录       | 2026-12-10 Worker SSH 接入             | archive/implementation/2026-12-10-worker-ssh.md                          |
| [implementation/remote-agent-documents.md](../implementation/remote-agent-documents.md)                     | 交付记录       | SSH 设备 Agent 文档配置                | archive/implementation/remote-agent-documents.md                         |
| [implementation/remote-cron.md](../implementation/remote-cron.md)                                           | 交付记录       | SSH 执行设备 Cron 恢复与管理           | archive/implementation/remote-cron.md                                    |
| [implementation/remote-desktop.md](../implementation/remote-desktop.md)                                     | 交付记录       | 设备与远端会话桌面链路                 | archive/implementation/remote-desktop.md                                 |
| [implementation/remote-engine-configurations.md](../implementation/remote-engine-configurations.md)         | 交付记录       | SSH 设备引擎配置管理与原生导入         | archive/implementation/remote-engine-configurations.md                   |
| [implementation/remote-libraries.md](../implementation/remote-libraries.md)                                 | 交付记录       | SSH 设备资源库与知识库                 | archive/implementation/remote-libraries.md                               |
| [implementation/remote-runtime.md](../implementation/remote-runtime.md)                                     | 现行           | 远端运行时                             | archive/implementation/remote-runtime.md；核实后提炼至远端与 Worker 模块 |
| [validation/semi-b3-validation.md](../validation/semi-b3-validation.md)                                     | 验收与发布记录 | B3 remote unified workspace validation | archive/validation/semi-b3-validation.md                                 |
| [validation/semi-u6-validation.md](../validation/semi-u6-validation.md)                                     | 验收与发布记录 | U6b 主 Server 导航与列表验证           | archive/validation/semi-u6-validation.md                                 |

### 资源与工具（6）

| 文件                                                                                                                                | 类别     | 内容                         | 建议去向                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------- | ---------------------------- | ------------------------------------------------------------------------ |
| [implementation/2026-12-08-mcp-details-and-testing.md](../implementation/2026-12-08-mcp-details-and-testing.md)                     | 交付记录 | 规格 07 MCP 详情、测试与移除 | archive/implementation/2026-12-08-mcp-details-and-testing.md             |
| [implementation/2026-12-08-mcp-registration.md](../implementation/2026-12-08-mcp-registration.md)                                   | 交付记录 | 规格 07 MCP 登记与批量导入   | archive/implementation/2026-12-08-mcp-registration.md                    |
| [implementation/2026-12-08-skill-library.md](../implementation/2026-12-08-skill-library.md)                                         | 交付记录 | 规格 06 Skill 资源库         | archive/implementation/2026-12-08-skill-library.md                       |
| [implementation/2026-12-10-tool-schema-browser-and-groups.md](../implementation/2026-12-10-tool-schema-browser-and-groups.md)       | 交付记录 | 第二批 Agent 工具接口        | archive/implementation/2026-12-10-tool-schema-browser-and-groups.md      |
| [implementation/2026-12-10-tool-schema-memory-knowledge-cron.md](../implementation/2026-12-10-tool-schema-memory-knowledge-cron.md) | 交付记录 | 首批 Agent 工具 schema       | archive/implementation/2026-12-10-tool-schema-memory-knowledge-cron.md   |
| [implementation/resource-library.md](../implementation/resource-library.md)                                                         | 现行     | 全局 Skills/MCP 资源库       | archive/implementation/resource-library.md；核实后提炼至工具与资源库模块 |

### Cron（5）

| 文件                                                                                                                    | 类别     | 内容                                         | 建议去向                                                         |
| ----------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------- | ---------------------------------------------------------------- |
| [implementation/2026-12-09-cron-agent-management.md](../implementation/2026-12-09-cron-agent-management.md)             | 交付记录 | 2026-12-09 Agent 计划管理、Bash 提案与群绑定 | archive/implementation/2026-12-09-cron-agent-management.md       |
| [implementation/2026-12-09-cron-bash.md](../implementation/2026-12-09-cron-bash.md)                                     | 交付记录 | 2026-12-09 Bash 计划与通知                   | archive/implementation/2026-12-09-cron-bash.md                   |
| [implementation/2026-12-09-cron-knowledge-write-origin.md](../implementation/2026-12-09-cron-knowledge-write-origin.md) | 交付记录 | 2026-12-09 Cron 知识库写入来源               | archive/implementation/2026-12-09-cron-knowledge-write-origin.md |
| [implementation/2026-12-09-cron-one-time.md](../implementation/2026-12-09-cron-one-time.md)                             | 交付记录 | 2026-12-09 一次性会话提醒                    | archive/implementation/2026-12-09-cron-one-time.md               |
| [implementation/cron-runtime.md](../implementation/cron-runtime.md)                                                     | 现行     | 通用 Cron 运行时                             | archive/implementation/cron-runtime.md；核实后提炼至Cron 模块    |

### 群聊（10）

| 文件                                                                                                        | 类别     | 内容                              | 建议去向                                                             |
| ----------------------------------------------------------------------------------------------------------- | -------- | --------------------------------- | -------------------------------------------------------------------- |
| [implementation/2026-12-09-group-history.md](../implementation/2026-12-09-group-history.md)                 | 交付记录 | 2026-12-09 群上下文及历史查询     | archive/implementation/2026-12-09-group-history.md                   |
| [implementation/2026-12-09-group-interactions.md](../implementation/2026-12-09-group-interactions.md)       | 交付记录 | 2026-12-09 群交互与执行详情       | archive/implementation/2026-12-09-group-interactions.md              |
| [implementation/2026-12-09-group-member-identity.md](../implementation/2026-12-09-group-member-identity.md) | 交付记录 | 2026-12-09 群成员身份与管理       | archive/implementation/2026-12-09-group-member-identity.md           |
| [implementation/2026-12-09-group-path-references.md](../implementation/2026-12-09-group-path-references.md) | 交付记录 | 2026-12-09 群内文件与目录路径引用 | archive/implementation/2026-12-09-group-path-references.md           |
| [implementation/2026-12-09-group-publication.md](../implementation/2026-12-09-group-publication.md)         | 交付记录 | 2026-12-09 群发布及回执           | archive/implementation/2026-12-09-group-publication.md               |
| [implementation/2026-12-09-group-summaries.md](../implementation/2026-12-09-group-summaries.md)             | 交付记录 | 2026-12-09 群分派可选汇总         | archive/implementation/2026-12-09-group-summaries.md                 |
| [implementation/group-chat.md](../implementation/group-chat.md)                                             | 交付记录 | 群聊与助理协作实施                | archive/implementation/group-chat.md                                 |
| [implementation/group-collaboration.md](../implementation/group-collaboration.md)                           | 现行     | 群工具与助理分派                  | archive/implementation/group-collaboration.md；核实后提炼至群聊模块  |
| [implementation/group-desktop.md](../implementation/group-desktop.md)                                       | 交付记录 | Electron 群聊界面                 | archive/implementation/group-desktop.md                              |
| [product/2026-11-24-group-collaboration.md](../product/2026-11-24-group-collaboration.md)                   | 产品决策 | 群协作专项规格                    | archive/product/2026-11-24-group-collaboration.md；提炼至 decisions/ |

### 知识库（7）

| 文件                                                                                                                                | 类别     | 内容                              | 建议去向                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------------------- | ------------------------------------------------------------------------------- |
| [implementation/2026-12-09-knowledge-agent-search.md](../implementation/2026-12-09-knowledge-agent-search.md)                       | 交付记录 | 2026-12-09 Agent 知识库搜索与读取 | archive/implementation/2026-12-09-knowledge-agent-search.md                     |
| [implementation/2026-12-09-knowledge-agent-writes.md](../implementation/2026-12-09-knowledge-agent-writes.md)                       | 交付记录 | 2026-12-09 Agent 知识库写工具     | archive/implementation/2026-12-09-knowledge-agent-writes.md                     |
| [implementation/2026-12-09-knowledge-conversation-references.md](../implementation/2026-12-09-knowledge-conversation-references.md) | 交付记录 | 2026-12-09 知识库会话引用         | archive/implementation/2026-12-09-knowledge-conversation-references.md          |
| [implementation/2026-12-09-knowledge-history-trash.md](../implementation/2026-12-09-knowledge-history-trash.md)                     | 交付记录 | 2026-12-09 知识库版本与回收站     | archive/implementation/2026-12-09-knowledge-history-trash.md                    |
| [implementation/2026-12-09-knowledge-namespaces.md](../implementation/2026-12-09-knowledge-namespaces.md)                           | 交付记录 | 2026-12-09 知识库命名空间         | archive/implementation/2026-12-09-knowledge-namespaces.md                       |
| [implementation/2026-12-09-knowledge-reading-and-search.md](../implementation/2026-12-09-knowledge-reading-and-search.md)           | 交付记录 | 2026-12-09 知识库阅读与搜索       | archive/implementation/2026-12-09-knowledge-reading-and-search.md               |
| [implementation/knowledge-base.md](../implementation/knowledge-base.md)                                                             | 现行     | 执行设备全局知识库                | archive/implementation/knowledge-base.md；核实后提炼至modules/knowledge-base.md |

### 跨模块产品决定（9）

| 文件                                                                  | 类别     | 内容                            | 建议去向                                                   |
| --------------------------------------------------------------------- | -------- | ------------------------------- | ---------------------------------------------------------- |
| [product/decisions-2026-11-04.md](../product/decisions-2026-11-04.md) | 产品决策 | 2026-11-04 界面反馈与架构决定   | archive/product/decisions-2026-11-04.md；提炼至 decisions/ |
| [product/decisions-2026-11-05.md](../product/decisions-2026-11-05.md) | 产品决策 | 2026-11-05 协作与生命周期决定   | archive/product/decisions-2026-11-05.md；提炼至 decisions/ |
| [product/decisions-2026-11-09.md](../product/decisions-2026-11-09.md) | 产品决策 | 2026-11-09 需求补充与规则修订   | archive/product/decisions-2026-11-09.md；提炼至 decisions/ |
| [product/decisions-2026-11-10.md](../product/decisions-2026-11-10.md) | 产品决策 | 2026-11-10 产品决定             | archive/product/decisions-2026-11-10.md；提炼至 decisions/ |
| [product/decisions-2026-11-11.md](../product/decisions-2026-11-11.md) | 产品决策 | 2026-11-11 产品决定             | archive/product/decisions-2026-11-11.md；提炼至 decisions/ |
| [product/decisions-2026-11-12.md](../product/decisions-2026-11-12.md) | 产品决策 | 2026-11-12 产品决定             | archive/product/decisions-2026-11-12.md；提炼至 decisions/ |
| [product/decisions-2026-11-13.md](../product/decisions-2026-11-13.md) | 产品决策 | 产品决定补充（2026-11-13）      | archive/product/decisions-2026-11-13.md；提炼至 decisions/ |
| [product/decisions-2026-11-15.md](../product/decisions-2026-11-15.md) | 产品决策 | 产品决定补充（2026-11-15）      | archive/product/decisions-2026-11-15.md；提炼至 decisions/ |
| [product/decisions-2026-11-16.md](../product/decisions-2026-11-16.md) | 产品决策 | Electron 交付决定（2026-11-16） | archive/product/decisions-2026-11-16.md；提炼至 decisions/ |
