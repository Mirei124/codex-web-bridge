const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

/** Pin Linux inodes through dlopen. On Darwin, load within an owner-controlled path. */
function createNativeAssetLoader({ manifest, buildId, readAsset, cacheRoot }) {
  const mac = process.platform === "darwin" && process.arch === "arm64";
  if (!mac && (process.platform !== "linux" || process.arch !== "x64")) throw Error("Unsupported SEA native platform");
  if (!/^[a-f0-9]{64}$/.test(buildId)) throw Error("Invalid SEA build identity");
  const uid = process.getuid();
  const loaded = new Map();
  const root = cacheRoot ?? path.join(fs.realpathSync(os.tmpdir()), `cwb_workbench-sea-${uid}`);
  function fail() {
    throw Error(
      "SEA native cache failed identity, permission or content validation; inspect the owned cache before retrying",
    );
  }
  function privateDirectory(directory) {
    try {
      fs.mkdirSync(directory, { mode: 0o700 });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const before = fs.lstatSync(directory);
    if (!before.isDirectory() || before.isSymbolicLink() || before.uid !== uid || (before.mode & 0o777) !== 0o700)
      fail();
    const fd = fs.openSync(directory, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    const opened = fs.fstatSync(fd);
    if (
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.uid !== uid ||
      (opened.mode & 0o777) !== 0o700
    ) {
      fs.closeSync(fd);
      fail();
    }
    return fd;
  }
  function assertDarwinIdentity(file, fd) {
    const pathInfo = fs.lstatSync(file),
      opened = fs.fstatSync(fd);
    if (pathInfo.isSymbolicLink() || pathInfo.dev !== opened.dev || pathInfo.ino !== opened.ino) fail();
  }
  function checkDarwinParents(directory) {
    if (!path.isAbsolute(directory)) fail();
    for (let current = directory; ; current = path.dirname(current)) {
      const info = fs.lstatSync(current);
      if (
        !info.isDirectory() ||
        (info.uid !== 0 && info.uid !== uid) ||
        ((info.mode & 0o022) !== 0 && (info.mode & 0o1000) === 0)
      )
        fail();
      if (current === path.dirname(current)) break;
    }
  }
  function checkedFile(file, asset) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const before = fs.fstatSync(fd);
      if (!before.isFile() || before.uid !== uid || (before.mode & 0o777) !== 0o600 || before.size !== asset.size)
        fail();
      const bytes = Buffer.alloc(asset.size);
      let offset = 0;
      while (offset < bytes.length) {
        const n = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!n) fail();
        offset += n;
      }
      const after = fs.fstatSync(fd);
      if (
        before.size !== after.size ||
        after.uid !== uid ||
        (after.mode & 0o777) !== 0o600 ||
        before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs ||
        crypto.createHash("sha256").update(bytes).digest("hex") !== asset.sha256
      )
        fail();
      return fd;
    } catch (error) {
      fs.closeSync(fd);
      throw error;
    }
  }
  function loadNative(name) {
    if (!Object.hasOwn(manifest, name)) throw Error("Unsupported SEA native asset");
    if (loaded.has(name)) return loaded.get(name);
    const asset = manifest[name];
    if (
      !/^[a-f0-9]{64}$/.test(asset.sha256) ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      asset.size > 100_000_000
    )
      fail();
    if (mac) checkDarwinParents(path.dirname(root));
    const rootFd = privateDirectory(root);
    let directoryFd, fileFd;
    try {
      const directory = path.join(mac ? root : `/proc/self/fd/${rootFd}`, buildId);
      directoryFd = privateDirectory(directory);
      const scopedDirectory = mac ? directory : `/proc/self/fd/${directoryFd}`;
      const file = path.join(scopedDirectory, asset.sha256 + ".node");
      try {
        fileFd = checkedFile(file, asset);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        const bytes = Buffer.from(readAsset(asset.key));
        if (bytes.length !== asset.size || crypto.createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
          fail();
        if (mac) {
          assertDarwinIdentity(root, rootFd);
          assertDarwinIdentity(directory, directoryFd);
        }
        const temporary = path.join(scopedDirectory, `.${crypto.randomUUID()}.tmp`);
        let temporaryFd;
        try {
          temporaryFd = fs.openSync(
            temporary,
            fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW,
            0o600,
          );
          fs.writeFileSync(temporaryFd, bytes);
          fs.fsyncSync(temporaryFd);
          fs.closeSync(temporaryFd);
          temporaryFd = undefined;
          try {
            fs.linkSync(temporary, file);
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
          }
        } finally {
          if (temporaryFd !== undefined) fs.closeSync(temporaryFd);
          try {
            fs.unlinkSync(temporary);
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        }
        fileFd = checkedFile(file, asset);
      }
      if (mac) {
        assertDarwinIdentity(root, rootFd);
        assertDarwinIdentity(directory, directoryFd);
        assertDarwinIdentity(file, fileFd);
      }
      const nativeModule = { exports: {} };
      process.dlopen(nativeModule, mac ? file : `/proc/self/fd/${fileFd}`);
      loaded.set(name, nativeModule.exports);
      return nativeModule.exports;
    } finally {
      if (fileFd !== undefined) fs.closeSync(fileFd);
      if (directoryFd !== undefined) fs.closeSync(directoryFd);
      fs.closeSync(rootFd);
    }
  }
  return { loadNative };
}
module.exports = { createNativeAssetLoader };
