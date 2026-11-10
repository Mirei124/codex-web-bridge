# Electron 桌面检查点

2026-11-10：新增 `apps/desktop`，独立于旧 Bridge 与 Demo。首个检查点验证桌面宿主、进程边界与 IPC，暂用连接状态页；真实 React/shadcn 工作区在下一检查点接入。

## 进程与权限边界

- Electron main 只管理窗口、原生目录选择、受限 API/事件转发和服务进程生命周期，不加载 SQLite、队列或模型执行逻辑。
- 服务通过明确的外部系统 Node 可执行路径启动，仍使用 Node ABI 的 better-sqlite3。Electron main 不 require 此原生模块，也不使用 ELECTRON_RUN_AS_NODE 伪装成系统 Node。
- renderer 使用 sandbox、contextIsolation，关闭 Node integration 与 webview。preload 只暴露固定的工作台操作、状态与事件订阅，不暴露 token、HTTP URL、filesystem 或通用 IPC。
- IPC 校验所属 webContents、顶层 senderFrame 和精确应用 URL；目录必须先由原生选择器授权。阻止页面导航、新窗口、webview 和权限申请。内容来自受限自定义 cwb 协议，设置 CSP，禁止 renderer 直接访问网络。
- token 只留在服务和宿主；应用通过进程 IPC 获取回环地址，不从日志解析 secret。服务感知宿主 IPC 断开后尝试确认停止 owned 执行；失败保留持久状态，下一启动不能静默强杀旧活进程。

## 本地开发

```sh
pnpm --filter @cwb/server... build
pnpm --filter @cwb/desktop-contracts build
pnpm --filter @cwb/desktop build
CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm --filter @cwb/desktop dev
```

开发启动脚本从系统 Node 下运行，将当前 Node 绝对路径通过 `CWB_NODE_EXECUTABLE` 显式传给宿主。直接启动 Electron 时也必须指定该变量；应使用与工作区原生依赖安装时兼容的系统 Node。系统 Electron 可通过 CWB_ELECTRON_EXECUTABLE 显式选择；否则使用锁定的 electron npm 依赖。当前环境为减少下载复用了系统 Electron，npm 包只安装了类型；需要使用 npm 二进制时先完成 Electron 自身的二进制安装。

QA 可设置 `CWB_DESKTOP_DATA_DIR=/tmp/独立测试目录`，同时隔离 Electron userData/profile/single-instance 锁与 runtime 数据。不要对测试使用真实用户 profile。测试 CDP 端口仅由开发启动参数显式开启；生产代码不默认开启调试端口或禁用 Chromium sandbox。

这是开发运行方案，不是已完成打包交付。发布安装包必须随应用提供独立 Node/服务产物及匹配 ABI 的原生依赖，或另外验证 utilityProcess 构建策略；尚未承诺终端用户无需安装系统 Node。

## 生命周期

关闭窗口最小化，不停止执行。显式退出显示确认；有活动执行时先请求服务取消并等待 owned 服务正常退出，失败保留应用并提示，不能把停止请求发出当作成功。服务已异常断开时退出提示说明未完成状态需下次核对。退出请求并发去重；macOS 基础编辑菜单保留复制/粘贴/撤销快捷键。

启动失败仅回滚本次创建的服务子进程，通过有界等待确认退出；超时可在回滚阶段升级停止信号，不接管或强杀其他既有进程。

## 证据

首批 9 项测试覆盖 main-frame/输入/目录授权边界、退出去重与失败重试、真实外部 Node fixture 进程的 IPC 就绪、SSE 转发、中断失败传播和启动回滚。宿主、preload 与服务构建通过。真实 Electron QA 与真实工作区界面另行记录，不以 Node/jsdom 测试代替桌面验收。
