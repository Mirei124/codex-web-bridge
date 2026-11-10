import { describe, expect, it, vi } from "vitest";
import { QuitController } from "./quit-controller.js";
describe("explicit desktop quit", () => {
  it("deduplicates concurrent quit and exits only after stop confirmation", async () => {
    let stopped!: () => void;
    const operations = {
      confirm: vi.fn(async () => true),
      stop: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            stopped = resolve;
          }),
      ),
      exit: vi.fn(),
      failed: vi.fn(async () => {}),
    };
    const controller = new QuitController(operations);
    const first = controller.request(),
      second = controller.request();
    await Promise.resolve();
    expect(operations.exit).not.toHaveBeenCalled();
    stopped();
    await Promise.all([first, second]);
    expect(operations.confirm).toHaveBeenCalledTimes(1);
    expect(operations.exit).toHaveBeenCalledTimes(1);
  });
  it("keeps the app open after stop failure and permits another explicit attempt", async () => {
    const operations = {
      confirm: vi.fn(async () => true),
      stop: vi.fn().mockRejectedValueOnce(new Error("unconfirmed")).mockResolvedValue(undefined),
      exit: vi.fn(),
      failed: vi.fn(async () => {}),
    };
    const controller = new QuitController(operations);
    await controller.request();
    expect(operations.exit).not.toHaveBeenCalled();
    expect(operations.failed).toHaveBeenCalledTimes(1);
    await controller.request();
    expect(operations.exit).toHaveBeenCalledTimes(1);
  });
});
