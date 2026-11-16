# Electron delivery boundary

Target architectures: Linux x64 and macOS arm64. The existing host remains `apps/desktop`, using
`apps/server/dist/runtime/cli.js` and `apps/web/dist/desktop.html`.

`pnpm build:desktop` builds source outputs. `pnpm package:desktop --plan` reports the
current boundary; packaging without `--plan` fails because no installer is implemented.
The reference Demo and old Bridge are excluded from this delivery plan.

Confirmed delivery: Linux x64 AppImage, targeting Debian 12 / Ubuntu 22.04 and newer,
with native agent-browser bundled and Electron providing Chromium. macOS arm64 follows
as DMG. Codex/Claude CLI and login remain user-provided. Signing/notarization and actual
platform verification remain pending; a source build is not an installable release.
