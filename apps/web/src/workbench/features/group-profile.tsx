import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { isGroupProfileUpdate, type GroupProfile, type GroupProfileUpdate } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Field, FieldError } from "../components/ui/field";
import { FieldDescription } from "../components/ui/field-description";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { toast } from "../components/ui/sonner";
import { FormError } from "../components/ui/status";
import { useAvatarUpload } from "./agent-profile";
import { errorMessage } from "../client";
import { randomId } from "../random-id";

type Draft = { base: GroupProfile; name: string; avatar: string | null };

export function GroupProfileEditor({
  profile,
  disabled,
  preview,
  save,
  read,
}: {
  profile: GroupProfile;
  disabled: boolean;
  preview(name: string, avatar: string | null): ReactNode;
  save(input: GroupProfileUpdate): Promise<GroupProfile>;
  read(): Promise<GroupProfile>;
}) {
  const nameId = useId();
  const issueId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const adoptButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const [draft, setDraft] = useState<Draft>();
  const [observed, setObserved] = useState<GroupProfile>();
  const [comparison, setComparison] = useState<GroupProfile>();
  const [unchecked, setUnchecked] = useState<GroupProfileUpdate>();
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const processing = useRef(false);
  useEffect(() => {
    if (busy || !restoreFocus.current) return;
    restoreFocus.current = false;
    const control = adoptButton.current ?? checkButton.current ?? nameInput.current;
    if (
      control &&
      control.ownerDocument.activeElement === control.ownerDocument.body &&
      !control.disabled &&
      control.getClientRects().length
    )
      control.focus({ preventScroll: true });
  }, [busy, comparison, unchecked, conflict]);
  const baseline = observed && observed.revision >= profile.revision ? observed : profile;
  const { name, avatar, base } = draft ?? { ...baseline, base: baseline };
  const dirty = name.trim() !== base.name || avatar !== base.avatar;
  const locked = disabled || busy || !!unchecked || conflict || !!comparison;
  const nameInvalid = !name.trim() || /[\u0000-\u001f\u007f]/u.test(name.trim());
  const update = (patch: Partial<Pick<Draft, "name" | "avatar">>) => {
    setDraft((previous) => {
      const next = { ...(previous ?? { base: baseline, name: baseline.name, avatar: baseline.avatar }), ...patch };
      return next.name === next.base.name && next.avatar === next.base.avatar ? undefined : next;
    });
    setError(undefined);
  };
  const upload = useAvatarUpload({
    selected: avatar !== null,
    onBusy: () => {},
    onChange: (value) => update({ avatar: value }),
  });
  const settle = (value: GroupProfile) => {
    setObserved(value);
    setDraft(undefined);
    setUnchecked(undefined);
    setConflict(false);
    setComparison(undefined);
    setError(undefined);
    toast.success("群资料已保存。");
  };
  const matches = (value: GroupProfile, intent: GroupProfileUpdate) =>
    value.lastRequestId === intent.requestId && value.name === intent.name && value.avatar === intent.avatar;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (locked || upload.busy || !dirty || nameInvalid || processing.current) return;
    const intent = { requestId: randomId(), expectedRevision: base.revision, name: name.trim(), avatar };
    if (!isGroupProfileUpdate(intent)) return;
    restoreFocus.current = event.currentTarget.contains(event.currentTarget.ownerDocument.activeElement);
    setBusy(true);
    setError(undefined);
    processing.current = true;
    void save(intent)
      .then((value) => {
        if (matches(value, intent)) settle(value);
        else setUnchecked(intent);
      })
      .catch((failure) => {
        const code = failure && typeof failure === "object" && "statusCode" in failure ? failure.statusCode : undefined;
        if (code === 409) setConflict(true);
        else if (typeof code !== "number" || code < 400 || code >= 500) setUnchecked(intent);
        else setError(errorMessage(failure, "无法保存群资料。"));
      })
      .finally(() => {
        processing.current = false;
        setBusy(false);
      });
  };
  const verify = () => {
    if (processing.current) return;
    processing.current = true;
    const control = checkButton.current;
    restoreFocus.current = !!control && control.ownerDocument.activeElement === control;
    setBusy(true);
    setError(undefined);
    void read()
      .then((value) => {
        if (unchecked && matches(value, unchecked)) settle(value);
        else setComparison(value);
      })
      .catch(() => setError("无法读取当前群资料，请检查主服务后重试。"))
      .finally(() => {
        processing.current = false;
        setBusy(false);
      });
  };
  const resolveComparison = (keep: boolean) => {
    if (!comparison) return;
    const control = adoptButton.current;
    restoreFocus.current = !!control && !!control.closest("form")?.contains(control.ownerDocument.activeElement);
    setObserved(comparison);
    setDraft(
      keep
        ? {
            base: comparison,
            name: name.trim() === base.name ? comparison.name : name,
            avatar: avatar === base.avatar ? comparison.avatar : avatar,
          }
        : undefined,
    );
    setUnchecked(undefined);
    setConflict(false);
    setComparison(undefined);
    setError(undefined);
  };
  return (
    <form className="grid min-w-0 gap-3" aria-label="群资料" onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-3" disabled={locked || upload.busy}>
        <legend>群资料</legend>
        <Field>
          <Label htmlFor={nameId}>群名称</Label>
          <Input
            ref={nameInput}
            id={nameId}
            value={name}
            required
            maxLength={200}
            aria-invalid={!!draft && nameInvalid}
            aria-describedby={draft && nameInvalid ? issueId : undefined}
            onChange={(event) => update({ name: event.target.value })}
          />
          {draft && nameInvalid && <FieldError id={issueId}>请输入有效的群名称。</FieldError>}
        </Field>
        <Field>
          <FieldDescription>群头像</FieldDescription>
          <div className="flex flex-wrap items-center gap-2">
            {preview(name, avatar)}
            {upload.button}
            <Button
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={avatar === null}
              onClick={() => {
                upload.clearError();
                update({ avatar: null });
              }}
            >
              使用自动头像
            </Button>
          </div>
          {upload.input}
          {upload.issue}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!dirty || nameInvalid}>
            保存群资料
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={!draft}
            onClick={() => {
              nameInput.current?.focus({ preventScroll: true });
              setDraft(undefined);
              setError(undefined);
              upload.clearError();
            }}
          >
            取消
          </Button>
        </div>
      </fieldset>
      {error && <FormError>{error}</FormError>}
      {(unchecked || conflict) && !comparison && (
        <div className="grid gap-2">
          <p role="status">
            {unchecked ? "群资料保存结果未确认，请只读核对。" : "群资料或配置已变化。已保留你的修改，请重新读取核对。"}
          </p>
          <Button ref={checkButton} type="button" variant="outline" disabled={disabled || busy} onClick={verify}>
            核对当前群资料
          </Button>
        </div>
      )}
      {comparison && (
        <div className="grid min-w-0 gap-2">
          <FieldDescription>
            当前版本 {comparison.revision} · {comparison.name}
          </FieldDescription>
          {preview(comparison.name, comparison.avatar)}
          <div className="flex flex-wrap gap-2">
            <Button
              ref={adoptButton}
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => resolveComparison(false)}
            >
              采用当前资料
            </Button>
            <Button type="button" variant="outline" disabled={disabled} onClick={() => resolveComparison(true)}>
              保留我的修改
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}
