# S2 会话菜单：model / effort 最小方案

状态：root已批准E1/E2后端基础实施；E3前端菜单待后续分配。两项执行语义已裁定；本文件记录具体实现边界，不以待菜单实施阻塞后端。

## 已有边界与证据

| 层           | 当前实现                                                                                                                                                 | 方案影响                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 首消息       | `runtime-core/src/conversation-start.ts` 只有身份、Agent、目录、preferencesRevision与input；Server service.startConversation原子写会话/首执行/首消息回执 | 增加选项必须纳入原请求身份与receipt比较，不能另发第二次首消息             |
| 后续消息     | `desktop-contracts/src/index.ts` sendMessage与`workbench-host/src/bridge-policy.ts` messageInput只允许id/conversationId/input；Server submit创建queued   | 要扩共享契约、固定broker校验、主/远端路由，不能仅塞renderer状态           |
| 会话         | Conversation没有model/effort或配置override；固定agentId，Agent engine固定                                                                                | 新设置只允许model/effort，不允许修改Agent/engine或供应商/账号             |
| 配置冻结     | `service.ts:startDurable` 真正开始时将profile id/revision写入StoredExecution.configuration，后续resolve该版本                                            | 当前排队项会用启动时最新profile，**不是发送时冻结**                       |
| 已有验证     | `engine-configuration/runtime.test.ts` 的queued断言明确期待profile revision2/new model，即使消息在revision1时已排队                                      | 发送即冻结完整profile会改变明确现有语义，需产品裁定，不能当UI换肤隐含修改 |
| Codex effort | `codex-runtime/local-codex.ts` 已将显式effort传回合；未指定时model/list分页查默认，在onReasoningEffortResolved边界写入resolvedReasoningEffort再提交回合  | 可复用解析/冻结边界；引擎默认的具体值当前到启动前才知道                   |
| 恢复         | `storage/runtime.ts:recover` queued→paused，running/retrying→unknown，不自动重放                                                                         | 新选项必须与原execution一起保存；禁止因设置菜单或重新连接自动resume       |
| 目录         | Server changeDirectory保留conversation对象其他字段，且未结束执行存在时拒绝切换                                                                           | 设置应随conversation保留，不创建目录快照、不换会话                        |

## 两引擎的实际能力

| 能力       | Codex当前应用通路                                                                                   | Claude当前应用通路                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| model      | profile.model→prepareLaunch→thread/start或resume/turn；已有应用通路                                 | profile.model→ClaudeLaunchOptions.model→SDK query.options.model，已有应用通路                                                                       |
| effort     | 明确值限none/minimal/low/medium/high/xhigh；原生model/list目前只读取默认字段，应用无公开模型目录API | 应用ClaudeLaunchOptions没有effort，Server prepareLaunch也没传；目前**不支持菜单调整**                                                               |
| 可发现目录 | 已调用原生Codex model/list，但没有安全公开投影/每模型supported effort列表                           | 锁定SDK0.3.321的sdk.d.ts有Query.supportedModels及ModelInfo.supportsEffort/supportedEffortLevels，也有Options.effort；仅类型存在，应用尚未接通或实测 |
| 目录改变   | 两个adapter当前都声明changeDirectoryInSession=true，服务端仍按实际能力和未结束执行约束校验          | 同左，不能根据旧UI误判不支持                                                                                                                        |
| 串行       | 沿既有Server per-Agent调度与全执行lifecycle                                                         | 同左，不因多个tab产生第二套runner或改变调度                                                                                                         |

Claude effort的候选low/medium/high/xhigh/max不是Codex枚举，绝不可共用硬编码列表。即使SDK类型包含，也需在真实配置/模型/原生CLI版本下验证，再启用UI；不得通过环境变量猜测、伪造能力或把max静默映射high。模型目录只能说明引擎报告能力，不是供应商实际调用成功保证。

## 用户已明确的执行语义

用户已裁定两点，不再等待回复或重新询问：

1. 发送时仅固定消息正文及身份；排队execution不冻结model/effort/profile。真正startDurable时读取**最新本会话偏好+最新Agent配置**，验证后保存本轮有效快照。菜单改动可影响已经排队但尚未开始的消息。开始后本轮快照不再被菜单或全局配置变化覆盖，安全retry沿原配置/选项。
2. 选择engine-default时，具体effort在首次原生回合提交前解析并保存，后续重试沿用已解析值。无需在发送时提前解析或禁发等待具体默认值。

因此保留现有queued测试期待profile revision2的行为，不新增发送时model/effort快照，也不冻结发送时profile。首发前可选Agent/其固定engine；会话创建后Agent/engine固定的既有边界不变。

