import { test } from "node:test";
import filesystem from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, readFile, chmod, symlink, rm, lstat, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { buildEnvironment, runBuild, checkedCopy, elfRequirements, auditElf, buildTool } from "./build-tools.mjs";
import { buildSea } from "./build.mjs";
const baseline = { glibc: "2.36", glibcxx: "3.4.30", cxxabi: "1.3.13" };
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), "cwb-sea-helper-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
test("copies a pinned immutable input, verifies its hash, preserves source and refuses existing destinations", () =>
  fixture(async (root) => {
    const source = join(root, "source"),
      destination = join(root, "copy"),
      bytes = Buffer.from("reviewed bytes");
    await writeFile(source, bytes, { mode: 0o600 });
    const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
    assert.deepEqual(await checkedCopy(source, destination, { expectedSha256 }), {
      sha256: expectedSha256,
      size: bytes.length,
    });
    assert.deepEqual(await readFile(destination), bytes);
    assert.equal((await lstat(destination)).mode & 0o777, 0o700);
    assert.equal((await lstat(source)).mode & 0o777, 0o600);
    await assert.rejects(checkedCopy(source, destination, { expectedSha256 }));
    assert.deepEqual(await readFile(destination), bytes);
    await assert.rejects(checkedCopy(source, join(root, "bad"), { expectedSha256: "0".repeat(64) }), /not a reviewed/);
    await assert.rejects(lstat(join(root, "bad")), { code: "ENOENT" });
  }));
test("rejects symlink or shared-writable inputs and leaves their target untouched", () =>
  fixture(async (root) => {
    const source = join(root, "source"),
      link = join(root, "link");
    await writeFile(source, "safe", { mode: 0o600 });
    await symlink(source, link);
    await assert.rejects(checkedCopy(link, join(root, "one")), /regular/);
    await chmod(source, 0o666);
    await assert.rejects(checkedCopy(source, join(root, "two")), /regular/);
    assert.equal(await readFile(source, "utf8"), "safe");
  }));
test("rejects unreviewed release bases before executing and cleans private staging", () =>
  fixture(async (root) => {
    const fake = join(root, "fake-node");
    await writeFile(fake, "#!/bin/sh\nexit 99\n", { mode: 0o700 });
    await assert.rejects(
      buildSea({ target: "server", node: fake, profile: "release", workParent: root }),
      /not a reviewed official binary/,
    );
    assert.deepEqual(await readdir(root), ["fake-node"]);
    await assert.rejects(
      buildSea({ target: "dashboard", node: fake, profile: "release", workParent: root }),
      /not a reviewed official binary/,
    );
  }));
test("requires explicit build tools and rejects non-x64/non-ELF native resources", () =>
  fixture(async (root) => {
    await assert.rejects(buildTool("cwb-definitely-missing-binutils"), /Required build tool/);
    const file = join(root, "bad.node");
    await writeFile(file, "not an ELF");
    await assert.rejects(auditElf(file, baseline, "/unused/readelf"), /not a linux-x64 ELF/);
  }));
test("audits platform libraries and symbol requirements instead of accepting host-specific dependencies", () => {
  const dynamic = "0 (NEEDED) Shared library: [libc.so.6]\n0 (NEEDED) Shared library: [libstdc++.so.6]";
  assert.deepEqual(elfRequirements(dynamic, "Name: GLIBC_2.29\nName: GLIBCXX_3.4.20\nName: CXXABI_1.3.9", baseline), {
    needed: ["libc.so.6", "libstdc++.so.6"],
    required: { GLIBC: "2.29", GLIBCXX: "3.4.20", CXXABI: "1.3.9" },
  });
  for (const version of ["GLIBC_2.38", "GLIBCXX_3.4.31", "CXXABI_1.3.14", "GLIBC_PRIVATE"])
    assert.throws(() => elfRequirements(dynamic, "Name: " + version, baseline), /exceeds/);
  for (const library of ["libsqlite3.so.0", "libuv.so.1", "libssl.so.3", "libicuuc.so.78"])
    assert.throws(() => elfRequirements(`0 (NEEDED) Shared library: [${library}]`, "", baseline), /Unbundled/);
});
test("keeps status and signal with bounded diagnostics instead of hiding an empty-stderr crash", () => {
  assert.throws(
    () => runBuild(process.execPath, ["-e", "process.kill(process.pid,'SIGTERM')"]),
    (error) => error.message.includes('"signal":"SIGTERM"') && error.message.includes('"status":null'),
  );
  assert.throws(
    () => runBuild(process.execPath, ["-e", "process.stdout.write('x'.repeat(20000));process.exit(7)"]),
    (error) => error.message.includes('"status":7') && error.message.length < 10000,
  );
});
test("removes Node and loader injection settings without reporting private environment values", () => {
  const result = buildEnvironment({
    NODE_OPTIONS: "private injection",
    NODE_PATH: "private path",
    NODE_EXTRA_CA_CERTS: "private CA path",
    NODE_V8_COVERAGE: "private coverage path",
    NODE_COMPILE_CACHE: "private cache path",
    NODE_DEBUG: "child_process",
    LD_AUDIT: "private audit path",
    LD_PRELOAD: "private preload",
    LD_LIBRARY_PATH: "private libraries",
    ELECTRON_RUN_AS_NODE: "1",
    CWB_DESKTOP_BROWSER_IPC: "1",
    PATH: "/usr/bin",
  });
  assert.deepEqual(result, { PATH: "/usr/bin", LC_ALL: "C", LANG: "C" });
});

test("rejects same-inode growth between lstat and open before allocating or creating the copy", () =>
  fixture(async (root) => {
    const source = join(root, "source"),
      destination = join(root, "copy");
    await writeFile(source, "small", { mode: 0o600 });
    const original = filesystem.promises.open;
    let changed = false;
    filesystem.promises.open = async function (path, ...args) {
      if (path === source && !changed) {
        changed = true;
        await filesystem.promises.appendFile(source, "x".repeat(1000));
      }
      return original.call(this, path, ...args);
    };
    syncBuiltinESMExports();
    try {
      await assert.rejects(checkedCopy(source, destination, { maximum: 64 }), /bounded size changed/);
      await assert.rejects(lstat(destination), { code: "ENOENT" });
    } finally {
      filesystem.promises.open = original;
      syncBuiltinESMExports();
    }
  }));
