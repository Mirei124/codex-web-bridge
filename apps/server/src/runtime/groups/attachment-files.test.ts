import { mkdtemp, mkdir, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { groupAttachmentFetchLimit } from "@cwb/runtime-core";
import { AttachmentReceiver, streamWorkspaceAttachment } from "./attachment-files.js";
import { GroupAttachmentRelay } from "./attachment-relay.js";

const roots: string[] = [];
async function root() {
  const directory = await mkdtemp(join(tmpdir(), "cwb-attachment-"));
  roots.push(directory);
  return directory;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

it("copies empty directories, rejects an oversized file and refuses nested links without publishing", async () => {
  const directory = await root();
  const input = join(directory, "input");
  await mkdir(join(input, "empty"), { recursive: true });
  const receiver = await AttachmentReceiver.create(directory, "execution");
  for await (const frame of streamWorkspaceAttachment(input, "directory")) await receiver.accept("first", frame);
  const [saved] = await receiver.finish(["first"]);
  const empty = join(saved.path, "empty");
  await expect(readFile(empty, "utf8")).rejects.toMatchObject({ code: "EISDIR" });

  const outside = join(directory, "outside");
  await writeFile(outside, "not authorized");
  await symlink(outside, join(input, "link"));
  const blocked = async () => {
    for await (const _frame of streamWorkspaceAttachment(input, "directory")) {
      /* consume */
    }
  };
  await expect(blocked()).rejects.toMatchObject({ statusCode: 409 });

  const oversized = join(directory, "oversized");
  await writeFile(oversized, "");
  await truncate(oversized, groupAttachmentFetchLimit + 1);
  await expect(streamWorkspaceAttachment(oversized, "file").next()).rejects.toMatchObject({ statusCode: 409 });
});

it("does not commit a file changed while it is being read", async () => {
  const directory = await root();
  const input = join(directory, "input");
  await writeFile(input, "one version");
  const frames = streamWorkspaceAttachment(input, "file");
  expect((await frames.next()).value).toEqual({ kind: "file", path: "input" });
  await writeFile(input, "another different version");
  await frames.next();
  await expect(frames.next()).rejects.toMatchObject({ statusCode: 409 });
});

it("acknowledges an identical frame at most once and refuses a different or revoked receipt", async () => {
  const relay = new GroupAttachmentRelay(await root());
  const attachmentId = randomUUID();
  const request = { executionId: "execution", attempt: 1, contextHash: "0".repeat(64), attachmentIds: [attachmentId] };
  const signal = new AbortController().signal;
  const results = relay.fetch("binding", request, signal);
  await vi.waitFor(() => expect(relay.list("binding")).toHaveLength(1));
  const id = relay.list("binding")[0]!.id;
  const accept = (value: unknown, live = true) => relay.receive("binding", id, value, () => live);
  await expect(relay.receive("other", id, {}, () => true)).resolves.toEqual({ received: false });
  const first = { attachmentId, sequence: 0, frame: { kind: "file", path: "notes" } };
  const bytes = { attachmentId, sequence: 1, frame: { kind: "bytes", data: "YWJj" } };
  await accept(first);
  await accept(bytes);
  await accept(bytes);
  await expect(accept({ ...bytes, frame: { kind: "bytes", data: "eHl6" } })).rejects.toMatchObject({ statusCode: 409 });
  await accept({ attachmentId, sequence: 2, frame: { kind: "end" } });
  await expect(accept({ state: "complete" })).resolves.toEqual({ received: true });
  const [file] = await results;
  expect(await readFile(file.path, "utf8")).toBe("abc");
  await expect(accept(bytes, false)).resolves.toEqual({ received: false });
});
