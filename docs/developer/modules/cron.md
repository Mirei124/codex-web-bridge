# 计划与定时任务

> 状态：现行 | 最后核对：2026-12-18
>
> 对应代码：`apps/web/src/workbench/features/cron-page.tsx`, `apps/server/src/runtime/cron/service.ts`, `apps/server/src/runtime/cron/api.ts`
>
> 历史记录：[cron-runtime.md](../archive/implementation/cron-runtime.md)

## 职责与行为

内嵌计划表单在所属面板左上角显示直接上级。新建返回列表，编辑返回原计划详情。远端表单不同时展示返回会话的按钮。

计划按执行设备的本地时区计算下次触发，可复用已有会话发送消息，也可执行 Bash 并按计划配置通知 Agent。一次性提醒与周期计划共用调度器。服务就绪后恢复调度，积压的触发合并，按每秒一项的门限进入普通队列，避免服务恢复时集中启动。

每天、每周在表单中生成原有五段 Cron 表达式，指定日期走一次性提醒。无法无损转换的已有表达式使用高级模式。消息与 Bash 的「立即触发」都要求确认会话、目录、动作和执行设备时间，计划版本变化后应重新核对。

计划表格在客户端按计划名、Agent 名、绑定会话标题或标识搜索，并按状态筛选。最近结果取该计划最后一条运行记录，已触发的一次性计划与执行成功分开呈现。计划列表与所选计划的详情、运行记录和编辑操作共享页面。宽屏时详情占用右侧空间，窄屏时排列在列表下方。选择计划不触发调度。

## 边界与故障处理

区分到点、放行和实际执行。暂停阻止后续放行，已经进入 Agent 队列的本轮继续。消息计划明确失败耗尽重试会暂停；Bash 计划按已保存的失败策略暂停或下次照常；回执未知时先核对，不能当作明确失败另发一次。Agent 创建的 Bash 提案需处理审批。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/cron/service.ts)、[api.ts](../../../apps/server/src/runtime/cron/api.ts)。路由包括 `/cron/snapshot`、`/cron/plans`、`/cron/plans/:id/enabled`、`/cron/plans/:id/run`、`/cron/runs/:runId`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 17、53–56 的回归入口包括[schedule.test.ts](../../../apps/server/src/runtime/cron/schedule.test.ts)、[service.test.ts](../../../apps/server/src/runtime/cron/service.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/cron-contracts.ts)中的 `CronAction`、`CronBashInput`、`CronBashAttempt`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/cron-page.tsx)进入。
