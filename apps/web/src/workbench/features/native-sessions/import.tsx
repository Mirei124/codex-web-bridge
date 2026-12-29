import { NativeEngineIcon } from "./engine-icon";
import { NativeEntryContext } from "./entry";
import { MultiFilterBar } from "../../components/multi-filter-bar";
import { MessagePanel, MessageReading, MessageScroller } from "../../components/ui/message";
import { createPortal } from "react-dom";
import { Checkbox } from "../../components/ui/checkbox";
import { NativeNavigationRow } from "./navigation";
import { NativeDockNavigation, rememberNativeImport, type NativeImportReturn } from "./dock-navigation";
import { NativeStart, type NativeStartIntent } from "./start";
import { nativeDirectoryChanged } from "./directory";
import { DirectoryPicker } from "../devices/directory-picker";
import type { DevicesClient } from "../devices/client";
import { PrimarySourceChooserContext } from "../primary-sources";
import { randomId } from "../../random-id";
import { PanelHeader } from "../../components/ui/panel";
import { useNativeHistoryAnchor } from "./scroll-anchor";
import { useContext, useEffect, useId, useRef, useState, useMemo, type FormEvent, type ReactNode } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type {
  NativeSessionEngine,
  NativeSessionOutputs,
  NativeSessionSource,
  Project,
  RemoteHost,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { NativeSelect } from "../../components/ui/native-select";
import { Label } from "../../components/ui/label";
import { DetailPane, useDetailNavigation } from "../../components/ui/detail-split";
import { ItemButton, ItemContent, ItemTitle, ItemDescription, ItemMedia } from "../../components/ui/item";
import { ConnectionNotice, EmptyState, FormError, ListStatus } from "../../components/ui/status";
import { FieldDescription } from "../../components/ui/field-description";
import { NativeSessionsClient } from "../../native-sessions-client";
import { matchingNativeProject, nativeOutput } from "./protocol";
import { NativeHistoryMessages, OpenNativeHistory } from "./history";

type Page = NativeSessionOutputs["discover"];
type Entry = Page["entries"][number];
type History = NativeSessionOutputs["preview"];
type Opened = { associationId: string; source: NativeSessionSource };
type ImportIntent = {
  requestId: string;
  projectId: string | null;
  target: Opened["source"];
  nativeId: string;
  cwd: string;
};
const firstByBridge = new WeakMap<DesktopBridge, Map<string, NativeStartIntent>>();
const uncertainByBridge = new WeakMap<DesktopBridge, Map<string, ImportIntent>>();
const sameSource = (left: NativeSessionSource, right: NativeSessionSource) =>
  left.deviceId === right.deviceId && left.engine === right.engine && left.environmentId === right.environmentId;
const message = (error: unknown) => (error instanceof Error ? error.message : "无法读取原生会话，请重试。");

export { matchingNativeProject } from "./protocol";

export function NativeImport({
  bridge,
  initialHost,
  devices,
  initialProject,
  active = true,
  restored,
  initialStarting = false,
  ownerInstance,
  sidebar,
  onClose,
}: {
  bridge: DesktopBridge;
  active?: boolean;
  initialHost?: string;
  initialProject?: Project;
  devices?: DevicesClient;
  restored?: NativeImportReturn;
  initialStarting?: boolean;
  ownerInstance?: string;
  sidebar?: HTMLElement;
  onClose?(): void;
}) {
  const prefix = useId();
  const [hosts, setHosts] = useState<RemoteHost[]>();
  const [host, setHost] = useState(restored?.host ?? initialHost ?? "");
  const [engine, setEngine] = useState<NativeSessionEngine>(restored?.engine ?? "codex");
  const [hostError, setHostError] = useState("");
  const [hostRead, setHostRead] = useState(0);
  const [starting, setStarting] = useState(initialStarting);
  const [drafts, setDrafts] = useState<Record<string, { cwd: string; text: string }>>(restored?.drafts ?? {});
  const scopeKey = JSON.stringify([host, engine]);
  const contextualProject = host === (initialHost ?? "") && !initialProject?.archived ? initialProject : undefined;
  const draft = drafts[scopeKey] ?? { cwd: contextualProject?.cwd ?? "", text: "" };
  const updateDraft = (part: Partial<typeof draft>) =>
    setDrafts((current) => ({
      ...current,
      [scopeKey]: { ...(current[scopeKey] ?? draft), ...part },
    }));
  useEffect(() => {
    let live = true;
    setHostError("");
    void bridge.remoteHosts().then(
      (value) => {
        if (live) setHosts(value);
      },
      (error) => {
        if (live) setHostError(message(error));
      },
    );
    return () => {
      live = false;
    };
  }, [bridge, hostRead]);
  return (
    <section className="flex flex-auto flex-col gap-2 overflow-auto px-3 py-2" aria-label="导入原生会话">
      {!starting && !sidebar && (
        <PanelHeader
          back={onClose ? { label: "返回原生会话", onBack: onClose } : undefined}
          actions={
            <Button type="button" size="sm" variant="outline" onClick={() => setStarting(true)}>
              新建原生会话
            </Button>
          }
        >
          <h1>导入原生会话</h1>
        </PanelHeader>
      )}
      <SourceBrowser
        key={JSON.stringify([host, engine])}
        bridge={bridge}
        devices={devices}
        active={active}
        starting={starting}
        draft={draft}
        initialProjectId={contextualProject?.id}
        updateDraft={updateDraft}
        initialFilter={host === restored?.host && engine === restored.engine ? restored : undefined}
        rememberReturn={(view) => {
          const retainedDrafts = starting ? { ...drafts, [scopeKey]: { ...draft, text: "" } } : drafts;
          rememberNativeImport(
            bridge,
            initialHost,
            initialProject?.id,
            {
              ...view,
              host,
              engine,
              drafts: retainedDrafts,
            },
            ownerInstance,
          );
        }}
        onImport={initialStarting && onClose ? onClose : () => setStarting(false)}
        startBackLabel={initialStarting ? "返回原生会话" : "返回导入原生会话"}
        sidebar={sidebar}
        onClose={onClose}
        host={host || undefined}
        engine={engine}
        filters={
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              {" "}
              <Label htmlFor={prefix + "-host"}>设备</Label>
              <NativeSelect id={prefix + "-host"} value={host} onChange={(event) => setHost(event.currentTarget.value)}>
                <option value="">主 Server</option>
                {host && !hosts?.some((item) => item.id === host) && <option value={host}>当前远端设备</option>}
                {hosts?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {starting ? (
              <div role="group" aria-label="引擎" className="col-span-2 row-start-1 grid grid-cols-2 gap-2">
                {(["codex", "claude"] as const).map((choice) => (
                  <ItemButton
                    key={choice}
                    size="compact"
                    data-selected={engine === choice}
                    aria-pressed={engine === choice}
                    onClick={() => setEngine(choice)}
                  >
                    <ItemMedia>
                      <NativeEngineIcon engine={choice} />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{choice === "codex" ? "Codex" : "Claude"}</ItemTitle>
                    </ItemContent>
                  </ItemButton>
                ))}
              </div>
            ) : (
              <div className="grid gap-1">
                <Label htmlFor={prefix + "-engine"}>引擎</Label>
                <NativeSelect
                  id={prefix + "-engine"}
                  value={engine}
                  onChange={(event) => setEngine(event.currentTarget.value === "claude" ? "claude" : "codex")}
                >
                  <option value="codex">Codex</option>
                  <option value="claude">Claude</option>
                </NativeSelect>
              </div>
            )}
            {hostError && (
              <>
                <FormError>{hostError}</FormError>
                <Button size="sm" variant="outline" onClick={() => setHostRead((value) => value + 1)}>
                  重新读取设备
                </Button>
              </>
            )}
          </div>
        }
      />
    </section>
  );
}

function SourceBrowser({
  bridge,
  host,
  engine,
  filters,
  devices,
  active,
  starting,
  draft,
  initialProjectId,
  updateDraft,
  onImport,
  startBackLabel,
  initialFilter,
  rememberReturn,
  sidebar,
  onClose,
}: {
  bridge: DesktopBridge;
  host?: string;
  engine: NativeSessionEngine;
  filters: ReactNode;
  devices?: DevicesClient;
  active: boolean;
  starting: boolean;
  draft: { cwd: string; text: string };
  initialProjectId?: string;
  updateDraft(part: Partial<{ cwd: string; text: string }>): void;
  onImport(): void;
  startBackLabel: string;
  initialFilter?: NativeImportReturn;
  sidebar?: HTMLElement;
  onClose?(): void;
  rememberReturn(
    view: Pick<NativeImportReturn, "filter" | "query" | "cwd" | "discoveryId" | "archived" | "savedPage">,
  ): void;
}) {
  const prefix = useId();
  const detail = useDetailNavigation();
  const primaryChooser = useContext(PrimarySourceChooserContext);
  const [picker, setPicker] = useState<HTMLElement>();
  const [pickerError, setPickerError] = useState("");
  const pickerEpoch = useRef(0);
  useEffect(
    () => () => {
      pickerEpoch.current++;
    },
    [],
  );
  const [client, setClient] = useState<NativeSessionsClient>();
  const firstScope = JSON.stringify([host, engine, client?.identity()?.deviceId]);
  const firsts = firstByBridge.get(bridge) ?? new Map<string, NativeStartIntent>();
  if (!firstByBridge.has(bridge)) firstByBridge.set(bridge, firsts);
  const [connectError, setConnectError] = useState("");
  const [connectionRead, setConnectionRead] = useState(0);
  const [projects, setProjects] = useState<readonly Project[]>();
  const [projectError, setProjectError] = useState("");
  const [offline, setOffline] = useState<NativeSessionOutputs["offlineAssociations"]["entries"]>();
  const [filter, setFilter] = useState(initialFilter?.filter ?? { query: "", cwd: "" });
  const [archivedOnly, setArchivedOnly] = useState(initialFilter?.archived ?? false);
  const [archivedEntries, setArchivedEntries] = useState<NativeSessionOutputs["directory"]["entries"]>();
  const [archiveError, setArchiveError] = useState("");
  useEffect(() => {
    if (!archivedOnly || !client) return;
    let live = true;
    setArchiveError("");
    setArchivedEntries(undefined);
    void nativeOutput(client, { archived: true }, "directory").then(
      (result) => {
        if (live) setArchivedEntries(result.entries);
      },
      (error) => {
        if (live) setArchiveError(message(error));
      },
    );
    return () => {
      live = false;
    };
  }, [archivedOnly, client]);
  const [query, setQuery] = useState(initialFilter?.query ?? "");
  const [cwd, setCwd] = useState(initialFilter?.cwd ?? "");
  const [list, setList] = useState<Page>();
  const [listError, setListError] = useState("");
  const [listBusy, setListBusy] = useState(true);
  const [reload, setReload] = useState(0);
  const [selection, setSelection] = useState<Entry>();
  const reportPreview = useContext(NativeEntryContext)?.setPreviewing;
  const previewing = !!selection;
  useEffect(() => {
    reportPreview?.(starting || previewing);
    return () => reportPreview?.(false);
  }, [reportPreview, starting, previewing]);
  const [opened, setOpened] = useState<Opened>();
  const listHeading = useRef<HTMLHeadingElement>(null);
  const returnTo = useRef<string | undefined>(initialFilter?.discoveryId);
  const resultButtons = useRef(new Map<string, HTMLButtonElement>());
  const restoreFocus = useRef(!!initialFilter);
  useEffect(() => {
    if (opened || !restoreFocus.current || !list) return;
    restoreFocus.current = false;
    const origin = returnTo.current && resultButtons.current.get(returnTo.current);
    if (origin) origin.focus();
    else listHeading.current?.focus();
  }, [opened, list]);
  const generation = useRef(0);
  const loadingPage = useRef(false);
  const directory = useRef<string | undefined>(undefined);
  const savedPage = useRef(initialFilter?.savedPage);
  useEffect(() => {
    const source = new NativeSessionsClient(bridge, host);
    let live = true;
    setClient(undefined);
    setConnectError("");
    setOffline(undefined);
    setProjects(undefined);
    setProjectError("");
    void (async () => {
      try {
        const known = host ? await bridge.remoteHostState(host) : undefined;
        const connection = await source.connect(known?.runtime?.instanceId);
        if (!live) return;
        const identity = source.identity();
        if (!identity) {
          setConnectError("message" in connection ? connection.message : "无法连接原生会话服务。");
          if (host) {
            const directory = await source.directory(known?.runtime?.instanceId);
            if (live && "operation" in directory && directory.operation === "offlineAssociations")
              setOffline(directory.value.entries.filter((entry) => entry.engine === engine));
          }
          return;
        }
        setClient(source);
        const entries = host
          ? bridge.remoteProjects({ hostId: host, instanceId: identity.instanceId })
          : bridge.projects();
        void entries.then(
          (items) => {
            if (live) setProjects(items.filter((item) => !item.archived));
          },
          () => {
            if (live) {
              setProjects([]);
              setProjectError("无法读取设备项目，可暂不指定项目。");
            }
          },
        );
      } catch (error) {
        if (live) setConnectError(message(error));
      }
    })();
    return () => {
      live = false;
      source.dispose();
    };
  }, [bridge, host, engine, connectionRead]);

  useEffect(() => {
    const revision = ++generation.current;
    loadingPage.current = false;
    directory.current = undefined;
    setList(undefined);
    setListError("");
    setListBusy(true);
    setSelection(undefined);
    if (!client) return;
    const saved = savedPage.current;
    savedPage.current = undefined;
    const identity = client.identity();
    if (
      saved &&
      identity?.instanceId === saved.instanceId &&
      identity.deviceId === saved.value.source.deviceId &&
      JSON.stringify(filter) === JSON.stringify(initialFilter?.filter) &&
      !reload
    ) {
      directory.current = saved.directoryId;
      setList(saved.value);
      setListBusy(false);
      if (sidebar)
        sidebar.ownerDocument.defaultView?.requestAnimationFrame(() => {
          sidebar.scrollTop = saved.scrollTop;
        });
      return;
    }
    void (async () => {
      try {
        const chosen = filter.cwd ? await nativeOutput(client, { path: filter.cwd }, "selectDirectory") : undefined;
        if (revision !== generation.current) return;
        directory.current = chosen?.directoryId;
        const page = await nativeOutput(
          client,
          { engine, query: filter.query || undefined, directoryId: directory.current },
          "discover",
        );
        if (revision === generation.current) setList(page);
      } catch (error) {
        if (revision === generation.current) setListError(message(error));
      } finally {
        if (revision === generation.current) setListBusy(false);
      }
    })();
    return () => {
      generation.current++;
    };
  }, [client, filter, engine, reload]);

  async function loadMore() {
    if (!client || !list?.nextCursor || loadingPage.current) return;
    const revision = generation.current;
    loadingPage.current = true;
    setListBusy(true);
    setListError("");
    try {
      const page = await nativeOutput(
        client,
        { engine, query: filter.query || undefined, directoryId: directory.current, cursor: list.nextCursor },
        "discover",
      );
      if (revision !== generation.current) return;
      if (!sameSource(page.source, list.source)) throw Error("原生环境已变化，请重新搜索。");
      setList({
        ...page,
        entries: [
          ...list.entries,
          ...page.entries.filter((entry) => !list.entries.some((old) => old.nativeId === entry.nativeId)),
        ],
      });
    } catch (error) {
      if (revision === generation.current) setListError(message(error));
    } finally {
      if (revision === generation.current) {
        loadingPage.current = false;
        setListBusy(false);
      }
    }
  }

  async function chooseDirectory(invoker: HTMLElement) {
    setPickerError("");
    const ticket = ++pickerEpoch.current;
    try {
      if (host && devices) {
        const state = await devices.inspect(host, { stateOnly: true });
        if (ticket !== pickerEpoch.current) return;
        if (state?.phase !== "connected" || state.runtime?.instanceId !== client?.identity()?.instanceId)
          throw Error("目录设备连接已变化，请重新读取设备会话。");
        setPicker(invoker);
      } else {
        const path = await primaryChooser?.chooseDirectoryFrom(invoker);
        if (path && ticket === pickerEpoch.current) {
          if (starting) updateDraft({ cwd: path });
          else setCwd(path);
        }
      }
    } catch (error) {
      if (ticket === pickerEpoch.current) setPickerError(message(error));
    }
  }

  const shownArchived = archivedEntries?.filter(
    (entry) =>
      entry.engine === engine &&
      (!filter.cwd || entry.cwd === filter.cwd) &&
      [entry.title ?? "", entry.cwd].some((value) => value.toLowerCase().includes(filter.query.toLowerCase())),
  );
  function apply(event: FormEvent) {
    event.preventDefault();
    setFilter({ query: query.trim(), cwd: cwd.trim() });
  }
  const dockOpen = useContext(NativeDockNavigation);
  function storeReturn(value = list) {
    const identity = client?.identity();
    rememberReturn({
      query,
      cwd,
      filter,
      discoveryId: returnTo.current,
      archived: archivedOnly,
      savedPage:
        value && identity
          ? {
              value,
              instanceId: identity.instanceId,
              directoryId: directory.current,
              scrollTop: sidebar?.scrollTop ?? 0,
            }
          : undefined,
    });
  }
  function show(target: Opened, value = list) {
    const identity = client?.identity();
    if (dockOpen && identity) {
      storeReturn(value);
      dockOpen(
        {
          kind: "native-conversation",
          associationId: target.associationId,
          nativeDeviceId: target.source.deviceId,
          ...(host ? { hostId: host, remoteInstanceId: identity.instanceId } : {}),
        },
        () => storeReturn(value),
      );
    } else setOpened(target);
  }
  function open(target: Opened) {
    const next =
      list && selection
        ? {
            ...list,
            entries: list.entries.map((entry) =>
              entry.discoveryId === selection.discoveryId ? { ...entry, associationId: target.associationId } : entry,
            ),
          }
        : list;
    show(target, next);
    setList(next);
    setSelection(undefined);
  }
  if (opened && client)
    return (
      <OpenNativeHistory
        client={client}
        target={opened}
        active={active}
        onBack={() => {
          restoreFocus.current = true;
          if (starting) onImport();
          setOpened(undefined);
        }}
      />
    );
  const pickerDialog = picker && host && devices && client?.identity() && (
    <DirectoryPicker
      client={devices}
      target={{ hostId: host, instanceId: client.identity()!.instanceId }}
      sourceInvoker={picker}
      onClose={() => setPicker(undefined)}
      onSelect={(choice) => {
        if (choice.hostId === host && choice.instanceId === client.identity()?.instanceId) {
          if (starting) updateDraft({ cwd: choice.path });
          else setCwd(choice.path);
        }
        setPicker(undefined);
      }}
    />
  );
  if (starting)
    return (
      <>
        {client ? (
          <NativeStart
            client={client}
            saved={firsts.get(firstScope)}
            save={(intent) => {
              if (intent) firsts.set(firstScope, intent);
              else firsts.delete(firstScope);
            }}
            engine={engine}
            cwd={draft.cwd}
            projects={projects}
            initialProjectId={initialProjectId}
            text={draft.text}
            setText={(text) => updateDraft({ text })}
            active={active}
            filters={filters}
            onBack={onImport}
            backLabel={startBackLabel}
            onOpen={(target) => {
              nativeDirectoryChanged(bridge);
              updateDraft({ text: "" });
              setSelection(undefined);
              show(target);
            }}
            directory={
              <>
                <Label htmlFor={prefix + "-start-cwd"}>原生工作目录</Label>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-40 flex-1">
                    <Input
                      id={prefix + "-start-cwd"}
                      value={draft.cwd}
                      onChange={(event) => updateDraft({ cwd: event.currentTarget.value })}
                    />
                  </div>
                  {((host && devices) || (!host && primaryChooser)) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={(event) => void chooseDirectory(event.currentTarget)}
                    >
                      选择目录
                    </Button>
                  )}
                </div>
                {pickerDialog}
                {pickerError && <FormError>{pickerError}</FormError>}
                {projectError && <FormError>{projectError}</FormError>}
              </>
            }
          />
        ) : (
          <div className="px-3">
            {filters}
            <ConnectionNotice>{connectError || "正在读取执行设备…"}</ConnectionNotice>
            <Button type="button" size="sm" variant="outline" onClick={onImport}>
              {startBackLabel}
            </Button>
            {connectError && (
              <Button type="button" size="sm" variant="outline" onClick={() => setConnectionRead((value) => value + 1)}>
                重新读取设备会话
              </Button>
            )}
          </div>
        )}
      </>
    );
  const results = (
    <section className="grid content-start gap-2 px-2 py-2" aria-label="原生会话结果">
      {sidebar && onClose && (
        <PanelHeader
          back={{
            label: "返回原生会话",
            onBack: () => {
              storeReturn();
              onClose();
            },
          }}
        >
          <h1>导入原生会话</h1>
        </PanelHeader>
      )}
      {!sidebar && (
        <h2 className="sr-only" ref={listHeading} tabIndex={-1}>
          原生会话列表
        </h2>
      )}
      {filters}
      <form className="grid gap-2" onSubmit={apply}>
        <Label className="sr-only" htmlFor={prefix + "-query"}>
          搜索原生会话
        </Label>
        <MultiFilterBar
          compact
          label="筛选导入会话"
          dimensions={[]}
          expandedContent={
            <div className="grid w-full gap-2">
              <Label htmlFor={prefix + "-cwd"}>工作目录筛选</Label>
              <Input id={prefix + "-cwd"} value={cwd} onChange={(event) => setCwd(event.currentTarget.value)} />
              <div className="flex flex-wrap gap-2">
                {((host && devices) || (!host && primaryChooser)) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!client}
                    onClick={(event) => void chooseDirectory(event.currentTarget)}
                  >
                    选择目录
                  </Button>
                )}
                {(cwd || filter.cwd) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setCwd("");
                      setFilter({ query: query.trim(), cwd: "" });
                    }}
                  >
                    清除目录筛选
                  </Button>
                )}
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id={prefix + "-archived"}
                  checked={archivedOnly}
                  onCheckedChange={(value) => {
                    setArchivedOnly(value === true);
                    setSelection(undefined);
                  }}
                />
                <Label htmlFor={prefix + "-archived"}>显示已归档的关联会话</Label>
              </div>
            </div>
          }
        >
          <Input
            id={prefix + "-query"}
            type="search"
            value={query}
            placeholder="搜索原生会话"
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={!client}>
            搜索
          </Button>
        </MultiFilterBar>
      </form>
      {pickerError && <FormError>{pickerError}</FormError>}
      {pickerDialog}
      {connectError ? (
        <>
          <ConnectionNotice>{connectError}</ConnectionNotice>
          <Button type="button" size="sm" variant="outline" onClick={() => setConnectionRead((value) => value + 1)}>
            重新读取设备会话
          </Button>
          {offline?.map((entry) => (
            <FieldDescription key={entry.id}>
              {entry.nativeId} · {entry.cwd}
            </FieldDescription>
          ))}
        </>
      ) : archivedOnly ? (
        <>
          {archiveError && <FormError>{archiveError}</FormError>}
          {!archiveError && !archivedEntries && <ListStatus loading empty="没有符合条件的已归档会话。" />}
          {shownArchived?.map((entry) => (
            <NativeNavigationRow
              key={entry.id}
              entry={entry}
              onOpen={() =>
                show({
                  associationId: entry.id,
                  source: { engine: entry.engine, deviceId: entry.deviceId, environmentId: entry.environmentId },
                })
              }
            />
          ))}
          {shownArchived && !shownArchived.length && <ListStatus loaded empty="没有符合条件的已归档会话。" />}
        </>
      ) : (
        <>
          {listError && (
            <>
              <FormError>{listError}</FormError>
              <Button type="button" size="sm" variant="outline" onClick={() => setReload((value) => value + 1)}>
                重新读取会话
              </Button>
            </>
          )}
          {(!list || !list.entries.length) && (
            <ListStatus
              loading={listBusy}
              failed={!!listError}
              loaded={!!list}
              empty={list?.nextCursor ? "这批会话中没有匹配项，可继续加载。" : "没有符合条件的原生会话。"}
            />
          )}
          {list?.entries.length ? (
            <ul className="grid gap-1">
              {list.entries.map((entry) => (
                <li key={entry.discoveryId}>
                  <ItemButton
                    ref={(button) => {
                      if (button) resultButtons.current.set(entry.discoveryId, button);
                      else resultButtons.current.delete(entry.discoveryId);
                    }}
                    aria-pressed={selection?.discoveryId === entry.discoveryId}
                    onClick={(event) => {
                      returnTo.current = entry.discoveryId;
                      if (entry.associationId) {
                        detail.open(event.currentTarget);
                        setSelection(undefined);
                        show({ associationId: entry.associationId, source: list.source });
                      } else {
                        setSelection(entry);
                        detail.open(event.currentTarget);
                      }
                    }}
                  >
                    <ItemContent>
                      <ItemTitle>{entry.title || "未命名原生会话"}</ItemTitle>
                      <ItemDescription>
                        {entry.associationId ? "已导入 · " : ""}
                        {entry.cwd}
                      </ItemDescription>
                    </ItemContent>
                  </ItemButton>
                </li>
              ))}
            </ul>
          ) : null}
          {list?.nextCursor && (
            <Button type="button" size="sm" variant="outline" disabled={listBusy} onClick={() => void loadMore()}>
              加载更多会话
            </Button>
          )}
        </>
      )}
    </section>
  );
  const preview =
    selection && list && client ? (
      <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)]">
        <DetailPane className="flex flex-col" ref={detail.pane} aria-label="原生会话预览">
          <Preview
            key={selection.discoveryId}
            bridge={bridge}
            host={host}
            client={client}
            entry={selection}
            source={list.source}
            projects={projects}
            projectError={projectError}
            onOpened={(target) => {
              nativeDirectoryChanged(bridge);
              open(target);
            }}
            onBack={() => {
              setSelection(undefined);
              detail.close(listHeading.current);
            }}
          />
        </DetailPane>
      </div>
    ) : (
      <DetailPane className="flex-1" ref={detail.pane}>
        <EmptyState title={<h2>选择原生会话以预览</h2>} />
      </DetailPane>
    );
  return sidebar ? (
    <>
      {createPortal(results, sidebar)}
      {preview}
    </>
  ) : selection && list && client ? (
    preview
  ) : (
    results
  );
}

