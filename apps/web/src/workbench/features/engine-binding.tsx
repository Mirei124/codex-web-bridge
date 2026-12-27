import { PanelHeader } from "../components/ui/panel";
import { FormError } from "../components/ui/status";
import { FieldDescription } from "../components/ui/field-description";
import { NativeSelect } from "../components/ui/native-select";
import { Field } from "../components/ui/field";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { errorMessage } from "../client";
import { agentSettingsKey } from "./agent-profile-drafts";

export type BindingDrafts = Map<string, string>;

export interface AgentBinding {
  heading?: string;
  label: string;
  profiles: EngineConfigurationSummary[];
  selected: string;
  saved: string;
  loaded: boolean;
  busy: boolean;
  locked?: boolean;
  error?: string;
  change(value: string): void;
  refresh(): void;
  prepareSave(): () => Promise<void>;
  onManage(): void;
  onEditProfile?(profile: EngineConfigurationSummary): void;
}

export interface PrimaryAgentBindingOptions {
  bridge: DesktopBridge;
  drafts: BindingDrafts;
  onManage: () => void;
  onEditProfile?: (profile: EngineConfigurationSummary) => void;
  onBound: () => void;
}

export function usePrimaryAgentBinding(
  options: PrimaryAgentBindingOptions | undefined,
  agentId: string,
  engine: string,
  source?: string,
): AgentBinding | undefined {
  const { bridge, drafts, onBound } = options ?? {};
  const draftKey = agentSettingsKey(source ?? "local", agentId);
  const [profiles, setProfiles] = useState<EngineConfigurationSummary[]>([]);
  const [selected, setSelected] = useState("");
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [locked, setLocked] = useState(false);
  const generation = useRef(0);
  const read = useCallback(async () => {
    if (!bridge || !drafts) return;
    const current = ++generation.current;
    setLoaded(false);
    setBusy(true);
    setError(undefined);
    try {
      const [values, binding] = await Promise.all([
        bridge.engineConfigurations(),
        bridge.agentEngineConfiguration(agentId),
      ]);
      if (current !== generation.current) return;
      if (binding.agentId !== agentId) throw Error("连接配置回执不属于当前 Agent。");
      const observed = binding.configurationId ?? "";
      setProfiles(values.filter((value) => value.engine === engine));
      setSaved(observed);
      if (drafts.get(draftKey) === observed) drafts.delete(draftKey);
      setSelected(drafts.get(draftKey) ?? observed);
      setLoaded(true);
      setLocked(false);
    } catch (failure) {
      if (current === generation.current) setError(errorMessage(failure, "无法读取连接配置"));
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }, [bridge, drafts, agentId, engine, draftKey]);
  useEffect(() => {
    setLocked(false);
    if (drafts) setSelected(drafts.get(draftKey) ?? "");
    void read();
    return () => {
      generation.current++;
    };
  }, [read, drafts, draftKey]);
  if (!options || !bridge || !drafts) return;
  return {
    label: "此 Agent 使用的配置",
    profiles,
    selected,
    saved,
    loaded,
    busy,
    locked,
    error,
    onManage: options.onManage,
    onEditProfile: options.onEditProfile,
    change(value) {
      setSelected(value);
      if (value === saved) drafts.delete(draftKey);
      else drafts.set(draftKey, value);
    },
    refresh() {
      void read();
      onBound?.();
    },
    prepareSave() {
      const current = generation.current;
      const submitted = selected;
      return async () => {
        if (current !== generation.current) throw Error("执行来源已变化，请重新核对连接配置。");
        setError(undefined);
        try {
          const receipt = await bridge.selectAgentEngineConfiguration({ agentId, configurationId: submitted || null });
          if (receipt.agentId !== agentId || receipt.configurationId !== (submitted || null))
            throw Error("连接配置回执与原请求不符，请重新核对。");
          if (current === generation.current) setSaved(submitted);
          if (drafts.get(draftKey) === submitted) drafts.delete(draftKey);
        } catch (failure) {
          if (current === generation.current) {
            setError(errorMessage(failure, "绑定结果未确认，请重新读取后核对"));
            const status = (failure as { statusCode?: number } | null)?.statusCode;
            if (typeof status !== "number" || status < 400 || status >= 500) setLocked(true);
          }
          throw failure;
        } finally {
          onBound?.();
        }
      };
    },
  };
}

export function EngineBindingFields({ binding, ready }: { binding: AgentBinding; ready: boolean }) {
  const fieldId = useId();
  const { profiles, selected, saved, loaded, busy, locked } = binding;
  const needsConfiguration = loaded && profiles.length === 0 && !saved && !selected;
  const boundProfile = profiles.find((profile) => profile.id === saved);
  return (
    <>
      <PanelHeader>
        <h2>{binding.heading ?? "连接配置"}</h2>
      </PanelHeader>
      {needsConfiguration ? (
        <Field>
          <span>{binding.label}</span>
          <Button type="button" variant="outline" disabled={!ready || busy || locked} onClick={binding.onManage}>
            导入或新建引擎配置
          </Button>
        </Field>
      ) : (
        <Field>
          <Label htmlFor={fieldId}>{binding.label}</Label>
          <NativeSelect
            id={fieldId}
            aria-describedby={`${fieldId}-hint`}
            disabled={!ready || !loaded || busy || locked}
            value={selected}
            onChange={(event) => binding.change(event.target.value)}
          >
            <option value="">未选择</option>
            {selected && !profiles.some((profile) => profile.id === selected) && (
              <option value={selected}>原配置不可用，请重新选择</option>
            )}
            {profiles.map((value) => (
              <option key={value.id} value={value.id}>
                {value.name} · {value.model}
              </option>
            ))}
          </NativeSelect>
          <FieldDescription id={`${fieldId}-hint`}>
            需要显式选择配置后才能执行。变更在下一轮生效；正在执行的任务使用原配置。
          </FieldDescription>
        </Field>
      )}
      {binding.error && <FormError>{binding.error}</FormError>}
      {loaded && !locked && saved === selected && saved && (
        <FieldDescription role="status">已绑定所选配置。</FieldDescription>
      )}
      {binding.onEditProfile && boundProfile && (
        <Button
          type="button"
          variant="outline"
          className="justify-self-start"
          disabled={!ready || !loaded || busy || locked}
          onClick={() => binding.onEditProfile?.(boundProfile)}
        >
          编辑已绑定配置
        </Button>
      )}
    </>
  );
}
