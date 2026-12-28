# 知识库

> 状态：现行 | 最后核对：2026-12-28
>
> 对应代码：`apps/web/src/workbench/navigation/quick-navigation.tsx`, `apps/web/src/workbench/features/knowledge-page.tsx`, `apps/web/src/workbench/workbench-content.tsx`, `apps/server/src/runtime/knowledge`, `apps/server/src/runtime/knowledge-service.ts`, `apps/server/src/runtime/knowledge-files.ts`, `apps/server/src/runtime/knowledge-execution.ts`, `packages/runtime-core/src/knowledge-contracts.ts`, `packages/storage/src/knowledge-history.ts`, `apps/web/src/workbench/features/knowledge`, `apps/web/src/workbench/components/ui/document-markdown.tsx`, `apps/web/src/workbench/components/ui/textarea.tsx`
>
> 历史记录：[基础实现](../archive/implementation/knowledge-base.md)、[阅读与搜索](../archive/implementation/2026-12-09-knowledge-reading-and-search.md)、[会话引用](../archive/implementation/2026-12-09-knowledge-conversation-references.md)、[命名空间](../archive/implementation/2026-12-09-knowledge-namespaces.md)、[Agent 搜索](../archive/implementation/2026-12-09-knowledge-agent-search.md)、[Agent 写入](../archive/implementation/2026-12-09-knowledge-agent-writes.md)、[历史与回收站](../archive/implementation/2026-12-09-knowledge-history-trash.md)

## 文件、固定与版本

`GET /knowledge/documents` 多选查询使用 `pinProjects`、`pinAgents`（逗号分隔本设备 ID）及 `pinGlobal=yes`。同维度任一匹配，不同维度须同时满足。所属服务先按直接固定关系选文档，再搜索和分页。多选不能与单范围、文件夹或会话条件混用。主服务和 Worker 沿用相同规则。

主服务和 Worker 共用[知识库页面](../../../apps/web/src/workbench/features/knowledge-page.tsx)。导航把搜索和多选筛选与目录、文档结果分区，新建按钮在根目录旁，回收站位于导航底部。目录可展开，文档和未创建草稿共用结果区。主服务工作区另可用中键或右键菜单在新标签打开文档。阅读、编辑与回收站共用正文区域。纯阅读下，正文首行一级标题与面板标题相同时只显示一次，保留换行供搜索定位，原文件和编辑视图不变。

主工作区的知识库可和会话并排显示。文档标签以服务实例和文档标识区分，列表及编辑内容由[知识库客户端](../../../apps/web/src/workbench/features/knowledge/client.ts)加载，布局不保存文档正文。「浏览」显示已保存内容，「编辑」「预览草稿」和「分屏」共用草稿。分屏根据正文可用宽度左右或上下排列，全屏编辑隐藏导航，Esc 退出。切换显示模式不提交文件。

浏览和草稿预览共用 [DocumentMarkdown](../../../apps/web/src/workbench/components/ui/document-markdown.tsx)，与[资源库](resources.md)的 Skill 正文保持相同排版。文档禁用可点击链接。命中定位由[页面](../../../apps/web/src/workbench/features/knowledge-page.tsx)传入原文行号，保留同名首行标题去重后的行号映射。原文编辑、磁盘版本对照和历史快照使用 [Textarea](../../../apps/web/src/workbench/components/ui/textarea.tsx) 的 `mono` 规格，避免用户把缩进显示差异误当成内容变更。

`GET /knowledge/documents` 支持按固定范围筛选。全局使用 `scope=global`，项目和 Agent 使用 `scope=project` 或 `scope=agent` 并传所属设备上的 `scopeId`。范围可和关键词、分页组合，不能和文件夹或会话筛选混用。只返回直接固定到该范围的文档，避免把全局资料误列为项目专属资料。

每台执行设备维护自己的 Markdown 库。Server 读写设备上的文件，工作台通过选定的主服务或 Worker 访问。应用内的项目、Agent 和全局命名空间用固定关系表达。一篇文档可同时固定到多个项目、多个 Agent 和本设备全局；编辑共享正文会影响所有引用者。固定关系不复制文档，也不自动将正文发给模型。规格见[第 16、38–40 项](../archive/product/2026-11-24-confirmed-workbench.md)。

| 身份或校验值        | 何时使用                                                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 设备内相对路径      | 会话引用保存带 `.md` 的路径。文件 API 的文档 ID 去掉末尾扩展名。用户新建文档的文件名主干为小写 UUIDv4，也能浏览子目录和已有的普通文件名。 |
| 正文 hash           | 工作台手动保存须提交打开时的 `expectedHash`。磁盘已变更时保留草稿，重新读取、对照合并后再保存。                                           |
| 固定关系 revision   | 更新项目、Agent、全局固定须提交 `expectedRevision`，独立于正文版本。                                                                      |
| 历史 key 与 version | 快照随应用内移动保留。移动、软删、恢复等操作校验当前版本；查看旧正文须给出具体版本。历史身份不改变旧消息的路径。                          |

