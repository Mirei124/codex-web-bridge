import { usePortalContainer } from "./portal-container";
import * as React from "react";
import { createPortal } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "./primitive-icons";

import { cn } from "../../lib/utils";

const dialogContentClasses =
  "fixed left-[50%] top-[50%] z-50 grid w-full max-w-lg translate-x-[-50%] translate-y-[-50%] gap-4 border border-border bg-background text-foreground accent-primary p-6 shadow-lg duration-200 sm:rounded-lg";
const dialogCloseClasses =
  "absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground";
const dialogTitleClasses = "text-lg font-semibold leading-none tracking-tight";
const scrollableDialogClasses = "flex max-h-[90dvh] w-[calc(100%-2rem)] flex-col overflow-y-auto";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay ref={ref} className={cn("fixed inset-0 z-50 bg-shadow-color/80", className)} {...props} />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { hideClose?: boolean; closeLabel?: string }
>(({ className, children, hideClose, closeLabel = "Close", ...props }, ref) => (
  <DialogPortal container={usePortalContainer()}>
    <DialogOverlay />
    <DialogPrimitive.Content ref={ref} className={cn(dialogContentClasses, className)} {...props}>
      {children}
      {!hideClose && (
        <DialogPrimitive.Close className={dialogCloseClasses}>
          <X className="h-4 w-4" />
          <span className="sr-only">{closeLabel}</span>
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

function ScrollableDialogContent(props: React.ComponentPropsWithoutRef<typeof DialogContent>) {
  return <DialogContent {...props} className={cn(scrollableDialogClasses, props.className)} />;
}

// Radix FocusScope consults the main document for a dialog portalled into
// another window. Native modality keeps focus within the dialog's document.
type WindowScrollableDialogProps = {
  owner: Document;
  open: boolean;
  title: string;
  closeLabel: string;
  onRequestClose(): void;
  onOpen(): void;
  onClosed(): void;
  children: React.ReactNode;
};

function DetachedScrollableDialog({
  owner,
  open,
  title,
  closeLabel,
  onRequestClose,
  onOpen,
  onClosed,
  children,
}: WindowScrollableDialogProps) {
  const ref = React.useRef<HTMLDialogElement>(null);
  const titleId = React.useId();
  React.useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!open) {
      if (dialog.open) dialog.close();
      onClosed();
      return;
    }
    dialog.showModal();
    onOpen();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [owner, open]);
  const outside = React.useRef(false);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={cn(
        dialogContentClasses,
        scrollableDialogClasses,
        "m-0 overscroll-contain backdrop:bg-shadow-color/80 backdrop:overflow-hidden backdrop:overscroll-contain",
      )}
      onCancel={(event) => {
        event.preventDefault();
        onRequestClose();
      }}
      onPointerDown={(event) => {
        outside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (!outside.current || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          onRequestClose();
        }
      }}
    >
      <h2 id={titleId} className={dialogTitleClasses}>
        {title}
      </h2>
      {children}
      <button type="button" className={dialogCloseClasses} onClick={onRequestClose}>
        <X className="h-4 w-4" />
        <span className="sr-only">{closeLabel}</span>
      </button>
    </dialog>,
    owner.body,
  );
}

export function WindowScrollableDialog(props: WindowScrollableDialogProps) {
  if (props.owner !== document) return <DetachedScrollableDialog {...props} />;
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onRequestClose();
      }}
    >
      <ScrollableDialogContent
        closeLabel={props.closeLabel}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          props.onOpen();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.onClosed();
        }}
      >
        <DialogTitle>{props.title}</DialogTitle>
        {props.children}
      </ScrollableDialogContent>
    </Dialog>
  );
}

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col space-y-1.5 text-center sm:text-left", className)} {...props} />
);
DialogHeader.displayName = "DialogHeader";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)} {...props} />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title ref={ref} className={cn(dialogTitleClasses, className)} {...props} />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description ref={ref} className={cn("text-sm text-muted-foreground", className)} {...props} />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  ScrollableDialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
