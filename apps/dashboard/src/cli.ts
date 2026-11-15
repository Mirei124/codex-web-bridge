#!/usr/bin/env node
import { isSea } from "node:sea";
import { dashboardOptions } from "./options.js";
import { readServerDescriptor } from "@cwb/server-connection";
import { startDashboard } from "./gateway.js";
const usage = `CWB Dashboard CLI

Usage: cwb-dashboard start --server-connection /absolute/private-connection.json [--port PORT]
       cwb-dashboard --help

Connects one existing primary Server. Dashboard listens only on 127.0.0.1;
access locally or through SSH forwarding. Credentials remain in the gateway.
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
      dashboard = await startDashboard({ ...credentials, port: options.port });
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
    console.error("Dashboard could not verify its primary Server or start its loopback listener");
    process.exitCode = 1;
  }
}
void main();
