# Semi 重构实现任务单

实现者：frontend_implementer；主 agent 负责审查、独立验收与总清单。本文不能证明主 agent 已验收。

## 当前检查点

- S0 已由 root 独立验收；S1 代码与 Dashboard 部分通过，OS 遮挡仍待 root 验收。详细证据见 [审计与方案](semi-refactor-audit.md)。本检查点仅改文档，没有安装依赖或修改生产行为。root 已完成范围审查；S1a–d 已授权，实际验收仍待后续。
- 主清单只读；保护用户未跟踪的 CLAUDE.md、dashboard_design_reference.png、细节优化TODO.md。
- 最新用户 Semi 指令覆盖旧 shadcn 选型；固定 Agent/engine、CAS、unknown 不重放、严格停止、246px 原生边界、凭据不进入 renderer 均保留。

## 实施与验证队列

| 批次 | 具体工作                                                                                    | 状态   | 验证/阻塞                                                                                                                       |
| ---- | ------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| S0   | 逐条核查原 TODO 1–10；列出生产路由、嵌套功能及组件映射                                      | 待验收 | 静态源码审计完成；实际行为仍由后续真实环境验收                                                                                  |
| S1a  | 固定 semi-ui/semi-icons 2.105.0；React19 双入口；provider/主题与现行约定                    | 待验收 | Node24 typecheck/build、冻结离线安装、锁唯一键/旧562包无变化、StrictMode Portal及命令式Modal/Toast测试通过；root实际验收pending |
| S1b  | 统一 ConfigProvider、主题和图标；语义 token 映射；更新 AGENTS/工程约定现行选型              | 待验收 | 默认主题优先；不增加主题平台/云依赖；浅深、刷新、Portal 主题一致                                                                |
| S1c  | Modal/Dropdown/Select/Tooltip 与原生 browser 遮挡集成；保留原关闭/未知请求权威              | 待验收 | 原生 OS 命中测试，不能仅用 DOM 截图证明；246px 不变                                                                             |
| S1d  | Node24 构建/类型/测试；Dashboard fresh-production provenance 与依赖声明                     | 待验收 | 官方未声明 Node24 专属认证；必须实测；检查重复 YAML key 与锁文件引用闭包                                                        |
| S2a  | rail/sidebar/welcome/首启提示/默认设置/新 Agent 改 Semi                                     | 待实施 | 已实现默认行为保留；不自动创建 Agent 或自动导入登录                                                                             |
| S2b  | quick-conversation、本地/远端项目、新建/改名、目录选择改 Semi                               | 待实施 | 首消息未知只读核对、CAS、人工改名不被自动名称覆盖                                                                               |
| S3a  | conversation/messages/reasoning/tools/message-actions/traces 改 Semi                        | 待实施 | 保留 HTTP 复制 fallback、公开推理边界、折叠默认与分页预算                                                                       |
| S3b  | browser tab/地址/状态/接管/核对控件改 Semi                                                  | 待实施 | 仅提供者本机写，非同机只读；取消不续行；未知不重放                                                                              |
| S4a  | resources、Skill/MCP 详情/编辑/原生导入、Agent resources 改 Semi                            | 待实施 | 原目录引用、显式选择启用、私密字段保留、缺失/unsupported 可见                                                                   |
| S4b  | engine-configurations/source-picker、prompt library/Agent documents 改 Semi                 | 待实施 | 导入预览确认、CAS、prompt 下一新会话生效；root 已裁定保留首次自动 MCP 发现/导入/报告，敏感账号显式导入不变                      |
| S5a  | devices/host/profile/probe/directory/install/workspace 改 Semi                              | 待实施 | 不把缺 Node 当 SEA 缺依赖；指纹确认后才变更；拷贝预览确认与五文件保留                                                           |
| S5b  | local-server owned/independent 管理改 Semi                                                  | 待实施 | 原代次严格停止、失败可重试；安装未知不自动启动；离线管理仍可用                                                                  |
| S6a  | groups、cron、knowledge、authorizations、requests 改 Semi                                   | 待实施 | 本地/远端双入口、resident draft、Server 权威与串行不变                                                                          |
| S6b  | primary-source chooser/dialog、Dashboard login/expired/logout、离线/error/empty 状态改 Semi | 待实施 | Cookie/CSRF/服务端凭据隔离不变；焦点返回和键盘验证                                                                              |
| S6c  | 清理无引用旧 UI、手绘图标/冗余 CSS；保留 markdown 与业务协议层                              | 待实施 | 依据实际引用再删除；workbench.css 只删；不污染 reference Demo                                                                   |
| S7   | root 独立真实 Electron+Server、Dashboard、浅深/窄屏/键盘与资产验证                          | 待实施 | 子 agent 只交 diff/证据，不自行标已验收                                                                                         |

## 验证记录

- 本文及审计文档：root Prettier、git diff --check 与提交 hook 的全仓格式检查、13 个 workspace 类型检查通过。
- 现代前端技能已 search/retrieve css、dark-mode、form-factor-adaptation 并读全文。CLI 提示技能版本较旧；本批不改用户技能目录。
- Semi 官方 Quick Start 与 registry 查询已核实；具体源码与未验证项详见审计，不能宣称 S1 已通过。

## 2026-11-21 新增需求（root 已通知，后续批次细化）

