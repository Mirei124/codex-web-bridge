# 浏览器版默认启动

- [x] 让前台 Server 和 Dashboard 共用默认数据和连接路径，保留显式启动与托管服务入口。
- [x] 在运行时持有数据目录锁期间生成或校验私有凭据，发布实际回环地址和每次启动独有的私有 Unix socket。
- [x] 用现有私有连接读取和 primary 握手校验默认连接，复用实际 HTTP 路由和 SSE，补充启动与端口冲突提示。
- [x] 运行涉及的测试、类型检查和格式检查。
- [x] 用新打包的 Linux x64 二进制在隔离的用户目录验证登录、数据保留、口令轮换、显式连接与错误提示。

## 实包验收

用审定的 Node v24.22.3 重新构建正式 Linux x64 包。测试二进制的 SHA-256 如下。

| 组件      | SHA-256                                                            |
| --------- | ------------------------------------------------------------------ |
| Server    | `a275c65e1e0e0d7487435eb7d11d06ea3e9c60547c92f12829e5f71296ee0494` |
| Dashboard | `f602ad4f7f7bef4a10adcaca8aacbd0234dc42106509db85ca717d7d0fc0e6fe` |

- 在新用户数据目录运行两条零参数命令，验证描述文件含实际回环地址和实例 socket 路径，并检查所有者与权限。
- 用 Chromium 输入临时口令进入工作台，在网关上新建项目。Dashboard 退出后继续读取 Server 的 primary 身份。
- 重启 Server 和 Dashboard 后通过网关读取原项目，核对 Server token 保留及旧 Dashboard 口令和会话均失效。
- 用显式描述连接另一独立 primary，核对项目数据来自该 Server。
- 验证首次未启动及正常停止后的启动提示、Server 和 Dashboard 固定端口冲突提示、宽权限描述文件被拒绝。
- 分别在正常退出后重放旧描述、在 SIGKILL 后保留旧描述与失效 socket；占用原 TCP 端口的测试监听器均收到零个请求。随后 Server 启动并恢复原凭据。
- 确认 Server、Dashboard 和测试浏览器退出，清理隔离用户数据、凭据、日志和原生缓存。

Server、Dashboard 和 Server Connection 的 483 个自动化测试全部通过，其中包含真实 Unix socket 上的 SSE 订阅、取消与旧描述拒绝测试。三处 TypeScript 检查与仓库 Prettier 检查通过。macOS 的正式 CLI 实包尚未验收。
