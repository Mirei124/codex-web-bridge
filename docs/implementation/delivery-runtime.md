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

产品关键决定已记录，正在进入技术验证准备。新 Dashboard 仍是占位 CLI，认证、独立
Server 连接、服务归属迁移与统一浏览器宿主尚未实现。Memory 整理/上下文注入继续后置，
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
