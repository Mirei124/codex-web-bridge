import { EventEmitter } from "node:events";
import type { DesktopState, OwnedServerState, OwnedServerCommand, OwnedServerReceipt } from "@cwb/desktop-contracts";
import type { RuntimeHost } from "./runtime-host.js";
export interface RuntimeGeneration {
  host: RuntimeHost;
  closePresentation(): Promise<void>;
  invalidatePresentation(): void;
}
const conflict = (message: string) => Object.assign(Error(message), { statusCode: 409 });
/** Stable main-only facade. Provider objects and in-flight calls always belong to one captured generation. */
export class RuntimeSession {
  readonly facade: RuntimeHost;
  private readonly events = new EventEmitter();
  private current?: RuntimeGeneration;
  private unsubscribe?: () => void;
  private epoch = 0;
  private phase?: "starting" | "stopping" | "stopped" | "failed";
  private message?: string;
  private starting?: Promise<void>;
  private stopping?: Promise<void>;
  private closed = false;
  constructor(
    private readonly ownership: "owned" | "attached",
    private readonly create: () => Promise<RuntimeGeneration>,
  ) {
    this.phase = "starting";
    this.facade = new Proxy(this.events, {
      get: (target, key) => {
        if (key === "then") return undefined;
        if (key === "state") return () => this.state();
        if (key === "start") return () => this.start();
        if (key === "stop") return () => this.stop();
        if (key === "detachRemotesAndStop") return () => this.stop(true);
        if (Reflect.has(target, key)) {
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        }
        if (typeof key !== "string") return;
        return (...args: unknown[]) => this.invoke(key, args);
      },
    }) as unknown as RuntimeHost;
  }
  currentHost(): RuntimeHost | undefined {
    return this.current?.host;
  }
  state(): DesktopState {
    const source = this.current?.host.state() ?? { status: "starting" as const };
    return {
      ...source,
      ownership: this.ownership,
      ...(this.phase
        ? {
            status: this.phase,
            browserControl: "readonly" as const,
            message: this.message,
            ...(this.phase === "stopped"
              ? { serviceOnline: false, remoteRecoveryOnly: false, instanceId: undefined }
              : {}),
          }
        : {}),
    };
  }
  private changed() {
    this.events.emit("state", this.state());
  }
  private invoke(key: string, args: unknown[]) {
    const generation = this.current,
      epoch = this.epoch;
    const recovery = [
      "snapshot",
      "remoteHosts",
      "remoteHostState",
      "remoteDeviceHistory",
      "previewRemoteStop",
      "reviewRemoteStop",
      "remoteHostOperations",
      "connectRemoteHost",
      "disconnectRemoteHost",
      "remoteRuntimeOperations",
      "remoteSnapshot",
      "stopRemoteHost",
    ];
    const special = key === "disconnectWithUnconfirmedBrowserDetach" && this.ownership === "attached";
    if (
      !generation ||
      (!special &&
        this.phase &&
        !(
          this.phase === "failed" &&
          generation.host.state().remoteRecoveryOnly &&
          generation.host.state().serviceOnline &&
          recovery.includes(key)
        ))
    )
      return Promise.reject(conflict("本机服务未就绪或正在停止，请在本机管理中核对。"));
    const method = (generation.host as unknown as Record<string, unknown>)[key];
    if (typeof method !== "function") return Promise.reject(conflict("不支持的固定本机操作。"));
    let result: unknown;
    try {
      result = method.apply(generation.host, args);
    } catch (error) {
      return Promise.reject(error);
    }
    return Promise.resolve(result).then((value) => {
      if (epoch !== this.epoch || generation !== this.current)
        throw Error("原本机服务代次已结束，结果需核对；不会在新实例重放。");
      return value;
    });
  }
  private readonly commands = new Map<string, OwnedServerReceipt>();
  ownedState(): OwnedServerState {
    return { revision: this.epoch, desktop: this.state() };
  }
  ownedReceipt(requestId: unknown): OwnedServerReceipt | null {
    if (
      typeof requestId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId)
    )
      throw Object.assign(Error("本机操作ID无效。"), { statusCode: 400 });
    const receipt = this.commands.get(requestId);
    return receipt ? structuredClone(receipt) : null;
  }
  ownedCommand(input: unknown): OwnedServerReceipt {
    if (
      !input ||
      typeof input !== "object" ||
      Array.isArray(input) ||
      Object.keys(input).sort().join(",") !== "action,expectedRevision,requestId"
    )
      throw Object.assign(Error("本机生命周期参数无效。"), { statusCode: 400 });
    const command = { ...(input as OwnedServerCommand) };
    this.ownedReceipt(command.requestId);
    if (
      !Number.isSafeInteger(command.expectedRevision) ||
      command.expectedRevision < 0 ||
      !["start", "stop"].includes(command.action)
    )
      throw Object.assign(Error("本机生命周期参数无效。"), { statusCode: 400 });
    if (this.ownership !== "owned") throw conflict("附着客户端不能停止或重启独立Server；请使用显式独立服务管理。");
    if (this.commands.has(command.requestId)) throw conflict("原操作已存在，请只读核对，不重复执行。");
    if (command.expectedRevision !== this.epoch) throw conflict("本机服务代次已变化，请刷新状态后再操作。");
    if (this.starting || this.stopping) throw conflict("本机生命周期操作仍在进行，请只读核对。");
    if (command.action === "start" && this.current && !this.closed)
      throw conflict("原服务尚未确认关闭，不能重复启动。");
    const receipt: OwnedServerReceipt = { ...command, state: "sending" };
    this.commands.set(command.requestId, receipt);
    const task = command.action === "start" ? this.start() : this.stop();
    void task
      .then(
        () => {
          this.commands.set(command.requestId, { ...command, state: "confirmed", result: this.ownedState() });
        },
        (error) => {
          this.commands.set(command.requestId, {
            ...command,
            state: "unknown",
            result: this.ownedState(),
            message: error instanceof Error ? error.message : "本机生命周期结果未确认，请核对原状态。",
          });
        },
      )
      .finally(() => {
        while (this.commands.size > 200) {
          const first = this.commands.keys().next().value!;
          if (this.commands.get(first)?.state === "sending") break;
          this.commands.delete(first);
        }
      });
    return structuredClone(receipt);
  }
  private failed(error: unknown): unknown {
    this.phase = "failed";
    this.message = error instanceof Error ? error.message : "本机生命周期未确认。";
    try {
      this.changed();
    } catch (notification) {
      return new AggregateError([error, notification], "本机生命周期及状态广播未确认。");
    }
    return error;
  }
  start(): Promise<void> {
    if (this.phase === "stopping" || (this.closed && this.ownership === "attached"))
      return Promise.reject(conflict("当前客户端不能重新启动此服务。"));
    if (this.starting) return this.starting;
    if (this.current && !this.closed) return Promise.reject(conflict("原服务尚未确认关闭，不能启动第二个实例。"));
    let resolve!: () => void, reject!: (error: unknown) => void;
    const flight = new Promise<void>((done, failed) => {
      resolve = done;
      reject = failed;
    });
    this.starting = flight;
    this.closed = false;
    this.phase = "starting";
    this.message = undefined;
    const epoch = ++this.epoch;
    void (async () => {
      try {
        this.changed();
        if (epoch !== this.epoch) {
          resolve();
          return;
        }
        const generation = await this.create();
        this.current = generation;
        if (epoch !== this.epoch) {
          resolve();
          return;
        }
        const state = () => {
          if (this.current === generation && !this.phase) this.changed();
        };
        const event = (value: unknown) => {
          if (this.current === generation && !this.phase) this.events.emit("runtime-event", value);
        };
        generation.host.on("state", state);
        generation.host.on("runtime-event", event);
        this.unsubscribe = () => {
          generation.host.off("state", state);
          generation.host.off("runtime-event", event);
        };
        await generation.host.start();
        if (epoch === this.epoch) {
          this.phase = undefined;
          this.changed();
        }
        resolve();
      } catch (error) {
        reject(epoch === this.epoch ? this.failed(error) : error);
      } finally {
        if (this.starting === flight) this.starting = undefined;
      }
    })();
    return flight;
  }
  stop(detachRemotes = false): Promise<void> {
    if (this.stopping) return this.stopping;
    if (this.closed) return Promise.resolve();
    let resolve!: () => void, reject!: (error: unknown) => void;
    const flight = new Promise<void>((done, failed) => {
      resolve = done;
      reject = failed;
    });
    this.stopping = flight;
    const starting = this.starting;
    this.epoch++;
    this.phase = "stopping";
    this.message = undefined;
    void (async () => {
      try {
        this.changed();
        this.current?.invalidatePresentation();
        await starting?.catch(() => {});
        const generation = this.current;
        if (generation) {
          if (detachRemotes) await generation.host.detachRemotesAndStop();
          else await generation.host.stop();
          await generation.closePresentation();
        }
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        this.closed = true;
        this.phase = "stopped";
        this.changed();
        resolve();
      } catch (error) {
        reject(this.failed(error));
      } finally {
        if (this.stopping === flight) this.stopping = undefined;
      }
    })();
    return flight;
  }
}
