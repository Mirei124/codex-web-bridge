import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ArrowUp, File, Folder } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./dialog";
import { PortalContainer, usePortalContainer } from "./portal-container";
import { Button } from "./button";
import { Input } from "./input";
import { Label } from "./label";
import { ItemButton, ItemContent } from "./item";
import { FieldDescription } from "./field-description";
import { FormError } from "./status";

export const SourceInvokerContext = createContext<(() => HTMLElement | null) | undefined>(undefined);

export function restoreSourceFocus(invoker: HTMLElement | null | undefined, valid = () => true) {
  const owner = invoker?.ownerDocument;
  const view = owner?.defaultView;
  if (!invoker || !owner || !view) return;
  const stop = () => {
    observer.disconnect();
    owner.removeEventListener("focusin", cancelOnFocus);
    view.removeEventListener("pagehide", stop);
  };
  const check = () => {
    if (!valid() || !invoker.isConnected) return stop();
    const focused = owner.activeElement;
    if (focused !== owner.body && focused !== owner.documentElement && focused !== null) {
      if (!focused.closest('[role="dialog"]')) stop();
      return;
    }
    if (invoker.matches(":disabled")) return;
    stop();
    invoker.focus();
  };
  const cancelOnFocus = (event: FocusEvent) => {
    if (event.target !== owner.body && event.target !== owner.documentElement) stop();
  };
  const observer = new view.MutationObserver(check);
  observer.observe(owner.documentElement, {
    attributes: true,
    attributeFilter: ["disabled"],
    childList: true,
    subtree: true,
  });
  owner.addEventListener("focusin", cancelOnFocus);
  view.addEventListener("pagehide", stop, { once: true });
  view.requestAnimationFrame(check);
}

interface SourceEntry {
  name: string;
  path: string;
  kind?: "directory" | "file";
  symlink?: boolean;
}

interface SourceListing {
  path: string;
  parent: string | null;
  cursor?: string | null;
  entries: SourceEntry[];
}

interface SourcePickerProps {
  title: string;
  description: ReactNode;
  pathLabel: string;
  path: string;
  onPath(path: string): void;
  onLoad(path?: string, cursor?: string): void;
  listing?: SourceListing;
  busy: boolean;
  error?: string;
  selected?: string;
  onSelectFile?(path: string): void;
  confirmLabel: string;
  onConfirm(): void;
  onCancel(): void;
  listLabel: string;
  pageLabel: string;
  emptyLabel: string;
  formLabel?: string;
  openLabel?: string;
  placeholder?: string;
  pathEditableWhileBusy?: boolean;
  allowEmptyPath?: boolean;
  cancelDisabled?: boolean;
  selectedLabel?: string;
  hideClose?: boolean;
  restoreInvoker?: boolean;
  sourceInvoker?: HTMLElement;
}

