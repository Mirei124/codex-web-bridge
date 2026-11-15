# Server CLI delivery boundary

The existing runtime CLI is `apps/server/dist/runtime/cli.js`. Its execution,
persistence and SSH management are shared with the desktop runtime.

Target architectures: Linux x64 and macOS arm64. A single-file executable is the
preferred CLI distribution. A Linux SEA prototype is implemented below; formal
release installation and cross-platform native dependency policies remain undecided.

`pnpm build:server` builds its workspace dependencies. `pnpm package:server --plan`
reports this boundary; packaging without `--plan` fails explicitly.
No remote installer or formal release archive is implemented here. Release package
formats and the complete cross-platform dependency policy remain undecided. The Server delivery excludes the old Bridge, reference Demo and user data.

## Linux x64 SEA technical prototype

`pnpm prototype:server --node /absolute/node22 --output /absolute/new-server-file`
builds a real SEA using the supplied Node 22 executable for both blob generation and
the copied base. The output must not already exist. This is a technical prototype,
not the formal `package:server` delivery command or an installer.

The prototype bundles the Server, Claude SDK and SQLite asset. It does not require
Node or repository `node_modules` on the runtime PATH. Codex, Claude and system SSH
tools remain user-provided. No engine is downloaded. Standalone Chromium hosting is
out of scope: browser capability requires a trusted same-machine Electron provider;
independent same-machine binding uses an explicit private descriptor and authenticated local IPC.
Ordinary attached Electron and Dashboard clients see read-only browser state.
Optional SSH/WebSocket native accelerators are excluded; their JS/WASM fallback
has been exercised through real encrypted SSH management.

SQLite is hash-checked and extracted into an owned 0700 build-version directory
under the resolved temporary directory, with a 0600 asset file. Symlinks, corrupt
bytes and permissive cache paths fail closed rather than being overwritten. Native
loading pins the validated file descriptor through Linux `/proc/self/fd`.
`pnpm test:sea` exercises extraction, concurrent publication and path-race protection.

Independent validation used Node 22.22.1 on non-root Debian 12, without Node on PATH,
repository files, `node_modules` or external network access: HTTP/SQLite persistence,
real Codex/Claude protocols against a controlled local model, history restore,
service self-launch/status/strict stop, and cache rejection all passed. This does not
establish a macOS arm64 binary, minimum supported Linux baseline, signing or installation.
The builder's own smoke check validates SEA entry startup; it does not substitute for
these full runtime checks.

The runtime self-launch path distinguishes a Node script from a SEA executable.
Remote device registration accepts either the current Node executable and runtime
script fields, or an explicit `launch: {kind: "single-executable", executable:
"/absolute/cwb-server"}`. These modes are mutually exclusive; a filename extension
never selects a mode. Current Node registrations remain readable without migration.
Both use the fixed private `service credential-read` command over SSH; the remote
CLI must include that command even for an existing Node registration. An older
deployment is rejected with an update/permissions hint, without falling back to
Node evaluation. They then access
the explicit application HTTP origin directly. No `node -e` credential reader or
application API SSH forwarding is used. Formal packaging still fails explicitly
without `--plan`.

## Managed roles

Managed `service start` defaults to `worker`. Use `--role primary` explicitly to
start a coordinator for primary clients; `--role worker` is also accepted explicitly.
The role is a launch argument, not a saved preference: starting a primary again after
stop requires `--role primary` again. A foreground Server remains primary; passing
managed-only role options to the foreground entry is rejected.

`service status` and `service stop` accept an optional `--role primary|worker` fence.
Stop can also bind `--instance-id UUID`. Wrong roles, wrong identities and invalid
options are rejected before a stop is sent. An already running instance is never
changed by another start command. Discovery and bound control receipts include role.
Primary coordination and Cron begin only after the managed control socket and private
discovery record are ready.

SSH device management always requests and accepts `worker`, checks status before
claiming a new launch, and cannot adopt or stop a primary. Missing/unknown live roles
are unconfirmed, not assumed to be workers. The no-instance stopped receipt is a
separate exact response, not a role-bearing live service.

## Business HTTP listener

