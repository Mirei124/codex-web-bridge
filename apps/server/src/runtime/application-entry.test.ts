import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { applicationCommand, currentApplicationEntry } from "./application-entry.js";

it("preserves exact business arguments in script and standalone self-launch commands", () => {
  const args = ["service", "serve", "--instance", "original-id", "--data-dir", "/tmp/path with $(literal)"];
  expect(applicationCommand({ kind: "node-script", executable: "/node", script: "/app/cli.js" }, args)).toEqual({
    program: "/node",
    args: ["/app/cli.js", ...args],
  });
  expect(applicationCommand({ kind: "single-executable", executable: "/app/server" }, args)).toEqual({
    program: "/app/server",
    args,
  });
  expect(currentApplicationEntry()).toMatchObject({ kind: "node-script", executable: process.execPath });
  expect(() => applicationCommand({ kind: "node-script", executable: "/node", script: "relative.js" }, args)).toThrow(
    "absolute",
  );
  expect(() => applicationCommand({ kind: "single-executable", executable: "relative" }, args)).toThrow("absolute");
});
it("executes a Node script child without shell evaluation or a duplicated application argument", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cwb-entry-"));
  try {
    const script = join(directory, "entry with space.mjs");
    await writeFile(script, "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
    const args = ["service", "serve", "--data-dir", join(directory, "literal $(touch bad)"), "--port", "0"];
    const command = applicationCommand({ kind: "node-script", executable: process.execPath, script }, args);
    const result = await promisify(execFile)(command.program, command.args, {
      env: { ...process.env, PATH: directory },
    });
    expect(JSON.parse(result.stdout)).toEqual(args);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
