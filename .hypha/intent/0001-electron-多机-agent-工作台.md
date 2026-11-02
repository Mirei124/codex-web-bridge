---
id: 0001
status: in_progress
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
- docs/product/requirements-round-2.md：第二轮讨论与建议，尚未确认。
- docs/product/README.md：阶段与执行证据入口。

## Next Step

等待用户填写第二轮讨论中的关键结论；先收敛对象关系和协作流程，再展开页面与模拟数据验收，不开始实现。

## Change History

- 2026-11-02：依据用户填写的 Markdown 建立长期任务；替换 animal-island、取消任务层级、不再支持最终独立 daemon/浏览器产品。自动化、移动端等条目存在差异，保留在第二轮讨论，不自行取消或扩张。
