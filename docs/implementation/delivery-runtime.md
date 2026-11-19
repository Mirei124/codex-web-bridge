# 三交付物运行时实施

当前运行时已于 2026-11-19 [统一迁移到 Node 24](node24-runtime.md)。以下 Node 22
版本、旧包哈希和旧平台验收属于各检查点的历史证据，不是当前构建输入。

2026-11-15 承接已完成的[结构整理和旧版清理](delivery-reorganization.md)。
[交付决定](../product/decisions-2026-11-15.md)已收敛，不再为了普通工程参数重复确认。
这是后续实现方案，不是功能已完成的声明。

## 固定产品约束

- Electron 与独立 Server/Dashboard；首批 Linux x64、macOS arm64，CLI 优先单文件分发。
- Dashboard 每次启动临时口令、登录后浏览器会话；每实例只连接一个主 Server。
  凭据留网关侧，其他设备复用主 Server 的设备管理。后续目标已改为 `0.0.0.0` HTTP
  直连、HTTPS 由用户反代；源码已完成直连迁移，内部 control/MCP/CDP 保持私有。
- 独立 Server 不随客户端退出停止；Electron 自己启动的内置 Server 随确认退出停止。
  Dashboard 退出只关自身网关。显式停止继续严格确认，不由传输断开推定停止成功。
- 浏览器仅由执行设备上可信绑定的 Electron 提供；复用其自带内核。无同机 Electron
  宿主的 CLI Server 不支持浏览器。每 Agent 页面/登录状态和旗下严格串行保持。
- 人工接管仅在提供宿主的 Electron 原生网页中进行；不实现独立 Chromium、画面流、
  远程键鼠或跨客户端转交。宿主断开封锁浏览器操作，未知保留，取消后不续行。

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

### 3. 同机 Electron 浏览器宿主绑定

复用 Electron-owned Server 的可信 IPC、原生网页与输入屏障。独立启动的同机 Server
新增可信本机 IPC 绑定和单宿主生命周期；远端纯 CLI 不提供浏览器能力，Dashboard 与
远端客户端只读状态。状态权威仍为 Server 的原有租约/命令/续行账本。
不再实现独立 Chromium、跨客户端控制权转交或网络画面/键鼠通道，详细检查点见末尾。

### 4. 真正交付与平台验收

让 package 命令产出经过验证的 CLI 单文件和 Electron 平台包，补齐安装/升级说明、资源
定位与干净环境启动。安装格式、系统基线和签名方案依据技术证据收敛，不主动发布外部
渠道或新增自动更新。浏览器与引擎用户自备部分须在依赖检查中明确显示。

## 当前状态

产品关键决定已记录，Linux x64 单文件原型已通过独立运行与资源安全验证。Server 共用连接与
owned/attached 归属及显式托管 primary/worker 已接通；Electron 可通过私有启动描述文件
连接独立 primary，并在执行设备上选择来源。Dashboard 源码模式已接入临时口令认证、
固定 RPC/SSE 和共享工作台；同机独立 Server 的 Electron 可信绑定、只读客户端与
已确认的异常解绑退出均已完成。Linux x64 Server 单文件构建见末尾 C，Dashboard
单文件、Electron 安装包和 macOS 仍后续承接；当前无主连接热切换或连接设置页面。Memory 整理/上下文注入继续后置，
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

### B 的独立运行验证

实现已提交 `ab8f653`；全仓格式和类型检查通过。

Root 在隔离数据/HOME 下通过真实 CLI 启动托管 primary，状态、私有控制和认证身份均返回
primary。群消息实际调用原生引擎并完成，证明启用了协调器；非只修改状态标签。
Codex/Claude 两个在途请求在产品客户端关闭后继续完成，已排队 Cron 和群消息继续分派。
严格停止并显式以 primary 重启后，两个引擎恢复原生历史，手动暂停后留下的群消息也可
继续分派。每轮验收共七次本机受控模型请求，不读取真实账号，不调用外部模型。

角色冲突 start/status/stop、非法角色和多余参数均拒绝，原实例继续运行。缺省托管启动
仍为 worker，共用主连接和群协调请求均被拒绝。所有实际停止同时约束原实例与角色。

另以自有加密回环 SSH 服务将设备配置误指向真实托管 primary：连接、启动和停止均在
管理权建立前拒绝，SSH 只有三次状态核对，没有令牌读取、端口转发或停止命令；协调
Server 正常退出后，该 primary 仍为原实例且保持 ready。随后同一测试设备通过显式
worker 启动、连接、实际转发读取和严格停止，角色在回执中始终为 worker。该 fixture
执行远端命令的 OS 用户仍为测试用户，不是第二个独立 OS 账号或真实远端主机。

Root 再从稳定源码用官方 Node 22.22.1 基底构建真实 Linux x64 SEA，完整复跑上述双引擎/
群/Cron/重启/角色约束，以及以 SEA 作为协调器的实际 SSH 保护和 worker 生命周期，均
通过。此轮运行环境为本机 Linux，不能当作新增 Debian 或 macOS 验收；远端注册仍使用
既有 Node+script 模式，未声称支持单文件远端启动入口或正式发布包。

永久回归通过：daemon/bootstrap/remote 9 个文件 43 项，受影响的远端 UI 契约 6 个文件
27 项；Server 构建、全仓类型与格式检查通过。启动顺序回归确保 primary 的群能力身份
保持，但自动分派等待 control/discovery 发布；发布失败时不启动群协调。无实例停止
回执只接受精确 stopped/suspended 两字段，畸形或缺失角色的实例回执不作兼容推断。

下一检查点是执行设备文件选择与安全连接入口，随后才接 Dashboard 认证和工作台。
本轮不开放 Electron 外部连接页面、不迁移浏览器宿主。所有自有验收服务严格停止。

### C. 执行设备选择与可信启动连接入口

2026-11-15 用户继续授权。本轮连续完成固定选择能力、启动入口及界面接线，按自包含
检查点提交；不在仅补接口后将整个连接入口写作完成。

- 复用 Server 目录与原生配置来源浏览，补严格输入检查；SSH 身份文件另用固定元数据/
  选择能力，不将私钥正文传到客户端，也不借引擎导入器读取它。
- 主进程的选择授权绑定当前实例、连接代次与用途，覆盖工作目录、Skill 原目录、Codex/
  Claude 配置及 auth.json、主 Server 用于管理其他设备的 SSH 身份文件。无效、取消或
  晚到结果不能跨用途/实例继续使用；原生配置预览和未知保存门禁保持。
- Electron 启动接受显式 `--server-connection ABSOLUTE_JSON`。私有描述文件只含
  `{origin, tokenFile}`，由 main 校验并读取私有令牌文件；不把凭据或通用请求能力交给
  renderer。不热切换主 Server；非法/重复/冲突参数、未知字段、文件归属或权限失败明确
  拒绝，不回退成 owned。正常 Electron/Chromium 启动参数仍需正确处理。
- 默认 owned 维持原生选择和严格停止；attached 使用执行设备选择对话框及已有业务方法，
  退出只断开。attached 不创建本机浏览器宿主/IPC，浏览器迁移前明确不可操作，不借用
  前端设备内核替代执行设备浏览器。

界面采用已有 shadcn 控件与 native dialog，保持标题、原生键盘焦点和取消行为；请求按
代次丢弃迟到结果，不新增对话框基础库。Root 将用隔离主 Server 和实际 Electron 验证
四类选择、无客户端凭据、错误设备保护、独立任务持续及确认退出。Dashboard 认证/WebUI、
动态主连接管理和 Server 浏览器宿主迁移仍由后续阶段承接。

### C 的独立运行验证

已提交 `01d9b82`（固定 Server 来源接口）、`22c7bae`（启动连接/选择器闭环），以及实际
验收后的小修 `db0604a`（异步选择焦点）、`9d7f585` / `ceb8d89`（执行设备/主 Server
文案）、`d22b03b`（静默事件流保活）。格式、类型和完整 desktop 构建通过。

Root 在 Linux 上运行真实独立 primary 与 Electron，分别使用隔离 Server/前端 HOME，
通过 `--server-connection` 连接。实际界面确认默认来源目录为 Server HOME；选择并创建
项目、登记原目录 Skill、选择 Codex config.toml 与假 ChatGPT auth.json 并导入、选择
Claude settings.json 并导入、选择 SSH 身份文件均通过。原生私钥来源不显示正文，公开
DTO/DOM/存储不含 Server token、配置密钥、JWT 或 refresh token。未选择的前端文件路径
被主进程拒绝，浏览器固定桥在 attached 模式返回 409，未用本机内核替代外部宿主。
SSH 来源授权通过真实加密回环目标完成指纹预览，未越过确认步骤自动登记设备。

实际 HTTP 验证来源元数据、实例/用途、私有常规文件、0644/符号链接/超限文件/目录拒绝，
以及 205 个文件的分页和跨用途游标拒绝。三类来源 GET 携带正文最初被 Fastify 忽略；
修正为显式检查正文相关头后，真实 HTTP 均返回 400，未知查询/正文键同样拒绝。

实际键盘验收发现调用方禁用 fieldset 后，弹窗取消会丢失调用按钮焦点；小修使用原生
close，并仅在焦点落到 BODY、原控件仍存在且恢复可用时补回焦点。真实 Skill 表单的
focus/Enter/Esc 和选择成功两条路径均回到原按钮，无额外 focus trap。明暗主题、760px
窄视口与最终资产截图人工核对通过，实际 axe 检查无 violations。

