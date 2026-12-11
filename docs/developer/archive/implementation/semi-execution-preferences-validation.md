# 会话执行偏好 E1/E2 验证

状态：E1契约、ledger、service、主/远端固定路由已实现；root已独立重跑共享/存储、首发/title、主/远端HTTP与broker相关回归，E1整体记录由root处理。E2 effective启动快照已实现，root已独立验证E2相关20项；完整Server68文件422测试通过，待最终提交/验收记录。E3菜单未分配。

## E1 实现边界

Conversation.executionPreferences完整保存revision/model/reasoningEffort。缺省为revision0双null；首发初值revision0，初值写入原createConversationStart事务及历史request/resolved proof。普通send不扩字段；HTTP `/executions`在AJV前拒绝model/effort等额外字段，不静默剥除。

独立POST `/conversation-execution-preferences`只收完整五字段意图；GET `/conversations/:id/execution-preferences`读当前值、GET `/conversation-execution-preferences/:id`读原receipt。相同id同proof只返当时applied，不重写conversation/event/revision；不同proof/CAS冲突409。参数400、群专属ownership409、Claude非null effort422不poison Server；实际存储异常仍fault。core projection同步新偏好，人工/自动title与目录更新不覆盖。

固定DesktopBridge/operations/broker/preload/renderer unwrap同步六个主远端方法，不提供任意URL、Agent/engine/provider/credentials写入。host feature API client继承原transport，GET无body。remote journal仅原意图hash/元数据，不留model/正文；固定requestId等于设置id。ACK未知仍沿原连接fence，需显式连接后只读原receipt核对host/instance/action/intent hash；not_found不解除unknown，foreign proof拒绝，不自动重放。首发initial偏好有nested白名单，历史resolved初值与后来current值分离。

冻结大文件相对此批父提交：api.ts净减63行、api-client.ts净减26行、remotes/service.ts净减4行；service.ts上一小批净减105行，本批未增加。行为位于独立feature模块。

## 可复跑检查与结果

在仓库根使用已安装Vitest；HTTP测试需要环境允许127.0.0.1监听。真实worker HTTP配合受控SSH管理响应，只代表HTTP routing验证，不声称真实SSH或原生模型成功。

- `node node_modules/vitest/vitest.mjs run packages/storage/src --maxWorkers=1`：30通过（E1a），共享契约新增3项包含严格历史receipt校验。
- `node node_modules/vitest/vitest.mjs run apps/server/src/runtime/conversation-start.test.ts apps/server/src/runtime/conversation-titles.test.ts apps/server/src/runtime/remotes/runtime.test.ts --maxWorkers=1`：当前分别8/12/30。首发原proof/初值回滚、CAS后健康与正确revision、group隔离、目录/人工自动title保留、主/远端实际TCP未知字段拒绝；remote unknown只读hash核对、错host/instance/action/foreign proof拒绝、not_found保留、原POST不重放。实际HTTP验证Claude effort422，model+null effort可保存；未启动Claude原生turn。
- `node node_modules/vitest/vitest.mjs run packages/workbench-host/src apps/desktop/src/remote-conversation-policy.test.ts apps/desktop/src/runtime-host.test.ts packages/runtime-core/src/execution-preferences.test.ts --maxWorkers=1`：host12、desktop18、core3通过。broker完整组合、身份与未知字段、固定路径/GET无body、普通send拒绝选项。
- Web目录 `node ../../node_modules/vitest/vitest.mjs run src/workbench/desktop-bridge.test.ts src/dashboard/bridge.test.ts --maxWorkers=1`：11通过。仅扩安全wire/unwrap，不改生产菜单。
- Runtime-core/contracts/workbench-host构建、Server/Web/Desktop类型检查通过；提交hook执行全仓format及13workspace类型检查。

## E2 有效启动快照与实际适配门禁

首次startDurable最终同步读取最新偏好+最新profile，保存configuration reference及credential-free effectivePreferences（最终model、effort策略、偏好revision）后才启动adapter。普通send/queued记录不提前冻结；同Agent两个会话仍原FIFO，各自偏好独立。既有启动记录缺effective快照拒绝推测/重放，不增加旧版执行兼容。

独立effective模块只返回内存profile拷贝，原id/revision/authentication不变；Codex prepareOwnedHome/launch/inspection、Claude已有model通路均取相同execution视图。明确engine-default移除profile显式effort；null继承在首次启动解析成当时profile显式值或默认策略。已开始retry用旧profile reference+原effective+resolved具体effort，不读新菜单/profile，不增加重试预算。目录/标题更新保留conversation当前偏好。

startDurable抽到独立execution-runner.ts，原browser/group资源准备、输出redaction、cancel严格收尾、unknown、title completion及释放顺序保留；service.ts本批净减145行，不在冻结大文件叠加新行为。

相关验证可复跑：

`node node_modules/vitest/vitest.mjs run apps/server/src/runtime/execution-preferences apps/server/src/runtime/engine-configuration/runtime.test.ts apps/server/src/runtime/claude-service.test.ts --maxWorkers=1`

共5文件20项通过，root已独立重跑相同范围：

