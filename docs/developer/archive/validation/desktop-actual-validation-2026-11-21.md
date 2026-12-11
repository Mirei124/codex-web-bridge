# 真实 Electron 应用验收（2026-11-21）

本记录补充 R1–R7 的 fixture/unit 验证，使用真实 Electron、preload IPC、应用自有
Server、SQLite 与本机 Codex CLI。源码起点 `e57b8e2`；本次发现并修复的问题为
`77302f0`。未打包或验收发行安装包。

## 环境与启动

- Node **24.22.3**，仓库 Electron **45.2.3**，原生 agent-browser **0.38.2**。
- 独立数据目录 `/tmp/cwb-actual-e2e/profile`，原生目录选择器选取的项目目录
  `/tmp/cwb-actual-e2e/workspace`；会话实际默认 cwd 为该 profile 内的
  `runtime-owned-v1/workspace`。两者均为本次新建的隔离 Git 仓库。
- 系统 Electron **44.11.2** 在原生 Wayland 启动后发生 SIGSEGV（139），关闭 GPU
  仍复现；显式 X11 可运行。后续完整验收使用仓库 Electron 45.2.3 + XWayland，
  未关闭沙箱。不能据此宣称原生 Wayland 路径通过。
- 开发构建运行 `pnpm build:desktop`；随后使用已构建开发入口：

```sh
CWB_DESKTOP_DATA_DIR=/tmp/cwb-actual-e2e/profile \
CWB_NODE_EXECUTABLE=/usr/bin/node \
CWB_AGENT_BROWSER_EXECUTABLE=/absolute/path/to/agent-browser-linux-x64 \
node apps/desktop/scripts/dev.mjs --remote-debugging-port=9338 --ozone-platform=x11
```

浏览器变量需指向原生 0.38.2 二进制，不能是 pnpm shell wrapper。省略该开发覆盖
时浏览器页按设计显示只读/提供者不可用；显式指定后重新启动，获得本机浏览器能力。
CDP 仅为本次测试的 loopback 端口，结束后已关闭。

## 发现与修复

初次真实 UI 显示“本机服务已连接”同时操作断线，创建入口禁用；main 日志出现
`Untrusted desktop sender`。`trustedFrame` 要求 URL 完全等于
`cwb://workbench/index.html`，而实际路由立即进入 `#/welcome`，导致全部 IPC 被拒。

修复仅忽略 URL 的 fragment，仍逐字匹配 fragment 前的完整应用地址；不进行 URL
规范化。query、其他 host/path、子 frame 和错误 sender 继续拒绝。增加七个断言，
包含路由允许与拒绝边界。真实修复版本可跨全部下列路由操作和退出。

回归：Desktop **213/213**、workbench-host **10/10**，提交 hook 全仓
`format:check` 与 `typecheck` 通过。自审确认未扩大源、路径或 sender 信任边界。

## 实际操作结果

