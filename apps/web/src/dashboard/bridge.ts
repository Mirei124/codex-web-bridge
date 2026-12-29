import { isNativeSessionBridgeInput, nativeSessionReadOnly } from "@cwb/runtime-core";
import {
  workbenchOperations,
  type DesktopBridgeWire,
  type DesktopResult,
  type DesktopState,
  type RuntimeSnapshot,
} from "@cwb/desktop-contracts";
import { isKnowledgeHistoryRead, isKnowledgeHistoryRequest, type RuntimeEventEnvelope } from "@cwb/runtime-core";
const sourceReadOperations = new Set<string>([
  workbenchOperations.primarySourceList,
  workbenchOperations.remoteDirectoryList,
  workbenchOperations.remoteEngineSources,
  workbenchOperations.engineConfigurations,
  workbenchOperations.remoteEngineConfigurations,
  workbenchOperations.skillResources,
  workbenchOperations.mcpResources,
  workbenchOperations.nativeResourceDiscovery,
  workbenchOperations.remoteSkills,
  workbenchOperations.remoteMcp,
  workbenchOperations.remoteNativeResourceDiscovery,
  workbenchOperations.cronSnapshot,
  workbenchOperations.remoteCronSnapshot,
  workbenchOperations.remoteHosts,
  workbenchOperations.workbenchPreferences,
  workbenchOperations.remoteWorkbenchPreferences,
  workbenchOperations.groupSidebar,
  workbenchOperations.groupProfile,
  workbenchOperations.groupImageThumbnail,
  workbenchOperations.projects,
  workbenchOperations.project,
  workbenchOperations.projectOperation,
  workbenchOperations.remoteProjects,
  workbenchOperations.remoteProject,
  workbenchOperations.remoteProjectOperation,
  workbenchOperations.state,
  workbenchOperations.snapshot,
  workbenchOperations.remoteSnapshot,
  workbenchOperations.workspaceScope,
  workbenchOperations.workspaceEvents,
  workbenchOperations.workspaceTree,
  workbenchOperations.workspaceSearchPaths,
  workbenchOperations.searchFirstConversationPaths,
  workbenchOperations.workspaceFile,
  workbenchOperations.workspaceGitStatus,
  workbenchOperations.workspaceGitHistory,
  workbenchOperations.workspaceGitCommit,
  workbenchOperations.workspaceGitDiff,
  workbenchOperations.knowledgeList,
  workbenchOperations.knowledgeDocument,
  workbenchOperations.remoteKnowledgeList,
  workbenchOperations.remoteKnowledgeDocument,
  workbenchOperations.remoteKnowledgeHistory,
]);

function isReadOperation(operation: string, input: unknown) {
  return (
    sourceReadOperations.has(operation) ||
    (operation === workbenchOperations.nativeSession &&
      isNativeSessionBridgeInput(input) &&
      (!("request" in input) || nativeSessionReadOnly(input.request))) ||
    (operation === workbenchOperations.knowledgeHistory &&
      isKnowledgeHistoryRequest(input) &&
      isKnowledgeHistoryRead(input))
  );
}

