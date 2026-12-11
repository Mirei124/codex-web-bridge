# cc-switch 服务端复用核对

> 历史记录：本文是已结束的选型调查。2026-11-10 已改为应用自主维护配置，覆盖下文的库复用计划；当前规则见[产品决定](../product/decisions-2026-11-10.md)和[引擎配置实现](../implementation/engine-configuration.md)。

核对日期：2026-11-10。上游 `main` 精确提交为 `76e19b47cfb8e379f8944d3fe2ad6d4c369d438a`，清单版本 4.0.28。初次核对为只读源码；后续原库构建探针与 CLI 对比见下文。未完成上游编译、未连接其用户数据库、未修改任何引擎配置或凭据。

## 已确认的代码边界

- [Cargo 清单](https://github.com/farion1231/cc-switch/blob/76e19b47cfb8e379f8944d3fe2ad6d4c369d438a/src-tauri/Cargo.toml) 提供 `cc_switch_lib` Rust rlib；仍直接依赖 Tauri、其插件及 Linux GUI 库，未提供独立的 headless feature。不能当作现成的 Node SDK，也不能把能导出 rlib 等同于已验证无 GUI 构建。
- [库出口](https://github.com/farion1231/cc-switch/blob/76e19b47cfb8e379f8944d3fe2ad6d4c369d438a/src-tauri/src/lib.rs) 公开 ProviderService、ConfigService、McpService、SkillService 等服务，存在直接复用业务代码的基础。
- [ProviderService](https://github.com/farion1231/cc-switch/blob/76e19b47cfb8e379f8944d3fe2ad6d4c369d438a/src-tauri/src/services/provider/mod.rs) 的切换涉及全局路由或客户端文件。不能用交替修改共享配置实现多个 Agent 同时采用不同供应商。
- [Codex 单进程启动模块](https://github.com/farion1231/cc-switch/blob/76e19b47cfb8e379f8944d3fe2ad6d4c369d438a/src-tauri/src/services/provider/codex_terminal.rs) 已有进程级参数、环境变量与临时模型目录的构建逻辑，但模块及启动结构为 crate 内部可见。当前公开库不能直接调用该内部构建器；包装集成需要明确的出口调整，不另写一套切换算法。

## 工程接入方向

优先验证薄 Rust 服务封装，复用固定上游版本的配置解析与供应商逻辑，通过受控进程协议供 Node 服务使用。必要的 headless feature/出口补丁独立保存，保留许可证、来源和上游版本，避免拷贝后自行演化为第二套逻辑。

隔离验证必须使用临时配置/数据库；分别检查“两个 Agent 同时不同供应商”和“某个 Agent 切换供应商”对另一个 Agent、原生会话及全局文件的影响。密钥经进程环境或受控通道传递，不放在命令行、事件、网页或日志中。

这些是待验证的接入方向，不代表库绑定、构建或多供应商隔离已完成。暂未引入新 Rust 依赖或空壳封装包。

## 与原生会话的约束

[Codex 官方 app-server 文档](https://learn.chatgpt.com/docs/app-server) 说明，原生会话记录的供应商与恢复配置不匹配时可能返回 `modelProviderMismatch`。需要结合当前安装版本验证，不能承诺任意跨供应商恢复，也不能静默 fork 或改写历史以掩盖限制。

继续保留用户已确认目标：配置切换复用 cc-switch；同设备不同 Agent 可采用不同供应商；配置按下一轮请求生效。若实测原生约束要求改变会话或生效语义，应先讨论具体取舍。模型名称变更、供应商身份变更、代理路由切换分别验证，不将三者混为一项能力。

## cc-switch-cli 条件对比（暂停集成，待讨论）

用户要求优先查看 cc-switch-cli；同名仓库尚未确认。本节仅先核对 [SaladDay/cc-switch-cli](https://github.com/SaladDay/cc-switch-cli)，不把它视为用户已选定的项目。固定发布版 `v5.11.3`，实际 checkout SHA `a285cd7d02fe893a72e9b47340f3893908bcabb6`，MIT 许可证。本轮只读源码，没有编译、运行该 CLI 或接入其数据库，也没有新增绑定包、配置 API、补丁或供应商切换算法。

### 比原 GUI 库更合适的部分

- [Cargo 清单](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/Cargo.toml) 提供 `cc_switch_lib` rlib；`default = ["cli"]`，CLI/TUI 依赖可通过 `default-features = false` 排除，不含原 GUI 包的 Tauri/GTK 强依赖。此处确认的是清单与源码边界，不是本机 headless 构建已通过。
- [库出口](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/lib.rs) 公开 ProviderService、ConfigService、Provider 及 `live` 模块。公开 [Codex 投影](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/live/project/codex.rs) 包含 `CodexProjection::of`、`RowInput`、`CodexConfigPatch::apply_to`、`RouteWrite` 等，存在通过薄封装复用真实配置解析/投影的基础。

### 不能直接把 start 嵌入 app-server 的边界

- [普通临时启动](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/cli/codex_temp_launch.rs) 的准备结构和 helper 是 `pub(crate)`，位于 CLI feature 模块中；退出脚本回写配置/登录状态后删除临时 `CODEX_HOME`。直接沿用该临时目录生存期不适合本项目长期原生会话；改变 HOME 也会改变历史可见性，不能只保存 native ID 就承诺可恢复。
- [shared-sessions 启动](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/cli/codex_shared_launch.rs) 使用持久 provider 私有目录、共享 session/SQLite 历史，并归一为 `custom` provider ID；但目录由 provider ID 哈希派生，独占 `flock` 限制同一供应商只有一个 shared launch。它可支持不同供应商并行，尚不能直接满足同供应商多个 Agent 同时运行。
- shared 实现依赖 Unix 的 symlink/flock/exec；还拒绝原生所有 `-c`/`--config`、`--profile`、`--oss` 透传，与本项目必须显式传入 `check_for_update_on_startup=false` 的约定冲突。若复用，必须调整或明确拒绝不支持的平台/参数，不能静默忽略。
- [start 命令](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/cli/commands/start.rs) 的 dry-run 输出是面向人的 stdout，不是可直接解析的机器配置协议。正常启动使用 shell handoff，继承原生 stdio，并在退出/信号 trap 中执行凭据回写和锁清理；源码没有给本项目提供“确认 owned 原生进程停止”的协议。不能以杀死外层 CLI/shell 等同于原生执行已停止，stdout 纯净性、信号传递、后台子进程和清理结果还需要实际 app-server 探针。

### 公开投影与完整配置服务的差别

[完整 effective snapshot 方法](https://github.com/SaladDay/cc-switch-cli/blob/a285cd7d02fe893a72e9b47340f3893908bcabb6/src-tauri/src/services/provider/mod.rs) 仍是 `pub(crate)`；模型目录、auth/login 读写、全局片段处理和启动目录生存期也有未公开闭包。只调用公开 CodexProjection 可以复用其投影算法，但不等同于已经复用完整启动/配置流程；自行在 Node 里补齐这些规则会重新形成第二套供应商切换器。

因此，SaladDay 是比原 GUI crate 更好的后续候选，不能据此宣称接入已完成，也不能断言接入不可能。较小的下一步候选是：审查能否仅增加真实 snapshot/启动配置公开出口，复用库业务，由现有 Runtime 继续拥有进程、队列和严格生命周期；同时验证每 Agent 隔离、稳定历史路径及凭据不串用。补丁规模、OAuth/目录兼容性和实机构建结果尚未验证，不能提前称为“小改就能完成”。

当前按照用户要求暂停配置集成编码，先确认具体同名仓库；如果仍需要大量改造，再讨论是否改变“必须复用 cc-switch”的约束。用户尚未确认自行配置管理方案，产品决定保持原样。

### 已停止的原库构建探针

本机 Rust/Cargo 为 1.96.1；原 GUI 固定版本 metadata 含 83 项依赖声明（含不同 kind/target），锁文件有 760 个 package 条目，没有 headless feature。尝试 `cargo check --locked --lib --no-default-features` 后，在依赖下载阶段按新指示中止（退出码 130），未得到编译成功或编译失败结论；没有运行上游程序。临时 checkout/target 与 Cargo 下载缓存不构成仓库集成，主仓库未引入 Rust 依赖或封装代码。

## 后续决定：改为自主配置管理

2026-11-10 用户确认“初始化可导入现有codex等配置，后续自主管理”，替换此前强制库复用。
本文保留为选型和适配边界的历史证据，不再是必须执行的集成计划。后续不继续大规模
适配 cc-switch；服务端在应用私有目录维护自己的配置，原生配置仅在用户选择导入时读取。
详细当前规则见[本日产品决定](../product/decisions-2026-11-10.md)。
