# 三交付物运行时实施

2026-11-15 承接已完成的[结构整理和旧版清理](delivery-reorganization.md)。
[交付决定](../product/decisions-2026-11-15.md)已收敛，不再为了普通工程参数重复确认。
这是后续实现方案，不是功能已完成的声明。

## 固定产品约束

- Electron 与独立 Server/Dashboard；首批 Linux x64、macOS arm64，CLI 优先单文件分发。
- Dashboard 每次启动临时口令、登录后浏览器会话；每实例只连接一个主 Server。
  凭据留网关侧，其他设备复用主 Server 的设备管理，默认仅回环/SSH 访问。
- 独立 Server 不随客户端退出停止；Electron 自己启动的内置 Server 随确认退出停止。
  Dashboard 退出只关自身网关。显式停止继续严格确认，不由传输断开推定停止成功。
- Server 统一管理浏览器。独立 Server 使用用户准备的 Chromium，不自动下载；Electron
  内置本地 Server 复用其自带内核。每 Agent 页面/登录状态与既有严格串行保持。
- 人工接管单控制端、显式转交；允许显式收回失联控制权。失联保持暂停，旧端失去输入权，
  不自动触发 Agent 继续，不清除未知网页副作用；正常完成/取消仍沿用原续行规则。

## 检查点顺序

一个编码子 Agent 串行推进，Root 审查和独立验证。每个自包含检查点先通过相关检查再提交。
不同阶段不得通过放宽已实现的未知结果、权限或停止门禁来获得通过。

### 0. 单文件技术验证

先验证真实 Server 的 ESM/顶层 await、原生 SQLite、Claude SDK/资源和受管子进程路径，
不能用 hello-world 或旧 Bridge 可执行文件替代证据。优先评估 Node SEA 作为候选；尚未
固定注入工具、资源提取布局或嵌入 Node 版本。

