# 试用细节优化（2026-11-16）

用户授权按根目录 `细节优化TODO.md` 开始优化，覆盖该文件此前“现在可以忽略”的备注。
保留原文件作为用户记录，本实现文档跟踪落地和验收；不改写原清单。

## 实施顺序

一个编码 Agent 串行实现并自评审、完成必要回归和原生验收；Root 负责规划与需求确认。每个独立绿色检查点提交。

| 批次 | 原条目  | 目标                                                                                            | 状态                                    |
| ---- | ------- | ----------------------------------------------------------------------------------------------- | --------------------------------------- |
| A    | 1、2、3 | 执行设备原生配置默认路径、首次导入引导、默认 Agent/工作目录、直接输入新会话、自动标题与手动改名 | 主 Server 完成，worker 见 D             |
| B    | 5、8、9 | 首开资源登记、引用 `~/.agents/skills`、Codex/Claude MCP 初始化与后续导入、启动提示词资源管理    | 已完成并联合验收                        |
| C    | 4       | 消息复制/引用、折叠推理和工具、真实推理档位、按回合的轨迹与时间线                               | 主/worker会话完成并联合验收             |
| D    | 6、10   | 远端二进制路径探测、Linux Server 上传安装、本机/远端启动停止管理                                | D1/D2/D3/D4源码完成                     |
| E    | 7       | 同机 Electron 浏览器多标签、人工打开操作后交给 Agent                                            | E1–E5 完成；真实 CLI + 受控模型验收通过 |

## 行为约束与验收

- 设置、默认目录、导入与执行由 Server 负责。默认路径取执行设备用户目录，不解析为浏览器用户的目录；默认目录可用且不要求每次手选。
- 引擎原生配置首次发现后提示导入，显式确认读取秘密。后续应用独立管理，不持续同步或回写原生配置。默认 Agent 可变，会话创建后的 Agent/引擎仍固定。
- 会话先展示输入界面，首次提交创建会话并发送；避免响应丢失后重复创建或重发。标题可手改，手动标题不被自动更新覆盖。用户确认“首轮回复后总结，手动更改后不覆盖”；标题总结使用独立受控请求，不改变主会话上下文，不允许工具副作用，同 Agent 仍串行。失败保留临时名，不阻塞主会话。
- 资源库首开自动发现并登记可支持的默认 Skills/MCP 定义，不启动 MCP、不自动启用。Skill 引用原目录，外部修改下一轮可见；MCP 仅初始化复制，后续由应用管理。额外来源/后续重导入显式预览，不支持项说明原因。资源登记与启用分开，仍由各 Agent 显式选择；MCP 秘密不进入列表、日志和 renderer。资源库集中管理各 Agent 现有启动提示词，与 Agent 配置页编辑同一份 prompt.md，遵循新会话生效规则，不另加共享覆盖或模板继承。
- 轨迹参考 DeepSeek Harness 的回合/事件与时间线交互，自行适配现有事件协议；只显示引擎实际返回并记录的推理和时间，缺失数据标为不可用，不推测隐藏推理或补造调用耗时。保持历史恢复、事件去重、跨会话隔离与凭据遮蔽。
- 远端首批仅 Linux，复用 SSH 指纹确认、literal argv 和严格生命周期；先探测再补手填。不把失败或未知安装/停止当成功。保留直接 HTTP 与用户 TLS 反代，内部 IPC 不公开。
- 浏览器保持每 Agent 隔离、同机可信 Electron 宿主。多标签纳入租约、快照失效、未知副作用和人工接管门禁；取消期间不续行，不做跨设备网页操作。
- 每批跑相关服务/协议/界面回归与格式/类型检查，界面另做实际浏览器或 Electron 验证。打包产物须重新构建才含新功能，不把旧 AppImage 当本轮新版本。

参考：[DeepSeek Harness trajectory](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/client/ui-trajectory/README.md)。
本轮不改变 Memory 整理/额外上下文注入与子话题的后置安排，也不替代待运行的 macOS CI/DMG。

## A1a：服务端默认设置基础

基础接口检查点 `67ac081`。新增执行设备级 preferences/nativeDefaults 接口，SQLite 保存默认 Agent、默认工作
目录、引导处理状态及 CAS revision；默认工作目录为应用私有数据目录的 workspace。
共享宿主、Electron preload 与 Dashboard 窄桥均接通；设置写入遵循服务可写门禁，
renderer 更改目录需当前客户端目录选择授权。原生路径只返回文件位置，不读认证正文。

Root 使用独立临时 HOME、数据目录和真实 Server 进程通过 HTTP 验证：初始默认值、
执行用户原生路径、实际 workspace、CAS 旧版本409、未知 Agent409、多余字段400及
无 token401。严格停止并重启后默认值一致；无模型调用，测试服务与临时目录已清理。
界面引导与直接创建会话仍由后续检查点接入，不把此接口基础当整批完成。

## A1b：首次提示与默认设置界面

界面检查点 `7f256a1`。侧栏新增默认设置页，非阻塞首次提示可进入原生导入或明确选择不再提醒；进入导入页
不会标记导入完成。Codex config/auth 与 Claude settings 建议路径来自当前 Server，
显式用途选择后才能预览。设置草稿、CAS 冲突和原未知提交在跨面板时保留，换 Server
实例清理旧设置，未知只读核对后由用户结束，不自动重发。

全 Web 227 项、相关类型与 Desktop/Dashboard 构建通过。Root 用真实 Dashboard、
Chromium 和独立临时 HOME/合成配置经实际控件验证提示→原生建议路径授权→可导入
预览，未确认导入、无合成密钥显示；设置默认 Agent/默认目录、明确不再提醒后刷新
读回一致。浅/深截图已查看，900px 桌面无横向溢出/错误。自有浏览器、Dashboard 和
Server 已退出，临时数据清理。此批尚未包含首聊直接创建或自动标题，不扩张完成范围。

## A2a：首聊原子创建与手动改名协议

检查点 `431ec76` 新增固定首聊 POST 与只读回执 GET；原请求 ID、会话 ID 和执行 ID
独立稳定，事务同时保存意图、会话和首条排队执行，commit 后才注册 Runtime/发布有序
事件/入队。重复 POST 返回409，不根据变化后的默认设置重新解释或发送。项目默认目录
优先，专用群会话拒绝普通改名。标题带 revision/source，手动改名走 CAS 并保留主会话。

Server8、broker5、Core21、Storage21相关测试与构建/类型通过；注入执行入库失败时
完整回滚且 adapter 未启动。Root 另用真实 HTTP 和原生 Codex/本机受控模型完成首聊、
重复及更改 input 的同 ID 拒绝、手动名称/旧 CAS、默认值变化后原回执保留、坏目录和
旧偏好拒绝且无幽灵会话、同会话第二轮及严格停止/重启读回。两轮恰两次模型请求，
未调用外部账号，临时服务已清理。界面与自动模型标题由 A2b/A2c 承接；设备 worker
独立会话入口的固定桥和界面联通列入 D，不用主 Server 成功替代该范围。

## A2b1：直接首聊与手动改名界面

检查点 `299484a` 接通主 Server 的首页、侧栏和项目首聊入口：直接输入首条消息，
Agent/目录默认折叠，配置读取失败可显式重试，IME 不触发误发送。未知请求只读核对；
可明确放弃重发并创建新 identity，原意图仍保留。改名客户端使用 CAS，原稿与未知保存
跨面板保留。设备 worker 旧表单仍由 D 联通。

完整 Web233及追加标题客户端2项、两类构建和类型检查通过。Root 真实 Dashboard/
Chromium/原生 Codex+受控模型验证，夹具只延迟首聊 HTTP 回执10秒：提交中继续输入，
ACK后正式会话 composer 保留完整后续草稿且仅一轮执行，未自动发送。实际控件改名后
标题/侧栏更新，切其他页面再回来草稿与名称保留。浅/深截图已查看，980px无横向溢出
或错误。浏览器、测试代理、Dashboard、Server及临时配置均已清理。自动模型标题仍待
A2c，不将首消息临时短名称为模型总结。

## A2b2：原子创建/绑定/默认 Agent 与首聊衔接

检查点 `71bb119`。新增固定 Agent 初始化 POST/回执 GET，把 Agent、可选配置绑定、可选默认偏好和原
意图放入单一 SQLite 事务；preflight/文件准备失败不产生半配置 Agent。保留普通无
配置 Agent 的创建，不依赖登录。创建页预选同引擎已有配置，无默认时预选默认勾选；
进入配置页再返回保留草稿，成功后刷新快照和偏好再进入首聊，避免旧 revision 冲突。
原未知提交只读核对/明确放弃，不重复创建。

完整 Server342、Web240、broker6、构建与格式检查通过。Root 独立真实 HTTP/原生
Codex受控模型验证原子绑定+默认、重复拒绝、CAS无半记录、null配置普通Agent、直接
首聊与严格重启回执/绑定保持。另真实 Dashboard 经控件预选创建默认助手、配置管理
往返保名称/引擎/配置、创建后直接首发，无旧偏好409且1轮执行；未配置Claude无需登录
可创建并进入配置页，刷新后新会话仍自动使用之前已配置的默认Agent。截图已查看，无
页面错误；自己的浏览器、测试代理、Dashboard/Server及临时数据已退出清理。

## 后续批技术承接（尚未实现）

