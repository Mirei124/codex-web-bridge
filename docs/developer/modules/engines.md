# 引擎配置与原生执行

> 状态：现行 | 最后核对：2026-12-29
>
> 对应代码：`apps/server/src/runtime/engine-configuration/store.ts`, `apps/server/src/runtime/service.ts`, `apps/server/src/runtime/execution-preferences/effective.ts`, `apps/desktop/src/launch-path.ts`, `apps/server/src/runtime/engine-configuration/diagnostics.ts`, `apps/web/src/workbench/features/engine-configurations.tsx`, `apps/web/src/workbench/features/engine-configurations/client.ts`, `apps/web/src/workbench/features/engine-configurations/diagnostics.tsx`, `apps/server/src/runtime/engine-configuration/service.ts`, `apps/server/src/runtime/engine-configuration/api.ts`
>
> 历史记录：[engine-configuration.md](../archive/implementation/engine-configuration.md)

## 职责与行为

[通用设置](../../../apps/web/src/workbench/features/preferences/page.tsx)中的「从原生配置导入」可直接进入一次性导入表单。「引擎配置」分类则打开配置管理，保留上一级分类及选中态。外层分类和内层配置列表各自按可用宽度排列，可直接切换到「外观」等分类。[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)使用目标设备的连接和来源授权，返回时保留原设备。

[Agent 设置](agent.md)中的「引擎配置」在当前页面显示目标设备的连接管理。从绑定操作或首次创建向导直达时保留独立视图及来源返回操作。「新建配置」和「从原生配置导入」的标签组只控制内容区，键盘方向键移动焦点，回车或空格激活。查看和编辑已有配置时两个标签都不选中。编辑已有配置时，左上角「返回详情」先回所选配置。首次引导无配置时保留返回创建页的入口。

[配置列表](../../../apps/web/src/workbench/features/engine-configurations/client.ts)单独记录读取进度和失败原因。只有当前设备的列表成功返回且没有条目时才提示可以创建或导入。刷新失败不清除旧配置，切换实例后旧读取不能覆盖新列表。

Codex 和 Claude 使用各自的原生适配器。配置在执行设备上预览、确认导入，之后由应用管理。Codex 的 ChatGPT 登录失效后重新通过原生客户端登录并显式导入；Claude 直连供应商，环境变量优先于 settings.json 的相应设置。

[一次性导入](../../../apps/server/src/runtime/engine-configuration/service.ts)在用户主动预览时读取来源，确认时重新读取并比对指纹。预览有效期为五分钟，过期或来源发生变化时需要重新预览。预览保留待导入信息和阻塞原因，省略未导入字段的明细。此展示规则不修改导入范围或原生文件。确认前不创建配置，导入后也不会自动绑定 Agent。已确认的预览按原回执核对。

[设备页](../../../apps/web/src/workbench/features/devices-page.tsx)的「执行程序检测」检查所选设备上的命令行程序。远端需要先连接，已进入工作区时通过「设备连接与记录」回到检测区。配置详情和编辑表单的「测试模型」都以已保存配置为准。弹窗展示名称、模型和修订，远端还显示执行设备。初始焦点在取消操作，换设备或修订变化后必须重新确认。取消、关闭或按 Esc 都不提交。确认后只发起一次测试，结果未确认时先只读核对。程序检测成功不代表模型可用，两者由[诊断组件](../../../apps/web/src/workbench/features/engine-configurations/diagnostics.tsx)分别展示。

已有连接且没有正在编辑的草稿时，首次进入手动配置视图默认展示首个配置的详情。从左侧选择已有配置时先显示只读详情，点「编辑配置」后才能修改。新建配置的 API Key 输入框默认遮蔽，框内按钮只切换当前输入的显示方式，离开表单、窗口失焦或提交时恢复遮蔽。显隐不触发写入，也不向服务请求密钥。Bearer 和已有配置的替换输入框继续遮蔽。编辑现有配置时保留或显式替换凭据，保存后不回显密钥。Agent 绑定的是同一引擎下的配置，选择与写入凭据分开进行。

普通配置保存收到匹配回执且提交后没有新编辑时，[工作台](../../../apps/web/src/workbench/Workbench.tsx)通过[共享通知](../../../apps/web/src/workbench/components/ui/sonner.tsx)在右上角短暂显示保存成功提示。离开后再返回不重复通知。另存副本、提交后继续编辑、保存冲突及结果未确认仍在原页面说明，便于核对作用范围或继续处理。

## macOS 桌面程序查找

从 Finder 启动时，桌面应用可能缺少终端中的 pnpm 和 Node 目录。主进程初始化本机服务前保留原 PATH 中的绝对目录顺序，追加登录 shell 返回的绝对目录和常用安装目录，去重后供本机检测与自有 Server 继承。只读取 PATH，探测失败或超时仍可启动。独立启动的 Server 继续使用自身环境。

本机程序列表只检查文件与执行权限，Node、Codex 和 Claude 可经符号链接指向可执行文件。引擎的「执行程序检测」还会调用 `--version`，所以手动指定 pnpm 启动脚本的绝对路径后仍需能找到 Node。

## 无工具辅助调用

