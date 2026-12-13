import { type ComponentProps, type ReactNode } from "react";
import { Button } from "@/workbench/components/ui/button";
import type { LucideIcon } from "lucide-react";
import { X } from "lucide-react";

export function IconButton({
  icon: Icon,
  label,
  ...props
}: ComponentProps<typeof Button> & { icon: LucideIcon; label: string }) {
  return (
    <Button type="button" size="icon" variant="ghost" title={label} aria-label={label} {...props}>
      <Icon size={17} />
    </Button>
  );
}

export function SidePanel({
  title,
  children,
  close,
  width,
  resize,
  limits,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  width?: number;
  resize?: (width: number) => void;
  limits?: { min: number; max: number };
}) {
  return (
    <aside className="pilot-pane" aria-label={title} style={width === undefined ? undefined : { width }}>
      {resize && width !== undefined && (
        <div
          className="pilot-resize"
          role="separator"
          aria-label="调整工作区宽度"
          aria-orientation="vertical"
          aria-valuemin={limits?.min}
          aria-valuemax={limits?.max}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={(event) => {
            event.preventDefault();
            const x = event.clientX;
            const target = event.currentTarget;
            target.setPointerCapture(event.pointerId);
            target.onpointermove = (move) => resize(width + x - move.clientX);
            target.onlostpointercapture = () => {
              target.onpointermove = null;
            };
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            resize(width + (event.key === "ArrowLeft" ? 24 : -24));
          }}
        />
      )}
      <header className="pilot-pane-head">
        <h2>{title}</h2>
        <IconButton icon={X} label="关闭详情" onClick={close} />
      </header>
      <div className="pilot-pane-body">{children}</div>
    </aside>
  );
}
