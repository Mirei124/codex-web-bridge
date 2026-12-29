# 远端执行设备与 Worker

> 状态：现行 | 最后核对：2026-12-30
>
> 对应代码：`apps/web/src/workbench/features/devices-page.tsx`, `apps/web/src/workbench/components/ui/detail-split.tsx`, `apps/web/src/workbench/components/ui/table.tsx`, `apps/web/src/workbench/features/devices/direct-form.tsx`, `apps/web/src/workbench/features/devices/host-form.tsx`, `apps/web/src/workbench/features/devices/install-page.tsx`, `apps/web/src/workbench/features/devices/lifecycle-dialog.tsx`, `apps/web/src/workbench/features/devices/device-history.tsx`, `apps/web/src/workbench/features/devices/workspace.tsx`, `apps/web/src/workbench/features/devices/client.ts`, `apps/web/src/workbench/features/devices/directory-picker.tsx`, `apps/web/src/workbench/features/devices/source-scope.ts`, `apps/web/src/workbench/features/engine-configurations/source-picker.tsx`, `apps/web/src/workbench/features/devices/workspace-model.ts`, `apps/web/src/workbench/features/agent-settings-directory.tsx`, `apps/server/src/runtime/remotes/service.ts`, `apps/server/src/runtime/groups/remote.ts`, `apps/server/src/runtime/groups/worker-api.ts`, `apps/server/src/runtime/remotes/api.ts`
>
> 历史记录：[remote-runtime.md](../archive/implementation/remote-runtime.md)

## 职责与行为

设备登记保存业务 API 地址与实例身份。已有 Worker 可直连，SSH 用于核对主机指纹、部署、启停和读取服务凭据。业务请求走登记的 HTTP(S) origin，SSH 不承载业务端口转发。设备清单的读取状态与连接状态分别维护。成功读取后，列表为空与搜索无匹配显示不同提示。

[设备页](../../../apps/web/src/workbench/features/devices-page.tsx)通过[共享详情布局](desktop.md)显示设备详情与工作区。打开完整工作区时，宽容器使用紧凑的设备列表，为远端页面留出空间。窄容器内工作区排在列表下方。设备名称列单行显示，完整名称保留在按钮文本、悬停提示和详情中。搜索仍按全名与地址匹配。内嵌计划也按自己的宽度排列。只调整布局不会切换设备实例或重建连接。

远端来源选择始终使用当前 Worker 的目标信息。[目录选择](../../../apps/web/src/workbench/features/devices/directory-picker.tsx)在请求前后核对设备、实例与连接状态，工作目录和 Skill 目录分别确认。[配置文件选择](../../../apps/web/src/workbench/features/engine-configurations/source-picker.tsx)按引擎与文件用途列举和确认文件。选择结果交回发起操作的页面，预览、导入与保存仍由该页面触发。主服务自身的选择入口见[工作台](desktop.md)。

