import { EventEmitter } from "node:events";
import type { DesktopState } from "@cwb/desktop-contracts";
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
      "remoteState",
      "remoteOperations",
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
