import { EventEmitter } from "node:events";
import type { DesktopBridge } from "@cwb/desktop-contracts";
/** Fixed trace endpoints shared by local and remote transports; query encoding stays identical. */
export abstract class TraceApiClient extends EventEmitter {
  protected abstract call<T>(method: string, path: string, body?: unknown): Promise<T>;
  conversationTraces(
    input: Parameters<DesktopBridge["conversationTraces"]>[0],
  ): ReturnType<DesktopBridge["conversationTraces"]> {
    const { conversationId, ...query } = input;
    const params = new URLSearchParams(
      Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return this.call("GET", `/conversations/${encodeURIComponent(conversationId)}/traces?${params}`);
  }
  remoteConversationTraces(
    input: Parameters<DesktopBridge["remoteConversationTraces"]>[0],
  ): ReturnType<DesktopBridge["remoteConversationTraces"]> {
    const { hostId, conversationId, ...query } = input;
    const params = new URLSearchParams(
      Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return this.call(
      "GET",
      `/remote-hosts/${encodeURIComponent(hostId)}/runtime/conversations/${encodeURIComponent(conversationId)}/traces?${params}`,
    );
  }
}