- U1：来源 UI 移除建议授权按钮/说明，将建议路径放 placeholder 并默认填充。授权仍纳入正常选择/导入流程，不能跳过来源契约。
- U2：rail 拖动展开后 icon+文字；U3：三区调宽与中右任意内容 tab 集合/左右 split。先提交成熟 dock/split 框架比较给 root，不在 S1 自研拖拽。
- U4：新会话使用正式消息界面，composer 上方目录可点选、发送左侧 icon 菜单；消息仅正文与操作行，轨迹按消息摘要可展开工具参数/结果和模型/等级/时间。用户已确认仅首次发送前选择 Agent/engine；换engine应选对应已有/新建Agent，会话创建后固定Agent/engine，只调整引擎支持的model/effort。
- U5：新项目只选目录，名称自动生成；U6：会话/项目列表默认全部并增加筛选。
- native 布局协调：后续 resize 需要同步受控 pane 测量、Server/desktop 安全 bounds 与实际 hit testing；不能保留假的 246px 坐标。S1 保持现契约，后续由 root 审查统一方案。

S1a 补充：原生展示层与来源 Modal 另批提交。直接导入官方 exports 的 ESM 组件子路径，避免测试执行未使用的 Lottie/canvas；没有 mock Semi。新增215传递包；旧Claude链zod peer警告保持原状，不扩大升级。

S1b–d：生产来源受控Semi弹层、官方base.css、native presentation cover与回归已实现，交root审查/独立验收；OS截图/物理命中仍pending，不能标整体完成。复跑入口、临时端口和证据见[验证记录](semi-refactor-s1-validation.md)。

root 最新复审：逻辑owner/native presentation nonce分离、双层cover、迟到select/layout与release恢复问题已解决；root独立29测试绿并批准提交，整体S1仍未验收。下一步只提交U2/U3成熟布局库方案，不直接全面S2。

## U2/U3 短验证

root 已认可先验证 FlexLayout0.11.2，Semi Resizable仅rail/sidebar；[范围与方案](semi-layout-probe-plan.md)。状态：tmp probe待验证，生产接入待root看证据分配。只测库dock/两组split/state/安全ID/CSP/keyboard/theme，不发业务请求、不实现native iframe或手写dock。

用户已明确composer边界：首发前可选Agent及其固定engine；选择另一engine需选择/新建对应Agent，不修改已有Agent的engine。首发后固定Agent/engine，仅展示引擎真实支持的model/effort调整。

tmp FlexLayout probe已完成真实拖移/安全restore/close/no-third、keyboard/theme/CSP与axe检查，root已独立拖移认可可行；结果与拟议首个生产小批追加在[方案结果](semi-layout-probe-plan.md)。生产依赖/布局接入仍待root分配；native resize与完整U3未完成。

生产B1a：固定flexlayout-react0.11.2与layout安全身份/布局模型已实现，15策略测试、Web类型检查、冻结离线安装、YAML唯一键与旧777包不变检查通过。状态待root验收；尚未接真实workspace UI。持久target稳定device/conversation ID，运行generation仅后续内存隔离；未加载等待、确实缺失才显示不可用，不创建目标。

B1b内容提取：workspace/sidebar的只读files/Git/history/activity内容已移入共享content.tsx并换Semi Button/Input，原Sidebar仍可用；已有12项workspace/sidebar/client测试与Web类型检查通过，待root审查。dock尚未接入；下一步接可复用容器与稳定primary缓存scope、空工作区恢复。

B1c 生产只读 dock：已实现，root 验收 pending。ConversationRoute 的本机 workspace 接入可复用 FlexLayout 容器；远端旧入口保持原样。每个已打开 pane 独立 WorkspaceClient，保留预览与读取 lane；关闭所有标签进入明确空工作区，可经 Semi 菜单重开；关闭不调用执行取消。布局仅 bridge/generation 内存缓存，换连接/代次隔离，不新增协议与持久身份假设。库临时 group ID 投影为安全 left/right，解决最后标签关闭后库 tidy 与空布局恢复。此批是中央统一 dock 的中间组件，refresh 恢复、中央多 conversation、native resize 与完整 U3 均未完成。

验证：完整 Web 391 tests 通过（之后只增加翻译回退用例，dock 4 tests 及 typecheck 再绿）；private Dashboard provenance/notices 11 tests 通过。最终私有生产构建 559 sources/31 assets/22 bundled dependencies，FlexLayout 0.11.2 及 Semi 原始许可证进入 notices。实际生产 Dashboard 真实 Server 文件/历史双 pane 拖移与预览保留通过；关闭四标签到空、重开活动、关闭工作区后受控真实 RuntimeService 执行仍 running，cancelCalls=0，无新增写请求。深色 inactive 标签改用主题 muted-foreground，dock axe 0 violations/28 passes，1 个 Semi 关闭态 Dropdown 的 aria-describedby incomplete 仍需人工核查。翻译使用公开 I18nLabelDefaults 回退；库 FindBorderBarSize 是 top:-30000px 的测量节点，未修改。详细复跑见 [B1 验证](semi-workspace-dock-validation.md)。

B1c 对比度小修：文件行使用 Semi 原生 type=tertiary，保留既有选中背景/轮廓与 aria-pressed。相关9测试及Web类型检查通过；独立18982 fresh production真实选中alpha.txt，浅深dock axe均0 violations/28passes、原Dropdown 1 incomplete，截图已目视。root独立验收pending。遵照新Semi技能读Button官方已安装源码/API，无可用Semi MCP则继续源码核查，无新增样式或复杂逻辑。

U1①默认picker目录：已实现，root独立验收pending。Server按purpose默认.codex/.claude，Claude MCP保留home；仅隐式默认缺失/非目录退回同一执行用户home，显式路径/cursor不覆盖。Electron原生选择器以对应本机目录为defaultPath并显示隐藏文件；cwd/skill/SSH/server-package不套用。sources/native helper3测试、broker+sources11测试、server/desktop类型检查绿；真实RuntimeService HTTP API隔离HOME的5种purpose与缺目录/显式错误共7检查通过，无内容泄漏、无授权/导入。证据 `/tmp/cwb-semi-u1/default-source-api-evidence.json`，复跑 `HOME=/tmp/cwb-semi-u1/home node /tmp/cwb-semi-u1/default-source-api.mjs`（脚本只操作自身/tmp数据，正常关闭Server）。Electron原生选择器实际OS验证仍pending，不用helper测试冒充。U1②及S2范围见[下一批方案](semi-u1-s2-plan.md)，S2暂不编码。

