import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { Search } from "lucide-react";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import { useWorkbenchClients } from "../clients-context";
import { errorMessage } from "../client";
import type { DevicesClient } from "../features/devices/client";
import type { WorkbenchShell } from "../use-workbench-shell";
import { routeToHash, type WorkbenchRoute } from "./routes";
import "./quick-navigation.css";

export const openQuickNavigation = () => window.dispatchEvent(new Event("cwb-quick-navigation"));
export const workbenchPages = [
  ["browser", "浏览器"],
  ["cron", "计划任务"],
  ["groups", "群聊"],
  ["knowledge", "知识库"],
  ["resources", "资源库"],
  ["agent-settings", "Agent 设置"],
  ["engine-configurations", "引擎配置"],
  ["devices", "设备"],
  ["preferences", "默认设置"],
] as const;

interface SearchDevice {
  label: string;
  offline: boolean;
  snapshot?: RuntimeSnapshot;
  target?: { hostId: string; instanceId: string };
}
function deviceResults({ label, offline, snapshot, target }: SearchDevice) {
  if (!snapshot) return [];
  function entry(
    title: string,
    kind: string,
    primary: WorkbenchRoute,
    remote: Pick<
      Extract<WorkbenchRoute, { kind: "devices" }>,
      "remoteConversationId" | "remoteAgentId" | "remoteProjectId"
    >,
  ) {
    const route: WorkbenchRoute = target
      ? { kind: "devices", hostId: target.hostId, remoteInstanceId: target.instanceId, ...remote }
      : primary;
    return { key: routeToHash(route), title, detail: `${kind} · ${label}${offline ? " · 离线记录" : ""}`, route };
  }
  return [
    ...snapshot.conversations
      .filter((value) => !value.purpose)
      .map(({ id, title }) =>
        entry(title || "会话", "会话", { kind: "conversation", conversationId: id }, { remoteConversationId: id }),
      ),
    ...(snapshot.projects ?? []).map(({ id, name }) =>
      entry(name, "项目", { kind: "project", projectId: id }, { remoteProjectId: id }),
    ),
    ...snapshot.agents.map(({ id, name }) =>
      entry(name || id, "Agent", { kind: "agent-configuration", agentId: id }, { remoteAgentId: id }),
    ),
  ];
}

