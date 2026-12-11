# Codex 引擎能力核对

核对版本：本机 `codex-cli 0.166.0`，2026-11-10。协议来自本机
`codex app-server generate-ts`；在线文档可能随版本变化。

## 保留会话切换目录

`ThreadResumeParams.cwd` 与 `TurnStartParams.cwd` 支持指定工作目录。官方
[App Server 文档](https://learn.chatgpt.com/docs/app-server)说明 turn 的 cwd
覆盖会用于后续轮次。

真实验证使用两个临时空目录、独立 owned app-server 进程及两次无工具模型请求：
先在 A 记住随机标记，结束进程后在 B 恢复同一 native thread，再询问标记及当前目录。
同一 native ID、恢复及最终 metadata.cwd 为 B、历史标记保留、模型报告 B 全部通过，
两次请求均未调用工具。临时目录及 owned 进程已清理；没有修改用户全局配置。

产品保持原会话与 native ID，仅允许没有未完成执行时切目录；忙时等待，不隐式中断、
迁移排队任务或创建目录快照。本验证不承诺历史目录持续具有写权限。

## 原生插话

使用 `turn/steer`，必须提供匹配当前轮的 `expectedTurnId`。它是追加当前轮输入，
不是新 turn，也不是立即取消当前工具。

同版本官方源码
[turn.rs](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/session/turn.rs#L465)
在下一次模型请求构建前消费 pending input；当前采样及其工具完成后检查是否需继续。
首步输入及自动压缩的某些续步会延后消费。因此不能承诺每次工具调用后立即插入。
该时机来自版本固定源码核对；真实追加链路证据见末尾，不以模型响应实验保证精确工具边界。

2026-11-10 用户确认跟随原生插话时机，替代严格工具调用边界插入要求。
只允许追加同一个 active conversation；其他会话继续排队，不混入上下文。
目标 turn 已结束的竞态不得静默重放为旧 turn 或其他会话输入。

## 等待时释放 Agent 执行位

本机协议有 `waitingOnApproval`、`waitingOnUserInput` 状态标记；user-input 请求还有
`isBlocking`，因此存在待回答请求本身不证明整个引擎已暂停。
未发现暂停/恢复当前 turn 的 RPC。`turn/interrupt` 是中断，不等于可恢复暂停。

[Hooks 文档](https://learn.chatgpt.com/docs/hooks)中的模型请求前后 Hook 输出仅作诊断，
不能阻止模型请求；工具 Hook 亦非所有执行路径的全局屏障。当前不声称已证明安全释放
执行位，继续保留原 slot。私有 stdio blocking 请求及并行收尾已实测；
用户确认保留严格串行、暂缓等待释放。未来若继续该能力，仍需可靠静止屏障，不能仅凭 pending 释放。

## 供应商与原生历史

官方 App Server 文档说明 provider 与历史不匹配时应返回 `modelProviderMismatch`。
本机 schema 包含此类型。仅对已 loaded thread 调用 resume 的覆盖尝试未拒绝，
不能据此认定支持切换。

随后使用新 owned app-server 冷进程、仅进程级参数及临时无凭据 provider 定义（指向
回环不可用端口），恢复本次验证自建的历史：在任何模型请求前返回 JSON-RPC
`-32600`，`data.type=modelProviderMismatch`。未修改用户 provider 配置，也未 fork。
因此不能静默实现“更改 native provider ID 且保持原 native 会话”；如需 fork 必须另行明确产品语义。
这不证明 cc-switch 的所有逻辑供应商切换都会改变 native provider ID；稳定 ID 下的代理路由
切换需结合 cc-switch 实际映射另行验证，不能泛化为所有供应商切换都需要 fork。

### 原生插话实测补证

2026-11-10 主 Agent 独立运行真实 HTTP→Codex→SQLite 探针通过：单个 execution、
相同 nativeTurnId 内追加后返回 accepted，模型实际消费并输出 `CWB_STEER_OK`；
相同 ID 再次 POST 只读原记录，snapshot 仅一个 steering 与一个 execution。
父执行 completed，SIGTERM 后服务退出 0，临时数据库/token 与 owned 进程已清理。
该证据证明本机原生追加链路，不保证固定在每个工具调用边界消费。

后续私有 RPC 阻塞、模型流/并行工具竞态与显式 opt-in 探针，见[等待 lease 调查](waiting-lease-investigation.md)。

### 稳定供应商 ID 的隔离路由补证

2026-11-10 主 Agent 使用本机 Codex 0.166.0、独立临时 `CODEX_HOME` 与两个回环
Responses SSE fixture 完成两次原生 turn；没有调用外部模型或读取用户认证配置。
第一进程以 `model_provider=custom` 请求端点 A，正常停止后，第二冷进程仍使用
`custom`，改为端点 B 与另一进程环境密钥，恢复同一 native thread 后完成下一轮。
断言两次请求分别仅到 A/B、使用对应测试 Bearer、第二轮请求包含第一轮助手历史，全部通过。
脚本 `/tmp/cwb-native-route-probe.mjs` 结束时停止 owned 进程/监听并删除临时目录。

此证据说明固定 native provider ID 时可保留历史并更换进程路由，不代表已经接入 cc-switch，
不证明不同真实供应商接受彼此的加密推理或特有消息，也未验证官方 OAuth 与第三方之间切换。
更改 native provider ID 的不匹配限制仍保留。

### 环境密钥与 OpenAI 认证标志的版本差异

同日主 Agent 另跑 `/tmp/cwb-native-auth-priority-probe.mjs`：本机 0.166.0、独立临时
`CODEX_HOME`、强制 `cli_auth_credentials_store="file"`，并在 owned 子进程中移除
`OPENAI_API_KEY` / `CODEX_API_KEY`。供应商同时设置 `requires_openai_auth=true` 与
`env_key` 时，两次回环请求仍分别使用指定环境密钥，冷恢复同 native ID 及历史通过。
全程仅回环 SSE fixture，没有用户认证文件、外部模型或真实 Keyring 操作。

这与核对时[官方认证文档](https://learn.chatgpt.com/docs/auth)中该标志忽略 env_key 的
描述不同；此处只记录已安装版本的受控行为，不推广到其他版本，也不把现有保守导入器
已拒绝的组合表述为支持。后续放宽导入须明确所支持版本与认证优先级，避免换错密钥。

### 恢复会话的推理档位

同日独立回环探针验证：第一进程设置 high，第二冷进程改进程配置为 low 后恢复同一会话，
`thread/resume.reasoningEffort` 与第二次模型请求仍是 high。`turn/start.effort=null`
同样保留 high；`thread/resume.config.model_reasoning_effort=null` 则在模型请求前被明确拒绝。
只有在下一次 `turn/start` 显式传 low 时，两次实际请求才分别为 high / low。
对应 `/tmp/cwb-native-effort-{probe,null-probe,config-null-probe,explicit-probe}.mjs`，
全部使用独立临时历史目录、回环 SSE fixture，未调用外部模型；owned 资源已清理。

`model/list` 提供 `defaultReasoningEffort`，但自定义模型可能不在目录中。本次目录含 12 项，
`gpt-6.1-sol` 默认 low，测试自定义模型无条目。2026-11-11 用户确认未设置时采用引擎目录的模型默认值，未知模型要求手动选择；
不能用 null、沿用旧值或 medium 硬编码来假称已经恢复模型默认。见本日产品决定。
