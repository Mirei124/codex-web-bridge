# Engineering Conventions

The active product is the modular runtime and workbench. Sections explicitly marked
as historical describe the retired Bridge and must not reintroduce its execution or
packaging path. Current delivery scaffolding is documented in
[delivery reorganization](implementation/delivery-reorganization.md).

This file keeps only repo-specific pitfalls that have already caused bugs or regressions.

## Incremental Structure Rules

- New workbench frontend components use Semi Design (fixed `2.105.0` for UI/icons).
  Prefer mature library controls and layout frameworks; keep business state in the existing
  clients. React 19 production entries must import `@douyinfe/semi-ui/react19-adapter`
  before using Semi. Public ESM component subpaths avoid evaluating unrelated canvas/Lottie
  code in DOM tests; do not mock Semi controls to make the migration pass.
  Tailwind may serve simple layout utilities. Reuse `tokens.css` and the neutral mapping
  in `semi-theme.css`, and keep body portal theme aligned through `applyWorkbenchTheme`.
  Old `components/ui` controls remain only until their production consumers migrate.
  Keep native browser geometry unchanged during the S1 component foundation work; later
  user-authorized resizable layout requires coordinated renderer/native bounds validation.
- Renderer overlays over a native browser must await confirmed presentation hiding before
  appearing. Use `BrowserClient.coverPresentation`; release restores presentation only,
  never a browser operation or cancelled execution. CSS z-index is not native occlusion proof.
- `apps/web/src/workbench/workbench.css` is frozen to deletions: do not add new feature
  rules or declarations. When touching a feature, migrate its styles to utilities or a
  stylesheet next to that feature. The R1 token extraction is the one-time mechanical
  exception; it preserves the existing rendered values, selectors and breakpoints.
- `apps/server/src/runtime/service.ts`, `apps/server/src/runtime/remotes/service.ts`,
  `apps/server/src/runtime/api.ts` and `packages/workbench-host/src/api-client.ts` may
  only shrink. Put new feature behavior in cohesive modules and register it at the
  composition boundary; move existing code out when touching those areas. Follow
  `conversation-titles.ts`, `remotes/api.ts`, `browser/` and `cron/` as examples.
  Preserve public contracts, classified errors and strict lifecycle semantics; route
  runtime events through `runtimeServiceEventConversationId`.

## Lifecycle Pitfalls

- Apply explicit CLI options even when saved configuration exists. Reject unsupported options before changing lifecycle state.
- Start application-managed Codex app-server processes with `-c check_for_update_on_startup=false`. Leave the execution user's global Codex configuration untouched.

- Explicit stop, exit, destroy, password-change restart, and daemon restart paths must treat remote shutdown as strict, not best-effort. Persisted state should change only after the explicit lifecycle action succeeds.
- First-run startup that generated a one-time password is transactional. If startup fails before the password is delivered, roll back only the config created by that startup attempt.
- A fresh `thread/start` has no resumable rollout until the first accepted turn. Persist rollout availability; do not assume a viewer pane or `codex resume` target exists yet.

## Event And Projection Pitfalls

- `RuntimeServiceEvent` variants carry conversation identity in different fields. Use `runtimeServiceEventConversationId` and update its regression tests when extending the protocol; Agent/project events have no conversation ID.
- Persist pending requests and resolve them carefully across reconnect boundaries. Connection changes can invalidate outstanding interactions.
- For control and CLI surfaces, prefer actionable Fastify response `message` values over generic HTTP `error` text.

- Long-lived SSE must flush ready headers and send periodic comment heartbeats. A
  body-idle timeout can interrupt a healthy connection even after headers arrived;
  a short startup probe does not establish idle stability. Keep heartbeat comments
  out of persisted event sequences, unref/clear their timer on cleanup, and preserve
  authorization invalidation on genuine disconnect. The real Electron source picker
  lost grants after idle reconnects; a 613-second validation passed after heartbeats.
- Abort an owned SSE body reader directly when its stream is cancelled, then remove
  the abort listener during reader cleanup. Aborting fetch alone left the actual
  Dashboard process alive until the next heartbeat, even though its HTTP listener
  had closed. Cover a silent body that does not propagate fetch abort, and verify
  actual process exit rather than only the gateway close Promise.

