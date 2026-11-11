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

it("keeps remote recovery cancellation open and exits only after the confirmed native recovery path succeeds", async () => {
  const failure = new Error("remote-only proof supplied by host"),
    operations = {
      confirm: vi.fn(async () => true),
      stop: vi.fn(async () => {
        throw failure;
      }),
      recover: vi.fn().mockResolvedValueOnce("stay").mockResolvedValueOnce("exit"),
      failed: vi.fn(async () => {}),
      exit: vi.fn(),
    },
    controller = new QuitController(operations);
  await controller.request();
  expect(operations.exit).not.toHaveBeenCalled();
  expect(operations.failed).not.toHaveBeenCalled();
  await controller.request();
  expect(operations.exit).toHaveBeenCalledTimes(1);
});
it("does not exit when saving offline evidence or server-side proof revalidation fails", async () => {
  const operations = {
    confirm: vi.fn(async () => true),
    stop: vi.fn(async () => {
      throw new Error("remote offline");
    }),
    recover: vi.fn(async () => {
      throw new Error("review evidence not saved");
    }),
    failed: vi.fn(async () => {}),
    exit: vi.fn(),
  };
  await new QuitController(operations).request();
  expect(operations.exit).not.toHaveBeenCalled();
  expect(operations.failed).toHaveBeenCalledWith(expect.objectContaining({ message: "review evidence not saved" }));
});
