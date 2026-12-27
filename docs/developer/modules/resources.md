# Skills 与 MCP 资源库

> 状态：现行 | 最后核对：2026-12-27
>
> 对应代码：`apps/web/src/workbench/components/ui/tabs.tsx`, `apps/web/src/workbench/features/resources-page.tsx`, `apps/web/src/workbench/features/agent-resources.tsx`, `apps/web/src/workbench/features/resources/editor.tsx`, `apps/web/src/workbench/features/resources/client.ts`, `apps/web/src/workbench/features/resources/remote.ts`, `apps/server/src/runtime/resources/service.ts`, `apps/server/src/runtime/resources/api.ts`, `apps/web/src/workbench/components/ui/document-markdown.tsx`
>
> 历史记录：[resource-library.md](../archive/implementation/resource-library.md)

## 职责与行为

主服务和 Worker 共用[资源库](../../../apps/web/src/workbench/features/resources-page.tsx)。Skills 与 MCP 使用和 Agent 设置相同的[手动激活标签](../../../apps/web/src/workbench/components/ui/tabs.tsx)。方向键只移动焦点，Enter 或空格才切换分类。在批量导入、发现或提示词页再次激活当前分类可返回资源视图。分类切换不会新开工作区标签。两类资源分别保存筛选文字，搜索只匹配已读取的名称和简介。登记入口在分类标题旁，未完成的新登记草稿独立列出。宽窗结果区单独滚动，空间不足时导航自身也可滚动，窄面板把导航放在正文上方。Worker 在[设备工作区](../../../apps/web/src/workbench/features/devices/workspace.tsx)内打开[远端资源库](../../../apps/web/src/workbench/features/resources/remote-page.tsx)，保留该设备的来源选择与返回路径。

资源默认打开只读详情，编辑草稿、冲突及回执未知的核对路径优先。Skill 详情可读取最新来源，使用与[知识库](knowledge-base.md)相同的[文档排版](../../../apps/web/src/workbench/components/ui/document-markdown.tsx)。标题层级从详情所在位置向下排列，链接只显示原文。连接本机主服务的 Electron 可打开已登记文件夹，其余入口可复制设备路径。目录、已读取来源和实际指向不同时分别显示。MCP 摘要沿用现有脱敏字段。

[资源编辑表单](../../../apps/web/src/workbench/features/resources/editor.tsx)保留供读屏使用的「资源配置」分组名称。该隐藏标题以所属字段组为定位参照，避免远端工作区中已滚出视口的标题撑高整个文档。核对低高度窗口时，分开检查窗口文档和工作区内部的滚动。

[资源客户端](../../../apps/web/src/workbench/features/resources/client.ts)分别记录 Skill 和 MCP 列表是否已成功读取。某一类读取失败时保留这一类已有条目，不清空另一类。首次读取尚未完成或失败时，不能根据初始空数组推断设备没有登记资源。已读列表有内容但筛选结果为空时显示「没有匹配的登记」。

手动在 Worker 新建 MCP 被明确拒绝并返回 409 时，[远端适配器](../../../apps/web/src/workbench/features/resources/remote.ts)只读查询当前设备的公开登记列表。连接未变化且发现其他 ID 占用同名时，提示编辑已有登记或换名。比较时去掉名称首尾空白，使用 NFC 规范化并转为小写。无法核实或来源已变时保留脱敏的拒绝提示。核对不发起第二次写入。见[远端资源测试](../../../apps/web/src/workbench/features/resources/remote.test.ts)。

设备级资源库登记 Skill 原目录和 MCP 配置。新建 Agent 时由执行设备确定初始选择，之后每个 Agent 独立维护启用项。新增登记、重新登录、启动服务和恢复会话均不会重新填充已有 Agent 的清单。Skill 原目录的修改在下一次新执行准备资源时生效。安全重试沿用原有快照，避免同一次执行混用两版工具。

资源发现结果、[批量导入 MCP](../../../apps/web/src/workbench/features/resources/mcp-import.tsx)和[管理 Agent 启动提示词](../../../apps/web/src/workbench/features/resources/agent-prompts.tsx)从导航进入，正文只显示当前任务。返回时优先聚焦原条目，无可见选中项时回到搜索框。切换任务保留登记草稿和导入预览，提示词与 Agent 详情共用同一份文档草稿。切换分类不会改变任何 Agent 的启用项。

## 创建时的选择

未指定 `resourceIds` 时，[执行设备](../../../apps/server/src/runtime/resources/service.ts)检查当时已登记的资源。Skill 重新读取原目录，跳过不可读或无效的来源，再按有效的原生名称分组，冲突组整体跳过。stdio MCP 使用与执行时相同的[命令解析](../../../apps/server/src/runtime/resources/mcp-definition.ts)，找不到可执行文件就跳过。HTTP MCP 按登记加入。此过程不启动 MCP 或发出网络请求，也不能保证外部服务在线。

筛选后工具总数超过 100，或可用 Skill 合计超过[执行限制](../../../apps/server/src/runtime/resources/skill-stage.ts)的 64 MiB 或 5000 个文件及目录时，初始清单为空，保留 Agent 并提示手动选择。不按登记顺序截断。清单只保存登记身份。开始新执行时仍重新核对来源和限制。

## 手动调整

[Agent 工具页](../../../apps/web/src/workbench/features/agent-resources.tsx)使用两个独立的搜索框。按名称筛选和「仅看已启用」都只改变显示结果。每行标签关联右侧开关，开关改变当前 Agent 的草稿，只有「保存启用清单」提交整个选择。右上角「重新读取清单」同时重读目录与当前 Agent 的选择。未保存时保留草稿，版本不同时显示比较操作。重读成功即使版本不变也会清除原读取错误。写入失败单独显示，结果未知时先核对，不能重新提交。

## 边界与故障处理

MCP 分类才提供批量导入。预览、确认创建副本、连接测试和为 Agent 启用是独立操作。同名项目在预览中标为跳过，修改请编辑现有登记。确认回执未知时，[导入客户端](../../../apps/web/src/workbench/features/resources/mcp-import-client.ts)锁定新提交，切到 Skills 仍提示回到 MCP 核对。只读核对不会重发原确认。登记和删除同样需要按原操作核对。调用方使用登记身份，私有定义不进入列表。

## 接口与验证

主要实现及注册入口按调用职责分别见[service.ts](../../../apps/server/src/runtime/resources/service.ts)、[api.ts](../../../apps/server/src/runtime/resources/api.ts)。路由包括 `/resources/skills`、`/resources/mcp`、`/resources/mcp-imports/preview`。桌面调用的通道、类型和处理位置见 [IPC 清单](ipc.md)。

规格 05–07 的回归入口包括[skill-stage.test.ts](../../../apps/server/src/runtime/resources/skill-stage.test.ts)、[mcp-store.test.ts](../../../apps/server/src/runtime/resources/mcp-store.test.ts)。

跨层数据使用[公共契约](../../../packages/runtime-core/src/resource-contracts.ts)中的 `McpResourceSummary`、`SkillResourceSummary`、`SkillSourceInspection`。界面调用和状态反馈从[对应工作台功能](../../../apps/web/src/workbench/features/resources)进入。
