# 同设备内嵌浏览器实施记录

## 最新交付范围（2026-11-15）

用户已确认仅由可信同机 Electron 为 Server 提供浏览器：已有 owned IPC 继续使用，独立
启动的同机 Server 补本机绑定；没有宿主的 CLI Server（含纯远端 CLI）无浏览器能力。
人工接管仅在提供宿主的原生 Electron 中进行，Dashboard/远端客户端仅状态展示。
不实现独立 Chromium、远程画面/键鼠或跨客户端转交。Agent 租约、未知结果、续行去重、
取消不续行及严格退出仍保留。独立 Server 的非浏览器任务不因 Electron 退出而停止。

本机绑定尚未实现；最新检查点见[交付运行时计划](delivery-runtime.md#阶段-3同机-electron-浏览器宿主绑定已确认修订)，
正式范围依据见[产品决定](../product/decisions-2026-11-15.md#浏览器最终收敛仅同机-electron-提供宿主)。
以下保留此前各批次的原生浏览器实现与验证证据，不能将旧扩展计划当作仍需实现的范围。

## 已确认范围

依据[11-09决定](../product/decisions-2026-11-09.md)、
[11-11范围调整](../product/decisions-2026-11-11.md)与
[11-12归属及继续策略](../product/decisions-2026-11-12.md)：

- Electron显示可见内嵌网页，由agent-browser操作；服务端负责执行、占用与接管协调。
- 每个Agent共享其浏览器页面和登录状态，旗下会话串行使用；不同Agent隔离。
- 人工接管时暂停新的自动浏览器操作，完成后自动向对应会话发送继续消息。
- 不做跨设备浏览器调用、已有浏览器数据导入，也不增加Memory背景注入。

上传下载、新窗口、站点设备权限和本地开发网页转发没有因本批自动扩大为已实现能力。

## 技术验证顺序

先用隔离profile、受控回环网页及真实CLI验证，再接产品服务、桌面窄桥及界面。
本批原生探测脚本位于/tmp，不引入产品执行旁路，不把通过单页probe当作浏览器功能完成。

采用[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)展示页面，
不注入应用preload，不开启Node，独立partition；应用界面保持既有隔离边界。
[Electron debugger](https://www.electronjs.org/docs/latest/api/debugger)提供指定webContents的
CDP传输，附属session要显式映射。遵循[Electron安全指导](https://www.electronjs.org/docs/latest/tutorial/security)，
不能把工作台整个应用的调试端口交给模型，也不能把agent-browser的pin-tab约定当权限。

预期检查点：

1. 指定内嵌页的原生传输：真实读取、输入、点击、截图、导航与跨源frame；只允许该view
   及其子目标，拒绝工作台/其他Agent目标。接管撤销凭据、停止ownedCLI并确认收尾。
2. 服务端每Agent浏览器状态/占用与持久继续意图。继续消息遵守原Agent FIFO、稳定ID去重，
   群专用会话必须经群协调规则，不借通用submit绕过预算、暂停和群账本。
3. Electron宿主生命周期、固定desktop接口、可见区域与导航/接管界面；真实Codex/Claude
   通过受限工具调用。导航离页、退出、崩溃与重启不残留可执行旧连接。

## 首轮原生证据与边界

2026-11-12：使用本机Electron44.10.2、agent-browser0.38.2。仓库声明Electron45.2.3，
本机该依赖尚无可运行二进制，不能把此次探测视为声明版本或macOS验收。

子Agent使用临时可见WebContentsView、指定页debugger和回环WebSocket桥，未开app-wide
remote-debugging-port。真实snapshot、fill、click及screenshot通过；主Agent独立复跑输入
和点击，页面output确实更新。人工门禁后原页未被改写，恢复后可以重新读取；正常退出0。
桥当前只有最小Browser/Target握手兼容，不是完整CDP代理；临时无认证端点仅供受控fixture，
不能直接作为产品接口。

长命令探测中，接管先封门、关闭作用域WS并确认ownedCLI退出，后续观察命令计数不再增长。
页面已安装的定时器仍运行；这是阻止后续代理命令，不能承诺撤销已提交的网页副作用或冻结
网页自己的JS。调试器需在关闭view前detach；早期未detach变体曾挂起，最终只清理自建PID，
修正版正常退出0。不得将所有探索变体统称为正常退出。

主Agent还观察到仅首次connect、后续不带--cdp时，接管后eval返回空白页元素不存在错误，
不能将这种失败当作接管拒绝证据。原内嵌页未被修改已单独核对；CLI的browserLaunched
字段在正常显式连接时也可为true，不能单凭它认定回退或拥有进程。
产品每次操作必须固定显式作用域连接，失效时明确失败，不能悄悄另开浏览器或丢失身份。
跨源iframe与在途操作更完整验证仍在本检查点收敛，未开始产品浏览器编码。

## 确定性握手与第一产品检查点

继续原生验证发现：agent-browser0.38.2在connect期间启用auto-attach，却在connect返回后
才订阅浏览器事件，已存在iframe的attached事件可能早到。因果探测的150ms延迟只用于定位，
不作为产品实现。最终改为显式CLI connect成功回执→宿主activate释放仍有效的子目标事件→
后续命令均显式--cdp的握手，不依赖sleep或CLI补丁。
主Agent在独立profile复跑，snapshot内联跨源frame，fill后的第二次snapshot显示实际新值；
人工接管后显式同端点fill返回CDP拒绝、exit1。frame字符串选择API仍未通过，不提供该自由API。
第一产品检查点仅实现独立view宿主、限定CDP、受控CLI驱动及生命周期测试；尚不装入main，
不接UI/MCP，不把它宣称为已可用的产品浏览器。第二检查点为服务端状态和持久续行，第三
检查点再串行接桌面/双引擎。typed命令不提供free extraArgs、任意target、原始eval或自选
截图落盘路径；页面引用、代次和端点均由宿主管理。每项通过相关检查并提交后再进入下一项。

现代前端指导已检索并完整读取toolbar、accessibility及form-factor-adaptation；后续界面沿用
现有token/shadcn、原生表单、可见状态与键盘访问，依据实际Electron支持选择回退。

## 独立宿主模块检查点

本检查点源码位于apps/desktop/src/browser，仍未装入main或提供产品UI/MCP入口。
BrowserViewHost拥有可见WebContentsView、Agent独立持久partition、指定页CDP与受控CLI。
站点不加载工作台preload，不开启Node；权限、下载和新窗口当前拒绝，不提供上传命令。

CLI固定已验证的原生0.38.2二进制，不执行shell包装脚本；自建私有cwd/config/socket目录，
每条操作显式指定同一作用域CDP。snapshot返回独立ticket，click/fill必须匹配最新ticket与
refs，导航/修改/接管使旧引用失效。typed命令没有eval、free extraArgs、任意target或调用方
截图路径；目前填写文本不接受以短横线开头的内容，避免原生全局参数解析歧义。
传输限制消息大小、背压、在途请求与附属目标数量，旧代次和非该view派生session拒绝。

真实模块测试还纠正了后台进程归属：直接用AGENT_BROWSER_DAEMON启动缺少原生CLI写入的
配置指纹，可能被原生握手换掉。最终由固定CLI在私有目录正常建立daemon，并核对元数据。
停止先封住CDP、终止直接拥有的CLI子进程，再通过该私有控制连接发送0.38.2固定的
__agent_browser_internal_shutdown，核实确认回执、控制文件释放与原进程不再运行。
不凭裸PID强杀后台进程。失败保留fenced和cleanup handle，以供显式重试；Linux僵尸只作
已停止执行处理。其它OS的停止分支仍需实机验证，不能据本机结果宣称macOS/Windows通过。

主Agent用实际dist模块、独立profile与受控HTTP站点完成两组独立Electron验收，均退出0：

- 跨源iframe读取/填写、主表单填写/点击、PNG截图且视觉复核；旧快照ticket拒绝，同Agent
  重复宿主拒绝。接管后旧代次不可操作，finish仅返回事实，重复close安全完成。
- 同一profile内关闭并重建A，网页本地存储值保留；B无法读到A值。该项验证view重建，
  不是跨程序重启或真实账号登录站点验收。
- 网页内process、require、workbench均undefined。已收到一次的慢导航在接管后返回unknown，
  实际HTTP请求数仍为1，先收尾才进入human，随后close正常。

自动继续、原会话归属、群自动额度/手动暂停、严格FIFO及持久意图均属于下一服务端检查点，
不由此宿主直接提交模型输入。当前没有新增产品浏览器入口，也未新增跨设备调用。

宿主源码检查点1267553及启动取消修复5592f7e：desktop65/65（原41项、新24项）、
桌面构建、全仓类型/格式检查通过，冻结离线安装通过。主Agent独立锁语义比对确认仅
增加desktop importer现有ws/@types/ws两项，原映射全部保持、无重复键，627个snapshot
引用闭包完整。未修改用户《细节优化TODO.md》。

最后定向真实启动验收：初始页面始终不响应时约15026ms报超时，回滚后同Agent可重新建立
正常浏览器并读取页面，Electron退出0。启动connect被取消但后台PID尚未落盘时保留
unknown/fenced与cleanup handle，等待明确记录后只读捕获并显式关闭；不把缺少记录当作
证明没有后台进程，不通过重连补救。早期探索遗留的自建daemon均按明确的session与私有
目录归属清理；最终产品路径验证采用原生私有关闭协议。

## 服务端占用与持久续行方案

本轮继续第二层：服务端持久状态/控制意图与HTTP接口，宿主通过受控BrowserHostPort注入，
缺少本机桌面宿主时明确不可用；不通过公开HTTP注册宿主、传入CDP地址或冒充执行来源。
宿主session/runtime instance/generation在当前连接中核对，凭据不进入DB或公开snapshot。
第一步先完成独立的占用与接管检查点，再接持久自动继续和群协调，均通过检查后提交。

每Agent状态包含revision、phase和派生的owner（lease、原执行/attempt/会话）。claim/run/release
只接受内部执行上下文；当前active attempt才能获得操作权，同Agent其它会话不能抢占人工
接管中的页面，不同Agent可独立使用。控制动作由服务端生成稳定actionId，写前意图、宿主
确认后更新事实。接管先fencing，封新命令并收尾成功才human；失败保留fenced，不假成功。
GET只读持久投影；显式核对只查询原action，不重发操作。重复请求先按身份读回再检查CAS。

接管完成的继续意图按takeover唯一约束；不同finish请求ID也只关联一个继续意图和固定执行ID。
普通会话通过内部事务保存执行与intent，再投影core FIFO，最后通知observer；不steer、不回答
原审批，也不释放原执行位。执行来源保留系统续行元数据。原Agent有unknown时等待核对；
宕机后只有可证明attempt0、从未开始的项能以同ID恢复，不能重放已有attempt的未知执行。

群续行不调用真人post，不创建伪真人/成员消息。新增browser-continuation投递来源和独立notice，
引用原trigger/原member会话，冻结cutoff及原任务引用；接收游标不回退、不吞掉冻结上界后的消息。
续行按自动回复扣额度，手动/上限暂停保留pending。原purpose保持reply/router；router工具
仍引用原真人trigger，同根续行链共用不可变分派决定，不借新执行ID再次分派。群worker缺少
同设备桌面宿主时明确不可用，不通过跨设备调用或普通会话提交绕过协调器。

服务或宿主重启不重建旧lease、不重放浏览器动作；历史human/leased/fencing保留原上下文，
先fenced待当前宿主只读核对。没有原动作记录不能当作从未执行。退出先封新分派并等待在途
入队事务，确认宿主关闭后才完成原服务严格退出；失败仍可重试，不提前保存停止成功。

已向用户询问：人工接管期间原任务被用户取消后，finish是否仍自动继续。答复前只实现与
该取舍无关的占用/接管部分，不把推荐选项当作确认。现有每Agent归属、自动继续、严格串行、
群暂停/预算及上下文后置等已确认决定不重新询问。

## 服务端占用/接管检查点（2A）

148261b完成共享browser契约、SQLite BrowserLedger、BrowserService与固定HTTP接口。
宿主通过RuntimeServiceOptions.browserHost可信注入；默认未注入时写入返回503，未接入
Electron父子IPC、主界面或模型MCP。本批也未实现finish、自动继续或群续行，不宣称
浏览器端到端产品已可用。

- 内部claim仅接受实际core与持久记录均为running的同Agent/会话/attempt；HTTP没有claim、
  host注册或任意URL/CDP入口。每Agent控制串行、不同Agent独立，人工接管保留原来源。
- GET /browsers、Agent快照和operation只读；takeovers写前意图，宿主确认后human。
  显式POST reconcile只inspect原action，不重复grant/fence，不复活旧grant租约。
  同ID先回读原operation再CAS；历史ID在后续动作后也返回自身回执，不冒充最新动作。
- 宿主断线立即撤销可用性并持久fenced/unknown，晚到ACK不恢复leased/human。
  已结束执行的迟到grant同样不能恢复租约。未确认控制动作不允许换ID盲重发。
- receipt严格校验身份及字段白名单，额外secret字段拒绝，不进入DB或DTO。持久的
  host/runtime/generation是非秘密关联ID，不是宿主认证凭据。
- 严格退出记录同宿主stopProof；缺失或不同宿主不能替历史资源宣称停止成功。
  已确认关闭、没有未完接管来源的浏览器，重启可为新的active执行授予全新lease；
  不是恢复旧租约。人工接管来源跨重启保留，继续流程待2B。

native completion新增浏览器清理后，发现持久终态与核心队列终态之间存在收尾窗口。
最终同时追踪wrapperSettled/coreTerminal，匹配当前attempt记录，完成/取消均需实际收尾；
停止有界等待10秒，超时明确失败、数据连接保留，不削弱stillOwned或远端仅断开退出证明。

验证：server-runtime203/203（browser22）、storage21/21、core15/15，相关构建和全仓
类型/格式检查通过。未变更旧ServerEvent或新增RuntimeServiceEvent，既有共享路由保持。
主Agent独立真实HTTP/SQLite验证占用、FIFO、幂等、丢回执只读恢复、断线晚ACK、停止失败
重试、无宿主重启不伪造证明及确认停止后的新lease；这些使用受控HostPort和引擎适配器，
不是Electron/nativeMCP端到端验收。另独立延迟完成/取消wrapper均验证严格等待且退出0。
最终dist复跑原有11组真实Codex/Claude群回归，含未收消息、排队、暂停、重启原生身份及
严格退出0，全部通过；fixture临时HOME与模型回环独立，不访问公共模型服务。

下一步2B：持久finish/继续意图、私聊FIFO及群自动投递/root dispatch去重。
“接管期间原任务已被用户取消后，接管完成是否仍自动继续”尚待用户答复，当前没有选择
默认策略。其后再接真实宿主IPC、桌面及双引擎工具，仍不扩张跨设备浏览器或Memory注入。

## 持久续行检查点（2B）开工

用户已确认接管期间取消原任务后不再发送继续消息，见11-12产品决定；取消取舍不再待答。
本轮实现finish稳定意图、普通会话严格FIFO、群自动投递与原router分派决定去重，不接
主界面/宿主IPC/MCP，不增加跨设备浏览器或Memory处理。

继续意图由takeover唯一约束，重试/不同请求ID不重复发消息。取消请求进入时先留下续行
抑制事实，取消结果未确认也不抢先继续；这不改变原任务实际停止状态。finish与取消并发、
已入队但未开始、重启读回均需验证。普通会话保存系统来源元数据，原pending审批仍占执行位；
群续行不伪真人消息、不重置epoch，保留手动暂停/50回合、原human trigger与同根router决定。
宕机后只恢复可证明从未开始的项；已有attempt或未知结果均不自动重放。

2B具体协议：新增finish请求及continuation/cancel-marker持久记录，takeover唯一映射固定
执行/群投递ID，requestId保存原payload身份。live human的finish通过稳定宿主控制动作确认
人工结束，unknown只inspect同动作；有旧宿主stopProof时，用户显式finish可用该真实关闭
事实结束旧人工占用，不伪造旧宿主ACK，也不恢复旧lease。取消仅抑制消息，正常结束占用。

取消标记、finish、恢复和模型启动前共同守卫；source completed允许继续，source unknown
等待核对。原执行pending仍占原FIFO。未开始抑制采用明确的before-start取消信号，由core
安全完成cancelled/attempt0并推进队列，不能在authorize中等待取消自身entry.ready。
服务层需先原子保存取消终态、intent及退款事实，core observer不承担持久写入。

现有群投递的(member,trigger)唯一约束需改为(member,admission_key)：普通消息保留
message:<trigger>，续行使用browser:<intent>。迁移同事务重建deliveries与round_slots，
保持旧ID、槽位、索引和原rowid相对FIFO顺序，执行foreign_key_check并验证失败回滚。
这是现有账本结构演进，不引入旧版执行兼容路径或伪群消息。

取消退款仅用于本机browser-continuation、已抑制intent、attempt0、没有该执行nativeTurnId
且可证明从未进入adapter的槽位；不能一律放宽committed退款。released只退一次，同epoch
才减used和解除自动上限暂停，manual不变；旧epoch不影响新计数，已有attempt/unknown不退。
router来源保留原human trigger，同根执行链共享一个不可变dispatch决定，不能换执行ID或
requestId再造outbox。普通send仍各执行独立，持久上下文和hash校验保持。

## 普通会话持久续行验收（2B 第一检查点，e2f6c92）

服务端现已实现稳定 finish 意图、人工结束证明、普通会话续行和取消抑制；群聊分支在后续
检查点完成，不将本段验证当作群聊或 Electron 浏览器端到端验收。

主 Agent 独立运行真实 HTTP/SQLite、受控 HostPort 与引擎适配器验证：同 Agent FIFO 与
原会话归属；同/不同请求 ID 唯一续行；HTTP 不能伪造系统来源；入队未开始时取消；finish
进行中取消失败仍抑制续行且不伪报原执行停止；原执行 unknown 等待只读证明；finish 丢回执
只核对同动作；旧宿主停止证明允许原 finish ID 在重启后完成；已取消/未知执行不自动重放；
系统来源随事件读回。以上均通过。

另使用实际 Codex 与 Claude CLI、隔离的应用配置和受控本地模型服务，分别确认原生会话 ID
保持、接管后仅收到一次系统继续消息；接管期间取消均返回 cancelled，随后 finish 没有
发送续行。宿主仍为受控 HostPort，并非真实 Electron/agent-browser 联调。两引擎正常退出，
临时配置及进程清理完成。群聊、main IPC、桌面接管按钮和模型浏览器工具仍待后续接通。

## 群聊持久续行验收（2B 第二检查点，98cc43d）

本机群续行现已使用独立 admission_key 和系统来源，不插入伪真人/成员触发消息；保留
原投递、成员专用会话和 reply/router 目的。输入包含接管结束通知、完整原触发消息及固定
消息上界；已有接收边界不使原请求消失，也不回退 cursor 或吞掉稍后的消息。

- 自动续行按一次 Agent 回复计回合，不重置 epoch；未入队时遵守手动/50 回合暂停，
  已入队本轮保持执行。退出时可证明从未开始的续行保存原执行、投递与已占回合，重启
  按同 ID 继续，不重复计数；已有 attempt/nativeTurn 或 unknown 不自动重放。
- 接管来源取消或待确认取消均抑制续行。仅本机、已抑制、attempt0、无 nativeTurn 且
  可证明尚未进入适配器的续行退款一次；旧 epoch 不改新计数，保留手动暂停，已尝试或
  unknown 不退款。安全重试准备边界的取消保持原 attempt/nativeTurn。
- 助理续行沿用原路由任务唯一分派决定；roster.previousDispatch 和 receipt 可读原
  回执，换执行 ID/请求 ID 不能再次分派。root 身份从本机持久续行链核对，不接受调用方
  任意指定；远端 worker 不接受这一浏览器续行 root 范围，普通群 send 仍按执行独立。
- SQLite 同事务演进投递及回合槽位表，保留原 ID、rowid 相对顺序、槽位、索引及外键；
  普通投递键为 message:<trigger>，续行为 browser:<intent>。迁移失败保留旧表/数据，
  初始化失败关闭存储连接，不增加旧版执行兼容路径。

主 Agent 独立验收全部通过：旧 2A 实库迁移及故意引入外键错误后的回滚，逐字段检查
旧投递、FIFO、原生身份、cursor、暂停、回合槽位及 foreign_key_check；真实 HTTP/SQLite
验证手动暂停后恢复、原请求不受 cursor 推进影响、50 回合处取消只退款一次且保留手动
暂停、旧 epoch 退款及已入队续行在手动暂停状态下退出/重启恢复且不重复计数；冻结上界后的
新群消息单独投递，没有被续行吞掉。

实际 Codex/Claude CLI + 原生 scoped MCP + 受控模型分别验证：原助理 dispatch 后接管，
在原生同会话续行，读取旧分派回执，使用新请求 ID 再分派被拒绝；只有一次目标投递，
原助理/目标成员/续行合计 3 次自动回复，没有伪真人消息。Claude 的原生审批仅由测试
夹具对本次 router 执行、固定 roster/receipt/dispatch 参数逐项核对后接受，没有通用
自动审批。两引擎正常退出及临时数据清理完成。

最终群构建另复验普通会话 HTTP 9 类边界、实际双 CLI 同会话唯一续行/取消不补发，及
既有真实双 CLI 群聊 11 类回归，全部通过。这里使用受控 HostPort；真实 Electron 宿主
IPC、产品接管按钮和浏览器模型工具尚未接入，下一检查点继续实现这些部分。跨设备
浏览器、子话题、Memory 整理/背景注入范围保持既定后置决定。

最终检查：server-runtime 221/221、storage 25/25、runtime-core 16/16，core/storage/server
构建及全仓格式/类型检查均通过。新增永久回归包含连续 router 续行根身份、worker
拒绝本机 root、严格退款/unknown 不退、已入队暂停跨重启，以及迁移成功和失败回滚。

## 真实宿主接线计划（3A，2026-11-13）

用户继续授权。先连接 Electron main 的实际 BrowserViewHost 和自有本机服务，随后再串行
接产品界面与浏览器 MCP；本检查点不宣称接管产品全链路可用，不增加跨设备调用。

- 共享私有父子 IPC 采用版本化严格白名单、握手绑定 host/runtime/当前 child，固定
  grant/fence/finish/inspect/close；不提供 HTTP host 注册、任意 URL/CDP 或原始执行参数。
  服务 ready 前确定能力，未注入时明确 unavailable。旧 child、旧实例或不匹配请求的
  回执不消费；超时或丢 ACK 只核对原动作，不重复发送浏览器控制。
- main 控制器按动作完整身份幂等，每 Agent 串行，跨 Agent 独立。关闭先封住新控制，
  再严格等待在途动作并收尾；失败保留资源归属供重试，inspect 不重新执行原动作。
- 页面生命周期和自动控制代次分离。release/接管撤销自动控制但保留同一网页；finish
  仅确认人工结束，不直接提交模型。下一 grant 在现存 WebContentsView 上重新建立
  ScopedCdp/driver，新代次使旧引用失效，不重新导航空白页或丢弃人工操作后的状态。
- 首次 view 隐藏，避免覆盖工作台。可见区域/切换 Agent 的界面入口在后续窄桥实现。
  页面崩溃或父 IPC 断开会封门；迟到 ACK 不恢复旧控制，重新连接不能复活旧租约。
- bootstrap 仅接受可信代码注入 HostPort；普通 CLI 和远端 managed 服务不注册浏览器。
  沿用既有严格退出/停止证明和 remoteOnly 分类；浏览器收尾失败不能用仅断开远端绕过。
  启动失败和异常 child 退出仍需 main 收尾自有浏览器资源，不将 kill child 等同关闭成功。
- 使用可信 main 的 CWB_AGENT_BROWSER_EXECUTABLE 绝对原生路径，按已验证的 0.38.2
  预检；未配置可保持浏览器 unavailable，显式非法配置需明确报错，不静默忽略。
  不自动下载依赖、不修改原生全局配置，也不从 Agent cwd 或资源库解析宿主执行文件。

验证计划：共享协议/父子握手和实例范围、丢回执只核对、断线/关闭竞态及 strict shutdown
回归；独立真实父子进程和 Electron/agent-browser 验证同页重新授权、release/人工状态、
新代次/旧引用失效、隐藏 view 及失败收尾。所有新能力按实际验证范围记录，不将受控端口
测试当作真实 Electron、macOS/Windows 或产品 UI/MCP 验收。前端阶段已先检索并读取工具栏、
容器布局和 HTML 焦点规范，具体界面后续遵循 shadcn 与现有主题。

## 真实宿主接线验收（3A，da372da）

Electron main 现已通过自有父子 IPC 连接实际浏览器宿主。服务端保留占用、队列、接管和
持久继续职责；main 只执行指定页面的控制和生命周期。本检查点未新增 preload/renderer
浏览器入口，也未接入模型浏览器 MCP，不能作为产品浏览器完整可用的声明。

- 私有协议有版本、白名单和消息/并发限制，绑定当前 child、host/runtime/action 身份。
  本机服务 ready 前完成能力握手；旧 child 或未协商的 ready 不被接受。丢 ACK 不重发，
  inspect 只查同一动作；同步 host 拒绝、pipe 发送异常不逃出事件回调。
- main 显式配置 CWB_AGENT_BROWSER_EXECUTABLE，校验绝对原生 0.38.2 路径；未配置保持
  浏览器 unavailable，其他工作台功能正常。非法显式配置明确报错。私有 IPC 启动标记读取后
  删除，不传递给原生引擎工具。没有全局配置写回、自动下载或跨设备浏览器服务。
- 同页 release/人工接管撤自动控制，下一 grant 新建代次并清掉旧 driver 资源，保留同一
  WebContentsView、URL 和人工修改后的文档。旧 generation/snapshot ticket 不再可用。
- 原先 detached 隐藏页面会使原生截图超时，独立探测确认隐藏窗口也不能解决。最终使用
  BrowserViewLayer：浏览器和原工作台成为兄弟视图，后台浏览器保持合成且位于工作台下层。
  main 更新工作台 resize；只有登记的可信 background parent 可用于后台创建。
  Page.bringToFront 在验证所属 session 后仅返回确认，不抢走工作台原生焦点。
- 浏览器或工作台 renderer 丢失均 host-wide 撤权，迟到 ACK 和新 view 不能恢复旧租约。
  逻辑撤权与物理 pipe 断开区分：原 pipe 存活时只保留 close/只读 inspect，必须收到真实
  close ACK 才落 stopProof；pipe 真断或 ACK 失败不宣称停止。构造期就订阅断线，避免
  服务启动期间漏掉撤权，持久写异常经 RuntimeService 写入边界封门。
- 关闭先封已有页面再等待其他 Agent 的慢 grant；失败保留 cleanup 归属供显式重试。
  正常销毁不误报断线；启动回滚同时收尾新 child 和宿主，不产生未处理拒绝。
  浏览器停止失败不能被归为 remoteOnly，也不能借仅断开远端绕过。

主 Agent 独立真实父子进程验证 9 类边界通过：握手与身份/额外字段拒绝、丢 ACK 后只读
核对、错误回执拒绝、同步 host 失败不崩主进程、不能替换 runtime、逻辑撤权后仅真 close
回执有效、晚 ACK 不恢复权限、物理断线不产生停止证明、未配置明确 unavailable。
实际产品 CLI + RuntimeHost 另通过 5 类验证：浏览器能力握手、停止失败不能 remoteOnly
退出、显式重试严格停止、无浏览器仍能运行，以及启动清理失败仍终止自有启动 child。

实际 Electron 44.10.2/agent-browser 0.38.2 的独立模块验证通过：后台不覆盖工作台、人工
fixture 修改后保持同一文档/URL、同页重新授权及旧代次/引用失效、release 不销毁页面、
后台截图与原生焦点、严格关闭、resize 和恢复原工作台层；截图逐张视觉核对。

另把实际 Electron Controller、RuntimeHost、自有 IPC、RuntimeService/HTTP/SQLite 串联，
使用受控引擎适配器验证 grant→takeover→finish→原会话续行→同页新 lease→release→严格
停止；正常退出不误报断线。强制浏览器 renderer 和工作台 renderer 崩溃后均验证撤权，
原活管道真实关闭后退出 0。一次早期强制崩溃测试的首次停止未确认，显式重试后成功并
核对 stopProof/source.cancelled；后续复跑首次关闭确认成功。没有将未确认收尾吞成成功。
此串联验证不是浏览器 MCP 或真实模型操作网页验收；真实双 CLI 的续行证据仍归 2B。

实际产品 main 也以隔离 profile 和显式宿主配置启动：原 preload 桥返回 ready，界面正常、
axe 0 项违规；通过实际退出按钮与精确核对 PID/窗口的原生确认退出 0。测试工具自己的
agent-browser daemon 通过该命名会话的私有关闭协议收尾，隔离数据清理完成。
仓库声明 Electron 45.2.3，此处仍不宣称声明版本、macOS/Windows 或安装包已验收。

最终检查：desktop82/82、server-runtime230/230、runtime-core18/18、storage25/25；
core/desktop/server 构建及全仓类型/格式检查通过。未修改用户《细节优化TODO.md》。
下一检查点接可见区域、浏览器工具栏和接管/完成按钮，再接 Codex/Claude 的受限浏览器
MCP；保留既定群暂停/预算、取消不续行及 Memory 后置范围，不扩张上传下载或站点权限。

## 浏览器界面计划（3B1，2026-11-13）

用户继续授权。先实现本机浏览器中央页、固定桌面窄桥和可见布局，再串行接模型浏览器
MCP。复用现有 246px 导航与 shadcn；每 Agent 的页面在一个全局入口查看，群本机成员
跳转同一页面，远端无浏览器入口。不新增人工独立开页或无执行来源的占用：尚无页面时
显示真实空态，待 Agent 首次使用后展示，不制造伪执行或 claim。

界面沿用现有设计：浅色 background #fff、foreground #282a30、primary #354f85、
muted #646872、border #e3e5e9，深色基础 #202226 及已有对应 token；系统中文字体，
不引入新字体/装饰或重做导航。顶部清楚显示 Agent、当前状态和原任务归属，下面为导航
与地址控件及网页区域；720px 时工具栏换行，网页取剩余空间。接管、完成、回原任务和
授权入口按实际状态启用，错误/未知状态提供核对路径，不用原始内部字段解释给用户。

实施前先以 /tmp 隔离原生 probe 验证输入互斥：在 Agent 控制时，真人 mouse/key 不能
改写原页，但指定页的 agent-browser CDP 操作和截图仍有效；人工 ACK 后才开放真实页面
输入。若透明原生 shield 不可靠，改为自动状态截图预览、人工时真实 view 的方案，再审
具体接口；不使用一刀阻断原始事件同时误伤 CDP 的未经验证方案。

- DesktopBridge/preload 只提供固定本机状态、接管/完成/核对与展示能力，不提供任意
  owner、claim、CDP、raw 命令、截图路径或跨设备目标。沿用隔离世界的错误 envelope，
  不把传输成功当作控制成功；未确认动作保留原 ID，只核对，不换 ID 重发。
- main-only Presenter 验证本机 Agent 并签发当前 presentation ticket；布局/隐藏有
  身份及顺序保护。旧 Agent、旧 frame、晚回执和旧 unmount 不能覆盖新页。窗口 resize、
  zoom、reload、离页、弹窗前先回到 underlay，再以当前可见区域重新呈现；隐藏不改变
  租约、不导航、不结束人工接管，也不触发继续消息。
- 原生网页不能盖住工具栏、导航、弹窗或其它页面。bounds 按当前窗口/可见容器裁切，
  验证缩放/滚动/窄窗口；控制状态切换开始时同步关闭真人门，不能等 renderer 轮询。
- 人工导航只接受当前同 Agent/takeover 的 human 事实及固定 HTTP(S) 无内嵌凭据地址；
  在真正 dispatch 时再次核对，finish/new grant 开始即封门。丢回执不重发后退/刷新或
  导航。地址编辑保护草稿并支持 IME，toolbar 键盘/焦点及状态反馈遵循已读取指南。
- 完成接管只调用已有持久 finish 协调，保持原 private/group 来源、FIFO、暂停/预算及
  取消不继续规则，不在前端自己发送模型消息。轮询只读投影，不增加新的定时业务。

验收分固定窄桥/边界回归、真实 Electron 可见区域及输入互斥、实际界面浅深/720px/键盘/
可访问性和退出几部分；页面由可信测试 fixture 中的实际执行来源建立，不加产品测试后门。
用户《细节优化TODO.md》保持不动。上传下载、新窗口、站点权限、跨设备和 Memory 范围
保持既定限制；本检查点完成前不宣称浏览器 MCP 已接入。

## 3B 原生输入验证更正与前置修复（2026-11-13）

新增真实 OS mouse/key 验证发现，3A 将 BrowserWindow.contentView 作为工作台网页再包一层
的方式，不足以证明原生 browser view 已在工作台后方。移回 children[page,workbench]
后，原页仍收到鼠标/键盘并改变表单；不能继续使用该投影作为输入隔离依据。此前 3A
后台截图、CDP/生命周期及预加载桥的验证仍是对应证据，但“工作台截图正常即不覆盖、
不接收输入”的推断被撤回。BrowserWindow.capturePage 是页面快照，不是多原生 View
合成窗口或 OS hit-test 的证明；本轮不把先前截图检查视为真人输入验收。

透明 shield 本身的机制探测已验证：OS 事件进入 shield、原页不变，指定页真实 CDP
snapshot/fill/click/screenshot 继续有效；移开 shield 后真人可输入，resize 亦可正确定位。
产品编码先暂停在这一前提，先完成有界结构诊断和层级修复，再继续 3B1 UI/MCP。

优先验证 BaseWindow + 显式 workbench WebContentsView + browser WebContentsView 的真正
同级组合；不再猜测 BrowserWindow 的隐式主网页属于哪个 wrapper。参考官方
[BaseWindow 多视图与资源归属](https://www.electronjs.org/docs/latest/api/base-window)、
[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)及
[BrowserWindow 页面截图](https://www.electronjs.org/docs/latest/api/browser-window#wincapturepagerect-opts)。
具体修复必须先通过真实 OS 输入和原生窗口像素验证；若采用 BaseWindow，workbench 的
preload/会话/可信 frame 边界继续保持，并显式关闭其 webContents，不只销毁窗口。

该问题属于既定 Electron 浏览器接线的工程修正，不改变用户的每 Agent 共享、接管暂停
自动操作、原会话继续或取消不续行语义。先做独立 passing 修复检查点，再恢复界面开发。

## 原生层级修复验收（2026-11-13，872ee2b）

正式主程序统一改用 BaseWindow 和显式工作台 WebContentsView，包括未配置浏览器宿主的
启动路径。浏览器页与工作台现在是明确的兄弟视图；后台页移回下层时把原生键盘焦点
交回工作台。可信 frame、原 preload、导航/权限限制均绑定实际工作台 webContents。
关闭服务后显式等待工作台 webContents 销毁；失败保留所有权供退出重试。renderer 丢失
或发送事件的竞态不会抛回服务状态机而阻止 shutdown IPC。

独立原生验收使用实际产品 WorkbenchWindow、BrowserViewLayer、BrowserViewHost 和真实
agent-browser，在受控页面执行 OS 鼠标/键盘与指定页 CDP：遮罩拦截真人输入而不影响
snapshot/fill/click/screenshot；人工接管确认后同页可输入；resize/移动后定位正确；
移回真正下层时焦点回到工作台、真人只修改工作台输入框，后台 CDP 和截图继续有效。
同时核对原生窗口合成像素与浏览器页截图，最终完整串行复跑全部通过并退出 0。

关闭验收另发现并修复 dispose 把已销毁的工作台视图重新挂为根视图导致 SIGSEGV 的问题：
最小 owner 复现与实际产品 main 都能重现旧路径；修复后不再重新挂载销毁视图。
实际 main 使用隔离数据目录完成桥接 ready、退出按钮和原生确认，退出 0；未配置浏览器
宿主时仍 ready，对该自有工作台 renderer 注入崩溃后，原生退出确认及严格服务收尾也退出 0。
测试工具自身的命名守护进程按私有关闭协议收尾，数据仅在实例退出后清理。

一次复跑并行启动其它测试窗口，后台截图未获确认，因此不作为通过证据；最终改为
串行原生复跑。环境仍为 Electron 44.10.2/agent-browser 0.38.2；不宣称仓库声明版本、
其它桌面系统或安装包通过。桌面端 15 文件/89 测试、构建、全仓格式与类型检查通过。
此修复检查点未实现产品浏览器中央页、工具栏或模型 MCP；继续按 3B1 计划串行开发。

## 桌面展示与固定控制接口（3B1 第一检查点，2026-11-13，fe4eeb8）

已接固定本机浏览器状态、接管/完成、原动作核对、原续行读取，以及 main-owned 的展示
选择/布局/隐藏和人工导航接口。renderer 不能指定 owner、执行来源、CDP、宿主、分区或
二进制；展示层不创建页面、租约或继续消息。主进程先验证本机 Agent，再从真实页面读取
有限长度的地址、标题和历史可用性。接管和完成仍走已有服务端持久协调。

展示 ticket 绑定当前可信 frame、panel nonce 和递增布局序号，异步选择可取消；旧页的
布局/隐藏不能影响新页。网页被裁切在共享侧栏/顶部保留区及当前窗口以内，缩放或窗口
变化使旧布局失效。人工导航绑定原 takeover 和 revision，dispatch 前再次核对服务与宿主；
原动作结果可只读核对，不以新的动作 ID 自动重放未知导航。

原生输入遮罩为无 preload、无 Node 的静态沙箱页面；自动阶段拦截真人输入，人工接管
确认后才开放网页。控制转换开始同步回到 underlay 并收回原生键盘焦点，遮罩丢失后当前
展示层保持封闭。遮罩初始化、关闭和重复清理保留严格所有权与失败重试，不把窗口销毁
当成 webContents 关闭证明。

主 Agent 独立实机探测使用正式 Presenter/InputShield/Controller/BrowserViewHost 和真实
agent-browser，验证遮罩挡住 OS 鼠标/键盘而 CDP fill 有效、人工接管同页输入、finish
调用后不先点击鼠标而直接键入也不能进入旧网页、缩放旧几何拒绝、遮罩 renderer 强制
崩溃后回到工作台下层且不能复用失效遮罩；完整退出 0，原生窗口像素已视觉核对。
实际产品 main 的隔离世界接口验证 browserPages 空列表、无效 revision 为 400、缺失
Agent 为 404；实际退出按钮及原生确认退出 0，无重复清理 TypeError 或未确认日志。

该轮实机验证修复了两个正式代码问题：workbench 销毁后重新读取 view.webContents 的
清理回归，以及菜单/原生内容区变化未发 resize 导致显式视图长期保留旧尺寸。现在缓存
真实 webContents，展示前同步实际内容尺寸，仍拒绝不匹配的 renderer viewport，不放宽
裁切校验。修复后 1102×779 的原生内容区与工作台 viewport 一致。

原生层级修复另经真实 Controller→RuntimeHost→自有 IPC→HTTP/SQLite 串联复跑，验证
接管完成、原会话续行、新 lease 同页、release，以及 browser/workbench renderer 丢失
撤权后的真实关闭回执；本次首次停止均确认，退出 0。该串联使用受控引擎，不是模型
浏览器 MCP 验收。以上实际环境仍限 Electron 44.10.2/agent-browser 0.38.2。

最终构建再次通过六项原生验收；desktop 18 文件/105 项测试、Web 相关 20 项测试、
构建及全仓格式/类型检查通过。

本检查点尚未提供浏览器中央页和工具栏，下一检查点接入可见界面，再串行实现双引擎
受限浏览器 MCP；不增加跨设备浏览器、子话题或 Memory 处理。

## 浏览器中央页与接管界面（3B1 第二检查点，2026-11-13，200375f）

接入全局“浏览器”中央页和本机群成员入口，沿用现有 shadcn、浅深主题与导航；每 Agent
查看同一网页和登录状态。尚无页面的 Agent 显示真实空态，不人工伪造任务/租约。地址栏、
后退/前进/刷新、接管/完成、原动作核对、回原 private/group 任务和授权入口按真实状态
启用；有停止证明的旧接管可完成，没有证明的未知状态保持锁定。

路由/选择器先等待原 nonce 隐藏确认，未知时保留原页和错误，晚 cleanup 不影响新页。
地址草稿绑定原人工接管身份，支持 IME、状态轮询保护和明确恢复当前地址。状态、通知
及续行提示按 Agent/当前 owner 隔离；续行机器输入在普通会话中投影为系统通知，不显示
内部 JSON，不改变实际提交给引擎的内容。完成接管仍由服务创建持久继续项，前端不补发
普通消息或绕过群暂停/预算。

主 Agent 独立验收使用 /tmp 可信 fixture：正式 main/preload/handlers、Web 构建、实际
RuntimeHost/自有 IPC/HTTP/SQLite，只有引擎为受控适配器，未给产品增加测试接口。
受控任务建立真实浏览器来源，逐项验证：

- 普通会话接管、真人 OS 输入，跨 3 秒/两轮状态读取后原生焦点与文本仍保留；完成后
  唯一继续项进入原会话队列，新 lease 仍是原网页及人工内容。
- 接管已确认后取消原任务，再完成时记录 suppressed-cancelled，执行列表没有新继续
  执行，界面明确提示不再继续。另一次接管与取消并发进入未知，核对保留原 ID、按钮
  锁定且不重放；这次并发不冒充“已确认接管后取消”的验收。
- 第二 Agent 的空页/空地址；本机群成员入口跳转共用页面，回源始终按当前实际 owner。
  原普通 owner 可从群入口回原私聊，群 owner 显示真实群名并回原群。
- 群接管后通过地址栏导航到受控 HTTP 地址，真实 URL/history 与草稿一致；完成后持久
  continuation 保持原 group/member/专用会话来源，没有转成普通私聊。
- 真实原生窗口调到 720 CSSpx，而非仅模拟 viewport。最终 DOM 侧栏 246px、网页
  x=246/y=304/width=474，与原生 page bounds 一致，高度仅有取整差；没有横向溢出。
  地址可在组件重挂载后恢复，Tab 从地址栏可到“前往”。
- 浅色、深色及最终 720px 的真实 Electron axe 均为 0 项违规；装饰字符 ⌄ 有一项自动
  对比度 incomplete，已视觉核对，未将其当作自动完整通过。原生合成截图同时检查网页
  不覆盖工具栏/导航。旧实例和最终实例都经实际退出按钮/原生确认退出 0，最终日志无
  TypeError、未确认收尾或未处理拒绝；专属工具 daemon 通过私有关闭协议清理。

实机发现并修正了无 role 的 aria-label、原生页与窄屏侧栏宽度不一致、重挂载清空已有
地址、跨 Agent/owner 的陈旧通知和普通会话暴露续行 JSON。对应回归覆盖未知动作身份、
隐藏失败屏障、草稿/IME、停止证明完成及来源跳转。详细检查：Web 工作台 20 文件/112
测试、desktop 18 文件/106 测试、构建及全仓格式/类型检查通过。

本批没有通过真实模型调用网页工具：界面、控制与续行接线已可验收，下一检查点是向
Codex/Claude 注册受限浏览器 MCP，并验证真实双引擎网页操作和接管续行。实际 Electron
仍为 44.10.2/agent-browser 0.38.2；声明版本、macOS/Windows、安装包和真实设备部署
尚未据此宣称通过。跨设备浏览器、子话题与 Memory 整理/注入范围保持原决定。

## 受限浏览器 MCP 实施方案（3B2，2026-11-13）

用户继续授权，串行分为两个源码检查点：A 共享命令、独立分类 IPC、宿主命令去重/FIFO
与截图边界；B 持久命令 intent、MCP 服务及 Codex/Claude 注入，随后独立真实双引擎验收。
不引入跨设备浏览器、开发端口开放、Computer Use、站点权限、上传下载或 Memory 处理。

- 将既有 BrowserCommand 严格字段校验放入共享契约，desktop 继续只做白名单 CLI 映射。
  命令 IPC 单独分类和限额，不放宽原 16KiB 控制协议；可信管道携带服务生成的当前
  Agent/execution/attempt/lease/generation，主进程再次匹配实际宿主页。模型不提供这些
  身份、宿主/设备、CDP、分区、二进制、原始脚本/命令或任意截图路径。
- main 以 scope/requestId/hash 登记并串行执行，真正 dispatch 前再验证当前授权。同 ID
  同内容只返回原记录，异内容拒绝；inspect 不执行原命令。控制关闭、逻辑撤权与真实
  stopProof 的既有语义不变。图片 IPC 分类限额 12MiB，PNG 原始数据不超过 8MiB，
  非图 JSON 另行有界；MCP 返回 image/png 内容，不向公共文件目录写截图。
- 服务端写前登记持久命令 intent，按 execution/attempt/requestId 固定 lease/generation/
  hash，重启 pending 变 unknown，绝不恢复执行队列。只存必要元数据，不保存 fill 正文
  或 PNG。结果丢失不以网页 metadata 推断成功，只核对原记录。
- 变更动作 unknown 后，同 lease 拒绝后续网页命令，只保留 status/receipt 与现有人工
  takeover。保持 BrowserState.leased，使原接管入口仍可用，并向界面投影待核对提示。
  即使只读核对发现原结果，也不自动放开旧 lease；人工完成后的新 lease 先读 fresh
  snapshot。snapshot/screenshot 未确认本身不产生变更动作门禁，旧 ID 仍不重放。
- 本机实际宿主可用时为原生执行准备内置 MCP，复合用户资源和群工具，前置拒绝名称
  冲突；远端 worker 不注入。每 attempt 的 bearer 只绑定当前实际 running 执行，取消、
  终态和停止失效，纳入既有 secret/redaction 边界。HTTP 绑定回环并验证 Origin、方法、
  JSON-RPC 和固定参数，不复用应用 API token；原生工具审批与应用授权页保持原流程。
- 暴露 status、snapshot、navigate、click、fill、press、scroll、screenshot、receipt。
  status/receipt 不占用页面，首次实际命令惰性 claim；新 lease/页面引用遵循既有代次。
  普通/群接管续行复用已完成的持久协调，不从 MCP 新造继续消息或绕过 FIFO。

实现参考官方 [MCP 工具结果](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
和 [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)。
验收分共享协议/实际父子 IPC、原生 Electron 宿主、服务端持久与撤权门禁，以及真实
Codex/Claude 原生 MCP 工具调用/截图/接管续行。采用回环受控模型服务时须明确范围，
不把受控响应当作真实公网模型的自主任务表现。

## 3B2 A 命令通道验收（2026-11-13，6933de4）

共享严格命令/结果校验、独立命令 IPC、宿主去重/FIFO 和分类截图限额已接通，原控制
协议及 16KiB stop-proof 边界保持不变。作用域在入队与真正 dispatch 前复核；结果按原
command 类型配对，查询原记录不会重执行。缓存包括请求与结果的字节预算，限制达到时
明确拒绝，不通过丢弃动作身份换取自动重试。

独立实际 Electron/Node 父子进程验收使用正式 controller、IpcBrowserHost、agent-browser
和受控 HTTP 页面，页面从创建及导航后均未进入前台：

- fill/click 真正修改页面，原 requestId 重复调用不产生额外事件，异内容拒绝；旧 snapshot
  引用返回 not-sent，不能借下一命令继续使用失效引用。
- 375337 字节的真实 PNG 经专用实际 pipe 返回，签名与内容视觉核对通过，超过原小控制
  包限制但未放宽控制包；截图没有作为公共路径返回。
- 只丢指定 click 的回执后，只读 inspect 取得原 applied 记录；再用原 ID 查询/调用仍只有
  一次点击。FIFO 中排队动作在 takeover 后重新验证并 not-sent；同页新代次拒绝旧 scope。
- 实际 close 关闭网页、driver 和自有 child，退出 0。正式构建无诊断注入复跑全部通过。

该验收发现先前未覆盖的后台路径：从未呈现过的文档可返回 CLI clicked 回执却没有 DOM
鼠标事件；此前 3A/3B1 已验证的可见页、接管与曾呈现页事实保留，不将这些证据推广为
所有 never-presented 文档。受控 handler、命中点、实际输入事件和页面效果均独立观测，
没有用 transport/CLI 回执替代页面效果证明。

正式修复按自动控制代次拥有网页激活状态：保存原节流值、临时关闭后台节流并明确启用
[CDP focus emulation](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Emulation.pdl)，
不提升 View 或调用原生 focus。接管/release 先确认恢复再 detach；恢复失败不返回 human
确认。关闭恢复失败仍须真实销毁网页作为替代证明，未销毁则保留所有权重试。按
[Electron 节流说明](https://www.electronjs.org/docs/latest/api/web-contents/#contentssetbackgroundthrottlingallowed)，
自动代次关闭节流可能影响同宿主窗口其它内容的动画/定时器；结束时恢复原值，非永久
整窗配置。实验性 CDP 能力只在当前实际版本验收，不外推其它桌面平台。

修复后的真实 OS Presenter/Shield 六项再次全过：真人门、CDP 有效且不偷原生焦点、human
同页输入、finish 同步收回键盘、缩放旧布局拒绝及遮罩崩溃回 underlay。根诊断脚本曾有
未设置 dropId 时误丢错误回执的过滤问题，最终过滤只针对明确 ID，所有 passing 证据均
来自修正后的脚本。图片传输另以实际 Codex0.166.0/Claude2.1.321 CLI 和受控模型回环验证，
两引擎均收到同一 19604 字节 PNG；这只是图片 envelope 验证，不是 BrowserTools MCP
已接入的证明。

Desktop 21 文件/117 测试、Core 21 测试、Server 相关 52 测试、构建和全仓格式/类型检查
通过。实际 Electron 44.10.2、agent-browser 0.38.2；下一检查点 B 为持久 intent/MCP，
目前尚未注册模型浏览器工具。用户《细节优化TODO.md》未修改。

## 3B2 B 双引擎工具与人工核对验收（2026-11-13）

检查点：`8b2eeb7` 原生单次 MCP 审批、`8aec9f6` 隐藏页截图、`62098b4` 服务端工具/持久记录、
`8bbfa2d` 人工核对窄桥与界面。用户新决定见 [11-13 决定](../product/decisions-2026-11-13.md)：
网页副作用结果未知后，即使原生执行结束、切换租约或重启，也必须保留人工核对限制。

- 本机实际执行 attempt 获得独立 bearer，模型只可调用 status、receipt、snapshot、navigate、
  click、fill、press、scroll、screenshot；不接受模型指定 Agent、执行身份、设备、路径、
  JavaScript 或任意选择器。status/receipt 不创建网页，首次实际操作须先 snapshot。
  普通会话和本机群会话都可用，群工具与用户选定资源按原范围组合；远端 worker 不注册浏览器工具。
- 命令发送前持久保存身份、类型、hash 与状态；原 requestId 重复调用不重执行，异内容拒绝。
  intent 表不保存 fill 正文、网页内容或 PNG；这不改变原生历史及既有待审批记录保存操作参数的行为，
  也不意味着全应用从不记录输入正文。凭据仍沿用已有脱敏，取消/终态/退出撤销 attempt 权限。
- 未知副作用锁跨执行、租约及重启保留，不因只读查询取得 applied 回执而偷偷解除人工核对。
  本轮结束时严格 park 原页并保留来源；显式接管并完成核对可以解除限制。原页已关闭或不可连接时，
  用户可确认当前记录集合；此举只解除浏览器限制，不重放旧动作、伪造 stopProof、重写原生终态或自动续行旧任务。
- 人工确认绑定当前 revision 与记录 fingerprint；集合变化返回冲突，界面要求显式重读并重新勾选。
  确认 ACK 未知保留原 ID，只查询原确认回执。旧确认回执不能清掉随后产生的未知操作。
  关闭网页且已有停止证明时禁用接管按钮，人工确认入口仍可用。
- 取消/结束等待正在收尾的 grant、takeover 和 park；显式停止失败继续上报。
  隐式浏览器清理失败单独保留 fenced/error，不篡改已知原生执行结果。
  关闭先中断逻辑等待、排空命令与 receipt 查询，再关闭监听及存储；迟到结果不能在数据库关闭后落库。

真实 Codex0.166.0 暴露了此前未支持的原生 MCP 单次确认：
`mcpServer/elicitation/request`，`mode=form`、`_meta.codex_approval_kind=mcp_tool_call`、空 object schema。
现只接通该窄形状，沿用授权页；批准返回 action=accept/content={}，不发送 session/always persist。
任意字段表单、URL 流程及不匹配身份仍不支持，未自动批准绕过原生确认。
协议参考 [官方 app-server 文档](https://learn.chatgpt.com/docs/app-server)。

截图联调发现同页第二代后台 `Page.captureScreenshot` 可一直不返回，15 秒后正确归为 unknown；
CDP trace 显示之前的导航、快照和输入均已完成，因此不是 PNG 校验或 Claude 专有传输问题。
`8aec9f6` 将固定截图命令改为主进程拥有的
[Electron capturePage](https://www.electronjs.org/docs/latest/api/web-contents#contentscapturepagerect-opts)，
使用 stayHidden/stayAwake，截图前后复核原 generation/状态，仍限 15 秒与 8MiB/PNG 签名。
这是直接截图路径，不是未知操作超时后的自动重放；其余操作仍使用 agent-browser/CDP。
独立八代同页实验逐代先聚焦工作台，前后网页均无原生焦点、工作台保持焦点，View 始终 underlay，
真实 PNG 返回且严格退出 0；单测另覆盖接管后的迟到图与旧代次拒绝。

最终截图修复构建另重跑独立真实父子命令管道六项：375337 字节 PNG 经正式 IPC 返回并视觉核对，
去重/异内容拒绝、旧引用、丢 ACK 后只读查询、FIFO 接管重验及同页新代次均通过，严格关闭退出 0。

主 Agent 独立验收：

- 最终构建的真实 MCP HTTP/SQLite 与受控执行器/宿主共 15 项：身份隔离、去重、取消与终态撤权、
  ledger 不落 fill、跨执行/重启限制、人工确认不重放/不改原生结果、旧回执不能清除新集合。
- 真实 Electron + 正式服务 CLI + Codex/Claude 原生 CLI，在隔离回环模型服务下，普通与本机群会话均完成
  snapshot→navigate→fill→click→snapshot→screenshot；真实 DOM 只有一次点击，图片实际到达模型输入，
  Codex PNG 379178 字节、Claude PNG 379302 字节，正常释放租约，群 roster 与浏览器工具同时可用。
- 双引擎接管续行均保持同一原生会话 ID 与同一 WebContents；旧引用明确 not-sent/needsSnapshot，
  新快照读取受控人工修改值后才点击，只有一次点击，新代次图片进入模型，最终严格退出 0。
  这里人工修改采用受控测试入口；真实 OS 输入/遮罩证据仍归此前 3B1，不混作本轮真实鼠标证据。
- 实际 Electron 界面验证未勾选禁用、集合冲突、重新读取必须重新勾选、丢 ACK 只查原 ID、旧确认不清新限制。
  界面测试的额外未知记录使用隔离 fixture 元数据；真实命令未知/持久门禁另由上述服务与 IPC 验收覆盖。
  浅/深主题稳定后 axe 均 0 violation（选择器箭头保留一个 incomplete），CSS 720 宽时无横向溢出。
  主题动画中即时扫描曾出现中间色对比度告警，动画结束后消失；没有以过渡帧报告稳定主题失败。
  两次实际工作台均通过原生确认正常退出 0，自有临时配置和自动化会话已清理。

相关回归：Server 85、Desktop 120、Web Workbench 115；Codex 单次确认 22 项通过、2 项原有 opt-in 跳过。
构建、全仓格式及类型检查通过。实际 Electron 44.10.2、agent-browser 0.38.2、Codex0.166.0、Claude2.1.321；
受控回环模型不证明公网模型自主任务能力，Linux 本机证据不替代 macOS/Windows、打包或真实远端部署验收。
跨设备浏览器仍不做，Memory 整理/上下文注入仍后置，用户《细节优化TODO.md》未修改。
