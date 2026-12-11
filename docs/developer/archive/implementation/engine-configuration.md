# 应用自有引擎配置

依据 [2026-11-10 产品决定](../product/decisions-2026-11-10.md)：初始化允许导入已有原生配置，
之后由应用自主维护，覆盖 cc-switch 必须复用约束。旧版应用数据无需兼容，不迁移旧会话；
不删除或持续修改原生 CLI 文件。Codex/Claude 的本机服务与桌面配置已接通，Claude 桌面
验收见文末。各引擎的认证及控制能力分别验证，不共用能力声明。

2026-11-12更新：已增加Codex ChatGPT登录文件导入与显式重新导入，失效后提醒用户原生登录，
不实现自动刷新。最新实现和验收见[ChatGPT登录导入](chatgpt-auth-import.md)；下文首阶段
“OAuth不支持”描述保留为历史检查点，不代表当前ChatGPT支持范围。Keyring等其他来源仍未接通。

## 检查点：受控导入与私密存储

服务端 feature 位于 `apps/server/src/runtime/engine-configuration`，使用固定版本
`smol-toml` 解析 TOML，不复制 cc-switch 算法、不引入 Rust。构造服务或读取已保存配置时
不会检查原生目录；只有显式预览请求才读取指定的常规 UTF-8 配置/认证文件。

Codex 导入顶层选中的单个 Responses 供应商、模型与推理档位。支持进程环境变量 `env_key`
的一次性密钥导入、内联 Bearer，以及原生文件中的官方 API Key；环境缺失明确不可确认。
无认证配置保留为无认证。选中 profile、OAuth、Keyring、认证命令及未支持的路由/模型字段
阻止确认，不能默认为可执行。此为阶段支持范围，后续认证和更多原生格式仍需接入。

执行策略、提示词、hooks、MCP、Skills 等明确排除并在预览说明；资源启用仍遵循应用自身
配置。其他供应商定义不自动导入。不能将不支持的连接字段排除后导入另一个默认路由。

预览只返回非秘密元数据、认证状态、排除说明与问题，临时确认 ID 有效期五分钟。
确认重新读取来源及所引用的环境凭据，比对私有指纹；预览后发生变化返回 409，需重新预览。
确认后不再跟踪来源。来源解析错误不回显原始行、凭据、完整 URL 或字段值。

配置权威是应用目录中私密原子 JSON 文档，包含配置版本及确认 receipt，不向 SQLite、事件
或公开 snapshot 复制密钥。Linux/macOS 目录 0700、文件 0600；复用共享文件 IO 的内容哈希
复查、同目录临时文件和原子替换。读取严格校验整个私密文档，损坏或权限异常时明确报错，
不自动重建覆盖。与非合作外部编辑器之间的极小 CAS 竞态限制仍见共享 Markdown IO 说明。
确认 receipt 与内容同文件提交，重复确认和重启后的确认只读返回同一结果。

首个代码检查点 `cfd8c3c`：配置回归 5/5、server 构建及全仓格式/类型检查通过。

## 独立验证

主 Agent 的 `/tmp/cwb-owned-config-smoke.mts` 使用显式临时配置、环境和应用目录，
不读取用户原生凭据、不调用外部模型。已验证：预览/确认/重启读回、重复确认幂等、原生
文件不变、私密权限、来源/凭据变化 409、非法 TOML 与公开结果脱敏、不支持的路由和 OAuth
明确阻止、拒绝符号链接。临时数据已清理。

稳定 native provider ID 下的真实 Codex 回环 Responses 探针另见
[引擎能力记录](engine-capabilities.md)：冷进程恢复同一 native ID、切换路由/密钥、原生历史
保留已通过；它不代表本配置模块已经接入执行层，也不证明不同真实供应商接受加密推理内容。

## 配置管理与服务端执行接入

