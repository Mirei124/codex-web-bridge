# Dashboard single-executable packages

Quick build on the native host: `pnpm package:dashboard --platform linux-x64` (Linux) or `pnpm package:dashboard --platform mac-arm64` (Apple silicon). See the [platform build guide](README.md) for automatic input preparation and the two-platform workflow. The explicit-input path is documented below.

`package:dashboard` creates a native Linux x64 or macOS arm64 single executable containing the reviewed
Node 24.22.3 runtime, authenticated gateway and complete shared Dashboard WebUI.
It needs no system Node, repository, runtime node_modules or UI extraction directory.
SQLite, engine SDKs, native browser hosting, user data and login are not included.
A separately running primary Server owns those execution responsibilities.
Installation utilities and automatic updates remain separate.

Build workspace dependencies, then supply the official Node executable matching
[scripts/sea/reviewed-bases.json](../../../scripts/sea/reviewed-bases.json):

```sh
pnpm build:dashboard
pnpm package:dashboard --target linux-x64 --node /absolute/reviewed-node \
  --output-dir /absolute/new-dashboard-directory
```

The command never downloads a base, engine or browser. A matching version string is
insufficient: the original executable hash and ELF platform baseline are checked
before it is used. Debian 12/glibc 2.36 is the compatibility target. Builder help
smoke is distinct from independent real HTTP/browser/platform verification; the
manifest does not claim the package command ran that full validation.
`--plan` is read-only. Unsupported targets and invalid/mixed options fail explicitly.

The output directory must not already exist, including an empty directory, file or
symlink. The directory contains `cwb-dashboard`, `SHA256SUMS` and `manifest.json`.
The manifest embeds the original notices in `thirdPartyNotices`. Publication reserves a new directory,
links individual files without replacement and writes the manifest last. Failures
roll back only this attempt's inodes, preserving foreign concurrent content. This
is per-file no-clobber publication, not a claim of group-atomic visibility.

The formal build compiles only the Dashboard entry fresh in a private workspace:
production mode, `.env` disabled, `VITE_*` environment variables removed, no reuse
or emptying of `apps/web/dist`. The manifest binds Node/lock/gateway/index hashes,
the hashes of reachable HTML, JS, CSS and the Qitai PNG icon, and actual Rollup module/CSS provenance.
CSS compiler/watch inputs include Tailwind imports and candidate scan dependencies;
they are a conservative generator dependency set, not a claim that each declaration
is copied into the output. Generated Vite helpers retain Vite's original combined
vendor notices. UI/vendor package declarations and third-party CSS sources are
preserved verbatim, not relabelled by this application. Provenance uses relative
source identities and is not an HTTP asset.

Source and embedded modes share strict entry/graph/byte-budget validation. The
executable reads a fixed hash-checked index and raw in-memory assets; it does not
look for dist files beside the program. Nonces are fresh per HTML response.

Run `./cwb-dashboard --help`, or follow [the CLI instructions](../../../apps/dashboard/README.md).
A private two-field connection descriptor selects one primary Server; that Server's
token stays inside the gateway. The HTTP listener defaults to `0.0.0.0`, with network
access requiring an explicit public origin. Users provide HTTPS through a reverse
proxy that preserves Host and disables SSE buffering/upstream write retries.
Temporary passwords, HttpOnly/SameSite cookies, CSRF and fixed RPC/SSE are shared
with source mode. Logout affects only one browser session. Closing Dashboard does
not stop the primary Server, running execution or cron. Browser status is read-only;
only the Server's trusted same-machine Electron provider controls native pages.

For a manual upgrade, stop Dashboard with SIGINT/SIGTERM and confirm process exit.
Check the new SHA256SUMS, copy the new executable to your chosen path and reuse your
private connection files. Do not stop or replace the independent Server to upgrade
only Dashboard. No user-data migration, installer or external release is performed.

For a technical prototype using already-built source assets, the separate command
`pnpm prototype:dashboard --node ABSOLUTE_NODE --output ABSOLUTE_FILE` remains
available after `pnpm build:dashboard`; it is not the formal fresh-build package.

## macOS arm64

On native macOS arm64, build the workspace with `pnpm -r build`, then use
`pnpm package:dashboard --target darwin-arm64 --node "$REVIEWED_NODE" --output-dir "$NEW_RELEASE"`.
Use the reviewed official Node 24.22.3 arm64 binary and installed Apple command-line
tools. The Mach-O executable is ad-hoc signed for local validation. Developer ID
signing and notarization are separate from this build.
