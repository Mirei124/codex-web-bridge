# 通用 Cron 运行时

服务端的 `CronService` 管理计划、持久时间游标和运行身份；受控 `CronActionRegistry` 注册动作处理器，首个真实处理器是 `agent.message`。它复用已有会话与正常 Runtime 队列，不创建额外上下文、不绕过授权，也不提供任意脚本执行入口。

## 时间与触发

固定使用执行设备的 `Intl` 本地时区；客户端没有计划时区覆盖。API 返回设备时区供界面明确格式化。表达式使用精确固定的 cron-parser 5.10.4，支持 5/6 字段，当前拒绝随机 H 字段。新建计划只计算创建时间之后的第一次触发。

绝对 `nextDue` 持久保存，未来游标在重启时复用。到期或长期离线只补一次，下一次计算先从原游标推进，长缺口用最近候选快进并最多修正 8 次；不能推进时记录该计划诊断并停止其本次调度，不影响其他计划，也不进入无限循环。设备时区改变后重新计算未来游标，已有到期待补项仍保留。DST 按解析器实际行为处理，不宣称所有时区/历史规则下都不存在重复壁钟时刻。根侧独立脚本对 3 时区 × 4 表达式 × 4 春秋/长缺口窗口共 48 例与连续迭代核对通过，也验证 6 年秒级计划的单次快进。

同一计划最多一个已派发运行与一个未入队合并槽，SQLite partial UNIQUE 强制约束。计划动作与 revision 冻结在运行记录中。定时触发与手动触发共用事务入口：运行身份、合并项、时间游标、手动 requestId 映射一起提交。手动丢 ACK 后复用 requestId 只读原记录，不二次派发。合并覆盖时间取最大值，设备时间回拨不使它倒退。

## 生命周期与失败

仅在数据库锁/恢复、处理器注册和回环 API 监听成功后显式 start。计时器只是唤醒持久调度，不承担执行状态权威。关停先 seal，停止失败也不重新开启 Cron。

首个动作固定 executionId 先写 Cron 意图，再进入 Runtime 的 write-before-execute 链路。已存在执行按原身份只读核对；意外派发错误保留 unknown，不自动生成新身份。确知 dispatch 意图没有执行记录时，可以用同一身份派发。Runtime 自身最多 3 次安全重试，Cron 不额外叠加预算。明确失败自动暂停计划并保留合并槽，该终态与暂停同事务写入；重新启用不重试已失败运行。unknown 保持核对，不重放，也不假称原生已经停止。

禁用只阻止后续触发与未入队槽派发；已交 Runtime FIFO 的 queued/running 本轮继续。禁用期间不补新触发，启用从当时计算下一次并继续已有合并槽。编辑/删除有未完成项时返回 409；可以显式取消仅未入队合并槽再处理。编辑不能换绑定会话，内容 revision 与启停状态独立。删除使用墓碑保留运行历史和手动幂等映射。

显式应用退出与禁用不同，必须确认 owned 操作停止。确认未开始的 Cron queued 项，保存 cancelled 与 shutdownDeferred 标记同事务完成；下次就绪可恢复同一 executionId。恢复仅限 attempts=0、专用退出标记或恢复后的 paused 项；已启动取消、普通用户取消不会重放。核心的 resumeUnstarted 拒绝曾启动、尚未终止或仍占执行位的条目，不重置模型重试预算。

## 当前接口

沿用回环 token/Host/Origin 防护：

- `GET /cron/snapshot` 返回 `{ timezone, ready, plans, runs }`。
- `POST /cron/plans` 接受 `{ id, name, expression, action: { type: "agent.message", payload: { conversationId, input } } }`。
- `POST /cron/plans/:id/enabled` 接受 `{ enabled }`。
- `POST /cron/plans/:id/run` 接受固定 `{ requestId }`；禁用时要求先启用。
- `POST /cron/plans/:id/cancel-pending` 接受 `{ runId }`，仅取消该精确 ID 仍未入队的槽；旧目标返回 409，不影响后来出现的合并项。
- `POST /cron/plans/:id/edit` 接受 `{ expectedRevision, name, expression, input }`。
- `DELETE /cron/plans/:id` 仅允许无未完成项。

无长期云端调度、自动跨设备同步或模拟引擎成功。桌面入口通过 7 项具名 capability 接入，不暴露 token、任意 URL/IPC 或文件系统。计划页独立 feature/client；轮询仅页面活跃且服务就绪时开启，停止与重新挂载用 generation 隔离迟到响应。创建与手动触发分别保留固定 ID，ACK 未确认时显式核对原意图，不能盲目换 ID 重发。表单草稿跨页面保留。

## 验证

受控 fixture 不调用真实模型：核心 15 项，Cron 18 项与既有服务 33 项、存储新旧 7 项通过。覆盖严格 FIFO、创建绑定、明确就绪、退出未开始项恢复原身份、失败暂停、禁用保留槽、未知不重发、手动幂等、忙时编辑冲突、时区覆盖拒绝和认证。存储/服务已实际构建；独立 HTTP 验收结果如下。

