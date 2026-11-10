# 应用自有引擎配置

依据 [2026-11-10 产品决定](../product/decisions-2026-11-10.md)：初始化允许导入已有原生配置，
之后由应用自主维护，覆盖 cc-switch 必须复用约束。旧版应用数据无需兼容，不迁移旧会话；
不删除或持续修改原生 CLI 文件。当前实现先覆盖已有真实适配器 Codex，不声称 Claude 已接入。

## 检查点：受控导入与私密存储

服务端 feature 位于 `apps/server/src/runtime/engine-configuration`，使用固定版本
`smol-toml` 解析 TOML，不复制 cc-switch 算法、不引入 Rust。构造服务或读取已保存配置时
不会检查原生目录；只有显式预览请求才读取指定的常规 UTF-8 配置/认证文件。

当前导入顶层选中的单个 Responses 供应商、模型与推理档位。支持进程环境变量 `env_key`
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
省略认证字段保留旧密钥，修改产生新版本；相同创建意图重试只读返回，ID/内容不匹配返回409。
删除移除对应的私密版本和密钥，保留无秘密身份 tombstone；旧导入确认返回410，不复活配置。

执行接入检查点`7d2df3b`：服务端71、共享客户端2、Codex适配器15、核心15、存储14，
合计117项相关测试通过，3个显式opt-in跳过；各后端包构建、全仓格式/类型检查通过。

服务端接口：

- `GET /engine-configurations`：非秘密配置摘要。
- `POST /engine-configurations/codex/import-preview`：`{configPath,authPath?}`。
- `POST /engine-configurations/codex/import-confirm`：`{previewId}`。
- `POST /engine-configurations/codex`：创建，接收UUID、name/model/baseUrl、认证和可选推理档位。
- `POST /engine-configurations/codex/:id`：expectedRevision及新字段；认证省略表示保留。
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

## 尚待接通

Electron窄接口与初始化导入/配置选择页面尚未接入，不将服务端API验收表述为桌面已可操作。
推理档位正式默认规则已实现并通过真实原生回环验证。OAuth/Keyring和Claude导入执行需分别验证，
不自动使用原目录兜底；更多模型目录/原生profile字段仍在阶段范围之外。
