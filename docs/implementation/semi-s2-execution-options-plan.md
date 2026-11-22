# S2 会话菜单：model / effort 最小方案

状态：仅基于当前仓库与已安装依赖的只读调查；未改协议、存储或生产组件。等待root范围审查及必要产品裁定。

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

## 推荐的最小产品语义（待root裁定）

菜单选择形成“此会话后续消息的默认值”，不影响其他会话或Agent全局profile；当前输入草稿可以修改，但在用户发送成功后才保存会话默认值。第一版不加“仅此一次/保存默认”双模式切换，避免两个重叠概念。每条已接受消息都保存独立的有效选项快照，修改会话默认只影响之后接受的新消息。

如果用户确实要求单次覆盖，后续可在同一请求中加明确one-shot语义；**不是本方案已获授权的必做项**。先把“会话默认+逐消息冻结”做好，已经满足通常菜单调整及历史可解释性。

配置继承建议保持简单：model=null表示继承当前应用profile模型，字符串为本会话明确模型；effort=null表示继承profile，`engine-default`表示明确让当前模型选原生默认，其他为该引擎/模型真实支持的值。显示标签区分“继承应用配置”与“引擎默认”，不能让空值混淆。菜单显示尚未发送的草稿选择，消息历史显示Server已保存快照。

## 必须交root讨论的两个取舍

1. **排队后的profile变更**：推荐交互消息在Server接受时冻结完整profile reference及model/effort选择，这样排队后改绑定/供应商/Key不会把明确选择带到另一服务。它改变上述现有queued规则，也意味着轮转凭据后已排队消息仍引用旧版本；不应偷偷重定向新凭据。用户需确认该行为。群/cron/系统继续消息保持现有启动时取profile规则，除非另行授权统一；共享runner可以兼容已冻结reference，不能顺带改变自动任务。
   - 若要维持启动时最新profile，必须另定跨profile变动处理：明确model/effort不能静默被新profile覆盖；在实际启动对新profile重新验证，无法证明兼容时在原生回合前失败，不能自动换模型。该方案更复杂且用户可预期性较差，不推荐默默采用。
2. **引擎默认具体值**：最小方案冻结“选引擎默认”这个策略，具体effort在首次原生回合前解析并持久化，之后重试复用已解析值，UI标“启动前解析”。若要求连具体默认值也在点击发送时冻结，就必须发送前有可信且与profile/CLI版本对应的目录快照；能力未取到时禁发/要求明确选值，不能用浏览器推测。不能声称当前实现已能发送即冻结具体默认值。

不需要重新问固定Agent/engine、U5命名、U6默认列表；这些已经明确。Claude effort在验证前不可用是能力事实，不是再次征求用户同意的借口。

## 最小协议与原子性草案

只在root选定上述语义后实施：

- Conversation新增专用执行偏好与revision（model/effort；不放凭据、provider、Agent engine）。首次发送可携带初始偏好；已有会话发送可带完整候选偏好+expectedRevision。菜单修改仅是本地draft，不先发全局保存请求。
- Server在一次SQLite事务中验证会话revision、Agent/engine与选项能力，保存会话偏好revision与新execution的冻结选项/配置reference（按所选策略），然后才调度。CAS冲突保留消息/菜单草稿，要求读取当前版本后明确发送；不能悄悄合并或重发。
- 同一请求id的内容必须绑定正文、会话、偏好、expectedRevision。首消息既有receipt包含原意图与实际resolved执行信息，扩展QuickConversationClient的字段比较。后续发送保留原execution id并通过只读执行记录核对，不能在ACK丢失后因重按菜单创建新id重放原消息；这需要把现有ConversationView临时发送状态提升到会话client的resident intent。复用既有IntentStore/回执模式，不造第二套执行器。
- StoredExecution保存用于本次执行的有效model、effort选择策略、来源revision和已解析effort；profile reference仍由Server维护。旧已存在执行沿原路径解析，不能改写历史已运行/unknown记录或清空其配置reference。
- send/首消息/remote固定操作需同步白名单、DTO与request receipt校验；不接受renderer指定provider地址、凭据、任意native参数或原生进程路径。RuntimeServiceEvent若新增变体经runtimeServiceEventConversationId路由并补测试；优先复用既有conversation/execution事件投影。

