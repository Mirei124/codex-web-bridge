# Architecture

## Product and current stage

The product has three delivery targets: Electron for Linux/macOS, an independently deployable Server CLI,
and a Dashboard CLI serving the browser workbench. The workbench shares service capabilities across clients;
execution and persistent state belong to servers.

Delivery scaffolding and legacy Bridge cleanup are complete. The source Dashboard now has authentication,
fixed RPC/SSE and the shared workbench. Server, Dashboard and remote-device transport support direct
HTTP(S) origins. Same-machine independent Servers support explicit authenticated local Electron
browser binding; ordinary clients receive read-only browser state. Linux x64 Server/Dashboard single-executable and Electron AppImage packaging is implemented.
macOS arm64 CLI/DMG builds have also been exercised on hardware. See [release engineering](release/README.md)
and [the architectural decisions](decisions/README.md).

```text
Electron host ── existing narrow bridge ── Server runtime
                                              │
Browser ── Dashboard CLI          ─────────────┤
                                              ├── engine adapters: Codex / Claude
                                              ├── durable queues / cron / approvals
                                              ├── projects / resources / knowledge
                                              └── direct HTTP(S) → remote worker (SSH management)
```

A Dashboard is a client gateway, not a second scheduler or a separate execution database. Browser users
must not receive an arbitrary service proxy, filesystem access, SSH password or engine credential merely
because the UI runs outside Electron. The gateway owns temporary-password authentication, browser sessions, CSRF checks and a single primary
Server connection; the browser receives neither that connection token nor an arbitrary proxy.

## Code boundaries

- `apps/server`: the actual runtime API, service assembly and CLI. `src/runtime` owns feature modules,
  durable write-before-execute behavior, unknown-result reconciliation and explicit lifecycle operations.
- `apps/desktop`: Electron windows, preload capabilities, the owned local service process, native selection,
  browser presentation and shutdown confirmation. It does not own the execution queue.
- `apps/dashboard`: browser gateway CLI, temporary-password sessions, fixed RPC, SSE fanout
  and one validated in-memory workbench asset graph shared by source and embedded delivery.
- `apps/web/src/workbench`: the shared React workbench with separate narrow Electron and same-origin
  Dashboard adapters. Native-only capabilities stay explicit.
- `apps/web/reference/visual-pilot`: isolated design reference with sample data. Production builds use the desktop and Dashboard entry points.
- `packages/runtime-core`: execution, engine and feature contracts, queue rules and extension boundaries.
- `packages/codex-client`, `packages/codex-runtime`, `packages/claude-runtime`: native protocol/adapters,
  capability validation and engine-specific process control.
- `packages/storage`: SQLite and durable feature ledgers. Data remains on its execution device.
- `packages/remote-runtime`: SSH host management and shell argument quoting.
- `packages/desktop-contracts`: current narrow client/desktop capability contracts; their name does not
  imply a completed transport-neutral browser client.
- [Release guides](release/README.md): separate delivery boundaries for desktop, server and dashboard. Server and Dashboard
  have reviewed Linux x64 SEA profiles; Electron has a reviewed Linux AppImage build. macOS has separate native arm64 CLI and DMG packaging.
- `scripts/desktop`: closed production resources, reviewed Electron/helper/AppImage inputs, ZIP/ELF
  checks and complete original notices/source snapshots for the Linux AppImage publisher.
- `scripts/sea`: audited Node/native inputs, fresh private production UI compilation and module/CSS
  provenance, shared SEA construction, original dependency notices and
  per-file publication without replacement. The manifest is the last completion marker; it does not
  attest full runtime validation merely because a build smoke passed.

See [Source Map](source-map.md) for file-level navigation. Use the linked module for current behavior and the archive for evidence about a particular delivery.

## Execution and identity

The Server and Worker keep [native CLI associations](modules/native-sessions.md) in separate SQLite tables. Linking a CLI session creates no managed Agent or queue entry. Native turns run on the execution device with the local CLI configuration, outside the managed Agent launch pipeline. The service owns only the processes it starts for those turns. Electron and Dashboard share the `nativeSession` bridge. The primary Server forwards requests to the selected Worker and stores a directory of remote associations. Only the execution device persists native history. An open client may retain the last loaded messages in memory while offline.

