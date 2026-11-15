# Server CLI delivery boundary

The existing runtime CLI is `apps/server/dist/runtime/cli.js`. Its execution,
persistence, SSH and loopback API behavior stays unchanged.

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
independent same-machine binding remains planned.
Optional SSH/WebSocket native accelerators are excluded; their JS/WASM fallback
has been exercised through real encrypted SSH forwarding.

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
Remote device registration still requires a separate Node executable and runtime
script; a standalone binary cannot replace either field or be invoked as Node with
`-e` for token reads. Standalone remote registration remains gated until its explicit
launch mode is implemented. Formal packaging still fails explicitly without `--plan`.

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
