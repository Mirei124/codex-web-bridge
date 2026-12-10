import { constants } from "node:fs";
import { access, lstat, mkdir, open, link, unlink, rmdir } from "node:fs/promises";
import { dirname, isAbsolute, join, parse, resolve } from "node:path";
const darwin = process.platform === "darwin";
const same = (a, b) => a?.dev === b?.dev && a?.ino === b?.ino;
export async function packageDestination(value) {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > 4096 || /[\0\r\n]/.test(value))
    throw Error("--output-dir must be an absolute new directory");
  const output = resolve(value),
    parent = dirname(output);
  let component = parse(parent).root;
  for (const part of parent.slice(component.length).split("/").filter(Boolean)) {
    component = join(component, part);
    const info = await lstat(component);
    if (info.isSymbolicLink() || !info.isDirectory()) throw Error("Output parent must contain only real directories");
    if (darwin && ((info.uid !== process.getuid() && info.uid !== 0) || (info.mode & 0o022 && !(info.mode & 0o1000))))
      throw Error("macOS publication requires an owner-controlled output path");
  }
  if (output === parent) throw Error("Output must be a new child directory");
  await access(parent, constants.W_OK | constants.X_OK);
  try {
    await lstat(output);
  } catch (error) {
    if (error.code === "ENOENT") return { output, parent };
    throw error;
  }
  throw Error("Output already exists; no files were changed");
}
/** Each file appears as a complete inode; manifest is the last completion marker. Not a group-atomic rename. */
export async function publishPackage(outputDirectory, files) {
  const { output } = await packageDestination(outputDirectory);
  if (
    !Array.isArray(files) ||
    files.length < 2 ||
    files.at(-1)?.name !== "manifest.json" ||
    new Set(files.map((file) => file.name)).size !== files.length ||
    files.some((file) => typeof file.name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(file.name))
  )
    throw Error("Invalid fixed package file list");
  await mkdir(output, { mode: 0o700 });
  const owned = await lstat(output),
    published = [];
  let directory, pinned;
  try {
    directory = await open(output, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
    if (!same(owned, await directory.stat())) throw Error("Output identity changed");
    // Darwin cannot traverse a directory fd via /dev/fd. Its ancestors are owner-controlled.
    pinned = darwin ? output : `/proc/self/fd/${directory.fd}`;
    for (const file of files) {
      if (!same(owned, await lstat(output))) throw Error("Output directory changed during publication");
      const source = await lstat(file.source);
      if (!source.isFile() || source.isSymbolicLink()) throw Error("Package source is not a regular staged file");
      const path = join(pinned, file.name);
      await link(file.source, path);
      if (darwin && !same(owned, await lstat(output).catch(() => undefined))) {
        const current = await lstat(path).catch(() => undefined);
        if (same(source, current)) await unlink(path);
        throw Error("Output directory changed during publication");
      }
      published.push({ name: file.name, info: source });
      const destination = await lstat(join(pinned, file.name));
      if (!same(source, destination)) throw Error("Published package inode changed");
    }
    if (!same(owned, await lstat(output))) throw Error("Output directory changed before completion");
    await directory.sync();
    return output;
  } catch (error) {
    const failures = [];
    if (pinned) {
      for (const file of published.reverse())
        try {
          if (darwin && !same(owned, await lstat(output).catch(() => undefined))) break;
          const path = join(pinned, file.name),
            current = await lstat(path).catch((e) => {
              if (e.code !== "ENOENT") throw e;
            });
          if (same(current, file.info)) await unlink(path);
        } catch (failure) {
          failures.push(failure);
        }
    }
    try {
      const current = await lstat(output).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (same(current, owned)) await rmdir(output);
    } catch (failure) {
      if (failure.code !== "ENOTEMPTY" && failure.code !== "EEXIST") failures.push(failure);
    }
    if (failures.length)
      throw new AggregateError([error, ...failures], "Package publication failed and cleanup needs inspection");
    throw error;
  } finally {
    await directory?.close();
  }
}
