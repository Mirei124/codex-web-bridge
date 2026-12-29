# 原生 CLI 会话

> 状态：现行 | 最后核对：2026-12-30
>
> 对应代码：`apps/server/src/runtime/native-sessions`, `apps/web/src/workbench/native-sessions-client.ts`, `apps/web/src/workbench/features/native-sessions`, `packages/runtime-core/src/native-session-wire.ts`, `packages/runtime-core/src/native-sessions.ts`, `packages/storage/src/native-sessions.ts`, `packages/codex-runtime/src/native-history.ts`, `packages/codex-runtime/src/native-index.ts`, `packages/codex-runtime/src/local-codex.ts`, `packages/claude-runtime/src/native-history.ts`, `packages/claude-runtime/src/native-branches.ts`, `packages/claude-runtime/src/local-claude.ts`
>
> 历史记录：[托管会话与本机存储的早期设计](../archive/implementation/local-runtime.md)

## 服务边界

主服务与 Worker 各自在 [RuntimeService](../../../apps/server/src/runtime/service.ts) 创建 `nativeSessions`。它只管理栖台与 CLI 原生 ID 的关联，不创建 Agent、托管会话或执行，也不准备提示词、工具或凭据。客户端通过[原生会话协议](#原生会话协议)访问。引擎的[恢复试验](engines.md#原生会话互操作验证)与[后续应用接入](../requirements/native-sessions.md)单独追踪。

## 同一原生会话的往返

终端与栖台交替对话时，执行设备上的原生 ID 和目录始终指向同一份记录。工作台里的关联 ID 只用于找到它。终端新增的一轮应从原生历史读回，不能作为新输入再发一次。查错时依次核对以下环节。

1. [执行端发现与关联](../../../apps/server/src/runtime/native-sessions/history.ts)先核对设备、原生环境、ID 和工作目录。发现和预览只读，确认导入后保存关联。归属项目不重定向原生目录。
2. [原生发送](../../../apps/server/src/runtime/native-sessions/control.ts)按关联排队，提交前再读实际历史与配置。引擎使用自己的工具、项目指令和权限。与[栖台托管执行](../../../apps/server/src/runtime/service.ts)分开，避免往下次终端恢复的上下文里写入工作台工具说明。
3. [关联和回执存储](../../../packages/storage/src/native-sessions.ts)可跨执行服务重建。连接必须核对当前实例，原设备和原关联上的已完成请求可以用原请求 ID 查询。历史展示缓存可能仍是上次已读版本，先读取最新历史，再判断是否缺轮或应放行队列。

[四轮往返探针](../../../apps/server/src/runtime/native-sessions/test-fixtures/interop-rounds.mjs)由 [Codex](../../../apps/server/src/runtime/native-sessions/codex.test.ts) 和 [Claude](../../../apps/server/src/runtime/native-sessions/claude.test.ts) 共同执行。它在终端第三轮后重建运行时，复查旧回执、缓存和新历史，再发送第四轮。[跨端验收记录](../requirements/NS16.md)列出开启方法和界面覆盖。只有本次无工具调用、无重试的合成问答预期每轮一次模型提交。

## 在工作台导入和查看

[会话侧栏](../../../apps/web/src/workbench/workbench-sidebar.tsx)的「原生」独立于普通新会话。导入时，左侧临时展示历史列表，工作台中间只读预览，项目选择和确认放在预览底部。[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)带入当前 Worker。进入预览不需要创建 Agent 或导入登录配置。

[导入页](../../../apps/web/src/workbench/features/native-sessions/import.tsx)按所选设备和引擎读取顶层会话及当前设备的项目。切换来源时丢弃旧结果。搜索匹配标题、首条输入预览和目录。目录筛选在执行设备上确认，精确匹配工作目录。列表按游标继续，预览按 `before` 向前读。仅有一个未归档项目的目录与会话目录相等时自动选择，允许覆盖或不指定。

[Claude 列表](../../../packages/claude-runtime/src/native-history.ts)使用 SDK 的 `customTitle` 和 `firstPrompt`。较长的首条记录可能缺少 `firstPrompt`，无自定义标题时显示「未命名会话」。`summary` 可能来自最近输入，不能用来判断首句。

- SDK 能列出 ID 却缺少目录时，[执行端的导入列表](../../../apps/server/src/runtime/native-sessions/history.ts)从[原生记录开头](../../../packages/claude-runtime/src/native-first-prompt.ts)核对首条用户记录的顶层 `cwd`。普通列表也可以补查目录。只使用当前原生环境中唯一路径对应的常规文件，核对会话 ID 和绝对路径。无法确认就跳过。不根据项目文件夹名反推原路径。不同工作目录可能共用同一个编码，且 SDK 的 `dir` 参数可能回填到结果中。
- 只有非空关键词查询，且摘要缺首句、名称与目录都未命中时，才用首条记录的文字补充匹配。目录和首句共用一次补读。普通列表及只筛选目录时不补充首句。Codex 路径不变。
- 只取同会话、同工作目录的第一条可核实用户输入，预览最多 240 个 UTF-16 码元。首条只有图片时不把后续轮次当成首句。关键词命中后保留已有自定义标题，否则用补到的首句作本次结果的标题。只读本地记录，不按附件路径读取文件，不持久化补读结果。
- 每条记录从文件开头最多补读 8 MiB，每次列表请求的补读预算为 32 MiB，独立于 SDK 原有的列表读取。余额不足以开始下一条时，游标停在尚未检查的候选处。即使结果暂为空，也能通过「加载更多会话」继续。目录已知但首句过长时仍可按标题或目录查找。目录本身无法核实时不列出。上限针对列表补读，同一会话后续追加的历史可以超过这个大小。
- 列表里的目录用于定位候选。SDK 缺目录时，预览、关联、原生续聊和改名前还要核对原件。发现同一会话的用户记录存在目录冲突时拒绝继续，不能用后一次输入的目录代替首轮目录。SDK 已提供目录的会话仍按原规则处理，包括明确迁移后的目录。复核见 [NS26](../requirements/NS26.md) 和 [NS27](../requirements/NS27.md)。

确认导入时才写关联。失联后用[原请求回执](#原生会话协议)核对，已关联的条目直接打开。[关联历史](../../../apps/web/src/workbench/features/native-sessions/history.tsx)按打开、监听、关闭流程读取和更新。两处历史复用消息气泡和安全 Markdown。导入预览保留图片占位，已关联会话的对话和轨迹支持[按需回看内嵌图片](#原生历史图片回看)。已确认关联的会话使用[原生续聊](#原生续聊)。预览不进入执行链路。

## 新建与导航

[首发页](../../../apps/web/src/workbench/features/native-sessions/start.tsx)复用导入页的设备和引擎选择。从未归档项目进入时，只在所属设备预填该项目和默认目录。同目录多项目沿用点入的项目。导入旧会话仍独立匹配原始目录。首次发送文字、图片或工作目录引用才开始原生执行。此时尚无原生 ID，不能预先建托管会话。发起请求后跟踪原请求 ID，关联建立前用 `stopNew`，建立后用目标关联停止。离线或结果未知时只查回执，不能构造第二次发送。执行中出现的审批和提问走原生响应。首轮结束后可读同一原生历史。首发不处理已知的控制命令。

[列表](../../../apps/web/src/workbench/features/native-sessions/directory.ts)通过 `directory` 读取已关联条目。它沿用 `associations` 的来源校验，附加可选标题。传 `includeActivity: true` 时还可以返回引擎记录的 `updatedAt`，单位为毫秒。执行设备在同步历史缓存时维护 `runtime_native_session_titles` 和 `runtime_native_session_activity`，列表读取不重新发现 CLI 历史或加载所有正文。旧关联在同步前可能只有引擎与 ID。引擎未提供时间时不以查看时间补齐。标题来自原生记录，若采用首句则标记 `titleFromPrompt`，不额外调用模型。

[原生条目](../../../apps/web/src/workbench/features/native-sessions/navigation.tsx)使用同一套双行列表。项目保留原生关联，对话混排两类会话，Agent 只显示托管助手及其会话。指定某个托管 Agent 的筛选会排除原生会话。「原生」汇总主服务及各 Worker 已关联的会话。打开时按设备、实例及关联核对，不能用相同的标题或原生 ID 替代。

从列表进入[原生工作区](../../../apps/web/src/workbench/features/native-sessions/workspace.tsx)后，可在更多菜单里改同一设备上的项目归属。`move` 提交预期修订号和请求 ID，成功后重读关联并更新列表。结果不明通过 `associationReceipt` 核对，版本冲突要检查最新归属。移动不改变引擎、原生 ID 或目录。

### 导航名称同步

终端改名后，栖台先从已打开会话的历史监听中核对新名称。[窗口客户端](../../../apps/web/src/workbench/native-sessions-client.ts)仅依据当前连接已就绪的历史比较标题、首句来源和最近活动时间，避免同名会话新增消息后列表顺序滞后。[导航订阅](../../../apps/web/src/workbench/native-directory-events.ts)按桥接对象、Worker 登记、实例和关联来源区分更新。[工作区搜索](../../../apps/web/src/workbench/navigation/quick-navigation.tsx)打开期间也使用同一来源的更新。搜索词和输入框草稿不参与目录读取。

目录标题由[执行设备](../../../packages/storage/src/native-sessions.ts)维护。普通标题最多 300 个 UTF-16 码元，来自首句的标题最多 80 个，主服务保存离线 Worker 目录时仍去掉首句标题。历史页上的短标题只供展示，列表重新读取对应设备的目录，避免把截断的标签名称或远端首句写回主服务。服务未提供名称时沿用引擎和原生 ID 提示。

同一窗口、同一设备上同时需要目录的列表和搜索共用一次读取。读取期间再次改名会补读，避免迟到结果覆盖新名称。手动「刷新原生历史」也会比对目录，即使历史标题未变，也能修复落后的列表。

[会话监听](../../../apps/web/src/workbench/features/native-sessions/thread.ts)只在当前会话页面活跃时运行。切去其他页后，后台标签可能保留上次核实的名称，切回时重新核对。各窗口独立更新。标题同步不增加 CLI 轮询，不重新打开会话，也不改变草稿或当前选中项。复核见 [NS24](../requirements/NS24.md)。

## 原生续聊

[关联历史](../../../apps/web/src/workbench/features/native-sessions/history.tsx)由导入、首发成功及导航打开共用。[窗口状态](../../../apps/web/src/workbench/features/native-sessions/thread.ts)以设备、引擎、原生环境及关联区分输入。通过已有的原生会话客户端读取、排队和核对结果。输入框不连接托管 Agent 的消息服务，不提供知识库、浏览器或群聊操作。

[执行栏](../../../apps/web/src/workbench/features/native-sessions/activity.tsx)根据执行设备返回的队列、暂停原因与待处理请求展示可用操作。[原生请求](../../../apps/web/src/workbench/features/native-sessions/pending.tsx)由首发和续聊共用。排队是下一轮，Codex 插话针对当前回合。失联后保留当前窗口已读内容，重新连接并核对前不能发送。执行完成后按原生历史显示，不把输出流写回日志。

确认历史、确认接口来源、接受占用不确定的风险和授权工具彼此独立。实际确认外部占用时不能绕过。服务重启后，未发项原来的临时权限已经丢弃。确认发现该项需要重新选择时，服务将暂停原因标为 `permission`，界面只能对当前待发项重新授权或取消。选择跳过权限仍需另行确认。队列暂停后先重新读取历史，用户确认对应版本才能继续。取消最后一条未发消息时，若同一关联没有执行中、排队或结果未知的记录，则同时清除已失效的暂停。下次派发仍检查写入占用和来源。

## 图片与路径

[附件输入](../../../apps/web/src/workbench/features/native-sessions/attachments.tsx)共用已有图片选择、编辑和工作路径候选。首发和排队续聊共用 [原生协议](../../../packages/runtime-core/src/native-session-wire.ts) 的两种目标。首发提供引擎及执行设备签发的目录选择，续聊提供完整来源及关联 ID。Worker 重连后先重新核对目标。

- `searchPaths` 仅在目标工作目录查询。`paths` 保存目录范围、相对路径、类型和每次选取在正文中的 UTF-16 起止位置。执行前按范围、文件类型与文字片段校验，选定的文件或目录在原位替换为执行设备上的完整路径。手输内容照常保留，不读取或拼接文件正文。
- `uploadImage` 按发送请求、目录范围和图片 ID 接收有序分片，每片原始数据最多 192 KiB。完整后复用[图片校验](../../../apps/server/src/runtime/conversation-images/bytes.ts)。`start` 和 `enqueue` 接受有序的 `imageIds`，单条最多 8 张、每张不超过 2 MiB。仅含图片时允许空文字。工作台不为图片追加说明或工具。
- 原生 PNG 在执行设备收到完整文件、重复收到已完整上传的分片及读取暂存时，额外检查块边界、首个 IHDR、非空 IDAT、IEND 和关键块 CRC。损坏图片可能仍有缩略图，CLI 也可能只转交文字，所以不能依赖预览、执行完成或历史中的图片标记来确认送达。
- 上传因图片校验失败返回 415 时，输入框按被拒图片的 ID 查找当前序号，提示用户移除并重选。改序后同步序号，移除后隐藏提示。所有图片上传成功后才调用 `start` 或 `enqueue`，因此拒绝时正文及其余图片不会单独发出，当前窗口保留草稿。已经排队的消息在派发时若读到损坏的旧暂存，沿用附件读取失败处理，未发给引擎。
- 校验在完整 IEND 处结束，不改动原图和已有尾部填充。不展开压缩流，无法排除内容损坏但块校验都正确的情形，[NS25](../requirements/NS25.md) 的额外检测已取消。JPEG、GIF、WebP 沿用原有文件头和大小校验。
- [图片暂存](../../../apps/server/src/runtime/native-sessions/attachments.ts)位于执行设备。排队消息可跨重启保留，依旧需要人工核对后继续。执行终结或取消后清理暂存。上传中断的残留在后续上传时按修改时间回收，超过 24 小时且未排队、未运行的目录可清除。这个时间不限制 CLI 自己保存的原生历史。原请求结果通过回执核对，不能重传原图来试探是否已发送。

### 原生历史图片回看

[已关联历史](../../../apps/web/src/workbench/features/native-sessions/history.tsx)的对话气泡与轨迹详情共用图片查看入口。回看范围限当前历史中用户输入的内嵌图片。导入预览只保留标记。不能从正文猜路径、打开图片网址，或从工具结果及其他分支补图。这样不会把后来替换的文件当作当时的附件，也不会在点开对话时联系外部图片服务。

[执行设备](../../../apps/server/src/runtime/native-sessions/transport.ts)提供两种只读操作。调用沿用原生会话的实例和来源校验。接口不接收文件路径、网址或任意原生会话 ID。

- `historyImages` 按来源、关联与历史版本读取当前展示缓存，仅返回可查看图片的轮次、消息位置和数量。图片位置和普通历史分开传输，旧客户端仍可读取历史。预览和普通响应不包含图片数据。
- `historyImage` 另带 `turn`、`item`、`image`，位置从零开始。点击时回到原执行设备核对记录及历史版本，成功时仅返回所选图片的 MIME 类型、Base64 数据和对应位置。版本已过期时需要重新读取历史，不能用旧位置索取新内容。

[Codex 读取器](../../../packages/codex-runtime/src/native-history.ts)优先读取当前用户消息的内嵌图片。实测终端 `-i` 在 `thread/read` 中只返回 `localImage`，同一个用户输入在原生日志中可能仍有内嵌内容。读取器按当前线程、轮次和消息标识匹配已完成的用户输入，再核对紧邻的用户消息中的正文、图片顺序及路径包装。路径仅用于比对。记录不完整、存在歧义或无法对应时保留占位，不读当前文件。[Claude 读取器](../../../packages/claude-runtime/src/native-history.ts)只处理当前可见用户消息的 Base64 图片块，不从请求副本补图。

已关联消息最多展示 8 张可识别的图片，单张不超过 2 MiB，沿用 PNG、JPEG、GIF、WebP 和[原生图片校验](../../../apps/server/src/runtime/native-sessions/attachments.ts)。超过限制或格式不支持的内容可能只显示标记。图片读取或解码失败时可关闭预览，原消息仍可阅读。

执行设备的展示缓存仅为内嵌图片保存摘要，摘要参与历史版本计算。因此只变更图片也会使旧位置失效。回看和发送暂存的生命周期分开，不能依赖临时上传文件或用历史补发消息。

## 会话标签与轨迹

确认导入、完成首轮、从导航进入时，都通过[原生路由](../../../apps/web/src/workbench/features/native-sessions/dock-navigation.ts)打开对应标签。按主服务、Worker 实例、设备及原生关联区分，不按名称或 CLI 会话 ID 合并。标题从已核实目录或当前历史读取。右侧共用工作区图标栏按当前窗口和标签选取目标，宽窗同时显示对话，窄窗可关闭工作区回到对话。重启后的标签定位见[桌面布局](desktop.md#原生会话标签恢复)。

从桌面布局恢复时，[工作台](../../../apps/web/src/workbench/workbench-content.tsx)只使用当前主服务或原登记连接上已连通的 Worker 实例。[原生会话页](../../../apps/web/src/workbench/features/native-sessions/workspace.tsx)重新获取连接凭据，核对持久设备 ID 后，才从当前设备的关联列表及归档列表查找原关联。即使 CLI 会话 ID 相同，解除后重建的关联也不能代替原关联。核对失败不打开历史。离线时保留标签占位，不发起设备连接。恢复后已打开的正文仍遵守原有断线可读规则，不能用恢复布局继续暂停的队列或恢复临时权限。

[对话与轨迹](../../../apps/web/src/workbench/features/native-sessions/history.tsx)共享已读取的历史，按用户输入分轮。对话使用普通会话的消息操作和工具折叠。轨迹按原顺序列出用户、模型和工具事件，选中后展示详情。时间图仅定位当前展示范围内有可核实时间的记录，缺少时间不会移除事件。Claude 用同轮调用 ID 对应返回，标明失败或已返回结果。后者仅代表存在匹配结果，不证明操作成功。未配对的调用不补状态。Codex 展示可核实的工具类别和状态。工具参数、原始输出和内部 ID 不进入常规历史。切到轨迹不向模型发消息。

### 时间来源

只读操作 `traceTiming` 提交原生来源、关联 ID 和当前展示版本，读取执行端[历史缓存](../../../apps/server/src/runtime/native-sessions/cache.ts)里能对应到该版本的时间信息。缓存最多保留最近 10,000 项。常规历史响应不带这些字段。展示版本与原生写入队列的核对依据分开，不因新增时间字段而重放或放行消息。

- [Claude 记录](../../../packages/claude-runtime/src/native-history.ts)按原生 ID 和消息 UUID 核实时间。显示记录时间，不能据此推断工具耗时。
- [Codex 记录](../../../packages/codex-runtime/src/native-history.ts)依据原生轮次 ID 和开始事件显示轮次时间。工具耗时只取引擎返回的有效毫秒值。没有证据时不使用会话修改时间填充。

## 原生工作区

[工作区面板](../../../apps/web/src/workbench/features/native-sessions/workspace-panel.tsx)将已关联的原生会话接入共用的[工作区客户端](../../../apps/web/src/workbench/features/workspace/client.ts)。使用原生关联 ID，不为查看文件生成托管会话或创建 Agent。原生会话没有托管工具事件流，不能将活动面板接到其他会话的事件上。

[服务端处理](../../../apps/server/src/runtime/native-sessions/transport.ts)通过 `workspaceRead` 接收来源、关联 ID 和指定的读取操作。执行设备从关联取得原工作目录。[目录校验](../../../apps/server/src/runtime/workspaces/service.ts)按服务实例、设备、引擎、环境、关联、目录及其文件系统身份生成范围，读取前后重新核实。切换项目不改变原目录。失联后不能沿用此前范围从其他设备读取。

- 先读 `scope`，其余操作必须带回 `scopeId`。文件树 `tree`、文件预览 `file` 只接收相对路径。目录已替换、越界路径、超限及不匹配的范围会被拒绝。
- Git 的 `status`、`history`、`commit` 和 `diff` 沿用[文件与 Git 工作区](workspace.md)的只读实现。原生关联只提供工作目录内的内容。起点在仓库子目录时，不能把请求改为整个仓库。
- Worker 先核实当前连接与关联，返回值必须与请求的范围及操作相符。主服务复用工作区响应校验。浏览文件及 Git 不向模型发送内容。

## 身份与目录

同一数据库沿用 `store.groups.identity()` 提供的持久设备标识，无需加入任何群。SQLite 表 `runtime_native_sessions` 对设备、引擎、原生环境标识和原生 ID 联合去重。环境标识只用于区分来源，不存放认证。用 `list` 和 `read` 查询关联的当前状态。

调用方先核实顶层来源。`confirmDiscovered` 再校验设备、服务实例、来源字段和规范目录，返回仅在该服务内有效的对象。普通 JSON 对象、其他实例或其他来源的证明不能传给 `associate` 建立关联。服务重启后需重新核实，再次导入同一来源仍打开原关联。目录不符时拒绝复用，移动项目不改工作目录。项目归档后保留已有的关联，允许重复打开和移出，不再接收新关联。

## 写入与回执

`associate`、`move` 和 `remove` 将变更与请求回执放入同一事务。移动及解除必须指定关联 ID 和预期修订号。栖台仍持有执行回合时拒绝解除，以保留停止和审批入口。等执行结束或主动停止后才能解除。解除会取消该关联尚未发送的队列项，不操作原生文件。重新关联分配新 ID，防止迟到的旧操作影响新关联。

`runtime_native_session_mutations` 仅保留请求 ID、请求摘要、操作类型、关联 ID 和当时的修订号。同一请求重放返回原回执，复用请求 ID 改参数会被拒绝。`receipt` 不能用来判断关联现在是否存在。回归见[服务测试](../../../apps/server/src/runtime/native-sessions/service.test.ts)。

## 原生会话管理

[管理服务](../../../apps/server/src/runtime/native-sessions/management.ts)读取执行设备上的关联和原生记录，`managementState` 给出来源、关联 ID、原生 ID、当前标题、归档范围、工作目录及其可用状态、修订号和确认凭据。`manage` 接收本次请求 ID、目标、预期修订号、确认凭据和 `rename`、`archive` 或 `restore`。变更与当前会话的执行互斥，不代用户放行或取消队列。持锁、历史变化及作用域不符时不能沿用原确认。

- [Codex](../../../packages/codex-runtime/src/native-history.ts) 的 `thread/name/set` 自身不阻止其他进程改名。同一独立进程先恢复并核对目标，再持锁改名或执行 `thread/archive`。取消归档使用 `thread/unarchive` 自身的写锁检查。实测 0.180.0 归档和恢复都会影响原生子线程，含此前单独归档的子线程，独立分叉不随动。已归档记录须先取消归档。
- [Claude Code](../../../packages/claude-runtime/src/native-history.ts) 用 SDK 的 `renameSession` 在原始目录改名。明确占用时拒绝，无法确认外部占用时须单独接受当次风险。SDK 没有对应的归档接口，栖台仅通过执行设备的 `runtime_native_session_archives` 保存整理状态，不操作原生文件。
- [更多操作](../../../apps/web/src/workbench/features/native-sessions/management-menu.tsx)收到 `accepted` 后只查询处理结果。按原关联及请求 ID 查询 `managementReceipt`，实际回读与目标一致后才确认。回执未知时只核对原请求，不再次执行写操作。手动核对使用[单独的只读连接](../../../apps/web/src/workbench/native-sessions-client.ts)，核对原设备及实例，不能替换当前窗口的会话监听。未决请求只保留在当前窗口，关窗后可通过目录及原生历史检查实际结果。正常 `directory` 排除已归档项，传 `archived: true` 只列归档关联。「原生」的筛选和[导入页](../../../apps/web/src/workbench/features/native-sessions/import.tsx)都可以显示已归档的关联。离线目录不补查归档。归档后停止编辑和发送，变更类斜杠命令也不可用，恢复后可继续对话。回执确认后从原实例核实最新修订、标题及归档状态。历史监听尚未追上时，[对话及标签标题](../../../apps/web/src/workbench/features/native-sessions/history.tsx)优先使用本次回读值，后续历史版本仍可反映终端改名。
- [解除关联](../../../apps/server/src/runtime/native-sessions/service.ts)先用 `unlinkState` 核对关联修订、在途状态和未发清单，再调用 `remove`。这项清理只需要执行设备能核对关联，不依赖历史文件仍存在。有未发消息时，`queuedRequestIds` 必须与执行设备当前清单一致。执行和审批未结束时拒绝解除。确认后取消未发项，释放本关联暂存图片、历史缓存及监听，保留原生会话。原请求回执不代表重新导入的关联。
- [恢复命令](../../../packages/runtime-core/src/native-sessions.ts)将工作目录与会话 ID 作为独立的 shell 字面值。只有成功进入原目录才执行恢复。不传模型、权限或工作台配置。无法安全生成单行命令时不提供命令。

## 只读发现与导入

[NativeHistoryService](../../../apps/server/src/runtime/native-sessions/history.ts) 在执行端按需读取。启动服务不枚举历史。调用方不指定历史文件。设备内用引擎、原生根目录的规范路径和目录 inode 的摘要区分环境，禁止使用栖台托管目录。根目录整体替换后即使路径相同，inode 改变也需要重新发现。已绑定到托管会话的同引擎原生 ID 也被过滤，另一引擎同名 ID 不受影响。

- `list` 按引擎、归档状态、工作目录和关键词筛选。匹配名称、首条输入预览或目录，无全文索引。默认每页 20 条，可选 1 到 40 条。有 `nextCursor` 时仍可继续查询，即使当前页筛选后为空。游标只在本实例有效，绑定查询条件，过期或被淘汰后从头查询。已关联的条目带 `associationId`。
- `preview` 按来源、原生 ID 和目录重读，默认返回最后 10 轮，页内从早到晚。每条人类输入开始一轮，工具结果不另起一轮。`before` 对应更早的历史片段，片段内容变化时要求重新预览。服务返回用户与助手文字及工具摘要，不把完整协议对象传出去。单个文本项只保留前 64,000 个 UTF-16 码元，超长时标记 `truncated`。图片只标记存在，纯图片显示占位。每次翻页都需重新读取来源，长历史存在额外开销。
- `associate` 重新核对来源和原始目录后才交给关联服务。预览本身不建立关联。原生记录无法核实时不允许拿服务进程目录替代。

[Codex](../../../packages/codex-runtime/src/native-history.ts) 在独立的 stdio app-server 上调用 `thread/list` 与 `thread/read`，按[顶层来源](../../../packages/codex-runtime/src/native-sources.ts)包含 `cli`、`exec`、`appServer` 和 `vscode`。Codex 0.180.0 实测会把独立 stdio 新建的记录也标为 `vscode`。读取时，仅允许当前原生根下的活动或归档记录。读取不调用 `thread/resume`，不会试图抢占终端持有的写锁。只读流程不发起模型回合。独立 CLI 自身启动时仍可能尝试联网，不能当作离线隔离措施。

[Claude](../../../packages/claude-runtime/src/native-history.ts) 使用 SDK 的 `listSessions`、`getSessionInfo` 和 `getSessionMessages`，包含非交互记录。指定目录后不扩大到其他工作树。原生列表没有独立的归档来源。SDK 可能只返回标题信息，预览与关联重新核对实际记录，不用调用者提供的目录补齐缺失字段。读取使用执行设备自身的配置环境，不修改服务进程环境。

## 读取失败怎么判断

入口要求当前设备上有已配置的可执行 CLI。Codex 使用 `CODEX_HOME` 或用户主目录的 `.codex`，Claude 使用 `CLAUDE_CONFIG_DIR` 或用户主目录的 `.claude`。原生根目录尚不存在时列表为空。列表摘要和可读正文是两个条件，Codex 的索引可能仍包含已不可读文件的标题和摘要，预览与关联都需要重新核实正文。

内部 `RuntimeServiceError` 的 `statusCode` 用于区分无可执行程序（503）、无读取权限（403）、找不到对应来源记录（404）、来源或分页状态改变（409）、参数错误（400）和引擎读取异常（422）。受限的链接目录也可能返回 403。测试入口见[服务端隔离用例](../../../apps/server/src/runtime/native-sessions/history.test.ts)和[两套原生引擎试验](engines.md#原生会话互操作验证)。

## 已关联历史的缓存与同步

主服务与 Worker 在各自的 [RuntimeService](../../../apps/server/src/runtime/service.ts) 挂载 [nativeSessionCache](../../../apps/server/src/runtime/native-sessions/cache.ts)。目标只包含来源与关联 ID，原生 ID 和固定目录从本机关联读取。未导入的预览不写入缓存。

- `read` 只读已有展示数据。重启后有缓存也要重新核对。`refresh` 显式向引擎读取当前历史，不要求已打开窗口。后续发送前须等待本次核对成功，不能以读到旧缓存作为可执行依据。
- `open` 返回首次核对的 `ready` 和释放函数 `close`。同一关联的多个打开者复用监听，最后一个关闭时释放。状态或展示内容改变时通知打开者。服务关闭及解除关联都会释放对应监听。解除后重联是另一份关联，原读取的迟到结果不能写入新缓存。
- `runtime_native_session_history` 以关联 ID 为主键，随解除操作在同一事务内级联删除。保存的是筛选过的标题、来源摘要、消息和工具摘要，不存原始 SDK 对象、工具输入输出、认证文件或引擎环境。消息正文会持久化，包括用户自行写在消息里的内容。原生端修改、压缩或回滚后按整个展示内容替换，栖台不会用缓存重建原生历史。

[缓存回归](../../../apps/server/src/runtime/native-sessions/cache.test.ts)覆盖迟到响应、重复通知及解除后重联。

### 同步状态与监听范围

| `state`          | 读取结果                           |
| ---------------- | ---------------------------------- |
| `unverified`     | 尚未完成本次核对，或本次结果已失效 |
| `ready`          | 本次读取已核对关联                 |
| `missing`        | 原生读取找不到对应记录             |
| `unavailable`    | 暂不可读，例如权限不足或读取失败   |
| `source-changed` | 来源核对发生冲突，需要重新确认来源 |

非成功状态保留最后一次可展示内容，不能用空列表替换。缓存版本比较不计单独的更新时间变化。`confirmedAt` 记录此版内容进入缓存的时间，相同内容重复读取不改写它。

[文件监听](../../../apps/server/src/runtime/native-sessions/watch.ts)以引擎核实的历史位置为准，同时关注其路径变化和 Codex 原生索引。不递归监听整个配置目录。实际文件位置只在服务内部用于监听，不写入缓存。自动监听能力由 `watching` 单独表示，不能从读取成功推断监听必然可用。

- Codex 读取也可能改写索引。[索引提示](../../../packages/codex-runtime/src/native-index.ts)按原生 ID 只读检查最高编号的 `state_N.sqlite` 中对应行的名称和归档值。无法读取时尝试 `session_index.jsonl` 末尾 256 KiB 中同一 ID 的最近名称。无法归属到当前会话的索引写入不触发引擎读取。换监听时延续本次打开的比较基准。读取或补读期间若又发生变更，合并到下一次核对。最终标题、历史和归档状态一律由原生读取确认。
- 首次核对为 `missing` 或 `unavailable` 且没有已核实位置时，[查找原件](../../../apps/server/src/runtime/native-sessions/watch-recovery.ts)检查同一来源和 ID 的文件元数据。优先检查符合目录和文件名要求的 Codex 索引路径，再按原生目录结构查找。Codex 查 `sessions/年/月/日` 和 `archived_sessions`，Claude 查 `projects/项目目录`。同一来源可共用目录扫描结果。间隔从 1.5 秒逐步延长到 6 秒，等待期间不定时启动 CLI。发现候选文件或其变化才请求重新核对，读到可核实位置后恢复文件监听。最后一位观察者离开即停止检查。
- 历史未就绪时，打开中的[会话页](../../../apps/web/src/workbench/features/native-sessions/history.tsx)保留已读内容和当前输入，禁用发消息。恢复就绪不会自动发送输入框中的文字。来源冲突仍需重新确认。索引格式无法识别、原记录放在非标准目录或文件系统丢失通知时，可手动「刷新原生历史」。已打开会话的目录名称更新见[导航名称同步](#导航名称同步)。复核见 [NS17](../requirements/NS17.md) 与 [NS24](../requirements/NS24.md)。

## Codex 原生执行

[原生执行服务](../../../apps/server/src/runtime/native-sessions/execution.ts) 通过 `RuntimeService.nativeCodex` 提供进程内操作。调用方为每轮生成请求 ID。普通 Agent 和原生会话复用 [LocalCodexAdapter](../../../packages/codex-runtime/src/local-codex.ts) 的传输、通知、原生审批和提问处理，分开处理启动参数。

- `start` 接受工作目录、可空的项目 ID 和本轮消息。独立进程以 `thread/start` 创建非临时线程，核对返回的原生身份、目录和 Provider。收到 `turn/start` 的回合身份后建立关联。不能从单独的建线程响应推断首发已成功。
- `continue` 接受来源、关联 ID 和本轮消息。发送前显式刷新历史，拒绝未核实、已归档或缺少 Provider 的记录。通过 `thread/read` 核实状态，`thread/resume` 只指定原 ID。实际恢复的身份、目录或 Provider 不符时不发起模型回合。遇到写锁返回 `read-only`，等原持有者释放后才能用新请求继续。
- 原生执行使用独立的 stdio app-server。应用不提供托管 Provider、Agent 提示词、记忆、工具、权限策略或缓存内容。用户的原生配置、工作目录内的指令和原生工具仍然有效。结束时释放自有进程并核对原生历史。不会停止用户的 CLI 或共享后台服务。
- 通过事件观察关联、回合启动、增量输出、交互请求与解答。用 `respondApproval` 或 `respondUserInput` 回答时必须对应当前请求与原生回合。通过句柄的 `cancel` 或服务的 `stop` 停止，不能把收到中断请求的回执当成执行已经结束。

当前仅供服务内部调用。应用内的并发保护按来源与原生 ID 生效。结果未知时保留核对线索，不自行重放。跨重启的执行回执与排队见下文，模型和权限设置见下文的原生配置说明。

### Codex 索引目录

[执行端来源](../../../apps/server/src/runtime/native-sessions/history.ts)按用户级 `config.toml` 中的 `sqlite_home`、`CODEX_SQLITE_HOME`、原生根目录的顺序确定默认索引。用户配置中的相对路径以配置文件所在目录为基准，`~` 和 `~/…` 从用户主目录展开。用户级独立索引的规范路径参与 `environmentId`。项目配置不改变这个标识，默认环境及旧关联可以沿用。

- 不限定目录时用用户级索引发现会话。按目录筛选时使用该目录，预览、关联和打开时使用原会话的工作目录。检测到目录或上级的项目配置时，从中立工作目录通过 [Codex 原生配置读取](../../../packages/codex-runtime/src/native-history.ts)向 `config/read` 传入目标目录，采用引擎返回的有效配置。未获信任的配置层即使出现在原始文件中也不能自行启用。项目自定义路径、符号链接目标和不存在的子路径都要通过托管目录边界检查。
- 原生读写进程通过[共用启动参数](../../../packages/codex-runtime/src/stdio-transport.ts)使用这次核实的索引。监听同一索引，首轮或续聊在提交前再核对一次。改名、归档与恢复、设置和压缩先检查将要写入的索引摘要和已有绑定，再与本次核实历史的索引摘要比较，两次检查通过才在该配置下启动写入。指定目录的列表游标绑定索引摘要。栖台不合并、迁移或回填 Codex 数据库，原生进程自身仍可能初始化或更新索引。
- [关联存储](../../../packages/storage/src/native-sessions.ts)将实际索引规范路径的摘要保存在执行设备的 `runtime_native_session_indices`，随解除关联一并删除。旧版没有摘要时，在首次核实非空历史后补记。摘要不进入客户端会话数据。检测到索引更换时，已有会话保留缓存并暂停发送。请恢复原来的配置再刷新。若要改用另一份索引，须先核对原件及待发任务，再解除原关联并重新导入。
- 若原生读取没有返回用户轮次，但原件中仍有未回滚的用户输入记录，预览和导入拒绝采用空结果，关联读取按 `source-changed` 处理。只用这些记录核对空结果，不据此重建问答。回归见 [NS18](../requirements/NS18.md)。

## Claude 原生执行

`RuntimeService.nativeClaude` 与 `nativeCodex` 共用[执行服务](../../../apps/server/src/runtime/native-sessions/execution.ts)，在执行设备上使用不同的引擎实例。两者都在关联目录核对、请求去重和执行状态检查之后交给适配器。通过 `start` 新建，通过 `continue` 继续已关联的普通顶层历史。审批、提问与停止按原请求和当前原生回合定位。

[Claude 适配器](../../../packages/claude-runtime/src/local-claude.ts) 使用原生 `claude_code` 预设及用户、项目、本地三层设置。使用现有会话时指定 `resume`，不创建副本。使用执行端本人的原生环境，工作台不传入托管的认证配置或自建 MCP 清单。项目里的原生指令、权限、工具和 Hooks 仍按 Claude 的实际配置生效。

权限来自本次 CLI 报告。上一轮的手动选择不保存、不写回配置，也不会自动应用到下一个进程。重连时需重新核对。SDK 初始化成功不能证明外部终端没有同时打开同一记录，发送前还要单独检查外部占用。

### 回合事件与错误

两引擎在同一个服务实例中共享请求 ID 检查。相同请求原样重放复用原句柄，跨引擎使用同一请求 ID 会在提交前拒绝。不能从另一引擎回应或停止原请求。引擎接收替换路径后的文字和原生图片内容块。详见[图片与路径](#图片与路径)。

Claude 的 `system/init` 须与 SDK 指定的会话 ID 及工作目录相符，权限通过 `permission` 事件传出。普通回答通过 `output` 分段到达。明确的认证失败提示到原执行设备处理。错误正文不能作为回答或诊断原文传递，部分供应商会在错误里回显请求头。

Claude SDK 的历史消息可能缺少原日志中的错误标记。[历史读取](../../../packages/claude-runtime/src/native-history.ts)额外扫描已核实的记录，按 UUID 排除有 API 错误标记的助手消息。扫描中途文件被替换或写入时，本次读取失败，保留上一次确认内容。成功刷新后替换旧展示内容。此规则不改写原生日志，不清除用户或模型在普通对话正文中主动写入的敏感内容。

## 排队和核对

主服务和 Worker 上的调用方统一使用 [RuntimeService.nativeExecution](../../../apps/server/src/runtime/native-sessions/control.ts)。上面的两个驱动负责一轮执行。直接调用驱动会跳过队列和跨重启保护。客户端只通过[原生会话协议](#原生会话协议)访问这些能力。

- 用 `start` 新建，用 `enqueue` 提交已关联会话的消息。同一关联按入队顺序串行执行，其他关联可以并行。调用方为每条消息提供唯一的 `requestId`。重复提交相同请求返回已有回执，换内容复用 ID 会被拒绝。断线后先用 `lookup` 核实原请求。
- `subscribe` 只观察执行事件。断开订阅不会停止进程。重新连接用 `read` 取得历史、队列、暂停原因与仍待处理的原生请求。答复审批和提问时必须匹配当前执行请求、原生回合和待办 ID。用 `cancel` 取消未发消息，用 `stop` 停止当前回合，尚未建立关联的新建请求用 `stopNew`。
- [执行记录](../../../packages/storage/src/native-sessions.ts)只在等待派发时保存待发正文。进入执行或取消即清空该字段。服务重启时，未发消息保留并暂停，失去终态的执行标为结果未知。核对后只放行尚未发出的队列项。已提交的执行保留原回执，不能因核对而再次发出。
- 发送前读取原生历史。检查依据是引擎提供的回合身份和内容摘要，独立于界面缓存。上一轮正常产生的问答不应挡住下一条。若排队期间终端新增问答，即使监听已经刷新缓存，也要暂停队首与后续消息。
- 使用 `read` 展示最新历史后，`confirm` 要带上执行来源、关联、队首请求 ID、关联版本 `revision` 和历史版本 `historyVersion`。历史再次变化、关联变更或队首已换都需重新核对。历史无法核实时不能继续。

### Claude 并发分支

终端与栖台同时续写一个 ID 时，Claude 可能把两次回答写在不同分支。SDK 读取结果可能只含其中一条，也可能出现两边的消息。不能用展示内容推断下一次续聊会带上哪些消息。

- [分支核对](../../../packages/claude-runtime/src/native-branches.ts)复用历史读取时已核实的原件。沿父消息关系查找同一会话内的分叉，只有至少两条子链都有对话内容时才增加证据。工具返回、附件、错误标记和子代理消息本身不构成另一组问答。缺少父链时不猜测，也不根据进程退出次序选择分支。
- 历史核对版本纳入执行设备上的分支证据。即使界面中的对话没变，排队期间另一分支新增问答也会暂停派发，旧的确认失效。提前确认占用风险不能放行这次变化。按最新历史继续后，原有分支不再单独导致重复暂停。
- 展示缓存和传输只为此增加可选的 `hasOtherBranches: true`。核对队列时提醒用户，Claude 恢复的分支可能与展示内容不同，包括带入此处没有显示的问答。分支比对所用的标识与摘要不传给客户端。栖台保持 SDK 正常返回的历史，不从原件补入分支正文，不修改原始记录。这里没有分支切换或合并功能。
- [响应校验](../../../packages/runtime-core/src/native-session-wire.ts)对缓存字段有严格限制。旧客户端可能拒绝带有新增标志的响应，跨设备使用时建议一起更新工作台、主服务和 Worker。没有分支证据时不发送此字段。

### 占用、插话和停止

- Codex 用独立进程请求恢复。引擎报告已有写入者时，未发消息暂停，可继续浏览。原生写锁释放前，风险确认不能强行解锁。只有 Codex 提供这里的 `steer` 操作，须指定当前原生回合和独立的 `operationId`。插话结果未知也要核对，不能用同一请求重新发送。
- [Claude 占用检查](../../../apps/server/src/runtime/native-sessions/occupancy.ts)在 Linux 上交叉核实同一原生环境的会话登记、机器和 PID 命名空间、进程号、启动时刻及进程状态。外部终端可从不同目录续写同一 ID，因此目录不同不能排除占用。检查跳过本轮自有进程，不停止外部 CLI。
- 确认占用时只读。未找到有效登记也无法排除其他写入者。Claude 占用不确定时，放行待发消息需要该条消息的显式风险确认 `acknowledgeRisk`，不替后续消息确认。macOS 的进程规则见 [NS19](../requirements/NS19.md)。
- [自动化控制用例](../../../apps/server/src/runtime/native-sessions/control.test.ts)覆盖回执、暂停和历史版本。两套 CLI 的隔离验证及未覆盖范围见 [NS08](../requirements/NS08.md)。

## 原生配置、来源和当前权限

[配置服务](../../../apps/server/src/runtime/native-sessions/preferences.ts)由主服务和 Worker 的 `RuntimeService.nativePreferences` 提供。原生会话不读取托管 Agent 的引擎配置。配置读取和控制操作不需要发一条聊天消息。

### 默认值与本轮选择

- 初次关联或新建时保存可核实的默认值。重复导入已有会话不更新默认值。用 `read` 查看当前关联的记录，用 `refresh` 明确刷新配置。重新打开会话和普通历史同步不能代替刷新配置。
- 执行以本次手动选择、原生会话最新可核实值、该关联的默认值为序。推理等级应与模型匹配，不能把旧模型的档位直接套到新模型。会话绑定的 Provider 与默认 Provider 不一致时，即使模型同名也不借用另一 Provider 的默认等级。模型名不要求在栖台托管引擎的目录中。只有原生引擎可以确定最终可用性。
- Codex 的 `thread/read` 能返回会话设置。即使上一条问答使用的是别的模型，也应尊重之后通过原生设置修改的值。新默认 Provider 不会替换原会话绑定的 Provider。
- Claude 的[历史读取](../../../packages/claude-runtime/src/native-history.ts)按可见主会话记录核对模型与实际推理等级。外部终端继续后，下一轮跟随终端最近可核实的值。用户选择、CLI 实际采用和下次终端恢复可能不同。缺少证据不能显示为已确认。

### 来源变更

两种 CLI 都可能在 Provider 名称不变时将全部前文发给新地址。因此保存原生配置时，还要在服务端记录用于比对的来源摘要。只读历史无需发送模型请求。原生认证始终由执行设备上的引擎读取。

- [来源核对](../../../apps/server/src/runtime/native-sessions/history.ts)比较实际 Provider、接口来源及路径和可用的区域信息。摘要不包含地址中的用户凭据、查询串和片段。不把完整地址、认证文件、密钥或原生环境复制到关联，也不向客户端返回来源摘要。仅更换密钥可继续使用同一来源。
- 已确认的来源发生变化，保留未发消息并暂停。没有来源摘要的旧关联仍可浏览，首次检测到可核实的来源时也需明确刷新。用户明确刷新配置后，再核对队列和历史才能继续。发送前再次核对来源。服务重启、其他窗口读历史、更新展示缓存都不能代替这次确认。

### 权限操作

- Codex 空闲时用 `nativePreferences.updateCodex`，指定目标、关联修订号、请求 ID 及变更。运行、有队列或其他写入者持锁时不可抢占。使用引擎的 [thread/settings/update](../../../packages/codex-runtime/src/native-settings.ts)，等同一线程的设置通知再报告结果。单独收到空回执不能证明设置生效。原生会话可以在进程退出后保留这次变更。读取时优先核实引擎记录的最新设置，无法识别的精细策略不概括成某一档。
- Claude 空闲时没有长期持有的进程。调用方把未提交的权限选择留在本窗口，关闭即丢弃。随下一次手动 `start` 或 `enqueue` 传入 `permissionMode`。排队时模式只留在本次请求的运行内存，数据库只标记需要选择权限。服务重启后必须重新选择或取消该项。执行中用 `nativeExecution.setClaudePermission` 指定执行请求和原生回合，等引擎报告实际模式。下轮不传上轮选择，以当前进程报告为准。隔离实测中，手选 `plan` 后下一轮没有传权限，SDK 仍报告 `plan`，原设备终端用同一 ID 恢复时报告 `acceptEdits`。不能根据客户端已消耗选择推断实际权限已重置。
- 主动开启 Codex 完全访问或 Claude 跳过权限检查，每次都需要对当前操作单独传入 `confirmDangerous: true`。这项确认不能用外部占用风险确认替代，也不保证引擎允许升级。Claude 正在运行且启动时未开放该能力的进程可能直接拒绝。确认交互由 [NS10](../requirements/NS10.md) 接入，不通过普通消息更改权限。
- 用 [配置回归](../../../apps/server/src/runtime/native-sessions/preferences.test.ts)及 [NS09](../requirements/NS09.md) 所列的两套隔离 CLI 测试核实。原生控制能否持久化取决于引擎，不写原生全局、项目权限文件或历史正文。

## 命令输入与确认

[命令菜单](../../../apps/web/src/workbench/features/native-sessions/slash.tsx)复用共享编辑器与候选浮层。直接发送、回车和指向候选的显式选择都要区分控制操作和 Skill。前缀匹配只决定展示哪些选项。普通路径、行中斜杠和未匹配的名称按正文处理，完整命令的参数有误则提示纠正。Codex 插话不执行控制命令或 Skill。重名时即使只输入完整命令，也需要明确选中具体入口。首次解析遇到同名 Skill 时，用返回的 Skill ID 对照最新可核实的目录，区分项目级与用户级。无法区分的同名项提示到原设备 CLI 处理。

Claude 空闲时未发出的权限或模型选择只存在当前窗口内，按设备、实例、原生来源和关联隔离。关联修订号不符时不沿用。下一条手动发送或显式 Skill 使用该选择，排队中的旧消息不变。手动刷新配置时，来源变更要单独确认，重新打开页面不等于同意变更。

输入框旁的[设置浮层](../../../apps/web/src/workbench/features/native-sessions/slash.tsx)与斜杠命令共用 `command` 操作，图形设置提交类型化的模型或权限选择。打开浮层只读查询，不把命令写到输入框或发送给模型。「重置本次选择」清除浮层内的修改。已准备好的单次选择需显式取消。图形入口与斜杠命令沿用相同的来源核对、权限确认和回执规则。

## 斜杠命令的服务端入口

[共享解析器](../../../packages/runtime-core/src/native-commands.ts)只判断意图，执行设备通过 [nativeCommands](../../../apps/server/src/runtime/native-sessions/commands.ts) 处理。只针对原生会话，界面接线状态见 [NS10](../requirements/NS10.md)。

- `describe` 返回关联修订号、命令入口和已知 Skill。只读候选不拉起 CLI、Hook 或 MCP，也不发起模型请求。提交时用 `resolveInput` 核对完整命令与可用 Skill，再按结果分派。解析只认首行开头的完整已知命令。路径、后续行和未知文本走普通发送。已知控制命令参数无效时应提示纠正，不能作为聊天正文发送。控制名与 Skill 重名或多个 Skill 同名时返回 `choice`，保留参数，必须明确选择。
- `execute` 需要目标来源、关联 ID、修订号、请求 ID 和类型化命令。新建、普通排队和插话入口拒绝控制命令文本。控制和 Skill 分派使用不同的请求，不把栖台的命令说明、工具或提示词塞给模型。
- `/status` 查询已知配置、展示缓存状态、队列及待办数量。`/model` 和 `/permission` 可查看配置或提交明确选择。Codex 走空闲线程设置，Claude 的准备结果只适用于当前关联的下一次手动发送。执行中修改 Claude 权限必须匹配执行请求和原生回合。
- `/refresh` 先核对当前配置。来源变化时需要针对该候选配置的单次确认，不能拿旧确认认可另一份配置。配置确认不会释放等待核对历史的队列项。

### 查询、技能选择与压缩

| 入口       | Codex                                                                                                        | Claude                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `/mcp`     | 用 `config/read` 取名称和配置启用状态，不推断已连接                                                          | 可从活跃进程查询原生连接状态                              |
| `/skills`  | 按工作目录调用 `skills/list`，保留来源和不透明标识                                                           | 使用原生进程报告的可验证 Skill，区分内置命令和用户 Skill  |
| `/compact` | [原生压缩](../../../packages/codex-runtime/src/native-compact.ts)使用 `thread/compact/start`，不发送文字命令 | 同名 Skill 可以接管同一段文字，当前没有安全的独立压缩接口 |

- 实际选中的 Skill 走原生会话队列。本窗口准备的单次模型、推理与权限选择可随这次手动发送的 `nextTurn` 交付，最高权限仍须对本次操作单独确认。[Codex](../../../packages/codex-runtime/src/skills.ts) 在执行端根据本次发现的名称和路径创建结构化输入；[Claude](../../../packages/claude-runtime/src/native-commands.ts) 在原生进程内重新核实命令名称与来源。不能把会话 A 的选择交给会话 B。等待期间已删除的 Skill 单项失败，不回退到普通发送。
- 压缩可能触发模型调用。执行前核对来源、目录、会话与写锁。仅当同一回合产生压缩完成事件且回合成功时才报告完成。收到空回执、发现 `task_complete` 或进程退出都不足以认定成功。已提交后失联返回未知，原请求重放只读取回执。

## 原生会话协议

[窗口客户端](../../../apps/web/src/workbench/native-sessions-client.ts)通过 [DesktopBridge.nativeSession](../../../packages/desktop-contracts/src/index.ts) 调用同一套协议。Electron 使用 [`workbench:native-session`](ipc.md)，Dashboard 使用 [`native-session`](dashboard.md)。请求入口只接受能力查询、离线目录和明确列出的操作。对话输入框的接入进度见[工作单](../../../TODO.md#2026-12-29-原生会话)。

[HTTP 入口](../../../apps/server/src/runtime/native-sessions/transport-api.ts)沿用运行时的请求认证。先用 `GET /native-sessions/capabilities` 获取版本、设备和服务实例，再用 `POST /native-sessions` 发送 [NativeSessionRequest](../../../packages/runtime-core/src/native-session-wire.ts)。`target` 绑定探测到的身份，`operation` 决定 `input` 的结构。返回的 `identity`、`operation` 必须匹配请求。相同的原生 ID 可能存在于不同设备和原生环境中，不能用 ID 单独确定来源。

[执行设备上的分派](../../../apps/server/src/runtime/native-sessions/transport.ts)分为以下几组。

| 使用场景             | 操作与约束                                                                                                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 选择目录、查找与预览 | `selectDirectory` 返回短期 `directoryId`。`discover` 的每条结果带 `discoveryId`，`preview` 和 `associate` 使用该标识。过期后重新选择或查询。                                                                          |
| 已关联会话           | `associations`、`move`、`unlinkState`、`remove` 读取列表、修改归属、核对未发清单与解除关联。写入失联后用原请求 ID 和来源查询 `associationReceipt`。                                                                   |
| 轨迹                 | `traceTiming` 按关联与展示版本读取[时间来源](#时间来源)。                                                                                                                                                             |
| 工作区               | `workspaceRead` 只读[原生工作区](#原生工作区)。                                                                                                                                                                       |
| 原生历史图片         | `historyImages` 和 `historyImage` 只用于[已关联历史图片回看](#原生历史图片回看)。                                                                                                                                     |
| 图片与路径           | `searchPaths`、`uploadImage` 使用[原生附件范围](#图片与路径)。只发文字无需这两步。                                                                                                                                    |
| 首发与续聊           | `start`、`startEvents` 在建立关联前以引擎和请求 ID 跟踪首轮。已有会话用 `enqueue`，用 `executionReceipt` 核对执行。`state` 返回当前历史、队列与待处理项，`confirm` 需要本次核对的版本凭据。                           |
| 交互                 | 未启动的消息用 `cancel`，正在运行的用 `stop` 或 `stopNew`。`steer`、`approval`、`answer` 针对具体回合。审批和提问只返回[供界面展示的字段](../../../apps/server/src/runtime/native-sessions/transport-projection.ts)。 |
| 会话管理             | `managementState`、`manage` 和 `managementReceipt` 负责[改名与归档](#原生会话管理)，`directory` 区分正常及归档列表。                                                                                                  |
| 原生命令             | `describe`、`resolveInput`、`command` 分别列出候选、解析输入和执行明确选择的命令。`commandReceipt` 只核对原关联的压缩任务或 Codex 设置写入结果，不在设备连接上等待模型完成。                                          |

`history` 读取缓存，`refreshHistory` 与原生来源同步。打开已关联会话时，`open` 返回初始状态、`watchId` 与有效期。用 `watch` 按 `after` 序号短查询并续期。已有会话可传 `includeActivity: true`，让同一响应的 `activity` 返回队列、待处理项及暂停状态。此读取不重新启动 CLI 或传输整段原生历史，省略该字段时维持原事件响应。事件只在执行设备内存中短期保留，`gap: true` 需要重读状态和历史。窗口不再查看时调用 `close`，断线后服务会回收过期监听。关闭监听不取消执行。

远端请求需要[本次连接的标识](remote-worker.md#远端原生-cli-会话)。窗口客户端按设备、实例、引擎、原生环境和关联区分已读正文。断线只保留本窗口已加载的内容，释放窗口时清空。主服务的离线目录包含关联标识、原生 ID、来源、工作目录、项目和版本，可保留原生标题及最近一次核实的活动时间。写入时去掉标为首句生成的标题，不保存远端首句、历史或工具记录。目录反映最近一次成功同步，网络中断时可能滞后。重连后先核对来源和最新状态，结果未知时查回执，不自动重发。

### 原生提问和审批

Claude 问题按顺序使用 `q0`、`q1` 等回答标识，保留多选标记。Codex 使用原生问题 ID。不能完整表示的问题无法通过 `answer` 响应。审批只允许提交 `approval.decisions` 中的选择，执行端提交前再核对一次。Codex 提供 `availableDecisions` 时只保留双方均支持的选项。

无法确认网络目标、请求会话目录授权或无法完整说明批准范围时，不提供批准选项。Claude 的 MCP 工具确有完整名称且调用参数为空时，支持批准本次调用。对有参数的 Claude MCP 或仅有工具名的 Codex MCP 请求，当前协议不开放批准。回归见[投影与请求分派测试](../../../apps/server/src/runtime/native-sessions/transport.test.ts)。
