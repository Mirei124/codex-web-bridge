# Repository Agent Instructions

Read this file before changing the repo. For deeper context, also read
`docs/engineering-conventions.md` when touching lifecycle, remote runtime, terminal,
Web request, packaging, deployment, or settings behavior.

## Must-Follow Rules

- Commit completed work in small, coherent checkpoints. Once a self-contained change
  is implemented and its relevant checks pass, create a Git commit before starting
  the next independent portion. Do not commit known-broken or partial states merely
  to create a checkpoint.
- Route `RuntimeServiceEvent` values through `runtimeServiceEventConversationId`.
  Conversation updates carry identity in `event.conversation.id`; execution, request,
  steering and tool events use `event.conversationId`. Agent/project events have no
  conversation ID. Update the shared routing helper and regression tests for new variants.
- Keep explicit lifecycle operations strict. If a user asks to stop, exit, delete, or
  destroy a remote resource, propagate failure and update persisted state only after
  success. Reserve best-effort error suppression for rollback and shutdown cleanup.
- Never silently ignore an explicit CLI option because persisted configuration
  already exists. Apply it when supported or return a usage error before lifecycle
  changes such as stopping a running daemon.
- Keep SSH host-key verification shared across CLI and Web entry points. A Web
  confirmation challenge must not persist the host or place its password in daemon
  memory; mutate either only after the confirmed fingerprint has been accepted.
- Pass user-provided remote environment values through the argument-based
  `commandLine`/`shellQuote` path. Never interpolate proxy URLs or other external
  values into remote shell command strings.
- Resolve configured execution programs to absolute paths; do not reinterpret user
  paths or environment values as shell syntax.
- Web requests with an empty body must not send `Content-Type: application/json`.
  Fastify rejects empty JSON bodies before lifecycle handlers can run.
- Start application-managed Codex app-server processes with
  `-c check_for_update_on_startup=false`; do not mutate the execution user's global
  Codex configuration to suppress update prompts.
- Keep repository-wide formatting centralized in the root Prettier config and root
  `pnpm format` / `pnpm format:check` scripts.

## Frontend Theme

- Product direction: replace `animal-island`; use GuGu as the interaction/layout
  reference, with desktop-first light and dark themes. Use Semi Design as the
  component library under the latest user decision; prefer mature components and
  frameworks over custom interaction/style implementations. Visual details are refined
  through the Web Demo and production workbench.
- Confirm scope and interactions through `docs/product` before implementing the Web
  Demo. The final product targets Electron; the Web Demo validates the experience.

## Target Product Architecture

- The latest network target is direct HTTP access to Server/Dashboard listening on
  `0.0.0.0`, replacing application API SSH forwarding. Users provide HTTPS through
  Nginx or another reverse proxy; do not add built-in certificate management. Clients
  use a configured real IP/domain/public origin, never the wildcard bind address.
  Internal CDP/MCP/daemon control endpoints remain private. Keep SSH device-management
  capabilities separate from removing application port forwarding. Server, Dashboard,
  shared transport and remote-device routing now support direct origins. Network access
  requires an explicit public origin; a wildcard bind is never a connection target.
- The target product ships Electron for Linux/macOS, a separately deployable Server CLI,
  and a Dashboard CLI serving a browser workbench. Electron and Dashboard share the
  workbench UI and service contracts; servers own execution, queues, cron, SSH, file/Git,
  persistence, and engine configuration. See docs/product/decisions-2026-11-15.md.
- Delivery scaffolding and verified legacy cleanup are complete. Implement the confirmed
  delivery decisions through small validated checkpoints in docs/implementation/delivery-runtime.md.
  Dashboard has one primary Server per instance and a new temporary access password per
  start; browser clients do not receive Server credentials. Direct HTTP/reverse-proxy
  hosting follows the latest decision in docs/product/decisions-2026-11-15.md.
  Do not claim packaging plans or placeholder CLIs are working installers or WebUI.
- Browser scheduling and operation state remain authoritative on the execution Server,
  but browser capability requires a trusted Electron host on the same machine.
  Reuse the owned Server IPC path; add authenticated local IPC binding for an
  independently started same-machine Server, with one active Electron provider.
  An HTTP address, loopback address or SSH forwarding is never proof of locality.
  CLI Servers without a local Electron host have no browser automation capability.
  Human takeover stays in that providing Electron's native view; Dashboard and remote
  clients do not stream pages, forward input, or take over/review/finish the browser.
  Do not implement standalone Chromium hosting or cross-client control handoff.
  Losing Electron fences browser commands and preserves unknown results; never auto
  replay operations or continue a cancelled execution. Independent Servers survive
  client exit. An Electron-owned Server may be explicitly stopped and restarted while
  its Electron management window remains open. Confirm the old Server, browser and
  presenter closure before reporting stopped or constructing a new host generation;
  failure stays retryable and blocks replacement. Confirmed Electron exit still
  strictly stops its owned Server. This supersedes the earlier exit-only stop rule.
  Independent primary Servers publish a private local binding descriptor; Electron must
  explicitly select it alongside the HTTP connection descriptor. Only the authenticated
  Node IPC path grants native browser control; renderer state contains a capability
  mode, never the descriptor, key or socket path. Normal detach preserves primary tasks.
  If local browser closure is confirmed but an independent Server detach acknowledgement
  is unknown, show a pending-verification notice and allow Electron exit. Preserve Server
  unknown/fenced records; do not stop the primary or invent detach/stop proof. Local
  closure failures and owned/explicit Server stops remain strict.
- Linux x64 Server and Dashboard packaging use a reviewed Node 24.22.3 SEA profile.
  Keep the fixed official base/asset hashes and ABI/ELF checks; a matching version string
  alone is not sufficient. Codex/Claude CLIs and login remain user-provided. Package
  publication must never replace an existing destination; the manifest is the last
  completion marker, not a claim of automatic full runtime validation. Dashboard embeds
  a fresh private production UI build with verified asset/provenance hashes and original
  dependency declarations; do not reuse stale dist or mix user Vite environment values.
  Linux Electron AppImage packaging is implemented with reviewed Electron 45.2.3,
  fixed resource hashes and complete original notices/source snapshots. macOS CLI
  packages and Electron DMG remain separate pending targets.
  Electron Linux delivery is AppImage with a Debian 12 / Ubuntu 22.04+ target baseline
  and bundled native agent-browser; macOS arm64 follows as DMG. Preserve sandboxing
  and verify actual platform behavior before claiming these delivery targets complete.
- Engine configuration is owned by the application. Initialization may explicitly
  import existing native Codex/Claude configuration; later changes affect only
  application-managed data, without continuous synchronization or native config
  write-back. This supersedes the earlier cc-switch reuse requirement under the
  2026-11-10 product decision. The user does not require compatibility or history
  migration for the old application data; do not add a legacy execution path.
- Fix each conversation's Agent and each Agent's engine at creation. Directory changes
  preserve the conversation under the 2026-11-09 product decision; validate engine
  support before claiming runtime support. Do not add directory snapshots.
- Defer extra Agent context processing and cross-conversation background injection
  until major features are largely complete and prompt refinement begins; then revisit
  Memory organization and context injection under `docs/product/decisions-2026-11-12.md`.
  Do not preselect an injection strategy. Subtopics, including completion summaries,
  are deferred out of the current version; cross-device browser invocation is out
  of scope. See `docs/product/decisions-2026-11-11.md`.
