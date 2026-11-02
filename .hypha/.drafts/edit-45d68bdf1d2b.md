---
id: 0001
status: in_progress
kind: task-update
base_revision: 07f3acbb8cb5c2adebea0d7a5bc3a55b050533c36afac4a0ff022c9556c11aa0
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

## Next Step

已确认同一 Agent 串行、群聊两种模式可设置、所有定时功能统一使用通用 cron。自动跨会话近期背景同步已后置，遇到实际记忆同步问题再评估。继续明确队列等待/插入、群聊默认与作用域、上下文隔离其余细节、cron 重试与退出后调度策略，再补齐页面与模拟数据验收；尚不开始实现。

## Change History

- 2026-11-02：依据用户填写的 Markdown 建立长期任务；替换 animal-island、取消任务层级、不再支持最终独立 daemon/浏览器产品。自动化、移动端等条目存在差异，保留在第二轮讨论，不自行取消或扩张。

- 2026-11-02：用户确认同一 Agent 先串行执行、群聊可设置两种回应模式、所有定时能力统一接入通用 cron；覆盖早期“不做自动化”与仅保留两种定时场景的建议。队列、模式默认值、调度执行策略等仍留在第二轮讨论。

- 2026-11-02：用户确认 cron 本机由 Electron、远端由服务执行，错过默认补一次，未完成时合并重复触发。新增上下文隔离讨论，尚未确认共享记忆与严格隔离边界。

- 2026-11-02：用户明确暂不加入近期跨会话背景注入，实际出现记忆同步问题后再选择方法；相关提取与摘要方案不进入当前实现范围。既有 Agent memory.md 和 cron 整理方向保留。依据见 docs/product/requirements-round-2.md R01。
