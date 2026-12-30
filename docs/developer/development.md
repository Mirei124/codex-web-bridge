# 从源码运行与构建

## 开发环境

- Node.js 24.x（`.node-version` 固定 24.22.3）、pnpm 11；依赖安装需要相应平台的原生模块支持。
- 使用引擎功能时安装对应 Codex/Claude 原生 CLI。应用显式导入配置后独立管理，不写回
  原生配置；ChatGPT 登录由用户执行原生登录，再重新读取 auth.json。
- Electron 开发可使用依赖提供的 Electron，或通过 `CWB_ELECTRON_EXECUTABLE` 指定系统版本。
- 内嵌浏览器自动化当前需要原生 agent-browser 0.38.2；可用
  `CWB_AGENT_BROWSER_EXECUTABLE` 指定其绝对路径。Linux AppImage 已内置该程序。

```sh
pnpm install --frozen-lockfile
pnpm build:server
pnpm build:desktop
pnpm build:dashboard
```

三个 build 命令分别构建对应源码输出，**不会生成安装包**。`build:dashboard` 构建网关、
共享宿主依赖和网页入口。浏览器宿主及平台能力见[架构](architecture.md)。

## 运行本机 Dashboard

如果本机主 Server 尚未启动，先在一个终端运行 `pnpm dev`，等它打印监听地址。然后在仓库根目录的另一个终端运行：

```sh
pnpm dashboard:dev
```

