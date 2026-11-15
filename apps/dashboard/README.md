# Dashboard CLI scaffold

The future Dashboard CLI will serve the shared browser workbench and connect to a
Server. This workspace currently builds a help-only placeholder. It does not bind
ports, read credentials or contact any device.

Build with `pnpm build:dashboard`; inspect with
`node apps/dashboard/dist/cli.js --help`. Other invocations fail explicitly.
Transport, authentication, browser hosting and lifecycle require a later design.
