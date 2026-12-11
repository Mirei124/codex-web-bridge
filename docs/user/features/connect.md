# 在浏览器中打开工作台

已有服务时，打开管理员提供的网址，输入这次启动生成的临时口令；任务在服务所在设备执行。要自行部署，在 Linux x64 或 Apple 芯片 Mac 取得与平台匹配的 Server、Dashboard 两个程序。

1. 在同一台机器、同一系统用户的两个终端中操作。先在程序所在目录运行 `./cwb-server`，等它显示监听地址。
2. 第二个终端运行 `./cwb-dashboard`，用浏览器打开它打印的网址，输入同一终端显示的口令。默认只在本机访问，程序会选择可用端口。固定端口时分别使用 `./cwb-server --port 43123` 和 `./cwb-dashboard start --port 43124`。
3. 若要让其他电脑访问，使用 `./cwb-dashboard start --bind 0.0.0.0 --port 43124 --public-origin http://HOST:43124`，将 HOST 换成实际主机名。公网访问在自己的反向代理上配置 HTTPS，并把 public-origin 改为使用者打开的 HTTPS 地址；从域名根路径提供工作台，保留原 Host。
4. 两个程序分机部署时，给浏览器服务传入 `--server-connection` 和一个私有 JSON 文件的绝对路径，文件只含服务地址 `origin` 和本机凭据文件绝对路径 `tokenFile`。服务端需配置对外可达的地址。

**注意**　每次启动浏览器服务都会生成新口令，关闭它不会停止独立执行服务。独立主服务若需网页接管，须在同机启动桌面程序，传入 `--server-connection` 以及 `--local-browser-binding` 和服务启动时提供的本机绑定文件路径。连接文件、口令和绑定文件均应保持私有。
