import type { DesktopBridge, RemoteTarget } from "@cwb/desktop-contracts";
import type { TraceSource } from "./client";
/** Captured identity is checked before and after IO; an old view cannot adopt a replacement Server. */
export function primaryTraceSource(bridge: DesktopBridge, instanceId: string): TraceSource {
  const check = async () => {
    const state = await bridge.state();
    if (state.status !== "ready" || state.instanceId !== instanceId)
      throw Error("主 Server 连接已变化，请重新打开会话核对。");
  };
  return {
    async read(query) {
      await check();
      const page = await bridge.conversationTraces(query);
      await check();
      return page;
    },
    subscribe(event, refresh) {
      const a = bridge.onRuntimeEvent(event),
        b = bridge.onState(() => refresh());
      return () => {
        a();
        b();
      };
    },
  };
}
export function remoteTraceSource(
  bridge: DesktopBridge,
  target: RemoteTarget,
  current: () => boolean,
  schedule?: <T>(read: () => Promise<T>) => Promise<T>,
): TraceSource {
  const captured = { hostId: target.hostId, instanceId: target.instanceId };
  const check = () => {
    if (!current()) throw Error("原执行设备连接已变化，请重新打开会话核对。");
  };
  return {
    pollMs: 2000,
    async read(query) {
      const perform = async () => {
        check();
        const page = await bridge.remoteConversationTraces({ ...captured, ...query });
        check();
        return page;
      };
      return schedule ? schedule(perform) : perform();
    },
  };
}
