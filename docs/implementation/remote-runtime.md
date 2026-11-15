# 新运行时远端服务

2026-11-11：资源库桌面检查点完成后，用户授权继续下一阶段。远端继续采用执行设备上的
同一新版服务、远端回环监听与 SSH 转发；不接入旧 Bridge 的 tmux/Codex 执行路径。

## 当前网络行为（2026-11-15）

下文早期回环/SSH 转发内容保留为历史验收。当前 Server 默认业务监听 `0.0.0.0`，
外部 origin 显式配置，HTTPS 由用户反代。远端登记必填 `apiOrigin` 和固定 `remotePort`
（1–65535），与 SSH hostname/端口独立；可使用不同的反代外部端口。SSH 继续核对
主机指纹、worker 角色、实例和配置，负责服务启停及读取私有 token；业务 API 直接
访问登记 origin，不建立 SSH 应用端口转发。内部 daemon 控制 socket/CDP/MCP 仍私有。

缺少 origin/固定端口的旧登记明确拒绝，原文件不改写；不会猜测地址、迁移或删除数据。
重新连接仍需核对状态，unknown 原写操作不自动重发，停止必须确认目标实例。真实 HTTP、
HTTPS 反代、禁止 TCP 转发的受控 SSH 和 Chromium 设备表单验收见
[交付实施检查点②/③](delivery-runtime.md)。这些不等同于第二台物理主机或 macOS 验收。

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
原生依赖，不能把当前 workspace 启动方式当作可分发的单文件安装器。SSH 编排的后续
实现与证据见下节；设备界面和 cron 分批恢复仍需继续。

## SSH 编排服务端检查点

代码检查点 `be2dbe0` 把 SSH 管理放在本机服务内，新增私有主机登记与有限 API，不接旧 Bridge 的
主机表或执行路径。远端 node、服务入口、数据/token 路径和可选引擎路径均由用户明确
配置，不自动安装。先不做主机编辑/删除、Electron 设备页、目录选择或 cron 恢复。

- 指纹预览只接主机配置，不接受密码；确认绑定 previewId、主机/端口和用户确认指纹，
  重新核对后才登记。统一 host-key 规则支持新版私有 known-hosts 路径，保留旧入口行为。
- 密码只由 connect/start/stop 显式提交，不落盘；关闭连接后丢弃。也可显式选择 SSH agent
  或本机 identity 文件，不隐式探测用户私钥。连接实际始终核对已确认主机指纹。
- connect 只读远端服务 status，建立回环转发后用私密 token 核对健康和 snapshot；
  不隐式启动服务。公开回复不含 token 或本地转发 URL。disconnect 不代表远端已停止。
- start/stop 先持久化操作意图；同 operationId 重复请求只读原结果，异内容拒绝。
  超时/断线或重启时未确认的操作保留 unknown，不自动重放；后来的状态查询不冒充
  原操作成功。远端 stop 明确绑定已核对的 instanceId，避免误停后来替换的新实例。
- 远端状态与数据通过固定只读入口查询，不给 renderer 通用远端请求代理。
  服务退出还需确认所管理的远端停止，失败保留检查入口，不能仅关闭隧道就报告全部停止。

独立验收使用隔离本机服务、临时 SSH 主机密钥与真实 SSH exec/转发、同一新版远端
托管服务。覆盖指纹确认前无登记或凭据留存、指纹变化拒绝、断连不改 stopped、显式
生命周期幂等与 unknown、重连同实例/持久状态、错误 stop 身份不影响新实例和数据隔离。
本段为本批边界，实际接口与独立验收如下。

### 接口与持久状态

共享准备检查点 `c93ed6e` 保持旧入口兼容，增加有界 SSH 命令、断连观察和严格
传输关闭；旧 client 的迟到 close 不影响新连接。`service stop` 可加
`--instance-id UUID`，在控制 RPC 前核对，错目标返回 INSTANCE_MISMATCH。

主机元数据和操作 journal 位于本机运行数据目录的 `remotes/hosts.json`，0700/0600
新建私有目录/文件并使用版本冲突检查；`remotes/known_hosts` 与旧 Bridge 分开。
密码与远端 token 不落入这些记录。首批不支持加密身份文件口令、主机编辑、删除或安装。

| API                               | 行为                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- |
| POST /remote-hosts/preview        | 验证完整主机配置并读取指纹，返回 previewId/fingerprint/expiresAt；不接受密码 |
| POST /remote-hosts/confirm        | 仅 previewId/fingerprint，重新核对后登记                                     |
| GET /remote-hosts                 | 已确认主机列表                                                               |
| POST /remote-hosts/:id/connect    | 可提供本次 password，只查状态并连接，不启动服务                              |
| POST /remote-hosts/:id/disconnect | 无请求体，严格释放 SSH/转发；不停止远端服务                                  |
| GET /remote-hosts/:id/state       | 无凭据的连接状态和已核对实例信息                                             |
| GET /remote-hosts/:id/snapshot    | 固定只读远端 snapshot 与本机连接状态                                         |
| POST /remote-hosts/:id/start      | operationId、expectedRevision、可选 password；显式启动                       |
| POST /remote-hosts/:id/stop       | 同上且必须 instanceId；显式停止目标实例                                      |
| GET /remote-hosts/:id/operations  | 非私密操作意图与 sending/accepted/rejected/unknown 结果                      |

