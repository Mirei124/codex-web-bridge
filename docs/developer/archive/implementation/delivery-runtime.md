# 交付运行时

| 交付物        | 当前实现与运行边界                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Server CLI    | 独立运行，负责执行、存储和设备管理。Linux x64 和 macOS arm64 单文件随包提供 Node 和运行时依赖，Codex/Claude CLI 与登录由用户提供。[构建与升级](../../../../packaging/server/README.md)     |
| Dashboard CLI | 每个实例连接一个主 Server，每次启动生成临时口令。Server 凭据留在网关。Linux x64 和 macOS arm64 单文件嵌入本次构建的生产工作台。[构建与资产校验](../../../../packaging/dashboard/README.md) |
| Electron      | Linux x64 AppImage 和 macOS arm64 DMG 提供本机工作台和受信浏览器宿主。[打包与平台要求](../../../../packaging/desktop/README.md) · [进程归属与停止流程](../../../../apps/desktop/README.md) |

业务 HTTP 使用显式 origin，HTTPS 由用户反代。SSH 用于设备管理，内部 IPC、MCP 和 CDP 保持私有。独立 Server 可通过已认证的同机 IPC 绑定 Electron，客户端退出后继续运行。自有 Server 可在管理窗口中明确停止和重启，确认退出 Electron 时必须成功停止。[架构与职责](../../architecture.md)

## 已验证范围

Linux 构建使用[审定的 Node 24 基线](node24-runtime.md)。[实包验收](../validation/desktop-actual-validation-2026-11-21.md)覆盖 Linux SEA 和本机 X11 AppImage extract-and-run；原生 Wayland、FUSE 挂载及完整跨发行版图形矩阵仍待验证。近期 Linux 三件产物见 [S7 Linux 验收](../../release/records/2026-12-10-s7-linux-release.md)。macOS arm64 两个 CLI 和 DMG 已在真机验证启动与执行。应用采用 ad-hoc 签名，DMG 未公证。详见 [S7 macOS 验收](../../release/records/2026-12-10-s7-macos-release.md)。
