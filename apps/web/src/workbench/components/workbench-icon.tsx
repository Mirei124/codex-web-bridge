import {
  BookOpen,
  CalendarClock,
  Cpu,
  Folder,
  Globe2,
  House,
  Layers,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeft,
  Pencil,
  Server,
  Settings,
  Sun,
  Users,
  type LucideIcon,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  conversation: MessageSquare,
  folder: Folder,
  rename: Pencil,
  home: House,
  panel: PanelLeft,
  theme: Moon,
  sun: Sun,
  logout: LogOut,
  browser: Globe2,
  cron: CalendarClock,
  groups: Users,
  knowledge: BookOpen,
  resources: Layers,
  "engine-configurations": Cpu,
  devices: Monitor,
  preferences: Settings,
  "local-server": Server,
};

export function WorkbenchIcon({ name, className }: { name: string; className?: string }) {
  const Icon = icons[name] ?? Layers;
  return <Icon aria-hidden className={`size-[var(--brand-icon-size)] ${className ?? ""}`} />;
}
