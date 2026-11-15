export { readServerDescriptor } from "@cwb/server-connection";
import { isAbsolute } from "node:path";
const invalid = (): never => {
  throw Error("独立 Server 连接参数或私有凭据无效；未启动本机服务。");
};
/** Chromium flags are transport/startup controls, never application options. */
export function serverConnectionArguments(
  argv: readonly string[],
  defaultApp: boolean,
): { serverConnection?: string; localBrowserBinding?: string } {
  const args = argv.slice(defaultApp ? 2 : 1);
  let descriptor: string | undefined, binding: string | undefined;
  const switches = new Set(["no-sandbox", "disable-gpu", "disable-dev-shm-usage", "enable-logging"]);
  const values = new Set(["ozone-platform", "remote-debugging-address", "remote-debugging-port", "lang"]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--local-browser-binding") {
      if (binding || !args[i + 1] || !isAbsolute(args[i + 1]!) || /[\0\r\n]/.test(args[i + 1]!)) invalid();
      binding = args[++i];
    } else if (arg === "--server-connection") {
      if (descriptor || !args[i + 1] || !isAbsolute(args[i + 1]!) || /[\0\r\n]/.test(args[i + 1]!)) invalid();
      descriptor = args[++i];
    } else {
      const match = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
      if (!match) return invalid();
      if (switches.has(match[1]!) && match[2] === undefined) continue;
      if (values.has(match[1]!)) {
        if (match[2] !== undefined ? match[2]!.length > 0 : !!args[i + 1] && !args[i + 1]!.startsWith("--")) {
          if (match[2] === undefined) i++;
          continue;
        }
      }
      invalid();
    }
  }
  if (binding && !descriptor) invalid();
  return {
    ...(descriptor ? { serverConnection: descriptor } : {}),
    ...(binding ? { localBrowserBinding: binding } : {}),
  };
}
