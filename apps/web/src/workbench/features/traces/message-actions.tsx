import { useEffect, useRef, useState, type ReactNode } from "react";
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from "../../components/ui/context-menu";
import { BubbleContent, MessageText, MessageNotice } from "../../components/ui/message";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { copyWorkbenchMessage } from "../../components/clipboard";
export { copyMessage } from "../../components/clipboard";
export function MessageActions({
  text,
  label,
  quote,
  trace,
  children,
  bubble = false,
  active = true,
  preparePresentation,
}: {
  text: string;
  label: string;
  quote?(text: string): void;
  trace?(): void;
  children: ReactNode;
  bubble?: boolean;
  active?: boolean;
  preparePresentation?: () => Promise<() => void>;
}) {
  const menu = usePresentationMenu({
    active,
    preparePresentation,
    failureMessage: "无法确认网页隐藏，请重试消息操作。",
  });
  const Body = bubble ? BubbleContent : MessageText;
  const [menuDocument, setMenuDocument] = useState<Document>();
  const trigger = useRef<HTMLDivElement>(null);
  const copied = useRef(text);
  const selectedOtherTarget = useRef(false);
  useEffect(() => {
    if (!menu.opening || !menuDocument) return;
    const dismiss = (event: PointerEvent) => {
      if (!trigger.current || !event.composedPath().includes(trigger.current)) menu.close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) menu.close();
    };
    menuDocument.addEventListener("pointerdown", dismiss, true);
    menuDocument.addEventListener("keydown", escape);
    return () => {
      menuDocument.removeEventListener("pointerdown", dismiss, true);
      menuDocument.removeEventListener("keydown", escape);
    };
  }, [menu.opening, menuDocument]);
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
    <ContextMenu modal={false} open={menu.open} onOpenChange={(next) => void menu.changeOpen(next)}>
      <ContextMenuTrigger asChild>
        <Body
          aria-label={label}
          tabIndex={0}
          ref={trigger}
          onContextMenu={(event) => {
            const owner = event.currentTarget.ownerDocument;
            setMenuDocument(owner);
            selectedOtherTarget.current = false;
            const selection = owner.getSelection();
            copied.current =
              selection?.anchorNode &&
              selection.focusNode &&
              event.currentTarget.contains(selection.anchorNode) &&
              event.currentTarget.contains(selection.focusNode)
                ? selection.toString() || text
                : text;
          }}
          onKeyDown={(event) => {
            if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
            event.preventDefault();
            const node = event.currentTarget;
            const rect = node.getBoundingClientRect();
            const owner = node.ownerDocument.defaultView;
            if (owner)
              node.dispatchEvent(
                new owner.MouseEvent("contextmenu", {
                  bubbles: true,
                  cancelable: true,
                  clientX: rect.left + 8,
                  clientY: rect.top + 8,
                }),
              );
          }}
        >
          {children}
        </Body>
      </ContextMenuTrigger>
      <ContextMenuContent
        container={menuDocument?.body}
        restoreFocus={() => trigger.current}
        onCloseAutoFocus={(event) => {
          if (selectedOtherTarget.current) event.preventDefault();
          selectedOtherTarget.current = false;
        }}
        aria-label={`${label}操作`}
      >
        <ContextMenuItem
          aria-label={`复制${label}`}
          onSelect={() => {
            void copyWorkbenchMessage(copied.current, trigger.current?.ownerDocument ?? document)
              .then(() => report("已复制"))
              .catch((error: unknown) => report(error instanceof Error ? error.message : "复制失败，请手动复制。"));
          }}
        >
          复制
        </ContextMenuItem>
        {quote && (
          <ContextMenuItem
            aria-label={`引用${label}`}
            onSelect={() => {
              selectedOtherTarget.current = true;
              quote(text);
              report("已引用到草稿，尚未发送");
            }}
          >
            引用到输入框
          </ContextMenuItem>
        )}
        {trace && (
          <ContextMenuItem
            onSelect={() => {
              selectedOtherTarget.current = true;
              trace();
            }}
          >
            定位到轨迹
          </ContextMenuItem>
        )}
      </ContextMenuContent>
      {feedback && <MessageNotice role="status">{feedback}</MessageNotice>}
      {menu.error && <MessageNotice role="alert">{menu.error}</MessageNotice>}
    </ContextMenu>
  );
}