## SSH And Remote Command Pitfalls

- Pass external values such as proxy URLs through the argument-based `commandLine`/`shellQuote` path for remote commands. Resolve configured executables to absolute paths and treat user paths and environment values as literal data.
- Host and thread prepend PATH settings are literal absolute-directory prefixes, not shell fragments. Thread prefix takes precedence over host prefix.
- Do not rely on a pre-existing tmux server inheriting PATH from the current SSH command. Resolve Codex to an absolute path first and reuse that path in later tmux commands.
- Some SSH servers omit `exit-status` on exec close. Treat a non-empty absolute result from discovery commands such as `command -v` as usable, and recover final status at the `SshConnection.execute` boundary with a per-command shell marker kept out of returned stderr.
- Share SSH host-key verification across CLI and Web entry points. Web confirmation challenges must not persist the host or stash the host password in daemon memory until the fingerprint is explicitly accepted.

- Keep SSH authentication separate from remote HTTP payload redaction. Recursively
  replacing secrets across an entire DTO can corrupt keys, IDs, engine enums and
  directory paths when an SSH password is short. Filter only text payload fields;
  preserve protocol/control fields and verify short credentials through real HTTP.

## Historical Bridge Terminal Pitfalls

- Fresh threads can stay headless. Screenshot, terminal input, and takeover flows must prepare the viewer lazily.
- Standalone control bytes should go through tmux key semantics, while ordinary text and multi-byte escape sequences should stay intact as one raw payload.
- Use a unique tmux paste buffer per terminal text input. Reusing buffer names races under concurrent input.
- Normalize standalone DEL to Backspace at the web terminal boundary.

## Web And Settings Pitfalls

- Do not rely on browser `crypto.randomUUID()` in plain HTTP on a real IP/domain.
  Loopback and HTTPS checks missed a blank workbench after login because they are
  secure contexts. Use the shared client `randomId` helper: native UUID when available,
  otherwise CSPRNG `getRandomValues` UUIDv4; never downgrade to `Math.random`. Validate
  the real non-loopback HTTP page as well as HTTPS, without patching global crypto.

- Test Host validation with `node:http.request` or an actual forwarded connection.
  Node 22.23.4 fetch ignored manual Host overrides in both Dashboard test harnesses;
  a headers object does not prove the transmitted Host. Do not relax a gate to make
  such a test pass.
- Browser cookies are not isolated by port. Parallel Dashboard instances use distinct
  cookie names; logout expires only its own cookie and session, without clearing
  other instances on the same host.

- Electron `contextBridge` copies Error values without custom properties such as
  `statusCode`. Return a safe structured result through preload and reconstruct
  classified errors inside the renderer world. A JSON-envelope unit test does not
  prove classification survives the actual isolated-world boundary.
- Successful HTTP/RPC transport does not imply an accepted engine action. Inspect
  persisted result states such as steering `accepted` / `rejected` / `unknown` before
  clearing a draft or allowing retries; exercise resolved rejection results as well
  as rejected Promises in regression tests.
- Desktop argument validation rejects before host dispatch and must carry an explicit
  400 classification. Preserve unknown classification for host/transport failures;
  do not blanket-convert arbitrary errors into safe validation rejections.
- A tool preview with an `aria-label` needs a nameable semantic role. A bare `pre`
  with that attribute passed component tests but failed the real Electron axe audit;
  use a named region when the preview needs its own accessible name.

- Fastify's current AJV configuration can remove unknown fields before a handler runs.
  For strict capability/identity inputs, reject unsupported fields before schema coercion
  (for example in route `preValidation`); `additionalProperties: false` alone does not
  prove rejection. Verify unknown-field behavior through the real HTTP route.

- Empty-body web requests must not send `Content-Type: application/json`, or Fastify can reject them before lifecycle handlers run.
- Create-thread defaults belong on the server, not in browser-local storage. Load them only for creation, keep resume discovery independent, and fall back to an available host if the remembered host was removed.
- Runtime settings changed through the running server must be persisted and marked as restart-required; the request handler must not try to replace its own daemon process.

