import { useEffect, useRef } from "react";
import { clientNotificationTitles, type DesktopBridge } from "@cwb/desktop-contracts";
import { requestKey, takeoverKey } from "../pending/target";
import { BrowserNotificationGate, notificationCardVisible } from "./browser";
import { NotificationObservations, type NotificationSource, type NotificationTarget } from "./events";
import type { useNotificationPreferences } from "./preferences";

export function useNotifications({
  bridge,
  settings,
  sources,
  open,
}: {
  bridge: DesktopBridge;
  settings: ReturnType<typeof useNotificationPreferences>;
  sources: NotificationSource[];
  open: (target: NotificationTarget) => void;
}) {
  const observations = useRef(new NotificationObservations());
  const gate = useRef<BrowserNotificationGate | undefined>(undefined);
  const nativeTargets = useRef(new Map<string, NotificationTarget>());
  const current = useRef({ settings, sources, open });
  current.current = { settings, sources, open };
  const dashboard = settings.kind === "dashboard";

  useEffect(() => {
    if (!dashboard || !settings.active) return;
    const browser = new BrowserNotificationGate();
    gate.current = browser;
    return () => {
      gate.current = undefined;
      browser.close();
    };
  }, [dashboard, settings.active]);

  useEffect(
    () =>
      bridge.onClientNotificationClick?.((id) => {
        const target = nativeTargets.current.get(id);
        if (target) {
          nativeTargets.current.delete(id);
          current.current.open(target);
        }
      }),
    [bridge],
  );

  useEffect(() => {
    for (const source of sources) {
      for (const target of observations.current.observe(source)) {
        if (!settings.active || (target.kind === "completed" && !settings.value.completed)) continue;
        if (dashboard) {
          void gate.current
            ?.deliver(target, () => {
              const latest = current.current;
              if (
                !latest.settings.active ||
                window.Notification.permission !== "granted" ||
                !latest.sources.some(
                  (source) =>
                    source.id === target.source &&
                    (target.kind === "completed"
                      ? latest.settings.value.completed
                      : target.kind === "takeover"
                        ? source.snapshot.browserTakeoverRequests?.some(
                            (request) =>
                              request.state === "pending" &&
                              takeoverKey(request.owner.leaseId, request.id) === target.key,
                          )
                        : source.snapshot.pending.some(
                            (request) => request.state === "pending" && requestKey(request) === target.key,
                          )),
                )
              )
                return;
              const notice = new window.Notification(clientNotificationTitles[target.kind], {
                body: target.sourceLabel,
              });
              notice.onclick = () => {
                window.focus();
                notice.close();
                current.current.open(target);
              };
            })
            .catch(() => {
              // Browser permissions, local storage, or notification support may change while open.
            });
        } else if (bridge.showClientNotification && !notificationCardVisible(target)) {
          const id = crypto.randomUUID();
          if (nativeTargets.current.size >= 100)
            nativeTargets.current.delete(nativeTargets.current.keys().next().value!);
          nativeTargets.current.set(id, target);
          void bridge.showClientNotification({ id, kind: target.kind, sourceLabel: target.sourceLabel }).catch(() => {
            nativeTargets.current.delete(id);
          });
        }
      }
    }
  }, [bridge, dashboard, settings, sources]);
}
