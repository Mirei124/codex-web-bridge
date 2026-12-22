# 浏览器工作台网关

> 状态：现行 | 最后核对：2026-12-22
>
> 对应代码：`apps/web/src/dashboard/app.tsx`, `apps/web/src/dashboard/bridge.ts`, `apps/dashboard/src/gateway.ts`, `apps/dashboard/src/options.ts`
>
> 历史记录：[zero-argument-startup.md](../archive/implementation/zero-argument-startup.md)

## 职责与行为

每个 Dashboard 实例连接一个主 Server。网关生成启动口令，维护浏览器会话、CSRF、固定 RPC 和事件流。工作台渲染共享客户端页面，凭据和服务连接由网关持有。

[登录入口](../../../apps/web/src/dashboard/main.tsx)在工作台挂载前就使用[全局配色](desktop.md)，初次渲染读取此客户端的明暗偏好。登录卡片复用工作台输入框和图标按钮。通过「显示临时口令」和「隐藏临时口令」切换输入框可见性，登录仍经 Dashboard 网关处理。

选择「跟随系统」时，登录后工作台会响应系统外观切换。停留在登录页期间切换系统外观，需要刷新页面才能读取新模式。

## 边界与故障处理

本机默认发现使用私有连接文件。开放网络访问需显式配置对外 origin；反代负责 HTTPS。浏览器里的目录选择、任务和资料属于执行设备；网页人工接管需要同机 Electron。

[浏览器通信层](../../../apps/web/src/dashboard/bridge.ts)将来源目录、设备、引擎配置、资源、项目、计划和默认设置的读取失败与写入结果未知分开提示。读取请求遇到网络错误时可重新读取。写入失去回执时仍需只读核对，不自动重发。登录过期继续走重新登录流程。

主服务与 Worker 的项目列表、单个项目和按请求 ID 查询操作记录都属于读取。查询原操作失败时，[项目客户端](../../../apps/web/src/workbench/features/projects/client.ts)保留待核对请求，并禁止重复保存。创建、更新、归档和移动会话丢失回执时仍按结果未知处理。回归见[传输测试](../../../apps/web/src/dashboard/bridge.test.ts)与[项目状态测试](../../../apps/web/src/workbench/features/projects/client.test.ts)。

## 接口与验证

主要实现及注册入口按调用职责分别见[gateway.ts](../../../apps/dashboard/src/gateway.ts)、[options.ts](../../../apps/dashboard/src/options.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 01、47 的回归入口包括[gateway.test.ts](../../../apps/dashboard/src/gateway.test.ts)、[events.test.ts](../../../apps/dashboard/src/events.test.ts)。

发行入口 `pnpm package:dashboard` 默认构建本机平台，可使用 `--platform` 明确选择构建目标。构建缓存、双平台工作流和显式输入的边界见[发布指南](../release/README.md)。

默认包目录直接包含可执行程序或安装包、校验和及清单。第三方声明写入清单中的 thirdPartyNotices。
