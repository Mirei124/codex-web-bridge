#!/usr/bin/env node
const args = process.argv.slice(2);
if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
  console.info(`CWB Dashboard CLI — scaffold only

Usage: cwb-dashboard --help

The future Dashboard will host the shared browser workbench and connect to a Server.
Web hosting, transport, authentication and lifecycle are not implemented.
This placeholder does not listen on a port, connect to a server or read credentials.`);
} else {
  console.error("CWB Dashboard is not implemented. Use --help to inspect the current scope.");
  process.exitCode = 2;
}
export {};