U5最新裁定：项目默认名称使用所选目录basename，允许人工覆盖；不调用模型自动总结项目名称。后续只复用现有改名/校验，此批不提前实现。

U1②导入界面/远端接线：已实现，root独立验收pending。三处建议块改Semi可编辑默认路径/placeholder，正常preview动作取得purpose授权、使用canonical回执path；空auth不读不授权。remote复用自身defaults/select与selectionId，不借primary路径。补primary长期驻留编辑器instance隔离：清旧路径、非unknown登录目标/catalog/deleted IDs，旧在途read/save/delete/preview/confirm/receipt不得写新scope；unknown保留原请求与origin，只读恢复允许重启后人工查原receipt、不重发，not_found仍unknown。相关38测试、完整Web404/0、Webtypecheck、fresh production/provenance/notices已验证。真实隔离入口18984及证据见[U1验证](semi-u1-validation.md)，native OS仍pending。此批结束后不扩S2生产代码；后续先给逐会话/逐次model-effort冻结/重试/目录/双引擎最小方案供root审查。

root已独立18984验证U1②Dashboard路径/清空auth/select→preview→独立confirm→catalog与errors，并允许提交；详情见验证文档。真实远端新流程与原生OS选择窗口仍未独立实测，不宣称U1全路径验收。最终provenance/notices契约11/11绿。

S2只读细化（未编码/未提交）：已核实当前profile在真正启动时冻结，已有queued回归明确使用排队后更新的profile。首消息/后续发送/Conversation均无model-effort override；Claude当前应用仅model通路，安装SDK有effort类型不代表已实现。最小方案、逐发送冻结/排队/重试/重启/目录保留、两引擎能力、必要产品取舍与U5/U6独立批次见[执行选项方案](semi-s2-execution-options-plan.md)。待root裁定是否交互消息发送即冻结完整profile、原生默认具体值何时解析，以及范围审查；不私自改已有队列语义或全局Agent配置。U5目录basename可人工覆盖、不模型命名；U6默认全部与显式筛选已明确，可独立排期。当前任务要求暂不提交此文档。

S2a/U6/U5实施授权：root已审执行选项方案，model/effort两个取舍已询问用户，协议暂不编码。先提交现有方案文档；随后独立小批实现：(a)Semi导航/列表与U6显式Agent/项目/搜索/归档筛选，默认所有可访问普通会话，导航不改变筛选，专属群会话隔离、远端归属明确，项目分组/筛选补齐；(b)项目仅选目录即可创建，默认basename、可人工覆盖，人工覆盖后迟到目录选择不得改名，本机/远端复用既有Server校验。每批自查与相关测试、私有真实Dashboard供root独立验收，worker只标待验收。U2/U3/native几何不改；模型协议/新旧composer/trace另待范围审查。

U5实现小批（待root真实UI验收）：共享ProjectEditor用Semi Input/Button，目录优先，选择目录即默认basename；自动名trim/控制字符规范化/100 UTF-16安全截断，空白“项目”、根“/”；人工名称不静默规范化，nameEdited保护迟到目录结果，已有项目换目录不改名。picker期间可编辑name/group但提交handler显式blocked，防Enter提交旧cwd。主/远端共用client及既有Server校验/selection grant/CAS/unknown回执，未加模型调用。相关项目25测试及Webtypecheck通过，root独立25测试绿；生产Dashboard实际只选目录创建成功，最终浅深对比度核对进行中。U6下一批未编码。

执行语义两项最新已明确并更新方案：排队只固定正文，实际startDurable取最新会话偏好+最新Agent配置，开始后本轮快照供安全retry；engine-default首次回合前解析保存、后续沿用。会话菜单独立保存偏好（含CAS/receipt），不能随发送才保存。无需再等待用户回复；协议仍只在方案、未编码。

U5完成交审：root独立18985通过仅选目录自动名创建、先人工名再选目录不覆盖及真实创建、errors空；最终18987按钮仅用官方tertiary+outline，子agent真实浅深editor axe均15passes/0violations/0incomplete，截图已目视。详情[U5验证](semi-u5-validation.md)。root最终视觉状态仍待其记录，真实远端/nativeOS不冒充已测。主题后续检查：当前dark primary亮蓝#54a9ff与solid白字冲突（2.47），light CTA背景上蓝字亦可能不足4.5；后续统一Semi主题/迁移需逐态对比度检查，本批不改全局palette。

U6a筛选模型小批：已实现待root审查，尚未接生产UI。navigation/filters.ts提供当前单设备snapshot普通会话默认全量、显式Agent/project/search筛选；项目active默认隐藏归档、group/status单独过滤，未分组缺值与任意同名标签用tuple key隔离。not-loaded/loading/offline与ready空结果分开，不聚合未读远端。useNavigationFilters按设备generation保存presentation状态，不接route、不触发执行动作。5回归+Web类型检查绿。下一小批接Semi导航/筛选/真实多Agent多Project Dashboard，再接远端各自源；不宣称U6已完成。

