# Codex 等待与 Agent 执行位调查

版本：`codex-cli 0.166.0`，官方 tag `rust-v0.166.0` 对应 commit
`6ff1e1ca3b30fc8b914720681fcf5fe62e95f856`。2026-11-10。
本记录是能力调查，不改变当前串行调度或宣称等待释放已完成。

## 已确认的阻塞基础

- [核心 request_user_input](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/session/mod.rs#L3388)
  把回答 sender 放进 active turn，发送请求后等待 oneshot receiver。当前路径未依据
  autoResolutionMs 安排自动回答计时；该字段目前为 None。
- [App Server 回答处理](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/app-server/src/bespoke_event_handling.rs#L1675)
  等待 private RPC 回答后才向核心提交 UserInputAnswer；通道错误可能提交空回答，
  因此不能在 lease 释放期间主动断开连接并假定仍停在原地。
- [命令审批](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/session/mod.rs#L3080)
  同样等待 oneshot。回答必须先持久化，再重新取得同 Agent 执行位，之后才发给原生请求。
- [waiting 状态](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/app-server/src/thread_status.rs#L209)
  是 pending request 计数，并不是“整个引擎已无活动”的证明。

## 原生请求出现不是完整静止屏障

[工具 dispatch](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/stream_events_utils.rs#L350)
在模型 SSE 完成前就可以开始，当前模型流仍可能继续。工具运行在
[并行执行 gate](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/tools/parallel.rs#L286)
内；request_user_input 默认独占 gate，但 exec_command 支持并行，审批期间可能还有其他
工具在执行。已有后台资源也不由单个 pending request 证明已停止。

固定版本 schema 中未找到模型请求已结束的公开通知，或全局暂停/恢复 turn 的 RPC。
在线文档出现的后台终端 API 也不能直接当成本机此版本已支持的能力。

源码中的[同步 PostModelRequest Hook 路径](https://github.com/openai/codex/blob/rust-v0.166.0/codex-rs/core/src/session/turn.rs#L2726)
会 defer tool dispatch，并在当前模型请求结束后等待 Hook 完成，是可继续调查的屏障方向。
这不等于已经证明所有工具、后台资源及异常恢复路径都受控；Hook trust、超时与覆盖范围
仍需验证，不能用一个长时间 Hook 或“暂时没事件”冒充安全暂停。

## 本机二进制与受控 provider 实测

仓库保存了显式 opt-in 可复现探针：

```sh
pnpm --filter @cwb/codex-client build
pnpm --filter @cwb/codex-runtime build
CWB_CODEX_WAIT_PROBE=1 node packages/codex-runtime/scripts/probe-waiting.mjs input
CWB_CODEX_WAIT_PROBE=1 node packages/codex-runtime/scripts/probe-waiting.mjs input-default
CWB_CODEX_WAIT_PROBE=1 node packages/codex-runtime/scripts/probe-waiting.mjs approval
```

探针当前用于 Linux/Unix 环境（/usr/bin/env 与 sleep/printf）。
使用真实安装的同版本 Codex、临时 CODEX_HOME、私有 stdio 与 owned 回环 Responses fixture，
不调用外部模型，不修改用户全局配置/凭据。审批场景仅执行 sleep/printf，升级审批选择拒绝。
探针结束确认 owned 进程退出并清理临时目录。

实测输入和审批均在 fixture 尚未发送 response.completed 时发出 pending RPC；延迟回答
3 秒期间没有第二次模型请求，回答后才出现第二次请求并 completed。审批出现时另一个
并行命令尚未完成，但在 hold 期间自然完成。这直接证明不能只看到审批就释放执行位。
默认模式 isBlocking=false 也须结合实际 receiver 行为判断，不能从该布尔值推出全局暂停。

## 后续实现约束

安全释放仍需确认当前模型流结束、其他可运行工具静止，以及异常/断线不导致原生自行推进。
用户回答先落库为待恢复，取得 Agent lease 后才回原生 RPC；不能直接 respond 造成重叠。
恢复等待和新执行必须共用同一调度入口，取消需确认，不自动重放未知副作用。

当前保留串行 slot 是未验证能力的工程边界，不是撤销产品的等待释放要求。下一步需选择
并验证可证明静止的引擎边界，再实现 lease 状态机；尚未选择修改原生引擎或放宽串行语义。

## 用户确认的当前范围

2026-11-10 用户选择保留严格串行，等待释放暂缓实现。当前保持 slot，不允许 pending 后
另一个会话与当前模型流/工具收尾重叠。此决定覆盖此前“等待释放仍需继续工程实现”的当前
推进要求；未来有可靠引擎边界后再评估。

主 Agent 已独立重跑本机 approval 探针通过：pending 时流/并行工具仍未结束，hold 期间
仅一次请求，拒绝后第二次请求并 completed，owned 资源确认清理。
