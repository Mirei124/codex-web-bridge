# Changelog

This file records notable user-facing changes and release milestones. Sections
follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Added

- Choose an Agent from the new conversation grid. Apply model settings to one conversation or to the Agent.
- Inspect a turn in the timeline, including available engine instructions and tool sources when the engine exposes them.
- Opt in to automatic memory updates for an Agent in private conversations. Undo the latest tool change to each entry from Agent settings.
- Create and edit schedules with separate Agent tools. Existing `cron_save` calls remain supported.
- Build Desktop, Server or Dashboard with a platform option on Linux x64 and Apple silicon. Check internal documentation links and module metadata with `pnpm docs:check`.

### Changed

- Renamed CWB Workbench to 栖台 Qitai. Desktop and Dashboard now share the new bird icon. Existing data directories and CLI commands stay the same.
- Desktop and Dashboard share a Claude + theme, a consistent navigation rail, and filters for projects, conversations and Agents.
- Ordinary conversation responses and events omit the frozen launch prompt. Inspect the trace on demand when troubleshooting.
- Each build has a timestamped release directory. Distribute the manifest alongside the Linux AppImage and standalone CLIs for third-party notices. The macOS app retains its notices inside the package. Server installation also accepts older five-file packages.
- Updated the installation guide and first-use walkthrough with screenshots. Developer documentation separates current module contracts from historical records.

### Fixed

- Opening a remote workspace now waits for pending device reads. Refreshing a Worker also makes fewer duplicate requests.
- Look up the history of a pinned knowledge document by key or path with the same access checks.
- Fill browser fields with literal text starting with a hyphen, including negative numbers.
- Recheck short-lived process permission errors on macOS so automatic titles can be saved after the engine exits.

## v1.0.0.alpha1 - 2026-12-11

### Added

- Linux x64 and macOS arm64 test packages for Server, Dashboard, and Electron.
- Per-Agent long-term memory and optional recent conversation context. Both settings default to off.
- Image attachments in ordinary conversations, including paste and drag-and-drop.
- macOS notification banners for pending native approvals and a return to the source conversation through Notification Center.

See the [same-source release verification](docs/developer/release/records/2026-12-10-fb283c6-test-release.md)
for package checksums and platform coverage.
