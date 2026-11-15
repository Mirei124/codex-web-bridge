# Architecture

## Product and current stage

The product has three delivery targets: Electron for Linux/macOS, an independently deployable Server CLI,
and a Dashboard CLI serving the browser workbench. The workbench shares service capabilities across clients;
execution and persistent state belong to servers.

The current reorganization creates their directory/build/package scaffolding and removes the superseded
Bridge. Dashboard transport, authentication, installation formats, browser hosting and multi-client lifecycle
are not implemented by this scaffolding. See [the scope](implementation/delivery-reorganization.md) and
[the product decision](product/decisions-2026-11-15.md).

```text
Electron host ── existing narrow bridge ── Server runtime
                                              │
Browser ── Dashboard CLI (planned) ─────────────┤
                                              ├── engine adapters: Codex / Claude
                                              ├── durable queues / cron / approvals
                                              ├── projects / resources / knowledge
                                              └── SSH → remote loopback Server runtime
```

A Dashboard is a client gateway, not a second scheduler or a separate execution database. Browser users
must not receive an arbitrary service proxy, filesystem access, SSH password or engine credential merely
because the UI runs outside Electron. Exact gateway authentication and connection management are deferred
to the next design discussion.

## Code boundaries

- `apps/server`: the actual runtime API, service assembly and CLI. `src/runtime` owns feature modules,
  durable write-before-execute behavior, unknown-result reconciliation and explicit lifecycle operations.
- `apps/desktop`: Electron windows, preload capabilities, the owned local service process, native selection,
  browser presentation and shutdown confirmation. It does not own the execution queue.
- `apps/dashboard`: the browser gateway CLI delivery boundary. Initially a clearly incomplete scaffold,
  not a functioning replacement for the Electron bridge.
- `apps/web/src/workbench`: the actual React/shadcn workbench. Existing desktop adapters remain explicit;
  a Web transport must be added before claiming browser support.
- `apps/web/src/demo`: interaction reference only, not the production Dashboard implementation.
- `packages/runtime-core`: execution, engine and feature contracts, queue rules and extension boundaries.
- `packages/codex-client`, `packages/codex-runtime`, `packages/claude-runtime`: native protocol/adapters,
  capability validation and engine-specific process control.
- `packages/storage`: SQLite and durable feature ledgers. Data remains on its execution device.
- `packages/remote-runtime`: SSH connection, forwarding and shell argument quoting used by server modules.
- `packages/desktop-contracts`: current narrow client/desktop capability contracts; their name does not
  imply a completed transport-neutral browser client.
- `packaging`: separate delivery plans for desktop, server and dashboard. A plan is not an installer.

See [Source Map](source-map.md) for file-level navigation. Historical implementation documents describe
incremental checkpoints; later completion sections supersede earlier pending-work notes.

## Execution and identity

Each Agent has a fixed engine and each conversation a fixed Agent. Changing directories retains conversation
identity when the engine supports it. Agent documents belong to the execution device, independent of cwd.
Configuration is application-owned, with explicit native config import and no native write-back.

All conversations, group work and Cron runs share the same Agent FIFO. Approvals/questions retain the
execution slot under the current strict-serial policy. Safe retries are bounded; unknown external effects
are reconciled rather than replayed. Persistent intent identities must survive lost acknowledgements.

Cron uses the execution device timezone and existing conversations. The common admission gate allows at
most one Cron run per second into normal queues. Managed services restore enabled scheduling after readiness;
SSH loss does not stop remote scheduling. User-paused and failed plans remain paused.

## Remote and browser boundaries

Remote APIs listen on loopback and are reached through verified SSH forwarding. Host fingerprints,
instance identities and write journals apply across entry points. Transport loss is not proof of stop.
Explicit stop/exit operations persist success only after actual confirmation.

The current embedded-browser host belongs to Electron and is coordinated through server capabilities.
Dashboard browser hosting and streamed takeover need a separate adapter and design; serving the existing
HTML cannot provide them. Cross-device Agent browser invocation remains outside scope.

The present Electron-owned shutdown behavior remains until independently managed Server connections
and multi-client ownership are designed. Closing a browser page is not yet an implemented stop/detach policy.

## Deferred product scope

Memory organization/context injection is deferred until prompt refinement after major features are largely
complete. Subtopics are deferred from this version. Windows engine process-tree shutdown, macOS execution
and install-package validation must not be inferred from Linux builds or scaffolding.