U6b主Server导航/列表：已实现交root最终记录，root独立功能+焦点/浅深双行布局接受。默认当前授权普通会话全量，显式Agent/项目/标题、项目group/status独立，路由不暗筛；筛选隐藏运行会话仍驻留并提示，reset不导航/cancel。Semi控件/官方icons，受控Modal先await原cover，子Select portal关闭后afterClose释放，late/unmount清理；旧workbench.css仅删38行，新feature CSS桥接库content slot与长摘要。相关10/typecheck绿，完整Web420/0（后续视觉/焦点/role仅相关复跑），fresh631sources/31assets/25deps原始notices。真实18989、长摘要1280/360无横向溢出、Select两次Escape/焦点、metrics running/cancel0仅原POSTexecution；详情及下一U6c具体文件/回归见[U6验证](semi-u6-validation.md)。远端U6c、nativeOS与model协议未编码/未验收。本checkpoint提交后先停代码，交root审查剩余范围。

U6c实施中（root验收pending）：

- [x] 远端workspace复用设备scope筛选与受控Semi Modal/可清摘要，默认全部普通会话；导航Agent不作为隐式筛选，跨Agent选会话恢复其固定Agent上下文。
- [x] 仅筛选/弹层按host/instance/connectionGeneration隔离，不重建整个workspace；保留输入、unknown send/steer、当前会话及运行任务。
- [x] 远端项目复用真实分组key与status/search；明确独立catalog loading/error，默认隐藏归档，当前project不随筛选切换。
- [x] 回归同ID跨设备、离线/未读取、筛选隐藏运行页/草稿不丢、不cancel/重放，跨Agent选择、分组同名冲突。
- [x] 隔离本机primary→worker真实HTTP routing验收fixture（优先两worker同ID；不足的设备覆盖如实列回归），无SSH实测声明。完成相关测试/生产provenance/自查后小提交给root独立验收；不改native几何/model协议。

U6c前置弹层门禁小批：共享NavigationFilterDialog支持active=false时卸载弹层子树，复用原cleanup释放cover/隔离迟到prepare，不重建workspace。6项dialog测试通过（含已打开Select后隐藏、在途hide后隐藏）；生产远端active接线及root独立验收pending。

U6c集成已实现，交root独立验收pending：remote默认当前设备普通会话全量/独立Agent-project-search，项目group/status；主远端共用summary与scope Modal，生产await同一cover、隐藏只清弹层。跨Agent同步固定上下文，按连接代清filter但保留resident drafts/unknown；project独立读取/手动刷新空态修正。全Web426/83绿，fresh632/31/25与notices绿；真实primary+两worker HTTP、同ID隔离/草稿恢复、running任务筛选不动、浅深360长摘要无溢出/axe0证据见semi-u6-validation。root尚未验收集成，nativeOS/真实SSH不宣称通过；model协议未动。

E1/E2已获root实施范围批准（root验收pending，E3不编码）：

- [x] E1a共享完整偏好/历史receipt契约、独立SQLite ledger；CAS更新与conversation.updated/receipt同事务，7项契约/ledger相关测试通过，root独立验收pending，尚未开放API。
- [x] E1b首发抽独立ConversationStarts，initialExecutionPreferences同事务/原proof，身份重复仍409；独立preferences service拒绝group、CAS正常冲突不poison，真实存储异常沿原fault。core projection同步，目录/人工自动title保留。首发7+title12共19绿，root独立19绿；本小批尚无HTTP偏好入口，E1整体验收pending。
- [x] E1c主/远端固定API/contracts/broker/preload/wire接线与分类；原hash只读核对unknown、not_found保留、foreign host/instance/action/proof拒绝；主/远端实际TCP nested未知字段及send选项拒绝。当前首发8/title12/remote30、host12/desktop18/core3/Web11相关绿（root独立38+11）；大文件净缩小，E1整体验收pending，E2尚未生效。细节见semi-execution-preferences-validation.md。
- [x] E2a已实现：最终同步冻结model/effort策略与配置引用，独立effective内存overlay保留原profile身份/auth，owned home/launch/inspection一致；同Agent两会话FIFO独立偏好、queued取最新、started retry取原值，Claude仅model/effort拒绝。相关20项及root独立20通过，整体记录pending。
- [x] E2b实际Stdio RPC证明默认首次thread/turn前持久一次、失败零turn、retry无第二次model/list；inherit low与明确default覆盖high取medium区分，目录外显式model可达。recovery queued paused/running-retrying unknown无重放、原snapshot保留。完整Server68文件422测试及Server noUnused类型检查绿；详情含Claude测试fixture修正见semi-execution-preferences-validation.md。
- [ ] 每独立绿批小提交；提供相关/真实HTTP测试证据供root独立验收。无model目录探测进程、无白名单禁自定义model、不改串行/lifecycle/fence/retry预算。

E3已获root授权，按两批推进（E1/E2 root主单22432a4已验收）：

- [x] E3a逻辑实现：共享Claude格式helper/保存前422，Codex通用ID含slash保持；resident client6项覆盖未读baseline、CAS、unknown/not_found/foreign proof、代变晚409/ACK、current高revision不降级，固定origin registry保留旧scope（该checkpoint尚未接UI，现由E3b补齐）。root独立client逻辑通过。
- [x] E3a Quick结构proof与undefined/显式null-null区分、scope缓存/archived原proof/busy释放；remote receipt先验nested，DevicesClient缓存adapter，hidden/unmount清chooser并沿原代次取消picker，重新绑定新view；ready gen1→gen2也主动fence，不依赖effect先断连。相关前端22/后端与模型28绿、Web类型绿；root独立17+14绿（新增直接代变回归本地通过）。该checkpoint的整体/旧scope可见UI由E3b补齐。
- [x] E3b受控Semi Popover发送按钮左IconSetting；继承/手输model、Codex effort Select、Claude effort说明；显式Apply只保存/初始化，不冒泡发送，独立form/IME/键盘与库焦点管理。
- [x] E3b await原cover后挂载、Select portal内置、afterClose释放/hidden销毁；主/远端共享组件/client，旧scope来源/proof与只读核对入口可见，原实例不在则明确待核对不假确认。
- [x] root独立真实Dashboard+Server/remote HTTP验证Apply无execution POST、队列启动取最新、unknown只读恢复/正文保留、同ID来源隔离；CAS/IME等回归通过。实际截图浅1280、深1280及旧背景深360，未测360浅；不改U2/U3/U4与原Agent选择。

