import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Filter, X } from "lucide-react";
import { Button } from "./ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { errorMessage } from "../client";
import "./multi-filter-bar.css";

export interface FilterDimension {
  label: string;
  shortLabel?: string;
  hideCount?: boolean;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  onChange(values: string[]): void;
}

export function MultiFilterBar({
  dimensions,
  clear,
  clearInHeader,
  compact,
  label = "筛选列表",
  children,
  expandedFields,
  preparePresentation,
}: {
  dimensions: readonly FilterDimension[];
  clear?: () => void;
  clearInHeader?: boolean;
  compact?: boolean;
  label?: string;
  children?: React.ReactNode;
  expandedFields?: React.ReactNode;
  preparePresentation?: () => Promise<() => void>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const release = useRef<() => void>(undefined);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string>();
  const close = () => {
    generation.current++;
    setOpen(false);
    setOpening(false);
  };
  useEffect(
    () => () => {
      generation.current++;
      release.current?.();
      release.current = undefined;
    },
    [],
  );
  useEffect(() => {
    if (open || opening) return;
    release.current?.();
    release.current = undefined;
  }, [open, opening]);
  const toggle = async () => {
    if (open || opening) {
      close();
      return;
    }
    setError(undefined);
    const ticket = ++generation.current;
    setOpening(true);
    try {
      const restore = await preparePresentation?.();
      if (ticket !== generation.current) {
        restore?.();
        return;
      }
      release.current = restore;
      setOpen(true);
    } catch (failure) {
      if (ticket === generation.current) setError(errorMessage(failure, "无法打开筛选，请重试。"));
    } finally {
      if (ticket === generation.current) setOpening(false);
    }
  };
  const reset = open && clear && (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="multi-filter-clear"
      onClick={clear}
      aria-label="重置筛选"
      title="重置筛选"
    >
      <X aria-hidden />
    </Button>
  );
  return (
    <div className="multi-filter">
      <div className="multi-filter-trigger-row">
        {children}
        <Button
          type="button"
          variant={open ? "secondary" : "outline"}
          size={compact ? "icon" : "sm"}
          className="multi-filter-trigger"
          data-compact={compact || undefined}
          ref={trigger}
          aria-label={label}
          aria-expanded={open}
          aria-controls={id}
          title={label}
          onClick={() => void toggle()}
        >
          <Filter aria-hidden />
          {!compact && label}
        </Button>
        {clearInHeader && reset}
      </div>
      {error && <p role="alert">{error}</p>}
      <div
        id={id}
        role="group"
        aria-label={label}
        className="multi-filter-fields"
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || (event.target as HTMLElement).closest("[role=menu]")) return;
          event.preventDefault();
          close();
          trigger.current?.focus();
        }}
      >
        {open && expandedFields}
        {open &&
          dimensions.map((dimension) => (
            <DropdownMenu key={dimension.label} modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={dimension.label}
                  disabled={!dimension.options.length}
                >
                  {dimension.shortLabel ?? dimension.label}
                  {!dimension.hideCount && !!dimension.selected.length && <span>{dimension.selected.length}</span>}
                  <ChevronDown aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" aria-label={dimension.label} className="multi-filter-options">
                {dimension.options.map(({ value, label }) => (
                  <DropdownMenuCheckboxItem
                    key={value}
                    checked={dimension.selected.includes(value)}
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={(checked) =>
                      dimension.onChange(
                        checked ? [...dimension.selected, value] : dimension.selected.filter((item) => item !== value),
                      )
                    }
                  >
                    {label}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
        {!clearInHeader && reset}
      </div>
    </div>
  );
}
