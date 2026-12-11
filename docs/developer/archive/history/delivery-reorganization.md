# 三种交付物的结构整理与旧版清理

> 历史记录：本文是已完成的结构整理检查点记录。下文 Dashboard 占位、交付格式未定及不开放公共 API 等描述仅适用于当时阶段；后续实现与当前限制见[交付运行时](../implementation/delivery-runtime.md)和[架构](../../architecture.md)。

2026-11-15 用户确认目标为 Electron（Linux/macOS）、可在远端安装的 Server CLI、启动
浏览器工作台的 Dashboard CLI。用户随后要求先组织必要目录与打包脚本骨架，清理旧版
无用代码，最后讨论细节再开始实际功能实现。本批只落实这一准备阶段。

## 交付边界

- `apps/desktop`：Electron 宿主，Linux/macOS 为交付目标；保留当前已实现的新版桌面功能。
- `apps/server`：现有新版 runtime 的 Server CLI，执行、持久化、队列、cron、SSH 和模块 API
  继续由服务端承担；不将旧 Bridge/tmux 路径包装成新版 Server。
- `apps/dashboard`：新增 Dashboard CLI 工作区和明确的帮助/占位入口。后续提供 WebUI
  托管、浏览器认证与受控服务器连接；本批不监听端口、不发起连接、不伪装这些能力已可用。
- `apps/web`：新版工作台 UI，供 Electron 和未来 Dashboard 共用；Web transport 与文件选择、
  浏览器画面/接管等差异本批不实现，不把原 Electron preload 直接当 Web API。
- `packaging/{desktop,server,dashboard}` 与统一构建/打包脚本：定义产物边界、构建入口和
  后续接入位置。可运行构建保持真实；安装器尚未实现时须明确失败或仅在显式 plan 模式
  输出方案，不能生成假安装包或静默成功。输出目录与源码/用户数据分开。

不提前确定安装包格式、CPU 架构矩阵、最低系统版本、Node/浏览器驱动随包策略、签名或
公证；不增加自动更新、远端守护重启或公共应用 API 端口。

## 清理方法

以新版实际 import/构建/测试依赖闭包决定，分完整检查点提交：

1. 提供三产物目录、CLI/构建/打包骨架及相应说明，保持现有新版构建可用。
2. 删除旧版 Bridge CLI/daemon/API/Web 页面及只服务它们的脚本、测试与依赖；移除废弃
   构建入口和旧 pkg 打包链路。纯界面 Demo 不再作为实际功能入口，按引用边界清理。
3. 更新 README、架构、源码导航与当前产品规则，保留历史产品决定/实施证据，不重写历史。

清理前识别出需保留/拆分的共享依赖（以下为当时位置）：

- 新远端管理器引用 `apps/server/src/host-key.ts`，后者使用 `@cwb/config`。
- `RuntimeStorage` 当前借助 `packages/storage/src/index.ts` 的 SQLite 基础连接。
- 新版工作台复用 `apps/web/src/MessageContent.tsx` 与相关样式。
- `packages/codex-client` 和 `packages/remote-runtime` 仍为新版引擎/SSH 提供能力。

不能因目录较旧直接删除这些共享部分；必要时先提取共享层，再移除旧业务。不得删除用户
原生配置、应用运行数据或本地参考仓库；用户细节优化 TODO 不读取、不修改、不暂存。

## 不属于本批的行为变化

新 Dashboard 的认证/连接方案、浏览器宿主与接管传输、多客户端控制权、独立 Server 与
Electron 自有服务的关闭语义尚需下一轮细化。本批不改变现有运行时生命周期。
之前“不提供最终浏览器产品”的范围由用户本次新交付目标替换；既定 Memory 后置、
子话题后置和 Agent 跨设备调用浏览器不做等范围不自动扩大。

## 验证

编码由一个子 Agent 串行进行，Root 审查与独立检查。各完整检查点先通过相关检查再提交。

- 三入口真实构建、CLI 帮助与明确未实现的非零退出、打包 plan 和边界参数检查。
- 被删除文件的引用审计，保留新版 Server/desktop/Web 的相关回归及全仓类型/格式检查。
- 涉及依赖删除时同步锁文件；检查 YAML 无重复键、冻结安装及依赖引用闭包。
- 在无旧 dist 的隔离输出/干净构建中核对产物，避免残留旧入口造成假通过。
- 本批不冒称 Linux/macOS 安装包、完整 Dashboard 或远端安装功能已验收。

## 进展

三个代码检查点已完成：

