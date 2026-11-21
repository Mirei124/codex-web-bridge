# Source Map

This map follows the new runtime and workbench. The old Bridge CLI/daemon/tmux UI is superseded;
Git history and implementation records preserve its previous design. Build/package scaffolding is tracked
in [delivery reorganization](implementation/delivery-reorganization.md).

## Execution, API and lifecycle

| Area                                                            | Start here                                                                                              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Server CLI and managed service                                  | `apps/server/src/runtime/cli.ts`, `bootstrap.ts`, `service-daemon.ts`                                   |
| Service assembly and engine execution                           | `apps/server/src/runtime/service.ts`                                                                    |
| API authentication and feature registration                     | `apps/server/src/runtime/api.ts`                                                                        |
| Queue and engine contracts                                      | `packages/runtime-core/src`                                                                             |
| Native Codex RPC and process adapter                            | `packages/codex-client/src`, `packages/codex-runtime/src`                                               |
| Native Claude adapter                                           | `packages/claude-runtime/src`                                                                           |
| SQLite and feature ledgers                                      | `packages/storage/src/sqlite.ts`, `runtime.ts`, `groups.ts`, `browsers.ts`, `projects.ts`               |
| SSH transport and quoting                                       | `packages/remote-runtime/src`                                                                           |
| Trusted instance-bound Server transport and private descriptors | `packages/server-connection/src`                                                                        |
| Authenticated same-machine browser binding                      | `packages/server-connection/src/browser-local.ts`, `browser-local-private.ts`, `browser-local-frame.ts` |
| Shared fixed workbench facade, broker and selection policies    | `packages/workbench-host/src`                                                                           |

## Server features

Paths below are relative to `apps/server/src/runtime`.

| Feature                                                                               | Directory/files                                                   |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Device registration, SSH lifecycle, direct HTTP API and instance-bound write journals | `remotes/`                                                        |
| Application-owned profiles, native import and read-only receipts                      | `engine-configuration/`                                           |
| Agent prompt and Memory files                                                         | `agent-files.ts`                                                  |
| Skills and private MCP resources                                                      | `resources/`                                                      |
| Knowledge Markdown and conflict handling                                              | `knowledge-files.ts`, `knowledge-service.ts`, `markdown-files.ts` |
| Cron timing, admission and durable manual receipts                                    | `cron/`                                                           |
| Group coordinator, member tools and remote workers                                    | `groups/`                                                         |
| Browser tools, ownership, continuation and reconciliation                             | `browser/`                                                        |
| Dynamic browser provider and local endpoint                                           | `browser/provider-registry.ts`, `browser/local-provider.ts`       |
| Projects                                                                              | `projects/`                                                       |
| Read-only file/Git workspace                                                          | `workspaces/`                                                     |

## Frontend and Electron

| Area                                                               | Start here                                                                       |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Workbench assembly and navigation                                  | `apps/web/src/workbench/Workbench.tsx`, `main.tsx`                               |
| Client state and event projections                                 | `apps/web/src/workbench/client.ts`, `use-workbench.ts`                           |
| Narrow desktop transport                                           | `apps/web/src/workbench/desktop-bridge.ts`, `remote-bridge.ts`, `wire-result.ts` |
| Feature pages and page-independent draft/unknown-operation clients | `apps/web/src/workbench/features/`                                               |
| UI primitives and theme                                            | `apps/web/src/workbench/components/`, `workbench.css`                            |
| Electron entry, permissions and native selection                   | `apps/desktop/src/main.ts`, `preload.ts`                                         |
| Owned server process and structured errors                         | `apps/desktop/src/runtime-host.ts`, `operation-errors.ts`                        |
| Window composition and explicit quit                               | `apps/desktop/src/workbench-window.ts`, `quit-controller.ts`                     |
| Browser process, scoped CDP, input shield and presentation         | `apps/desktop/src/browser/`                                                      |
| Current client capability contracts                                | `packages/desktop-contracts/src`                                                 |

`apps/web/reference/demo` is a reference experience. It must not be used as evidence that Dashboard transport,
service authentication or actual engine operations have been implemented.

Dashboard browser entry, login and same-origin transport live in `apps/web/src/dashboard/`;
the Node gateway, closed asset graph and event fanout live in `apps/dashboard/src/`.

## Delivery

- `apps/desktop`: Electron host, owned standalone Server launch and pinned packaged-resource loader.
- `apps/server`: actual Server CLI runtime and deployment target.
- `apps/dashboard`: temporary-password authentication, explicit public origin, fixed RPC/SSE and the shared browser workbench for one independent primary Server; source and embedded delivery boundaries are tracked in the delivery runtime record.
- `scripts/package-server.mjs`, `scripts/package-dashboard.mjs`, `scripts/sea/`: Linux x64 CLI package entries, reviewed base hashes, native/ABI audit, private fresh UI compilation/provenance, dependency notices and publication without replacement.
- `scripts/package-desktop.mjs`, `scripts/desktop/`: Linux AppImage entry, fresh resources, reviewed ZIP/ELF/tool inputs and full original notices/source snapshots.
- `packaging/{desktop,server,dashboard}`: distinct package boundaries, CLI/AppImage build instructions and remaining macOS work.
- Root `package.json`: supported development/build/package entry points after cleanup.

For current feature completion and remaining work, use
[the product status review](implementation/product-status-2026-11-15.md) and the latest
[delivery runtime record](implementation/delivery-runtime.md), not the existence of a UI control.