### E3b 实施进度（root本轮独立验收完成）

- 共享 `execution-preferences/popover.tsx` 已实现：await 原 BrowserClient cover、hidden/unmount/迟到释放、afterClose、Semi Select portal 与 Escape 分层、关联模型校验/焦点、IME 与 portal form submit 隔离。真实 Semi 6 项回归通过。
- `sources.ts` 固定来源适配主/远端既有 HTTP API；主连接与 device generation 共同 fence，写后代变保留 unknown。source 2 项通过；Registry 初始化在订阅前设置连接，避免 render 时发外部 store 通知。
- 主/远端普通会话与 Quick 已接发送左侧设置；普通会话 unknown 拦 send/steer、正文仍可编辑；原 scope proof 在工作台常驻 Archives 可见；远端 Quick 核对还检查实际 client readiness。
- 生产 Workbench 集成 2 项通过：Apply 零 send/steer、unknown 保留正文并只读核对原 receipt；CAS 保留候选并显式 rebase。原 client/source/Popover/remote-page 合计 14 项此前通过。
- 新隔离 fixture：Dashboard `http://127.0.0.1:19003`，primary19000、两个本机 HTTP worker19001/19002，数据 `/tmp/cwb-semi-e3`，原口令文件已清理，IDs `ids.json`、只读SQLite `metrics.mjs`保留。实际 RuntimeService/SQLite/HTTP，SSH 管理受控，非真实 SSH；供应商执行为受控 adapter，无用户 token。
- Quick组合/remote生产UI、archives及连接回归已通过，实际焦点/Select Escape与浅深1280 axe已由root独立核对；360浅色及原生OS未测，U2/U3/U4仍另批。

- E3b最终代码自查：全Web88文件450项绿，新增Archives2后相关4文件22项绿；生产主2/remote1/Quick新组合与Popover6已由root独立相关15项通过；root实际主/远端独立保存、浅1280/深1280及旧背景深360、focus/axe已核对；补充队列/丢ACK亦已独立通过，完整范围见validation。
- 最终fresh privateproduction/provenance/notices通过：`/tmp/cwb-semi-s1/e3-menu-checkpoint`，642sources/32assets/25原依赖声明，Semi ui/icons/foundation2.105.0/MIT；主单不变。已完成代码checkpoint所需相关检查，补充fixture独立结果已追加validation。

- root队列/unknown独立通过：queued发送时无effective，后保存custom/queued-after-send，首次启动实际model新值/继承low/revision1；未选中high，不声称high。两独立设置提交后丢ACK，SSE不解锁；可见textarea草稿保留、只读各原receipt一次才恢复发送，无重复POST。root独立Archives2通过。
- 本批fixture已收尾：补充当前任务正常completed，三个原任务也completed/cancel0；4个本批进程退出、19000–19005全关闭，口令/token文件删除，截图/无密metrics保留。root master由root更新，本实现者未改。

## U4 / M1–M3 消息与轨迹（三个独立checkpoint，root已批准范围）

- [x] M1（root独立验收）：Quick主/远端共用目录行置于第一条消息输入上方，当前cwd常显且可点击选择；标明当前执行设备，长路径不横溢；Agent原首发选择保留。只复用Quick chooseDirectory/defaults与remote selection授权，picking/unknown锁定、原proof、草稿/IME/迟到目录不变。相关Quick主/远端回归与浅深/窄屏实际验证，绿色提交后M2。
- [x] M2（root独立验收）：普通主/远端ConversationView正文下方仅复制/引用icon动作行，Semi图标/按钮；不常驻model/effort/常规元数据。复用原clipboard原文、引用到当前草稿、可见反馈；必要运行空态、失败/unknown/steer警示保留可见。抽独立消息组件/feature CSS；旧workbench.css仅删，不改composer/U2U3几何，绿色提交后M3。
- [x] M3（root独立验收）：Semi Collapse按execution摘要列表，摘要以原用户消息开头，展开原输入/助手输出/steering、公开安全工具摘要与截断提示、历史effective model/具体resolved effort/已记录时间；不读当前Agent profile/菜单回填。保留只读刷新/分页/预算/错误/审批/标题辅助入口。queued未启动不伪造effective；缺失明确未记录，观察区间不冒充总耗时。
- 数据审计：StoredExecution已有effectivePreferences.model与resolvedReasoningEffort，部分旧/未启动记录缺失；Execution无主回合总起止，只有trace timing与独立title timing。现有TraceClient/source覆盖主/远端、transport无需改。groups-page独立消息/投递UI，仅import executionLabels，不复用普通消息/轨迹，本批群聊另列不改。
- 技能：modern-web-guidance search/retrieve accordion/toolbar/content-first，已完整读取；Semi无MCP时用已安装2.105官方类型/source。目录使用Semi Button+IconFolder（无新增portal）；M2仅双动作普通group，不伪造需roving的toolbar；M3使用库Collapse，不手写复杂键盘/动画。
- 验收：主+本机HTTP remote隔离fixture待M1/M2稳定后建立，非真实SSH/供应商模型；含多行正文、公开reasoning/tool截断、风险状态、缺历史元数据及历史与当前设置不同。本批现已收到root独立验收通过；原生OS物理遮挡仍未验，不扩大U2/U3完成声明。
- M1实现已验收（root独立实际UI已通过，见semi-u4-validation.md）：目录位于输入上方，完整path与执行设备aria-describedby，主/远端共用原授权选择；未知首发禁止改目录。QuickClient.reloadDefaults按generation/原draft.id/目录意图fence，手选优先、旧instance/abandon新draft不被迟到default覆盖。PreferencesClient.readDefaults只返回本次成功读取，失败可见且不使用旧缓存。相关6文件31测试通过，Web类型/diff检查通过；root已独立18项通过并在补跑新增失败UI/Preferences。
- M2实现已就绪：ConversationExchange仅正文+下方Semi复制/引用，完成态常规speaker/effort/内联工具详情移至轨迹；运行/排队/失败/unknown/取消及steer结果/错误仍可见。追加正文使用用户样式，系统browser-continuation保留友好系统通知且无复制/引用。workbench.css仅删旧规则，新增feature CSS；相关5文件31项通过，root独立exchange9/trace5/options2共16项通过。实际明暗/窄屏与HTTP来源已由root组合fixture验收，不扩大到U2/U3或原生OS。
- M3实现已就绪：Semi Collapse字符串header+extra，收起行原用户摘要/状态/请求数/未收尾标题；展开原输入、助手、steering与公开工具安全摘要/截断。历史model取effective.model、等级取具体resolved，缺失明确未记录，不读当前profile/菜单；每item展示首次/最近观察及分源的引擎/观察起止（含start-only），不补主回合总耗时。新增h3详情层级、系统续接保持友好系统通知；原transport/fence/只读分页预算未改。新增5边界+原view5绿，相关7文件35项绿，Web类型与格式/diff绿，root独立原traceview5/client6已通过。当前实际UI已收到root独立验收通过，范围见semi-u4-validation.md。
- 组合fixture已实际HTTP200：`http://127.0.0.1:19012`，私有口令仅 `/tmp/cwb-worker-u4/dashboard-password`，IDs `ids.json`、remote `target.json`、只读 `metrics.mjs`。主19010/worker19011是真实HTTP/RuntimeService/SQLite，SSH管理/模型执行受控非真实供应商；同ID历史effective与当前菜单不同、缺元数据、多行正文、公开reasoning/tool截断、accepted用户追加与running记录。首次fixture误用saveSteering创建失败、进程已退出，保留failed-before-running；新代全新ID，未重放旧任务。最终fresh asset/provenance及实际明暗/窄屏结果已记semi-u4-validation.md；fixture现已关闭且口令已清理。

