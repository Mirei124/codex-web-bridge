# Server single-executable packages

Quick build on the native host: `pnpm package:server --platform linux-x64` (Linux) or `pnpm package:server --platform mac-arm64` (Apple silicon). See the [platform build guide](README.md) for automatic input preparation and the two-platform workflow. The explicit-input path is documented below.

The formal source packaging command supports native **Linux x64** and
**macOS arm64**. It includes the reviewed Node runtime, SQLite and server SDK
dependencies. Codex/Claude CLIs and their login remain user-provided.

```sh
pnpm package:server --plan
pnpm package:server --target linux-x64 \
  --node /absolute/reviewed-node24.22.3 \
  --output-dir /absolute/new-server-package
```

The base must match [reviewed-bases.json](../../../scripts/sea/reviewed-bases.json),
including the official executable SHA256. The builder copies and hashes it before
execution; it does not accept any system Node merely because its major version
matches. The source manifest records the official archive/checksum URL, archive
hash and exact original license hash. No download, remote installer, automatic updater
or external release publication is performed.

The source checkout needs Node 24, its frozen pnpm dependencies and binutils `readelf`.
Build native SQLite on the target baseline (Debian 12 or a compatible toolchain).
Rebuilding it on a newer distribution can require newer glibc/GLIBCXX symbols and
will correctly fail the release ELF gate; changing Node alone does not lower those
requirements. See the [Node 24 migration evidence](../archive/implementation/node24-runtime.md).
The output parent must already be a real writable directory; the destination must
not exist, including as an empty directory, file or symlink. Build staging is private
and under the same parent. A separate short temporary directory is used for managed
status smoke, so a long distribution path does not change the runtime IPC data-dir
limit. Missing, duplicate, unsupported or conflicting options fail explicitly.

The completed directory contains:

- `cwb-server`: the executable (0755).
- `SHA256SUMS`: the executable SHA256.
- `manifest.json`: versioned build and artifact hashes, reviewed base provenance,
  SQLite ABI/ELF audit, bundle/lock hashes, tool and dependency versions, original
  notice hashes, external dependencies and the automatic validation scope.
- `THIRD_PARTY_NOTICES.txt`: original vendor declarations and metadata. Node's
  original LICENSE is preserved from the hash-verified official archive; Node 24
  does not provide a `--license` CLI option. Custom SDK license declarations are
  preserved, not relabeled as MIT or replaced with a new legal interpretation.
- `README.txt`: runtime, dependency, upgrade and cache instructions.

Publication reserves a new directory exclusively, links each complete staged inode
without overwriting, and writes `manifest.json` last as the completion marker.
This is per-file no-clobber, not a group-atomic rename. On failure, rollback removes
only this attempt's matching inodes and its empty directory. Foreign content added
concurrently is preserved. Consumers should require the final manifest and verify
artifact hashes before use. No user data or engine login is included.

## Running and manual upgrades

The Server needs no system Node or repository `node_modules` at runtime. Debian 12
with glibc 2.36 is the compatibility target. The packaging command verifies the
reviewed base, x64 ELF dependencies, SQLite under the same Node ABI, the closed
bundle and an isolated entry smoke. Full engine, persistence, daemon, SSH and
browser-provider validation is independent and should be tied to `binarySha256`;
the manifest does not claim the packaging command ran those checks.

Provide absolute executable paths with `--codex /absolute/codex` and/or
`--claude /absolute/claude`. Missing CLIs stay unavailable; none is downloaded.
Git workspace inspection requires system Git. SSH fingerprint scanning requires
system `ssh-keyscan`; SSH transport libraries are bundled. These tools are required
only for their corresponding features.

```sh
./cwb-server
./cwb-server --help
./cwb-server service start --role primary \
  --data-dir /absolute/private-data --token-file /absolute/private-token \
  --port 43123 --public-origin https://server.example.test
./cwb-server service status --data-dir /absolute/private-data --role primary
./cwb-server service stop --data-dir /absolute/private-data --role primary \
  --instance-id UUID_FROM_STATUS
```

