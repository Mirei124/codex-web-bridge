#!/usr/bin/env node
import { isSea } from "node:sea";
import { dashboardOptions } from "./options.js";
import { readServerDescriptor } from "@cwb/server-connection";
import { startDashboard } from "./gateway.js";
const usage = `CWB Dashboard CLI

Usage: cwb-dashboard start --server-connection /absolute/private-connection.json [--port PORT] [--bind 0.0.0.0|127.0.0.1] [--public-origin HTTP_OR_HTTPS_ORIGIN]
       cwb-dashboard --help

Connects one existing primary Server. Dashboard defaults to 0.0.0.0 HTTP. Network access requires --public-origin;
without it only the actual 127.0.0.1 entry is accepted. HTTPS is provided by your
reverse proxy; forwarded headers are not trusted. Credentials remain in the gateway.
A fresh temporary password is printed once per start. Closing Dashboard only
disconnects its clients; it never stops the independent Server.
The shared workbench uses execution-device file selection. The independent Server
browser host is not migrated yet; browser automation controls are unavailable.`;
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
  if (isSea()) {
    console.error(
      "Dashboard SEA WebUI assets are not embedded; use the source build. Only prototype --help is supported.",
    );
    process.exitCode = 2;
    return;
  }
  try {
    const credentials = readServerDescriptor(options.descriptor),
      dashboard = await startDashboard({
        ...credentials,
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
  } catch {
    console.error("Dashboard could not verify its primary Server or start its configured HTTP listener");
    process.exitCode = 1;
  }
}
void main();
