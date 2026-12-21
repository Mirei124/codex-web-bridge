import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { IconButton } from "../../components/ui/icon-button";
import { ComposerFloating } from "../../components/composer-floating";
import { Input } from "../../components/ui/input";
import { ExecutionOptionsSelect as Select } from "./select";
import { Settings } from "lucide-react";
import { validConversationModelId, type ExecutionPreferences } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import { FloatingPanelBody } from "../../components/ui/floating-panel";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";

export interface ExecutionOptionsPopoverProps {
  active?: boolean;
  engine: string;
  candidate: ExecutionPreferences;
  status: string;
  disabled?: boolean;
  canApply: boolean;
  conflict?: boolean;
  error?: string;
  details?: ReactNode;
  preparePresentation(): Promise<() => void>;
  onOpen?(): void;
  onChange(patch: Partial<ExecutionPreferences>): void;
  onApply(rebase: boolean): void;
  onUseCurrent?(): void;
}

/** Portal lifetime owns only a native presentation cover, never execution lifecycle. */
export function ExecutionOptionsPopover(props: ExecutionOptionsPopoverProps) {
  return props.active === false ? null : <ActiveExecutionOptionsPopover {...props} />;
}

function ActiveExecutionOptionsPopover(props: ExecutionOptionsPopoverProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const [selectOpen, setSelectOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const alive = useRef(true);
  const sequence = useRef(0);
  const release = useRef<(() => void) | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  const composing = useRef(false);
  const [modelError, setModelError] = useState<string>();
  const apply = (rebase: boolean) => {
    if (composing.current || !props.canApply || props.disabled) return;
    if (props.candidate.model !== null && !validConversationModelId(props.engine, props.candidate.model)) {
      setModelError("请输入有效的模型 ID。Claude 模型 ID 须符合引擎格式。");
      trigger.current?.ownerDocument.getElementById(`${id}-model`)?.focus();
      return;
    }
    setModelError(undefined);
    props.onApply(rebase);
  };
  const releaseCover = () => {
    const callback = release.current;
    release.current = undefined;
    callback?.();
  };
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      sequence.current++;
      releaseCover();
    };
  }, []);
  const open = async () => {
    if (pending || visible) return;
    const ticket = ++sequence.current;
    setPending(true);
    setError(undefined);
    setModelError(undefined);
    try {
      const covered = await props.preparePresentation();
      if (!alive.current || ticket !== sequence.current) return covered();
      release.current = covered;
      props.onOpen?.();
      setVisible(true);
    } catch (failure) {
      releaseCover();
      if (alive.current && ticket === sequence.current)
        setError(errorMessage(failure, "无法确认网页隐藏，请重试设置。"));
    } finally {
      if (alive.current && ticket === sequence.current) setPending(false);
    }
  };
  const close = (restoreFocus = true) => {
    sequence.current++;
    setVisible(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!visible && !pending) releaseCover();
  }, [visible, pending]);
  const content = (
    <FloatingPanelBody className="shrink-0">
      <form
        className="grid min-w-0 gap-2"
        aria-labelledby={`${id}-title`}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (!props.conflict) apply(false);
        }}
      >
        <h2 id={`${id}-title`}>模型与推理设置</h2>
        <FieldDescription role="status">{props.status}</FieldDescription>
        <Label id={`${id}-model-mode-label`}>模型来源</Label>
        <Select
          labelledBy={`${id}-model-mode-label`}
          value={props.candidate.model === null ? "inherit" : "custom"}
          disabled={props.disabled}

          onOpenChange={setSelectOpen}

          choices={[
            { value: "inherit", label: "继承 Agent 模型" },
            { value: "custom", label: "手动输入模型 ID" },
          ]}
          onChange={(value) => {
            setModelError(undefined);
            props.onChange({ model: value === "inherit" ? null : "" });
          }}
        />
        {props.candidate.model !== null && (
          <>
            <Label htmlFor={`${id}-model`}>模型 ID</Label>
            <Input
              id={`${id}-model`}
              value={props.candidate.model}
              aria-invalid={!!modelError}
              aria-describedby={modelError ? `${id}-model-error` : undefined}
              disabled={props.disabled}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              onChange={(event) => {
                setModelError(undefined);
                props.onChange({ model: event.target.value });
              }}
            />
          </>
        )}
        {modelError && (
          <FieldDescription id={`${id}-model-error`} role="alert">
            {modelError}
          </FieldDescription>
        )}
        <FieldDescription>可手动指定目录外模型；可用性由引擎实际执行验证。</FieldDescription>
        {props.engine === "codex" ? (
          <>
            <Label id={`${id}-effort-label`}>推理等级</Label>
            <Select
              labelledBy={`${id}-effort-label`}
              value={props.candidate.reasoningEffort ?? "inherit"}
              disabled={props.disabled}

              onOpenChange={setSelectOpen}

              choices={[
                { value: "inherit", label: "继承 Agent 推理设置" },
                { value: "engine-default", label: "引擎默认（启动前解析）" },
                ...["none", "minimal", "low", "medium", "high", "xhigh"].map((value) => ({ value, label: value })),
              ]}
              onChange={(value) => {
                if (typeof value === "string") props.onChange({ reasoningEffort: value === "inherit" ? null : value });
              }}
            />
            <FieldDescription>此处列出可提交的显式值，不代表当前模型已确认支持。</FieldDescription>
          </>
        ) : (
          <>
            <FieldDescription>Claude 暂不支持在此选择推理等级。</FieldDescription>
            {props.candidate.reasoningEffort !== null && (
              <Button type="button" disabled={props.disabled} onClick={() => props.onChange({ reasoningEffort: null })}>
                清除推理等级候选
              </Button>
            )}
          </>
        )}
        {props.details}
        {(props.error || error) && <FieldDescription role="alert">{props.error || error}</FieldDescription>}
        <div className="flex flex-wrap gap-2">
          {props.onUseCurrent && (
            <Button variant="outline" type="button" disabled={props.disabled} onClick={props.onUseCurrent}>
              采用当前值
            </Button>
          )}
          {props.conflict ? (
            <Button
              type="button"
              variant="outline"

              disabled={!props.canApply || props.disabled}
              onClick={() => apply(true)}
            >
              重新应用我的选择
            </Button>
          ) : (
            <Button type="submit" variant="outline" disabled={!props.canApply || props.disabled}>
              应用于会话
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={() => close()}>
            关闭
          </Button>
        </div>
      </form>
    </FloatingPanelBody>
  );
  return (
    <span className="inline-flex items-center">
      <IconButton
        ref={trigger}
        id={`${id}-open`}
        label="模型与推理设置"
        icon={<Settings aria-hidden />}
        tooltip
        aria-haspopup="dialog"
        aria-expanded={visible}
        size="icon-sm"
        aria-busy={pending}
        disabled={pending}
        onClick={() => (visible ? close() : void open())}
      />
      {visible && trigger.current && (
        <ComposerFloating anchor={trigger.current} close={close} suspendDismiss={selectOpen} focusOnOpen>
          <div role="dialog" aria-labelledby={`${id}-title`}>
            {content}
          </div>
        </ComposerFloating>
      )}
      {!visible && error && <span role="alert">{error}</span>}
    </span>
  );
}
