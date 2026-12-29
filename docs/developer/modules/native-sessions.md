# 原生 CLI 会话

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/server/src/runtime/native-sessions/service.ts`, `packages/runtime-core/src/native-sessions.ts`, `packages/storage/src/native-sessions.ts`
>
> 历史记录：[托管会话与本机存储的早期设计](../archive/implementation/local-runtime.md)

## 服务边界

主服务与 Worker 各自在 [RuntimeService](../../../apps/server/src/runtime/service.ts) 创建 `nativeSessions`。它只管理栖台与 CLI 原生 ID 的关联，不创建 Agent、托管会话或执行，也不准备提示词、工具或凭据。这里是进程内接口。引擎的[恢复试验](engines.md#原生会话互操作验证)与[后续应用接入](../requirements/native-sessions.md)单独追踪。

## 身份与目录

同一数据库沿用 `store.groups.identity()` 提供的持久设备标识，无需加入任何群。SQLite 表 `runtime_native_sessions` 对设备、引擎、原生环境标识和原生 ID 联合去重。环境标识只用于区分来源，不存放认证。用 `list` 和 `read` 查询关联的当前状态。

调用方先核实顶层来源。`confirmDiscovered` 再校验设备、服务实例、来源字段和规范目录，返回仅在该服务内有效的对象。普通 JSON 对象、其他实例或其他来源的证明不能传给 `associate` 建立关联。服务重启后需重新核实，再次导入同一来源仍打开原关联。目录不符时拒绝复用，移动项目不改工作目录。项目归档后保留已有的关联，允许重复打开和移出，不再接收新关联。

## 写入与回执

`associate`、`move` 和 `remove` 将变更与请求回执放入同一事务。移动及解除必须指定关联 ID 和预期修订号。解除不操作原生文件，重新关联分配新 ID，防止迟到的旧操作影响新关联。

`runtime_native_session_mutations` 仅保留请求 ID、请求摘要、操作类型、关联 ID 和当时的修订号。同一请求重放返回原回执，复用请求 ID 改参数会被拒绝。`receipt` 不能用来判断关联现在是否存在。回归见[服务测试](../../../apps/server/src/runtime/native-sessions/service.test.ts)。
