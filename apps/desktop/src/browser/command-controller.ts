import { createHash } from "node:crypto";
import {
  browserCommandMutates,
  browserCommandReceiptMatches,
  isBrowserCommandRequest,
  isBrowserCommandReceipt,
  type BrowserCommandRequest,
  type BrowserCommandReceipt,
} from "@cwb/runtime-core";
import { BrowserHostError } from "./commands.js";
import type { BrowserResult } from "./agent-browser-driver.js";
interface Page {
  state: string;
  run(generation: string, command: BrowserCommandRequest["command"]): Promise<BrowserResult>;
}
interface Entry {
  request: BrowserCommandRequest;
  hash: string;
  receipt: BrowserCommandReceipt;
  result?: Promise<BrowserCommandReceipt>;
}
/** Main-only effect deduplication and per-Agent FIFO. No queue is reconstructed after process loss. */
export class BrowserCommandController {
  private records = new Map<string, Entry>();
  private tails = new Map<string, Promise<unknown>>();
  private counts = new Map<string, number>();
  private review = new Set<string>();
  private cachedBytes = 0;
  constructor(
    private readonly options: {
      validate(request: BrowserCommandRequest): void;
      page(request: BrowserCommandRequest): Page;
      maxRecords?: number;
      maxBytes?: number;
    },
  ) {}
  private key(request: BrowserCommandRequest): string {
    return JSON.stringify([request.agentId, request.owner.executionId, request.owner.attempt, request.id]);
  }
  private lease(request: BrowserCommandRequest): string {
    return JSON.stringify([
      request.agentId,
      request.hostInstanceId,
      request.runtimeInstanceId,
      request.owner.leaseId,
      request.generation,
    ]);
  }
  private hash(request: BrowserCommandRequest): string {
    return createHash("sha256")
      .update(
        JSON.stringify([
          request.id,
          request.agentId,
          request.owner.leaseId,
          request.owner.executionId,
          request.owner.conversationId,
          request.owner.attempt,
          request.hostInstanceId,
          request.runtimeInstanceId,
          request.generation,
          Object.keys(request.command)
            .sort()
            .map((key) => [key, (request.command as unknown as Record<string, unknown>)[key]]),
        ]),
      )
      .digest("hex");
  }
  private record(request: BrowserCommandRequest): Entry | undefined {
    if (!isBrowserCommandRequest(request)) throw new BrowserHostError("浏览器操作身份无效。");
    const existing = this.records.get(this.key(request));
    if (existing && existing.hash !== this.hash(request)) throw new BrowserHostError("浏览器操作身份已用于不同内容。");
    return existing;
  }
  inspect(request: BrowserCommandRequest): BrowserCommandReceipt {
    const entry = this.record(request);
    return structuredClone(entry?.receipt ?? { id: request.id, generation: request.generation, state: "unknown" });
  }
  run(request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    const previous = this.record(request);
    if (previous) return (previous.result ?? Promise.resolve(previous.receipt)).then((value) => structuredClone(value));
    this.options.validate(request);
    if (
      this.records.size >= (this.options.maxRecords ?? 10000) ||
      (this.counts.get(request.agentId) ?? 0) >= 32 ||
      this.cachedBytes >= (this.options.maxBytes ?? 32 * 1024 * 1024)
    )
      throw new BrowserHostError("浏览器操作队列或结果缓存达到上限。");
    const identity = structuredClone(request);
    const requestBytes = Buffer.byteLength(JSON.stringify(identity));
    if (this.cachedBytes + requestBytes > (this.options.maxBytes ?? 32 * 1024 * 1024))
      throw new BrowserHostError("浏览器操作缓存达到上限。");
    this.cachedBytes += requestBytes;
    const entry: Entry = {
      request: identity,
      hash: this.hash(identity),
      receipt: { id: identity.id, generation: identity.generation, state: "pending" },
    };
    this.records.set(this.key(identity), entry);
    this.counts.set(identity.agentId, (this.counts.get(identity.agentId) ?? 0) + 1);
    const tail = this.tails.get(identity.agentId) ?? Promise.resolve();
    const result = tail
      .catch(() => undefined)
      .then(() => this.dispatch(entry))
      .finally(() => {
        this.counts.set(identity.agentId, this.counts.get(identity.agentId)! - 1);
        if (this.tails.get(identity.agentId) === result) this.tails.delete(identity.agentId);
      });
    entry.result = result;
    this.tails.set(identity.agentId, result);
    return result.then((value) => structuredClone(value));
  }
  async drain(agentId: string): Promise<void> {
    await this.tails.get(agentId);
  }
  private async dispatch(entry: Entry): Promise<BrowserCommandReceipt> {
    const request = entry.request;
    let dispatched = false;
    try {
      this.options.validate(request); // Revalidate AFTER FIFO wait, including control flight, owner and generation.
      if (this.review.has(this.lease(request))) throw new BrowserHostError("原网页操作结果未确认，请人工接管核对。");
      const page = this.options.page(request);
      if (page.state !== "agent") throw new BrowserHostError("自动浏览器操作已暂停。");
      dispatched = true;
      const value = await page.run(request.generation, request.command);
      const receipt: BrowserCommandReceipt = {
        id: request.id,
        generation: request.generation,
        state: "applied",
        ...("nextGeneration" in value && value.nextGeneration ? { nextGeneration: value.nextGeneration } : {}),
        result:
          "png" in value
            ? { kind: "image", mimeType: "image/png", data: value.png.toString("base64") }
            : { kind: "json", data: value.data ?? null, ...(value.snapshotId ? { snapshotId: value.snapshotId } : {}) },
      };
      if (
        value.generation !== request.generation ||
        !isBrowserCommandReceipt(receipt) ||
        !browserCommandReceiptMatches(request, receipt)
      )
        throw new BrowserHostError("网页操作结果超过限制或格式不符。", "unknown");
      const bytes = Buffer.byteLength(JSON.stringify(receipt));
      if (this.cachedBytes + bytes > (this.options.maxBytes ?? 32 * 1024 * 1024))
        throw new BrowserHostError("网页操作结果缓存超过限制。", "unknown");
      this.cachedBytes += bytes;
      entry.receipt = receipt;
    } catch (error) {
      const notSent = !dispatched || (error instanceof BrowserHostError && error.outcome === "not-sent");
      entry.receipt = { id: request.id, generation: request.generation, state: notSent ? "not-sent" : "unknown" };
      if (!notSent && browserCommandMutates(request.command)) this.review.add(this.lease(request));
    }
    return structuredClone(entry.receipt);
  }
}
