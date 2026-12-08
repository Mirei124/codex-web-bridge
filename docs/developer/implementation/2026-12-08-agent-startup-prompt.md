# Agent 启动提示词与固定目录回归

适用规格 04、41、08，以及规格 14 的会话目录约束。[确认规格](../product/2026-11-24-confirmed-workbench.md) · [交付清单](2026-11-24-workbench-delivery.md)

- [x] 核对主 Server 和 Worker 工作区的资源库入口。两处都按 Agent 管理 `prompt.md`，与各自 Agent 详情共用文件和草稿。现有定向用例覆盖实际入口、Agent 隔离、版本冲突及未知保存回执。
- [x] 核对执行设备上的保存及首发生效。Server 首发路由回归验证完整 Markdown 在首发时冻结，保存更新后原会话下轮沿用原快照，新会话使用新快照。Worker 协议回归验证原文读写、同设备其他 Agent 隔离及 CAS 冲突。
- [x] 核对引擎消费。Codex 子进程夹具验证新建和续用原生线程时都通过 `developerInstructions` 发送冻结值并保留底层指令。安装版 Claude CLI 在本机模拟 API 下验证两种认证方式、原会话同目录恢复历史及原快照、新目录独立会话只接收新快照，并保留隔离和取消断言。
- [x] 迁移 Codex 旧改目录用例。已有会话改目录明确失败，续发原生线程及显式 cwd 保持，新目录另建会话后使用新的原生线程和显式 cwd。
- [x] 自审并运行定向回归。Server 三组 92 项，Web 四项，Codex 25 项，Claude 常规 14 项和安装版回环两项均通过。Server 与两个引擎的类型检查、变更文件 Prettier 和 `git diff --check` 通过。

本轮生产代码已有对应行为。Codex 使用协议夹具，Claude 使用安装版 CLI 和本机模拟 API；两者均未请求真实模型供应商。
