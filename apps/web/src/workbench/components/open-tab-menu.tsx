import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./ui/context-menu";
import { cloneElement, type ReactElement, type MouseEventHandler, type KeyboardEventHandler, useRef } from "react";

/** Row actions only navigate to the authorized workbench target. */
export function OpenTabMenu({
  children,
  open,
}: {
  children: ReactElement<{
    onAuxClick?: MouseEventHandler<HTMLElement>;
    onKeyDown?: KeyboardEventHandler<HTMLElement>;
    onContextMenu?: MouseEventHandler<HTMLElement>;
  }>;
  open: () => void;
}) {
  const source = useRef<HTMLElement | null>(null);
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        {cloneElement(children, {
          onContextMenu(event) {
            children.props.onContextMenu?.(event);
            if (!event.defaultPrevented) source.current = event.currentTarget;
          },
          onAuxClick(event) {
            children.props.onAuxClick?.(event);
            if (!event.defaultPrevented && event.button === 1) {
              event.preventDefault();
              open();
            }
          },
          onKeyDown(event) {
            children.props.onKeyDown?.(event);
            if (event.defaultPrevented || (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")))
              return;
            const node = event.currentTarget;
            const owner = node.ownerDocument.defaultView;
            if (!owner) return;
            event.preventDefault();
            const bounds = node.getBoundingClientRect();
            node.dispatchEvent(
              new owner.MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: bounds.left + 8,
                clientY: bounds.top + 8,
              }),
            );
          },
        })}
      </ContextMenuTrigger>
      <ContextMenuContent restoreFocus={() => source.current}>
        <ContextMenuItem onSelect={open}>在新标签中打开</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
