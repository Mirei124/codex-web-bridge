# 本机真实运行时原型

本机 Server 提供运行时 API。当前支持本机 Codex/Claude 的 Agent/会话创建、真实执行、原生审批/输入、取消、SQLite 持久化、HTTP 查询与 SSE 事件流。Electron 的 Codex/Claude 工作区已接入，见[桌面说明](desktop-runtime.md)；远端设备的连接与归属见[远端运行时](remote-runtime.md)。

服务端现支持设备全局 Skills/MCP 登记、各 Agent 显式启用和执行版本固定。Skill 引用
原目录，外部修改在下一轮读取；两引擎实际加载、混选 MCP 与重启恢复已验证。API、
支持范围和证据见[资源库实现](resource-library.md)，资源桌面界面也已独立验收。

## 启动

先构建服务及依赖：

```sh
pnpm --filter @cwb/server... build
node apps/server/dist/runtime/cli.js --data-dir /tmp/cwb-product-runtime --token-file /tmp/cwb-product-runtime/local-token --port 0
```

也可使用 `pnpm --filter @cwb/server run dev:runtime` 加相同参数。`--codex` / `--claude` 可指定绝对可执行路径；省略时从 PATH 的绝对目录发现，缺少一个引擎不阻止其他引擎启动，显式无效路径则报错。执行使用应用自有配置，必须先创建或显式导入配置并绑定到同引擎 Agent，不自动沿用原生登录态或改写原生用户配置。真实执行会产生应用管理的原生会话历史和模型用量。配置 API 见[自有引擎配置](engine-configuration.md)。

服务只绑定 `127.0.0.1`，启动日志输出实际端口与 token 文件路径，不输出 token。新 token 文件权限为 0600；已有 token 文件权限过宽会报错。所有 API 都要求 `Authorization: Bearer <文件中的值>`，不提供产品账号注册。

启动使用数据目录单实例锁。死进程锁的回收由独立原子 guard 串行保护；如果 guard 遗留或锁格式无效，需人工核对进程后处理，不自动删除无法确认归属的锁。

## 最小调用示例

把 `CWB_RUNTIME_URL` 改为启动时打印的地址。先通过配置 API 或桌面建立一份可用的 Codex 应用配置；以下代码选择已存在的配置，在临时目录启动一个真实模型回合，只要求回复固定字符串，不请求工具；它不是默认测试的一部分。

```sh
CWB_RUNTIME_URL=http://127.0.0.1:实际端口 CWB_RUNTIME_TOKEN_FILE=/tmp/cwb-product-runtime/local-token python3 - <<'PY'
import json, os, tempfile, time, uuid
from urllib.request import Request, urlopen

base = os.environ['CWB_RUNTIME_URL']
with open(os.environ['CWB_RUNTIME_TOKEN_FILE']) as f:
    token = f.read().strip()

def api(method, path, payload=None):
    headers = {'Authorization': 'Bearer ' + token}
    data = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(payload).encode()
    request = Request(base + path, data=data, headers=headers, method=method)
    with urlopen(request, timeout=15) as response:
        return json.load(response)

agent_id, conversation_id, execution_id = [str(uuid.uuid4()) for _ in range(3)]
profiles = api('GET', '/engine-configurations?engine=codex')
if not profiles:
    raise RuntimeError('Create or import an application-managed Codex configuration first')
with tempfile.TemporaryDirectory(prefix='cwb-http-smoke-') as cwd:
    api('POST', '/agents', {'id': agent_id, 'engine': 'codex'})
    api('POST', '/agents/' + agent_id + '/engine-configuration', {'configurationId': profiles[0]['id']})
    api('POST', '/conversations', {'id': conversation_id, 'agentId': agent_id, 'cwd': cwd})
    api('POST', '/executions', {
        'id': execution_id, 'conversationId': conversation_id,
        'input': 'Reply exactly CWB_HTTP_OK. Do not use tools, browse, read files, or execute commands.'
    })
    for _ in range(120):
        execution = api('GET', '/executions/' + execution_id)
        if execution['status'] in ['completed', 'failed', 'cancelled', 'unknown']:
            print(json.dumps(execution, ensure_ascii=False))
            break
        time.sleep(0.5)
    else:
        api('POST', '/executions/' + execution_id + '/cancel')
        raise RuntimeError('Execution timed out; cancellation was requested')
PY
```

空 body 的取消/核对请求不带 JSON Content-Type。创建项目/会话目录是用户已有目录，不由 API 自动创建。示例临时目录删除后，不应在同一会话继续工作；实际续聊应使用持久目录。

## API 与事件

| 路由                                | 用途                                                      |
| ----------------------------------- | --------------------------------------------------------- |
| GET `/health`                       | 持久化/生命周期健康状态                                   |
| GET `/engines`                      | 引擎可用状态与能力                                        |
| GET `/snapshot`                     | Agent、会话、执行、待处理请求与一致的事件游标             |
| POST `/agents`                      | 创建固定引擎的 Agent，支持可用的 codex / claude           |
| POST `/conversations`               | 创建固定 Agent 的会话与绝对工作目录                       |
| POST `/conversations/:id/directory` | 空闲时切换已有目录，保留原会话与 native thread            |
| POST `/steering`                    | 记录并追加到指定 active turn；重复相同 ID 只读返回        |
| POST `/executions`                  | 持久化意图后排队执行                                      |
| GET `/executions/:id`               | 查询持久状态及回复                                        |
| POST `/executions/:id/cancel`       | 确认取消；未能确认时返回错误                              |
| POST `/executions/:id/reconcile`    | 只读查询原生历史，核对指定 native turn，绝不启动新回合    |
| POST `/requests/respond`            | 提交原生审批或用户输入；requestId 保留数值/字符串原始类型 |
| GET `/events?after=N&limit=200`     | 按持久化序号回放事件                                      |
| GET `/events/stream?after=N`        | 带鉴权 header 的 SSE，先回放后持续输出                    |

