# Skills 与 MCP 资源库

> 状态：现行 | 最后核对：2026-12-22
>
> 对应代码：`apps/web/src/workbench/features/resources-page.tsx`, `apps/web/src/workbench/features/resources/editor.tsx`, `apps/web/src/workbench/features/resources/client.ts`, `apps/server/src/runtime/resources/service.ts`, `apps/server/src/runtime/resources/api.ts`
>
> 历史记录：[resource-library.md](../archive/implementation/resource-library.md)

## 职责与行为

资源导航聚合类型切换、登记入口和登记列表，正文显示所选资源及操作。导航与详情使用共享管理布局，空列表仍可登记资源。列表只筛选已读取的资源。已登记资源默认打开只读详情，编辑草稿、冲突及回执未知的核对路径优先。MCP 摘要沿用现有脱敏字段。

[资源编辑表单](../../../apps/web/src/workbench/features/resources/editor.tsx)保留供读屏使用的「资源配置」分组名称。该隐藏标题以所属字段组为定位参照，避免远端工作区中已滚出视口的标题撑高整个文档。核对低高度窗口时，分开检查窗口文档和工作区内部的滚动。

[资源客户端](../../../apps/web/src/workbench/features/resources/client.ts)分别记录 Skill 和 MCP 列表是否已成功读取。某一类读取失败时保留这一类已有条目，不清空另一类。首次读取尚未完成或失败时，不能根据初始空数组推断设备没有登记资源。已读列表有内容但筛选结果为空时显示「没有匹配的登记」。

设备级资源库登记 Skill 原目录和 MCP 配置；每个 Agent 显式选择启用项。Skill 原目录的修改在下一次新执行准备资源时生效。安全重试沿用原有快照，避免同一次执行混用两版工具。

资源库按 Skills 和 MCP 分类显示列表和登记入口，切换类型不改变 Agent 的启用项。MCP 导入操作只在 MCP 分类中显示。

## 边界与故障处理

MCP 的导入预览、确认、连接测试和为 Agent 启用是独立操作。名称冲突要求处理现有资源。调用方使用登记身份，不把私有 MCP 定义当作列表展示数据。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/resources/service.ts)、[api.ts](../../../apps/server/src/runtime/resources/api.ts)。路由包括 `/resources/skills`、`/resources/mcp`、`/resources/mcp-imports/preview`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 05–07 的回归入口包括[skill-stage.test.ts](../../../apps/server/src/runtime/resources/skill-stage.test.ts)、[mcp-store.test.ts](../../../apps/server/src/runtime/resources/mcp-store.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/resource-contracts.ts)中的 `McpResourceSummary`、`SkillResourceSummary`、`SkillSourceInspection`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/resources)进入。