export function QuickNavigation({
  bridge,
  clientKind,
  shell,
  devices,
}: {
  bridge: DesktopBridge;
  clientKind: "electron" | "dashboard";
  shell: WorkbenchShell;
  devices: ReturnType<DevicesClient["getSnapshot"]>;
}) {
  const { browserClient, devicesClient } = useWorkbenchClients();
  const inputId = useId();
  const scopeId = useId();
  const [query, setQuery] = useState("");
  const [allDevices, setAllDevices] = useState(false);
  const [visible, setVisible] = useState(false);
  const [prepared, setPrepared] = useState(false);
  const [pending, setPending] = useState(false);
  const [openingError, setOpeningError] = useState<string>();
  const [readingDevices, setReadingDevices] = useState(false);
  const activation = useRef<symbol | undefined>(undefined);
  const presentation = useRef<(() => void) | undefined>(undefined);
  const invoker = useRef<HTMLElement | undefined>(undefined);
  const resultList = useRef<HTMLUListElement>(null);
  const navigating = useRef(false);
  const releasePresentation = () => {
    const release = presentation.current;
    presentation.current = undefined;
    release?.();
  };
  useEffect(
    () => () => {
      activation.current = undefined;
      releasePresentation();
    },
    [],
  );
  const open = useCallback(async () => {
    if (activation.current) return;
    const ticket = Symbol();
    activation.current = ticket;
    invoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    setOpeningError(undefined);
    setPending(true);
    try {
      const release = await browserClient.coverPresentation();
      if (activation.current !== ticket) {
        release();
        return;
      }
      presentation.current = release;
      setAllDevices(false);
      setQuery("");
      setPrepared(true);
      setVisible(true);
      setPending(false);
    } catch (error) {
      if (activation.current === ticket) {
        activation.current = undefined;
        setOpeningError(errorMessage(error, "无法打开快速导航，请重试。"));
        setPending(false);
      }
    }
  }, [browserClient]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        !event.isComposing &&
        !event.altKey &&
        !event.shiftKey &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        if (!event.repeat) void open();
      }
    };
    window.addEventListener("keydown", onKey);
    const onShortcut = () => void open();
    window.addEventListener("cwb-quick-navigation", onShortcut);
    const unsubscribe = bridge.onQuickNavigation?.(() => void open());
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("cwb-quick-navigation", onShortcut);
      unsubscribe?.();
    };
  }, [bridge, open]);

  const hostId = shell.route.kind === "devices" ? shell.route.hostId : undefined;
  const input = query.trim();
  const isCommand = input.startsWith(">");
  useEffect(() => {
    if (!visible || !shell.ready || isCommand || (!allDevices && !hostId)) {
      setReadingDevices(false);
      return;
    }
    let live = true;
    setReadingDevices(true);
    const refresh = async () => {
      if (allDevices) await devicesClient.inventory().catch(() => false);
      if (!live) return;
      const current = devicesClient.getSnapshot();
      const hostIds = allDevices ? current.hosts.map((host) => host.id) : hostId ? [hostId] : [];
      await Promise.allSettled(
        hostIds.map(async (id) => {
          const state = current.states[id] ?? (await devicesClient.inspect(id));
          if (live && state?.phase === "connected" && state.runtime)
            await devicesClient.refresh({ hostId: id, instanceId: state.runtime.instanceId });
        }),
      );
    };
    void refresh().finally(() => {
      if (live) setReadingDevices(false);
    });
    return () => {
      live = false;
    };
  }, [allDevices, devicesClient, hostId, isCommand, shell.ready, visible]);
  const primary = { label: "主 Server", offline: !shell.ready, snapshot: shell.snapshot };
  const workerDevices = devices.hosts.map((host): SearchDevice => {
    const workspace = devices.workspaces[host.id];
    const remote = devices.states[host.id];
    const observed = remote?.runtime?.instanceId;
    const known = workspace && (!observed || observed === workspace.target.instanceId) ? workspace : undefined;
    return {
      label: host.name,
      offline: !shell.ready || remote?.phase !== "connected",
      snapshot: known?.snapshot,
      target: known?.target,
    };
  });
  const currentDevice = hostId
    ? (workerDevices[devices.hosts.findIndex((host) => host.id === hostId)] ?? { label: "远端设备", offline: true })
    : primary;
  const filter = (isCommand ? input.slice(1).trim() : input).toLocaleLowerCase();
  const results = isCommand
    ? [...workbenchPages, ...(clientKind === "electron" ? [["local-server", "本机服务"] as const] : [])]
        .filter(([kind]) => kind !== "browser" || shell.ready)
        .map(([kind, title]) => ({
          key: kind,
          title: `打开${title}`,
          detail: "操作",
          run: () => shell.page(kind),
        }))
    : (allDevices ? [primary, ...workerDevices] : [currentDevice])
        .flatMap(deviceResults)
        .map(({ route, ...entry }) => ({ ...entry, run: () => shell.navigate(route) }));
  const matches = results.filter(({ title }) => title.toLocaleLowerCase().includes(filter));
  const choose = async (result: (typeof matches)[number]) => {
    if (navigating.current) return;
    navigating.current = true;
    try {
      if ((await result.run()) !== false) setVisible(false);
    } finally {
      navigating.current = false;
    }
  };
  const focusResult = (direction: -1 | 1, source?: EventTarget | null) => {
    const buttons = [...(resultList.current?.querySelectorAll("button") ?? [])];
    const current = buttons.findIndex((button) => button === source);
    buttons[current < 0 ? (direction < 0 ? buttons.length - 1 : 0) : current + direction]?.focus();
    if (current === 0 && direction < 0) document.getElementById(inputId)?.focus();
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"

        hidden={shell.workspaceMode && !shell.sidebarCollapsed}
        className="quick-navigation-rail-button"
        title="快速导航（Ctrl+K / ⌘K）"
        aria-label="快速导航"
        aria-keyshortcuts="Control+K Meta+K"
        disabled={pending}
        onClick={() => void open()}
      >
        <Search aria-hidden />
        <span className="rail-label">快速导航</span>
      </Button>
      {openingError && <p role="alert">{openingError}</p>}
      {prepared && (
        <Dialog
          open={visible}
          onOpenChange={(open) => {
            if (!open && !navigating.current) setVisible(false);
          }}
        >
          <DialogContent
            className="max-w-[560px]"
            aria-describedby={undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              activation.current = undefined;
              releasePresentation();
              setPrepared(false);
              if (document.activeElement === document.body && invoker.current?.isConnected) invoker.current.focus();
            }}
          >
            <DialogTitle>快速导航</DialogTitle>
            <div className="quick-navigation">
              <Input
                id={inputId}
                aria-label="搜索会话、项目、Agent 或操作"
                placeholder="搜索会话、项目、Agent。输入 > 查找操作"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter" && matches[0]) {
                    event.preventDefault();
                    void choose(matches[0]);
                  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                    event.preventDefault();
                    focusResult(event.key === "ArrowDown" ? 1 : -1);
                  }
                }}
              />
              {!isCommand && (
                <div className="quick-navigation-scope">
                  <label htmlFor={scopeId}>搜索设备</label>
                  <select
                    id={scopeId}
                    value={allDevices ? "all" : "current"}
                    onChange={(event) => setAllDevices(event.target.value === "all")}
                  >
                    <option value="current">当前设备 · {currentDevice.label}</option>
                    <option value="all">全部设备</option>
                  </select>
                </div>
              )}
              {shell.navigationError && <p role="alert">{shell.navigationError}</p>}
              {readingDevices && <p role="status">正在读取已连接设备…</p>}
              {!matches.length && !readingDevices && (
                <p role="status">{isCommand ? "没有匹配的操作。" : "没有匹配的已知条目。"}</p>
              )}
              <ul
                ref={resultList}
                className="quick-navigation-results"
                aria-label={isCommand ? "操作结果" : "搜索结果"}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  event.preventDefault();
                  focusResult(event.key === "ArrowDown" ? 1 : -1, event.target);
                }}
              >
                {matches.map((result) => (
                  <li key={result.key}>
                    <Button type="button" variant="ghost" onClick={() => void choose(result)}>
                      <span>{result.title}</span>
                      <small>{result.detail}</small>
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
