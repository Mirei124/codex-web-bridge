# 新运行时远端服务

2026-11-11：资源库桌面检查点完成后，用户授权继续下一阶段。远端继续采用执行设备上的
同一新版服务、远端回环监听与 SSH 转发；不接入旧 Bridge 的 tmux/Codex 执行路径。

## 已确认边界

- Electron 只展示和交互；SSH、远端生命周期、执行、配置、队列和 cron 由服务端承担。
- 用户通过 Electron 手动启动/重启远端服务；断连不自动重启服务或会话。
- 停止失败保留实际未知状态并提示，不能用本地隧道关闭或 PID 信号发送成功冒充停止成功。
- 重连先检查远端服务与持久执行状态；结果未知的执行不重放。
- SSH 主机指纹校验复用统一规则；确认前不保存主机或保留密码，所有远端参数经
  commandLine/shellQuote 传递。默认不增加公网应用端口或公共账号服务。
- 远端知识库、资源和 Agent 文件仍属于该执行设备，不自动同步到本机。

依据：[生命周期决定](../product/decisions-2026-11-09.md)、
[未决边界](../product/pending-decisions.md)。cron 分批恢复的顺序、批量及离线退出后的
核对策略仍需细化；基础服务检查点不替用户决定这些策略。

## 实施顺序与验收

1. 新服务的可控进程生命周期：明确实例身份、回环就绪、只读状态、严格停止；保持
   本机桌面既有启动与关闭语义，显式参数错误必须在生命周期变更前拒绝。
2. 服务端 SSH 连接与转发编排：指纹确认、参数安全、连接丢失/重连核对；启动失败
   只回滚本次 owned 资源，不强杀已有服务。
3. 设备窄桌面接口与界面、远端目录选择和执行链路。先明确需讨论的 cron 恢复策略，
   再接入远端自动调度恢复。

实际编码由子 Agent 串行进行，主 Agent 复核与独立验收；每个完整检查点通过相关检查后
提交。测试使用隔离临时数据和受控回环 SSH/HTTP 服务，不修改用户真实 SSH 或引擎配置。
本文件记录实施与证据，不代表远端已可用或打包部署已完成。

## 托管入口的验收设计

首个检查点采用 `runtime/cli.js service start|status|stop`，默认输出有协议版本的
单行 JSON。后台进程与启动命令解耦；控制面使用执行设备上的私有 Unix socket，HTTP
仍只回环。发现记录只提供定位，状态和停止必须通过控制协议核对实例身份；PID 存活、
socket EOF 或发现记录缺失本身都不足以证明已就绪或已停止。

独立验收覆盖启动器退出后的存活、token 不出现在输出/发现/参数、回环鉴权、托管 cron
未就绪、已有实例不被重复启动替换、发现记录权限/链接/身份拒绝、严格停止释放 API/锁，
及同库再次显式启动的数据保持。另核对本机前台 IPC 就绪、cron 与关闭行为不变。
缺失发现记录但存在锁或控制 socket 时应报需核对，不自动清理不明归属资源。

