---
id: 0001
status: in_progress
kind: task-update
base_revision: 32f5f2128f99e2235af8307512411dea66c0acd15d8d60be84dfab9e125dafc7
target: intent/0001-electron-多机-agent-工作台
---

# Electron 多机 Agent 工作台

## Objective

将 Codex Web Bridge 演进为单用户、多机多 Agent 工作台，交付 Electron（Linux/macOS）、独立 Server CLI 与 Dashboard CLI 浏览器工作台。需求讨论与 Web Demo 已建立，用户后续授权真实重写，按检查点完善后端、远端 CLI 服务与桌面集成。首批架构为 Linux x64、macOS arm64；CLI 优先单文件，Dashboard 后续改为 HTTP 直连（HTTPS 由用户反代）。项目下直接管理会话，不设置任务实体；个人助理负责协调。目标采用前后端分离，执行与 cron 等业务由本机/远端服务端承担，Electron 与浏览器工作台负责界面；引擎配置由应用自主维护，初始化可导入现有原生配置（覆盖早期 cc-switch 必须复用约束）。

## Acceptance

- [x] 用户确认对象关系、协作、记忆、运行与退出等关键语义及首批 Demo 验收范围。
- [x] Web Demo 跑通已确认流程，并由用户确认交互细节。
- [x] Codex/Claude、本机与远端服务、自有配置与初始化导入、持久化与恢复落实并通过相关验证。
- [ ] Electron Linux x64/macOS arm64 交付完成人工验收，明确安装格式和平台能力边界。
- [x] Server CLI 独立部署与 Dashboard 浏览器工作台按确认方案实现，认证、连接、多客户端会话隔离、同机 Electron 浏览器绑定及服务退出归属通过相关验收。

## Evidence

- docs/implementation/trial-refinement.md：试用清单的当前优化范围、检查点和独立验收。

- docs/product/background.md：用户回答与背景。
- docs/product/gugu-feature-confirmation.md：稳定 ID 的功能取舍。
- docs/product/requirements-round-2.md：第二轮讨论；R01/R03/R06 的三项核心结论已确认，其余建议仍待确认。
- docs/product/README.md：阶段与执行证据入口。
- docs/product/demo-implementation.md：Demo 覆盖、验证和限制；首版 639e769，本轮 6d78e1a。
- docs/product/decisions-2026-11-04.md：早期界面、服务端职责、身份/引擎固定、上下文后置与已确认的 SSH 转发。
- docs/product/desktop-runtime-evaluation.md：Tauri/Electron 取舍依据，用户已决定沿用 Electron。
- docs/product/pending-decisions.md：去除已确认和已后置内容后的剩余需求索引。

- docs/implementation/runtime-rewrite.md：模块化实施方案及检查点证据；核心 1fc68a4，本机适配 24411ef，持久服务 506026f。
- docs/implementation/local-runtime.md：真实本机服务启动、API、恢复策略、验证与能力边界。

- docs/product/decisions-2026-11-09.md：后续目录连续会话、重试、知识库、浏览器与组件库修订。
- docs/implementation/desktop-runtime.md：Electron/shadcn 真实开发入口、凭据边界及独立桌面验证。

- docs/implementation/knowledge-base.md：全局 Markdown 库、文件冲突和真实 HTTP/Electron 验收。
- docs/implementation/authorization-management.md：全局授权页及精确目标响应验收。
- docs/implementation/claude-adapter-notes.md：Claude 官方接口预研与固定版本的受控原生探测；产品接入状态以该文档为准。

- docs/implementation/cron-runtime.md：统一调度、持久化与真实 HTTP/Electron 受控验收。

- docs/implementation/engine-configuration.md：自有配置、显式导入、私密存储与分阶段真实接入。

- docs/implementation/resource-library.md：Skill 原目录引用决定、原生资源边界和 MCP 实际服务验收。

- docs/implementation/remote-runtime.md：远端托管服务生命周期、协议边界和独立进程/SSH传输验收。

- docs/implementation/remote-desktop.md：设备中央页、远端目录/真实双引擎执行、原生仅断开退出与重启核对的独立Electron证据及支持边界。

- docs/implementation/group-chat.md：本机/SSH跨设备显式@、独立成员会话、持久回执与真实双引擎验收。

- docs/implementation/group-collaboration.md：受限群工具、持久outbox、助理分派与50回合门禁后端及真实双引擎/SSH验收；群聊桌面证据见group-desktop.md。

- docs/implementation/chatgpt-auth-import.md：Codex ChatGPT文件导入、失效停止、同配置重新导入和真实CLI/Electron验收，覆盖原首阶段OAuth未支持限制。

- docs/implementation/group-desktop.md：Electron中央群页、原生目录授权、专用会话隔离及独立桌面验收。

