import { useId, useRef } from "react";
import { ChevronDown, Filter, X } from "lucide-react";
import { Button } from "./ui/button";
import { IconButton } from "./ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { usePresentationMenu } from "./use-presentation-menu";

export interface FilterDimension {
  label: string;
  shortLabel?: string;
  hideCount?: boolean;
  single?: boolean;
  options: readonly { value: string; label: string }[];
  selected: readonly string[];
  onChange(values: string[]): void;
}

export function MultiFilterBar({
  dimensions,
  clear,
  clearInHeader,
  triggerId,
  compact,
  className,
  label = "筛选列表",
  children,
  renderHeader,
  collapsedContent,
  expandedContent,
  preparePresentation,
}: {
  dimensions: readonly FilterDimension[];
  clear?: () => void;
  clearInHeader?: boolean;
  triggerId?: string;
  compact?: boolean;
  className?: string;
  label?: string;
  children?: React.ReactNode;
  renderHeader?: (trigger: React.ReactNode) => React.ReactNode;
  collapsedContent?: React.ReactNode;
  expandedContent?: React.ReactNode;
  preparePresentation?: () => Promise<() => void>;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const { open, opening, error, close, changeOpen } = usePresentationMenu({
    preparePresentation,
    failureMessage: "无法打开筛选，请重试。",
  });
  const reset = open && clear && (
    <Button type="button" variant="ghost" size="icon-sm" onClick={clear} aria-label="重置筛选" title="重置筛选">
      <X aria-hidden />
    </Button>
  );
  const toggleFilters = () => void changeOpen(!open && !opening);
  const filterTrigger = renderHeader ? (
    <IconButton
      label={label}
      icon={<Filter aria-hidden />}
      ref={trigger}
      id={triggerId}
      aria-expanded={open}
      aria-controls={id}
      onClick={toggleFilters}
    />
  ) : (
    <Button
      type="button"
      variant={open ? "secondary" : "outline"}
      size={compact ? "icon-sm" : "sm"}
      className="flex-none"
      ref={trigger}
      id={triggerId}
      aria-label={label}
      aria-expanded={open}
      aria-controls={id}
      title={label}
      onClick={toggleFilters}
    >
      <Filter aria-hidden />
      {!compact && label}
    </Button>
  );
  return (
    <div className={`min-w-0 ${renderHeader ? "flex min-h-0 flex-col" : ""} ${className ?? ""}`}>
      {renderHeader ? (
        renderHeader(filterTrigger)
      ) : (
        <div className="flex items-center gap-2">
          {children}
          {filterTrigger}
          {clearInHeader && reset}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div
        id={id}
        role="group"
        aria-label={label}
        className={`flex flex-wrap items-center gap-1 mt-2 mb-1 hidden:hidden ${renderHeader ? "min-h-0 overflow-y-auto" : ""}`}
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || (event.target as HTMLElement).closest("[role=menu]")) return;
          event.preventDefault();
          close();
          trigger.current?.focus();
        }}
      >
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
              <DropdownMenuContent align="start" aria-label={dimension.label} size="compact">
                {dimension.single ? (
                  <DropdownMenuRadioGroup
                    value={dimension.selected[0] ?? ""}
                    onValueChange={(value) => dimension.onChange([value])}
                  >
                    {dimension.options.map(({ value, label }) => (
                      <DropdownMenuRadioItem key={value} value={value}>
                        {label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                ) : (
                  dimension.options.map(({ value, label }) => (
                    <DropdownMenuCheckboxItem
                      key={value}
                      checked={dimension.selected.includes(value)}
                      onSelect={(event) => event.preventDefault()}
                      onCheckedChange={(checked) =>
                        dimension.onChange(
                          checked
                            ? [...dimension.selected, value]
                            : dimension.selected.filter((item) => item !== value),
                        )
                      }
                    >
                      {label}
                    </DropdownMenuCheckboxItem>
                  ))
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
        {open && expandedContent}
        {(!clearInHeader || renderHeader) && reset}
      </div>
      {!open && collapsedContent}
    </div>
  );
}
