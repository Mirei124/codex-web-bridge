# 群聊与助理协作实施

> 本文保留早期实现与验收记录。新开发请遵循[群协作专项规格](../product/2026-11-24-group-collaboration.md)，尤其是背景超限、重新入群和可选汇总。

2026-11-12：用户授权继续群聊与助理协作，并确认独立成员群会话、补齐未接收群消息、
本机协调和暂停后续分派。依据见 [本日决定](../product/decisions-2026-11-12.md)。
本文件管理本批计划与验证，不将旧 Demo 或未接通接口视为真实能力。

## 范围和顺序

1. 持久群账本、本机成员独立会话、真人显式 @、真实执行回复和固定 HTTP 接口。
2. 跨设备成员投递与只读状态核对，依托已确认 SSH 回环转发与实例绑定，不开放公网 API。
3. 受限群工具与助理分派，显式 @ 优先；自动交流50回合暂停，真人新消息重置计数。
4. Electron 窄桥与中央群聊页，真实审批、取消、暂停与恢复状态。

每个完整检查点经相关回归和独立验收后提交；子 Agent 串行实际编码，主 Agent 负责
需求、设计审查与独立验证。下一检查点不以此文件提前承诺支持。

## 关键边界

- 群成员固定关联设备、Agent 和专用会话；会话仍固定 Agent，Agent 仍固定引擎。
- 投递群原始消息，不读私聊、不做摘要、Memory 整理或跨会话额外背景注入。
- 群消息、路由和执行身份写前持久化；未知结果只读核对，不能重新创建执行或盲重发。
- 同一 Agent 的群聊、私聊、cron 共用既有 FIFO，审批等待期间仍严格占位。
- 从已持久执行状态重建群投影；观察者只负责唤醒，不承担可靠持久事务。
- 暂停后未入队项不得继续分派，已入队项继续。执行取消与暂停分开并严格确认。
- Agent 工具能力限定到群、成员、执行和 attempt，不向模型提供本机服务 token、通用
  HTTP 或任意远端地址；消息回执不能冒充目标 Agent 已完成。
- 跨设备连接未知或离线明确展示，不自动启动远端或替换执行设备。
- 本版不做子话题、浏览器跨设备调用；Agent 创建/改配置等管理工具另待授权范围实现。

## 验收计划

独立临时数据库/服务、真实 Codex/Claude CLI 和受控模型 endpoint 验证：群与私聊原生
身份隔离、未接收消息顺序补齐、同 Agent FIFO、重复请求幂等、失败与未知不重复投递、
暂停线性化、崩溃恢复核对、跨设备实例与成员权限、50回合门禁和人工恢复。
桌面阶段按实际能力测试浅深主题、键盘/中文输入和原生生命周期，清理 owned 测试资源。

## 首检查点：本机显式 @ 服务

`9d9dbc9` 完成共享群契约、SQLite 群账本、本机成员独立专用会话、真人显式 @ 投递和
真实执行回复。当前能力明确为 localMentions=true、automaticRouting/crossDevice/memberTools=false；
本检查点没有 Electron 群聊页，不把此项视为全部群聊功能已完成。

固定 API：

| 路径                        | 行为                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------- |
| GET `/groups`               | 群列表                                                                              |
| POST `/groups`              | `{id,name,members:[{id,agentId,conversationId,cwd}]}` 创建群与全新成员会话，返回201 |
| GET `/groups/:id/snapshot`  | 群、成员、消息、投递状态及实际能力                                                  |
| POST `/groups/:id/messages` | `{id,text,mentions:[memberIds]}` 保存真人消息并创建投递，返回200                    |
| POST `/groups/:id/paused`   | `{expectedRevision,paused}` 版本检查后暂停/恢复后续派发                             |

群创建和消息 ID 重复时内容必须相同，冲突409；HTTP 额外字段在 AJV 剔除之前明确拒绝，
不允许伪造 author/device、成员回复或跨群 @。一次创建最多20成员；工作目录为本机已有
绝对目录，不复用已有个人会话。普通执行/插话入口拒绝群专用会话，不能绕过群账本。

