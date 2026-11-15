# Dashboard CLI delivery boundary

Entry: `apps/dashboard/dist/cli.js`. The future browser interface will reuse
`apps/web/src/workbench`; the Electron preload is not a browser transport.

Target architectures: Linux x64 and macOS arm64. A single-file executable is the
preferred CLI distribution. Browser access is intended for the local loopback address
or SSH forwarding only; public hosting is outside the target scope. These access
modes and the executable bundler are not implemented.

`pnpm build:dashboard` builds the placeholder and shared interface sources.
`pnpm package:dashboard --plan` reports the boundary. Actual packaging fails explicitly.
No WebUI hosting, server connection, credentials, listener or lifecycle is implemented.
The reference Demo and old Bridge are not production Dashboard entries.
