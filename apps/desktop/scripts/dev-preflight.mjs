import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";

const require = createRequire(import.meta.url);

/** Probe the actual Server Node without opening application data or exposing child diagnostics. */
export function checkDevelopmentNode(executable) {
  if (!isAbsolute(executable) || /[\0\r\n]/.test(executable))
    throw Error("请设置 CWB_NODE_EXECUTABLE 为系统 Node 的绝对路径。");
  const probe = spawnSync(
    executable,
    [
      "--input-type=commonjs",
      "-e",
      `try {
        const Database = require(${JSON.stringify(require.resolve("better-sqlite3"))});
        const db = new Database(":memory:");
        db.close();
      } catch (error) {
        process.exitCode = /NODE_MODULE_VERSION/.test(String(error.message)) ? 42 : 1;
      }`,
    ],
    {
      encoding: "utf8",
      stdio: ["ignore", "ignore", "pipe"],
      timeout: 10000,
      maxBuffer: 16384,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined, NODE_PATH: undefined },
    },
  );
  if (probe.status === 42)
    throw Error(
      "本机 Server 的 Node 与 better-sqlite3 原生模块 ABI 不兼容。请将 CWB_NODE_EXECUTABLE 设为安装该模块时使用的兼容 Node 绝对路径（项目要求 Node 24；切换后运行 pnpm rebuild better-sqlite3）；无需修改应用数据。",
    );
  if (probe.error || probe.signal || probe.status !== 0)
    throw Error("本机 Server 的 Node / SQLite 启动检查失败。请核对 CWB_NODE_EXECUTABLE 与工作区依赖安装。");
}
