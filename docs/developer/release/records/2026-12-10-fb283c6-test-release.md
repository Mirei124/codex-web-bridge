# fb283c6 双平台测试版

依据[确认规格](../../archive/product/2026-11-24-confirmed-workbench.md)、[交付工单](../../archive/implementation/2026-11-24-workbench-delivery.md)及[工程约定](../../engineering-conventions.md)。覆盖 S7、记忆（04）和视觉附件（27）。应用源码为 `fb283c696d9b45d4701a7ba893161636df927e9d`，工作台版本为 0.1.0。macOS 通知横幅与回跳按用户决定延期。

- [x] Linux x64 当前同源 Server、Dashboard 与 AppImage，核对正式摘要及实际运行的内嵌 Server。
- [x] Linux 旧包创建测试 Agent、历史和计划，升级后保留。真实 Codex 分别通过独立及内嵌 Server 验证记忆。
- [x] 在新版 Linux AppImage 普通会话验证合成图片及真实视觉回答。
- [x] 保留旧 Linux 与 macOS 包，清理两端临时认证、测试数据与进程。
- [x] macOS arm64 同源 DMG、CLI 签名与摘要，同旧包隔离数据升级，并验证真实 Codex 记忆和视觉。内嵌记忆写入后的一次运行时故障及恢复见下文。

## Linux x64 正式测试产物

| 产物          | 仓库相对路径                                                                    | SHA-256                                                            |
| ------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Server CLI    | `release/linux-x64-2026-12-10-fb283c6/server/cwb-server`                        | `c7fbe67e45955be9163cb58ce4bac4a5cd13a43fae645a5480fdc698dccc32ee` |
| Dashboard CLI | `release/linux-x64-2026-12-10-fb283c6/dashboard/cwb-dashboard`                  | `9470d0017f259f98c932a07228e3414a15b77dbbc04cb51b2839ba3fca3258c0` |
| AppImage      | `release/linux-x64-2026-12-10-fb283c6/desktop/CWB_Workbench-linux-x64.AppImage` | `a83b5a35fa18668b69e8ef8491b8f75ddcfc73d369a4bef03ed77c878fac95dd` |

每个子目录有五件正式发布文件，原发布目录保留。三包均通过各自的 `sha256sum -c SHA256SUMS`。独立 Server 先通过真实已认证的主端身份验证，再更新 `scripts/desktop/reviewed-assets.json` 的 `linux-x64.server` 二进制与 manifest 摘要。manifest 新摘要为 `2f4c4900d7f30db1ac1bc9d46226d25f5c5635cc3c9304594a36f8d6b0aaaf4a`，notice 摘要保持 `870527262e758eeaa2bd355d6f8154f48c687a6b72237686b994660f719efe05`。AppImage manifest 及升级后实际拥有的 Server 进程可执行文件摘要都匹配独立 Server。上游 Node 24.22.3、Electron 45.2.3、agent-browser 0.38.2、appimagetool 1.9.1、AppImage runtime 20251108 和三个源文件归档沿用原 pin。Linux 包没有发行者签名，本轮用原工具校验及公开摘要核对完整性。

```sh
pnpm -r build
node scripts/package.mjs server --target linux-x64 --node "$REVIEWED_NODE" --output-dir "$OUT/server"
node scripts/package.mjs dashboard --target linux-x64 --node "$REVIEWED_NODE" --output-dir "$OUT/dashboard"
# 运行独立 Server，核验 SHA256SUMS，再同步 linux-x64.server。
node scripts/package.mjs desktop --target linux-x64 --electron "$ELECTRON_ZIP" \
  --server-package "$OUT/server" --browser "$BROWSER_HELPER" --appimagetool "$APPIMAGETOOL" \
  --runtime "$APPIMAGE_RUNTIME" --runtime-sources "$RUNTIME_SOURCES" --output-dir "$OUT/desktop"
```

### Linux 升级、记忆和视觉

- 独立路径。旧 `f3c3a7e` 的 Server 和 Dashboard 在空隔离 HOME 下启动。旧 Server 通过生产端点导入与本机认证匹配的 Codex 配置，创建 Agent、会话、已完成真实回复、暂停计划和已有记忆文件。关闭旧进程，用新版二进制打开同目录。Agent、cwd、原回复、暂停计划及原记忆文件保留。新版 Dashboard 真实浏览器登录后在工作台打开历史并读到原回复，旧临时口令被拒。
- 记忆默认关闭时，独立 Server 的新会话回答不知道预置合成代号。启用长期记忆后，真实 Codex 自主选择记忆工具，测试只批准该原生请求一次，实际记忆包含新偏好及原文本。另一新会话回答“琥珀金”，历史用户文本不包含注入材料，原认证文件哈希一致。
- 内嵌路径。旧 AppImage 在空隔离 profile 启动。用其已认证生产端点创建独立的 Agent、历史、实际回复、暂停计划和带合成标记的记忆。通过桌面退出流程关闭旧包，新包直接打开同一 profile 后保留全部记录。真实界面确认长期记忆和近期私聊摘录均默认关闭，通过 Agent 详情只启用长期记忆。真实 Codex 自主保存“薄荷绿”，保留旧记忆标记，一次原生批准。另一个新会话读取成功。历史输入没有注入内容。
- 视觉使用升级 AppImage 已有普通会话，经实际输入框的粘贴事件预览、发送、上传及持久执行。自动化通过 CDP 注入只含合成图片的粘贴事件，未使用系统剪贴板。只给真实本机配置模型 `gpt-6.2-astra` 发无颜色提示的四格位置问题及合成 PNG。保存一个附件，执行完成并准确回复“左上红色，右上蓝色，左下黄色，右下绿色。” 独立和内嵌测试未改用户引擎配置。
- Linux 主机实测 AppImage `--appimage-extract-and-run` 及 headless Electron，保持 Chromium 沙箱；本轮没有实测 FUSE 或实体窗口输入。Desktop/SEA 打包回归 40 项通过、0 跳过，包括真实 AppImage 和 CLI 包；工作区构建通过。

