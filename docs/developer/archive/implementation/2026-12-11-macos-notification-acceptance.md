# macOS Electron 原生通知验收

规格 23。使用 [fb283c6 双平台测试版](../../release/records/2026-12-10-fb283c6-test-release.md) 的正式 macOS arm64 DMG 和 macOS 27.2.1。DMG 摘要与安装应用签名通过验证。

- [x] 用独立 Electron profile 和实际内嵌 Server 发起合成原生审批。Codex 协议夹具模拟请求，无模型调用、个人认证或命令执行。触发前原会话未打开，工作台 CDP 报告页面隐藏且无焦点。
- [x] 11:47:26，`usernoted` 将记录 `2D987AA0` 以 `banner` 投递，`NotificationCenter` 明确记录 `displaying as banner`。日志同时记录写入通知中心，且把标题和正文标为私密。本轮横幅展示的证据来自系统日志，未截屏或从日志推断实际文字。
- [x] 瞬时横幅于 11:47:31 退出。11:47:49，用户在 macOS 通知中心实体点击同一条通知。系统记录 `notification clicked` 和 `foreground: true`，并将回调交给测试 Electron PID。
- [x] 点击后真实工作台可见、有焦点并选中来源会话「合成通知回跳甲」。来源卡显示「等待你的批准」。工作台生产快照与内嵌 Server 独立读回均匹配合成执行 `mac-banner-source-run`、attempt 1、原生回合 `native-turn`、请求 77，状态为 `pending`。夹具回答记录为零。
- [x] 收尾时应用停止回执为待核对。确认合成执行已进入终态后，只结束隔离进程并删除临时目录，核对无测试挂载和调试端口。
- [ ] 直接点击屏幕角落仍显示中的瞬时横幅。本轮的实体鼠标点击来自系统通知中心。

屏幕录制、辅助功能和远程事件注入的既有权限预检均为关闭。本轮未开启隐私权限或修改个人系统设置，未更改产品代码。