| 范围              | 操作及可观察结果                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 启动              | 真实 ownedServer 就绪；首页项目/Agent 创建入口可用                                                                                                                               |
| 项目              | UI 创建名称/分组，真实原生目录选择器选择隔离目录；保存改名后导航显示新名称                                                                                                       |
| Agent             | 创建固定 Codex Agent；保存提示词与 Memory，跨页重读仍一致                                                                                                                        |
| 引擎配置          | UI 创建无认证的本地 Responses 配置、绑定 Agent；编辑推理档位并保存                                                                                                               |
| 真实执行通路      | UI 发送 → 真实 Codex CLI → 本地受控 Responses → 持久化完成状态与助手消息 `CWB_REAL_CLI_LOCAL_PROVIDER_OK`                                                                        |
| 执行失败门禁      | 自定义模型未选推理档位时明确失败“模型不在引擎目录中”；显式选择 low 后完成，无假成功                                                                                              |
| 会话              | 首消息创建会话、手动改名；未发送草稿跨知识/资源页面和 hash 前后导航保留                                                                                                          |
| 知识库            | 新建 Markdown 文档；Server 重启后列表和正文仍存在                                                                                                                                |
| 资源库            | Skills/MCP 列表正常；选中现有 Skill 可读取元数据和原目录正文，未改写原目录                                                                                                       |
| 文件/Git          | 实际 cwd 内新建文件、提交基线后追加内容；UI 显示正文、修改状态、原始字节 diff 的新增行和实际基线提交历史                                                                         |
| 计划任务          | 页面、会话选项与创建表单正常；仅录入草稿，未提交周期计划                                                                                                                         |
| 群聊              | 列表空状态、创建表单和本地成员正常；群名草稿跨默认设置页保留，未发送群聊执行                                                                                                     |
| 默认设置          | 保存已有隔离默认值并只读核对                                                                                                                                                     |
| 设备/授权         | 真实页面及无远端/无待处理请求空状态正常；未连接用户远端                                                                                                                          |
| 动态路由          | 上述页面均由生产构建经 `cwb://` scheme 加载；无空白页或 renderer console/uncaught error 记录                                                                                     |
| 外观              | 真实 Electron 群聊浅/深桌面图及 360×800 深色图已查看；窄屏 document scrollWidth=innerWidth=360，无横向溢出                                                                       |
| 本机浏览器        | 手动浏览创建真实原生 WebContentsView，地址栏导航本地 HTML；OS 合成截图显示 `Native browser verified`，Wayfire 原生鼠标命中网页按钮，文字变 `Clicked OK`；UI 结束手动浏览确认成功 |
| 严格 stop/restart | UI 停止自有 Server 后显示“已确认停止”，旧 PID 202650 消失，CDP 仅余工作台；再经 UI 启动，新 PID 203503 且显示“已连接”，项目/Agent/会话/知识仍在                                  |
| 最终退出          | 工作台退出按钮 → 原生确认框 Tab/Enter；Electron exit 0；PID 202446/202650/203503 均不存在，runtime.lock 删除，9338/43439 无监听；原生输入会话 stop errors=[]                     |

本地受控 provider 记录到真实 `POST /v1/responses`，model=`gpt-5.3-codex`，
并返回固定文本；这验证完整执行传输与持久化通路，不验证外部模型推理、真实工具调用、
授权请求或付费 API 能力。首次自动标题未更新，界面保留明确提示，手动改名成功。

## 边界与证据

本机原生配置/auth 导入尝试被自动审批拒绝，理由为用户只授权实际测试，未明确授权
敏感认证材料；该导入没有执行，未读取或输出 auth 内容，也未绕过拒绝。真实外部模型
验证仍需要明确授权。未修改原生 Codex/Claude 配置、用户默认 profile、既有服务或三个
用户未跟踪参考文件。

未验证：外部模型/Claude 执行、SSH 远端、真实 cron 触发、多成员群聊执行、Agent
自动浏览器工具/人工接管任务恢复、完整原生视图遮挡/输入隔离矩阵、发行包和原生 Wayland。

本机证据目录 `/tmp/cwb-actual-e2e/`（临时文件，不保证跨机器或系统清理后保留）：

- `git-light.png`：真实完成消息、跨页草稿和 Git 修改状态。
- `file-dark.png`、`git-diff-dark.png`：实际文件正文与新增行 diff。
- `groups-light.png`、`groups-dark.png`、`groups-narrow-dark.png`：真实外观与群聊草稿。
- `native-browser-os.png`：完整 OS 合成图，原生网页按钮已变 `Clicked OK`；未加入仓库，
  因桌面背景包含用户其它窗口。
- `provider-log.jsonl`：仅记录方法、路径、模型、input 数和工具名称，不记录凭据或提示正文。

部分自动等待曾因匹配旧 ref、隐藏控件或错误状态文本超时；重新取快照和语义定位后，
以上通过项均以实际内容/状态或进程证据确认，未把等待超时当成功。

## 明确授权后的真实账号补验

用户随后明确允许导入现有认证文件进行测试。本次审批通过后，复用上文任务独立
`/tmp/cwb-actual-e2e/profile`，经真实 Electron 的“授权使用建议配置文件 / 认证文件”
→ 预览 → 确认导入完成；未复制删字段认证文件绕过产品校验。

首次预览发现正常原生配置已新增字段，旧解析器拒绝导入。`653ce54` 修复：

- `approvals_reviewer`、`service_tier`、`notice`、`desktop`、`marketplaces` 作为
  明确排除的 CLI/UI 设置展示，不执行或导入其中内容。
