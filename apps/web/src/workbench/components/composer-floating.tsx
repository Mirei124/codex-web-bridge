import { autoUpdate, flip, offset, shift, size, useFloating } from "@floating-ui/react-dom";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PortalContainer } from "./ui/portal-container";
import "./composer-floating.css";
import { colorClasses } from "./ui/color-classes";
import { usePresentationMenu } from "./use-presentation-menu";

/** A composer overlay belongs to its anchor's window, including detached tabs. */
export function ComposerFloating({
  anchor,
  children,
  close,
  suspendDismiss = false,
  focusOnOpen = false,
  align = "start",
  matchWidth = false,
  heightLimit = 520,
}: {
  anchor: HTMLElement;
  children: ReactNode;
  close(restoreFocus: boolean): void;
  suspendDismiss?: boolean;
  focusOnOpen?: boolean;
  align?: "start" | "end";
  matchWidth?: boolean;
  heightLimit?: number;
}) {
  const latest = useRef({ close, suspendDismiss });
  latest.current = { close, suspendDismiss };
  const owner = anchor.ownerDocument;
  const { refs, floatingStyles } = useFloating({
    elements: { reference: anchor },
    strategy: "fixed",
    placement: align === "start" ? "top-start" : "top-end",
    whileElementsMounted: autoUpdate,
    middleware: [
      offset(6),
      flip(),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableWidth, availableHeight, rects, elements }) {
          Object.assign(elements.floating.style, {
            maxWidth: `${Math.max(0, availableWidth)}px`,
            maxHeight: `${Math.max(0, Math.min(heightLimit, availableHeight))}px`,
            ...(matchWidth ? { width: `${rects.reference.width}px` } : {}),
          });
        },
      }),
    ],
  });
  useEffect(() => {
    const pointer = (event: PointerEvent) => {
      if (latest.current.suspendDismiss) return;
      const path = event.composedPath();
      if (path.includes(anchor) || (refs.floating.current && path.includes(refs.floating.current))) return;
      latest.current.close(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        latest.current.suspendDismiss
      )
        return;
      event.preventDefault();
      latest.current.close(true);
    };
    owner.addEventListener("pointerdown", pointer, true);
    owner.addEventListener("keydown", escape);
    if (focusOnOpen)
      refs.floating.current?.querySelector<HTMLElement>("input, button, textarea")?.focus({ preventScroll: true });
    return () => {
      owner.removeEventListener("pointerdown", pointer, true);
      owner.removeEventListener("keydown", escape);
    };
  }, [anchor, owner, refs.floating, focusOnOpen]);
  return createPortal(
    <PortalContainer.Provider value={owner.body}>
      <div
        data-composer-floating=""
        className={`composer-floating-panel ${colorClasses.popover} ${colorClasses.floatingShadow}`}
        ref={refs.setFloating}
        style={floatingStyles}
      >
        {children}
      </div>
    </PortalContainer.Provider>,
    owner.body,
  );
}

/** Mention suggestions open automatically without moving focus away from the textarea. */
export function ComposerMentionFloating({
  anchor,
  children,
  close,
  preparePresentation,
}: {
  anchor: HTMLElement;
  children: ReactNode;
  close(restoreFocus: boolean): void;
  preparePresentation?: () => Promise<() => void>;
}) {
  const menu = usePresentationMenu({ preparePresentation, failureMessage: "无法确认网页隐藏，请重试路径查找。" });
  useEffect(() => {
    if (preparePresentation) void menu.changeOpen(true);
  }, []);
  if (menu.error) return <p role="alert">{menu.error}</p>;
  if (preparePresentation && !menu.open) return null;
  return (
    <ComposerFloating anchor={anchor} close={close} matchWidth heightLimit={300}>
      {children}
    </ComposerFloating>
  );
}
