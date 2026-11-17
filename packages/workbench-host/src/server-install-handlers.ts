import { validServerInstallReceipt, validServerPackageSummary } from "@cwb/runtime-core";
import type { DesktopState, PrimarySourcePurpose } from "@cwb/desktop-contracts";
import type { WorkbenchApiClient } from "./api-client.js";
import type { PrimarySources } from "./primary-sources.js";
import { remoteBootstrapInput, remoteBootstrapProbeInput, remoteHostId } from "./remote-policy.js";
const fail = (message: string, statusCode = 400): never => {
  throw Object.assign(Error(message), { statusCode });
};
function object(value: unknown, keys: readonly string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    fail("安装参数包含不支持字段。");
  return value as Record<string, unknown>;
}
function path(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 4096 || /[\0\r\n]/.test(value))
    fail("安装路径必须为绝对路径。");
  return value as string;
}
function password(value: unknown): string | undefined {
  if (value === undefined) return;
  if (typeof value !== "string" || !value || value.length > 16384 || value.includes("\0")) fail("SSH密码无效。");
  return value as string;
}
export function registerServerInstallHandlers(
  handle: (channel: string, action: (value: unknown) => unknown) => void,
  host: WorkbenchApiClient & { state(): DesktopState },
  sources: PrimarySources,
  packages: Set<string>,
  identities: Set<string>,
  choose: (purpose: PrimarySourcePurpose) => Promise<string | undefined>,
) {
  const previews = new Map<string, { fingerprint: string; expiresAt: number }>();
  handle("workbench:choose-server-package-directory", async (value) => {
    if (value !== undefined) fail("包选择不接受参数。");
    const check = sources.capture(),
      selected = await choose("server-package");
    check();
    if (selected) {
      const result = await host.serverPackageSource(selected);
      if (result.instanceId !== check()) fail("包来源实例不匹配。", 502);
      if (packages.size >= 200) packages.delete(packages.values().next().value!);
      packages.add(selected);
    }
    return selected;
  });
  handle("workbench:preview-server-install", async (value) => {
    const input = object(value, ["sourcePath", "target", "destination"]),
      sourcePath = path(input.sourcePath),
      destination = path(input.destination),
      target = remoteBootstrapInput(input.target, identities),
      check = sources.capture();
    if (!packages.has(sourcePath)) fail("请通过主 Server 包目录选择器授权正式包。");
    const selected = await host.serverPackageSource(sourcePath);
    if (selected.instanceId !== check()) fail("包来源实例不匹配。", 502);
    const result = await host.serverInstallPreview({ selectionId: selected.selectionId, target, destination });
    check();
    if (
      !result ||
      !validServerPackageSummary(result.source) ||
      typeof result.fingerprint !== "string" ||
      !/^SHA256:[A-Za-z0-9+/]{43}$/.test(result.fingerprint) ||
      result.destination !== destination ||
      !Number.isFinite(Date.parse(result.expiresAt))
    )
      fail("安装预览回执无效。", 502);
    remoteHostId(result.previewId);
    for (const [id, entry] of previews) if (entry.expiresAt <= Date.now()) previews.delete(id);
    if (previews.size >= 100) fail("安装待确认过多。", 429);
    previews.set(result.previewId, { fingerprint: result.fingerprint, expiresAt: Date.parse(result.expiresAt) });
    return result;
  });
  handle("workbench:confirm-server-install", async (value) => {
    const input = object(value, ["requestId", "previewId", "fingerprint", "password"]),
      requestId = remoteHostId(input.requestId),
      check = sources.capture();
    const parsed = remoteBootstrapProbeInput({
      challengeId: input.previewId,
      fingerprint: input.fingerprint,
      ...(input.password === undefined ? {} : { password: input.password }),
    });
    const preview = previews.get(parsed.challengeId);
    if (!preview || preview.fingerprint !== parsed.fingerprint || preview.expiresAt <= Date.now())
      fail("请重新预览并确认安装指纹。", 409);
    previews.delete(parsed.challengeId);
    const result = await host.confirmServerInstall({
      requestId,
      previewId: parsed.challengeId,
      fingerprint: parsed.fingerprint,
      ...(parsed.password === undefined ? {} : { password: parsed.password }),
    });
    try {
      check();
    } catch {
      throw Error("安装提交后的连接已变化，请只读核对原请求，不要重发。");
    }
    if (!validServerInstallReceipt(result) || result.requestId !== requestId)
      fail("安装回执未确认，请核对原请求。", 502);
    return result;
  });
  handle("workbench:server-install-receipt", async (value) => {
    const id = remoteHostId(value),
      check = sources.capture(),
      result = await host.serverInstallReceipt(id);
    check();
    if (result !== null && (!validServerInstallReceipt(result) || result.requestId !== id)) fail("安装回执无效。", 502);
    return result;
  });
  handle("workbench:server-install-receipts", async (value) => {
    const input = value === undefined ? {} : object(value, ["after"]);
    const after = input.after === undefined ? undefined : remoteHostId(input.after),
      check = sources.capture();
    const result = await host.serverInstallReceipts(after ? { after } : undefined);
    check();
    if (
      !result ||
      !Array.isArray(result.receipts) ||
      result.receipts.length > 50 ||
      !result.receipts.every(validServerInstallReceipt) ||
      (result.next !== undefined && remoteHostId(result.next) !== result.next)
    )
      fail("安装索引无效。", 502);
    return result;
  });
  handle("workbench:inspect-server-install", async (value) => {
    const input = object(value, ["requestId", "password"]),
      requestId = remoteHostId(input.requestId),
      check = sources.capture();
    const secret = password(input.password);
    const result = await host.inspectServerInstall({
      requestId,
      ...(secret === undefined ? {} : { password: secret }),
    });
    check();
    if (!validServerInstallReceipt(result) || result.requestId !== requestId) fail("安装核对回执无效。", 502);
    return result;
  });
  return { invalidate: () => previews.clear(), close: () => previews.clear() };
}
