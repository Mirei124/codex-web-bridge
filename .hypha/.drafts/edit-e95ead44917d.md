---
id: 0001
status: in_progress
kind: task-update
base_revision: 75954830755d0ecbb57e0dbea0f66f29c728eda5a547d8083712ef211237756a
target: intent/0001-electron-多机-agent-工作台
---

# Electron 多机 Agent 工作台

## Objective

将 Codex Web Bridge 演进为单用户、多机多 Agent 协作 Electron 应用。先确认需求，再做 Web Demo，体验确认后完善后端、远端 CLI 服务与桌面集成。macOS 优先。项目下直接管理会话，不设置任务实体；个人助理负责协调。

## Acceptance

- [ ] 用户确认对象关系、协作、记忆、运行与退出等关键语义及首批 Demo 验收范围。
- [ ] Web Demo 跑通已确认流程，并由用户确认交互细节。
- [ ] Codex/Claude、远端 CLI 服务、持久化与恢复落实并通过相关验证。
- [ ] Electron macOS 版本完成人工验收，Windows/Linux 按确认后的范围推进。

## Evidence

- docs/product/background.md：用户回答与背景。
- docs/product/gugu-feature-confirmation.md：稳定 ID 的功能取舍。
- docs/product/requirements-round-2.md：第二轮讨论；R01/R03/R06 的三项核心结论已确认，其余建议仍待确认。
- docs/product/README.md：阶段与执行证据入口。
- docs/product/demo-implementation.md：首版 Demo 覆盖、验证和限制；实现提交 639e769。

## Next Step

用户已授权纯界面 Demo，首版已实现。启动 `pnpm --filter @cwb/web dev:demo`，打开 `/demo.html` 评审助理、项目、会话、群聊、只读文件、cron、审批及三列布局。根据用户实际体验继续细化需求；自动跨会话近期背景注入保持后置。模型、远端 CLI 服务与 Electron 尚未接入，不把测试通过视为用户验收。

## Change History

- 2026-11-02：依据用户填写的 Markdown 建立长期任务；替换 animal-island、取消任务层级、不再支持最终独立 daemon/浏览器产品。自动化、移动端等条目存在差异，保留在第二轮讨论，不自行取消或扩张。

- 2026-11-02：用户确认同一 Agent 先串行执行、群聊可设置两种回应模式、所有定时能力统一接入通用 cron；覆盖早期“不做自动化”与仅保留两种定时场景的建议。队列、模式默认值、调度执行策略等仍留在第二轮讨论。

- 2026-11-02：用户确认 cron 本机由 Electron、远端由服务执行，错过默认补一次，未完成时合并重复触发。新增上下文隔离讨论，尚未确认共享记忆与严格隔离边界。

- 2026-11-02：用户明确暂不加入近期跨会话背景注入，实际出现记忆同步问题后再选择方法；相关提取与摘要方案不进入当前实现范围。既有 Agent memory.md 和 cron 整理方向保留。依据见 docs/product/requirements-round-2.md R01。

- 2026-11-02：用户指示“现在开始实现纯界面demo”。完成首版交互界面并提交 639e769，39 项前端测试、生产构建、全仓类型与格式检查通过；浏览器验证见 Demo 说明。阶段进入界面评审，未确认细节继续讨论，后端和 Electron 保留后续阶段。
