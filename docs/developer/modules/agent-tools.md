# Agent 内置工具

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/server/src/runtime/knowledge/tools.ts`, `apps/server/src/runtime/agent-memory.ts`, `apps/server/src/runtime/cron/tools.ts`, `apps/server/src/runtime/groups/tools.ts`, `apps/server/src/runtime/groups/publication.ts`, `packages/storage/src/groups.ts`, `apps/server/src/runtime/browser/tools.ts`, `packages/runtime-core/src/browser-commands.ts`
>
> 历史记录：[知识库搜索](../archive/implementation/2026-12-09-knowledge-agent-search.md)、[知识库写入](../archive/implementation/2026-12-09-knowledge-agent-writes.md)、[记忆](../archive/implementation/2026-12-10-agent-memory.md)

## 工具清单

两引擎在[同一组装点](../../../apps/server/src/runtime/service.ts)取得相同的应用 MCP 服务。下表列出服务内名称，不假定引擎展示的前缀。Codex 走[线程配置与就绪核对](../../../packages/codex-runtime/src/local-codex.ts)，Claude 走[受控配置文件](../../../packages/claude-runtime/src/mcp.ts)与[启动核对](../../../packages/claude-runtime/src/local-claude.ts)。外部 Skill、用户自选 MCP 和引擎自带工具由各自提供者定义。工具只针对实际执行设备、Agent、会话和当前尝试授权，切换查看端不会让浏览器或文件转到查看端。

### cwb_internal_knowledge

[注册与分派](../../../apps/server/src/runtime/knowledge/tools.ts)同时提供知识库、记忆和计划工具。声明中出现写工具不等于这轮获得写资格。[知识库写入资格](../../../apps/server/src/runtime/knowledge/authorization.ts)要求本轮是有正文的真人消息，无其他来源且不对应计划执行。记忆另有更严格的私聊限制。缺参、权限不足、版本冲突或来源错误按工具错误处理。

| 工具                                                                       | 输入和范围                                                                                                                                                                                                                                                                                                                  | 成功结果和核对方式                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [search、read](../../../apps/server/src/runtime/knowledge/agent-search.ts) | search 传 pattern，可选 literal、ignoreCase、wholeWord、glob。read 传相对 path，可选 startLine、endLine。scope 默认 pinned，Agent 可按任务选择 all 读取本设备其他文档，读取未固定命中时沿用 all                                                                                                                             | 搜索返回命中路径与行号，读取返回分段正文、版本与固定信息。按 nextLine 续读，禁止用截断预览覆盖全文                                                                                                                                                                    |
| [history](../../../apps/server/src/runtime/knowledge/agent-write.ts)       | action 为 versions、version、trash，当前文档传 key 或 path，二者同传必须相符，预览指定版本另传 version。回收站文档传 key。按实际固定范围判断，显式 scope=all 可查询本设备未固定文档。trash 只接受 action 与可选 scope                                                                                                       | 版本和回收站列表最多 100 条，单版正文最多 28000 个 UTF-16 码元，检查 truncated。没有清理历史工具                                                                                                                                                                      |
| write、write_status                                                        | write 传 action 和 intent（explicit、project、explicit_shared）。create 用 path、text，update 用 path、expectedVersion 和完整 text，move 用 destination，delete 用原路径，pin 指定 projectIds、agentIds、global，restore 用 key、expectedVersion 和目标 version，可选 destination、pins。原文档的修改需核对 expectedVersion | 返回文档、固定信息或操作结果。项目内仅 update 共享文档有歧义时传不同的 copyPath 和稳定的 UUIDv4 requestId 发起真人选择，按原 requestId 调 write_status。它只核对共享提案，不能核对所有直接写入。移动、删除、改固定范围或恢复共享原件要先明确取得 explicit_shared 授权 |
| [remember](../../../apps/server/src/runtime/agent-memory.ts)               | 启用长期记忆的普通真人私聊，有正文才提供。传稳定 key 与单行 conclusion。启用主动整理时另标明 source，主动为 proactive，明确交办为 explicit。旧请求省略来源按交办处理                                                                                                                                                        | 返回 saved 或 unchanged。主动更正复用原键；可在 [Agent 详情](agent.md)逐条撤销，保留上一版                                                                                                                                                                            |
| [cron_list](../../../apps/server/src/runtime/cron/tools.ts)                | 可选 scope、conversationId。默认当前会话。普通私聊可指定同一 Agent 的其他普通会话，群内默认限当前群同一成员。all 仍限本设备同一 Agent                                                                                                                                                                                       | 返回计划与执行设备时区                                                                                                                                                                                                                                                |
| cron_create                                                                | id、name，时间 expression 或 localAt 二选一，动作 input 或 bash 二选一。可选 scope、conversationId，默认本会话。Bash 新建另传 proposalId；bash 含 command，可设 timeoutSeconds、retries、failure、notify                                                                                                                    | 返回计划或待审批的 Bash 提案，不覆盖同 ID 的其他计划。完整的原始消息创建请求可原样重试                                                                                                                                                                                |
| cron_edit                                                                  | id、expectedRevision（取 cron_list 的 revision），名称、时间或动作至少改变一项。不能改变会话。变更 Bash 命令、时间或改为 Bash 需 proposalId                                                                                                                                                                                 | 原版本已变更或计划不存在时拒绝编辑，不新建。需要审批的变更获批前不生效                                                                                                                                                                                                |
| cron_save                                                                  | 兼容旧入口，沿用原有新建、编辑、重复请求与审批条件。新调用优先使用 cron_create 或 cron_edit                                                                                                                                                                                                                                 | 计划或提案，Bash 不能由 Agent 自行批准                                                                                                                                                                                                                                |
| cron_set_state、cron_copy、cron_proposal_status                            | set_state 传 id、state（pause、resume、delete）和可选 scope。copy 传 sourceId、新 id，仅复制同群同成员换目录后冻结的旧计划。新建或复制 Bash、修改命令或时间要用 proposalId，查询提案用 id                                                                                                                                   | 状态变更、计划副本或原提案状态。Bash 副本需重新批准                                                                                                                                                                                                                   |

### cwb_internal_group

仅有[群投递工具上下文](../../../apps/server/src/runtime/groups/tools.ts)的任务注册，Worker 使用所属绑定。成员身份来自本轮上下文。逐个点名或分派时指定 1 至 20 个不重复的其他成员。正文须非空且不超过 64000 个 UTF-8 字节。worker-recorded 仅表示 Worker 落账，published 仅表示已发布。明确 rejected 时更正后使用新 ID。结果未知时查询 receipt，或者原 ID 原内容核对，不得换 ID 重发。

| 工具              | 输入和范围                                                                             | 成功结果和核对方式                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| roster、receipt   | roster 不传参数，receipt 传 requestId                                                  | 本轮成员和路由信息、原请求回执或 recorded 为 false                                                                    |
| fetch_attachments | 仅本轮有取回权限时提供，`attachmentIds` 传清单中的 1 至 36 个不同标识                  | 返回执行设备上的路径。单次合计最多 100 MiB，不能传其他群、设备或任意路径。详见[群资料](group.md#群知识引用与只读回执) |
| dispatch          | 仅路由轮，requestId、memberIds，可选 summarize                                         | 确认一次分派，重复请求核对原记录，不能换内容或另发一轮分派                                                            |
| send_to_members   | 总结轮不提供。requestId、text，逐个点名用 memberIds，助理可用 all，可选 quoteMessageId | 定向发言回执。发送内容或成员不合法时拒绝                                                                              |
| history           | 有历史能力时提供，可传 from、through、keyword、cursor（sequence、offset）              | 分页读取公开消息，Worker 按绑定转发。按原条件续读，带 keyword 时 offset 必须为零。与知识库同名，命名空间不同          |

群助理可以用 `send_to_members` 发送[全员提及](group.md#全员提及)。`all` 只能传 `true` 或省略。全员时可省略 `memberIds`，回执的 `all: true` 表示全员意图，`memberIds` 只记录额外点名，不是最终投递清单。助理本人不接收这条投递。普通成员仍须传具体成员标识。`dispatch` 继续用于转交原始请求，不接受 `all`。

### cwb_internal_browser

[浏览器工具](../../../apps/server/src/runtime/browser/tools.ts)要求当前执行设备有可接续的浏览器宿主，排除群 Worker 绑定。按实际尝试检查提供端是否仍在、执行是否有效。无宿主时不提供浏览器功能。

- status 不传参数，receipt 用 requestId，只读状态和回执，不认领页面。先用 snapshot 认领，再申请接管。unknown 或 resultAvailable 为 false 不代表操作未执行。操作结果未知时只核对原请求，不换 ID 重放，按 needsHumanReview 提示处理。
- [页面命令](../../../packages/runtime-core/src/browser-commands.ts)均传 requestId。snapshot 获取页面、引用和 snapshotId，screenshot 获取 image/png 图像，tabs_list 获取标签。tabs_create、navigate 传 url，tabs_select、tabs_close 传 tabId。
- click 和 fill 传 ref 与 snapshotId，fill 另传 text，允许空串和前导减号，不允许 NUL，最多 32768 个 UTF-16 码元。press 传 key，scroll 传 direction 和 pixels。旧页面引用不能复用。request_takeover 传 requestId 和 reason，交给用户后等待归还。

[浏览器结果](../../../apps/server/src/runtime/browser/tool-commands.ts)用 state 表示命令状态，成功时可带 data 或 snapshotId。群聊和浏览器的 receipt 分属不同服务，请求 ID 和结果不能混用。群工具使用独立的 HTTP 入口，知识库和浏览器使用 [LocalMcpHttp](../../../apps/server/src/runtime/local-mcp-http.ts)，不能假定取消通知在三者中的效果完全相同。

## 校验与失败

工具声明列出可用字段和基本格式。涉及多个字段、当前版本、会话身份和目标成员的条件由执行服务最终核对。错误只指出相关字段和限制，不能用错误提示判断其他会话的内容。知识库的 key、version、expectedVersion 与共享更新 requestId 使用小写 UUIDv4。共享更新的 requestId 和 copyPath 必须成对提交。群消息查询要求 from 不晚于 through。浏览器 url 只接收不含内嵌账号凭据的 HTTP(S) 地址；requestId 为 1 至 100 个英文字母、数字、下划线或减号，接管理由必须非空白且不超过 1000 个字符。

## 复核入口

用 [MCP 真实回环请求](../../../apps/server/src/runtime/knowledge/tools.test.ts)检查工具发现、凭据失效、读写权限和计划审批。群成员和协调端见[群工具测试](../../../apps/server/src/runtime/groups/service.test.ts)和[远端测试](../../../apps/server/src/runtime/remotes/runtime.test.ts)。浏览器的接管、回执和未知结果见[浏览器契约](browser.md)。应用工具验证与外部模型是否主动选择该工具是两项独立测试，见 [R25](../requirements/R25.md)。