[群聊资料](group.md#群知识引用与只读回执)按来源设备和接收设备区分。异机成员收到预览与本次投递的取回提示。主服务上的知识文档按稳定身份读取，不在 Worker 的知识库查找同名文件。旧消息保留原有投递和可见范围。

[Worker 路由](../../../apps/server/src/runtime/groups/worker-api.ts)在 `/group-workers/bindings/:bindingId` 下为来源设备提供 `attachment-sources`，接收设备通过 `attachment-fetches/:transferId/result` 收取结果。每个传输请求绑定设备、服务实例和群成员。主服务通过[远端服务](../../../apps/server/src/runtime/remotes/service.ts)分块读取，发送前等待该主机正在进行的操作完成，并检查原连接。读帧会推进位置，回执未知时放弃这次取回，不自动重发。

从群投递进入「到设备处理执行/授权」时，工作区定位到「群成员执行与授权」。从[待处理中心](conversations.md)进入具体请求时，如果当前窗口已聚焦同一来源、同一会话和同一请求的卡片，工作区保留该焦点和滚动位置，避免再跳回面板顶部。

设备页使用[设备客户端](../../../apps/web/src/workbench/features/devices/client.ts)协调同一主机的只读查询。首次手动打开工作区和从其他入口跳转时，若同一设备的状态、诊断或其他操作正在读取，先等待，再按原设备与实例读取快照。等待期间换页、选择其他设备或连接实例变化，旧请求不得切回或打开新目标。读取失败单独提示，不把只读等待视为命令回执丢失。读取工作区前后核对所属主服务、主机和实例，不因页面跳转自动连接、启动服务或重放写入。自动读取执行程序状态及引擎配置共用同一设备的只读通道，避免相互争用。用户显式发起的检测命令仍作为一次前台操作处理。

完整工作区刷新会先读快照，再读未按引擎过滤的[配置列表](../../../apps/server/src/runtime/engine-configuration/api.ts)。当前服务从[同一份绑定表](../../../apps/server/src/runtime/engine-configuration/scope.ts)为每份配置提供 `boundAgents`。如果列表非空、每条都有绑定信息且身份和引擎一致，可直接确定每位 Agent 的绑定，未出现在任何配置中的 Agent 未绑定。列表为空、缺少字段、配置重复或出现矛盾时，沿用逐个读取和校验，避免将信息缺失解释为解除绑定。完整刷新只在快照、配置及绑定全部有效后替换工作区，轮询间隔与服务接口不变。

在 [Agent 基本设置](agent.md) 保存资料或连接时，[设备客户端](../../../apps/web/src/workbench/features/devices/client.ts)核对来源、请求标识、操作类型、目标 Agent 和对应的资料或连接标识。如果写入已确认，后续刷新却失败，且原工作区仍未被替换，则只按回执更新该 Agent 的相关字段。资料包括名称、头像及版本，连接包括绑定和解绑。已读取的新工作区优先。缺失或不匹配的回执不能据此推断写入成功。

旧 Worker 可能返回包含启动提示的会话对象。[主服务代理](../../../apps/server/src/runtime/remotes/service.ts)在两种快照和会话操作结果中省略 `promptSnapshot`，[首发回执](../../../apps/server/src/runtime/remotes/conversation-options.ts)遵守同一规则。只处理会话对象，保留工具参数中的同名字段。按需查询指定尝试的轨迹仍可查看经过处理的提示预览。直接连接旧版服务仍受该版本行为约束。见[会话投影](conversations.md)。

[打开的远端会话](../../../apps/web/src/workbench/features/devices/conversation-pane.tsx)仍单独按设备、实例和 Agent 核对发送绑定。工作区刷新发现该 Agent 的绑定变化后，先禁用发送，等最新专用查询完成再决定能否恢复。保留输入，忽略过期回复。稳定轮询或其他 Agent 改绑不引发额外查询。

[设备表格](../../../apps/web/src/workbench/components/ui/table.tsx)按名称、业务地址或 SSH 主机筛选，可用端口区分同名设备。保留名称、业务地址、连接状态、可用引擎和运行任务五列，未读取到运行数时显示占位符。打开远端工作区后，宽窗侧列分行显示，空间不足时恢复可聚焦横滚的表格。详情标题和操作区按所在面板宽度分行，避免缩放时挤窄设备地址。收起详情后恢复列表焦点。远端 Agent 资料更新由 `updateAgentProfile` 指定目标设备和 Agent。重复请求返回原操作回执，不能假定回执会保留整份资料。客户端应重新读取该设备的快照。

Worker 的[会话和 Agent 模型设置](conversations.md#模型与推理的应用范围)经 `POST /remote-hosts/:hostId/runtime/conversation-execution-preferences` 转交目标实例。同一地址重新连接后须核对实例和原请求，不能把本机或另一设备的同名 Agent 当作目标。

[两步建群](group.md#两步建群)先准备所选 Worker 的群专属会话。主服务尚未提交时，Worker 上已有的空专属会话仍与普通会话隔离。重试时校验原绑定、协调服务、群、成员、Agent、会话和目录。不能将另一台设备的同名 Agent 当作原成员。

[Worker 绑定查询](../../../apps/server/src/runtime/groups/worker-api.ts)在 `GET /group-workers/bindings/:bindingId` 的响应中声明 `supportsGroupMentionAll: true`。[协调端](../../../apps/server/src/runtime/groups/remote.ts)在核对绑定时读取它。只有支持此能力的 Worker 上的群助理在新投递时才能获得 `canMentionAll`。旧 Worker 没有该字段，使用原有点名方式。这样旧版无需解析新增的工具上下文字段。

Worker 记下的[全员提及](group.md#全员提及)需要主服务确认。主服务对照原投递、会话、绑定和工具上下文，在写入公开消息时重新核对群助理身份。确认回执丢失后，重复导入沿用第一次发布或拒绝的结论。

从[群成员名片](group.md#成员名片与独立私聊)发起 Worker 私聊，工作台先同步原设备适配器的连接身份，再在其中建立独立草稿，避免首次打开设备工作区时清空新草稿。[设备路由](../../../apps/web/src/workbench/navigation/routes.ts)只携带设备、实例和 `remoteDraftId`，没有消息正文或工作目录。[远端工作区](../../../apps/web/src/workbench/features/devices/workspace-model.ts)核对目标实例和草稿后打开首发页。此入口不会让主服务代替原 Worker 创建会话。

新会话首次发送前输入 `@` 时，[首发目录查询](conversations.md#首发目录授权)走 `GET /remote-hosts/:id/runtime/conversation-start-paths`。[主服务](../../../apps/server/src/runtime/remotes/service.ts)用当前实例的目录选择回执解析工作目录。请求不接受客户端额外指定的远端路径。返回时核对目录回执、会话标识和实际目录，设备实例更换后不能沿用旧选择。

[远端首发适配](../../../apps/web/src/workbench/features/quick-conversation/remote.ts)按本次操作的设备、实例、请求、动作和目标检查明确拒绝回执。远端操作记录已经绑定了原来的提交内容。带路径的首发被明确拒绝后，保留当前文字和图片，清空路径，换用新的草稿、会话、执行和图片上传标识，由用户重新选取路径并提交。不能只根据 HTTP 状态码判断远端已拒绝。结果未知时保持原请求身份，核对回执。

远端会话选择框按 Agent 分组选项。项目页中的「未指定项目」只列本设备的普通会话，从此新建不会继承当前项目。普通和项目首发共用[新会话设置](conversations.md)。[远端工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)让设备详情整体滚动，避免短窗内目录、Agent 和错误提示被挤进狭小的内层滚动区。

## 远端原生 CLI 会话

[传输路由](../../../apps/server/src/runtime/native-sessions/transport-api.ts)位于 `/remote-hosts/:id/runtime/native-sessions`。用 `GET` 读取其 `/capabilities` 子路径，取得协议版本、执行设备、运行实例和当前连接的 `connectionId`。在线操作用 `POST` 提交 `{ connectionId, request }`。连接更换后须重新探测和核对，不能拿旧连接上的目录选择、发现结果或待发送请求直接写入。

[远端服务](../../../apps/server/src/runtime/remotes/service.ts)不把旧 Worker 的能力缺失解释为空列表。设备不支持、离线、实例变化、写入结果未知分别处理。不从主服务查找同名原生 ID。出现失联或迟到回执，先查[原请求的结果](native-sessions.md#原生会话协议)。

主服务的[离线目录](../../../packages/storage/src/native-sessions.ts)只保留已关联的条目，可含原生标题与最近一次核实的活动时间。请求 `directory` 时传 `includeActivity: true` 可更新或清除时间。未请求时间的常规刷新只在同一登记、设备、实例和原生关联仍匹配时沿用旧时间。由首句生成的显示标题在保存前去除，正文由执行设备保存。[在线列表与项目移动](native-sessions.md#新建与导航)使用所选 Worker 的目录和项目。冷启动读取 `GET /remote-hosts/:id/runtime/native-sessions/directory`，可带 `instanceId`。打开过的正文只留在当前窗口内存，重启后须重新连接执行设备才能读取。

## 远端 Agent 管理

从远端工作区进入左栏「Agent 设置」时，按设备和实例定位远端工作区的管理视图。主服务与 Worker 共用 [Agent 设置页](../../../apps/web/src/workbench/features/agent-settings-directory.tsx)，可在「Agent 配置」和「引擎配置」间切换。远端详情与连接列表都从当前设备读取，读写仍走各自客户端。相同的 Agent ID 不能作为跨设备定位依据。会话工具栏不常驻配置动作，保留首次创建与异常修复入口。

## 边界与故障处理

所有写操作都要明确目标设备；收到响应前失联须保留请求身份，重连后核对。移除登记、停止远端进程、远端离线是不同事件。项目选择已登记设备上的目录。浏览器人工接管留在宿主机器。

项目的默认 Agent 和知识库的固定范围都以 Worker 的设备内标识为准。项目创建和更新仍使用远端目录选择结果。主服务检查按范围返回的文档来源，发现不匹配时报告设备版本问题，不把未筛选的结果当作项目文档。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/remotes/service.ts)、[api.ts](../../../apps/server/src/runtime/remotes/api.ts)。路由包括 `/remote-hosts`、`/remote-hosts/direct`、`/remote-hosts/:id/stop-preview`、`/remote-hosts/:id/registration`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 20、59 的回归入口包括[direct.test.ts](../../../apps/server/src/runtime/remotes/direct.test.ts)、[runtime.test.ts](../../../apps/server/src/runtime/remotes/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/remote-contracts.ts)中的 `RemoteHostInput`、`SshRemoteHost`、`DirectRemoteHost`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/devices)进入。

Server 安装与 SSH 传输接受新版三文件目录和完整的旧版五文件目录。选择时核对格式版本、清单与逐文件摘要，复制后按原目录的文件集合复验。[安装预览](../../../apps/web/src/workbench/features/devices/install-page.tsx)按来源文件清单显示实际文件数。设备页安装前通过[环境探测](../../../apps/web/src/workbench/features/devices/bootstrap-probe.tsx)核对 SSH 指纹和 Linux x64 平台。确认上传只复制文件，启动和连接分别由用户触发。上传结果未确认时先读取原安装回执，核对目标文件不会重传。
