import { describe, expect, it } from "vitest";
import { operationError, operationStatus } from "./operation-errors.js";
it("preserves valid HTTP status in the main-process IPC envelope (before contextBridge)", () => {
  const native = Object.assign(new Error("Target turn ended"), { statusCode: 409, token: "never propagate" });
  const envelope = JSON.parse(JSON.stringify({ message: native.message, statusCode: operationStatus(native) }));
  const renderer = operationError(envelope.message, envelope.statusCode);
  expect(renderer.message).toBe("Target turn ended");
  expect(operationStatus(renderer)).toBe(409);
  expect(renderer).not.toHaveProperty("token");
});
describe("unknown outcome classification", () => {
  it.each([undefined, 200, 399, 600, "409", 409.5])("rejects invalid status %s", (status) => {
    expect(operationStatus(operationError("unknown", status as number))).toBeUndefined();
  });
});
