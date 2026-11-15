# Dashboard CLI delivery boundary

Entry: `apps/dashboard/dist/cli.js`. The future browser interface will reuse
`apps/web/src/workbench`; the Electron preload is not a browser transport.

`pnpm build:dashboard` builds the placeholder and shared interface sources.
`pnpm package:dashboard --plan` reports the boundary. Actual packaging fails explicitly.
No WebUI hosting, server connection, credentials, listener or lifecycle is implemented.
The reference Demo and old Bridge are not production Dashboard entries.