- docs/implementation/embedded-browser.md：同设备浏览器原生证据、独立宿主检查点与后续服务端/桌面范围。
- docs/implementation/project-workspace.md：项目组织、右侧文件/Git方案、检查点与独立验收。

- docs/implementation/remote-cron.md：托管启动自动恢复、统一放行、远端计划管理和独立 Docker/SSH/Electron 证据。

- docs/implementation/delivery-runtime.md：三交付物方案、单文件原型、服务归属和Dashboard源码WebUI实际验收及平台边界。

### 2026-12-25 对照

- 第 1、2 项。首批流程和交互取舍见 docs/developer/archive/product/demo-implementation.md、decisions-2026-11-04.md 和 2026-11-24-confirmed-workbench.md。用户确认了会话侧栏、Agent 页面、工作目录等交互并授权进入正式实现。仅核对 Demo 流程和已确认的细节，不代表后续所有界面都经用户签收。当前约束见 docs/developer/decisions/ 与 docs/developer/modules/。
- 第 3 项。引擎、原生导入与设备服务见 docs/developer/modules/engines.md、remote-worker.md，恢复与真实模型证据见 docs/developer/release/records/2026-12-10-fb283c6-test-release.md、docs/developer/requirements/R44.md。
- 第 4 项。Linux AppImage、macOS DMG 与两个平台的 CLI 见 docs/developer/release/records/2026-12-25-386f1277-candidate.md。docs/developer/requirements/R05.md 的物理交互尚未全部验证，保留未完成。
- 第 5 项。独立部署、临时口令、退出归属见同一候选记录。多客户端授权隔离见 apps/dashboard/src/gateway.test.ts，同机绑定、切换和接管证据见 docs/developer/archive/implementation/2026-12-10-primary-server-switch.md 与 2026-12-10-browser-handoff-verification.md。当前接口见 docs/developer/modules/dashboard.md、browser.md。

## Next Step

按 TODO.md 和 docs/developer/collaboration.md 继续。优先补齐 R05 的 Mac 实体拖动、Dock、输入法和剩余交互，核对 UI24、UI25 的用户反馈。R34 等待公开下载地址，未经授权不对外发布。R28–R32 延期。

## Change History

- 2026-11-02：依据用户填写的 Markdown 建立长期任务；替换 animal-island、取消任务层级、不再支持最终独立 daemon/浏览器产品。自动化、移动端等条目存在差异，保留在第二轮讨论，不自行取消或扩张。

- 2026-11-02：用户确认同一 Agent 先串行执行、群聊可设置两种回应模式、所有定时能力统一接入通用 cron；覆盖早期“不做自动化”与仅保留两种定时场景的建议。队列、模式默认值、调度执行策略等仍留在第二轮讨论。

- 2026-11-02：用户确认 cron 本机由 Electron、远端由服务执行，错过默认补一次，未完成时合并重复触发。新增上下文隔离讨论，尚未确认共享记忆与严格隔离边界。

- 2026-11-02：用户明确暂不加入近期跨会话背景注入，实际出现记忆同步问题后再选择方法；相关提取与摘要方案不进入当前实现范围。既有 Agent memory.md 和 cron 整理方向保留。依据见 docs/product/requirements-round-2.md R01。

- 2026-11-02：用户指示“现在开始实现纯界面demo”。完成首版交互界面并提交 639e769，39 项前端测试、生产构建、全仓类型与格式检查通过；浏览器验证见 Demo 说明。阶段进入界面评审，未确认细节继续讨论，后端和 Electron 保留后续阶段。

- 2026-11-04：用户确认前后端分离、所有业务服务端执行、离线定义、cc-switch 直接库复用、会话/引擎固定、无目录快照、禁止原会话在新目录恢复及不做额外上下文处理，覆盖此前本机 cron 由 Electron 执行等冲突建议。需求提交 60cb36d；界面提交 6d78e1a，42 项前端测试、构建、全仓类型与浏览器验证通过。SSH 传输方案仍在讨论，其余未决事项保留。

- 2026-11-04：用户确认服务监听远端回环地址，通过 SSH 转发访问；提出 Tauri 适用性与兼容性问题，新增官方来源调研，保留 Electron 目标直到用户决定替换。未开始桌面壳安装或迁移。

- 2026-11-04：用户确认“好的仍用electron”，结束本轮桌面壳选型讨论。根据当前需求文件整理 P01–P12 未决事项，区分需用户决定的行为与工程需验证的能力，不重新提出已确定或已后置功能。

- 2026-11-05：用户更新 P01–P08，确认 Agent/群聊全局化、跨设备群聊、等待释放队列、三档审批、应用启动本机服务、手动恢复远端会话、cron 去重丢弃及配置分阶段生效。详见 docs/product/decisions-2026-11-05.md；原回答未覆盖的边界保留，不扩大为已确认能力。

