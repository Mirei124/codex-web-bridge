# 会话、队列与审批

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/web/src/workbench/components/composer-editor.tsx`, `apps/web/src/workbench/components/text-composer-editor.tsx`, `apps/web/src/workbench/components/ui/composer-activity.tsx`, `apps/server/src/runtime/execution-runner.ts`, `packages/runtime-core/src/service-contracts.ts`, `apps/server/src/runtime/trace-context-archive.ts`, `apps/web/src/workbench/features/execution-preferences`, `apps/server/src/runtime/execution-preferences`, `packages/storage/src/execution-preferences.ts`, `apps/web/src/workbench/components/composer-floating.tsx`, `apps/web/src/workbench/welcome-route.tsx`, `apps/web/src/workbench/conversation-route.tsx`, `apps/web/src/workbench/features/devices/conversation-pane.tsx`, `apps/web/src/workbench/features/conversation.tsx`, `apps/web/src/workbench/components/ui/tabs.tsx`, `apps/web/src/workbench/features/quick-conversation`, `apps/web/src/workbench/features/messages`, `apps/web/src/workbench/features/traces`, `apps/web/src/workbench/features/requests.tsx`, `apps/web/src/workbench/features/pending`, `apps/server/src/runtime/conversation-start.ts`, `apps/server/src/runtime/api.ts`, `apps/server/src/runtime/trace-rollout.ts`, `packages/runtime-core/src/trace-context.ts`, `packages/storage/src/traces.ts`
>
> 历史记录：[2026-12-05-fixed-conversation-directory.md](../archive/implementation/2026-12-05-fixed-conversation-directory.md)

## 对话配色范围

主服务和 Worker 的首发、已有会话、轨迹及群聊都继承[工作台的全局配色](desktop.md)。消息右键菜单、输入浮层和嵌套选择器挂到触发控件所属的文档，移出为独立窗口后仍跟随该窗口的明暗模式。切换视图无需重建主题，草稿和阅读位置仍由会话管理。

## 轨迹顺序与时间

普通轨迹请求保持原有响应。主端或 Worker 的轨迹查询可传 `activity=1`，同一游标页可多带最多 512 条公开事件，包含已有输入、回复、追加、首次工具事件、请求状态与停止记录。客户端按事件序列合并，单页没有工具不代表读取结束。只读取已存日志，不新增模型代理、调试接口或消息计时。旧服务缺少活动数据时保留原轨迹。

时间图只使用有来源的时间，区分引擎起止、观察窗口和观察时点。引擎报告 1.2 秒而观察跨度 43 秒时，不能把 43 秒写为运行耗时。未记录实际时间的消息按已有顺序定位，未启动的排队项或取消项不计轮次。交互摘要经过过滤，详情只读。

[时间图和耗时列](../../../apps/web/src/workbench/features/traces/timing.ts)分别计算。绘图优先取有效起止，其次取观察窗口，只知道开始或首次观察时画点。仅有耗时不能推算在图上的位置。耗时列优先取有效报告值（包括零），否则用可信起止差值。缺失时显示「未记录」。[顺序栏](../../../apps/web/src/workbench/features/traces/timeline-data.ts)只列有事件序号的记录，不能从标记间距推算耗时。

[数据源](../../../apps/web/src/workbench/features/traces/sources.ts)绑定原设备实例，主服务订阅事件，Worker 定期读取。[轨迹客户端](../../../apps/web/src/workbench/features/traces/client.ts)分开维护历史分页与增量游标，按事件身份和版本合并。展开[本轮引擎信息](../../../apps/web/src/workbench/features/traces/round-context.tsx)才读取相应执行与尝试。切换来源后丢弃迟到响应。刷新只读取记录。

[整轮详情](../../../apps/web/src/workbench/features/traces/execution-details.tsx)也用于[群投递](../../../apps/web/src/workbench/features/group-delivery-details.tsx)，其中的[公开工具与推理](../../../apps/web/src/workbench/features/traces/details.tsx)还用于会话中的工具摘要。调整共享呈现时需覆盖这三个入口。命令、参数、错误和工具输出按原文显示，不执行其中的内容。

## 工具事件

工具的 `input`、`output` 是经过筛选的文本。Codex 命令可附执行目录，MCP 和动态工具保留参数及公开的文本结果，MCP 还可附结构化结果。Claude 按工具调用 ID 配对，文件编辑和写入可显示引擎提供的修改内容。命令的 `exitCode` 只取引擎明确提供的整数，0 保留，缺失时不推测。

结构化参数和结果使用 [trace-tool-content.ts](../../../packages/runtime-core/src/trace-tool-content.ts) 限制嵌套及大小，排除认证字段、环境、工具定义和二进制内容。服务端再做已知密钥替换，单条输入和输出分别最多保留 32 KiB 和 64 KiB。不要将命令正文或任意自由文本视为已完全匿名化。

## 引擎提示与工具来源

`GET /conversations/:conversationId/traces` 通过 `executionId` 和 `contextAttempt` 点读某次尝试。服务核对归属及尝试编号。`runtime_trace_context` 按执行和尝试保存原生轮次标识、公开的工具名及来源和清单受限标志，最多 128 项。不会把工具定义、密钥或环境写入清单。工具调用沿用原有事件记录，不能用调用事件或当前配置重建历史清单。

Codex 复用 `mcpServerStatus/list`，只展示公开的 MCP 工具名和服务标识。`trace-rollout.ts` 在所属 Agent 的原生目录中按线程读取首条 `session_meta` 的 `base_instructions.text`，脱敏后最多返回 32 KiB。该提示属于原生会话，不能据此还原某次完整模型请求。历史无确切身份、文件缺失或超出读取限制时省略正文。Claude 取本轮 `system.init` 工具名及启动预设标识 `claude_code`。Claude 预设正文不可用。按需查看的材料不经全局事件广播。工具清单与 Skill 名称来自已有引擎事件及发现校验，不引入请求转发或额外调试接口。

[清理旧凭据](engines.md)前，执行设备使用仍可读取的密钥对[轨迹材料](../../../apps/server/src/runtime/trace-context-archive.ts)脱敏。[私有预览](../../../packages/storage/src/traces.ts)按会话保存启动提示、按执行保存背景，分别限制为 128 KiB。已按需读取的 Codex 预置指令可按会话与原生线程保留至多 32 KiB 的脱敏预览。清理本身不遍历原生历史文件。无法安全核实的材料省略，不从缺少凭据保护的原文重建。预览只用于轨迹展示，不参与执行或重试，也不会替换冻结原文。

此处的密钥比对按执行设备进行，提示和记忆可能跨配置复用。只有某个值不再出现在该设备的配置集合时，才触发保护已有会话的预览。只更新模型而继续使用原密钥不会触发。清理时会再次检查已有预览，避免连续轮换重新暴露字段。已读预置指令的临时缓存上限为 128 个会话与线程组合，服务重启后未存盘的缓存不保留。

旧版已删除配置且缺少可核对版本的历史执行在首次迁移时标记为不可用。保护过的会话即使继续发送，也不再从原生文件补读无法安全比对的预置指令，没有可靠预览的新背景也会省略。该限制仅影响轨迹内容的展示。见 [R46](../requirements/R46.md)。

## 执行尝试与注入材料

[会话对外投影](../../../apps/server/src/runtime/service.ts)从普通会话对象中省略可选字段 `promptSnapshot`，包括正文及其哈希。创建、[首发及回执](../../../apps/server/src/runtime/conversation-start.ts)、改名、移入项目、工作台快照、实时和补拉事件使用相同边界。群成员专属会话同样适用。已有客户端不依赖此字段。持久化的会话和引擎请求仍使用创建时冻结的原文，重试与重启恢复沿用原值。

普通响应收窄无法阻止获授权的使用者主动读取 Agent 文档或指定尝试的轨迹，也不清除旧客户端已有的副本。请勿把密钥放入提示词。通过主服务访问旧 Worker 的处理见[远端边界](remote-worker.md)。原始调查见 [R06](../requirements/R06.md)，变更及回归见 [R24](../requirements/R24.md)。

[执行入口](../../../apps/server/src/runtime/execution-runner.ts) 在任务进入运行态时开始计时，在原生执行完成或失败时结束，包含材料准备和等待交互的时间，排除排队与后续自动命名。每次重试单独记录。未知结果不补造结束时间。原生回合尚未确认开始时，所列内容仅表示应用准备的材料。

[按轮查询](../../../apps/server/src/runtime/service.ts) 复用会话冻结的 `promptSnapshot` 及本次执行冻结的记忆和近期对话背景。知识库引用在每次尝试时读取，另存当时实际组装的路径与材料预览，之后编辑文档不会改写历史。启动提示、背景与知识材料各最多预览 128 KiB，脱敏及截断后可能与原文不同。旧记录缺少证据时不使用当前文件补齐。新增材料仅随指定尝试的轨迹查询返回。

## 职责与行为

从[群成员名片](group.md#成员名片与独立私聊)进入私聊时，[首发客户端](../../../apps/web/src/workbench/features/quick-conversation/client.ts)以独立的随机标识创建空草稿，预选原成员的 Agent 和目录。草稿不带群专属会话的标识、原生线程、项目、引用或附件。用户仍可在首发前调整选择，首次发送后沿用普通会话的绑定规则。已有同一 Agent 的私聊草稿不被覆盖。

欢迎页的消息框只编辑草稿。完成 Agent 和默认目录设置后，由用户在新会话中主动发送。切换到配置页或从配置页返回都不能提交首条消息。

普通和项目首发的 [Agent 网格](../../../apps/web/src/workbench/features/quick-conversation/agent-selector.tsx)直接列出可用身份，选中仅改变草稿。[首发页](../../../apps/web/src/workbench/features/quick-conversation/page.tsx)只接受当前设备和本次选择的引擎配置读取结果。切换后立即禁止发送，等待期间不向居中的表单插入配置提示，避免网格位移。确认未配置或读取失败时才显示相应操作，迟到的旧结果不能恢复发送。由现有会话另选目录时，仍按原规则保留身份。已有会话不可通过模型设置更换 Agent、连接或引擎。

首发与已建会话共用 `ConversationTranscript`、`MessageComposer` 和[单聊编辑适配](../../../apps/web/src/workbench/components/text-composer-editor.tsx)。适配层在[共享编辑器](../../../apps/web/src/workbench/components/composer-editor.tsx)与原有纯文字草稿之间转换，图片、路径和知识引用仍由对应客户端单独保存。首发的目录和 Agent 在消息区整体居中，短窗可滚动，输入框和已建会话一样留在底部。首发保留独立的创建回执与草稿，不能把重复点击转换成多次新建。已建会话标题右上角的三点菜单收纳改名、在其他目录新建及适用的项目操作。目录选择只用于新会话。

新会话标题右上角的「…」菜单提供「丢弃草稿」。普通切页保留草稿。只有明确丢弃才调用 [QuickConversationClient.close](../../../apps/web/src/workbench/features/quick-conversation/client.ts)，按草稿内容和设置变更判断是否需要确认。选择目录、提交中、回执未明或已收到成功回执时禁止丢弃。首页丢弃后立即准备空稿，项目和另选目录入口按来源返回。已建会话关闭标签的确认流程独立处理。

「对话」与「轨迹」属于同一个会话视图。切换时保留输入框和阅读位置，隐藏的对话不推进已读位置。通过消息操作定位轨迹时由会话传入目标事件，手动切换标签后清除定位目标。独立窗口的键盘导航只在当前窗口的标签组内移动焦点。

[改名](../../../apps/web/src/workbench/features/quick-conversation/titles.tsx)按会话保存编辑状态，提交时携带原标题修订号。回执不明时锁定保存和收起，允许重新读取当前会话名称。结束核对保留本地输入，不撤销前次提交，也不自动重发。

欢迎页、首发和已建会话的[消息输入框](../../../apps/web/src/workbench/components/message-composer.tsx)共用一个表单结构。[共享编辑器](../../../apps/web/src/workbench/components/composer-editor.tsx)是表单内唯一的消息编辑区。输入组只负责呈现，草稿、附件、可发送条件和回执仍归各自的页面。中文合成输入或键码 229 不触发提交。路径候选可先消费 Enter，Shift + Enter 保留换行，普通 Enter 通过当前表单的 `requestSubmit()` 触发原有校验和提交。欢迎页复用单聊编辑器，允许编辑，发送按钮禁用且回车不提交消息。群聊也使用同一表单与编辑器，成员身份和提及范围由群聊单独维护。新会话与已有会话的 `@` 候选都来自当前工作目录，选中路径后移除查询文字并在附件区显示引用。首发查找不创建会话，详见[首发目录授权](#首发目录授权)。

快捷提示跟随设置入口，按输入区容器宽度隐藏。路径查找只在已有该能力的入口提示。离线或未决执行的阻塞原因仍单独显示。

圆形发送按钮在草稿没有可发送内容时禁用。首发可以提交非空白文字、图片或路径引用，已建会话还接受单独的知识引用。既有设备、目录、配置、回执和执行状态继续限制提交，按钮禁用不能单独用来判断服务是否就绪。重试图片时显示文字。执行中上箭头用于排队，圆形弯箭头用于「追加到当前回合」，方形停止图标有独立入口。仅在引擎支持且存在可追加的原生回合时展示弯箭头。悬停或键盘聚焦时显示用途，追加仍绑定目标执行、尝试次数及原生回合。

执行中或有排队消息时，[执行栏](../../../apps/web/src/workbench/components/ui/composer-activity.tsx)显示在输入框上方。队列展开后单独滚动。回到空闲时收起底板，编辑器和草稿保持挂载。[执行服务](../../../apps/server/src/runtime/execution-runner.ts)在每次尝试开始运行时写入 `StoredExecution.attemptStartedAt`，与该次轨迹的起点一致，重试时更新。当前会话按这个时间在本地刷新时长，不额外请求轨迹或读提示词。计时包含本次执行等待审批和提问的时间，不含入队等待。离线或服务没有返回有效起点时不显示计时。跨设备计时受双方系统时钟偏差影响。

会话阅读区将用户输入和 Agent 回复分开显示。回复复用 `MarkdownContent`，禁用正文链接跳转，地址预览仍走已有入口。整条消息的复制和引用取执行记录原文，渲染结果不回写历史。工具摘要按执行 ID 汇总已加载的工具事件。「停止当前执行」和排队项「取消任务」均向原设备提交对应执行 ID，不改变当前草稿。

[阅读区](../../../apps/web/src/workbench/features/messages/transcript.tsx)初次展示最近 40 轮。首条未读更早时向前扩到该轮。上翻后记录首个可见轮次的执行 ID 和相对顶部的偏移量，向前加载或内容高度变化时据此对齐。保留这一处滚动控制，避免流式输出打断阅读。点「回到最新」恢复跟随。[已读判断](../../../apps/web/src/workbench/features/messages/reply-visibility.ts)依赖回复末尾的可见标记、当前面板和所属窗口的可见及聚焦状态。

[消息菜单](../../../apps/web/src/workbench/features/traces/message-actions.tsx)只在选区两端都位于当前正文且选中文字非空时复制选区。整条引用不受选区影响。桌面端优先调用工作台剪贴板，浏览器提供写入接口时使用该接口。缺少接口的 HTTP 环境在点击时同步复制并恢复焦点和选区，写入被拒绝则提示手动复制。

回复和展开的知识引用使用 [MessageMarkdown](../../../apps/web/src/workbench/components/ui/message-markdown.tsx)。长表格和代码在各自区域横向滚动。「复制代码」只取解析后的代码正文，保留行间空行，不含代码围栏、语言名称和复制反馈。整条消息仍按原文处理。知识库编辑器的行定位继续由原有 Markdown 渲染路径处理。

新会话与已建会话共用[模型与推理设置](../../../apps/web/src/workbench/features/execution-preferences/popover.tsx)。[输入浮层](../../../apps/web/src/workbench/components/composer-floating.tsx)通过 Floating UI 跟踪锚点，优先向上打开，空间不足时避让窗口边缘。设置和固定知识分别以齿轮和书本按钮为锚，路径候选跟随文本框。浮层挂在锚点所属窗口的文档中，避免占据输入区的布局空间。打开前等待原生网页隐藏，关闭或离开时释放遮挡。输入时不主动聚焦路径候选，搜索或应用设置不能提交外层消息表单。

[共享浮层](../../../apps/web/src/workbench/components/ui/floating-panel.tsx)为嵌套的选择器和提示提供层级。模型设置展开下拉列表时，Esc 先关闭列表，再按一次关闭设置。知识和路径候选使用[单行按钮](../../../apps/web/src/workbench/components/ui/truncated-button.tsx)，省略只影响显示。路径选择仍使用原始条目，保留成员、会话和设备边界。

键盘聚焦可能让浏览器自动滚动。[工具提示](../../../apps/web/src/workbench/components/ui/action-tooltip.tsx)在所属窗口等待两帧再显示，以免被这次滚动立刻关闭。后续手动滚动所在列表时，提示收起，焦点保留。独立窗口需单独监听触发元素所属窗口的滚动，关闭和卸载时解除监听。

[草稿附件](../../../apps/web/src/workbench/components/ui/attachment.tsx)横向滚动，避免多图把发送操作挤出窄窗。[图片控件](../../../apps/web/src/workbench/features/conversation-images/view.tsx)按原有草稿顺序预览和移动图片，工作区图片只有带可用引用时才能改发路径。历史图片仍按执行记录读取。数量、格式及大小以[会话图片契约](../../../packages/runtime-core/src/conversation-images.ts)为准。

主服务和 Worker 的会话标题区合并显示项目与执行目录，悬停或用键盘聚焦可查看完整标题和路径。会话菜单通过 [usePresentationMenu](../../../apps/web/src/workbench/components/use-presentation-menu.ts) 等待原生网页让出显示区域。等待期间离开该会话时，延迟到达的回调只负责恢复网页，不能在新会话打开旧菜单。

审批摘要折叠时仍参与前台可见性判断，避免对可见请求重复通知。从待处理列表或通知定位时展开对应审批并聚焦，只有用户选择操作才提交结果。

### 处理审批与提问

[待处理中心](../../../apps/web/src/workbench/features/pending/center.tsx)汇集主服务和已知 Worker 的未解决请求、启动配置冲突及浏览器接管。列表中每一项保留设备、会话、Agent、状态和摘要，点整行回到原位置。列表里的摘要只帮助辨认请求，完整命令和操作对象在原卡片核对。离线设备仍可显示缓存的请求。接管操作只在具备该浏览器控制能力的同机 Electron 提供。

[请求卡片](../../../apps/web/src/workbench/features/requests.tsx)按引擎当前支持的决定显示操作，区分 `accept`、`decline` 和 `cancel`。网络目标无法识别、文件申请涉及尚不支持的目录授权时禁止批准。普通提问按问题 ID 返回字符串数组，多选可以保留多个选择，允许自填时把「其他回答」的内容一并发送。[Bash 计划](cron.md)使用单独的提案应答格式。

同一设备的会话、群和活动面板共享[应答状态](../../../apps/web/src/workbench/features/pending/response-guard.ts)。请求键包含执行 ID、尝试编号、原生回合和保留类型的请求 ID，并按来源隔离。发送中、已提交或结果未知时禁止重复发送。明确被拒收后才解除本地拦截。远端还会[复核相应快照](../../../apps/web/src/workbench/features/pending/remote-response.ts)，不向已经变化的目标转交回答。

### 模型与推理的应用范围

[预设模型](../../../apps/web/src/workbench/features/execution-preferences/agent-options.ts)按当前执行设备和引擎过滤，优先列出 Agent 的默认模型与绑定配置的模型，合并其他同引擎配置中的模型 ID 并去重。此列表不代表供应商实时目录，手动输入仍按目标引擎校验。继承时输入框用占位文字显示当前默认值。应用于 Agent 时，保留仍选择继承的字段原有的 Agent 默认值，避免只改推理时清空模型。Codex 滑条包含继承、引擎默认及六个显式档位。Claude 只提交模型。

[应用按钮组](../../../apps/web/src/workbench/components/ui/button-group.tsx)共用一个外轮廓。左侧提交会话设置，右侧只打开菜单，明确选择「应用于 Agent」后才批量更新。「重置修改」只撤销编辑。首发的「应用于会话」保存在草稿的 `initialExecutionPreferences` 中，随首条消息创建会话。已有会话则向所属执行服务写入一对设置。选择「应用于 Agent」时直接保存到该 Agent，不必先发送消息。新会话的当前草稿同步改为跟随 Agent，避免首发时重新写回旧选择。其他尚未发送的草稿没有会话身份，已在这些草稿中单独应用的值仍保留。

[设置服务](../../../apps/server/src/runtime/execution-preferences/service.ts)复用 `POST /conversation-execution-preferences`。请求携带 `id`、`expectedRevision`、`model` 和 `reasoningEffort`，目标在 `conversationId` 和 `agentId` 中二选一。修订号属于各自的目标。群成员专用会话跟随 Agent，但仍不接受普通会话单独写入。通过 `GET /conversation-execution-preferences/:id` 读取原请求回执。重用同一请求 ID 必须匹配原目标和内容，不能把历史回执当成当前值。

[存储事务](../../../packages/storage/src/execution-preferences.ts)同时写入 Agent 默认值、清除旗下会话的显式覆盖、更新修订号并保存回执。旧客户端依据更早修订号提交会产生冲突，不能悄悄把旧设置盖回去。后续仍可单独修改一个会话。[执行设置解析](engines.md)只在首次启动前读取这些可变值。

### 首发目录授权

新会话使用[首发草稿](../../../apps/web/src/workbench/features/quick-conversation/client.ts)自己的工作目录查找候选，不借用另一个会话。权限只覆盖名称搜索。用户选择路径后，发送时通过 [messageWithReferences](../../../packages/runtime-core/src/conversation-start.ts) 把文件或目录的绝对路径写入消息，按 JSON 字符串转义。不会随引用上传文件内容。普通文字和图片仍可直接发送。

[搜索接口](../../../apps/server/src/runtime/conversation-options-api.ts) `GET /conversation-start-paths` 接受 `id`、`conversationId`、`executionId`、`cwd` 和 `query`。返回 [工作目录搜索结果](workspace.md)，包含当前范围、相对路径与类型，以及结果是否截断。首次消息的三个标识由草稿预先分配。查询不写入会话或执行。

[校验](../../../apps/server/src/runtime/conversation-start-paths.ts)将服务实例、三个标识、规范目录、文件系统设备和目录 inode 一起计算为 `scopeId`。这个值用来检测过期，目录的访问权限仍由设备和宿主核对。[首次提交](../../../apps/server/src/runtime/conversation-start.ts)的 `POST /conversation-starts` 可附 `pathReferences`，含 `scopeId` 和按顺序排列的 `entries`。首发单条最多 40 个不同的路径引用，数量上限按单次返回的候选条数设定。服务端以实际首发目录重新解析各项，核对相对路径、文件或目录类型与消息末尾的路径列表。校验失败不创建会话。

前端[路径候选](../../../apps/web/src/workbench/features/path-references/mention.tsx)在[首发面板](../../../apps/web/src/workbench/features/quick-conversation/page.tsx)输入框上方显示。切换草稿或工作目录后不能采用原搜索结果。提交后保留原始文字、拼接后的完整输入和目录信息，用于区分已发内容和用户后续输入。结果未知时先按原请求标识查询，核对实际目录、执行正文和引用清单。不要从当前编辑框重建上次请求。

### 会话启动和运行

首发目录区分继承默认值与显式输入。手动清空后保留空值并阻止发送，恢复默认后重新使用项目或设备的默认规则。主服务对手输路径先调用 selectPrimarySource 登记并采用规范路径。Worker 在首发前通过 selectRemoteDirectory 核验手输路径，使用当前实例有效的 selectionId 创建会话。目录核验失败时不提交首发。

首条消息将 Agent、工作目录和会话绑定。同一 Agent 的不同会话串行运行；审批和提问保留执行位。更换目录应建立新聊天草稿；已有原生会话不会在新目录恢复。追加输入与发送排队是两个不同的操作。

Electron 右键复制消息经可信工作台的 `workbench:copy-text` 写入纯文本，UTF-8 上限为 4,000,000 字节。内嵌网页不获得剪贴板权限。Dashboard 使用浏览器能力，拒绝时提示手动复制。

消息菜单的「定位到轨迹」按执行 ID 和输入、回复或追加的身份选中[轨迹行](../../../apps/web/src/workbench/features/traces/waterfall.tsx)。切到轨迹时隐藏输入区，返回对话继续原草稿。选中时间标记、顺序标记或事件行会在唯一的「本轮调用详情」中定位对应内容。窄窗里详情使用列表区域，关闭后焦点回到原行。会话输入与输出没有独立时间时，时间列显示「—」，不从相邻的工具调用推算时间。

[时间线](../../../apps/web/src/workbench/features/traces/timeline-data.ts)按事件定位[整轮详情](../../../apps/web/src/workbench/features/traces/execution-details.tsx)中的输入、输出、追加、交互、停止及工具记录。历史交互可能已从待处理快照中消失，仍需保留已读取的公开摘要、状态变化、决定与接收情况。工具定位包含执行、尝试、原生线程、回合及工具项标识。展开「本轮引擎信息」时，优先读取选中事件的尝试，缺少尝试编号则选最近一次。

## 边界与故障处理

Codex 首轮辅助命名明确失败且已停止时，若标题仍是同一版临时名称，使用脱敏输入首句的前 18 个字符，超长时加省略号。此处 `titleSource=automatic` 也包括本地截取，`titleGeneration.state=failed` 仍表示辅助调用失败。结果未知时不自动重放，不能覆盖手动名称。

[自动命名](../../../apps/server/src/runtime/conversation-titles.ts)通过[服务](../../../apps/server/src/runtime/service.ts)调用 [RuntimeStorage.updateConversation](../../../packages/storage/src/runtime.ts)，将 `titleGeneration` 随 `conversation.updated` 写入 `runtime_events`。对话标题区只呈现结果，不重复报告后台进度或回退原因。若停止尚未确认并阻止继续执行，仍保留处理提示和可用的重试操作。轨迹详情保留诊断信息。

历史消息、未读、轨迹与待处理请求分别投影。通知点击后从原执行读取最新请求状态；打开卡片不会代替用户回答。处理断线或重试要区分拒绝、已接收和回执未知。

## 接口与验证

主要实现及注册入口按调用职责分别见[conversation-start.ts](../../../apps/server/src/runtime/conversation-start.ts)、[api.ts](../../../apps/server/src/runtime/api.ts)。路由包括 `/conversations/:id/title`、`/conversations/:id/project`、`/workbench-preferences`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 08–15、23 的回归入口包括[conversation-start.test.ts](../../../apps/server/src/runtime/conversation-start.test.ts)、[conversation-reading.test.ts](../../../apps/server/src/runtime/conversation-reading.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/conversation-start.ts)中的 `ConversationStartInput`、`ConversationStartRecord`、`ConversationStartReceipt`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/conversation)进入。
