import { ConnectionNotice } from "../../components/ui/status";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Badge } from "../../components/ui/badge";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../../components/ui/item";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../../components/ui/dialog";
import { Shield } from "lucide-react";
import { useWorkbenchClients } from "../../clients-context";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  NotificationPreferencesContext,
  useNotificationPreferences,
  type NotificationClient,
} from "../notifications/preferences";
import { notificationTargets, type NotificationSource, type NotificationTarget } from "../notifications/events";
import { useNotifications } from "../notifications/use-notifications";
import type { WorkbenchShell } from "../../use-workbench-shell";
import { errorMessage } from "../../client";
import { PendingFocusContext } from "./focus";
import { devicePendingItems, type PendingItem } from "./items";
import { primaryPendingSource, workerPendingSource, type PendingFocus } from "./target";
import { BrowserTakeoverContext } from "./takeover-card";

const PendingCenterContext = createContext<{
  count: number;
  open(trigger?: HTMLElement): void;
  focusRequest?(owner: string, item: PendingFocus): void;
}>({
  count: 0,
  open() {},
});
export const usePendingCenter = () => useContext(PendingCenterContext);

export function PendingCenter({
  shell,
  bridge,
  clientKind,
  children,
}: {
  shell: WorkbenchShell;
  bridge: DesktopBridge;
  clientKind: NotificationClient;
  children: ReactNode;
}) {
  const { devicesClient, browserClient } = useWorkbenchClients();
  const devices = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const settings = useNotificationPreferences(clientKind);
  const primaryId = shell.desktop.instanceId;
  const current = useRef({ primaryId, shell });
  current.current = { primaryId, shell };
  const sources: NotificationSource[] = [];
  if (primaryId && shell.ready && shell.snapshot) {
    sources.push({ id: primaryPendingSource(primaryId), label: "主 Server", snapshot: shell.snapshot });
  }
  const items: PendingItem[] =
    primaryId && shell.snapshot
      ? devicePendingItems(shell.snapshot, primaryPendingSource(primaryId), "主 Server", !shell.ready)
      : [];
  if (primaryId && devicesClient.sources.owner === primaryId) {
    for (const host of devices.hosts) {
      const cached = devices.workspaces[host.id];
      const observed = devices.states[host.id];
      if (!cached || (observed?.runtime && observed.runtime.instanceId !== cached.target.instanceId)) continue;
      const source = workerPendingSource(primaryId, host.id, cached.target.instanceId);
      if (shell.ready && observed?.phase === "connected")
        sources.push({ id: source, label: host.name, snapshot: cached.snapshot, target: cached.target });
      items.push(
        ...devicePendingItems(
          cached.snapshot,
          source,
          host.name,
          !shell.ready || observed?.phase !== "connected",
          cached.target,
        ),
      );
    }
  }
  const [focus, setFocus] = useState<PendingFocus>();
  const [notificationStatus, setNotificationStatus] = useState<string>();
  const [visible, setVisible] = useState(false);
  const [prepared, setPrepared] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const opener = useRef<HTMLElement>(undefined);
  const activation = useRef<symbol | undefined>(undefined);
  const cover = useRef<(() => void) | undefined>(undefined);
  const selected = useRef<PendingFocus | undefined>(undefined);
  const reveal = (item?: PendingFocus) => {
    if (cover.current) {
      selected.current = item;
      setVisible(false);
    } else {
      activation.current = undefined;
      if (item) setFocus({ ...item });
    }
  };
  const openNotification = async (item: NotificationTarget) => {
    setNotificationStatus(undefined);
    const initial = current.current;
    const owner = initial.primaryId;
    if (!owner) {
      setNotificationStatus("通知的原执行设备当前不可用。");
      return;
    }
    const target =
      item.route.kind === "devices" && item.route.hostId && item.route.remoteInstanceId
        ? { hostId: item.route.hostId, instanceId: item.route.remoteInstanceId }
        : undefined;
    if (
      item.source !==
      (target ? workerPendingSource(owner, target.hostId, target.instanceId) : primaryPendingSource(owner))
    ) {
      setNotificationStatus("通知属于先前连接的执行设备。");
      return;
    }
    try {
      const snapshot = target
        ? await devicesClient.refreshPendingSnapshot(target, true)
        : await initial.shell.readLatest(owner);
      if (!snapshot) throw new Error("通知的原执行设备当前不可用。");
      if (current.current.primaryId !== owner) return;
      const latest = (
        item.kind === "completed"
          ? notificationTargets({ id: item.source, label: item.sourceLabel, snapshot, target })
          : devicePendingItems(snapshot, item.source, item.sourceLabel, false, target)
      ).find(({ key }) => key === item.key);
      if (!snapshot.conversations.some(({ id }) => id === item.conversationId)) {
        setNotificationStatus("找不到通知的原会话。");
        return;
      }
      if (
        (await current.current.shell.navigate(latest?.route ?? item.route)) === false ||
        current.current.primaryId !== owner
      )
        return;
      reveal(latest);
      if (!latest) setNotificationStatus("原请求已处理或不再等待处理。");
    } catch {
      setNotificationStatus("未能读取通知来源的最新状态。请检查设备连接后再试。");
    }
  };
  useNotifications({ bridge, settings, sources, primaryId, open: (item) => void openNotification(item) });
  const count = useRef(items.length);
  count.current = items.length;
  useEffect(() => {
    if (!shell.ready || !primaryId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (
          (document.visibilityState !== "visible" && !settings.active) ||
          devicesClient.sources.owner !== primaryId ||
          !devicesClient.sources.ownerAvailable
        )
          return;
        await devicesClient.inventory();
        if (!live) return;
        const { hosts } = devicesClient.getSnapshot();
        await Promise.allSettled(
          hosts.map(async ({ id }) => {
            const state = await devicesClient.inspect(id, { stateOnly: true });
            if (live && state?.phase === "connected" && state.runtime)
              await devicesClient.refreshPendingSnapshot({ hostId: id, instanceId: state.runtime.instanceId });
          }),
        );
      } catch {
        // A failed read leaves the last known items for the next observation.
      } finally {
        if (live) timer = setTimeout(() => void poll(), 3000);
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [devicesClient, primaryId, shell.ready, settings.active]);
  const open = useCallback(
    async (trigger?: HTMLElement) => {
      if (!count.current || activation.current) return;
      opener.current = trigger;
      const ticket = Symbol();
      activation.current = ticket;
      setError(undefined);
      try {
        const release = await browserClient.coverPresentation();
        if (activation.current !== ticket || !count.current) {
          if (activation.current === ticket) activation.current = undefined;
          release();
          return;
        }
        cover.current = release;
        setPrepared(true);
        setVisible(true);
      } catch (failure) {
        if (activation.current !== ticket) return;
        activation.current = undefined;
        setError(errorMessage(failure, "无法打开待处理，请重试。"));
      }
    },
    [browserClient],
  );
  useEffect(() => {
    if (!items.length) setVisible(false);
  }, [items.length]);
  useEffect(() => {
    setVisible(false);
    setFocus(undefined);
    return () => {
      selected.current = undefined;
      activation.current = undefined;
      cover.current?.();
      cover.current = undefined;
    };
  }, [primaryId]);
  const choose = async (item: PendingItem) => {
    if (choosing) return;
    setChoosing(true);
    try {
      if ((await shell.navigate(item.route)) === false) return;
      reveal(item);
    } finally {
      setChoosing(false);
    }
  };
  return (
    <NotificationPreferencesContext.Provider value={settings}>
      <PendingCenterContext.Provider
        value={{
          open,
          count: items.length,
          focusRequest: (owner, item) => {
            if (current.current.primaryId === owner) reveal(item);
          },
        }}
      >
        <PendingFocusContext.Provider value={focus}>
          <BrowserTakeoverContext.Provider
            value={{
              items: items.filter(({ takeoverAgentId }) => !!takeoverAgentId),
              browse:
                shell.desktop.browserControl === "native"
                  ? (browserAgentId) => void shell.navigate({ kind: "browser", browserAgentId })
                  : undefined,
            }}
          >
            {children}
          </BrowserTakeoverContext.Provider>
          {notificationStatus && <ConnectionNotice role="status">{notificationStatus}</ConnectionNotice>}
          {error && <p role="alert">{error}</p>}
          {prepared && (
            <Dialog
              open={visible}
              onOpenChange={(open) => {
                if (!open && !choosing) setVisible(false);
              }}
            >
              <DialogContent
                closeLabel="关闭待处理"
                aria-describedby={undefined}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  activation.current = undefined;
                  cover.current?.();
                  cover.current = undefined;
                  setPrepared(false);
                  if (selected.current) {
                    setFocus({ ...selected.current });
                    selected.current = undefined;
                  } else if (opener.current?.isConnected) {
                    opener.current.focus({ preventScroll: true });
                  }
                  opener.current = undefined;
                }}
              >
                <DialogTitle>待处理</DialogTitle>
                {shell.navigationError && <p role="alert">{shell.navigationError}</p>}
                <ul className="min-h-0 max-h-[55vh] overflow-auto overscroll-contain">
                  {items.map((item) => (
                    <li key={JSON.stringify([item.source, item.key])}>
                      <ItemButton disabled={choosing} onClick={() => void choose(item)}>
                        <ItemContent>
                          <ItemTitle>
                            {item.title} · {item.agent}
                          </ItemTitle>
                          <ItemDescription>
                            {item.device} · {item.conversation} · {item.offline ? "离线 · 待核对" : item.state}
                          </ItemDescription>
                          <ItemDescription>
                            {item.detail.length > 100 ? `${item.detail.slice(0, 100)}…` : item.detail}
                          </ItemDescription>
                        </ItemContent>
                      </ItemButton>
                    </li>
                  ))}
                </ul>
              </DialogContent>
            </Dialog>
          )}
        </PendingFocusContext.Provider>
      </PendingCenterContext.Provider>
    </NotificationPreferencesContext.Provider>
  );
}

export function PendingCenterButton() {
  const { open, count } = usePendingCenter();
  return count ? (
    <Button
      type="button"
      variant="ghost"

      aria-label={`待处理 ${count} 项`}
      title="待处理"
      onClick={(event) => open(event.currentTarget)}
    >
      <Shield aria-hidden />
      <span>待处理</span>
      <Badge variant="secondary">{count}</Badge>
    </Button>
  ) : null;
}
