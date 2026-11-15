# Trusted Server connection

This Node-side transport is shared by the Electron host and a future Dashboard
gateway. It is not a renderer API or an arbitrary HTTP proxy. Credentials remain
in the trusted process; closing clears retained credentials and cancels requests.

Connections accept only a literal `http://127.0.0.1:PORT` origin, including a local
SSH-forwarded port. Redirects and unsafe routes are rejected. The authenticated
`/connection/identity` handshake requires protocol 1 and a primary Server. Every
subsequent request and event stream binds its instance ID. Instance replacement
locks the connection until a new explicit connection is constructed.

Mutation calls are never replayed. Transport failure or a response arriving after
close remains unconfirmed. SSE reconnects only by rechecking the same identity and
retaining its sequence cursor. Stream frames are bounded; cancellation closes the
reader and the unreferenced reconnect delay. JSON bodies have a full request deadline;
SSE only has a first-header deadline.