每条 @ 保留独立 triggerMessageId、deliveryId 和 executionId。每成员最多一条已物化
投递，剩余意图保持 pending；不套用 cron 合并规则。冻结输入为 `(completedThrough, triggerSequence]`
的群原始消息，按序排列并过滤该成员自己的回复。input 明确本次触发消息 ID，超过1MB
明确 failed，不静默截断或摘要。成员自己的回复不会重复作为新输入；并发期间新增消息
不会被完成游标越过。

`completedThrough` 只在成功完成时推进，并非原生消费确认。失败/取消后的新 @ 可能再次
携带此前未确认范围，输入注明稳定消息 ID；不会自动重放旧执行。unknown 阻止该成员
后续派发，只读核对原 executionId；已入队执行重启为 paused 时同样要求核对，不自行恢复。
从未入队 pending 可在本机服务就绪且群未暂停时继续派发，使用原固定身份。

消息和投递同事务保存；投递 admission 与 Runtime queued 记录同事务保存。既有存储
事务增加内部 SAVEPOINT，外层仍 BEGIN IMMEDIATE；失败回滚整个组。数据库提交后先
投影 core FIFO，再通知观察者，防同步订阅回调插队。定时只读检查已持久执行状态，
不靠观察者维持群账本。后台异常封闭群派发并使服务 unhealthy，保留读取和严格退出；
托管远端显式 groupCoordinator=false，拒绝群协调写入，不接受后永不执行。

### 独立验收

子 Agent 检查：运行时相关166项（含群服务10项）、完整存储16项（含群事务2项）通过，
覆盖消息/暂停/未知、observer重入 FIFO、存储失败回滚/后台故障封写、作者伪造和托管
远端协调拒绝。依赖与服务构建、全仓类型/格式和提交 hook 均通过。

主 Agent 使用临时 HOME/工作目录/本机服务、真实 Codex 0.166.0 与 Claude Code 2.1.321、
SDK0.3.321 和受控回环模型，独立完成11组 HTTP/SQLite/原生请求验收，全部通过：

- 创建专用成员会话；群创建/消息重复身份只读，内容冲突拒绝。
- 复用个人会话、普通接口直发群会话、跨群 @ 均拒绝。
- 未 @ 消息不触发模型；随后分别 @ Codex/Claude，两引擎实际请求都收到此前群消息，
  不包含同 Agent 个人会话的输入。
- 暂停期间连续两次 @ 不派发；恢复后分别对应两次触发，不吞并。再暂停不影响已经
  活动的第一项完成，尚未入队的第二项继续保留。
- 同 Agent 私聊执行占位时，群执行实际进入其 FIFO queued；暂停群后释放私聊，
  已入队群执行仍正常完成，证明暂停没有撤回队列项。
- 新群输入排除成员自己的旧回复；SQLite 证实个人和群会话 native ID 不同。
- 相同数据重启保留群暂停、未入队意图和两引擎原生身份；没有新增模型请求。
  明确恢复后原 pending 执行完成。
- 正常退出为0，owned 服务、模型 endpoint 与临时数据全部清理。

独立脚本首轮曾误把既有 `/executions` 的202当成201；第二轮 fixture 在模型请求尚未到达
时提前释放 hold，测试等待超时。两项均修正验收脚本后完整重跑，不是产品修复，也不以
失败轮次作为能力证据。没有使用用户真实配置、凭据或外部模型。

## 首检查点后的计划（历史）

本机群聊基础已验证；跨设备成员、受限 @ 工具、助理分派、自动50回合门禁，以及
Electron 窄桥/群聊页仍待实现。群编辑/成员变更、删除和历史分页本批未接入；当前快照
读取全部群记录，暂不宣称大历史性能。Memory 整理/额外上下文注入仍后置，子话题不做。

## 跨设备成员检查点计划