## 独立会话偏好保存的最小方案

菜单修改不能等下一次发送才保存。建议Conversation拥有专用偏好revision，model=null表示继承当前应用profile模型，effort=null表示继承profile，`engine-default`表示明确让当前模型使用原生默认，其余为该模型实际支持值。设置不包含provider、账号、Key、Agent engine。

菜单编辑本地候选model/effort，独立“应用于会话”提交一份完整组合；不依赖消息输入/发送按钮。采用独立requestId+expectedRevision CAS保存与持久回执，成功后广播现有conversation更新。若菜单改为逐选自动保存，同样必须单个原子组合、CAS与原请求proof，不能以两个独立请求把model和effort保存成无效中间态。具体菜单形态由root审查，不再改执行语义。

CAS冲突保留候选，显示服务器当前值并要求明确采用/重试；ACK未知保留原id，只读核对设置/原回执，不自动重放。菜单写入未知时不能假装“已应用”，也不能让该客户端发送按钮宣称正按候选执行；发送可暂阻止到核对完成，其他客户端/Server既有执行不取消。任意时刻没有消息发送也能保存偏好，并影响未开始队列。

新会话尚无Server conversation时先保留首发前偏好draft；ConversationStartInput可携带初始会话偏好，在首消息既有原子事务内创建偏好（这是会话初值，不是execution冻结）。首消息原始receipt身份比较包含这些初值，后续菜单改动不能改变原首消息proof。后续sendMessage可继续沿id/conversationId/input原契约，不把model/effort塞进每次发送以覆盖最新设置。

## Server启动、重试、恢复边界

| 时点/场景              | 必须行为                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 菜单保存               | 独立CAS更新会话偏好与receipt；同会话所有client可读取，不改Agent/profile；不写或取消队列execution                                                                      |
| 普通/首消息接受        | 保存身份、正文与既有首消息proof；不冻结model/effort/profile；首消息仅可初始化会话偏好                                                                                 |
| 排队期间               | 最新已成功保存的会话偏好可以影响所有未开始消息；latest Agent profile仍在启动读取，UI不把待执行选择描述成历史快照                                                      |
| 首次startDurable       | 读取最新会话偏好+最新Agent profile，校验引擎/模型/effort组合，保存本轮configuration reference和有效model/effort选择策略后才调用adapter；共享Server串行与lifecycle不变 |
| engine-default         | 已冻结“用引擎默认”的策略，首次原生回合前读取当前模型默认并持久化具体resolved effort；未成功持久化不提交回合                                                           |
| 安全自动retry          | 原execution已有开始快照就复用，不重读会话新偏好或最新profile，不重复解析已保存的default，不增加重试预算                                                               |
| 原请求/运行结果unknown | 保留原id/proof与已知启动快照，只读核对；不因菜单或重连清fence或重放                                                                                                   |
| Server重启             | queued仍按既有规则paused、running/retrying仍unknown，不自动恢复。尚未开始且后续获明确安全恢复的任务，在真正首次启动读取届时最新偏好；已开始任务的安全恢复复用原快照   |
| 目录切换               | 保留同conversation偏好及revision；未结束执行禁切换、引擎能力校验不变，不创建目录快照                                                                                  |
| 模型/能力失效          | 在回合前验证明确拒绝；不静默降级模型/effort、不换Agent自动重发                                                                                                        |
| 关闭tab或切会话        | resident消息/菜单draft与原请求保留，不cancel执行；菜单保存不取决于pane是否可见                                                                                        |

需要落地的新字段最小为：会话偏好及revision；独立偏好mutation request/receipt；Started execution的有效model/effort策略和已解析effort。现有StoredExecution.configuration继续在startDurable冻结，既有resolvedReasoningEffort继续复用，不改变queued语义。不同客户端保存与启动可交错，但必须以Server实际事务顺序为准，不能renderer回填“推测已生效”的值。

## 两引擎适配与能力目录

Codex可复用现有model/effort启动通路与默认effort持久化边界。Claude model已有通路，effort必须先接到ClaudeLaunchOptions、prepareLaunch、SDK options并实测对应CLI/模型，未验证之前禁用该选项并说明。不能用SDK类型存在冒充真实能力。

