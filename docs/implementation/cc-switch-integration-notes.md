# cc-switch 服务端复用核对

核对日期：2026-11-10。上游 `main` 精确提交为 `76e19b47cfb8e379f8944d3fe2ad6d4c369d438a`，清单版本 4.0.28。本次只读核对公开源码，未编译上游、未连接其用户数据库、未修改任何引擎配置或凭据。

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
