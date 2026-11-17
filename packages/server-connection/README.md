# Trusted Server connection

This Node-side transport is shared by the Electron host and the Dashboard
gateway. It is not a renderer API or an arbitrary HTTP proxy. Credentials remain
in the trusted process; closing clears retained credentials and cancels requests.

Connections accept a configured HTTP or HTTPS origin with a real IP or domain.
Wildcard listeners, URL credentials, paths, queries and fragments are rejected;
standard ports are canonicalized. HTTPS uses normal Node certificate validation.
Redirects and unsafe routes are rejected. The authenticated
`/connection/identity` handshake requires protocol 1 and a primary Server. Every
subsequent request and event stream binds its instance ID. Instance replacement
locks the connection until a new explicit connection is constructed.

Mutation calls are never replayed. Transport failure or a response arriving after
close remains unconfirmed. SSE reconnects only by rechecking the same identity and
retaining its sequence cursor. Stream frames are bounded; cancellation closes the
reader and the unreferenced reconnect delay. JSON bodies have a full request deadline;
SSE only has a first-header deadline.

Private descriptors still contain only `origin` and an absolute `tokenFile`; both
files must be owned, regular, private and free of symlink path components. The token
is read by the trusted host, never sent to the renderer. Local browser-control POSTs
are a separate fixed operation capability restricted to owned-parent IPC and a
loopback HTTP connection; a remote HTTPS origin does not receive this capability.

## Private local browser protocol

`@cwb/server-connection/browser-local` is a separate Node-only entry; the ordinary
HTTP descriptor still accepts exactly `origin` and `tokenFile`. This checkpoint
provides protocol primitives, not Electron UI or automatic Server binding.

`createLocalBrowserEndpoint({runtimeInstanceId, descriptorDirectory, bind})`
creates a private per-runtime descriptor and a short canonical Unix socket directory.
The directory is 0700; the descriptor, independent bootstrap key and socket are 0600. Both sides validate UID, type, permissions and absence of symlink components;
key reads are bounded with file-descriptor identity checks. Authentication uses
separate server/client HMAC proofs over both nonces, runtime, host and session
identity. It does not claim kernel peer-UID inspection or accept a business Bearer.

`connectLocalBrowserProvider({descriptorPath, expectedRuntimeInstanceId,
hostInstanceId, prepare})` installs the existing native IPC listener in `prepare`
before the Server sends hello. The final ACK carries the actual callback-provided
registry generation, separately from the authentication session nonce. Native
messages bind both identities and direction. Requests are bounded, never replayed,
and preserve their original domain intent IDs. Late disconnect subscriptions fire
immediately. The only manual RPC methods are takeover, finish, review and reconcile;
no arbitrary HTTP, filesystem or executable operation exists.

`seal()` rejects new bindings and manual work while preserving the original native
close/receipt channel. The caller must drain RPCs and obtain strict domain/browser
shutdown proof before endpoint `close()` closes its transport and removes only its
own resources. Transport loss or listener disposal is never a browser stop proof.
These primitives target Unix sockets on Linux/macOS; macOS runtime validation is
still pending. Socket byte limits are checked before publication.

`@cwb/server-connection/server-package` is a Node-only five-file Server package
validator and bounded streaming reader. It freezes source identities and hashes
for deployment without executing the binary or authenticating its publisher.
It is not exported through the browser-safe runtime-core entry point.
