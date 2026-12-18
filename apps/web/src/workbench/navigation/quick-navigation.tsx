import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { Search } from "lucide-react";
import type { KnowledgeList } from "@cwb/runtime-core";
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
    return {
      key: routeToHash(route),
      title,
      group: kind,
      detail: `${kind} · ${label}${offline ? " · 离线记录" : ""}`,
      route,
    };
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
  const { browserClient, devicesClient, conversationPanes } = useWorkbenchClients();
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
      label: host.apiOrigin ? `${host.name} · ${host.apiOrigin}` : host.name,
      offline: !shell.ready || remote?.phase !== "connected" || !observed,
      snapshot: known?.snapshot,
      target: observed && remote?.phase === "connected" ? { hostId: host.id, instanceId: observed } : known?.target,
    };
  });
  const currentDevice = hostId
    ? (workerDevices[devices.hosts.findIndex((host) => host.id === hostId)] ?? { label: "远端设备", offline: true })
    : primary;
  const filter = (isCommand ? input.slice(1).trim() : input).toLocaleLowerCase();
  const searchDevices = allDevices ? [primary, ...workerDevices] : [currentDevice];
  const liveSources = searchDevices.filter((device) => shell.desktop.instanceId && !device.offline);
  const sourceKey = JSON.stringify([
    shell.desktop.instanceId,
    liveSources.map((device: SearchDevice) =>
      device.target ? [device.target, devices.connections[device.target.hostId] ?? 0] : [shell.desktop.instanceId],
    ),
  ]);
  const searchKey = visible && !isCommand && input && liveSources.length ? JSON.stringify([input, sourceKey]) : "";
  const [knowledge, setKnowledge] = useState<{
    key: string;
    pages: { device: SearchDevice; page: KnowledgeList }[];
    busy: boolean;
    failures: number;
  }>({ key: "", pages: [], busy: false, failures: 0 });
  const activeSearch = useRef({ key: "", generation: 0 });
  if (activeSearch.current.key !== searchKey)
    activeSearch.current = { key: searchKey, generation: activeSearch.current.generation + 1 };
  useEffect(() => {
    if (!searchKey) return;
    let active = true;
    setKnowledge({ key: searchKey, pages: [], busy: true, failures: 0 });
    const timer = window.setTimeout(() => {
      void readKnowledgePages(liveSources, 0).then(({ pages, failures }) => {
        if (active && activeSearch.current.key === searchKey)
          setKnowledge({ key: searchKey, pages, failures, busy: false });
      });
    }, 120);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [searchKey]);
  async function readKnowledgePages(sources: SearchDevice[], offset: number) {
    const settled = await Promise.allSettled(
      sources.map(async (device) => {
        const listInput = { query: input, offset, limit: 20 };
        const target = device.target;
        const scope = target ? devicesClient.sources.capture(target) : undefined;
        const page =
          target && scope
            ? await devicesClient.workspaceRead(target.hostId, async () => {
                devicesClient.sources.assert(scope, true);
                const result = await bridge.remoteKnowledgeList({ ...target, ...listInput });
                devicesClient.sources.assert(scope, true);
                return result;
              })
            : await conversationPanes.runPrimary(shell.desktop.instanceId!, () => bridge.knowledgeList(listInput));
        return { device, page };
      }),
    );
    return {
      pages: settled.flatMap((value) => (value.status === "fulfilled" ? [value.value] : [])),
      failures: settled.filter((value) => value.status === "rejected").length,
    };
  }
  const currentKnowledge = searchKey && knowledge.key === searchKey ? knowledge : undefined;
  const readingKnowledge = !!searchKey && (!currentKnowledge || currentKnowledge.busy);
  const documentPages = currentKnowledge?.pages ?? [];
  const morePages = documentPages.filter(
    ({ device, page }, index) =>
      page.hasMore &&
      !documentPages.slice(index + 1).some((next) => next.device.target?.hostId === device.target?.hostId),
  );
  async function moreDocuments() {
    if (!currentKnowledge || readingKnowledge) return;
    const identity = activeSearch.current;
    setKnowledge({ ...currentKnowledge, busy: true });
    const pages = await Promise.all(
      morePages.map(({ device, page }) => readKnowledgePages([device], page.offset + page.limit)),
    );
    if (activeSearch.current === identity)
      setKnowledge({
        key: searchKey,
        pages: [...documentPages, ...pages.flatMap((part) => part.pages)],
        failures: currentKnowledge.failures + pages.reduce((sum, part) => sum + part.failures, 0),
        busy: false,
      });
  }
  const pages = [...workbenchPages, ...(clientKind === "electron" ? [["local-server", "本机服务"] as const] : [])]
    .filter(([kind]) => kind !== "browser" || shell.ready)
    .map(([kind, title]) => ({
      key: kind,
      title: isCommand ? `打开${title}` : title,
      group: isCommand ? "操作" : "功能页面",
      detail: isCommand ? "操作" : "功能页面",
      run: () => shell.page(kind),
    }))
    .filter(({ title }) => title.toLocaleLowerCase().includes(filter));
  const entities = searchDevices
    .flatMap(deviceResults)
    .filter(({ title }) => title.toLocaleLowerCase().includes(filter))
    .map(({ route, ...entry }) => ({ ...entry, run: () => shell.navigate(route) }));
  const documents = documentPages.flatMap(({ device, page }) =>
    page.documents.map((document) => {
      const route: WorkbenchRoute = device.target
        ? {
            kind: "devices",
            hostId: device.target.hostId,
            remoteInstanceId: device.target.instanceId,
            remoteDocumentId: document.id,
          }
        : { kind: "knowledge", documentId: document.id };
      return {
        key: routeToHash(route),
        group: "知识库文档",
        title: document.title || document.id,
        detail: `${device.label} · ${document.id}`,
        run: () => shell.openKnowledgeDocument(route),
      };
    }),
  );
  const results = isCommand ? pages : [...entities, ...documents, ...pages];
  const matches = [...new Map(results.map((result) => [result.key, result])).values()];
  const groups = ["项目", "会话", "Agent", "知识库文档", "功能页面", "操作"]
    .map((group) => ({ group, entries: matches.filter((result) => result.group === group) }))
    .filter(({ entries }) => entries.length);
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
                aria-label="搜索会话、项目、Agent、文档或功能页面"
                placeholder="搜索会话、项目、Agent、文档。输入 > 查找操作"
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter" && groups[0]?.entries[0]) {
                    event.preventDefault();
                    void choose(groups[0].entries[0]);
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
              {readingKnowledge && <p role="status">正在检索知识库…</p>}
              {!!currentKnowledge?.failures && <p role="status">部分设备的知识库查询失败。</p>}
              {!isCommand && !!input && searchDevices.some((device) => device.offline) && (
                <p role="status">离线设备暂无法检索知识库文档。</p>
              )}
              {!matches.length && !readingDevices && !readingKnowledge && (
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
                {groups.map(({ group, entries }) => (
                  <li key={group}>
                    <h3 className="quick-navigation-group">{group}</h3>
                    <ul className="quick-navigation-entries">
                      {entries.map((result) => (
                        <li key={result.key}>
                          <Button type="button" variant="ghost" onClick={() => void choose(result)}>
                            <span>{result.title}</span>
                            <small>{result.detail}</small>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
                {!!morePages.length && (
                  <li>
                    <Button variant="ghost" disabled={readingKnowledge} onClick={() => void moreDocuments()}>
                      加载更多匹配文档
                    </Button>
                  </li>
                )}
              </ul>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