- U4最终验收：root已独立核对主/远端目录与草稿、同ID来源隔离、真实复制粘贴多行/双空格、引用、历史model/high与缺值、键盘展开/刷新、running/cancel0/零额外execution。最终目录360浅深、轨迹1280浅深与360展开截图通过；axe覆盖与incomplete限度详见semi-u4-validation.md。
- 最终完整Web91文件471项通过，fresh ui-refined构建/provenance/notices677sources/35assets/25依赖通过。初轮Browser系统标识回归已恢复可见marker再完整重跑；类型import漏项已修，不绕过hook。
- fixture已按root指令收尾：受控任务正常完成，两实例各3条completed/cancel0；本批2进程退出，19010–19012全关闭；3个生成口令/token文件删除，截图/无密metrics与cleanup证据保留。无下一批生产改动，root master未改。

## U2/U3 下一批 B2–B4（先B2a，后B2b持续推进）

- [x] B2a（5eef438；root独立核心逻辑审查/测试通过，生产接线由B2b补齐）：按primary实例+会话驻留普通send/steer完整意图、busy/error/unknown，Quick草稿显式source与每次编辑revision；late ACK不清新草稿，冲突/脱敏无法证明则保留unknown，常驻核对/明确人工继续入口。无需新Server接口或全局拒绝分类变更；先关键回归绿色小提交。
- [x] B2b（root独立功能/实际验收通过；最终checkpoint见semi-b2-validation.md）：显式conversationId Pane各自投影Agent/binding/engine/requests/settings，中央统一FlexLayout纳入普通对话和四workspace类型、最多左右两组；route激活不循环重开、关闭不取消、空态可显式重开。primary内存scope先可交付，不假称持久恢复。
- [x] B3（root独立验收通过）：remote来源独立scope/epoch缓存，迁移component-local messages/uncertainSends/Steers，复用DevicesClient与真实HTTP，主/两worker同ID隔离；隐藏portal/热键关闭但proof常驻，未读/离线不假空。
- [ ] B4：Semi导航rail/sidebar宽度，先评审并验证main canonical geometry+layout generation/native shield原子bounds与hide前置门禁；不能仅改CSS放开246，OS真实命中/组合像素仍独立门禁。
- 现状与文件/测试拆解见 `semi-unified-dock-plan.md`。已读AGENTS/engineering、modern guidance tabs/state-preserving move、Semi技能/已安装API；不重做已验FlexLayout0.11.2选型、不新增手写dock/键盘框架。
- B2a基础已实现（生产composer尚待B2b接线）：pane-client11、registry4、Quick client10及首发/UI/来源相关共8文件45项通过，fresh Web tsc exit0；root独立pane11/registry4通过。原意图人工解除按原编辑revision compare-clear并留released proof；直接ACK依RuntimeService.submit拒绝重复ID/steer校验完整意图契约，snapshot另核原文证据，脱敏不匹配保留unknown。
- registry已挂WorkbenchClients/session；IO前后bridge.state与当前instance/epoch核对，wire snapshot若有instanceId再核。production现依据status/instance/serviceOnline变化fence；同ready同instance显式generation回归仅说明内部API能力，production没有新代数信号，不能声称所有相同ready事件均fence。B2b仍需常驻pending可见入口与真实close/reopen/多pane接线测试。

### B2b 当前checkpoint（root独立验收通过）