Foreground and managed `service start` accept `--bind 0.0.0.0|127.0.0.1`
(default `0.0.0.0`) and `--public-origin http://host:port` or
`--public-origin https://host:port`. Network access requires an explicit public
origin. Without it only the actual loopback probe is accepted, even when listening
on all interfaces. Other bind addresses are rejected so the private probe remains
reachable. An owned Electron Server explicitly uses `127.0.0.1`.

For example, after building:

```sh
node apps/server/dist/runtime/cli.js service start --role primary \
  --data-dir /absolute/server-data --token-file /absolute/server-token \
  --port 43123 --public-origin https://server.example.test
```

TLS is provided by your reverse proxy; the application itself serves HTTP. Preserve
the original public Host, disable SSE buffering, and disable upstream retries for
writes. Forwarded headers do not change the permitted authority. Origins contain no
path, credentials, query, fragment or wildcard; standard ports are canonicalized.
The private discovery address remains the actual `127.0.0.1` listener port, separate
from the configured public origin and proxy port. Internal browser/CDP, tool and daemon
control endpoints remain private. Ordinary API Bearer credentials cannot authorize
human browser takeover or review writes.

## Independent same-machine browser binding

An independent foreground primary and `service start --role primary` publish a
private browser-provider descriptor. Foreground stdout reports
`Local browser binding: ABSOLUTE_PATH`; managed start/status/stop metadata uses
`browserBindingDescriptorPath`. This path is not included in HTTP health, identity
or snapshot DTOs. Workers and Electron's inherited owned-parent IPC mode do not
publish an endpoint.

Descriptors are per runtime under an owned 0700 `browser-bindings` subdirectory;
existing user directory permissions are never silently changed. The bootstrap key
and Unix socket live in a short canonical private temporary directory. A Node
provider can authenticate with the separate local protocol and install the native
browser IPC adapter. This checkpoint does not yet connect Electron's attached UI.
Ordinary HTTP credentials cannot register a provider or authorize manual browser
operations. Human operations use only the authenticated fixed local RPC methods.

Provider detach confirms the original host's close before recording its stop proof.
It does not stop the independent Server, its non-browser executions or Cron. Server
stop seals new binding/manual requests, retains the original channel for close ACKs,
and drains callbacks before releasing transport, HTTP, database and runtime locks.
Failed confirmation retains the recovery path for an explicit retry. Restart creates
fresh per-runtime credentials; stale descriptors are not migrated or reused.

## Private worker credential command

`cwb-server service credential-read --data-dir /absolute/private-data --role worker
--instance-id UUID --token-file /absolute/private-token` is a fixed read-only command
for a trusted SSH caller. It validates the same ready, healthy worker before and
after a bounded credential read. It never starts or stops a service. Success emits
one private JSON receipt containing the token; do not forward or log it in a UI.
Unsafe permissions, symlinks, wrong identity, malformed credentials or failed
status checks produce a fixed safe error without paths or credential fragments.
The remote manager uses this command in both supported launch modes; the reply
is validated against the connected worker instance before an HTTP request.

## Shared builder and reviewed release profile

The prototype CLI delegates to `scripts/sea/build.mjs`. Its Node API
`buildSea({target: "server", node: ABSOLUTE_NODE, profile: "release"})` builds only
inside a private staging directory and returns the binary and report. This profile
is preparation for the formal package command; it does not publish an installer
or change `package:server` yet.

The reviewed base manifest pins the official Node 22.22.1 Linux x64 executable and
archive SHA256, official checksum URL and immutable Docker source. The base is
copied and hashed before any execution. Metadata, blob generation, injection and
smoke all use that same private copy with Node/loader injection variables removed.
A system Node with the same major version is not accepted as a reviewed base.

Release-profile builds require binutils `readelf`. Both Node and SQLite must be
x64 ELF files with only listed platform libraries and requirements no newer than
Debian 12's glibc/libstdc++ baseline. SQLite is also loaded under the selected
Node ABI and tested with in-memory SQL. Hashes, audits and the closed bundled
input list appear in the report. A bounded entry smoke retains exit status and
signal on failure, but is not a substitute for independent clean-system runtime,
SDK, SSH and browser-provider verification. macOS is still gated.
