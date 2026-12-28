import { createHash, randomUUID } from "node:crypto";
import { isImageUploadId } from "@cwb/runtime-core";
import { AttachmentReceiver, type AttachmentFrame, validAttachmentFrame } from "./attachment-files.js";
import { groupAttachmentDenied, type GroupAttachmentAccess } from "./attachment-access.js";

const requestBoundaryMs = 120_000;

export type AttachmentFetchRequest = GroupAttachmentAccess & { readonly id: string };
type Result = Awaited<ReturnType<AttachmentReceiver["finish"]>>;
type Pending = {
  bindingId: string;
  request: AttachmentFetchRequest;
  receiver: AttachmentReceiver;
  nextFrame: number;
  previousHash?: string;
  busy?: boolean;
  stop(result?: Result): void;
};

export function validAttachmentIds(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 36 &&
    value.every(isImageUploadId) &&
    new Set(value).size === value.length
  );
}

export function validAttachmentFetchRequest(value: unknown): value is AttachmentFetchRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const request = value as Record<string, unknown>;
  return (
    Object.keys(request).length === 5 &&
    isImageUploadId(request.id) &&
    typeof request.executionId === "string" &&
    /^[A-Za-z0-9_-]{1,100}$/.test(request.executionId) &&
    Number.isSafeInteger(request.attempt) &&
    Number(request.attempt) >= 1 &&
    typeof request.contextHash === "string" &&
    /^[0-9a-f]{64}$/.test(request.contextHash) &&
    validAttachmentIds(request.attachmentIds)
  );
}

export class GroupAttachmentRelay {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly root: string) {}

  list(bindingId: string) {
    return [...this.pending.values()]
      .filter((item) => item.bindingId === bindingId)
      .slice(0, 4)
      .map(({ request }) => request);
  }

  cancel(executionId?: string, attempt?: number) {
    for (const pending of this.pending.values())
      if (
        !executionId ||
        (pending.request.executionId === executionId && (!attempt || pending.request.attempt === attempt))
      )
        pending.stop();
  }

  async fetch(bindingId: string, source: GroupAttachmentAccess, signal: AbortSignal) {
    if (
      signal.aborted ||
      this.pending.size >= 64 ||
      [...this.pending.values()].some(({ request }) => request.executionId === source.executionId)
    )
      throw groupAttachmentDenied();
    const receiver = await AttachmentReceiver.create(this.root, source.executionId);
    try {
      if (
        signal.aborted ||
        [...this.pending.values()].some(({ request }) => request.executionId === source.executionId)
      )
        throw groupAttachmentDenied();
      const id = randomUUID();
      const request = { ...source, id };
      const result = await new Promise<Result | undefined>((done) => {
        const stop = (value?: Result) => {
          this.pending.delete(id);
          clearTimeout(timer);
          signal.removeEventListener("abort", abort);
          done(value);
        };
        const abort = () => stop();
        const timer = setTimeout(abort, requestBoundaryMs);
        timer.unref();
        signal.addEventListener("abort", abort, { once: true });
        this.pending.set(id, { bindingId, request, receiver, stop, nextFrame: 0 });
      });
      if (!result) throw groupAttachmentDenied();
      return result;
    } finally {
      await receiver.discard();
    }
  }

  async receive(
    bindingId: string,
    requestId: string,
    value: unknown,
    stillActive: (request: AttachmentFetchRequest) => boolean,
  ) {
    const pending = this.pending.get(requestId);
    if (pending?.bindingId !== bindingId) return { received: false };
    if (!stillActive(pending.request)) {
      pending.stop();
      return { received: false };
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw groupAttachmentDenied();
    const result = value as Record<string, unknown>;
    if (pending.busy) return { received: false };
    pending.busy = true;
    try {
      if (result.state === "unavailable" && Object.keys(result).length === 1) {
        pending.stop();
      } else if (result.state === "complete" && Object.keys(result).length === 1) {
        const completed = await pending.receiver.finish(pending.request.attachmentIds);
        if (this.pending.get(requestId) !== pending || !stillActive(pending.request)) {
          await pending.receiver.discard(true);
          pending.stop();
          return { received: false };
        }
        pending.stop(completed);
      } else if (
        Object.keys(result).length === 3 &&
        typeof result.attachmentId === "string" &&
        pending.request.attachmentIds.includes(result.attachmentId) &&
        validAttachmentFrame(result.frame)
      ) {
        const fingerprint = createHash("sha256")
          .update(JSON.stringify([result.attachmentId, result.frame]))
          .digest("hex");
        if (result.sequence === pending.nextFrame - 1 && fingerprint === pending.previousHash)
          return { received: true };
        if (result.sequence !== pending.nextFrame) throw groupAttachmentDenied();
        await pending.receiver.accept(result.attachmentId, result.frame);
        pending.nextFrame++;
        pending.previousHash = fingerprint;
      } else {
        pending.stop();
        throw groupAttachmentDenied();
      }
    } finally {
      pending.busy = false;
    }
    return { received: true };
  }
}

type Source = {
  bindingId: string;
  bytes: AsyncIterator<AttachmentFrame>;
  timer: NodeJS.Timeout;
  busy?: boolean;
};

export class WorkspaceAttachmentSessions {
  private readonly sessions = new Map<string, Source>();

  open(bindingId: string, source: AsyncIterable<AttachmentFrame>) {
    if (this.sessions.size >= 32) throw groupAttachmentDenied();
    const id = randomUUID();
    const timer = setTimeout(() => void this.close(bindingId, id), requestBoundaryMs);
    timer.unref();
    this.sessions.set(id, { bindingId, bytes: source[Symbol.asyncIterator](), timer });
    return { id };
  }

  async close(bindingId: string, id: string) {
    const source = this.sessions.get(id);
    if (source?.bindingId !== bindingId) return;
    this.sessions.delete(id);
    clearTimeout(source.timer);
    await source.bytes.return?.();
  }

  async read(bindingId: string, id: string) {
    const source = this.sessions.get(id);
    if (source?.bindingId !== bindingId || source.busy) throw groupAttachmentDenied();
    source.busy = true;
    try {
      const next = await source.bytes.next();
      if (next.done) {
        await this.close(bindingId, id);
        return { frame: null };
      }
      return { frame: next.value };
    } catch {
      await this.close(bindingId, id);
      throw groupAttachmentDenied();
    } finally {
      source.busy = false;
    }
  }
}
