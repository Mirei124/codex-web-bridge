# Changelog

This file records notable user-facing changes and release milestones. Sections
follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Unreleased

### Added

- Build Desktop, Server or Dashboard on Linux x64 and Apple silicon with a single platform option; dispatch both native builds from one command.

- Added `pnpm docs:check` to validate internal documentation links and module metadata.

### Changed

- Place each build directly under a timestamped release directory. Desktop bundles retain their notices internally, and CLI manifests embed the original declarations. Server installation also accepts older five-file packages.

- Reworked the user manual with a quick start, first-use guidance, feature guides, and troubleshooting.
- Reorganized the developer documentation around current module contracts and an archive of implementation records.

## v1.0.0.alpha1 - 2026-12-11

### Added

- Linux x64 and macOS arm64 test packages for Server, Dashboard, and Electron.
- Per-Agent long-term memory and optional recent conversation context. Both settings default to off.
- Image attachments in ordinary conversations, including paste and drag-and-drop.
- macOS notification banners for pending native approvals and a return to the source conversation through Notification Center.

See the [same-source release verification](docs/developer/release/records/2026-12-10-fb283c6-test-release.md)
for package checksums and platform coverage.