preview 配置字段为 id/name/hostname/port/username/authentication、可选 identityFile，
远端 node/serverEntry/dataDir/tokenFile、可选 codex/claude/remotePort。id 为 UUID，
路径必须绝对，hostname 不允许命令选项或控制字符；认证显式选择 password、identity-file
或 ssh-agent，不探测用户默认私钥。确认有效期为一分钟，实际连接仍强制校验登记指纹。

生命周期 RPC 返回 `{operation, state}`；HTTP 200 本身不表示动作 accepted。
同 ID 同意图只返回已有结果，不重新认证或执行；同 ID 异意图拒绝。发送前校验/认证
拒绝与已发送后不明结果分开，启动/停止回执缺失时不重试。进程重启将 sending 标为
unknown；不会因为后来查到服务存在或已停止，就改写原操作为 accepted。

同主机的连接/生命周期操作互斥，防止晚到结果覆盖新状态。token 经已校验指纹的 SSH
执行固定 Node 读取脚本获取：常规文件、owner 与私有权限、NOFOLLOW/NONBLOCK、有界读取及
读前后元数据检查；本机身份文件同样避免 FIFO/链接替换造成阻塞。snapshot 有大小/时间
限制，并在读取前后核对控制实例，不能把固定端口上的新服务当成旧实例。

### 退出与故障恢复

本机关闭先同步封闭新远端工作，等待在途连接/生命周期操作收尾，再逐个严格停止当前
管理的实例；本机执行也尝试停止，合并报告失败。未获启动确认的主机同样保留为待核对，
不能因为尚无 instanceId 就漏掉可能已启动的服务。SSH 丢失或显式 disconnect 只影响传输，
不把远端标作 stopped；密码不保留到下次连接。

停止失败时本机保留 API/控制面与只读查询，禁止新业务写入；仅放行已管理主机的 connect
核对和绑定实例的 stop，用于重新提供密码并恢复。权威 status 确认无服务时可释放待核对
owner，原 unknown journal 仍保留。用户核对、停止后可再次退出。

本机服务重启不自动连接主机清单、启动服务或重放 journal。用户必须重新认证和连接，
再读取远端持久状态；本批没有实现 Electron 的离线“仅断开退出”对话框与用户授权入口。
因此不能把服务端保护已实现视为完整桌面退出流程已完成。

### 本批独立验收

主 Agent 另写脚本，使用隔离本机服务、临时回环 SSH 主机、真实 SSH exec/转发和真实
新版托管服务完成 35 项场景检查，全部通过：

- 主流程 11 项：预览拒绝密码、确认前无登记/认证、指纹确认、connect 不启动、启动意图
  幂等、实际鉴权 snapshot、公开/磁盘无 SSH 密码或远端 token、错实例拒停、严格断开、
  SSH 断线后同实例重连、丢停止回执 unknown 不重放与后续核对不改 journal、正常退出。
- 主机密钥 5 项：登记后同端口换真实密钥，连接在发送密码或远端命令前被拒；状态不伪装
  stopped，未接管的握手失败不阻塞正常本机退出。
- 退出竞态 4 项：扣住已完成远端启动的回执后请求本机退出，确认本机等待收尾、纳入 owner，
  停止该实例后才退出 0，两端运行锁均释放。
- 丢启动回执 7 项：unknown 后退出失败保留检查入口、禁止新工作、允许已管理主机重新
  认证/核对及显式停止；原 journal 不升级，重试退出正常。
- 本机崩溃重启 8 项：仅终止本次隔离服务，sending 恢复为 unknown；登记保留、无自动
  SSH/启动或同 ID 重发，密码未持久化，重新认证恢复相同远端实例，显式停止后原 journal
  仍 unknown，最终正常退出 0。

另独立验证旧实例停止请求不会停止替换后的新实例，以及正确实例停止确认，两项均通过。
所有 owned fixture、服务、连接和临时数据已清理；没有请求外部模型或用户远端主机。
共享 SSH 25 项及旧 runtime-manager/control/server/daemon 54 项回归通过，构建与全仓检查
通过。新编排完整 runtime 127 项回归通过，覆盖持久化失败不发送 SSH、意图幂等与冲突、
退出竞态、unknown 启动核对 stopped 后释放退出保护、unknown 停止及进程重启恢复。
服务构建通过；不以受控 fixture 当作真实远端部署。

设备窄桌面接口、中央页、远端目录和真实双引擎执行、原生仅断开退出已在后续检查点
完成，详见[设备与远端会话桌面链路](remote-desktop.md)。当前明确使用 snapshot 轮询；
SSE 聚合、cron 分批恢复及安装包/真实远端部署仍需各自验收。

## 2026-11-14 托管 Cron 恢复完成

用户已确认手动启动服务后自动恢复、每秒最多放行一个、SSH 断连继续调度。
当前已完成托管自动恢复、动态 running/suspended 状态、原触发纯 GET 和设备计划页面；
本机复用同一单次放行规则。前文暂停/尚待细化描述保留为历史检查点，当前规则以
[SSH Cron 实现与验收](remote-cron.md)为准。暂停/失败计划不自动启用，unknown 不重放，
正常应用退出仍严格停止服务。部署与跨平台验证继续承接。