- 2026-11-09：用户修订目录切换及 cron 去重策略，补充执行失败/总结重试、互等选择、50 回合暂停、授权管理和重连检查。最新决定见 docs/product/decisions-2026-11-09.md，覆盖此前冲突规则；尚未修改界面或接入后端。

- 2026-11-09：用户进一步确定 cron 启动稳定后重试、知识库基础编辑与关键词检索、agent-browser 内嵌网页接管流程，以及 shadcn/ui。详见本日需求决定；当前只同步文档，后续按新范围迭代 Demo。

- 2026-11-09：用户授权记录模块化重写方案并让子 Agent 实际编码，覆盖此前纯界面阶段限制；按 docs/implementation/runtime-rewrite.md 推进真实实现，未决范围继续保留。

- 2026-11-09：用户要求继续，子 Agent 完成本机适配 24411ef 与持久服务 506026f；主 Agent 评审并独立验证真实 HTTP 模型执行、优雅停止后新进程读回、同会话原生续聊。详细检查与限制保存在实现文档，目标仍未完成，不勾选完整后端/Electron 验收。

- 2026-11-10：用户要求继续，子 Agent 接入独立 Electron 宿主与 shadcn 真实工作台。主 Agent 独立验证原生目录选择、真实模型输出、原生取消、重启读回和确认退出；边界与证据见 docs/implementation/desktop-runtime.md，整体任务仍 in_progress。

- 2026-11-10：用户确认各 Agent 文件独立保存于执行设备应用数据目录、全局 Skills/MCP 资源各 Agent 选择、允许外部修改 memory 并检测冲突；原生插话跟随 Codex 原生时机。实现与验证证据见 docs/product/decisions-2026-11-10.md 和 docs/implementation/agent-configuration.md，整体任务保持 in_progress。

- 2026-11-10：受控本机 Codex 探针确认 pending 审批期间当前模型流及并行工具仍可能活动；用户明确选择“保留严格串行，等待释放暂缓实现”。等待时继续占用同 Agent 执行位，后续需可靠引擎屏障才能重启该能力。证据见 docs/implementation/waiting-lease-investigation.md；授权管理独立推进。

- 2026-11-10：授权安全21be948与管理整页63e266c完成，证据见 docs/implementation/authorization-management.md；本会话/永久授权范围和撤销仍未实现。用户确认每台执行设备一份全局知识库，项目和 Agent 按需引用，后续基础文档功能继续串行实施。

- 2026-11-10：设备全局知识库共享文件层841a4da、后端95f9b98和真实界面bd4c46d完成；独立HTTP与空Agent Electron验证创建、字面搜索、外改冲突、重启读回、安全预览及正常退出。具体证据见 knowledge-base.md；未添加自动引用/注入、同步或删除。Claude预研仅官方文档核对，仍无真实适配器；整体目标继续 in_progress。

- 2026-11-10：用户确认 cron 的 Agent 触发绑定已有会话持续复用，所有 cron 统一按执行设备本地时区运行；覆盖问题中每计划可指定时区的建议。具体决定已写 docs/product/decisions-2026-11-10.md，开始服务端统一调度、持久化和真实界面的下一批实现。

- 2026-11-10：用户补充 cron 明确失败耗尽重试后自动暂停计划、合并未入队项暂停保留；最终改为已入队本轮继续执行，只暂停后续触发。最终语义见 decisions-2026-11-10.md，覆盖同轮先前一并暂停入队项的选择。

- 2026-11-10：统一 cron 服务、持久化、窄桌面接口与真实计划页完成；独立验收确认暂停不撤回已入队本轮、合并保留、失败暂停、精确取消及重启恢复。跨 Electron 世界错误分类和插话拒绝/未知状态回归同时修复；浅深主题可访问性检查通过，正常退出码0且锁已清理。具体证据见 cron-runtime.md；尚未完成远端、Claude、cc-switch 或 macOS 最终验收。

- 2026-11-10：用户提出先核对 cc-switch-cli 的接入成本，若需大量适配则先暂停，并讨论自行管理配置。已停止原桌面库构建与适配编码；未引入业务包或变更真实配置。候选项目与取舍证据保存在 cc-switch-integration-notes.md；稳定 custom ID 的原生冷恢复回环验证见 engine-capabilities.md。自行配置管理尚未获最终确认，不修改既有复用要求。

- 2026-11-10：用户确认“初始化可导入现有codex等配置，后续自主管理”。以此替换早期强制 cc-switch 库复用，保留原研究作为历史证据；Acceptance 与 Next Step 同步为自有配置及初始化导入，未完成内容仍由本任务承接。产品规则见 decisions-2026-11-10.md，实际支持范围按逐引擎验证记录。