/** Browser credentials are a session cookie and ephemeral CSRF only, never Server credentials. */
export class DashboardTransport {
  private csrfToken: string;
  private closed = false;
  private logoutRequest?: Promise<void>;
  private logoutUnauthorized = false;
  private controllers = new Set<AbortController>();
  private source?: EventSource;
  private checkingStream = false;
  private reconnect?: ReturnType<typeof setTimeout>;
  private runtime = new Set<(event: RuntimeEventEnvelope) => void>();
  private states = new Set<(state: DesktopState) => void>();
  private sequence = 0;
  private minimumSnapshot = 0;
  private latest: DesktopState = { status: "starting", ownership: "attached" };
  readonly wire: DesktopBridgeWire;
  constructor(
    csrfToken: string,
    private readonly expired: (reason: "expired" | "logout") => void,
  ) {
    this.csrfToken = csrfToken;
    const methods = Object.fromEntries(
      Object.entries(workbenchOperations).map(([name, operation]) => [
        name,
        (input?: unknown) => this.rpc(operation, input),
      ]),
    ) as Pick<DesktopBridgeWire, keyof typeof workbenchOperations>;
    this.wire = {
      ...methods,
      requestQuit: async () => {
        try {
          await this.logout();
          return { ok: true, value: undefined };
        } catch {
          return { ok: false, message: "退出登录未确认，请重试；主 Server 任务仍可能继续。" };
        }
      },
      snapshot: () => this.snapshot(),
      onRuntimeEvent: (fn) => {
        this.runtime.add(fn);
        this.ensureEvents();
        return () => {
          this.runtime.delete(fn);
        };
      },
      onState: (fn) => {
        this.states.add(fn);
        this.ensureEvents();
        return () => {
          this.states.delete(fn);
        };
      },
    };
  }
  private state(state: DesktopState) {
    this.latest = state;
    for (const fn of this.states) fn(state);
  }
  private endSession(reason: "expired" | "logout") {
    if (this.closed) return;
    this.close();
    this.expired(reason);
  }
  expire() {
    // The gateway invalidates the session and closes its event stream before
    // the explicit logout acknowledgement can arrive. Wait for that response.
    if (this.logoutRequest) this.logoutUnauthorized = true;
    else this.endSession("expired");
  }
  private async request(
    path: string,
    init?: RequestInit,
  ): Promise<{ status: number; ok: boolean; json(): Promise<unknown> }> {
    if (this.closed) throw Error("Dashboard session closed");
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 30000);
    this.controllers.add(controller);
    try {
      const response = await fetch(path, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
      });
      const value: unknown = response.ok ? await response.json() : undefined;
      return { status: response.status, ok: response.ok, json: async () => value };
    } finally {
      clearTimeout(timer);
      this.controllers.delete(controller);
    }
  }
  private async rpc(operation: string, input?: unknown): Promise<DesktopResult<unknown>> {
    try {
      const path =
        operation === workbenchOperations.setupAgent ||
        operation === workbenchOperations.uploadConversationImage ||
        operation === workbenchOperations.uploadGroupImage
          ? `/api/rpc/${operation}`
          : "/api/rpc";
      const response = await this.request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CWB-CSRF": this.csrfToken },
        body: JSON.stringify({ operation, ...(input === undefined ? {} : { input }) }),
      });
      if (response.status === 401) {
        this.expire();
        return { ok: false, statusCode: 401, message: "登录已过期，请重新登录。" };
      }
      if (!response.ok)
        return {
          ok: false,
          ...(response.status < 500 ? { statusCode: response.status } : {}),
          message: isReadOperation(operation, input)
            ? "无法完成读取，请检查连接并重试。"
            : response.status >= 500
              ? "原操作结果未知，请只读核对；不会自动重发。"
              : "Dashboard 请求未完成，请核对状态。",
        };
      const value: unknown = await response.json();
      if (!value || typeof value !== "object" || !("ok" in value) || typeof value.ok !== "boolean")
        throw Error("Invalid operation response");
      return value as DesktopResult<unknown>;
    } catch {
      return {
        ok: false,
        message: isReadOperation(operation, input)
          ? "无法完成读取，请检查连接并重试。"
          : "原操作结果未知，请只读核对；不会自动重发。",
      };
    }
  }
  private async snapshot(): Promise<DesktopResult<RuntimeSnapshot>> {
    // A reset can race a snapshot already in flight. Only this read may be repeated;
    // never hand WorkbenchClient a pre-reset snapshot after its refresh was coalesced.
    for (let attempt = 0; attempt < 3; attempt++) {
      const result = await this.rpc("snapshot");
      if (!result.ok) return result;
      const snapshot = result.value as RuntimeSnapshot;
      if (Number.isSafeInteger(snapshot?.sequence) && snapshot.sequence >= this.minimumSnapshot)
        return { ok: true, value: snapshot };
    }
    return { ok: false, message: "事件快照仍需重新核对，请刷新工作区。" };
  }
  private ensureEvents() {
    if (this.closed || this.source || this.reconnect || this.checkingStream) return;
    this.openEvents();
  }
  private openEvents() {
    if (this.closed) return;
    const source = new EventSource(`/api/events?after=${this.sequence}`);
    this.source = source;
    source.addEventListener("runtime", (message) => {
      if (this.closed || this.source !== source) return;
      try {
        const value = JSON.parse((message as MessageEvent).data) as RuntimeEventEnvelope;
        if (!Number.isSafeInteger(value.sequence) || value.sequence < 1 || typeof value.event?.type !== "string")
          throw Error();
        if (value.sequence <= this.sequence) return;
        this.sequence = value.sequence;
        for (const fn of this.runtime) fn(value);
      } catch {
        this.streamFailed(source);
      }
    });
    source.addEventListener("reset", (message) => {
      if (this.closed || this.source !== source) return;
      try {
        const value = JSON.parse((message as MessageEvent).data);
        if (!Number.isSafeInteger(value.sequence) || value.sequence < 0) throw Error();
        this.sequence = value.sequence;
        this.minimumSnapshot = value.sequence;
      } catch {
        this.streamFailed(source);
      }
    });
    source.addEventListener("state", (message) => {
      if (this.closed || this.source !== source) return;
      try {
        const value = JSON.parse((message as MessageEvent).data) as DesktopState;
        if (!["starting", "ready", "failed", "stopping"].includes(value.status) || value.ownership !== "attached")
          throw Error();
        this.state(value);
      } catch {
        this.streamFailed(source);
      }
    });
    source.onerror = () => this.streamFailed(source);
  }
  private streamFailed(source: EventSource) {
    if (this.closed || this.source !== source) return;
    source.close();
    this.source = undefined;
    this.checkingStream = true;
    this.state({
      ...this.latest,
      status: "failed",
      message: "Dashboard 事件连接已断开；主 Server 任务可能继续，请等待只读重连核对。",
    });
    void this.request("/api/session")
      .then((response) => {
        if (response.status === 401) this.expire();
      })
      .catch(() => {})
      .finally(() => {
        this.checkingStream = false;
        if (!this.closed)
          this.reconnect = setTimeout(() => {
            this.reconnect = undefined;
            this.openEvents();
          }, 500);
      });
  }
  logout() {
    return (this.logoutRequest ??= this.performLogout().finally(() => {
      this.logoutRequest = undefined;
      this.logoutUnauthorized = false;
    }));
  }
  private async performLogout() {
    try {
      const response = await this.request("/api/logout", { method: "POST", headers: { "X-CWB-CSRF": this.csrfToken } });
      if (!response.ok && response.status !== 401) throw Error("退出登录未确认，请重试。");
      this.endSession(response.status === 401 ? "expired" : "logout");
    } catch (error) {
      if (this.logoutUnauthorized) this.endSession("expired");
      throw error;
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.csrfToken = "";
    this.source?.close();
    this.source = undefined;
    clearTimeout(this.reconnect);
    this.reconnect = undefined;
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
    this.runtime.clear();
    this.states.clear();
  }
}
