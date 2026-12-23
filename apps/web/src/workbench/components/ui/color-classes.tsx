/** Shared semantic color treatments. The .tsx extension matches the workbench Tailwind source scan. */
export const colorClasses = {
  sidebar: "bg-sidebar text-sidebar-foreground",
  sidebarAction:
    "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground",
  muted: "bg-muted text-muted-foreground",
  popover: "bg-popover text-popover-foreground accent-primary",
  floatingShadow: "shadow-[var(--shadow-floating)]",
  menuShadow: "shadow-[var(--shadow-menu)]",
  menuHighlight: "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
  resizeFocus:
    "focus-visible:bg-accent focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
  chartLabel:
    "text-chart-label group-hover/color-row:text-accent-foreground group-aria-pressed/color-row:text-accent-foreground",
  mutedLabel:
    "text-muted-foreground group-hover/color-row:text-accent-foreground group-aria-pressed/color-row:text-accent-foreground",
  emphasisLabel:
    "text-emphasis-label group-hover/color-row:text-accent-foreground group-aria-pressed/color-row:text-accent-foreground",
  selectedDescendant: "[&_[data-trace-selected]]:bg-accent [&_[data-trace-selected]]:text-accent-foreground",
  chartSeriesOne: "bg-chart-1",
  chartSeriesTwo: "bg-chart-2",
};

// Shared text and separator treatments for plain structural elements.
export const presentationClasses = {
  sectionLabel: "text-sm font-medium",
  caption: "text-xs",
  mutedCaption: "text-xs text-muted-foreground",
  mutedText: "text-muted-foreground",
  dividerBottom: "border-b border-border",
  dividerTop: "border-t border-border",
  navigationSurface: "bg-nav",
  dropTarget: "border border-dashed border-current",
  responsiveSideDivider: "border-s border-border max-workbench-compact:border-s-0 max-workbench-compact:border-t",
};
