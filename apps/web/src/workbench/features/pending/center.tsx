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
import Button from "@douyinfe/semi-ui/lib/es/button";
import Modal from "@douyinfe/semi-ui/lib/es/modal";
import { IconShield } from "@douyinfe/semi-icons";
import { useWorkbenchClients } from "../../clients-context";
import type { WorkbenchShell } from "../../use-workbench-shell";
import { errorMessage } from "../../client";
import { PendingFocusContext } from "./focus";
import { devicePendingItems, type PendingItem } from "./items";
import { primaryPendingSource, workerPendingSource, type PendingFocus } from "./target";
import "./pending.css";

const PendingCenterContext = createContext<{ count: number; open(): void }>({ count: 0, open() {} });
export const usePendingCenter = () => useContext(PendingCenterContext);

export function PendingCenter({ shell, children }: { shell: WorkbenchShell; children: ReactNode }) {
  const { devicesClient, browserClient } = useWorkbenchClients();
  const devices = useSyncExternalStore(devicesClient.subscribe, devicesClient.getSnapshot);
  const primaryId = shell.desktop.instanceId;
  const items: PendingItem[] =
    primaryId && shell.snapshot
      ? devicePendingItems(shell.snapshot, primaryPendingSource(primaryId), "主 Server", !shell.ready)
      : [];
  if (primaryId && devicesClient.sources.owner === primaryId) {
    for (const host of devices.hosts) {
      const cached = devices.workspaces[host.id];
      const observed = devices.states[host.id];
      if (!cached || (observed?.runtime && observed.runtime.instanceId !== cached.target.instanceId)) continue;
      items.push(
        ...devicePendingItems(
          cached.snapshot,
          workerPendingSource(primaryId, host.id, cached.target.instanceId),
          host.name,
          !shell.ready || observed?.phase !== "connected",
          cached.target,
        ),
      );
    }
  }
  const [focus, setFocus] = useState<PendingFocus>();
  const [visible, setVisible] = useState(false);
  const [prepared, setPrepared] = useState(false);
  const [error, setError] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const activation = useRef<symbol | undefined>(undefined);
  const cover = useRef<(() => void) | undefined>(undefined);
  const selected = useRef<PendingItem | undefined>(undefined);
  const count = useRef(items.length);
  count.current = items.length;
  useEffect(() => {
    if (!shell.ready || !primaryId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        if (
          document.visibilityState !== "visible" ||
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
  }, [devicesClient, primaryId, shell.ready]);
  const open = useCallback(async () => {
    if (!count.current || activation.current) return;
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
  }, [browserClient]);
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
      selected.current = item;
      setVisible(false);
    } finally {
      setChoosing(false);
    }
  };
  return (
    <PendingCenterContext.Provider value={{ open, count: items.length }}>
      <PendingFocusContext.Provider value={focus}>
        {children}
        {error && <p role="alert">{error}</p>}
        {prepared && (
          <Modal
            title="待处理"
            visible={visible}
            footer={null}
            motion={false}
            keepDOM={false}
            width="min(560px, calc(100vw - 32px))"
            onCancel={() => {
              if (!choosing) setVisible(false);
            }}
            afterClose={() => {
              activation.current = undefined;
              cover.current?.();
              cover.current = undefined;
              setPrepared(false);
              if (selected.current) {
                setFocus({ ...selected.current });
                selected.current = undefined;
              }
            }}
          >
            {shell.navigationError && <p role="alert">{shell.navigationError}</p>}
            <ul className="pending-center-items">
              {items.map((item) => (
                <li key={JSON.stringify([item.source, item.key])}>
                  <Button
                    htmlType="button"
                    theme="borderless"
                    type="tertiary"
                    disabled={choosing}
                    onClick={() => void choose(item)}
                  >
                    <strong>
                      {item.title} · {item.agent}
                    </strong>
                    <span>
                      {item.device} · {item.conversation} · {item.offline ? "离线 · 待核对" : item.state}
                    </span>
                    <small>{item.detail.length > 100 ? `${item.detail.slice(0, 100)}…` : item.detail}</small>
                  </Button>
                </li>
              ))}
            </ul>
          </Modal>
        )}
      </PendingFocusContext.Provider>
    </PendingCenterContext.Provider>
  );
}

export function PendingCenterButton() {
  const { open, count } = usePendingCenter();
  return count ? (
    <Button
      htmlType="button"
      theme="borderless"
      type="tertiary"
      aria-label={`待处理 ${count} 项`}
      title="待处理"
      onClick={open}
    >
      <IconShield aria-hidden />
      <span>待处理</span>
      <span className="navigation-count">{count}</span>
    </Button>
  ) : null;
}
