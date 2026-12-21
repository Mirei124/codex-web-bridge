# 群聊与成员通信

> 状态：现行 | 最后核对：2026-12-21
>
> 对应代码：`apps/web/src/workbench/features/groups-page.tsx`, `apps/web/src/workbench/features/group-path-picker.tsx`, `apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/groups/service.ts`, `apps/server/src/runtime/groups/api.ts`
>
> 历史记录：[group-chat.md](../archive/implementation/group-chat.md)

## 职责与行为

成员列表和群内 Agent 消息复用 [Agent 头像](agent.md)。远端成员按所属设备和实例查找当前资料，资料缺失时显示首字。头像随当前资料变化，历史消息的署名保持原值。

群列表作为独立导航，消息和输入区位于选中群的主面板。成员与设置按需展开，收件人提示仍由当前群的路由模式和显式选择决定。

本机投递的「打开本轮待办」只在当前群的管理面板中查找同来源、同请求的卡片。与[待处理中心](conversations.md)共用[展开和聚焦逻辑](../../../apps/web/src/workbench/features/pending/focus.tsx)，逐层打开「本机执行与授权」及请求详情。远端成员仍通过「到设备处理执行/授权」进入对应设备。

一个群聊标签对应一个群标识，打开具体群时显示群名。关闭标签只改变视图，不删除群聊或撤回已派发的任务。

主 Server 协调成员、公开消息、投递与回执；每个成员使用群内专属会话。运行前补上自上次消费以来可见的群消息。离群后再入群按新成员身份处理，显示名变化不改变原成员身份。

## 边界与故障处理

输入 `@` 时，[群聊选择器](../../../apps/web/src/workbench/features/group-path-picker.tsx)在文本框上方显示成员和工作目录，沿用[会话浮层](conversations.md)。选择目录只限定路径搜索，点选成员才会加入明确收件人。

群成员与设置默认收起。未指定成员时，输入区按群模式区分仅保存和交给助理。真人显式选择多个成员时，每个目标收到消息的全部路径。仅 @ 模式按选择投递；助理模式可回答或显式分派。普通成员回复不自动唤醒助理。暂停阻止后续分派，已入队继续；自动回复达 50 轮暂停。公开历史、成员私有执行和工具回执有各自可见范围。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/groups/service.ts)、[api.ts](../../../apps/server/src/runtime/groups/api.ts)。路由包括 `/groups`、`/groups/:id/snapshot`、`/groups/:id/messages`、`/groups/:id/membership`、`/groups/:id/routing`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 群协作专项、18 的回归入口包括[service.test.ts](../../../apps/server/src/runtime/groups/service.test.ts)、[protocol.test.ts](../../../apps/server/src/runtime/groups/protocol.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/group-contracts.ts)中的 `GroupRounds`、`Group`、`GroupMember`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/groups-page.tsx)进入。