Each Agent has a fixed engine. An existing managed conversation keeps its Agent and working directory. Selecting another directory opens a local draft on the same execution device and keeps its project assignment. The first accepted message creates a separate conversation. Agent documents belong to the execution device, independent of cwd.
Configuration is application-owned, with explicit native config import and no native write-back.

Managed conversations, group work and Cron runs share the same Agent FIFO. Approvals/questions retain the
execution slot under the current strict-serial policy. Safe retries are bounded; unknown external effects
are reconciled rather than replayed. Persistent intent identities must survive lost acknowledgements.

Cron uses the execution device timezone and existing conversations. The common admission gate allows at
most one Cron run per second into normal queues. Managed services restore enabled scheduling after readiness;
SSH loss does not stop remote scheduling. Manually paused plans stay paused. Bash plans can pause on exhaustion or continue at the next trigger according to their saved failure policy.

## Remote and browser boundaries

Zero-argument Server and Dashboard bind HTTP on `127.0.0.1`. The foreground primary publishes
its actual loopback address and a private discovery descriptor. The default Dashboard uses
a per-instance Unix socket under a stable private directory for all Server HTTP requests and events.
Explicit Server data paths, an explicit Dashboard descriptor or a public origin default to HTTP on
`0.0.0.0`. Public access requires an explicit origin, with HTTPS supplied
by the user's reverse proxy. The private discovery/probe address stays loopback; the Electron-owned
Server explicitly binds loopback. Remote-device business requests use an explicitly configured API origin; SSH still verifies host keys,
manages worker lifecycle and reads private credentials. No application TCP forward is created. Without a
public origin Dashboard accepts only its loopback origin from a real loopback peer. HTTPS origins
use Secure cookies, and proxy forwarding headers never select the allowed origin. SSH device management remains; internal CDP/MCP/daemon control endpoints stay private.
Instance identities and write journals remain required. Transport loss is not proof of stop, and
explicit stop/exit operations persist success only after actual confirmation.

Browser scheduling, leases and durable operation state belong to the execution Server; the browser
itself must be provided by a trusted Electron on that same machine. The owned parent IPC already
supports this. An independent same-machine primary publishes a private binding descriptor and authenticates a single
Electron provider over local IPC. Electron requires explicit connection and binding descriptors; neither
an IP nor a loopback URL proves locality. CLI Servers with no such provider
have no browser capability. Human takeover is restricted to that Electron's native view. Dashboard and
remote clients have no page/input streaming or human-control write surface. Standalone Chromium hosting
and cross-client control handoff are excluded by the latest decision.

Losing the Electron provider fences browser commands and preserves unknown outcomes. It does not
stop an independent Server's other execution or Cron. Electron-owned Server shutdown remains strict;
unknown browser effects are not replayed, and cancelled executions do not receive continuation messages.
The local binding transport is a Node-only server-connection subpath; its descriptor, credential and
socket paths never enter ordinary HTTP or renderer state. Manual browser writes use that private
channel. Normal client exit confirms browser closure and detaches without stopping the primary.
If local browser closure succeeds but independent Server detach acknowledgement is unknown, an
informational notice allows Electron exit while preserving Server unknown/fenced records. This never
stops the independent primary or invents detach/stop proof. Local closure failures, native presentation
cleanup failures and owned/explicit Server stops remain strict.

## 窗口、安全与数据

[main](../../apps/desktop/src/main.ts) 配置隔离的工作台页面（contextIsolation、sandbox，禁用 nodeIntegration）。受信入口通过 [preload](../../apps/desktop/src/preload.ts) 暴露固定的类型化方法。主进程验证发送 frame，分发给本机宿主或 Server；页面不能自行指定任意 IPC 通道。渲染层与 Dashboard 复用 React 工作台与 shadcn/ui 基础组件。详见 [IPC 清单](modules/ipc.md)。

Electron 在系统 appData 下的 cwb_workbench 保存桌面配置，可通过 CWB_DESKTOP_DATA_DIR 指定独立配置目录。独立 Server 默认使用 ~/.local/share/cwb-server；SQLite 保存事务状态，Agent 文档、知识正文和私有凭据按设备分开保存。原生浏览器状态由 Electron 宿主维护。关闭视图与确认退出主进程有不同生命周期，自有服务和独立服务的停止责任见[桌面模块](modules/desktop.md)。

基础记忆和近期会话背景已在普通真人私聊中按设置实现。详细提示词策略仍可调整。Windows 未列入本版打包目标。平台验证见[发布记录](release/README.md)。
