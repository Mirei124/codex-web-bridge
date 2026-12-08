import { useEffect, useMemo, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { useWorkbench } from "./use-workbench";
import { useWorkbenchClients } from "./clients-context";
import { primaryTraceSource } from "./features/traces/sources";

export function useWorkbenchSession(bridge: DesktopBridge) {
  const {
    chromeClient,
    executionPreferencesSources,
    conversationPanes,
    devicesClient,
    preferencesClient,
    quickClient,
    agentSetupClient,
    titlesClient,
    projectClient,
    resourceClient,
    engineConfigurationsClient,
  } = useWorkbenchClients();
  const titlesInstance = useRef<string | undefined>(undefined);
  const { desktop, snapshot, error, refresh, readLatest } = useWorkbench(bridge);
  const traceSource = useMemo(
    () => (desktop.instanceId ? primaryTraceSource(bridge, desktop.instanceId) : undefined),
    [bridge, desktop.instanceId],
  );
  const ready = desktop.status === "ready" && !!snapshot?.healthy && !snapshot.closing;
  useEffect(() => {
    const offState = bridge.onState((state) => {
      chromeClient.connect(state);
      devicesClient.connectPrimary(state);
      executionPreferencesSources.connectPrimary(state);
      conversationPanes.connectPrimary(state);
    });
    const offDevices = devicesClient.subscribe(executionPreferencesSources.sync);
    return () => {
      offState();
      offDevices();
      chromeClient.dispose();
    };
  }, [bridge, devicesClient, executionPreferencesSources, conversationPanes, chromeClient]);
  useEffect(() => {
    chromeClient.connect(desktop);
    devicesClient.connectPrimary(desktop);
    executionPreferencesSources.connectPrimary(desktop);
    conversationPanes.connectPrimary(desktop);
  }, [desktop, devicesClient, executionPreferencesSources, conversationPanes, chromeClient]);
  useEffect(() => projectClient.start(), [projectClient]);
  useEffect(() => resourceClient.start(), [resourceClient]);
  useEffect(() => preferencesClient.connect(desktop), [preferencesClient, desktop]);
  useEffect(() => {
    const refreshDefaults = () => void preferencesClient.refresh();
    const off = bridge.onRuntimeEvent(({ event }) => {
      if (event.type === "agent.created" || event.type === "agent.updated") refreshDefaults();
    });
    window.addEventListener("focus", refreshDefaults);
    return () => {
      off();
      window.removeEventListener("focus", refreshDefaults);
    };
  }, [bridge, preferencesClient]);
  useEffect(() => engineConfigurationsClient.connectSource(desktop), [engineConfigurationsClient, desktop]);
  useEffect(() => {
    quickClient.connect(desktop);
    agentSetupClient.connect(desktop);
    if (desktop.instanceId && titlesInstance.current !== desktop.instanceId) {
      titlesInstance.current = desktop.instanceId;
      titlesClient.reset();
    }
  }, [quickClient, titlesClient, agentSetupClient, desktop]);
  useEffect(() => {
    if (ready) void projectClient.refresh();
  }, [projectClient, ready]);
  return { desktop, snapshot, error, refresh, readLatest, traceSource, ready };
}

export function useAgentBinding(bridge: DesktopBridge, ready: boolean, selectedAgent: string | undefined) {
  const [configurationEpoch, setConfigurationEpoch] = useState(0);
  const [agentBinding, setAgentBinding] = useState<{ agentId: string; configurationId: string | null }>();
  useEffect(() => {
    let active = true;
    setAgentBinding(undefined);
    if (ready && selectedAgent)
      void bridge.agentEngineConfiguration(selectedAgent).then(
        (value) => {
          if (active) setAgentBinding(value);
        },
        () => {},
      );
    return () => {
      active = false;
    };
  }, [bridge, ready, selectedAgent, configurationEpoch]);
  const configurationChanged = () => setConfigurationEpoch((value) => value + 1);
  return { agentBinding, configurationChanged };
}
