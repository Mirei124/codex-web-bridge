import { FieldDescription } from "../components/ui/field-description";
import { NativeSelect } from "../components/ui/native-select";
import { Field } from "../components/ui/field";
import { useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { EngineConfigurationSummary } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { errorMessage } from "../client";
export type BindingDrafts = Map<string, string>;
export function EngineBinding({
  bridge,
  agentId,
  engine = "codex",
  ready,
  onManage,
  onEditProfile,
  onBound,
  drafts,
}: {
  bridge: DesktopBridge;
  agentId: string;
  engine?: string;
  ready: boolean;
  onManage: () => void;
  onEditProfile?: (profile: EngineConfigurationSummary) => void;
  onBound: () => void;
  drafts: BindingDrafts;
}) {
  const fieldId = useId();
  const [profiles, setProfiles] = useState<EngineConfigurationSummary[]>([]),
    [selected, setSelected] = useState(drafts.get(agentId) ?? ""),
    [saved, setSaved] = useState<string>(),
    [error, setError] = useState<string>(),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const boundProfile = profiles.find((profile) => profile.id === saved);
  const generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    void Promise.all([bridge.engineConfigurations(), bridge.agentEngineConfiguration(agentId)]).then(
      ([values, binding]) => {
        if (current !== generation.current) return;
        setProfiles(values.filter((value) => value.engine === engine));
        setSaved(binding.configurationId ?? "");
        if (drafts.get(agentId) === (binding.configurationId ?? "")) drafts.delete(agentId);
        setSelected(drafts.get(agentId) ?? binding.configurationId ?? "");
        setLoaded(true);
      },
      (failure) => {
        if (current === generation.current) setError(errorMessage(failure, "无法读取连接配置"));
      },
    );
    return () => {
      generation.current++;
    };
  }, [bridge, agentId, engine, reloadToken]);
  return (
    <form
      className="agent-document-editor agent-binding-form"
      aria-label="Agent 连接配置"
      onSubmit={(event) => {
        event.preventDefault();
        const current = generation.current;
        const submitted = selected;
        setBusy(true);
        setError(undefined);
        void bridge
          .selectAgentEngineConfiguration({ agentId, configurationId: submitted || null })
          .then(
            () => {
              onBound();
              if (current !== generation.current) return;
              setSaved(submitted);
              if (drafts.get(agentId) === submitted) drafts.delete(agentId);
            },
            (failure) => {
              onBound();
              if (current === generation.current) setError(errorMessage(failure, "绑定结果未确认，请重新读取后核对"));
            },
          )
          .finally(() => {
            if (current === generation.current) setBusy(false);
          });
      }}
    >
      <h2>连接配置</h2>
      <Field>
        <Label htmlFor={fieldId}>此 Agent 使用的配置</Label>
        <NativeSelect
          id={fieldId}
          aria-describedby={`${fieldId}-hint`}
          disabled={busy || !loaded || !ready}
          value={selected}
          onChange={(event) => {
            setSelected(event.target.value);
            if (event.target.value === saved) drafts.delete(agentId);
            else drafts.set(agentId, event.target.value);
          }}
        >
          <option value="">未选择</option>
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
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {loaded && saved === selected && saved && <p role="status">已绑定所选配置。</p>}
      <div className="form-actions">
        <Button type="submit" disabled={busy || !loaded || !ready || selected === saved}>
          {busy ? "正在保存…" : "保存连接配置"}
        </Button>
        <Button
          type="button"
          variant="ghost"

          disabled={busy || !ready}
          onClick={() => {
            setLoaded(false);
            setReloadToken((value) => value + 1);
            onBound();
          }}
        >
          重新核对连接配置
        </Button>
        <Button type="button" variant="outline" onClick={onManage}>
          管理引擎配置
        </Button>
        {onEditProfile && boundProfile && (
          <Button
            type="button"
            variant="outline"

            disabled={!ready || !loaded || busy}
            onClick={() => onEditProfile(boundProfile)}
          >
            编辑已绑定配置
          </Button>
        )}
      </div>
    </form>
  );
}
