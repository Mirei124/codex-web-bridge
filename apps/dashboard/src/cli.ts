#!/usr/bin/env node
import { defaultDashboardBundle } from "./assets.js";
import { dashboardOptions } from "./options.js";
import { defaultServerConnectionPaths, readLocalServerDescriptor, readServerDescriptor } from "@cwb/server-connection";
import { startDashboard } from "./gateway.js";
const usage = `CWB Dashboard CLI

Usage: cwb-dashboard
       cwb-dashboard start [--server-connection /absolute/private-connection.json] [--port PORT] [--bind 0.0.0.0|127.0.0.1] [--public-origin HTTP_OR_HTTPS_ORIGIN]
       cwb-dashboard --help

Default startup connects to the local primary started by cwb-server and binds 127.0.0.1.
An explicit connection or public origin defaults to 0.0.0.0 HTTP. Network access requires --public-origin.
HTTPS is provided by your
reverse proxy; forwarded headers are not trusted. Credentials remain in the gateway.
A fresh temporary password is printed once per start. Closing Dashboard only
disconnects its clients; it never stops the independent Server.
The shared workbench uses execution-device file selection. Browser state is read-only; native page display and human controls require the
Server's explicitly authenticated same-machine Electron provider.`;
async function main() {
  let options;
  try {
    options = dashboardOptions(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Invalid Dashboard options");
    process.exitCode = 2;
    return;
  }
  if (!options) {
    console.info(usage);
    return;
  }
  const local = options.descriptor === undefined;
  try {
    const credentials = options.descriptor
      ? readServerDescriptor(options.descriptor)
      : readLocalServerDescriptor(defaultServerConnectionPaths().connectionDescriptor);
    const assets = defaultDashboardBundle();
    const dashboard = await startDashboard({
      ...credentials,
      assets,
      port: options.port,
      bind: options.bind,
      publicOrigin: options.publicOrigin,
    });
    console.info(`Dashboard listening at ${dashboard.origin}\nTemporary password: ${dashboard.password}`);
    const stop = () => {
      void dashboard.close().catch(() => {
        console.error("Dashboard shutdown could not be confirmed");
        process.exitCode = 1;
      });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE")
      console.error(
        `Dashboard port ${options.port} is already in use. Retry with start --port 0 or another free port.`,
      );
    else if (local)
      console.error(
        "Dashboard could not start. Run ./cwb-server in another terminal as the same user, wait for its listening address, then retry.",
      );
    else console.error("Dashboard could not verify its primary Server or start its configured HTTP listener");
    process.exitCode = 1;
  }
}
void main();