模型测试和自动命名共用隔离的原生辅助会话。Codex CLI 版本只供诊断。辅助进程使用独立临时目录，先通过 `config/read` 核对项目指令读取上限、Shell、搜索等实际设置，再检查临时只读会话的返回值及 MCP 状态。关键设置无法核实或明确冲突时，不提交模型回合。检查只覆盖已知能力，不能证明未来新增的所有工具都已禁用。普通会话沿用原有工具权限。主服务与 Worker 的模型测试结果可带固定原因 `auxiliary-isolation-refused`，只用于请求发出前确定的隔离失败，不转发引擎原始错误。见 [title-policy.ts](../../../packages/codex-runtime/src/title-policy.ts)。

## 边界与故障处理

[配置存储](../../../apps/server/src/runtime/engine-configuration/store.ts)按执行设备保留每份配置的最新版和仍被引用的旧版。主服务和 Worker 各自判断本地引用，重复的配置 ID 不跨设备合并。修改模型、轮换密钥或重新导入登录不会改变已启动执行的配置版本。尚未解析配置的排队消息仍在首次启动时选取配置。

[运行时](../../../apps/server/src/runtime/service.ts)按配置 ID 和版本号核对非终态执行，包括等待重试和结果未知的任务，以及尚未确认停止的标题任务和[模型测试](../../../apps/server/src/runtime/engine-configuration/diagnostics.ts)。保存配置、依赖释放和服务启动时尝试清理旧版本。读取或写入冲突可能推迟清理。删除整份配置前仍须解除绑定并结束依赖。清理只影响工作台管理的配置文件，不撤销供应商处的密钥，也不清除用户自行写入提示词、文档和原生配置的文本。

旧导入回执可用公开摘要核对历史版本，不能用回执恢复认证。已被判定失效的 ChatGPT 令牌在移除版本后保留不可用于登录的摘要，防止重新导入相同令牌。删除配置后原回执仍按已删除处理。见[历史凭据验收](../requirements/R46.md)和[轨迹预览](conversations.md#引擎提示与工具来源)。

[Claude](../../../packages/claude-runtime/src/owned-process.ts) 和 [Codex](../../../packages/codex-runtime/src/stdio-transport.ts) 异步停止自有进程组时，macOS 上可能在退出瞬间返回 `EPERM`。两者在本阶段剩余时限内最多[复核 200 毫秒](../../../packages/runtime-core/src/native-process-stop.ts)。只有直接子进程已退出且进程组查询返回 `ESRCH` 才能消除这次权限错误。仍有后代、持续无权或超时均保留失败，允许重新停止，不重跑任务。Codex 的执行和读取各由传输层统一停止一次。

[首次启动](../../../apps/server/src/runtime/execution-runner.ts)时，模型与推理等级分别按会话、Agent、绑定的引擎配置依次取值。`null` 表示向下一层继承。Codex 显式选择 `engine-default` 会跳过后续设置，和所有层都未设置档位一样，从模型目录解析。Claude 不提交推理等级。已启动的执行及其重试沿用[冻结的选择](../../../apps/server/src/runtime/execution-preferences/effective.ts)。修改[应用范围](conversations.md#模型与推理的应用范围)不修改连接和认证。

Codex 目录外模型需要用户明确选择，阻塞时通过原执行继续，不重新发送消息。

排队固定用户消息，实际启动前解析有效配置和模型。区分未确定的设置与已冻结的执行参数；重试应核对原执行身份。公开状态与凭据分开，避免在渲染器或诊断中回显认证文件。

## 原生会话互操作验证

[设计与工单](../requirements/native-sessions.md)记录产品目标。[原生会话内部入口](native-sessions.md)与托管 Agent 的配置导入分开。以下测试直接连接安装在执行设备上的 CLI，使用隔离配置、临时历史及本地合成模型。它们验证底层协议，不能据此判断工作台已有导入入口。

- [Codex 验证](../../../packages/codex-runtime/test/native-sessions.test.ts)在独立进程模式下使用 `codex exec`、[stdio 传输](../../../packages/codex-runtime/src/stdio-transport.ts)、`thread/resume` 和 `codex exec resume`。启动命令见 [NS01](../requirements/NS01.md)。0.180.0 的默认列表会漏掉 `exec` 来源。读取成功不代表已取得写入权。另一进程持有同一线程时，独立服务会返回 `-32600` 及 `already has an active writer`。同一服务上的 `idle` 不能证明其他终端已经关闭。

- [Claude 验证](../../../packages/claude-runtime/test/native-sessions.test.ts)用[独立 SDK 进程](../../../packages/claude-runtime/test/fixtures/native-session-worker.mjs)隔离会话发现、消息读取和执行。复现命令见 [NS02](../requirements/NS02.md)。Claude Code 2.1.358 配合 SDK 0.3.321 能在同一目录按原 ID 往返续聊。读取本地历史无需模型凭据。SDK 初始化成功无法证明独占。通过 `setPermissionMode` 临时切换到 `plan` 后，后续独立 CLI 进程实测恢复了原生默认权限。不可把前一进程的控制成功当作跨进程生效证据。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/engine-configuration/service.ts)、[api.ts](../../../apps/server/src/runtime/engine-configuration/api.ts)。路由包括 `/engine-configurations`、`/agents/:id/engine-configuration`、`/engine-configurations/codex/:id/auth-import-preview`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 02、09–12、43 的回归入口包括[chatgpt-auth.test.ts](../../../apps/server/src/runtime/engine-configuration/chatgpt-auth.test.ts)、[runtime.test.ts](../../../apps/server/src/runtime/engine-configuration/runtime.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/engine-configuration-contracts.ts)中的 `EngineConfigurationReference`、`AgentEngineConfiguration`、`EngineConfigurationSummary`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/engine-configurations)进入。
