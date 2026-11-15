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
