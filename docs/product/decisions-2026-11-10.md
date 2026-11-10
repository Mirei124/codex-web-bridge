# 2026-11-10 产品决定

## Codex 原生插话

用户确认：“codex原生的插话是在什么时候插入的，按那个来”。

采用原生 `turn/steer` 的消费时机，覆盖此前严格工具调用边界插入要求。
绑定同一 active conversation 与 expected native turn ID；不将其他会话消息加入当前会话。
同 Agent 的其他会话仍排队。目标轮次已结束时明确报告，不静默向旧轮或新轮重放。

目录切换仍保留原会话与 native ID；已有忙时拒绝约束继续适用，不自动中断执行。
能力核对与真实验证边界见[引擎能力记录](../implementation/engine-capabilities.md)。
