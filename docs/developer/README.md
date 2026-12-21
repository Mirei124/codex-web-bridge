# 开发者入口

| 当前任务               | 起点                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------- |
| 分派需求与逐项验收     | [协作协议](collaboration.md) · [总清单](../../TODO.md)                                            |
| 修改界面和复用组件     | 先读[界面规范](../../DESIGN.md)，再看[增量检查](development.md#检查与文档)                        |
| 逐页迁移前端           | [迁移计划](requirements/frontend-migration.md) · [逐文件清单](requirements/frontend-inventory.md) |
| 修改某个功能           | [源码路由表](source-map.md)列出各主题的唯一现行说明、实现和回归测试                               |
| 确定跨进程职责和接口   | [架构](architecture.md) · [IPC 清单](modules/ipc.md)                                              |
| 从源码启动、修改和检查 | [开发环境](development.md) · [工程约定](engineering-conventions.md) · [易错点](gotchas.md)        |
| 查找设计理由           | [决策记录](decisions/README.md)                                                                   |
| 构建和验收安装包       | [发布流程](release/README.md)                                                                     |
| 复查某一次交付的证据   | [历史归档](archive/README.md)                                                                     |

主 Agent 维护计划和验收状态，固定实现 Agent 拆任务、实现、自审并返回摘要，独立复核 Agent 验证后交主 Agent 关单。一次交付围绕可从正常入口验证的功能，记录所用平台、未测边界与剩余工作；结论回写到对应模块，历史记录保留当时的语境。后续仍须区分 macOS 通知中心点击与瞬时横幅点击，两者的操作证据不同。
