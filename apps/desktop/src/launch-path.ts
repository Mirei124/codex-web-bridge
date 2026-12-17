import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const pathCommand = "command printf '\\036cwb-launch-path:%s\\037' \"$PATH\"";

function shellPath(shell: string, home: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve) => {
    const child = execFile(
      shell,
      ["-ilc", pathCommand],
      { cwd: home, env, timeout: 2500, maxBuffer: 64 * 1024, killSignal: "SIGKILL" },
      (error, stdout) => {
        const match = /\x1ecwb-launch-path:([^\x1e\x1f]*)\x1f/.exec(stdout);
        resolve(error ? "" : (match?.[1] ?? ""));
      },
    );
    child.stdin?.end();
  });
}

export async function enrichDesktopLaunchPath(
  platform = process.platform,
  env = process.env,
  home = homedir(),
): Promise<void> {
  if (platform !== "darwin") return;
  const shell = env.SHELL && isAbsolute(env.SHELL) ? env.SHELL : "/bin/zsh";
  const loginPath = await shellPath(shell, home, env);
  const paths = [
    ...(env.PATH ?? "").split(":"),
    ...loginPath.split(":"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/run/current-system/sw/bin",
    join(home, "Library", "pnpm", "bin"),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
  env.PATH = [...new Set(paths.filter((path) => isAbsolute(path) && !/[\0\r\n]/.test(path)))].join(":");
}
