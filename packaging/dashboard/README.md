# Dashboard CLI delivery boundary

Entry: `apps/dashboard/dist/cli.js`. The future browser interface will reuse
`apps/web/src/workbench`; the Electron preload is not a browser transport.

Target architectures: Linux x64 and macOS arm64. A single-file executable is the
preferred CLI distribution. Browser access is intended for the local loopback address
or SSH forwarding only; public hosting is outside the target scope. These access
modes are not implemented. Only the help-only Linux SEA prototype below exists;
formal release packaging is still unimplemented.

`pnpm build:dashboard` builds the placeholder and shared interface sources.
`pnpm package:dashboard --plan` reports the boundary. Actual packaging fails explicitly.
No WebUI hosting, server connection, credentials, listener or lifecycle is implemented.
The reference Demo and old Bridge are not production Dashboard entries.

## Help-only Linux x64 prototype

`pnpm prototype:dashboard --node /absolute/node22 --output /absolute/new-dashboard-file`
creates a real SEA for the existing help-only CLI. It verifies isolated `--help`
startup; other invocations still fail explicitly. It does not host a WebUI or connect
to a Server. This prototype command is distinct from formal `package:dashboard`,
which remains unimplemented. macOS arm64 execution and release packaging are unverified.
