# Electron 交付决定（2026-11-16）

用户在建议“Linux目录压缩包、Debian12/Ubuntu22.04+、内置agent-browser”后回答：

> 按建议，之后再打包为dmg

随后修订Linux格式：

> linux的话打包成appimage吧

最终决定：

- Linux x64 正式交付为 AppImage，覆盖同轮先前目录压缩包选择；构建中间目录可用于
  内部检查，不作为替代已确认AppImage的最终交付。
- Linux首版目标基线为Debian12 / Ubuntu22.04及更新版本，需实际验证系统依赖和
  sandbox，不将ELF符号下界或宿主机成功当成全部系统支持证明。
- Electron内置agent-browser原生程序，Chromium复用Electron自带内核。Codex/Claude
  原生CLI与登录仍由用户准备，不随包自动下载引擎或代登录。
- macOS arm64后续打包为DMG；签名/公证与实机验收由后续阶段承接，不从Linux成功
  推定macOS产物完成。

运行职责、独立/owned Server退出、只允许可信同机Electron提供浏览器、未知不重放、
Memory整理/上下文注入后置等既有决定不变。实施检查点见
[交付运行时](../implementation/delivery-runtime.md)。

## macOS CI 准备

在说明当前只有Linux执行环境并询问Mac SSH或先准备CI后，用户选择：

> 先准备 macOS CI 流程

先提交手动触发的macOS arm64 CI预检/源码检查流程，获取后续DMG的原生环境证据。
本次不推送或触发外部构建，不使用签名/登录secret、不发布Release；不把预检报告当
作DMG产物或完整macOS验收。真实DMG构建、签名/公证与实机体验按后续检查点承接。
