# Local Codex runtime adapter

This checkpoint provides an actual owned `codex app-server --listen stdio://` process and an engine adapter. It reuses `@cwb/codex-client` for initialization, RPC correlation, request timeouts, approvals and user input; `StdioCodexTransport` only adds JSONL framing and process lifecycle. Existing WebSocket callers are unchanged.

Start arguments include `-c check_for_update_on_startup=false`. The executable and working directory must be absolute paths; `resolveCodexExecutable` searches literal absolute PATH entries and resolves the installed executable. Production receives application-owned launch configuration and a stable private native home; it does not use the user's native credentials/configuration as a runtime fallback.

Each attempt owns a POSIX app-server process group, uses a native thread ID saved by the supplied session store, and resumes that native thread on later attempts. `sessions.save` must finish durably before `turn/start`; pending approval/input callbacks must also persist before publishing. Native command/file approvals and structured user input require explicit responses. Unsupported request types are rejected, never silently approved. Pending requests are invalidated on terminal completion or interruption. Windows process-tree confirmation is not implemented and the service reports this engine unavailable there.

Explicit selected MCP stdio/Streamable HTTP definitions are applied through native
thread configuration. `config/read(cwd)` first enumerates inherited servers and
disables unselected entries before thread startup, then paginated native status
must confirm every selected server is connected without tools/list errors. Empty
tool catalogs are valid. Failed readiness sends no model input and does not save a
fresh empty thread binding. Pre-turn cancellation confirms owned group exit without
waiting for a model turn; running-turn cancellation still requires native terminal
confirmation.

Application-selected Skills use explicit extra roots and per-thread path enablement;
every discovered unselected path is disabled. The selected path must be present
under its exact frontmatter name or verified generated-plugin-qualified name before
any model input. The engine HOME is private; native shell policy restores the
original tool HOME for ordinary Git/SSH command behavior. The service prepares
stable per-Agent Skill containers from authoritative source directories, freezes
content hashes before execution, and verifies the same files across safe retries.
Missing sources fail new executions without old-stage fallback. No additional
cross-conversation context or memory injection is introduced.

An interrupt RPC acknowledgement is not a stopped execution: cancellation waits for the matching `turn/completed` event. A missing confirmation rejects cancellation and keeps the core slot occupied. Initialization failure stops the owned process. Stop waits are bounded and unsuccessful confirmation is surfaced through `onLifecycleError`; a subsequent cancellation can retry cleanup. No failure is classified safe for automatic replay by this adapter.

`completion` concerns the model attempt, not every background resource created by tools. Background terminals and explicit resource exit need separate lifecycle implementation; stopping this owned app-server must not be advertised as proof that all detached tools have stopped.

## Verification

Protocol fields were checked against installed `codex-cli 0.166.0` generated types and the [official Codex app-server documentation](https://learn.chatgpt.com/docs/app-server). No generated upstream source is vendored.

- `pnpm --filter @cwb/codex-runtime test`: controlled JSONL subprocess fixtures; does not call a model.
- `CWB_CODEX_STDIO_SMOKE=1 pnpm --filter @cwb/codex-runtime test`: additionally verifies the installed executable, initialization and thread listing; no model turn.
- `CWB_CODEX_MODEL_SMOKE=1 pnpm --filter @cwb/codex-runtime test`: explicitly opts into one real model turn using the existing Codex account/configuration, with a temporary directory, fixed response request, no requested tools and a 45-second timeout. It creates native Codex history and may consume model usage. No credentials or provider configuration are changed. Tool approval requests fail the smoke without granting them.

The installed stdio handshake/list smoke has passed in this workspace. On 2026-11-09 the parent agent independently ran the explicit model smoke successfully: one real turn returned the fixed marker in about 13 seconds. This validates the adapter, not the HTTP/SQLite end-to-end chain; fixture output is not model output.

## Remaining integration

HTTP/SQLite service composition is provided separately by `apps/server/src/runtime`; see `docs/developer/implementation/local-runtime.md`. This package remains independent of persistence and HTTP. Same-thread directory changes and native steering are supported. Waiting-slot release, strict tool-boundary insertion, deliberately detached/background-terminal cleanup and full MCP elicitations remain outside the accepted capability boundary.
