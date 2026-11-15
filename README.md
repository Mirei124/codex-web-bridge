# CWB Workbench

一个由服务端负责执行的 Agent 工作台，支持 Codex/Claude、项目与会话、群聊协作、Skills/MCP、
知识库、定时计划、SSH 执行设备和同设备浏览器接管。

当前提供 Electron、Server 和 Dashboard 的源码构建/运行入口，以及 Linux x64 Server
单文件技术原型；**正式安装包和 macOS 实机验收尚未完成**。Dashboard 复用工作台界面，
浏览器可由 Electron-owned 模式或显式绑定的同机 Electron 提供；Dashboard 和普通
连接客户端仅显示浏览器状态，纯远端 CLI 不提供浏览器能力。

| 交付物                       | 目录                      | 当前状态                                                                    |
| ---------------------------- | ------------------------- | --------------------------------------------------------------------------- |
| Electron（Linux/macOS 目标） | `apps/desktop`            | 默认自有本机 Server，也可显式连接独立 primary；Linux 已有实际验收           |
| Server CLI                   | `apps/server/src/runtime` | 执行服务、HTTP(S) 直连、SSH 托管服务与 Linux 单文件技术原型；正式分发待完成 |
| Dashboard CLI                | `apps/dashboard`          | HTTP 网关、临时口令、固定业务接口和共享浏览器工作台；源码运行               |
| 共用工作台前端               | `apps/web/src/workbench`  | Electron 窄桥和 Dashboard 同源连接共用业务页面                              |

旧版 Bridge/tmux 产品入口及旧 pkg 打包链路已清理；它们不是新版 Server 或 Dashboard 的
实现。原交互 Demo 仅作参考，不是可用的浏览器产品。

