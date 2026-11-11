# Claude 执行层接入预研

2026-11-10 完成第一轮官方文档核对。2026-11-11 开始接入验证，本机已确认
`/home/k/.local/share/pnpm/bin/claude`，版本为 `2.1.321 (Claude Code)`；这取代此前
“未发现可执行文件”的环境记录。尚未据此声明产品已支持 Claude，须固定 SDK/CLI 版本并
用真实进程验证。探测只使用临时配置与回环测试供应商，不读取用户原生登录态或调用外部模型。

官方将命令行非交互运行与 TypeScript Agent SDK 分开说明；需要交互审批时优先验证 SDK，
不把单向打印命令当完整适配器。[运行方式](https://code.claude.com/docs/en/headless)

SDK 暴露 `query`、`resume`、`cwd`、中断及进程关闭接口。`canUseTool` 不会捕获所有工具；
未指定 `settingSources` 也不能假定已隔离用户与项目设置。中断确认含版本差异，不能仅凭
控制响应就认定执行已结束。[TypeScript 参考](https://code.claude.com/docs/en/agent-sdk/typescript)

权限规则、模式和 Hook 会影响哪些请求到达宿主。应明确配置并验证实际作用，不能靠显示
授权按钮或提供回调来证明全部受控。[权限流程](https://code.claude.com/docs/en/agent-sdk/permissions)

官方描述审批和用户问题可等待回调返回。这还不能证明其他并行工具或后台进程均已静止；
后一句是本项目的验证要求，继续遵循用户确认的严格串行，不恢复等待释放。
[审批与问题](https://code.claude.com/docs/en/agent-sdk/user-input)

SDK 默认提示词与 CLI 默认不同。后续应验证保留 `claude_code` preset 并追加会话冻结提示词，
不能把自定义字符串当作自动保留引擎基础提示词。
[提示词配置](https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts)

## 实施前验证

- 保留原生会话 ID 的目录切换与历史读回；不从参数存在推断行为已支持。
- 输出归属、审批/问题目标、明确终态、取消和所有 owned 子进程退出。
- 全局 Skills/MCP 各 Agent 显式选择的隔离，避免环境或项目自动发现额外启用资源。
- 按 2026-11-10 决策使用应用自主管理配置，初始化可显式只读导入原生配置；后续不写回、
  不连续同步，也不再接入 cc-switch。认证方式须逐项实证，不能直接沿用 Codex 的能力声明。
- 复用核心执行与持久化契约，补充实际引擎差异；不把 Codex 原生 RPC 名称直接套到 Claude。

## 当前实现边界

先完成独立 Claude 执行适配器及受控进程验证，再接入多引擎服务装配、配置管理和界面。
适配器阶段不开放尚未验证的创建入口。仍保持每个 Agent 严格串行，等待审批或提问时不
释放执行位；模型响应结束与后台资源退出分别确认，结果未知时不得自动重放。

本机 CLI `--help` 显示 `--bare` 会跳过自动发现的 CLAUDE.md、用户 Hook、插件同步和
自动记忆等，但 Skill 仍可通过命令解析。因此，精简模式只是隔离验证的一个条件，不能
据此声称 Skills、MCP、项目配置及认证已经完全隔离。以上为安装版本的帮助信息记录，
实际边界以受控探测结果为准。