打开「文档信息」中的「版本与管理」或回收站时，客户端自动读取相应列表。普通版本查询不刷新当前正文，以免正文刷新再次触发版本查询。只有核对未确认写入时才根据历史键重新读取仍被选中的正文。

主服务和 Worker 共用[历史面板](../../../apps/web/src/workbench/features/knowledge/history-panel.tsx)。历史写入失去回执后，客户端按文档历史键限制再次提交并收起旧确认。只有[客户端](../../../apps/web/src/workbench/features/knowledge/client.ts)登记了待核对写入才会抛出 `KnowledgeHistoryOutcomeUnknown`，面板据此只提示一次核对来源。明确拒绝、版本冲突与另一次主动读取失败保留各自的错误，不能按错误文案过滤。删除、永久删除及恢复回收站条目需要核对回收站，移动、清理快照和恢复普通版本需要核对该文档的版本列表。只有在本次结果未知后发起、成功返回对应列表的查询才能解除限制。其他来源、较早发出的查询、单个版本预览及读取失败均不能代替核对。核对只更新可见状态，不重放写入。见[客户端测试](../../../apps/web/src/workbench/features/knowledge/client.test.ts)、[远端测试](../../../apps/web/src/workbench/features/knowledge/remote.test.ts)与[确认面板测试](../../../apps/web/src/workbench/features/knowledge/history-panel.test.tsx)。

移入回收站的结果未确认时，[客户端](../../../apps/web/src/workbench/features/knowledge/client.ts)后台重读同一历史键对应的原文档可能收到 404。此时保留核对提示和草稿，不再额外显示读取错误。404 本身不能证明删除成功。主动重读、其他文档的读取错误及实际权限错误仍照常显示。

回收站使用删除前记录的标题、原路径和删除时间。旧记录缺标题时从前 4096 个字符提取，正文仅在选择预览时读取。

用户可查看版本、软删、还原、清理指定快照或永久删除回收项。恢复的目标路径已被占用时返回冲突，可另选路径。扫描和读取会观察外部文件变化，应用记录观察到的版本，不能用作外部编辑器每一次写盘的完整日志。[历史服务](../../../apps/server/src/runtime/knowledge/history.ts) · [版本与回收站页面](../../../apps/web/src/workbench/features/knowledge/history-panel.tsx)

## 搜索、引用与 Agent 授权

快速导航使用已连接设备上的关键词列表查询，仅在输入非空关键词后检索文档，每台设备每页 20 条。结果按设备实例区分。主服务以 documentId 打开文档，Worker 以 hostId、remoteInstanceId 和 remoteDocumentId 一起定位。不会为搜索自动连接离线设备。