配置管理检查点 `4191192` 提供手动创建、带 expectedRevision 的版本编辑和删除保护。
`dbecef1` 补充编辑省略地址时保留完整原路径；根独立文件验收确认自定义路径不被猜写成`/v1`。
省略认证字段保留旧密钥，修改产生新版本；相同创建意图重试只读返回，ID/内容不匹配返回409。
删除移除对应的私密版本和密钥，保留无秘密身份 tombstone；旧导入确认返回410，不复活配置。

执行接入检查点`7d2df3b`：服务端71、共享客户端2、Codex适配器15、核心15、存储14，
合计117项相关测试通过，3个显式opt-in跳过；各后端包构建、全仓格式/类型检查通过。

服务端接口：

- `GET /engine-configurations`：非秘密配置摘要。
- `POST /engine-configurations/codex/import-preview`：`{configPath,authPath?}`。
- `POST /engine-configurations/codex/import-confirm`：`{previewId}`。
- `POST /engine-configurations/codex`：创建，接收UUID、name/model/baseUrl、认证和可选推理档位。
- `POST /engine-configurations/codex/:id`：expectedRevision及新字段；认证或baseUrl省略表示保留。
- `DELETE /engine-configurations/codex/:id`：被Agent选择或未完成执行引用时409。
- `GET/POST /agents/:id/engine-configuration`：读取/设置显式选择，POST为`{configurationId}`，null表示解绑。

首次实际开始执行时持久化配置`{id,revision}`，排队期间的变更在开始时生效；活动回合和安全
重试继续原版本。密钥不进入该引用、SQLite或公开事件。未选择配置时在提交前拒绝；默认档位无法解析时在模型回合前明确失败并要求手选。

每Agent使用固定`codex-homes/<agentId>`，与供应商无关，不继承原生CODEX_HOME/SQLite/auth
控制变量，不改普通Git/SSH工具环境。启动前写受控原生config，密钥只通过进程环境传入并从
模型工具的shell环境排除。固定custom原生provider ID；模型与明确推理档位通过原生请求显式传递。
只读核对使用原执行配置和同一应用历史目录，不改当前运行配置，不恢复到原生用户目录。

错误、分块输出、最终输出、待授权参数及只读核对结果按执行固定密钥脱敏。保持原生未知结果
及安全重试分类，不用脱敏掩盖失败或伪造成功。新初始化标记在已有旧版应用记录时拒绝启动，
明确要求新数据目录；不静默迁移、删除旧记录或fork历史。

2026-11-11 已确认[未指定档位的正式规则](../product/decisions-2026-11-11.md)：使用引擎模型目录的
对应默认值，未知模型要求手动选择；模型请求前保存解析值到`resolvedReasoningEffort`，安全重试复用。
原生模型目录按精确model/id匹配并处理分页，不擅自选替代模型或硬编码medium；实际turn显式传档位。
此前仅明确选择可执行的409临时边界已被正式规则替换，不以null静默沿用历史。

## HTTP与真实Codex独立验收

主Agent `/tmp/cwb-owned-config-http-native.mjs` 使用真实runtime CLI、SQLite和本机Codex
0.166.0，模型仅为自有回环Responses SSE fixture，不调用外部模型、不读取用户原生凭据：

- 不同Agent可并行使用不同配置，也可同时使用相同供应商，不引入供应商全局锁。
- A当前轮使用版本1时编辑到C，当前轮仍走A，已排队下一轮走C/版本2；实际请求档位high→low。
- 同一native ID、原生历史、服务正常退出后冷恢复均保持；SQLite身份与实际请求历史分别核对。
- 已知目录模型`gpt-6.1-sol`显式high后取消设置，下一次实际请求恢复模型默认low，解析值已持久化；未知模型没有发出推理请求，手选low后可在同native ID继续。
- 每次请求使用对应测试密钥；无认证模式不继承前轮密钥或父进程的假OPENAI_KEY。
- HTTP导入源变化409，确认幂等且不修改源；确认后将源变为无效内容，仍可独立执行。
- 绑定配置删除409，解绑后删除、旧确认410，私密文档中该密钥已清除。
- 回环上游401错误体刻意包含测试密钥，原生执行明确failed；执行、snapshot、持久事件均不包含密钥。
- 每轮测试正常SIGTERM退出0、runtime锁释放，临时目录及自有监听/进程均清理。