实现依据包括 Node 的[后台子进程说明](https://nodejs.org/api/child_process.html#optionsdetached)
和 [Node 22 Unix socket 路径与生命周期](https://nodejs.org/docs/latest-v22.x/api/net.html#ipc-support)。
分离进程须处理 stdio/父进程引用，socket 路径长度需在启动前验证；这些文档不替代真实
进程验证，也不代表已完成 SSH 连接或远端部署。

## 托管服务基础检查点

代码检查点 `9e2a881` 已实现共享 `bootstrap.ts` 与独立 `service-daemon.ts`；保持原有前台命令及
桌面 IPC 行为，新增托管命令：

```sh
node apps/server/dist/runtime/cli.js service start --data-dir /absolute/app-runtime --token-file /absolute/app-runtime/token
node apps/server/dist/runtime/cli.js service status --data-dir /absolute/app-runtime
node apps/server/dist/runtime/cli.js service stop --data-dir /absolute/app-runtime
```

start 可加 `--port`、`--codex`、`--claude`；所有路径要求绝对路径，显式引擎路径
在生命周期动作前解析。已有服务时 start 明确拒绝，不静默忽略传入选项；无 restart、
watchdog 或自动服务重启。status/stop 只接受 data-dir。托管模式当前只支持 Unix，
数据目录必须属于当前用户且权限仅 owner 可用，路径不允许符号链接；socket 路径
超过 100 字节时启动前报错。Windows 不提供伪可用托管入口。

三种命令 stdout 为一行 JSON，含 `protocolVersion: 1`、operation、ok；成功含
status，失败含 error 且退出非零。实例状态包含 instanceId、pid、回环 address、
phase、healthy 与 `cron: suspended`。完全没有受管痕迹时 status/stop 返回 stopped，
不伪造实例身份。输出和发现记录不含 token；token 仍由执行设备私有文件保存。

控制 socket 和发现记录分别为 `runtime-control.sock`、`runtime-service.json`，
均限定 owner 权限。状态必须核对实际控制回复的完整身份。服务使用独立生命周期 owner
锁，持有到旧控制文件清理结束；数据库锁释放后，新实例仍不能进入旧清理窗口。
Node server.close 已移除其 socket，不再重复 unlink，以免误删后来实例的文件。

停止首先关闭写入口并停止 owned 执行；失败时读接口和控制面保留、phase 为 stop_failed，
允许人工核对后显式重试，不接受新的写操作。成功回执表示执行停止、HTTP/数据库关闭、
数据库锁释放；随后完成控制面清理与进程退出。EOF、发送请求成功或 PID 信号成功均不算
停止确认。控制帧限制 16 KiB，客户端等待有界，错误身份/畸形输入不会逃逸事件回调。

崩溃后的 status/stop 不自动清理痕迹。显式 start 仅在发现记录格式/权限有效、旧 PID
明确 ESRCH、socket 明确拒连或缺失时尝试恢复，进入新进程取得两把 owner 锁后再次核对。
PID 存活、权限错误、超时、身份或协议不匹配均拒绝恢复。缺失发现记录但仍有锁或 socket
时仍需人工检查。业务执行仍沿用既有 recover/unknown 门禁，不重放不明结果。

托管启动故意不调用 cron.start；即便持久计划启用，调度也为 not-ready。尚未提供远端
cron 恢复命令，不能通过再次 start 绕过。现有本机前台仍在服务就绪后正常启动 cron。

### 独立验收与限制

主 Agent 另写临时脚本，使用真实系统 Node、隔离数据及回环 fixture 验证：

- 12 项真实进程检查：启动器退出后存活、占端启动仅回滚本次实例、实例身份、鉴权、
  cron 暂停、0600/token 不进入输出/发现/argv、已有实例与错误参数保护、链接及过宽
  权限拒绝、错误身份不能停止、严格停止释放 API/锁、同库 Agent 数据和新实例身份。
- 6 项并发/崩溃检查：双启动恰一个 owner；缺记录有锁时不报 stopped；仅对本次空闲
  测试 daemon 模拟 SIGKILL 后保持 unknown；显式启动安全恢复、新身份与 cron 暂停，
  正常停止后数据库及服务 owner 锁均释放。
- 8 项 SSH 传输检查：临时 ssh2.Server 与现有 SshConnection，临时主机密钥固定校验，
  真实 exec、含空格和字面 shell 符号的路径、断连存活、重连核对同实例、真实回环转发、
  转发鉴权和暂停状态、经 SSH 显式停止。此处是受控传输 fixture，不是产品 SSH 管理器。
- 重构前后各做本机前台真实进程基线，均验证 IPC ready、cron 正常启动、IPC shutdown
  退出 0 和运行锁释放。所有 owned 测试服务、连接及临时数据均已清理。

子 Agent 完整 runtime 回归 121 项通过，包含停止失败保留控制面并重试、错身份、EOF、
超时/超限、缺失记录和写入关闭门禁。服务构建通过；最终提交另执行全仓格式与类型检查。

本检查点未接产品 SSH 主机登记/指纹确认、凭据存储、转发编排、设备目录选择或桌面页；
不验证真实远端机器、macOS 进程或安装包。远端仍需兼容的 Node、服务构建产物及 SQLite
原生依赖，不能把当前 workspace 启动方式当作可分发的单文件安装器。下一检查点接入
本机服务端 SSH 编排，再补设备界面；cron 分批恢复待需求细化后实现。
