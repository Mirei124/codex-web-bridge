import { isBrowserReturnDetails } from "@cwb/runtime-core";
import { EventEmitter } from "node:events";
import { createConnection, createServer } from "node:net";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isBrowserIpc, isBrowserCommandIpc, type BrowserIpcMessage, type BrowserCommandIpc } from "@cwb/runtime-core";
import { LocalBrowserFrames } from "./browser-local-frame.js";
import { localBrowserResources, localId, readLocalBrowserDescriptor } from "./browser-local-private.js";
export { readLocalBrowserDescriptor } from "./browser-local-private.js";
export type LocalBrowserAction = "takeover" | "finish" | "review" | "reconcile" | "human";
export interface LocalBrowserBinding {
  providerGeneration: string;
  manual(action: LocalBrowserAction, input: Record<string, unknown>): Promise<unknown>;
  detach(): Promise<void>;
}
export interface LocalBrowserContext {
  runtimeInstanceId: string;
  hostInstanceId: string;
  sessionId: string;
  assertCurrent(): void;
}
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> =>
  object(value) && Object.keys(value).sort().join(",") === [...keys].sort().join(",");
const nonce = () => randomBytes(32).toString("base64url");
const isNonce = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
const mac = (key: Buffer, role: "server" | "client", context: string[]) =>
  createHmac("sha256", key)
    .update(JSON.stringify(["cwb-local-browser-v1", role, ...context]))
    .digest("base64url");
const proofMatches = (value: unknown, proof: string) =>
  isNonce(value) && timingSafeEqual(Buffer.from(value), Buffer.from(proof));
