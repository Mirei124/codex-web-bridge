# CWB Workbench

一个由服务端负责执行的 Agent 工作台，支持 Codex/Claude、项目与会话、群聊协作、Skills/MCP、
知识库、定时计划、SSH 执行设备和同设备浏览器接管。

项目正在按三种交付物组织。**当前提供源码构建与打包脚手架，尚未提供正式安装包或可用的
Dashboard Web 服务。** 已实现的主要交互在 Electron 新版工作台中使用。

| 交付物                       | 目录                      | 当前状态                                                           |
| ---------------------------- | ------------------------- | ------------------------------------------------------------------ |
| Electron（Linux/macOS 目标） | `apps/desktop`            | 已有真实工作台；首批 Linux x64/macOS arm64，安装格式与资源携带待定 |
| Server CLI                   | `apps/server/src/runtime` | 已有执行服务、回环 API 和 SSH 托管服务控制；安装分发待实现         |
| Dashboard CLI                | `apps/dashboard`          | 仅帮助/占位入口，WebUI 托管、认证和 Server 连接尚未实现            |
| 共用工作台前端               | `apps/web/src/workbench`  | 已接 Electron 窄桥；浏览器 transport 后续接入                      |

旧版 Bridge/tmux 产品入口及旧 pkg 打包链路已清理；它们不是新版 Server 或 Dashboard 的
实现。原交互 Demo 仅作参考，不是可用的浏览器产品。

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

三个 build 命令分别构建对应源码输出，**不会生成安装包**。`build:dashboard` 构建占位 CLI
及共用前端，不意味着浏览器可以直接完成 Electron 的功能。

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
  --token-file /absolute/path/to/runtime-data/token
```

远端服务保持回环监听，通过 SSH 转发访问；托管服务使用相同入口下的
`service start|status|stop`。参数、私有文件及严格停止要求见
[远端服务](docs/implementation/remote-runtime.md)。目前不是执行一次安装脚本即可完成的分发包。

任务、队列和 Cron 属于执行服务。未知副作用不自动重放；SSH 断开不表示远端任务已停止。
Dashboard 与独立 Server 的客户端退出策略尚待设计，本轮没有改变当前 Electron 的停止行为。

## Dashboard 占位入口

```sh
node apps/dashboard/dist/cli.js --help
```

其余启动参数目前返回非零退出码，并说明尚未实现；不会监听端口、连接服务或读取凭据。
不要使用已删除的旧 Web/登录入口替代它。

## 打包脚手架

```sh
pnpm package:desktop --plan
pnpm package:server --plan
pnpm package:dashboard --plan
```

只有显式 `--plan` 输出边界说明，包含真实源码入口、未定事项和 `artifactCreated: false`。
省略 `--plan` 时明确失败，不创建可执行文件、压缩包或安装器。计划位于
`packaging/desktop`、`packaging/server`、`packaging/dashboard`。

当前已确认 CLI 优先单文件、首批 Linux x64/macOS arm64，Dashboard 限本机或 SSH 转发。
下一阶段讨论安装格式、原生资源携带与解包、Web 认证与连接、浏览器宿主和多客户端
生命周期后，再实施具体交付能力。不默认增加公共云账号、自动更新或远端自动重启。

## 检查与文档

```sh
pnpm test
pnpm typecheck
pnpm format:check
```

- [结构整理与清理记录](docs/implementation/delivery-reorganization.md)
- [架构](docs/architecture.md)与[源码导航](docs/source-map.md)
- [功能现状与缺口](docs/implementation/product-status-2026-11-15.md)
- [产品决定](docs/product/README.md)与[工程约定](docs/engineering-conventions.md)

历史实施记录保留各批次的能力和验收限制，不将早期 Demo、旧 Bridge 或打包计划视为当前
功能完成的证明。Memory 自动整理/上下文注入、子话题等继续按既定后置范围处理。