用户继续授权，并询问是否需要新设备。当前先用隔离 SSH 服务、真实回环转发、独立
本机/远端数据和真实 CLI 调试；真实主机的网络、系统路径、权限与部署另做实际验收，
不将受控 SSH fixture 视为真实设备部署完成。本批仅跨设备显式 @，不接群工具/分派/UI。

- 本机持久 coordinatorId，执行设备持久 dataId，正常服务重启不改变；每次 runtime
  instanceId 仍绑定当前连接/请求。新实例只读比对既有 worker binding 和 dataId 后继续，
  缺失或不符不自动重建、切换身份或重放。
- 允许先创建空群，再以具名 remote-members 操作登记远端成员。先保存固定 setup 身份，
  通过已有 SSH/目录选择凭据调用固定 worker binding API；未知只读查原 binding，
  明确拒绝才允许用户重新选择目录重试。
- 远端 worker 独立于 GroupService 协调器，仅保存所属 binding 与投递 receipt，并向原
  Agent FIFO 入队。禁止普通执行/插话接口绕过专用会话；不向模型暴露全局 token，
  不添加通用 HTTP、反向公网入口或自动远端启停。
- 每条远端投递在本机冻结身份和输入；远端 receipt 与 queued 执行同事务保存。接收
  owner/group/member/Agent/conversation/dataId/inputHash/executionId 全部吻合才确认；
  回执丢失只查原 receipt。离线或 busy 且尚未发送时保持阻塞，不能误报已执行或全局故障。
- 暂停先同步落盘，再等待已经发出的 admission 收尾；暂停后未发项不能开始新提交，
  已入队继续。关停先封群派发并等待在途 admission，再严格停止所管理远端。
- 成员与会话唯一性按设备作用域区分，不为远端 Agent 伪造本机 Agent；迁移保留此前
  本机群数据。旧本机回归、同数据重启与新数据误连需分别验证。

远端专用固定接口计划为 `/group-workers/bindings` 及其单 binding/delivery 查询和提交；
本机通过已有实例绑定转发调用，远端 GroupService 仍禁止协调群聊。

## 跨设备成员后端与独立验收

`f5070f6` 完成显式 @ 跨设备成员后端。沿用本机协调器，远端 GroupService 仍禁止
协调群聊；独立 worker 只管理专用会话与执行回执，复用执行设备 Agent 的原串行队列。
当前支持空群再登记远端成员；自动分派、群工具和 Electron 群聊页仍未接入。

新增接口：

| 接口                                                                              | 行为                                                                                               |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| POST `/groups/:id/remote-members`                                                 | `{id,hostId,instanceId,agentId,conversationId,selectionId}` 保存 setup 意图并登记，返回200成员状态 |
| POST `/groups/:id/members/:memberId/reconcile`                                    | 空 body，显式只读核对成员绑定，不重建                                                              |
| POST `/group-workers/bindings`                                                    | 执行设备创建固定协调器/群/成员/Agent/专用会话绑定，返回201                                         |
| GET `/group-workers/bindings/:bindingId?coordinatorId=...`                        | 读取并验证持久绑定                                                                                 |
| POST `/group-workers/bindings/:bindingId/deliveries`                              | 固定投递/执行ID及输入，原子保存 receipt 与 Runtime queued，返回202                                 |
| GET `/group-workers/bindings/:bindingId/deliveries/:deliveryId?coordinatorId=...` | 读取 receipt 和实际执行状态，不返回原始输入                                                        |

worker 全部接口要求当前 `x-cwb-runtime-instance`；本机通过既有 pinned SSH 回环转发与
固定动作映射访问，不开放通用 URL/method/path，也不把服务 token 给模型。
setup 明确拒绝后可重新选择目录；unknown setup 只能 GET 核对，不能换 requestId 重建。
无 pending 消息时，可用具名 reconcile 读回；active/unknown 投递重连后由后台只读核对。

