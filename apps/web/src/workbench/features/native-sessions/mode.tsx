import { clearNativeImportReturn, nativeImportReturn } from "./dock-navigation";
import type { Project } from "@cwb/runtime-core";
import type { DevicesClient } from "../devices/client";
import { useEffect, useState, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "../../components/ui/tabs";
import { NativeImport } from "./import";

export function NewConversationMode({
  bridge,
  children,
  active = true,
  initialHost,
  devices,
  initialProject,
}: {
  bridge: DesktopBridge;
  children(active: boolean): ReactNode;
  active?: boolean;
  initialHost?: string;
  devices?: DevicesClient;
  initialProject?: Project;
}) {
  const [restored] = useState(() => nativeImportReturn(bridge, initialHost, initialProject?.id));
  const [mode, setMode] = useState(restored ? "native" : "agent");
  const [visited, setVisited] = useState(!!restored);
  useEffect(() => {
    if (restored) clearNativeImportReturn(bridge, initialHost, initialProject?.id);
  }, [bridge, initialHost, initialProject?.id, restored]);
  return (
    <Tabs
      value={mode}
      onValueChange={(value) => {
        if (value === "native") setVisited(true);
        setMode(value);
      }}
      activationMode="manual"
      className="flex min-w-0 flex-auto flex-col overflow-hidden"
    >
      <div className="shrink-0 px-3 py-2">
        <TabsList aria-label="新会话类型">
          <TabsTrigger value="agent">Agent 会话</TabsTrigger>
          <TabsTrigger value="native">原生会话</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent
        value="agent"
        forceMount
        hidden={mode !== "agent"}
        className="flex flex-auto flex-col overflow-hidden hidden:hidden"
        tabIndex={-1}
      >
        {children(active && mode === "agent")}
      </TabsContent>
      <TabsContent
        value="native"
        forceMount
        hidden={mode !== "native"}
        className="flex flex-auto flex-col overflow-hidden hidden:hidden"
        tabIndex={-1}
      >
        {visited && (
          <NativeImport
            bridge={bridge}
            initialHost={initialHost}
            devices={devices}
            initialProject={initialProject}
            restored={restored}
            active={active && mode === "native"}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}