- 知识库按标题和正文做字面关键词搜索，结果含路径和命中片段。普通会话的固定候选按项目、Agent、全局来源汇集，同一文档去重。[固定知识选择器](../../../apps/web/src/workbench/features/knowledge/pinned-picker.tsx)从书本按钮上方打开，搜索框回车仅执行搜索。候选单行显示，悬停或键盘聚焦可核对标题、来源、完整路径及已有的命中片段。选择时将原文档路径加入草稿。阅读页可将路径加入同设备普通会话的草稿。[文件列表与搜索](../../../apps/server/src/runtime/knowledge-files.ts) · [引用入口](../../../apps/web/src/workbench/features/knowledge/conversation-references.tsx)
- [群聊](group.md#群输入与投递)在主服务接受消息时读取已保存的文档，每个实际收件人的投递保留同一份内容。成员在远端执行时使用这份材料，不需要在 Worker 设备上再次查找文档。公开群历史和群消息引用不包含知识路径和正文。
- 普通会话入队只保存路径，实际执行前读取已保存正文。因此文件移走后引用可能缺失，原路径被复用时读取新文件。历史消息中的引用同样打开当前路径。执行时缺失的文件会以不可读提示传给 Agent，其余任务继续；正文总预算最多 128,000 个 UTF-16 单元，还受剩余输入预算限制。[执行时展开](../../../apps/server/src/runtime/knowledge-execution.ts)
- Agent 的 `search` 支持 RE2 正则、字面量、忽略大小写、整词和文件 glob，结果按路径与行号定位；`read` 可按行读。默认范围是当前会话匹配的固定文档，Agent 可根据任务自行指定 `scope=all` 扩到本设备未固定文档，无需另行请求确认。读取这些结果时继续传 `all`。用户指定的查询范围应当遵守。命名空间因此适合组织资料，不应作为保密边界。[搜索与读取工具](../../../apps/server/src/runtime/knowledge/agent-search.ts)
- 真人明确交办后，Agent 可用 `write` 创建、更新、移动、软删、恢复或调整固定。普通创建默认固定到执行 Agent。Server 按实际执行来源校验写资格，Cron、系统来源及群投递不能借用真人消息的写资格。Agent 可用 `history` 查询历史，无永久删除或清理快照工具。[来源校验](../../../apps/server/src/runtime/knowledge/authorization.ts) · [工具注册与调度](../../../apps/server/src/runtime/knowledge/tools.ts)
- [Agent 历史工具](../../../apps/server/src/runtime/knowledge/agent-write.ts)查询版本列表或单版正文时，当前文档可按 `key` 或相对 `path` 定位，两者同传必须一致。默认用当前文档的固定信息核对范围。移入回收站后按原 `key` 和删除前的固定信息核对，不能借同路径新文档的固定关系读取旧版本。显式 `scope=all` 仍仅覆盖当前执行设备。
- 只要求改某个项目、却会改动共享正文时，提交带版本、专用副本路径和稳定请求 ID 的提案；真人在原会话选择更新共享原文、建立项目副本或取消。明确交办更新共享原文可直接执行。回执丢失时用原 ID 调 `write_status`；不能用另一个 ID 重放写入。[写工具契约](../../../apps/server/src/runtime/knowledge/agent-write.ts) · [提案处理](../../../apps/server/src/runtime/knowledge/proposals.ts)

## 对外接口

[Server HTTP 路由](../../../apps/server/src/runtime/knowledge/api.ts)与[公共数据类型](../../../packages/runtime-core/src/knowledge-contracts.ts)共同定义接口。列表支持 query、folder 或 conversationId 以及分页，folder 和 conversationId 互斥。旧根目录 UUID 可继续走单段路由，子目录 ID 由查询参数传递。

| HTTP                                                                        | 输入与结果                                                                         |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| GET /knowledge/documents                                                    | 查询参数 → KnowledgeList（含目录、文档摘要、分页与诊断）                           |
| POST /knowledge/documents                                                   | id、text → KnowledgeDocument                                                       |
| GET 或 POST /knowledge/document?documentId=…；兼容 /knowledge/documents/:id | 读取 → KnowledgeDocument；保存需 expectedHash、text，返回保存后的文档              |
| POST /knowledge/pins                                                        | KnowledgePinUpdate → 带 id 的 KnowledgePins                                        |
| POST /knowledge/history                                                     | KnowledgeHistoryRequest → KnowledgeHistoryResult，按 action 返回版本、回收项或文档 |

下表为 Electron renderer 经 preload 向主进程发起的异步调用。通道名统一加前缀 `workbench:`。主服务 handler 位于 [broker.ts](../../../packages/workbench-host/src/broker.ts)，Worker handler 位于 [remote-handlers.ts](../../../packages/workbench-host/src/remote-handlers.ts)。[preload 映射](../../../apps/desktop/src/preload.ts)、[本机桥类型](../../../packages/desktop-contracts/src/index.ts)和[远端桥类型](../../../packages/desktop-contracts/src/remotes.ts)给出完整签名。

| 操作         | 主服务通道后缀            | Worker 通道后缀                                           | 主服务参数 → 结果                                |
| ------------ | ------------------------- | --------------------------------------------------------- | ------------------------------------------------ |
| 列表         | knowledge-list            | remote-knowledge-list                                     | KnowledgeListInput 可省 → KnowledgeList          |
| 读取         | knowledge-document        | remote-knowledge-document                                 | id → KnowledgeDocument                           |
| 创建         | create-knowledge-document | create-remote-knowledge                                   | {id,text} → KnowledgeDocument                    |
| 保存         | save-knowledge-document   | save-remote-knowledge                                     | {id,expectedHash,text} → KnowledgeDocument       |
| 固定         | pin-knowledge-document    | pin-remote-knowledge                                      | KnowledgePinUpdate → KnowledgePins 与 id         |
| 版本与回收站 | knowledge-history         | remote-knowledge-history；mutate-remote-knowledge-history | KnowledgeHistoryRequest → KnowledgeHistoryResult |

Worker 查询使用 RemoteTarget 加查询参数、documentId 或 command；写入使用 RemoteRequest，按接口携带 document、documentId、pins 或 command，结果包在 RemoteMutationResult 中。远端回执与业务结果需分别处理。

## 改动后的验证入口

- 文件、命名空间、保存冲突及执行引用：[Server 集成测试](../../../apps/server/src/runtime/knowledge.test.ts)。
- Agent 读写范围、提案与工具：[工具测试](../../../apps/server/src/runtime/knowledge/tools.test.ts)；Worker 转发与真人答复：[远端运行时测试](../../../apps/server/src/runtime/remotes/runtime.test.ts)。
- 主端编辑和历史交互：[工作台测试](../../../apps/web/src/workbench/features/knowledge-page.test.tsx)；设备选择和远端状态：[Worker 页面测试](../../../apps/web/src/workbench/features/knowledge/remote-page.test.tsx)。
