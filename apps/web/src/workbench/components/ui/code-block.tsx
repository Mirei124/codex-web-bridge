// Adapted from the shadcn/ui Radix Nova Code Block registry (MIT).
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyWorkbenchMessage } from "../clipboard";
import { IconButton } from "./icon-button";
import { MessageNotice } from "./message";

export function CodeBlock({ text, language }: { text: string; language?: string }) {
  const [feedback, setFeedback] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const request = useRef(0);
  useEffect(
    () => () => {
      request.current++;
      clearTimeout(timer.current);
    },
    [],
  );

  return (
    <div
      data-slot="code-block"
      className="group/code-block relative flex w-full min-w-0 flex-col overflow-hidden rounded-lg border border-input bg-card text-card-foreground"
    >
      <div
        data-slot="code-block-header"
        className="flex min-w-0 shrink-0 select-none items-center gap-2 px-3 pt-2 text-xs text-muted-foreground"
      >
        <div data-slot="code-block-title" className="min-w-0 truncate font-medium">
          {language || "代码"}
        </div>
        <div data-slot="code-block-actions" className="ms-auto flex shrink-0 items-center">
          <IconButton
            size="icon-sm"
            tooltip
            label={feedback === "已复制代码" ? "已复制代码" : "复制代码"}
            icon={feedback === "已复制代码" ? <Check aria-hidden /> : <Copy aria-hidden />}
            onClick={(event) => {
              const owner = event.currentTarget.ownerDocument;
              const id = ++request.current;
              clearTimeout(timer.current);
              void copyWorkbenchMessage(text, owner).then(
                () => {
                  if (id !== request.current) return;
                  setFeedback("已复制代码");
                  timer.current = setTimeout(() => setFeedback(""), 2000);
                },
                (error: unknown) => {
                  if (id === request.current)
                    setFeedback(error instanceof Error ? error.message : "复制失败，请手动复制。");
                },
              );
            }}
          />
        </div>
      </div>
      <pre
        data-slot="code-block-content"
        className="markdown-code min-h-0 min-w-0 overflow-x-auto whitespace-pre px-3 py-2 text-start font-mono"
        data-language={language || undefined}
        dir="ltr"
        tabIndex={0}
      >
        <code>{text}</code>
      </pre>
      {feedback === "已复制代码" ? (
        <span className="sr-only" role="status">
          {feedback}
        </span>
      ) : (
        feedback && <MessageNotice role="alert">{feedback}</MessageNotice>
      )}
    </div>
  );
}
