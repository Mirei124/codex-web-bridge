# Runtime core

Framework-independent, single-process execution scheduler. This is the first rewrite checkpoint, not a complete product backend. Existing Bridge and Demo remain unchanged.

- An Agent's engine and a conversation's Agent are immutable identities.
- Executions are internal records. One Agent holds one execution slot across all its conversations; different Agents can progress independently.
- Every attempt passes the mandatory authorization callback and execution hooks. Only `EngineFailure` explicitly marked safe may retry, with three retries after the initial attempt. Unknown outcomes and cancellation are not automatically replayed.
- Engine completion must settle only when that model attempt has ended. Background resources such as terminals have a separate explicit lifecycle. Cancellation must resolve only after stop is confirmed; failure propagates without releasing a live execution's slot. Adapters must scope cancellation to their own execution.
- Output is fenced by attempt. Events contain the conversation ID and immutable execution snapshots. This package does not add variants to the legacy protocol's `ServerEvent`; service integration must map through the shared routing boundary.
- Event listeners are observation only and their failures are isolated. They must not be used as a transactional storage boundary. SQLite write-before-execute and recovery integration belong to the next service checkpoint.
- Built-in modules receive submission, observation and pre-execution hook interfaces, without raw engine handles. Setup must finish before submitting; a failed setup rolls back registered hooks/listeners. These are trusted in-process modules, not a sandbox for arbitrary third-party code. Standalone tool invocation/permissions are not exposed yet.

## Explicit limits

No native adapter, HTTP API, persistence, process startup, approval-response transport, waiting-slot release, tool-boundary insertion, cron or Electron integration is included yet. Engine capability flags express integration requirements; this scheduler does not implement waiting/resume or tool insertion even if an adapter advertises them. Directory changes preserve the conversation but reject until an adapter declares verified support and the conversation has no unfinished work.

Retry delays, retryable error classification and startup recovery require service integration. Immediate safe retries here are a core default, not the cron startup-stability policy. No stored execution is automatically replayed after a restart.

Run `pnpm --filter @cwb/runtime-core test`, `typecheck`, and `build` for this package.