## 调度、失败、恢复

| 时点/场景             | 必须行为                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 用户调菜单            | 只改当前会话/新会话draft；首发前可选另一Agent/对应固定engine；首次请求pending后锁定Agent；已创建会话永久固定       |
| 发送接受              | 验证选项与CAS后原子写execution快照及会话偏好；两个客户端同revision仅一方成功，另一方正文保留                       |
| 排队期间              | 改会话偏好不改旧execution；按已裁定的profile冻结策略处理，UI可读到原有效选择                                       |
| 安全自动重试          | 同execution/configuration/model/已解析effort；不重新读会话当前设置，不重新解析已冻结默认effort，不增加新的重试预算 |
| ACK未知/运行结果未知  | 保留原id+选项+proof；只读核对，不自动重放、不因菜单改变解除fencing                                                 |
| Server重启            | paused/unknown保持现有规则与冻结字段；手动安全恢复不得从会话新默认替换原快照                                       |
| 目录切换              | 同conversation保留偏好revision；现有未结束执行禁切换不变；不创建目录快照                                           |
| 原生模型拒绝/能力失效 | 回合前可验证则明确拒绝；运行中按既有严格失败/unknown处理；禁止降级其他模型、抹去effort或换Agent自动再发            |
| 关闭tab或切会话       | draft/原请求保留，任务仍由Server调度；不发cancel或改变设置                                                         |

## 能力目录与UI小批

能力读取应从执行Server经过已有受信引擎路径返回sanitized metadata，按引擎/CLI版本/配置reference缓存并失效。只包含模型id/展示名/支持档位/默认策略；不传私有控制端口或登录信息到renderer。native目录读取不得覆盖正在运行Agent的应用home或启动模型prompt，不能在renderer直连app-server；若需要新进程读取目录，使用独立受控应用home且执行串行/收尾约束需另审。

目录读取失败时显示当前配置及明确不可调状态，重试只做能力读取；不能把某个硬编码流行模型当“可用列表”。Claude effort在适配+真实CLI验证前禁用并说明，不能先做看似可点的空功能。Semi Dropdown/Popover/Select负责菜单/焦点，复用既有目录picker；不自造弹层、drag或复杂样式。

建议实施顺序（都尚未授权编码）：

1. root裁定排队/profile与engine-default语义；单独能力probe，核实两引擎选择/恢复通路，不修改生产执行。
2. 共享协议/Server原子入队与存储测试：首消息receipt、后续unknown、CAS/两客户端、串行、队列profile策略、重试/重启/目录保留；双引擎不支持项拒绝。
3. 提取共享composer并接会话draft/client；只改现有新/旧会话入口，参数最终来自Server；真实Dashboard/Electron浅深/IME/键盘/远端路由独立验收。
4. U4消息/trace简化再单列批次，复用现有trace参数/结果和安全正文渲染，不跟菜单协议挤在一起。

## 可并行安排的已明确导航任务（仍待root实施分配）

- U6：`use-workbench-shell.ts` 当前列表受selectedProject/selectedAgent隐式过滤；新默认全部，项目/Agent/归档/搜索改显式筛选状态。导航到某会话不能顺带改变筛选；专用group会话的隔离仍保留。Semi Navigation/Input/Select/Badge替换成熟控件，区分全部为空/筛选无结果/离线。
- U5：项目选择目录后按执行设备basename生成默认名称，允许人工输入覆盖与现有改名；迟到目录选择不能覆盖用户已手改名称。只复用现有Server项目校验，**不调用模型命名**。
- 这些列表/项目表单可先做，不依赖model/effort取舍。但U2 rail拖动与U3三区resize仍要native真实bounds专批，不通过改CSS放宽246安全契约；S2普通控件迁移不宣称完成native调整。
