import { Textarea } from "../../components/ui/textarea";
import { useId, useState } from "react";
import type { BrowserReturnTarget } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";

export function BrowserReturnControls({
  manual,
  cancelled,
  target,
  disabled,
  finish,
}: {
  manual: boolean;
  cancelled?: boolean;
  target?: BrowserReturnTarget;
  disabled: boolean;
  finish(note: string, target?: BrowserReturnTarget, previousTarget?: boolean): void;
}) {
  const noteId = useId();
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [basis, setBasis] = useState<BrowserReturnTarget>();
  const [choosing, setChoosing] = useState(false);
  const changed = manual && !!note.trim() && basis?.conversationId !== target?.conversationId;
  const ask = choosing && changed;
  const submit = () => {
    if (changed) setChoosing(true);
    else finish(note, target);
  };
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <FieldDescription className="wrap-anywhere">
          归还目标 · {target?.label ?? (manual ? "仅释放浏览器" : "原任务")}
          {cancelled ? " · 不再续行" : ""}
        </FieldDescription>
        <Button
          type="button"
          size="sm"
          variant="outline"

          disabled={disabled || ask}
          onClick={submit}
        >
          {manual ? (target || note ? "交给 Agent" : "结束手动浏览") : "完成接管"}
        </Button>
        {manual && target && !note.trim() && (
          <Button
            type="button"
            size="sm"
            variant="ghost"

            disabled={disabled}
            onClick={() => finish("")}
          >
            结束手动浏览
          </Button>
        )}
      </div>
      {(!manual || target || note) && (
        <Button type="button" size="sm" variant="ghost" aria-expanded={showNote} onClick={() => setShowNote(!showNote)}>
          {showNote ? "收起备注" : note.trim() ? "编辑归还备注" : "添加归还备注"}
        </Button>
      )}
      {showNote && (!manual || target || note) && (
        <div className="grid w-full min-w-0 gap-1">
          <Label htmlFor={noteId}>归还备注（可选）</Label>
          <Textarea
            id={noteId}
            rows={2}
            maxLength={1000}
            disabled={disabled || ask}
            value={note}
            onChange={(event) => {
              if (!note.trim()) setBasis(target);
              setNote(event.target.value);
            }}
          />
        </div>
      )}
      {ask && (
        <fieldset className="flex w-full min-w-0 flex-wrap gap-1">
          <legend className="wrap-anywhere">备注写入后，归还目标已变化</legend>
          <Button
            type="button"
            size="sm"
            variant="outline"

            disabled={disabled || !basis}
            onClick={() => {
              setChoosing(false);
              finish(note, basis, true);
            }}
          >
            <span className="max-w-40 truncate" title={basis?.label}>
              原目标 · {basis?.label}
            </span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"

            disabled={disabled}
            onClick={() => {
              setChoosing(false);
              finish(target ? note : "", target);
            }}
          >
            <span className="max-w-40 truncate" title={target?.label}>
              新目标 · {target?.label ?? "仅释放浏览器"}
            </span>
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(false)}>
            返回
          </Button>
        </fieldset>
      )}
    </div>
  );
}