- 2026-11-10：用户明确“旧的丢弃，不用对这个旧版做兼容”，结束旧版应用会话迁移取舍；自主管理版本只导入配置，不迁移旧会话历史，不建legacy执行分支，不删除原生CLI其他数据。规则见 decisions-2026-11-10.md。

- 2026-11-10：自有配置导入与私密存储基础cfd8c3c完成；原生来源只读、预览确认与私密版本读回已独立验证。具体支持范围与未接通的Runtime/API/Electron边界保存在engine-configuration.md；整体目标保持in_progress，继续管理和执行接入。

- 2026-11-11：用户确认未指定推理档位时使用引擎返回的模型默认值，模型不在目录时要求手选。覆盖等待期间的一律要求显式选择的临时边界；实际值在模型请求前保存并供安全重试复用，规则见decisions-2026-11-11.md。

- 2026-11-11：自有配置版本管理4191192、服务端执行接入7d2df3b完成；117相关回归及构建检查通过。主Agent独立验证真实Codex回环请求的并发、版本冻结、默认档位、未知模型手选、源不追踪、密钥隔离/脱敏与重启历史。细节见engine-configuration.md；Electron配置界面、OAuth/Keyring及Claude仍待接入，不将此检查点视为全部产品完成。

- 2026-11-11：自有配置桌面桥7cc843c与中央页968445f完成，实机发现的HTTP省略地址/目录门禁/侧栏根滚动分别以6000bb2、81279e0、aeb8e67修复；独立Electron验收、浅深axe0/0、退出0及锁/临时数据清理通过。详见engine-configuration.md及截图，OAuth/Keyring、Claude、远端及macOS仍未完成，Acceptance保持未勾选。

- 2026-11-11：用户同意继续 Claude 执行层；固定 SDK0.3.321/CLI2.1.321 的会话恢复、切目录、提示词、审批/问答与加载隔离受控探测通过独立复跑。开始独立适配器检查点，尚未接入服务或桌面，不改变严格串行和未知结果不重放规则。详见claude-adapter-notes.md。

- 2026-11-11：独立Claude适配器与生命周期检查点已实现，主Agent独立运行8项回归及1项真实CLI回环验收全部通过。实际发现Claude Bash继承供应商Key，已请用户选择内部转发或接受原生环境可见；在答复前不接通真实密钥产品入口，服务/桌面尚未注册。具体能力、验证及Windows限制见claude-adapter-notes.md。

- 2026-11-11：用户确认“沿用原生直连方式”，解除Claude凭据转发待定项；配置与多引擎服务继续串行实现。独立HTTP/真实CLI验收及既有Codex回归通过，下一步为Claude桌面链路；密钥进入本Claude工具环境是已接受行为，其他配置/引擎密钥仍隔离，公开展示脱敏。154项相关回归通过、3项opt-in跳过；锁文件重复项已修复且独立语义比对确认未改变旧依赖解析。详见engine-configuration.md与工程约定。

- 2026-11-11：用户继续授权Claude桌面实现，并提供Wayfire Python环境用于操作测试窗口。窄桥dcf7b12、界面b184973和实机axe发现的参数区域语义修复7156d44完成；Web95/桌面26及修复相关11项分别通过。主Agent独立验证真实CLI/回环供应商的桌面全链路、Memory不注入、原生身份与历史保留、缺失引擎门禁及正常退出清理；证据与截图归档于engine-configuration.md，不另建知识记录重复测试日志。下一步转资源库/Skills/MCP，Acceptance保持未勾选。

- 2026-11-11：用户确认 Skill 持续引用原目录，外部修改在下一轮读取，不建立独立维护的导入副本。MCP 私密资源库、显式选择与原生连接门禁完成；主 Agent 独立验证真实双引擎回环工具调用、连接失败不提交输入、资源版本冻结/更新/停用和私密配置文件不暴露命令行认证值。详细证据保存在 resource-library.md；Skill 产品接入与桌面仍待完成，不扩张为上下文注入或历史清洗。

- 2026-11-11：用户继续授权，完成Skill来源登记0e75699、稳定运行文件24b585b与Codex/Claude真实加载b51e982；活动轮固定、外改下一轮读取，安全重试校验原内容且来源缺失新轮明确失败。主Agent独立真实HTTP/文件与双引擎回环验收通过，细节归resource-library.md；UI仍待接通。修复原有依赖锁35个缺失叶子snapshot，旧解析映射不变并通过冻结安装与闭包审计；不新增上下文处理、工作目录快照或历史迁移。

- 2026-11-11：资源桌面接口与中央界面完成，真实Electron验证目录授权、私密配置、409/未知保护、双引擎实际Skill/脚本/MCP、源外改排队更新及重启身份/历史。Web105、desktop30、MCP store8相关回归通过，两次正常退出与临时数据清理完成；详细证据归resource-library.md。长期目标保持in_progress，不将本机检查点视为完整产品完成。

