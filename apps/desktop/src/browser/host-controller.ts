import { BrowserCommandController } from "./command-controller.js";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { open } from "node:fs/promises";
import { isAbsolute } from "node:path";
import type {
  BrowserCommandHostPort,
  BrowserCommandRequest,
  BrowserCommandReceipt,
  BrowserControlRequest,
  BrowserHumanRequest,
  BrowserHumanReceipt,
  BrowserControlReceipt,
} from "@cwb/runtime-core";
import { isBrowserControl, isBrowserHuman } from "@cwb/runtime-core";
import type { ViewHostOptions } from "./view-host.js";
import { BrowserViewHost } from "./view-host.js";
import { BrowserHostError } from "./commands.js";

export async function browserExecutable(value: string | undefined): Promise<string | undefined> {
  if (value === undefined) return undefined;
  if (!value || !isAbsolute(value))
    throw new Error("CWB_AGENT_BROWSER_EXECUTABLE 必须为 agent-browser 0.38.2 原生二进制的绝对路径。");
  try {
    const file = await open(value, "r");
    try {
      if (!(await file.stat()).isFile()) throw Error("not a file");
      const bytes = Buffer.alloc(2);
      await file.read(bytes, 0, 2, 0);
      if (bytes.toString() === "#!") throw Error("not a native executable");
    } finally {
      await file.close();
    }
    const output = await new Promise<string>((resolve, reject) =>
      execFile(value, ["--version"], { timeout: 5000, maxBuffer: 4096, windowsHide: true }, (error, stdout) =>
        error ? reject(error) : resolve(stdout.trim()),
      ),
    );
    if (!/^agent-browser 0\.38\.2$/.test(output)) throw Error("unsupported version");
    return value;
  } catch {
    throw new Error("CWB_AGENT_BROWSER_EXECUTABLE 无法运行或版本不受支持；需要原生 agent-browser 0.38.2。");
  }
}
export interface DesktopBrowserHostPort extends BrowserCommandHostPort {
  revoke?(): void;
  bind(runtimeInstanceId: string): void;
  onDisconnected(listener: () => void): () => void;
}
type Page = Pick<
  BrowserViewHost,
  | "generation"
  | "state"
  | "grant"
  | "release"
  | "takeOver"
  | "finishHuman"
  | "close"
  | "run"
  | "listTabs"
  | "createTab"
  | "selectTab"
  | "closeTab"
> &
  Partial<Pick<BrowserViewHost, "canRecover">>;