网络方向已修订为 HTTP 直连与用户自配 HTTPS 反代。Server、Dashboard、共用连接和远端设备的应用 API 已支持直接 origin。依据见[最新网络决定](docs/product/decisions-2026-11-15.md#后续网络修订http-直连与用户反代)。

## 开发环境

- Node.js 22.13+、pnpm 11；依赖安装需要相应平台的原生模块支持。
- 使用引擎功能时安装对应 Codex/Claude 原生 CLI。应用显式导入配置后独立管理，不写回
  原生配置；ChatGPT 登录由用户执行原生登录，再重新读取 auth.json。
- Electron 开发可使用依赖提供的 Electron，或通过 `CWB_ELECTRON_EXECUTABLE` 指定系统版本。
- 内嵌浏览器自动化当前需要原生 agent-browser 0.38.2；可用
  `CWB_AGENT_BROWSER_EXECUTABLE` 指定其绝对路径。随包策略尚未决定。

```sh
pnpm install --frozen-lockfile
pnpm build:server
pnpm build:desktop
pnpm build:dashboard
```

三个 build 命令分别构建对应源码输出，**不会生成安装包**。`build:dashboard` 构建网关、
共享宿主依赖和网页入口。浏览器宿主及平台原生能力的边界见下方说明。

## 运行已有 Electron 工作台

```sh
pnpm desktop:dev
```

如使用系统 Electron：

```sh
CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm desktop:dev
```

默认应用数据目录为系统 appData 下的 `cwb_workbench`，可用 `CWB_DESKTOP_DATA_DIR` 覆盖。
不要把旧版数据库当作新版初始化数据；本项目不迁移旧会话或同步原生 CLI 历史。
当前平台能力和实机证据见[桌面运行时](docs/implementation/desktop-runtime.md)。Linux 检查
通过不代表 macOS 或 Windows 已验收；Windows 引擎进程树确认停止目前不受支持。

## Server CLI

实际入口为 `apps/server/dist/runtime/cli.js`；构建后 `pnpm cwb` 也指向同一入口。
必须显式提供数据目录和 token 文件。使用独立测试目录的运行示例：

```sh
node apps/server/dist/runtime/cli.js \
  --data-dir /absolute/path/to/runtime-data \
  --token-file /absolute/path/to/runtime-data/token \
  --port 43123 --public-origin http://server.example.com:43123
```

独立 Server 默认 `--bind 0.0.0.0`，也可指定 `127.0.0.1`。网络访问必须配置
`--public-origin`；未配置时仅允许真实本机对端使用探测地址。HTTPS 由用户反代，外部
origin 可与后端端口不同。Electron-owned Server 显式绑定回环。远端设备登记分别填写
SSH 地址、API origin 与固定后端端口；SSH 负责指纹、启停和读取私有凭据，业务 API
直接连接，不建立应用端口转发。托管入口为 `service start|status|stop`。参数及严格停止要求见
[远端服务](docs/implementation/remote-runtime.md)。目前不是执行一次安装脚本即可完成的分发包。

任务、队列和 Cron 属于执行服务。未知副作用不自动重放；SSH 断开不表示远端任务已停止。
关闭网页、退出 Dashboard 或退出连接独立 Server 的 Electron，只断开客户端。默认由
Electron 自己启动的本机 Server，仍在确认退出后停止；显式停止失败不会伪装为已停止。

## Dashboard 浏览器工作台

先启动独立 primary Server（上方前台入口即为 primary），再创建一个只允许当前用户读取的
连接描述文件，内容恰为：

```json
{ "origin": "http://127.0.0.1:43123", "tokenFile": "/absolute/path/to/runtime-data/token" }
```

将端口替换为实际 Server 地址；描述文件和 token 文件必须为当前用户所有、0600 或更严
权限的常规文件，路径不得经过符号链接。origin 可为明确配置的 HTTP/HTTPS Server
地址；HTTPS 使用系统信任校验，凭据不会发送给重定向目标。

```sh
node apps/dashboard/dist/cli.js start \
  --server-connection /absolute/private-connection.json --port 43124 \
  --public-origin http://dashboard.example.com:43124
```

打开终端输出的 Dashboard 地址，输入同次启动输出的临时口令。口令每次启动更换；
Server token 留在网关。默认监听 `0.0.0.0`，网络访问需显式配置 `--public-origin`；
省略该配置时只允许实际本机对端访问探测 origin。HTTPS 由用户反代，使用公开 HTTPS
origin 并保留 Host；部署在根路径。反代示例见 Dashboard README。退出登录撤销当前会话，
停止 Dashboard 网关也不停止 Server、执行或 Cron。

项目目录、Skill 原目录、配置/auth 和 SSH 私钥从执行设备选择，不读取浏览器所在设备
的同名路径。Dashboard 不提供浏览器画面/键鼠或人工接管；浏览器仅由执行设备上可信
绑定的 Electron 提供。独立 primary 启动时输出本机绑定描述文件路径；Electron 同时显式
传入 `--server-connection ABS --local-browser-binding ABS` 才提供原生浏览器，普通连接
不会根据地址自动启用。绑定文件和凭据仅供可信本机进程使用，不传入 Dashboard 或网页。
详细启动参数、会话限制和分发边界见 [Dashboard README](apps/dashboard/README.md)。

## 打包脚手架

```sh
pnpm package:desktop --plan
pnpm package:server --plan
pnpm package:dashboard --plan
```

只有显式 `--plan` 输出边界说明，包含真实源码入口、未定事项和 `artifactCreated: false`。
省略 `--plan` 时明确失败，不创建可执行文件、压缩包或安装器。计划位于
`packaging/desktop`、`packaging/server`、`packaging/dashboard`。

当前已确认 CLI 优先单文件、首批 Linux x64/macOS arm64；Dashboard 的 HTTP 直连
与用户 HTTPS 反代、同机独立 Server 的 Electron 浏览器绑定已完成相关 Linux 源码验收。
后续完成正式资源封装及平台安装验收。本机浏览器已确认关闭而独立 Server 解绑回执
未知时，提示待核对后允许退出 Electron，保留 Server 记录与其他任务。不默认增加公共云账号、自动更新或远端自动重启。

## 检查与文档

```sh
pnpm test
pnpm typecheck
pnpm format:check
```

- [当前交付实施与验收](docs/implementation/delivery-runtime.md)
- [结构整理与清理记录](docs/implementation/delivery-reorganization.md)
- [架构](docs/architecture.md)与[源码导航](docs/source-map.md)
- [功能现状与缺口](docs/implementation/product-status-2026-11-15.md)
- [产品决定](docs/product/README.md)与[工程约定](docs/engineering-conventions.md)

历史实施记录保留各批次的能力和验收限制，不将早期 Demo、旧 Bridge 或打包计划视为当前
功能完成的证明。Memory 自动整理/上下文注入、子话题等继续按既定后置范围处理。
