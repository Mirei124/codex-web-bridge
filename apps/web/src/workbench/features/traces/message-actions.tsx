import { useEffect, useRef, useState } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { IconCopy, IconQuote } from "@douyinfe/semi-icons";
import "./message-actions.css";
export async function copyMessage(text: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Explicit HTTP support: keep this fallback synchronous within the user's click activation.
  const active = document.activeElement,
    selection = window.getSelection(),
    ranges = selection
      ? Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index).cloneRange())
      : [];
  const field = document.createElement("textarea");
  field.value = text;
  field.readOnly = true;
  field.style.cssText = "position:fixed;inset:0;opacity:0;pointer-events:none";
  document.body.append(field);
  field.select();
  try {
    if (typeof document.execCommand !== "function" || !document.execCommand("copy"))
      throw Error("剪贴板不可用，请选中文字手动复制，或使用 HTTPS 访问。");
  } finally {
    field.remove();
    if (active instanceof HTMLElement) active.focus({ preventScroll: true });
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}
export function MessageActions({ text, label, quote }: { text: string; label: string; quote(text: string): void }) {
  const [feedback, setFeedback] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const report = (message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setFeedback((previous) => (previous === message ? message + "\u00a0" : message));
    timer.current = setTimeout(() => setFeedback(""), 3000);
  };
  return (
    <div className="message-actions" role="group" aria-label={`${label}操作`}>
      <Button
        htmlType="button"
        size="small"
        theme="borderless"
        type="tertiary"
        aria-label={`复制${label}`}
        title="复制原文"
        onClick={() =>
          void copyMessage(text)
            .then(() => report("已复制"))
            .catch((error: unknown) => report(error instanceof Error ? error.message : "复制失败，请手动复制。"))
        }
        icon={<IconCopy aria-hidden />}
      />
      <Button
        htmlType="button"
        size="small"
        theme="borderless"
        type="tertiary"
        aria-label={`引用${label}`}
        title="引用到输入框"
        onClick={() => {
          quote(text);
          report("已引用到草稿，尚未发送");
        }}
        icon={<IconQuote aria-hidden />}
      />
      <span role="status" className="message-action-feedback">
        {feedback}
      </span>
    </div>
  );
}
