# 2026-12-10 工作区预览地址

规格 33。依据[确认规格](../product/2026-11-24-confirmed-workbench.md)、[交付工单](2026-11-24-workbench-delivery.md)与[工程约定](../../engineering-conventions.md)。

- [x] 核查普通会话回复、文件/Git 工作区与两个客户端的连接边界。
- [x] 在普通会话的 Agent 回复下提供原 HTTP(S) 地址、所属设备与打开或复制操作。
- [x] 真实 Electron、真实 Dashboard、独立主 Server 和 Worker 验证同端口的不同内容、失败后保留及准确复制。
- [x] 定向回归、自审并清理隔离进程、资料和临时凭据。

## 行为

普通会话的回复原文、引用和复制流程照旧。回复结束后，预览区域按原地址去重。Markdown 链接、代码或引号等明确包围的地址保留括号和末尾合法标点，裸 URL 末尾的英文句号、逗号、分号、问号和感叹号按正文标点分离。需要保留这些末尾字符时，可用明确包围。凭据型 URL 不提供预览动作。

可信同机主 Server 的 Electron 可打开回环。安全的本机判定复用自有主 Server 或已有认证的独立本机浏览器绑定。Worker 回环与 Dashboard 无法证明同机的主 Server 回环，都显示设备并仅复制。通配监听地址也仅复制。其他 HTTP(S) 地址由客户端按原地址直接打开，交由浏览器报告站点错误，失败后会话中的原地址仍可复制。应用没有传输探测、端口发现、地址改写或转发。

## 验证

- 在隔离 Linux 无头 Electron 中，通过可信本机绑定接入主 Server。主会话打开回环地址时，测试专用系统打开器实际请求页面，收到 `ELECTRON CLIENT PAGE`。同一主会话的未监听端口请求失败后仍保留原地址与复制按钮。这个测试打开器只访问隔离网页，用于记录传给操作系统的地址。
- 真实 Dashboard 登录连接同一主 Server。主会话的同一回环地址显示所属主 Server 并只允许复制，未把 Dashboard 客户端视为执行设备。
- 两个客户端分别进入正式 Worker 会话。相同端口上的回环和通配地址仅复制。客户端可见的私网地址在 Electron 的测试专用系统打开器与 Dashboard 的新标签中均实际读取 `WORKER PUBLISHED PAGE`。原 Dashboard 标签继续保留；从 Worker 回环行键盘触发复制，显示已复制，两个网页监听器的请求计数没有增加。
- Web 七组 65 项，Workbench broker 11 项。覆盖 IPv4 非标准写法、IPv6 回环与映射地址、localhost 子域、通配监听、正文标点、Markdown 括号、打开器拒绝后保留地址和 Dashboard 无本机打开能力。Web、Desktop、Dashboard 与共享包的相关类型检查和格式检查通过。
- 网络验收用同一托管机上的两个独立监听地址和同一端口模拟客户端回环与 Worker 公布地址。Electron 使用 Linux 系统打开器夹具，本轮未验 macOS 系统打开器。
