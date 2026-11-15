import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
const args = process.argv.slice(2);
const directory = args[args.indexOf("--data-dir") + 1];
const tokenFile = args[args.indexOf("--token-file") + 1];
const rejectOnce = directory.includes("reject-stop");
const remoteFailure = directory.includes("remote-only-stop");
const slow = directory.includes("slow-start");
await writeFile(tokenFile, "fixture-token-not-a-user-secret", { mode: 0o600 });
await writeFile(join(directory, "owned.pid"), String(process.pid));
await writeFile(join(directory, "launch.json"), JSON.stringify(args), { mode: 0o600 });
const streams = new Set();
const requests = [];
const localBrowserControlCapability = "fixture_browser_control_".padEnd(43, "b");
let browserAvailable = false;
const server = createServer(async (request, response) => {
  if (!request.url.startsWith("/events/stream")) {
    let body = "";
    for await (const part of request) body += part;
    requests.push({
      method: request.method,
      url: request.url,
      ...(request.headers["x-cwb-local-browser-control"] !== undefined
        ? { localBrowserControl: request.headers["x-cwb-local-browser-control"] === localBrowserControlCapability }
        : {}),
      body: body ? JSON.parse(body) : undefined,
    });
    await writeFile(join(directory, "requests.json"), JSON.stringify(requests), { mode: 0o600 });
  }
  if (request.url === "/connection/identity") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({ protocolVersion: 1, instanceId: "11111111-1111-4111-8111-111111111111", role: "primary" }),
    );
    return;
  }
  if (request.url.startsWith("/events/stream")) {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write(
      'id: 8\ndata: {"sequence":8,"event":{"type":"agent.created","agent":{"id":"fixture","engine":"codex"}}}\n\n',
    );
    streams.add(response);
    response.on("close", () => streams.delete(response));
  } else {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        healthy: true,
        closing: false,
        agents: [],
        conversations: [],
        executions: [],
        pending: [],
        sequence: 7,
      }),
    );
  }
});
const browserReady = new Promise((resolve) => {
  const listener = (message) => {
    if (message?.type !== "cwb.browser.ready" || message.runtimeInstanceId !== "fixture-runtime") return;
    process.removeListener("message", listener);
    browserAvailable = message.available === true;
    resolve();
  };
  process.on("message", listener);
  if (!directory.includes("no-browser-handshake"))
    process.send({ type: "cwb.browser.hello", version: 1, runtimeInstanceId: "fixture-runtime" });
});
if (!directory.includes("no-browser-handshake")) await browserReady;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
if (!slow)
  process.send({
    type: "cwb.runtime.ready",
    address: `http://127.0.0.1:${server.address().port}`,
    ...(browserAvailable ? { localBrowserControlCapability } : {}),
  });
let stops = 0;
const stop = async () => {
  for (const response of streams) response.end();
  await new Promise((resolve) => server.close(resolve));
  process.disconnect();
};
process.on("message", (message) => {
  if (message.type !== "cwb.runtime.shutdown") return;
  if (remoteFailure && !message.detachRemotes) {
    process.send({ type: "cwb.runtime.shutdownFailed", remoteOnly: true });
    setTimeout(() => {
      for (const stream of streams) stream.end();
    }, 20);
    return;
  }
  if (message.detachRemotes) void writeFile(join(directory, "detached.json"), JSON.stringify(message), { mode: 0o600 });
  if (rejectOnce && stops++ === 0) process.send({ type: "cwb.runtime.shutdownFailed" });
  else void stop();
});
process.on("SIGTERM", () => {
  void stop();
});
