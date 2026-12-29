# 执行与持久化

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`packages/runtime-core/src/service-contracts.ts`, `apps/server/src/runtime/service.ts`, `apps/server/src/runtime/execution-runner.ts`, `apps/server/src/runtime/api.ts`
>
> 历史记录：[local-runtime.md](../archive/implementation/local-runtime.md)

## 职责与行为

Server 负责持久化和执行，SQLite 记录会话、执行及各功能回执。引擎适配器消费调度结果；Electron、Dashboard 都不另建一套执行队列。

[原生 CLI 会话关联](native-sessions.md)使用独立的数据表和请求回执，不进入托管会话快照、执行队列和事件序列。

[群资料](group.md#群知识引用与只读回执)在发布时区分公开预览和实际收件人可用的来源。主服务与 Worker 的[普通快照和执行响应](../../../apps/server/src/runtime/api.ts)及 `execution.stored` 事件通过 [projectExecution](../../../apps/server/src/runtime/service.ts) 省略群成员执行输入顶层的 `attachmentReferences` 和旧版本的 `knowledgeReferences`。同机可用的原件路径由[群工具](../../../apps/server/src/runtime/groups/tools.ts)在执行时提供，不回写为公开消息。存储中的原始执行输入不被投影改写，普通会话输入即使写有同名 JSON 字段也保持原文。

[执行记录](../../../packages/runtime-core/src/service-contracts.ts)的可选字段 `attemptStartedAt` 是执行设备为当前尝试写入的 ISO 时间，与轨迹中的 `attemptInfo.startedAt` 共用同一时刻。进入下一次运行时更新。快照和 `execution.stored` 事件随记录同步这个字段，旧记录可以缺失。是否仍在运行由 `status` 判定，不能只看时间字段。显示规则见[会话与队列](conversations.md)。

## 边界与故障处理

写入意图和原生调用跨进程，连接断开时必须能用原请求身份查回结果。不能仅根据客户端关闭或超时判定外部操作失败。需要确认停止时同时检查实例与运行状态。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/service.ts)、[execution-runner.ts](../../../apps/server/src/runtime/execution-runner.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 08–12、43 的回归入口包括[service.test.ts](../../../apps/server/src/runtime/service.test.ts)、[shutdown.test.ts](../../../apps/server/src/runtime/shutdown.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/contracts.ts)中的 `EngineCapabilities`、`Agent`、`AgentDocumentField`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/traces)进入。

发行入口 `pnpm package:server` 默认构建本机平台，可使用 `--platform` 明确选择构建目标。构建缓存、双平台工作流和显式输入的边界见[发布指南](../release/README.md)。

Server 安装与 SSH 传输接受新版三文件目录和完整的旧版五文件目录。选择时核对格式版本、清单与逐文件摘要，复制后按原目录的文件集合复验。