interface Entry {
  page?: Page;
  generation?: string;
  owner?: BrowserControlRequest["owner"];
  humanSessionId?: string;
}
/** Trusted main-only adapter. No renderer channel can call this object or choose its executable/partition. */
export class BrowserHostController implements DesktopBrowserHostPort {
  readonly instanceId = randomUUID();
  private runtime?: string;
  private sealed = false;
  private switchReserved = false;
  private closing?: Promise<void>;
  private entries = new Map<string, Entry>();
  private actions = new Map<string, { request: BrowserControlRequest; result: Promise<BrowserControlReceipt> }>();
  private humanActions = new Map<string, { request: BrowserHumanRequest; result: Promise<BrowserHumanReceipt> }>();
  private flights = new Map<string, Promise<unknown>>();
  private listeners = new Set<() => void>();
  private readonly commands = new BrowserCommandController({
    validate: (request) => {
      if (
        request.hostInstanceId !== this.instanceId ||
        request.runtimeInstanceId !== this.runtime ||
        this.sealed ||
        this.flights.has(request.agentId)
      )
        throw new BrowserHostError("浏览器宿主或控制状态已变化。");
      const entry = this.entries.get(request.agentId);
      if (
        !entry?.page ||
        !entry.owner ||
        entry.owner.leaseId !== request.owner.leaseId ||
        entry.owner.executionId !== request.owner.executionId ||
        entry.owner.conversationId !== request.owner.conversationId ||
        entry.owner.attempt !== request.owner.attempt ||
        entry.generation !== request.generation ||
        (entry.page.state !== "agent" && !entry.page.canRecover?.(request.command))
      )
        throw new BrowserHostError("浏览器操作不属于当前占用。");
    },
    page: (request) => ({
      state: this.entries.get(request.agentId)!.page!.canRecover?.(request.command)
        ? "agent"
        : this.entries.get(request.agentId)!.page!.state,
      run: () => this.runPageCommand(request),
    }),
  });
  private async runPageCommand(
    request: BrowserCommandRequest,
  ): Promise<import("./agent-browser-driver.js").BrowserResult> {
    const entry = this.entries.get(request.agentId)!;
    const page = entry.page!;
    const command = request.command;
    if (command.kind === "tabs_list") return { generation: request.generation, data: page.listTabs() };
    if (!["tabs_create", "tabs_select", "tabs_close"].includes(command.kind))
      return page.run(request.generation, command);
    let finish!: () => void;
    const flight = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.flights.set(request.agentId, flight);
    this.changing(request.agentId);
    try {
      if (command.kind === "tabs_create") await page.createTab(command.url);
      else if (command.kind === "tabs_select") await page.selectTab(command.tabId);
      else if (command.kind === "tabs_close") await page.closeTab(command.tabId);
      if (
        this.sealed ||
        this.runtime !== request.runtimeInstanceId ||
        this.entries.get(request.agentId) !== entry ||
        entry.owner?.leaseId !== request.owner.leaseId ||
        entry.owner.executionId !== request.owner.executionId ||
        entry.owner.conversationId !== request.owner.conversationId ||
        entry.owner.attempt !== request.owner.attempt ||
        entry.generation !== request.generation
      )
        throw new BrowserHostError("标签切换期间占用已失效。", "unknown");
      const nextGeneration = page.generation;
      entry.generation = nextGeneration;
      return { generation: request.generation, nextGeneration, data: page.listTabs() };
    } catch (error) {
      // A partial native transition must never leave an untracked page automatable.
      await page.release().catch(() => undefined);
      throw new BrowserHostError(error instanceof Error ? error.message : "标签切换未确认。", "unknown");
    } finally {
      if (this.flights.get(request.agentId) === flight) this.flights.delete(request.agentId);
      finish();
    }
  }
  runCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    return this.commands.run(request);
  }
  inspectCommand(request: BrowserCommandRequest): Promise<BrowserCommandReceipt> {
    if (request.hostInstanceId !== this.instanceId || request.runtimeInstanceId !== this.runtime)
      throw new BrowserHostError("浏览器宿主不匹配。");
    return Promise.resolve(this.commands.inspect(request));
  }
  private transitions = new Set<(agentId: string) => void>();
  onTransition(listener: (agentId: string) => void): () => void {
    this.transitions.add(listener);
    return () => this.transitions.delete(listener);
  }
  page(agentId: string): BrowserViewHost | undefined {
    return this.entries.get(agentId)?.page as BrowserViewHost | undefined;
  }
  private changing(agentId: string): void {
    for (const listener of this.transitions) {
      try {
        listener(agentId);
      } catch {
        console.error("Browser presentation observer failed; control remains sealed.");
      }
    }
  }
  constructor(
    private readonly options: {
      executable: string;
      parent: ViewHostOptions["parent"];
      profileScope?: string;
      create?: (options: ViewHostOptions) => Promise<Page>;
    },
  ) {}
  reserveSwitch(reserved: boolean) {
    this.switchReserved = reserved;
  }
  switchOccupants() {
    return [...this.entries]
      .filter(([id, entry]) => entry.owner || entry.humanSessionId || this.flights.has(id))
      .map(([agentId, entry]) => ({ agentId, conversationId: entry.owner?.conversationId }));
  }
  bind(runtimeInstanceId: string): void {
    if (this.runtime && this.runtime !== runtimeInstanceId) throw new BrowserHostError("浏览器已绑定另一服务实例。");
    this.runtime = runtimeInstanceId;
  }
  onDisconnected(listener: () => void): () => void {
    this.listeners.add(listener);
    if (this.sealed) listener();
    return () => this.listeners.delete(listener);
  }
  /** Main-only surface loss: fence automation even when the child/pipe is still alive. */
  revoke(): void {
    if (this.sealed) return;
    // Conservative host-wide failure: old leases never become valid through an unrelated new view.
    this.sealed = true;
    for (const listener of this.listeners) listener();
    void this.close().catch(() => undefined); // Explicit close keeps/report failures and may be retried.
  }
  human(request: BrowserHumanRequest, inspect: boolean): Promise<BrowserHumanReceipt> {
    if (
      !isBrowserHuman(request) ||
      request.hostInstanceId !== this.instanceId ||
      request.runtimeInstanceId !== this.runtime
    )
      throw new BrowserHostError("手动浏览宿主或服务实例不匹配。");
    const old = this.humanActions.get(request.id);
    if (old) {
      if (JSON.stringify(old.request) !== JSON.stringify(request)) throw new BrowserHostError("手动浏览动作身份冲突。");
      return old.result;
    }
    if (inspect) return Promise.resolve({ ...request, state: "unknown" });
    if (this.sealed || this.flights.has(request.agentId) || this.flights.size >= 32 || this.humanActions.size >= 10000)
      throw new BrowserHostError("手动浏览宿主已封闭、正忙或达到上限。");
    this.changing(request.agentId);
    const identity = structuredClone(request);
    const result = Promise.resolve()
      .then(() => this.applyHuman(identity))
      .catch(() => ({ ...identity, state: "unknown" as const }));
    this.humanActions.set(identity.id, { request: identity, result });
    this.flights.set(identity.agentId, result);
    void result.finally(() => {
      if (this.flights.get(identity.agentId) === result) this.flights.delete(identity.agentId);
    });
    return result;
  }
  private async applyHuman(request: BrowserHumanRequest): Promise<BrowserHumanReceipt> {
    let entry = this.entries.get(request.agentId);
    if (request.kind === "open") {
      if (this.sealed || this.switchReserved || entry?.owner || entry?.humanSessionId)
        return { ...request, state: "not-applied" };
      if (!entry) this.entries.set(request.agentId, (entry = {}));
      entry.humanSessionId = request.sessionId; // Reserve before native IO, including partial creation.
      if (!entry.page)
        entry.page = await (this.options.create ?? BrowserViewHost.create.bind(BrowserViewHost))({
          agentId: request.agentId,
          profileScope: this.options.profileScope,
          parent: this.options.parent,
          bounds: { x: 0, y: 0, width: 800, height: 600 },
          hidden: true,
          manual: true,
          driver: { executable: this.options.executable },
          onGone: () => this.revoke(),
          onPageChanging: () => this.changing(request.agentId),
        });
      else await entry.page.takeOver();
    } else {
      if (!entry?.page || entry.owner || entry.humanSessionId !== request.sessionId)
        return { ...request, state: "not-applied" };
      await entry.page.finishHuman(); // Strict fencing; keep the document for the next explicit lease/manual session.
      entry.humanSessionId = undefined;
    }
    return { ...request, state: this.sealed ? "unknown" : "applied" };
  }
  grant(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.perform(request, "grant");
  }
  fence(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.perform(request, "fence");
  }
  finish(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    return this.perform(request, "finish");
  }
  async inspect(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    this.validate(request);
    const old = this.actions.get(request.id);
    if (!old) return { ...request, state: "unknown" };
    if (JSON.stringify(old.request) !== JSON.stringify(request)) throw new BrowserHostError("浏览器动作身份冲突。");
    return old.result;
  }
  private validate(request: BrowserControlRequest): void {
    if (
      !isBrowserControl(request) ||
      request.hostInstanceId !== this.instanceId ||
      request.runtimeInstanceId !== this.runtime
    )
      throw new BrowserHostError("浏览器宿主或服务实例不匹配。");
  }
  private perform(
    request: BrowserControlRequest,
    method: "grant" | "fence" | "finish",
  ): Promise<BrowserControlReceipt> {
    this.validate(request);
    if (!(
      (method === "grant" && request.kind === "grant") ||
      (method === "finish" && request.kind === "finish") ||
      (method === "fence" && ["takeover", "release", "park"].includes(request.kind))
    ))
      throw new BrowserHostError("浏览器控制方法不匹配。");
    const old = this.actions.get(request.id);
    if (old) {
      if (JSON.stringify(old.request) !== JSON.stringify(request)) throw new BrowserHostError("浏览器动作身份冲突。");
      return old.result;
    }
    if (this.sealed) throw new BrowserHostError("浏览器宿主已封闭。");
    if (this.flights.has(request.agentId) || this.flights.size >= 32 || this.actions.size >= 10000)
      throw new BrowserHostError("浏览器控制正忙或达到上限。");
    this.changing(request.agentId); // Seal visible human input synchronously, before any asynchronous control transition.
    // Clone the whitelisted DTO: the caller cannot mutate an in-flight identity.
    const identity: BrowserControlRequest = structuredClone(request);
    const result = Promise.resolve()
      .then(() => this.apply(identity))
      .catch(() => ({ ...identity, state: "unknown" as const }));
    this.actions.set(identity.id, { request: identity, result });
    this.flights.set(identity.agentId, result);
    void result.finally(() => {
      if (this.flights.get(identity.agentId) === result) this.flights.delete(identity.agentId);
    });
    return result;
  }
  private async apply(request: BrowserControlRequest): Promise<BrowserControlReceipt> {
    let entry = this.entries.get(request.agentId);
    if (request.kind === "grant") {
      if (entry?.owner || entry?.humanSessionId || this.sealed || this.switchReserved)
        return { ...request, state: "not-applied" };
      if (!entry) {
        entry = {};
        this.entries.set(request.agentId, entry);
      }
      // Register the Agent before create: a partial-start handle is still reachable through closeOwned.
      if (!entry.page)
        entry.page = await (this.options.create ?? BrowserViewHost.create.bind(BrowserViewHost))({
          agentId: request.agentId,
          profileScope: this.options.profileScope,
          parent: this.options.parent,
          bounds: { x: 0, y: 0, width: 800, height: 600 },
          hidden: true,
          driver: { executable: this.options.executable },
          onGone: () => this.revoke(),
          onPageChanging: () => this.changing(request.agentId),
        });
      else await entry.page.grant();
      if (this.sealed) {
        await entry.page.release();
        return { ...request, state: "unknown" };
      }
      entry.generation = entry.page.generation;
      entry.owner = request.owner;
      return { ...request, state: "applied", generation: entry.generation };
    }
    if (
      !entry?.page ||
      !entry.owner ||
      JSON.stringify(entry.owner) !== JSON.stringify(request.owner) ||
      request.generation !== entry.generation
    )
      return { ...request, state: "not-applied" };
    if (request.kind === "takeover") {
      // The control flight excludes new commands while the current operation settles.
      await this.commands.drain(request.agentId);
      await entry.page.takeOver();
    } else if (request.kind === "release") {
      await entry.page.release();
      entry.owner = undefined;
    } else if (request.kind === "park") {
      await entry.page.release(); // Strictly fence and drain, retaining the original document/owner for explicit human review.
    } else {
      await entry.page.finishHuman();
      entry.owner = undefined;
    }
    return { ...request, state: this.sealed ? "unknown" : "applied" };
  }
  close(): Promise<void> {
    for (const agentId of this.entries.keys()) this.changing(agentId);
    this.sealed = true; // Synchronous: nothing accepted after shutdown begins.
    return (this.closing ??= this.closeAll().finally(() => {
      this.closing = undefined;
    }));
  }
  private async closeAll(): Promise<void> {
    // Fence every already-existing page synchronously, before waiting for another Agent's slow grant.
    const cleanup = [...this.entries].map(async ([agentId, entry]) => {
      const page = entry.page;
      const closing = page?.close();
      const pending = await Promise.allSettled([closing, this.flights.get(agentId)]);
      const failures = pending
        .filter((result): result is PromiseRejectedResult => result.status === "rejected")
        .map((result) => result.reason);
      if (failures.length) throw new AggregateError(failures, "浏览器控制收尾未确认。");
      if (entry.page && entry.page !== page) await entry.page.close(); // A previously accepted create resolved after seal.
      await BrowserViewHost.closeOwned(agentId, this.options.profileScope);
      this.entries.delete(agentId);
    });
    const results = await Promise.allSettled([...cleanup, ...this.flights.values()]);
    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map((result) => result.reason);
    if (errors.length) throw new AggregateError(errors, "浏览器宿主资源尚未确认关闭。");
  }
}
