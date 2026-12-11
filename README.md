# CWB Workbench

在自己的项目目录里使用 Codex 或 Claude。你可以与单个 Agent 对话、查看文件和 Git 变更，也可以让多个 Agent 在群聊中协作，或按计划执行任务。

[五分钟快速开始](docs/user/quick-start.md) · [用户手册](docs/user/README.md) · [开发者指南](docs/developer/README.md)

<!-- TODO 截图：实际工作台，左侧展示项目和会话，中间展示对话，右侧展示文件或 Git 差异。 -->

## 选择使用方式

| 你想怎样使用         | 从哪里开始                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 在自己的电脑上使用   | 桌面版支持 Linux x64（AppImage）和 Apple 芯片 Mac（DMG），自带本机服务。[桌面快速开始](docs/user/quick-start.md) |
| 在浏览器中使用       | 打开已有工作台的网址，或自行部署 Server 和 Dashboard。[浏览器使用指南](docs/user/features/connect.md)            |
| 让另一台电脑执行任务 | 登记执行设备，使用那台电脑上的引擎和项目目录。[连接执行设备](docs/user/features/devices.md)                      |

执行任务的设备需要安装 Codex 或 Claude，并准备对应的登录或供应商配置。当前测试版的公开下载地址待定。

## 参与开发

从源码运行请看[开发环境](docs/developer/development.md)。修改功能前，通过[源码路由表](docs/developer/source-map.md)找到对应的模块说明、实现和测试。协作约定见[仓库规则](AGENTS.md)，版本变化见[更新日志](CHANGELOG.md)。
