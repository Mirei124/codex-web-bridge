import type { ReactNode } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs";

const sections = [
  ["members", "成员"],
  ["collaboration", "协作"],
  ["settings", "设置"],
] as const;

export type GroupDetailTab = (typeof sections)[number][0];

export function GroupDetailTabs({
  value,
  hidden,
  onChange,
  panels,
}: {
  value: GroupDetailTab;
  hidden?: boolean;
  onChange(value: GroupDetailTab): void;
  panels: Record<GroupDetailTab, ReactNode>;
}) {
  return (
    <Tabs
      value={value}
      hidden={hidden}
      onValueChange={(next) => {
        const section = sections.find(([key]) => key === next);
        if (section) onChange(section[0]);
      }}
      activationMode="manual"
      className="min-w-0"
    >
      <TabsList aria-label="群详情分类">
        {sections.map(([key, label]) => (
          <TabsTrigger key={key} value={key}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {sections.map(([key]) => (
        <TabsContent key={key} value={key} forceMount hidden={value !== key} className="data-[state=inactive]:hidden">
          {panels[key]}
        </TabsContent>
      ))}
    </Tabs>
  );
}
