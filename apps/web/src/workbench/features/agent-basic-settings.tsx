import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { Button } from "../components/ui/button";
import { FormError } from "../components/ui/status";
import { toast } from "../components/ui/sonner";
import { useAgentProfile, type AgentProfileFieldsProps } from "./agent-profile";
import { EngineBindingFields, type AgentBinding } from "./engine-binding";

export function AgentBasicSettings({
  binding,
  onDirty,
  onSaving,
  ...props
}: AgentProfileFieldsProps & {
  binding?: AgentBinding;
  onDirty?(value: boolean): void;
  onSaving?(value: boolean): void;
}) {
  const profile = useAgentProfile(props);
  const bindingChanged = !!binding && binding.selected !== binding.saved;
  const { saving } = profile;
  const [partial, setPartial] = useState(false);
  const [prepareError, setPrepareError] = useState(false);
  const inheritedSave = useRef(saving);
  const scope = useRef<object | undefined>(undefined);
  useLayoutEffect(() => {
    const identity = {};
    scope.current = identity;
    setPartial(false);
    return () => {
      scope.current = undefined;
    };
  }, [props.scope, props.agent.id]);
  useEffect(() => {
    if (!bindingChanged && !binding?.locked) setPartial(false);
  }, [bindingChanged, binding?.locked]);
  useEffect(() => {
    if (!saving && inheritedSave.current) {
      inheritedSave.current = false;
      binding?.refresh();
    }
  }, [saving, binding]);
  useEffect(() => onSaving?.(saving), [saving, onSaving]);

  useEffect(() => {
    onDirty?.(profile.changed || profile.busy || bindingChanged || saving || !!binding?.locked);
  }, [profile.changed, profile.busy, bindingChanged, saving, binding?.locked, onDirty]);

  if (!props.save && !binding) return null;
  const disabled =
    !props.ready ||
    saving ||
    profile.blocked ||
    !!binding?.locked ||
    (bindingChanged && (!binding?.loaded || binding.busy)) ||
    (!profile.changed && !bindingChanged);
  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || !profile.startSaving()) return;
    const identity = scope.current;
    setPartial(false);
    setPrepareError(false);
    let saveBinding: (() => Promise<void>) | undefined;
    let profileSaved = false;
    try {
      if (bindingChanged) saveBinding = binding?.prepareSave();
      if (profile.changed) {
        profileSaved = await profile.submit();
        if (!profileSaved) return;
      }
      if (identity !== scope.current) return;
      await saveBinding?.();
      if (identity === scope.current) toast.success("Agent 设置已保存。");
    } catch {
      if (identity === scope.current) {
        if (profileSaved) setPartial(true);
        else if (!saveBinding) setPrepareError(true);
      }
    } finally {
      profile.finishSaving();
    }
  };
  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-3 py-3"
      aria-label="Agent 基本设置"
      onSubmit={(event) => void submit(event)}
    >
      {profile.fields(saving)}
      {binding && <EngineBindingFields binding={binding} ready={props.ready && !saving} />}
      {prepareError && <FormError>执行设备已变化，请重新核对连接配置。</FormError>}
      {partial && <FormError>Agent 资料已保存，连接配置未确认保存。请核对后继续处理连接配置。</FormError>}
      <Button type="submit" className="justify-self-start" disabled={disabled}>
        {saving ? "正在保存…" : "保存更改"}
      </Button>
    </form>
  );
}
