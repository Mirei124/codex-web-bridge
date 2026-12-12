import { constants } from "node:fs";
import { open, lstat, readdir, chmod } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
export async function fileDigest(path, { maximum = 600_000_000, expectedSha256, expectedSha512 } = {}) {
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink() || before.size > maximum)
    throw Error("Invalid bounded package input");
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const start = await fd.stat();
    if (
      !start.isFile() ||
      start.size > maximum ||
      start.dev !== before.dev ||
      start.ino !== before.ino ||
      start.size !== before.size ||
      start.mtimeMs !== before.mtimeMs ||
      start.ctimeMs !== before.ctimeMs
    )
      throw Error("Package input changed");
    const sha512 = expectedSha512 && createHash("sha512");
    const hash = createHash("sha256"),
      bytes = Buffer.alloc(1_048_576);
    let size = 0;
    while (true) {
      const { bytesRead } = await fd.read(bytes, 0, Math.min(bytes.length, start.size - size + 1), size);
      if (!bytesRead) break;
      size += bytesRead;
      if (size > start.size) throw Error("Package input grew");
      hash.update(bytes.subarray(0, bytesRead));
      sha512 && sha512.update(bytes.subarray(0, bytesRead));
    }
    const end = await fd.stat(),
      current = await lstat(path);
    if (
      size !== start.size ||
      end.size !== start.size ||
      end.mtimeMs !== start.mtimeMs ||
      end.ctimeMs !== start.ctimeMs ||
      current.isSymbolicLink() ||
      current.dev !== start.dev ||
      current.ino !== start.ino
    )
      throw Error("Package input changed");
    const sha256 = hash.digest("hex");
    if (expectedSha256 && sha256 !== expectedSha256) throw Error("Package input does not match its reviewed hash");
    if (sha512 && sha512.digest("base64") !== expectedSha512)
      throw Error("Package input does not match its reviewed hash");
    return { size, sha256 };
  } finally {
    await fd.close();
  }
}
/** Classic ZIP only. Review every destination/type/budget before invoking the platform extractor. */
export async function inspectZip(path) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size < 22 || stat.size > 250_000_000) throw Error("Unsupported Electron archive");
    const range = async (offset, size) => {
      if (offset < 0 || size < 0 || offset + size > stat.size || size > 8_388_608) throw Error("Invalid ZIP range");
      const result = Buffer.alloc(size);
      let count = 0;
      while (count < size) {
        const { bytesRead } = await fd.read(result, count, size - count, offset + count);
        if (!bytesRead) throw Error("Truncated ZIP");
        count += bytesRead;
      }
      return result;
    };
    const tail = await range(Math.max(0, stat.size - 65_557), Math.min(stat.size, 65_557));
    let end = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
        end = i;
        break;
      }
    if (end < 0 || tail.readUInt16LE(end + 4) !== 0 || tail.readUInt16LE(end + 6) !== 0)
      throw Error("Invalid ZIP end record");
    const count = tail.readUInt16LE(end + 10),
      length = tail.readUInt32LE(end + 12),
      offset = tail.readUInt32LE(end + 16);
    if (
      !count ||
      count > 10000 ||
      tail.readUInt16LE(end + 8) !== count ||
      offset + length !== stat.size - tail.length + end
    )
      throw Error("Unsupported ZIP directory");
    const central = await range(offset, length),
      entries = [],
      seen = new Set();
    let cursor = 0,
      total = 0;
    for (let i = 0; i < count; i++) {
      if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50)
        throw Error("Invalid ZIP directory entry");
      const nameLength = central.readUInt16LE(cursor + 28),
        extra = central.readUInt16LE(cursor + 30),
        comment = central.readUInt16LE(cursor + 32),
        flags = central.readUInt16LE(cursor + 8),
        method = central.readUInt16LE(cursor + 10),
        compressed = central.readUInt32LE(cursor + 20),
        size = central.readUInt32LE(cursor + 24),
        attributes = central.readUInt32LE(cursor + 38),
        local = central.readUInt32LE(cursor + 42);
      if (
        cursor + 46 + nameLength + extra + comment > central.length ||
        central.readUInt16LE(cursor + 34) !== 0 ||
        flags & 1 ||
        ![0, 8].includes(method) ||
        size > 300_000_000 ||
        compressed > stat.size
      )
        throw Error("Unsupported ZIP member");
      let name;
      try {
        name = new TextDecoder("utf-8", { fatal: true }).decode(
          central.subarray(cursor + 46, cursor + 46 + nameLength),
        );
      } catch {
        throw Error("Invalid ZIP filename");
      }
      const directory = name.endsWith("/"),
        normalized = directory ? name.slice(0, -1) : name,
        mode = attributes >>> 16,
        type = mode & 0o170000;
      if (
        !/^[A-Za-z0-9][A-Za-z0-9_.\/-]{0,250}$/.test(normalized) ||
        normalized.split("/").some((part) => !part || part === "." || part === "..") ||
        seen.has(normalized) ||
        (type !== 0 && type !== (directory ? 0o040000 : 0o100000))
      )
        throw Error("Unsafe ZIP destination or type");
      seen.add(normalized);
      total += size;
      if (total > 1_000_000_000) throw Error("Electron archive exceeds extraction budget");
      const header = await range(local, 30);
      if (
        header.readUInt32LE(0) !== 0x04034b50 ||
        header.readUInt16LE(6) !== flags ||
        header.readUInt16LE(8) !== method
      )
        throw Error("ZIP local header mismatch");
      const localName = header.readUInt16LE(26),
        localExtra = header.readUInt16LE(28);
      if (
        localName !== nameLength ||
        !(await range(local + 30, localName)).equals(central.subarray(cursor + 46, cursor + 46 + nameLength)) ||
        local + 30 + localName + localExtra + compressed > offset
      )
        throw Error("ZIP local destination mismatch");
      entries.push({ path: normalized, directory, size, mode: directory ? 0o755 : mode & 0o111 ? 0o755 : 0o644 });
      cursor += 46 + nameLength + extra + comment;
    }
    if (cursor !== central.length) throw Error("Unexpected ZIP directory bytes");
    return entries;
  } finally {
    await fd.close();
  }
}
export async function auditExtractedZip(root, entries) {
  const expected = new Map(entries.map((entry) => [entry.path, entry])),
    directories = new Set([""]);
  for (const entry of entries) {
    const parts = entry.path.split("/");
    if (entry.directory) directories.add(entry.path);
    for (let i = 1; i < parts.length; i++) directories.add(parts.slice(0, i).join("/"));
  }
  const found = new Set();
  const visit = async (relative = "") => {
    const directory = join(root, relative);
    await chmod(directory, 0o755);
    for (const dirent of await readdir(directory, { withFileTypes: true })) {
      const name = relative ? relative + "/" + dirent.name : dirent.name,
        path = join(root, name);
      if (dirent.isDirectory()) {
        if (!directories.has(name)) throw Error("Unexpected extracted directory");
        await visit(name);
      } else {
        const entry = expected.get(name),
          stat = await lstat(path);
        if (!entry || entry.directory || !stat.isFile() || stat.isSymbolicLink() || stat.size !== entry.size)
          throw Error("Unexpected extracted file");
        await chmod(path, entry.mode);
        found.add(name);
      }
    }
  };
  await visit();
  if (entries.some((entry) => !entry.directory && !found.has(entry.path)))
    throw Error("Incomplete Electron extraction");
}
