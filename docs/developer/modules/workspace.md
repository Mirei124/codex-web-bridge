# 项目、文件与 Git 工作区

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/web/src/workbench/features/projects`, `apps/server/src/runtime/projects`, `packages/runtime-core/src/project-contracts.ts`, `apps/web/src/workbench/layout`, `apps/web/src/workbench/features/workspace`, `apps/web/src/workbench/features/devices/workspace-pane.tsx`, `apps/server/src/runtime/workspaces/service.ts`, `apps/server/src/runtime/workspaces/api.ts`
>
> 历史记录：[project-workspace.md](../archive/implementation/project-workspace.md)

## 职责与行为

「未指定项目」是普通会话中没有 projectId 的集合，不创建占位项目，也不将已归档项目下的会话移入该集合。此组独立于项目分组、归档状态和其他视图的筛选。组标题右侧的加号创建无项目的普通会话。「无分组标签」仍指没有分组的项目。Agent 分组的筛选和计数见[工作台导航](desktop.md)。

[项目概览与编辑器](../../../apps/web/src/workbench/features/projects/page.tsx)由主服务和 Worker 共用。主服务概览显示「主 Server」，避免把执行设备与浏览器所在的机器混淆。Worker 显示所选设备名。[设备项目列表](../../../apps/web/src/workbench/features/projects/remote-page.tsx)可独立滚动，筛选隐藏当前项目不会关闭详情。编辑器按来源显示左上角的返回目标，远端项目进入编辑器时隐藏外层返回会话入口。项目新会话从标题栏「…」菜单选择「丢弃草稿」后回到该项目。

侧栏和项目里的会话列表通过所属 Agent 显示[当前头像](agent.md)，会话本身不另存头像副本。

会话工作区右边缘的纵向图标栏调用原有分栏模型，按所属会话打开工具标签。用户可将一个工具标签拆到另一个工具的上方或下方，保留左侧对话。

会话、项目与文件工作区复用 `PanelHeader` 组织标题和操作。项目创建和编辑共用响应式表单，按面板实际可用宽度切换列数。文件内容标题在工作区内渲染，拖动标签、切换分栏时仍随内容显示。

项目的默认目录用于之后创建的会话，修改默认值不会迁移已有任务。归档项目只改变常用列表。文件预览、路径选择、差异与提交历史按会话实际设备和目录读取。

项目行菜单以点击的项目为目标。创建会话使用该项目的目录，即使当前选中的是其他项目。重命名复用项目编辑表单。

主服务和 Worker 从项目进入[首发页](../../../apps/web/src/workbench/features/quick-conversation/page.tsx)，在各自设备内按项目保留未提交的草稿。再次进入时，[首发客户端](../../../apps/web/src/workbench/features/quick-conversation/client.ts)保留已选 Agent 和显式选择的目录。若草稿空闲且没有待核对的请求，项目默认目录可随项目更新。已归档项目不再创建新草稿，已有未完成的草稿仍可打开。

项目可预选同设备的 Agent。创建或更新项目时，`defaultAgentId` 只接受本设备未归档的 Agent。更新时省略表示保留，传 `null` 清除默认值。旧项目不需要迁移，未传此字段的请求沿用原来的回执校验方式。新会话仍提交明确的 `agentId`，修改项目不会重新绑定已有会话。项目关联文档按[知识库固定范围](knowledge-base.md)查询，不按目录猜测。

会话布局由 [conversation-dock.ts](../../../apps/web/src/workbench/layout/conversation-dock.ts) 管理。[功能页](desktop.md)共用顶部标签栏。主窗口的原生浏览器在已有手动分栏时临时放大所属分栏，离开后恢复，避免网页盖住旁边的内容。文件、Git、历史和活动优先复用同一窗口的工作区分栏，首次打开时在会话右侧创建分栏。拖动分隔线只改变显示宽度。自动创建的文件树、Git、历史以及活动与审批面板记录所属会话。切换时将自动标签移出布局，避免空栏占位，返回后恢复工具及选中项。手动移动或移出窗口解除自动跟随，不共享跨任务固定状态。

[原生 CLI 会话](native-sessions.md#原生工作区)复用文件和 Git 读取，不占用托管会话。它的工作目录来自原生关联，Git 固定为当前目录范围。下文中可切换「仅会话目录」的选项适用于普通 Agent 会话。

## 标签和读取范围

[标签视图](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)根据当前窗口活动分栏的选中标签决定右侧工具的目标。已经打开的同一工具优先选回原标签。当前选中的是自动工具时，再次点击对应图标关闭该标签。固定文件按会话与路径识别，拥有独立预览，不跟着文件列表的下一次选择改变。

[主服务](../../../apps/web/src/workbench/features/workspace/primary-dock-pane.tsx)和 [Worker](../../../apps/web/src/workbench/features/devices/workspace-pane.tsx)各自提供设备和会话来源，再交给同一份[工作区内容](../../../apps/web/src/workbench/features/workspace/content.tsx)。活动记录按会话的 Agent 筛选，审批按会话筛选。生产入口使用上面的标签视图。检查单个面板内容后，还要从[会话分栏](../../../apps/web/src/workbench/layout/conversation-dock-view.tsx)复验真实工具栏、分栏恢复和独立窗口。

[读取客户端](../../../apps/web/src/workbench/features/workspace/client.ts)在读取时携带当前工作区范围。文件名筛选只检查当前目录已加载的条目，点号文件按用户选择显示。文件预览与 Git 差异按原文渲染，避免文件里的 HTML 在工作台执行。Git 和历史的「仅会话目录」选项决定当前视图按会话目录还是整个仓库读取。

单击读取文件，双击固定文件标签。目录内容仍可用时，读取提示放在列表下方，避免两次点击之间条目移动。文件名、提交标题和[引用目标](../../../apps/web/src/workbench/features/path-references/tree-choice.tsx)受面板宽度约束，原文与差异各自滚动。选择目标仍使用完整标识，显示名称可能重复。

## 边界与故障处理

[首发路径引用](conversations.md#首发目录授权)和已有会话共用[名称搜索](../../../apps/server/src/runtime/workspaces/files.ts)。空查询只列当前层，有关键词时按相对路径匹配并搜索子目录。查询词中有以点开头的路径段时可查隐藏项，仍排除 `.git` 和符号链接。至多扫描 10,000 项，返回最多 40 个结果。达到截断条件时返回 `partial`。

目录、预览地址与路径引用必须标明所属设备。只读浏览未提供工作目录快照或 Git 写操作；读取期间作用域变化会使旧请求失效。

## 接口与验证

[项目接口](../../../apps/server/src/runtime/projects/api.ts)通过 `POST /projects` 创建、`POST /projects/:id` 编辑或归档。保存时以 `requestId` 标识操作，编辑带上 `expectedRevision`。版本冲突保留草稿供比较，结果未知时按 `GET /projects/operations/:requestId` 核对原请求。

[会话项目菜单](../../../apps/web/src/workbench/features/projects/conversation-project-menu.tsx)调用 [`POST /conversations/:id/project`](../../../apps/server/src/runtime/api.ts)，以会话的 `projectRevision` 校验归属版本。传同设备未归档的项目 ID 移入，传 `null` 移出。操作仅改变普通会话的项目归属，保留工作目录、Agent、原生线程、执行和计划。核对结果时重新读取原设备的会话。

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/workspaces/service.ts)、[api.ts](../../../apps/server/src/runtime/workspaces/api.ts)。路由包括 `/workspaces/:conversationId`、`/workspaces/:conversationId/tree`、`/workspaces/:conversationId/file`、`/workspaces/:conversationId/git/history`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 13–16、33 的回归入口包括[api.test.ts](../../../apps/server/src/runtime/workspaces/api.test.ts)、[api.test.ts](../../../apps/server/src/runtime/projects/api.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/workspace-contracts.ts)中的 `WorkspaceScope`、`WorkspaceTree`、`WorkspacePathSearch`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/workspace)进入。
