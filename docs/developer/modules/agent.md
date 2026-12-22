# Agent 配置与记忆

> 状态：现行 | 最后核对：2026-12-22
>
> 对应代码：`apps/web/src/workbench/features/agent-profile.tsx`, `apps/web/src/workbench/features/create-forms.tsx`, `packages/runtime-core/src/execution-preferences.ts`, `apps/server/src/runtime/execution-preferences/service.ts`, `packages/runtime-core/src/agent-profile.ts`, `apps/server/src/runtime/api.ts`, `apps/server/src/runtime/agent-files.ts`, `apps/server/src/runtime/agent-memory.ts`
>
> 历史记录：[agent-configuration.md](../archive/implementation/agent-configuration.md)

## 职责与行为

内置头像沿用 `agentAvatarAnimals` 中的字符作为存储和传输标识。工作台按标识显示随应用打包的 [OpenMoji](https://openmoji.org/) SVG（[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)），无须迁移已有资料。自定义图片仍走原有 PNG 校验，内置图标不开放用户 SVG 上传。

新建和详情共用 [AgentAvatarPicker](../../../apps/web/src/workbench/features/agent-profile.tsx)。上方预览当前选择，下方首项按名称生成首字头像，其后是八张动物图。署名和许可链接保留在详情的「基本设置」。首字随名称变化，无需保存图片。在[创建表单](../../../apps/web/src/workbench/features/create-forms.tsx)中选择首字会清除可选的 `AgentSetupInput.avatar`，在详情保存时则用 `avatar: null` 清除原头像。主服务与 Worker 采用同一套 `isAgentAvatar` 校验。

Agent 设置、引擎配置和资源库共用 `ManagementLayout`、`ManagementNavigation` 与 `ManagementContent`。分栏内按容器宽度排列导航及表单，名称头像、引擎连接和文档仍分别保存。

Agent 固定执行引擎，提示词及记忆文件保存在执行设备上，独立于项目目录。首发时冻结该会话的启动提示词。暂停控制后续执行，归档用于整理身份。配置文件外改后保存须检测冲突。

Agent 的 `executionPreferences` 独立于姓名、头像及绑定连接。旧记录缺少此字段时沿用连接配置。工作台可从首发或已有会话的设置菜单写入，[应用范围与版本规则](conversations.md#模型与推理的应用范围)由所属执行设备落实。

资料更新走 `POST /agents/:id/profile`。客户端提交 `expectedRevision`、名称和头像。头像可以是内置动物、最大 64×64 的 PNG 数据或空值，空值恢复名称首字。遇到其他客户端已提交的不同版本，服务返回 409。改名不更换 Agent ID、引擎、会话归属或记忆目录。

## 边界与故障处理

普通真人私聊可按设置读取 Agent 记忆和近期会话示例，背景按本次执行冻结。明确交办长期偏好时可使用 remember。群、系统或 Cron 来源不取得该写入资格；共享部署说明应写知识库。

## 接口与验证

主要实现及注册入口按调用职责分别见[agent-files.ts](../../../apps/server/src/runtime/agent-files.ts)、[agent-memory.ts](../../../apps/server/src/runtime/agent-memory.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 03–05、35、66 的回归入口包括[agent-setup.test.ts](../../../apps/server/src/runtime/agent-setup.test.ts)、[agent-memory.test.ts](../../../apps/server/src/runtime/agent-memory.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/agent-setup.ts)中的 `AgentSetupInput`、`AgentSetupIdentity`、`AgentSetupRecord`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/agent-setup)进入。
