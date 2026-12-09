import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import type { DesktopState } from "@cwb/desktop-contracts";
import type { RuntimeHost } from "./runtime-host.js";
import type { RuntimeSession } from "./runtime-session.js";
import { operationError } from "./operation-errors.js";

export type PrimarySelection = { kind: "owned" } | { kind: "attached"; connection: string; browser?: string };

export function readPrimarySelection(path: string): PrimarySelection {
  try {
    const value = JSON.parse(readFileSync(path, "utf8")) as PrimarySelection;
    if (value?.kind === "owned" && Object.keys(value).length === 1) return value;
    if (
      value?.kind === "attached" &&
      typeof value.connection === "string" &&
      isAbsolute(value.connection) &&
      (value.browser === undefined || (typeof value.browser === "string" && isAbsolute(value.browser))) &&
      Object.keys(value).every((key) => ["kind", "connection", "browser"].includes(key))
    )
      return value;
    throw Error("invalid");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "owned" };
    throw Error("上次选择的主 Server 记录无法读取。请在管理界面重新选择。");
  }
}

export async function savePrimarySelection(path: string, selection: PrimarySelection) {
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, JSON.stringify(selection) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

interface Options {
  owned: RuntimeSession;
  selection: PrimarySelection;
  selectionError?: string;
  createAttached(selection: Extract<PrimarySelection, { kind: "attached" }>): RuntimeSession;
  activatePresentation(host: RuntimeHost, selection: PrimarySelection): Promise<void>;
  deactivatePresentation(host: RuntimeHost): Promise<void>;
  confirmSwitch(): Promise<boolean>;
  clearRenderer(): Promise<void>;
  render(recovery: boolean): Promise<void>;
  save(selection: PrimarySelection): Promise<void>;
}

/** Fixed main-only facade. Operations already sent stay with their captured service. */
export class PrimarySession {
  readonly facade: RuntimeHost;
  private readonly events = new EventEmitter();
  private selected: PrimarySelection;
  private session?: RuntimeSession;
  private unsubscribe?: () => void;
  private changedSource = 0;
  private switching?: Promise<void>;
  private initialError?: string;
  private fenced = false;

  constructor(private readonly options: Options) {
    this.selected = options.selection;
    this.initialError = options.selectionError;
    this.facade = new Proxy(this.events, {
      get: (target, key) => {
        if (key === "then") return undefined;
        if (key === "state") return () => this.state();
        if (key === "start") return () => this.start();
        if (key === "stop") return () => this.stop();
        if (key === "detachRemotesAndStop") return () => this.stop(true);
        if (Reflect.has(target, key)) {
          const method = Reflect.get(target, key);
          return typeof method === "function" ? method.bind(target) : method;
        }
        if (typeof key !== "string") return undefined;
        return async (...args: unknown[]) => {
          const session = this.session;
          const identity = this.changedSource;
          if (!session || this.fenced || this.initialError)
            throw operationError("主 Server 正在切换，请在管理界面核对。", 409);
          const method = (session.facade as unknown as Record<string, unknown>)[key];
          if (typeof method !== "function") throw operationError("不支持的主 Server 操作。", 400);
          const result: unknown = await method.apply(session.facade, args);
          if (session !== this.session || identity !== this.changedSource)
            throw Error("原主 Server 的结果需核对；已发送的操作不会在新服务重放。");
          return result;
        };
      },
    }) as unknown as RuntimeHost;
  }

  state(): DesktopState {
    if (this.session) {
      const state = this.session.state();
      if (this.initialError)
        return { ...state, status: "failed", message: this.initialError, browserControl: "readonly" };
      if (this.fenced) return { ...state, status: "starting", browserControl: "readonly" };
      return state;
    }
    return {
      ownership: this.selected.kind,
      status: this.initialError ? "failed" : "starting",
      message: this.initialError,
    };
  }

  get selection() {
    return this.selected;
  }

  currentHost() {
    return this.session?.currentHost();
  }

  private select(session: RuntimeSession) {
    this.unsubscribe?.();
    this.session = session;
    const state = () => this.events.emit("state", this.state());
    const forward = (event: unknown) => {
      if (!this.fenced) this.events.emit("runtime-event", event);
    };
    session.facade.on("state", state);
    session.facade.on("runtime-event", forward);
    this.unsubscribe = () => {
      session.facade.off("state", state);
      session.facade.off("runtime-event", forward);
    };
    state();
  }

  async start() {
    if (this.initialError) throw Error(this.initialError);
    try {
      await this.startSelection();
    } catch (error) {
      if (this.session?.state().status === "ready") {
        this.initialError = error instanceof Error ? error.message : "主 Server 浏览器绑定失败。";
        this.events.emit("state", this.state());
      }
      throw error;
    }
  }

  private async startSelection() {
    const session = this.selected.kind === "owned" ? this.options.owned : this.options.createAttached(this.selected);
    this.select(session);
    const existing = session.currentHost();
    if (session.state().status === "failed" && existing?.ownedProcessRunning) await existing.retryConnection();
    else if (session.state().status !== "ready") {
      if (session.state().status === "failed") await session.stop();
      await session.start();
    }
    await this.options.activatePresentation(session.currentHost()!, this.selected);
  }

  switch(selection: PrimarySelection, retry = false): Promise<void> {
    if (this.switching) throw operationError("已有主 Server 切换正在进行。", 409);
    const same = JSON.stringify(selection) === JSON.stringify(this.selected) && !this.initialError;
    if (same && !retry && this.state().status === "ready") return Promise.resolve();
    const operation = this.performSwitch(selection).finally(() => {
      this.fenced = false;
      this.events.emit("state", this.state());
      if (this.switching === operation) this.switching = undefined;
    });
    this.switching = operation;
    return operation;
  }

  private async performSwitch(selection: PrimarySelection) {
    if (!(await this.options.confirmSwitch())) return;
    const original = this.session;
    const source = original?.currentHost();
    this.fenced = true;
    this.events.emit("state", this.state());
    if (source) await this.options.deactivatePresentation(source);
    try {
      await this.options.save(selection);
    } catch (error) {
      if (source && original?.state().status === "ready" && !this.initialError) {
        await this.options.activatePresentation(source, this.selected).catch((restoreError: unknown) => {
          this.initialError = restoreError instanceof Error ? restoreError.message : "原主 Server 浏览器恢复失败。";
        });
      }
      throw error;
    }
    if (original && this.selected.kind === "attached") await original.stop();
    this.changedSource++;
    await this.options.clearRenderer();
    this.selected = selection;
    this.initialError = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.session = undefined;
    try {
      await this.startSelection();
    } catch (error) {
      this.initialError = error instanceof Error ? error.message : "主 Server 连接失败。";
    }
    this.fenced = false;
    await this.options.render(this.state().status !== "ready" || !!this.initialError);
  }

  async stop(detachRemotes = false) {
    await this.switching?.catch(() => {});
    const session = this.session;
    if (session && this.selected.kind === "attached") await session.stop();
    await this.options.owned.stop(detachRemotes);
  }
}