export function SourcePickerDialog({
  title,
  description,
  pathLabel,
  path,
  onPath,
  onLoad,
  listing,
  busy,
  error,
  selected,
  onSelectFile,
  confirmLabel,
  onConfirm,
  onCancel,
  listLabel,
  pageLabel,
  emptyLabel,
  formLabel,
  openLabel = "打开目录",
  placeholder,
  pathEditableWhileBusy,
  allowEmptyPath,
  cancelDisabled,
  selectedLabel,
  hideClose,
  restoreInvoker = true,
  sourceInvoker,
}: SourcePickerProps) {
  const id = useId();
  const pathInput = useRef<HTMLInputElement>(null);
  const listRegion = useRef<HTMLDivElement>(null);
  const returningToPath = useRef(false);
  const container = usePortalContainer();
  const getInvoker = useContext(SourceInvokerContext);
  const [invoker] = useState(() => {
    if (sourceInvoker) return sourceInvoker;
    const owner = container?.ownerDocument ?? document;
    const active = owner.activeElement;
    const remembered = getInvoker?.();
    if (remembered?.isConnected && remembered.ownerDocument.hasFocus()) return remembered;
    if (active instanceof (owner.defaultView?.HTMLElement ?? HTMLElement) && active !== owner.body) return active;
    return remembered?.ownerDocument === owner ? remembered : null;
  });
  const sourceWindow = invoker?.ownerDocument.defaultView ?? container?.ownerDocument.defaultView;
  useEffect(() => {
    const closeWindow = () => onCancel();
    sourceWindow?.addEventListener("pagehide", closeWindow);
    return () => sourceWindow?.removeEventListener("pagehide", closeWindow);
  }, [sourceWindow, onCancel]);
  const confirmDisabled = busy || !listing || path !== listing.path || (!!selectedLabel && !selected);
  const load = (next?: string, cursor?: string, fromPath = false) => {
    if (busy) return;
    returningToPath.current = fromPath;
    listRegion.current?.focus({ preventScroll: true });
    onLoad(next, cursor);
  };
  useEffect(() => {
    if (listRegion.current) listRegion.current.scrollTop = 0;
  }, [listing]);
  useEffect(() => {
    if (!busy && returningToPath.current) {
      returningToPath.current = false;
      const input = pathInput.current;
      if (input && input.ownerDocument.activeElement === listRegion.current) input.focus();
    }
  }, [busy]);
  return (
    <PortalContainer.Provider value={invoker?.ownerDocument.body ?? container}>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onCancel();
        }}
      >
        <DialogContent
          hideClose={hideClose}
          closeLabel="关闭来源选择"
          className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-[var(--source-picker-width)] flex-col overflow-hidden"
          onInteractOutside={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => {
            if (restoreInvoker) {
              event.preventDefault();
              restoreSourceFocus(invoker);
            }
          }}
        >
          <div className="min-h-0 space-y-3 overflow-y-auto p-1">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
            <form
              aria-label={formLabel}
              className="grid min-w-0 gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                load(path, undefined, true);
              }}
            >
              <Label htmlFor={`${id}-path`}>{pathLabel}</Label>
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  ref={pathInput}
                  id={`${id}-path`}
                  name="directory"
                  value={path}
                  onChange={(event) => onPath(event.target.value)}
                  disabled={busy && !pathEditableWhileBusy}
                  placeholder={placeholder}
                />
                <Button type="submit" variant="outline" disabled={busy || (!allowEmptyPath && !path)}>
                  {openLabel}
                </Button>
              </div>
            </form>
            {error && <FormError>{error}</FormError>}
            <div
              ref={listRegion}
              role="region"
              aria-label={listLabel}
              aria-busy={busy}
              tabIndex={0}
              className="min-w-0 max-h-[40dvh] overflow-y-auto rounded-md border border-border p-2"
            >
              {listing?.parent && (
                <ItemButton size="compact" disabled={busy} onClick={() => load(listing.parent!)}>
                  <ArrowUp aria-hidden className="size-4 shrink-0" />
                  <ItemContent>上一级目录</ItemContent>
                </ItemButton>
              )}
              {listing?.entries.map((entry) => {
                const directory = entry.kind !== "file";
                const Icon = directory ? Folder : File;
                return (
                  <ItemButton
                    size="compact"
                    key={entry.path}
                    data-selected={selected === entry.path || undefined}
                    disabled={busy}
                    aria-pressed={!directory ? selected === entry.path : undefined}
                    onClick={() => (directory ? load(entry.path) : onSelectFile?.(entry.path))}
                  >
                    <Icon aria-hidden className="size-4 shrink-0" />
                    <ItemContent>
                      {entry.name}
                      {entry.kind ? (directory ? " · 目录" : " · 文件") : ""}
                      {entry.symlink ? " · 链接" : ""}
                    </ItemContent>
                  </ItemButton>
                );
              })}
              {busy && <FieldDescription role="status">正在读取目录…</FieldDescription>}
              {listing && !busy && !error && !listing.entries.length && (
                <FieldDescription>{emptyLabel}</FieldDescription>
              )}
              {listing?.cursor && (
                <ItemButton size="compact" disabled={busy} onClick={() => load(listing.path, listing.cursor!)}>
                  <ItemContent>{pageLabel}</ItemContent>
                </ItemButton>
              )}
            </div>
            {selectedLabel && (
              <div className="grid gap-2">
                <Label htmlFor={`${id}-selected`}>{selectedLabel}</Label>
                <Input id={`${id}-selected`} readOnly value={selected ?? ""} />
              </div>
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button type="button" variant="outline" disabled={cancelDisabled} onClick={onCancel}>
              取消
            </Button>
            <Button type="button" disabled={confirmDisabled} onClick={onConfirm}>
              {busy ? "正在读取…" : confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PortalContainer.Provider>
  );
}
