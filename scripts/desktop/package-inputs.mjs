import { closeSync, openSync } from "node:fs";
import { chmod, link, lstat, mkdir, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildTool, runBuild } from "../sea/build-tools.mjs";
import { fileDigest } from "./archive.mjs";

const nodeBases = JSON.parse(await readFile(new URL("../sea/reviewed-bases.json", import.meta.url), "utf8"));
const desktopAssets = JSON.parse(await readFile(new URL("./reviewed-assets.json", import.meta.url), "utf8"));
const { sourceSnapshots } = JSON.parse(await readFile(new URL("./notices.json", import.meta.url), "utf8"));

export async function realDirectory(path, mode) {
  let info;
  try {
    info = await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    await realDirectory(dirname(path), mode);
    await mkdir(path, { mode }).catch((failure) => {
      if (failure.code !== "EEXIST") throw failure;
    });
    info = await lstat(path);
  }
  if (!info.isDirectory() || (await realpath(path)) !== path)
    throw Error(`Package path must contain only real directories: ${path}`);
  return info;
}

export async function privateCache(path) {
  const info = await realDirectory(path, 0o700);
  if (info.uid !== process.getuid() || info.mode & 0o077)
    throw Error("Package cache must be a private owner-only directory");
  return path;
}

async function download(url, path, maximum) {
  runBuild(
    await buildTool("curl"),
    [
      "--disable",
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--proto",
      "=https",
      "--proto-redir",
      "=https",
      "--max-redirs",
      "8",
      "--connect-timeout",
      "20",
      "--max-time",
      "240",
      "--max-filesize",
      String(maximum),
      "--output",
      path,
      url,
    ],
    { timeout: 250_000 },
  );
}

export async function cachedPackageInput(cache, name, integrity, create) {
  const path = join(cache, name);
  const verify = async (file) => {
    const size = (await fileDigest(file, integrity)).size;
    if (!size || (integrity.bytes !== undefined && integrity.bytes !== size)) throw Error("Package input size differs");
  };
  try {
    await verify(path);
    return path;
  } catch (error) {
    if (error.code !== "ENOENT")
      throw Error(`Invalid package cache entry at ${path}. Move it aside before retrying.`, { cause: error });
  }

  const staging = await mkdtemp(join(cache, ".input-"));
  try {
    const staged = join(staging, "input");
    await create(staged);
    await chmod(staged, 0o600);
    await verify(staged);
    try {
      await link(staged, path);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    await verify(path);
    return path;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function archiveInput(cache, name, url, integrity) {
  return cachedPackageInput(cache, name, integrity, (path) => download(url, path, integrity.maximum));
}

function archiveMember(cache, name, archive, member, expectedSha256) {
  return cachedPackageInput(cache, name, { expectedSha256 }, async (path) => {
    const tar = await buildTool("tar");
    const fd = openSync(path, "wx", 0o600);
    try {
      runBuild(tar, ["-xOf", await archive(), member], { stdio: ["ignore", fd, "pipe"] });
    } finally {
      closeSync(fd);
    }
  });
}

export function reviewedNode(cache, platform) {
  const base = nodeBases[platform];
  const name = `node-${base.version}-${platform}`;
  return archiveMember(
    cache,
    name,
    () =>
      archiveInput(cache, `${name}.tar.xz`, base.archive.url, {
        expectedSha256: base.archive.sha256,
        maximum: 70_000_000,
      }),
    `${name}/bin/node`,
    base.binarySha256,
  );
}

export async function reviewedDesktopInputs(cache, platform) {
  const { electron, browser, appimagetool, runtime } = desktopAssets[platform];
  const inputs = [
    "--electron",
    await archiveInput(cache, `electron-v${electron.version}-${platform}.zip`, electron.archiveUrl, {
      expectedSha256: electron.archiveSha256,
      maximum: 250_000_000,
    }),
    "--browser",
    await archiveMember(
      cache,
      `agent-browser-${browser.version}-${platform}`,
      () =>
        archiveInput(cache, `agent-browser-${browser.version}.tgz`, browser.archiveUrl, {
          expectedSha512: browser.archiveIntegrity.slice("sha512-".length),
          maximum: 100_000_000,
        }),
      browser.member,
      browser.sha256,
    ),
  ];
  if (platform === "linux-x64") {
    const sources = await privateCache(join(cache, "runtime-sources"));
    for (const { name, url, bytes, sha256 } of sourceSnapshots) {
      await archiveInput(sources, name, url, { expectedSha256: sha256, bytes, maximum: bytes });
    }
    inputs.push(
      "--appimagetool",
      await archiveInput(cache, `appimagetool-${appimagetool.version}.AppImage`, appimagetool.url, {
        expectedSha256: appimagetool.sha256,
        maximum: 50_000_000,
      }),
      "--runtime",
      await archiveInput(cache, `runtime-${runtime.version}`, runtime.url, {
        expectedSha256: runtime.sha256,
        maximum: 10_000_000,
      }),
      "--runtime-sources",
      sources,
    );
  }
  return inputs;
}
