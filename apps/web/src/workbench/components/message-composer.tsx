import "./message-composer.css";
import type { ComponentProps } from "react";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

export function MessageComposer({ children, ...props }: ComponentProps<"form">) {
  return (
    <form className="composer message-composer-card" {...props}>
      {children}
    </form>
  );
}

export function ComposerField({
  id,
  label = "消息",
  onKeyDown,
  ...props
}: ComponentProps<typeof Textarea> & { id: string; label?: string }) {
  return (
    <>
      <Label className="composer-label" htmlFor={id}>
        {label}
      </Label>
      <Textarea
        id={id}
        name="message"
        rows={2}
        placeholder="描述你想完成的工作…"
        maxLength={1_000_000}
        {...props}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          onKeyDown?.(event);
          if (!event.defaultPrevented && event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
      />
    </>
  );
}
