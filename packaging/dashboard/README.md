# Dashboard delivery boundary

The source Dashboard CLI now connects one independent primary Server through a
private descriptor and serves the shared browser workbench. Build with
`pnpm build:dashboard`, then follow [the source CLI instructions](../../apps/dashboard/README.md).

The HTTP listener defaults to `0.0.0.0`; network access requires an explicit public
origin. Without it, only the actual loopback entry is accepted. HTTPS is supplied
by the user's reverse proxy, with a fixed public Host/Origin and Secure cookie.
Forwarded headers never select the browser origin. Each start
prints a fresh temporary password once. HttpOnly sessions, CSRF and a fixed RPC/SSE
bridge keep Server credentials in the gateway. Logout closes the current session;
closing the gateway does not stop the independent Server or its execution.
Execution-device source selection is shared with Electron. Dashboard browser controls
are unavailable; the confirmed plan keeps Dashboard browser access read-only, without
page/input streaming or human takeover. Only a trusted same-machine Electron can
provide an execution Server browser.

Linux x64 and macOS arm64 are the first release targets, with a single executable
preferred. Formal package/installer creation remains unimplemented: `package:dashboard`
without `--plan` fails explicitly, and a plan creates no artifact.

The existing Linux SEA technical prototype can smoke-test CLI help only. It does not
embed or validate the built WebUI asset graph; SEA `start` is therefore explicitly
gated before reading the descriptor or connecting. This is not a distributable WebUI
or macOS validation. UI asset embedding, platform baselines and release artifacts
belong to the later packaging checkpoint.
