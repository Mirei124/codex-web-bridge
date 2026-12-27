# Electron delivery boundary

Quick build on the native host: `pnpm package:desktop --platform linux-x64` (Linux) or `pnpm package:desktop --platform mac-arm64` (Apple silicon). See the [platform build guide](README.md) for automatic input preparation and the two-platform workflow. The explicit-input path is documented below.

The Linux x64 target is AppImage for Debian 12+/Ubuntu 22.04+. macOS uses a
native arm64 DMG. The product includes Electron 45.2.3, the reviewed standalone
Server (Node/SQLite/server SDK) and native agent-browser 0.38.2. Codex/Claude CLIs
and login remain user-provided. No standalone Chromium or browser download is added.

`pnpm build:desktop` remains a source build. The formal Linux AppImage command is:

```sh
pnpm package:desktop --target linux-x64 \
  --electron /absolute/electron-v45.2.3-linux-x64.zip \
  --server-package /absolute/reviewed-server-package \
  --browser /absolute/native-agent-browser-linux-x64 \
  --appimagetool /absolute/appimagetool-1.9.1-x86_64.AppImage \
  --runtime /absolute/runtime-20251108-x86_64 \
  --output-dir /absolute/new-desktop-package
```

`--plan` lists the fixed input hashes and upstream URLs without building. All inputs
are local for this explicit command. The Linux build no longer downloads, requires
or embeds the runtime, libfuse or squashfuse source archives. Legacy scripts may
still pass `--runtime-sources`. The directory is ignored. The Server
package supplies the reviewed binary plus its original manifest with embedded notices.
An existing output directory, file or symlink is always rejected.

For a new release, build the standalone Server from the same source revision
used for the desktop build. Run its package smoke checks, confirm its own
`SHA256SUMS`, and record independent runtime verification before updating the
`linux-x64.server` entry in
[scripts/desktop/reviewed-assets.json](../../../scripts/desktop/reviewed-assets.json):

```sh
git rev-parse HEAD
(cd "$SERVER_PACKAGE" && sha256sum -c SHA256SUMS)
sha256sum "$SERVER_PACKAGE/cwb-server" "$SERVER_PACKAGE/manifest.json"
node -p 'require(process.argv[1]).thirdPartyNotices.sha256' "$SERVER_PACKAGE/manifest.json"
```

Record the three digests as `sha256`, `manifestSha256`, and `noticesSha256`, and
identify the source revision and validation in `source`. Package the AppImage
with that same Server directory, then compare the AppImage manifest's Server
hash to the standalone binary. Electron, agent-browser and the AppImage tool
and source archive pins follow their separate upstream review process.

Three files are published: `Qitai-linux-x64.AppImage`, `SHA256SUMS` and `manifest.json`. Files appear without
replacement; the manifest is the last completion marker. Failed publication rolls
back only owned inodes, preserving foreign concurrent content. This is per-file
no-clobber publication rather than a group-atomic rename.

Distribute the Linux image together with its matching `manifest.json`. The manifest
field `thirdPartyNotices.text` contains the original Electron/Chromium, Server, main/preload/UI, helper/axe and
AppImage runtime notices. The image omits the separate license files, their
duplicates and the source archives. Only `en-US.pak`, `zh-CN.pak` and `zh-TW.pak`
are included in the Linux Electron locale directory.

The [source metadata](../../../scripts/desktop/notices.json) records upstream URLs
and hashes. Supplemental musl/zstd/zlib/mimalloc versions identify reference
notices only. Before public distribution, verify the statically linked runtime's
source and relinking requirements and arrange access to the corresponding materials.
The metadata alone does not establish compliance.

Run the image directly, or use `--appimage-extract-and-run` if FUSE is unavailable.
Default Chromium sandboxing remains enabled. Exit explicitly and confirm owned
shutdown before manually replacing the image; preserve your profile and connection
files. See the [user manual](../../user/README.md) for usage and external platform/CLI dependencies.
Automatic runtime-version/ELF/build checks do not stand in for independent full
GUI/OS/browser validation; record that separately against the final image hash.

The technical build is available after workspace dependencies are built:

```sh
node scripts/desktop/build-resources.mjs --server /absolute/reviewed-cwb-server \
  --browser /absolute/reviewed-native-agent-browser
```

