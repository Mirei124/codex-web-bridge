# 项目、文件与 Git 工作区

> 状态：现行 | 最后核对：2026-12-21
>
> 对应代码：`apps/web/src/workbench/features/projects`, `apps/server/src/runtime/projects`, `packages/runtime-core/src/project-contracts.ts`, `apps/web/src/workbench/layout`, `apps/server/src/runtime/workspaces/service.ts`, `apps/server/src/runtime/workspaces/api.ts`
>
> 历史记录：[project-workspace.md](../archive/implementation/project-workspace.md)

## 职责与行为

「未指定项目」是普通会话中没有 projectId 的集合，不创建占位项目，也不将已归档项目下的会话移入该集合。它和 Agent 分组均按当前设备的完整会话快照展示，不继承对话视图中隐藏的筛选。「无分组标签」仍指没有分组的项目。侧栏移除了仅跳回 welcome 的「工作台概览」，首次引导和新建普通会话保留。

项目编辑器按来源显示返回目标。远端项目进入编辑器时隐藏外层返回会话入口。项目新会话从标题栏「…」菜单选择「丢弃草稿」后回到该项目。

侧栏和项目里的会话列表通过所属 Agent 显示[当前头像](agent.md)，会话本身不另存头像副本。

会话工作区右边缘的纵向图标栏调用原有分栏模型，按所属会话打开工具标签。用户可将一个工具标签拆到另一个工具的上方或下方，保留左侧对话。

会话、项目与文件工作区复用 `PanelHeader` 组织标题和操作。项目创建和编辑共用响应式表单，按面板实际可用宽度切换列数。文件内容标题在工作区内渲染，拖动标签、切换分栏时仍随内容显示。

项目的默认目录用于之后创建的会话，修改默认值不会迁移已有任务。归档项目只改变常用列表。文件预览、路径选择、差异与提交历史按会话实际设备和目录读取。

项目行菜单以点击的项目为目标。创建会话使用该项目的目录，即使当前选中的是其他项目。重命名复用项目编辑表单。

项目可预选同设备的 Agent。创建或更新项目时，`defaultAgentId` 只接受本设备未归档的 Agent。更新时省略表示保留，传 `null` 清除默认值。旧项目不需要迁移，未传此字段的请求沿用原来的回执校验方式。新会话仍提交明确的 `agentId`，修改项目不会重新绑定已有会话。项目关联文档按[知识库固定范围](knowledge-base.md)查询，不按目录猜测。

会话布局由 [conversation-dock.ts](../../../apps/web/src/workbench/layout/conversation-dock.ts) 管理。文件、Git、历史和活动优先复用同一窗口的工作区分栏，首次打开时在会话右侧创建分栏。拖动分隔线只改变显示宽度。自动创建的文件树、Git、历史以及活动与审批面板记录所属会话。切换时将自动标签移出布局，避免空栏占位，返回后恢复工具及选中项。手动移动或移出窗口解除自动跟随，不共享跨任务固定状态。

## 边界与故障处理

目录、预览地址与路径引用必须标明所属设备。只读浏览未提供工作目录快照或 Git 写操作；读取期间作用域变化会使旧请求失效。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/workspaces/service.ts)、[api.ts](../../../apps/server/src/runtime/workspaces/api.ts)。路由包括 `/workspaces/:conversationId`、`/workspaces/:conversationId/tree`、`/workspaces/:conversationId/file`、`/workspaces/:conversationId/git/history`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 13–16、33 的回归入口包括[api.test.ts](../../../apps/server/src/runtime/workspaces/api.test.ts)、[api.test.ts](../../../apps/server/src/runtime/projects/api.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/workspace-contracts.ts)中的 `WorkspaceScope`、`WorkspaceTree`、`WorkspacePathSearch`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/workspace)进入。