- 2026-11-11：用户继续下一步，远端基础采用独立托管服务CLI与私有控制协议，保留本机行为；实例核对、严格停止、owner清理隔离及显式窄恢复经独立进程与回环SSH传输验收。托管cron暂停，产品SSH配置/编排、设备页面和部署仍待后续；证据归remote-runtime.md，不扩大为远端整体可用。

- 2026-11-11：用户继续，完成共享SSH安全边界与实例绑定停止c93ed6e，以及服务端编排be2dbe0的主机登记/指纹确认/显式连接和转发、写前意图journal、严格退出与限定恢复。独立真实SSH/HTTP验证35项和替换实例保护2项通过，127项runtime回归通过；详细证据归remote-runtime.md。无新上下文注入、公共服务或cron恢复，设备UI/目录/执行入口与离线退出交互仍待后续，整体目标保持in_progress。

- 2026-11-11：用户继续授权，子Agent完成实例绑定远端运行时代理/目录、Electron窄桥、设备中央页及原生仅断开退出；主Agent独立完成真实SSH/API和空profile的实际双引擎桌面链路、目录连续、排队取消、回执丢失不重放、待核对退出与重启身份/历史。已修复短密码脱敏破坏结构、重载只读恢复、消息键盘访问与窄屏布局。详细证据及截图归remote-desktop.md；Web119/desktop37和相关构建/检查通过，owned临时资源清理。托管cron保持暂停，群聊/内嵌浏览器、远端资源界面、部署与macOS最终验收继续承接，Acceptance保持未勾选。

- 2026-11-12：用户要求记录Memory整理与上下文注入，在主要功能基本完成、精调提示词时补上，当前不提前实现或选择具体策略。承接此前用户明确的子话题本版后置、浏览器跨设备调用不做，下一阶段仍保留群聊和同设备浏览器；最新依据见decisions-2026-11-11.md与decisions-2026-11-12.md。整体任务保持in_progress。

- 2026-11-12：用户确认独立群会话补齐未接收消息、本机统一协调和暂停后续派发已入队继续。首服务检查点9d9dbc9完成本机群账本/显式@/专用会话和固定HTTP接口，复用严格Agent FIFO；166项运行时和16项存储回归、构建/全仓检查通过。主Agent独立真实双引擎完成11组消息补齐、身份隔离、暂停/排队及重启验收并清理临时资源。具体范围与证据归group-chat.md；下一步跨设备成员、受限群工具、助理分派/50回合门禁及Electron界面，整体任务保持in_progress。

- 2026-11-12：用户继续并询问是否需要新设备；当前使用隔离SSH、真实回环与双CLI调试，真实设备部署仍单独验收。跨设备后端f5070f6完成持久worker绑定/投递receipt、同数据新实例核对、未知不重发、设备作用域成员、暂停/退出在途门禁及公平调度。179项运行时/18项存储、构建/全仓检查、独立SSH14组和原本机11组全部通过，owned临时资源清理。细节归group-chat.md；受限工具、助理分派与界面继续承接，不将本批当作群聊整体完成。

- 2026-11-12：用户确认自动Agent回复计回合、助理可直接答或显式工具分派、普通回复不唤醒助理、新真人消息解除上限暂停但保留手动暂停。预算e938738、工具ac4ffec及助理路由后端完成；194项相关回归、真实双CLI双向工具/助理分派、断SSH后outbox恢复与连续50次自动回复验收通过。细节归group-collaboration.md，下一步Electron群聊窄桥及界面；不新增Memory注入、子话题或跨设备浏览器，Acceptance保持未勾选。

- 2026-11-12：用户要求导入ChatGPT账号登录，失效后提醒其在原生Codex重新登录再读取auth.json。后端6c8da4e与桌面e8b193c完成外部访问凭据、官方路由锁、失效门禁及同配置重新导入，不复制刷新令牌、不自动刷新或重放未知执行。主Agent真实CLI8组、实际Electron原生文件选择/401状态/冲突恢复/同ID更新/隔离世界400/浅深axe及正常退出验收通过，证据归chatgpt-auth-import.md。仍继续既定群聊界面等阶段，Acceptance保持未勾选。

- 2026-11-12：群聊桌面实施及137项Web回归完成，真实Electron与剩余浅深主题/离线入口验收补齐，详细证据归group-desktop.md。用户确认浏览器每Agent共享、旗下会话串行及接管后自动向对应会话发送继续消息；开始受控WebContentsView/agent-browser原生探测，不提前宣称产品浏览器已可用。Acceptance保持未勾选。

- 2026-11-12：用户继续授权，群聊剩余真实桌面验收收尾；内嵌浏览器完成跨源iframe确定握手、限定CDP、独立宿主与关闭协议检查点，未接产品UI或模型工具。每Agent共享和接管后自动继续的用户决定已记录；详细验证归embedded-browser.md，下一步服务端占用/持久继续，再接桌面双引擎，Acceptance保持未勾选。

