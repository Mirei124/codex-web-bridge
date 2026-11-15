import { constants } from "node:fs";
import { open, lstat, unlink, access, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { isAbsolute, join } from "node:path";
export function buildEnvironment(env = process.env) {
  const result = { ...env, LC_ALL: "C", LANG: "C" };
  for (const key of [
    "NODE_OPTIONS",
    "NODE_PATH",
    "NODE_EXTRA_CA_CERTS",
    "NODE_ICU_DATA",
    "NODE_V8_COVERAGE",
    "NODE_COMPILE_CACHE",
    "NODE_DEBUG",
    "NODE_DEBUG_NATIVE",
    "OPENSSL_CONF",
    "OPENSSL_MODULES",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "ELECTRON_RUN_AS_NODE",
    "LD_PRELOAD",
    "LD_LIBRARY_PATH",
    "LD_AUDIT",
    "LD_DEBUG",
    "LD_DEBUG_OUTPUT",
    "CWB_DESKTOP_BROWSER_IPC",
  ])
    delete result[key];
  return result;
}
export function runBuild(program, args, options = {}) {
  const result = spawnSync(program, args, {
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 1_048_576,
    env: buildEnvironment(),
    ...options,
  });
  if (result.error || result.signal || result.status !== 0) {
    const diagnostic = JSON.stringify({
      status: result.status,
      signal: result.signal,
      error: result.error?.message,
      stdout: result.stdout?.slice(0, 8192),
      stderr: result.stderr?.slice(0, 8192),
    });
    throw Error(`Build command failed (${program}): ${diagnostic}`);
  }
  return result.stdout;
}
/** Copy and hash one pinned regular inode. Only the verified private copy is ever executed. */
export async function checkedCopy(source, destination, { expectedSha256, mode = 0o700, maximum = 512_000_000 } = {}) {
  if (!isAbsolute(source) || !isAbsolute(destination)) throw Error("Build inputs must be absolute paths");
  const before = await lstat(source);
  if (!before.isFile() || before.isSymbolicLink() || before.mode & 0o022 || before.size <= 0 || before.size > maximum)
    throw Error("Build input must be a non-writable regular file");
  let input, output;
  let created;
  try {
    input = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const start = await input.stat();
    if (
      !start.isFile() ||
      start.mode & 0o022 ||
      start.size <= 0 ||
      start.size > maximum ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.mtimeMs !== before.mtimeMs ||
      start.ctimeMs !== before.ctimeMs ||
      start.mode !== before.mode
    )
      throw Error("Build input identity or bounded size changed");
    output = await open(
      destination,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      mode,
    );
    created = await output.stat();
    await output.chmod(mode);
    const hash = createHash("sha256"),
      buffer = Buffer.alloc(1_048_576);
    let size = 0;
    while (size < start.size) {
      const { bytesRead } = await input.read(buffer, 0, Math.min(buffer.length, start.size - size), size);
      if (!bytesRead) throw Error("Build input changed during copy");
      hash.update(buffer.subarray(0, bytesRead));
      let written = 0;
      while (written < bytesRead) {
        const result = await output.write(buffer, written, bytesRead - written, size + written);
        if (!result.bytesWritten) throw Error("Build output write failed");
        written += result.bytesWritten;
      }
      size += bytesRead;
    }
    const end = await input.stat(),
      path = await lstat(source);
    if (
      end.size !== start.size ||
      end.mtimeMs !== start.mtimeMs ||
      end.ctimeMs !== start.ctimeMs ||
      end.mode !== start.mode ||
      end.dev !== start.dev ||
      end.ino !== start.ino ||
      path.isSymbolicLink() ||
      path.dev !== start.dev ||
      path.ino !== start.ino
    )
      throw Error("Build input changed during copy");
    const sha256 = hash.digest("hex");
    if (expectedSha256 && sha256 !== expectedSha256) throw Error("Node base is not a reviewed official binary");
    await output.sync();
    return { sha256, size };
  } catch (error) {
    if (created) {
      const current = await lstat(destination).catch(() => undefined);
      if (current?.dev === created.dev && current?.ino === created.ino) await unlink(destination);
    }
    throw error;
  } finally {
    await input?.close();
    await output?.close();
  }
}
export async function buildTool(name) {
  for (const directory of (process.env.PATH ?? "").split(":")) {
    if (!isAbsolute(directory)) continue;
    const file = join(directory, name);
    try {
      await access(file, constants.X_OK);
      const path = await realpath(file);
      if ((await lstat(path)).isFile()) return path;
    } catch {
      /* Try the next explicit PATH entry. */
    }
  }
  throw Error(`Required build tool is unavailable: ${name}`);
}
function compareVersion(a, b) {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}
export function elfRequirements(dynamic, versions, baseline) {
  const needed = [...dynamic.matchAll(/\(NEEDED\).*Shared library: \[([^\]]+)\]/g)].map((match) => match[1]);
  const allowed = new Set([
    "ld-linux-x86-64.so.2",
    "libc.so.6",
    "libm.so.6",
    "libdl.so.2",
    "librt.so.1",
    "libpthread.so.0",
    "libstdc++.so.6",
    "libgcc_s.so.1",
  ]);
  for (const library of needed) if (!allowed.has(library)) throw Error(`Unbundled system dependency: ${library}`);
  const limits = { GLIBC: baseline.glibc, GLIBCXX: baseline.glibcxx, CXXABI: baseline.cxxabi },
    required = {};
  for (const match of versions.matchAll(/Name: ((?:GLIBC|GLIBCXX|CXXABI)_\S+)/g)) {
    const value = /^(GLIBC|GLIBCXX|CXXABI)_([0-9]+(?:\.[0-9]+)+)$/.exec(match[1]);
    if (!value || compareVersion(value[2], limits[value[1]]) > 0)
      throw Error(`Native dependency exceeds the reviewed baseline: ${match[1]}`);
    const family = value[1],
      version = value[2];
    if (!required[family] || compareVersion(version, required[family]) > 0) required[family] = version;
  }
  return { needed, required };
}
export async function auditElf(file, baseline, readelf) {
  const handle = await open(file, "r");
  try {
    const header = Buffer.alloc(64);
    const { bytesRead } = await handle.read(header, 0, 64, 0);
    if (
      bytesRead !== 64 ||
      header.subarray(0, 4).toString("hex") !== "7f454c46" ||
      header[4] !== 2 ||
      header[5] !== 1 ||
      header.readUInt16LE(18) !== 62 ||
      ![2, 3].includes(header.readUInt16LE(16))
    )
      throw Error("Build input is not a linux-x64 ELF executable/shared object");
  } finally {
    await handle.close();
  }
  return elfRequirements(
    runBuild(readelf, ["-dW", file]),
    runBuild(readelf, ["--version-info", "-W", file], { maxBuffer: 16_777_216 }),
    baseline,
  );
}
