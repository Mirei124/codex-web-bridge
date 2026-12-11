# 2026-12-10 S7 macOS arm64 实包

依据[确认规格](../../archive/product/2026-11-24-confirmed-workbench.md)、[交付工单](../../archive/implementation/2026-11-24-workbench-delivery.md)和[工程约定](../../engineering-conventions.md)。涉及规格 20、23、33、47、59。起点源码 `f49f534`，叠加本轮原生打包变更，应用业务源码未改。

- [x] 检查真实 arm64 主机和源码预检，复用已有发布、摘要和许可证核验。
- [x] 构建并执行正式 Mach-O Server 和 Dashboard 单文件。
- [x] 用同版 Server 和已审原生 Electron/agent-browser 构建、挂载、安装和启动 DMG。
- [x] 用隔离数据核对 Worker、真实本地执行、重启归属、系统浏览器与通知投递。
- [x] 核对签名、摘要和验收边界，取回版本化产物，清理远端测试目录。

## 产物

三个正式包位于仓库忽略的 `release/darwin-arm64-2026-12-10-f49f534/`。每个子目录保留发布的五个文件。

| 产物         | 仓库相对路径                                                                     | SHA-256                                                            |
| ------------ | -------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Server       | `release/darwin-arm64-2026-12-10-f49f534/server/cwb-server`                      | `409d8ebf655f9ac2b91e800fa55da7a4b27c221b2fb7f6c89f9bd0f5fae0e851` |
| Dashboard    | `release/darwin-arm64-2026-12-10-f49f534/dashboard/cwb-dashboard`                | `cb15d9b867b34a98daa035895fd65ce2b0931a7cf265042e1fd45611d1f15572` |
| Electron DMG | `release/darwin-arm64-2026-12-10-f49f534/desktop/CWB_Workbench-darwin-arm64.dmg` | `8181d2b2e857389ed19f56766af9e35af112a6c968c501550e172ad85158bd89` |

主机 macOS 27.2.1（26B131），arm64。工作台 0.1.0、官方 Node 24.22.3（ABI 137）、Electron 45.2.3、agent-browser 0.38.2、pnpm 11.3.0，执行使用本机 Codex 0.169.0。两个 CLI 通过 `codesign --verify --strict`。应用及嵌套组件通过 `codesign --verify --deep --strict`，DMG 通过 `hdiutil verify`。CLI 和应用为 ad-hoc 签名，DMG 无签名，未使用 Developer ID 或公证。安装仅在授权临时目录内完成，未验证下载隔离标记下的 Gatekeeper 放行。

```sh
pnpm install --frozen-lockfile
pnpm -r build
node scripts/package.mjs server --target darwin-arm64 --node "$REVIEWED_NODE" --output-dir "$WORK/server"
node scripts/package.mjs dashboard --target darwin-arm64 --node "$REVIEWED_NODE" --output-dir "$WORK/dashboard"
# 核对当前 Server 的二进制、manifest 与 notice 摘要，将三个摘要同步至 darwin-arm64.server。
node scripts/package.mjs desktop --target darwin-arm64 --electron "$ELECTRON_ZIP" \
  --server-package "$WORK/server" --browser "$BROWSER_HELPER" --output-dir "$WORK/desktop"
hdiutil attach -readonly -nobrowse -mountpoint "$MOUNT" "$WORK/desktop/CWB_Workbench-darwin-arm64.dmg"
ditto "$MOUNT/CWB Workbench.app" "$STAGING/Applications/CWB Workbench.app"
```

Darwin 的 SQLite 和发布路径位于经过属主、权限与 inode 验证的目录。Linux 保留 fd 锚定路径。DMG 中的 Server 摘要和实际安装应用里的 Server 摘要与独立包相同。发布摘要在 Mac 上和拉回仓库后分别复核。

## 实包验收

- 独立两 CLI 从空隔离 HOME 无参数启动，Dashboard 通过同机 Unix socket 找到主 Server。正式 CLI 另启 Worker，业务登记后主与 Worker 分别通过真实 Codex 和本地 Responses 实现完成 `S7_MAC_PRIMARY_1`、`S7_MAC_WORKER_1`，各一次。主端的普通会话与执行投影没有 Worker 的记录。
- 停止 Dashboard 时两个运行时仍在。管理 CLI 按实际 Worker 实例停止，主 Server 保持可用。重启各端后，两个原始回复可读。旧实例写入被拒，确认新实例后同一 Worker 会话完成 `S7_MAC_WORKER_2`。Dashboard 新一轮临时口令有效，旧口令被拒。Dashboard 本轮验证实际 HTTP 产物页面及登录。
- Launch Services 启动从 DMG 复制出的应用。空 profile 显示自有 Server ready/native，包内运行时使用真实 Codex 产生 `S7_MAC_DESKTOP_1`。应用工作台连接并读到 Worker 重启后的第二条回复。停止并重启自有 Server 的回执成功，实例变化后原回复仍在。再次停止自有 Server 后，独立 Worker 仍健康。
- 包装后的系统打开器把 loopback 预览交给 macOS 默认浏览器，隔离网页实际收到浏览器请求。macOS `usernoted` 记录了本应用测试通知的投递，Notification Center 记录加入历史。系统当时报告 `alertStyle: none`，还单独出现首用权限请求。没有实测可见横幅或点击定位。
- Darwin SQLite 私有载入和发布 16 项通过。Linux 包装与源码预检回归 49 通过、5 个需显式真实 Linux 构建输入的用例跳过。没有调用线上模型、测试 SSH 安装器或改动用户引擎配置。

归属验收后，严格停止独立 Worker、Dashboard 和自有运行时。当远端 App 窗口在普通信号后仍存活时，仅终止已核对的本轮 App PID。测试端口和 DMG 挂载均已关闭，远端临时目录与凭据已删除。
