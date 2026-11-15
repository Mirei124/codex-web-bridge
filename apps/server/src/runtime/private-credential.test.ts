import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, chmodSync, symlinkSync, rmSync, mkdirSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
const mutation = vi.hoisted(() => ({ run: undefined as (() => void) | undefined, lengths: [] as number[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    readSync(...args: unknown[]) {
      if (typeof args[3] === "number") mutation.lengths.push(args[3]);
      const n = Reflect.apply(fs.readSync, fs, args) as number;
      const run = mutation.run;
      mutation.run = undefined;
      run?.();
      return n;
    },
  };
});
import { credentialOptions, credentialFailure, readPrivateCredential } from "./private-credential.js";
const roots: string[] = [];
afterEach(() => {
  mutation.run = undefined;
  mutation.lengths = [];
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "cwb-credential-"));
  roots.push(root);
  const file = join(root, "private-path-not-in-error"),
    token = "secret_credential_not_in_errors_123456789";
  writeFileSync(file, token + "\n", { mode: 0o600 });
  return { root, file, token };
}
it("requires all fixed credential-read arguments before any file or service access", () => {
  const args = [
    "--data-dir",
    "/private/data",
    "--role",
    "worker",
    "--instance-id",
    randomUUID(),
    "--token-file",
    "/private/token",
  ];
  expect(credentialOptions(args)).toMatchObject({
    dataDir: "/private/data",
    tokenFile: "/private/token",
    instanceId: args[5],
  });
  for (const invalid of [
    args.slice(0, -2),
    [...args, "--unknown", "secret"],
    [...args, "--role", "worker"],
    args.map((v) => (v === "worker" ? "primary" : v)),
    args.map((v) => (v === "/private/token" ? "relative" : v)),
    args.map((v) => (v === "/private/data" ? "/private/\nsecret" : v)),
  ])
    expect(() => credentialOptions(invalid)).toThrow(credentialFailure);
});
it("reads only private regular UTF8 credentials and returns safe errors for unsafe sources", () => {
  const f = fixture();
  expect(readPrivateCredential(f.file)).toBe(f.token);
  chmodSync(f.file, 0o400);
  expect(readPrivateCredential(f.file)).toBe(f.token);
  for (const mode of [0o644, 0o700]) {
    chmodSync(f.file, mode);
    expect(() => readPrivateCredential(f.file)).toThrow(credentialFailure);
  }
  chmodSync(f.file, 0o600);
  symlinkSync(f.file, join(f.root, "link"));
  expect(() => readPrivateCredential(join(f.root, "link"))).toThrow(credentialFailure);
  mkdirSync(join(f.root, "directory"), { mode: 0o700 });
  expect(() => readPrivateCredential(join(f.root, "directory"))).toThrow(credentialFailure);
  symlinkSync(f.root, join(f.root, "parent-link"));
  expect(() => readPrivateCredential(join(f.root, "parent-link", "private-path-not-in-error"))).toThrow(
    credentialFailure,
  );
  for (const value of [Buffer.from([255]), Buffer.from("x".repeat(16385)), Buffer.from("bad:token")]) {
    writeFileSync(f.file, value);
    try {
      readPrivateCredential(f.file);
      throw Error("unexpected success");
    } catch (error) {
      expect(String(error)).toBe("Error: " + credentialFailure);
      expect(String(error)).not.toContain(f.file);
      expect(String(error)).not.toContain(f.token);
    }
  }
});
it("bounds allocation and reads when a file grows during reading and rejects replaced path identity", () => {
  const f = fixture();
  mutation.run = () => appendFileSync(f.file, "x".repeat(2_000_000));
  expect(() => readPrivateCredential(f.file)).toThrow(credentialFailure);
  expect(Math.max(...mutation.lengths)).toBeLessThanOrEqual(16_385);
  writeFileSync(f.file, f.token);
  mutation.run = () => {
    rmSync(f.file);
    writeFileSync(f.file, f.token, { mode: 0o600 });
  };
  expect(() => readPrivateCredential(f.file)).toThrow(credentialFailure);
});
