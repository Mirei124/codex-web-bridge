# Dashboard source CLI

Build with `pnpm build:dashboard`, then run:

```sh
node apps/dashboard/dist/cli.js start --server-connection /absolute/private-connection.json --port 0
```

The descriptor has exactly `origin` (literal loopback HTTP origin with explicit port)
and `tokenFile` (absolute path). Both files must be private regular files owned by
the current user, with no symlink components. Server credentials remain in Node.
A primary Server must already be running; this CLI never starts or stops it.

The gateway binds only 127.0.0.1, prints its URL and fresh temporary password once,
and supports local access or an existing SSH forward. The forwarded browser port
can differ from the listening port. Host/Origin checks do not trust forwarded headers.
SIGINT/SIGTERM close only this gateway, its sessions and its Server connection.

The source Dashboard serves the shared workbench through temporary-password login,
bounded in-memory sessions, per-instance HttpOnly/SameSite cookies, CSRF, fixed
workbench RPC and per-session execution-device source authorization. Logout closes only that browser
session. A dispatched mutation whose session closes remains outcome-unknown and is
never automatically retried. One upstream event subscription fans out to browsers, with bounded replay, comment
heartbeats and explicit snapshot refresh if an old cursor has been evicted. Browser
reconnects only read state; write operations are never automatically replayed.

Directory/Skill/config/auth/SSH identity pickers browse the primary execution device.
Browser controls are unavailable in this source version. The confirmed scope keeps
Dashboard browser access read-only: no page/input streaming, takeover, finish or
review-confirmation writes. A Server's browser automation requires its own trusted
same-machine Electron provider; the Dashboard browser is never such a provider. Static serving is limited to the built
Dashboard manifest graph; source files, source maps and the Electron entry are not served.

Formal release packaging remains unimplemented. The existing Linux SEA tool's
Dashboard smoke checks only CLI help; it does not embed or verify WebUI assets.
SEA `start` is explicitly rejected before connecting or reading credentials until
that separate packaging work is implemented.

Engineering defaults: sessions expire absolutely after eight hours (no sliding
renewal), with at most 32 sessions per gateway and eight SSE streams per session.
Login is limited to ten attempts per minute per gateway. Re-login uses the same
password for the current process; restarting the gateway creates a new password
and invalidates its previous sessions. SSE replay is bounded by both event count
and bytes; an oversized event or replay burst requests a fresh snapshot explicitly.
