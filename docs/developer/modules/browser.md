# 网页操作与人工接管

> 状态：现行 | 最后核对：2026-12-17
>
> 对应代码：`apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/browser/service.ts`, `apps/server/src/runtime/browser/api.ts`
>
> 历史记录：[embedded-browser.md](../archive/implementation/embedded-browser.md)

## 职责与行为

浏览器状态页可以出现在标签中。原生网页仍由同机 Electron 主窗口呈现，独立窗口提供回到主窗口的入口。Dashboard 不会通过移动或恢复标签获得网页控制权。

执行服务管理每个 Agent 的租约、操作和续行记录。同机 Electron 提供实际浏览器与登录状态；独立主服务通过私有本地绑定登记宿主。Dashboard 和远端客户端可看状态。

## 边界与故障处理

接管和归还操作位于浏览器工具栏顶部。归还备注按需展开，收起时保留已填写的文字。标签和地址输入仍位于原生内容上方，不改变网页的原生定位边界。

人工操作期间阻止自动网页操作，其他工作仍可运行。归还时可以附备注，按点击时的目标会话排队通知。任务取消后不恢复已取消的执行。点击或提交结果未知时先核对，避免重复提交表单。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/browser/service.ts)、[api.ts](../../../apps/server/src/runtime/browser/api.ts)。路由包括 `/browsers`、`/browsers/agents/:agentId`、`/browsers/operations/:id`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 19、50、57 的回归入口包括[human-handoffs.test.ts](../../../apps/server/src/runtime/browser/human-handoffs.test.ts)、[continuations.test.ts](../../../apps/server/src/runtime/browser/continuations.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/browser-contracts.ts)中的 `BrowserOwner`、`BrowserTakeoverRequest`、`BrowserState`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/browser)进入。