- `c131ea6`：三目标 build/package 脚手架，Dashboard 帮助/占位 CLI。
- `c6a3f34`：移除旧 Bridge CLI/daemon/API/Web/部署示例与 pkg 链路，参考 Demo 独立构建。
- `f11eb50`：抽出最小共享层，移除旧业务与无用依赖。
- `0b495f0`：清理后首轮选择同步到打包计划；架构、CLI 单文件偏好和 Dashboard 访问范围已明示，仍不生成实际包。

当前保留的共享位置：`packages/storage/src/sqlite.ts`、
`apps/server/src/runtime/remotes/host-key.ts`、`apps/server/src/runtime/auth.ts`（仅 constant-time
令牌比较）、`apps/web/src/workbench/components/markdown-content.tsx`。
旧 Storage CRUD/旧表初始化、tmux 执行器、密码登录/argon2、config/protocol 叶包及无用依赖
已移除，未删除用户数据。生产前端输出只含 desktop.html；参考 Demo 单独输出 dist-reference。

Server 入口继续为 `apps/server/dist/runtime/cli.js`；内部 pnpm cwb/bin 指向它。
Electron 入口仍为 `apps/desktop/dist/main.js`；Dashboard 为 `apps/dashboard/dist/cli.js`。
内部命令名不作为最终外部产品命名决定。

### 验证与独立审查

- 三目标 fresh-output 构建、独立参考 Demo 构建均通过。清掉旧 dist 后发现一处测试仍
  依赖旧 Storage 声明，改用 raw SqliteDatabase 后重新构建/回归通过，未靠旧声明假通过。
- 最终 Server 285、Desktop 133、Storage 21、SSH 5、Web 204 项通过；按检查点记录，
  不把多轮重复检查相加。各代码提交的全仓格式/类型检查通过。
- 锁文件冻结离线安装、无重复 YAML 键和 snapshot 引用闭包通过。Root 独立对比保留的
  519 package/520 snapshot，值与清理前完全相同，无新增解析；删去 82 package/107 snapshot。
- Root 独立运行三目标 --plan、非法参数与未实现命令边界：明确 artifactCreated:false，
  未实现的 package/Dashboard start 返回 2。隔离 HOME 没有创建文件或读取凭据的副作用。
- Root 对清理后真实 Server 做 HTTP 验收：全新库无旧 Bridge 表、WAL/0600、Agent/会话
  重启读回及正常停止均通过；另复验配置导入、原 revision 回执、删除不复活、GET 不写库、
  重启持久和公开返回不含私密字段。没有模型请求，专属临时数据由 finally 清理。
- Root 审计产物：不存在旧 dist/cli.js、server.js、根 auth.js/host-key.js；新版三入口及
  迁移后的共享模块存在。源码/脚本没有已删除 config/protocol/tmux/pkg 的悬挂引用。
- README、架构、源码导航和当前 Agent 规则改为新版结构。历史实施/产品原文仍保留。

本轮没有安装器、可用 Dashboard Web 服务、Linux/macOS 安装包或新生命周期功能，
也没有把构建和计划检查冒充这些能力的验收。

## 清理后的首轮交付讨论

用户已回答：CLI 优先单文件可执行程序；首批 Linux x64、macOS arm64；Dashboard 首版只
允许本机或 SSH 转发访问。此处以最新回答补齐前文未定项，不回填为已经实现。

后续先做单文件技术验证，核对原生 SQLite、SDK 与静态资源如何携带/解包；单文件分发不
自动等于运行时无落地资源。具体工具与缓存位置尚未选定，本批不重接旧 pkg 脚本。

下一轮依次细化：Dashboard 浏览器认证与 Server 凭据归属；Server 连接登记/版本匹配；
Electron 自有与独立 Server 的退出规则；浏览器宿主、画面/输入/接管和登录数据归属；
安装格式、系统基线和跨平台实机验收。相关方案确认后才接通真实能力。

第二轮用户已确认：Dashboard 每次启动生成临时口令；浏览器宿主统一由 Server 管理。
这些决定仅同步需求，尚未实现浏览器会话认证或迁移宿主。当前 Electron 浏览器仍为原实现。

用户随后确认：退出按内置/独立 Server 归属区分；独立 Server 的 Chromium 由用户自行
准备，Electron 内置本地 Server 使用 Electron 自带 Chromium；人工接管为单控制端、
显式转交。应用不自动下载 Chromium。这些仍是目标行为，尚未改变当前运行逻辑。

最后两项用户也已确认：Dashboard 每实例连接一个主 Server，其他设备沿用主 Server
设备管理；允许其他端显式收回失联的人工控制权，失联本身不恢复自动操作。
关键产品取舍现已收敛，后续按[三交付物运行时实施](../implementation/delivery-runtime.md)进入技术验证和
分批实现；此文件作为已完成结构整理/清理的历史检查点，不据此声称新能力已经落地。
