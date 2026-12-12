# 2026-12-12 按平台打包验收

本轮使用 Linux x64，依次检查了新入口的输入准备、实际发布与可执行文件。测试使用独立发行目录及新平台缓存，没有改动旧发行包。

| 交付物    | 实际命令                                                               | 已验证                                                                                    |
| --------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Server    | `pnpm package:server --platform linux-x64 --output-dir <新的绝对目录>` | 从源码构建；校验 SHA256SUMS，启动产物的 --help                                            |
| Electron  | `pnpm package:desktop`                                                 | 默认检测本机并构建同批 Server，生成 AppImage；校验 SHA256SUMS 和 AppImage runtime version |
| Dashboard | `pnpm package:dashboard --platform linux-x64`                          | 生成单文件；校验 SHA256SUMS，启动产物的 --help                                            |

本机从固定上游获取了 Node、Electron、agent-browser、AppImage 工具、runtime 与源码附件。新缓存按固定摘要校验。跨平台计划列出 linux-x64 与 darwin-arm64 两个原生任务；GitHub 派发验证使用测试替身，未发布远端工作流。Mac 当时的 SSH 握手超时，本轮没有在 Mac 重做 DMG 实包验证。

正常构建入口、缓存与多平台工作流见[发布指南](../release/README.md)。
