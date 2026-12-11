# Semi Design 工作台重构进度

- [x] S6 群协作按[专项工单 G1–G5](2026-11-24-workbench-delivery.md#群协作实施与验收)逐项验收。

**当前状态**：S1–S6 已验收。S7 的 Linux 系统交互已验收，Linux 实包图片理解已验；macOS 已验证横幅展示及从通知中心点击回到来源会话的审批框，直接点击瞬时横幅待验。

Dashboard 空配置首屏与原生导入预览、取消、确认已实测。共享编辑与按 Agent 复制已验收。执行设备上的 CLI 检测与显式模型验证已验收；1b 主端和远端创建草稿已验收；已有 Agent 的三标签编辑与记忆冲突处理已验收；新聊天入口与首发前目录选择已验收；1c 已有会话固定工作目录已验收；1d 启动前配置冲突与原消息继续已验收；真实 Codex 首轮、自动标题、审批、离线输入与丢回执已验收；Claude 显式选择模型后的真实首轮、自动标题和审批已验收；规格 06 Skill 移除、恢复和来源目录操作已验收；规格 07 MCP 登记与批量导入已验收，脱敏详情、显式测试及移除已验收；规格 35 手动暂停与恢复已验收，真实 Bash 联动留待 Cron 工单；[规格 66 Agent 归档与恢复](2026-12-08-agent-archive.md)已验收；[规格 05 会话工具清单](2026-12-08-agent-tool-selection.md)已验收；[规格 04、41 启动提示词及固定目录回归](2026-12-08-agent-startup-prompt.md)已验收；[规格 46 设备详情诊断](2026-12-08-device-diagnostics.md)已验收；[规格 22 快速导航](2026-12-08-quick-navigation.md)主流程已验收。[Wayfire 实机验收](2026-12-08-electron-browser-return-acceptance.md)已通过；[普通会话分栏阅读](2026-12-08-conversation-reading.md)已验收；[规格 11 列表排序与共享已读](2026-12-08-conversation-unread.md)已验收；[规格 12、42 顶栏待处理](2026-12-08-pending-work.md)主流程已验收；[规格 23 客户端通知](2026-12-08-client-notifications.md)已通过 [Linux 系统横幅和通知中心点击验收](2026-12-08-linux-electron-notification-acceptance.md)，[规格 50、57 主动接管及通知](2026-12-08-browser-takeover-requests.md)主流程已验收；[浏览器归还与空闲目标](2026-12-08-browser-return.md)主流程已验收；[项目会话管理](2026-12-08-project-conversations.md)已验收；Electron 自有 Server 首启及失败重试已通过[双服务验收](2026-12-10-primary-server-switch.md)。[开发进度与协作流程](2026-11-24-progress-and-collaboration.md)

普通会话文件与 Git 工作区已通过主端及 Worker 入口回归，覆盖规格 14、15、60–62。[实施与验证](2026-12-08-conversation-workspace.md)

规格 26 的普通会话路径引用已验收。[实施与验证](2026-12-08-path-references.md)

规格 27 普通会话图片的首发、已有会话发送、队列和历史已通过验收。[实施与验证](2026-12-09-conversation-images.md)

规格 24 独立窗口已通过 Linux XWayland 转移、关闭和重启恢复验收。[实施与验证](2026-12-09-detached-workbench-windows.md)

规格 16 的知识库浏览、字面搜索与手动合并已验收。[实施与验证](../archive/implementation/2026-12-09-knowledge-reading-and-search.md)

规格 16 普通会话的知识库引用、启动时读取与历史查看已验收。[实施与验证](../archive/implementation/2026-12-09-knowledge-conversation-references.md)

规格 38 已验收，覆盖设备内多范围固定、会话候选排序去重和显式引用。[实施与验证](../archive/implementation/2026-12-09-knowledge-namespaces.md)

规格 39 的 Agent 知识库搜索、按行读取和执行轨迹已通过主端及 Worker 协议回归。[实施与验证](../archive/implementation/2026-12-09-knowledge-agent-search.md)

规格 40 的用户端版本记录、移动、回收与恢复通过主端和 Worker 集成验收。[实施与验证](../archive/implementation/2026-12-09-knowledge-history-trash.md)

规格 40 普通会话的 Agent 写入、共享正文选择及版本冲突已通过主端和 Worker 验收。[实施与验证](../archive/implementation/2026-12-09-knowledge-agent-writes.md)

G1 群成员身份与目录绑定已通过主端和 Worker HTTP 验收，群计划复制已在 Cron 工单验收。[实施与验证](2026-12-09-group-member-identity.md)

G2 群发布已验收，覆盖多目标原子写入、离群前后、Worker 回执及草稿保留。[实施与验证](2026-12-09-group-publication.md)

G3 群上下文及历史查询已通过主端和 Worker 绑定范围、分页及早期引文隔离验收。[实施与验证](2026-12-09-group-history.md)

G4 可选汇总已通过主端和 Worker 验收，覆盖直接目标终态、原助理绑定和重启防重。[实施与验证](2026-12-09-group-summaries.md)

G5 已通过 Dashboard 与 Electron 的群执行详情、回答、插话及停止验收。[实施与验证](2026-12-09-group-interactions.md)

规格 26 群内路径引用已验收。所有实际收件人收到同一份有序清单。[实施与验证](2026-12-09-group-path-references.md)

规格 17 一次性会话提醒已验收，覆盖设备时区、重启补跑、暂停时手动触发和会话回查。[实施与验证](2026-12-09-cron-one-time.md)

规格 17 的普通会话 Bash 计划与结果通知已通过 Linux 主端、Worker 回环及 Dashboard 验收。[实施与验证](2026-12-09-cron-bash.md)

规格 17、53–56 的 Agent 计划管理、Bash 审批及群成员绑定已通过主端和 Worker 验收。[实施与验证](2026-12-09-cron-agent-management.md)

规格 47 的独立窗口、浏览器控制、切换失败重试和重启恢复已通过双 Server Electron 验收。[实施与验证](2026-12-10-primary-server-switch.md)

## 总任务

- [x] S0：审计10条细节需求及全部生产页面；给出组件/功能覆盖矩阵与细化任务，主 agent 审查范围。
- [x] S1：React 19、Semi 主题、Portal/CSP 与生产构建已覆盖 Electron 和 Dashboard。[验收矩阵](2026-12-10-semi-closure.md)
- [x] S2：从空配置导入、创建默认 Agent、保存目录到首条消息获回执的正常入口已验收。[验收证据](2026-12-10-semi-closure.md)
- [x] S3：会话、轨迹与浏览器多标签、接管、归还已验收。[验收证据](2026-12-10-semi-closure.md)
- [x] S4：资源库、Skill 和 MCP 子页、启动提示词编辑已验收。[验收证据](2026-12-10-semi-closure.md)
- [x] S5：设备及 Server 管理子页、SSH 安装和生命周期已验收。[验收证据](2026-12-10-semi-closure.md)
- [x] S6：群聊、Cron、知识库、授权来源、设置和登录页已验收，项目归属菜单通过实际键盘验证。[验收证据](2026-12-10-semi-closure.md)
- [ ] S7：Linux 原生目录选择器、待核对消息与轨迹可访问名称、原生遮挡及 360px 待处理布局已验。Linux 实包普通会话的 [真实模型图片理解](2026-12-10-fb283c6-test-release.md) 已验。macOS 横幅与点击本次按用户决定跳过。[逐项证据](2026-12-10-semi-closure.md)

- [x] U1 / S2、S4：原生配置导入移除独立“授权使用建议文件”按钮与建议路径说明，输入默认来源路径并提供 placeholder；授权仍通过正常来源选择/导入流程，保留服务端来源校验。Web 界面与状态逻辑验收通过，原生 OS 选择器验证另列 S7。
- [x] U2 / S2：最左导航可拖动展开，展开时图标加文字。
- [x] U3 / S2、S3：三区可调整尺寸，中心工作区统一标签集合，支持单栏或左右分屏，每栏可放会话/文件/Git/历史/活动等；优先评估成熟布局/分屏库。原生浏览器边界如需动态化，必须同步桌面坐标、遮挡与命中测试，不能仅改 CSS。
- [x] U4 / S3：新对话直接进入输入界面；输入上方显示可切换工作目录；发送按钮左侧菜单配置模型/推理；消息仅正文与下方动作行。轨迹改消息摘要列表，展开参数/结果/消息/模型/等级/时间。用户已确认：仅首次发送前选择 Agent/引擎；已有会话固定 Agent/引擎，只调其支持的模型与推理等级。选择引擎不修改已有 Agent 的引擎。
- [x] U5 / S2：创建项目仅选择工作目录，默认使用目录名，允许人工覆盖；用户于 2026-11-22 明确不采用首轮回复后模型总结项目名称的方案。不读取项目内容来生成名称。
- [x] U6 / S2：会话列表默认全部，顶部筛选；项目亦采用筛选/分组控件，保留设备归属与可访问范围。主 Server 与远端设备列表已验收；Linux 筛选弹层遮挡已在 B4/B5 验证，其他平台列 S7。

- [x] U4 后续变更已验收。首次发送固定 cwd，主端与 Worker 在其他目录新开草稿。[固定工作目录验收](2026-12-05-fixed-conversation-directory.md)

## 验收范围和剩余工作

- U1、U5、U6 已完成界面验收。U4 的执行偏好菜单、普通主/远端会话目录、消息与轨迹已验收。群聊单独处理。[执行偏好](semi-execution-preferences-validation.md) · [消息与轨迹](../validation/semi-u4-validation.md)
- U2/U3 已完成 B1 工作区标签、B2 主 Server 分屏、B3 远端统一工作区和 B4 可展开导航、侧栏宽度与 Electron 原生几何。[主 Server 验收](../validation/semi-b2-validation.md) · [远端验收](../validation/semi-b3-validation.md) · [B4 方案](semi-unified-dock-plan.md)
- Linux Wayfire 已验证原生遮挡、物理输入命中、缩放及筛选弹层。原生文件选择器和 macOS 仍列 S7。[B4 验收](../validation/semi-b4-validation.md) · [B5 验收](../validation/semi-b5-validation.md)

## B4 已验收模块

负责人：主 agent 维护本清单并独立审查、验收；固定实现者 frontend_implementer 维护自己的细化任务清单，不修改本文件。按用户最新决定，一个完整模块或 PR 工作量验证完成后统一提交相关代码、修复、测试与文档，不为中间步骤单独提交。

- [x] B4.1：已核对 Semi 单体 Resizable 的公开接口：同步返回 false 可阻止拖动，但不能等待异步隐藏。用户确认浏览器页使用“调整布局 → 隐藏网页 → 调整 → 完成恢复”，普通 DOM 页面直接调整。已审查主进程规范布局、代次及旧回执拒绝方案，后续通过实现与实机测试验收。
- [x] B4.2：已实现 Semi 可展开图标导航和可调整侧栏。主 agent 实际验证拖动吸附、键盘 Home/End/方向键、双会话分屏及独立草稿、浅深主题、360px 列表滚动和 800px 导航独占后选择会话恢复；新增拖动柄的可访问性违规已修复并复验。
- [x] B4.3：主进程规范化布局配置并发放布局代次，原生网页与输入盾使用同一有效边界；拒绝旧布局或迟到确认，失败保持隐藏且可重试。窗口缩放、窗口尺寸变化、切页及弹层遮挡沿用严格门禁，不影响业务执行。
- [x] B4.4：独立回归、实际 Dashboard/Electron 交互与原生 OS 合成/物理输入验收、构建来源校验及测试环境清理已完成；本模块统一提交。未验证的平台和状态明确记录，不用 DOM 截图代替原生证明。

沿用浏览器独占路由和同设备 Electron 宿主边界，不扩展跨设备浏览器、原生网页 dock 化或服务端业务。首版尺寸只管理客户端展示状态；若需额外产品取舍，先讨论再实现依赖部分。

当前验证：主 agent 独立通过 Web 布局/浏览器 51 项、Electron 展示/协议 28 项回归，最终导航补强再通过 4 项；实现者完整 Web 103 文件、540 项通过，随后修复按相关用例复验；完整 Desktop 41 文件、220 项及全部 13 个 workspace 类型检查通过。

Linux Wayfire 实机已验证：Agent 输入盾阻止物理点击；调整前隐藏网页、物理拖动后按新边界恢复；人工接管后的点击与文本输入均为 trusted 事件，跨轮询保持焦点；筛选弹层遮挡与防穿透、Escape 恢复；物理窗口尺寸调整时隐藏并自动恢复、文本保持且新位置命中正确。证据在 `/tmp/cwb-root-b4-os`。最终 Dashboard 已独立验收，新增区域违规为零，保留既有 Semi 关闭弹层 aria-controls 人工检查项。

2026-11-23 接续验收：显示器恢复后，旧 Electron 进程、窗口、CDP 均已消失，退出原因未知；未伪造旧宿主停止回执。新宿主通过现有注册路径接入，Alpha 的 fenced 状态、操作与续行记录逐字段保留，使用独立 Beta 手动浏览验收最终构建。实际 Electron zoom 0.8、1.25、1 的回执及 OS 合成画面一致，三个比例下物理点击均为 trusted，恢复后位置正确。截图见 `/tmp/cwb-root-b4-os/final-zoom*.png`。

最终 Electron 已通过正常退出入口与确认框退出，Wayfire 捕获/输入停止返回 errors[]。原两任务正常完成；旧 Alpha 的排队续行因浏览器隔离而失败，attempts=0，未启动原生执行，未重试，cancel0。最终测试进程和端口均已关闭，本批凭据已删除。独立测试 Server 的 SIGTERM 关闭流程因旧 Alpha 无停止证明严格报 RuntimeShutdownError，随后夹具未处理该拒绝而退出；没有强杀或伪造证明，不能宣称本次 Server 正常关闭成功。该宿主失联后的关闭限制独立记录，不为通过布局验收修改生命周期语义。macOS 和 S7 的其余矩阵仍未在本批验证；[B4 验收记录](../validation/semi-b4-validation.md)说明完整范围。

## B5 会话入口与功能页面分离

用户于 2026-11-23 要求移除“展开/收起功能栏”按钮，仅通过拖动切换功能栏图标与文字显示；最左侧新增“会话”入口，进入时恢复当前工作台，其他功能入口只显示对应页面，不显示工作台侧栏或会话 dock。保留拖动柄的键盘可访问操作、浏览器调整模式和已有执行状态。

- [x] B5.1：已审查路由分组与原生布局方案。当前工作台及项目/Agent内部编辑页属于会话入口；功能页独占。最近工作台路由按主 Server 实例隔离，sidebarVisible 与用户侧栏宽度/折叠偏好分离，原生布局沿用 CAS/代次与隐藏门禁。
- [x] B5.2：移除功能栏切换按钮，新增可恢复当前工作台上下文的会话入口；功能页独占内容区域，返回会话保留标签、分屏、草稿与列表宽度。
- [x] B5.3：同步 Electron 主进程规范布局，功能页隐藏工作台侧栏时不留下空白、不遮盖原生网页；切页继续遵守隐藏/代次门禁。
- [x] B5.4：相关自动回归、Dashboard 交互与必要 Electron 原生验收、审查和清理完成后统一提交。实现者不得改本主清单。

B5 独立验收进展：Dashboard 实际鼠标拖动功能栏 50→180→50，已移除展开/收起功能栏按钮；知识库/资源库侧栏宽度为0、主体紧邻功能栏。两会话真实分屏与独立草稿在功能页往返后保留；360px 功能页主体宽310，无导航独占空白。Electron 在当前 Wayfire HEADLESS-1 输出的实际合成画面中原生页原点为150,353，左侧仅50px功能栏，物理点击为trusted；切回会话侧栏260恢复且网页隐藏。最终弹层 active 补强已在 Electron/Dashboard 复验：打开工作台筛选 Modal 后通过正常历史导航返回资源库，sidebar=0/dialog=0；Electron 实际合成截图一致。两个测试 Electron 均正常确认退出，Wayfire stop errors[]；本批测试服务正常关闭，进程/四端口与凭据清理已独立核验，执行与取消均为0；模块统一提交。

规格 20、59 的已有 Worker 直连登记、地址重验和项目设备选择已通过 Electron 双服务验收。SSH 安装流程另行验收。[实施与验证](2026-12-10-worker-registration.md)

规格 20、59 的 Linux SSH 安装、复用已有 Worker、为业务登记后配 SSH 和地址纠错已通过 Electron、隔离 OpenSSH 与正式 Linux Worker 包验证。[实施与验证](2026-12-10-worker-ssh.md)

规格 20、59 的离线索引、停止预览与核对、解除登记及原实例历史已通过 Linux Electron 与 Worker 主流程验收。[实施与验证](2026-12-10-worker-lifecycle.md)

规格 19、50、57 的在途命令接管、切页保留、按原会话带备注归还和 Dashboard 只读已通过真实 Electron 与本地网页验收。[实施与验证](2026-12-10-browser-handoff-verification.md)

规格 33 的会话回复预览地址已通过 Electron 和 Dashboard 的同端口页面对照。平台实包剩余验收见进度表 S7。[实施与验证](2026-12-10-preview-addresses.md)

S7 Linux x64 三件实包已完成隔离首启、主端和 Worker 执行与重启验收。[发布物和测试范围](2026-12-10-s7-linux-release.md)

S7 macOS arm64 两个 CLI 与 DMG 已在 Mac 验证执行和恢复；默认浏览器和通知中心投递通过，12 月 11 日确认横幅展示、从通知中心点击回到正确会话及待审批框，直接点击瞬时横幅待验。[实施与验证](2026-12-10-s7-macos-release.md)
