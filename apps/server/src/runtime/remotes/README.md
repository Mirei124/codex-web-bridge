# Linux Server package installation

Installation copies a prebuilt formal Linux x64 Server package from the **primary
Server's filesystem** to a new directory on an explicitly confirmed SSH target.
It does not build a release, execute the copied binary, start a service, or install
Node, Codex or Claude.

The source directory contains `cwb-server`, `SHA256SUMS` and `manifest.json`. Version 2 embeds notices in the manifest. Version 1 requires both original text files. The Node-only
`@cwb/server-connection/server-package` validator checks the opened files, bounded
sizes, original manifest hashes, modes and Linux x64 ELF header. Its `bundleHash`
is an integrity reference, **not** publisher signature verification. Original
notices remain byte-for-byte unchanged.

The fixed backend flow is:

1. `GET /server-package-sources` browses directories on the primary Server.
   `POST /server-package-sources/select {path}` validates the package files and
   returns a short-lived source selection and summary. This purpose is separate
   from cwd, Skill and engine-config selections.
2. `POST /server-installs/preview {selectionId,target,destination}` freezes the
   source metadata and creates an independent SSH fingerprint challenge. The
   `target` is a strict bootstrap SSH target; it contains no password. A D1 probe
   challenge cannot authorize installation.
3. `POST /server-installs/confirm {requestId,previewId,fingerprint,password?}`
   records the original nonsecret intent before any SFTP mutation and promptly
   returns `sending`. The Server owns the background task; an HTTP disconnect
   neither retries nor cancels it. Each original request ID can dispatch only once.
4. `GET /server-installs/:requestId` and paginated `GET /server-installs?after=…`
   read local receipts without connecting to SSH. A missing receipt does not prove
   that a submission never reached the Server. Pending records read after restart
   remain unknown and are never automatically dispatched again.
5. `POST /server-installs/:requestId/inspect {password?}` explicitly performs only
   remote reads in a lifecycle-owned background task and promptly returns
   `inspection: {state: "checking", startedAt}`. Poll the original local receipt;
   an HTTP timeout is not a mismatch. The previous `verification` remains visible
   until the check finishes. A restarted Server projects an unfinished inspection
   as unknown and never automatically restarts it. `verification` describes files
   observed at `checkedAt`; it never rewrites the original `state`. A historical `confirmed` receipt is not a claim
   that the target remains unchanged today.

`phase` distinguishes `preflight`, `transferring` and `complete`. Unknown outcomes
carry a fixed reason: `auth-or-connection`, `unsupported-target`, `source-changed`,
`transfer-unconfirmed` or `interrupted`; raw SSH diagnostics and passwords are not
persisted. `sending` and a successful HTTP response are not verified installation.

SFTP reserves the destination with an exclusive mkdir and each fixed filename with
exclusive creation. Existing targets are never overwritten. The original manifest
is written last, and every file is read back for exact size, SHA256 and mode.
Directory inspection uses a bounded handle-based listing. Installation never
calls a remote shell with the target path.

SFTP cannot establish inode ownership for safe rollback. A failed or unknown
operation leaves the destination for explicit read-only verification and manual
handling. Its manifest may be absent, partial, or fully written with a lost ACK;
its filename alone never proves completion. No failed target is automatically
removed, reused, overwritten or replayed.

Electron and Dashboard expose this flow through Devices → 上传安装 Server. The
package chooser grants only the primary Server package-directory purpose; an SSH
identity-file target additionally needs that client's dedicated private-key chooser
grant. Neither grant can be substituted for cwd, Skill or engine credentials. The
shared client retains drafts and original IDs across page changes, restores receipt
indexes after reload, and polls only fixed read endpoints. Later direct reads and
index results cannot be overwritten by an older confirmation response. Ending an
editor does not cancel or replay its original operation. Existing release binaries
have not been rebuilt by this source checkpoint.