- An optional edit field must also be optional in the HTTP validation schema. When the
  renderer omits a private address or credential to preserve it, verify the actual HTTP
  request; a TypeScript optional property or service-only test does not prove this works.

- Verify native Electron view layering with real OS hit testing and native composition pixels.
  `BrowserWindow.capturePage()` captures its page and does not prove sibling views are occluded.
  Do not infer that `BrowserWindow.contentView` is the actual workbench WebContentsView from
  wrapper order alone; keep capture evidence separate from physical input isolation.

## Detailed Notes Moved From AGENTS.md

These notes are not required for every task, but they should be checked when touching
the related subsystem.

### Historical Bridge Startup And Lifecycle

- Treat first-run configuration that contains a generated, one-time credential as
  part of daemon startup. If startup fails before the credential can be delivered,
  remove only the configuration created by that invocation, and only after confirming
  that its complete contents have not been replaced or modified concurrently.
- Keep logical deletion independent from slow network cleanup. Mark the runtime
  detached synchronously and remove the bridge record immediately, then finish SSH and
  forwarding cleanup in the background.
- Daemon shutdown first allows five seconds for graceful `SIGTERM` cleanup, then
  escalates the already validated daemon PID to `SIGKILL`. Keep restart, password
  changes, and explicit stop on this same shutdown path.

### SSH And PATH

- Do not assume remote tmux format output has one exact separator or arrives without
  noise. Parsing for values such as pane dimensions or pane metadata must tolerate
  variant separators like tabs, spaces, or underscores and should ignore unrelated
  surrounding lines when possible.

### Historical Bridge Terminal And Viewer

- Subscribe the old dashboard event socket to every listed thread for cross-thread completion alerts; selected-thread-only subscriptions cannot drive background notifications reliably.
- Treat xterm navigation/function escape sequences as tmux key names rather than pasted bytes.

- Headless canvas does not reliably resolve the CSS generic `monospace` family.
  Choose an installed concrete monospace/CJK font and render screenshots at the actual
  tmux pane dimensions.

### Codex Runtime

- Persisted native thread settings can override a new process configuration. Codex
  `turn/start.effort=null` inherits the old value; it does not clear it. Resolve an
  unspecified effort from the model catalog, persist it before the turn, and pass it
  explicitly. Test the actual model request when changing a saved engine setting.

### Deployment And Packaging

- SquashFS all-root ownership makes 0600 payloads unreadable to ordinary users. Normalize AppDir directories/executables to 0755 and data to 0644 under a private work parent, then verify mounted readability as well as extract-and-run. Keep namespace policy changes confined to test containers; never add a default no-sandbox fallback.
- Build formal Dashboard assets in a fresh private output directory with production mode, disabled env-file/public-directory reads and sanitized Vite environment values. Bind rendered module/CSS provenance to emitted asset hashes; preserve the actual UI vendor declarations, including generated helpers. Never reuse stale source dist or empty a user-selected directory.
- The tested system Node 22.23.4 produced an injected SEA that crashed with SIGSEGV and empty stderr; the reviewed official Node base worked. Pin the actual executable hash before executing a build input, and preserve exit status/signal in bounded diagnostics. Do not infer SEA compatibility from the major/minor version alone.
- SEA config embeds its main-script filename. Generate with relative main/output paths from the private work directory so the binary does not carry private build paths. Keep status-smoke data/HOME/TMPDIR in a separate short canonical temp directory; tying it to a long release parent exceeded the Unix control-socket path limit.
- The reviewed Node 24.22.3 base has no `--license` option (also true of the historical 22.22.1 base). Preserve its exact original LICENSE from the verified archive, validate the recorded hash, and keep the narrow raw-text Git attributes; formatting upstream whitespace changes the audited bytes. Preserve each SDK/vendor declaration rather than relabelling all dependencies MIT.
- Recheck file type, mode, size bounds and identity after opening an input. An initial lstat followed by an unbounded read/copy allowed the same inode to grow before open. Node-base and notice reads now enforce their bounds on the opened descriptor and verify metadata/path after reading.
- Directory rename can replace an existing empty directory. Release publication reserves a fresh directory with exclusive mkdir, links files without replacement, and writes the manifest last. Roll back only owned inodes and retain concurrent foreign content; do not describe this as group-atomic publication.
- When editing `pnpm-lock.yaml`, validate YAML mapping keys for duplicates as well
  as frozen installation. A manual block merge once duplicated inline `name: {}`
  snapshot entries while formatting and type checks still passed. Do not extract
  lockfile blocks with a parser that assumes every entry has an indented body;
  verify existing resolved versions remain unchanged after a narrow dependency edit.
  Also validate the snapshot dependency-reference closure: preserving old mapping
  values does not catch missing leaf snapshots. A later frozen installation exposed
  35 missing leaves and caused pnpm to re-resolve unrelated optional peer variants.
