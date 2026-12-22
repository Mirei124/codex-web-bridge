# 远端执行设备与 Worker

> 状态：现行 | 最后核对：2026-12-22
>
> 对应代码：`apps/web/src/workbench/features/devices-page.tsx`, `apps/web/src/workbench/components/ui/detail-split.tsx`, `apps/web/src/workbench/features/devices/workspace.tsx`, `apps/web/src/workbench/features/devices/client.ts`, `apps/web/src/workbench/features/devices/directory-picker.tsx`, `apps/web/src/workbench/features/devices/source-scope.ts`, `apps/web/src/workbench/features/engine-configurations/source-picker.tsx`, `apps/web/src/workbench/features/devices/workspace-model.ts`, `apps/web/src/workbench/features/agent-settings-directory.tsx`, `apps/server/src/runtime/remotes/service.ts`, `apps/server/src/runtime/remotes/api.ts`
>
> 历史记录：[remote-runtime.md](../archive/implementation/remote-runtime.md)

## 职责与行为

设备登记保存业务 API 地址与实例身份。已有 Worker 可直连，SSH 用于核对主机指纹、部署、启停和读取服务凭据。业务请求走登记的 HTTP(S) origin，SSH 不承载业务端口转发。设备清单的读取状态与连接状态分别维护。成功读取后，列表为空与搜索无匹配显示不同提示。

[设备页](../../../apps/web/src/workbench/features/devices-page.tsx)通过[共享详情布局](desktop.md)显示设备详情与工作区。打开完整工作区时，宽容器使用紧凑的设备列表，为远端页面留出空间。窄容器内工作区排在列表下方。设备名称列单行显示，完整名称保留在按钮文本、悬停提示和详情中。搜索仍按全名与地址匹配。内嵌计划也按自己的宽度排列。只调整布局不会切换设备实例或重建连接。

远端来源选择始终使用当前 Worker 的目标信息。[目录选择](../../../apps/web/src/workbench/features/devices/directory-picker.tsx)在请求前后核对设备、实例与连接状态，工作目录和 Skill 目录分别确认。[配置文件选择](../../../apps/web/src/workbench/features/engine-configurations/source-picker.tsx)按引擎与文件用途列举和确认文件。选择结果交回发起操作的页面，预览、导入与保存仍由该页面触发。主服务自身的选择入口见[工作台](desktop.md)。

从群投递进入「到设备处理执行/授权」时，工作区定位到「群成员执行与授权」。从[待处理中心](conversations.md)进入具体请求时，如果当前窗口已聚焦同一来源、同一会话和同一请求的卡片，工作区保留该焦点和滚动位置，避免再跳回面板顶部。

打开远端工作区时，宽窗侧列分行显示名称、业务地址及状态信息，窄窗恢复上下排列。设备列表按名称或地址筛选，可用引擎来自已读取的设备快照。设备表格和计划页共用 `DetailSplit` 及 `DetailPane`，详情可关闭，窄窗按上下排列。远端 Agent 资料更新由 `updateAgentProfile` 指定目标设备和 Agent。重复请求返回原操作回执，不能假定回执会保留整份资料。客户端应重新读取该设备的快照。

Worker 的[会话和 Agent 模型设置](conversations.md#模型与推理的应用范围)经 `POST /remote-hosts/:hostId/runtime/conversation-execution-preferences` 转交目标实例。同一地址重新连接后须核对实例和原请求，不能把本机或另一设备的同名 Agent 当作目标。

远端会话选择框按 Agent 分组选项。项目页中的「未指定项目」只列本设备的普通会话，从此新建不会继承当前项目。普通和项目首发共用[新会话设置](conversations.md)。[远端工作区](../../../apps/web/src/workbench/features/devices/workspace.css)让设备详情整体滚动，避免短窗内目录、Agent 和错误提示被挤进狭小的内层滚动区。

## 远端 Agent 管理

从远端工作区进入左栏「Agent 设置」时，按设备和实例定位远端工作区的管理视图。主服务与 Worker 共用目录组件，读写仍走各自客户端。相同的 Agent ID 不能作为跨设备定位依据。会话工具栏不常驻配置动作，保留首次创建与异常修复入口。

## 边界与故障处理

所有写操作都要明确目标设备；收到响应前失联须保留请求身份，重连后核对。移除登记、停止远端进程、远端离线是不同事件。项目选择已登记设备上的目录。浏览器人工接管留在宿主机器。

项目的默认 Agent 和知识库的固定范围都以 Worker 的设备内标识为准。项目创建和更新仍使用远端目录选择结果。主服务检查按范围返回的文档来源，发现不匹配时报告设备版本问题，不把未筛选的结果当作项目文档。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/remotes/service.ts)、[api.ts](../../../apps/server/src/runtime/remotes/api.ts)。路由包括 `/remote-hosts`、`/remote-hosts/direct`、`/remote-hosts/:id/stop-preview`、`/remote-hosts/:id/registration`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 20、59 的回归入口包括[direct.test.ts](../../../apps/server/src/runtime/remotes/direct.test.ts)、[runtime.test.ts](../../../apps/server/src/runtime/remotes/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/remote-contracts.ts)中的 `RemoteHostInput`、`SshRemoteHost`、`DirectRemoteHost`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/devices)进入。

Server 安装与 SSH 传输接受新版三文件目录和完整的旧版五文件目录。选择时核对格式版本、清单与逐文件摘要，复制后按原目录的文件集合复验。