目录读取只能在执行Server受信引擎路径，返回sanitized模型id/展示名/支持档位/默认策略，按engine/CLI版本/profile reference失效；不传凭据、私有控制端口或任意CLI参数。不能覆盖正在运行Agent的home或发模型prompt；如需专用目录读取进程，独立应用home及串行收尾门禁需root先审。目录失败或当前自定义模型不在目录时，不全面禁用菜单：保留当前配置，并允许用户明确手输模型和显式推理等级，标明能力尚未由目录核实，不伪造热门模型或支持列表。若engine-default无法解析，要求用户手选具体等级；不能无提示换模型/档位或猜默认。Claude effort当前应用未接通仍不能假装可用，待适配完成后同样保留显式输入与原生拒绝结果。

能力目录是提示与预校验，不是自定义模型白名单。已配置或用户明确输入的目录外模型可以启动，由实际引擎进行验证；明确输入的model/effort组合被原生拒绝时保持可见且不降级。engine-default若无法解析，必须要求手选effort，不能因目录缺项拦截所有自定义模型。菜单读取后绑定/配置可能已变化，不得把旧metadata当新供应商的能力证明。选择具体模型不改变服务地址或凭据。

## 代码与实施批次（E1/E2已授权，E3待分配）

1. 共享契约/Server会话偏好独立CAS与receipt、首消息初始值，固定broker和主/远端路由同步白名单，renderer不拿Server凭据。若复用conversation.updated事件不加新variant；新增事件必须更新runtimeServiceEventConversationId及回归。
2. startDurable有效选项解析与冻结、Codex/Claude适配；保留已有queued取新profile测试，增加“队列已入、偏好之后改、启动取新值”“运行后改、retry仍旧值”“engine-default启动解析一次”“重启paused/unknown不重放”“目录变更偏好保留”。
3. 共享composer与独立菜单保存/原proof/冲突UI，采用Semi Dropdown/Popover/Select，保留首发前Agent选择、已创建固定Agent、IME与resident draft。Dashboard/Electron/远端真实验收，不自造弹层或复杂样式。
4. U4消息/trace简化另列批次，展示Server的本轮实际model/effort快照，不能把当前菜单值套到历史消息。

以上方案不包含新调度器、跨会话注入或Agent全局配置写入。U5/U6先行，不以尚未实现菜单协议阻塞已明确工作。

## 已完成的独立导航任务（root已验收U5/U6）

- U6：`use-workbench-shell.ts` 当前列表受selectedProject/selectedAgent隐式过滤；新默认全部，项目/Agent/归档/搜索改显式筛选状态。导航到某会话不能顺带改变筛选；专用group会话的隔离仍保留。Semi Navigation/Input/Select/Badge替换成熟控件，区分全部为空/筛选无结果/离线。
- U5：项目选择目录后按执行设备basename生成默认名称，允许人工输入覆盖与现有改名；迟到目录选择不能覆盖用户已手改名称。只复用现有Server项目校验，**不调用模型命名**。
- 这些列表/项目表单可先做，不依赖model/effort取舍。但U2 rail拖动与U3三区resize仍要native真实bounds专批，不通过改CSS放宽246安全契约；S2普通控件迁移不宣称完成native调整。

## E1/E2落实字段与事务边界

- Conversation.executionPreferences：`{revision, model: string|null, reasoningEffort: string|null}`；未设置时视revision0/双null。null继承当时最新profile；显式engine-default覆盖profile显式effort。Claude本批只model，任何非null reasoningEffort明确拒绝（422）。目录外显式model允许，仍由原生实际接受/拒绝。
- 独立mutation：完整组合`{id,conversationId,expectedRevision,model,reasoningEffort}`，CAS同事务写conversation/event/历史receipt。receipt保存原intent及当时applied值，不能拿current覆盖历史。相同id相同proof返回原accepted；不同proof409；not_found只读，不自动重放。只允许普通会话，不绕过group专属ownership。
- 首发`initialExecutionPreferences`是完整双字段初值，纳入原request proof及createConversationStart同事务；首发重复身份仍409，后续偏好不修改原proof。普通send仍只有id/conversationId/input。
- 首次startDurable用最新偏好+最新profile，冻结最终有效model、effort策略/偏好revision，与原configuration reference同次保存。retry已有快照不读新profile/偏好；resolved具体effort持久化后才turn，失败零turn，不加retry预算。
- effective overlay为独立Server模块返回内存profile拷贝，仅覆盖model/effort，不写profile、不改id/revision/engine/auth；launch/owned home/inspection复用同execution有效层。auth失效识别仍沿原profile身份。engine-default删除profile显式effort并触发现有原生默认解析；已resolved时沿具体值。
- 新增runtime-core契约、storage ledger、Server execution-preferences模块；抽现有conversation-start/service及API/host方法到feature模块，使四个冻结大文件净缩小。所有新契约同步主/远端HTTP、broker严格白名单和结构化错误边界。
