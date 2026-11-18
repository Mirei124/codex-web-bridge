# 产品需求讨论入口

当前产品交付 Electron（Linux/macOS）、独立 Server CLI 和 Dashboard CLI 浏览器工作台。
已实现范围与剩余验收以[当前状态](../implementation/product-status-2026-11-15.md)、
[交付运行时记录](../implementation/delivery-runtime.md)和[架构](../architecture.md)为准。
本目录保存用户需求与取舍依据；日期较早的提案和阶段记录不能覆盖后续决定，也不代表当前实现状态。

## 阅读入口

- 最新交付方向：[11-15 决定](decisions-2026-11-15.md)、[11-16 Electron 交付决定](decisions-2026-11-16.md)。
- 浏览器宿主、未知结果与范围边界：[11-11 决定](decisions-2026-11-11.md)、[11-12 决定](decisions-2026-11-12.md)、[11-13 决定](decisions-2026-11-13.md)。
- 引擎配置自主维护：[11-10 决定](decisions-2026-11-10.md)；切目录保留会话等规则：[11-09 决定](decisions-2026-11-09.md)。
- 原始范围与待确认条目：[背景](background.md)、[GuGu 功能确认清单](gugu-feature-confirmation.md)、[第二轮需求](requirements-round-2.md)、[未决事项](pending-decisions.md)。清单中的建议与空白不代表批准；删除需求标为“不做”，保留讨论依据。
- 参考界面：[Demo 启动与验证](demo-implementation.md)。纯界面 Demo 保留用于后续界面参考，模拟行为不作为真实后端或 Dashboard 能力的证明。

下方变更记录保留当时阶段语境；后续决定覆盖冲突的旧建议。详细验收证据保留在各模块的
`docs/implementation` 记录中，不在此重复维护功能进度副本。Hypha 长期任务 `0001` 链接本目录。

## 变更记录

- 2026-11-02：根据用户指示建立需求讨论入口；参考版本见 ../../references/sources.lock.json。当时尚无功能取舍确认。

- 2026-11-02：读取用户填写的范围与功能选择，建立第二轮讨论稿；未开始 Demo 或后端实现。

- 本轮确认：同一 Agent 先串行执行；群聊可设置仅 @ 回应或由助理分派；所有定时能力统一使用通用 cron。细节见第二轮 R01/R03/R06，其余未决项继续保留。

- 本轮后置：自动提取近期跨会话事件及背景注入；实际出现记忆同步问题后再评估方案。

- 2026-11-02：用户授权开始纯界面 Demo；首版实现于 `639e769`，入口 `/demo.html`，39 项前端测试、构建、类型和浏览器检查通过。等待用户评审，不推进真实后端。

- 2026-11-04：[界面反馈与架构决定](decisions-2026-11-04.md) 明确侧栏文件/Git、中央 Agent 配置、SSH 目录选择、服务端职责、cc-switch 复用、身份/引擎固定及上下文处理后置。覆盖此前冲突建议。

- 2026-11-04：反馈界面已落实（`6d78e1a`），包含右侧文件/Git、中央 Agent 提示词与 Skills/MCP、SSH 目录选择、身份/引擎固定及目录变更限制；42 项前端测试、构建和浏览器验证通过。真实后端仍未接入。

- 2026-11-04：用户确认远端回环服务通过 SSH 转发访问；桌面壳进入 [Tauri/Electron 评估](desktop-runtime-evaluation.md)，尚未决定迁移。

- 2026-11-04：用户决定继续使用 Electron；核对并集中列出未决事项，优先讨论群聊归属、串行等待规则、服务生命周期和配置生效范围。

- 2026-11-05：用户填写 P01–P08，归纳为 [协作与生命周期决定](decisions-2026-11-05.md)；Agent/群聊改为全局，补充队列等待、审批、退出/恢复、cron 去重与配置生效规则。未覆盖的细节仍留在未决清单，Demo 待按新规则迭代。

- 2026-11-09：[本轮修订](decisions-2026-11-09.md) 确认切目录保留会话、失败重试 3 次、互等随机执行、子话题总结完成再结束、授权管理页面、重连检查及 cron 合并后重试。旧文档保留历史但由本轮决定覆盖，Demo 待更新。

- 2026-11-09：继续确认 cron 启动稳定后重试、知识库浏览/Markdown 编辑/关键词搜索（无语义搜索）、Electron 内嵌网页的 agent-browser 接管流程，以及 shadcn/ui 组件库；见本日决定。

- 2026-11-09：用户授权记录实现方案并由子 Agent 编码，进入真实实现阶段；先建立核心运行时和本机 Codex 纵向链路，保留旧 Bridge，按小步提交推进。

- 2026-11-09：已实现核心、Codex 本机适配器及独立 SQLite/HTTP/SSE 服务原型；入口与已验证边界见 [本机真实运行时](../implementation/local-runtime.md)。旧 Demo 尚未连接此服务。

- 2026-11-10：新增隔离 Electron 宿主与真实 shadcn 工作区；本机 Codex 的创建、消息、原生目录与取消已在真实桌面验证。旧 Demo 未被删除；完整产品功能、macOS 发布验收与安装包仍在后续阶段。见 [桌面说明](../implementation/desktop-runtime.md)。

- 2026-11-10：用户确认引擎配置改为初始化可导入原生配置、之后应用自主维护，覆盖 cc-switch 必须复用约束；见[本日决定](decisions-2026-11-10.md)。

- 2026-11-11：[推理档位默认规则](decisions-2026-11-11.md)：未指定时使用引擎模型目录返回的默认值，未知模型要求手动选择，执行前保存实际值供安全重试复用。

## 当前交付方向（2026-11-15）

本节记录当时的交付方向与推进顺序；结构清理与 Linux 打包的后续结果见
[交付运行时记录](../implementation/delivery-runtime.md)。
[本轮决定](decisions-2026-11-15.md) · [结构整理](../implementation/delivery-reorganization.md)。

- 2026-11-16：[Electron交付决定](decisions-2026-11-16.md) 确认Linux AppImage（覆盖同轮目录压缩包建议）、Debian12/Ubuntu22.04+、内置agent-browser；macOS后续DMG。
