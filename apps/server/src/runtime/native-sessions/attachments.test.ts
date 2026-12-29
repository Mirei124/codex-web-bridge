import { mkdtemp, mkdir, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, expect, it } from "vitest";
import { nativeImageChunkBytes } from "@cwb/runtime-core";
import { NativeAttachments, nativeAttachmentScope, nativePathSearch, nativeReferenceText } from "./attachments.js";

const directory = await mkdtemp(join(tmpdir(), "cwb-native-attachments-"));
afterEach(async () => {
  for (const item of ["images", "workspace", "old"]) await rm(join(directory, item), { recursive: true, force: true });
});
afterAll(() => rm(directory, { recursive: true, force: true }));
const imageId = "00000000-0000-4000-8000-000000000001";
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGPUilrLgA0wYRUdtBIA8msBQRkkCsEAAAAASUVORK5CYII=",
  "base64",
);

it("binds ordered image chunks to a request and directory and removes terminal staging", () => {
  let state: string | undefined;
  const staging = join(directory, "images");
  const images = new NativeAttachments(
    staging,
    () => state,
    () => {},
  );
  const data = Buffer.concat([png, Buffer.alloc(nativeImageChunkBytes)]);
  const request = { engine: "codex" as const, directoryId: imageId, requestId: "request", imageId, total: data.length };
  const first = { ...request, offset: 0, data: data.subarray(0, nativeImageChunkBytes).toString("base64") };
  const last = {
    ...request,
    offset: nativeImageChunkBytes,
    data: data.subarray(nativeImageChunkBytes).toString("base64"),
  };
  expect(() => images.upload("original", last)).toThrow();
  expect(images.upload("original", first)).toEqual({ accepted: true });
  expect(() => images.upload("different", first)).toThrow(/另一个/);
  expect(images.upload("original", first)).toEqual({ accepted: true });
  expect(() => images.upload("original", { ...first, data: "A" + first.data.slice(1) })).toThrow();
  expect(() => images.read("other", request.requestId, [imageId])).toThrow();
  expect(() => images.read("original", request.requestId, [imageId])).toThrow();
  expect(images.upload("original", last)).toEqual({ accepted: true });
  state = "queued";
  const restored = new NativeAttachments(
    staging,
    () => state,
    () => {},
  );
  expect(restored.read("original", request.requestId, [imageId])).toEqual([
    { mimeType: "image/png", data: data.toString("base64") },
  ]);
  expect(() => restored.upload("original", first)).toThrow();
  state = "completed";
  restored.release(request.requestId);
  expect(() => restored.read("original", request.requestId, [imageId])).toThrow();
});

it("preserves the position of repeated selections and rejects stale and linked paths", async () => {
  const cwd = join(directory, "workspace");
  await mkdir(cwd);
  await writeFile(join(cwd, "测试 file"), "private");
  await symlink(join(cwd, "测试 file"), join(cwd, "link"));
  const scope = nativeAttachmentScope(cwd, "device");
  const candidates = await nativePathSearch(cwd, "device", "");
  expect(candidates).toMatchObject({ scopeId: scope.scopeId, entries: [{ path: "测试 file", kind: "file" }] });
  const prefix = "🙂 inspect ";
  const selected = "测试 file";
  const suffix = " and ";
  const body = prefix + selected + suffix + selected;
  const first = { path: selected, kind: "file" as const, start: prefix.length, end: prefix.length + selected.length };
  const second = { ...first, start: first.end + suffix.length, end: body.length };
  await expect(nativeReferenceText(scope, { scopeId: scope.scopeId, entries: [first, second] }, body)).resolves.toBe(
    prefix + join(cwd, selected) + suffix + join(cwd, selected),
  );
  await expect(
    nativeReferenceText(
      scope,
      { scopeId: scope.scopeId, entries: [{ path: "link", kind: "file", start: 0, end: 4 }] },
      "link",
    ),
  ).rejects.toThrow();
  await rename(cwd, join(directory, "old"));
  await mkdir(cwd);
  const replacement = nativeAttachmentScope(cwd, "device");
  await expect(nativeReferenceText(replacement, { scopeId: scope.scopeId, entries: [first] }, body)).rejects.toThrow();
});

it("rejects damaged native PNGs on final upload and on reading older staged bytes", async () => {
  const staging = join(directory, "images");
  const images = new NativeAttachments(
    staging,
    () => undefined,
    () => {},
  );
  const dataStart = png.indexOf("IDAT") + 4;
  const length = png.readUInt32BE(dataStart - 8);
  const badCrc = Buffer.from(png);
  badCrc[dataStart + length] ^= 1;
  const truncated = png.subarray(0, dataStart + Math.floor(length / 2));
  const params = (bytes: Buffer, id = imageId) => ({
    engine: "codex" as const,
    directoryId: imageId,
    requestId: "mixed",
    imageId: id,
    total: bytes.length,
    offset: 0,
    data: bytes.toString("base64"),
  });
  const validImage = "00000000-0000-4000-8000-000000000002";
  expect(images.upload("original", params(png, validImage))).toEqual({ accepted: true });
  for (const bytes of [badCrc, truncated]) {
    expect(() => images.upload("original", params(bytes))).toThrow(expect.objectContaining({ statusCode: 415 }));
    expect(images.read("original", "mixed", [validImage])).toEqual([
      { mimeType: "image/png", data: png.toString("base64") },
    ]);
  }

  const [folder] = await readdir(staging);
  await writeFile(join(staging, folder!, `${imageId}.${badCrc.length}`), badCrc);
  expect(() => images.upload("original", params(badCrc))).toThrow(expect.objectContaining({ statusCode: 415 }));
  expect(() => images.read("original", "mixed", [validImage, imageId])).toThrow(
    expect.objectContaining({ statusCode: 415 }),
  );
});
