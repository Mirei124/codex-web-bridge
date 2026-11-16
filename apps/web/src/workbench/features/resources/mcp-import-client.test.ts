import { it, expect } from "vitest";
import type { NativeMcpImportPreview, NativeMcpImportReceipt } from "@cwb/runtime-core";
import { makeBridge, deferred } from "../../test-bridge";
import { McpImportClient } from "./mcp-import-client";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  resourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const resource = {
  id: resourceId,
  revision: 1,
  kind: "mcp" as const,
  name: "Fixture",
  transport: "stdio" as const,
  environmentKeys: [],
  headerNames: [],
};
const preview: NativeMcpImportPreview = { id, source: "codex", items: [{ ordinal: 1, supported: true, resource }] };
const receipt: NativeMcpImportReceipt = {
  state: "confirmed",
  previewId: id,
  source: "codex",
  resources: [resource],
  unavailableResourceIds: [],
};
function fixture() {
  const f = makeBridge();
  f.bridge.chooseNativeMcpFile.mockResolvedValue("/server/config.toml");
  f.bridge.previewNativeMcpImport.mockResolvedValue(preview);
  const client = new McpImportClient(f.bridge, async () => {});
  return { ...f, client };
}
it("holds one submitted identity across delayed acknowledgement and cannot resend an unknown confirmation", async () => {
  const f = fixture(),
    late = deferred<NativeMcpImportReceipt>();
  f.bridge.confirmNativeMcpImport.mockReturnValue(late.promise);
  await f.client.choose();
  await f.client.preview();
  const confirming = f.client.confirm();
  await f.client.confirm();
  f.client.selectSource("claude");
  expect(f.client.getState().source).toBe("codex");
  late.resolve({ rawSecret: "raw-secret-error" } as never);
  await confirming;
  expect(f.client.locked()).toBe(true);
  expect(f.client.getState().error).not.toContain("raw-secret-error");
  await f.client.confirm();
  expect(f.bridge.confirmNativeMcpImport).toHaveBeenCalledTimes(1);
  await f.client.verify();
  expect(f.client.locked()).toBe(true);
  expect(f.client.getState().checked).toBe(true);
  f.client.endUnknown();
  expect(f.client.getState().archives).toEqual([{ previewId: id, source: "codex" }]);
  f.bridge.nativeMcpImportReceipt.mockResolvedValue(receipt);
  f.client.inspect({ previewId: id, source: "codex" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(f.client.locked()).toBe(false);
  expect(f.client.getState().receipt).toEqual(receipt);
  expect(f.bridge.confirmNativeMcpImport).toHaveBeenCalledTimes(1);
});
it("keeps pending and failed receipt checks locked, while a known rejection allows a new preview", async () => {
  const f = fixture();
  await f.client.choose();
  await f.client.preview();
  f.bridge.confirmNativeMcpImport.mockRejectedValueOnce(Object.assign(Error("source changed"), { statusCode: 409 }));
  await f.client.confirm();
  expect(f.client.locked()).toBe(false);
  expect(f.client.getState().preview).toBeUndefined();
  expect(f.client.getState().path).toBe("/server/config.toml");
  await f.client.preview();
  f.bridge.confirmNativeMcpImport.mockRejectedValue(Error("lost"));
  await f.client.confirm();
  f.bridge.nativeMcpImportReceipt.mockResolvedValue({ state: "pending", previewId: id, source: "codex" });
  await f.client.verify();
  expect(f.client.locked()).toBe(true);
  f.bridge.nativeMcpImportReceipt.mockRejectedValue(Error("offline"));
  await f.client.verify();
  f.client.endUnknown();
  expect(f.client.locked()).toBe(true);
  expect(f.client.getState().checked).toBe(false);
});
it("refreshes only safe submitted-record metadata and drops a late stale record read", async () => {
  const f = fixture(),
    late = deferred<import("@cwb/runtime-core").NativeMcpImportRecord[]>();
  f.bridge.nativeMcpImportRecords.mockReturnValueOnce(late.promise).mockResolvedValueOnce([]);
  const first = f.client.refreshRecords();
  await f.client.refreshRecords();
  late.resolve([{ id, source: "codex", state: "pending", createdAt: new Date().toISOString() }]);
  await first;
  expect(f.client.getState().records).toEqual([]);
  f.bridge.nativeMcpImportRecords.mockResolvedValue([
    { id, source: "codex", state: "pending", createdAt: new Date().toISOString(), rawSecret: "private" },
  ] as never);
  await f.client.refreshRecords();
  expect(f.client.getState().records).toEqual([]);
  expect(f.client.getState().readError).not.toContain("private");
});
