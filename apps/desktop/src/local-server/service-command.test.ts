import { expect, it } from "vitest";
import { runLocalCli, localCliStatus } from "./service-command.js";
it("collects bounded UTF-8 stdout and never returns stderr or injection variables", async () => {
  const old = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = "--invalid-private-test-option";
  try {
    const output = await runLocalCli(process.execPath, [
      "-e",
      "process.stderr.write('private-stderr');process.stdout.write(JSON.stringify({message:'中文', options:process.env.NODE_OPTIONS??null, electron:process.env.ELECTRON_RUN_AS_NODE??null}))",
    ]);
    expect(JSON.parse(output)).toEqual({ message: "中文", options: null, electron: null });
    expect(output).not.toContain("private-stderr");
  } finally {
    if (old === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = old;
  }
});
it("rejects nonzero, oversized and malformed UTF-8 output with fixed safe messages", async () => {
  for (const script of [
    "process.stderr.write('private-diagnostic');process.exitCode=1",
    "process.stdout.write('x'.repeat(100000))",
    "process.stdout.write(Buffer.from([255]))",
  ]) {
    await expect(runLocalCli(process.execPath, ["-e", script])).rejects.toThrow(/本机Server/);
  }
});
it("rejects unknown top-level CLI fields and no-instance stop cannot confirm a specific start", () => {
  expect(() =>
    localCliStatus(
      JSON.stringify({
        protocolVersion: 1,
        operation: "status",
        ok: true,
        token: "private",
        status: { phase: "stopped", cron: "suspended" },
      }),
      "status",
    ),
  ).toThrow();
  expect(() =>
    localCliStatus(
      JSON.stringify({
        protocolVersion: 1,
        operation: "start",
        ok: true,
        status: { phase: "stopped", cron: "suspended" },
      }),
      "start",
    ),
  ).toThrow();
});