With no arguments, the Server starts a foreground primary, stores data and the
token in `~/.local/share/cwb-server`, and publishes a private connection for
`./cwb-dashboard` in a second terminal under the same user.
This discovery file includes a private `socketPath`. For an explicit
`--server-connection` in Dashboard or Electron, create a separate private JSON
file with only `origin` and `tokenFile`.

Managed services default to worker. A managed primary requires explicit `--role primary`
every start; role is not inferred or restored as a saved preference. Existing
instances are never changed by another start. Wrong roles, identities or invalid
options are rejected before stop. Primary coordination and Cron start only after
managed control and discovery are ready.

Before replacing the executable, explicitly stop the original instance and confirm
stopped state. If stop is unconfirmed, inspect and retry; do not replace or kill a
running instance to claim success. Preserve its data directory, token, configuration
and native histories. Copy/install the verified new executable at the chosen
absolute path, then start explicitly with the intended role and existing data paths.

## Browser and business HTTP boundaries

An independent primary publishes a private local binding descriptor. A same-machine
Electron explicitly authenticates to it and supplies its Chromium environment;
ordinary attached Electron/Dashboard clients read browser state only. Public HTTP
bearer access cannot grant human takeover. Standalone Chromium hosting, remote
page/input streams and cross-device browser invocation are out of scope.

Default local startup binds `127.0.0.1`. Managed services, explicit data paths
and a public origin default to `0.0.0.0`. Use `--bind` to override either default.
Network access requires an explicit HTTP or HTTPS `--public-origin`. Without it,
only a real loopback probe is accepted. TLS is supplied by the user's reverse proxy:
preserve Host, disable SSE buffering and upstream write retries. Forwarded headers
do not change authority. A private probe remains reachable at loopback; internal
MCP, CDP and daemon control are never exposed as public application listeners.

SSH device registration accepts the current Node + script fields or the mutually
exclusive explicit `launch: {kind: "single-executable", executable: "/absolute/cwb-server"}`.
Current Node registrations remain usable without migration. Both launch modes use
the fixed private `service credential-read --data-dir ABS --role worker
--instance-id UUID --token-file ABS` command. The remote CLI must support it; an old
deployment gets an update/permissions hint, with no fallback to `node -e`.
SSH verifies host keys and manages lifecycle; application requests use the configured
HTTP origin directly. The manager requests worker role and cannot adopt or stop a
primary. Credentials remain private, and status/stop preserve instance fences.

## Shared SEA tools and native cache

`pnpm prototype:server --node /absolute/node24 --output /absolute/new-file` remains
an experimental interface to the shared builder. `prototype:dashboard` remains
help-only and does not embed or verify WebUI assets. These prototype commands are
separate from the formal Linux Server package.

`buildSea({target: "server", node: ABS, profile: "release"})` builds in a private
workspace and returns a binary/report to its caller. Metadata, blob generation,
injection and smoke use the same copied reviewed Node, with Node/loader injection
variables cleared. Failure diagnostics preserve exit status, signal and bounded
stdout/stderr. ELF requirements newer than the reviewed baseline or extra system
SQLite/Node-library dependencies fail closed. Optional SSH/WebSocket native
accelerators are excluded in favor of bundled JS/WASM fallbacks.

SQLite is extracted under the resolved temporary directory into an owned per-UID,
build-version cache. Directories are 0700 and assets 0600. Hashes and inode identity
are checked, Linux native loading pins `/proc/self/fd`, and corrupt, linked or overly
permissive entries are rejected without being silently repaired. These Linux checks
do not establish macOS support.

`pnpm test:sea` runs helper, publication, notice and cache regressions. Set
`CWB_TEST_REVIEWED_NODE=/absolute/reviewed-node24.22.3` to also run the real public
CLI long-output-path package/hash/canary regression; without that explicit build
input the integration case is reported skipped, not passed.

## macOS arm64

On native macOS arm64, build the workspace with `pnpm -r build`, then use
`pnpm package:server --target darwin-arm64 --node "$REVIEWED_NODE" --output-dir "$NEW_RELEASE"`.
Use the reviewed official Node 24.22.3 arm64 binary and installed Apple command-line
tools. The Mach-O executable is ad-hoc signed for local validation. Developer ID
signing and notarization are separate from this build.
