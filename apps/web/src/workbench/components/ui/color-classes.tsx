/** Shared semantic color treatments. The .tsx extension matches the workbench Tailwind source scan. */
export const colorClasses = {
  brand: "bg-primary text-primary-foreground",
  sidebar: "bg-sidebar text-sidebar-foreground",
  sidebarAction:
    "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground",
  card: "bg-card text-card-foreground",
  muted: "bg-muted text-muted-foreground",
  popover: "bg-popover text-popover-foreground accent-primary",
  floatingShadow: "shadow-[var(--shadow-floating)]",
  menuShadow: "shadow-[var(--shadow-menu)]",
  menuHighlight: "data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
  selected: "[&.selected]:bg-accent [&.selected]:text-accent-foreground",
  hoverSelected:
    "hover:bg-accent hover:text-accent-foreground [&.selected]:bg-accent [&.selected]:text-accent-foreground",
  pressed: "aria-pressed:bg-accent aria-pressed:text-accent-foreground",
  segmentedTab: "text-muted-foreground aria-selected:bg-background aria-selected:text-foreground",
  secondaryCaption: "text-secondary-foreground",
  mutedCaption: "text-muted-foreground",
  current: "[&[aria-current]]:bg-accent [&[aria-current]]:text-accent-foreground",
  resizeFocus: "focus-visible:bg-accent",
  cardActions:
    "[&>button]:bg-card [&>button]:text-card-foreground [&>button:hover]:bg-accent [&>button:hover]:text-accent-foreground",
  inlineCode:
    "[&_p>code]:bg-muted [&_p>code]:text-muted-foreground [&_li>code]:bg-muted [&_li>code]:text-muted-foreground",
  backdrop: "backdrop:bg-shadow-color/40",
  interactiveRow:
    "group/color-row hover:bg-accent hover:text-accent-foreground aria-pressed:bg-accent aria-pressed:text-accent-foreground",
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
