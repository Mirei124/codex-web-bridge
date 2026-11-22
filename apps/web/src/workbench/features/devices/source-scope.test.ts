import { expect, it } from "vitest";
import { DeviceSourceScopes } from "./source-scope";
const target = { hostId: "h", instanceId: "worker" };
const state = () => ({
  states: {
    h: {
      hostId: "h",
      phase: "connected" as const,
      runtime: {
        instanceId: "worker",
        role: "worker" as const,
        phase: "ready" as const,
        healthy: true,
        cron: "suspended" as const,
      },
    },
  },
  connections: { h: 1 },
});
it("requires a real primary owner and connected matching worker, then isolates lifecycle and connection epochs", () => {
  let value = state();
  const scopes = new DeviceSourceScopes(() => value);
  expect(() => scopes.capture(target)).toThrow();
  scopes.connectPrimary({ status: "ready" });
  expect(() => scopes.capture(target)).toThrow();
  scopes.connectPrimary({ status: "ready", instanceId: "primary-a" });
  const a = scopes.capture(target);
  value = { ...value, connections: { h: 2 } };
  expect(scopes.current(a)).toBe(false);
  const newer = scopes.capture(target);
  scopes.connectPrimary({ status: "failed", instanceId: "primary-a" });
  expect(scopes.current(newer)).toBe(false);
  scopes.connectPrimary({ status: "ready", instanceId: "primary-a" });
  expect(scopes.current(newer)).toBe(false);
  const again = scopes.capture(target);
  scopes.connectPrimary({ status: "ready", instanceId: "primary-b" });
  expect(scopes.current(again)).toBe(false);
  expect(scopes.capture(target).primaryInstanceId).toBe("primary-b");
  scopes.connectPrimary({ status: "ready", instanceId: "primary-b", serviceOnline: false });
  expect(() => scopes.captureOwner()).toThrow();
});
it("owner-only tickets support connecting a worker which is not connected yet", () => {
  const scopes = new DeviceSourceScopes(() => ({ states: {}, connections: {} }));
  scopes.connectPrimary({ status: "ready", instanceId: "primary" });
  expect(scopes.captureOwner()).toMatchObject({ primaryInstanceId: "primary" });
  expect(() => scopes.capture(target)).toThrow();
});
