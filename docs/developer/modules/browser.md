# 网页操作与人工接管

> 状态：现行 | 最后核对：2026-12-27
>
> 对应代码：`apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/browser/service.ts`, `apps/server/src/runtime/browser/api.ts`, `apps/web/src/workbench/features/browser/page.tsx`, `apps/web/src/workbench/features/browser/client.ts`, `apps/web/src/workbench/features/browser/return-controls.tsx`, `apps/desktop/src/browser/presenter.ts`, `apps/desktop/src/browser/view-layer.ts`, `packages/desktop-contracts/src/browser-chrome.ts`, `apps/desktop/src/browser/agent-browser-driver.ts`, `packages/runtime-core/src/browser-commands.ts`
>
> 历史记录：[embedded-browser.md](../archive/implementation/embedded-browser.md)

## 职责与行为

「浏览器」是[工作区标签](desktop.md)，页面内的网页标签仍由浏览器宿主管理。切换工作区标签不会关闭已打开的网页。原生网页仍由同机 Electron 主窗口呈现，独立窗口提供回到主窗口的入口。Dashboard 不会通过移动或恢复标签获得网页控制权。

执行服务管理每个 Agent 的租约、操作和续行记录。同机 Electron 提供实际浏览器与登录状态；独立主服务通过私有本地绑定登记宿主。Dashboard 和远端客户端可看状态。

## 边界与故障处理

[浏览器工具](../../../apps/server/src/runtime/browser/tools.ts)先核对 requestId、必需字段、快照引用及命令取值。无效接管理由或格式错误的标识在派发前返回 not-sent。真实派发后的结果不确定仍须按原回执核对，不因校验调整而重放。

填写表单时，[桌面驱动](../../../apps/desktop/src/browser/agent-browser-driver.ts)通过 agent-browser 0.38.2 的 `batch --bail --json` 接口把一条 fill 命令作为 JSON 写入标准输入。文本可以为空或以减号开头，不进入进程参数。原生助手会回显整条命令，驱动只返回已确认的元素引用。传输中断、超时或无法核实回执时按结果未知处理。该边界不限制网页本身读取表单内容。

[浏览器页面](../../../apps/web/src/workbench/features/browser/page.tsx)在工具栏上方放置接管和归还操作。标签选择与关闭是独立按钮，选择按钮用 `aria-pressed` 表达当前项。切页会向宿主发命令，所以键盘聚焦不切页。新建按钮留在滚动区外。切换和尺寸变化时让当前标签可见，普通状态轮询保留用户的横滚位置。地址草稿与当前网页分开，组合输入期间回车不导航。导航须带当前手动浏览或接管的标识和版本。

原生网页独立于渲染层。浏览器页从主进程规定的网页上边界扣除工作区标签等已占高度，按实际缩放计算工具栏高度。工具栏换行、展开备注和缩放后重新测量可用视口，主进程按[布局约束](../../../packages/desktop-contracts/src/browser-chrome.ts)校验它。浮层通过 [BrowserClient.coverPresentation](../../../apps/web/src/workbench/features/browser/client.ts) 等待网页让出显示区域。[功能栏分隔线](desktop.md)开始拖动时自动申请遮挡。确认网页已隐藏后才调整宽度，结束时先核对布局边界再恢复网页。隐藏只影响展示，不能据此判断控制权已经释放。自动操作期间由[输入遮罩](../../../apps/desktop/src/browser/input-shield.ts)阻断人工输入。

人工操作期间阻止自动网页操作，其他工作仍可运行。任务接管归还到原任务，取消后不再续行。独立手动浏览允许直接结束，也可通知 Agent。[服务](../../../apps/server/src/runtime/service.ts)优先取正在运行的会话，否则取最近一次执行所属会话。尚无执行才取最近的普通会话。排除 Worker 群会话，群成员须仍在群内且有对应的原投递。没有目标时不新建会话。

[归还控件](../../../apps/web/src/workbench/features/browser/return-controls.tsx)收起时保留备注。手动浏览写入备注后若目标会话变化，须重新选择原目标或新目标。提交时固定收件人，回执丢失先查询原操作。网页点击或提交结果未知时不自动重放。需人工核对的记录由本机确认，解除限制不代表原操作成功。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/browser/service.ts)、[api.ts](../../../apps/server/src/runtime/browser/api.ts)。路由包括 `/browsers`、`/browsers/agents/:agentId`、`/browsers/operations/:id`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

入口回归见[工作台页面](../../../apps/web/src/workbench/features/browser/page.test.tsx)、[状态与命令](../../../apps/web/src/workbench/features/browser/client.test.ts)和[原生展示](../../../apps/desktop/src/browser/presenter.test.ts)。规格 19、50、57 的回归入口包括[human-handoffs.test.ts](../../../apps/server/src/runtime/browser/human-handoffs.test.ts)、[continuations.test.ts](../../../apps/server/src/runtime/browser/continuations.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/browser-contracts.ts)中的 `BrowserOwner`、`BrowserTakeoverRequest`、`BrowserState`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/browser)进入。
