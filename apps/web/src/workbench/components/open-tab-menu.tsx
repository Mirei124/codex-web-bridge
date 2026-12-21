import { colorClasses } from "./ui/color-classes";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { cloneElement, type ReactElement, type MouseEventHandler, type KeyboardEventHandler } from "react";
import { usePortalContainer } from "./ui/portal-container";

/** Row actions only navigate to the authorized workbench target. */
export function OpenTabMenu({
  children,
  open,
}: {
  children: ReactElement<{
    onAuxClick?: MouseEventHandler<HTMLElement>;
    onKeyDown?: KeyboardEventHandler<HTMLElement>;
  }>;
  open: () => void;
}) {
  const container = usePortalContainer();
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>
        {cloneElement(children, {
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
      </ContextMenu.Trigger>
      <ContextMenu.Portal container={container}>
        <ContextMenu.Content className={`message-context-menu ${colorClasses.menuShadow}`}>
          <ContextMenu.Item className={colorClasses.menuHighlight} onSelect={open}>
            在新标签中打开
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
