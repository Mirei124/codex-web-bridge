import { expect, it } from "vitest";
import type { ServerInstallPreview, ServerInstallReceipt } from "@cwb/runtime-core";
import { ServerInstallClient } from "./install-client";
import { deferred, makeBridge } from "../../test-bridge";
const preview: ServerInstallPreview = {
  previewId: "00000000-0000-4000-8000-000000000001",
  fingerprint: `SHA256:${"a".repeat(43)}`,
  expiresAt: new Date(Date.now() + 60000).toISOString(),
  destination: "/new",
  source: { buildId: "a".repeat(64), bundleHash: "b".repeat(64), files: [] },
};
const receipt = (id: string, state: "sending" | "confirmed" | "unknown" = "sending"): ServerInstallReceipt => ({
  requestId: id,
  target: { hostname: "host.test", port: 22, username: "user", authentication: "password" },
  fingerprint: preview.fingerprint,
  destination: "/new",
  source: preview.source,
  state,
  phase: state === "confirmed" ? "complete" : "transferring",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});
async function prepared() {
  const { bridge } = makeBridge();
  bridge.previewServerInstall.mockResolvedValue(preview);
  bridge.serverInstallReceipts.mockResolvedValue({ receipts: [] });
  const client = new ServerInstallClient(bridge);
  client.edit({ sourcePath: "/package", hostname: "host.test", username: "user", destination: "/new" });
  await client.preview();
  client.check(true);
  return { client, bridge };
}
it("retains newer polled completion when an initial sending response arrives late", async () => {
  const { client, bridge } = await prepared(),
    pending = deferred<ServerInstallReceipt>();
  bridge.confirmServerInstall.mockReturnValue(pending.promise);
  const work = client.confirm("only-this-request");
  const id = client.getSnapshot().pendingId!;
  bridge.serverInstallReceipt.mockResolvedValue(receipt(id, "confirmed"));
  await client.refresh();
  pending.resolve(receipt(id));
  await work;
  expect(client.getSnapshot().records[id].state).toBe("confirmed");
  expect(bridge.confirmServerInstall).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(client.getSnapshot())).not.toContain("only-this-request");
});
it("keeps unknown and missing receipts locked until explicit end, preserving the old ID", async () => {
  const { client, bridge } = await prepared();
  bridge.confirmServerInstall.mockRejectedValue(Error("lost ACK"));
  await client.confirm("private");
  const original = client.getSnapshot().pendingId!;
  bridge.serverInstallReceipt.mockResolvedValue(null);
  await client.refresh();
  await client.loadRecords();
  expect(client.locked()).toBe(true);
  expect(client.getSnapshot().error).toContain("lost ACK");
  expect(client.getSnapshot().readError).toContain("不证明");
  client.finishEditing();
  expect(client.getSnapshot().intents[0].requestId).toBe(original);
  await client.preview();
  client.check(true);
  await client.confirm("");
  expect(client.getSnapshot().pendingId).not.toBe(original);
  expect(bridge.confirmServerInstall).toHaveBeenCalledTimes(2);
});
it("discards late previews after a target edit and keeps later inspection polling authoritative", async () => {
  const { client, bridge } = await prepared(),
    late = deferred<ServerInstallPreview>();
  bridge.previewServerInstall.mockReturnValue(late.promise);
  const work = client.preview();
  client.edit({ hostname: "other.test" });
  late.resolve(preview);
  await work;
  expect(client.getSnapshot().preview).toBeUndefined();
  const id = "00000000-0000-4000-8000-000000000002";
  bridge.serverInstallReceipt.mockResolvedValue(receipt(id, "unknown"));
  client.select(id);
  await client.refresh();
  const inspection = deferred<ServerInstallReceipt>();
  bridge.inspectServerInstall.mockReturnValue(inspection.promise);
  const check = client.inspect("once");
  bridge.serverInstallReceipt.mockResolvedValue({
    ...receipt(id, "unknown"),
    verification: { state: "unconfirmed", checkedAt: new Date().toISOString() },
  });
  await client.refresh();
  inspection.resolve({
    ...receipt(id, "unknown"),
    inspection: { state: "checking", startedAt: new Date().toISOString() },
  });
  await check;
  expect(client.getSnapshot().records[id].inspection).toBeUndefined();
  expect(client.getSnapshot().records[id].verification?.state).toBe("unconfirmed");
  expect(bridge.inspectServerInstall).toHaveBeenCalledTimes(1);
});
it("refreshes cached index entries but does not let a late index overwrite a newer direct read", async () => {
  const { client, bridge } = await prepared(),
    id = "00000000-0000-4000-8000-000000000003";
  bridge.serverInstallReceipts.mockResolvedValue({ receipts: [receipt(id)] });
  await client.loadRecords();
  bridge.serverInstallReceipts.mockResolvedValue({ receipts: [receipt(id, "confirmed")] });
  await client.loadRecords();
  expect(client.getSnapshot().records[id].state).toBe("confirmed");
  const old = deferred<{ receipts: ServerInstallReceipt[] }>();
  bridge.serverInstallReceipts.mockReturnValue(old.promise);
  const index = client.loadRecords();
  const newer = {
    ...receipt(id, "confirmed"),
    verification: { state: "unconfirmed" as const, checkedAt: new Date().toISOString() },
  };
  bridge.serverInstallReceipt.mockResolvedValue(newer);
  client.select(id);
  await client.refresh();
  old.resolve({ receipts: [receipt(id)] });
  await index;
  expect(client.getSnapshot().records[id]).toEqual(newer);
});