当前本机 Node 为 22.23.4。已核对的 [Node 22 SEA 官方文档](https://r2.nodejs.org/docs/latest-v22.x/api/single-executable-applications.html)
说明该版本分支使用单个 CommonJS 嵌入入口，提供资产封装，blob 与目标 Node 版本需匹配。
仓库实际入口使用 ESM，需要用编译探针核对 CommonJS 转换和模块相对资源；不能直接认为现有 bundle 已可注入。
这里是针对项目的适配推论，仍须运行证明；不从最新 Node 文档推断 Node 22 具备相同能力。

验证范围：

- 完整、可定位的生产依赖闭包和 native ABI；必要资源从可执行文件加载/提取。
- Server 自启动后台服务、退出和重启的 argv/execPath；没有源码目录或系统 Node 时也必须
  使用正确入口，不能将打包后的 argv 当作原始 JS 路径。
- 显式数据目录、版本化资源缓存及并发提取的可靠性；不覆写用户配置，不打包用户数据。
- 在受控临时目录运行真实 HTTP、SQLite 持久化和严格停止，不调用真实供应商模型。
- macOS arm64 的构建和运行证据单列，Linux 通过不等于 macOS 已验收。

只读审查/临时技术探针先行；实际引入打包依赖或替换 package 命令，需技术路线证明后再
作为完整检查点落地。技术验证未完成前，现有 package 默认明确失败的行为保持。

### 1. Server 连接与服务归属

抽出可供 Electron 与 Dashboard 使用的连接能力、实例核对和受限调用。区分连接一个已有
Server 与启动一个自有 Server，不让退出客户端隐式停止独立服务。复用 SSH 指纹验证、
参数引用、原请求身份和只读核对。核对主协调 Server 与远端工作 Server 的现有能力差异，
不因浏览器连接就意外启动第二个群协调器。

### 2. Dashboard 认证与真实工作台

实现回环 WebUI 网关、临时口令/会话、单主 Server 连接与受控 API/事件适配。共用 workbench
页面和页面无关客户端；不能暴露任意代理 URL、方法、文件路径或 Server 长期凭据。
文件选择明确属于执行设备；保持空请求正文、严格字段和未知写入处理规则。

### 3. Server 浏览器宿主及多客户端接管

Server 为状态权威，按环境选择 Electron 内核载体或用户提供的 Chromium。接入共用展示、
输入与接管接口。控制权绑定客户端和代次，显式转交或回收先撤销旧端；迟到输入不能到达
新持有人页面。断连保持暂停，原未知操作不重放。延续每 Agent 隔离、页面身份、取消抑制
与原会话续行，而非重建一套平行浏览器账本。

### 4. 真正交付与平台验收

让 package 命令产出经过验证的 CLI 单文件和 Electron 平台包，补齐安装/升级说明、资源
定位与干净环境启动。安装格式、系统基线和签名方案依据技术证据收敛，不主动发布外部
渠道或新增自动更新。浏览器与引擎用户自备部分须在依赖检查中明确显示。

## 当前状态

产品关键决定已记录，Linux x64 单文件原型已通过独立运行与资源安全验证。Server 共用连接与
owned/attached 归属内层已接通；Electron 外部连接入口、Dashboard 认证/WebUI、托管 primary
启动和统一浏览器宿主仍待后续检查点。Memory 整理/上下文注入继续后置，
本版不恢复子话题或跨设备 Agent 浏览器调用。

## 首轮只读技术探针

Root 独立复跑现有 esbuild 的 write:false 内存编译：真实 Server 入口可转为 CommonJS，
输出 4,319,684 字节、0 警告，包含 Claude SDK；显式 external 为 better-sqlite3 和 ssh2。
Dashboard 占位 CLI 为 1,354 字节、0 警告。没有产物落盘、没有装依赖、没有运行模型。
因此不能把 ESM/顶层 await 笼统当成已经证明的打包阻塞；这也尚不证明 native 依赖或 SEA
可执行文件能够运行。

需优先处理的实际代码点：service-daemon.ts 用 process.execPath 加 process.argv[1] 作为
Node+脚本入口自举；远端服务管理也仍按 host.node+serverEntry 组织命令并通过 Node -e
读取令牌。单文件启动必须有明确受控入口模式，不能将 SEA 参数假装成 Node 脚本参数。
SDK 模块相对路径、SQLite native bindings、SSH 可选原生模块和资源缓存都需实际验证。

当前依赖中未发现可直接使用的 postject，尚未生成/注入真正 SEA。下一完整技术检查点可
在隔离临时目录使用匹配 Node 的注入工具验证真实 Server，再决定正式构建脚本和依赖。
这属于工程工具选择，不再要求用户为普通依赖安装重复批准；平台或能力取舍有变化再讨论。

## 阶段 0 的实际实施检查点

2026-11-15 用户继续授权执行技术验证。首轮关键行为已经确定，本阶段不另开产品确认。

### A. 执行入口与单文件自举

先在自有临时目录确认真实 Node SEA 的 argv/execPath 语义，再引入窄的应用启动描述：
源码入口采用 Node 加绝对脚本路径，真实 SEA 入口采用可执行文件加业务参数。
使用 node:sea 的实际检测，不用用户可设置的环境变量冒充运行模式。只替换受管服务
子进程的执行入口构造，保留既有校验、就绪核对、启动回滚、Cron 和严格停止逻辑。

相关回归必须涵盖源码 start/status/stop 和显式非法选项不改变既有服务。远端 SSH 仍使用
Node+script 与 Node -e 的现有入口，本检查点不声称已支持远端 standalone，后者另做
具名启动模式与受控能力接入。

### B. 真实 Linux x64 SEA 原型

以现有真实运行时及必要依赖构建原型，固定注入工具仅用于构建。先在 /tmp 验证，再将
可重复构建能力作为完整检查点提交。不得修改系统 Node、读取真实原生凭据、打包用户
数据或通过修改持久协议来掩盖打包问题。

原生资源加载必须核对权限、内容和路径归属，避免从可被替换的共享路径加载 native。
在无源码/node_modules 的工作目录运行 HTTP、SQLite、持久重启/原回执和严格停止；再
验证实际后台自启动及双引擎受控协议。模型流仅使用本地 fixture，不调用真实供应商。
Dashboard 仍只是占位 CLI，单文件 help 成功不算真实 WebUI。

Root 宿主当前为 glibc 2.44；用户允许的 node:22-bookworm-slim 镜像已有，提供独立 Debian 12
环境。需要验证更低 glibc 基线时使用对应 Node 作为 SEA 基底并用相同版本生成 blob，
不能将新宿主二进制的运行结果当成 Debian 兼容证明。macOS arm64 仍需真实平台验证。

### C. 原型证据与后续门禁

Root 独立验证清洁目录/受限 PATH、导入回执、后台身份、资源修改/权限边界和退出清理。
具体 package 命令只在相应目标真实可用后开放，不一并把 Electron、macOS 或 Dashboard
Web 服务标为完成。已确认的部署/生命周期/浏览器范围不在本阶段偷偷扩张。

实现依据：已查阅 [Node 22 SEA](https://r2.nodejs.org/docs/latest-v22.x/api/single-executable-applications.html)
及其列出的 [postject 官方项目](https://github.com/nodejs/postject)。具体固定工具版本和
资源封装方式以本阶段实际验证记录为准。

## 2026-11-15 实际运行证据

检查点 A 已提交 `f46f152`：真实 SEA 通过 `node:sea` 区分入口；源码仍以 Node 加脚本
自举，SEA 使用自身可执行文件。真实 SEA 的业务参数仍从 `argv.slice(2)` 读取，不能因
其 argv 含重复可执行路径而修改整个 CLI 解析方式。原有严格生命周期保持。

检查点 B 已提交 `59fd982`。首个 Server 原型使用官方 Node 22.22.1 Linux x64 基底和相同版本生成的 blob，包含真实
Server、Claude SDK、SQLite native 资产及 SSH JS/WASM fallback。CJS 编译零警告仍遗漏了
SDK 的 `import.meta.url` 运行时问题；SEA 构建显式提供二进制文件 URL，实际 Claude 回合
验证后才认定适配有效。宿主发行版 Node 的最小注入探针退出 139，官方基底探针正常；
因此构建提供显式 Node 基底，不能把宿主 Node 的注入结果视为平台支持结论。

Root 在独立 `node:22-bookworm-slim` 容器中复验：非 root 用户、禁用外部网络、没有源码
或 node_modules，Server 的 PATH 中没有 Node，可执行路径包含空格，工作目录包含空格
和中文。测试驱动使用单独隔离的 Node，Server 及其后台子进程不依赖该路径。

- 实际 HTTP 认证与 Origin 门禁、SQLite 文件 0600、正常退出均通过。
- 原生 Codex 0.168.0 与 Claude 2.1.321 各执行两轮，模型响应来自容器回环受控 fixture；
  共四次模型请求，不读取真实账号。服务重启后第二轮请求保留首轮原生历史。
- 配置导入删除回执和会话数据重启后保持；后台 start/status/stop 正常。
  非法选项与错误实例停止请求均失败，已有服务继续运行。
- 另用自有加密回环 SSH 服务验证 SEA 内的 SSH fallback、指纹确认、实际端口转发、
  远端状态读取与严格停止；公开响应不包含令牌或密码。

SSH 测试的远端目标仍为既有 Node+script 模式。此证据证明单文件 Server 自身能够管理
现有远端目标，**不表示已支持将单文件 Server 注册为远端启动入口**。macOS arm64、
正式安装包、Dashboard 认证/WebUI 和 Server 浏览器宿主仍待后续阶段。

原生资产加载以构建身份和 SHA-256 定位，目录 0700、文件 0600，校验 UID、权限和内容；
Linux 通过已打开目录/文件的 `/proc/self/fd` 保持 inode 身份直至 dlopen，原子发布避免
并发覆写。10 项资产回归包含实际 SQLite 加载、并发提取及目录替换竞态。Root 另在
Debian 容器启动三个真实 SEA 进程共享同一缓存，再实际修改资产：损坏字节、宽权限和
符号链接均在服务监听前拒绝，不自动修复或覆写；显式修复后正常启动。

最终候选已重新完整复验；测试 Server 均严格停止，已核对并移除本任务专用容器，未使用 ali。

当前 Linux x64 原型验证只证明技术路线和真实运行闭包。正式 package 命令继续保留
未实现门禁；`prototype:server` 需要显式指定匹配的 Node 基底和新输出路径。
下一检查点是第 1 阶段的 Server 连接与服务归属，不将占位 Dashboard 打包成功当作
WebUI 完成。macOS 构建与本机运行仍必须补充独立证据。

## 阶段 1 的实施检查点

### A. 共用连接与明确归属

2026-11-15 用户继续授权。首先新增经认证的连接身份接口，返回协议版本、实例 ID 和
实际 primary/worker 角色；角色反映现有协调器配置，连接操作不启动或改变协调器。
当前 foreground/Electron 自有服务为 primary，托管 `service start` 仍为 worker。
显式启动托管 primary 的能力另作为完整检查点实现，不隐式改变远端工作节点语义。

提取供 Electron main 与未来 Dashboard 网关使用的共用 Server 连接层：只接受字面回环
HTTP origin，禁止重定向；初次握手要求 primary，后续请求与事件流绑定同一实例。
身份变化后断开，不自动接纳替代实例，也不重放写请求；同实例事件流可以按游标重连。
凭据仅留可信宿主内存，不增加 renderer 通用 URL/请求或令牌能力。

RuntimeHost 保留现有业务方法及自有子进程/浏览器 IPC，只委托 HTTP/事件传输；可信调用
显式区分 owned 与 attached。关闭 attached 只取消连接和释放凭据，不能停止 Server、
执行、Cron 或其远端连接；owned 继续使用现有严格停止与退出恢复流程。

本检查点只接内层能力。Electron 现有原生目录、Skill、认证文件选择器与浏览器 IPC 仍
属于本机环境，因此不提前开放外部 Server 的用户入口；否则选中的路径可能属于错误
设备。安全的执行设备选择、用户连接入口和浏览器宿主迁移由后续检查点承接。Dashboard
继续占位，不将连接类可用描述为 Dashboard WebUI 已完成。

验证采用真实 primary Server、两个独立可信客户端及受控引擎响应：连接共享同一状态，
断开客户端后已执行任务继续，worker 不能误作主服务；另核对实例变化、重连游标、迟到
响应、凭据边界与 owned 严格退出回归。

### A 的独立运行验证

实现已提交 `5c13bd4`；全仓格式与类型检查通过。

Root 用隔离数据目录运行真实 foreground primary Server，两个 `RuntimeHost.attach` 客户端
通过共用连接层读取同一份 Markdown、Agent 和会话状态，并实际接收持久事件流。
两个原生 CLI（Codex/Claude）向本机受控模型发起请求后，关闭所有产品客户端；任务仍为
running，释放受控响应后均 completed。此时已排队的 Cron Agent 消息也继续执行并完成，
共三次真实引擎协议请求；没有读取真实账号或调用外部模型。重新附着保持同一实例及数据。

另验证实际 owned RuntimeHost 启动、自有浏览器 IPC 握手与严格停止，数据库锁实际释放。
实际托管 worker 的身份接口返回 worker，共用连接拒绝将其当作 primary；拒绝连接没有
停止或重启它，随后通过原实例严格停止。

独立回环 HTTP fixture 另外验证：非法 origin/跨 origin 路径被拒绝，重定向目标没有收到
凭据；断流写请求只发送一次，不自动重试；事件流 after=0 后按 after=1 重连，仅交付事件
1、2；关闭后迟到结果被拒绝且不再发请求；同地址更换实例后原连接锁断，不自动接受新实例。
这些为可信宿主连接层的证据，不等同于已完成 Electron 外部连接页面或 Dashboard 网关。
新增身份接口另通过真实 HTTP 认证 401、跨来源 403、错误实例 409、多余参数 400 及
精确三字段无凭据 DTO 验证。

审查补充的保护包括：关闭后移除凭据引用；JSON 完整响应超时与 SSE 首包超时分开，
不周期性断开健康事件流；连接恢复不得清除显式停止失败或浏览器清理失败的核对状态。

仓库回归通过：共用连接 8 项，桌面全量 133 项及新增附着退出 1 项，Server 身份/托管/
远端相关 25 项。附着退出永久回归使用实际 HTTP/SSE，核对没有停止请求、没有浏览器
清理、独立服务仍可访问、凭据引用已移除且不能复用已关闭宿主。停止失败后的实际断流/
重连不会解除远端核对门禁。清除新包及 desktop 的生成输出后，`build:desktop` 按依赖图
完整构建通过；`desktop:dev` 复用该图，避免干净环境遗漏新包。锁文件仅增加 workspace
依赖关系，原 packages/snapshots 不变，无新增外部运行依赖。Root 已核对无遗留测试服务。

### B. 托管 primary 与远端 worker 角色边界

2026-11-15 用户继续授权。为托管启动增加显式 primary/worker 选择，不带角色时保留既有
worker 行为；foreground/Electron 默认 primary 保持。角色决定实际协调器是否启用，
不能只增加状态标签。primary 重启仍需显式指定，连接行为和数据目录均不推断或升级角色。
已有实例不因再次 start 或不兼容参数而变更，显式非法选项须在生命周期变化前拒绝。

托管状态和连接身份需反映同一实际角色。远端设备管理只接受 worker，启动明确指定
worker；不把现有 primary 纳入自身管理、读取其私密令牌或在退出清理时停止它。
拒绝缺失/未知角色，不另建旧版兼容路径。实例 ID 和角色核对须覆盖显式停止，不能在
只读状态检查后无条件停止同地址的新实例。

按一个编码子 Agent 串行实现，Root 独立核对真实托管 primary 启动、客户端断开后执行/
Cron 继续、重启原状态和原生历史、worker 默认行为、角色冲突与非法参数拒绝、远端
primary 保护及严格停止。Electron 外部连接页面、Dashboard 认证和浏览器迁移仍由后续
检查点承接，不在本轮绕过设备文件选择或浏览器接管边界。
