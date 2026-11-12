# 群工具与助理分派

2026-11-12：承接[群聊后端](group-chat.md)，用户授权继续受限群工具、助理分派与自动
50回合门禁。明确规则见[本日决定](../product/decisions-2026-11-12.md)。本批先后端与
真实原生工具验证，Electron群聊界面另接；不扩展为Agent创建/改配置等管理权限。

## 已确认交互

- 每群保存仅@/助理分派模式，模式修改影响下一条需要路由的新消息，不重排旧消息。
- 显式@优先；真人未@消息在助理模式交给所选助理。助理可直接回答或通过结构化工具
  分派；普通Agent回复不自动唤醒助理，后续协作通过群工具显式@。
- 自动触发的一次Agent回复计1回合，工具调用与同一执行安全重试不另计。到50暂停，
  明确继续再给50；真人新消息重置计数并解除上限暂停，不解除手动暂停。
- 已入队继续，未入队项保留；原Agent严格FIFO和单次原生审批不被群工具绕过。

## 串行检查点

1. 持久预算与暂停原因：区分manual/limit，按逻辑delivery admission预留本轮预算，
   同执行不重复扣。第50项自身能发出，其余新项阻塞。明确未发送可退回原epoch的预算；
   unknown不能回退。真人新消息和限额继续开启新epoch，旧执行不向新epoch重复扣或退款。
2. 受限工具与outbox：按执行attempt发临时cap，绑定群/成员/会话/执行/用途。cap仅传
   原生MCP私密header，主服务token不进模型。工具先持久落动作再答已记录，本机原子导入
   消息/路由，远端以固定SSH接口拉取/ACK；重复只读核对，不重复业务投递。
3. 助理路由：消息保存时冻结mode与所选助理，未@真人消息建立router用途的助理回复。
   直接final正常入群，分派必须调用结构化dispatch；不解析模型普通文本，也不提供阻塞wait。

每个完整检查点经相关回归后提交，本轮继续完成工具与路由真实纵向链路，不把仅有
内部预算基础宣称为全部自动协作可用。由子Agent串行编码，主Agent独立审查与验证。

## 工具边界

计划工具为roster、send_to_members、router专用dispatch和按requestId只读查receipt。
动作包含稳定requestId，同身份同内容只读，内容冲突拒绝。正文里的@不构成路由，不能
由模型传自由author/群/执行/epoch冒充身份，不允许把自己作为@目标；不提供wait。

执行完成、取消请求、unknown、attempt切换或服务重启撤销旧cap；落outbox前重新核对
当前live/running/attempt，避免HTTP解析期间状态变化。此前已经授权落盘的动作仍有效，
不假称目标Agent已开始或完成。私聊/cron不获得群能力，cap和主token不进入公开快照、
SQLite或模型消息。此为应用协议边界，不宣称同OS账户下的系统级隔离。

源epoch只作溯源，晚到Agent动作不触发真人重置。未入队目标统一使用当前群同一预算，
manual暂停下仍可接收/确认已入队者的outbox，不能派发新执行。远端工具不反连本机服务，
roster/purpose等由受控投递上下文固定，其hash纳入幂等身份。

内置静态Skill和MCP与用户选择的资源合并，保留资源版本冻结与脱敏；命名冲突明确失败，
不静默覆盖。工具listener只监听回环，属于执行设备服务生命周期；启动回滚、cap撤销、
显式停止和关闭连接均纳入验证，不增加公共账号服务或公网应用端口。

## 原生能力与协议验证

使用安装的Codex/Claude CLI和受控模型endpoint，先验证同轮加载内置Skill、普通资源MCP
与受限HTTP MCP；写fixture动作后撤销cap，第二次真实调用应拒绝且不产生第二次副作用。
协议版本按真实客户端协商和实际实现固定，不盲目echo任意版本，也不借此扩展OAuth登录。

官方[2025-11-25传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)
要求Origin校验，并建议本地仅回环监听与鉴权；无SSE可返回GET405。
[2026-07-28传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
改变了会话、初始化和元数据规则，不能仅沿用旧handler就宣称支持新版本。

验收覆盖稳定requestId、回执丢失、取消/旧cap、跨成员越权、坏roster/context、outbox导入
去重与ACK丢失、模式快照、两种暂停、50边界、旧epoch、同AgentFIFO及不同Agent独立执行。
子话题、Memory整理/额外背景注入、浏览器跨设备调用均不在本批。