长时静默实测还捕获同实例事件流 failed→ready 后选择授权被清除；短于一分钟的探针
不足以验证此窗口。保留真正断线清授权，改为每 15 秒发送不带 sequence 的 SSE 注释并
在断开时清定时器。最终真实 Electron 静默 613 秒，无 failed/ready 循环，事件序号仍为
4，未重新选择的 SSH 文件授权可再次完成指纹预览。[Undici 的 body timeout 文档](https://undici.nodejs.org/api/Dispatcher)
解释了为何已发送响应头不等于可以无限静默；此处不把首包超时误写成已证明的具体根因。

实际 Electron 验证私有文件权限错误会显示错误且不创建 owned runtime；重复/未知启动
参数和已有 profile 的显式换服请求以 usage 拒绝。默认无描述文件的 owned 模式仍实际
创建 SQLite，经确认退出后释放 `runtime-owned-v1` 数据锁。
attached 模式经真实按钮/主进程退出路径正常 exit 0，退出后 primary 与 Cron 仍可用；
原生 Codex 在途任务此时仍 running，释放本机受控响应后 completed。最终确认 fixture
记录未调用本机文件选择器、无主进程错误，确认文案明确只断开客户端。

验证边界：实际窗口为本机 Linux 的系统 Electron，Server/前端是同一 OS 用户下的隔离
进程与 HOME，不是新的跨设备或 macOS 验收。原生退出确认的回答由测试封装替代，所加载
的是未修改的生产 main；选择器、隔离世界、来源请求、执行和生命周期均实际运行。账户
和模型为自有假凭据/本机响应，不证明真实供应商登录状态。Dashboard WebUI、正式安装
包和 Server 浏览器宿主仍未实现，不据此宣布三交付物完成。

仓库回归包括 Server 首次全量 48 文件 295 项、desktop 30 文件 140 项、选择器/工作台/
隔离桥相关 23 项、来源接口 5 项；焦点、文案与保活的小修另过相关既有回归和全仓检查。
下一阶段承接 Dashboard 临时口令认证、受限网关和共享工作台，不增加公共账号系统。

## 阶段 2：Dashboard 实施拆分

承接阶段 C，继续由一个编码子 Agent 串行实施，Root 独立审查/验收。以下是本阶段待验证
的工程方案，不是已经完成的声明：

1. 抽出纯 Node 的 workbench host：固定业务 facade、参数策略、执行设备来源授权和
   broker 与 Electron 共用；Electron 保留原生窗口、文件对话框、自有服务启动和浏览器 IPC。
   私有连接描述文件读取与 Server 连接层共用，抽取先保持原行为并回归桌面流程。
2. Dashboard CLI 接受一个私有主 Server 描述文件，固定回环监听；每次成功启动产生临时
   口令。浏览器登录后使用网关内存中的独立会话，Server 凭据不进入网页/URL/存储。
   使用 HttpOnly / SameSite Strict cookie、会话 CSRF、登录限速和严格 Host/Origin 校验。
   校验兼容 SSH 转发的不同本地端口，不信任转发头；并存实例不共享 cookie 名。
3. 提供固定 RPC 与 SSE 适配，保持实例约束、每浏览器会话独立来源/预览授权和未知结果
   分类；单个 Server 事件订阅向多浏览器分发，断线恢复只读取核对，不重放写操作。
4. 登录页使用原生表单语义，复用共享 Workbench 和执行设备选择器；退出登录只撤销当前
   会话，停止网关也只关闭连接。Server 浏览器宿主迁移尚未完成时，浏览器入口明确不可用。
   验证源模式构建、实际 HTTP/浏览器及独立服务在途任务，不据此宣称 SEA UI 资源或 macOS
   安装包已验收。

### 共享宿主抽取检查点

`b764a19` 把固定业务 facade、参数策略、来源授权与 broker 抽为纯 Node
`@cwb/workbench-host`，Electron 保留窗口/原生对话框/自有服务与浏览器 IPC。私有描述文件
读取移到共用 Server 连接层；未引入 Electron 或 SQLite 到共享包。

相关回归包括 desktop 全量 140、共享 broker 2、web wire/工作台 20、连接层 8 项，完整
桌面构建及全仓格式/类型检查通过。Root 用 TypeScript AST 对照旧 RuntimeHost 的 158 个
方法，新 facade/桌面宿主全部覆盖，除 call 可见性外方法体无变化；lockfile 独立解析无
重复键，外部 packages/snapshots 未变化。真实隔离 Electron 默认 owned 启动实际 SQLite，
确认退出后停止自有 Server 并释放锁；确认回答使用既有测试封装。私有描述文件权限、
符号链接、无效 UTF-8、未知/重复参数拒绝也再次通过。这是共用逻辑抽取的证据，尚不是
Dashboard 登录和浏览器工作台验收。

### 认证网关后端独立验证

Root 使用真实独立 primary 与源模式 Dashboard CLI、自有临时凭据运行 HTTP 验证：未登录
401；错误 Unicode 口令 401；实际恶意/越界 Host、跨 Origin 和跨会话 CSRF 拒绝；未知
固定操作、额外 envelope 字段和查询拒绝。两个登录会话、两个并存网关的 cookie 独立，
登出一端不影响另一端；真实 TCP 转发到不同本地端口仍能正常读取本会话。

慢上传未完成时 SIGTERM 也能退出网关；在原端口重启后旧口令/cookie 均失效，新口令可
登录。错误登录达到限速后返回 429，独立 primary 始终可用，未调用模型，stdout 不含
Server 凭据。Host 测试使用原生 `http.request`：Node fetch 会忽略手动覆写的 Host，
不能用“测试代码传了 Host”推断真实线上请求已携带该值。此轮只验收后端认证门禁，
不等同于共享页面、SSE 或真实引擎任务已经接通。

### 共享网页、事件流与真实任务验收

认证后端提交为 `711307a`，共享网页/事件流完整检查点为 `a540834`。源码 Dashboard CLI 连接一个既有 primary，启动成功后输出
地址与同次启动临时口令；固定回环监听，不回退创建 owned Server。浏览器使用随机实例
cookie、独立 CSRF 和执行设备来源授权；Server 凭据留在 Node。共享页面复用既有
Workbench，退出按钮在 Dashboard 中明确为“退出登录”，失败保留当前会话并显示错误。

事件流由单个上游订阅向多浏览器分发，保留 runtime sequence/id，15 秒注释心跳不增加
业务序号。缓存有条数/字节预算，慢流单独关闭；过旧游标、超大帧和超预算重放明确要求
读取 snapshot，防止重连反复撞到同一大帧。浏览器只重连读取，不自动重试 RPC 写操作。
网页资源只从 Vite Dashboard manifest 闭包加载到内存，每个 HTML 响应生成匹配 CSP
nonce；源码、source map、Electron 入口和任意文件路径不成为静态资源。

Root 在真实独立 Server/SQLite 与源模式 CLI 上独立验证：

- 两个 cookie 会话均收到同一原始序号事件；跨会话目录授权拒绝，本会话完成项目和
  Markdown 文档创建。真实不同本地端口的 TCP 转发可登录，不代表新增跨主机 SSH 验收。
- Codex 与 Claude 原生 CLI 分别对本机受控模型完成一次 turn。登出与 SIGTERM 网关后，
  已在途的 Codex 仍 running，释放响应后 completed；Cron 在网关退出后实际新触发一次
  Claude 执行并 completed，primary 仍可用。
- 自有故障代理在 Server 已创建 Agent 后丢弃回执，网关返回无安全拒绝分类的未知结果，
  实际写入只发生一次。真正停止/重启 Server 更换实例后，旧网关拒绝继续派发新写入。
- 真实 HTTP 验证每个 HTML nonce 不同且与 CSP 匹配，固定依赖资源 MIME 正确；源码、map、
  Electron 入口返回 404，原始路径遍历被拒绝。Node 侧逐字节比较公开 HTML/资源，均无
  同次临时口令与 Server token，没有把 Server token 注入网页来做比较。

Root 使用专用隔离 Chromium，通过真实页面完成错误/正确口令、Enter 登录、项目与固定
Agent 会话创建、消息提交并等待原生 Codex 完成；资源库登记 Server 上的 Skill 原目录、
中央 Agent 提示词保存、知识库/Cron/设备入口检查也通过。执行设备选择器默认 Server
HOME，Esc 与确认后均恢复调用按钮焦点。实际 axe：登录 28、选择器 25、会话 41 项
pass，均无 violations；明暗主题、1320×900 和 760×850 截图人工核对，窄视口无横向溢出。
实际交互期间没有捕获 CSP 违规或未处理 Promise 拒绝，DOM/存储无 Server token，
HttpOnly cookie 对页面脚本不可见。

在同一真实页面仅拦截登出 fetch 注入网络失败后，实际点击只发送一次请求、显示退出
未确认且保留工作台；恢复请求后按钮返回登录页并清空口令。随后关闭网关正常 exit 0，
原生 Codex 在途任务仍继续完成；此轮实际 UI fixture 的 Server/网关/引擎均已清理。

边界：测试为本机 Linux 独立进程、隔离 HOME 和自有模型响应，不证明真实供应商登录、
macOS 或新远端安装成功。Dashboard 是可运行的源码 WebUI；SEA 仍只 smoke-test help，
未嵌入网页资产，SEA start 明确拒绝，正式 package 仍未实现。当时承接的独立 Chromium/多客户端浏览器扩展，
现已由末尾的“同机 Electron 提供宿主”计划替代；网页客户端不充当执行设备宿主。

### 最终关闭回归修正

最终源码资产为 `dashboard-D4EUbYRz.js` / `workbench-CZoJoyk9.js`，真实 Chromium 登录/
登出、CSP 和 Electron owned 启动均通过后，空工作台的一轮 SIGTERM 曾超过测试封装
9 秒预算，按自有 PID 回滚。没有把这一轮算作成功退出，也没有通过强制 process.exit
或关闭全局连接池绕过。

Root 用外部封装/diagnostics_channel 追踪未修改的生产 CLI：HTTP close callback 已完成，
残留句柄最后发送的路径明确为 `/events/stream?after=0`，不是 JSON 池或前端预连接。
它在下一次心跳后才自然退出。`3524ade` 增加 stream abort 时立即 cancel 自有 reader，
并在 finally 移除监听；新永久测试在旧实现中 cancel 为 0 次而失败，修复后通过。
相关连接 9、Dashboard 11、desktop owned/attached 16 项及全仓检查通过。

Root 相同真实 Chromium/生产 CLI 追踪复验：SIGTERM 后上游 SSE 立即不可读写，关闭
回调时已释放，正常 exit 0 约 80ms，没有残留到下一秒。最终 UI 登录/登出无 CSP 或
未处理错误；Electron 实际 owned 模式创建 SQLite、确认退出停止自有 Server 并释放锁
也再次通过。原生确认回答仍使用前述测试封装，未扩张为 macOS 或原生 OS 点击验收。

最终 `a540834` 已通过 Dashboard 后端 11 项、网页 transport/login/Workbench 18 项以及
完整 `build:desktop` / `build:dashboard`、全仓格式/类型检查。Linux Dashboard SEA 原型
实际 help smoke 与 start 提前拒绝也通过，仍未验收 UI 资产嵌入或正式安装包。
`3524ade` 之后 Root 又重跑真实双 cookie SSE、双原生引擎、退出后在途执行及 Cron 新
触发完成，全部通过；真实 Electron owned 启停/SQLite/锁释放再次通过。

下一阶段按最新范围落实 HTTP 直连与同机 Electron 宿主绑定；随后完成正式资源封装、
Linux/macOS 安装分发与实机验收。当前 Dashboard 源码启动说明见
[Dashboard README](../../apps/dashboard/README.md)，不新增公共账号服务或自动 Memory 注入。

## 阶段 3：同机 Electron 浏览器宿主绑定（已确认修订）

本节取代此前讨论的独立 Chromium 宿主、多客户端控制权和画面流方案。用户已明确
“好的按这个更新实现计划”，正式依据见[浏览器范围决定](../product/decisions-2026-11-15.md#浏览器最终收敛仅同机-electron-提供宿主)。
既有 BrowserService、命令意图/未知结果与续行账本继续使用，不新建平行接管状态机。

### A. 能力与边界

- Electron-owned Server 复用现有可信父子 IPC 和 BrowserViewHost/Presenter。
- 独立启动的同机 Server 允许绑定一个可信本机 Electron 宿主；由此 Electron 提供内核、
  Agent 独立页面/登录数据与原生接管。此绑定尚未实现，不能因 attached 地址为回环就启用。
- 无同机 Electron 的 CLI Server 不登记可用浏览器工具；旧执行上下文若调用浏览器，
  明确返回不可用或保留原未知结果，不悄悄启动 Chromium 或连接另一设备的页面。
- Dashboard/远端 Electron 只查看状态，不提供接管、finish、人工核对、导航或键鼠控制。
  普通任务仍可提交，Agent 的浏览器能力按其实际执行 Server 的本机宿主决定。
- 取消独立 Chromium 进程/profile 管理、画面传输、远程输入、多客户端注册/心跳及跨端
  transfer/reclaim 新账本。既有浏览器 lease/generation/host instance 隔离继续保留。

### B. 串行实现检查点

1. **能力契约与入口门禁**：明确无宿主/本机有效宿主/宿主失联的状态与不可用原因；
   Agent 工具只对实际拥有宿主的执行设备开放；人工 takeover/finish/review 确认要求可信
   本机通道授权，普通 HTTP Bearer 不构成人工控制权限，不能只隐藏远端按钮。只读状态
   可走业务 API。保持现有 owned 行为，通过相关回归后提交。
2. **可信本机绑定**：为独立 Server 接入经过认证的本机 IPC，绑定执行用户、Server
   runtime instance 和 Electron host instance。凭据只留可信宿主与私有本机通道，
   不提供公网 HTTP 宿主注册或通用 CDP 转发；IP、localhost 和 SSH 不作同机证明。
   重复宿主、不同实例和旧通道拒绝，不能热替换仍有效的提供者。
3. **宿主生命周期与输入屏障**：复用 Electron 页面/原生输入屏障和受控 CLI。断开前封
   新命令并收尾在途操作；失联立即失效旧绑定，未知留待原操作核对。重新绑定不复用旧
   lease、不重发点击/提交、不自动 finish 或续行，原任务取消继续抑制续行。
4. **客户端集成与严格退出**：独立同机连接启用本机浏览器入口；纯远端/无宿主/Dashboard
   显示状态与不可用原因。独立 Server 断开 Electron 后非浏览器任务/队列/Cron 继续；
   Electron-owned Server 仍须确认停止后退出，失败保留可重试界面。
5. **真实验收与说明**：实际本机独立 Server+Electron、双原生引擎、每 Agent 隔离、
   接管/完成/取消/未知命令/重启/重复宿主验证；确认远端 HTTP 客户端不能注册宿主或发
   原生输入。复验独立 Server 非浏览器任务在 Electron 退出后继续。Linux/macOS 分列，
   不以单元测试或 Linux 运行替代 macOS 实机证据。

上述同机独立绑定尚未编码；owned 人工控制能力已在后续网络检查点①实现。HTTP 直连
与用户反代现已完成下方四个检查点，下一批继续可信本机绑定，最后完成正式分发验收。

### 同轮已确认的网络方向变更

用户要求后续删除 SSH 应用端口转发、服务监听 `0.0.0.0`，并明确应用提供 HTTP，HTTPS
由用户通过 Nginx 等反代。正式依据见[最新网络修订](../product/decisions-2026-11-15.md#后续网络修订http-直连与用户反代)。
当前代码未改监听或开放端口，原回环/SSH 验收只能证明当前实现，不能当作新直连已完成。

后续实现需统一调整 Server/Dashboard bind 与显式可连接地址、共享连接/私有描述文件的
origin 校验、服务发现、反代外部 origin/Cookie、远端连接及原操作回执；保持 primary/
worker 和实例门禁、未知不重发、停止失败不伪装成功。SSH 设备管理保留，移除的是应用
API 的端口转发路径。内部 CDP/MCP/daemon 控制端点继续私有，不全局替换成公开监听。
无需内置 TLS、自签指纹或证书轮换实现；反代 Origin 适配仍需严格配置与实际 HTTP 验证。

## HTTP 直连实施检查点（2026-11-15 开始）

沿已确认顺序，由一个编码子 Agent 串行实现，Root 独立审查及实际运行验证。以下工程
参数明确 bind 和可连接地址，不能通过公开监听或信任转发头来绕开原权限/实例约束。

1. **先收紧人工浏览器控制**：浏览器范围内的普通 Server Bearer 只能读取状态/回执，人工 takeover、
   finish、review-confirm 与控制核对 POST 要求专用能力。该能力只由有效 owned 浏览器
   IPC 握手后的 Server 经私有 ready pipe 交给可信 RuntimeHost，固定方法使用；不进入
   descriptor、Dashboard、DTO、日志或数据库。宿主失效拒绝，保持 owned 原生流程可用。
2. **Server 和共用 origin**：业务默认 `--bind 0.0.0.0`，可显式指定 bind；增加可选
   `--public-origin`，支持 HTTP/HTTPS 的真实 IP/域名和标准端口，拒绝凭据/路径/查询/
   fragment/通配连接地址。HTTPS 使用正常系统证书验证，不实现 TLS 宿主或自签管理。
   本机 discovery.address 保持实际 loopback probe，另存公开 origin；不把监听通配地址
   当客户端地址。未配 public origin 时只允许本机 probe，网络访问必须明确配置外部 origin。
3. **远端直连**：设备配置新增显式 apiOrigin，并要求固定的后端 remotePort；两者与
   SSH hostname/端口独立，也不把反代 443 推成后端监听端口。SSH 继续负责登记/指纹/
   启停/私有 token 读取，应用 HTTP 直接走配置 origin，不再调用 session.forward。
   先核对 worker/instance/publicOrigin，再发送带实例约束请求。旧缺 origin 数据明确拒绝，
   不自动迁移、不删用户数据、不重放原写操作。
4. **Dashboard 和反代**：同样默认公开业务 bind，显式 public origin 确定唯一浏览器
   scheme/Host/Origin 和 HTTPS Secure cookie，不读取 X-Forwarded-* 作为权限依据。
   未配时使用实际本机 origin；反代需保留 Host 并部署于根路径。输出可连接地址，不输出
   通配 bind 地址或 Server 凭据。会话/CSRF/事件隔离与客户端退出不停止 Server 保持。

独立验收覆盖非 loopback 网卡 HTTP、受控 HTTPS 反代、Host/Origin/CSRF/私有人工控制、
未转发的 SSH 管理和 direct API、原生执行/Cron、未知回执与换实例，以及真实 Electron/
Dashboard。内部 CDP、工具 MCP 和 daemon control socket 不改为公开监听。

### 检查点①验收：人工浏览器控制能力隔离

已在生产 CLI/owned IPC 路径加入专用人工控制能力；普通业务 Bearer 不再授权 takeover、
finish、review-confirm 或 reconcile。固定本机方法通过私有 ready pipe 获得能力，
宿主断连/停止撤销；能力不写入快照、公开状态或 SQLite。尚未改变监听地址，也尚未
实现同机独立 Server 绑定。

自动化覆盖 Server 浏览器/群续行 58 项、共享连接 10 项和 Desktop 141 项；Desktop 与
Dashboard 构建通过。Root 用实际生产 CLI + Electron 44.10.2 验证普通请求 403、可信
固定方法通过鉴权进入领域校验，以及停止后能力清除。另用实际 Electron 原生页面和
agent-browser 0.38.2 验证接管、finish、新租约保留同一页面与人工填入内容、正常关闭，
以及故意 renderer/workbench 崩溃后的撤权和严格停止失败/显式重试。原生续行夹具使用
受控执行适配器，人工填入通过 executeJavaScript；这些结果不替代双引擎模型执行或
OS 键鼠输入验收，也不替代 macOS 实机验证。隔离夹具已关闭自身进程与测试页面。

### 检查点②验收：Server 与共用连接支持直接 origin

独立 Server 默认监听 `0.0.0.0`，`--bind` 首版只接受该值或 `127.0.0.1`，以保证同一
listener 的私有 probe 真实可达。`--public-origin` 使用统一 HTTP(S) 规范化规则；拒绝
通配地址/域名、认证信息、路径、查询、fragment 与零端口，支持标准 80/443。网络访问
须显式配置 public origin。Host 必须匹配该 authority，或由真实 loopback 对端使用实际
probe authority；不信任 Forwarded 头。Electron-owned 显式绑定回环。私有 discovery
保存 bind/publicOrigin，address 继续是实际 loopback probe。已有服务遇到显式 start
参数不会静默忽略，必须明确停止后重启。

Root 在真实非 loopback 网卡上验证 HTTP、共享 ServerConnection、Host 与伪造转发头
拒绝，另验证外部对端伪造私有 probe Host 仍被拒绝。实际 Codex/Claude 原生 CLI 对受控
本地模型服务完成执行；这不代表公网模型账号验收。隔离 Node HTTPS 反代验证外部与
后端端口不同、默认拒绝未信任证书、仅测试子进程添加 CA 后可连接；未关闭 TLS 校验，
未修改系统信任库。实际 managed CLI 验证标准 443 规范化、discovery、拒绝既有实例的
显式启动参数且 PID/instance 保持，以及严格实例停止。默认公开监听未配 public origin
时外部 Host 返回 403；无效 origin 在 CLI 中拒绝。实际生产 CLI + Electron 44.10.2
复验 owned 私有能力/人工控制门禁和严格停止通过。

这不是整体网络迁移完成：远端设备仍有旧应用 API 转发路径，Dashboard 仍只回环监听，
分别留待检查点③/④。同机独立 Server 浏览器绑定和正式安装包仍未实现。上述 HTTPS
验收使用隔离 Node 反代，不声称已在真实 Nginx 或 macOS 部署验收。

### 检查点③验收：远端设备不再转发应用 API

设备登记必填 canonical `apiOrigin` 和固定 `remotePort`（1–65535），不从 SSH 地址或
反代 443 猜测。SSH 启动显式传递 bind、后端端口和公开 origin；status 先核对 worker、
实例、公开 origin 与真实后端端口，匹配后才读取 token。所有业务请求直接使用登记
origin，禁止重定向；移除了应用 session 的 forward。旧缺字段登记明确报错并保留文件。
表单同步新增 URL 字段与必填固定端口，保留指纹确认和私钥选择授权。

子 Agent 回归 Server 28 项、Web 18 项、Desktop policy 5 项及 Desktop/Dashboard
完整构建通过；覆盖旧文件字节不变、origin 不符在读 token/owned 停服前拒绝，以及
原丢 ACK、CAS、授权代次和资源/知识库/Cron 写回执。测试 transport 的转发方法显式抛错。

Root 用真实加密 SSH 夹具拒绝所有 TCP forwarding，验证 primary 的 connect/start/
stop 角色保护、不读取该 primary token、协调服务退出后 primary 存活，以及 worker
启动、HTTP 直连 snapshot 和严格停止。SSH hostname 为 loopback，API 使用真实非
loopback 网卡地址，forward 计数始终为零。另在真实 Chromium Dashboard 中填写新表单，
核对 preview 后 hosts 仍为空，确认登记后显式启动/连接进入远端工作区，再从界面停止；
持久化 origin/port 与输入一致，stop receipt 为 accepted/stopped。设备记录及工作区
WCAG2A/AA axe 检查均零 violations/incomplete。夹具及浏览器已关闭并确认清理。

这些 SSH 进程和 worker 在同一 Linux 执行用户的隔离目录运行，不代表第二台物理设备、
真实用户远端部署或 macOS 实机验收。Dashboard 本身仍回环监听，公开网关留待检查点④。

### 检查点④验收：Dashboard 公开 HTTP 与用户 HTTPS 反代

默认 bind 为 `0.0.0.0`，可显式选择 `127.0.0.1`。网络访问使用显式 public origin，
CLI 打印该 canonical 地址而非通配 bind。未配置时，只允许真实 loopback 对端使用
实际本机 origin。公开 Host/Origin 唯一配置，拒绝伪造转发头；HTTPS origin 登录和
登出 Cookie 均带 Secure，HTTP 保留 HttpOnly/SameSite=Strict。不支持 URL 路径前缀。
应用自身不终止 TLS、不管理证书，Server token 始终留在网关。

Root 独立验证真实非 loopback 网卡 HTTP：两会话 Cookie/CSRF 隔离、未认证与跨源拒绝、
多客户端原始序号 SSE、执行设备目录授权、共享知识库、浏览器控制不可用、未配置转发
origin 拒绝；真实 Codex/Claude 原生 CLI 对受控本地模型完成执行。注销/网关退出后，
primary、原在途执行和定时 Cron 继续；输出中无 Server token。另验证默认公开 listener
实际可达，但未配置外部 Host 或外部对端伪造私有 Host 均返回 403。

隔离 Node HTTPS 反代使用与后端不同端口，保留原 Host、无写重试/缓冲；验证 Secure/
HttpOnly/SameSite Cookie、严格 Origin/CSRF/Host、伪造转发头拒绝、SSE、空正文登出和
退出不停止 primary。测试进程仅添加私有测试 CA，正常 TLS 校验保持；伪造 HTTP Host
测试独立固定合法 SNI，避免在 TLS 层被提前拒绝。实际 Chromium 在独立 HOME 的私有
CA 信任下登录/加载工作台/登出，确认 secure context、HttpOnly Cookie 不可被脚本读取；
未修改系统信任或关闭证书校验。工作台 WCAG2A/AA 检查零 violations/incomplete。

真实 IP 的 plain HTTP Chrome 首次登录后空白，实测 `isSecureContext=false`、
`crypto.randomUUID` 缺失而 `getRandomValues` 可用。因此先独立修复客户端 UUID：
统一 helper 优先 native，否则用 16 字节 CSPRNG 生成 v4，不改全局 crypto、不使用弱
随机数或新增依赖。重启 gateway 加载新资产后，实际非安全 HTTP 登录及新建 Agent
通过；保存的 Agent ID 是合法 v4，浏览器原生 randomUUID 仍不存在，页面无 errors。
该配置页 axe 零 violations，但有一条 color-contrast incomplete（9 个节点待人工核对）；
不把它算作完整可访问性验收。本批未改配置页布局/CSS。

子 Agent 的 Dashboard 12 项、Web 48 文件 216 项及 Desktop/Dashboard 完整构建通过；
两项源码检查点分别提交为 `77ac5e8`（UUID）与 `71289ae`（网关），全仓格式和类型检查
均通过。Root 收尾另运行完整 Server 49 文件 301 项、Desktop 30 文件 141 项，全部
通过。所有 owned 浏览器、HTTP/HTTPS、SSH 和执行夹具已关闭清理，并核对自有进程
标记无残留。以上是在 Linux
同主机隔离进程/受控模型中运行，尚无 macOS、正式安装包或真实 Nginx 部署验收；源码
构建与 package plan 不等于正式分发。Nginx 根路径配置示例见
[Dashboard README](../../apps/dashboard/README.md)，代理 Host、SSE buffering 与 retry
行为依据 [Nginx proxy 模块文档](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)。

本次 HTTP 迁移批次完成。接下来按浏览器计划实现独立同机 Server 的认证 Electron
IPC 绑定、单提供者与断连/未知/取消门禁，再补正式 Linux/macOS 分发验收。Memory
组织/上下文注入、子话题和跨设备浏览器继续遵守既定后置或排除范围。

## 同机独立 Server 浏览器绑定实施（2026-11-15 开始）

承接上方已确认的浏览器范围；这是实现参数，不新增产品选择。由一个编码子 Agent 串行
实现，Root 审查和独立验收，绿色检查点分别提交。HTTP 直连和 owned IPC/人工控制能力
已完成，以下不能通过普通 HTTP Bearer、回环地址或 SSH 推断本机绑定。

1. **运行时动态 provider**：先不增加 CLI、socket 或 UI 入口。每个 runtime 只允许一个
   活跃 provider；BrowserService/Tools/Commands 按捕获的宿主对象及绑定代次检查请求，
   不永久捕获启动时可选 host。无 host 时不注入可用浏览器工具，绑定不更改已开始的
   引擎上下文。确认解绑先停止新命令，排空原操作并取得原宿主 close ACK，再记录原
   host stopProof 和清除绑定；失败保留原提供者供显式重试，不调用服务全局 seal，
   不取消普通执行、队列或 Cron，不自动 finish/续行。断连仅封闭旧租约和未知结果，
   旧回调不能更改新 provider，新 host 不能检查或证明旧 host 的操作。物理通道失联后
   可显式绑定新 provider 供无旧租约的 Agent 使用，旧 Agent 仍因未知/缺少 stopProof
   保持封闭；复用原账本和 retired 引用，不新建转交账本。仅逻辑撤权而原通道仍可关闭，
   或确认解绑失败时，保留原占位并拒绝第二 provider，等待原关闭的显式重试。
2. **私有本机 IPC**：Server 在执行用户拥有的 0700 子目录创建 0600 UDS 和每 runtime
   新的 256-bit bootstrap 凭据文件，发布独立的私有绑定 descriptor。双方验证无链接、
   文件/目录类型、owner UID、权限及读取前后的 fd 属性；凭据与业务 Bearer 分开。
   用一次性 nonce、超时及方向不同的 HMAC 挑战绑定 protocol/runtime/host/双方 nonce/
   binding generation，凭据不明文进入 socket 帧。HTTP 核验的 runtime 必须一致；
   认证前只接收有上限的握手，认证后限制消息大小、背压与请求数。认证依据为本机
   UDS 与同用户私有目录/凭据能力，不声称 Node 做了可移植的 kernel SO_PEERCRED 验证，
   不为此引入 native 依赖。固定人工操作走该私有通道，普通 HTTP 门禁保持不变。
3. **CLI 与 Electron 接入**：先发布并验收 foreground/managed Server 的本机绑定入口，
   再为 Electron 增显式 `--local-browser-binding ABSOLUTE_DESCRIPTOR`，仅允许与
   `--server-connection` 同用。普通 HTTP descriptor 仍只包含 origin/tokenFile，
   Dashboard 不读取绑定字段。复用现有 BrowserIpcParent/HostController/Presenter；
   单提供者，不隐式接管或自动重连。附着 Electron 退出先严格确认解绑与本地页关闭，
   再断业务连接；不向独立 primary 发送 stop，不停止其非浏览器任务/Cron。

独立验收区分受控 Node runtime/MCP、实际 Unix socket/身份与权限、真实 Electron/
原生双引擎、异常/取消/未知及正常退出。Linux 证据不代替 macOS；最终源码可用也不
代替正式安装包验收。旧未知结果及未完成接管不能因新绑定而消失，Memory/上下文
注入、子话题与跨设备浏览器范围不变。

### A：动态 provider 核心完成

新增 runtime 单 provider registry、捕获宿主/代次的受限 facade、显式
`attachBrowserProvider`/`detachBrowserProvider`，没有新增 HTTP/CLI/UI 绑定入口。
无 host 启动的内部 MCP 不向执行注入浏览器能力；新绑定不修改原已开始的上下文。
确认解绑先封新 IO、排空原命令/control、取得原 close ACK 再写原 stopProof，失败保留
原占位供显式重试。全局关闭等待已开始的解绑收尾，不在关闭数据库后继续写证明。
物理 loss 允许为无旧租约 Agent 显式绑定新提供者；旧租约/未知仍封闭。旧凭据、旧
callback/receipt 和新宿主均不能解除原 host 门禁；逻辑撤权后进一步物理断连也能识别。
原 owned HTTP 人工控制能力固定在初始 provider generation，不能被后续绑定复活。

子 Agent 完整 Server 50 文件 311 项、聚焦浏览器/群续行 68 项及 Desktop/Dashboard
构建通过。Root 独立运行实际 RuntimeService/SQLite/MCP HTTP（受控 adapter/host）：
普通执行无 retroactive 工具、新执行实际 claim/run、扣住 close/失败无 proof、拒第二
提供者、显式重试确认原关闭、新宿主/新 attempt/新 lease、旧 token 401 且继续脱敏，
普通执行全程 running 后正常完成和严格关闭。另以真实 BrowserStore 验证旧 pending
control 在 loss 后变 unknown、晚 applied 及旧 callback 无效、新宿主不 inspect 原 host、
只为自己写 stopProof，以及缺原证明仍拒绝全局停止。

实际 Electron 44.10.2 原生页/agent-browser 0.38.2 验证 owned 接管/finish/新 lease、
原页面和人工内容保留、正常停止，以及 renderer/workbench 故障撤权和严格关闭失败后
显式重试。该页面夹具使用受控执行适配器，人工内容通过 executeJavaScript 写入，
不是 OS 键鼠或真实模型验收。另用生产 CLI 私有 ready pipe 复验能力签发、普通 Bearer
403、可信方法通过权限校验、cap 不入快照/状态/SQLite 和停止清除。

本检查点仅完成可信动态核心，独立 Server 的本机 socket、双向认证和 Electron 显式
绑定仍未实现；当前 attached 前端仍不提供浏览器。下一步 B 实现私有本机 IPC，再接 C。

### B1：私有本机通道与 Node 客户端完成

新增 `@cwb/server-connection/browser-local` Node-only 子入口；普通 HTTP 入口/descriptor
未改，未引入外部依赖。endpoint 使用执行用户拥有的 0700 canonical 临时目录，UDS 与
256-bit key 文件均 0600；descriptor 放调用方的私有目录并按 runtime ID 命名。双端
读取验证类型、无链接、UID、权限、fd/路径 inode 与读取前后属性；socket 在连接及认证
完成时再次核对。短路径启动前限 100 UTF-8 bytes，不依赖 Linux abstract socket。
该选择参考 [Node 22 IPC 路径说明](https://nodejs.org/docs/latest-v22.x/api/net.html#ipc-support)，
不能用编译/路径设计替代 macOS 实机测试。

HMAC 双向证明使用不同方向标签与双方 nonce，并绑定 runtime/host/session；bootstrap
key 不明文进入帧，认证完成后客户端 key 清零。`prepare(channel)` 在 ready 前安装
原 BrowserIpcParent，认证后才允许原协议消息，runtime/host 与消息方向始终核对。
认证会话 ID 与最终 registry generation 分开，final bound ACK 返回后者。长度前缀的
UTF-8 帧认证前限 16 KiB，认证后限 13 MiB，另限制缓冲/写背压/会话和并发请求。
人工 RPC 固定为 takeover/finish/review/reconcile，保留业务 intent 身份；reconcile 的
私有输入使用 operationId。transport RPC ID 单调且不重放；detach 另有固定方法。

seal 拒绝新绑定，对原通道的有效但暂拒 RPC 返回结构化错误，保留原宿主关闭 ACK 路径；
格式/身份/方向错误会断开对应会话。transport close 本身不声明浏览器已停止，domain
必须先确认原 close/proof。断连拒绝 pending 请求、清理协议监听并通知订阅者；已断后的
新订阅不会漏通知。consumer disposal 抛错不跳过其余协议收尾。

Root 用不同 Node 进程、实际 Unix socket 和原 BrowserIpcParent/IpcBrowserHost 验证：
错误 runtime、权限、descriptor 链接和实际错误 HMAC key 均在 prepare 前拒绝；未认证
长度头预算拒绝；原 control 与75 万字节中文/emoji snapshot JSON 回执 hash 一致；
返回 registry 真实 generation；固定 manual 字段/原 operationId、第二宿主拒绝、原
close/proof、断后新订阅、seal 后仍能确认原关闭，以及 descriptor/key/socket 清理。
另独立计算 HMAC 并手写认证帧，验证错误 client proof、旧 proof 对新 server nonce 的
重放拒绝、认证后未知 manual 字段不 dispatch、重复 transport ID 不重放、错误原协议
方向只断该提供者，以及认证后超预算长度头拒绝。

子 Agent 共享连接 19 项（含 9 项实际 UDS）及类型/构建通过。上述独立夹具使用受控
Node 宿主和 registry callback，未启动真实 Chromium、模型或跨 UID OS 账户；不称作独立 Server CLI 或 Electron 绑定已经可用。B2 接入实际 runtime/CLI 与
固定人工 RPC 后，再做 Server 生命周期和 C 的真实本机 Electron 验收。

### B2：独立 Server CLI 接入完成

独立 foreground primary 和 managed primary 发布认证本机通道，在
`dataDir/browser-bindings` 新建并验证 0700 私有子目录，不 chmod 用户已有的宽权限目录。
foreground 输出 `Local browser binding: PATH`，私有 ready 与 managed CLI metadata 使用
`browserBindingDescriptorPath`。路径每 runtime 改变；普通 HTTP identity/snapshot/health、
Dashboard 和普通 HTTP descriptor 不包含该字段或 socket/key 路径。owned 继承 IPC 和
managed worker 不发布独立绑定入口。

实际 bind 复用 IpcBrowserHost，核对 HMAC context 的 runtime/host 与原协议身份，再于
assertCurrent/运行时写门禁通过后 attach。固定人工 RPC 映射原 BrowserService；没有
HTTP 注册、cap 领取或公共人工权限扩展。stop 同步 seal endpoint 后立即启动原服务的
停止前缀以禁 Cron/群/新工作，并与通道 drain 一起收尾；两者均成功才关闭 transport、
HTTP、数据库和锁。只有单独的原 domain 错误保留其 remoteOnly；合并本机通道错误时
不能经“仅断远端”绕过。原通道保留以取得真实 close ACK，失败继续提供检查/重试。

Root 运行真实 foreground CLI 和 Codex/Claude 原生 CLI，使用受控本地模型与 Node
宿主经认证 UDS 完成两引擎 snapshot MCP；无提供者时不发布工具，普通 HTTP takeover
返回 403，私有 takeover/finish 正常。接管来源取消后 finish 为 suppressed-cancelled，
没有创建续行执行；解绑后已开始的普通原生执行完成，Cron 新执行继续且不再有浏览器
工具目录，primary 实例保持不变。宿主为受控 Node 实现，不当作真实 Electron 网页验收。

实际 managed primary 验证第一次原宿主 close 失败后 stop_failed、descriptor/socket/
原通道保留；显式重试确实等待原 close ACK，期间有效但暂拒 manual 不破坏通道；成功
后 descriptor/key/socket 删除。managed worker 无绑定 metadata 或目录。另用真实
Electron 44.10.2 + 生产 CLI 验证 owned 不发布独立入口且原私有 cap/普通 Bearer 门禁、
cap 清除仍正常。所有夹具使用本机隔离目录与自有进程，不使用用户账户/远端部署。

子 Agent 完整 Server 51 文件 315 项、Desktop 30 文件 141 项及 Desktop/Dashboard
构建和类型检查通过；私有目录拒宽权限且不改权限、不留 runtime 锁也有回归。增加的
依赖仅 server 到既有 server-connection 的 workspace link；冻结离线安装通过。Root
另审计 YAML 重复键、packages/snapshots、其他 importers 均不变，server importer 只有
该 3 行 link 变更，无外部依赖变化。

下一步 C 接 Electron 的显式绑定、原生展示和只读客户端状态。尚未确定的退出异常边界
已异步请用户选择：本机页已确认关闭而 Server 解绑回执未知时是否允许退出并保留待核对；
回答前不实现这一异常退出取舍，正常接线与其他独立验收继续。

### C1：Electron 显式绑定与原生浏览器完成

Electron 接受 `--server-connection ABS --local-browser-binding ABS`，绑定参数必须与
独立 Server 连接参数同时显式提供；相对路径、重复参数和无连接的绑定在应用数据或锁
变更前拒绝。普通 attached 不根据 HTTP/loopback 地址自动创建本机提供者。先核对
HTTP primary 身份，再认证本机通道、安装原 BrowserIpcParent 并等待最终绑定 ACK，
之后才报告 ready。启动/退出串行化，最终 ACK 后立即断连也不能发布过期 ready。

可信 main 保管 descriptor/凭据和原生展示；renderer state 只增加非秘密
`browserControl: native | readonly`，不携带通道路径或 key。人工操作经固定本机 RPC
执行，reconcile 映射原 operationId；原 owned IPC/cap 路径不变。正常 attached 退出
确认原浏览器关闭和 Server 解绑后，仅断开 HTTP，不停止独立 primary。解绑异常保留
带 localClosed 的分类错误；用户尚未决定“本机已关闭而 Server 回执未知”是否允许退出，
本检查点不替用户选择这一异常恢复交互。

Root 运行真实独立 foreground Server、生产 Electron main 和 Codex/Claude 原生 CLI，
以受控本地模型和网页验证：显式绑定后 ready/native，renderer 不含路径/key，未创建
owned 数据库；两引擎经认证通道完成真实网页工具、接管、续行和 PNG 回传。接管前后
保持同一个 Electron WebContents 和原生引擎会话；被操作网页没有 workbench preload。
接管期间调试器确实脱离；人工内容用夹具 JavaScript 写入，未声称验证 OS 键鼠输入。
续行先拒绝旧页面引用，再读取新 snapshot，验证人工修改后继续操作并截图。

实际退出走生产 QuitController，夹具仅选择原生确认弹窗的“退出”；退出完成后 primary
实例不变，在途原生执行和之后 Cron 均完成，原 Agent 不再具备浏览器能力。测试使用
本机 Electron 44.10.2，仓库目标版本仍为 45.2.3；不代表目标版本或 macOS 验收。
下一步 C2 补齐普通 attached 与 Dashboard 的只读状态，不提供原生页面、接管或人工
核对权限；上述退出异常问题仍等待用户回答。

### C2：普通客户端只读浏览器状态

共享 workbench broker 提供固定的 browserPages/browserPage/browserReview/
browserOperation/browserReviewReceipt 读取，严格校验 ID 和列表无参输入；Desktop
移除对应重复 handler。Dashboard state 固定 readonly；Electron 按可信 main 的
browserControl 选择原生或只读页面，独立 Server 的普通连接可以从实际侧栏进入状态页。

只读页面仅轮询服务状态，显示 Agent、占用来源、待核对操作、取消续行与原关闭证明，
不获取原生 URL/title metadata，不注册页面布局或导航，不展示接管/完成/人工确认控件。
Node 侧独立校验 native 权限，不能通过直接调用桥绕过。撤权后只允许原 Presenter 按
原 frame/nonce/ticket 隐藏已有展示，避免旧展示收尾阻塞导航；不能据此展示或控制新页面。

Root 在同一真实 primary 下同时运行提供者 Electron、普通 attached Electron 和
Dashboard。通过实际侧栏点击进入两种只读页面，核对五个固定读取、非法 ID/额外列表参数
拒绝，以及直接调用原生 metadata/展示/接管/完成/人工确认/核对仍被拒绝；普通 Electron
经过真实 contextBridge 返回 409，Dashboard 没有对应人工 handler。真实 Claude 浏览器
任务期间，两只读页同步显示活动租约和原任务，均无 viewport 或接管控件；本机提供者
在活动租约下实际进入原生展示，工作台占位隐藏且无错误。此展示检查以生产 main/DOM
与原生 presenter 状态为证，不新增 OS 键鼠或原生合成像素验收的声明。

Dashboard 使用真实非回环 HTTP 地址；实际 isSecureContext=false 且
crypto.randomUUID 不存在，没有修改全局 crypto。登录、共享工作台、只读读取和浅/深色
页面截图检查通过。实际验收发现并修复旧 ownership 侧栏禁用，并补从真实 Workbench
入口进入只读页的回归。双引擎原生工具/接管续行/PNG/原页面与线程、Electron 退出后
在途执行及 Cron 继续再次通过；额外展示任务显式取消，各测试客户端正常退出。

子 Agent 最终 Web 48 文件 220 项、Desktop 32 文件 149 项、共享 broker 3 项、Dashboard
12 项及两个完整构建通过；包含 native 撤权切只读后等待原隐藏回执再导航的回归。
平台/模型/人工输入限制沿用 C1；正式安装包、目标 Electron 版本和 macOS 仍待验收。
本机浏览器绑定的正常路径与只读客户端已完成，异常解绑退出策略仍待用户选择。

### C3：解绑回执未知时的客户端退出

用户在区分“退出 Electron 客户端”和“停止独立 Server”后确认允许：本机浏览器关闭
已确认、独立 Server 解绑回执仍未知时，提示待核对后退出 Electron。覆盖前面 C1/C2
暂缓的异常退出选择，正式依据归产品决定文档。

main 仅在 attached 且收到 LocalBrowserDetachError.localClosed=true 时进入该分支，
首次退出确认后显示单按钮信息性提示。RuntimeHost 还核对本机 cleanup 成功和
原 detachUnconfirmed 内部事实，才关闭本机 IPC/HTTP 连接；不发 Server stop、人工
确认或重放请求，不清除原 unknown/fenced 记录或伪造停止证明。随后继续严格关闭
Presenter 和工作台内容，失败仍不退出。本机关闭未确认、owned 停止及显式 Server
停止均保留原严格规则。重复 window.closed 回调只重复客户端已完成的收尾，不重发
原解绑请求，待核对事实不变。

Root 以生产 Electron main、真实独立 foreground Server 和 Codex/Claude 原生 CLI 完成
受控浏览器工具/接管续行后，主动断开夹具自己的真实 UDS socket。实际观察本机网页全部
关闭、main 能力切只读，Server 原浏览器记录 fenced 且没有 stopProof；选择原退出确认
后出现待核对提示，Electron 退出码 0。退出前后独立 primary 身份不变，原 fenced/无
proof 状态保留，在途普通原生执行及之后 Cron 均完成；没有将客户端退出视为 Server
停止。最终幂等修正后同夹具复跑通过。夹具只替原生弹窗选择按钮，人工输入/模型/平台
限制沿用 C1；不可恢复的原浏览器无停止证明，测试目录最终用自有进程 rollback 清理，
不把测试清理宣称为产品严格停止成功。

子 Agent Desktop 完整 32 文件 150 项通过，最后幂等窄改后相关真实 UDS 5 项复跑通过；
Desktop 构建通过。回归覆盖未确认本机关闭时拒绝宽限退出、正常解绑不误走未知分支、
独立服务健康且业务请求仅 GET、重复 stop 不增加 detach/manual 调用。

## 下一批：Server CLI 单文件交付

用户确认继续按 Server CLI、Dashboard CLI、Electron 平台包顺序推进。复用已有 Linux
SEA 技术验证，不以 prototype 或 build 输出替代正式包验收。依赖随包策略已单独询问：
是否继续内置 Node/SQLite/服务端 SDK，而由用户提供 Codex/Claude CLI 与登录；回答前
不实现依赖捆绑取舍，先处理两种策略共同需要的远端单文件运行能力。

一个编码子 Agent 串行实现，Root 独立审查/验证，每一绿检查点先提交再进入下一块：

1. **固定只读凭据命令。** 新增 service credential-read，限定绝对 data-dir/token-file、
   worker 角色和 UUID instance-id；读取前后确认同一 ready worker。使用受限大小、当前
   UID/owner-only、无 symlink 的常规文件与 fd/路径复核，不暴露任意 shell/读取接口。
   结果仅经可信本机 CLI/SSH stdout 返回固定 JSON；不进入 HTTP、普通 status、journal、
   UI 或错误文本。拒绝非法参数不能触发生命周期操作。此块先完成 CLI/reader/tests。
2. **显式远端启动方式。** 为设备登记/主机存储/请求校验/服务管理/表单接入显式的
   node-script 与 single-executable 两种入口，不猜扩展名、不向单文件传 Node -e。
   start/status/stop 复用已有 worker/instance 身份协议；两种入口统一使用新凭据命令。
   当前版已有 Node+script 登记继续可用，不将本批新增字段缺失视为可丢弃的退休版数据。
   保持 SSH 指纹、参数引用、直接 API origin、primary 保护、未知不重发和严格停止。
3. **正式 Linux 单文件构建。** 前两块验收后再接入 package:server；复用并收敛 SEA
   构建器，产出 binary、校验和与构建清单，核对 Node 基底/原生 ABI/资源闭包。先验证
   Debian 12 非 root、无系统 Node/PATH/源码/node_modules 条件下的真实运行、持久恢复、
   双引擎受控协议、托管自启动与真实 SSH 单文件远端生命周期。不能将宿主 glibc 2.44
   或只有帮助输出的 smoke 当作系统基线证明。macOS arm64 原生加载及平台实机另验；
   Dashboard/WebUI 封装与 Electron 安装包不在此块冒充完成。

Node 22 SEA 仍须使用匹配版本的 Node 生成 blob 与基底，单嵌入 CommonJS 入口和资源
封装约束已按[官方文档](https://r2.nodejs.org/docs/latest-v22.x/api/single-executable-applications.html)
复核。构建工具普通细节由工程验证收敛；最低系统承诺、安装格式或依赖范围发生产品
取舍时再讨论，不主动部署外部主机或发布渠道。

### 单文件交付 A：固定只读凭据命令完成

新增 `service credential-read --data-dir ABS --role worker --instance-id UUID
--token-file ABS`。参数预先严格校验；读取前后均经私有 discovery/control 核对同一
ready/healthy worker 的实例与进程/地址配置，仅发送 status。成功 stdout 为固定
protocolVersion/operation/ok/role/instanceId/token JSON；失败固定安全错误，不含凭据
片段或私有路径。没有新增 HTTP、生命周期或任意文件读取入口。

reader 限定当前 UID、owner-only 常规文件、绝对无 symlink 路径链和 16 KiB 上限，
通过 O_NOFOLLOW/O_NONBLOCK、fd/路径 inode 和内容 size/mtime/ctime 复核，严格
UTF-8/token 格式，缓冲在结束时清零。权限错误不 chmod 原文件。该 checkpoint 尚未
切换远端 manager，原 Node -e 将在 B 与显式单文件启动方式一起移除。

Root 在实际托管 worker 上分别使用源码 Node CLI 和真实 SEA 验证：正常读取与固定
实例/角色回执；错误实例/角色、重复/未知/缺失参数、相对路径、宽权限、叶和祖先
symlink、错误 token 格式、停止后的实例均拒绝；未泄漏 token，worker 保持同一 ready
实例，文件不被改写，最终严格停止并移除 runtime 锁。SEA 以既有 Docker 镜像的官方
Node 22.22.1 作基底，在 Linux 宿主运行；不把此测试当作 Debian 无源码/系统库验收。
子 Agent 完整 Server 53 文件 322 项、相关 16 项、build:server 与 diffcheck 通过。

首次使用本机系统 Node 22.23.4 注入的 SEA 在 isolated status smoke 下 SIGSEGV、无
stdout/stderr；改用上述官方基底后构建与同样测试通过。不声称已证明崩溃根因，也不
通过修改 A 逻辑掩盖；正式 C 构建需收敛可用基底及输出 signal 诊断。当前仍为原型，
未放开正式 package 或 macOS 支持，依赖随包选择仍等待用户回答。

### 单文件交付 B：远端显式单文件启动完成

当前版 Node/serverEntry 登记结构保持原样可读可用；新增互斥的
launch:{kind:single-executable,executable:ABS} 分支，不需迁移旧 Node 登记，也不靠
文件名猜测入口。原始 HTTP 输入和共享 broker 同时严格检查嵌套字段、绝对路径及分支
互斥。远端生命周期通过统一参数构造，只在 Node 模式加 script 前缀；两种方式均使用
A 的 credential-read，并移除 manager 中的 Node -e 读取。凭据回执核对固定字段、角色、
实例与格式，返回字符串先登记到脱敏清单，不进入 DTO/journal/UI。失败提示检查权限
和更新远端 Server，不退回旧读取路径。

实际 Dashboard 表单提供原生带 label 的启动方式 select，仅挂载并提交当前方式字段。
切换方式/路径失效原 preview 和勾选，保持指纹确认前不登记、不保存 SSH 密码。完成
完整 forms/accessibility 指导复核，沿用现有 shadcn/主题，不引入新依赖或改 HTTP 决定。

Root 分别经实际加密 loopback SSH 运行当前 Node+script 与真实官方 Node 基底 SEA：
两者均验证持久登记重启读回、拒绝误指 primary、primary 不被 coordinator 退出停止、
worker 显式 start/connect/credential-read/direct HTTP/严格 stop；拒绝任何 TCP forwarding。
SEA 另外验证实际 HTTP 对混合入口字段、嵌套未知字段和相对路径返回 400；含空格及
$() 的程序名按字面执行，没有创建求值标记文件；公开状态/响应不含远端 token/密码。
这是同 OS 的隔离 SSH 执行夹具，不冒充另一台物理设备或正式 Linux 包验收。

实际 Chromium/Dashboard 通过真实侧栏登记：模式字段切换、旧 preview 失效、预览不
提前写 host、确认后仅保存 single launch 字段；界面完成真实 SEA worker 启动、连接、
停止，读取 lifecycle 记录，深浅色截图可用。长表单切换已有远端 workspace 时保留
滚动位置可裁切标题，此既有 UI 精调问题未在本批扩改，不宣称视觉已全部精修。浏览器、
Gateway、测试服务与自有 SSH 夹具正常结束。

子 Agent 最终 Server 53 文件 331 项、Desktop 151 项、Web 221 项及两完整构建通过。
首次与两个大 suite 并发时，未触及的 groups/service.test:830 对 200ms 轮询 outbox
数量断言失败（330/331）；单独 Server 全套复跑 14.21 秒通过，未改无关群业务/测试。
相关 remote 37、desktop policy 6、Web devices 12 项也通过。

用户已回答依赖随包问题：内置 Node/SQLite/服务端 SDK，原生 CLI 与登录自备，正式
依据见产品决定。下一步 C 可继续正式 Linux Server package；macOS、Dashboard 和
Electron 包仍独立承接，Memory/上下文加工继续后置。

### C 的实施收敛：正式 Linux Server 构建

依赖决定已确认，分两个绿检查点继续，不扩为安装器或外部发布：

- C1 抽出共用 Node SEA builder，保留原 prototype 命令；正式 profile 在执行基底前核对
  受审白名单 SHA256，复制至私有 staging 后只执行该固定副本。固定 linux-x64、
  Node 22.22.1/ABI127/isSea=false，核对 SQLite ELF/ABI、同一 Node 内存 SQL 实测和
  动态库需求；显式 binutils 构建依赖不隐藏忽略。保留 smoke 的 exit/signal 和有界诊断，
  不允许通过 stderr 为空掩盖 SIGSEGV，不将 smoke 当完整平台验收。
- C2 接 `package:server --target linux-x64 --node ABS --output-dir ABS_NEW_DIR`，保留
  --plan，其他正式平台和 Dashboard/Electron 仍明确 gate。输出独立 binary、SHA256、
  manifest、运行说明与原始第三方 notice。记录 bundle/lock/native/base 的真实 hash、
  输入/依赖版本、缓存策略、外置工具和没有打包用户数据的边界，不给未知许可自写结论。

正式 base 已独立从 Node 官方 HTTPS 归档和 SHASUMS256.txt 核对：
node-v22.22.1-linux-x64.tar.xz 的 SHA256 为
`9a6bc82f9b491279147219f6a18add1e18424dce90d41d2a5fcd69d4924ba3aa`；
归档内 bin/node 与现有授权 Docker 镜像的 Node 文件均为
`243fd8938011479f41b3de101842150fa990f33fbbb3f7aabd330857f2d79e1d`。
镜像来源为 node@sha256:9c2c405e3ff9b9afb2873232d24bb06367d649aa3e6259cbe314da59578e81e9。
builder 的受审来源清单固定这些事实，不接受调用者任意自报的可信 hash/来源；不自动
下载引擎。更新 base 另行更新清单并复验，不把当前官方基底规则替换为“所有 Node22”。

发布先在同 parent 私有 staging 完成构建和验证，再 exclusive mkdir 预留全新目标；
逐文件 EXCL/hardlink 不覆盖发布，manifest 最后作为完成标识。失败仅按原 inode 回滚
本次文件/空目录，不删除并发增加的外部内容；已有目标包括空目录/symlink 均拒绝。
这是逐文件无覆盖与失败回滚，不声称整组瞬时原子，也不引入 renameat2/FFI。

Node、SQLite、服务端 SDK 内置；Codex/Claude 与登录外置。SSH 指纹扫描使用系统
ssh-keyscan，Git 工作区使用系统 Git；相应功能的外部工具依赖须在清单/运行说明中
准确列出，不暗示整个产品无需任何系统工具。Root 使用最终 binary hash 在独立 Debian12
uid1000/glibc2.36、无源码/node_modules/系统Node PATH环境，验证双原生 CLI 受控
模型/原历史、SQLite重启、worker/primary自启动与严格停止、真实SSH单文件路径、
本机UDS提供者和缓存失败边界。正式macOS不能沿用Linux /proc加载证明。

### C1：受审 Linux SEA 构建核心完成

抽出 buildSea({target,node,profile,workParent}) 共用构建核心，原 prototype CLI 仍按原
参数运行；正式 profile 限 Server linux-x64，不开放 Dashboard release 或 package。
受审 JSON 固定官方归档/原始 Node hash/镜像来源和 Debian12 库基线；复制/有界 hash
验证完成前不执行输入基底，只执行私有 staging 副本。Node metadata 核对版本、ABI127、
linux/x64/isSea=false；同一副本用于 probe/blob/postject/smoke。构建环境清除 Node/loader
注入与调试/覆盖率缓存变量，错误保留 exit/signal 和有界 stdout/stderr 诊断。

release 明确依赖 binutils readelf，校验 ELF64/x86_64/允许的标准 C/C++系统库和数字
版本需求；当前官方 Node 最高 GLIBC2.28/GLIBCXX3.4.21/CXXABI1.3.9，SQLite 为
2.29/3.4.20/1.3.9，同一 staged Node 实际执行内存 SQL 返回1、SQLite3.49.1。资产、
Node原始hash与lock hash进入buildId，检查bundle无非内置外部模块；source/Node/ABI
不一致明确失败。Root 代码审查发现并修正 lstat/open 间同 inode 增长可绕过初始上限；
现在 open 后 fstat 再次校验 regular/mode/size 上限及初始 size/mtime/ctime，目标创建
前拒绝该竞态，并有真实 fs.open 变更回归。

Root 独立调用 release helper，验证未审核 shell 脚本在执行前拒绝（无标记副作用）、
系统 Node SHA 不匹配拒绝、Dashboard release 拒绝、固定官方基底构建成功；最终有界
复制修正后同检查重跑通过。该 release profile 候选在全新 Debian12 容器以 uid1000、
network none、无源码/node_modules、执行 PATH 无 Node，真实 Codex0.168.0/Claude2.1.321
完成4次受控模型调用、原生历史重启恢复、SQLite0600、删除导入回执持久、托管
start/status/stop、非法参数和错误实例不停止等验证，正常结束。仍为候选运行证据，
C2 最终发布文件须另绑定实际 hash 重跑，不由 builder 自动宣称平台全部验收。

子 Agent test:sea18/18、原 Server 和 Dashboard prototype 的真实构建与隔离 smoke、
全仓格式/类型检查通过；Dashboard prototype 仍只有 help，不把它视为 WebUI 单文件。
下一步 C2 接正式输出目录、binary/SHA256/manifest/notice 和用户运行说明。

### C2：Linux x64 Server 单文件正式构建完成

公开命令现可实际构建：

```sh
pnpm package:server --target linux-x64 \
  --node /absolute/reviewed-node22 \
  --output-dir /absolute/new-server-package
```

输出固定五文件：cwb-server、README.txt、THIRD_PARTY_NOTICES.txt、SHA256SUMS、
manifest.json。manifest formatVersion1 记录 binary/bundle/base/SQLite/lock hash、
原始声明与56个实际vendor metadata、Node/ABI/ELF审计和构建工具版本；明确完整运行
验证不由打包命令执行。Node22.22.1 实测不支持 --license，改为从已核对归档精确提取
原始 LICENSE（145485字节，SHA256
`c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4`），受审清单离线
校验；保留上游第354行原始空白，仅该文件设置 Git -text/-whitespace，不作许可解释。
notice读取同样改为有界 O_NOFOLLOW fd 读及前后身份复核，并回归增长竞态。

独立短目录 status smoke 修正了真实 repo/release 长输出路径失败；SEA main/output
配置使用相对路径和私有cwd，最终文件不含本机构建路径或测试环境 canary。发布按
exclusive newdir、逐文件不覆盖、manifest-last，正常完成后移除自身构建workspace。
--plan 不产生文件，显式选项不被忽略；macOS、Dashboard和Electron正式package仍gate。

Root 从公开 CLI 独立产出并验收的 binary SHA256 为：

`c0c5a5e9862a064bc8b2e29389655ba7fdd83eab40bd5200b8f7a274b573e5f7`

buildId：`c5176b9883a42ee0cd720385e7fe2a2af0df6e4471a9a5a6912488333a6e7669`。
本轮本地交付目录 `release/server-linux-x64-verified-4ce52f0a/`（Git忽略，不代表外部发布）。
最终notice修正后再次通过公开CLI构建，五个文件与下列已验产物逐字节相同，复用相同
binary hash 的运行证据，不将只改读取约束解释为重新验了不同binary。

- 真实CLI检查现有空目录/文件/symlink目标不被覆盖，重复/混合参数、未支持平台与
  Dashboard/Electron默认打包拒绝；--plan无产物；repo/release长路径成功。两个完整
  构建同时发布同一目标只有一个成功，赢家manifest/全部文件hash正确，已有产物不变。
  全部artifact hash/原始声明与Node许可hash一致，binary/文本中均无环境canary或本机repo路径。
- 独立Debian12/glibc2.36容器 uid1000、network none、无源码/node_modules；移除
  系统Node，测试driver启动后unlink自身，产品运行期间磁盘/执行PATH均无系统Node。
  真实Codex0.168.0/Claude2.1.321对本地受控模型完成4请求、原生历史与SQLite重启
  恢复、0600权限和已删除导入回执持久。worker/primary托管自启动、误实例/角色不停止、
  primary拒worker凭据读、私有UDS descriptor/key/socket权限和严格停止清理均通过。
- 新建Debian OpenSSH宿主同样移除Node，仅测试模型driver在unlink后继续驻留；真实
  SSH指纹确认前不登记，单文件程序路径含空格，禁用TCP forwarding仍经明确Docker
  API origin直连。通过生产RemoteHostService固定接口完成两原生引擎4请求、worker
  严格停止/重启、新实例、旧会话历史恢复与登记metadata重开，不泄漏token到公开状态。
  此为隔离Docker主机，不冒充另一台物理设备；模型与认证均为自有受控夹具。
- 同一最终binary在离线容器实际3进程并发提取SQLite缓存，0700/0600正确；损坏、
  宽权限和symlink均拒绝且不修复/覆盖原内容，显式修复后恢复运行。
- 同一binary经真实生产Electron44.10.2绑定，Codex/Claude实际网页工具/PNG、人工接管
  续行、同原生线程和WebContents、私有凭据不进renderer通过。正常退出只解绑；物理
  UDS断连后本机页面关闭、信息提示退出码0、Server保留fenced/无stopProof，在途普通
  执行和后续Cron完成。人工内容由夹具JS写入，原生确认由夹具选按钮；不声称本批新验
  OS键鼠/合成像素、Electron目标45.2.3或macOS。未知浏览器证明的测试服务仍按自有
  rollback清理，不把强制fixture清理写成产品严格停止成功。

子Agent最终 test:sea29/29（启用真实受审基底长路径构建，无skip）、build:server、
全仓格式/类型和diffcheck通过。产品worker均取得严格停止回执后再清理两自有Docker
容器，核对完整container ID再移除，临时SSH凭据删除，无自有Electron包装进程残留。
没有使用ali、上传/部署用户主机或发布外部渠道。

本批Linux Server构建已完成；macOS arm64、Dashboard完整WebUI单文件和Electron
安装包仍分别待做。Memory整理/上下文注入、子话题等后置范围不变。

## 下一批 D：Dashboard 完整 WebUI 单文件

用户确认继续 Dashboard 完整 WebUI 单文件。复用已有临时口令/会话、单主 Server、
共享工作台及受审 Linux Node 构建底座，不改客户端交互、不增加独立调度/数据库、
原生浏览器宿主或远程画面。一个编码子 Agent 串行，Root 只读审查与独立验收；每块
检查通过先提交，再进入下一块，用户笔记不纳入。

1. D1 统一 source/embedded 资产验证和内存服务。严格校验 Dashboard 可达 manifest
   图与 HTML 的 script/modulepreload/stylesheet 引用、URL/键唯一和 MIME；沿用
   manifest/HTML各1MiB、每资源8MiB、总32MiB、200节点预算。仅纳入 dashboard.html
   及可达JS/CSS，排除desktop/demo/map/source/任意文件路径。克隆私有Buffer快照，
   SEA从固定namespace index/raw assets读取并校验SHA/size，不解压、不回退旧dist。
   CLI start先验资产再读descriptor/连接上游，失败不监听、不输出口令；help不需资产。
   nonce/CSP/HEAD及静态allowlist、SSE/会话/身份门禁保持。builder仅Dashboard增加
   asset定义/index hash及构建身份，release base ELF审核移至公共分支；不为Dashboard
   查找/打包SQLite、引擎SDK或浏览器。Server字节尽量不变并实构建对比已有c0c5…SHA。
2. D2 接正式 package:dashboard --target linux-x64 --node ABS --output-dir ABS_NEW。
   生成新binary、SHA、manifest、说明、原始notice，同existing publisher/EXCL/manifest-last
   规则。正式构建必须在私有受控outDir fresh编译UI，不信任旧 apps/web/dist、不对
   用户输出/已有源码构建目录执行emptyOutDir。固定生产mode、禁.env读取和用户VITE
   环境混入，仅采用源码现有配置，必要编译在子进程中隔离。记录可达资源的URL/key/
   size/SHA、index/gateway bundle/lock/base hash。由 Rollup chunk.modules 导出绑定
   实际asset hash的私有provenance，补实际UI依赖的原始声明（含CSS生成来源）；不将
   只有gateway的依赖清单当作完整UI notice，也不把provenance作为HTTP静态文件公开。

本仓库安装 Vite7.3.6。构建 manifest 提供输出chunk的 imports/dynamicImports/css/assets
映射；具体编译/插件以安装版本API和类型为准，参考[Vite7后端集成](https://v7.vite.dev/guide/backend-integration)
和[JavaScript API](https://v7.vite.dev/guide/api-javascript)，不借此升级前端框架或改UI。
D1技术SEA会真正可start内嵌工作台，随后D2才声明正式包；不得保留help-only冒充WebUI。

Root以最终Dashboard binary hash，在无系统Node/源码/node_modules的非root Debian
环境及真实Chromium验证：完整登录和实际业务页面/双引擎由独立Server执行、来源选择
属于Server设备、只读浏览器无人工权限；普通HTTP非loopback（无randomUUID）与用户
HTTPS反代、Host/Origin/CSRF/Cookie隔离、不泄漏上游token或私有路径。断开/重启及
长流期间真实退出应快速结束Gateway，独立Server在途执行/Cron继续；未知写不重放、
更换Server实例不静默采用。缺资源/坏hash/超预算/越界引用在凭据和连接前拒绝，资产
相对图/HEAD/CSP保持。最终发布覆盖、并发、notice和环境路径canary单列验证。
macOS与Electron安装包继续后续承接，不自动部署/发布外部渠道。

### D1 验收：共享资产快照与可启动技术单文件

源码和 SEA 使用同一份 manifest 可达图、HTML 引用及预算校验；只服务私有克隆的
HTML/JS/CSS Buffer。SEA index 受固定 SHA256 约束，逐资源核对 size/hash，运行时
不解压资产、不回退到源码 dist。start 在读取连接 descriptor 之前验证资产；help
仍可独立使用。资源数量统一限制为200个加HTML，避免源码接受而嵌入后拒绝。

Root 独立运行技术 Dashboard binary（官方 Node22.22.1）时，将 PATH 设为不存在
目录、cwd/HOME 放入自有私有夹具，连接此前最终 c0c5… Server。实际 HTML+JS/CSS、
HEAD、每次新 nonce/CSP、私有 manifest/源码路径404、登录/HttpOnly、真实传输 Host、
Origin/CSRF、只读浏览器和不泄漏 Server token 检查通过。保持真实 SSE reader 打开，
最终技术binary SHA256 `ba3f266aa029d25bfdd1a7e390f37dd400a7e1b2018dac84f0ad1630aa3e2c30`，
SIGTERM 后29ms退出0，独立 Server仍可请求。此为技术二进制运行证据，不将 help
smoke 或有源码宿主上的 PATH 隔离声称为最终无源码平台验收；D2另验最终发布 hash。
公共 builder 改动后正式 Server 重新构建，binary SHA256 仍精确为 c0c5a5e9…73e5f7。

D1 不声明正式 Dashboard 发布完成；D2继续私有fresh编译、实际UI声明/依赖来源及
最终五文件发布，然后在无系统Node/源码的Debian容器和真实Chromium验收。

同一D1最终binary另经实际HTTPS本机反代验证：自有测试CA正常校验，Secure/HttpOnly/
SameSiteStrict、外部/后端不同端口、Host/Origin/CSRF、forwarded headers无授权、
SSE及空body logout均通过。D1源码提交e3ef558，Dashboard30测试、SEA28通过/1真实
publicCLI集成未设基底而skip，build:dashboard、全仓格式/13workspace类型通过。

### D2a 验收：私有生产编译与资产来源

正式 Dashboard SEA 构建已改为受审 Node 子进程中的 fresh Vite7 编译：私有全新outDir，
production、envDir:false、清VITE_*、dashboard-only input、禁public拷贝和sourcemap。
不复用或清空apps/web/dist。两个不同私有目录构建得到相同资产和provenance，环境
canary未进入产物。记录实际chunk.modules、generated Vite/commonjs helper声明来源、
CSS模块及保守css-watch-input（包括Tailwind compiler输入，不声称逐字贡献）。来源
记录使用repo相对路径/真实包版本，逐asset size/SHA与内嵌index一致，provenanceSHA
纳入Dashboard buildId/report。Dashboard无SQLite、执行SDK或原生浏览器依赖。

Root 对受审release路线技术binary `ae7dd4809a146aff5028c5ffe118b280fb91339108b4bb2c5144ea25f94a44af`
通过实际故障HTTP代理验收：真实独立Server完成Codex写入后丢回执，Dashboard明确
未知/需核对，无可安全重试statusCode；实际执行完成且写入仅1次。Server严格stop/
start改变instance后，原Dashboard拒绝后续snapshot且不静默采用新实例，没有重放。
技术fixture/proxy均清理；最终五文件正式包仍由D2b承接。

D2a源码提交a8f2ad9，5项新增构建回归、test:sea34/34（受审base集成开启、无skip）、
全仓格式/13workspace类型通过。transformed module code 的绝对repo/work根先归一化
再计normalizedCodeSha256，避免私有目录影响来源身份；此元数据修正发生在技术ae7d…
行为验收后，正式最终binary仍待D2b按实际hash再验。

### D2b 验收：Linux x64 Dashboard 正式交付

公开命令已从真实源码fresh构建完整工作台，并输出同Server规则的全新五文件目录：

```sh
pnpm package:dashboard --target linux-x64 \
  --node /absolute/reviewed-node22 \
  --output-dir /absolute/new-dashboard-package
```

固定输出 cwb-dashboard、README.txt、THIRD_PARTY_NOTICES.txt、SHA256SUMS、manifest.json。
内置受审Node和完整WebUI/网关，无SQLite、执行SDK或原生浏览器宿主；执行、配置和
持久化仍由已存在的primary Server承担。manifest记录base/lock/bundle/index/provenance
及每资源hash、实际UI与gateway依赖和原始声明；包含Vite完整LICENSE.md中的内捆
helper声明、Tailwind三份原始CSS及许可，不将build provenance当成可访问静态资源。
复用exclusive新目录、逐文件no-clobber和manifest-last，不覆盖已有发布目录。

Root经公开CLI独立构建的最终交付目录：
`release/dashboard-linux-x64-verified-20261116-a/`（Git忽略，本地交付而非外部发布）。
binary SHA256：
`ae7dd4809a146aff5028c5ffe118b280fb91339108b4bb2c5144ea25f94a44af`。

- 全部artifact size/hash、0755、SHA256SUMS和原始Node LICENSE逐项一致；12个真实
  vendor/UI包声明。构建时设置VITE环境canary，五文件均无canary、repo路径或私有
  build路径。未更改源码dist，正式程序资产全内存且无磁盘提取/fallback。
- 同一最终hash在Debian12 uid1000容器，无源码/node_modules、移除系统Node，只拷
  binary和私有连接descriptor/token。真实Chromium从普通172IP HTTP登录，实际
  isSecureContext=false且crypto.randomUUID未定义，Codex/Claude原生CLI连接受控
  模型各完成一次页面提交/回复。目录选择器来自独立Server的设备HOME，浏览器页为
  只读且无接管控件，页面无运行异常。Server位于宿主另一网络命名空间，不冒充物理
  远端设备；未使用真实登录/公网模型或ali。
- 同一binary完整HTML/CSS/JS、HEAD、nonce/CSP、不可达私有路径404、Host/Origin/
  CSRF/HttpOnly、私有Server token不泄漏均通过。保持实际SSE reader，SIGTERM后
  61ms退出0；Server在途原生Codex继续完成，之后Cron触发且完成。
- 同一binary经实际本机HTTPS反代（自有测试CA正常验证、不同内外端口），Secure/
  HttpOnly/SameSiteStrict、Host/Origin/CSRF、forwarded headers无授权、SSE、空body
  logout及Gateway退出不停止primary均通过；不将测试代理声称为Nginx部署。
- 同主机两个实际Dashboard进程cookie名不同，携带两cookie仍分别登录；退出一方不
  撤销另一方。重启临时口令不同，旧口令拒绝。同一ae7d…hash先前完成的真实丢write
  ACK与更换Server实例证据仍适用：未知不重放、不静默采用新实例。

自有Chromium、Docker容器和Server夹具已清理。容器首轮收尾脚本曾误用slim镜像不含
的/bin/kill，未声称该轮完成退出验收；改为shell builtin后以上最终binary整轮通过。
首次自动UI脚本也修正required引用解析和首屏等待，未因此修改产品或重放业务写入。

Linux x64 Server/Dashboard两独立CLI正式构建与本机受控运行证据已完成。macOS arm64
CLI实机构建/加载和Electron Linux/mac安装包仍分别待做，整体产品Acceptance不勾选。
Memory整理/上下文注入等提示词精调阶段再讨论，子话题等既定后置不变。

D2b源码a0ab10a；最终test:sea37/37（真实Server/Dashboard publicCLI构建开启、无skip），
全仓格式、13workspace类型、commit hooks和diffcheck通过。公共notice改动后实构建
Server五个交付文件，与此前c0c5…baseline全部逐字节一致。

## 下一批 E：Electron Linux x64 交付

用户继续授权，先推进可在现有Linux环境实际验证的Electron交付。Linux格式和兼容
基线已异步询问，回答前不选安装格式，也不把压缩目录称为系统安装器。macOS仍由
后续受审基底和实机验证承接；不将宿主Electron44当作目标45.2.3正式分发输入。

E0先验证与格式无关的owned Server接线：当前dev入口依赖系统Node+源码CLI，正式
桌面应复用已验证Server单文件和独立Node/SQLite，保持原stdio IPC、BrowserIpcParent、
私有ready/控制能力及严格停止协议。先在自有临时目录实证SEA child IPC；成功后给
RuntimeHost增加明确类型的single-executable启动方式，源码Node/script开发入口仍可用。
启动参数严格校验，不能把两种启动字段混用或将用户路径当shell；未知/停止失败不
伪造成功。Electron本身不加载SQLite，不重写执行队列或增加Electron ABI原生副本。

随后按用户选择的格式封装新私有生产main/preload/UI输出、受审官方Electron发行文件、
Server和浏览器必要helper，保留原始声明与hash/ELF依赖证据；产品不会依赖仓库、系统
Node或开发目录。浏览器继续仅可信同机Electron提供，CLI/账号由用户准备。格式、
最低系统及helper随包策略仍需结合确认和实际依赖核对，不提前宣称完整安装包已完成。
一个编码子Agent串行，Root独立验收/文档；绿色检查点分别提交，不纳入用户TODO。

### E0 验收：owned Server 单文件与目标 Electron 兼容

RuntimeHost已增加互斥的single-executable owned启动方式，源码Node/script入口保留。
分支与路径在spawn前验证，独立程序不再接收script参数。保持原私有Node IPC、browser
capability和严格停止；main尚未选择正式packaged路径，package:desktop仍未实现。

- 自有临时原型以最终c0c5… Server SEA直接stdio IPC启动，子进程PATH无Node，生产
  BrowserIpcParent hello/ready/primary身份/capability通过。host首次拒绝关闭时Server
  发shutdownFailed且继续存活，第二次确认后exit0，夹具数据清理。
- Root独立以官方Electron45.2.3内嵌Node24.22.2作为测试父进程，运行生产RuntimeHost
  single-executable分支→Node22 Server SEA。空PATH启动、owned/native状态与snapshot、
  首次stop失败后serviceOnline及HTTP保留、再次确认严格停止/cap降readonly均通过。
  此探针使用受控browser port，没有真实窗口；ELECTRON_RUN_AS_NODE只用于该QA父进程，
  产品启动子进程清除此变量，不引入该模式或Electron SQLite ABI加载作为产品路线。
- 另以目标官方Electron45.2.3真实生产main连接独立Server，验证私有绑定不进renderer、
  Codex/Claude原生网页工具/PNG、接管后同原生线程/同WebContents续行、退出仅解绑、
  primary在途任务及后续Cron继续。受控模型/测试账号、自有测试网页；原生弹窗由
  fixture选按钮，人工内容由fixture JS填写。测试显式--no-sandbox，不能据此声称正式
  分发sandbox配置、OS键鼠、无源码安装或系统基线已验。进程与临时测试数据已清理。

目标Electron原始发行包已从官方发布取得，完整ZIP SHA256为
`a87fe741f6d121285117e574da6c9a2e65210d410123bbc04713b099add0263b`，
与[官方SHASUMS256](https://github.com/electron/electron/releases/download/v45.2.3/SHASUMS256.txt)
一致，实际版本45.2.3/Node24.22.2/Linux x64。全6个ELF符号初审最高GLIBC2.25，
发行包含完整Electron LICENSE与Chromium声明；仍需GTK/NSS/图形会话/sandbox等实际
系统依赖验收，不将符号下界直接当兼容系统保证。宿主Electron44不再冒充目标版本。
[官方分发说明](https://www.electronjs.org/docs/latest/tutorial/application-distribution/)
作为后续目录布局参考；本检查点不生成正式Electron发行物。

格式（目录压缩包/AppImage/deb）、Linux兼容基线和agent-browser原生helper随包策略
尚待用户回答，独立技术接线先完成，不代选这些产品交付要求。

E0源码提交44cb7ba；Desktop33files/153tests、production build、全仓格式/
13workspace类型和diffcheck通过。永久回归含真实子进程IPC、第一次shutdownFailed
保持存活/第二次退出、含中文与$()的字面程序路径，以及非法混合/缺失/控制字符
参数在spawn与数据写入前400拒绝。

### E1 已确认交付范围及串行计划

用户先“按建议，之后再打包为dmg”，随后明确“linux的话打包成appimage吧”。因此
Linux最终产物改为AppImage，Debian12/Ubuntu22.04+目标基线、内置native agent-browser
不变；macOS arm64后续DMG。正式决定归product/decisions-2026-11-16.md。

1. E1a 私有fresh生产main/preload/desktop-only UI闭包与受限资源布局；复用既有UI
   provenance/环境隔离约束，排除Dashboard/demo/map和开发目录fallback。packaged模式
   只使用随包Server/native helper，开发入口保持显式Node/script设置。先完成可独立
   测试的资源与启动接线，AppImage发布入口继续gate，绿色提交后再下一块。
2. E1b 审核官方Electron45.2.3、Node22 Server、agent-browser0.38.2及AppImage工具
   输入与原始声明；生成AppDir、desktop entry/图标及AppImage，固定hash/清单和新目录
   no-clobber发布。中间AppDir用于验收，不将其称为已完成AppImage。不得以系统Electron
   或全局npm shim替换受审输入，不默认加--no-sandbox或通过系统全局设置禁用sandbox。
3. Root以最终hash验证无源码/系统Node路径运行、双原生CLI受控执行/浏览器接管与
   owned严格退出、attached不停止primary、重启/数据路径及发布边界；分别检查实际
   图形环境与Debian12/Ubuntu22.04依赖、AppImage挂载/提取回退边界。只有检查通过的
   平台行为可声明完成，不擅自部署用户主机、签名/外部发布或增加自动更新。

### E1a 验收：独立发行资源与固定启动

资源构建在全新私有workspace中fresh生成main/preload/desktop-only UI。main闭包只
external Electron/Node，SQLite/SDK留在随包Server，ws可选native使用既有JS fallback。
固定resources/app包含package metadata、编译main/preload、可达UI、Server/helper及
受main固定SHA约束的index；main本身由最终外层发布hash约束，不做循环自证。UI
私有内存allowlist服务，二进制以有界FD流hash、不常驻百MB Buffer。排除source/demo/
Dashboard/map与任意文件fallback。生产树dirs0755/files0644/bin0755，外层work0700，
避免SquashFS root-owned时0600资源仅在提取模式能读的假通过。

packaged模式由编译常量显式选择，启动前校验固定index/role/path/size/SHA与权限；
开发Node/helper/UI URL覆盖明确拒绝。保留用户profile与自备Codex/Claude绝对路径。
owned用E0 Server单文件，attached不启动/停止primary，浏览器仍需可信本机绑定。
本阶段仅私有资源目录，AppImage发布入口仍gate，不把中间目录当最终交付。

Root以官方45.2.3默认sandbox（无--no-sandbox）验收：技术树最终MDEUfF在空PATH、
无系统Node下通过生产packaged main/preload/UI与随包Server/helper启动；显式提供
用户自备原生Codex路径，创建Agent后严格owned退出，同profile重启Agent仍在且是
新Server实例，native capability和renderer无私有资源路径通过。另前一技术树4sSnGO
完成attached双原生CLI受控网页/PNG、接管同原生线程/同WebContents续行及退出后
primary在途执行/Cron继续。后续修正为开发覆盖拒绝/权限和mode校验，最终AppImage
仍按实际hash另验，不以该阶段代表安装完成。测试bootstrap仅选择原生弹窗与给main
提供技术资源app路径；未改main编译bytes，不声称OS键鼠或pristine AppImage入口验收。

原生agent-browser0.38.2原包由npm固定版本SRI独立核对，Linux x64 member SHA256
`a54b765192db774666f0513fa8b545a298753b6f29e73bcdf4a1e78f18e7c0e1`，与本地受审
资源精确一致；保留原Apache-2.0、axe及第三方原始声明，不泛称MIT。AppImage官方
appimagetool1.9.1/runtime20251108最小闭环已验证显式runtime、固定epoch、2线程、
禁xattrs、无FUSE提取运行；此为工具技术探针，不声称产品AppImage已完成。

E1a提交4c12eed；Desktop158/158、真实assets的desktop-package2/2、受审base的
SEA37/37均无skip，build/全仓格式/13workspace类型通过。通用UI helper改动后正式
Dashboard五文件与ae7d…baseline逐字节全部相同。

### E1b1 验收：受审 AppDir 与技术 AppImage

提交a2f13e7完成固定Electron ZIP/Server包/helper/AppImage工具/runtime的先hash后执行，
ZIP目录表及展开后固定布局审计、私有AppDir、固定AppRun/desktop entry/SVG字标和
真实SquashFS构建。AppRun保持字面argv与cwd，仅sh内建定位/exec，不依赖系统Node，
不添加sandbox禁用参数。固定runtime/epoch0、2线程、no-xattrs、all-root及可读mode。
8个ELF符号上界与官方OS库依赖分别记录，不将GTK/NSS混入Node最小库白名单。

技术image SHA256为418481f766f8a748c6047032867f4512c0de631832eba05b4ab72b8c71018f1d，
163580408bytes；不同私有工作目录两次字节一致。6项相关回归（archive3、AppRun/
输入门禁/真实构建3）均启用实际受审输入且无skip，格式/13workspace类型通过。
/tmp容量不足的一次构建已失败清自身workspace，改用release父目录后25.8秒通过；
上游runtime version写stderr已按实际协议核对，不将空stdout当成功版本。

Root已预先建Debian12/Ubuntu22.04无Node图形依赖镜像，以官方Electron45.2.3最小
真实窗口验证默认sandbox及sandboxed preload；容器仅放开自身namespace系统调用
策略、无网络无宿主挂载，不改宿主策略。Ubuntu固定官方20261113 rootfs核对SHA
e21bc5960946951276280694697750f2b60ac06c48216cf16620824c1aabdd35后导入，代替
不可用的registry；不把共用宿主kernel的容器当完整物理OS安装。

E1b2继续正式CLI、完整原声明/source快照、外层manifest/SHA及新五文件发布；当前
技术image尚无最终完整声明，publicpackage保持gate，不作为最终交付。

### E1b2 最终交付：Linux x64 AppImage

正式public CLI、完整原始声明/source快照及新五文件发布提交8d16f84。构建离线接收
固定Electron ZIP、已验Server发布目录、native helper、appimagetool、runtime及明确
runtime-sources目录，不隐式联网。Server原manifest/notice独立pin并原文保留；main/
preload/UI的13个vendor声明、helper/axe、Electron/Chromium完整原文、runtime及静态
组件/引用许可分开记录，不把Electron主进程标成Node22或整个runtime泛称MIT。
三份upstream source snapshots进licenses/sources并记录hash/URL，referenceNoticeVersion
与prebuilt实际未声明版本区分，不声称完整重链接套件或作法律解释。

Root从公开命令独立构建最终目录
`release/desktop-linux-x64-verified-20261116-a/`（Git忽略，仅本地交付，不是外部发布）。
固定五文件为CWB_Workbench-linux-x64.AppImage、README.txt、THIRD_PARTY_NOTICES.txt、
SHA256SUMS、manifest.json；逐文件no-clobber，manifest-last，不覆盖已有目标。
AppImage大小169118200bytes，SHA256：

`d85a53bd70adc2368d820b6c56bc9ab07032c8d07ebf507f43f5c9cef35717a4`

- Root公开构建设置VITE canary，最终hash与编码Agent候选相同。实际展开107个文件，
  全部size/hash/mode与manifest一致，五文件hash和SHA256SUMS相符，无应用checkout/
  node_modules、私有repo/build路径或canary；main/preload/UI/Server/helper的独立
  component身份也核对。原始声明与源快照是数据，不是应用的源码运行依赖。
- 同一最终hash在Debian12/glibc2.36、Ubuntu22.04/glibc2.35容器uid1000、离线、无
  系统Node/应用checkout下，各两轮pristine AppImage extract-and-run真实入口启动。
  用用户自备native Codex路径创建Agent；原生Xvfb屏幕截图后由鼠标点真实退出按钮，
  未替换dialog。每轮exit0、owned Server锁及进程消失；同profile重启Agent保留且
  Server instance更换。无页面异常，renderer实际Seccomp2+NoNewPrivs1、无no-sandbox。
  测试仅放开自身容器namespace策略，无宿主挂载/外部网络；共用宿主kernel，不将
  容器当成完整物理OS安装或覆盖所有更新版本的桌面/驱动组合。
- 在用户此前授权的ali主机只用私有/tmp副本，核最终SHA后真实FUSE挂载，runtime
  index所列6份preload/UI/Server/helper资源hash一致且mode均world-readable。挂载
  已确认卸载、进程结束后删除副本/目录；未安装依赖、执行远端GUI、启动服务或接触
  用户账号/应用数据。这里补真实挂载与可读性，GUI行为由上述无FUSE模式独立验证。
- 另以最终AppImage展开的精确资源和官方45.2.3生产main验证attached：Codex/Claude
  原生CLI连接自有受控模型完成网页工具/PNG，接管后同线程/同WebContents续行，私有
  绑定不进renderer，退出后独立primary在途执行及Cron继续。此项bootstrap选择原生
  对话按钮、人工内容由fixture JS填写，与上面的pristine原生鼠标退出证据分开。

同一最终资源另在当前Wayfire会话不指定Ozone后端覆盖，也完成上述双原生引擎/
浏览器/接管/退出链路；仍按测试bootstrap与受控模型边界记录，不扩大为全部显示栈。

验收脚本首轮漏解包preload安全结果而只读超时；修脚本后产品无改通过，先前未声称
该轮完成退出验证。正式各轮均有实际退出/锁清理回执。自有测试进程、容器、ali副本
和旧技术scratch已清理；平台镜像与受审输入可作复用缓存，正式三类交付目录保留。

b2 public Desktop CLI3/3真实完整image、notice6/6、共享publisher6/6、SEA38/38真受审
base/Server与Dashboard公开构建均无skip；格式/13workspace类型通过。Server/Dashboard
各五文件再实构建后仍与原final baseline逐字节一致。Desktop158项及前序资源/归档/
AppRun实际构建回归已绿，b2未改其运行时或交互。

Linux三交付物（Server/Dashboard单文件及Electron AppImage）本批完成。macOS arm64
CLI与Electron DMG仍待Mac构建/实机或CI环境，不据Linux成功宣称完成。Memory整理/
上下文注入到提示词精调再确定，子话题等既定后置保持，整体Acceptance未勾选。

## 下一批 F：macOS arm64 CI 预检

用户选择“先准备 macOS CI 流程”。F1先落手动workflow_dispatch、固定macos-15 arm64
runner及完整commit SHA Actions，Node22.22.1/pnpm11.3.0/frozen lock。真实平台/ABI、
Xcode工具、SQLite写读、SDK导入和相关源码构建/检查应有独立结果；不跑登录/模型、
不依赖未审Mac Electron ZIP作GUI证据。可跳过Electron binary下载进行源码编译，不能
将该编译当成Mac GUI成功。CI短canonical临时目录属于测试配置，不覆盖产品默认
Mac路径/显示/权限的最终验收范围。

流程只上传明确的预检诊断JSON/日志/摘要，不上传HOME/profile/原生认证、源码dist或
伪DMG。失败保持非零，不把未实现Darwin打包或被跳过的检查标成已通过。真实Mac执行
待用户后续手动触发；本轮只本地结构/门禁/模拟诊断验证，不从Linux声称Mac测试绿。
一个编码子Agent串行，Root独立核对官方runner/action输入和本地校验，绿色提交。

### F1 完成：手动 macOS arm64 源码预检流程

入口为 `.github/workflows/macos-arm64-preflight.yml`，运行说明见
[scripts/ci/README.md](../../scripts/ci/README.md)。仅 workflow_dispatch，固定 macos-15
arm64、Node22.22.1/ABI127、pnpm11.3.0，官方 Actions 全 commit SHA，contents:read，
checkout 不保存凭据，无 secret、自动触发、Release 或签名。源码安装沿用 frozen lock
及仓库现有 build-script allowlist，测试 workspace 串行；工具与平台门禁先于安装。

真实 Mac 上必须完成 SQLite WAL 写读/重开/0600、SDK/编译后适配器导入、构建/格式/
类型及源码测试，才可把预检标为通过。报告只上传固定 JSON/日志/摘要，保存7天；失败
仍非零并保留诊断。Electron binary 下载明确跳过，只验证源码，不运行 Linux 打包器，
不调用模型或登录。DMG、签名、公证、原生 GUI 和 macOS CLI 正式包仍未完成。

Root 独立核对官方 runner 文档与三个 Actions release/tag 对应 commit 及输入；使用
官方 actionlint1.7.12（下载核对 release digest）校验最终 YAML 通过。新增4项测试
无skip通过，实际 Linux prepare→finalize 在任何安装/构建前退出1并保留 failed、
空 checks、dmgProduced=false；伪造成功不能绕过实际平台门禁，已有目录拒绝覆盖。
首轮负例误改 cat 路径，修正为精确 upload 路径后复验通过；不是 Mac 执行证据。
全仓格式与相关本地检查已通过，依赖/锁文件未增加。本轮没有推送或触发 GitHub CI，
后续由用户手动执行后评估真实 Mac 结果，再推进受审 Mac 基底、CLI 和 DMG 打包。

## 试用优化 D3：本机 Server 管理源码检查点（2026-11-17）

用户明确允许停止owned Server后保留Electron管理窗口，再显式重启。D3a以可替换代次的
RuntimeSession保留固定窄桥，strict原Server/browser/Presenter/IPC关闭成功才stopped，新start
创建新host；旧IO/来源不跨代次，失败保留原对象重试，不用普通stop代替quit的特殊恢复语义。
实际Electron两轮停启/数据保留/新instance、plain attached不fallback/退出不stop独立服务均绿。

D3b的Node-main独立LocalServerManager与Electron-only界面在主Server离线时仍可用。Linux x64
用户明确选择外部正式五文件，逐项校验后独占复制、manifest-last、原声明不改；不自动下载、
安装引擎或执行包。独立primary使用专用profile，显式status/start/instance-fenced stop；
receipt/index不重放，状态/命令不将token或私有绑定路径交renderer。退出收完本地任务但独立
服务继续，owned正常quit仍严格停止；Dashboard不获得本机管理能力。

Root真实105MiB原正式包CLI和生产Electron/preload/UI验证复制、显式primary启停、无自动
连接，以及实际UI退出exit0后同独立instance存活，再按expectedInstance严格stop清理。
原生文件对话框路径由fixture选择，不冒称物理点击；命令反馈UX修正由真实组件回归和build
验证。详见[试用优化D3](trial-refinement.md)。本批仅源码检查点，未重打现Linux三类发行包；
AppImage现有单binary不被当作完整安装包。macOS CLI/DMG尚未实现/验收，已提供的Darwin
arm64机器与手动CI流程不等于Mac发行成功。D4/E仍待后续，不追加Memory或跨设备浏览器范围。

## 试用优化 D4：worker 直接首聊源码联通（2026-11-17）

worker 固定 HTTP action 与 Desktop/Dashboard 窄桥接通设备默认设置、原子首聊/原请求回执
和标题 CAS。共享工作区复用 A 批客户端与界面，普通和项目会话均直接输入首条消息，单次
原子创建并排队执行；默认 Agent/目录保存于执行设备，目录写入仅携当前连接 selectionId。
不把 renderer 显示路径当授权，不放宽 worker role、instance、目录选择及未知结果门禁。

按 host+instance 隔离草稿与待核对意图，断连/换代撤销目录授权；未知首发只读核对原请求，
迟 ACK 不导航回旧设备，等待期间的后续输入保留至原会话。改名沿用手动标题 CAS，默认设置
与标题未知提交保留原稿及明确核对步骤，不自动重发。完整 Web 285 项、最终追加聚焦回归、
类型/格式和 Web 生产源码构建通过，细节见[试用优化 D4](trial-refinement.md)。

Root 真实 Dashboard/Chromium、primary 与 worker HTTP 验证默认保存、首发、受控回复/
自动标题及手动改名。SSH discovery 与引擎是受控替身，本轮不冒称新增真实 SSH、原生模型
或安装包验收。最终核对新 Dashboard 资产后再次从实际控件首发，原会话回复/自动标题与
布局正常，无横向溢出；浅/深截图均已查看。两轮各仅一条 execution，夹具均 exit0，
自有浏览器、Dashboard、primary/worker 及临时测试资源已清理。D4 完成源码联通；现 Server/Dashboard/Electron 发行包未重打，E 浏览器 tabs
及 macOS CLI/DMG 仍待后续，不追加 Memory 注入或跨设备浏览器范围。
