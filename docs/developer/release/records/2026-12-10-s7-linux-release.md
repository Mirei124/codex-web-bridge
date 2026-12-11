# 2026-12-10 S7 Linux x64 实包验收

依据[确认规格](../../archive/product/2026-11-24-confirmed-workbench.md)、[交付工单](../../archive/implementation/2026-11-24-workbench-delivery.md)及[工程约定](../../engineering-conventions.md)。Linux 发布验收单列，起点源码为 `f3c3a7eeffd3af654e96cc5cd0f94503a8125afe`。

- [x] 审计 Server、Dashboard、Electron 正式打包入口及已审依赖。
- [x] 用当前源码复建两个 CLI，并核验构建摘要和运行。
- [x] 确认 AppImage 内嵌 Server 是本轮同版已审产物，构建 AppImage 并运行。
- [x] 用隔离数据验证设备接入、执行、重启、进程归属、停止和持久化。
- [x] 检查产物摘要及测试边界，清理测试服务和凭据。

## 产物与发布输入

程序源码均来自 `f3c3a7eeffd3af654e96cc5cd0f94503a8125afe`。AppImage 打包前，将工作树的 Server 发布 pin 同步到本轮从同一源码构建的 CLI；应用源码没有变化。旧 pin 会要求使用上一版 Server，导致桌面新代码与旧内嵌运行时混合。三个包保留在仓库忽略的 `release/linux-x64-2026-12-10-f3c3a7e/`，各目录保留原有五件发布文件。

| 产物              | 仓库相对路径                                                                    | SHA-256                                                            |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Server CLI        | `release/linux-x64-2026-12-10-f3c3a7e/server/cwb-server`                        | `436d4d3519e0a9611612efd7911c935243cf40b955fe3bc8ee62fec5b8ea6d7c` |
| Dashboard CLI     | `release/linux-x64-2026-12-10-f3c3a7e/dashboard/cwb-dashboard`                  | `3ee69d9283314ebe6dc106c12e97ba9c0ac9049a8d90be657d16b75b5a8e9329` |
| Electron AppImage | `release/linux-x64-2026-12-10-f3c3a7e/desktop/CWB_Workbench-linux-x64.AppImage` | `e54f515c2ff54035b6b7c26392ccf796eefe80367535fbfb8e35aee99ea99815` |

AppImage 内工作台版本为 0.1.0。实际使用官方已审 Node 24.22.3、Electron 45.2.3、agent-browser 0.38.2、appimagetool 1.9.1 和 type2 runtime 20251108。逐项核对第三方的固定摘要。三个发布目录均通过 `sha256sum -c SHA256SUMS`，AppImage manifest 的 Server 摘要及实际自有 Server 进程的可执行文件摘要都与独立 Server 相同。

```sh
# WORK 指本轮临时构建目录，各变量指向项目固定的已审绝对路径。
node scripts/package.mjs server --target linux-x64 --node "$REVIEWED_NODE" --output-dir "$WORK/server"
node scripts/package.mjs dashboard --target linux-x64 --node "$REVIEWED_NODE" --output-dir "$WORK/dashboard"
# 核对当前 Server 的运行、二进制摘要、manifest 和 notice 后，更新 linux-x64.server。
node scripts/package.mjs desktop --target linux-x64 --electron "$ELECTRON_ZIP" \
  --server-package "$WORK/server" --browser "$BROWSER_HELPER" --appimagetool "$APPIMAGETOOL" \
  --runtime "$APPIMAGE_RUNTIME" --runtime-sources "$RUNTIME_SOURCES" --output-dir "$WORK/desktop"
```

复发版校验步骤见[桌面打包说明](../../../../packaging/desktop/README.md)。

## 实包运行

- 空隔离 HOME 下分别运行 `./cwb-server` 和 `./cwb-dashboard`，Dashboard 通过本地发现连接主 Server。用 `cwb-server service start --role worker --data-dir <隔离目录> --token-file <隔离凭据> --port 39822 --bind 127.0.0.1 --codex <本机路径>` 创建独立 Worker，主端以业务地址和凭据登记。实际身份分别为 `primary` 和 `worker`。
- 真实 Codex 0.174.0 连接本地受控 Responses。主端首轮 `S7_PRIMARY_REAL_CODEX_1` 与通过主端转达的 Worker 首轮 `S7_WORKER_REAL_CODEX_1` 均一次完成；Worker 会话和执行仅归 Worker。Dashboard 浏览器打开两个工作台会话并读到各自回复。
- 停止 Dashboard 时主 Server 与 Worker 仍运行；按 Worker 实例 ID 严格停止时主 Server 仍运行。依照原隔离目录重启三端后，两条回复仍在。旧 Worker 实例写入被拒，显式确认新实例后在原 Worker 会话实际完成下一轮 `S7_WORKER_REAL_CODEX_2`。旧 Dashboard 临时口令被拒，新口令可登录并读取原回复。
- 空隔离 Electron profile，用 `CWB_Workbench-linux-x64.AppImage --appimage-extract-and-run --disable-gpu --ozone-platform=headless --remote-debugging-port=39820` 启动，Chromium 沙箱保持启用。实际 renderer `Seccomp=2`、`NoNewPrivs=1`。包内自有主 Server 初始 ready/native，首次会话真实执行并显示 `S7_DESKTOP_REAL_CODEX_1`。自有 Server 的停止、重启回执均确认成功，实例变更后原回复仍可读取。AppImage 另行登记同一 Worker，工作台成功读取重启后的第二轮；停止自有 Server 后，Worker 仍运行。
- 以本轮已审输入运行完整 Desktop/SEA 包装回归，50 通过、0 跳过，包括真实 AppImage、公开 CLI 构建与长路径。格式检查通过。主机为 Arch Linux x64，没有 `/dev/fuse`，本轮实测 extract-and-run、沙箱和真实工作台。Debian ELF/ABI 门禁由正式构建执行；本轮未在 Debian 实机重跑，也未验证 FUSE、实体输入、macOS、SSH 或线上模型。

测试进程已关闭，临时数据、配置、凭据和构建暂存已移除。正式产物及原始 sidecar 保留在上述发布目录。
