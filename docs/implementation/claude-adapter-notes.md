# Claude 执行层接入预研

2026-11-10，只读官方文档核对；尚未安装 SDK、实现适配器或运行模型。本机未发现
`claude` 可执行文件。文档是动态页面，下一批实现须固定 SDK/CLI 版本并用真实进程验证。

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
- 供应商/模型配置复用 cc-switch 库及每进程隔离，不另写配置切换器。
- 复用核心执行与持久化契约，补充实际引擎差异；不把 Codex 原生 RPC 名称直接套到 Claude。
