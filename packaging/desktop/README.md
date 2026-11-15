# Electron delivery boundary

Target systems: Linux and macOS. The existing host remains `apps/desktop`, using
`apps/server/dist/runtime/cli.js` and `apps/web/dist/desktop.html`.

`pnpm build:desktop` builds source outputs. `pnpm package:desktop --plan` reports the
current boundary; packaging without `--plan` fails because no installer is implemented.
The reference Demo and old Bridge are excluded from this delivery plan.

Package formats, architecture matrix, minimum OS versions, dependency bundling and
signing are undecided. A successful source build does not verify an installable release.
