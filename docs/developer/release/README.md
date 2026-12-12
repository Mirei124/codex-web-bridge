# 发布与验证

当前目标是 Linux x64 的 AppImage 和 macOS arm64 的 DMG，及两平台各自的 Server、Dashboard 单文件程序。发布同一源码版本时按以下顺序执行。

1. 在目标平台的构建环境中固定源码提交、Node 和 pnpm。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck` 和 `pnpm test`。两个 CLI 和桌面包分别有自己的输出目录，每次选择尚不存在的新目录。
2. 用 `pnpm package:server --plan`、`pnpm package:dashboard --plan`、`pnpm package:desktop --plan` 查看输入，按目标选择 `--target linux-x64` 或 `--target darwin-arm64`。在[Server 构建指南](server.md)及[Dashboard 构建指南](dashboard.md)复制对应平台命令，提供审核过的本地 Node 输入。
3. 核对 Server 的 SHA256SUMS，再将同源 Server、manifest、notices 三个摘要与[桌面审核清单](../../../scripts/desktop/reviewed-assets.json)核对。按[桌面构建指南](desktop.md)传入该 Server 包与平台指定的 Electron 和工具文件。源码构建产物不能代替发行输入。
4. 在目标机校验每个输出目录的 SHA256SUMS。用独立数据目录分别验证 CLI 登录、首条会话、重启和桌面内置 Server；验证关键行为时记下系统、架构、源码提交和实际测试方法。
5. 保存校验和、manifest、第三方声明和实测记录。测试包的 ad-hoc 签名与面向公众分发所需的 Developer ID 签名及公证分别记录。打标签本身不会上传产物。

## 发布记录

- [2026-12-10-fb283c6-test-release](records/2026-12-10-fb283c6-test-release.md)
- [2026-12-10-s7-linux-release](records/2026-12-10-s7-linux-release.md)
- [2026-12-10-s7-macos-release](records/2026-12-10-s7-macos-release.md)