- 新实际Stdio RPC5：原有app-server.mjs fixture记录每次启动RPC；profile high+明确engine-default取catalog medium。保存resolved前audit无thread/start、thread/resume或turn/start；首次resolved仅持久化一次，safe retry仍medium且第二次无model/list。持久写失败零thread/turn且fault；未发现默认时要求手选/零turn；目录外model+显式minimal真实turn可达且无目录查询；null继承profile low而非catalog medium。无新目录探测进程。
- config/runtime7含两同Agent会话FIFO：A运行时B queued尚无effective，之后改B菜单/profile，B启动取custom/B+minimal+profile revision2/new auth；开始后再改菜单/profile，safe retry仍原组合/原auth，profile本身未被custom model覆写，owned home取本轮model。目录切换仍保留最新会话偏好。
- recovery1：仅种入持久中断记录，无原生执行；重开后queued→paused、running/retrying→unknown。保存新菜单不改原有效快照、不清Agent fence、不启动/重放。
- pure effective2：继承/明确默认区别、原profile身份/auth不变、缺失已开始快照拒绝、Claude非null effort明确拒绝。
- Claude service5含已有SDK路径实测：合法目录外ID通过真实argv `--model=claude-custom-explicit` 到fixture CLI，effective model正确、原profile不改；非法斜杠格式显示既有Invalid Claude model且不降级，audit不变证明零新增CLI。

Claude新增测试初稿有两次断言修正：先使用了原有Claude安全格式不允许的斜杠ID，改用合法目录外ID；随后误以为SDK拆分两个argv，实际SDK0.3.321通过单个`--model=value`传递，按真实audit/已安装SDK源码修正断言。这两次是测试fixture/断言修正，没有借机放宽生产model格式或改SDK通路。E3后续提示/保存前校验须复用现有引擎格式。

完整Server suite：`node node_modules/vitest/vitest.mjs run apps/server/src --maxWorkers=1`：68文件422测试全通过（74秒），包含browser continuations13、browser API12、groups33、group browser5、service37、shutdown3等释放/cancel/unknown/title边界。Server额外noUnusedLocals/noUnusedParameters检查通过。本批不重复完整Web，不把控制fixture当真实供应商模型/真实SSH验收，不改E3生产菜单。

## E3a 客户端/首发 proof 基础（UI未接）

独立固定origin ExecutionPreferencesClient/registry保留候选、编辑baseline、当前值、原pending及历史receipt，未读取前禁止Apply。CAS冲突保候选，显式rebase才建新请求；not_found/current/SSE不解锁unknown；write期间代变即使迟到本地409仍保留原proof。accepted revision1遇已知current revision2只清原pending，不回填旧current，明确原请求已保存且当前又变化。来源离线/切换立即释放busy，旧origin client留存；可见归档与readonly入口由E3b接UI。

QuickClient缓存各instance草稿/原proof，未知写不随切换丢失；initialExecutionPreferences有专门结构比较，缺省与显式双null不同。首发后/unknown禁止改原选项；remote adapter在恢复redacted input/cwd前先核对initial结构。DevicesClient按host/instance缓存QuickAdapter；picker回调在hidden/unmount清除，重新显示后绑定当前view，不把旧UI闭包当长期所有者。

Claude model格式抽共享helper，与既有native/profile规则一致。E3a把非法格式前移到保存/首发前422，不启动CLI、不增加execution；原E2测试对应改为更早拒绝（E2当时的execution-failed证据属于0e5f32b历史）。Codex不套profile导入regex，继续支持目录外ID与slash。前端相关22项、模型/Server相关28项与Web类型检查绿；root独立客户端17+helper/API/Claude14通过。生产Popover/发送gate/旧scope可见入口与真实Dashboard验收仍待E3b，不声称E3完成。

## E3b 菜单与生产接线 checkpoint（root独立验收完成）

普通会话与 Quick 首发发送按钮左侧接共享 Semi Popover。完整候选独立 Apply；普通会话只保存设置，Quick 仅更新将随原首发事务提交的组合，不触发外层 composer submit。Claude 使用既有安全 model 格式、effort 不开放。未知保存阻止 send/steer，正文仍可编辑；原 scope 设置与首发 proof 在常驻 Archives 可见，离线明确返回原来源核对，不由新设备代查或重发。

主/远端 transport 固定 origin；bridge 状态事件与 device generation 驱动 fencing，主 Server 掉线也阻止残留 connected 的远端写。Registry 初始化在订阅前完成，移除/隐藏 pane 只销毁 portal 与 presentation cover。Semi `afterClose` 后在当前仍存活且焦点落到 body 时回齿轮；Select 打开时第一下 Escape 只关闭选项。对 Semi 2.105 closed Select 残留 `aria-activedescendant` 的问题，局部 metadata shim 仅移除关闭状态的属性，打开时保留库键盘语义；图标用公开 arrowIcon 设 aria-hidden。Popover 使用局部 bg-0 背景，无全局主题或库源码修改。

验证：

