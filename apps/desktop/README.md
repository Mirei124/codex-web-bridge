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
never returned to renderer. A configured HTTP or HTTPS origin with a real IP/domain
is accepted; standard ports are canonicalized and TLS uses normal certificate validation. Invalid explicit input
fails without starting a local Server. Use a separate `CWB_DESKTOP_DATA_DIR` for a
second instance: an explicit connection cannot silently replace an existing one.
There is no live primary switching or connection settings page yet.

Attached mode uses a fixed metadata picker on the primary execution device for
working directories, Skill originals, native engine configuration/auth sources,
and the primary's SSH identity files. These are distinct authorizations, cleared
on connection loss. Raw configuration, auth and private key files stay on Server.
Attached browser controls are currently unavailable. Planned enablement is limited
to an independent Server proven to be on the same machine through authenticated
local IPC. A loopback/HTTP address never proves locality, and a remote Server cannot
borrow this Electron browser.

`RuntimeHost.attach({ origin, token })` verifies an existing primary Server.
Its `stop()` disconnects only that client: it does not stop the independent Server,
its managed remote devices, queued work or cron. Ownership is explicit construction
state, never inferred from a data directory or discovery file.

A foreground Server is primary. Managed services default to worker; a primary
managed Server requires explicit `service start --role primary`. Workers are
rejected as a primary connection; attaching never enables another coordinator.
The shared transport binds instance identity and preserves unknown write outcomes.
Dashboard authentication and its shared WebUI are described in [Dashboard](../dashboard/README.md).
The remaining browser work is same-machine independent-Server binding and disconnect
fencing. Standalone Chromium, remote page/input streams and cross-client human
control handoff are out of scope; takeover stays in the providing Electron native view.

Browser human-control POSTs require a separate capability issued only after the
owned browser host completes its private IPC handshake. RuntimeHost keeps it in
memory for fixed takeover/finish/review/reconcile requests to that local service;
public state, connection descriptors and Dashboard never receive it. The public
Server bearer alone cannot authorize these operations. Host loss, stopping and
startup rollback invalidate the local capability. Attaching by HTTP, even to a
loopback address, does not establish a same-machine browser provider.

Remote execution devices require an explicit API origin and a fixed backend port
(1–65535), independently of their SSH hostname/port. SSH is used for host-key
verification, lifecycle commands and private token reads; application HTTP calls
connect directly to the registered API origin without SSH forwarding. Managed
starts pass the configured port and public origin. Live worker role, instance,
public origin and private discovery port are checked before credential access.
Old device registrations missing the required endpoint metadata are rejected
without migrating or deleting their files.
