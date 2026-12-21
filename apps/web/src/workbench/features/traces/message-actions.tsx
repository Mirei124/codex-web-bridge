import { useEffect, useRef, useState, type ReactNode } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { useColorScopeAttributes, useMenuHighlightScopeProps } from "../../components/ui/color-scope";
import { usePortalContainer } from "../../components/ui/portal-container";
import "./message-actions.css";
export async function copyMessage(
  text: string,
  document = globalThis.document,
  native?: (text: string) => Promise<void>,
) {
  if (native) return native(text);
  const window = document.defaultView;
  const clipboard = window?.navigator.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
    } catch {
      throw Error("剪贴板写入被拒绝。请选中文字后使用系统复制快捷键，或检查浏览器的站点权限。");
    }
    return;
  }
  // Explicit HTTP support: keep this fallback synchronous within the user's click activation.
  const active = document.activeElement,
    selection = window?.getSelection(),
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
    if (active instanceof (window?.HTMLElement ?? HTMLElement)) active.focus({ preventScroll: true });
    if (selection) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}
export function MessageActions({
  text,
  label,
  quote,
  trace,
  children,
}: {
  text: string;
  label: string;
  quote(text: string): void;
  trace?(): void;
  children: ReactNode;
}) {
  const container = usePortalContainer();
  const colorScope = useColorScopeAttributes();
  const highlight = useMenuHighlightScopeProps();
  const [menuDocument, setMenuDocument] = useState<Document>();
  const trigger = useRef<HTMLDivElement>(null);
  const copied = useRef(text);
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
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        <div
          className="conversation-message-text"
          aria-label={label}
          tabIndex={0}
          ref={trigger}
          onContextMenu={(event) => {
            const owner = event.currentTarget.ownerDocument;
            setMenuDocument(owner);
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
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal container={menuDocument?.body ?? container}>
        <ContextMenu.Content {...colorScope} className="message-context-menu" aria-label={`${label}操作`}>
          <ContextMenu.Item
            {...highlight}
            aria-label={`复制${label}`}
            onSelect={() => {
              const native = globalThis.window.workbench?.copyWorkbenchText;
              void copyMessage(
                copied.current,
                trigger.current?.ownerDocument,
                native &&
                  (async (text) => {
                    if (!(await native(text)).ok) throw Error("复制失败，请选中文字后使用系统复制快捷键。");
                  }),
              )
                .then(() => report("已复制"))
                .catch((error: unknown) => report(error instanceof Error ? error.message : "复制失败，请手动复制。"));
            }}
          >
            复制
          </ContextMenu.Item>
          <ContextMenu.Item
            {...highlight}
            aria-label={`引用${label}`}
            onSelect={() => {
              quote(text);
              report("已引用到草稿，尚未发送");
            }}
          >
            引用到输入框
          </ContextMenu.Item>
          {trace && (
            <ContextMenu.Item {...highlight} onSelect={trace}>
              定位到轨迹
            </ContextMenu.Item>
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
      {feedback && (
        <span role="status" className="message-action-feedback">
          {feedback}
        </span>
      )}
    </ContextMenu.Root>
  );
}
