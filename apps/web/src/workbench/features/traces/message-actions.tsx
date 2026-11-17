import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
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
    <div className="message-actions">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`复制${label}`}
        title="复制原文"
        onClick={() =>
          void copyMessage(text)
            .then(() => report("已复制"))
            .catch((error: unknown) => report(error instanceof Error ? error.message : "复制失败，请手动复制。"))
        }
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="8" y="8" width="12" height="13" rx="2" />
          <path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
        </svg>
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`引用${label}`}
        title="引用到输入框"
        onClick={() => {
          quote(text);
          report("已引用到草稿，尚未发送");
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M4 5h6v7H5c0 4 2 6 5 6M14 5h6v7h-5c0 4 2 6 5 6" />
        </svg>
      </Button>
      <span role="status" className="message-action-feedback">
        {feedback}
      </span>
    </div>
  );
}
