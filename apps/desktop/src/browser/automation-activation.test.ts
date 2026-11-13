import { expect, it, vi } from "vitest";
import { BrowserAutomationActivation } from "./automation-activation.js";
function fixture(original = true) {
  const contents = {
    dead: false,
    throttling: original,
    isDestroyed() {
      return this.dead;
    },
    getBackgroundThrottling() {
      return this.throttling;
    },
    setBackgroundThrottling: vi.fn((value: boolean) => {
      contents.throttling = value;
    }),
    debugger: { sendCommand: vi.fn(async (_method: string, _params: { enabled: boolean }) => ({})) },
  };
  return { contents, activation: new BrowserAutomationActivation(contents as any) };
}
it("owns activation only for automation and restores the original setting without native focus operations", async () => {
  const f = fixture();
  await f.activation.enable();
  expect(f.contents.throttling).toBe(false);
  expect(f.activation.active).toBe(true);
  expect(f.contents.debugger.sendCommand).toHaveBeenLastCalledWith("Emulation.setFocusEmulationEnabled", {
    enabled: true,
  });
  await f.activation.restore();
  expect(f.contents.throttling).toBe(true);
  expect(f.activation.active).toBe(false);
  expect(f.contents.debugger.sendCommand).toHaveBeenLastCalledWith("Emulation.setFocusEmulationEnabled", {
    enabled: false,
  });
  await f.activation.restore();
  expect(f.contents.debugger.sendCommand).toHaveBeenCalledTimes(2);
  const alreadyActive = fixture(false);
  await alreadyActive.activation.enable();
  await alreadyActive.activation.restore();
  expect(alreadyActive.contents.throttling).toBe(false);
});
it("retains uncertain activation and failed reset ownership until explicit retry succeeds", async () => {
  const f = fixture();
  f.contents.debugger.sendCommand.mockRejectedValueOnce(Error("enable ACK lost"));
  await expect(f.activation.enable()).rejects.toThrow("ACK lost");
  expect(f.activation.active).toBe(true);
  f.contents.debugger.sendCommand.mockRejectedValueOnce(Error("reset failed"));
  await expect(f.activation.restore()).rejects.toThrow("尚未确认");
  expect(f.activation.active).toBe(true);
  expect(f.contents.throttling).toBe(true);
  await f.activation.restore();
  expect(f.activation.active).toBe(false);
});
it("cannot replace a reset ACK with an inferred destroy, or revive activation through a late enable ACK", async () => {
  const f = fixture();
  let finish!: (value: object) => void;
  f.contents.debugger.sendCommand.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const enabling = f.activation.enable();
  await f.activation.restore();
  finish({});
  await enabling;
  expect(f.activation.active).toBe(false);
  await f.activation.enable();
  expect(() => f.activation.destroyed()).toThrow("尚未确认");
  f.contents.dead = true;
  f.activation.destroyed();
  expect(f.activation.active).toBe(false);
});