- 2026-11-12：用户继续授权，完成服务端浏览器占用/接管检查点148261b；严格FIFO、写前意图、只读核对、断线/晚回执、停止证明和收尾窗口经过独立验收。详细证据归embedded-browser.md，真实桌面宿主/MCP与自动继续仍未接入。原任务取消后的finish行为已异步提问待答，2B不代选策略；下一阶段继续由本任务承接，Acceptance不勾选。

- 2026-11-12：用户确认“接管期间被取消就不再发送继续消息”，结束取消分支待答；取消意图先抑制续行，原生停止状态仍需真实证明。2B普通会话持久finish、唯一续行、FIFO与重启边界经独立HTTP/SQLite及实际双CLI验证通过；群续行和root dispatch去重继续实施。详细证据归embedded-browser.md，不提前接main/UI/MCP或勾选整体验收。

- 2026-11-12：2B普通会话检查点e2f6c92及群续行实现通过独立验证：取消不续行、原会话FIFO、未知不重放、回合/退款/暂停、已入队退出恢复、旧账本迁移回滚，以及实际双CLI原生MCP读取原router回执和阻止重复分派。证据归embedded-browser.md；下一步真实宿主IPC、桌面及浏览器工具。仍不增加跨设备浏览器、子话题或Memory处理，Acceptance保持未勾选。

- 2026-11-13：用户继续授权，3A真实宿主接线da372da完成。自有父子IPC、同页重新授权、后台合成截图、浏览器/工作台崩溃撤权和严格停止经独立验证，产品main桥与原生退出正常。证据与实际Electron版本/受控引擎限制归embedded-browser.md；下一步可见区域、接管界面和浏览器MCP，Acceptance保持未勾选，不提前扩张跨设备或Memory处理。

- 2026-11-13：用户确认未知网页副作用在Agent本轮结束后仍保留待核对，人工确认后才允许后续自动操作。权威规则归decisions-2026-11-13.md；3B2 A已完成，B持久记录/受限MCP/人工确认正在验证，详细执行证据归embedded-browser.md，不宣称整链路完成或勾选产品验收。

- 2026-11-13：完成浏览器3B2 B检查点：原生单次MCP审批8b2eeb7、同页跨代隐藏截图8aec9f6、受限工具/持久核对62098b4与人工核对窄桥/UI8bbfa2d。root独立真实双CLI普通/群网页与PNG、同原生ID接管续行、15项权限/重启门禁及实际确认界面验收通过，细节归embedded-browser.md；受控模型与平台限制保留，不将本机检查点视作整产品完成，既定远端/部署/跨平台与Memory后置继续承接。

- 2026-11-13：用户授权项目与会话组织及右侧文件/Git，明确归档不影响执行/计划，默认目录不批量切已有会话。按project-workspace.md串行推进；项目服务70d2e10和本机桌面ab618aa通过相关回归与root独立HTTP/实际界面验收，长名布局修补及只读文件/Git/远端接入继续承接，不将本批部分检查点当作整体完成。

- 2026-11-13：项目批次完成只读文件/Git服务、本机/SSH固定桥与远端项目原意图回执检查点；独立真实HTTP/Git/SSH/Electron证据归project-workspace.md。工具完成metadata双CLI成功/失败及重启持久验证已过，右侧界面和远端项目界面继续承接；整体仍in_progress，不扩展文件编辑、Git写入、Memory注入或跨设备浏览器。

- 2026-11-13：项目与右侧工作区批次全部完成；本机/SSH侧栏7e419f5、远端项目界面fc329a9及只读Git兼容4a0d7d9均经相关回归及独立实际Electron/CLI/SSH验证。严格退出与owned测试资源清理完成，证据/受控模型和平台限制归project-workspace.md。剩余远端资源/知识库、cron恢复讨论、部署和macOS/安装包由原任务承接；Memory精调后置等决定不变，整体仍in_progress，Acceptance不勾选。

- 2026-11-13：用户继续授权远端资源库与知识库入口；方案归 remote-libraries.md，按固定代理、资源界面、知识库三个检查点串行实施。纳入可信正文与哈希一致性修正及未知保存锁，不新增产品范围；Acceptance 保持未勾选。

- 2026-11-13：远端资源库与知识库三个检查点及文案修正全部完成，Web199项与相关服务/桌面回归、构建和全仓检查通过。root独立真实SSH/隔离世界/两设备同ID与草稿/CAS/未知保存/浅深窄屏验收及严格退出清理通过，证据归remote-libraries.md；平台与回环限制保留。剩余远端配置、cron恢复讨论及部署跨平台由原任务承接，Acceptance不勾选。

