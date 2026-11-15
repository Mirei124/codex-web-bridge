# Dashboard source CLI

Build with `pnpm build:dashboard`, then run:

```sh
node apps/dashboard/dist/cli.js start --server-connection /absolute/private-connection.json --port 0
```

The descriptor has exactly `origin` (an HTTP or HTTPS Server origin)
and `tokenFile` (absolute path). Both files must be private regular files owned by
the current user, with no symlink components. Server credentials remain in Node.
A primary Server must already be running; this CLI never starts or stops it.

The gateway defaults to `--bind 0.0.0.0`; `--bind 127.0.0.1` is also supported.
For network access specify `--public-origin http://IP-or-domain:PORT` or an HTTPS
origin served by your own reverse proxy. Without it, only the actual loopback
origin and a real loopback peer are accepted. The printed URL is the canonical
browser origin, never `0.0.0.0`. No endpoint is inferred from the Server descriptor.

The configured public origin is the sole allowed browser authority and Origin.
It has no path, credentials, query, fragment or wildcard; standard ports are
canonicalized. Forwarded headers do not change this policy. Application listeners
serve HTTP; TLS/certificates belong to your proxy. HTTPS origins receive Secure
cookies on both login and logout; HTTP origins use HttpOnly/SameSite=Strict cookies
without Secure. Do not mount Dashboard under a URL path prefix.

Example behind a local HTTPS reverse proxy:

```sh
node apps/dashboard/dist/cli.js start --server-connection /absolute/private-connection.json \
  --bind 127.0.0.1 --port 43124 --public-origin https://dashboard.example.test
```

Preserve the original Host, disable SSE buffering and disable upstream write retries.
For example, inside your existing Nginx HTTPS `server` block:

```nginx
location / {
    proxy_pass http://127.0.0.1:43124;
    proxy_set_header Host $http_host;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_next_upstream off;
    proxy_read_timeout 1h;
}
```

The gateway prints its URL and fresh temporary password once. SIGINT/SIGTERM close
only this gateway, its sessions and its Server connection.

The source Dashboard serves the shared workbench through temporary-password login,
bounded in-memory sessions, per-instance HttpOnly/SameSite cookies, CSRF, fixed
workbench RPC and per-session execution-device source authorization. Logout closes only that browser
session. A dispatched mutation whose session closes remains outcome-unknown and is
never automatically retried. One upstream event subscription fans out to browsers, with bounded replay, comment
heartbeats and explicit snapshot refresh if an old cursor has been evicted. Browser
reconnects only read state; write operations are never automatically replayed.

Directory/Skill/config/auth/SSH identity pickers browse the primary execution device.
The browser page displays Server state, source tasks and unresolved operation records
read-only. It never reads native page metadata or opens a local view: no page/input
streaming, takeover, finish, reconciliation or review-confirmation writes. A Server's browser automation requires its own trusted
same-machine Electron provider; the Dashboard browser is never such a provider. Static serving is limited to the built
Dashboard manifest graph; source files, source maps and the Electron entry are not served.

Formal Dashboard release packaging remains a separate checkpoint. The Linux x64
technical SEA builder now embeds the complete reachable Dashboard HTML/JS/CSS graph
in memory, with an index SHA-256 and per-file size/hash validation. It does not
extract UI files or look for a dist directory at runtime. Source mode applies the
same graph/HTML/budget validation before reading the Server connection descriptor.

After `pnpm build:dashboard`, use
`pnpm prototype:dashboard --node /absolute/reviewed-node --output /absolute/new-dashboard`.
Run that binary with the same `start` options above. The builder's automatic smoke
only checks help; full login/workbench/lifecycle validation is a separate check.
This technical entry does not create a formal package, installer or macOS artifact.

Engineering defaults: sessions expire absolutely after eight hours (no sliding
renewal), with at most 32 sessions per gateway and eight SSE streams per session.
Login is limited to ten attempts per minute per gateway. Re-login uses the same
password for the current process; restarting the gateway creates a new password
and invalidates its previous sessions. SSE replay is bounded by both event count
and bytes; an oversized event or replay burst requests a fresh snapshot explicitly.
