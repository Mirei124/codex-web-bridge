# 引擎配置与原生执行

> 状态：现行 | 最后核对：2026-12-17
>
> 对应代码：`apps/web/src/workbench/features/engine-configurations.tsx`, `apps/server/src/runtime/engine-configuration/service.ts`, `apps/server/src/runtime/engine-configuration/api.ts`
>
> 历史记录：[engine-configuration.md](../archive/implementation/engine-configuration.md)

## 职责与行为

Codex 和 Claude 使用各自的原生适配器。配置在执行设备上预览、确认导入，之后由应用管理。Codex 的 ChatGPT 登录失效后重新通过原生客户端登录并显式导入；Claude 直连供应商，环境变量优先于 settings.json 的相应设置。

从左侧选择已有配置时先显示只读详情，点「编辑配置」后才能修改。引擎配置页可以直接设置 API Key。编辑现有配置时保留或显式替换凭据，保存后不回显密钥。Agent 绑定的是同一引擎下的配置，选择与写入凭据分开进行。

## 边界与故障处理

Codex 先使用会话显式指定的推理档位，否则使用连接配置的默认档位。两者都未指定时才解析模型目录。目录外模型需要用户明确选择，阻塞时通过原执行继续，不重新发送消息。

排队固定用户消息，实际启动前解析有效配置和模型。区分未确定的设置与已冻结的执行参数；重试应核对原执行身份。公开状态与凭据分开，避免在渲染器或诊断中回显认证文件。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/engine-configuration/service.ts)、[api.ts](../../../apps/server/src/runtime/engine-configuration/api.ts)。路由包括 `/engine-configurations`、`/agents/:id/engine-configuration`、`/engine-configurations/codex/:id/auth-import-preview`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 02、09–12、43 的回归入口包括[chatgpt-auth.test.ts](../../../apps/server/src/runtime/engine-configuration/chatgpt-auth.test.ts)、[runtime.test.ts](../../../apps/server/src/runtime/engine-configuration/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/engine-configuration-contracts.ts)中的 `EngineConfigurationReference`、`AgentEngineConfiguration`、`EngineConfigurationSummary`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/engine-configurations)进入。