- 2026-11-13：用户要求默认配置目录改为cwb_workbench，路径检查点47cb08f已完成并实际Electron验证。远端Agent文档与共享未知保存客户端、字段竞态和布局修复全部完成；Web209项及相关服务/桌面检查、真实SSH和受控原生A/B/A、双设备与本机UI、浅深窄屏和严格退出清理通过，细节与边界归remote-agent-documents.md。剩余远端引擎配置/导入、cron恢复讨论和部署跨平台继续承接，Acceptance保持未勾选。

- 2026-11-13：远端引擎配置与原生导入批次全部完成，Web222及相关服务/桌面检查通过；主Agent独立真实HTTP、node22 Debian Docker/OpenSSH、Electron本机/两设备同ID、晚回执/未知保护、ChatGPT同ID更新、秘密存储及严格退出清理验收通过。详细证据和平台/模拟账号限制归remote-engine-configurations.md；未使用ali。剩余cron恢复策略、部署和跨平台继续承接，Memory精调后置，Acceptance保持未勾选。

- 2026-11-14：用户已确认手动启动服务后自动恢复 Cron、每秒只放行1个、SSH断连继续。托管恢复/固定管理能力/共享未知保护/设备页面和实机冲突提示修正均已提交；独立Docker/OpenSSH/HTTP/Electron验证原身份补跑、断连继续、未知不重放、两设备隔离及严格退出清理通过。详细证据与完整Web首跑旧测试超时后单文件复跑、受控引擎/平台限制归remote-cron.md。部署交付和跨平台仍由原任务承接，Memory精调后置，Acceptance保持未勾选。

- 2026-11-15：按用户继续授权核对原GuGu确认表、后续决定、新runtime/workbench与打包入口，形成product-status-2026-11-15.md。区分核心已验收、原已选未完整接通、明确后置及未决范围；发现旧build:binary不属于新版Electron交付。已询问预览版/功能优先、平台与依赖策略；等待选择时不擅自纳入或删除需求，不改变整体in_progress与Memory后置规则。

- 2026-11-15：用户确认三交付物并要求先搭架子清旧版、再讨论实现。c131ea6/c6a3f34/f11eb50完成三入口/打包计划、旧Bridge退休及共享层抽取，独立真实HTTP/SQLite/receipt和产物/依赖审计通过。验收和限制归delivery-reorganization.md；新增Dashboard仍占位，未建安装器。用户随后选择CLI单文件优先、Linux x64/macOS arm64、Dashboard只本机/SSH；Objective/Acceptance按新目标更新，仍全部待完整验收，未改变已后置范围。

- 2026-11-15：用户明确选择Dashboard每次启动生成临时口令、浏览器宿主统一由执行设备Server管理。已同步产品决定和实施承接；保留原每Agent浏览器、取消不续行、未知待核对等规则，不将宿主迁移视为已实现。继续讨论退出归属、Chromium依赖及多客户端控制权，尚未进入新功能编码。

- 2026-11-15：用户确认按服务归属处理退出、独立Server Chromium由用户下载而Electron内置Server复用自带内核、人工接管单控制端显式转交。已同步产品文档、AGENTS的长期约束与本任务承接；未更改运行逻辑。主Server连接模型、失联控制权回收继续讨论，未自动扩大浏览器跨设备调用或开始下载浏览器。

- 2026-11-15：用户确认Dashboard每实例一个主Server及可显式收回失联人工控制权；控制失联仍暂停，取消后不续行和未知门禁保留。关键产品选择已足以进入技术验证与分批实现，不重复询问普通工程参数。新实施承接归delivery-runtime.md，当前没有据此完成新认证/宿主/可执行安装包，长期目标保持in_progress。

- 2026-11-15：用户继续授权实际单文件技术验证；源码/SEA自举入口与Linux x64真实Server原型完成相关回归，Root独立Debian无源码/无Node PATH、双原生CLI受控模型、重启与严格生命周期、加密SSH及真实资产异常拒绝验证通过。详细证据归delivery-runtime.md；正式package、macOS与Dashboard认证/WebUI、浏览器宿主仍后续实现，不勾选整体验收，原后置范围不变。

- 2026-11-15：用户继续授权Server连接与服务归属实施；阶段1A新增认证角色/实例身份与共用可信宿主连接层，RuntimeHost显式区分owned/attached且保留严格停止。独立真实双客户端/双CLI受控响应及Cron断开继续、SSE/换实例/未知写边界、owned实际停止与worker拒绝通过，详细证据归delivery-runtime.md。外部连接用户入口、托管primary、Dashboard与浏览器宿主由后续检查点承接，不勾选整体Acceptance，原后置范围不变。

