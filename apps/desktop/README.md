# Electron host and Server ownership

The current Electron entry still starts its own local Server and requires confirmed
shutdown before exit. Browser IPC, native directory/config selection and the product
connection entry remain local; this checkpoint does not expose an external Server
URL or token to the renderer.

Trusted Node callers can construct `RuntimeHost.attach({ origin, token })`, then
call `start()` to verify an existing primary Server. Its `stop()` disconnects only
that client: it does not stop the independent Server, its managed remote devices,
queued work or cron. Ownership is explicit construction state, never inferred from
a data directory or discovery file.

A foreground Server is primary. Managed services default to worker; a primary
managed Server requires explicit `service start --role primary`. Workers are
rejected as a primary connection; attaching never enables another coordinator. The shared transport binds instance identity and preserves unknown
write outcomes. Electron user-facing external connections, execution-device file
selection and browser-host migration require later checkpoints.
