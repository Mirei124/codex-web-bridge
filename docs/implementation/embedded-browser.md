# 同设备内嵌浏览器实施记录

## 已确认范围

依据[11-09决定](../product/decisions-2026-11-09.md)、
[11-11范围调整](../product/decisions-2026-11-11.md)与
[11-12归属及继续策略](../product/decisions-2026-11-12.md)：

- Electron显示可见内嵌网页，由agent-browser操作；服务端负责执行、占用与接管协调。
- 每个Agent共享其浏览器页面和登录状态，旗下会话串行使用；不同Agent隔离。
- 人工接管时暂停新的自动浏览器操作，完成后自动向对应会话发送继续消息。
- 不做跨设备浏览器调用、已有浏览器数据导入，也不增加Memory背景注入。

上传下载、新窗口、站点设备权限和本地开发网页转发没有因本批自动扩大为已实现能力。

## 技术验证顺序

先用隔离profile、受控回环网页及真实CLI验证，再接产品服务、桌面窄桥及界面。
本批原生探测脚本位于/tmp，不引入产品执行旁路，不把通过单页probe当作浏览器功能完成。

采用[WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view)展示页面，
不注入应用preload，不开启Node，独立partition；应用界面保持既有隔离边界。
[Electron debugger](https://www.electronjs.org/docs/latest/api/debugger)提供指定webContents的
CDP传输，附属session要显式映射。遵循[Electron安全指导](https://www.electronjs.org/docs/latest/tutorial/security)，
不能把工作台整个应用的调试端口交给模型，也不能把agent-browser的pin-tab约定当权限。

预期检查点：

1. 指定内嵌页的原生传输：真实读取、输入、点击、截图、导航与跨源frame；只允许该view
   及其子目标，拒绝工作台/其他Agent目标。接管撤销凭据、停止ownedCLI并确认收尾。
2. 服务端每Agent浏览器状态/占用与持久继续意图。继续消息遵守原Agent FIFO、稳定ID去重，
   群专用会话必须经群协调规则，不借通用submit绕过预算、暂停和群账本。
3. Electron宿主生命周期、固定desktop接口、可见区域与导航/接管界面；真实Codex/Claude
   通过受限工具调用。导航离页、退出、崩溃与重启不残留可执行旧连接。

## 首轮原生证据与边界

2026-11-12：使用本机Electron44.10.2、agent-browser0.38.2。仓库声明Electron45.2.3，
本机该依赖尚无可运行二进制，不能把此次探测视为声明版本或macOS验收。

子Agent使用临时可见WebContentsView、指定页debugger和回环WebSocket桥，未开app-wide
remote-debugging-port。真实snapshot、fill、click及screenshot通过；主Agent独立复跑输入
和点击，页面output确实更新。人工门禁后原页未被改写，恢复后可以重新读取；正常退出0。
桥当前只有最小Browser/Target握手兼容，不是完整CDP代理；临时无认证端点仅供受控fixture，
不能直接作为产品接口。

长命令探测中，接管先封门、关闭作用域WS并确认ownedCLI退出，后续观察命令计数不再增长。
页面已安装的定时器仍运行；这是阻止后续代理命令，不能承诺撤销已提交的网页副作用或冻结
网页自己的JS。调试器需在关闭view前detach；早期未detach变体曾挂起，最终只清理自建PID，
修正版正常退出0。不得将所有探索变体统称为正常退出。

主Agent还发现agent-browser仅首次connect、后续不带--cdp时，在连接失效后可自动新建空白
浏览器；此时eval失败来自空白页，不是可靠的接管拒绝证据。原内嵌页未被修改已单独核对。
产品每次操作必须固定显式作用域连接，失效时明确失败，不能悄悄另开浏览器或丢失身份。
跨源iframe与在途操作更完整验证仍在本检查点收敛，未开始产品浏览器编码。

## 确定性握手与第一产品检查点

继续原生验证发现：agent-browser0.38.2在connect期间启用auto-attach，却在connect返回后
才订阅浏览器事件，已存在iframe的attached事件可能早到。因果探测的150ms延迟只用于定位，
不作为产品实现。最终改为显式CLI connect成功回执→宿主activate释放仍有效的子目标事件→
后续命令均显式--cdp的握手，不依赖sleep或CLI补丁。
主Agent在独立profile复跑，snapshot内联跨源frame，fill后的第二次snapshot显示实际新值；
人工接管后显式同端点fill返回CDP拒绝、exit1。frame字符串选择API仍未通过，不提供该自由API。
第一产品检查点仅实现独立view宿主、限定CDP、受控CLI驱动及生命周期测试；尚不装入main，
不接UI/MCP，不把它宣称为已可用的产品浏览器。第二检查点为服务端状态和持久续行，第三
检查点再串行接桌面/双引擎。typed命令不提供free extraArgs、任意target、原始eval或自选
截图落盘路径；页面引用、代次和端点均由宿主管理。每项通过相关检查并提交后再进入下一项。

现代前端指导已检索并完整读取toolbar、accessibility及form-factor-adaptation；后续界面沿用
现有token/shadcn、原生表单、可见状态与键盘访问，依据实际Electron支持选择回退。
