import type { ComponentProps, ReactNode } from "react";
import { ArrowUp } from "lucide-react";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import { Label } from "./ui/label";
import { ComposerActivityLayout } from "./ui/composer-activity";
import { cn } from "../lib/utils";
import { InputGroup, InputGroupTextarea, InputGroupText } from "./ui/input-group";

const composerWidth =
  "mx-auto mt-[var(--input-group-margin-top)] mb-[var(--input-group-margin-bottom)] w-[calc(100%_-_var(--input-group-gutter))] max-w-conversation-reading flex-none min-w-0 @max-input-group-compact:w-[calc(100%_-_var(--input-group-compact-gutter))] @max-input-group-compact:mb-[var(--input-group-compact-margin-bottom)]";

export function MessageComposer({
  children,
  className,
  activity,
  ...props
}: ComponentProps<"form"> & { activity?: ReactNode }) {
  // null opts into the stable execution layout even when there is no active work.
  if (activity !== undefined) {
    return (
      <ComposerActivityLayout activity={activity} className={composerWidth}>
        <form className={cn("min-w-0", className)} {...props}>
          <InputGroup>{children}</InputGroup>
        </form>
      </ComposerActivityLayout>
    );
  }
  return (
    <form className={cn(composerWidth, className)} {...props}>
      <InputGroup>{children}</InputGroup>
    </form>
  );
}

export function ComposerField({
  id,
  label = "消息",
  onKeyDown,
  ...props
}: ComponentProps<typeof InputGroupTextarea> & { id: string; label?: string }) {
  return (
    <>
      <Label className="sr-only" htmlFor={id}>
        {label}
      </Label>
      <InputGroupTextarea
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

export function ComposerSendButton({
  label,
  status,
  disabled,
  type = "submit",
}: {
  label: string;
  status?: string;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  if (status) {
    return (
      <Button type={type} size="sm" disabled={disabled}>
        {status}
        <ArrowUp aria-hidden />
      </Button>
    );
  }
  return (
    <IconButton
      type={type}
      variant="default"
      size="icon-sm"
      icon={<ArrowUp aria-hidden />}
      label={label}
      tooltip
      disabled={disabled}
    />
  );
}

/** Keep shortcut help in the toolbar and leave room for the actual actions. */
export function ComposerShortcutHint({
  id,
  paths,
  hasAdditionalActions,
}: {
  id: string;
  paths?: boolean;
  hasAdditionalActions?: boolean;
}) {
  return (
    <InputGroupText id={id} className={hasAdditionalActions ? "hidden @3xl:inline" : "hidden @2xl:inline"}>
      Enter 发送，Shift+Enter 换行{paths && "，@ 查找路径"}
    </InputGroupText>
  );
}
