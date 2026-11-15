# Server CLI delivery boundary

The existing runtime CLI is `apps/server/dist/runtime/cli.js`. Its execution,
persistence, SSH and loopback API behavior stays unchanged.

Target architectures: Linux x64 and macOS arm64. A single-file executable is the
preferred CLI distribution; the bundler and native dependency strategy are undecided.

`pnpm build:server` builds its workspace dependencies. `pnpm package:server --plan`
reports this boundary; packaging without `--plan` fails explicitly.
No remote installer, archive or executable bundler is implemented here. Packaging
formats and external/bundled runtime dependencies remain
undecided. The Server delivery excludes the old Bridge, reference Demo and user data.

The runtime self-launch path distinguishes a Node script from a Node SEA executable.
This is a preparation step, not a validated distribution binary. Remote device
registration still requires a separate Node executable and runtime script; a standalone
binary cannot replace either field or be invoked as Node with `-e` for token reads.
Standalone remote registration remains gated until its launch mode is implemented.
