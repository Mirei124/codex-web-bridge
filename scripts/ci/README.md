# macOS arm64 source prerequisite CI

The workflow is `.github/workflows/macos-arm64-preflight.yml`. It is manual
`workflow_dispatch` only: after this reviewed commit is available on your GitHub
branch, use **Actions → macOS arm64 source preflight (no DMG) → Run workflow**.
This repository change does not push, trigger a run, request secrets or create a
Release. No Apple account, signing identity or native engine login is required.

The job uses the explicit standard `macos-15` arm64 runner and exact Node 24.22.3
(ABI137). Official checkout/setup-node/upload-artifact actions are pinned to full
reviewed commit SHAs in `actions.json`; checkout does not persist credentials,
permissions remain contents-read and automatic package-manager caching is disabled.
It installs pnpm 11.3.0 using the selected Node's npm with dependency scripts disabled
for that bootstrap, then performs the workspace's frozen installation with its
existing explicit build-script allowlist. Source checks are not automatically
cancelled by a newer run, and the job has a 45-minute limit.

Phases verify the actual runtime before installation, record macOS/clang/Xcode
command-line tools and codesign/hdiutil availability (without signing or DMG creation),
build workspace sources, check format/types, load native SQLite with WAL write/read/
reopen and private file mode, import the actual Claude SDK and built Codex/Claude
adapters without calling a model, then run CI-contract and workspace source tests.
Workspace test concurrency is one to limit the standard runner's memory load.
The SQLite and SDK probes are mandatory, not optional-success placeholders.

`ELECTRON_SKIP_BINARY_DOWNLOAD=1` deliberately limits this stage to Electron types,
main/preload source and mocked source tests. It does not validate a native Electron
GUI, signed bundle or DMG. Linux-only SEA/AppImage packagers are not invoked on Mac.
`TMPDIR=/private/tmp` is a documented short canonical test directory configuration;
it is not proof of the default macOS `/var/folders` paths or product GUI lifecycle.

Only three fixed files are uploaded for seven days: `ci-report.json`, `checks.log`
and `summary.md`. They contain allowlisted runtime/check diagnostics, never a HOME
archive, engine login, keychain identity list, source dist or release package.
Failed checks stay nonzero; finalization preserves failure and still creates the
summary. The report explicitly records DMG as not implemented, signing/GUI as not
attempted and no DMG artifact produced. A passing prerequisite run is not a macOS
release verification. Inspect its native results before planning DMG implementation.

Local validation is `pnpm test:ci`. On Linux it exercises real
`prepare → finalize` rejection before tools/install/build and checks that forged
success cannot bypass the real platform guard. It also verifies manual-only events,
read-only permissions, official SHA pins, arm64/version, bounded diagnostic paths
and retention. Actionlint separately validates workflow syntax. Local static/unit
success is not a claim that a GitHub macOS runner has executed this workflow.
