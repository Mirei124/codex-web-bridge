import { toast } from "../components/ui/sonner";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { useEffect, useId, useMemo, useSyncExternalStore } from "react";

import {
  EngineConfigurationsClient,
  type Engine,
  type EngineConfigurationsBridge,
} from "./engine-configurations/client";
export function useEngineConfigurationsModel({
  bridge: providedBridge,
  client: providedClient,
  active,
  ready,
  onChanged,
  deviceLabel,
  headingLevel = 1,
  nativeDefaults,
  applyNativeDefaults = true,
  authorizeSource,
  onImportSourceChange,
}: {
  nativeDefaults?: import("@cwb/runtime-core").NativeConfigurationDefaults;
  applyNativeDefaults?: boolean;
  authorizeSource?: (input: {
    purpose: import("@cwb/runtime-core").RemoteEngineSourceKind;
    path: string;
  }) => Promise<{ path: string }>;
  onImportSourceChange?: () => void;
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  bridge?: EngineConfigurationsBridge;
  client?: EngineConfigurationsClient;
  active: boolean;
  ready: boolean;
  onChanged: () => void;
}) {
  const client = useMemo(
    () => providedClient ?? new EngineConfigurationsClient(providedBridge!),
    [providedClient, providedBridge],
  );
  client.onChanged = onChanged;
  const prefix = useId(),
    Heading: "h1" | "h2" = headingLevel === 1 ? "h1" : "h2",
    Subheading: "h2" | "h3" = headingLevel === 1 ? "h2" : "h3",
    PreviewHeading: "h3" | "h4" = headingLevel === 1 ? "h3" : "h4",
    ExclusionsHeading: "h4" | "h5" = headingLevel === 1 ? "h4" : "h5";
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const {
    profiles,
    detailId,
    profileRead,
    profileReadError,
    copyAgentId,
    draft,
    tab,
    busy,
    error,
    notice,
    latest,
    confirmDelete,
    uncertain,
    importEngine,
    importPaths,
    authPath,
    preview,
    previewSource,
    authImport,
    importUnknown,
    unknownDelete,
    unknownChecked,
  } = state;
  const bridge = client.bridge;
  const setter =
    <K extends keyof typeof state>(key: K) =>
    (value: (typeof state)[K] | ((current: (typeof state)[K]) => (typeof state)[K])) =>
      client.patch(key, value);
  const setDraft = setter("draft"),
    setTab = setter("tab"),
    setError = setter("error"),
    setNotice = setter("notice"),
    setLatest = setter("latest"),
    setConfirmDelete = setter("confirmDelete"),
    setImportEngineValue = setter("importEngine"),
    setImportPaths = setter("importPaths"),
    setAuthPathValue = setter("authPath"),
    setPreview = setter("preview"),
    setAuthImport = setter("authImport");
  const configPath = importPaths[importEngine];
  const cancelNativePreview = () => {
    if (client.locked()) return;
    onImportSourceChange?.();
    client.cancelNativePreview();
  };
  const setImportEngine = (engine: Engine) => {
    cancelNativePreview();
    setImportEngineValue(engine);
  };
  const setConfigPath = (path: string) => {
    cancelNativePreview();
    setImportPaths((current) => ({ ...current, [importEngine]: path }));
  };
  const setAuthPath = (path: string | undefined) => {
    cancelNativePreview();
    setAuthPathValue(path ?? "");
  };
  useEffect(() => {
    if (applyNativeDefaults && nativeDefaults) client.applyNativeDefaults(nativeDefaults);
  }, [client, nativeDefaults, applyNativeDefaults]);
  const refresh = () => client.refresh(),
    operation = (action: () => Promise<void>) => client.operation(action);
  const change = (field: keyof typeof draft, value: string) => client.change(field, value),
    select = (profile?: EngineConfigurationSummary) => client.select(profile),
    chooseEngine = (engine: Engine) => client.chooseEngine(engine);
  const save = (copyTo?: string, reviewedAgentIds?: readonly string[]) =>
    uncertain
      ? client.checkUnknown()
      : client.save(copyTo, reviewedAgentIds, () => toast.success("已保存，下一轮执行使用新配置。"));
  useEffect(() => {
    if (active && ready) void refresh().catch(() => {});
  }, [active, ready, client]);
  const current = profiles.find((value) => value.id === draft.id);
  const chatgpt = current?.authentication === "chatgpt";
  const locked = busy || client.locked();

  return {
    active,
    ready,
    deviceLabel,
    nativeDefaults,
    authorizeSource,
    client,
    prefix,
    Heading,
    Subheading,
    PreviewHeading,
    ExclusionsHeading,
    profiles,
    detailId,
    profileRead,
    profileReadError,
    copyAgentId,
    draft,
    tab,
    busy,
    error,
    notice,
    latest,
    confirmDelete,
    uncertain,
    importEngine,
    authPath,
    preview,
    previewSource,
    authImport,
    importUnknown,
    unknownDelete,
    unknownChecked,
    bridge,
    setDraft,
    setTab,
    setError,
    setNotice,
    setLatest,
    setConfirmDelete,
    setImportEngine,
    setAuthPath,
    setPreview,
    cancelNativePreview,
    setAuthImport,
    configPath,
    setConfigPath,
    refresh,
    operation,
    change,
    select,
    chooseEngine,
    save,
    current,
    chatgpt,
    locked,
    originInstanceId: locked
      ? (state.importOriginInstanceId ?? state.authImport?.originInstanceId ?? state.writeOriginInstanceId)
      : undefined,
  };
}