协调器/执行设备 identity 在启动时持久初始化，核对只 SELECT，不在 GET 中补建。
验证 binding 的 owner/group/member/Agent/conversation/cwd/dataId 和实际会话归属，
验证 receipt 的 inputHash/executionId/status/attempts 等。正常服务新实例可在显式连接后
核对相同持久数据继续；新空目录或错误 identity 阻塞，不能默默改绑。worker 专用会话
拒绝普通发送、插话和目录切换；本批未提供群成员专用目录更新入口。

成员唯一性按设备区分，不为远端 Agent 建本机假记录；保留原本机成员/投递的事务迁移，
fresh 与 migrated schema 一致。调度按设备公平轮转，单次 HTTP 串行不等同模型执行串行；
A长期运行或unknown不饿死同设备其他Agent。每成员只派发head，暂停的多条@仍分别响应。
已核定未发送、无journal的控制拒绝可保持pending；旧active/unknown读失败仍unknown，
不能因为缺少本机journal就重新POST。

暂停先同步落盘，仅等待本群已在途 admission；无关群与只读核对不阻塞暂停。退出先seal
群派发并等所有flight，再严格停止所管理远端。等待旧flight期间迟到的reconcile也不能
在seal之后打开新IO。关闭或暂停不会把仍运行的远端项伪装成已停止。

### 验证结果

子 Agent 完整运行时相关179项（27文件，含群服务21、协议1、远端动作6）、存储18项
及依赖/服务构建、全仓类型/格式和commit hook通过。覆盖新旧schema迁移、原子receipt、
坏回执、只读identity、暂停/deferred preSend、seal重入与同设备公平性。

主 Agent 独立使用隔离SSH服务、真实TCP回环转发、独立本机/远端HOME与数据目录、
真实Codex0.166.0、Claude Code2.1.321/SDK0.3.321和受控模型 endpoint 完成14组，均通过：

- 远端独占成员的群，目录含中文/空格/引号，实际Codex请求与群回复完成。
- 实际worker POST已应用后丢掉TCP响应，显示unknown；显式重连只读查到唯一完成项，
  不重复POST或模型请求。
- 离线保存新消息不自动SSH认证/启动/发送；显式连接后投递原pending。
- 同远端Agent的私聊占位时群消息进入原FIFO；群暂停后已入队群消息继续完成。
- 明确停止/重启远端后instance改变、dataId/binding/native会话保持，核对后继续投递。
- 相同本机数据重启保留coordinator身份，原远端群会话继续；没有恢复前新增模型请求。
- 创建worker binding实际成功但响应丢失，显式GET找回；不重建原生会话。
- 远端Claude通过同worker协议实际回复；两个引擎均使用原生CLI。
- 本机与远端Agent ID相同可同群登记，设备作用域没有碰撞。
- SSH层HTTP记录证实丢回执没有额外worker POST；本机journal仍unknown，只存hash/ref，
  无测试SSH密码或供应商Key。
- 同设备Codex模型响应持续hold时，Claude仍独立完成群回复；之后释放Codex正常完成。
- 停止远端后把自建dataDir换成空目录再启动，旧群不自动建绑定或投递；随后恢复原数据，
  原native身份仍在。
- 最终本机正常退出0，确认停止所管理远端，owned服务/模型/SSH及临时数据全部清理。

上述14项按脚本断言分组；部分列表合并相关断言。首次SSH脚本把成员登记200误写成201，
到ready绑定时停止断言；修正验收预期后完整重跑通过，该轮不是产品缺陷或能力证据。
原本机真实双CLI的11组也在本次dist再次全部通过。当前仍是受控环境，不扩大为真实物理
设备的部署/网络/系统权限或安装包验收。新设备暂非开发前提，真实设备验收后续安排。

下一步为受限群工具、助理分派与50回合门禁，再接Electron窄桥/中央群聊页。子话题、
跨设备浏览器和额外Memory注入继续遵循本版范围。

2026-11-12后续：受限群工具、助理分派与自动50回合门禁后端已完成，实际双CLI及SSH
验证见[群工具与助理分派](group-collaboration.md)。本页前述“下一步”描述各历史检查点
当时状态；当前下一步为Electron群聊窄桥/中央页面与桌面验收。
