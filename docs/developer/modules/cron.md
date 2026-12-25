# 计划与定时任务

> 状态：现行 | 最后核对：2026-12-25
>
> 对应代码：`apps/web/src/workbench/features/cron-page.tsx`, `apps/web/src/workbench/features/cron/bash-fields.tsx`, `apps/web/src/workbench/features/cron/client.ts`, `apps/web/src/workbench/features/cron/remote-page.tsx`, `apps/web/src/workbench/components/ui/table.tsx`, `apps/web/src/workbench/components/ui/detail-split.tsx`, `apps/web/src/workbench/features/requests.tsx`, `apps/server/src/runtime/cron/proposals.ts`, `apps/server/src/runtime/cron/service.ts`, `apps/server/src/runtime/cron/api.ts`
>
> 历史记录：[cron-runtime.md](../archive/implementation/cron-runtime.md)

## 职责与行为

内嵌计划表单在所属面板左上角显示直接上级。新建返回列表，编辑返回原计划详情。远端表单不同时展示返回会话的按钮。

列表区分尚未读取、读取中、读取失败、没有计划和筛选无匹配。只有成功取得空列表才显示「还没有计划」。重读期间保留已有计划，读取失败不改变调度状态。

Agent 通过[计划工具](../../../apps/server/src/runtime/cron/tools.ts)新建时用 `cron_create`，编辑时先通过 `cron_list` 读取原计划和版本，再用 `cron_edit` 提交 `id`、`expectedRevision` 与要改的字段。新建不能覆盖同标识的其他计划，编辑不能隐式创建，也不能更换已有计划的绑定会话。旧 `cron_save` 继续接受原调用。三个入口共用执行设备的服务、时区和 Bash 审批，见[工具清单](agent-tools.md)。

Agent 提议的 Bash 计划通过 `cron.bash-proposal` 回到原会话。审批卡显示命令、工作目录和时间、重试、通知等设置。只有显式激活批准或拒绝按钮才提交决定。在拒绝原因里按回车不能批准。请求携带原执行、尝试、原生回合和请求标识，使用 `answers.choice` 发送单个 `approve` 或 `decline`，非空的拒绝原因放在 `answers.reason`。服务端再次核对提案与执行尝试的对应关系。

计划按执行设备的本地时区计算下次触发，可复用已有会话发送消息，也可执行 Bash 并按计划配置通知 Agent。一次性提醒与周期计划共用调度器。服务就绪后恢复调度，积压的触发合并，按每秒一项的门限进入普通队列，避免服务恢复时集中启动。

每天、每周在表单中生成原有五段 Cron 表达式，指定日期走一次性提醒。无法无损转换的已有表达式使用高级模式。消息与 Bash 的「立即触发」都要求确认会话、目录、动作和执行设备时间，计划版本变化后应重新核对。

[计划表格](../../../apps/web/src/workbench/components/ui/table.tsx)保留计划名称、Agent、绑定会话、周期、下次执行、最近结果和状态七列。只有表格区域可横滚，支持键盘聚焦。列表在客户端按计划名、Agent 名、绑定会话标题或标识搜索，并按状态筛选。最近结果取该计划最后一条运行记录，已触发的一次性计划与执行成功分开呈现。

计划列表与所选计划的详情、运行记录和编辑操作共享页面。[详情布局](desktop.md)按计划面板自身宽度决定是否在右侧显示详情。远端设备详情中的计划可独立切换到上下排列。关闭详情后列表占满面板，选中同一计划可重新打开。选择计划不触发调度。

## 边界与故障处理

区分到点、放行和实际执行。暂停阻止后续放行，已经进入 Agent 队列的本轮继续。消息计划明确失败耗尽重试会暂停；Bash 计划按已保存的失败策略暂停或下次照常；回执未知时先核对，不能当作明确失败另发一次。Agent 创建的 Bash 提案需处理审批。

写入结果未知时，「只读核对原操作」使用原操作标识，退出核对不会撤销提交。运行历史按需读取 Bash 各次尝试、退出码、已截取的输出和通知状态。打开该次运行的会话时使用运行记录中的绑定信息。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/cron/service.ts)、[api.ts](../../../apps/server/src/runtime/cron/api.ts)。路由包括 `/cron/snapshot`、`/cron/plans`、`/cron/plans/:id/enabled`、`/cron/plans/:id/run`、`/cron/runs/:runId`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 17、53–56 的回归入口包括[schedule.test.ts](../../../apps/server/src/runtime/cron/schedule.test.ts)、[service.test.ts](../../../apps/server/src/runtime/cron/service.test.ts)。

前端核对[计划列表和表单](../../../apps/web/src/workbench/features/cron-page.test.tsx)、[草稿与回执](../../../apps/web/src/workbench/features/cron/client.test.ts)、[远端计划入口](../../../apps/web/src/workbench/features/cron/remote-page.test.tsx)和[远端适配](../../../apps/web/src/workbench/features/cron/remote.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/cron-contracts.ts)中的 `CronAction`、`CronBashInput`、`CronBashAttempt`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/cron-page.tsx)进入。
