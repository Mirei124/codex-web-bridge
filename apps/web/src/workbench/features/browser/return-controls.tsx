import Textarea from "@douyinfe/semi-ui/lib/es/input/textarea";
import { useState } from "react";
import type { BrowserReturnTarget } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import "./return-controls.css";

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
  const [note, setNote] = useState("");
  const [basis, setBasis] = useState<BrowserReturnTarget>();
  const [choosing, setChoosing] = useState(false);
  const changed = manual && !!note.trim() && basis?.conversationId !== target?.conversationId;
  const ask = choosing && changed;
  const submit = () => {
    if (changed) setChoosing(true);
    else finish(note, target);
  };
  return (
    <div className="browser-return-controls">
      {(!manual || target || note) && (
        <label>
          归还备注（可选）
          <Textarea
            rows={2}
            maxLength={1000}
            disabled={disabled || ask}
            value={note}
            onChange={(text) => {
              if (!note.trim()) setBasis(target);
              setNote(text);
            }}
          />
        </label>
      )}
      <div className="browser-actions">
        <span>
          归还目标 · {target?.label ?? (manual ? "仅释放浏览器" : "原任务")}
          {cancelled ? " · 不再续行" : ""}
        </span>
        <Button
          htmlType="button"
          size="small"
          theme="outline"
          type="tertiary"
          disabled={disabled || ask}
          onClick={submit}
        >
          {manual ? (target || note ? "交给 Agent" : "结束手动浏览") : "完成接管"}
        </Button>
        {manual && target && !note.trim() && (
          <Button
            htmlType="button"
            size="small"
            theme="borderless"
            type="tertiary"
            disabled={disabled}
            onClick={() => finish("")}
          >
            结束手动浏览
          </Button>
        )}
      </div>
      {ask && (
        <fieldset>
          <legend>备注写入后，归还目标已变化</legend>
          <Button
            htmlType="button"
            size="small"
            theme="outline"
            type="tertiary"
            disabled={disabled || !basis}
            onClick={() => {
              setChoosing(false);
              finish(note, basis, true);
            }}
          >
            原目标 · {basis?.label}
          </Button>
          <Button
            htmlType="button"
            size="small"
            theme="outline"
            type="tertiary"
            disabled={disabled}
            onClick={() => {
              setChoosing(false);
              finish(target ? note : "", target);
            }}
          >
            新目标 · {target?.label ?? "仅释放浏览器"}
          </Button>
          <Button htmlType="button" size="small" theme="borderless" type="tertiary" onClick={() => setChoosing(false)}>
            返回
          </Button>
        </fieldset>
      )}
    </div>
  );
}
