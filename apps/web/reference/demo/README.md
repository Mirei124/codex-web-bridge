# Reference UI Demo

This isolated React experience is a historical interaction/layout reference. Its simulated
messages, approvals, devices and files do not establish production runtime capabilities.
Production entries are `src/desktop/main.tsx` and `src/dashboard/main.tsx`; neither imports
this tree. The `reference-demo` Vite mode builds only `demo.html` into `dist-reference/`.

From the repository root:

- `pnpm --filter @cwb/web dev:demo` opens `/demo.html`.
- `pnpm --filter @cwb/web build:demo` typechecks and builds the reference.
- `pnpm --filter @cwb/web test:demo` runs the original reference tests.

The normal Web test/typecheck commands still include the reference to keep it usable.
Product rules and production workbench behavior are documented in `docs/developer/product/`.
