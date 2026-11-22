import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import Popover from "@douyinfe/semi-ui/lib/es/popover";
import Input from "@douyinfe/semi-ui/lib/es/input";
import { ExecutionOptionsSelect as Select } from "./select";
import { IconSetting } from "@douyinfe/semi-icons";
import { validConversationModelId, type ExecutionPreferences } from "@cwb/runtime-core";
import { errorMessage } from "../../client";
import "./popover.css";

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
  const [prepared, setPrepared] = useState(false);
  const [visible, setVisible] = useState(false);
  const [selectOpen, setSelectOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState<string>();
  const alive = useRef(true);
  const sequence = useRef(0);
  const release = useRef<(() => void) | undefined>(undefined);
  const container = useRef<HTMLDivElement | null>(null);
  const composing = useRef(false);
  const [modelError, setModelError] = useState<string>();
  const apply = (rebase: boolean) => {
    if (composing.current || !props.canApply || props.disabled) return;
    if (props.candidate.model !== null && !validConversationModelId(props.engine, props.candidate.model)) {
      setModelError("请输入有效的模型 ID。Claude 模型 ID 须符合引擎格式。");
      document.getElementById(`${id}-model`)?.focus();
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
    if (pending || visible || closing) return;
    const ticket = ++sequence.current;
    setPending(true);
    setError(undefined);
    setModelError(undefined);
    try {
      const covered = await props.preparePresentation();
      if (!alive.current || ticket !== sequence.current) return covered();
      release.current = covered;
      props.onOpen?.();
      setPrepared(true);
      setVisible(true);
    } catch (failure) {
      releaseCover();
      if (alive.current && ticket === sequence.current)
        setError(errorMessage(failure, "无法确认网页隐藏，请重试设置。"));
    } finally {
      if (alive.current && ticket === sequence.current) setPending(false);
    }
  };
  const close = () => {
    sequence.current++;
    setClosing(true);
    setVisible(false);
  };
  const content = (
    <div
      className="execution-options"
      ref={(node) => {
        container.current = node;
        // Semi owns the dialog and focus trap; label its generated portal root.
        node?.closest('[role="dialog"]')?.setAttribute("aria-labelledby", `${id}-title`);
      }}
    >
      <form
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
        <h3 id={`${id}-title`}>模型与推理设置</h3>
        <p role="status">{props.status}</p>
        <label id={`${id}-model-mode-label`}>模型来源</label>
        <Select
          aria-labelledby={`${id}-model-mode-label`}
          value={props.candidate.model === null ? "inherit" : "custom"}
          disabled={props.disabled}
          motion={false}
          onDropdownVisibleChange={setSelectOpen}
          getPopupContainer={() => container.current ?? document.body}
          optionList={[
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
            <label htmlFor={`${id}-model`}>模型 ID</label>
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
              onChange={(model) => {
                setModelError(undefined);
                props.onChange({ model });
              }}
            />
          </>
        )}
        {modelError && (
          <p id={`${id}-model-error`} role="alert">
            {modelError}
          </p>
        )}
        <p>可手动指定目录外模型；可用性由引擎实际执行验证。</p>
        {props.engine === "codex" ? (
          <>
            <label id={`${id}-effort-label`}>推理等级</label>
            <Select
              aria-labelledby={`${id}-effort-label`}
              value={props.candidate.reasoningEffort ?? "inherit"}
              disabled={props.disabled}
              motion={false}
              onDropdownVisibleChange={setSelectOpen}
              getPopupContainer={() => container.current ?? document.body}
              optionList={[
                { value: "inherit", label: "继承 Agent 推理设置" },
                { value: "engine-default", label: "引擎默认（启动前解析）" },
                ...["none", "minimal", "low", "medium", "high", "xhigh"].map((value) => ({ value, label: value })),
              ]}
              onChange={(value) => {
                if (typeof value === "string") props.onChange({ reasoningEffort: value === "inherit" ? null : value });
              }}
            />
            <p>此处列出可提交的显式值，不代表当前模型已确认支持。</p>
          </>
        ) : (
          <>
            <p>Claude 暂不支持在此选择推理等级。</p>
            {props.candidate.reasoningEffort !== null && (
              <Button
                htmlType="button"
                disabled={props.disabled}
                onClick={() => props.onChange({ reasoningEffort: null })}
              >
                清除推理等级候选
              </Button>
            )}
          </>
        )}
        {props.details}
        {(props.error || error) && <p role="alert">{props.error || error}</p>}
        <div className="execution-options-actions">
          {props.onUseCurrent && (
            <Button
              type="tertiary"
              theme="outline"
              htmlType="button"
              disabled={props.disabled}
              onClick={props.onUseCurrent}
            >
              采用当前值
            </Button>
          )}
          {props.conflict ? (
            <Button
              htmlType="button"
              theme="outline"
              type="tertiary"
              disabled={!props.canApply || props.disabled}
              onClick={() => apply(true)}
            >
              重新应用我的选择
            </Button>
          ) : (
            <Button htmlType="submit" theme="outline" type="tertiary" disabled={!props.canApply || props.disabled}>
              应用于会话
            </Button>
          )}
          <Button htmlType="button" theme="borderless" type="tertiary" onClick={close}>
            关闭
          </Button>
        </div>
      </form>
    </div>
  );
  return (
    <span className="execution-options-trigger">
      <Popover
        trigger="custom"
        style={{ backgroundColor: "var(--semi-color-bg-0)" }}
        visible={prepared && visible}
        content={prepared ? content : null}
        guardFocus
        returnFocusOnClose
        closeOnEsc={!selectOpen}
        keepDOM={false}
        motion={false}
        position="topRight"
        onEscKeyDown={() => {
          if (!selectOpen) close();
        }}
        onClickOutSide={close}
        afterClose={() => {
          releaseCover();
          if (alive.current) {
            setPrepared(false);
            setClosing(false);
            const ticket = sequence.current;
            requestAnimationFrame(() => {
              if (!alive.current || ticket !== sequence.current) return;
              if (document.activeElement === document.body || document.activeElement === document.documentElement)
                document.getElementById(`${id}-open`)?.focus();
            });
          }
        }}
      >
        <Button
          htmlType="button"
          id={`${id}-open`}
          aria-label="模型与推理设置"
          icon={<IconSetting aria-hidden />}
          theme="borderless"
          type="tertiary"
          loading={pending}
          disabled={pending || closing}
          onClick={() => void open()}
        />
      </Popover>
      {!visible && error && <span role="alert">{error}</span>}
    </span>
  );
}
