# Electron host and Server ownership

Electron starts its own local primary Server by default and requires confirmed
shutdown before exit. Its native selection dialogs and browser host remain local.

To connect one Electron instance to an independent primary instead, start with
`--server-connection /absolute/private-connection.json` (after the application path
when using the Electron development executable). The descriptor has exactly:

```json
{ "origin": "http://127.0.0.1:43123", "tokenFile": "/absolute/private-server-token" }
```

Both files must be private regular files owned by the current OS user (0600 or
stricter), with no symlink path components. The token is read only in main; it is
never returned to renderer. Only a literal loopback HTTP origin with an explicit
port is accepted; an existing SSH local forward is usable. Invalid explicit input
fails without starting a local Server. Use a separate `CWB_DESKTOP_DATA_DIR` for a
second instance: an explicit connection cannot silently replace an existing one.
There is no live primary switching or connection settings page yet.

Attached mode uses a fixed metadata picker on the primary execution device for
working directories, Skill originals, native engine configuration/auth sources,
and the primary's SSH identity files. These are distinct authorizations, cleared
on connection loss. Raw configuration, auth and private key files stay on Server.
The independent Server browser host is not migrated yet: browser controls are
unavailable, and Electron does not substitute its local Chromium or browser IPC.

`RuntimeHost.attach({ origin, token })` verifies an existing primary Server.
Its `stop()` disconnects only that client: it does not stop the independent Server,
its managed remote devices, queued work or cron. Ownership is explicit construction
state, never inferred from a data directory or discovery file.

A foreground Server is primary. Managed services default to worker; a primary
managed Server requires explicit `service start --role primary`. Workers are
rejected as a primary connection; attaching never enables another coordinator.
The shared transport binds instance identity and preserves unknown write outcomes.
Dashboard authentication and its shared WebUI are described in [Dashboard](../dashboard/README.md).
Server browser-host migration and multi-client takeover remain later checkpoints.
