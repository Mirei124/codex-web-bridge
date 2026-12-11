# 1a 共享配置编辑 · 规格 02

对应[确认规格 02](../product/2026-11-24-confirmed-workbench.md)和[交付工单 1a](2026-11-24-workbench-delivery.md)。

- [x] 从执行 Server 列出配置当前绑定的 Agent。更新共享配置时核对已查看的范围和原修订。
- [x] 在执行 Server 内继承原私密地址和认证，复制配置并仅绑定选定 Agent。沿用只读核对流程。
- [x] 贯通主 Server、远端、Electron 与 Dashboard 的固定操作入口，验证双 Agent 共用、绑定冲突与未知结果。
- [x] 查阅规格 46 的当前 CLI 诊断功能，记录后续差距。

## 操作和边界

从 Agent 连接设置点击「编辑已绑定配置」时预选该 Agent，也可在全局或远端引擎配置中显式选择目标。编辑器列出更新共享项将影响的 Agent；选择「更新共享配置」时将该列表送给执行 Server 核对。选择「复制并仅绑定此 Agent」时复用当前草稿，以新配置 UUID 标识本次复制。私有 vault 内继承留空的原地址和认证，SQLite 在目标 Agent 仍绑定原配置时才换绑。

绑定在副本落盘后写入。若第二步发生故障，公开配置列表仍可按原 UUID 查看副本和当前绑定，界面保留未确认编辑并提示核对。自动化故障注入验证此时原绑定有效、可读到未绑定的新副本、凭据保持私有。既有低层调用保留原参数，工作台对缺少绑定范围的旧 Server 显示重新读取或更新提示。

## 验证

Web 44、Server 65、Workbench Host 12、Dashboard 34 用例通过。测试涵盖两 Agent 共用原配置、范围变化拒绝、复制并独立编辑、目标换绑冲突、绑定写入故障后只读核对，以及实际本地 HTTP 的远端 worker 转发。相关 TypeScript 检查和任务文件 Prettier 检查通过。独立 Electron 和 Dashboard 当前发布包尚未复验此模块。

## 后续子项

规格 46 当前在 Server 启动时用 `resolveCodexExecutable`、`resolveClaudeExecutable` 解析 CLI，支持启动参数 `--codex`、`--claude` 指定绝对路径。运行时 snapshot 有 `available` 和能力字段。设备详情的重新检测、实际路径和版本，以及独立展示模型测试结果尚待实现或复验。本次范围为共享配置字段编辑，既有 ChatGPT 登录重新导入流程仍属登录修复子项。