- When using Caddy on non-standard HTTPS ports, remember that `https_port` changes the
  listener port but does not by itself guarantee a `Location` header with `:8443`. If a
  deployment must redirect clients to the explicit HTTPS port, add an `http://`
  redirect block and verify the returned URL with `curl`.
- For IP-only Caddy deployments, do not rely on `tls internal` to satisfy plain
  `curl https://<ip>:8443` tests. IP clients often do not send SNI, so Caddy may fail
  to select a cert. Use a certificate whose SAN includes the IP and point the site at
  explicit cert/key paths, or make the HTTPS site block hostless with `:8443` so it
  behaves like a default server.
- Keep public-IP examples generic in deploy snippets and certificate paths. Replace
  hardcoded production addresses with placeholders so example files do not leak
  environment-specific values or get copied into the wrong deployment.
  The following pkg notes are historical: the old pkg build scripts have been retired.
  They are not a supported packaging path for the new Server or Electron product.

- Build pkg executables from a Node-targeted bundle so workspace TypeScript exports
  and top-level await do not depend on pkg's CommonJS transformer. Keep native modules
  external to the bundle and list their resolved `.node` files as pkg assets relative
  to the pkg config directory.
- When a pkg executable launches its own daemon, set the child `PKG_EXECPATH` to an
  empty string. Otherwise pkg treats the first application argument as a JavaScript
  filename instead of re-entering the packaged default entrypoint.

### Read-only Git Workspaces

- `git diff --no-ext-diff --no-textconv` can still execute repository clean/process
  filters while reading working files. Do not treat these flags as a read-only
  sandbox. Workspace inspection compares bounded file bytes with Git objects;
  no-index diff runs only on owned temporary files with isolated repository context.
  Preserve the raw-comparison label and partial/unverified results in the interface.

- Pass `--no-lazy-fetch` explicitly as well as setting `GIT_NO_LAZY_FETCH`. Git versions
  can ignore environment variables they do not support. Reject an unsupported flag
  before repository commands run; do not fall back to reads that can launch a
  promisor helper or fetch objects. Forward only the fixed upgrade diagnostic through
  the remote error boundary, never arbitrary remote error bodies.

## Repository Cleanup Review (2026-11-18)

- Audited tracked source, script entry points, package scripts, CI, packaging inputs and documentation references. Removed compiler-confirmed unused imports/local bindings; all workspaces pass `tsc --noEmit --noUnusedLocals --noUnusedParameters` without making those flags a new repository policy.
- Consolidated the product index and duplicate conventions; retained product decisions and module validation evidence. Historical implementation plans now point to current architecture and delivery records.
- Retained the reference Demo/build/assets, supported SEA prototype entry, packaging notices/hashes/source snapshots and pending macOS scaffolding. TypeScript ambient declarations are implicit compiler inputs, not orphan modules.
- Left ignored build/release output, local reference checkouts, Hypha records, user notes and untracked reference images unchanged. No whole source or script file was proven obsolete; filename-reference absence alone is not deletion evidence.
- Regression checks: Web 291, Server 401, storage 27, desktop 213 and SSH 10 passed. Desktop passed with `--maxWorkers=1`; concurrent runs exposed intermittent ledger identity-check failures in unchanged local-server tests. SQLite suites used Node 22.22.1 with the binary hash pinned in `scripts/sea/reviewed-bases.json`; no dependency rebuild or lockfile change was needed.