function Preview({
  bridge,
  host,
  client,
  entry,
  source,
  projects,
  projectError,
  onOpened,
  onBack,
}: {
  bridge: DesktopBridge;
  host?: string;
  client: NativeSessionsClient;
  entry: Entry;
  source: NativeSessionSource;
  projects?: readonly Project[];
  projectError: string;
  onOpened(target: Opened): void;
  onBack(): void;
}) {
  const projectLabel = useId();
  const [preview, setPreview] = useState<History>();
  const [project, setProject] = useState<string>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(true);
  const [reload, setReload] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const writeLock = useRef(false);
  const live = useRef(false);
  const history = useRef<HTMLDivElement>(null);
  const anchorHistory = useNativeHistoryAnchor(history, preview?.turns);
  const earlierButton = useRef<HTMLButtonElement>(null);
  const lastEarlier = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!lastEarlier.current || preview?.before) return;
    lastEarlier.current = false;
    titleRef.current?.focus({ preventScroll: true });
  }, [preview?.before]);
  const key = JSON.stringify([host, source.engine, source.deviceId, source.environmentId, entry.nativeId, entry.cwd]);
  const operations = useMemo(() => {
    const saved = uncertainByBridge.get(bridge);
    if (saved) return saved;
    const entries = new Map<string, ImportIntent>();
    uncertainByBridge.set(bridge, entries);
    return entries;
  }, [bridge]);
  const [intent, setIntent] = useState(() => operations.get(key));
  const projectId = project ?? matchingNativeProject(projects ?? [], entry.cwd);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    let current = true;
    setError("");
    setPending(true);
    void nativeOutput(client, { discoveryId: entry.discoveryId }, "preview")
      .then(
        (page) => {
          if (!current) return;
          if (
            !sameSource(page.source, source) ||
            page.session.nativeId !== entry.nativeId ||
            page.session.cwd !== entry.cwd
          )
            setError("预览的原生会话来源已变化，请重新读取会话列表。");
          else setPreview(page);
        },
        (failure) => {
          if (current) setError(message(failure));
        },
      )
      .finally(() => {
        if (current) setPending(false);
      });
    return () => {
      current = false;
    };
  }, [client, entry, source, reload]);

  async function earlier() {
    if (!preview?.before || pending) return;
    setPending(true);
    setError("");

    try {
      const page = await nativeOutput(client, { discoveryId: entry.discoveryId, before: preview.before }, "preview");
      if (!live.current) return;
      if (
        !sameSource(page.source, source) ||
        page.session.nativeId !== entry.nativeId ||
        page.session.cwd !== entry.cwd
      )
        throw Error("会话来源已变化，请重新读取会话。");
      anchorHistory();
      lastEarlier.current = earlierButton.current?.ownerDocument.activeElement === earlierButton.current;
      setPreview({ ...page, turns: [...page.turns, ...preview.turns] });
    } catch (failure) {
      if (live.current) setError(message(failure));
    } finally {
      if (live.current) setPending(false);
    }
  }

  async function importOrCheck(check: boolean) {
    if (writeLock.current) return;
    const existing = operations.get(key);
    if (!check && existing) {
      setIntent(existing);
      return;
    }
    const selected = existing ?? {
      requestId: randomId(),
      projectId: projectId || null,
      target: source,
      nativeId: entry.nativeId,
      cwd: entry.cwd,
    };
    const original = client.identity();
    if (!check && (!original || selected.target.deviceId !== original.deviceId)) return;
    writeLock.current = true;
    setSubmitting(true);
    setError("");
    try {
      if (check && !existing) return;
      operations.set(key, selected);
      if (check) {
        const result = await client.connect();
        if (!client.identity() || client.identity()?.deviceId !== selected.target.deviceId)
          throw Error("message" in result ? result.message : "设备身份已变化，无法核对原导入。");
      }
      const receipt = check
        ? await nativeOutput(client, { source: selected.target, requestId: selected.requestId }, "associationReceipt")
        : await nativeOutput(
            client,
            { discoveryId: entry.discoveryId, requestId: selected.requestId, projectId: selected.projectId },
            "associate",
          );
      if (!receipt) {
        if (live.current) {
          setIntent(selected);
          setError("还未读到原导入回执，请稍后再次核对。");
        }
        return;
      }
      if (receipt.kind !== "associate" || receipt.requestId !== selected.requestId)
        throw Error("回执与原导入请求不一致，请继续只读核对。");
      operations.delete(key);
      if (live.current) onOpened({ associationId: receipt.associationId, source: selected.target });
    } catch (failure) {
      const status = failure && typeof failure === "object" && "statusCode" in failure ? failure.statusCode : undefined;
      const outcome =
        failure && typeof failure === "object" && "nativeStatus" in failure ? failure.nativeStatus : undefined;
      if (
        !check &&
        ((typeof status === "number" && status >= 400 && status < 500) ||
          outcome === "offline" ||
          outcome === "instance-changed" ||
          outcome === "unsupported")
      )
        operations.delete(key);
      if (live.current) {
        setIntent(operations.get(key));
        setError(message(failure));
      }
    } finally {
      writeLock.current = false;
      if (live.current) setSubmitting(false);
    }
  }

  return (
    <>
      <PanelHeader back={{ label: "返回原生会话列表", onBack }}>
        <h2 ref={titleRef} tabIndex={-1}>
          {entry.title || "未命名原生会话"}
        </h2>
        <FieldDescription>只读预览</FieldDescription>
        <FieldDescription>{entry.cwd}</FieldDescription>
      </PanelHeader>
      <MessagePanel>
        <MessageScroller aria-label="原生会话只读预览">
          <MessageReading>
            {preview?.before && (
              <Button
                ref={earlierButton}
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={pending}
                onClick={() => void earlier()}
              >
                加载更早消息
              </Button>
            )}

            {preview ? (
              <NativeHistoryMessages turns={preview.turns} region={history} />
            ) : (
              <ListStatus loading={pending} failed={!!error} empty="此会话没有可预览的历史。" />
            )}
          </MessageReading>
        </MessageScroller>
      </MessagePanel>
      <div className="shrink-0 py-2">
        <MessageReading>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={projectLabel}>项目归属</Label>
            <div className="min-w-40 flex-1">
              {" "}
              <NativeSelect
                id={projectLabel}
                value={intent?.projectId ?? projectId}
                disabled={!projects || !!intent || submitting}
                onChange={(event) => setProject(event.currentTarget.value)}
              >
                <option value="">不指定项目</option>
                {projects?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            {intent ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={submitting}
                onClick={() => void importOrCheck(true)}
              >
                只读核对原导入
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={!preview || !projects || pending || submitting}
                onClick={() => void importOrCheck(false)}
              >
                导入并打开
              </Button>
            )}
            {error && !preview && (
              <Button type="button" size="sm" variant="outline" onClick={() => setReload((value) => value + 1)}>
                重新读取预览
              </Button>
            )}
          </div>
          {projectError && <FieldDescription>{projectError}</FieldDescription>}
          {error && <FormError>{error}</FormError>}
        </MessageReading>
      </div>
    </>
  );
}
