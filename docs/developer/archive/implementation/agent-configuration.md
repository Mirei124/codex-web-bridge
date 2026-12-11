# Agent 提示词与 Memory 文件

每个 Agent 固定使用服务数据目录 `agents/<agentId>/prompt.md` 与 `memory.md`，不随工作目录
变化。桌面 Agent 配置页显示真实只读路径，支持 Markdown 文本编辑；允许 Agent/外部编辑器
直接修改，读取/窗口重新获得焦点时重新获取内容。接口不授予 renderer 任意文件访问权。

提示词在创建 conversation 时按文件内容与 SHA-256 冻结，即使首次执行晚于 Agent 提示词
修改，也使用创建时版本。Codex thread/start 与 thread/resume 均显式发送该快照到
`developerInstructions`，不传 `baseInstructions`，保留引擎基础规则。既有旧版本会话没有
快照时保留原生默认行为；不会用当前 Agent 新提示词静默回填旧会话。

Memory 本批只编辑保存，不自动注入模型，不自动总结，不增加近期对话背景。Skills/MCP
仍待真实引擎应用与限制核对，不提供仅保存勾选却假称已生效的控件。

## 单文件保存与恢复

文件是权威。GET `/agents/:id/documents` 返回真实文本、内容 hash、固定只读路径及未完成/
冲突 journal 元数据。POST `/agents/:id/documents/:field` 接收 `{expectedHash,text}`；field
只能是 prompt 或 memory。文件需有效 UTF-8、常规文件且不超过 1,000,000 字节；身份固定派生，
拒绝路径穿越与符号链接。

保存先校验 expectedHash，持久化 before/after hash 的 pending 意图，再写同目录私有临时
文件并 fsync、复查原文件 hash、原子 rename、复读确认、最后标 applied。Windows 不对目录
fsync；跨平台安装包仍待验收。journal 不存另一份 memory 文本。前后检测到变化返回 409，
保留用户草稿，展示最新文件供比较；用户明确选择最新内容或保留已比较草稿后才换保存基线。

进程重启只核对 pending：当前 hash 等于 after 标 applied；等于 before 标 not_applied；
第三种内容标 conflict。恢复不重放文件覆盖。文件非法只阻止相应 Agent 文档读取/新会话，
其他 Agent 仍可使用；修复文件后重新读取即可。数据库/未知保存故障使新写入关闭，重新启动
会核对 journal，文件不会从数据库内容恢复覆盖。

对不参与锁协议的外部编辑器，Node 文件接口没有跨进程内容 hash CAS：最后复查与 rename
之间仍存在极短竞态窗口。这里是乐观冲突检查与单文件原子替换，不声称任意外部并发下
100% 不丢改。外部编辑器使用临时文件原子替换可减少读取途中变化；应用也检查读取前后属性。

界面在同一工作区生命周期内保留切换 Agent 后的未保存草稿；应用退出后的未保存草稿不作
持久化保证。文件保存响应未知时保留草稿并可重新读取核对，不自动重试覆盖。

## 独立真实验证

2026-11-10 主 Agent 独立运行 `/tmp/cwb-agent-documents-http-smoke.mjs` 通过：外部修改
memory 后 API 读回真实内容，旧 hash 保存返回 409 且不覆盖；提示词 A→创建 old 会话→
改为 B→创建 new 会话，old 首次执行仍使用 A、new 首次执行使用 B、old 再次恢复仍使用 A。
真实 HTTP→Codex→SQLite 与 Markdown 文件链路通过；owned 服务正常退出，临时文件已清理。
主 Agent 另独立复核了当时文件/服务 30/30 测试；后续新增 HTTP 字段边界检查单独验证。

## 独立桌面验证补证

2026-11-10，主 Agent 使用独立 Electron profile 和临时 Agent 实测：通过界面创建中文
Agent，在 Memory 输入未保存草稿，外部编辑对应 memory.md 后点击保存；界面展示冲突，
原草稿和最新文件内容同时保留。显式选择“已比较，保留草稿”后再次保存成功，
未发生静默覆盖。配置页 axe WCAG 2A/2AA 检查为 0 violations、0 incomplete。
截图见 [Memory 冲突界面](../../../../assets/desktop-agent-memory-conflict.png)。

该次桌面测试使用审批协议 fixture，不调用外部模型；前述真实 Codex prompt A/B/A
测试单独证明提示词生效。此补证不代表 macOS 安装包或 Skills/MCP 已验收。

## 远端入口与共享保存状态

2026-11-13 已补齐 SSH 设备的 Agent 文档编辑。共享客户端修正了未知保存后读回失败仍可
重提、编辑器卸载后丢失保存完成状态的问题；按字段保留原提交与后续草稿。产品语义保持
不变，独立真实 SSH、Codex A/B/A 和 Electron 验收见
[远端 Agent 文档配置](remote-agent-documents.md)。