## Electron 中央配置界面

桌面检查点`7cc843c`提供9项具名能力；原生文件选择器分别授权config/auth路径，主进程
拒绝未选择的路径与未获得的预览ID。确认和CRUD仍由服务端执行，renderer不持有本机token、
任意URL/IPC或文件系统能力。内部默认服务目录为`runtime-owned-v1`，保留旧目录不读不删；
CLI显式数据目录不变，遇旧数据库明确要求重新初始化。

界面检查点`968445f`提供独立中央“引擎配置”页，零Agent也可导入或手动新建；Agent创建后
进入中央配置页显式选择，不自动绑定首个配置。未绑定会话显示配置入口并禁用发送。已保存
密钥不回传，编辑可保留、替换或改为无认证；地址留空保留完整路径，草稿跨页面保留。
明确400/409保稿可编辑，确认成功后的列表读取失败不伪标为保存未知；丢ACK保留固定意图。
默认档位与显式档位分别展示，未来支持的Claude/OAuth不以假控件冒充已接通。

前端实施和验收先使用modern-web-guidance检索，完整读取forms与accessible-error-announcement，
根侧指南在`/tmp/cwb-config-ui-guidance.md`；沿用现有GuGu中性浅深主题与真实shadcn控件。
Web检查点全量88/88、Desktop23/23及构建通过。最终目录门禁修复另通过19项相关回归，
所有提交的全仓格式/类型检查通过，不把这些不同阶段的计数简单累加。

### 真实Electron验收与收尾修复

主Agent使用隔离profile、原生文件/目录选择器及受控JSONL引擎fixture，不使用外部模型或
用户原生凭据。此处验证桌面交互和实际进程配置；真实Codex语义由前述回环HTTP探针独立证明。

- 未经选择器授权的导入路径及空白名称在真实隔离世界返回structured400；导入确认幂等，
  删除后的原确认structured410，已存密钥没有进入公开结果。
- 零Agent可选文件预览；预览后修改源，确认409并保留路径，重新预览后成功。重启读回配置。
- 编辑草稿跨知识库页面保留。实际GUI保存省略地址/认证时，私密记录保留原`/isolated/v1`
  路径及密钥；选择引擎默认后，下一轮使用low。替换Key、改为无认证均在下一轮实际生效。
- 新Agent进入中央配置页且初始未选择。未绑定时消息/发送禁用，有明确去配置入口；显式
  保存选择后可发送。受控审计四轮为high/low/low/low，密钥类别a/a/b/none，同一native ID。
- 已绑定配置二次确认删除后返回409并保留；手动新建的未绑定临时配置可确认删除。
- 未绑定时仍可原生选择第二工作目录，会话数量保持1；未放宽忙时目录限制。
- 最终490 CSSpx高窗口的主题切换及Tab到退出按钮只滚动侧栏：根scrollTop=0，主区top=0。
  浅色、深色axe均35 passes、0 violations、0 incomplete，截图逐张人工查看。
- 两次均从退出入口及原生确认正常退出，launcher退出码0；最终runtime-owned-v1锁不存在，
  自有fixture/profile/工作目录已清理。

实机发现并修复三个遗漏：`6000bb2`移除HTTP编辑schema中遗留的baseUrl必填，并补真实
HTTP省略字段后实际启动仍保留完整路径/密钥的回归（配置/API12项通过）；`81279e0`将目录
操作从发送配置门禁中分离；`aeb8e67`将根改为不可程序滚动的clip、侧栏自身滚动，避免
默认小高度窗口点击底部主题按钮时裁掉整个工作区顶部。没有只靠JSDOM断言CSS属性代替视觉验收。

最终截图：[浅色配置页](../../../../assets/desktop-engine-configuration-light.png)、
[深色配置页](../../../../assets/desktop-engine-configuration-dark.png)、
[Agent显式选择](../../../../assets/desktop-agent-engine-selection.png)。

## Claude 本机服务与多引擎配置

