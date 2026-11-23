# Repository Agent Instructions

- Commit once after completing a coherent module or a PR-sized unit of work. Keep related implementation, fixes, tests, and documentation in that commit; do not commit every intermediate step separately.
- Use the root Prettier configuration and the `pnpm format` and `pnpm format:check` scripts.
- Prefix new filenames in `docs/developer/*/` with their creation date in `YYYY-MM-DD-` format.

## Before changing behavior

- Read the applicable [engineering conventions](docs/developer/engineering-conventions.md) for runtime events, lifecycle, CLI, SSH, terminal, Web requests, settings, workbench UI, packaging, and deployment.
- Check the [product decisions](docs/developer/product/README.md) for scope and interactions. Later decisions supersede conflicting earlier ones.
- Follow the [architecture](docs/developer/architecture.md) for Server, Dashboard, and Electron responsibilities. Consult the [delivery runtime record](docs/developer/implementation/delivery-runtime.md) for packaging, lifecycle, and verified platform support.
