# Electron delivery boundary

The confirmed Linux x64 target is AppImage for Debian 12+/Ubuntu 22.04+; macOS arm64
DMG follows later. The product includes Electron 45.2.3, the reviewed standalone
Server (Node/SQLite/server SDK) and native agent-browser 0.38.2. Codex/Claude CLIs
and login remain user-provided. No standalone Chromium or browser download is added.

`pnpm build:desktop` remains a source build. `pnpm package:desktop --plan` reports
the boundary; without `--plan` it still fails because formal AppImage assembly and
publication are the next checkpoint. A private resource tree is not an installer.

The technical build is available after workspace dependencies are built:

```sh
node scripts/desktop/build-resources.mjs --server /absolute/reviewed-cwb-server \
  --browser /absolute/reviewed-native-agent-browser
```

It creates a new private workspace and reports its `app` directory; it never empties
an existing output directory or downloads programs. Inputs must match
[reviewed-assets.json](../../scripts/desktop/reviewed-assets.json) before execution.
The helper is a native binary, not the npm/Node shim. The original helper package,
Apache declaration and bundled axe notices are recorded for later formal assembly.

The directory is intended as Electron `resources/app`: ESM main and sandboxed CJS
preload are closed fresh bundles, with only Electron/Node externals. Optional ws
native accelerators use their JS fallback; Electron never loads SQLite. Only the
Desktop Vite entry is compiled in a private output directory with production mode,
no `.env` reads/public-directory copy and sanitized Vite environment. Neither source
dist nor repository node_modules is copied into the runtime tree. The UI's original
module/CSS provenance is recorded outside the served resources.

The fixed runtime index pins preload, UI, Server and helper path/size/hashes. Main
embeds its index hash and checks it before creating a window or starting services.
Main is deliberately not included in that index; its final integrity belongs to the
outer AppImage/release hash. Binaries are hashed in bounded chunks, not kept as large
Buffers. Only verified HTML/JS/CSS are served through the private memory allowlist;
manifest, executables, source, maps and arbitrary filesystem paths are not served.

Packaged main uses the fixed Server/helper defaults. Explicit development overrides
CWB_NODE_EXECUTABLE, CWB_AGENT_BROWSER_EXECUTABLE and CWB_DESKTOP_UI_URL are rejected,
while CWB_DESKTOP_DATA_DIR and user-provided engine executable paths remain available.
Source development keeps its original Node/script path. Attached connections do not
start/stop a Server; local browser binding remains explicit. Owned child IPC,
capability issuance and strict exit retry are unchanged. No sandbox-disabling flag
is added by the resource builder.

The private workspace remains 0700; resource directories are explicitly 0755,
ordinary files 0644 and native executables 0755 independently of umask. This matters
when a future SquashFS image assigns root ownership; extracted user-owned files are
not a substitute for checking mounted-image readability. Actual AppImage/FUSE and
extract-and-run, OS-library baselines, complete original notices and safe publication
will be checked in the formal assembly stage rather than claimed by this build.