function manualInput(action: unknown, input: unknown): input is Record<string, unknown> {
  if (!object(input)) return false;
  if (action === "human") {
    const keys =
      input.action === "open"
        ? ["action", "agentId", "sessionId", "expectedRevision"]
        : input.action === "close"
          ? [
              "action",
              "agentId",
              "sessionId",
              "requestId",
              "expectedRevision",
              ...["handoff", "details", "targetConversationId", "previousTarget"].filter(
                (key) => input[key] !== undefined,
              ),
            ]
          : input.action === "inspect"
            ? ["action", "agentId", "sessionId"]
            : [];
    return (
      keys.length > 0 &&
      exact(input, keys) &&
      keys.every(
        (key) =>
          key === "action" ||
          (key === "details"
            ? isBrowserReturnDetails(input[key])
            : key === "handoff" || key === "previousTarget"
              ? typeof input[key] === "boolean"
              : key === "expectedRevision"
                ? Number.isSafeInteger(input[key]) && (input[key] as number) >= 0
                : localId(input[key])),
      )
    );
  }
  const keys =
    action === "takeover"
      ? [
          "agentId",
          "id",
          "expectedRevision",
          "expectedLeaseId",
          ...(input.cancelRequestId !== undefined ? ["cancelRequestId"] : []),
        ]
      : action === "finish"
        ? [
            "agentId",
            "takeoverId",
            "requestId",
            "expectedRevision",
            ...(input.details !== undefined ? ["details"] : []),
          ]
        : action === "review"
          ? ["agentId", "requestId", "fingerprint"]
          : action === "reconcile"
            ? ["agentId", "operationId"]
            : undefined;
  if (!keys || !exact(input, keys)) return false;
  return keys.every((key) =>
    key === "details"
      ? isBrowserReturnDetails(input[key])
      : key === "expectedRevision"
        ? Number.isSafeInteger(input[key]) && (input[key] as number) >= 1
        : key === "fingerprint"
          ? typeof input[key] === "string" && /^[a-f0-9]{64}$/.test(input[key])
          : localId(input[key]),
  );
}
function wire(
  value: unknown,
  runtimeInstanceId: string,
  hostInstanceId: string,
): value is BrowserIpcMessage | BrowserCommandIpc {
  return (
    (isBrowserIpc(value) || isBrowserCommandIpc(value)) &&
    value.runtimeInstanceId === runtimeInstanceId &&
    (!("hostInstanceId" in value) || value.hostInstanceId === hostInstanceId)
  );
}
export class LocalBrowserChannel extends EventEmitter {
  enabled = false;
  constructor(
    readonly frames: LocalBrowserFrames,
    readonly runtimeInstanceId: string,
    readonly hostInstanceId: string,
    private readonly role: "server" | "client",
  ) {
    super();
    frames.on("disconnect", () => this.emit("disconnect"));
  }
  get connected() {
    return this.frames.connected;
  }
  send(message: BrowserIpcMessage | BrowserCommandIpc, callback: (error: Error | null) => void): boolean {
    if (
      !this.enabled ||
      !wire(message, this.runtimeInstanceId, this.hostInstanceId) ||
      !this.direction(message, this.role)
    ) {
      callback(Error("Invalid local browser message"));
      this.frames.close();
      return false;
    }
    this.frames.send({ type: "local.browser", message }, callback);
    return this.connected;
  }
  private direction(message: BrowserIpcMessage | BrowserCommandIpc, role: "server" | "client"): boolean {
    return (
      role === "server"
        ? ["cwb.browser.hello", "cwb.browser.request", "cwb.browser.command.request"]
        : ["cwb.browser.ready", "cwb.browser.result", "cwb.browser.disconnected", "cwb.browser.command.result"]
    ).includes(message.type);
  }
  receive(message: unknown): boolean {
    if (
      !this.enabled ||
      !wire(message, this.runtimeInstanceId, this.hostInstanceId) ||
      !this.direction(message, this.role === "server" ? "client" : "server")
    ) {
      this.frames.close();
      return false;
    }
    this.emit("message", message);
    return true;
  }
}
const timeout = async <T>(work: Promise<T>, milliseconds: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(Error("Local browser result unknown; inspect original operation")),
          milliseconds,
        );
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
export async function createLocalBrowserEndpoint(options: {
  runtimeInstanceId: string;
  descriptorDirectory: string;
  bind(channel: LocalBrowserChannel, context: LocalBrowserContext): Promise<LocalBrowserBinding>;
}) {
  const resources = await localBrowserResources(options.runtimeInstanceId, options.descriptorDirectory);
  const entries = new Set<{ frames: LocalBrowserFrames; phase: string }>();
  const flights = new Set<Promise<unknown>>();
  let sealed = false,
    active: LocalBrowserFrames | undefined;
  const track = (work: Promise<unknown>) => {
    flights.add(work);
    void work.then(
      () => flights.delete(work),
      () => flights.delete(work),
    );
  };
  const server = createServer((socket) => {
    const frames = new LocalBrowserFrames(socket),
      entry = { frames, phase: "hello" };
    if (sealed || entries.size >= 5) {
      frames.close();
      return;
    }
    entries.add(entry);
    let channel: LocalBrowserChannel | undefined,
      context: string[] | undefined,
      binding: LocalBrowserBinding | undefined;
    let lastRpc = 0,
      detaching = false;
    const rpc = new Set<Promise<unknown>>();
    const deadline = setTimeout(() => {
      if (entry.phase !== "bound") frames.close();
    }, 10000);
    deadline.unref();
    frames.on("disconnect", () => {
      clearTimeout(deadline);
      entries.delete(entry);
      if (active === frames) active = undefined;
    });
    frames.on("frame", (value: unknown) => {
      if (entry.phase === "hello") {
        if (
          !exact(value, ["type", "version", "runtimeInstanceId", "hostInstanceId", "clientNonce"]) ||
          value.type !== "local.hello" ||
          value.version !== 1 ||
          value.runtimeInstanceId !== options.runtimeInstanceId ||
          !localId(value.hostInstanceId) ||
          !isNonce(value.clientNonce)
        ) {
          frames.close();
          return;
        }
        context = [options.runtimeInstanceId, value.hostInstanceId, value.clientNonce, nonce(), nonce()];
        channel = new LocalBrowserChannel(frames, options.runtimeInstanceId, value.hostInstanceId, "server");
        entry.phase = "proof";
        frames.send({
          type: "local.challenge",
          version: 1,
          runtimeInstanceId: context[0],
          hostInstanceId: context[1],
          clientNonce: context[2],
          serverNonce: context[3],
          sessionId: context[4],
          proof: mac(resources.key, "server", context),
        });
        return;
      }
      if (entry.phase === "proof") {
        if (
          !exact(value, ["type", "proof"]) ||
          value.type !== "local.proof" ||
          !proofMatches(value.proof, mac(resources.key, "client", context!))
        ) {
          frames.close();
          return;
        }
        entry.phase = "ready";
        frames.authenticate();
        frames.send({ type: "local.authenticated" });
        return;
      }
      if (entry.phase === "ready") {
        if (!exact(value, ["type"]) || value.type !== "local.ready" || sealed || active) {
          frames.close();
          return;
        }
        active = frames;
        entry.phase = "binding";
        channel!.enabled = true;
        const work = (async () => {
          const result = await options.bind(channel!, {
            runtimeInstanceId: context![0]!,
            hostInstanceId: context![1]!,
            sessionId: context![4]!,
            assertCurrent() {
              if (sealed || active !== frames || !frames.connected || entry.phase !== "binding")
                throw Error("Local browser binding changed before commit");
            },
          });
          if (!localId(result.providerGeneration) || !frames.connected || active !== frames)
            throw Error("Local browser binding not confirmed");
          binding = result;
          entry.phase = "bound";
          clearTimeout(deadline);
          frames.send({
            type: "local.bound",
            runtimeInstanceId: context![0],
            hostInstanceId: context![1],
            sessionId: context![4],
            providerGeneration: result.providerGeneration,
          });
        })().catch(() => frames.close());
        track(work);
        return;
      }
      if (
        exact(value, ["type", "message"]) &&
        value.type === "local.browser" &&
        ["binding", "bound"].includes(entry.phase)
      ) {
        channel!.receive(value.message);
        return;
      }
      if (
        entry.phase !== "bound" ||
        !exact(value, ["type", "id", "action", "input", "sessionId", "providerGeneration"]) ||
        value.type !== "local.rpc" ||
        value.sessionId !== context![4] ||
        value.providerGeneration !== binding!.providerGeneration ||
        !Number.isSafeInteger(value.id) ||
        (value.id as number) <= lastRpc ||
        (value.action === "detach" ? value.input !== null : !manualInput(value.action, value.input))
      ) {
        frames.close();
        return;
      }
      lastRpc = value.id as number;
      const id = lastRpc;
      if (sealed || detaching || rpc.size >= 32) {
        frames.send({
          type: "local.rpc.result",
          id,
          ok: false,
          error: { statusCode: 409, message: "Local browser channel is draining; no new operation was dispatched" },
        });
        return;
      }
      const send = (frame: unknown) =>
        new Promise<void>((resolve, reject) => frames.send(frame, (error) => (error ? reject(error) : resolve())));
      const work = (async () => {
        try {
          let result: unknown;
          if (value.action === "detach") {
            detaching = true;
            await Promise.allSettled([...rpc]);
            await binding!.detach();
            result = { detached: true };
          } else
            result = await binding!.manual(value.action as LocalBrowserAction, value.input as Record<string, unknown>);
          await send({ type: "local.rpc.result", id, ok: true, value: result });
          if (value.action === "detach") frames.close();
        } catch (error) {
          if (value.action === "detach") detaching = false;
          const status =
            object(error) &&
            Number.isInteger(error.statusCode) &&
            (error.statusCode as number) >= 400 &&
            (error.statusCode as number) < 500
              ? error.statusCode
              : undefined;
          await send({
            type: "local.rpc.result",
            id,
            ok: false,
            error: {
              message: status
                ? "Local browser operation was rejected"
                : "Local browser operation outcome unknown; inspect original identity",
              ...(status ? { statusCode: status } : {}),
            },
          }).catch(() => frames.close());
        }
      })();
      rpc.add(work);
      void work.then(
        () => rpc.delete(work),
        () => rpc.delete(work),
      );
      track(work);
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(resources.descriptor.socketPath, () => {
        server.off("error", reject);
        resolve();
      });
    });
    await resources.publish();
  } catch (error) {
    for (const entry of entries) entry.frames.close();
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    await resources.cleanup().catch(() => {});
    resources.key.fill(0);
    throw error;
  }
  const seal = () => {
    sealed = true;
    for (const entry of entries) if (!["binding", "bound"].includes(entry.phase)) entry.frames.close();
  };
  const drain = () =>
    timeout(
      Promise.allSettled([...flights]).then(() => undefined),
      65000,
    );
  let closing: Promise<void> | undefined;
  return {
    descriptorPath: resources.descriptorPath,
    seal,
    drain,
    close() {
      if (closing) return closing;
      seal();
      closing = (async () => {
        await drain();
        await resources.check();
        for (const entry of entries) entry.frames.close();
        if (server.listening)
          await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
        await resources.cleanup();
        resources.key.fill(0);
      })().catch((error) => {
        closing = undefined;
        throw error;
      });
      return closing;
    },
  };
}

export interface LocalBrowserProviderClient {
  readonly providerGeneration: string;
  readonly detached: boolean;
  manual<T>(action: LocalBrowserAction, input: Record<string, unknown>): Promise<T>;
  detach(): Promise<void>;
  onDisconnected(listener: () => void): () => void;
  close(): void;
}
export async function connectLocalBrowserProvider(options: {
  descriptorPath: string;
  expectedRuntimeInstanceId: string;
  hostInstanceId: string;
  prepare(channel: LocalBrowserChannel): void | (() => void) | Promise<void | (() => void)>;
  requestTimeoutMs?: number;
}): Promise<LocalBrowserProviderClient> {
  if (
    !localId(options.hostInstanceId) ||
    !localId(options.expectedRuntimeInstanceId) ||
    (options.requestTimeoutMs !== undefined &&
      (!Number.isInteger(options.requestTimeoutMs) ||
        options.requestTimeoutMs < 1 ||
        options.requestTimeoutMs > 300000))
  )
    throw Error("Invalid local browser client options");
  const privateBinding = readLocalBrowserDescriptor(options.descriptorPath, options.expectedRuntimeInstanceId);
  const socket = createConnection(privateBinding.descriptor.socketPath),
    frames = new LocalBrowserFrames(socket);
  const channel = new LocalBrowserChannel(frames, options.expectedRuntimeInstanceId, options.hostInstanceId, "client");
  let phase = "challenge",
    context: string[] | undefined,
    generation = "",
    nextRpc = 0,
    detached = false,
    dispose: (() => void) | undefined;
  const clientNonce = nonce(),
    listeners = new Set<() => void>();
  const pending = new Map<
    number,
    {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
      action: LocalBrowserAction | "detach";
    }
  >();
  let resolve!: (value: LocalBrowserProviderClient) => void, reject!: (error: Error) => void;
  const ready = new Promise<LocalBrowserProviderClient>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  const deadline = setTimeout(() => frames.close(), 10000);
  deadline.unref();
  const request = (action: LocalBrowserAction | "detach", input: Record<string, unknown> | null): Promise<unknown> => {
    if (phase !== "bound" || !frames.connected || pending.size >= 32)
      return Promise.reject(Error("Local browser channel unavailable; no new request sent"));
    const id = ++nextRpc;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          pending.delete(id);
          reject(Error("Local browser result unknown; inspect original operation"));
        },
        options.requestTimeoutMs ?? (action === "detach" ? 65000 : 30000),
      );
      timer.unref();
      pending.set(id, { resolve, reject, timer, action });
      frames.send(
        { type: "local.rpc", id, action, input, sessionId: context![4], providerGeneration: generation },
        (error) => {
          if (error) frames.close();
        },
      );
    });
  };
  const client: LocalBrowserProviderClient = {
    get providerGeneration() {
      return generation;
    },
    get detached() {
      return detached;
    },
    async manual<T>(action: LocalBrowserAction, input: Record<string, unknown>): Promise<T> {
      if (!manualInput(action, input)) {
        const error = Object.assign(Error("Invalid fixed local browser operation"), { statusCode: 400 });
        throw error;
      }
      return (await request(action, input)) as T;
    },
    async detach() {
      if (detached) return;
      const result = await request("detach", null);
      if (!exact(result, ["detached"]) || result.detached !== true) throw Error("Browser detach result unknown");
      detached = true;
    },
    onDisconnected(listener) {
      listeners.add(listener);
      if (!frames.connected) listener();
      return () => listeners.delete(listener);
    },
    close() {
      frames.close();
    },
  };
  frames.on("disconnect", () => {
    clearTimeout(deadline);
    privateBinding.key.fill(0);
    phase = "closed";
    const cleanup = dispose;
    dispose = undefined;
    try {
      cleanup?.();
    } catch {
      /* Listener disposal is not a browser resource stop proof. */
    }
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(Error("Local browser channel disconnected; original result needs review"));
    }
    pending.clear();
    reject(Error("Local browser binding could not be authenticated or confirmed"));
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        /* Trusted consumer handles its own resource failure. */
      }
    }
  });
  frames.on("frame", (value: unknown) => {
    if (phase === "challenge") {
      if (
        !exact(value, [
          "type",
          "version",
          "runtimeInstanceId",
          "hostInstanceId",
          "clientNonce",
          "serverNonce",
          "sessionId",
          "proof",
        ]) ||
        value.type !== "local.challenge" ||
        value.version !== 1 ||
        value.runtimeInstanceId !== options.expectedRuntimeInstanceId ||
        value.hostInstanceId !== options.hostInstanceId ||
        value.clientNonce !== clientNonce ||
        !isNonce(value.serverNonce) ||
        !isNonce(value.sessionId)
      ) {
        frames.close();
        return;
      }
      context = [
        options.expectedRuntimeInstanceId,
        options.hostInstanceId,
        clientNonce,
        value.serverNonce,
        value.sessionId,
      ];
      if (!proofMatches(value.proof, mac(privateBinding.key, "server", context))) {
        frames.close();
        return;
      }
      try {
        privateBinding.verifySocket();
      } catch {
        frames.close();
        return;
      }
      phase = "authenticated";
      frames.send({ type: "local.proof", proof: mac(privateBinding.key, "client", context) });
      return;
    }
    if (phase === "authenticated") {
      if (!exact(value, ["type"]) || value.type !== "local.authenticated") {
        frames.close();
        return;
      }
      phase = "preparing";
      frames.authenticate();
      channel.enabled = true;
      void Promise.resolve()
        .then(() => options.prepare(channel))
        .then((cleanup) => {
          if (!frames.connected) {
            cleanup?.();
            return;
          }
          dispose = cleanup || undefined;
          phase = "binding";
          frames.send({ type: "local.ready" });
        })
        .catch(() => frames.close());
      return;
    }
    if (exact(value, ["type", "message"]) && value.type === "local.browser" && ["binding", "bound"].includes(phase)) {
      channel.receive(value.message);
      return;
    }
    if (phase === "binding") {
      if (
        !exact(value, ["type", "runtimeInstanceId", "hostInstanceId", "sessionId", "providerGeneration"]) ||
        value.type !== "local.bound" ||
        value.runtimeInstanceId !== options.expectedRuntimeInstanceId ||
        value.hostInstanceId !== options.hostInstanceId ||
        value.sessionId !== context![4] ||
        !localId(value.providerGeneration)
      ) {
        frames.close();
        return;
      }
      try {
        privateBinding.verifySocket();
      } catch {
        frames.close();
        return;
      }
      generation = value.providerGeneration;
      phase = "bound";
      privateBinding.key.fill(0);
      clearTimeout(deadline);
      resolve(client);
      return;
    }
    if (
      phase !== "bound" ||
      !object(value) ||
      value.type !== "local.rpc.result" ||
      !Number.isSafeInteger(value.id) ||
      typeof value.ok !== "boolean" ||
      !exact(value, value.ok ? ["type", "id", "ok", "value"] : ["type", "id", "ok", "error"])
    ) {
      frames.close();
      return;
    }
    const entry = pending.get(value.id as number);
    if (!entry) return;
    pending.delete(value.id as number);
    clearTimeout(entry.timer);
    if (value.ok) {
      if (entry.action === "detach" && exact(value.value, ["detached"]) && value.value.detached === true)
        detached = true;
      entry.resolve(value.value);
    } else {
      if (
        !object(value.error) ||
        typeof value.error.message !== "string" ||
        value.error.message.length > 300 ||
        Object.keys(value.error).some((key) => !["message", "statusCode"].includes(key)) ||
        (value.error.statusCode !== undefined &&
          (!Number.isInteger(value.error.statusCode) ||
            (value.error.statusCode as number) < 400 ||
            (value.error.statusCode as number) >= 500))
      ) {
        frames.close();
        entry.reject(Error("Local browser result unknown"));
        return;
      }
      entry.reject(
        Object.assign(
          Error(value.error.message),
          value.error.statusCode === undefined ? {} : { statusCode: value.error.statusCode },
        ),
      );
    }
  });
  socket.once("connect", () => {
    try {
      privateBinding.verifySocket();
      frames.send({
        type: "local.hello",
        version: 1,
        runtimeInstanceId: options.expectedRuntimeInstanceId,
        hostInstanceId: options.hostInstanceId,
        clientNonce,
      });
    } catch {
      frames.close();
    }
  });
  return ready;
}