- 2026-11-15：用户继续授权托管角色检查点B；显式primary/默认worker、实例+角色控制约束、远端worker核对与primary保护、群调度等待控制发布已实现。Root独立源码与真实SEA双CLI/群/Cron/原生历史及待派群恢复、加密SSH误指primary不接管和正常worker生命周期验证通过；具体证据和本机平台/Node+script远端限制归delivery-runtime.md。下一阶段安全连接入口及Dashboard/浏览器宿主由本任务承接，Acceptance保持未勾选，既定后置范围不变。

- 2026-11-15：用户继续授权阶段C；执行设备来源选择、安全Electron独立primary启动入口与退出归属闭环已实现。独立真实HTTP/Electron验证发现并修正异步焦点和静默事件流问题，613秒保活与原授权复用、客户端退出后原生Codex继续完成均通过。详细证据及同主机隔离、假账户、原生确认测试封装限制归delivery-runtime.md。下一阶段承接Dashboard认证/共享工作台，整体Acceptance仍未勾选，既定后置范围不变。

- 2026-11-15：用户继续授权Dashboard阶段；共享Node宿主、临时口令认证、会话隔离/受限RPC、单上游SSE与共享Workbench已实现。Root真实HTTP/Chromium、原生双引擎受控模型、退出后在途执行和Cron继续、丢回执未知及换实例锁定验证通过；收尾实测SSE reader取消延迟后以3524ade窄修并复验正常退出。详细证据、Linux同主机/受控模型和源码分发限制归delivery-runtime.md。下一阶段承接Server浏览器宿主/人工接管与正式分发，整体Acceptance保持未勾选，既定后置范围不变。

- 2026-11-15：用户讨论将人工浏览器范围缩为每设备只控制/接管本机Chromium，并明确后续删除SSH转发改0.0.0.0，随后确认“http,https由用户通过nginx等反代”。网络目标据此替代原回环/SSH交付约束，正式依据归decisions-2026-11-15.md；浏览器本机范围仍为待确认提案。新网络与浏览器控制逻辑未编码，当前仅记录方案/影响面；后续整体验证直连及反代门禁，不清除未知结果/实例/严格停止约束，Acceptance未勾选。

- 2026-11-15：用户在讨论“有electron连接的server可以在同台机器上操作electron的浏览器，其他远程cli不支持操作浏览器”后明确确认“好的按这个更新实现计划”。正式范围改为可信同机Electron提供宿主：保留owned IPC，补独立同机Server本机绑定；取消独立Chromium、远程画面/键鼠及跨客户端控制转交/收回新实现。Dashboard及远端客户端只状态，原Agent租约/未知/取消抑制与服务归属保留。具体串行检查点归delivery-runtime.md，正式决定归decisions-2026-11-15.md，AGENTS/入口说明同步；本轮只更新计划，尚未实现新绑定，Acceptance保持未勾选。

- 2026-11-16：用户先“按建议，之后再打包为dmg”，随后“linux的话打包成appimage吧”，最终确认Linux AppImage、Debian12/Ubuntu22.04+、内置agent-browser及macOS arm64后续DMG。决定归decisions-2026-11-16.md；Linux正式AppImage及独立受控验收完成，交付证据归delivery-runtime.md。macOS CLI/DMG与实际Mac环境由原任务承接，不据Linux完成勾选整体Acceptance，Memory等后置不变。

- 2026-11-16：用户选择“先准备 macOS CI 流程”。新增仅手动触发的arm64源码预检及独立本地检查，详细入口和边界归delivery-runtime.md；未推送/触发CI、未产出DMG、不声称Mac运行通过。Linux三类正式交付与既定后置范围不变，Acceptance保持未勾选。

- 2026-11-16：用户要求“根据 细节优化TODO.md 做优化”，开始执行原暂缓的十项细节清单；随后确认“首轮回复后总结，手动更改后不覆盖”。分批实施与证据归trial-refinement.md，原始TODO保留。macOS CI未运行/DMG待办与Memory等既定后置范围由原任务继续承接，Acceptance不因当前局部优化勾选。

- 2026-11-16：试用优化A批主Server入口完成：默认设置/首次提示、原子Agent初始化和首聊、手动改名及独立原生标题；代码及独立验收归trial-refinement.md。用户进一步确认E支持网页新标签/登录弹窗、人工期间Agent可做其他工作但不可操作浏览器、交还后系统通知当前执行会话或最近会话并普通排队。其余批次继续，worker首聊联通仍在D，旧交付包未重打，Acceptance不变。

- 2026-12-25：用户要求按工单处理遗留与交付工作，恢复 Mac 验收。按已有决定与实测补录第 1、2、3、5 项，保留第 4 项和原条件。当前 Agent 可独立开启主动记忆整理，默认关闭，只保留每条记忆的上一版本供撤销，按用户决定由模型判断长期性。见 docs/developer/requirements/R27.md。
