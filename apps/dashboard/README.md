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

The current backend checkpoint implements temporary-password login, bounded in-memory
sessions, per-instance HttpOnly/SameSite cookies, CSRF, fixed workbench RPC and
per-session execution-device source authorization. Logout closes only that browser
session. A dispatched mutation whose session closes remains outcome-unknown and is
never automatically retried. The following checkpoint adds SSE and shared WebUI;
this backend alone is not yet a usable browser workbench.

Formal release packaging remains unimplemented. The existing Linux SEA tool's
Dashboard smoke checks only CLI help; it does not embed or verify WebUI assets.