2026-11-11 用户选择原生直连；应用不增加内部凭据转发，接受 Claude Bash 可继承所选
API Key，公开结果仍脱敏。共享契约检查点 `f3e85c8` 将原生执行目标、单次授权决定及
答案接口移入 runtime-core，业务层不依赖 Codex RPC 类型。配置检查点 `85c13c7` 扩展
私密文档为按 engine 区分的配置；同一 ID 的 engine 不可跨版本更改，Agent 只能选择
与自身引擎一致的配置，错误引擎路径不能编辑或删除另一引擎配置。

Claude 配置 API 使用 `/engine-configurations/claude` 及其 `/:id`、`/import-preview`、
`/import-confirm` 路径，编辑省略地址或认证时仍保留完整私密值。导入只读取显式选择的
settings.json：提取明确模型及 env 内 API Key、可选 API 地址；未指定地址使用 Anthropic
原生默认端点。执行策略、Hook、MCP、插件等显示排除说明且不执行。不同来源的模型冲突、
尚未支持的路由或认证字段会阻止确认；不执行 helper、不读取登录认证文件。
静态 `ANTHROPIC_AUTH_TOKEN` Bearer 与 OAuth 分别说明，当前均不转换成 API Key。

两类配置共用私有文档 `engine-configuration/codex-configurations.json`；文件名保留，
其中 engine 字段是实际类型依据。删除同时清理私密版本及密钥，保留无秘密的引擎身份
tombstone，保证同引擎重复删除幂等、错误引擎路径拒绝、旧导入确认返回 410。
`GET /engine-configurations?engine=claude` 可按引擎筛选摘要。

服务检查点 `ea66438` 按 Agent.engine 注册执行层。`GET /engines` 和 snapshot.engines 提供可用状态与
能力；CLI 支持 `--claude ABSOLUTE_PATH`，也可从 PATH 的绝对目录发现引擎。显式无效路径
在创建运行数据前报错。只安装 Claude 时仍可启动，已有缺失引擎的 Agent 保留可见，其
执行入口明确拒绝。Claude 使用稳定的 `claude-homes/<agentId>`，不因模型、供应商、项目
或工作目录改变而移动；启动环境去除其他引擎控制变量及其他配置密钥。

Claude 沿用配置版本在开始执行时冻结的规则，不套用 Codex 推理档位。授权原生方法保留
`tool.approval` / `user.questions`，附带 engine、kind 及精确执行目标；问题公开 ID 为
q0/q1 等，回答在持久化发送意图前校验，再映射回原题。等待时不释放 Agent 执行位。
原生插话与只读终态核对暂未支持，unknown 保留并阻止重放。

独立配置验收通过 17 项相关回归及真实 HTTP schema 检查，覆盖省略字段、源文件独立、
权限、删除幂等和不复活。真实服务 CLI → Claude Code `2.1.321` → 回环 Messages SSE
验证活动配置固定、排队采用新版本、换 Key/切目录/服务重启后同原生 ID 与历史保留，
以及多题回答、无效答案 400 保持 pending、公开参数脱敏后批准仍使用原始 Write 输入。
另以仅 node 的 PATH 加显式 Claude 路径验证缺失 Codex 不阻止启动；无效显式路径退出 1
且未创建数据。既有真实 Codex 回环全链路回归通过。测试均使用临时 fixture，无用户原生
凭据或外部模型请求；owned 服务退出 0、锁和临时目录已清理。

## Claude 桌面接入与独立验收

桌面桥检查点 `dcf7b12` 新增 Claude 单文件选择、具名预览/确认以及按引擎路由的配置操作。
配置路径和预览 ID 按引擎独立授权，Claude 入口拒绝额外认证文件、无认证和 Codex 推理
档位；结构化 400/409 等错误穿过 Electron 隔离世界后仍可分类。宿主支持显式
`CWB_CODEX_EXECUTABLE` / `CWB_CLAUDE_EXECUTABLE`，空或相对值明确拒绝，不覆盖为默认值。

