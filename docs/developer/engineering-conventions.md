# Engineering Conventions

## Workbench and module boundaries

- Use the shared shadcn/ui components under `apps/web/src/workbench/components/ui` and theme tokens in `tokens.css`. Keep business state in feature clients. Apply the theme to each window document and mount Radix portals in the owning document through `PopoutDesignProvider`.
- The [visual pilot](development.md#视觉试点) uses React, shadcn/ui, Radix and Tailwind CSS 4. Reuse the existing UI primitives. Keep sample data and preview entry points out of the desktop and Dashboard builds. Check menus and dialogs in both themes, including controls rendered outside the page root.
- Read [DESIGN.md](../../DESIGN.md) before UI work. Keep `apps/web/src/workbench/workbench.css` limited to Tailwind and theme imports and source discovery. Document-wide defaults belong in the base layer of `apps/web/tailwind.css`. Use shared UI variants for appearance and Tailwind for layout. Only the documented exceptions qualify for a CSS module.
- Keep background diagnostics in the owning service's event log. In normal views show the result, any action the user needs to take and failures that affect their work. Avoid banners for internal progress, automatic fallbacks or cleanup details. Reuse persisted events when available and never log private inputs, credentials or raw engine output for presentation changes.
- Keep `apps/server/src/runtime/{service.ts,remotes/service.ts,api.ts}` and `packages/workbench-host/src/api-client.ts` shrinking. Extract feature logic and register it at the existing composition boundary.
- Before displaying an overlay above the native browser, await `BrowserClient.coverPresentation`. Releasing the cover restores presentation only. Verify occlusion and input isolation with OS-composited pixels and physical hit testing.

## Lifecycle and engine settings

- Apply explicit CLI options even with saved configuration. Reject unsupported options before stopping or restarting a service.
- Confirm explicit stop, exit, restart and destroy operations before persisting success. Propagate failures. On first-run startup failure, roll back only configuration created by that attempt.
- Launch managed Codex app-server with `-c check_for_update_on_startup=false`. Leave the user's global configuration untouched.
- Codex inherits the previous thread effort when `turn/start.effort` is null. Resolve the model default, persist the effective effort and pass it explicitly.

## Event and projection pitfalls

- Route `RuntimeServiceEvent` through `runtimeServiceEventConversationId`. Conversation updates carry identity in `event.conversation.id`; Agent and project events have no conversation ID. Extend the helper's regression tests with new variants.
- Persist pending requests across reconnects. Check the recorded outcome before clearing drafts or offering retries. Reconcile unknown writes against the original request.
- Flush SSE headers and send idle heartbeats outside the persisted event sequence. On cancellation, abort the owned body reader and clear heartbeat timers. Test process exit with a silent upstream.

## SSH and HTTP boundaries

- Share SSH host-key verification across CLI and Web. Persist the host and retain its password only after fingerprint acceptance.
- Pass external values through the argument-based `commandLine`/`shellQuote` path. Resolve configured executables to absolute paths. Handle missing SSH exit status at the transport boundary.
- Redact remote text fields selectively. Recursive replacement across an entire response can corrupt IDs, keys and enum values.
- Omit JSON Content-Type on empty requests. Reject unknown capability or identity fields before Fastify schema coercion. Exercise both rejection and omitted optional fields through the real HTTP route.
- Use the workbench `randomId` helper on plain HTTP. Test with a non-loopback origin. Scope Dashboard cookies per instance because browsers share cookies across ports.
- Send classified errors through Electron preload as structured results. Classify invalid arguments before dispatch and preserve an unknown outcome for transport failures.

## Git and release integrity

- Read-only Git inspection must avoid repository filters and implicit object downloads. Use bounded byte comparisons, isolate temporary diffs and require `--no-lazy-fetch`. Preserve partial or unverified results. [Workspace constraints](modules/workspace.md)
- Validate lockfile key uniqueness and dependency-reference closure as well as a frozen install.
- Verify reviewed executable hashes before use. Build Dashboard assets in a fresh private production directory. Publish to a new destination without replacing files and write the manifest last. Keep original notices and verify AppImage readability with sandboxing enabled. [Server](release/server.md) · [Dashboard](release/dashboard.md) · [Electron](release/desktop.md)
