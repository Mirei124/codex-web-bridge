# 桌面壳评估：Tauri 与 Electron

2026-11-04：用户询问是否采用 Tauri 及适配风险；当前仅调研，不视为确认迁移，不安装依赖或改动 Demo 框架。原 Electron 目标在用户作出替代决定前继续保留。

## 已确认的连接方式

服务监听远端回环地址，通过 SSH 本地转发访问；本地服务端承担隧道管理。远端不额外暴露应用 API 公网端口。任务生命周期独立于隧道连接，重连恢复由服务端与应用协议负责。

## 针对本项目的判断（建议）

Tauri 适合当前以聊天、Agent 配置、文件/Git 浏览和服务端 API 为主的轻客户端。既然所有业务运行都归服务端，桌面壳不依赖内置 Node；React 界面可以继续复用。Tauri 使用系统 WebView，可以减少随壳分发的浏览器运行时，但整个产品的体积和资源仍包含本机服务端、CLI 和辅助进程，不能由壳的体积直接推算整机占用。

暂不能判定 Tauri 比 Electron 更适合完整已选范围：内嵌浏览器、真实 TUI、窗口拆分/拖出及 macOS Computer Use 还未在本项目验证。如果需要高度可控的内嵌浏览器，Electron 更值得保留；如果浏览器主要由外部 agent-browser 控制、壳内只展示业务界面，Tauri 的适配范围会更小。

## 具体适配边界

| 需求                       | Tauri 的适配重点                                                                                                       | 对选择的影响                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 聊天、文件与 Git、资源设置 | macOS WKWebView、Windows WebView2、Linux WebKitGTK 的 CSS、输入法、焦点、剪贴板及滚动行为需分别检查                    | 可以继续用 React；现有 Chromium Demo 检查不等价于原生 WKWebView 验收                                   |
| TUI 终端                   | xterm.js 前端可复用，PTY/执行留服务端；需检查中文输入、Ctrl/Alt/Meta、粘贴、尺寸与高 DPI、大量输出                     | 属于真实 WebView 集成验证，不应因能打开终端画布就算通过                                                |
| 多窗口和分屏               | 普通 DOM 分屏与多个应用窗口应与多原生 WebView 区分；窗口拖出、共享状态仍需自己协调                                     | 不应把三列 DOM 布局误判为必须使用 unstable 多 WebView                                                  |
| 内嵌真实网页               | 当前 Tauri 2.12.5 `WebviewBuilder` 标记为 unstable，文档列出 Windows 同步命令/事件处理器创建 WebView 的死锁边界        | 必须先验证导航、登录、下载、弹窗、存储隔离、布局覆盖；不靠普通 iframe 假定支持任意网站                 |
| cc-switch 库复用           | 库在服务端封装，是否可无 GUI 构建仍需验证                                                                              | 壳改为 Tauri 并不会自动解决 cc-switch 与 Tauri AppHandle/平台依赖的耦合；Electron 也可连接 Rust 服务端 |
| 现有 Node 服务打包         | Tauri 支持 sidecar，但仍需各平台/架构二进制、签名、启动与退出管理                                                      | 不必为了选壳立即重写服务端；打包 Node 服务也会占体积和内存                                             |
| Computer Use               | 屏幕捕获和辅助功能授权属于 macOS 原生服务/辅助进程集成，需验证授权、签名、进程生命周期                                 | 两种壳都不自动提供完整 Computer Use；应和壳解耦                                                        |
| 自动化测试                 | 当前 Tauri 官方文档推荐 WebdriverIO 的 Tauri service，embedded provider 支持 macOS；平台原生 tauri-driver 路径另有范围 | 不能沿用“macOS 完全无法 E2E”的旧结论，但仍须为原生应用选择并验证测试链路                               |

## 建议的验证门槛（未开始实现）

1. 用最小 Tauri 壳加载现有 React Demo，在目标最低 macOS 版本测试输入法、滚动、原生 dialog、主题和文件路径显示。
2. 接入真实服务端事件与 xterm.js，检查中文、快捷键、粘贴、终端 resize、重连和大输出。
3. 验证新建独立窗口、窗口间共享状态、关闭/退出与本机服务端生命周期。
4. 如果保留嵌入式浏览器，单独验证多 WebView 的导航、会话存储、下载、弹窗与布局覆盖；若这些是核心体验且失败，则优先 Electron。
5. 在正式实现 Computer Use 和 cc-switch 前验证原生辅助服务/库边界，而不是先把它们塞进壳的 IPC 命令。

以上为后续选型验证建议，尚未安装 Tauri 或执行原生 macOS 测试。本轮运行环境为 Linux，不能把桌面平台的兼容性当成已验证结论。

## 官方证据（2026-11-04 查询）

- [Tauri WebView 引擎](https://v2.tauri.app/reference/webview-versions/)：各平台 WebView 不同。
- [Tauri 架构](https://v2.tauri.app/concept/architecture/)：系统 WebView 与 Rust 桥接。
- [WebviewBuilder](https://docs.rs/tauri/2.12.5/tauri/webview/struct.WebviewBuilder.html)：unstable 限制及 Windows 创建边界。
- [外部二进制](https://v2.tauri.app/develop/sidecar/)：sidecar 与目标平台/架构产物。
- [WebDriver](https://v2.tauri.app/develop/tests/webdriver/)：当前测试方案包括 embedded provider 的 macOS 支持。
- [Electron Web Embeds](https://www.electronjs.org/docs/latest/tutorial/web-embeds)：WebContentsView 由主进程管理，和 DOM 位置需要协调；Electron 自身也不建议选用旧 webview 标签作为默认方案。