目录切换 body 为 `{cwd}`，要求绝对且已存在；未完成执行存在时返回 409。
插话 body 为 `{id, conversationId, executionId, attempt, nativeTurnId, input}`，目标字段取 snapshot
当前 running 执行。`accepted` 仅表示原生接受，不表示已经消费；`rejected` 明确未接受，
`sending`/`unknown` 不得自动用新 ID 重发。相同 ID/内容重复请求只读返回原记录。
追加记录在 snapshot.steering 和 steering.updated 事件中，原 execution.input 不变。该能力当前
仅支持 Codex；Claude 明确拒绝，不将插话变成新的模型回合。

审批 body 为 `{executionId, requestId, attempt, nativeTurnId, decision}`，decision 仅支持 accept、decline、cancel。用户输入使用 `{executionId, requestId, attempt, nativeTurnId, answers}`，answers 为问题 ID 到字符串数组的映射。接口返回 submitted 表示已发送，不代表原生操作已执行成功；原生确认或执行结束后使待处理项失效。未知/过期请求不能继续批准。

客户端可先读取 snapshot，再从 snapshot.sequence 开始接 SSE；中断后按最后处理的 sequence 恢复。事件归属统一通过 `runtimeServiceEventConversationId` 处理，与旧 Bridge 的 ServerEvent 协议分开。SSE 使用 fetch 流传递鉴权 header，token 不放 URL。慢消费者连接会结束，可通过游标回放。

## 可靠性边界

- 执行意图、running/attempt 状态、输出和终态均先写 SQLite，再启动底层或发布事件。观察者不是数据库提交路径。
- 写入失败使服务 faulted，阻止新执行以及已排队项绕过；不会把内存状态当作已落库。输出保存失败会停止当前 owned app-server，而不是让异常穿透协议回调杀死 daemon。
- 重启不重放：原 running/retrying 变为 unknown，queued 变为 paused；unknown 锁住对应 Agent，其他 Agent 可运行。此状态投影不等于已核实原生停止。
- Codex 只有找到对应 native turn 的明确终态，核对接口才能解除 unknown；历史不可读、没有 turn ID 或仍运行时保持 unknown。Claude 只读终态核对尚未实现，保持 unknown，不借用 Codex 历史处理。
- SIGINT/SIGTERM 先尝试取消所有本服务拥有的运行与排队项，停止失败会传播并保留 API/数据库用于检查。自然完成与取消竞态以实际终态为准，不把 completed/unknown 覆盖为 cancelled。
- 模型回合与后台终端资源不是同一生命周期。此原型尚未实现所有后台终端的清理确认，不能声称关闭服务等于所有 detached 工具进程停止。
- 两引擎均已验证保留原生身份切目录；等待不释放 Agent 执行位。应用自主配置管理已替代 cc-switch。长期授权、资源工具启用和远端 SSH 等仍属后续检查点。

## 检查

受控 API 测试不调用真实模型，覆盖 HTTP→SQLite→JSONL fixture 子进程的完整审批链路、真实 loopback SSE、取消竞态、未知状态锁与只读核对、数据库故障关闭执行入口，以及并发服务锁回收。

```sh
pnpm --filter @cwb/server exec vitest run src/runtime/service.test.ts src/runtime/instance-lock.test.ts
pnpm --filter @cwb/storage test
pnpm --filter @cwb/runtime-core test
pnpm --filter @cwb/codex-runtime test
```

2026-11-09 主 Agent 独立验证通过：真实 HTTP→Codex→SQLite 输出与终态；优雅退出后新服务进程读回相同数据库；同 conversation 的第二个真实模型回合能回忆第一个回合的固定标记。临时数据库/token 与 owned 服务已清理。真实原生审批与中断尚未实测，当前对应证据来自受控子进程 fixture。

审批目标取当前 pending 的 attempt/nativeTurnId。服务先持久化 responding 意图再发送，
submitted 仅表示已发送，等待 native resolved；发送结果未知标 unknown，不自动重发。
旧 attempt 的相同 RPC ID、缺目标、请求已提交或失效均拒绝。重启 pending/responding/submitted
转 unknown，不自动批准。当前不支持本会话/永久授权；file-change grantRoot 涉及会话目录
授权，批准操作拒绝，仍可拒绝或取消。

远端阶段新增显式托管 service start/status/stop，沿用相同运行时基础但保持 cron 暂停；
本机前台命令与 Electron IPC 行为不变。当前支持范围与后续 SSH 集成见
[远端运行时](remote-runtime.md)。

本机服务已新增 /remote-hosts 主机指纹预览/确认、显式 SSH 连接/转发、固定 snapshot
和持久化 start/stop 意图。超时/断线不重放，退出需严格确认已管理远端停止；
恢复入口及尚未接通的设备 UI/目录/执行范围见[远端运行时](remote-runtime.md)。
