# Dashboard delivery boundary

The source Dashboard CLI now connects one independent primary Server through a
private descriptor and serves the shared browser workbench. Build with
`pnpm build:dashboard`, then follow [the source CLI instructions](../../apps/dashboard/README.md).

The HTTP listener defaults to `0.0.0.0`; network access requires an explicit public
origin. Without it, only the actual loopback entry is accepted. HTTPS is supplied
by the user's reverse proxy, with a fixed public Host/Origin and Secure cookie.
Forwarded headers never select the browser origin. Each start
prints a fresh temporary password once. HttpOnly sessions, CSRF and a fixed RPC/SSE
bridge keep Server credentials in the gateway. Logout closes the current session;
closing the gateway does not stop the independent Server or its execution.
Execution-device source selection is shared with Electron. Dashboard browser state,
source tasks and unresolved records are read-only. Native metadata, page/input
streaming and human control remain unavailable. Only a trusted same-machine
Electron can provide an execution Server browser.

Linux x64 and macOS arm64 are the first release targets, with a single executable
preferred. Formal package/installer creation remains unimplemented: `package:dashboard`
without `--plan` fails explicitly, and a plan creates no artifact.

The Linux x64 SEA technical builder now embeds the reachable Dashboard WebUI graph
as in-memory SEA assets. Source and embedded modes apply the same finite manifest,
HTML entry, graph size and byte-budget validation; embedded mode additionally
verifies the index and each file hash before connecting to a Server. No UI files
are unpacked and there is no filesystem fallback in the executable.

Build source assets first with `pnpm build:dashboard`, then use
`pnpm prototype:dashboard --node ABSOLUTE_NODE --output ABSOLUTE_FILE`.
Automatic help smoke is distinct from real HTTP/browser/lifecycle validation.
Formal Dashboard packaging, fresh-build UI provenance/notices and macOS validation
remain separate pending checkpoints; this prototype is not a formal release.

The internal reviewed release profile now builds its UI fresh in a private directory
with production mode, `.env` disabled and `VITE_*` environment variables removed.
It uses only the Dashboard entry and never empties or reuses `apps/web/dist`.
Each served asset's size and hash is bound to actual Rollup module identities and
CSS compiler/watch inputs, including Tailwind sources. Watch inputs are a
conservative generator dependency set, not a claim that their declarations are
copied into the stylesheet. Generated Vite helpers retain their tool attribution.
The provenance contains repository-relative identities, not private build paths,
and is not an HTTP asset. Formal notice assembly/publication remains gated until
the next packaging checkpoint.
