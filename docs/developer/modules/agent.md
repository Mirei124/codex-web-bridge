# Agent 配置与记忆

> 状态：现行 | 最后核对：2026-12-28
>
> 对应代码：`apps/web/src/workbench/features/agent-configuration.tsx`, `apps/web/src/workbench/features/agent-documents`, `apps/web/src/workbench/features/agent-profile.tsx`, `apps/web/src/workbench/features/agent-resources.tsx`, `apps/web/src/workbench/features/create-forms.tsx`, `packages/runtime-core/src/execution-preferences.ts`, `apps/server/src/runtime/execution-preferences/service.ts`, `packages/runtime-core/src/agent-profile.ts`, `apps/server/src/runtime/api.ts`, `apps/server/src/runtime/agent-files.ts`, `apps/server/src/runtime/agent-memory.ts`, `apps/server/src/runtime/agent-document-service.ts`, `packages/storage/src/runtime.ts`
>
> 历史记录：[agent-configuration.md](../archive/implementation/agent-configuration.md)

## 职责与行为

内置头像沿用 `agentAvatarAnimals` 中的字符作为存储和传输标识。工作台按标识显示随应用打包的 [OpenMoji](https://openmoji.org/) SVG（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)），无须迁移已有资料。自定义图片仍走原有 PNG 校验，内置图标不开放用户 SVG 上传。[头像上传](../../../apps/web/src/workbench/features/agent-profile.tsx)也供[群资料](group.md#群资料与创建回执)复用。选择本地 PNG、JPEG 或 WebP 图片后，在控件所属窗口中居中裁剪为 64×64 的 PNG。两个入口各自处理恢复默认值的含义。

新建和详情共用 [AgentAvatarPicker](../../../apps/web/src/workbench/features/agent-profile.tsx)。上方预览当前选择，下方首项按名称生成首字头像，其后是八张动物图。Electron 与 Dashboard 都在[默认设置的「关于」](../../../apps/web/src/workbench/features/preferences/page.tsx)展示来源和许可链接。首字随名称变化，无需保存图片。在[创建表单](../../../apps/web/src/workbench/features/create-forms.tsx)中选择首字会清除可选的 `AgentSetupInput.avatar`，在详情保存时则用 `avatar: null` 清除原头像。主服务与 Worker 采用同一套 `isAgentAvatar` 校验。

[Agent 设置](../../../apps/web/src/workbench/features/agent-settings-directory.tsx)复用资源库的列表与详情布局。「Agent 配置」切换当前设备的 Agent，在正文中直接编辑选中项。「引擎配置」复用设备对应的连接管理界面。两类设置共用工作区中的一个标签。侧栏首行切换分类，左右方向键移动焦点，Enter 或空格确认选择。鼠标切换后焦点留在新分类，下一步可以直接用方向键。分类切换时只检查一次未保存的修改。

Agent 设置、引擎配置和资源库共用 `ManagementLayout`、`ManagementNavigation` 与 `ManagementContent`。分栏内按容器宽度排列导航及表单，名称、头像和连接选择共用「保存更改」。文档和工具各自保存。[Agent 详情](../../../apps/web/src/workbench/features/agent-configuration.tsx)在列表旁用按内容占宽的横向标签切换基本设置、提示词与记忆、Skills 与 MCP。宽度不足时仅分类栏横向滚动，键盘聚焦的标签随之进入可视区。归档时标题下方同时展示警告图标和「此 Agent 已归档。」提示，恢复后移除。独立详情用 [ManagementTabs](../../../apps/web/src/workbench/components/ui/management.tsx) 同步导航方向和键盘操作，宽栏上下切换，窄栏左右切换。容器宽高改变时，只将标签页中仍持有焦点的控件滚到就近的可见位置，保留编辑选区与未保存内容。焦点在面板外时不移动。

[创建](../../../apps/web/src/workbench/features/create-forms.tsx)与[配置](../../../apps/web/src/workbench/features/agent-configuration.tsx)都区分执行设备。主服务从[工作台路由](../../../apps/web/src/workbench/workbench-content.tsx)传入客户端，Worker 从[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)传入当前来源的适配器。不能仅用 Agent ID 区分不同设备。首次创建和常规新建共用一张表单，只设置名称、执行引擎、头像、连接和默认 Agent。新建时可先不绑定连接，未绑定时不能发送消息。提示词、记忆及工具选择统一在创建后的 Agent 详情维护，创建表单无需读取资源目录。创建回执丢失后按原请求核对，不能重复创建。

创建时的[默认工具选择](resources.md#创建时的选择)在执行设备计算。[创建服务](../../../apps/server/src/runtime/service.ts)在 `POST /agent-setups` 和 `POST /agents` 共用默认规则。前者显式提供 `resourceIds` 时保留原选择，包括空数组。后者仍只返回 Agent。初始清单和 Agent 由[同一存储事务](../../../packages/storage/src/runtime.ts)写入，原请求的 `intent` 不混入计算出的清单。重读创建回执不触发重新选择。创建完成或只读核对确认成功时，[创建表单](../../../apps/web/src/workbench/features/create-forms.tsx)按请求显示一次[工具提示](ipc.md#请求与返回)。Worker 由[远端回执校验](../../../apps/server/src/runtime/remotes/agent-setup-reply.ts)检查并提取跳过数量和超限类别，提示不传递工具配置或本地路径。

Agent 固定执行引擎，提示词及记忆文件保存在执行设备上，独立于项目目录。首发时冻结该会话的启动提示词。暂停控制后续执行，归档用于整理身份。配置文件外改后保存须检测冲突。

Agent 的 `executionPreferences` 独立于姓名、头像及绑定连接。旧记录缺少此字段时沿用连接配置。工作台可从首发或已有会话的设置菜单写入，[应用范围与版本规则](conversations.md#模型与推理的应用范围)由所属执行设备落实。

基本设置只提交改动项。资料和连接分两次写入，先保存资料，成功后才绑定连接。已保存的资料不会因绑定失败而回滚，重试只处理仍有改动的字段。全部改动确认后才触发一次「Agent 设置已保存。」通知。连接的读取和选择分别走 [GET 与 POST](../../../packages/workbench-host/src/api-client.ts) `/agents/:id/engine-configuration`，解绑提交 `configurationId: null`。右上角的刷新用于重新读取，不提交编辑。主服务的连接草稿按实例和 Agent 隔离。Worker 由[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)固定目标，在写入结果未确认时保留原 Agent 和提交值。只读核对匹配当前实例、原 Agent 和目标连接后才清除相应草稿。

资料更新走 `POST /agents/:id/profile`。客户端提交 `expectedRevision`、名称和头像。头像可以是内置动物、最大 64×64 的 PNG 数据或空值，空值恢复名称首字。遇到其他客户端已提交的不同版本，服务返回 409。改名不更换 Agent ID、引擎、会话归属或记忆目录。

[资料草稿](../../../apps/web/src/workbench/features/agent-profile-drafts.ts)由工作台客户端保存在内存中，同时保留开始编辑时的版本。主服务按实例和 Agent 区分，Worker 还按[设备和远端实例](../../../apps/web/src/workbench/features/devices/source-scope.ts)区分。离开详情、管理资源库或切换设备再返回时恢复名称与头像。发现更新版本时保留脏草稿并禁止覆盖，点「采用最新资料」才丢弃修改。成功保存后以服务返回的版本为准。刷新或退出不会持久化草稿。

## 边界与故障处理

[文档草稿](../../../apps/web/src/workbench/features/agent-documents/client.ts)按 Agent 和文件区分。读取最新文件时保留本地改动，发生冲突后先比较再决定采用文件或保留草稿。保留草稿后还需显式保存。原提交结果未确认时先只读核对，不自动重发。[工具清单](../../../apps/web/src/workbench/features/agent-resources.tsx)保存后适用于该 Agent 后续执行，进行中的回合沿用启动时的工具。在「Skills 与 MCP」中，右上角的刷新只用于工具，连接刷新只在「基本设置」出现。工具登记从功能栏的「资源库」进入。带有未保存的工具选择进入资源库时，[离开检查](../../../apps/web/src/workbench/features/agent-detail-leave.ts)会确认是否放弃这部分改动。

### 背景、写入与撤销

普通真人私聊按执行设备和 Agent 单独设置。长期记忆（memory）和近期摘录（recent）均默认关闭。[设置解析](../../../packages/runtime-core/src/contracts.ts)兼容旧两项 JSON。可选的 proactive 缺省为关，须同时启用长期记忆才生效。群、系统与计划任务不取得工具写入资格。

- 长期记忆最多取文件开头 8000 个 UTF-16 码元，避免截断代理对。近期摘录最多取同 Agent、项目和目录下其他私聊已完成的最近 3 轮，标题最多 120 字，输入和输出各最多 600 字。未在额度内的结论可能遗漏。若合计超过 100 万个 UTF-16 码元，依次尝试仅保留参考资料、仅保留主动整理提示，再不合适则省略背景，首次组装后随执行冻结，重试不重读。
- 有正文的私聊才提供 remember。关闭主动整理时按明确交办使用。开启后由本轮 Agent 判断是否应记录明确的长期偏好、稳定结论或更正，无需另起模型调用。发送给引擎的内容依次为原消息、主动整理提示和参考资料。应用指引排除临时要求、秘密、转述和猜测。服务端在调用时复核来源和开关，内容判断仍依赖引擎。记忆跨该 Agent 的项目生效，项目共享资料用知识库。
- [文档服务](../../../apps/server/src/runtime/agent-document-service.ts)写入前保存文件意图，写后在同一 SQLite 事务中完成状态和上一版段落的登记或消费。中断后按前后文件摘要核对。每个 Agent 的每个键只留最后一次有效工具修改的上一版，同值调用不占用这一版。手动编辑不生成可撤销的工具记录。该约束只针对撤销记录，已冻结的历史执行背景仍按原规则保留。
- `GET /agents/:id/documents` 在明确读取详情时返回 `memoryUndo`，每项含 id、key、previous，首次新增的 previous 为 null。普通快照和事件不附带上一版正文。`POST /agents/:id/memory/undo` 接受当前记录的 id 和 key，只恢复对应段落，首次新增则移除该段。成功返回 applied 和标识。记录过期、段落已被改动或文件保存冲突时拒绝写入。Worker 通过 `/remote-hosts/:hostId/runtime/agents/:agentId/memory/undo` 核对服务实例与请求编号，回执未知时先重新读取。

## 接口与验证

主要实现及注册入口按调用职责分别见[agent-files.ts](../../../apps/server/src/runtime/agent-files.ts)、[agent-memory.ts](../../../apps/server/src/runtime/agent-memory.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 03–05、35、66 的回归入口包括[agent-setup.test.ts](../../../apps/server/src/runtime/agent-setup.test.ts)、[agent-memory.test.ts](../../../apps/server/src/runtime/agent-memory.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/agent-setup.ts)中的 `AgentSetupInput`、`AgentSetupIdentity`、`AgentSetupRecord`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/agent-setup)进入。
