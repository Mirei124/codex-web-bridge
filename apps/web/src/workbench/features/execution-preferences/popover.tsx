import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ButtonGroup } from "../../components/ui/button-group";
import { Button } from "../../components/ui/button";
import { IconButton } from "../../components/ui/icon-button";
import { ComposerFloating } from "../../components/composer-floating";
import { Input } from "../../components/ui/input";
import { Slider } from "../../components/ui/slider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Settings, ChevronDown } from "lucide-react";
import { validConversationModelId, type ExecutionPreferences } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import { FloatingPanelBody } from "../../components/ui/floating-panel";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";

export interface ExecutionOptionsPopoverProps {
  active?: boolean;
  engine: string;
  candidate: ExecutionPreferences;
  status?: string;
  models?: readonly string[];
  inherited?: ExecutionPreferences;
  onApplyAgent?(): void;
  agentApplyDisabled?: boolean;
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
  const efforts = [null, "engine-default", "none", "minimal", "low", "medium", "high", "xhigh"] as const;
  const effortLabel = (value: string | null) =>
    value === null
      ? `继承 Agent${props.inherited?.reasoningEffort ? `（${props.inherited.reasoningEffort}）` : ""}`
      : value === "engine-default"
        ? "引擎默认"
        : value;

  const apply = (rebase: boolean, agent = false) => {
    if (composing.current || !props.canApply || props.disabled) return;
    if (props.candidate.model !== null && !validConversationModelId(props.engine, props.candidate.model)) {
      setModelError("请输入有效的模型 ID。Claude 模型 ID 须符合引擎格式。");
      trigger.current?.ownerDocument.getElementById(`${id}-model`)?.focus();
      return;
    }
    setModelError(undefined);
    if (agent) props.onApplyAgent?.();
    else props.onApply(rebase);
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
        {props.status && <FieldDescription role="status">{props.status}</FieldDescription>}
        <Label htmlFor={`${id}-model`}>模型</Label>
        <div className="flex min-w-0 items-center gap-1">
          <Input
            id={`${id}-model`}
            value={props.candidate.model ?? ""}
            placeholder={props.inherited?.model ? `继承 Agent · ${props.inherited.model}` : "继承 Agent 模型"}
            aria-invalid={!!modelError}
            aria-describedby={modelError ? `${id}-model-error` : undefined}
            disabled={props.disabled}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setModelError(undefined);
              props.onChange({ model: event.target.value || null });
            }}
          />
          <DropdownMenu modal={false} onOpenChange={setSelectOpen}>
            <DropdownMenuTrigger asChild>
              <IconButton label="选择预设模型" icon={<ChevronDown aria-hidden />} disabled={props.disabled} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-w-[var(--radix-dropdown-menu-content-available-width)]">
              <DropdownMenuItem
                onSelect={() => {
                  setModelError(undefined);
                  props.onChange({ model: null });
                }}
              >
                <span className="min-w-0 wrap-anywhere" title={props.inherited?.model ?? undefined}>
                  继承 Agent 模型{props.inherited?.model ? ` · ${props.inherited.model}` : ""}
                </span>
              </DropdownMenuItem>
              {props.models?.map((model) => (
                <DropdownMenuItem
                  key={model}
                  onSelect={() => {
                    setModelError(undefined);
                    props.onChange({ model });
                  }}
                >
                  <span className="min-w-0 wrap-anywhere" title={model}>
                    {model}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {modelError && (
          <FieldDescription id={`${id}-model-error`} role="alert">
            {modelError}
          </FieldDescription>
        )}
        {props.engine === "codex" ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label>推理等级</Label>
              <span>{effortLabel(props.candidate.reasoningEffort)}</span>
            </div>
            <Slider
              label="推理等级"
              valueText={effortLabel(props.candidate.reasoningEffort)}
              value={[Math.max(0, efforts.indexOf(props.candidate.reasoningEffort as (typeof efforts)[number]))]}
              min={0}
              max={efforts.length - 1}
              step={1}
              disabled={props.disabled}
              onValueChange={([index]) => props.onChange({ reasoningEffort: efforts[index] })}
            />
          </div>
        ) : props.candidate.reasoningEffort !== null ? (
          <Button type="button" disabled={props.disabled} onClick={() => props.onChange({ reasoningEffort: null })}>
            清除推理等级候选
          </Button>
        ) : null}
        {props.details}
        {(props.error || error) && <FieldDescription role="alert">{props.error || error}</FieldDescription>}
        <div className="flex flex-wrap gap-2">
          {props.onUseCurrent && (
            <Button
              variant="outline"
              type="button"
              disabled={props.disabled}
              onClick={() => {
                setModelError(undefined);
                props.onUseCurrent?.();
              }}
            >
              重置修改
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
            <ButtonGroup aria-label="应用设置">
              <Button type="submit" variant="outline" disabled={!props.canApply || props.disabled}>
                应用于会话
              </Button>
              {props.onApplyAgent && (
                <DropdownMenu modal={false} onOpenChange={setSelectOpen}>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      label="更多应用方式"
                      icon={<ChevronDown aria-hidden />}
                      variant="outline"
                      disabled={!props.canApply || props.disabled || props.agentApplyDisabled}
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => apply(false, true)}>应用于 Agent</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </ButtonGroup>
          )}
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
