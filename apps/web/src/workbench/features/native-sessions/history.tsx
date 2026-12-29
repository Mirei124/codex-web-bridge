import { engineName } from "../engine-label";
import { MessageActions } from "../traces/message-actions";
import {
  TimelineMarker,
  TimelineOverview,
  TimelineTrack,
  TraceClock,
  TraceDetailPanel,
  TraceEventKind,
  TraceLine,
  TraceListHeader,
  TraceStickyHeader,
  traceGrid,
  TraceDescription,
  TraceHeading,
  TraceSection,
  TraceSurface,
} from "../../components/ui/trace";
import type { NativeManagementState } from "@cwb/runtime-core";
import { NativeManagementMenu } from "./management-menu";
import { RecordedTime, traceDuration } from "../traces/details";
import type { NativeTraceTime } from "@cwb/runtime-core";
import { nativeOutput } from "./protocol";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { NativeWorkspaceRailContext } from "../../layout/native-workspace-rail";
import type { WorkspacePanelKind } from "../../layout/panel-identity";
import { NativeWorkspacePanel, type NativeWorkspacePresentation } from "./workspace-panel";
import type { ComposerEditorHandle } from "../../components/composer-editor";
import { NativeCommandFeedback, NativeComposerSettings, useNativeSlash } from "./slash";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  WindowScrollableDialog,
} from "../../components/ui/dialog";
import { PanelHeader } from "../../components/ui/panel";
import { useNativeHistoryAnchor } from "./scroll-anchor";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type Ref, type ReactNode } from "react";
import type {
  NativeHistoryImagePosition,
  NativeHistoryTurn,
  NativeSessionCacheTarget,
  NativeSessionOutputs,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import {
  Bubble,
  BubbleContent,
  Message,
  MessageContent,
  MessagePanel,
  MessageReading,
  MessageScroller,
} from "../../components/ui/message";
import { MessageMarkdown } from "../../components/ui/message-markdown";
import { FieldDescription } from "../../components/ui/field-description";
import { ConnectionNotice, FormError, ListStatus } from "../../components/ui/status";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { useNativeThread } from "./thread";
import { NativeActivity, NativeRunButtons } from "./activity";
import { ComposerEditor } from "../../components/composer-editor";
import { NativePictureUploadProblem, useNativeAttachments } from "./attachments";
import { ComposerSendButton, ComposerShortcutHint, MessageComposer } from "../../components/message-composer";
import { InputGroupAddon } from "../../components/ui/input-group";
import { IconButton } from "../../components/ui/icon-button";
import { X } from "lucide-react";
import { ToolDisclosure } from "../../components/ui/tool-disclosure";

function toolStatus(status?: string) {
  switch (status) {
    case "inProgress":
      return "执行中";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "declined":
      return "已拒绝";
    case "cancelled":
      return "已取消";
    case "returned":
      return "已返回结果";
    default:
      return "原生记录未提供更多详情。";
  }
}

type NativeMessagesProps = {
  turns: readonly NativeHistoryTurn[];
  region?: Ref<HTMLDivElement>;
  turnFrom?: number;
  imageCount?(turn: number, item: number): number;
  onImage?(position: NativeHistoryImagePosition, trigger: HTMLButtonElement): void;
};

type NativeHistoryItem = NativeHistoryTurn["items"][number];
type NativeImageActions = Pick<NativeMessagesProps, "imageCount" | "onImage">;
function NativeMessageBody({
  item,
  turn,
  index,
  imageCount,
  onImage,
}: NativeImageActions & {
  item: Exclude<NativeHistoryItem, { kind: "tool" }>;
  turn: number;
  index: number;
}) {
  const count = item.kind === "user" && item.hasImage ? (imageCount?.(turn, index) ?? 0) : 0;
  return (
    <MessageActions text={item.text} label={item.kind === "user" ? "用户消息" : "模型回复"} bubble>
      <MessageMarkdown text={item.text} truncated={item.truncated} />
      {item.hasImage && item.text !== "〔图片〕" && <FieldDescription>〔图片〕</FieldDescription>}
      {count > 0 && (
        <div className="flex flex-wrap gap-2">
          {Array.from({ length: count }, (_, image) => (
            <Button
              key={image}
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) => onImage?.({ turn, item: index, image }, event.currentTarget)}
            >
              {count === 1 ? "查看图片" : `查看图片 ${image + 1}`}
            </Button>
          ))}
        </div>
      )}
      {item.truncated && <FieldDescription>内容已截断</FieldDescription>}
    </MessageActions>
  );
}

