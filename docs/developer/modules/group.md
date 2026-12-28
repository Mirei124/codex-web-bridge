# 群聊与成员通信

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/web/src/workbench/features/groups-page.tsx`, `apps/server/src/runtime/groups/publication.ts`, `apps/server/src/runtime/groups/context.ts`, `apps/web/src/workbench/features/group-create-dialog.tsx`, `apps/server/src/runtime/groups/create-remote.ts`, `apps/server/src/runtime/groups/conversations.ts`, `apps/web/src/workbench/features/group-composer.tsx`, `apps/web/src/workbench/features/group-activity.tsx`, `apps/web/src/workbench/features/group-execution-feedback.tsx`, `apps/web/src/workbench/components/message-composer.tsx`, `apps/web/src/workbench/components/ui/composer-activity.tsx`, `apps/web/src/workbench/features/group-knowledge-picker.tsx`, `apps/web/src/workbench/components/composer-editor.tsx`, `apps/web/src/workbench/features/group-thread-message.tsx`, `apps/web/src/workbench/features/group-member-card.tsx`, `apps/web/src/workbench/components/ui/message.tsx`, `apps/web/src/workbench/components/ui/message-action-bar.tsx`, `apps/web/src/workbench/features/group-delivery-details.tsx`, `apps/web/src/workbench/features/group-delivery-controls.ts`, `packages/runtime-core/src/group-publication.ts`, `apps/web/src/workbench/components/ui/message-markdown.tsx`, `apps/web/src/workbench/components/markdown-content.tsx`, `apps/web/src/workbench/features/group-sidebar.tsx`, `apps/web/src/workbench/features/notifications/events.ts`, `apps/web/src/workbench/features/notifications/group-completions.ts`, `apps/web/src/workbench/features/notifications/use-notifications.ts`, `apps/web/src/workbench/features/group-heading.tsx`, `apps/web/src/workbench/features/group-message-search.tsx`, `apps/web/src/workbench/features/group-search-text.ts`, `apps/web/src/workbench/components/ui/text-highlight.tsx`, `apps/web/src/workbench/components/ui/text-highlight.module.css`, `apps/web/src/workbench/features/group-detail-tabs.tsx`, `apps/web/src/workbench/features/group-profile.tsx`, `apps/web/src/workbench/features/agent-profile.tsx`, `apps/web/src/workbench/features/group-path-picker.tsx`, `apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/groups/service.ts`, `apps/server/src/runtime/groups/api.ts`, `apps/server/src/runtime/knowledge-service.ts`, `packages/workbench-host/src/group-policy.ts`, `packages/desktop-contracts/src/index.ts`, `packages/storage/src/groups.ts`, `packages/runtime-core/src/group-contracts.ts`, `apps/web/src/workbench/features/groups-page-model.ts`, `apps/web/src/workbench/features/groups-client.ts`, `apps/web/src/workbench/features/group-member-management.tsx`, `apps/web/src/workbench/features/group-member-details.tsx`, `apps/web/src/workbench/features/group-remote-member.tsx`, `apps/web/src/workbench/features/group-delivery-details.tsx`
>
> 历史记录：[group-chat.md](../archive/implementation/group-chat.md)

## 职责与行为

成员列表和群内 Agent 消息复用 [Agent 头像](agent.md)。远端成员按所属设备和实例查找当前资料，资料缺失时显示首字。头像随当前资料变化，历史消息的署名保持原值。

[群列表](../../../apps/web/src/workbench/features/group-sidebar.tsx)在标题旁提供新建，刷新和已归档群入口收在更多菜单。支持群名搜索，置顶优先，再按最近消息排序。右键和行内更多共用操作。选中的群使用[群输入框](../../../apps/web/src/workbench/features/group-composer.tsx)和[消息组件](../../../apps/web/src/workbench/components/ui/message.tsx)，保留群消息的原始文本、署名和消息序号。

[群头](../../../apps/web/src/workbench/features/group-heading.tsx)位于消息区与右栏上方。标题单行省略，保留完整群名。人数按钮、最多四张成员头像叠图和成员图标共用成员入口，叠图旁标明其余人数。空间不足时保留人数按钮，避免其他入口挤掉标题。仅群暂停时显示「已暂停」。群内「…」直达协作和设置，免打扰复用列表偏好。

[群详情标签](../../../apps/web/src/workbench/features/group-detail-tabs.tsx)默认收起。宽窗在右侧占用独立一列，窄窗覆盖消息区。群头入口打开「成员」，列表菜单里的「群设置」直达「设置」，消息待办直达「协作」。同一群内切换标签时保留已挂载的编辑表单，隐藏非当前内容。消息区保持挂载，便于返回后继续阅读和编辑。同一窗口有多个群标签时，表单标签与输入控件按面板实例关联。

[群聊客户端](../../../apps/web/src/workbench/features/groups-client.ts)按群保存输入、引用与显式收件人。通过首次成功读取标志区分空群列表与尚未加载，读取出错时显示错误。发送结果未确认时保留原消息身份，「核对原消息」只读核对，避免重复投递。

## 群内消息搜索

[群消息搜索](../../../apps/web/src/workbench/features/group-message-search.tsx)与群详情共用右栏。搜索条件按主服务实例和群标识隔离。关键词、发送者和日期可独立使用，组合时要同时满足。真人和系统各自一类，成员按 `memberId` 过滤，不能用署名代替身份。日期按客户端本地日计算，包含起止两天。

[群服务](../../../apps/server/src/runtime/groups/service.ts)的群快照已包含当前群全部公开消息。右栏在本群内按消息序号从新到旧展示结果，先显示 40 条，再按需显示更早结果。此处只分批展示。如果以后群快照改为分页，需要同步调整检索范围。正文来自 `messages[].text`，不检索成员目录、私有附件、待办、引用元数据、投递输入或其他群。读取失败时保留出错提示和重新读取入口。

[正文匹配](../../../apps/web/src/workbench/features/group-search-text.ts)忽略大小写，按字面查找。Agent 回复同时考虑渲染后可读的文字和公开 Markdown 原文，跨行内格式的连续词也可命中。只在原始标记中出现的词在结果中注明「原文匹配」。可对应到可见部分时高亮那段文字。纯格式符号在摘要中按原文高亮，正文中尽量定位并标记对应行的可见内容。不新增文件或链接索引。

选中结果后关闭右栏并展开目标消息，在消息区滚动到命中位置，保留返回最新的入口。[共享文本高亮](../../../apps/web/src/workbench/components/ui/text-highlight.tsx)用同一套主题色标记摘要与正文。正文定位限定在目标消息的内容区域，不占用用户的选择范围。正文中的逐词着色依赖浏览器的 CSS Custom Highlight API。缺少支持时仍能定位，结果摘要仍有高亮。普通引用跳转继续使用整行短暂高亮。

## 公开消息与阅读位置

[群消息](../../../apps/web/src/workbench/features/group-thread-message.tsx)按快照顺序展示。日期按客户端本地时区划分。相邻两次发言在同一天、时间差非负且小于五分钟时，才可能共用头像与署名。成员消息还要求成员身份和历史署名都相同。系统记录单独居中，跨日、改名、换人和系统记录都会打断归组。署名优先使用消息记录的 `authorName`。「群助理」与当前在群成员的身份一致，不能据此推断发言时的群助理。

[共享气泡](../../../apps/web/src/workbench/components/ui/message.tsx)的 `incoming` 和 `outgoing` 分别表示收到与发出的消息。真人在右侧，使用内置熊猫头像，Agent 在左侧。Agent 的「消息详情」可查看历史署名、当前名称、离群状态和记录中已有的执行目录，默认不在正文显示。

真人发言保留原文，Agent 回复复用[消息 Markdown](../../../apps/web/src/workbench/components/ui/message-markdown.tsx)和[代码块](../../../apps/web/src/workbench/components/ui/code-block.tsx)。超过 250 个 UTF-16 代码单元的 Agent 正文默认显示前 245 个单元和省略号。折叠只影响显示，搜索和引用仍使用公开消息原文。截断预览通过 `truncated` 告知 [Markdown 解析器](../../../apps/web/src/workbench/components/markdown-content.tsx)。已闭合的代码块照常提供复制操作，末尾尚未闭合的代码块显示为可横向滚动的预览，避免复制残缺的代码。搜索定位先展开目标，再滚动到对应消息。查找按当前群和当前面板限定范围。

阅读位置与是否跟随最新消息按主服务实例和群分别记录。向上阅读时，保留第一条可见消息的标识及其相对列表顶部的偏移量。切回群或前面补入旧消息时，优先恢复同一条消息的位置，无法测量时使用原滚动距离。切回标签时，面板可能暂时没有可测量的高度。保留上一次可见时的选择，避免收到消息后把阅读中的用户拉回底部。点「有新消息，跳到最新」恢复跟随。

### 成员名片与独立私聊

从消息头像读取作者的 `memberId`。从群消息里的真实提及读取所指成员标识。两者都在当前群按成员身份打开[名片](../../../apps/web/src/workbench/features/group-member-card.tsx)，不用当前显示名推测历史身份。离群后重新加入会产生新标识，旧消息不能绑定到新成员。

正文中的可点击范围来自 [GroupMentionRange](../../../packages/runtime-core/src/group-contracts.ts)。群消息可选的 `mentionRanges` 按正文顺序记录每次提及的 `memberId`、`start` 和 `end`。区间为 UTF-16 左闭右开，包含开头的 `@`。同一成员可有多个区间。位置必须在正文内、互不重叠且对应非空的单行提及，目标必须属于显式的 `mentions`。正文里手打的同名文字不参与匹配。旧消息和没有位置的目标使用单独的可点击标签。若附带位置后 [Dashboard 核对请求](../../../apps/web/src/workbench/features/groups-client.ts)的 JSON 超出[现有请求上限](../../../packages/runtime-core/src/service-contracts.ts)，工作台仅省略可选位置，保留原正文、收件人、引用和附件。发送和只读核对复用同一份参数。成员改名后，历史提及仍显示原文，名片按成员标识查当前资料。[群执行输入](../../../packages/runtime-core/src/group-publication.ts)在计算大小和组装本轮消息、补充历史时剔除展示位置。

名片提供光标处提及、查看当前群成员详情和[打开独立私聊草稿](conversations.md#职责与行为)。主服务和 Worker 分别从自己的成员会话核实 Agent 与当前目录，再走普通首发流程。不会恢复群专属会话或附带群消息。原成员已离群、Agent 已归档或无法核实原设备和成员会话时，名片没有私聊入口。

### 消息操作与定位

[消息操作栏](../../../apps/web/src/workbench/components/ui/message-action-bar.tsx)在悬停或聚焦时浮在整条消息下方，包含投递摘要的消息也以整行底边定位。更多菜单、右键和 Shift+F10 共用同一组操作。仅当选区两端都在该条正文内时，「复制正文」优先复制选区。否则复制完整正文，Agent 消息通过现有 Markdown 解析器提取可读文字。「复制 Markdown」只对 Agent 消息提供，始终读取完整原文。复制不读取气泡外的投递、审批或私有附件。

引用只设置草稿的 `quoteMessageId`。回复还会按原作者的成员标识去重加入 `mentions`，两者可独立移除。自己的消息与系统通知不提供回复。离群后重加的成员具有新标识，旧提及仍需处理。服务端按当前群校验原消息，[公开摘要](../../../packages/runtime-core/src/group-publication.ts)保留消息标识、序号、署名和最多 2000 个 UTF-16 代码单元的正文，超出时标记 `truncated`。界面最多显示两行摘要。跳转只在当前群面板内展开和聚焦目标，短暂高亮并提供回到最新的入口。原文缺失时，保留历史摘要并提示「原消息不可用」。

### 投递进度与执行详情

[投递摘要](../../../apps/web/src/workbench/features/group-execution-feedback.tsx)按同一条触发消息的投递状态计数，显示一条进入「执行详情」的按钮。统计单位是投递，和输入区按成员去重的人数不同。终态和待核对先看群投递记录。进行中的投递结合设备在线状态、匹配的执行及请求区分离线、排队、执行中和等待人工处理。所有任务成功后隐藏摘要，消息菜单仍可打开详情。群消息下不展开逐项错误、审批内容或操作表单。

消息详情与执行详情共用右栏，按主服务实例、群和消息标识关联。由原消息进入时看 `triggerMessageId` 对应的投递。由成员回复进入时按 `deliveryId` 和成员身份找回原投递。不能按成员名称、最近一轮执行或相邻消息猜测对应关系。右栏复用[原投递操作](../../../apps/web/src/workbench/features/group-delivery-details.tsx)。从运行动态选择一个操作时打开相同的右栏并定位到该投递。群助理的汇总进度与投递共用摘要，汇总结果从执行详情查看。

展开「查看本轮执行」时按原设备、成员会话和执行读取轨迹。同一执行此前各次尝试的记录依然可见。可处理请求还必须匹配当前尝试和原生回合，已接受回答的请求不再提供处理入口。审批和提问留在真人待办里，不合入群公开消息。

只有展开「本轮引擎信息」才读取这次尝试的上下文，避免为了显示摘要而请求所有成员的提示词。计时沿用[本轮引擎信息](../../../apps/web/src/workbench/features/traces/round-context.tsx)。[执行器](../../../apps/server/src/runtime/execution-runner.ts)为每次执行尝试记录开始、结束时间。计时可能包含等待工具和人工处理的时间，不包含先前排队时间。缺少起止时间时不按消息时间、轨迹观察区间或设备当前时间推算。

### 群管理与待办

「成员」按群内显示名称筛选，标出当前助理，并保留本机和远端成员管理。「协作」显示自动回合、暂停与继续、当前投递和本机执行与授权。当前投递优先显示待回答或待审批。投递状态 `active` 只表示已入队或执行中，不能据此区分二者。「设置」复用群回复模式、助理和列表偏好，切换标签不会提交表单。

跨群打开设置时，工作台可能换到另一个已打开的群标签。此时由群客户端传递一次打开请求，只有对应主服务、目标群的活动页面才能消费。全局待办跳转只选择「协作」标签，焦点由原有的待办卡片处理，避免外层面板再次抢焦。

本机投递的「打开本轮待办」只在当前群的管理面板中查找同来源、同请求的卡片。与[待处理中心](conversations.md)共用[展开和聚焦逻辑](../../../apps/web/src/workbench/features/pending/focus.tsx)，逐层打开「本机执行与授权」及请求详情。远端成员仍通过「到设备处理执行/授权」进入对应设备。

一个群聊标签对应一个群标识，打开具体群时显示群名。关闭标签只改变视图，不删除群聊或撤回已派发的任务。

主 Server 协调成员、公开消息、投递与回执；每个成员使用群内专属会话。运行前补上自上次消费以来可见的群消息。离群后再入群按新成员身份处理，显示名变化不改变原成员身份。

## 边界与故障处理

[群工具](../../../apps/server/src/runtime/groups/tools.ts)对照本轮成员名单校验逐一点名的目标，按 UTF-8 字节限制正文。历史查询要求起点不晚于终点，带关键词时游标偏移须为零。页码游标落在查询范围外仍按[历史读取](../../../apps/server/src/runtime/groups/history.ts)取交集或返回空页。参数错误指出字段，不在错误里回显消息原文。

## 全员提及

真人发送和只读核对共用[群消息参数](../../../packages/workbench-host/src/group-policy.ts)。`mentions` 保留逐一选择的成员标识，选择「所有人」时另带 `mentionAll: true`。[HTTP 入口](../../../apps/server/src/runtime/groups/api.ts)和宿主都检查标记的类型。正文中的 `@所有人`、成员名称或标识 `all` 本身都没有全员语义。

[主服务](../../../apps/server/src/runtime/groups/service.ts)核对原消息身份，首次发布时按当时的在群成员创建投递。全员和单独点名重叠时，同一成员只得到一份。助理模式下，这条真人消息也按显式点名处理，不再额外交给助理做一次路由。已发布消息的核对和原样重试沿用原投递，之后加入或重新入群的成员不补发。相同消息标识不能改变全员标记。

助理在[群工具](agent-tools.md#cwb_internal_group)中调用 `send_to_members` 并传 `all: true`。这个标记属于单独的公开发言，不改变转交原请求的 `dispatch`。助理被单独点名时也能发起全员提及。普通成员原有的定向发送不变。总结轮没有发言工具。

[发布记录](../../../packages/storage/src/groups.ts)在主服务上对照当前助理，按在群成员展开并排除发言人。助理发出的公开消息在 `mentions` 里记录实际目标。请求身份包含原始的全员意图及额外点名，不根据后来的成员变动重算。[远端协作](remote-worker.md)先由 Worker 记录，再由主服务核对权限并发布。Worker 已记录并不代表已经发布。

## 群输入与投递

[群输入框](../../../apps/web/src/workbench/features/group-composer.tsx)复用[输入组与发送按钮](../../../apps/web/src/workbench/components/message-composer.tsx)。[共享编辑器](../../../apps/web/src/workbench/components/composer-editor.tsx)用 Tiptap 在草稿中保留文本、换行和行内节点。发送时成员标签在公开正文中显示为 `@` 加群内名称，另以节点携带的成员标识生成去重的 `mentions`。删除最后一次提及才取消该目标。键入或粘贴的同名文本没有身份，编辑器 HTML 不进入发送请求。引用与提及各自独立。成员位置由相同投影生成，换行、普通文字和多个同名节点都按最终正文计数。发送回执与只读核对均比对位置，原消息标识不能用于更换提及范围。

输入 `@` 或点击 @ 在编辑器上方打开候选。加号直达文件与目录。[路径选择器](../../../apps/web/src/workbench/features/group-path-picker.tsx)按成员工作目录搜索，选择来源不会顺带点名。选中路径以独立的 `paths` 发送，公开正文不拼入路径。

未指定成员时，群服务按已保存的群回复模式处理。真人显式选择多个成员时，每个目标收到消息的全部路径。仅 @ 模式按选择投递；助理模式可回答或显式分派。普通成员回复不自动唤醒助理。暂停阻止后续分派，已入队继续；自动回复达 50 轮暂停。公开历史、成员私有执行和工具回执有各自可见范围。「协作」里的「协作额度与暂停」用 [Progress](../../../apps/web/src/workbench/components/ui/progress.tsx) 显示已用自动回合，读屏值和文字均以 50 为上限。

群图片从「添加图片」选择，也可以粘贴或拖入。与单聊的图片入口共用附件操作和格式验证。对照[图片与预览组件](../../../apps/web/src/workbench/features/group-image-attachments.tsx)和[发布及回执核对](../../../apps/web/src/workbench/features/groups-page-model.ts)。图片按张上传，成功项在草稿中标记。已提交但尚未确认的消息按原请求查询，不在网络恢复时自动重发。

### 群运行动态

[群输入框](../../../apps/web/src/workbench/features/group-composer.tsx)把运行动态放在[共享输入区](../../../apps/web/src/workbench/components/ui/composer-activity.tsx)的上方，独立于发送表单。没有活动时收起底板，编辑器仍挂载。开启和关闭只影响展示，不能暂停分派、停止任务或发送草稿。

[动态列表](../../../apps/web/src/workbench/features/group-activity.tsx)按群成员标识去重统计处理人数，待处理数按需审批或回答的投递统计。展开后分别列出每条投递的来源和状态。同一条群消息发给两位成员时，原消息序号相同，投递和执行仍然不同。单个成员排队的多项任务也分别保留。

- `pending` 表示仍待主服务分派。此时[撤回](../../../apps/server/src/runtime/groups/service.ts)只更新主服务的投递记录，所以主服务可写时可以撤回，即使原设备离线。入队后不再提供撤回，远端执行操作仍要求连接原实例。`dispatching` 表示仍在确认入队。`active` 本身无法证明正在运行，需匹配执行设备实例、群成员专属会话、Agent 和执行标识，再按具体执行状态区分排队、运行、重试或暂停。不能用同一 Agent 在另一会话的执行来补齐。
- 展开时按原设备读取远端状态，不从动态栏主动重连设备。控制操作需要可用的原执行。插话还需引擎支持、正在执行、有原生回合标识且没有同次待确认的插话。「去处理」要求提问或审批属于原执行、成员会话和本次尝试，且尚未回答。只有摘要时显示「待办尚未同步」并禁用按钮。主服务进入「协作」，Worker 经[工作台路由](../../../apps/web/src/workbench/workbench-content.tsx)到原设备，再由[待处理中心](../../../apps/web/src/workbench/features/pending/center.tsx)定位具体请求。执行栏不复制请求正文。
- 动态栏通过投递及执行标识定位到[原投递操作](../../../apps/web/src/workbench/features/group-delivery-details.tsx)。定位本身不发送写请求。消息和详情入口共用[操作状态](../../../apps/web/src/workbench/features/group-delivery-controls.ts)，按主服务实例、群、投递和执行区分。这些状态保存在当前群聊客户端内存中，切换群聊后仍可找回插话草稿、操作中的锁和待核对状态。撤回或停止后，确认回执和等待同步分开显示。结果未知时只能核对原操作，不自动重放。等待停止结果期间隐藏该任务的插话入口。仅插话结果不明时仍可停止原任务，插话入口改为只读核对。回执需匹配请求、群、投递、尝试、原生回合和输入。

### 群知识引用与只读回执

- [群知识选择器](../../../apps/web/src/workbench/features/group-knowledge-picker.tsx)从主服务检索，按标题和正文搜索。群没有唯一的项目或 Agent，不套用单聊的固定范围。复用[知识引用校验](../../../packages/runtime-core/src/knowledge-contracts.ts)，每条最多 8 份不同的文档，格式为带 `.md` 的设备内相对路径。
- [发布与核对接口](../../../apps/server/src/runtime/groups/api.ts)分别为 `POST /groups/:id/messages` 和 `POST /groups/:id/messages/proof`。[宿主](../../../packages/workbench-host/src/group-api-client.ts)将 `groupId` 放入请求路径，其余字段见 [GroupMessageInput](../../../packages/runtime-core/src/group-contracts.ts)。可选的 `knowledgeReferences` 只传文档引用，客户端不能随请求夹带一份自称已保存的正文。标题留在草稿里供识别。仅附资料时，消息气泡显示资料预览。
- [群消息图片](../../../apps/server/src/runtime/groups/images.ts)以 `POST /groups/:id/messages/:messageId/images/:imageId` 独立上传原件和 PNG 缩略图。该地址的 GET 只读取已发布的缩略图。[暂存与认领](../../../packages/storage/src/group-images.ts)按群、消息及图片三者绑定。原件沿用单聊的格式和大小限制。公开预览最长边 160 像素，PNG 最多 128 KiB。发消息只传 `imageIds`，每条最多 8 张。
- 新消息按[附件契约](../../../packages/runtime-core/src/group-attachments.ts)分开持久化预览和原件来源。公开 `attachments` 给出图片预览标识、文件或目录的相对路径、知识标题与短摘要。引用本身不会点名成员。没有收件人时可以单独发布预览，不创建额外投递。
- [群服务](../../../apps/server/src/runtime/groups/service.ts)在发布时生成知识预览，保留稳定文档标识。原件按取用时的最新版本处理。其他成员的补充历史只提供公开信息，不能用公开标识代替原收件人的授权。已发布的旧消息不补预览，旧投递继续保留发送时写入的材料。Agent 自行写在群回复里的内容仍会公开。
- 回执核对校验公开字段与原请求的引用清单摘要。单条消息最多 20 个工作目录路径。对不带图片的旧请求保留原摘要格式。同一请求的核对不重新生成预览，不重复创建投递。

### 群资料取回

- [授权检查](../../../apps/server/src/runtime/groups/attachment-access.ts)仅接受本轮原始投递的附件标识，核对当前执行、成员绑定、群、触发消息和上下文。公开预览不授予读取原件的能力。执行输入中的 `attachmentReferences` 另用私有标识。`preview` 从 1 起对应预览顺序，`sourceDevice` 标明来源，工作目录和知识引用附上发送时的相对路径。成员补历史、助理转派和后续普通轮次不会继承取回权限。
- [执行前准备](../../../apps/server/src/runtime/groups/tools.ts)为同机资料提供 `localAttachments`。工作目录指向来源设备上的路径。图片和知识文档在主服务按执行写出私有文件。文档以稳定标识解析，移走或删除后不能用同路径的新文档代替。已写出的文件不会随原文档的修改同步。
- 群工具 `fetch_attachments` 接受 `attachmentIds`，一次可取回 1 至 36 项，返回执行设备上的路径。主服务在[远端派发](../../../apps/server/src/runtime/groups/remote.ts)中协调[按需传输](../../../apps/server/src/runtime/groups/attachment-relay.ts)。接收方若是旧版 Worker 且不能处理新附件，投递会明确失败。没有附带资料的消息沿用原有流程。
- [文件与目录传输](../../../apps/server/src/runtime/groups/attachment-files.ts)递归处理普通文件和目录。每次调用按所有文件的内容合计限制为 100 MiB，包含本次取回的图片和知识正文。拒绝符号链接、特殊文件、越界路径及含 `.git` 的路径。逐个校验文件读取前后和目录遍历前后的状态。目录不提供同一时刻的快照，先读完的文件在其他文件传输期间仍可能被外部修改。分块写入临时目录，全部完成后统一移交。已交付副本随原执行保留。

## 成员列表与详情

成员列表和详情共用「成员」标签。按成员行进入[详情](../../../apps/web/src/workbench/features/group-member-details.tsx)。筛选与编辑保留在当前群，详情以主服务实例、群和成员身份定位。重加入产生新成员，不能凭相同昵称或 Agent 标识把上一份编辑交给新人。返回列表时优先将焦点交还原成员行。

成员操作使用[成员管理](../../../apps/web/src/workbench/features/group-member-management.tsx)。暂停成员接单、暂停全群派发和暂停整个 Agent 各有独立范围。展示远端成员时核实设备与实例，不能从本机同名 Agent 补齐模型、工作目录或设置入口。

详情中的「默认模型」反映后续新执行采用的设置，依次读取群专属会话、Agent、绑定配置。已开始的执行和它的重试仍按自己的[冻结设置](engines.md)运行。打开成员详情时，若已连接 Worker 的概览没有可靠的模型信息，客户端按需读取该设备的绑定与配置摘要。只对当前成员、当前设备实例显示结果，读取详情不发起连接或模型调用。

## 两步建群

[建群对话框](../../../apps/web/src/workbench/features/group-create-dialog.tsx)在当前群标签里打开。第一步按设备选择 Agent，未连接的设备只显示状态。选择按设备、运行实例和 Agent 标识区分。第二步设置群名、头像、群内别名、目录和回复模式。可退回增减成员，也可不选成员建空群。默认群名列出至多三人，更多时用前两人的名称和总人数生成，不调用模型。自动头像与群列表共用拼图。

目录取同一设备上该 Agent 最近使用的普通会话，按[会话列表的活动顺序](../../../apps/web/src/workbench/navigation/conversation-status.tsx)读取，排除群成员专属会话。无普通会话时取该设备的默认目录，也可以手选。只借用目录，每名成员都有独立的群专属会话。手动指定的助理必须在本次成员清单中。空群使用仅点名模式。

[建群请求](../../../packages/runtime-core/src/group-contracts.ts)通过 `POST /groups` 提交。本机成员在 `members` 中，远端成员在可选的 `remoteMembers` 中。选中群助理时传 `assistantMemberId`，自选头像时传 `avatar`。本机与远端合计最多 20 名。原有本机建群请求仍有效。

[远端准备](../../../apps/server/src/runtime/groups/create-remote.ts)核对所选设备的实例、Agent、目录和绑定。成功后[创建本机专属会话](../../../apps/server/src/runtime/groups/conversations.ts)，与[群记录、初始资料及成员](../../../packages/storage/src/groups.ts)在主服务同一事务内落库。主服务失败时列表中没有半成品群。Worker 不参与主库事务，可能已有隐藏的空专属会话，原样重试先按原身份核对并复用，不删除远端记录。

新参数的提交由[群服务](../../../apps/server/src/runtime/groups/service.ts)在主库记录成功请求的摘要。摘要包含目标设备、实例、目录和成员身份，排除会过期的远端目录选择凭据。原参数重新选择相同目录后仍能核对，使用同一群标识改写已成功的请求会被拒绝。普通的本机群沿用既有创建回执。创建响应丢失时先按原标识读取群。确认原群不存在才可用原标识重新提交。已经收到成功响应时，即使后续读取暂时找不到群，也只允许核对。详情见[创建结果匹配](../../../apps/web/src/workbench/features/groups-client.ts)。

## 群资料与创建回执

[群资料编辑器](../../../apps/web/src/workbench/features/group-profile.tsx)使用[共用头像上传](../../../apps/web/src/workbench/features/agent-profile.tsx)。没有自定义图片时，从当前在群成员中最多取四人拼图，空群使用内置熊猫头像。恢复自动头像后，成员变化会反映到拼图里。

群名和自定义头像属于主服务上的群。群的标识、成员绑定、群内专属会话、系统事件和历史署名不随改名变化。列表的置顶、已读、免打扰与归档单独保存。

- `GET /groups/:id/profile` 读取 [GroupProfile](../../../packages/runtime-core/src/group-contracts.ts)，包括 `name`、当前群配置版本 `revision`、`avatar` 及可选的最近保存标识 `lastRequestId`。没有独立资料记录的旧群沿用原名称，头像为 `null`。
- `POST /groups/:id/profile` 只接受 `GroupProfileUpdate` 的四个字段。客户端传入本次保存的 `requestId`、开始编辑时的 `expectedRevision`、去掉首尾空白的非空 `name`（最长 200 个 UTF-16 代码单元，排除控制字符）和 `avatar`。头像为 `null` 表示恢复自动拼图，或传入经[头像校验](../../../packages/runtime-core/src/agent-profile.ts)的内嵌 PNG。无效参数返回 400，版本冲突返回 409。
- [群存储](../../../packages/storage/src/groups.ts)在同一事务更新名称、递增群配置版本并写入 `runtime_group_profiles`。最近一次请求的标识、原版本和资料均相同才允许读回同一结果，不重复递增版本。图片只随资料和侧栏返回，不写入公开历史或普通群快照。
- 首次保存时记住建群名。改名后 `GroupSnapshot.creationName` 供创建回执核对，避免把已有群误判为另一个请求。未改名时沿用 `group.name`。核对仍要求原群、成员、会话与目录匹配。

保存回执未知时只读核对，最近提交标识和资料内容都匹配才确认成功。若另一端已更改，显示服务端名称和头像供比较。「保留我的修改」只保留与编辑起点不同的字段，未改动字段采用服务当前值。用户仍需手动保存。

## 群列表与已读位置

- `GET /groups` 仍返回基础群信息。侧栏通过 `GET /groups/sidebar` 批量读取 `GroupSidebarEntry[]`。每群附带最多四名在群成员的头像查询信息、待办与执行标记、偏好和未读数。有消息时返回最近一条公开消息的序号、作者、时间与正文前 240 个字符，合并连续空白。摘要不拼接工作目录、私有路径或投递详情。
- `POST /groups/:id/sidebar-preferences` 接收非空的 `GroupSidebarPreferencesPatch`。仅允许布尔值 `pinned`、`muted`、`archived` 和本群已有消息的正整数序号 `readThrough`。成功返回 `{ saved: true }`。同一主 Server 的客户端共用[群偏好表](../../../packages/storage/src/groups.ts)，只更新提交的字段，不改变群配置版本、派发或执行状态。
- 已读序号取新旧值中的较大值，避免其他标签或设备迟到的回执把已读消息重新标成未读。未读数只统计该位置之后的成员公开消息，跳过真人自己的消息和系统事件。阅读时的滚动位置仍由界面管理。只有当前主服务的活动群在前台跟随最新消息并实际显示末条时，才提交已显示的序号。切走、滚动查看上文、窗口失焦都不会自动读掉后续消息。相同序号自动提交失败后，可手动「标为已读」。

[工作台](../../../apps/web/src/workbench/use-workbench-shell.ts)切换主服务时清空群列表和群快照，迟到的旧服务响应不能重新写回。[群页](../../../apps/web/src/workbench/features/groups-page-model.ts)在当前标签激活并连接就绪时启动读取，重新连上后从主服务取最新状态。窗口回到前台时会触发读取，常规刷新间隔为上次请求结束后 1.5 秒。刷新只读，不重放离线期间的操作。列表和各群的消息快照分别核对请求顺序，某群刷新失败不阻止其他群同步偏好。

### 免打扰和归档

免打扰属于群，系统通知开关属于客户端。静音群用圆点表示未读。归档只隐藏列表项，新消息不会自动恢复群。两个设置都保留执行、审批、提问及接管请求。

[通知来源](../../../apps/web/src/workbench/features/notifications/events.ts)根据专用会话的 `purpose` 识别群任务。[投递时](../../../apps/web/src/workbench/features/notifications/use-notifications.ts)只对开启了完成提醒且新观察到的群任务[检查静音偏好](../../../apps/web/src/workbench/features/notifications/group-completions.ts)。即使没打开群页，同一批通知也只需读取一次主服务群列表。普通私聊和待办无需等待该查询。

远端成员的执行来自 Worker。仅在主服务上有相同标识的静音群时才按群读取快照，核对设备、群、成员、Agent 与专用会话，避免影响来自其他协调服务的同名群。绑定身份相符但运行实例改变时，暂时不能确认来源。此时或读取失败时，跳过此次可能已静音的完成提醒，不补发。作为主服务直连的 Worker 不继承另一台协调服务的静音设置。未读状态仍按群公开消息统计。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/groups/service.ts)、[api.ts](../../../apps/server/src/runtime/groups/api.ts)。路由包括 `/groups`、`/groups/:id/snapshot`、`/groups/:id/messages`、`/groups/:id/membership`、`/groups/:id/routing`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

界面回归见[工作台标签与待办跳转](../../../apps/web/src/workbench/layout/navigation-workbench.test.tsx)、[群聊页面](../../../apps/web/src/workbench/features/groups-page.test.tsx)与[远端成员](../../../apps/web/src/workbench/features/group-remote-member.test.tsx)。协调、投递与公开历史见[群服务](../../../apps/server/src/runtime/groups/service.test.ts)、[群协议](../../../apps/server/src/runtime/groups/protocol.test.ts)和[跨设备回归](../../../apps/server/src/runtime/remotes/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/group-contracts.ts)中的 `GroupRounds`、`Group`、`GroupMember`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/groups-page.tsx)进入。