B 的 MCP 导入分别读取原生结构。Claude 用户/本地范围位于 `~/.claude.json`，项目
范围可来自 `.mcp.json`；与模型连接的 `.claude/settings.json` 分开。依据
[Claude MCP 官方说明](https://code.claude.com/docs/en/mcp)。不执行 `headersHelper`，
不把变量替换解释为 shell，不静默丢弃原生工具白名单/黑名单或未知认证限制。
不支持的服务器项应在预览中说明，秘密留在 Server。提示词管理复用现有 Agent 文件。

D 只读预研确认的实施拆分：

1. 登记前 SSH 信息与指纹确认/认证后探测分开；原 `validHostInput` 要求完整执行路径，
   不能直接用于首次探测。复用共享 host-key 与 `SshConnection` 的 literal argv；
   返回 PATH 能发现的绝对程序、平台/架构及 home，缺失仍允许手填，不声称全盘搜索。
2. 正式 Linux x64 SEA 五文件包验证、受限 SFTP 独占上传、新目录 manifest-last、
   回读 hash 和原始声明保留。未知结果只读核对，不重复上传/覆盖。核对包一致性不能
   冒充发行者签名；不自动安装 Node/Codex/Claude。
3. Electron 本机管理窄桥独立于已连接主 Server，才能在上游离线时安装/启动/停止本机
   服务；不全局放宽 Workbench ready 门禁。远端 SSH 业务仍由可连接的 Server 承担，
   不建立第二套 renderer 或 Electron SSH 凭据库。Dashboard 无离线恢复本机服务能力。
4. 包来源明确绑定设备/选择代次：Electron 主机、主 Server 文件系统与 SSH 目标不可
   混用裸路径。当前 AppImage 仅返回受验 Server executable，尚非完整可安装五文件包；
   内置安装需构建时另纳入原始发行集合及固定索引 hash，不能运行时拼凑许可证声明。
5. 复用 worker 固定 role/instance/status/start/stop，拒绝 worker 接管 primary；独立
   本机 primary 使用独立的显式管理路径。owned 停止走完整 IPC/浏览器清理，attached
   普通断开不停止服务。补设备 worker 的首聊/回执/改名固定桥，复用 A 批实现。

上述为下一批承接，不是已工作的安装器、已完成远端首聊或新增交付产物。

## 浏览器交互补充确认

用户对 E 批进一步明确：

- 手动浏览期间，Agent 可继续处理其他工作，但禁止自动操作浏览器；不暂停整个 Agent
  队列，不用伪造 execution 租约来代表人工页面。
- 支持网页链接打开新标签以及登录弹窗，不能只做应用自己的新建按钮后继续全部拦截。
- 空闲人工浏览结束后，向该 Agent 发“浏览器已可用”系统消息，不要求另填任务。
- 系统消息优先投递给该 Agent 当前执行的会话，空闲时投递最近使用的会话，按普通
  消息排队执行；不作为 native steering。

实现上冻结目标和意图，交接回执确认后只派一次，未知核对不重放，不伪装成真人群消息
绕过既有群路由。尚无会话时采用记录就绪并提示无可投递会话，不暗中创建上下文。
现有执行接管仍保留原会话自动续行、取消后不续行规则。

群成员会话作为通知目标时，通知通过该群成员专属会话排队，仅该 Agent 可见；
不广播到群 transcript，也不伪装真人消息触发其他成员。Agent 最终回复进入原群，
并继续遵守既有显式分派规则。此确认属于 E4 后续范围，E1 不实现通知投递。

## A2c：独立原生模型标题与严格收尾

检查点 `f34cf06`。首个成功回复后，使用冻结配置在独立临时 HOME/cwd 中生成短标题，不恢复主原生线程、
不带 Agent prompt/Memory/Skill/MCP；同 Agent 执行位保留到辅助进程实际结束。Codex
通过实际 app-server initialize userAgent 限定已验证的0.168.0及零工具flags，未知版本
明确保留临时名，普通聊天不受版本限制；Claude 使用SDK tools:[]、关闭持久会话和hooks。
project_doc_max_bytes=0另经自有Git/AGENTS canary红绿探针验证，标题不读取祖先项目文档。

公开 titleGeneration 区分运行、应用、失败、未知、取消和被人工名称取代，带观察起止与
stopConfirmed。模型失败/无效结果/超时且已停不会让主回复失败，不自动重跑。手动名
和版本保护拒绝晚到覆盖。命名阶段禁用旧 native steering，普通消息仍排队。cleanup
未确认保留原handle/Agent位，前端仅在Server派生可重试时显示停止入口；重启后无活
句柄/stop proof则保留unknown，不能凭主回合历史解除，也不新增跨重启PID误杀回收。

完整 Server353、Web242及相关原生adapter回归、类型和两类构建通过；可选外部native
测试分别保留Codex2/Claude1/client1既有opt-in skip，不把skip记为执行通过。另实际生产title
engine双原生探针各1模型请求/零工具，原Agent提示词未入辅助请求。Root独立Codex
未公开工具负例返回unsupported exec_command，未执行；各探针配置和临时文件已清理。

Root真实Server/原生Codex+Claude/本机合成模型集成验证：两引擎自动名称、辅助无工具/
原提示词和已知secret隔离、同Agent下一执行等待、原主会话后续历史没有标题指令、人工
CAS优先、无效标题后主回复成功且不再命名、真实取消仅停辅助、严格停服中断原生辅助
并在重启后不重放。没有使用真实登录账号或外部模型。

最终真实Dashboard再验证自动名/侧栏，10秒迟到首聊回执不覆盖已应用名称；实际控件
改名后第二轮原生回复仍保人工标题，2轮无页面错误，截图已查看。自己的浏览器、测试
代理、Dashboard/Server和临时HOME全部清理。旧AppImage未重打，本轮证据属于新源码。

## B：原生资源登记与显式导入检查点

- `3380a70`：Server 启动时从执行用户 HOME 首次登记支持的 Codex/Claude MCP，
  不启动 MCP、不自动加入 Agent。Skill 持续发现 `~/.agents/skills`，引用原目录；
  顶层目录链接保留原路径，内部链接仍不得越界或形成循环。稳定来源 ID 和 tombstone
  防重复与删除复活；MCP 首次复制后不持续覆盖应用修订。来源缺失、解析失败或不支持
  的项只产生安全元信息。Skill 每轮发现共享 32 MiB 读取预算，不能因失败项无上限读文件。
- `3ea994a`：固定 discovery DTO、Node/Electron/Dashboard 和 worker 读取桥、资源页默认
  折叠的来源说明。保留 ResourceClient 原草稿及 unknown 门禁。API 8、Web 14、Broker 6、
  远端 policy 2 条相关回归与两类客户端构建通过。
- `744f05f`：MCP 私密预览、显式确认及纯 GET 回执。显式重导入创建新副本，不覆盖应用
  既有修订；原生来源变化在登记前拒绝。确认先持久 submitted 门禁，部分成功/丢 ACK
  保持 pending，绝不重放。成功后移除预览中的私密定义，只保留原 revision 摘要；资源
  后续已删除时回执列出 unavailableResourceIds，不复活原资源。完整资源回归 39 条通过。

Root 独立真实验证均使用合成 HOME，未读取实际个人 Skill：

- `/tmp/cwb-trial-native-discovery-root.mjs`：真实启动自动登记双引擎 MCP 和目录链接
  Skill、新 Skill 在 GET 时发现、公开 DTO 无私密 canary、未启动 MCP/无模型请求；
  应用内 revision 2 修改跨原生变化及重启保留，删除后重启不复活。
- B2a 真实 Dashboard/Chromium：来源 details 默认折叠，展开显示三种缺失状态及
  Skill 原目录/MCP 首次复制/不自动启用说明；测试服务、浏览器与 HOME 已清理。
- `/tmp/cwb-trial-mcp-import-root.mjs`：真实 HTTP 预览不登记、额外字段 400、来源变化
  409、确认成功/重复 409、应用修改后原回执不变、删除并重启仍保留不可用引用，零模型请求。

后续 Node 检查点新增独立 `codex-mcp`/`claude-mcp` 来源授权，复用文件元数据选择器，
不复用账号或供应商配置 grant。worker 外层 journal 只保留原 requestId、source/previewId
索引，不保存来源正文或凭据。Root `/tmp/cwb-trial-remote-mcp-root.mjs` 真实 SSH + worker
HTTP 验证：错误用途/引擎拒绝，预览无 secret，确认与原回执可读，同 requestId 不重登，
journal 无 secret，重连旧 selection 失效；worker/SSH 与隔离 HOME 已严格清理。

容量边界：私密导入账本最多保留 100 条记录；未提交预览 30 分钟后可清理，但 submitted
和 confirmed 目前不自动删除，因此累计达到上限会明确报容量错误。未实现无限历史或
自动压缩。GET not_found/pending 均不证明原确认未执行，客户端不得据此解锁重提。
此处尚不代表显式导入表单、资源库提示词集中编辑或 C/D/E 已完成，也未重打旧发行包。

### B2b2：完整共享 MCP 导入表单

Node 授权与 worker 桥检查点 `757fbd7`：账号/供应商配置与 MCP 文件使用不同 purpose，
并以当前 host、instance 和连接代次隔离；记录原 previewId，重连不可复用选择授权。
永久回归包括 Broker 7、worker 24（丢 ACK 与畸形成功回执均 unknown）、来源 policy 3 条。

共享资源页增加显式选择、预览、创建副本和只读核对。主 Server 与 worker 复用同一
McpImportClient；编辑状态独立于挂载的页面。GET not_found/pending 保持写锁，明确结束
编辑不撤销或重发原确认，保留只读入口。新增固定、最多 100 条的已开始/已确认记录索引，
不枚举未提交的私密预览，不返回文件路径或定义，使浏览器刷新后可找回原确认 ID。
旧实例的 worker 未知记录可显示原实例与当前查询实例，仅发 GET，不自动重绑或重放。

共享表单和真实 worker 组件入口等相关 Web 回归 21 条通过。最终完整 Web 57 文件249条、
Server 59 文件367条通过；Server 测试显式使用隔离 HOME，未扫描个人 Skill。
两类生产客户端构建通过，MCP UI 闭合图为 `workbench-E17koMLd.js`。源码仍不启动 MCP、
不自动启用 Agent 资源、不覆盖已有修订。此表单的最终真实浏览器验收待 Root 执行，
不能把前述 B2a 来源说明界面验收当作新导入流程验收。此时提示词集中编辑及 C/D/E 尚待实现。

### B3：资源库集中管理同一 Agent 提示词

主资源页复用 Workbench 已有 AgentDocumentsClient 和原提示词编辑器；worker 将同一
RemoteAgentDocumentsAdapter 提升至 Workspace，同时供 Agent 配置页和资源库使用。
只在展开提示词区后读取文件。编辑仍保存同一个 Agent 的 prompt.md，保留 CAS、原提交
unknown、后续输入和各 Agent 草稿；不新增模板继承、项目覆盖或 Memory 注入。

新增真实 Workbench/worker 入口及共享草稿、冲突、未知状态回归 3 条，相关文件编辑
回归合计 15 条通过。完整 Web 58 文件252条、两类生产客户端构建通过，UI 闭合图
`workbench-Cmvch2PV.js`。该块未改 Server 行为，沿用 MCP 块的完整 Server367条结果。
本检查点提交时最终真实浏览器联合验收尚待执行；后续结果见下文。旧发行包未重打，C/D/E 未实现。

### B 最终联合验收（2026-11-17）

Root 使用最新 Dashboard/Chromium 实际选择 Claude 专用来源 `.claude.json`，预览支持项及
unsupported 项，显式确认仅创建一个副本，页面没有合成 secret。刷新后，原 MCP 确认
记录可只读恢复 confirmed。资源库提示词草稿跨 Agent 配置页保持，Agent 页保存后回到
资源库内容一致；合成外部 prompt.md 更新后，旧 CAS 保存拒绝，本地草稿和最新文件
分别显示，明确比较保留草稿后可以保存。

截图 `/tmp/cwb-trial-mcp-prompt-root.png` 已查看。测试浏览器、Dashboard、Server 和
临时目录均已关闭清理。B 已完成编码及本轮联合验收；MCP 记录容量上限仍如上，不新增
Memory 注入。后续继续 C 的独立安全轨迹契约与持久化，不将旧事件补造为真实时间数据。

### C1：安全轨迹契约与持久化（2026-11-17）

新增独立 TraceObservation/TraceLedger，不改变 NativeToolCompletion 的 metadata-only
边界。运行中 execution 的 attempt、原生 thread/turn 必须精确匹配；Agent/会话身份由
Server 推导。eventId 去重，旧 revision、身份冲突及终态倒退均保持原记录。全局事件只发
轻量身份和 revision，正文不进入 snapshot。

文本先在完整有界字段上遮蔽已知秘密，再按 UTF-8 字节截断；超大字段整体省略，图片和
编码数据不存储，工具 input/output 仅允许已定义类型，URL 只保留安全 origin。每 attempt
限制256项、2048次普通更新及1MiB正文，达到上限仍保留已有项终态。时间只接受明确的
engine/observed 来源；没有时间就不编造耗时。分页 through 是当前投影的序列上界，
不是不可变历史快照；后续客户端必须订阅优先并追赶 through 后的更新，保留较新 revision。

完整 Server60文件372条、Storage8文件25条、runtime-core4文件21条及 Server 依赖构建
通过。Root `/tmp/cwb-trial-traces-root.mjs` 使用实际 RuntimeService/SQLite 与受控 adapter
验证错误身份拒绝、去重、revision顺序、会话隔离、SQLite无秘密 canary，以及实际 snapshot
和 trace.updated 不含正文。执行、服务和临时目录已清理。本块尚未接原生事件采集、HTTP
轨迹读取或 UI，C2/C3/C4 仍待实现；旧发行产物未重打。

### C2：原生公开事件采集（2026-11-17）

以实际安装 Codex 的 `app-server generate-json-schema` 产物核对字段，接入公开 reasoning
summary/text delta、item started/completed。按索引汇总同一 reasoning item，完成正文校对
已有片段，不把 delta 与完整正文重复相加。工具只取 command/aggregatedOutput、文件
path/diff、web query；MCP/dynamic 仅名称和状态，不复制任意参数/结果。Claude 使用已完成
assistant 的公开 thinking 块，不保存 signature/redacted_thinking；Bash 文本结果、文件路径、
WebSearch query 按名称白名单采集，其他工具只有安全元数据。本块没有开启 Claude token
级 partial streaming，也不限制普通 Codex 对话为标题功能的受验版本。

原生 durationMs 明确存在时使用 engine 来源，否则只有实际观察到开始/结束的区间使用
observed 来源。仅有完成或完整 thinking 的记录不补造耗时。取消或确认关闭时仍未完成的
item 标为 unknown；不把关闭确认当作工具成功。原有 metadata-only tool.completed 不变。
所有正文仍经 C1 保存前安全处理，adapter 的有界累积器超限整体省略并保留省略标记。

Codex 32条通过、2条原生 opt-in 跳过；Claude17条通过、1条原生 opt-in 跳过；Server相关
39条通过，依赖构建通过。新增实际 adapter 子进程 fixture 和 collector 回归覆盖公开思考、
私密字段排除、身份/终态、时长来源和累积预算。另以
`/tmp/cwb-trace-native-c2-coding.mjs` 运行实际安装的双引擎，受控本地 provider 各2次请求，
真实 printf 工具的 input/output、完成状态和时间来源经 Server 写入 SQLite 验证通过；服务与
临时目录严格清理。此处工具实测之后，Root 已补充实际原生公开 reasoning/thinking 响应验收，见下文。C3固定读取桥
和C4界面仍待实现，旧发行包没有更新。

### C3a：固定分页读取通路（2026-11-17）

主 Server 增加固定 GET `/conversations/:conversationId/traces`，worker 增加原设备实例绑定的
固定代理。Electron preload、共享 Node broker、Dashboard 操作表及 Web 窄桥已联通
`conversationTraces`/`remoteConversationTraces`；不开放任意路径请求。查询字段、身份、游标、
GET 正文及远端完整 DTO 严格验证，未知字段不会由 AJV 静默丢弃。worker 仅对正文再次遮蔽
连接凭据，不改写 thread/turn/item 身份。页数上限100，单页另有2MiB预算与继续游标，适配
既有有界传输。

Server 相关2文件61条、Storage8文件26条、core5文件22条、broker8条通过；Server/桌面
依赖构建与相关类型检查通过。回归包含真实 worker HTTP读取（受控 SSH transport）、
原实例门禁、正文含SSH密码而原生ID含同子串的分离处理、畸形上游DTO502、跨执行大页
字节预算及续读不漏项。此时共享轨迹 projection 和显示尚未接入，不能称轨迹界面完成。
C3b将以独立历史/live游标实现subscribe-first与分页期间更新追赶。

### C3b：历史与实时投影（2026-11-17）

新增页面无关 TraceClient 与不可变来源适配器。先订阅再读首个历史页，历史 through 游标
与 live after-through 游标独立；历史页尚未读到的 item 如果已被更新移出原上界，live 追赶
仍会读到。同一完整原生身份按 revision 合并，迟到历史不会覆盖较新的实时记录。切会话、
关闭或设备代次改变后晚读失效，首次读取失败可显式重试，不把失败变为无轨迹。

primary 来源在读取前后复核原 instance，worker 来源不订阅本机 SSE，只有活动 view 使用
2秒只读轮询且关闭清计时器。事件刷新以150ms合并；历史按50项显式继续读取，客户端缓存
限制1000项/8MiB并明确limited。没有后台全会话无限缓存，也不改写或重放任何执行。

新增6条竞态/来源回归通过，完整Web59文件258条及Web类型检查通过。mandatory现代Web
指导已实际search/retrieve；本块只实现状态层，不新增可见布局或新浏览器API。C4仍需把
投影接入消息/轨迹界面并做实际交互验收，当前不能称用户已能浏览轨迹。

### C 最终联合验收与界面（2026-11-17）

C1 `127fdfd`、C2 `7d412c3`、C3a `c806fc1`、C3b `ea2716a` 后，C4 将共享会话界面
接入主 Server 和设备 worker 的独立来源。对话/轨迹 tabs 使用标准按钮、ARIA关系和
roving键盘；推理/工具 details 默认关闭。复制按钮反馈成功/失败，HTTP无Async Clipboard时
使用显式用户操作内的有界复制fallback；引用使用原文追加现有草稿并聚焦输入框，不发送，
浏览器续行系统占位不提供用户消息引用。历史Codex档位来自执行记录，Claude标明引擎未提供。

轨迹按轮/attempt列出公开推理和安全工具摘要；未记录的主回合/请求时间不补造，标题辅助
调用单列。额外严格observedWindow保留adapter真实观察起止窗口，同时独立保留engine
报告durationMs。条带只映射观察窗口，不用engine时长倒推绝对起点；无窗口不画假条带。
原始字段预算、存储/DTO严格校验与worker正文遮蔽继续适用。

Root `/tmp/cwb-trace-native-root.mjs` 与派生reasoning helper 使用实际Codex/Claude及本地
受控provider验证公开reasoning/thinking、printf真实工具input/output/completed和非负
engine/observed时长，通过原生adapter、Server到固定GET；Claude signature canary不进
公开page，错会话execution查询404。不是外部账号/模型请求，也不是Claude token级UI流。

Root 实际Dashboard/Chromium（`workbench-DYv-q2lk.js`）验证双引擎真实轨迹：details全默认
关闭、Codex历史low/Claude未提供正确；quote保留已有草稿且追加助手原文，无额外回合，copy
显示已复制；ArrowLeft切tab并保留正确焦点。engine duration与observed区间独立，无时长的
thinking不画条带；3项历史刷新后恢复，无alerts，980×900无横向溢出。浅/深截图
`/tmp/cwb-trace-light-root.png`、`/tmp/cwb-trace-dark-root.png` 已查看。所有浏览器、
Dashboard、Server与临时HOME严格关闭清理。之后仅将空details说明改为“暂无已读取”，避免
分页未读时误断言引擎未提供，针对性回归和最终构建通过。

完整Web60文件263条、Server60文件373条（合成HOME）、Storage8文件26条、core5文件22条
通过；Codex32条通过/2条原生opt-in跳过，Claude沿C2的17通过/1原生opt-in跳过。C4真实入口
相关31条、最终投影/界面11条通过，Desktop/Dashboard生产构建通过。C完成本轮主/worker
会话范围；D远端安装/本机管理、E浏览器tabs仍待串行实施。旧发行AppImage/SEA未重打，
macOS CI/DMG和Memory额外注入没有扩展。

提交前额外安全检查发现：running reasoning/tool快照可能只收到已知secret前缀，普通完整值
遮蔽会让早期前缀留在SQLite/WAL。`08e15a2` 复用SecretOutput对running/unknown快照保留
潜在后缀，未完整结束不flush；确认完整终态仍遮蔽完整值。新增回归先真实red复现SQLite/
WAL泄漏，再验证运行片段、完整片段及unknown收尾均不落前缀。新增后Service37+归一化3
共40条针对性回归及Server依赖构建通过；前述完整Server373条是新增该用例之前的结果。
Root `/tmp/cwb-trial-traces-partial-root.mjs` 独立验证20字符known-key前缀立即查询SQLite和
-WAL均不存在，rev2完整内容/rev3完成后仍无key、3次事件无正文，服务与临时目录清理。
此修正不改变UI资产。最终文案构建为 `workbench-BULKHrt1.js`，与实际UI验过版本仅空状态
说明不同，原生公开thinking和非token级Claude说明保持不变。

### D1a：登记前 SSH 指纹与有限探测（2026-11-17）

新增独立bootstrap target，仅包含SSH连接信息，不再要求完整HostInput的Node/API/服务路径。
无密码challenge后，显式确认相同指纹才接收本次凭据并认证；challenge单次、60秒有效，
共享host-key确认与SSH配置构造。探测不登记host、不建立owned或forward，不保留密码；
接受指纹后可保存known_hosts信任，设备最终登记仍走独立preview/confirm。

固定shell只保留原PATH前32个绝对目录（总量16KiB），再补常见目录；command-v结果必须
absolute、普通可执行文件，不运行候选、不source/eval、不全盘搜索。uname固定系统路径。
返回home、platform/arch及Node/Codex/Claude/cwb-server路径，缺失由后续表单手填；只有
Linux x64标supported，不暗示已安装引擎。stdout/stderr合计32KiB、整体15秒、严格NUL
协议/字段/UTF-8边界，不回显任意远端错误。关闭探测SSH连接保持严格。

固定HTTP与Electron/Dashboard窄桥已接通，每客户端独立challenge授权、断连失效，密码
不能进入preview。Server相关29条、共享SSH5条、broker9条、Server/桌面依赖构建及全仓
类型检查通过。Root `/tmp/cwb-bootstrap-probe-root.mjs` 实际加密SSH验证空格HOME和
custom PATH优先，Node/Codex/Claude/Server及同名uname候选marker均未执行，错误指纹
拒绝、单次probe返回绝对路径、重放拒绝、known_hosts/host不提前保存且密码不落盘。
所有临时SSH/manager/目录已清理。此时D1表单尚未接入，D2安装/D3管理/D4worker首聊未实现。

### D1b：共享探测表单与联合验收（2026-11-17）

共享HostForm在完整登记前支持仅填写SSH连接信息获取指纹，显式勾选后才输入本次密码并
探测；发出后清空密码，不复用于设备连接。探测期间其它路径仍可编辑，回执按目标和字段
版本门禁，仅回填未改空字段，用户后来清空的值也保留。更换target/认证/身份文件会失效
旧proof和结果，只清旧自动值，保留手填值。默认发现SEA时选单文件分支而不强制Node；
用户明确选的模式/路径不被覆盖。Codex/Claude继续使用原有可选输入，可手填/修正。
API origin不推测，固定端口、完整设备preview/confirm及直接HTTP路由不变。

mandatory现代Web指导已实际search/retrieve并读forms/accessibility，使用原生label/input/
checkbox/button、可见状态/错误，不加依赖或模态阻断。新增4条共享表单回归及既有设备页
相关16条通过；完整Web61文件267条、Server61文件378条（合成HOME）、共享SSH5条、broker9条
通过，Desktop/Dashboard生产构建和类型检查通过，UI为`workbench-DwDex_Zn.js`。

Root `/tmp/cwb-bootstrap-ui-fixture-root.mjs` 实际Dashboard/Chromium加自有SSH验证：仅
hostname/username/port即可challenge，无需API/name/path；确认后password控件消失，
5秒ACK期间手填dataDir保持，空白默认自动选择SEA且server/token/codex/claude绝对路径正确。
第二次probe期间改Node模式并手填node，回执保留mode/node/data；改target后旧自动token
清空、结果失效而手填data/node保持。无alerts/横向溢出，浅深截图
`/tmp/cwb-bootstrap-light-root.png`、`/tmp/cwb-bootstrap-dark-root.png` 已查看。浏览器、
Dashboard、Server、SSH及临时HOME均关闭清理。D1已完成，D2上传安装、D3独立本机服务管理、
D4worker首聊联通仍待实施；未重打发行包，也未自动安装引擎。

### D2a：正式五文件源与保守 SFTP 后端（2026-11-17）

`1c158ef` 新增 Node-only `@cwb/server-connection/server-package`：主 Server 上的正式
Linux x64 五文件包必须包含 cwb-server/README.txt/THIRD_PARTY_NOTICES.txt/SHA256SUMS/
manifest.json，opened-FD 有界读取、文件身份/模式/SHA256/ELF 与原 manifest 一致；二进制按块
读取且不执行，原始 notices 不改写。冻结 metadata 和 bundleHash 仅为完整性引用，不是发行者
签名认证。`0aecced` 将曾有效来源的改坏/移除/不可读统一作为确认冲突409，首次无效包仍422。

`9f09f78` 的固定 SFTP 只接受独占新目录和五个固定名，wx创建、manifest-last，每文件和最终
整体读回大小/hash/mode。`0d51650` 改为目录 handle 分页，最多8页/每页16条、只允许5个有效
文件名，额外项立即拒绝并严格close。不使用路径字符串执行shell，不执行或启动上传程序，
不装Node/引擎。SFTP不能证明inode归属，所以失败/未知保留目标，不自动删除、覆盖或重放；
manifest可能缺失、部分存在或完整写入但ACK丢失，文件名存在不构成成功证明。

`10afb98` 新增独立来源选择、安装指纹challenge与原请求SQLite账本，D1探测不能授权写入。
确认前校验原冻结源，任何mkdir之前持久原requestId与非秘密metadata，随后立即返回sending，
后台任务由Server生命周期持有，不随HTTP断开取消或重复。phase/reason固定白名单，区分
准备失败/不支持平台/源变化/复制待核对，不保存密码或raw SSH诊断。重复ID409，GET原回执
和分页索引只读本机账本，不触SSH；重启pending投影unknown且不重派。历史state与后来目标
verification分离，用户改目标不会被旧confirmed冒充当前一致。

`b931364` 将完整目标检查也改成后台只读inspection，避免105MiB以上哈希受客户端30秒请求
超时影响。显式inspect立即返回checking并保留previous verification/checkedAt；GET轮询完成，
重启遗留checking投影unknown、不自动重读，用户可显式再核对。没有提升所有API的全局timeout。

Root `/tmp/cwb-real-sftp-install-root.mjs` 真实隔离OpenSSH/internal-sftp上传正式包全部五文件，
install与独立inspect读回一致；目标含空格、引号和`;$()`按字面处理，重复目标拒绝且source.stream
调用数0，未执行binary。真实HTTP验证sending立即返回到confirmed、duplicate409、只读index、
matching后外部README变化变unconfirmed且历史confirmed保留、Server重启原ID仍拒重放。
`/tmp/cwb-install-source-change-root.mjs` 验证README改坏/删除均409、无回执/索引行且目标未创建。
`/tmp/cwb-install-async-inspect-root.mjs` 真实SFTP验证后台checking到matching、保留previous
verification、后续外改unconfirmed，重建manager后unknown且GET/index不创建SSH，SQLite无密码。
Root服务和本机临时目录清理，专用Docker保留给后续UI验收。

本批针对性Server4文件48条、storage26条、remote-runtime10条、server-connection24条及生产
Server build/全仓format/types通过。尝试完整Server suite的临时HOME加递归清理命令被自动审批
拒绝，命令未执行；本次未重跑完整Server suite，不把既有全量结果归于此批。来源/安装共享UI为
下一检查点，D3/D4尚未完成，既有Linux发行包未重打。Root另只读SSH确认用户提供的`mac`环境
为Darwin arm64，后续临时根为`/Users/connor/Documents/tmp`（只新建自有子目录）。这提供了可用
macOS实机，替代此前仅Linux执行环境的限制；本批未向Mac写入，不声称DMG或macOS CI已实际构建运行。

### D2b：共享来源授权、安装界面与最终联合验收（2026-11-17）

Electron/Dashboard共用设备侧栏“上传安装 Server”入口。server-package为独立主Server目录
purpose，固定列表/选择/预览/确认/原回执/索引/显式只读核对窄桥全部联通；安装target的identity-file
也必须有当前client的ssh-identity授权，不能借cwd/Skill/账号权限。连接失效撤销来源和确认权；
已派发写入后的断连保留unknown分类，不以迟到409假装确定未执行，不增加每session state监听器。

共享页面无关InstallClient保留源/目标草稿、原requestId与本地待核对索引；提交后清密码并锁住原
意图，离页/返回不重复确认。sending与后台inspection只轮询本地receipt；not_found不证明未提交，
只能显式结束编辑并保留原ID供只读核对，新草稿才有新identity，不撤销安装或删除目录。索引刷新
按每ID读/更新版本合并，旧sending能变confirmed，迟到index/confirm不能覆盖较新direct read。
显示历史state、当前inspection与上次verification的时间，不伪造字节百分比、不自动登记或启动。

mandatory现代Web指导已实际search/retrieve并完整读取823行forms/dialog/progress。沿现主题，
原生label/input/select/checkbox/button、命名form/fieldset、既有native source dialog与焦点收尾，
明确来源为主Server设备而非浏览器下载目录，无新依赖。相关Web7文件37条、Desktop3文件20条、
broker2文件10条、Dashboard3文件30条通过；Desktop/Dashboard生产源构建、全仓format/types通过。
新增来源purpose也在已有选择器/Node授权回归中覆盖。稳定资产为`workbench-D6cqIdV1.js`、
`dashboard-DQLE2th-.js`、`workbench-GvVEEHTS.css`，不是新发行AppImage/SEA。

Root `/tmp/cwb-install-ui-fixture-root.mjs` 实际Dashboard/Chromium加隔离OpenSSH/SFTP验证：
专用picker选择原正式大包，SSH目标preview/check/password确认；密码清除且原表单锁定，5秒迟ACK
没有把已经轮询到的transferring降回preflight。上传中reload，索引仅1条并恢复相同requestId，后台
继续到原复制confirmed；UI显式inspect立即checking再读回五文件bytes/SHA/mode一致，密码清空。
未执行上传binary。980x900无横向溢出/noalerts/页面无合成密码；浅深截图
`/tmp/cwb-install-ui-light-root.png`、`/tmp/cwb-install-ui-dark-root.png` 已查看。浏览器、Dashboard、
Server、HOME及专用Docker SSH/SFTP容器和上下文全部关闭删除。

D2已完成；D3独立本机管理、D4worker首聊、E浏览器tabs仍待后续检查点，不自动开始或重打发行包。

### D3 开始前：owned 停止/重启语义确认（2026-11-17，尚未实现）

用户明确选择保留 Electron 管理界面，允许停止后重新启动自有 Server。覆盖原“只能
退出时停止”的限制：显式 stop 先阻止新工作，确认原 Server/browser/Presenter/IPC 全部
关闭后才显示 stopped；失败保持原对象/代次可重试并拒新 provider。显式 start 重建新的
RuntimeHost、Controller 和 Presenter，通过稳定 facade 保留窄桥入口，旧事件/回执及源
授权按代次失效，多次点击不重复 spawn。普通 attached 退出只 detach，独立 primary
显式管理和 app quit owned 严格收尾仍保持，不引入任意远端主 Server 热切换。

D3 先实现代次/生命周期底座，再 Electron-main 离线独立管理固定能力和共享UI入口。
本批先使用用户显式选择的外部 Linux x64 正式五文件包；当前 AppImage 内部 executable
不是完整安装源，不拼凑原始声明。不在 Electron main 加载 SQLite，不把 token/本机绑定
路径或凭据回传 renderer；Dashboard 不获离线本机管理能力。macOS 安装/打包仍另行验证。

### D3a：自有 Server 停止留窗口与代次重启（2026-11-17）

决定已通过`3a6afda`更新AGENTS与产品记录。`334a135`的RuntimeSession提供稳定main-only
facade，内部每次start创建新RuntimeHost/Controller/Presenter，strict stop成功前不替换原对象。
`9a86f5e`进一步覆盖同步native invalidate抛错与state监听重入：先安装single-flight再广播，
失败有可重试failed状态，不停留在伪stopping或重复spawn。prepare期间stop也保留实际新对象
供原close重试，不吞清理失败。remoteOnly错误不会在普通owned stop中被自动转换成强制退出。

main真实接入async代次factory，固定startup ownership；attached凭据消费后不可落回owned。
Browser handlers每次捕获当前Presenter并在异步回执后核对对象/实例/能力，旧操作不能影响新页。
旧gen事件/IO被fence，Node broker来源授权在stopping时清空；仅保留既有remote-only核对与停止
固定方法，不放宽普通写入。WorkbenchClient清掉旧snapshot flight/buffer，旧回执不覆盖新实例。

Electron侧栏“本机Server管理”不依赖主Server ready，自有状态/command/receipt是trustedFrame
固定IPC，带原UUID与expected lifecycle revision；重复/CAS请求拒绝，主界面不直接操作任意PID、
路径或HTTP服务。按钮stop留窗口，失败仍原host可重试；确认stopped后按钮start重建新实例。
原请求回执只在当前Electron进程内有界保留，读回不重放；Dashboard隐藏入口且固定RPC409，
普通attached不会获owned停止权限。app退出仍strict关闭owned；未加入Electron SQLite/native SDK。

现代Web指导实际重新search/retrieve forms/accessibility，完整1006行与此前逐行读取版本字节
一致，复用对应语义、状态和错误反馈。页面复用现workspace-header/agent-configuration-content/
agent-document-editor布局，未另起主题。Node生命周期/Host/BrowserHandler4文件33条、
Web4文件29条和Dashboard30条、Desktop/Dashboard源build与全仓types通过；最终布局后聚焦UI/
client9条通过。当前未重打发行包，独立primary安装/管理仍为D3b。

Root `/tmp/cwb-runtime-session-root.mjs` 真实Node子Server/合成HOME验证single-flight、Agent
持久化→stop锁移除且writes409→start新instance/原数据保留，再stop与presentation清理计数。
实际Electron45.2.3/preload/UI验证：stop立即sending到confirmed/stopped，CDP窗口仍活，停态
writes/duplicate均409；停态reload可进入管理页，按钮start新instance且原Agent保留，拒写未创建
幽灵Agent，native能力恢复。最终UmkBVH2m两轮UI stop/start均存活，布局截图
`/tmp/cwb-local-owned-layout-stopped-root.png`已查看；浅深停态截图
`/tmp/cwb-local-owned-stopped-light-root.png`、`/tmp/cwb-local-owned-stopped-dark-root.png`已看。
显式点击退出后observer记录exitCode0/signalnull、before-quit/will-quit/quit且errorDialogs0。
未证实的首夹具提前结束没有当作产品finding，最终smoke无autoquit复现。

Root `/tmp/cwb-local-attached-coordinator-root.mjs` 极简真实Electron验证独立primary连接保持
attached/browser readonly，owned stop跨preload409，profile无runtime-owned-v1、无owned fallback。
UI退出code0且无错误对话框，原primary HTTP identity实例与Agent不变，再由Root严格stop。
本批全部自有Electron/Server/profile/CDP/tmp已清理。D3a仅完成owned生命周期与可达入口；
D3b独立LocalServerManager/外部完整五文件安装与独立primary启停、D4/E仍未完成。

### D3b1：独立本机管理器与五文件复制（2026-11-17）

`455be93`增加Linux本机exclusive五文件复制：fresh validator逐项核对冻结来源的名称/顺序/
大小/SHA/权限/identity，再按固定名称在已打开的目标目录fd内独占写入，manifest最后，逐文件
fsync和最终完整复核。已有空目录/文件/symlink不覆盖；失败保留目标待核对，不伪造回滚或成功。
损坏/伪造Validated对象不能把路径或额外文件带入复制，写前409且不创建目标。共享包26条通过。

Node-main LocalServerManager使用当前profile独立的server-installations、independent-primary和
owner-only原intent/outcome账本，不在Electron载入SQLite。选择与预览按frame owner有界授权；
安装只复制明确选择的外部正式五文件，不执行任何程序，不自动启动/连接，不把现AppImage内的
单binary当完整包。receipt/index纯本地读，重启遗留sending投影unknown，原ID重复409不重放。

显式status/start/stop才执行已验证安装副本的固定service CLI；role固定primary，数据目录与
owned分开，控制socket路径长度预检，不做PID kill或任意dataDir扫描。stop须用户先显式status，
以当前instance/pid/address和私有目录dev/ino核对，再携原expectedInstanceId发新操作。未知start
保留原unknown，可显式读当前状态后用新IDstop，不要求人工adopt也不改历史结果。CLI响应仅保留
安全状态字段，去除私有binding路径，stderr/raw diagnostics不入账本或renderer。sealAndDrain收
本地任务/CLI子进程，不停止已启动独立daemon。Linux x64之外明确拒安装/启停；暂未接UI窄桥。

Node-main管理9条与受控真实子进程输出/注入变量/上限3条、Desktop类型与源构建通过。Root
`/tmp/cwb-local-manager-cli-root.mjs`使用原正式105MiB五文件实际验证：跨ownerpreview409；
install/detect零runner调用；复制confirmed；显式start为primary ready，状态无私有binding；
duplicate409且无额外CLI；sealAndDrain后新manager读同实例仍活；wrong expectedInstance拒停，
fresh status后新ID严格stop到confirmed/stopped。profile含空格，CLI使用合成HOME/TMP，无模型
调用，全部daemon/profile/tmp严格关闭清理。未重打发行包。D3b完整Electron管理UI仍待下一块；
D4与E不在此检查点完成范围。

### D3b2：Electron 离线独立管理窄桥与界面（2026-11-17）

在`8f7fb93`后端上接通固定trustedFrame main/preload方法。专用原生目录选择器只选择当前
Electron设备上的外部完整五文件；不接受renderer直接提交路径。chooser开始前捕获来源代次，
导航/renderer失联/退出撤权后迟到选择不生效，授权不与主Server或SSH来源混用。普通主Server
不在线或owned已stopped时管理页仍可达；Dashboard隐藏入口，全部9个新local管理RPC认证后
仍409，不建立第二套SSH凭据库或在Electron载入SQLite。

页面明确区分owned与固定profile的独立primary。选择安装、检测、复制、索引/receipt轮询及
文件核对只做FS，不运行包内程序。只有用户显式读取服务状态/启动/停止才执行已验证CLI；
安装不自动启动/连接当前工作区。状态读取是观察，不把历史confirmed当当前健康。命令提交后
清除先前状态、禁用启停，按钮旁aria status显示原sending/confirmed/unknown及原ID；必须显式
重新读取状态才能再操作，不自动执行status。此处修复实际GUI发现的“start已确认但仍显示旧
stopped、反馈藏在折叠历史”问题；新增组件回归及最终build通过，未重复同体积GUI夹具。

客户端按每ID读版本合并索引/原回执，迟ACK或旧index不降级新confirmed。未知请求结束编辑仍
保留原ID记录，not_found不证明未执行，不自动重发。记录支持固定分页；原始写入结果与显式
当前状态区分。退出先seal/drain本地任务/固定CLI，保留独立daemon；收尾失败留窗口可核对，
即使outcome写失败也先收完status子进程，取消退出后恢复管理操作并撤销旧来源授权。

Root `/tmp/cwb-local-full-ui-coordinator-root.mjs`真实Electron45.2.3/preload/UI完成：先停owned
但管理窗口仍活；专用chooser选择原正式105MiB包、预览确认复制、记录恢复、显式status/start
到primary ready，owned仍stopped且未自动连接。原生文件对话框选择由受控fixture替代物理点击，
不称OS文件选择输入验收。实际UI退出按钮使Electron exit0，随后fresh Manager读独立primary
同instance仍活，再按expectedInstance严格stop并清理profile。CDP在真实退出时关闭属于预期，
父进程退出码实证成功；命名CDP session与全部自有进程/临时资源均清理。

最终相关Web3文件13条、Desktop5文件27条、Dashboard3文件31条通过，Desktop/Dashboard
源码构建、Web最终构建与类型检查通过；最终资产`workbench-g7b298KZ.js`、
`desktop-RBC_inPO.js`、`dashboard-B6WykQuz.js`，CSS仍`workbench-GvVEEHTS.css`。
D3a/b完成的范围为源码Electron owned可停后重建、Linux x64外部完整五文件安装及独立primary
显式管理；当前AppImage的单binary不被伪装成安装源，本批没有重打发行包。macOS安装/DMG仍
未完成，用户可用Mac只读环境不等于已完成Mac交付；D4 worker首聊联通及E浏览器tabs另批推进。

### D4a：worker 原子首聊与默认设置后端固定桥（2026-11-17）

新增 worker 固定 HTTP action 映射：首聊只调用 A 批 `/conversation-starts` 原子服务，
外层 requestId 必须与原首聊 id 一致，独立 conversationId/executionId 保留；默认设置和
手动标题分别复用原设备偏好 CAS 与标题 CAS。目录只接受当前连接/设备/实例的 cwd
selectionId，拒绝 renderer 直接提交路径；既有 worker role 与 instance fencing 不放宽。

本地 journal 仅保存原 identity、映射意图 hash 与安全结果引用，不保存首消息/标题/目录。
重复原 ID 不重发；失 ACK 保留 unknown，显式重连后仅 GET 原回执，核对原始完整 intent
hash 才将本地记录确认。not_found 仍不证明未提交。原始核对后才对显示正文/标题脱敏，
短 SSH 密码不改写 Agent ID 或路径。默认读取严格验证固定偏好与三项原生默认路径 DTO。

真实 HTTP worker fixture 的原子首聊/失 ACK/重复不重放/重连只读核对/手动改名 CAS 和
短密码投影回归通过；相关 runtime 27 条、service 15 条共 42 条通过，Core 构建与 Server
类型检查通过。本检查点仅完成 Server 后端协议与 HTTP 路由；Electron/Dashboard 窄桥、
共享 worker 首聊与设置/改名 UI 尚待 D4b，不以主 Server A 批界面代替。未重打发行包，
E 浏览器 tabs 未开始。

### D4b1：worker 首聊与设置/标题 Desktop、Dashboard 固定桥（2026-11-17）

在 D4a 之上接通五个封闭方法：worker 设备默认设置读取/CAS 保存、原子首聊、原请求
只读回执、手动标题 CAS。Desktop preload 与 Dashboard operation table 共用严格 Node
broker 校验；首聊外层 requestId 必须匹配原 id，保留独立 conversationId/executionId。
默认目录和首聊自选目录仅接收 selectionId，不接受 renderer 提交 cwd/defaultCwd、任意
URL 或未知字段。授权仍由原 worker 连接/设备/实例目录服务核对，桥层不新增路径授权。

相关 Desktop policy、真实子进程 HTTP 路由及 Dashboard RPC 三文件 28 条通过，renderer
复制 envelope 与 Dashboard transport 两文件 11 条通过；默认设置与原回执 GET 无请求
body，400/409 分类和 unknown mutation envelope 保留。共享 contracts/host 构建及 Web、
Desktop、Dashboard 类型检查通过。本检查点只完成固定桥，worker 共享首聊/设置/改名
界面仍属 D4b2；未重打发行包，未推进 E。

### D4b2：worker 默认设置、直接首聊与改名界面（2026-11-17）

设备工作区复用 A 批 QuickConversationClient、PreferencesClient 与 ConversationTitlesClient，
接通 worker 默认 Agent/目录、直接首发、项目首发和手动改名。新会话直接展示首条消息，首次
提交使用固定独立请求/会话/执行 identity 原子 create+send；项目采用项目默认目录，普通会话
采用该设备的偏好 revision。自选目录及保存默认目录只提交当前连接 selectionId，不把显示
路径当成 mutation 授权；保存未变默认目录也重新获取当前设备的选择授权。

适配器固定 host+instance，连接代次变化撤销旧目录授权；各设备草稿与未知操作互不覆盖。
原请求未知仅 GET 原回执，not_found 不解锁重发；Server 核对原 intent hash 后才恢复客户端
保留的显示正文，客户端再核对原 identity。迟 ACK 不切回另一设备或已离开的面板，后续输入
保留至原会话 composer，包括等待 ACK 时离开首聊、之后从会话列表重新打开的情况。默认
设置与标题保留 A 批 CAS/原未知只读核对、保留草稿和显式结束核对交互。

完整 Web 67 文件 285 项通过；最终导航期间迟 ACK、目录授权失效、未知只读核对与 host
隔离的追加聚焦回归4项通过，Web 类型、相关格式检查及生产源码构建通过。最终资产为
`workbench-6b40IFlK.js`、`dashboard-DBn8KqSZ.js`、`desktop-66A7CzLJ.js`，CSS仍为
`workbench-GvVEEHTS.css`。Root 独立实际 Dashboard/Chromium 与真实 primary/worker HTTP
验证设备默认设置保存、原子首发、受控回复/自动标题及手动改名，并查看浅色截图。SSH
发现与引擎执行由受控 fixture 替代，本轮不将其当成新增真实 SSH 或原生模型验收。

Root 最终以 `dashboard-DBn8KqSZ.js` 核对新构建，再由实际控件创建首聊，原会话显示受控
回复与自动标题，无横向溢出。两轮夹具各仅一条 execution，退出均为 exit0；自有浏览器
已关闭，primary/worker、Dashboard 及测试资源均清理。浅图
`/tmp/cwb-worker-ui-light-root.png` 与最终深图 `/tmp/cwb-worker-ui-dark-root.png` 均已查看。

D4 完成范围为源码 worker HTTP 后端、Desktop/Dashboard 固定桥与共享工作区 UI；未重打
Server、Dashboard 或 Electron 发行包，不以旧包包含本轮功能。E 浏览器 tabs 尚未开始，
Memory/额外上下文注入、跨设备浏览器和 macOS CLI/DMG 的既定边界不变。

## E1：Agent 浏览器标签容器基础

本检查点仅提供主进程内部 `createTab`、`selectTab`、`closeTab`、`listTabs`，保留既有
单一 `presentation` 调用契约；尚未接通界面、模型工具、Server 标签命令或网页
`window.open` / 登录弹窗，不将容器基础宣称为完整多标签产品。

每 Agent 标签共享原独立 partition。切换先封闭并严格收尾旧页自动化，再隐藏旧 view、
选择新 view；重新授权建立新 generation / driver，旧 snapshot ticket 不可复用。
后台页自身 JavaScript 仍可运行，不承诺冻结页面。人工模式切页保持人工模式；关闭最后
标签建立受控 `about:blank`。失败保留 fenced 状态与独立清理句柄，最多保留 32 个句柄；
关闭期间同步阻止新操作，共享关闭结果，确认全部资源关闭后才释放 Agent 所有权。
后续对外接线必须同步更新 Server 命令身份，并使 presenter 失效及重新布局。

相关 Desktop 5 文件 44 项测试通过，Desktop TypeScript 与 preload 构建通过。
Root 使用真实 Electron 45.2.3、原生 agent-browser 0.38.2 与受控 HTTP 两页验证：
旧 view 隐藏、新 view 可见；切回保留原 URL、更新 generation，旧 generation 快照被拒，
新快照实际成功；人工切页保持 human 且无法取得自动化 generation；关闭选中页切到另页，
最后页替换为空白页并保持 human；严格关闭后退出 0，runner 清理自有临时 profile。
测试夹具首次在 ESM 顶层等待 `app.whenReady()` 导致加载器等待，改为 ready 回调后通过；
该现象属于夹具，不计为产品缺陷。

曾尝试完整 Desktop suite，但 sandbox 禁止回环监听（`listen EPERM 127.0.0.1`）与部分
子进程启动，结果 159 通过、31 失败及 7 个监听异常，不能据此声称完整 suite 通过。
本检查点不扩展空闲人工浏览、交给 Agent 通知或跨设备能力，也未重打发行包。

## E2a：Server 标签命令与代次收敛

本检查点接通执行侧 MCP 的 `tabs_list`、`tabs_create`、`tabs_select`、`tabs_close`，
沿用 Server 写前记录、每 Agent FIFO、原 requestId 查询与宿主去重，调用 E1 的原生标签
容器。仅 `snapshot` 懒占用页面；已有租约可以在需新快照时列出标签，其他操作仍受快照
门禁约束。返回标签元数据限制为最多 32 个唯一 ID，且恰有一个选中页。

标签变化的请求、持久元数据和回执 `generation` 保留原身份。只有已确认的标签变化
回执携带 `nextGeneration`；Host 同步当前所有权，Server 核对原 provider、runtime、owner
及旧代次后更新状态。切页同步使 presenter 失效，旧面板必须重新选择和布局；旧 snapshot
不可沿用。队列同时冻结入队代次与标签 epoch，包括首次 claim 尚无代次时入队的请求，
防止旧请求转而作用于新标签。宿主关闭与切页竞态不能发布新的已应用代次。

未知标签变化保持 fenced 和人工核对记录，不自动重发。后续原 requestId 查询即使取得
已应用回执，也只收敛代次并保留 fenced，不恢复自动操作；旧 lease/provider 的迟到回执
不能覆盖当前所有权。此次尚未增加可信 Electron 标签 UI、网页 `window.open`/登录弹窗、
空闲人工浏览或就绪通知，也未重打发行包。

相关 browser/storage 回归 23 文件 160 项全部通过，默认 factory 修复后 controller
12 项回归通过（允许本地回环监听的验证环境）；
runtime-core、storage、Desktop、Server TypeScript 构建及 Desktop preload 构建通过。
Root 使用真实 Electron 45.2.3 与原生 agent-browser 0.38.2 验证默认 factory grant、
标签列举/创建/选择/关闭、旧请求代次与新代次回执、重复 run/inspect 去重、旧代次拒绝、
切页后实际 snapshot 及严格关闭，runner exit 0，临时 profile 已清理。

原生验证发现 E1 的静态 `BrowserViewHost.create` 依赖类 receiver，而默认 controller
factory 调用丢失 `this`，导致真实 grant 返回 unknown。此次绑定默认静态 factory 并补充
receiver 回归；注入 fake factory 的测试无法单独覆盖这个真实入口。

最终重复广测的宿主验证环境出现 Node ABI 137 与已安装 SQLite ABI 127 不匹配，
结果为 105 项通过、56 项环境失败；显式 `/usr/bin/node` 仍属该 ABI，未重建依赖。
不以这次重复运行声称最终 161 项全部通过。

## E2b：网页原生弹窗纳入 Agent 标签

网页 `window.open`、`target="_blank"` 现在通过 Electron 原生 `createWindow` 同步收纳为
同 Agent 的后台标签，保留 Electron 提供的原始 `webContents`、真实 opener、空白页后续
导航与 `postMessage`；没有 deny 后另行 loadURL 代替弹窗。创建前覆盖安全 preferences，
收纳时再检查实际 preferences 与同 Agent session，禁止特权 URL，沿用 32 个资源句柄上限。
失败收纳仍持有原生句柄，严格关闭可以重试清理；不同 Agent 的 partition 保持隔离。

弹窗不自动切换选中页或 generation，正在执行的自动命令仍属于原页面与原身份。Agent
通过既有 `tabs_list` / `tabs_select` 显式切换，再沿 E2a 的回执收敛代次与快照门禁。
后台页 `window.close()` 异步严格关闭并移除标签，不改变当前租约；同步登记关闭状态，
阻止新选择及等待旧 driver 收尾的选择竞态。选中页请求自关则封锁自动化并通知宿主失效，
保留页面供后续核对与恢复，不擅自选回原页、不发布新代次；尚未实现完整登录弹窗自动
返回体验。可信 Electron 标签栏、人工选页 UI、空闲浏览与就绪通知仍属后续检查点。

相关 Desktop 5 文件 51 项回归通过，包含后台创建不变代次、容量/关闭门禁、异常原生句柄
清理、两类自关与选页竞态；显式 Node 22.22.1 / ABI 127 重跑通过。Desktop TypeScript
与 preload 构建通过。独立临时原生夹具 `/tmp/cwb-popup-probe.mjs` 在实际 Electron
45.2.3 验证空白弹窗导航、真实 opener/postMessage、target_blank、自关、实际安全
preferences 与跨 partition session 隔离，退出 0。

Root `/tmp/cwb-popup-product-root.mjs` 独立使用实际 `BrowserViewHost` 与受控 HTTP
验证空白弹窗到登录页、opener 回调、后台收纳保留选中页与 generation；显式选页后实际
opener 存在、sandbox/contextIsolation/webSecurity 为 true、nodeIntegration 为 false，
同 Agent 同 session、另一 Agent 不同 session；切回原页后弹窗自关只删除后台标签且原页
仍为 agent，严格关闭后退出 0，自有 profile 已清理。本轮仅源码与生产源码构建，不重打
发行包，不将本检查点宣称为完整多标签人工交接产品。

## E2c：可信 Electron 人工标签栏

本机浏览器面板显示同 Agent 的可滚动标签列表、选中标记和后台 popup，支持明确人工
接管期间新建空白标签、切换和严格关闭；Agent 操作、空闲和只读客户端不开放这些按钮。
标题以 React 文本显示，沿用控制字符清理与长度限制；URL 只允许原有安全 HTTP(S)
地址或受控空白页，不暴露凭据、私有 IPC、原生句柄或 partition。

复用既有固定 `navigate-browser-panel` / 原 requestId 查询通道，严格校验新增命令字段，
由可信本机 presenter 核对 Server 的 human、revision、takeover 与当前面板身份，再作用于
该 Agent 原生容器；不调用 Agent lease 命令。切页同步失效旧面板/layout，操作飞行期间
不签发新展示票据，成功后重新选择与布局。人工标签没有自动化授权，不改 Server 原租约
代次；完成接管仍由 Server 处理，后续 grant 才建立新的自动化 generation。原生失败或
控制状态变化保留 unknown 回执，不重放或伪报关闭成功；原生 fenced 显示待核对提示。

Node 22.22.1 / ABI 127 下，相关 Desktop 与 workbench-host 六文件 69 项、Web browser
client/page 两文件 23 项回归通过，覆盖人工门禁、外 Agent 标签拒绝、旧票据失效、飞行
中宿主变化、严格关闭失败、字段白名单及安全元数据。Desktop/contracts TypeScript、
Web TypeScript 与 preload 构建通过。

真实 Electron 45.2.3 与原生 agent-browser 0.38.2 在独立临时 profile 中运行实际 React
BrowserPage、BrowserClient、Presenter、ViewLayer 和 ViewHost：后台 Login popup 可发现，
人工点击切换、新建、关闭选中新页及回原页成功，原生容器始终 human，接管身份保留，
严格关闭退出 0，随后清理自有 profile 与 automation session。此验收使用受控 Server
snapshot 夹具，不声称完成真实引擎任务与 Server 全链路或原生 OS 像素/输入隔离复验。
首次夹具将 `window.open` 的 Window 返回值跨 CDP 序列化失败，改为返回布尔值后通过，
属于夹具问题。没有重打发行包；E3 空闲人工浏览、E4 通知及完整登录弹窗自动返回仍未实现。

## E3a：空闲人工浏览的独立持久身份与调度门禁

本检查点只完成 Server 协调基础，尚未开放空闲人工浏览 UI 或可信本机 IPC/native
实现。新增独立 `BrowserHumanSession` / request / receipt，完全不借用 execution、
conversation 或 BrowserOwner，也不写 execution 外键。现有宿主未实现可选 trusted
`human` port 时，开始请求明确拒绝且不创建 reservation；Server CLI 无宿主能力不变。

Server 在 native dispatch 前持久 reservation；同 Agent 新自动 browser claim 被拒绝，
其他 Agent 浏览器和原执行任务状态不受影响。开/关回执须核对原 session、request、
provider、runtime 与 revision，只有确认 applied 才显示 human 或 closed；明确拒绝关闭
仍保留 human。并发新 session、陈旧 revision 与重复身份换内容均拒绝。原 session /
关闭 request 重复调用只读原结果，unknown 仅允许 inspect 原请求，不重发 native 操作。

持久 ledger 保留请求与每 Agent 唯一未关闭 session，以 CAS 更新。服务重启和 provider
失联保留 unknown；旧 runtime 不能向新宿主重放，迟到 applied 不能恢复人工状态。
严格 detach / shutdown 只有宿主 close 成功才持久化 closed 与 stopProof；关闭失败仍保留
reservation 并阻止新 claim。现有 execution takeover / continuation 语义不修改。

Node 22.22.1 / ABI 127 下，相关 Server browser 与原 ledger 10 文件 78 项通过；随后
追加的服务飞行中失联与独立 SQLite 文件重开/CAS/原子回滚两文件 7 项通过；Core /
Storage 构建及 Server、Desktop、Web 类型检查通过。首次 sandbox
广测因本地监听 EPERM 失败，在允许 loopback 的环境原样重跑通过，不放宽产品门禁。
本批无 frontend 或原生入口，未进行 native 产品验收、未重打发行包。E3b 仍需实现独立
trusted host IPC、原生人工开/关与 presenter 身份核对，再开放手动状态/结束入口；E4
普通 FIFO 通知仍未实现，不宣称“交给 Agent”或已通知。

## E3b1：独立人工浏览的可信 native / IPC 基础

共同私有 browser IPC 新增 `human` / `human-inspect`，owned pipe 与认证本机 binding
复用相同身份白名单；人工 request / receipt 无 execution owner 或自动化 generation。
宿主在 native IO 前独立保留 session，拒绝同 Agent 自动 grant，重复请求返回原结果，
inspect 不重做操作；原生结束失败保留 unknown 与 reservation。严格宿主关闭仍等待
人工飞行请求和所有原生句柄收尾。新建 manual 页面不启动 CDP 或 agent-browser，结束
只 fence 原文档，下一次明确 grant 才创建新的自动化 transport。

Node 22.22.1 / ABI 127 下，5 文件 52 项回归通过，覆盖独立身份、字段和宿主门禁、
原生不创建自动化代次、结束失败及只读核对；Core 构建、Desktop / Server 类型检查通过。
此 checkpoint 尚无 presenter/manual UI 与真实 Electron 产品验收；不宣称 E3b 完成。

## E3b2：空闲手动浏览的本机入口与独立面板身份

可信 Electron 的空闲浏览器面板新增“手动浏览”，显示独立手动状态与“结束手动浏览”。
开始后可直接操作原生网页、输入地址及新建/切换/关闭标签；结束确认后释放 Server
reservation 并 fence 原文档，后续明确开始或 Agent grant 才重新获得对应控制权。此流程
不创建 execution、conversation 或租约 owner，不暂停 Agent 的其他工作，不发 E4 通知，
也不显示“已通知 Agent”。Dashboard 和远端只显示手动状态，不开放人工按钮或画面。

owned HTTP 的固定控制入口要求原私有 IPC capability；独立 Server 通过认证 local binding
的固定 `human` RPC，二者最终复用相同私有 native IPC。握手显式声明 human port 能力，
未声明或无实现时不向 Server 暴露该 port，保持 E3a 的拒绝且不占 reservation 语义。
严格校验 action 对应字段，AJV 剥除字段前拒绝多余输入；renderer 不接收 binding 文件、
key、socket 或可选择的 URL。Presenter 区分 takeover 与独立 session，核对 session ID /
revision，标签变更失效旧票据；开始、结束与宿主变化沿用同步展示屏障。未知控制保留
原意图，“核对状态”只 inspect 原 session，不重做开关；Server 未确认 human 的迟到原生
human 页面仍加输入 shield，不能仅凭 native 状态开放输入。失联与严格退出沿用既有规则。

最终 Node 22.22.1 / ABI 127 下，Server/Desktop/共同协议等 10 文件 73 项、Web browser
client/page 两文件 27 项通过；Core、contracts、server-connection、workbench-host、
Desktop、Server 构建与 Web 类型检查通过，preload 构建通过。最初 sandbox 广测中的
loopback EPERM，在允许本地监听后原样通过；新增 UI 文案断言随实际统一反馈修正。

两个独立临时夹具使用实际 Electron 45.2.3、真实 Node 22 Server、SQLite、BrowserClient、
React BrowserPage、HostController、Presenter、ViewLayer 与原生页面，并由 agent-browser
实际点击。owned pipe + 私有 HTTP capability 路径，以及独立 Server + 认证 local binding
路径，均验证：空闲开始、地址导航、新建和关闭原生标签、结束释放，Server 回 idle 且
无 human reservation / execution owner，native 为 fenced 且不存在 automation generation。
独立路径严格 detach 后再次读取真实 HTTP，确认 primary 仍运行，再由夹具单独停止清理。
两次 Electron 退出 0，自有 profile、Server 临时数据和 automation session 已清理。

验收源夹具为 `/tmp/cwb-e3b-native.mjs` / `/tmp/cwb-e3bi-native.mjs` 及各自 Server/UI
文件；使用真实协调和传输，不是 snapshot mock。只替换了应用启动装配以隔离测试数据，
没有运行真实引擎任务、重打发行包或复验 OS 原生像素/物理输入隔离。最终握手能力声明
另由相关协议/IPC 单测覆盖。E4 就绪通知及完整登录弹窗自动返回仍在后续范围。

## E4：空闲手动浏览交给 Agent 的持久通知

可信同机 Electron 的人工面板新增“交给 Agent”，点击时冻结会话目标和唯一通知执行 ID，
不在开始手动浏览时预选目标。原“结束手动浏览”保留只释放行为；“交给 Agent”在同一
严格关闭协议上增加通知意图。owned 私有 HTTP capability 与独立 authenticated binding
共用此边界；Dashboard / 远端仍只有状态，没有交接操作。

目标优先为该 Agent 当前实际运行的会话；否则取其持久执行表插入顺序中最近入队的会话。
该 Agent 还没有执行记录时，回退到最近创建的普通私聊会话。群专属会话须有已有群投递
记录才能保持原群回复路由，worker 会话不作为本机通知目标。没有可投递目标时记录
no-target 并显示“浏览器已可用；该 Agent 尚无可投递会话”，不创建会话，不选其他
Agent。目标一经持久化即固定；配置不可用、目标消失、群暂停或轮数门禁只保留等待，
不重新选择。没有增加 Agent prompt / Memory / Skill / 引擎或跨会话背景加工。

原生 close 的 applied 回执持久化且 reservation 释放后，才允许生成普通 FIFO 通知执行，
输入标记 browser-ready / “浏览器已可用”，不使用 native steering。unknown 保留原意图，
“核对状态”仅 inspect；严格宿主关闭证明本身不替代用户交接 applied 回执。通知执行 ID
与群 delivery ID 均由原意图固定，使用既有 browser continuation 生命周期协调器核对
未入队记录，不另建产品 scheduler；数据库重开、重连或重复点击不生成新的投递 ID。
已存在执行直接核对原记录，沿用普通执行的 unknown / 失败 / 取消处理，不自动重放。

群目标通过已有成员专属会话的 browser-ready delivery 投递，输入只含该成员系统通知，
不插入群真人消息、不广播通知、不重置真人轮次。完成回复复用原群 member 输出和既有
显式分派工具/轮数门禁；不额外唤醒其他成员，不推进群消息已读边界。原执行接管的
browser-continuation 和取消后不续行规则保持独立。

Node 22.22.1 / ABI 127 下，Server browser、群续行、Storage、共同本机协议、Desktop
相关 15 文件 113 项通过；Web client/page 2 文件 28 项通过。Core、Storage、contracts、
server-connection、workbench-host、Server、Desktop 构建与 Web 类型检查通过，改动格式
和 diff 空白检查通过。新增回归覆盖当前执行优先、已有 FIFO、未知释放延迟投递、冻结后
切换活动会话不改投、SQLite 重开恢复与去重、no-target 隔离、群私有输入/原群回复/不唤醒
peer，以及客户端丢回执只核对。最初 sandbox 监听 EPERM 在允许 loopback 后原样通过。

两个独立临时夹具使用真实 Electron 45.2.3、Node 22 Server、SQLite、BrowserClient、
React BrowserPage、HostController / Presenter / ViewLayer，通过 agent-browser 实际点击
manual、导航及“交给 Agent”。owned pipe + capability 和独立认证 binding 均验证：
原生 fenced、无 execution owner、冻结私聊普通执行完成一次、重复请求不增执行。
独立 detach 后真实 HTTP 确认 primary 仍存活，再单独停止清理；两次 Electron 退出 0。
首轮 owned 夹具漏调用生产 bootstrap 已有的 browserTools.start，执行 prepare 正确拒绝
未启动的 MCP；修正夹具后通过。失败夹具也由严格收尾退出，自有 automation session、
Server 临时数据与 Electron profile 均已清理。

验收夹具为 `/tmp/cwb-e4-native.mjs` / `/tmp/cwb-e4i-native.mjs` 及对应 Server/UI 文件，
仅替换应用启动装配和受控引擎 adapter；没有运行真实 Codex/Claude 模型请求，没有重打
发行包，也没有复验 OS 原生像素/物理输入隔离或完整登录弹窗自动返回。

## E5a：人工登录 popup 自关返回

真实 popup 记录其创建页，选中的人工页面正常请求关闭时，先同步失效原 presenter
票据，再严格关闭并选回仍存在的 opener；原页已关闭则新建空白人工页。保留原
Server human session / takeover，不产生自动化 generation。后台 popup 关闭不改变
选中页；崩溃及清理失败仍遵循严格宿主失效边界。

Desktop view-host / host-controller / presenter 3 文件 55 项及 Desktop TypeScript
通过。实际 Electron 45.2.3、原生 agent-browser 0.38.2 的独立 profile 夹具
`/tmp/cwb-popup-recovery.mjs` 验证真实 opener/postMessage、选中 popup 自关后返回
原页、human 模式保持、Agent partition 隔离及严格关闭退出0。无真实引擎调用。
Agent 模式恢复与 Codex/Claude 真实 CLI 工具链验收继续进行。完成两项后先前端精调，
以 `apps/web/reference/demo/Demo.tsx` 旧 Demo 为布局参考，规则依最新 product；Memory /
额外上下文注入继续后置。本批未改原 Demo、用户原始 TODO 或发行包。

## E5b：Agent 页面自关后的显式授权恢复

正常选中页 self-close 与崩溃分开：严格关闭原页后返回 opener（缺失则空白），
但保持 fenced，不创建自动化代次、不自动继续原操作。仅在恢复待选状态接受
原 owner / lease / generation 的 `tabs_list` 和显式 `tabs_select`；后者沿已有
Server activeOwner / cancelled 检查及 generation CAS 回执收敛，并要求新快照。
普通 snapshot / 点击与其他 owner 拒绝。未知变更的原 command review 门禁仍阻止
恢复，必须人工核对；takeover / release 清除恢复资格。页面崩溃仍撤销宿主，
严格关闭失败也不伪报恢复。选中页替换前失效旧 presenter 票据。

实际 Electron 45.2.3 `/tmp/cwb-popup-agent-recovery.mjs` 验证选中登录 popup
自关后返回 opener 且 fenced、旧代次不可 snapshot，显式选页后才产生新 generation，
保留真实 opener、session 隔离和 sandbox，严格关闭退出0。未调用外部模型。

## E5c：正式 owned 入口的人工控制路径修复

真实 CLI 验收发现 `ServerConnection.postLocalBrowserControl` 的固定路径白名单遗漏
`human-sessions/control`，导致正式 owned RuntimeHost 的手动浏览/交给 Agent 被403
拒绝；E3/E4 原生夹具自行组装私有 HTTP 请求，未经过这一生产层，因此此前覆盖不足。
补入唯一固定路径，仍要求 owned loopback IPC capability，其他路径保持拒绝。

ServerConnection 10 项真实 HTTP / SSE 回归通过，新增人工路径携带私有 proof、
普通 GET 不携带和相似路径拒绝断言；包构建通过。sandbox 首跑本地 listen EPERM，
允许 loopback 后原样通过。正式 RuntimeHost、真实 Codex CLI 和 Electron 的群私有
通知已通过，Claude 同范围验证由后续验收记录补齐。

## E5d：真实 Codex / Claude CLI 与受控模型端到端验收

在实际 Electron 45.2.3、原生 agent-browser 0.38.2、Node 22.22.1 / ABI127、
真实 Server / SQLite / owned IPC 上，使用已安装 Codex 0.169.0 与 Claude Code
2.1.321，连接独立本机受控 Responses / Messages SSE 模型服务。以下均由真实
引擎 CLI 处理 native 协议、MCP 工具与会话恢复；模型回复由夹具确定，**不是实际
外部模型推理验收**，未调用外部付费账号、读取/修改原生账号秘密或回写配置。

- `/tmp/cwb-e5-engine-native.cjs`：两引擎私聊及群会话的 snapshot/ref、导航、
  fill、click、PNG screenshot 完整通过；PNG 实际进入引擎模型请求，页面 DOM
  与输入一致且各点击一次，群/浏览器工具目录组合成功，完成后释放 lease。
- `/tmp/cwb-e5-handover-native.cjs`：两引擎通过生产 RuntimeHost 的 trusted
  takeover / finish 接口恢复原 native 会话与同一页面；旧引用拒绝，新代次
  快照读到人工填写值，随后只点击一次并返回实际截图。
- `/tmp/cwb-e5-ready-native.cjs`：两引擎通过生产 owned 手动浏览/交接接口投递
  browser-ready 至群成员私有会话，最终回复进入原群；通知不进入群 transcript、
  peer 无 delivery，真人 epoch 不变，重复交接不创建第二条执行。该范围包含
  E5c 修复后的真实 ServerConnection 路径，不再绕过生产控制入口。
- `/tmp/cwb-e5-cancel-native.cjs`：两引擎实际任务在 human 接管期间取消，
  finish 返回 suppressed-cancelled、不创建 continuation execution；新的显式
  ServerConnection 连接同一 Server 后只读核对，执行仍 cancelled，无自动续行。
  此项为客户端重连核对，不宣称本轮另做 provider 物理失联/重绑的原生验收。

四个最终原生夹具均退出0，严格停止自有 Server、关闭 Electron/原生页面与模型
HTTP 服务后，清理本轮自有临时数据/profile；没有放宽 Chromium sandbox。早期
夹具中的旧普通 HTTP 控制入口403、open 多余字段400、过早读取尚未入队执行404
以及跨群复用成员 ID409，均按正式协议修正夹具后通过，没有改变产品拒绝规则。

相关 Desktop host/view/command 与 Server browser generation/取消门禁4文件71项、
ServerConnection HTTP/SSE 10项通过；Desktop 构建与全仓 format/typecheck hook
通过。初次广测误用系统 Node24 导致 SQLite ABI不符，改用明确 Node22 后原样
通过；本地监听受 sandbox 限制的 HTTP 测试获允许 loopback 后原样通过。

本轮没有打包、重新设计前端或重做 OS 物理输入/像素隔离验收。下一步先前端精调，
参考旧 Demo 的布局（`apps/web/demo.html`、`apps/web/reference/demo/Demo.tsx` /
`demo.css`、`docs/product/demo-implementation.md`），交互和权限以最新 product
决定为准；此轮未改旧 Demo 或原始 `细节优化TODO.md`。Memory / 额外上下文
注入继续后置，不能把受控模型通过称为外部模型自主任务质量通过。

## F1：真实工作台壳层与导航精调（2026-11-17）

以保留的旧 Demo 为布局、层级和浅深配色参考，首批只调整真实工作台壳层：

- 功能入口改为有图标和完整文字的紧凑双列，当前页使用明确选中背景与
  `aria-current`；Agent 选择另用 `aria-pressed`，会话当前页也可被辅助技术识别。
- 项目、Agent 和会话共享独立滚动区；连接状态、主题和退出固定在底部，
  不随长列表离开视野。Electron 本机管理入口简写为“本机服务”，Dashboard 仍不提供该入口。
- 普通工作区采用轻边框与圆角，会话正文和输入区在宽桌面保持 760px 阅读宽度，
  窄桌面保留工作区开关、路径省略和按钮换行。正文呈现、工具预览和权限语义不变。
- HTML 声明浅深色原生控件支持。Dashboard 的有限 HTML 验证器只增加固定的
  `name="color-scheme" content="light dark"`，其他未知或额外属性仍拒绝。

旧 `demo.html`、Demo 源码与 reference mode 保持独立，没有将样例数据、过时目录规则、
模拟权限或模拟浏览器能力带入真实工作台。首批不修改 browser 模式原生视图预留宽度、
顶部坐标或控制门禁；普通工作区圆角边距明确排除 browser 模式。

验收使用独立临时 HOME、真实 Server/Dashboard 与原生 Codex 接本机受控模型，
创建项目、Agent 和一轮真实持久化会话；未调用外部模型账号。实际查看旧 Demo 浅深色、
新工作台与会话浅深色，检查 1440×960、980×720、1920×1080：无页面横向溢出，
宽屏收起工作区后消息宽度实测 760px；紧凑桌面侧栏滚动 164px 后 footer 仍在窗口底部，
页面 scrollTop 保持 0。实际设置导航选中、会话进入和工作区关闭正常。稳定浅深色会话
各一次 axe WCAG 2A/2AA 扫描均为 0 个违规、0 个待查；浏览器无脚本错误。

Web 全部 67 文件 291 测试、Web 类型检查与生产构建通过；Dashboard 全部 3 文件 33 测试（含资产验证 19 测试）
和类型/构建通过，根 `pnpm format:check` 通过。构建保留既有大 chunk 提示。
本轮验收限共享 Web 壳层，不将其当作新增 Electron 原生层遮挡/input 或打包验收。
Memory 整理和注入继续后置，其他功能页内部密度和会话细节留给后续有界批次。
验收后自己的浏览器、Dashboard、Server 与 Demo Vite 均已严格退出，临时 HOME 已清理。

![真实工作台浅色](../../assets/trial-workbench-shell-light.png)

![真实工作台深色](../../assets/trial-workbench-shell-dark.png)
