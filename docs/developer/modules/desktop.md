# 桌面窗口与工作台

> 状态：现行 | 最后核对：2026-12-17
>
> 对应代码：`apps/web/src/workbench/layout`, `apps/desktop/src/main.ts`, `apps/desktop/src/preload.ts`
>
> 历史记录：[desktop-runtime.md](../archive/implementation/desktop-runtime.md)

## 职责与行为

主进程拥有窗口、浏览器视图、选择框和系统通知。会话工作台与其他页面共享 React 界面；工作区标签可以分栏和独立成窗。原生网页和工作台渲染器分别管理，呈现前必须验证窗口与来源。

主窗口和独立窗口使用 FlexLayout。Electron 按主服务和执行设备隔离保存布局。
`cwb-formal-dock-v1:` 下的布局用分组索引树保留分栏方向和比例，仍可读取没有树的旧布局。恢复前检查会话和 Agent 是否匹配，并验证文件相对路径。Dashboard 不读取桌面布局。

主题通过客户端本地的 `cwb-workbench-theme` 保存，支持 `light`、`dark` 和 `system`。跟随系统时监听颜色偏好变化。独立窗口使用自己的文档根元素及弹层容器。

## 边界与故障处理

关闭视图、退出 Electron 和停止独立 Server 分别处理。自有 Server 可在管理窗口停止并重启。退出前确认自有服务停止结果，连接到独立主服务的客户端退出不停止该服务。

## 接口与验证

主要实现及注册入口按调用职责分别见[main.ts](../../../apps/desktop/src/main.ts)、[preload.ts](../../../apps/desktop/src/preload.ts)。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 01、23、47 的回归入口包括[quit-controller.test.ts](../../../apps/desktop/src/quit-controller.test.ts)、[workbench-window.test.ts](../../../apps/desktop/src/workbench-window.test.ts)。

发行入口 `pnpm package:desktop` 默认构建本机平台，可使用 `--platform` 明确选择构建目标。构建缓存、双平台工作流和显式输入的边界见[发布指南](../release/README.md)。

默认包目录直接包含可执行程序或安装包、校验和及清单。Linux AppImage 只保留简体中文、繁体中文和美式英语语言包，第三方声明随外部 `manifest.json` 分发。macOS 安装包继续内置声明。
