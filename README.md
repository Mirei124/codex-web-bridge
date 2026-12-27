# <img src="assets/brand/qitai.png" width="48" height="48" alt=""> 栖台 Qitai

在项目文件夹里与 Codex 或 Claude 对话，在同一个工作台查看文件和 Git 变更。你也可以组织多个 Agent 群聊、安排定时任务，或把工作交给另一台设备。

![在拾光书店项目中与 Agent 讨论借阅指南，同时在右侧查看原文件](docs/user/images/workbench.png)

## 安装并打开工作台

**在自己的电脑上使用，选桌面版即可。** 它会自动启动本机服务。当前测试版的公开下载地址待定，请向提供测试版的人索取对应平台的安装包及校验文件。在执行任务的电脑上，先安装 Codex 或 Claude 命令行工具，任选一个，确认能用自己的账号或供应商配置完成一次对话。

从旧版 CWB Workbench 升级时，请先退出旧版，再启动栖台 Qitai。原有数据目录和命令行工具名称保持不变。

### macOS（Apple 芯片）

打开 `Qitai-darwin-arm64.dmg`，将 **栖台 Qitai.app** 拖入“应用程序”，从那里启动。当前测试包未经 Apple 公证。如果首次打开被 Gatekeeper 阻止，确认包来自可信提供者并通过随包校验后，到“系统设置 → 隐私与安全性”选择“仍要打开”，再确认打开。

### Linux（x64）

在安装包所在文件夹打开终端，赋予执行权限并启动：

```sh
chmod +x Qitai-linux-x64.AppImage
./Qitai-linux-x64.AppImage
```

若提示缺少 FUSE，可直接运行 `./Qitai-linux-x64.AppImage --appimage-extract-and-run`。

### 浏览器（含 Windows）

已有工作台网址时，直接在浏览器打开它，输入管理员提供的临时口令。Windows 用户也可这样使用；当前桌面安装包仅提供 macOS arm64 和 Linux x64 版本。

要在自己的 Linux x64 或 Apple 芯片 Mac 上启动浏览器版，取得对应平台的 `cwb-server` 和 `cwb-dashboard`。用同一系统用户打开两个终端，分别在程序所在目录操作：

1. 第一个终端运行 `./cwb-server`，等它显示监听地址，保持运行。
2. 第二个终端运行 `./cwb-dashboard`，打开它打印的工作台网址，输入同一终端显示的临时口令。每次重启 Dashboard 都会生成新口令。

默认网址供本机访问。通过浏览器使用时，引擎和项目文件夹都在执行任务的设备上。

## 完成第一次对话

桌面和浏览器使用相同的工作台。

1. **创建助手。** 左侧选择“会话”，点“创建第一个 Agent”，给助手起名，选择已安装的 Codex 或 Claude。第一个 Agent 会自动成为默认助手。
2. **绑定引擎配置。** 在“引擎配置”中选择已有配置，第一次可点“导入或新建引擎配置”。使用 Codex 的 ChatGPT 登录时，先在执行设备上用 Codex 登录，再选取生成的 `auth.json`，预览并确认导入。Claude 用户选择与账号匹配的模型和供应商配置。完成绑定后点“创建 Agent”。如果这台设备上已登记工具，新助手会默认启用可用的 Skills 和 MCP。首次发送前可在“Agent 设置 → Skills 与 MCP”检查和关闭不需要的工具。
3. **选择工作目录。** 点“设置会话默认值”，核对“默认 Agent”，点“选择默认工作目录”，选一个测试文件夹，再点“保存默认设置”。
4. **验证连接。** 回到“会话”，核对输入框上方的目录，发送：**请只回复「工作台已连接」。** 看到回复，就已经跑通工作台、执行服务和引擎。

## 开始在项目中工作

新建聊天，首发前选择项目文件夹，试着问：**这个项目有哪些顶层目录？请简要说明各自用途，先不要修改文件。** 在中间阅读回复，在工作区对照文件和 Git 变更。若出现审批请求，先核对命令和目录，再从卡片中选择批准或拒绝。

会话从首次发送起固定 Agent 和工作目录。要换助手或目录，再开一个聊天。同一个 Agent 忙碌时，后续任务会排队。

日常功能和远端部署见[用户手册](docs/user/README.md)。遇到启动、登录或连接问题，可查[常见问题](docs/user/faq.md)。

## 参与开发

从源码运行、修改模块及验证改动的入口见[开发者指南](docs/developer/README.md)。版本变化见[更新日志](CHANGELOG.md)。

在 Linux x64 或 Apple 芯片 Mac 从源码构建安装包，安装项目依赖后运行 `pnpm package:desktop`。独立服务和浏览器工作台分别运行 `pnpm package:server` 和 `pnpm package:dashboard`。[按平台构建](docs/developer/release/README.md#按平台构建)
