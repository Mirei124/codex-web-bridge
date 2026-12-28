# 群聊与成员通信

> 状态：现行 | 最后核对：2026-12-28
>
> 对应代码：`apps/web/src/workbench/features/groups-page.tsx`, `apps/web/src/workbench/features/group-sidebar.tsx`, `apps/web/src/workbench/features/group-detail-tabs.tsx`, `apps/web/src/workbench/features/group-path-picker.tsx`, `apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/groups/service.ts`, `apps/server/src/runtime/groups/api.ts`, `packages/storage/src/groups.ts`, `packages/runtime-core/src/group-contracts.ts`, `apps/web/src/workbench/features/groups-page-model.ts`, `apps/web/src/workbench/features/groups-client.ts`, `apps/web/src/workbench/features/group-member-management.tsx`, `apps/web/src/workbench/features/group-remote-member.tsx`, `apps/web/src/workbench/features/group-delivery-details.tsx`
>
> 历史记录：[group-chat.md](../archive/implementation/group-chat.md)

## 职责与行为

成员列表和群内 Agent 消息复用 [Agent 头像](agent.md)。远端成员按所属设备和实例查找当前资料，资料缺失时显示首字。头像随当前资料变化，历史消息的署名保持原值。

[群列表](../../../apps/web/src/workbench/features/group-sidebar.tsx)在标题旁提供新建，刷新和已归档群入口收到更多菜单。支持群名搜索，置顶优先，再按最近消息排序。右键和行内更多共用操作。选中的群使用[会话输入](../../../apps/web/src/workbench/components/message-composer.tsx)和[消息组件](../../../apps/web/src/workbench/components/ui/message.tsx)，保留群消息的原始文本、署名和消息序号。

[群详情标签](../../../apps/web/src/workbench/features/group-detail-tabs.tsx)默认收起。宽窗在右侧占用独立一列，窄窗覆盖消息区。群头入口打开「成员」，列表菜单里的「群设置」直达「设置」，消息待办直达「协作」。同一群内切换标签时保留已挂载的编辑表单，隐藏非当前内容。消息区保持挂载，便于返回后继续阅读和编辑。同一窗口有多个群标签时，表单标签与输入控件按面板实例关联。

[群聊客户端](../../../apps/web/src/workbench/features/groups-client.ts)按群保存输入、引用与显式收件人。通过首次成功读取标志区分空群列表与尚未加载，读取出错时显示错误。发送结果未确认时保留原消息身份，「核对原消息」只读核对，避免重复投递。

阅读位置与是否跟随最新消息按群分别记录。切回标签时，面板可能暂时没有可测量的高度。保留上一次可见时的选择，避免收到消息后把阅读中的用户拉回底部。点「有新消息，跳到最新」恢复跟随。

「成员」按群内显示名称筛选，标出当前助理，并保留本机和远端成员管理。「协作」显示自动回合、暂停与继续、当前投递和本机执行与授权。当前投递优先显示待回答或待审批。投递状态 `active` 只表示已入队或执行中，不能据此区分二者。「设置」复用群回复模式、助理和列表偏好，切换标签不会提交表单。

跨群打开设置时，工作台可能换到另一个已打开的群标签。此时由群客户端传递一次打开请求，只有对应主服务、目标群的活动页面才能消费。全局待办跳转只选择「协作」标签，焦点由原有的待办卡片处理，避免外层面板再次抢焦。

本机投递的「打开本轮待办」只在当前群的管理面板中查找同来源、同请求的卡片。与[待处理中心](conversations.md)共用[展开和聚焦逻辑](../../../apps/web/src/workbench/features/pending/focus.tsx)，逐层打开「本机执行与授权」及请求详情。远端成员仍通过「到设备处理执行/授权」进入对应设备。

一个群聊标签对应一个群标识，打开具体群时显示群名。关闭标签只改变视图，不删除群聊或撤回已派发的任务。

主 Server 协调成员、公开消息、投递与回执；每个成员使用群内专属会话。运行前补上自上次消费以来可见的群消息。离群后再入群按新成员身份处理，显示名变化不改变原成员身份。

## 边界与故障处理

[群工具](../../../apps/server/src/runtime/groups/tools.ts)对照本轮成员名单校验目标，按 UTF-8 字节限制正文。历史查询要求起点不晚于终点，带关键词时游标偏移须为零。页码游标落在查询范围外仍按[历史读取](../../../apps/server/src/runtime/groups/history.ts)取交集或返回空页。参数错误指出字段，不在错误里回显消息原文。

输入 `@` 时，[群聊选择器](../../../apps/web/src/workbench/features/group-path-picker.tsx)在文本框上方显示成员和工作目录，沿用[会话浮层](conversations.md)。选择目录只限定路径搜索，点选成员才会加入明确收件人。

未指定成员时，输入区按群模式区分仅保存和交给助理。真人显式选择多个成员时，每个目标收到消息的全部路径。仅 @ 模式按选择投递；助理模式可回答或显式分派。普通成员回复不自动唤醒助理。暂停阻止后续分派，已入队继续；自动回复达 50 轮暂停。公开历史、成员私有执行和工具回执有各自可见范围。「协作」里的「协作额度与暂停」用 [Progress](../../../apps/web/src/workbench/components/ui/progress.tsx) 显示已用自动回合，读屏值和文字均以 50 为上限。

## 群列表与已读位置

- `GET /groups` 仍返回基础群信息。侧栏通过 `GET /groups/sidebar` 批量读取 `GroupSidebarEntry[]`。每群附带最多四名在群成员的头像查询信息、待办与执行标记、偏好和未读数。有消息时返回最近一条公开消息的序号、作者、时间与正文前 240 个字符，合并连续空白。摘要不拼接工作目录、私有路径或投递详情。
- `POST /groups/:id/sidebar-preferences` 接收非空的 `GroupSidebarPreferencesPatch`。仅允许布尔值 `pinned`、`muted`、`archived` 和本群已有消息的正整数序号 `readThrough`。成功返回 `{ saved: true }`。同一主 Server 的客户端共用[群偏好表](../../../packages/storage/src/groups.ts)，只更新提交的字段，不改变群配置版本、派发或执行状态。
- 已读序号取新旧值中的较大值，避免其他标签或设备迟到的回执把已读消息重新标成未读。未读数只统计该位置之后的成员公开消息，跳过真人自己的消息和系统事件。阅读时的滚动位置仍由界面管理。只有当前主服务的活动群在前台跟随最新消息并实际显示末条时，才提交已显示的序号。切走、滚动查看上文、窗口失焦都不会自动读掉后续消息。相同序号自动提交失败后，可手动「标为已读」。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/groups/service.ts)、[api.ts](../../../apps/server/src/runtime/groups/api.ts)。路由包括 `/groups`、`/groups/:id/snapshot`、`/groups/:id/messages`、`/groups/:id/membership`、`/groups/:id/routing`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

界面回归见[工作台标签与待办跳转](../../../apps/web/src/workbench/layout/navigation-workbench.test.tsx)、[群聊页面](../../../apps/web/src/workbench/features/groups-page.test.tsx)与[远端成员](../../../apps/web/src/workbench/features/group-remote-member.test.tsx)。协调、投递与公开历史见[群服务](../../../apps/server/src/runtime/groups/service.test.ts)、[群协议](../../../apps/server/src/runtime/groups/protocol.test.ts)和[跨设备回归](../../../apps/server/src/runtime/remotes/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/group-contracts.ts)中的 `GroupRounds`、`Group`、`GroupMember`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/groups-page.tsx)进入。
