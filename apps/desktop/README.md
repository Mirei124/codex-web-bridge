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
To provide this Electron browser to a same-machine independent primary, also pass
`--local-browser-binding /absolute/private-binding.json`. Use the private binding
descriptor printed by that Server; the ordinary HTTP connection descriptor stays
unchanged. Authentication binds the local channel to the already verified HTTP
runtime identity before the workbench becomes ready. An invalid explicit binding
fails without falling back to a read-only connection. Without the binding flag,
Electron shows only browser state, source tasks and unresolved records, never page
URLs, native views or human-control actions. A loopback/HTTP address alone
never proves locality, and a remote Server cannot borrow this Electron browser.

`RuntimeHost.attach({ origin, token })` verifies an existing primary Server.
Its `stop()` disconnects only that client: it does not stop the independent Server,
its managed remote devices, queued work or cron. Ownership is explicit construction
state, never inferred from a data directory or discovery file.

A foreground Server is primary. Managed services default to worker; a primary
managed Server requires explicit `service start --role primary`. Workers are
rejected as a primary connection; attaching never enables another coordinator.
The shared transport binds instance identity and preserves unknown write outcomes.
Dashboard authentication and its shared WebUI are described in [Dashboard](../dashboard/README.md).
An explicit local provider uses authenticated local IPC for manual controls. Normal
exit first confirms provider detach and local page closure, then disconnects HTTP;
it never stops the independent Server or its other work. Failed closure remains
retryable. If local pages are confirmed closed but Server detach remains unknown,
the confirmed quit shows a pending-verification warning, then disconnects and exits.
This never acknowledges detach, clears unknown operations or stops the independent
Server. An unconfirmed local page close still blocks exit. Loss revokes local authority without automatically finishing takeover
or continuing the Agent. Standalone Chromium, remote page/input streams and cross-client human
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

The internal owned RuntimeHost now accepts two explicit mutually exclusive launch
forms: existing `{ nodeExecutable, serverEntry }` for source development, or
`{ launch: { kind: "single-executable", executable } }` for a trusted standalone
Server. Paths are absolute and passed as literal arguments; standalone launch never
receives a script argument. Both retain the inherited owned browser IPC handshake,
private capability and strict shutdown acknowledgement/retry. Electron does not load
SQLite; the separate Server supplies its own compatible runtime/native module.

Source main/dev retain the Node/script setup. A separate build-time distribution
mode now validates a fixed index before opening the workbench or starting services:
preload, desktop-only UI, the reviewed standalone Server and native browser helper.
It never accepts renderer-supplied resource paths. Binaries are hashed through a
bounded file descriptor; the small UI assets are private memory snapshots.

In distribution mode explicit CWB_NODE_EXECUTABLE, CWB_AGENT_BROWSER_EXECUTABLE and
CWB_DESKTOP_UI_URL development overrides are rejected. Profile selection through
CWB_DESKTOP_DATA_DIR and explicit user Codex/Claude executable paths remain supported.
Owned startup uses the bundled standalone Server; attached startup still never
starts/stops an independent Server and only supplies a browser when explicitly bound.

Formal Linux x64 AppImage assembly/publication is available through
`pnpm package:desktop --target linux-x64` with explicit reviewed local inputs.
See [packaging instructions](../../docs/developer/release/desktop.md) for all required
flags, source snapshots, manual upgrade and external platform dependencies.
The image contains the complete workbench, reviewed Server and native browser
helper, without a system Node requirement. Codex/Claude CLIs/login remain external.
macOS DMG follows later. The runtime index excludes main itself to avoid a circular
hash: outer release hashes verify the final main/AppImage.

Source Electron exposes **本机 Server 管理** even when its primary connection is
not ready. Its owned Server can be explicitly stopped while keeping the management
window open, then restarted only after the original Server, browser IPC and native
presentation have confirmed closure. Each restart constructs a new RuntimeHost,
Controller and Presenter generation; late IO/events and old source grants cannot
cross that boundary. Failed stop or presentation cleanup keeps the original object
available for strict retry and prevents starting a replacement.

The fixed main-only owned state/command/receipt methods use an expected lifecycle
revision and original UUID. Reads never replay a lifecycle command; duplicate IDs
are rejected. These bounded receipts belong to the current Electron process, not
to a remote Server or browser localStorage. Ordinary attached disconnect continues
to leave its independent Server and tasks running. App exit still strictly closes
its owned Server. Independent local-primary management below stays separate; this
owned path does not turn an HTTP address into local authority or pretend the
embedded executable is a complete five-file installation source.

The main-process `LocalServerManager` is separate from the currently connected
workbench. On Linux x64 it accepts an explicitly selected external formal Server
**five-file directory**; it validates and copies the original files into an
exclusive profile-owned installation, preserving notices and writing the manifest
last. Copy/detection/receipt reads do not execute the selected program. A retained
partial directory is not a successful installation; the original unknown outcome
is never replayed or silently replaced.

Only explicit status/start/stop actions invoke the verified installed executable
with fixed `service` arguments and role `primary`. Its persistent data is in the
profile's `independent-primary` directory, separate from the Electron-owned Server.
Stop requires a freshly inspected instance and matching private directory identity;
an unknown start can be inspected and stopped with a **new** operation ID without
rewriting the original result. Closing this manager drains local copy/CLI tasks and
does not stop its independent daemon. Records use private immutable intent/outcome
files; Electron main does not load SQLite or expose Server tokens/local binding
paths. The Electron-only management page now exposes a native directory chooser,
preview/confirm copy, persisted operation records and explicit file/status/start/stop
buttons through fixed trusted-frame IPC. It remains usable after owned stop or a
failed upstream connection. Merely opening the page, choosing an installation or
polling records does not execute the package. A Server status read is an explicit
CLI action; a receipt or historical copy confirmation is not current service health.
Dashboard has no such local-management RPC capability. macOS local Server
installation remains unsupported, and the current AppImage executable alone is not
a complete formal five-file source. No release artifact is rebuilt by this change.
