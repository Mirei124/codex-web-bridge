# Documentation Index

This directory is intentionally small and stable.

The core engineering documents cover:

- the project structure
- the main code areas
- the key principles behind the implementation
- repo-specific pitfalls that are easy to repeat

It does not try to track implementation detail.

## Files

- [Architecture](./architecture.md)
- [Engineering Conventions](./engineering-conventions.md)
- [Source Map](./source-map.md)

## Delivery and Current Status

- [Three-artifact reorganization and legacy cleanup](implementation/delivery-reorganization.md)
- [Product status and remaining gaps](implementation/product-status-2026-11-15.md)

## Product Discovery

- [Product discussion and feature confirmation](./product/README.md) — scope decisions and staged Demo planning for the Electron, Server CLI and browser-workbench product. These documents describe proposed behavior; they are not implementation claims.

## Source of Truth

Implementation truth lives in:

- `apps/server/src`
- `apps/web/src`
- `packages/remote-runtime/src`
- `packages/storage/src`
- `packages/runtime-core/src`
- `apps/desktop/src`
- `apps/dashboard/src`
- `AGENTS.md`

- [Reference UI Demo](../apps/web/reference/demo/README.md) — isolated interaction examples and standalone dev/build/test commands; excluded from production bundles.