- 当前原生认证的 `oauth_provenance` 与 `login_owner_id` 先验证已知结构；只接收
  官方 `https://auth.openai.com` 来源和受限字符串，未知字段/来源继续拒绝。
  两项不持久化，不参与外部 access token 调用，也不启用刷新。
- 语义依据为上游 [TokenData 定义](https://github.com/openai/codex/blob/main/codex-rs/login/src/token_data.rs)：
  前者记录 refresh token 的 OAuth authority，后者标识一次完成的原生登录。
  新增回归覆盖正常导入、不持久化、错误来源/结构及未知字段拒绝。

Server **402/402**、全仓 `format:check` / `typecheck`、`pnpm build:desktop` 通过。
自审确认未放宽未知安全字段、认证混用、过期、账号一致性或固定官方调用地址检查。

真实操作结果：

| 检查           | 结果                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 导入与绑定     | 预览识别 ChatGPT 登录；确认后绑定隔离 Agent，使用原生模型 `gpt-6.1-sol`、实际推理 `low`                                                                                   |
| 外部调用       | UI 仅发送一轮“请仅回复 CWB_REAL_ACCOUNT_OK，不使用工具。”；真实 Codex 返回 `CWB_REAL_ACCOUNT_OK`，显示已完成，工具 0 项                                                   |
| 持久化         | 页面刷新后用户/助手消息仍在；SQLite 执行 `0b58eea8-6ae0-465b-bbed-8bf4d80f42a2` 为 `completed`，`attempts=1`，`output=CWB_REAL_ACCOUNT_OK`，`resolvedReasoningEffort=low` |
| 退出           | UI 退出并确认原生对话框，Electron exit 0；ownedServer PID 222400 消失、runtime.lock 删除、9338 无监听；agent-browser 关闭，原生输入会话 `errors=[]`                       |
| 原生与临时认证 | 原生 config/auth 前后私有摘要一致；退出后仅删除任务独立 profile 中含导入 token 的 managed store，证据目录再扫描 token 匹配 0；未改原生登录                                |

安全本机证据：`/tmp/cwb-actual-e2e/real-account-completed.png`（已查看，只有测试工作台）
与 `real-account-result.json`（模型、结果、执行 ID 及清理布尔状态）。SQLite 保留非敏感
消息/执行记录；临时 profile 的连接配置已清除，后续执行需重新显式导入。

本补验取代上文“真实外部模型仍需要明确授权”的当前限制；此前审批拒绝记录仍保留。
仅证明本次 Codex 真实账号单轮执行，不代表 Claude、工具调用、自动标题、所有模型、
发行包或原生 Wayland 已通过。自动标题仍显示“自动名称未更新，可手动改名”。

## 真实工具与新版自动标题补验

本次仍使用任务独立 profile，经正常 UI 授权、预览、确认重新导入现有 Codex 登录。
真实首聊只读 `readonly-probe.txt`：轨迹记录一次 Command
`/usr/bin/zsh -lc 'cat readonly-probe.txt'` 已完成，输出与独立文件
`CWB_TOOL_READ_20261121` 一致，非仅依据助手声称完成。

自动标题未更新的原因是本机 CLI 已为 0.169.0，而受验门禁仅允许 0.168.0。
更新前使用真实 0.169.0 app-server、独立无凭据 HOME/cwd 与 loopback 受控模型验证：
两次请求工具目录均为空；模型强制返回 `exec_command` 后收到 unsupported 结果，
未创建 canary 文件。独立 Git 祖先 AGENTS 正负对照：去掉
`project_doc_max_bytes=0` 时 canary 入模型输入，保留时未入。随后仅将精确
0.169.0 加入门禁；未知版本、补丁后缀和非标题 client identity 继续拒绝。
Codex adapter 回归 33 passed、2 opt-in skipped；开发 Desktop 构建通过。

严格 UI stop 确认旧 owned Server 结束、lock 移除后 restart，真实账号新首聊回复成功，
独立标题调用实际将界面和侧栏更新为“只读文件验证的作用”。
安全证据 `/tmp/cwb-actual-e2e/real-tool-completed.png`、`real-title-applied.png`、
`title-0169-baseline-result.json`、`title-0169-probe-result.json`。

人工优先补验：真实 UI 将上述会话改名为“人工验收名称”，第二轮真实账号返回
`CWB_MANUAL_TITLE_OK`，已完成后标题保持人工名称。

## Claude 静态 Bearer 与完整模型 ID

用户明确提供 `claude-fable-5[1m]`；正常原生 settings 的 model 与此完全相同。
旧解析器因不支持 `[1m]`、静态 Bearer 及 `modelSettings` 而拒绝；未猜默认模型、
未截断模型或将 token 转换成 API Key。新增明确 `bearer` 类型，贯穿安全存储、
HTTP/IPC 输入验证、UI、原生 environment 与已知凭据脱敏。仅允许精确原生 `[1m]`
后缀；模型参数明确列在“不会导入”，不执行原生 hooks/plugins。双认证混用、OAuth、
其它未知字段/后缀仍拒绝。

依据 [Claude 官方环境变量](https://code.claude.com/docs/en/env-vars)：
`ANTHROPIC_AUTH_TOKEN` 使用 `Authorization: Bearer`；`ANTHROPIC_API_KEY` 使用
`X-Api-Key`。[模型配置](https://code.claude.com/docs/en/model-config)说明原生 `[1m]`
标记。原生 SDK loopback 已实测两种头互斥、历史/cwd 恢复、隔离与严格取消；
含环境隔离/脱敏回归 Claude 21 passed，Server 引擎配置 28、Web 相关 24、
workbench-host 10 passed，全仓 typecheck 和开发 Desktop build 通过。

真实 UI 正常预览、确认导入后，新建固定 Claude Agent，单次真实请求返回测试文件标记
`CWB_TOOL_READ_20261121` 并完成，独立自动标题应用“读取 readonly-probe.txt 并返回原文”。
截图 `real-claude-completed.png`。本次静态 Bearer 经用户已配置接口调用；不代表官方
Anthropic 账号、OAuth 或所有模型通过。真实轨迹有 Glob/Read，但旧成功结果投影要求
`is_error: false`，原生成功 `tool_result` 实际省略该可选字段，界面显示 unknown；
该缺陷另作检查点修复，不把模型返回文本当作工具完成证明。

本轮发送曾被自动审批拒绝（文件原文外发范围未明确）；只读断言证明文件是本轮创建、
严格等于 23 字节固定测试标记后，以同一正常 UI 操作申请重审通过，未绕过拒绝。

### 原生 Claude 工具成功回执

实际独立 Claude native JSONL 只读取结构元信息，确认两个 `tool_result` 均有结果正文，
且均省略 `is_error`。依照[官方 tool_result 协议](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls)，
此字段可选，工具失败时置 true。共享结果分类器用于轨迹与工具完成通知：false/缺失为
completed、true 为 failed、其它非法值为 unknown；未收到结果的工具仍 unknown。
新增覆盖缺失/false/true/null/字符串，以及真实 SDK child fixture 省略成功标记的回归。
Claude 24 passed、2 未启用 native opt-in skipped，Desktop build 通过。

严格停止旧 Server 后重新启动，在同一真实 Claude 会话只再执行一次单文件 Read。
第二轮已完成，实际工具轨迹 `Read · 完成`，观察区间 33 ms，返回相同测试标记；
旧回合 unknown 记录没有回填。截图 `real-claude-read-completed.png`。

## 发行包生产图修复

当前源码首次 Dashboard 打包在闭合资产 graph 的重复边门禁失败。私有生产 Vite
manifest 实证 `dashboard.html.dynamicImports` 两次列出 projects/page；原因是
ProjectEditor/ProjectPage 分别写了同一模块的 dynamic import。合并为一个共享 loader，
保留各组件 lazy 路由、按需加载及全部资产拒绝门禁。新私有生产构建重复边为 0，
未经修改的 `readDashboardBundle` 接收闭合 30 文件图；未采用手改 manifest 或放宽校验。

当前最终源码包在 `/tmp/cwb-remaining-release/final-server` 与 `final-dashboard` 重新构建，
未覆盖中间产物。Node archive/binary 与仓库固定官方 SHA256 完全匹配，原 ABI/ELF、
licenses、生产 UI provenance 和 no-clobber 检查均保留。

真实干净 Debian 12 非 root 容器：无网络、只读 rootfs、只有 `/tmp` 可写，不挂载源码、
node_modules 或登录。Server primary SQLite/health ready；Dashboard 临时密码登录、
session、入口 HTML 及 29 个 JS/CSS 资源全部 HTTP200；SIGTERM 后 gateway exit0，
原 primary 仍 ready；按原 instanceId 显式 stop 后 status=stopped。证据
`/tmp/cwb-remaining-release/qa-debian12.log` 不含 token 或临时密码。

Server binary SHA256 `0b5b0e5ea3e91257af48ad94b58647e7012005885442fd9ff87302d8e891741e`，
manifest SHA256 `9b360b9ef2847b848bcaf29a44089cea8dc00ccf4688bfa925670db881b59114`；
原 notices SHA256 不变。Desktop reviewed Server 输入仅在上述独立验收后刷新。
Dashboard SHA256 `9e193d7e4ebc1cd196ae4f9adf1a47acce792510f6c7dd64a32766477d9737b0`。

AppImage 首次实际构建进一步发现 Desktop 的 build-only graph 适配器缺陷：仅将
`desktop.html` 根 key 改为 `dashboard.html`，却遗漏路由块对 `desktop.html` 的循环
回引。真实 Desktop manifest 证实此图；新增小模块同时重命名精确入口身份与
imports/dynamicImports 的精确引用，资产路径/字节保持原样，冲突 alias 拒绝。
缺失边、重复边、未知字段和非法资源路径不删除，继续交原验证器拒绝。
实际固定 Server/helper 资源构建及适配器回归 3/3 passed、无 skip，包含私有输入隔离、
完整 provenance/hash 与权限检查。

## 最终 AppImage 实包验收与清理

当前源正式 AppImage 五文件包生成于 `/tmp/cwb-remaining-release/final-desktop`，
SHA256 `9733948c98e187759ffa8bc202af3da4967d390bc8274aec31c22db6bf9bca49`。
Electron 45.2.3、agent-browser 0.38.2、appimagetool/runtime 与完整源快照均通过固定
hash 门禁；manifest/原 notices/provenance 保留。未对外发布，不含本轮认证或应用数据。

本机无 FUSE 设备，使用正式支持的 `--appimage-extract-and-run --ozone-platform=x11`，
全新 `/tmp/cwb-remaining-release/appimage-profile`，没有 Node/helper/UI 开发覆盖、
没有禁用沙箱。真实 renderer 命令含 `--enable-sandbox`；owned Server PID 246606
实际来自提取包 `resources/app/bin/cwb-server`，并连接完整工作台。UI 创建无认证 Agent
通过；手动浏览创建 about:blank 及 presenter 原生 targets，正常结束后显示“手动浏览已结束”。
本轮页面仍有“网页已暂时隐藏”提示，仅确认原生 targets 的创建与会话释放，不声称
新包通过完整原生呈现/输入矩阵或 Agent 自动浏览工具验收。

工作台“退出”→原生确认后 AppImage 返回 0，PID 246382/246384/246606 均不存在，
owned lock 删除、9339 拒绝连接；原生输入 stop `errors=[]`。上游 extract-and-run
保留提取缓存，本轮在核对 UID、内嵌 Server 固定 hash 与无进程占用后显式删除该精确
任务缓存，没有把它记为自动清理。

开发验证 Electron 也通过正常退出确认返回 0；其临时导入配置已删除，证据目录按
已知 token 扫描匹配 0，未写原生 Codex/Claude 配置或登录。三个用户未跟踪文件保留。
机器可读证据：`/tmp/cwb-actual-e2e/remaining-runtime-results.json` 与
`/tmp/cwb-remaining-release/cleanup-result.json`；当前实包截图
`/tmp/cwb-remaining-release/appimage-workbench.png` 已查看。

本轮完成 Codex/Claude 真实工具、两引擎自动标题、人工标题优先、当前 Linux SEA 与
本机 AppImage X11 extract-and-run 启停。原生 Wayland、FUSE 挂载、macOS/DMG、
跨发行版完整图形矩阵和完整浏览器人工接管/输入隔离矩阵仍未在本轮验证。
