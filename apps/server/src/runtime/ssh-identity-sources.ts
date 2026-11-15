import { constants, closeSync, fstatSync, lstatSync, openSync } from "node:fs";
import { listSourceFiles, sourcePath } from "./source-files.js";
import { RuntimeServiceError } from "./service-errors.js";

/** Metadata only. Key bytes remain exclusively on the execution Server. */
export const listSshIdentitySources = (directory?: string, cursor?: string) =>
  listSourceFiles("ssh-identity", directory, cursor);

export function selectSshIdentitySource(value: unknown) {
  const path = sourcePath(value);
  let fd: number | undefined;
  try {
    const info = lstatSync(path);
    if (!info.isFile() || info.isSymbolicLink()) throw Error();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const opened = fstatSync(fd);
    if (
      !opened.isFile() ||
      opened.mode & 0o077 ||
      opened.uid !== process.getuid?.() ||
      opened.size > 65536 ||
      opened.ino !== info.ino ||
      opened.dev !== info.dev
    )
      throw Error();
    return { kind: "ssh-identity" as const, path };
  } catch {
    throw new RuntimeServiceError("SSH 身份来源必须为当前执行用户所有的私有常规文件，不能使用符号链接。", 422);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