## macOS arm64 正式测试产物

SSH 恢复后，在 macOS 27.2.1 arm64 的 `/Users/connor/Documents/tmp` 独立目录继续。应用源码与 Linux 同为 `fb283c696d9b45d4701a7ba893161636df927e9d`。将 `git archive --format=tar.gz --prefix=cwb-source/ fb283c696d9b45d4701a7ba893161636df927e9d` 的归档传到 Mac，校验 SHA-256 `c47f7a9b095ee22084d9b0746c9d9f897b1d9d89f350fa1861cc75c2a73b1c1b`。逐项核对已审 Node 24.22.3、Electron 45.2.3 和 agent-browser 0.38.2。原生 pnpm 分发下载一个 arm64 依赖失败，改用官方同版本 pnpm 11.3.0 JavaScript 分发完成冻结安装和工作区构建，锁文件不变。

| 产物          | 仓库相对路径                                                                     | SHA-256                                                            |
| ------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Server CLI    | `release/darwin-arm64-2026-12-10-fb283c6/server/cwb-server`                      | `ab90a486f79cc52666a111bcb3ef5c8ec321afde3020447216bbaa71aa1c5cb5` |
| Dashboard CLI | `release/darwin-arm64-2026-12-10-fb283c6/dashboard/cwb-dashboard`                | `3819693a02e08d587d106c4a5f06deb64c9f6793a2a4ec8f8cf7220ae9c8bdac` |
| Electron DMG  | `release/darwin-arm64-2026-12-10-fb283c6/desktop/CWB_Workbench-darwin-arm64.dmg` | `d1144e4be286e085459676773535880dffaf12882c9573a0afb647883c85f767` |

三个目录各有五件发布文件，在 Mac 和取回后的 Linux 上都校验各自的 `SHA256SUMS`。独立包先验证已认证主端身份，再更新 `darwin-arm64.server` 的二进制摘要和 manifest 摘要 `86b060be0d19fea0431cf436d44bf0f915d51e08f4defe9f46d459c4d46d7354`。notice 摘要保持不变，本轮只改 Darwin 第一方 Server pin。DMG 中的 Server 和实际运行的内嵌 Server 都与独立二进制匹配。

两个 CLI 各通过 `codesign --verify --strict`，从 DMG 安装的应用通过 `codesign --verify --deep --strict`。CLI 和应用为 ad-hoc 签名，DMG 通过 `hdiutil verify`，没有发行者签名或公证。本次只在指定目录挂载、安装和启动，没有验证带下载隔离标记的 Gatekeeper。Darwin 打包相关源码回归 12 项通过，1 项 Linux 专用用例跳过。旧 [arm64 包](2026-12-10-s7-macos-release.md) 保留。

### macOS 升级、真实模型和恢复

- 独立 Server 和 Dashboard 从旧 `f49f534` 两 CLI 创建隔离 Agent、工作目录、会话、真实 Codex 回复和暂停计划，再由新版同目录启动。新版 Chrome 中实际登录 Dashboard，打开旧会话并读到原回复，旧临时口令被拒。旧记忆文件保留，长期与近期背景默认关闭，真实模型没有读到合成代号。设置长期记忆后，原生工具批准一次，写入“琥珀金”，另开会话读回，原用户输入没有注入材料。
- 旧 DMG 下载摘要和签名验证后，安装到隔离目录。旧应用通过真实 Codex CLI 加本地 Responses 夹具创建独立的 Agent、完成回复、暂停计划和记忆文件。其内嵌 Server 经管理入口停止后，用新版 DMG 安装的应用打开原 profile，保留全部记录，原 Agent 的两个记忆设置保持关闭。
- 在新安装的 Mac 应用导入 Mac 本机刷新后的真实 Codex 配置，创建独立测试 Agent，真实界面开启长期记忆，近期背景仍关闭。“葡萄星”及原来源执行标记实际落盘。该原轮随后记录 `Codex transport closed; execution outcome requires review`，内嵌运行时报告不健康，新召回首次返回 HTTP 503，核对执行为 404。通过应用完成内嵌服务停止和重启，两个管理回执均为 `confirmed`。重启健康后，先前未入队的独立新会话召回成功；原写入没有重放。另用独立新 Agent 和新偏好“银杏舟”验证，原生工具批准一次，写入及新会话召回均完成，故障未重现。首次故障根因尚未确认。
- 视觉通过新版应用已有普通会话的真实输入框完成合成 PNG 粘贴、预览和发送。使用 CDP 提供合成图片，不读取系统剪贴板。真实模型 `gpt-6-astra` 准确回答“左上：绿色；右上：紫色；左下：红色；右下：黄色。” 持久记录有一个附件。故障期间第一次发送没有产生执行，经只读核对后才从健康运行时提交。
- 用户在 Mac 重新登录。测试只在 Mac 本机导入，原认证文件在其后的测试中哈希一致，未把认证文件传到 Linux。已确认停止测试 Server，关闭专用 App 与调试端口，卸载测试映像并移除整个临时目录和测试凭据。横幅和点击回跳按用户决定延期。
