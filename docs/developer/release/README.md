# 发布与验证

当前目标是 Linux x64 的 AppImage 和 macOS arm64 的 DMG，及两平台各自的 Server、Dashboard 单文件程序。发布同一源码版本时按以下顺序执行。

## 按平台构建

先在构建机准备 Node 24、pnpm 及目标平台的原生构建工具，在仓库根目录运行 `pnpm install --frozen-lockfile`。下面任选一条，每条命令都会构建相应组件。

```sh
pnpm package:desktop                      # 使用本机平台
pnpm package:desktop --platform linux-x64 # Linux x64 上构建 AppImage
pnpm package:desktop --platform mac-arm64 # Apple 芯片 Mac 上构建 DMG
pnpm package:server --platform linux-x64
pnpm package:dashboard --platform mac-arm64
```

首次简化构建按固定 URL 自动准备输入，并核对内容摘要；后续复用校验通过的缓存。桌面命令先从本次工作树构建内置 Server，再组装 Electron，无需手填 Node、Electron、浏览器或 AppImage 工具路径。默认输出在 `release/<组件>-<平台>-YYYY-MM-DD-HHmm-<六位随机后缀>/`，重复执行会得到新目录；缓存位于 `release/.package-cache/`，可用 `--cache-dir` 或 `CWB_PACKAGE_CACHE_DIR` 指向绝对路径。可用 `--output-dir` 指定尚不存在的绝对输出目录。例如 `release/desktop-linux-x64-2026-12-12-1710-tiYau7/Qitai-linux-x64.AppImage`。日期和时间取构建机本地时间。目录直接包含程序、`SHA256SUMS` 和 `manifest.json`。Linux AppImage 和两个 CLI 的第三方声明随 `manifest.json` 分发，请将清单与程序一同提供。macOS 继续在安装包内保留声明。

桌面包文件名为 `Qitai-linux-x64.AppImage` 和 `Qitai-darwin-arm64.dmg`。macOS 验收时挂载 DMG，分别检查「栖台 Qitai」卷与「栖台 Qitai.app」的图标，再核对签名和校验和。[图标生成与挂载验证](desktop.md#macos-arm64-dmg)

**同时交付两个平台**：本地用 `pnpm package:desktop --platform linux-x64 mac-arm64 --plan` 查看两份原生构建计划。实际执行分别需要 Linux x64 和 macOS arm64。要一次发起两份构建，推送含该工作流的分支，登录 GitHub CLI 后运行 `pnpm package:desktop --platform linux-x64 mac-arm64`。该命令通过 GitHub Actions 构建所选分支的已推送提交；不上传工作区。也可以在 GitHub Actions 选择 **Build native workbench packages → Run workflow**，选 desktop、server 或 dashboard。两个原生 runner 独立打包，完成后下载对应平台的压缩包。[工作流](../../../.github/workflows/native-packages.yml)

## 使用显式输入复现构建

下列流程适用于需要自行准备全部输入、核对既有独立 Server 的发行构建。

1. 在目标平台的构建环境中固定源码提交、Node 和 pnpm。运行 `pnpm install --frozen-lockfile`、`pnpm typecheck` 和 `pnpm test`。两个 CLI 和桌面包分别有自己的输出目录，每次选择尚不存在的新目录。
2. 用 `pnpm package:server --plan`、`pnpm package:dashboard --plan`、`pnpm package:desktop --plan` 查看输入，按目标选择 `--target linux-x64` 或 `--target darwin-arm64`。在[Server 构建指南](server.md)及[Dashboard 构建指南](dashboard.md)复制对应平台命令，提供审核过的本地 Node 输入。
3. 核对 Server 的 SHA256SUMS，再将同源 Server、manifest、notices 三个摘要与[桌面审核清单](../../../scripts/desktop/reviewed-assets.json)核对。按[桌面构建指南](desktop.md)传入该 Server 包与平台指定的 Electron 和工具文件。源码构建产物不能代替发行输入。
4. 在目标机校验每个输出目录的 SHA256SUMS。用独立数据目录分别验证 CLI 登录、首条会话、重启和桌面内置 Server；验证关键行为时记下系统、架构、源码提交和实际测试方法。
5. 保存校验和、manifest、第三方声明和实测记录。测试包的 ad-hoc 签名与面向公众分发所需的 Developer ID 签名及公证分别记录。打标签本身不会上传产物。

## 发布记录

- [2026-12-25 双平台候选验收](records/2026-12-25-386f1277-candidate.md)

- [2026-12-10-fb283c6-test-release](records/2026-12-10-fb283c6-test-release.md)
- [2026-12-10-s7-linux-release](records/2026-12-10-s7-linux-release.md)
- [2026-12-10-s7-macos-release](records/2026-12-10-s7-macos-release.md)
