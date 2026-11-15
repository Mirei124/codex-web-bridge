import { it, expect } from "vitest";
import { mkdtemp, writeFile, chmod, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serverConnectionArguments, readServerDescriptor } from "./server-startup.js";
it("parses packaged/defaultApp arguments with explicit Chromium flags and rejects ambiguous application options", () => {
  expect(
    serverConnectionArguments(
      [
        "electron",
        "app",
        "--ozone-platform=x11",
        "--no-sandbox",
        "--remote-debugging-port",
        "9321",
        "--server-connection",
        "/private/connection.json",
      ],
      true,
    ),
  ).toEqual({ serverConnection: "/private/connection.json" });
  expect(serverConnectionArguments(["app", "--server-connection", "/private/connection.json"], false)).toEqual({
    serverConnection: "/private/connection.json",
  });
  expect(
    serverConnectionArguments(
      ["app", "--server-connection", "/connection", "--local-browser-binding", "/binding"],
      false,
    ),
  ).toEqual({ serverConnection: "/connection", localBrowserBinding: "/binding" });
  for (const args of [
    ["--unknown"],
    ["--local-browser-binding", "/private/binding"],
    ["--server-connection", "/private/connection", "--local-browser-binding", "relative"],
    ["--server-connection", "/private/connection", "--local-browser-binding", "/a", "--local-browser-binding", "/b"],
    ["--server-connection", "relative"],
    ["--server-connection", "/one", "--server-connection", "/two"],
    ["--ozone-platform"],
    ["--server-connection=/one"],
  ])
    expect(() => serverConnectionArguments(["app", ...args], false)).toThrow();
});
it("reads only strict owned private regular descriptors and tokens, with safe errors", async () => {
  const root = await mkdtemp(join(tmpdir(), "cwb-startup-"));
  try {
    const token = "PRIVATE_TOKEN_not_for_renderer_12345678",
      tokenFile = join(root, "token\\name"),
      descriptor = join(root, "connection.json");
    await writeFile(tokenFile, token, { mode: 0o600 });
    await writeFile(descriptor, JSON.stringify({ origin: "http://127.0.0.1:80", tokenFile }), { mode: 0o600 });
    expect(readServerDescriptor(descriptor)).toEqual({ origin: "http://127.0.0.1", token });
    await chmod(tokenFile, 0o644);
    expect(() => readServerDescriptor(descriptor)).toThrow("私有凭据无效");
    await chmod(tokenFile, 0o600);
    await symlink(descriptor, join(root, "linked"));
    expect(() => readServerDescriptor(join(root, "linked"))).toThrow();
    await writeFile(descriptor, JSON.stringify({ origin: "http://127.0.0.1:80", tokenFile, extra: token }));
    try {
      readServerDescriptor(descriptor);
      throw Error("unexpected success");
    } catch (error) {
      expect(String(error)).not.toContain(token);
    }
    await writeFile(descriptor, "x".repeat(16385));
    expect(() => readServerDescriptor(descriptor)).toThrow();
    await writeFile(descriptor, Buffer.from([255]));
    expect(() => readServerDescriptor(descriptor)).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
