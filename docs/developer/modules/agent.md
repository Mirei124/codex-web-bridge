# Agent 配置与记忆

> 状态：现行 | 最后核对：2026-12-25
>
> 对应代码：`apps/web/src/workbench/features/agent-configuration.tsx`, `apps/web/src/workbench/features/agent-documents`, `apps/web/src/workbench/features/agent-profile.tsx`, `apps/web/src/workbench/features/agent-resources.tsx`, `apps/web/src/workbench/features/create-forms.tsx`, `packages/runtime-core/src/execution-preferences.ts`, `apps/server/src/runtime/execution-preferences/service.ts`, `packages/runtime-core/src/agent-profile.ts`, `apps/server/src/runtime/api.ts`, `apps/server/src/runtime/agent-files.ts`, `apps/server/src/runtime/agent-memory.ts`
>
> 历史记录：[agent-configuration.md](../archive/implementation/agent-configuration.md)

## 职责与行为

内置头像沿用 `agentAvatarAnimals` 中的字符作为存储和传输标识。工作台按标识显示随应用打包的 [OpenMoji](https://openmoji.org/) SVG（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)），无须迁移已有资料。自定义图片仍走原有 PNG 校验，内置图标不开放用户 SVG 上传。

新建和详情共用 [AgentAvatarPicker](../../../apps/web/src/workbench/features/agent-profile.tsx)。上方预览当前选择，下方首项按名称生成首字头像，其后是八张动物图。署名和许可链接保留在详情的「基本设置」。首字随名称变化，无需保存图片。在[创建表单](../../../apps/web/src/workbench/features/create-forms.tsx)中选择首字会清除可选的 `AgentSetupInput.avatar`，在详情保存时则用 `avatar: null` 清除原头像。主服务与 Worker 采用同一套 `isAgentAvatar` 校验。

[Agent 设置](../../../apps/web/src/workbench/features/agent-settings-directory.tsx)复用资源库的列表与详情布局。「Agent 配置」切换当前设备的 Agent，在正文中直接编辑选中项。「引擎配置」复用设备对应的连接管理界面。两类设置共用工作区中的一个标签。侧栏首行切换分类，左右方向键移动焦点，Enter 或空格确认选择。鼠标切换后焦点留在新分类，下一步可以直接用方向键。分类切换时只检查一次未保存的修改。

Agent 设置、引擎配置和资源库共用 `ManagementLayout`、`ManagementNavigation` 与 `ManagementContent`。分栏内按容器宽度排列导航及表单，名称头像、引擎连接和文档仍分别保存。[Agent 详情](../../../apps/web/src/workbench/features/agent-configuration.tsx)在列表旁用横向标签切换基本设置、提示词与记忆、Skills 与 MCP。独立详情用 [ManagementTabs](../../../apps/web/src/workbench/components/ui/management.tsx) 同步导航方向和键盘操作，宽栏上下切换，窄栏左右切换。容器宽高改变时，只将标签页中仍持有焦点的控件滚到就近的可见位置，保留编辑选区与未保存内容。焦点在面板外时不移动。

[创建](../../../apps/web/src/workbench/features/create-forms.tsx)与[配置](../../../apps/web/src/workbench/features/agent-configuration.tsx)都区分执行设备。主服务从[工作台路由](../../../apps/web/src/workbench/workbench-content.tsx)传入客户端，Worker 从[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)传入当前来源的适配器。不能仅用 Agent ID 区分不同设备。新建时可先不绑定连接，未绑定时不能发送消息。创建回执丢失后按原请求核对，不能重复创建。

Agent 固定执行引擎，提示词及记忆文件保存在执行设备上，独立于项目目录。首发时冻结该会话的启动提示词。暂停控制后续执行，归档用于整理身份。配置文件外改后保存须检测冲突。

Agent 的 `executionPreferences` 独立于姓名、头像及绑定连接。旧记录缺少此字段时沿用连接配置。工作台可从首发或已有会话的设置菜单写入，[应用范围与版本规则](conversations.md#模型与推理的应用范围)由所属执行设备落实。

资料更新走 `POST /agents/:id/profile`。客户端提交 `expectedRevision`、名称和头像。头像可以是内置动物、最大 64×64 的 PNG 数据或空值，空值恢复名称首字。遇到其他客户端已提交的不同版本，服务返回 409。改名不更换 Agent ID、引擎、会话归属或记忆目录。

[资料草稿](../../../apps/web/src/workbench/features/agent-profile-drafts.ts)由工作台客户端保存在内存中，同时保留开始编辑时的版本。主服务按实例和 Agent 区分，Worker 还按[设备和远端实例](../../../apps/web/src/workbench/features/devices/source-scope.ts)区分。离开详情、管理资源库或切换设备再返回时恢复名称与头像。发现更新版本时保留脏草稿并禁止覆盖，点「采用最新资料」才丢弃修改。成功保存后以服务返回的版本为准。刷新或退出不会持久化草稿。

## 边界与故障处理

[文档草稿](../../../apps/web/src/workbench/features/agent-documents/client.ts)按 Agent 和文件区分。读取最新文件时保留本地改动，发生冲突后先比较再决定采用文件或保留草稿。保留草稿后还需显式保存。原提交结果未确认时先只读核对，不自动重发。[工具清单](../../../apps/web/src/workbench/features/agent-resources.tsx)保存后适用于该 Agent 后续执行，进行中的回合沿用启动时的工具。带有未保存的工具选择进入资源库时，[离开检查](../../../apps/web/src/workbench/features/agent-detail-leave.ts)会确认是否放弃这部分改动。

普通真人私聊可按设置读取 Agent 记忆和近期会话示例，背景按本次执行冻结。明确交办长期偏好时可使用 remember。群、系统或 Cron 来源不取得该写入资格；共享部署说明应写知识库。

## 接口与验证

主要实现及注册入口按调用职责分别见[agent-files.ts](../../../apps/server/src/runtime/agent-files.ts)、[agent-memory.ts](../../../apps/server/src/runtime/agent-memory.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 03–05、35、66 的回归入口包括[agent-setup.test.ts](../../../apps/server/src/runtime/agent-setup.test.ts)、[agent-memory.test.ts](../../../apps/server/src/runtime/agent-memory.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/agent-setup.ts)中的 `AgentSetupInput`、`AgentSetupIdentity`、`AgentSetupRecord`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/agent-setup)进入。
