import type { LocalServerManager } from "./manager.js";
type Handle = (channel: string, action: (value: unknown, owner: string) => unknown) => void;
function invalid(): never {
  throw Object.assign(Error("本机管理参数无效。"), { statusCode: 400 });
}
function empty(value: unknown) {
  if (value !== undefined) invalid();
}
function id(value: unknown): string {
  if (typeof value !== "string") invalid();
  return value;
}
/** Only installed behind main's exact trustedFrame check; no renderer supplied filesystem selector path. */
export function registerLocalServerHandlers(
  handle: Handle,
  manager: LocalServerManager,
  choose: () => Promise<string | undefined>,
) {
  handle("workbench:local-server-detect", (value) => {
    if (value !== undefined && typeof value !== "string") invalid();
    return manager.detect(value as string | undefined);
  });
  handle("workbench:local-server-choose-package", async (value, owner) => {
    empty(value);
    const context = manager.sourceContext(owner),
      path = await choose();
    return path ? manager.selectPackage(path, owner, context) : undefined;
  });
  handle("workbench:local-server-install-preview", (value, owner) => manager.previewInstall(id(value), owner));
  handle("workbench:local-server-install", (value, owner) => manager.install(value, owner));
  handle("workbench:local-server-status", (value) => manager.status(id(value)));
  handle("workbench:local-server-command", (value) => manager.command(value));
  handle("workbench:local-server-receipt", (value) => manager.receipt(id(value)));
  handle("workbench:local-server-inspect", (value) => manager.inspectInstallation(id(value)));
  handle("workbench:local-server-operations", (value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
    const body = value as Record<string, unknown>;
    if (
      Object.keys(body).some((key) => key !== "kind" && key !== "after") ||
      (body.kind !== "install" && body.kind !== "service") ||
      (body.after !== undefined && typeof body.after !== "string")
    )
      invalid();
    return manager.operations(body.kind, body.after as string | undefined);
  });
}
