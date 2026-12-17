import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, expect, it } from "vitest";
import { enrichDesktopLaunchPath } from "./launch-path.js";

const execute = promisify(execFile);
const fixtures: string[] = [];
afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

it("enables a GUI-launched Codex shim to find Node on the login shell PATH", async () => {
  const home = await mkdtemp(join(tmpdir(), "cwb-launch-path-"));
  fixtures.push(home);
  const shell = join(home, "login-shell");
  const pnpm = join(home, "Library", "pnpm", "bin");
  const system = join(home, "system-bin");
  const shim = join(pnpm, "codex");
  await mkdir(pnpm, { recursive: true });
  await mkdir(system);
  await symlink(process.execPath, join(system, "node"));
  await writeFile(shim, '#!/bin/sh\nexec node "$@"\n', { mode: 0o700 });
  await writeFile(
    shell,
    [
      "#!/bin/sh",
      '[ "$1" = "-ilc" ] && [ "$PWD" = "$HOME" ] || exit 1',
      "printf 'startup message\\nPRIVATE=not-exported\\n'",
      "export PRIVATE=login-only",
      'export PATH="$HOME/system-bin:$HOME/Library/pnpm/bin:relative::/gui"',
      '/bin/sh -c "$2"',
    ].join("\n"),
    { mode: 0o700 },
  );

  const env = { PATH: "/gui::relative", SHELL: shell, HOME: home };
  await expect(execute(shim, ["--version"], { env })).rejects.toMatchObject({ code: 127 });
  await enrichDesktopLaunchPath("darwin", env, home);
  expect(env.PATH.split(":").slice(0, 3)).toEqual(["/gui", system, pnpm]);
  expect(env.PATH.split(":")).not.toContain("relative");
  expect(env.PATH.split(":")).not.toContain("");
  expect(env.PATH.split(":").filter((directory) => directory === "/gui")).toHaveLength(1);
  expect(env).not.toHaveProperty("PRIVATE");
  expect((await execute(shim, ["--version"], { env })).stdout.trim()).toBe(process.version);
});

it("preserves the inherited priority and uses macOS defaults if the shell fails", async () => {
  const env = { PATH: "/explicit", SHELL: "/dev/null" };
  await enrichDesktopLaunchPath("darwin", env, "/tmp");
  expect(env.PATH.split(":")[0]).toBe("/explicit");
  expect(env.PATH.split(":")).toContain("/run/current-system/sw/bin");
  expect(env.PATH.split(":")).toContain("/usr/bin");
});

it("leaves other platform environments untouched", async () => {
  const env = { PATH: "/original::relative", SHELL: "/dev/null" };
  await enrichDesktopLaunchPath("linux", env);
  expect(env.PATH).toBe("/original::relative");
});
