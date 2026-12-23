import { expect, it } from "vitest";
import type { OwnedServerReceipt } from "@cwb/desktop-contracts";
import { makeBridge } from "../../test-bridge";
import { OwnedServerClient } from "./client";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function fixture() {
  const { bridge } = makeBridge();
  const client = new OwnedServerClient(bridge);
  await client.refresh();
  return { bridge, client };
}

function confirmed(requestId: string): OwnedServerReceipt {
  return { requestId, action: "stop", expectedRevision: 0, state: "confirmed" };
}

it("clears only the original command error after a matching confirmed receipt", async () => {
  const { bridge, client } = await fixture();
  bridge.localOwnedServerCommand.mockRejectedValue(new Error("command interrupted"));
  await client.run("stop");
  const id = client.getState().pendingId!;
  const error = client.getState().error;
  expect(error).toBeTruthy();
  bridge.localOwnedServerReceipt.mockResolvedValue({ ...confirmed(id), state: "unknown" });
  await client.receipt();
  expect(client.getState().error).toBe(error);
  bridge.localOwnedServerReceipt.mockResolvedValue(confirmed("different-request"));
  await client.receipt();
  expect(client.getState().error).toBe(error);
  expect(client.getState().receipt?.state).toBe("unknown");
  bridge.localOwnedServerState.mockRejectedValue(new Error("status read failed"));
  await client.refresh();
  const readError = client.getState().readError;
  expect(readError).toBeTruthy();
  const reading = deferred<Awaited<ReturnType<typeof bridge.localOwnedServerState>>>();
  bridge.localOwnedServerState.mockReturnValue(reading.promise);
  bridge.localOwnedServerReceipt.mockResolvedValue(confirmed(id));
  await client.receipt();
  expect(client.getState().receipt?.state).toBe("confirmed");
  expect(client.getState().error).toBeUndefined();
  expect(client.getState().readError).toBe(readError);
  reading.resolve({ revision: 1, desktop: { status: "stopped", ownership: "owned" } });
  await reading.promise;
  expect(client.getState().readError).toBeUndefined();
  expect(bridge.localOwnedServerCommand).toHaveBeenCalledTimes(1);
});

it("retains a confirmed receipt when an older read or command failure arrives late", async () => {
  const { bridge, client } = await fixture();
  const command = deferred<OwnedServerReceipt>();
  bridge.localOwnedServerCommand.mockReturnValue(command.promise);
  const running = client.run("stop");
  const id = client.getState().pendingId!;
  const oldReceipt = deferred<OwnedServerReceipt>();
  bridge.localOwnedServerReceipt.mockReturnValueOnce(oldReceipt.promise).mockResolvedValue(confirmed(id));
  const polling = client.receipt();
  await client.receipt();
  oldReceipt.resolve({ ...confirmed(id), state: "sending" });
  await polling;
  command.reject(new Error("lost original reply"));
  await running;
  expect(client.getState().receipt?.state).toBe("confirmed");
  expect(client.getState().error).toBeUndefined();
});

it("ignores a receipt failure for an earlier request after a new command starts", async () => {
  const { bridge, client } = await fixture();
  bridge.localOwnedServerCommand.mockImplementation(async (input) => ({ ...input, state: "confirmed" }));
  await client.run("stop");
  const previous = client.getState().pendingId;
  const oldReceipt = deferred<OwnedServerReceipt>();
  bridge.localOwnedServerReceipt.mockReturnValueOnce(oldReceipt.promise);
  const polling = client.receipt();
  bridge.localOwnedServerCommand.mockRejectedValue(new Error("new command interrupted"));
  await client.run("start");
  const newId = client.getState().pendingId;
  const newError = client.getState().error;
  expect(newId).not.toBe(previous);
  expect(newError).toBeTruthy();
  const reads = bridge.localOwnedServerState.mock.calls.length;
  oldReceipt.reject(new Error("old lookup failed"));
  await polling;
  expect(client.getState().pendingId).toBe(newId);
  expect(client.getState().error).toBe(newError);
  expect(client.getState().readError).toBeUndefined();
  expect(bridge.localOwnedServerState).toHaveBeenCalledTimes(reads);
});
