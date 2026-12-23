import { PanelHeader } from "../../components/ui/panel";
import { Switch } from "../../components/ui/switch";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { createContext, useContext, useEffect, useId, useState } from "react";
import { browserNotificationSupport } from "./browser";

export type NotificationClient = "electron" | "dashboard";
export interface NotificationPreferences {
  enabled: boolean;
  completed: boolean;
}

export function useNotificationPreferences(kind: NotificationClient) {
  const key = `cwb-client-notifications-${kind}`;
  const read = (): NotificationPreferences => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) ?? "null");
      if (typeof stored?.enabled === "boolean" && typeof stored.completed === "boolean") return stored;
    } catch {
      // A browser profile may disallow persistent preferences.
    }
    return { enabled: kind === "electron", completed: false };
  };
  const [value, setValue] = useState(read);
  const [permission, setPermission] = useState(() => window.Notification?.permission);
  const [requesting, setRequesting] = useState(false);
  const unsupported = kind === "dashboard" ? browserNotificationSupport() : undefined;
  const save = (preferences: NotificationPreferences) => {
    setValue(preferences);
    try {
      localStorage.setItem(key, JSON.stringify(preferences));
    } catch {
      // Keep current-page settings usable.
    }
  };
  useEffect(() => {
    const reload = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setValue(read());
    };
    const refresh = () => setPermission(window.Notification?.permission);
    window.addEventListener("storage", reload);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", reload);
      window.removeEventListener("focus", refresh);
    };
  }, [key]);
  return {
    value,
    kind,
    unsupported,
    active: value.enabled && (kind === "electron" || (!unsupported && permission === "granted")),
    permission: kind === "dashboard" ? permission : undefined,
    requesting,
    async enable(enabled: boolean) {
      if (!enabled || kind === "electron") {
        save({ ...value, enabled });
        return;
      }
      if (unsupported || requesting || window.Notification.permission === "denied") return;
      setRequesting(true);
      try {
        const result =
          window.Notification.permission === "granted" ? "granted" : await window.Notification.requestPermission();
        setPermission(result);
        save({ ...value, enabled: result === "granted" });
      } catch {
        setPermission(window.Notification.permission);
      } finally {
        setRequesting(false);
      }
    },
    complete: (completed: boolean) => save({ ...value, completed }),
  };
}

export const NotificationPreferencesContext = createContext<ReturnType<typeof useNotificationPreferences> | undefined>(
  undefined,
);

export function ClientNotificationSettings() {
  const id = useId();
  const settings = useContext(NotificationPreferencesContext);
  if (!settings) return null;
  const denied = settings.permission === "denied";
  return (
    <section aria-label="客户端通知" className="flex flex-col gap-2">
      <PanelHeader>
        <h2>客户端通知</h2>
      </PanelHeader>
      <div className="relative flex items-center gap-2">
        <Switch
          id={`${id}-enabled`}
          aria-describedby={`${id}-description`}
          checked={settings.value.enabled}
          disabled={settings.requesting || (!settings.value.enabled && (!!settings.unsupported || denied))}
          onCheckedChange={(checked) => void settings.enable(checked === true)}
        />
        <Label htmlFor={`${id}-enabled`}>系统通知</Label>
      </div>
      <FieldDescription id={`${id}-description`}>
        {settings.unsupported ??
          (denied ? "浏览器已禁止通知，请到站点权限中允许。" : "收到审批或提问时提醒。偏好只保存在当前客户端。")}
      </FieldDescription>
      <div className="relative flex items-center gap-2">
        <Switch
          id={`${id}-completed`}
          checked={settings.value.completed}
          disabled={!settings.active}
          onCheckedChange={(checked) => settings.complete(checked === true)}
        />
        <Label htmlFor={`${id}-completed`}>执行完成时也提醒</Label>
      </div>
    </section>
  );
}