- 显式 `PrimaryConversationPane` 按固定 primary instance/conversation 投影 Agent、binding、engine、requests、草稿与设置，不借导航选中Agent；两栏各自可输入，active回归重读绑定。普通send/steer已接B2a驻留client；关标签不清提交门禁，晚ACK按原draft revision compare-clear。
- `layout/primary-dock.ts` 与 `primary-dock.tsx` 将普通会话和files/git/history/activity放同一FlexLayout0.11.2；最多左右两组、空组由库归一、最终全空明确提示且仅显式重开。源按bridge+instance独立内存缓存，不实现刷新持久化或remote聚合。
- 原文与源身份仅私有registry，库panel DOM id使用短UUID。初版逐字符hex目标ID导致jsdom nwsapi在label selector正则回溯卡住；已用实际worker inspector stack定位后替换，未放宽首发/草稿断言。临时debug已移除。
- route只消费新导航意图；tab选择/拖动按其源会话同步URL，程序开标签/标题更新不反向触发导航；snapshot title更新不重开已关闭标签。驻留Presentation context在隐藏路由/标签时关闭设置portal，而文件读取client不因普通tab隐藏stop丢preview。
- workspace复用原WorkspaceClient独立读lane与source gate；Activity respond/cancel/reconcile同原instance核对。常驻侧栏消息提交记录有max-height/滚动、长原文/ID折行；native246/browser独占路由不变。
- feature CSS修复Flex链min-height/message滚动，composer不被旧570px规则挤出；仅双栏设720px最小内容并workspace内横滚，单栏适配窄屏。history选择按钮使用Semi tertiary，保留aria-pressed。
- 相关根因修正：旧Browser测试来源fixture缺instanceId，Back测试误取hidden resident textbox，Claude历史核对断言迁至明确活动入口；这些为测试契约适配。空工作区使用children长度误判为产品缺陷，已改实际各tabset无TabNode并保留回归。最终核心UI3+model3绿；binding两栏回归、close/reopen pending与later typing保留已覆盖。
- 隔离真实HTTP fixture `http://127.0.0.1:19021`，primary19020，ACK fault proxy19022，数据/证据 `/tmp/cwb-worker-b2`；非真实供应商、无用户凭据。root已独立实际拖动、两栏草稿、文件预览保留、历史commit/diff、改名标题、关闭/重开、菜单hidden、丢ACK只读恢复/新草稿保留；baseline现5executions（2running+3queued）、cancel0。最终窄屏/空态/contrast验收仍待root。
- Fresh privateproduction `ui-verified`构建与provenance/notices通过：666sources/35assets/25原依赖声明，Semi ui/icons/foundation2.105.0 MIT。最终全Web正在重跑，不以初轮489pass/3fail或空态修复前492pass/1fail混称全绿；最终结果见后续validation。fixture由root验收后再清理，不动更早环境。

- B2b最终检查：完整Web95文件493项exit0（最后aria/flex微调前）；微调后核心UI3+Workbench16共19项、消息exchange9/trace5/设置接线2共16项exit0，最后group角色定向UI3项exit0；fresh Web tsc与diff检查通过。最终原生产artifact `ui-checkpoint` provenance SHA256 `f6d06b8e285e86fd3708349ad417cab99bda5fb8b4f5d91adef35bfe7be2f192`，666sources/35assets/25原声明/notices通过。
- root最终独立：1280双栏composer622.75<633；360双栏仅dock720/client310横滚、右栏发送可达/docWidth360；单栏两主题729.75<740/right348；实际空态、浅深历史选择contrast/axe0/0、两栏独立landmark名及稳定主题axe0。Semi关闭settings popover触发按钮（aria-haspopup=dialog）的aria-controls目标暂未挂载属库incomplete，root已实际展开确认target存在/Escape关闭；group缺role已修并定向绿。
- 新增无执行项目/未绑定Agent布局目标，仅测project横条+binding提示；1280与360 composer边界通过，截图已目视且root确认。未改变原5任务/原绑定。root明确允许正常完成本批fixture并关闭19020–19022/删除口令，清理证据见validation；B3/B4不进入。

## B3 remote unified dock (root approved; B3a foundation checkpoint)

- [x] Read-only audit: latest AGENTS/conventions/user TODO/master/worker; modern-web-guidance search/retrieve tabs+JS and Semi/local-source fallback. No production edits or new dependencies. Detailed plan appended to `semi-unified-dock-plan.md`.
- [x] B3a.1 Add frontend primary-owner fence to DevicesClient/session; archive original scoped Quick/message/settings proofs instead of rebuilding provider. Current bridge is stable across primary switching, so host/worker IDs alone are insufficient.
- [x] B3a.2 Capture source/generation before waits; validate and fence mutation/refresh shared writes after every await, including target/instance. Dispatched stale writes remain unknown; old results must not setState/append/refresh new sources. Existing connect generation is the only explicit remote generation signal.
- [x] B3a.3 Message/settings foundation: owner-scoped ConversationPaneClient, Quick edit revisions/first-send transfer and original-source archives. Resident activity-action unknown UI/state is B3b and remains pending; B3a does not claim that UI complete.
- [x] B3b.1 (root independently accepted) Extract minimal B2 shared model/view/presentation policy; primary composition stays intact. Per-source remote in-memory sessions, connection epochs do not rebuild the entire workspace or discard proof/drafts.
- [x] B3b.2 (root independently accepted) Explicit remote conversation/workspace panes for fixed Agent/settings/IO lanes; route/title/close/empty behavior and all four workspace kinds. Replace only ordinary branch/local message adapters; group and unrelated forms remain.
- [x] B3b.3 (root independently accepted) Directory selection exact-source/intent fence; hidden picker/filter/settings portals release cover; preview preserved on ordinary tab hiding; cwd/source epoch invalidates reads; old source unknown stays visible.
- [x] B3c (root independently accepted; strict cleanup confirmed) Regression + isolated primary/two-worker real HTTP same-ID fixture; root independent light/dark/narrow/drag/unknown/metrics acceptance; final full Web, types, fresh private production/provenance/notices, then authorized strict fixture cleanup.
- Scope: no B4/native geometry, group product changes, cross-device native browsing, provider credentials, model probing, new backend API or layout persistence. No master/user-file edits. Root approved B3a/B3b; implement B3b after the green foundation checkpoint.

