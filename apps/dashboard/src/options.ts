import { isAbsolute } from "node:path";
export function dashboardOptions(args: readonly string[]) {
  if (args.length === 1 && ["--help", "-h"].includes(args[0]!)) return undefined;
  if (args[0] !== "start") throw Error("Expected start --server-connection ABSOLUTE_JSON [--port PORT]");
  const values = new Map<string, string>();
  for (let i = 1; i < args.length; i += 2) {
    const key = args[i]!,
      value = args[i + 1];
    if (!["--server-connection", "--port"].includes(key) || !value || values.has(key))
      throw Error("Unknown, missing or duplicate Dashboard option");
    values.set(key, value);
  }
  const path = values.get("--server-connection"),
    port = values.get("--port") ?? "0";
  if (!path || !isAbsolute(path) || !/^[0-9]+$/.test(port) || Number(port) > 65535)
    throw Error("A private absolute Server descriptor and valid port are required");
  return { descriptor: path, port: Number(port) };
}
