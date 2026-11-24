# Repository Agent Instructions

- Commit once after completing a coherent module or a PR-sized unit of work. Keep related implementation, fixes, tests, and documentation in that commit; do not commit every intermediate step separately.
- Use the root Prettier configuration and the `pnpm format` and `pnpm format:check` scripts.
- Prefix new filenames in `docs/developer/*/` with their creation date in `YYYY-MM-DD-` format.
- Use the [progress tracker and collaboration workflow](docs/developer/implementation/2026-11-24-progress-and-collaboration.md) to identify the active assignment, ownership and acceptance status.

## Before changing behavior

- Read the applicable [engineering conventions](docs/developer/engineering-conventions.md) for runtime events, lifecycle, CLI, SSH, terminal, Web requests, settings, workbench UI, packaging, and deployment.
- Start every product implementation and acceptance review with the [current confirmed specification](docs/developer/product/2026-11-24-confirmed-workbench.md) and [delivery checklist](docs/developer/implementation/2026-11-24-workbench-delivery.md). Cite the applicable feature numbers in the work plan and acceptance summary. Update these entry points when later user decisions supersede them.
- Check the [product decisions](docs/developer/product/README.md) for scope and interactions. Later decisions supersede conflicting earlier ones.
- Follow the [architecture](docs/developer/architecture.md) for Server, Dashboard, and Electron responsibilities. Consult the [delivery runtime record](docs/developer/implementation/delivery-runtime.md) for packaging, lifecycle, and verified platform support.