- B3a foundation implemented: source owner/primary epoch + explicit connect generation + observed remote phase/runtime epoch; management recovery distinct from ordinary writable scope, original read-only scope cannot bypass write gate. Mutation/refresh/inventory/inspect/connect/run and queued dispatch fence old shared-state effects. Busy reset/token cleanup and wire inner/outer instance validator included.
- Remote resident pane registry now requires explicit owner and reuses B2 intent client/Quick edit revisions. Quick/settings caches and visible archives include primary owner; old proof remains disconnected, no provider rebuild. Quick connectivity is source-owned, chooser cleanup remains view-owned. DevicesPage initializes a real desktop owner and rereads same-ready owner replacement.
- Foundation tests: initial15/root independent15, remote pane4+boundaries11/root green, settings sources3/root green. Full foundation98files/514tests had513pass/1 real inner-validator wiring omission; fixed without removing assertion, then9files53tests green. Details and fixture migration failures in `semi-b3-validation.md`; do not describe that full run as green. B3b final full suite remains required.
- B3b wiring plan approved by root: shared dock model/view extraction, explicit remote conversation/workspace panes, ordinary branch replacement only, owner-keyed in-memory sessions (generation only fences IO), exact-source picker/hidden portal cleanup, resident activity unknown gates; no B4/group/persistence expansion. B3c fixture each worker2 ordinary conversations with shared IDs/distinct files/history/model and one-shot ACK loss.

- 最后可用性边界定向3文件27项exit0（scope2/boundaries11/DevicesPage14），包含真实未知owner首次挂载、same-ready换primary与recovery-only管理。B3a仅基础检查点；B3b/B3c与整体B3仍未完成。

- B3a已提交 `fee959e`，format与13 workspace类型检查全绿；root独立基础门禁验证通过。B3b共享dock视图/显式remote pane实现中，activity unknown驻留仍在本批接线范围，未提前验收。

- B3b.1共享抽取就绪：ConversationDockModel/View + Presentation复用，primary保留薄源/route/factory组合，CSS与jsdom限定改为共享dock类。主UI3/model3/Workbench16/设置接线2合计24项绿，tsc绿；root独立主UI3/model3绿。下一步远端显式pane与activity unknown驻留接线，未完成B3整体验收。

- B3b共享抽取已提交 `a0de945`；显式remote会话/四类workspace pane、原来源目录nonce/hidden屏障、驻留生命周期/审批unknown与全局archive均已实现，root最终实际UI验收仍pending，未勾B3整体。完整Web101文件523项exit0；后增recovery管理UI后dock3/navigation5/archive1共9项与fresh tsc exit0，root独立9项通过。动作token/原target3项亦独立绿。详细失败分类和范围见semi-b3-validation.md。
- B3c真实primary+双worker HTTP fixture已就绪 `/tmp/cwb-worker-b3`（19030–19034），各worker两普通会话、同Agent/conversation IDs、区别文件/真实Git历史。root正在独立双pane/源隔离/丢ACK验收；final UI构建中，未重启Dashboard、未清理fixture，未声称原生OS或B4完成。

- B3b生产接线已提交 `3733f4a`（format+13workspace类型hook全绿）。root实际验收发现route回声重复dock token导致全关后重开，已修复且旧源码red/最终13定向green；新增外部same-ID新nonce仍可重开与双栏逐项全关回归，tsc绿。完整101/523在该后续小修前，未冒称最终全量重跑。
- root独立真实交互：primary3/A5/B4、cancel0；A丢ACK一次只读恢复、后编辑草稿保留；running消息按固定Agent只入队一次；B独立custom模型实际effective、A未串，B目录选择保留会话/草稿。最终ui-reviewed已fresh构建/provenance/notices并仅重启Dashboard，675sources/34assets/25声明，hash见validation。最终明暗/窄屏/全关和授权清理仍pending，B4/native OS未动。

- B3c最后窄屏实测发现单栏长标题/工具行使固定chrome超高，发送被hidden祖先裁切；新增仅remote<=600px完整会话纵滚fallback，wrapper/消息各min96、源内容min320，桌面固定composer不变。fresh独立360浅深send730.36<740/消息96不重叠/doc360，1280发送789.25<800且原overflow:hidden；16定向+tsc绿。当前asset ui-narrow-fixed/provenance hash见validation；root最终复验及严格清理仍pending。
- S7限制明确：B2原消息pending pane+expanded global archive同时可见的同名landmark尚未axe审计，不宣称此态零问题；按root裁定保留到完整可访问性审计，不扩本批资产。Semi关闭settings popover人工项仍单独记录。

- B3最终已由root独立验收：导航逐tab全关/显式重开、主与双worker同ID草稿/绑定/设置/文件Git/目录/unknown只读闭环、split横滚及最终360浅深/1280布局均通过。最后两主题axe0violation/1已人工核对Semi项、errors空；不扩大到未审计双入口unknown landmark或B4/native OS。
- 清理已真实完成（不是计划）：cleanup.mjs exit0，primary3/A5/B4共12任务正常completed，执行POST3/5/4且cancel0；自建Dashboard/三Server宿主/代理PID全部退出、同前缀无额外活进程，19030–19034全closed；临时口令/三token/connection.json已删除验证。只保留截图/无密metrics/log/provenance。证据cleanup-evidence.json/final-metrics.json；root master仍仅由root维护。