It creates a new private workspace and reports its `app` directory; it never empties
an existing output directory or downloads programs. Inputs must match
[reviewed-assets.json](../../../scripts/desktop/reviewed-assets.json) before execution.
The helper is a native binary, not the npm/Node shim. The original helper package,
Apache declaration and bundled axe notices are retained in formal assembly.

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
Buffers. The private memory allowlist serves verified HTML, JS, CSS and the hashed Qitai PNG icon.
The manifest, executables, source, maps and arbitrary filesystem paths are not served.

Packaged main uses the fixed Server/helper defaults. Explicit development overrides
CWB_NODE_EXECUTABLE, CWB_AGENT_BROWSER_EXECUTABLE and CWB_DESKTOP_UI_URL are rejected,
while CWB_DESKTOP_DATA_DIR and user-provided engine executable paths remain available.
Source development keeps its original Node/script path. Attached connections do not
start/stop a Server; local browser binding remains explicit. Owned child IPC,
capability issuance and strict exit retry are unchanged. No sandbox-disabling flag
is added by the resource builder.

The private workspace remains 0700; resource directories are explicitly 0755,
ordinary files 0644 and native executables 0755 independently of umask. This matters
when SquashFS assigns root ownership; extracted user-owned files are
not a substitute for checking mounted-image readability. Formal assembly records the full tree and ELF symbol limits, while actual
AppImage/FUSE/extract-and-run and graphical OS checks remain independent validation
evidence rather than claims made by this private resource build.

## Technical AppImage assembly

The internal `buildAppImage` function in `scripts/desktop/build-appimage.mjs` now
accepts the reviewed official Electron ZIP, Server package directory, native helper,
appimagetool AppImage and raw runtime. All are explicit absolute inputs; fixed hashes
are checked before any input program executes. Server's original manifest and
notice contents are checked independently, not reconstructed from the current main
bundle's dependency list. There is no network/download fallback.

Before extraction, a bounded classic-ZIP directory review rejects traversal,
duplicate paths, links/special types and excessive sizes. The platform `unzip`
extractor is followed by an exact file/type/size audit. The owned staging tree drops
Electron's default demo app and adds only the fresh verified `resources/app`, a
Qitai application icon, desktop entry and AppRun. AppRun uses POSIX shell builtins
and a literal executable/argument vector, preserves the caller's cwd, works with an
empty PATH and adds no sandbox-disabling flag.

The pinned appimagetool is privately extracted without FUSE. It is given the pinned
runtime explicitly, epoch zero, two SquashFS workers, no xattrs and all-root image
ownership. All image files remain readable with the reviewed 0755/0644 modes.
ELF symbol limits are audited separately from the GTK/NSS/X11/other OS libraries
listed in DT_NEEDED; that list is not a claim that those libraries are bundled.
The native runtime's `--appimage-version` smoke writes its commit ID to stderr;
exit status, signal and bounded output are checked without starting the GUI.

The function returns a private technical image/report and supports a private
`workParent`; use a filesystem with sufficient free space for the expanded Electron
bundle and image rather than a small tmpfs. Failed builds remove only their newly
created work. This internal function does not itself publish a formal package or claim full
OS/FUSE/browser verification. The public entry above adds complete original
notices in the external manifest and publishes the three release files.

## macOS arm64 DMG

Run the native build after `pnpm -r build` with the reviewed macOS Electron zip,
standalone darwin-arm64 Server and agent-browser executable. The package expects
Apple command-line build tools, including `ditto`, `plutil`, `codesign`,
`lipo`, `otool`, `sips`, `iconutil`, `xattr` and `hdiutil`. Follow the same embedded Server review procedure
using the `darwin-arm64.server` pin.

```sh
pnpm package:desktop --target darwin-arm64 --electron "$ELECTRON_ZIP" \
  --server-package "$SERVER_PACKAGE" --browser "$BROWSER_HELPER" --output-dir "$NEW_RELEASE"
```

[The DMG builder](../../../scripts/desktop/package-dmg.mjs) generates ten icon representations
from the [master PNG](../../../assets/brand/qitai.png) and sets `CFBundleIconFile` to `Qitai.icns` before signing.
It mounts a writable image to mark the root as having a custom Finder icon, then converts it to UDZO.
A read-only remount checks the flag and compares the application and volume icons with the original ICNS.
The custom volume icon appears after mounting. The downloaded file can retain Finder’s disk image icon.

Mount `Qitai-darwin-arm64.dmg` and copy `栖台 Qitai.app` to Applications. The app is ad-hoc
signed. The disk image is unsigned. Developer ID signing and notarization are
separate release steps, and Gatekeeper can deny downloaded local-validation builds.
