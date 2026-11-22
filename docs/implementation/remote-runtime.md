# 远端运行时

## 当前网络行为（2026-11-15）

下文早期回环/SSH 转发内容保留为历史验收。当前 Server 默认业务监听 `0.0.0.0`，
外部 origin 显式配置，HTTPS 由用户反代。远端登记必填 `apiOrigin` 和固定 `remotePort`
（1–65535），与 SSH hostname/端口独立；可使用不同的反代外部端口。SSH 继续核对
主机指纹、worker 角色、实例和配置，负责服务启停及读取私有 token；业务 API 直接
访问登记 origin，不建立 SSH 应用端口转发。内部 daemon 控制 socket/CDP/MCP 仍私有。

缺少 origin/固定端口的旧登记明确拒绝，原文件不改写；不会猜测地址、迁移或删除数据。
重新连接仍需核对状态，unknown 原写操作不自动重发，停止必须确认目标实例。真实 HTTP、
HTTPS 反代、禁止 TCP 转发的受控 SSH 和 Chromium 设备表单验收见
整理前版本 `1753941:docs/implementation/delivery-runtime.md`。这些不等同于第二台物理主机或 macOS 验收。

设备入口和运行时权限见[远端工作台](remote-desktop.md)，定时任务恢复与断连处理见[远端 Cron](remote-cron.md)。