- 全 Web 单 worker：88 文件450项通过（134秒，包含原有 jsdom `<search>` warning）。随后新增 Archives2，针对 cache 通知修复重跑 Archives/DevicesPage/remote Quick Page/remote Quick 共4文件22项通过。
- 新生产 Workbench2：Apply 零 send/steer；unknown 保留 editable 正文并拦发送/追加，显式读取原 receipt 后恢复；CAS 候选保留并仅显式 rebase 用新 revision。
- 新远端生产菜单1：固定 host/instance 保存、主端无写、零 send、hidden 移除 portal/释放 cover。Quick Page6含新组合 UI：Apply 不调用 first/save/send，发送时原 intent 包含 custom/model+high。
- Popover6：await/迟到释放、onOpen 异常释放、IME/外层 form 隔离、invalid 模型关联错误与焦点、Select Escape 层级、closed metadata/open option ID 保留。Sources2及原 client6通过；Web类型检查通过。
- root独立新菜单/生产/Quick相关15项通过，并在19003真实 Dashboard/primary/两HTTP worker 操作：主 custom/root-model 与 workerA custom/remote-a-model 独立，只有对应 preferences POST，workerB 无写、三原任务仍 fixture-model/low、cancel0、errors空。
- root实际截图为浅色1280、旧背景版深色360及修正版深色1280；未实测360浅色。已测视口无横溢；Escape回齿轮、Select第一次Escape不关dialog；修正版浅深1280菜单axe violations0，incomplete已人工核查。深色 hints rgb(169,174,184) 对 bg rgb(32,34,38) 对比7.16；浅色 hints对白达标。

隔离数据 `/tmp/cwb-semi-e3`，Dashboard19003口令仅在 `dashboard-password`，IDs在 `ids.json`、remote targets在 `targets.json`；`node /tmp/cwb-semi-e3/metrics.mjs`只读真实SQLite及HTTP日志。供应商执行受控，无真实用户token；SSH管理受控，实际业务读写走本机真实HTTP，不冒充真实SSH。

补充队列/丢ACK fixture 在19004/19005，独立数据 `queue`、口令 `queue/dashboard-password`，控制 `node /tmp/cwb-semi-e3/control.mjs metrics|arm|complete-running|complete EXECUTION_ID`。arm使下次设置已提交后丢ACK，complete为正常受控完成，不调用cancel。首个补充启动误设worker，Dashboard按既有边界409拒绝；旧任务正常completed、进程关闭后目录保留 `queue-worker-failed`，新primary使用全新ID重建。只在真实HTTP200与口令文件存在后再次交root；此修正仅测试fixture，不改产品角色校验。

原生OS遮挡及整体U2/U3/U4不属于此checkpoint的完成声明；本批队列/unknown独立操作结果见下，master仅root维护。

最终冻结源码私有构建 `/tmp/cwb-semi-s1/e3-menu-checkpoint` 通过：642项源输入、32项资产，原始声明与notices验证25个依赖；Semi ui/icons/foundation均2.105.0/MIT。先前build后继续修改源码，collectNotices曾按设计拒绝“source changed after UI compilation”；最终重新从当前源码完整构建后验证通过，未沿用旧provenance。Web最终类型及相关格式/diff检查通过。

### E3b root独立队列、丢ACK与收尾记录

19005真实Dashboard发送后，任务 `82c613e8-6252-4bd8-9112-4c14b7d32d95` 处于queued且无effective快照；随后菜单保存 `custom/queued-after-send`。该次effort仍继承low，CLI定位high失败未选中，不记作high验收。正常完成前置任务后，实际prepareLaunch与持久effective均为新model、low、preferencesRevision1；前置任务保持原fixture-model/low并completed，cancel0。这证明菜单保存影响已入队但尚未启动的消息。

Unknown会话用两个独立原请求分别在真实设置成功提交后丢ACK。即使SSE已读到新model，UI仍显示unknown并禁止发送；第二次明确读取可见textarea ref，`ROOT exact textarea draft`仍保留且enabled。读取各自原receipt后恢复发送，草稿不变；早先querySelector命中隐藏resident输入的观察不作为草稿证据。真实HTTP日志共POST executions2（前置1+UI1）、POST preferences3（queue1+unknown2）；原receipt `7d1415d1-6606-4158-9415-0f2df8f0b589` 与 `3be91c71-5f88-428c-b3e3-5700e521cb75` 各GET1，无重复保存。root另独立重跑Archives2通过。

按root收尾指令，补充任务已通过fixture正常完成接口结束，最终两个任务均completed、cancelCalls0。随后仅关闭本批server/dashboard/queue-server/queue-dashboard四个已校验cmdline的进程，逐一确认退出，并连接核查19000–19005六端口均ECONNREFUSED；三个原Server任务最终也均completed、HTTP cancelRequests0。关闭实现者专用浏览器session `semi-e3`，未操作root或更早测试环境。

本批生成的Dashboard口令、primary/两worker token、补充queue token及失败worker代token文件均已删除。无密证据保留于 `/tmp/cwb-semi-e3/metrics-evidence.json`、`queue/metrics-final.json`、`cleanup-evidence.json`，截图及数据库保留供追溯；上述HTTP入口现已关闭，旧控制脚本不能继续作为在线入口使用。此收尾没有新增生产代码。
