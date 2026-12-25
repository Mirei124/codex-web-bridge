# Repository Agent Instructions

CWB Workbench is a TypeScript and Node.js 24 monorepo managed with pnpm 11.3.0, with Electron 45.2.3, React 19 with shadcn/ui, Radix and Tailwind CSS 4, TypeScript compilation and Vite builds, and esbuild for packaging.

Follow the [collaboration and acceptance protocol](docs/developer/collaboration.md) and [active work orders](TODO.md) before implementing a requirement.

Track new findings in numbered work orders, including deferred and release work. Keep user decisions, verification gaps and confirmed defects distinct. For live model tests, follow the [test environment rules](docs/developer/collaboration.md#真实模型与设备验收).

Before any UI change, read [DESIGN.md](DESIGN.md). Reuse the shared shadcn/ui variants. If no existing variant fits, ask the user before adding or changing one. Never work around a missing variant with page-level styling.

Start with the [source map](docs/developer/source-map.md), [architecture](docs/developer/architecture.md), and applicable [engineering conventions](docs/developer/engineering-conventions.md). Use the [documentation index](docs/README.md) to find product decisions and current module contracts.

| Task                  | Command                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Install dependencies  | `pnpm install --frozen-lockfile`                                                             |
| Develop Server        | `pnpm dev`                                                                                   |
| Develop Electron      | `pnpm desktop:dev`                                                                           |
| Run tests             | `pnpm test`                                                                                  |
| Check types           | `pnpm typecheck`                                                                             |
| Check UI changes      | `pnpm design:check` for the working tree or `pnpm design:check --staged` before committing   |
| Check style and docs  | `pnpm format:check` and `pnpm docs:check` (no separate ESLint script)                        |
| Inspect package plans | `pnpm package:server --plan`, `pnpm package:dashboard --plan`, `pnpm package:desktop --plan` |

On a native Linux x64 or Apple silicon host, run `pnpm package:desktop`, `pnpm package:server`, or `pnpm package:dashboard`. Select the host platform explicitly with `--platform linux-x64` or `--platform mac-arm64`. See the [release guide](docs/developer/release/README.md) for multi-platform builds and reproducible explicit inputs.

## Documentation rules

1. For behavior or interface changes, including HTTP and IPC, update the relevant [module document](docs/developer/modules) and its last-verified date.
2. Treat [archived material](docs/developer/archive/README.md) as historical. Use current module contracts for present behavior.
3. Put new delivery work records in [the archive](docs/developer/archive/README.md). Prefix new delivery record filenames with their creation date in `YYYY-MM-DD-` format.
4. As the final delivery step, consolidate the verified conclusions into the relevant module documents.
5. Update the [user manual](docs/user/README.md) for user-visible changes.

Use the root Prettier configuration through `pnpm format` and `pnpm format:check`. Commit once per coherent module or PR-sized unit. Keep related code, checks and documentation together. Include `Co-Authored-By: <actual model name and version> <codex@openai.com>` in the commit message.