界面检查点 `b184973` 接通两引擎的创建/编辑/导入草稿、固定引擎 Agent 创建和同引擎
配置绑定。Claude 使用 Messages 地址与 API Key 字段，不显示 Codex 档位或无认证选项。
创建后引擎只读；缺失引擎不能用于创建新 Agent，已有 Agent 仍能编辑文件和配置，执行
入口解释不可用原因。Claude 插话与原生终态核对按服务真实能力隐藏并说明，不静默改成
新回合。多题回答支持单选、多选和自由文本，提交为稳定问题 ID 到字符串数组的映射。

独立实机使用系统 Electron 44、Claude Code `2.1.321` 与 SDK `0.3.321`，模型只请求临时
回环 Messages SSE 服务，不读取用户原生账号或真实密钥。Wayfire 通过用户指定的
`~/.pyvenv/bin/python3` / wayfire 模块按 PID 和对话框身份聚焦；本轮原生选择器自动化使用
GTK/X11 测试启动参数，不将门户自动化限制改成产品启动默认值。

- 原生选择器导入 Claude；预览后修改来源返回冲突，路径保留，重新预览后确认成功。
  Claude 的路径和预览 ID 均不能用于 Codex 导入。未选择路径和无认证配置在真实隔离
  世界返回结构化 400。
- 编辑草稿跨知识库页面保留；省略私密地址和认证保存后，实际请求仍使用完整 `/claude`
  路径及原 Key。界面替换为测试 Key B 后下一轮实际生效。
- 新建固定 Claude Agent、保存提示词及 Memory、原生选目录创建会话并发送真实 CLI
  请求。全部 11 次受控请求包含冻结提示词，均未自动注入 Memory。
- 单题自由文本与多选标签加自由文本实际进入原生后续请求；全局授权页公开参数脱敏，
  批准 Write 后原始内容写入临时文件，拒绝也能正常完成。
- 运行中第二条消息保持 queued，不显示原生插话；确认取消首轮后排队项才开始并完成。
  通过原生选择器切目录、更新配置和正常退出重启，原 conversation/native ID 均不变，
  受控请求历史增至 21 条。
- 仅 node 的 PATH 加显式 Claude 路径启动桌面：Claude 可用，Codex 不可用；新建 Agent
  默认 Claude、Codex 选项禁用。已有 Codex Agent 的提示词仍能实际保存。已绑定 Claude
  配置确认删除返回 409 并保留，不误路由到 Codex。
- 浅色问答页 axe 34 passes、深色待审批页 36 passes，最终均 0 violations / 0 incomplete。
  实机发现参数 pre 只有 aria-label 缺少有效命名角色，由 `7156d44` 补 region 后复验通过。
  主题过渡中的瞬态对比度结果不作为稳定界面结论；截图逐张人工核对。
- 两轮均经原生退出确认后退出 0、runtime 锁释放。测试回环服务、专属浏览器会话和
  owned profile/工作目录均已清理。

桌面 26 项、完整 Web 95 项回归及构建通过；语义修复另通过 11 项相关回归，不将不同阶段
重复测试相加。全仓格式与类型检查通过。截图：
[浅色问答](../../../../assets/desktop-claude-questions-light.png)、
[深色审批](../../../../assets/desktop-claude-approval-dark.png)。

## 后续范围

当前 Codex 支持 Responses API Key/无认证，Claude 的本机服务和桌面支持 API Key；Claude
OAuth/Keyring/静态 Bearer、只读历史核对与插话仍待后续验证。更多原生 profile、
模型目录定制与其他字段不自动使用原目录兜底。远端执行设备、其他资源工具与 macOS
安装包验收仍由后续独立检查点承担。Claude 在 Windows 上尚不支持确认进程树退出。

## 2026-11-13 SSH 设备管理入口

远端配置编辑/删除、专用原生来源选择和预览确认、ChatGPT 登录文件重新导入已接入。
未知确认按原 preview 只读核对，不自动重放；历史检查点的远端待办由本批承接。
实现、独立 Docker/SSH/Electron 证据和平台限制见
[SSH 设备引擎配置管理](remote-engine-configurations.md)。
