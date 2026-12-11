# 2026-12-10 Electron 主服务切换

规格 47。参照[确认规格](../product/2026-11-24-confirmed-workbench.md)、[交付清单](2026-11-24-workbench-delivery.md)及[工程约定](../../engineering-conventions.md)。

- [x] 启动默认与持久选择、失败管理入口、重试以及自有和独立服务生命周期。
- [x] 主窗与分离窗口切换边界、正式布局恢复和未发草稿清理。
- [x] 浏览器受信绑定的解除/重绑、占用预览与确认、服务与 Agent 数据隔离。
- [x] 两个隔离 Server 的真实 Electron 正常入口和回归。

## 验收记录

- Linux Electron 45，隔离 profile、两份独立 Server SQLite 与临时连接描述。正常入口首启自有 A，工作台的正式会话提交一条待完成执行。通过本机 Codex App Server 离线夹具保持其真实执行为 `running`，全程无模型调用和真实用户凭据。
- 另用全新 profile 让 Node 路径暂不可用，首启留在本机管理页；修复路径后点击「重试主 Server 连接」，回到可用的自有 Server 和欢迎工作台。实机发现并修复了 Chromium 拒绝同文档带 hash 恢复导航的问题。
- A 有独立会话窗口、未发草稿和真实原生视图的手动浏览。管理页切换先显示当前 Agent 和本机浏览，选择返回保留窗口、浏览和 A。确认结束连接后，原浏览视图及独立窗口关闭。B 尚未启动时进入 B 的失败管理页，A SQLite 的原执行 ID 仍为 `running`。启动 B 后按管理页重试，进入 B 的只读浏览器工作台。A、B 刻意使用同一 Agent 与会话 ID，B 显示自己的会话，执行数为 0。切回 A 恢复原正式窗口和同一执行，草稿为空。
- 使用 B 的实际私有描述绑定后，浏览器由只读变为原生；在两个服务为同一 Agent 分别打开原生视图，Electron 创建了两份独立 Chromium 分区。真实退出并从同 profile 重开，继续连接 B，恢复正式布局和可信浏览器，B 独立进程始终运行。退出时停止仍由 Electron 所有的 A。
- 控制采用 agent-browser/DevTools 同真实 Electron 交互，原生文件选择和确认由隔离启动夹具提供返回值。没有覆盖物理输入、macOS、打包分发或真实模型。旧 Agent-only 浏览器分区留在磁盘，新分区从 Server 数据身份和 Agent ID 派生；既有无数据身份的独立 Server 按进程实例隔离正式布局。绑定描述指向实例，独立 Server 重启并更换描述后，需要使用管理页重新选择其新绑定。
- 41 项 Desktop、32 项 Web、5 项 Server 定向测试通过；Desktop、Web、Server、Dashboard 类型检查通过。
