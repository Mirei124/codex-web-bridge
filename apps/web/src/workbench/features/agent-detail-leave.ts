import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

export type AgentDetailDestination = "local-resources" | "device-resources" | "exit";
export type AgentDetailLeave = (destination?: AgentDetailDestination) => boolean;
export type AgentDetailLeaveRef = RefObject<AgentDetailLeave | undefined>;

export function useAgentDetailLeave(
  registration: AgentDetailLeaveRef | undefined,
  resourcesDestination: AgentDetailDestination,
  dirty: () => boolean,
  resourceChanges: () => boolean,
  discardResources: () => void,
) {
  const current = useRef({ dirty, resourceChanges, discardResources });
  current.current = { dirty, resourceChanges, discardResources };
  useLayoutEffect(() => {
    if (!registration) return;
    const allow: AgentDetailLeave = (destination) => {
      const values = current.current;
      if (destination === "exit")
        return !values.dirty() || window.confirm("此 Agent 有未保存的修改。退出后会丢失这些草稿。要继续吗？");
      if (destination === resourcesDestination && values.resourceChanges()) {
        if (!window.confirm("进入资源库会放弃未保存的工具选择。要继续吗？其他标签的草稿会保留。")) return false;
        values.discardResources();
      } else if (values.dirty() && !window.confirm("此 Agent 有未保存的修改。要离开并保留草稿吗？")) return false;
      return true;
    };
    registration.current = allow;
    return () => {
      if (registration.current === allow) registration.current = undefined;
    };
  }, [registration, resourcesDestination]);
  useEffect(() => {
    // The Electron host owns window shutdown and its confirmation lifecycle.
    if (!registration || window.workbench) return;
    const unload = (event: BeforeUnloadEvent) => {
      if (!current.current.dirty()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [registration]);
}