export function NativeHistoryMessages({ turns, region, turnFrom = 0, imageCount, onImage }: NativeMessagesProps) {
  return (
    <div ref={region} className="grid content-start gap-3 px-2 py-2" aria-label="原生会话历史">
      {!turns.length && <ListStatus loaded empty="此会话没有可显示的历史。" />}
      {turns.map((turn, index) => (
        <div key={index - turns.length} className="grid gap-2">
          {turn.items.map((item, itemIndex) =>
            item.kind === "tool" ? (
              <ToolDisclosure key={itemIndex} title={item.tool}>
                <FieldDescription>{toolStatus(item.status)}</FieldDescription>
              </ToolDisclosure>
            ) : (
              <Message key={itemIndex} align={item.kind === "user" ? "end" : "start"}>
                <MessageContent>
                  <Bubble variant={item.kind === "user" ? "outgoing" : "incoming"}>
                    <NativeMessageBody
                      item={item}
                      turn={turnFrom + index}
                      index={itemIndex}
                      imageCount={imageCount}
                      onImage={onImage}
                    />
                  </Bubble>
                </MessageContent>
              </Message>
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function NativeTrace({
  turns,
  region,
  turnFrom = 0,
  times = [],
  imageCount,
  onImage,
}: NativeMessagesProps & {
  times?: readonly NativeTraceTime[];
}) {
  const id = useId();
  const [selected, setSelected] = useState<string>();
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const timing = new Map(times.map((time) => ["item" in time ? `${time.turn}-${time.item}` : String(time.turn), time]));
  const rows = turns.flatMap(({ items }, turnIndex) => {
    const turn = turnFrom + turnIndex;
    return [
      { turn, index: -1, item: undefined, key: String(turn), kind: "round", label: "轮次" },
      ...items.map((item, index) => ({
        turn,
        index,
        item,
        key: `${turn}-${index}`,
        kind: item.kind === "assistant" ? "reply" : item.kind,
        label: item.kind === "tool" ? "工具" : item.kind === "user" ? "用户" : "模型",
      })),
    ];
  });
  const current = rows.find((row) => row.key === selected);
  useLayoutEffect(() => {
    if (selected) detail.current?.focus({ preventScroll: true });
    else opener.current?.focus({ preventScroll: true });
  }, [selected]);
  function timeLabel(value?: NativeTraceTime) {
    return value && ("recordedAt" in value ? value.recordedAt : "startedAt" in value ? value.startedAt : undefined);
  }
  const selectedTime = current && timing.get(current.key);
  const selectedAt = timeLabel(selectedTime);
  const selectedItem = current?.item;
  return (
    <TraceSurface aria-label="原生会话轨迹">
      {turns.length ? (
        <NativeTimeline times={times} from={turnFrom} to={turnFrom + turns.length} historyId={id} />
      ) : (
        <ListStatus loaded empty="此会话没有可显示的原生轨迹。" />
      )}
      <div
        data-slot="trace-split"
        className="group/trace-split relative grid min-w-0 grid-cols-1 data-[detail=true]:min-h-[var(--trace-detail-min-height)] @trace-wide/timeline:data-[detail=true]:grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)]"
        data-detail={!!current || undefined}
      >
        <div
          data-slot="trace-event-list"
          ref={region}
          className="min-w-0 max-h-[var(--trace-pane-max-height)] overflow-auto overscroll-contain group-data-[detail=true]/trace-split:invisible @trace-wide/timeline:group-data-[detail=true]/trace-split:visible"
        >
          {rows.length > 0 && (
            <TraceListHeader aria-hidden>
              <TraceClock>时间</TraceClock>
              <span>类型</span>
              <span>摘要</span>
              <span>耗时</span>
            </TraceListHeader>
          )}
          {rows.map((row) => {
            const time = timing.get(row.key);
            const at = timeLabel(time);
            const item = row.item;
            const summary =
              item?.kind === "tool"
                ? item.tool
                : item
                  ? item.text || (item.hasImage ? "〔图片〕" : row.label)
                  : `第 ${row.turn + 1} 轮`;
            return (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-slot="trace-event-row"
                id={id + "-" + row.key}
                key={row.key}
                data-kind={row.kind}
                className={`${traceGrid} w-full justify-items-start text-start group/color-row`}
                aria-label={`第 ${row.turn + 1} 轮 · ${row.label} · ${summary.replace(/\s+/g, " ").slice(0, 100)}`}
                aria-pressed={selected === row.key}
                onClick={(event) => {
                  opener.current = event.currentTarget;
                  setSelected(row.key);
                }}
              >
                {at ? (
                  <TraceClock asChild>
                    <time dateTime={at}>{new Date(at).toLocaleTimeString()}</time>
                  </TraceClock>
                ) : (
                  <TraceClock title="时间未记录">—</TraceClock>
                )}
                <TraceEventKind kind={row.kind}>{row.label}</TraceEventKind>
                <TraceLine className="w-full">{summary.replace(/\s+/g, " ").slice(0, 100)}</TraceLine>
                <TraceLine>{time && "durationMs" in time ? traceDuration(time.durationMs) : "未记录"}</TraceLine>
              </Button>
            );
          })}
        </div>
        {current && (
          <TraceDetailPanel ref={detail} tabIndex={-1} aria-label="原生事件详情">
            <TraceStickyHeader>
              <PanelHeader
                actions={
                  <IconButton
                    label="关闭详情"
                    data-slot="trace-close"
                    icon={<X />}
                    onClick={() => setSelected(undefined)}
                  />
                }
              >
                <h3>
                  第 {current.turn + 1} 轮 · {current.label}
                </h3>
              </PanelHeader>
            </TraceStickyHeader>
            <TraceSection>
              {selectedAt && (
                <RecordedTime
                  label={selectedTime && "startedAt" in selectedTime ? "轮次开始" : "记录时间"}
                  value={selectedAt}
                />
              )}
              {selectedItem?.kind === "tool" ? (
                <>
                  <TraceHeading>{selectedItem.tool}</TraceHeading>
                  <FieldDescription>{toolStatus(selectedItem.status)}</FieldDescription>
                  {selectedTime && "durationMs" in selectedTime && (
                    <FieldDescription>原生工具耗时 · {traceDuration(selectedTime.durationMs)}</FieldDescription>
                  )}
                </>
              ) : selectedItem ? (
                <NativeMessageBody
                  item={selectedItem}
                  turn={current.turn}
                  index={current.index}
                  imageCount={imageCount}
                  onImage={onImage}
                />
              ) : !selectedAt ? (
                <TraceDescription>轮次开始时间未记录。</TraceDescription>
              ) : null}
            </TraceSection>
          </TraceDetailPanel>
        )}
      </div>
    </TraceSurface>
  );
}

function NativeTimeline({
  times,
  from,
  to,
  historyId,
}: {
  times: readonly NativeTraceTime[];
  from: number;
  to: number;
  historyId: string;
}) {
  const points = times.flatMap((entry) => {
    if (entry.turn < from || entry.turn >= to) return [];
    const time = "recordedAt" in entry ? entry.recordedAt : "startedAt" in entry ? entry.startedAt : undefined;
    const at = Date.parse(time ?? "");
    return Number.isFinite(at) ? [{ entry, at, time }] : [];
  });
  if (!points.length) return <TraceDescription>此段原生历史没有可核实的时间。</TraceDescription>;
  const first = points.reduce((best, { at }) => Math.min(best, at), Infinity);
  const last = points.reduce((best, { at }) => Math.max(best, at), -Infinity);
  return (
    <TimelineOverview aria-label="原生会话已记录时间图">
      {points.map(({ entry, at, time }) => {
        const id = historyId + "-" + entry.turn + ("item" in entry ? "-" + entry.item : "");
        return (
          <TimelineTrack key={id}>
            <TimelineMarker
              series="one"
              observed={false}
              point
              start={((at - first) / Math.max(1, last - first)) * 100}
              span={0}
              title={time}
              aria-label={`定位第 ${entry.turn + 1} 轮${"item" in entry ? "记录" : "开始"}`}
              onClick={(event) => {
                const target = event.currentTarget.ownerDocument.getElementById(id);
                target?.click();
                target?.scrollIntoView({ block: "nearest" });
              }}
            />
          </TimelineTrack>
        );
      })}
    </TimelineOverview>
  );
}

function NativeHistoryImage({
  client,
  target,
  version,
  position,
  trigger,
  onClose,
}: {
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  version: string;
  position: NativeHistoryImagePosition;
  trigger: HTMLButtonElement;
  onClose(): void;
}) {
  const [picture, setPicture] = useState<NativeSessionOutputs["historyImage"]>();
  const [failure, setFailure] = useState(false);
  const { turn, item, image } = position;
  useEffect(() => {
    let current = true;
    void nativeOutput(client, { ...target, version, turn, item, image }, "historyImage").then(
      (result) => {
        if (current) setPicture(result);
      },
      () => {
        if (current) setFailure(true);
      },
    );
    return () => {
      current = false;
    };
  }, [client, target, version, turn, item, image]);
  const content = useRef<HTMLDivElement>(null);
  return (
    <WindowScrollableDialog
      owner={trigger.ownerDocument}
      open
      title="历史图片"
      closeLabel="关闭历史图片"
      onRequestClose={() => {
        onClose();
        trigger.ownerDocument.defaultView?.requestAnimationFrame(() => {
          if (trigger.isConnected) trigger.focus();
        });
      }}
      onOpen={() => content.current?.focus()}
      onClosed={() => {
        if (trigger.isConnected) trigger.focus();
      }}
    >
      <div ref={content} tabIndex={-1}>
        {picture && !failure ? (
          <img
            className="mx-auto max-w-full"
            src={`data:${picture.mimeType};base64,${picture.data}`}
            alt="历史图片"
            onError={() => setFailure(true)}
          />
        ) : failure ? (
          <FormError>无法查看历史图片，请刷新原生历史后重试。</FormError>
        ) : (
          <ListStatus loading empty="暂无可显示的图片。" />
        )}
      </div>
    </WindowScrollableDialog>
  );
}

export function OpenNativeHistory({
  client,
  target,
  onBack,
  active = true,
  backLabel = "返回原生会话列表",
  actions,
  workspace,
  onTitle,
  managed,
}: {
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  onBack(): void;
  active?: boolean;
  backLabel?: string;
  actions?: ReactNode;
  workspace?: NativeWorkspacePresentation;
  onTitle?(title: string): void;
  managed?: {
    archived: boolean;
    title?: string;
    revision?: number;
    deviceLabel?: string;
    onChanged(state: NativeManagementState): void;
    onRemoved(): void;
    onMoveProject?(): void;
    onOpenDirectory?(): Promise<void>;
  };
}) {
  const thread = useNativeThread(client, target, active, managed ? () => updateManagement() : undefined);
  function updateManagement() {
    return thread.apply(async () => {
      const state = await nativeOutput(client, target, "managementState");
      managed?.onChanged(state);
    });
  }
  const session = thread.history?.cache?.session;
  const cacheVersion = thread.history?.cache?.version;
  const managementKey = managed && JSON.stringify([managed.revision, managed.title, managed.archived]);
  // A read-back can arrive before the history watcher. Use it until the next history version.
  const [titleHold, setTitleHold] = useState({ key: managementKey, version: cacheVersion, superseded: false });
  if (titleHold.key !== managementKey) setTitleHold({ key: managementKey, version: cacheVersion, superseded: false });
  else if (!titleHold.superseded && cacheVersion && cacheVersion !== titleHold.version)
    setTitleHold({ ...titleHold, superseded: true });
  const useManaged = titleHold.key !== managementKey || (!titleHold.superseded && cacheVersion === titleHold.version);
  const titleFromManagement = useManaged || !session ? managed?.title?.trim() : undefined;
  const archived =
    target.source.engine === "claude" || (useManaged && managed?.archived !== undefined)
      ? (managed?.archived ?? !!session?.archived)
      : !!session?.archived;
  const prefix = useId();
  const editor = useRef<ComposerEditorHandle>(null);
  const cancelRisk = useRef<HTMLButtonElement>(null);
  const attachments = useNativeAttachments({
    client,
    draftKey: JSON.stringify(target),
    enabled: thread.online && !archived,
    locked: thread.busy,
    editor,
    directory: async () => target,
    text: thread.draft,
    onText: thread.setDraft,
  });
  const slash = useNativeSlash({
    client,
    target,
    thread,
    editor,
    active: active && !archived,
    attachments: attachments.value,
    onAcceptAttachments: () => attachments.clear(attachments.value),
  });
  const [limit, setLimit] = useState(10);
  const [traceLimit, setTraceLimit] = useState(10);
  const [timing, setTiming] = useState<{ version: string; entries: readonly NativeTraceTime[] }>();
  const [viewTab, setViewTab] = useState("messages");
  const [visitedTrace, setVisitedTrace] = useState(false);
  const [tool, setTool] = useState<WorkspacePanelKind>();
  const railButton = useRef<HTMLButtonElement>(null);
  const registerRail = useContext(NativeWorkspaceRailContext);
  useLayoutEffect(() => {
    if (!workspace || !registerRail) return;
    registerRail({
      selected: tool,
      choose: (kind, trigger) => {
        railButton.current = trigger;
        setTool((selected) => (selected === kind ? undefined : kind));
      },
    });
    return () => registerRail();
  }, [!!workspace, registerRail, tool]);
  const header = useRef<HTMLHeadingElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const trace = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const anchorHistory = useNativeHistoryAnchor(history, limit);
  const anchorTrace = useNativeHistoryAnchor(trace, traceLimit);
  const view = thread.history;
  const historyReady = view?.state === "ready";
  const all = view?.cache?.turns ?? [];
  const version = view?.cache?.version;
  const [manifest, setManifest] = useState<NativeSessionOutputs["historyImages"]>();
  const [openedImage, setOpenedImage] = useState<{
    version: string;
    position: NativeHistoryImagePosition;
    trigger: HTMLButtonElement;
  }>();
  const hasImageMarkers = all.some(({ items }) => items.some((item) => item.kind === "user" && item.hasImage));
  const canReadImages = active && thread.online && historyReady && hasImageMarkers;
  useEffect(() => {
    if (!canReadImages || !version) return;
    let current = true;
    void nativeOutput(client, { ...target, version }, "historyImages")
      .then((result) => {
        if (current) setManifest(result);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [canReadImages, client, target, version]);
  useEffect(() => {
    if (!canReadImages || openedImage?.version !== version) setOpenedImage(undefined);
  }, [canReadImages, openedImage, version]);
  const imagePositions = new Map(
    canReadImages && manifest && manifest.version === version && manifest.associationId === target.associationId
      ? manifest.entries.map(({ turn, item, count }) => [`${turn}:${item}`, count])
      : [],
  );
  const imageCount = (turn: number, item: number) => imagePositions.get(`${turn}:${item}`) ?? 0;
  const openImage = (position: NativeHistoryImagePosition, trigger: HTMLButtonElement) => {
    if (version && canReadImages) setOpenedImage({ version, position, trigger });
  };
  useEffect(() => {
    if (!active || !thread.online || viewTab !== "traces" || !version) return;
    let current = true;
    void nativeOutput(client, { ...target, version }, "traceTiming")
      .then((result) => {
        if (current) setTiming(result);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [active, thread.online, viewTab, version, client, target]);
  const visibleLimit = viewTab === "traces" ? traceLimit : limit;
  const title = (titleFromManagement || session?.title?.trim() || session?.firstPrompt?.trim())
    ?.split(/\r?\n/, 1)[0]
    ?.slice(0, 120);
  useEffect(() => {
    if (title) onTitle?.(title);
  }, [title, onTitle]);

  useEffect(() => {
    header.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (viewTab === "messages" && scroller.current && following.current)
      scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [view?.cache?.version, thread.liveOutput?.text, thread.ownTurn, viewTab]);
  const own =
    thread.ownTurn &&
    thread.activity?.queue.some((item) => item.requestId === thread.ownTurn?.requestId && item.state === "active") &&
    (thread.liveOutput?.requestId === thread.ownTurn.requestId || thread.ownTurn.version === view?.cache?.version)
      ? thread.ownTurn
      : undefined;
  const showActivity = !!(
    thread.issue ||
    thread.uncertain ||
    thread.confirmation ||
    thread.activity?.pause ||
    thread.activity?.queue.length ||
    thread.activity?.pending.length
  );
  const conversation = (
    <Tabs
      asChild
      value={viewTab}
      onValueChange={(value) => {
        editor.current?.closeSuggestion();
        if (value === "traces") setVisitedTrace(true);
        setViewTab(value);
      }}
    >
      <section
        className={`@container flex flex-auto flex-col gap-2 overflow-hidden px-2 py-2 ${tool ? "max-md:hidden" : ""}`}
        aria-label="已关联原生会话"
      >
        <PanelHeader
          className="@max-conversation-compact:flex-wrap @max-conversation-compact:[&>.panel-heading]:basis-full"
          back={{ label: backLabel, onBack }}
          actions={
            <>
              <TabsList aria-label="原生会话视图">
                <TabsTrigger value="messages">对话</TabsTrigger>
                <TabsTrigger value="traces">轨迹</TabsTrigger>
              </TabsList>
              {workspace && managed && (
                <NativeManagementMenu
                  bridge={workspace.bridge}
                  client={client}
                  target={target}
                  revision={managed.revision}
                  deviceLabel={managed.deviceLabel}
                  onRefresh={() => {
                    if (!thread.online) {
                      thread.reconnect();
                      return;
                    }
                    void thread.apply(async () => {
                      await nativeOutput(client, target, "refreshHistory");
                      managed.onChanged(await nativeOutput(client, target, "managementState"));
                    });
                  }}
                  onRefreshConfiguration={() => thread.refreshSource()}
                  onChanged={managed.onChanged}
                  onRemoved={managed.onRemoved}
                  onMoveProject={managed.onMoveProject}
                  onOpenDirectory={
                    managed.onOpenDirectory ? () => void thread.apply(managed.onOpenDirectory!) : undefined
                  }
                />
              )}
              {all.length > visibleLimit && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={(event) => {
                    if (viewTab === "traces") anchorTrace();
                    else anchorHistory();
                    if (
                      visibleLimit + 10 >= all.length &&
                      event.currentTarget.ownerDocument.activeElement === event.currentTarget
                    )
                      header.current?.focus({ preventScroll: true });
                    if (viewTab === "traces") setTraceLimit((value) => value + 10);
                    else setLimit((value) => value + 10);
                  }}
                >
                  加载更早消息
                </Button>
              )}
            </>
          }
        >
          <h2 ref={header} tabIndex={-1} className="truncate" title={title}>
            {title || "原生会话历史"}
          </h2>
          {view?.cache && (
            <FieldDescription className="truncate" title={view.cache.session.cwd}>
              {[engineName(target.source.engine), managed?.deviceLabel, view.cache.session.cwd]
                .filter(Boolean)
                .join(" · ")}
            </FieldDescription>
          )}
        </PanelHeader>
        {archived && <ConnectionNotice>此会话已归档。可通过更多操作恢复后继续发送。</ConnectionNotice>}
        {actions && <div className="px-2">{actions}</div>}
        {thread.failure ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <ConnectionNotice>已读取的历史仍可查看。{thread.failure}</ConnectionNotice>
            <Button type="button" variant="outline" size="sm" onClick={thread.reconnect}>
              重新读取原生历史
            </Button>
          </div>
        ) : !thread.activitySupported ? (
          <ConnectionNotice>执行设备需升级后才可续聊。已读取的历史仍可查看。</ConnectionNotice>
        ) : view?.state === "source-changed" ? (
          <ConnectionNotice>
            原生会话来源已变化或无法核实。请核对原来的配置和工作目录，再刷新原生历史。已读取的内容仍可查看。
          </ConnectionNotice>
        ) : view && view.state !== "ready" ? (
          <ConnectionNotice>暂时无法核对原生历史。已读取的内容仍可查看。</ConnectionNotice>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TabsContent
            value="messages"
            forceMount
            hidden={viewTab !== "messages"}
            className="flex min-w-0 flex-1 flex-col hidden:hidden"
          >
            <MessagePanel>
              <MessageScroller
                ref={scroller}
                aria-label="原生对话记录"
                onScroll={(event) => {
                  const root = event.currentTarget;
                  following.current = root.scrollHeight - root.scrollTop - root.clientHeight <= 24;
                }}
              >
                <MessageReading>
                  {view?.cache ? (
                    <NativeHistoryMessages
                      turns={all.slice(-limit)}
                      turnFrom={Math.max(all.length - limit, 0)}
                      imageCount={imageCount}
                      onImage={openImage}
                      region={history}
                    />
                  ) : (
                    !thread.failure && <ListStatus loading={!view} empty="此会话没有可显示的历史。" />
                  )}
                  {own && (
                    <Message align="end">
                      <MessageContent>
                        <Bubble variant="outgoing">
                          <BubbleContent>
                            <MessageMarkdown text={own.text} />
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  )}
                  {thread.liveOutput && (
                    <Message>
                      <MessageContent>
                        <Bubble variant="incoming">
                          <BubbleContent>
                            <MessageMarkdown text={thread.liveOutput.text} />
                          </BubbleContent>
                        </Bubble>
                      </MessageContent>
                    </Message>
                  )}
                </MessageReading>
              </MessageScroller>
            </MessagePanel>
            <MessageComposer
              aria-label="继续原生会话"
              {...attachments.handlers}
              activity={
                showActivity || slash.result || slash.prepared ? (
                  <>
                    {(slash.result || slash.prepared) && (
                      <div className="px-2 py-2">
                        <NativeCommandFeedback
                          slash={slash}
                          engine={target.source.engine}
                          actualPermission={thread.activity?.actualPermission}
                          prefix={prefix}
                        />
                      </div>
                    )}
                    {showActivity && <NativeActivity thread={thread} client={client} target={target} prefix={prefix} />}
                  </>
                ) : null
              }
              onSubmit={(event) => {
                event.preventDefault();
                if (!archived && historyReady) slash.submit();
              }}
            >
              <ComposerEditor
                {...attachments.editorInput}
                disabled={archived || attachments.editorInput.disabled}
                label="原生消息"
                onSuggestionKey={(event) => !archived && (attachments.prioritize(event) || slash.prioritize(event))}
                placeholder="继续这段原生会话…"
                describedBy={prefix + "-shortcut"}
              />
              <NativePictureUploadProblem error={thread.pictureIssue} images={attachments.value.images} />
              {attachments.attachments}
              <InputGroupAddon align="block-end" className="justify-end">
                {attachments.button}
                <NativeComposerSettings
                  prefix={prefix + "-settings"}
                  engine={target.source.engine}
                  slash={slash}
                  disabled={archived || !historyReady || !thread.online || !!thread.uncertain}
                />
                <ComposerShortcutHint id={prefix + "-shortcut"} />
                <NativeRunButtons
                  thread={thread}
                  client={client}
                  target={target}
                  onSteer={archived ? undefined : () => slash.submit(true)}
                />
                <ComposerSendButton
                  label={thread.running ? "排队发送原生消息" : "发送原生消息"}
                  disabled={
                    archived ||
                    !historyReady ||
                    !thread.online ||
                    thread.busy ||
                    !!thread.uncertain ||
                    (!thread.draft.trim() && !attachments.present)
                  }
                />
              </InputGroupAddon>
            </MessageComposer>
          </TabsContent>
          <TabsContent
            value="traces"
            forceMount
            hidden={viewTab !== "traces"}
            className="flex min-w-0 flex-1 flex-col hidden:hidden"
          >
            <MessagePanel>
              <MessageScroller aria-label="原生执行轨迹">
                <MessageReading>
                  {visitedTrace &&
                    (view?.cache ? (
                      <NativeTrace
                        turns={all.slice(-traceLimit)}
                        turnFrom={Math.max(all.length - traceLimit, 0)}
                        times={timing?.version === version ? timing?.entries : undefined}
                        imageCount={imageCount}
                        onImage={openImage}
                        region={trace}
                      />
                    ) : (
                      <ListStatus loading={!view && !thread.failure} empty="此会话没有可显示的原生轨迹。" />
                    ))}
                </MessageReading>
              </MessageScroller>
            </MessagePanel>
          </TabsContent>
        </div>
        {canReadImages && openedImage && openedImage.version === version && (
          <NativeHistoryImage
            client={client}
            target={target}
            version={openedImage.version}
            position={openedImage.position}
            trigger={openedImage.trigger}
            onClose={() => setOpenedImage(undefined)}
          />
        )}
        {viewTab === "messages" && attachments.overlay}
        {viewTab === "messages" && !archived && slash.render}
        <Dialog
          open={!!slash.risk}
          onOpenChange={(value) => {
            if (!value) slash.cancel();
          }}
        >
          <DialogContent
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              cancelRisk.current?.focus();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              editor.current?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {target.source.engine === "codex" ? "确认开启 Codex 完全访问" : "确认 Claude 跳过权限检查"}
              </DialogTitle>
              <DialogDescription>
                {target.source.engine === "codex"
                  ? "这会更改当前原生会话的权限。原生引擎仍会核实此项能否开启。"
                  : "仅适用于当前原生回合或本窗口下一条手动消息。原生引擎仍会核实此项能否开启。"}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button ref={cancelRisk} type="button" variant="outline" onClick={slash.cancel}>
                取消
              </Button>
              <Button type="button" onClick={slash.confirm}>
                明确开启本次权限
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </Tabs>
  );
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1">
      {conversation}
      {workspace && tool && (
        <NativeWorkspacePanel
          client={client}
          target={target}
          presentation={workspace}
          cwd={view?.cache?.session.cwd ?? ""}
          ready={thread.online && view?.state === "ready"}
          id={prefix + "-workspace"}
          controlId={prefix + "-workspace"}
          requestedTab={tool}
          onTabSelected={setTool}
          onClose={() => {
            setTool(undefined);
            railButton.current?.focus();
          }}
          activity={
            showActivity ? (
              <NativeActivity thread={thread} client={client} target={target} prefix={prefix + "-workspace"} />
            ) : (
              <FieldDescription>没有正在进行的原生执行。</FieldDescription>
            )
          }
        />
      )}
    </div>
  );
}
