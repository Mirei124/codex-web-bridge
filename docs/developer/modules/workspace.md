# 项目、文件与 Git 工作区

> 状态：现行 | 最后核对：2026-12-17
>
> 对应代码：`apps/web/src/workbench/layout`, `apps/server/src/runtime/workspaces/service.ts`, `apps/server/src/runtime/workspaces/api.ts`
>
> 历史记录：[project-workspace.md](../archive/implementation/project-workspace.md)

## 职责与行为

项目的默认目录用于之后创建的会话，修改默认值不会迁移已有任务。归档项目只改变常用列表。文件预览、路径选择、差异与提交历史按会话实际设备和目录读取。

项目行菜单以点击的项目为目标。创建会话使用该项目的目录，即使当前选中的是其他项目。重命名复用项目编辑表单。

会话布局由 [conversation-dock.ts](../../../apps/web/src/workbench/layout/conversation-dock.ts) 管理。文件、Git、历史和活动优先复用同一窗口的工作区分栏，首次打开时在会话右侧创建分栏。拖动分隔线只改变显示宽度。

## 边界与故障处理

目录、预览地址与路径引用必须标明所属设备。只读浏览未提供工作目录快照或 Git 写操作；读取期间作用域变化会使旧请求失效。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/workspaces/service.ts)、[api.ts](../../../apps/server/src/runtime/workspaces/api.ts)。路由包括 `/workspaces/:conversationId`、`/workspaces/:conversationId/tree`、`/workspaces/:conversationId/file`、`/workspaces/:conversationId/git/history`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 13–16、33 的回归入口包括[api.test.ts](../../../apps/server/src/runtime/workspaces/api.test.ts)、[api.test.ts](../../../apps/server/src/runtime/projects/api.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/workspace-contracts.ts)中的 `WorkspaceScope`、`WorkspaceTree`、`WorkspacePathSearch`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/workspace)进入。
