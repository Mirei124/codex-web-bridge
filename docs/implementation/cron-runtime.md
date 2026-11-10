# 通用 Cron 运行时

服务端的 `CronService` 管理计划、持久时间游标和运行身份；受控 `CronActionRegistry` 注册动作处理器，首个真实处理器是 `agent.message`。它复用已有会话与正常 Runtime 队列，不创建额外上下文、不绕过授权，也不提供任意脚本执行入口。

## 时间与触发

固定使用执行设备的 `Intl` 本地时区；客户端没有计划时区覆盖。API 返回设备时区供界面明确格式化。表达式使用精确固定的 cron-parser 5.10.4，支持 5/6 字段，当前拒绝随机 H 字段。新建计划只计算创建时间之后的第一次触发。

绝对 `nextDue` 持久保存，未来游标在重启时复用。到期或长期离线只补一次，下一次计算先从原游标推进，长缺口用最近候选快进并最多修正 8 次；不能推进时停止调度而非无限循环。设备时区改变后重新计算未来游标，已有到期待补项仍保留。DST 按解析器实际行为处理，不宣称所有时区/历史规则下都不存在重复壁钟时刻。根侧独立脚本对 3 时区 × 4 表达式 × 4 春秋/长缺口窗口共 48 例与连续迭代核对通过，也验证 6 年秒级计划的单次快进。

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
- `POST /cron/plans/:id/cancel-pending` 不带 JSON 空请求体。
- `POST /cron/plans/:id/edit` 接受 `{ expectedRevision, name, expression, input }`。
- `DELETE /cron/plans/:id` 仅允许无未完成项。

无长期云端调度、自动跨设备同步或模拟引擎成功。桌面入口在独立后续检查点接入。

## 验证

受控 fixture 不调用真实模型：核心 15 项，Cron 与既有服务 47 项，存储新旧 7 项通过。覆盖严格 FIFO、创建绑定、明确就绪、退出未开始项恢复原身份、失败暂停、禁用保留槽、未知不重发、手动幂等、忙时编辑冲突、时区覆盖拒绝和认证。存储/服务已实际构建；真实 HTTP 独立验收另记结果。
