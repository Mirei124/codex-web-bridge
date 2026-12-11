# 启动与连接

## Linux 桌面

准备 Linux x64 AppImage，并在执行任务的设备上安装你要用的 Codex 或 Claude CLI，准备该引擎的登录或供应商配置。在文件所在目录运行：

```sh
chmod +x CWB_Workbench-linux-x64.AppImage
./CWB_Workbench-linux-x64.AppImage
```

若系统缺少 FUSE，可运行 `./CWB_Workbench-linux-x64.AppImage --appimage-extract-and-run`。应用内置本机 Server 和浏览器宿主。打开后按[首次对话](workbench.md#首次对话)配置引擎。关闭窗口会最小化；要结束应用，请在界面选择“退出”并确认，这会停止应用自己启动的 Server。

## 浏览器版

### 默认启动

在同一台 Linux x64 主机上，用同一用户打开两个终端，在二进制文件所在目录运行：

1. 第一个终端运行 `./cwb-server`，等待提示服务已就绪。
2. 第二个终端运行 `./cwb-dashboard`。打开它显示的工作台地址，输入同一终端显示的临时口令。

首次启动会自动准备数据目录和私有连接文件，以后重启仍使用原有数据。Dashboard 每次启动都会生成新口令；关闭 Dashboard 后，独立 Server 上的任务和计划继续运行。

默认数据目录为 `~/.local/share/cwb-server`。两个程序自动选择可用端口；如需固定端口，分别用 `./cwb-server --port PORT` 和 `./cwb-dashboard start --port PORT` 指定。

自动发现文件中的 `socketPath` 供同机 Dashboard 使用。向 Dashboard 或 Electron 显式传入 `--server-connection` 时，请另建只含 `origin` 和 `tokenFile` 的私有 JSON 文件，分别填入客户端可达的 Server 地址和客户端本地的 token 文件绝对路径。

**给另一台电脑访问**：通过 `./cwb-dashboard start --bind 0.0.0.0 --public-origin ORIGIN` 启动，把 `ORIGIN` 换成使用者实际打开的地址。公网部署时在反向代理终止 HTTPS，保留 Host，从域名根路径提供工作台。Dashboard 与 Server 同机时，Server 可以继续只监听回环地址。若两者分开部署，给 Server 配置其可达的 public origin，并向 Dashboard 传入 `--server-connection` 和上述显式连接文件的绝对路径。[反向代理配置示例](../../../apps/dashboard/README.md)

**独立 Server 使用本机浏览器**：在 Server 所在机器启动 Electron，同时传入 `--server-connection` 和 `--local-browser-binding`，分别指定连接文件和该 Server 启动时输出的本机绑定文件绝对路径。在这台 Electron 上进行网页人工操作。连接文件与绑定文件只交给相应本机进程。
