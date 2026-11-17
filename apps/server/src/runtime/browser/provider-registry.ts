import { randomUUID } from "node:crypto";
import type { BrowserHostPort, BrowserCommandHostPort } from "@cwb/runtime-core";
import { RuntimeServiceError } from "../service-errors.js";
interface Binding {
  id: string;
  source: BrowserHostPort;
  host: BrowserHostPort;
  generation: string;
  lost: boolean;
  detaching: boolean;
  detachRequested: boolean;
  calls: Set<Promise<unknown>>;
  unsubscribe?: () => void;
  detach?: Promise<void>;
}
/** Trusted runtime injection only. No HTTP registration or renderer capability. */
export class BrowserProviderRegistry {
  private binding?: Binding;
  private readonly used = new Set<string>();
  private readonly listeners = new Set<(hostInstanceId: string) => void>();
  constructor(
    host?: BrowserHostPort,
    private readonly runtimeInstanceId?: string,
  ) {
    if (host) this.attach(host);
  }
  get host(): BrowserHostPort | undefined {
    return this.binding?.host;
  }
  get pendingDetach(): Promise<void> | undefined {
    return this.binding?.detach;
  }
  get generation(): string | undefined {
    return this.binding?.generation;
  }
  get available(): boolean {
    return (
      !!this.binding &&
      this.binding.source.instanceId === this.binding.id &&
      !this.binding.lost &&
      !this.binding.detaching
    );
  }
  get commandHost(): BrowserCommandHostPort | undefined {
    const host = this.host as BrowserCommandHostPort | undefined;
    return this.available && typeof host?.runCommand === "function" && typeof host.inspectCommand === "function"
      ? host
      : undefined;
  }
  matches(generation: string): boolean {
    return this.binding?.generation === generation && !this.binding.lost;
  }
  onLost(listener: (hostInstanceId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  attach(source: BrowserHostPort): string {
    const previous = this.binding;
    if (previous?.lost && !previous.detachRequested && !previous.source.canCloseDisconnected) {
      previous.unsubscribe?.();
      this.binding = undefined;
    }
    if (this.binding) throw new RuntimeServiceError("已有浏览器提供者或解绑结果尚待确认。", 409);
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(source.instanceId) || this.used.has(source.instanceId))
      throw new RuntimeServiceError("浏览器宿主实例无效或已使用。", 409);
    const binding: Binding = {
      id: source.instanceId,
      source,
      host: undefined!,
      generation: randomUUID(),
      lost: false,
      detaching: false,
      detachRequested: false,
      calls: new Set(),
    };
    const call = async <T>(
      kind: string,
      operation: () => Promise<T>,
      request?: { hostInstanceId: string; runtimeInstanceId: string },
    ): Promise<T> => {
      if (
        request &&
        (request.hostInstanceId !== binding.id ||
          (this.runtimeInstanceId !== undefined && request.runtimeInstanceId !== this.runtimeInstanceId))
      )
        throw new RuntimeServiceError("浏览器请求不属于原提供者。", 409);
      const close = kind === "close";
      if (
        this.binding !== binding ||
        source.instanceId !== binding.id ||
        (!close && (binding.lost || binding.detaching)) ||
        (close && binding.lost && !source.canCloseDisconnected)
      )
        throw new RuntimeServiceError("原浏览器提供者已撤权或正在解绑。", 503);
      const work = Promise.resolve().then(() => {
        if (
          this.binding !== binding ||
          source.instanceId !== binding.id ||
          (!close && (binding.lost || binding.detaching))
        )
          throw Error("Browser provider changed before IO");
        return operation();
      });
      binding.calls.add(work);
      try {
        const result = await work;
        if (
          this.binding !== binding ||
          source.instanceId !== binding.id ||
          (binding.lost && !(close && source.canCloseDisconnected))
        )
          throw Error("Browser provider changed; original result needs review");
        return result;
      } finally {
        binding.calls.delete(work);
      }
    };
    const command = source as BrowserCommandHostPort;
    binding.host = {
      get instanceId() {
        return source.instanceId;
      },
      get canCloseDisconnected() {
        return source.canCloseDisconnected;
      },
      grant: (request) => call("grant", () => source.grant(request), request),
      fence: (request) => call("fence", () => source.fence(request), request),
      finish: (request) => call("finish", () => source.finish(request), request),
      inspect: (request) => call("inspect", () => source.inspect(request), request),
      close: () => call("close", () => source.close()),
      ...(typeof source.human === "function"
        ? {
            human: (request: Parameters<NonNullable<BrowserHostPort["human"]>>[0], inspect: boolean) =>
              call("human", () => source.human!(request, inspect), request),
          }
        : {}),
      ...(typeof command.runCommand === "function" && typeof command.inspectCommand === "function"
        ? {
            runCommand: (request: Parameters<BrowserCommandHostPort["runCommand"]>[0]) =>
              call("run", () => command.runCommand(request), request),
            inspectCommand: (request: Parameters<BrowserCommandHostPort["inspectCommand"]>[0]) =>
              call("inspect-command", () => command.inspectCommand(request), request),
          }
        : {}),
    };
    this.binding = binding;
    this.used.add(source.instanceId);
    try {
      binding.unsubscribe = source.onDisconnected?.(() => {
        if (this.binding !== binding || binding.lost) return;
        binding.lost = true;
        for (const listener of this.listeners) listener(binding.id);
        if (binding.detaching || source.canCloseDisconnected) binding.detaching = true;
        else {
          binding.unsubscribe?.();
          this.binding = undefined;
        } // Physical loss releases only the slot, never old state/proofs.
      });
      if (this.binding !== binding || binding.lost) {
        binding.unsubscribe?.();
        if (this.binding === binding) this.binding = undefined;
        throw new RuntimeServiceError("浏览器提供者在注册完成前已失联或撤权。", 503);
      }
    } catch (error) {
      if (this.binding === binding) this.binding = undefined;
      throw error;
    }
    return binding.generation;
  }
  detach(hostInstanceId: string, drain: () => Promise<void>, recordProof: () => void): Promise<void> {
    const binding = this.binding;
    if (!binding || binding.id !== hostInstanceId)
      return Promise.reject(new RuntimeServiceError("浏览器解绑必须对应原提供者。", 409));
    if (binding.detach) return binding.detach;
    binding.detaching = true;
    binding.detachRequested = true;
    const check = () => {
      if (
        this.binding !== binding ||
        binding.source.instanceId !== binding.id ||
        (binding.lost && !binding.source.canCloseDisconnected)
      )
        throw Error("Original browser provider is unavailable; shutdown unconfirmed");
    };
    const work = (async () => {
      await bounded(drain(), 30000);
      check();
      await bounded(Promise.allSettled([...binding.calls]), 30000);
      check();
      await bounded(binding.host.close(), 10000);
      check();
      recordProof();
      check();
      binding.unsubscribe?.();
      this.binding = undefined;
    })();
    binding.detach = work.catch((error) => {
      binding.detach = undefined;
      throw error;
    });
    return binding.detach;
  }
}

async function bounded<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(Error("Browser provider cleanup timed out; original outcome needs review")),
          milliseconds,
        );
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
