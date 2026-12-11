# Electron 桌面检查点

2026-11-10：新增 `apps/desktop`，独立于旧 Bridge 与 Demo。首个检查点 `8e2e71d` 验证桌面宿主、进程边界与 IPC；随后接入独立的真实 React/shadcn 工作区，应用 URL 为 `cwb://workbench/index.html`，映射 Web 构建的 desktop.html。旧 Bridge 与 Demo 保留各自入口。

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
pnpm --filter @cwb/web build
pnpm --filter @cwb/desktop build
CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm --filter @cwb/desktop dev
```

也可直接执行 `CWB_ELECTRON_EXECUTABLE=/usr/bin/electron pnpm desktop:dev`，会先构建服务、契约、Web 和桌面宿主。

开发启动脚本从系统 Node 下运行，将当前 Node 绝对路径通过 `CWB_NODE_EXECUTABLE` 显式传给宿主。直接启动 Electron 时也必须指定该变量；应使用与工作区原生依赖安装时兼容的系统 Node。系统 Electron 可通过 CWB_ELECTRON_EXECUTABLE 显式选择；否则使用锁定的 electron npm 依赖。当前环境为减少下载复用了系统 Electron，npm 包只安装了类型；需要使用 npm 二进制时先完成 Electron 自身的二进制安装。

开发脚本会先使用实际选中的 Node 打开并关闭内存 SQLite，确认原生模块可加载；不打开应用数据库。
项目统一使用 Node 24（ABI 137），切换 Node 后先运行 `pnpm install --frozen-lockfile`
及 `pnpm rebuild better-sqlite3`，并将 `CWB_NODE_EXECUTABLE` 指向 Node 24 的绝对路径。检查失败会在打开 Electron
前返回固定诊断，避免窗口只显示泛化的服务启动失败；不会自动重建原生依赖或修改用户数据。

默认 Electron userData/profile 位于 `app.getPath("appData")/cwb_workbench`，目录名不含空格；
显示名称与窗口标题仍为 `CWB Workbench`。Linux 通常对应 `$XDG_CONFIG_HOME/cwb_workbench`
（未设置时为 `~/.config/cwb_workbench`），macOS 对应 `~/Library/Application Support/cwb_workbench`，
Windows 对应 `%APPDATA%/cwb_workbench`。初始化在 single-instance 锁之前完成，新建目录模式为
0700（Windows 权限遵循系统 ACL）；不读取、搬动或兼容旧的 `CWB Workbench` 数据目录。

2026-11-13 的默认路径修改检查点为 `47cb08f`。主 Agent 用生产启动前缀和实际 Electron，
在隔离临时 HOME/XDG 中独立确认默认目录、显式覆盖、显示名称及目录 0700；没有启动服务
或读取用户旧目录。Linux 实测通过，其他平台路径按 Electron appData 解析，安装包仍待验收。

QA 可设置 `CWB_DESKTOP_DATA_DIR=/tmp/独立测试目录`，同时隔离 Electron userData/profile/single-instance 锁与 runtime 数据。不要对测试使用真实用户 profile。测试 CDP 端口仅由开发启动参数显式开启；生产代码不默认开启调试端口或禁用 Chromium sandbox。

这是开发运行方案，不是已完成打包交付。发布安装包必须随应用提供独立 Node/服务产物及匹配 ABI 的原生依赖，或另外验证 utilityProcess 构建策略；尚未承诺终端用户无需安装系统 Node。

## 生命周期

关闭窗口最小化，不停止执行。显式退出显示确认；有活动执行时先请求服务取消并等待 owned 服务正常退出，失败保留应用并提示，不能把停止请求发出当作成功。服务已异常断开时退出提示说明未完成状态需下次核对。退出请求并发去重；macOS 基础编辑菜单保留复制/粘贴/撤销快捷键。

启动失败仅回滚本次创建的服务子进程，通过有界等待确认退出；超时可在回滚阶段升级停止信号，不接管或强杀其他既有进程。

## 证据

首批 9 项测试覆盖 main-frame/输入/目录授权边界、退出去重与失败重试、真实外部 Node fixture 进程的 IPC 就绪、SSE 转发、中断失败传播和启动回滚。宿主、preload 与服务构建通过。真实 Electron QA 与真实工作区界面另行记录，不以 Node/jsdom 测试代替桌面验收。

## 真实工作区

- shadcn Button/Input/Textarea/Label/Badge 来自官方 registry，来源与 MIT 文本保存在 `apps/web/src/workbench/components`；`apps/web/components.json` 记录后续生成配置。Tailwind 仅由 desktop 入口引入；旧 Bridge/Demo 构建仍使用自己的 CSS。
- UI 分为 Agent/会话导航、消息区与待处理请求/执行动态；支持浅深主题、中文显示名称、会话标题、原生目录选择、真实提交/流输出、取消、未知状态核对与原生结构化回答。
- Agent 引擎及会话 Agent 不提供变更入口。UI 支持本机 Codex/Claude，按执行设备的可用状态创建固定引擎 Agent，按引擎筛选连接配置；不展示可点击的假 SSH 或不支持的引擎能力。
- 原生审批当前只展示可用的本次允许、拒绝、取消；不把 acceptForSession 错标为仅一轮授权。全局授权页已接通，更长期授权与撤销管理仍待后续实现。请求的工作目录、写入目录与网络目标按可读范围显示。
- `WorkbenchClient` 用生命周期 generation 防止 StrictMode/卸载后的旧请求写回；先订阅再读取 snapshot，按持久化 sequence 合并，历史 delta 不重复追加。同 Agent 的未知执行跨会话禁发，右侧可核对该 Agent 的未完成执行。
- 发送遵守中文 IME 确认与 Shift+Enter；服务确认前继续输入的新草稿不会被旧提交清空。流式输出仅在用户接近底部时跟随滚动。

验证：完整 Web 50 项（含新 8 项）、桌面 9 项、相关服务 16 项通过；三入口 Web 与桌面构建通过。主 Agent 在系统 Electron 44、临时隔离 profile 与真实显示环境独立验证了安全隔离、中文 Agent 创建、原生文件夹选择、中文会话、UI 发送真实 Codex 后得到固定标记 completed/pending0，以及 UI 取消一项真实原生执行后得到 cancelled/pending0/healthy。没有修改用户模型/供应商凭据。

初次扫描发现消息区域角色与装饰字形待核对，已补 region 角色并替换为 SVG；主 Agent 对稳定状态的浅深主题最终复查均为 0 个违规、0 个待判断项。窗口 close 后应用与服务仍存活已验证；当前 Wayfire 环境尚未证实实际最小化状态，不能把标准 minimize 调用当作跨平台手工验收。主 Agent 也通过了同 profile 重启后名称/标题/终态保留，以及确认原生退出对话框后 launcher 退出 0、runtime.lock 释放的正常退出。该首版验收时真实原生审批尚未触发，后续 Claude 原生审批证据见下文。

## Claude 与多引擎桌面检查点

2026-11-11：桌面窄接口 `dcf7b12`、多引擎界面 `b184973` 与参数块命名区域修复
`7156d44` 已完成。可创建固定 Codex/Claude 引擎的 Agent、管理各自配置及显式导入；
Claude 的审批、多选及自由文本问题、取消与串行排队已接通。初始化导入后应用自主维护，
Claude 沿用用户已确认的原生 API Key 直连，不增加内部转发。

新建 Agent 根据 snapshot.engines 选择可用引擎；已存在但不可用的引擎不影响服务启动，
其文件和配置仍可编辑。可通过 `CWB_CODEX_EXECUTABLE` / `CWB_CLAUDE_EXECUTABLE`
显式指定绝对可执行路径，空值/相对值不会静默忽略。Claude 的插话与原生终态核对不显示
为可执行操作，未知结果继续保留。

主 Agent 独立通过真实 Electron → 服务 → Claude CLI → 回环模型验收，覆盖原生文件/
目录选择、配置来源冲突、同引擎绑定、Key 替换、冻结提示词而不注入 Memory、多题数组
答案、脱敏授权展示与原始 Write 参数、取消后执行排队项、切目录和重启后同原生身份。
仅 Claude 可用的重启环境仍能续聊，缺失 Codex 的 Agent 文档可实际保存。

完整 Web 95 项、桌面 26 项测试及构建通过；实机参数语义修复另通过 11 项相关回归。
最终浅色问答与深色待审批 axe 均 0 violations / 0 incomplete，两次原生确认退出码 0
且锁释放，owned 临时服务/profile/目录已清理。详细范围和截图见
[多引擎配置桌面验收](engine-configuration.md#claude-桌面接入与独立验收)。这不代替 macOS
账户/钥匙串隔离或安装包人工验收。Windows 可靠进程树退出仍未支持，生产服务将 Codex
和 Claude 均报告为不可用，不接受真实执行；配置和既有会话仍可浏览。

## 独立验收截图

2026-11-10，系统 Electron 44、Node 22.23.4。原生控件自动化使用独立临时 profile，并在 Linux/Wayfire 下选择 X11/GTK 后端；应用保留 sandbox 与 contextIsolation。测试目录、令牌和 owned 服务在确认正常退出后已清理。

截图来自真实 Electron 会话，包含已完成的模型回复和已取消的原生调用。目录选择经过原生选择器授权；未用前端模拟替代。稳定主题下的最终 axe WCAG 2A/2AA 扫描为 0 个违规、0 个待判断项；主题动画中间色不作为稳定状态的对比度结论。

![浅色真实工作台](../../../../assets/desktop-workbench-light.png)

![深色真实工作台](../../../../assets/desktop-workbench-dark.png)

## 资源库与 Agent 资源选择

中央资源库及 Agent 配置已接通真实 Skill/MCP 登记与显式选择。Skill 通过独立原生目录
选择授权引用来源，Markdown 安全预览与缺源修复不执行脚本；MCP 私密字段不回填。
版本冲突保留草稿，未知保存先读回核对。两引擎正文/脚本/工具调用、活动轮固定与排队更新、
重启后原生身份和历史保持均经独立 Electron 验收。Web 105、desktop 30 项回归通过，
测试实例正常退出并清理。支持字段、可访问性范围与截图见[资源库实现](resource-library.md)。

## 设备与远端工作区

设备中央页已接通真实 SSH 登记/指纹确认、显式启停与连接，以及设备所属配置/固定
Agent/目录/会话执行。只读轮询和未知结果保护不承担执行业务。原生仅断开退出只在本机
已确认停止时出现，重启保留待核对证据。真实 Electron 双引擎、目录连续会话、串行队列、
丢回执和退出恢复的验收及截图见[设备桌面链路](remote-desktop.md)。远端资源库、Agent
资源选择及知识库界面也已完成，见[远端资源库与知识库](remote-libraries.md)；cron 批次恢复
和安装包人工验收仍未完成。
