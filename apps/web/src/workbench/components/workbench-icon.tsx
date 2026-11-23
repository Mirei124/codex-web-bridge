import {
  IconComment,
  IconFolder,
  IconEdit,
  IconHome,
  IconSidebar,
  IconMoon,
  IconSun,
  IconExit,
  IconGlobe,
  IconShield,
  IconCalendar,
  IconUserGroup,
  IconBookStroked,
  IconApps,
  IconConfigStroked,
  IconDesktop,
  IconSetting,
  IconServer,
} from "@douyinfe/semi-icons";
const icons: Record<string, typeof IconApps> = {
  conversation: IconComment,
  folder: IconFolder,
  rename: IconEdit,
  home: IconHome,
  panel: IconSidebar,
  theme: IconMoon,
  sun: IconSun,
  logout: IconExit,
  browser: IconGlobe,
  authorizations: IconShield,
  cron: IconCalendar,
  groups: IconUserGroup,
  knowledge: IconBookStroked,
  resources: IconApps,
  "engine-configurations": IconConfigStroked,
  devices: IconDesktop,
  preferences: IconSetting,
  "local-server": IconServer,
};
/** Library symbols are decorative; each interactive control supplies its own accessible name. */
export function WorkbenchIcon({ name, className }: { name: string; className?: string }) {
  const Icon = icons[name] ?? IconApps;
  return <Icon aria-hidden className={className} />;
}