根侧独立 HTTP 脚本 `/tmp/cwb-cron-http-smoke.mjs` 全部通过：共享 FIFO、暂停后已 queued 继续、合并槽启用才派发、手动固定 ID 幂等、忙编辑 409/空闲编辑与 stale409、删除保留历史、真实计时器触发、明确失败自动暂停、正常 SIGTERM0 后新进程同 executionId 恢复 attempts0 项。受控 Codex fixture 审计只有 1 次 thread/start，其余均 resume 同 nativeID/会话；独立 UTC 设备配置返回 UTC 且 09 点计划为 09Z。全部 owned 临时数据清理，未调用外部模型。initialize RPC 的明确错误按当前保守分类不自动安全重试；4 次总尝试预算由核心受控测试另行证明，Cron 不扩大适配器错误重试范围。

前端实施先执行 modern-web-guidance search，完整读取 forms、coordinate-global-events、efficient-background-processing，记录在 `/tmp/cwb-cron-web-guidance.md`。使用语义 form/label、服务器校验错误、显式 Intl 时区和离页清理；无需浏览器计算 cron 或引入时间 polyfill。以下真实 Electron 验收与 DOM 回归分别记录，未用 DOM 测试替代桌面验证。

桌面 capability 21 项测试与 build、完整 Web 82 项测试与 build 已通过；全仓格式与类型检查通过。客户端回归覆盖 StrictMode 迟到快照、手动丢 ACK 固定身份、创建丢 ACK 后保留原提交意图、提交期间继续编辑的草稿保留、离页草稿、空 Agent 入口、设备时区显示及 unknown 禁止忙编辑。恢复清除 shutdownDeferred 与重入 queued 同事务，回归验证恢复后用户主动取消仍未开始项不会被旧退出标记重放。

索引槽查询使用 SQLite state 过滤与既有 partial indexes，调度、触发、手动 ACK 核对与忙闲检查不再扫描累计运行历史；回归禁止调度调用全量历史查询。snapshot 历史分页不在本批范围。根侧 `/tmp/cwb-cron-cancel-after-resume-smoke.mjs` 再次验证恢复后被忙 Agent 阻挡的 attempts0 项：用户明确取消后旧退出标记已清，后续正常退出/启动仍 cancelled0、无 pending、无重放。

### 真实 Electron 独立验收

根侧使用隔离 profile、原生目录选择与受控引擎 fixture 验证，不调用外部模型：

- 原生选择目录、创建会话后绑定 Cron；创建草稿跨知识库页面保留；设备为 UTC 时显示 UTC，09 点计划的下次时间准确。
- 创建并启用、立即触发、再次触发合并、暂停、授权页拒绝本轮完成；合并项保持 pending。重新启用后合并项进入同一会话，之后暂停仍不取消已入队本轮；两次均 completed，重新加载后记录正确。初始化明确失败后计划自动显示“失败后暂停”。
- 精确取消旧槽 A 返回 409，新槽 B 保留；界面取消 B 成功，已 active 的 A 不受影响。
- 无效表达式 `0 9` 返回明确 400，按钮保持“创建并启用”，直接纠正后可成功创建。main 中空白名称的预校验以 wire400 返回，纠正后同样可创建。
- contextBridge 通过结构化 result 保留原生 409；错误在 renderer 内重建，不依赖跨世界复制 Error 自定义字段。
- HTTP 成功但原生 steering 返回 rejected 时保留可编辑草稿；unknown 时保留稿、阻止重复追加与发送。人工“不再重发此条，继续会话”清原稿与 UI 锁；前后 executions 均 5、unknown steering 均 1，没有新 RPC/执行，也未伪标成功或取消。随后拒绝 pending 请求，原回合正常结束。
- 最终浅色与深色 axe 均为 0 violations / 0 incomplete，截图均已人工视觉检查；归档文件名为 `assets/desktop-cron-light.png`、`assets/desktop-cron-dark.png`，已由主线程归档。

此次实机发现的跨 contextBridge 错误分类丢失、HTTP 成功结果误清稿均已修复，并在 `docs/developer/engineering-conventions.md` 记录；回归覆盖结构化 400 纠正流程、resolved rejected/unknown/sending 以及人工放弃不触发新执行。

最终通过应用退出按钮与原生确认正常退出，测试 launcher 返回 0，`runtime.lock` 已释放；自有测试 profile、fixture 与工作目录全部清理。截图与 Hypha 进度由主线程独立提交，本次收尾仅更新该实施记录。

## 2026-11-14 统一放行与远端管理

用户已确认手动启动服务后自动恢复、每秒最多放行一个、SSH 断连继续调度。
当前已完成托管自动恢复、动态 running/suspended 状态、原触发纯 GET 和设备计划页面；
本机复用同一单次放行规则。前文暂停/尚待细化描述保留为历史检查点，当前规则以
[SSH Cron 实现与验收](remote-cron.md)为准。暂停/失败计划不自动启用，unknown 不重放，
正常应用退出仍严格停止服务。部署与跨平台验证继续承接。