该命令会构建网关和网页，连接同一用户的本机主 Server。打开 [http://127.0.0.1:15182](http://127.0.0.1:15182)，使用终端打印的临时口令登录。修改前端后按 Ctrl+C 停止 Dashboard，再运行同一命令。主 Server 会继续运行。

## 视觉试点

在仓库根目录执行 `pnpm --filter @cwb/web dev:pilot`，浏览器打开本地 Vite 服务的 `/visual-pilot.html`。用 `pnpm --filter @cwb/web build:pilot` 单独构建到 `apps/web/dist-visual-pilot/`。

这是使用模拟数据的交互预览。无需运行 Server 或登录引擎，请勿输入真实口令、密钥或私有资料。正式 Electron 和 Dashboard 共用工作台组件，分别通过桌面桥和网页网关使用真实数据。预览页只验证样式和示例交互。用 `pnpm --filter @cwb/web test:pilot` 运行试点测试。

[Vite 配置](../../apps/web/vite.config.ts)只在 `visual-pilot` 模式使用样板入口。正式构建如果解析到 `apps/web/reference/visual-pilot/` 中的模块会报错。要在两边复用代码，请将共用部分放入正式组件目录，示例数据和模拟客户端留在样板目录。

### 群聊重设计样板

在同一服务打开 `/visual-pilot.html?view=groups`，切换示例群查看消息、引用回复和行内提及。打开 `/visual-pilot.html?view=groups&empty=1` 检查尚未建群的引导。刷新后恢复示例数据。此入口与下方原试点分开，范围及后续接线见[群聊设计](requirements/group-redesign.md)。

### 原试点

- 从「首次使用」写下草稿，再创建 Agent。前往引擎配置，导入示例或新建并测试配置，返回创建页完成绑定。
- 从左侧功能栏打开群聊、知识库、计划任务、资源库、浏览器或设备管理。项目设置在会话项目行的更多菜单中。按 Ctrl+K 或 ⌘K 可搜索页面。
- 中键点击会话、群聊或文档条目，或右键选择「在新标签打开」。右键点击标签标题可向四个方向分栏。拖动标签可以排序，也可放到拖动时出现的移窗区域。
- 查看独立窗口时，允许本地试点弹出窗口。右键点击标签标题选择「移出独立窗口」，在新窗口点击「显示导航」可再打开其他内容。要保留标签，先选择「移回主窗口」。直接关闭独立窗口会关闭该窗口内的所有标签。
- 从「全局设置」打开「Dashboard 预览」，演示口令为 `cwb-demo`。登录后可模拟断线、重新连接和登录过期，也可返回桌面试点。

试点覆盖范围、截图和原十五场景交互稿见[评审记录](archive/design/2026-12-12-workbench-review.md)。

## 运行已有 Electron 工作台

```sh
pnpm desktop:dev
```

如使用系统 Electron：

```sh
CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm desktop:dev
```

默认应用数据目录为系统 appData 下的 `cwb_workbench`，可用 `CWB_DESKTOP_DATA_DIR` 覆盖。
不要把旧版数据库当作新版初始化数据；本项目不迁移旧会话或同步原生 CLI 历史。
当前平台能力和实机证据见[发布流程与记录](release/README.md)。Linux 检查
通过不代表 macOS 或 Windows 已验收；Windows 引擎进程树确认停止目前不受支持。

## 交付构建

日常构建使用 `pnpm package:desktop`、`pnpm package:server` 或 `pnpm package:dashboard`。可用 `--platform linux-x64` 或 `--platform mac-arm64` 明确指定本机目标；跨平台矩阵及下载缓存见[发布指南](release/README.md)。以下为显式指定输入的模式。

```sh
pnpm package:server --target linux-x64 \
  --node /absolute/path/to/reviewed-node24 \
  --output-dir /absolute/path/to/new-server-package

pnpm package:dashboard --target linux-x64 \
  --node /absolute/path/to/reviewed-node24 \
  --output-dir /absolute/path/to/new-dashboard-package
```

构建需 Node/pnpm 开发环境和 GNU binutils（readelf）。`--node` 必须是受审的官方
Node 24.22.3 Linux x64 原始程序，先按固定 SHA256 验证，再执行私有副本；系统发行版
同版本 Node 不会自动视为兼容。获取基底与精确校验值见 [Server 打包说明](release/server.md)。

输出 `cwb-server`、`SHA256SUMS` 和 `manifest.json`，第三方声明保存在清单中。
目标目录必须全新，不覆盖已有文件/目录。Server 内置 Node、SQLite 和服务端 SDK，
运行时不需要源码或系统 Node；Codex/Claude 原生 CLI 与登录由用户准备，SSH 指纹
扫描和 Git 工作区分别需要系统 ssh-keyscan、Git。manifest 区分构建自动检查与独立
运行验收，不将 smoke 当作平台完整验证。复制该可执行文件即可运行，无需安装器。

```sh
pnpm package:server --plan
pnpm package:desktop --plan
pnpm package:dashboard --plan
```

Dashboard 输出对应的 `cwb-dashboard` 和同样两份辅助文件，内置 Node、完整工作台
和网关，连接已有 primary Server；运行时不需要源码或系统 Node，不包含执行引擎、
SQLite 或原生浏览器宿主。正式构建在私有目录重新编译 UI，并记录资源哈希及实际
依赖来源。构建细节见 [Dashboard 打包说明](release/dashboard.md)。

`--plan` 均不创建产物。Electron 的 Linux AppImage 正式构建已接通，完整命令与固定
输入见 [Electron 打包说明](release/desktop.md)；目标目录同样必须全新。CLI 首批目标为 Linux x64/macOS arm64；
Linux Server/Dashboard 单文件及 Electron AppImage 已完成，macOS CLI/DMG 分别验收。不默认增加公共云账号、自动更新
或远端自动重启。本机浏览器已关闭而独立 Server 解绑回执未知时，提示后允许退出
Electron，保留 Server 待核对记录与其他任务。

## 检查与文档

`pnpm test` 调用 `pnpm -r test`。Web 与 Server 会同时运行，两者各自默认使用可用逻辑核数的一半（向下取整，最少 1 个、最多 3 个测试进程），避免两个测试池争抢 CPU。定向复现时可显式覆盖，例如 `pnpm --filter @cwb/web exec vitest run --maxWorkers=1`。完整回归仍用根目录原命令。各包使用仓库统一的 Vitest 版本。

```sh
pnpm test
pnpm typecheck
pnpm format:check
pnpm design:check
pnpm docs:check
# 包含真实受审 Node 构建的交付回归
CWB_TEST_REVIEWED_NODE=/absolute/path/to/reviewed-node24 pnpm test:sea
```

界面改动先读 [DESIGN.md](../../DESIGN.md)。`pnpm design:check` 对比 `HEAD` 与工作区，包含未跟踪的前端源文件。用 Git 中已有的源码作基线，旧问题不阻塞提交。要复核整个分支已提交的改动，运行 `pnpm design:check --base <起点提交> --committed`。起点需在本地 Git 历史中可读。

检查整个产品界面时用 `pnpm design:check --all`。配合 `--staged` 可查暂存快照，配合 `--committed` 可查当前提交。全量模式逐份检查未改动文件，不抵扣历史问题。核对输出中的[逐项例外](../../scripts/design-exceptions.mjs)，检查每条用途及对应代码。重复相同的声明或把声明挪到其他选择器，都不能借用原例外。两个 HTML 入口、Electron 原生底色及动态几何须另行对照[全仓复验说明](requirements/UI23.md)。

运行 `git config --get core.hooksPath` 检查本地钩子。新克隆且未配置钩子时，运行 `git config core.hooksPath .githooks` 启用仓库的[提交前检查](../../.githooks/pre-commit)。其中 `pnpm design:check --staged` 只对比即将提交的内容，原有格式和类型检查仍检查工作区。用 `pnpm test:ci` 验证检查脚本。

[检查脚本](../../scripts/check-design.mjs)覆盖 `apps/web/src` 的生产源码和共用的 `apps/web/tailwind.css`，按文件、改动位置和[规则](../../scripts/design-rules.mjs)识别新增问题。删除旧问题不会增加其他文件的可用额度。移动或大幅重写遗留代码时，原样式可能被视为新增，迁移时请一并清理。

检查范围包括颜色字面量、任意像素值、绕过组件库的原生控件、常见的控件外观覆盖、新增全局样式及 CSS 模块文件头。允许在 `tokens.css` 集中声明变量，在 `components/ui` 内封装原生控件。评审仍须核对动态拼接的样式、组件语义、例外原因、浮层继承和面向用户的文案。遇到缺失的 variant，先向用户确认。
