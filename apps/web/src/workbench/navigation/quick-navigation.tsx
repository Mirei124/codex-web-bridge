import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";
import { readNativeDirectory } from "../features/native-sessions/directory";
import { subscribeNativeDirectory } from "../native-directory-events";
import { nativeTitle } from "../features/native-sessions/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { WindowScrollableDialog } from "../components/ui/dialog";
import type { KnowledgeList } from "@cwb/runtime-core";
import type { DesktopBridge, RuntimeSnapshot } from "@cwb/desktop-contracts";
import { useWorkbenchClients } from "../clients-context";
import { errorMessage } from "../client";
import type { DevicesClient } from "../features/devices/client";
import type { WorkbenchShell } from "../use-workbench-shell";
import { routeToHash, type WorkbenchRoute } from "./routes";
import { NativeSelect } from "../components/ui/native-select";
import { Label } from "../components/ui/label";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import { ItemButton, ItemContent, ItemTitle, ItemDescription } from "../components/ui/item";
import { restoreSourceFocus } from "../components/ui/source-picker";

import { quickNavigationDocument, registerQuickNavigationDocument } from "./quick-navigation-shortcut";
export { openQuickNavigation } from "./quick-navigation-shortcut";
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
  const [prepared, setPrepared] = useState<{ ticket: symbol; owner: Document; invoker?: HTMLElement }>();
  const [openingError, setOpeningError] = useState<string>();
  const [readingDevices, setReadingDevices] = useState(false);
  const activation = useRef<symbol | undefined>(undefined);
  const presentation = useRef<(() => void) | undefined>(undefined);
  const resultList = useRef<HTMLUListElement>(null);
  const navigating = useRef(false);
  const detach = useRef<(() => void) | undefined>(undefined);
  const releasePresentation = () => {
    const release = presentation.current;
    presentation.current = undefined;
    release?.();
  };
  useEffect(
    () => () => {
      activation.current = undefined;
      releasePresentation();
      detach.current?.();
    },
    [],
  );
  const open = useCallback(
    async (owner: Document, source = owner.activeElement) => {
      if (activation.current) return;
      const ticket = Symbol();
      activation.current = ticket;
      const candidate = source?.isConnected ? source : owner.activeElement;
      const invoker =
        candidate instanceof HTMLElement || candidate instanceof (owner.defaultView?.HTMLElement ?? HTMLElement)
          ? candidate
          : undefined;
      const sourceWindow = owner.defaultView;
      const cancel = () => {
        if (activation.current !== ticket) return;
        activation.current = undefined;
        releasePresentation();
        setPrepared(undefined);
        setVisible(false);
        detach.current?.();
      };
      const onWindowClosed = (event: Event) => {
        if ((event as CustomEvent<Document>).detail === owner) cancel();
      };
      sourceWindow?.addEventListener("pagehide", cancel, { once: true });
      window.addEventListener("cwb-quick-navigation-window-closed", onWindowClosed);
      detach.current = () => {
        sourceWindow?.removeEventListener("pagehide", cancel);
        window.removeEventListener("cwb-quick-navigation-window-closed", onWindowClosed);
        detach.current = undefined;
      };
      setOpeningError(undefined);
      try {
        const release = await browserClient.coverPresentation();
        if (activation.current !== ticket) {
          release();
          return;
        }
        presentation.current = release;
        setAllDevices(false);
        setQuery("");
        setPrepared({ ticket, owner, invoker });
        setVisible(true);
      } catch (error) {
        if (activation.current === ticket) {
          activation.current = undefined;
          detach.current?.();
          setOpeningError(errorMessage(error, "无法打开快速导航，请重试。"));
        }
      }
    },
    [browserClient],
  );
  useEffect(() => {
    const unregister = registerQuickNavigationDocument(document);
    const onShortcut = (event: Event) => void open((event as CustomEvent<Document>).detail ?? document);
    window.addEventListener("cwb-quick-navigation", onShortcut);
    const unsubscribe = bridge.onQuickNavigation?.(() => void open(quickNavigationDocument()));
    return () => {
      window.removeEventListener("cwb-quick-navigation", onShortcut);
      unregister();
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
  const directoryKey = visible && !isCommand && input ? sourceKey : "";
  const [nativeResults, setNativeResults] = useState<{
    key: string;
    rows: { device: SearchDevice; entries: readonly NativeSessionDirectoryEntry[] }[];
  }>();
  useEffect(() => {
    if (!directoryKey) return;
    let current = true;
    const rows = liveSources.map((device: SearchDevice) => ({
      device,
      entries: undefined as readonly NativeSessionDirectoryEntry[] | undefined,
    }));
    const unsubscribe = rows.map((row) => {
      const { device } = row;
      const scope = {
        hostId: device.target?.hostId,
        instanceId: device.target?.instanceId ?? shell.desktop.instanceId,
      };
      let revision = 0;
      let reading = false;
      const refresh = (change?: symbol) => {
        reading = true;
        const ticket = ++revision;
        void readNativeDirectory(bridge, scope, change)
          .then((entries) => {
            if (!current || ticket !== revision) return;
            row.entries = entries;
            setNativeResults({ key: directoryKey, rows: rows.map((row) => ({ ...row, entries: row.entries ?? [] })) });
          })
          .catch(() => {
            if (current && ticket === revision) row.entries = undefined;
          })
          .finally(() => {
            if (ticket === revision) reading = false;
          });
      };
      const dispose = subscribeNativeDirectory(
        bridge,
        scope,
        () => row.entries,
        refresh,
        () => reading,
      );
      refresh();
      return dispose;
    });
    return () => {
      current = false;
      unsubscribe.forEach((dispose) => dispose());
    };
  }, [bridge, directoryKey, shell.desktop.instanceId]);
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
  const native =
    directoryKey && nativeResults?.key === directoryKey
      ? nativeResults.rows.flatMap(({ device, entries }) =>
          entries
            .filter((entry) =>
              [nativeTitle(entry), entry.cwd, entry.engine].some((text) => text.toLowerCase().includes(filter)),
            )
            .map((entry) => {
              const route: WorkbenchRoute = {
                kind: "native-conversation",
                associationId: entry.id,
                nativeDeviceId: entry.deviceId,
                ...(device.target ? { hostId: device.target.hostId, remoteInstanceId: device.target.instanceId } : {}),
                ...(!device.target && entry.projectId ? { projectId: entry.projectId } : {}),
              };
              return {
                key: routeToHash(route),
                title: nativeTitle(entry),
                group: "会话",
                detail: `原生会话 · ${device.label}`,
                run: () => shell.navigate(route),
              };
            }),
        )
      : [];
  const results = isCommand ? pages : [...entities, ...native, ...documents, ...pages];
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
    if (current === 0 && direction < 0) resultList.current?.ownerDocument.getElementById(inputId)?.focus();
  };
  return (
    <>
      {openingError && <FormError>{openingError}</FormError>}
      {prepared && (
        <WindowScrollableDialog
          owner={prepared.owner}
          open={visible}
          title="快速导航"
          closeLabel="关闭快速导航"
          onRequestClose={() => {
            if (!navigating.current) setVisible(false);
          }}
          onOpen={() => prepared.owner.getElementById(inputId)?.focus()}
          onClosed={() => {
            if (activation.current !== prepared.ticket) return;
            activation.current = undefined;
            detach.current?.();
            releasePresentation();
            setPrepared(undefined);
            restoreSourceFocus(prepared.invoker);
          }}
        >
          <div className="flex shrink-0 flex-col gap-3">
            <Input
              id={inputId}
              aria-label="搜索会话、项目、Agent、文档或功能页面"
              placeholder="搜索会话、项目、Agent、文档。输入 > 查找操作"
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
              <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2">
                <Label htmlFor={scopeId}>搜索设备</Label>
                <NativeSelect
                  id={scopeId}
                  value={allDevices ? "all" : "current"}
                  onChange={(event) => setAllDevices(event.target.value === "all")}
                >
                  <option value="current">当前设备 · {currentDevice.label}</option>
                  <option value="all">全部设备</option>
                </NativeSelect>
              </div>
            )}
            {shell.navigationError && <FormError>{shell.navigationError}</FormError>}
            {readingDevices && <FieldDescription role="status">正在读取已连接设备…</FieldDescription>}
            {readingKnowledge && <FieldDescription role="status">正在检索知识库…</FieldDescription>}
            {!!currentKnowledge?.failures && (
              <FieldDescription role="status">部分设备的知识库查询失败。</FieldDescription>
            )}
            {!isCommand && !!input && searchDevices.some((device) => device.offline) && (
              <FieldDescription role="status">离线设备暂无法检索知识库文档。</FieldDescription>
            )}
            {!matches.length && !readingDevices && !readingKnowledge && (
              <FieldDescription role="status">
                {isCommand ? "没有匹配的操作。" : "没有匹配的已知条目。"}
              </FieldDescription>
            )}
            <ul
              ref={resultList}
              className="max-h-[50dvh] overflow-y-auto overscroll-contain p-1"
              aria-label={isCommand ? "操作结果" : "搜索结果"}
              onKeyDown={(event) => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                focusResult(event.key === "ArrowDown" ? 1 : -1, event.target);
              }}
            >
              {groups.map(({ group, entries }) => (
                <li key={group}>
                  <FieldDescription role="heading" aria-level={3}>
                    {group}
                  </FieldDescription>
                  <ul>
                    {entries.map((result) => (
                      <li key={result.key}>
                        <ItemButton onClick={() => void choose(result)}>
                          <ItemContent>
                            <ItemTitle>{result.title}</ItemTitle>
                            <ItemDescription>{result.detail}</ItemDescription>
                          </ItemContent>
                        </ItemButton>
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
        </WindowScrollableDialog>
      )}
    </>
  );
}
