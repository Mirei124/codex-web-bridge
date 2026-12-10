# fb283c6 双平台测试版

依据[确认规格](../product/2026-11-24-confirmed-workbench.md)、[交付工单](2026-11-24-workbench-delivery.md)及[工程约定](../engineering-conventions.md)。覆盖 S7、记忆（04）和视觉附件（27）。应用源码为 `fb283c696d9b45d4701a7ba893161636df927e9d`，工作台版本为 0.1.0。macOS 通知横幅与回跳按用户决定延期。

- [x] Linux x64 当前同源 Server、Dashboard 与 AppImage，核对正式摘要及实际运行的内嵌 Server。
- [x] Linux 旧包创建测试 Agent、历史和计划，升级后保留。真实 Codex 分别通过独立及内嵌 Server 验证记忆。
- [x] 在新版 Linux AppImage 普通会话验证合成图片及真实视觉回答。
- [x] 保留旧 Linux 与 macOS 包，清理 Linux 临时认证、测试数据与进程。
- [ ] macOS arm64 同源 DMG、CLI 签名与摘要，老包隔离升级。SSH 在认证前断开，未触达远端工作目录。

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

## macOS arm64 续接

SSH 无法建立，观察到 `Connection timed out during banner exchange` 和 `Connection closed by 10.250.141.163 port 22`，均发生在认证前。未在 Mac 创建目录、修改设置或覆盖之前的 [arm64 包](2026-12-10-s7-macos-release.md)。本批新版 macOS 签名和升级无证据。

源码归档可用 `git archive --format=tar.gz --prefix=cwb-source/ fb283c696d9b45d4701a7ba893161636df927e9d` 重建，归档 SHA-256 为 `c47f7a9b095ee22084d9b0746c9d9f897b1d9d89f350fa1861cc75c2a73b1c1b`。SSH 恢复后，在 `/Users/connor/Documents/tmp` 下新建独立目录，传归档并校验。采用原 Mac 记录的 Node、Electron 和浏览器 pin，先 frozen install、构建、打包并验证两个 CLI，同步该平台本轮独立 Server 的三个摘要后组装 DMG。从 `release/darwin-arm64-2026-12-10-f49f534/` 旧包建立隔离数据，复验同 profile 升级、记忆和真实应用运行，核对安装与签名，再取回 `release/darwin-arm64-2026-12-10-fb283c6/`。
