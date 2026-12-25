import { ArrowLeft, ArrowRight, ChevronDown, Plus, RotateCw, X } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import { EmptyState, FormError } from "../../components/ui/status";
import { Confirmation, ConfirmationDisclosure, ConfirmationSummary } from "../../components/ui/confirmation";
import { PanelHeader } from "../../components/ui/panel";
import { useWorkbenchClients } from "../../clients-context";
import { useEffect, useLayoutEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { browserPanelInsets, type CanonicalBrowserChrome, type RuntimeSnapshot } from "@cwb/desktop-contracts";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Badge } from "../../components/ui/badge";
import { BrowserClient } from "./client";
import { BrowserReturnControls } from "./return-controls";
const manualLabels = {
  opening: "正在开始手动浏览",
  human: "手动浏览中",
  closing: "正在结束手动浏览",
  unknown: "手动浏览待核对",
  closed: "手动浏览已结束",
};
const phaseLabels = {
  idle: "尚未使用",
  claiming: "正在连接网页",
  leased: "Agent 正在操作",
  fencing: "正在暂停操作",
  human: "人工接管中",
  fenced: "已暂停，等待核对",
};
interface BrowserPageProps {
  chrome?: CanonicalBrowserChrome;
  layoutNotice?: string;
  layoutError?: boolean;
  presentationReady?: boolean;
  client: BrowserClient;
  snapshot?: RuntimeSnapshot;
  requestedAgent?: string;
  ready: boolean;
  nativeControl: boolean;
  onSource: (conversationId: string) => void;
  onSelectAgent?: (agentId: string) => void;
  onPending?: (trigger?: HTMLElement) => void;
}
const takeoverAccessLabels = {
  ready: "待接管。",
  "host-offline": "原浏览器宿主离线，等待重新连接。",
  "host-replaced": "当前宿主与原宿主不一致，等待原宿主核对。",
  "previous-lease-stopped": "原浏览器租约已停止，可以取消原请求。",
};
export function BrowserPage(props: BrowserPageProps) {
  return props.nativeControl ? <NativeBrowserPage {...props} /> : <ReadonlyBrowserPage {...props} />;
}
function NativeBrowserPage({
  client,
  chrome,
  layoutNotice,
  layoutError,
  presentationReady = true,
  snapshot,
  requestedAgent,
  ready,
  onSource,
  onPending,
  onSelectAgent,
}: BrowserPageProps) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [agentId, setAgentId] = useState(requestedAgent ?? snapshot?.agents[0]?.id ?? "");
  const [choosing, setChoosing] = useState(false);
  const [draft, setDraft] = useState("");
  const [dirty, setDirty] = useState(false);
  const [binding, setBinding] = useState<{ takeoverId?: string; humanSessionId?: string; revision: number }>();
  const composing = useRef(false),
    editing = useRef(false),
    header = useRef<HTMLDivElement>(null),
    tabs = useRef<HTMLDivElement>(null),
    viewport = useRef<HTMLDivElement>(null);
  const page = state.pages.find((value) => value.state.agentId === agentId),
    metadata = state.metadata[agentId];
  const reviewId = useId();
  const selectedTab = metadata?.tabs?.find((tab) => tab.selected);
  useLayoutEffect(() => {
    const list = tabs.current;
    const selected = list?.querySelector('[aria-pressed="true"]')?.parentElement;
    if (!list || !selected) return;
    const reveal = () => {
      if (!list.offsetWidth) return;
      const bounds = list.getBoundingClientRect();
      const rect = selected.getBoundingClientRect();
      const zoom = bounds.width / list.offsetWidth;
      if (!zoom) return;
      if (rect.left < bounds.left) list.scrollLeft += (rect.left - bounds.left) / zoom;
      else if (rect.right > bounds.right) list.scrollLeft += (rect.right - bounds.right) / zoom;
    };
    reveal();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(reveal) : undefined;
    observer?.observe(list);
    observer?.observe(selected);
    return () => observer?.disconnect();
  }, [agentId, selectedTab?.id, selectedTab?.title, selectedTab?.url]);
  const agent = snapshot?.agents.find((value) => value.id === agentId);
  const sourceId = page?.state.owner?.conversationId ?? page?.continuation?.owner.conversationId;
  const source = snapshot?.conversations.find((value) => value.id === sourceId);
  const sourceCancelled =
    snapshot?.executions.some((value) => value.id === page?.state.owner?.executionId && value.status === "cancelled") ??
    false;
  const sourceLabel =
    source?.purpose?.kind === "group-member"
      ? `群聊任务：${source.title ?? source.id}`
      : source
        ? (source.title ?? "原会话")
        : sourceId
          ? "原任务"
          : "尚无任务占用";
  const blocked =
    state.busy || !ready || !!state.manualIntents[agentId] || !!state.intents[agentId] || !!state.navigations[agentId];
  const manual = page?.humanSession;
  const human = manual?.phase === "human" || (page?.state.phase === "human" && !!page.state.takeoverId);
  const canFinish =
    (!manual && human) || (page?.state.phase === "fenced" && !!page.state.takeoverId && !!page.state.stopProof);
  const requestedTakeover = page?.takeoverRequest?.state === "pending" ? page.takeoverRequest : undefined;
  const sourceResumable = page?.takeoverRequest?.state === "accepted" && !sourceCancelled && human;
  const reviewDraft = state.reviews[agentId];
  const review = page?.review;
  const canTakeOver =
    !!page?.available &&
    !!metadata?.hasPage &&
    !page.state.stopProof &&
    (!requestedTakeover || page.takeoverAccess === "ready") &&
    (page.state.phase === "leased" ||
      (page.state.phase === "fenced" && (!!review?.records.length || !!requestedTakeover) && !!page.state.owner));
  const canNavigate =
    human && !blocked && state.visible && (!metadata?.nativeState || metadata.nativeState === "human");
  const [minimumTop, setMinimumTop] = useState(
    () =>
      chrome?.effective.top ??
      (window.innerWidth < browserPanelInsets.narrowWidth ? browserPanelInsets.narrowTop : browserPanelInsets.top),
  );
  useEffect(() => {
    if (requestedAgent) setAgentId(requestedAgent);
  }, [requestedAgent]);
  useEffect(() => {
    if (!agentId && snapshot?.agents[0]) setAgentId(snapshot.agents[0].id);
  }, [agentId, snapshot?.agents]);
  useEffect(() => {
    if (!dirty && !editing.current && !composing.current) setDraft(metadata?.url ?? "");
  }, [metadata?.url, dirty, agentId]);
  useEffect(() => {
    setDirty(false);
    setBinding(undefined);
    setDraft(metadata?.url ?? "");
  }, [agentId]);
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await client.refresh(agentId || undefined);
      if (active) timer = setTimeout(() => void poll(), 1200);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, agentId]);
  useLayoutEffect(() => {
    if (!agentId || choosing || !ready || !presentationReady) return;
    const measure = () => {
      const element = viewport.current,
        rect = element?.getBoundingClientRect();
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        rect: rect
          ? { x: Math.max(0, rect.left), y: Math.max(0, rect.top), width: rect.width, height: rect.height }
          : { x: 0, y: 0, width: 0, height: 0 },
      };
    };
    const nonce = client.enter(agentId, measure);
    let frame = 0;
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top =
          chrome?.effective.top ??
          (window.innerWidth < browserPanelInsets.narrowWidth ? browserPanelInsets.narrowTop : browserPanelInsets.top);
        const bar = header.current;
        const rect = bar?.getBoundingClientRect();
        const zoom = rect && bar?.offsetHeight ? rect.height / bar.offsetHeight : 1;
        setMinimumTop(Math.max(0, (top - (rect?.top ?? 0)) / (zoom || 1)));
        void client.relayout();
      });
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : undefined;
    if (header.current) observer?.observe(header.current);
    if (viewport.current) observer?.observe(viewport.current);
    window.addEventListener("resize", resize);
    window.addEventListener("scroll", resize, true);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("scroll", resize, true);
      void client.leave(nonce).catch(() => {});
    };
  }, [client, agentId, choosing, ready, presentationReady, chrome?.generation]);
  const leave = async (action: () => void) => {
    try {
      await client.leave();
      action();
    } catch {
      /* Client retains the nonce; parent navigation reports/retries. */
    }
  };
  const currentBinding = () =>
    manual?.phase === "human"
      ? { humanSessionId: manual.id, revision: manual.revision }
      : page?.state.takeoverId
        ? { takeoverId: page.state.takeoverId, revision: page.state.revision }
        : undefined;
  const candidate = page?.continuation;
  const owner = page?.state.owner;
  const continuation =
    !owner || owner.executionId === candidate?.owner.executionId || owner.executionId === candidate?.executionId
      ? candidate
      : undefined;
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      aria-label="本机浏览器"
      style={{ "--browser-minimum-top": `${minimumTop}px` } as CSSProperties}
    >
      <div
        ref={header}
        className="min-w-0 shrink-0 min-h-[var(--browser-minimum-top)] in-[.chrome-resizable]:h-[var(--browser-minimum-top)] in-[.chrome-resizable]:min-h-0 in-[.chrome-resizable]:overflow-auto overscroll-contain"
      >
        <PanelHeader
          className="flex-wrap"
          actions={
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <Badge variant="outline">本机</Badge>
              {!(manual?.phase === "human" || canFinish) && (
                <>
                  {!manual && page?.state.phase === "idle" && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={blocked || !page.available}
                      onClick={() => void client.manual(agentId, "open")}
                    >
                      手动浏览
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    disabled={blocked || !canTakeOver}
                    onClick={() => void client.takeOver(agentId)}
                  >
                    接管网页
                  </Button>
                </>
              )}
            </div>
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1>浏览器</h1>
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <Button
                type="button"
                variant="outline"

                size="sm"
                onClick={() => void leave(() => setChoosing(!choosing))}
                aria-expanded={choosing}
                aria-controls={choosing ? "browser-agent-choices" : undefined}
              >
                <span className="max-w-40 truncate" title={agent?.name ?? agent?.id}>
                  {agent?.name ?? agent?.id ?? "选择 Agent"}
                </span>{" "}
                <ChevronDown aria-hidden="true" />
              </Button>
              <Badge variant="secondary">
                {page
                  ? manual
                    ? manualLabels[manual.phase]
                    : page.state.phase === "idle" && metadata?.hasPage
                      ? "空闲"
                      : phaseLabels[page.state.phase]
                  : "正在读取"}
              </Badge>
              <FieldDescription className="wrap-anywhere">{manual ? "独立手动浏览" : sourceLabel}</FieldDescription>
            </div>
          </div>
        </PanelHeader>
        <div className="grid min-w-0 gap-1 px-3 py-1">
          {(manual?.phase === "human" || canFinish) && (
            <BrowserReturnControls
              key={manual?.id ?? page?.state.takeoverId}
              manual={!!manual}
              cancelled={sourceCancelled || page?.takeoverRequest?.state === "cancelled"}
              target={
                manual
                  ? page?.humanReturnTarget
                  : sourceId
                    ? { conversationId: sourceId, label: sourceLabel }
                    : undefined
              }
              disabled={blocked || (!!manual && !page?.available)}
              finish={(note, target, previousTarget) => {
                if (!manual) void client.finish(agentId, note);
                else if (!target) void client.manual(agentId, "close");
                else
                  void client.manual(agentId, "handoff", {
                    targetConversationId: target.conversationId,
                    ...(previousTarget ? { previousTarget: true } : {}),
                    ...(note.trim() ? { details: { note: note.trim() } } : {}),
                  });
              }}
            />
          )}
          {choosing && (
            <div
              id="browser-agent-choices"
              className="flex min-w-0 flex-wrap gap-1"
              role="group"
              aria-label="选择浏览器 Agent"
            >
              {snapshot?.agents.length ? (
                snapshot.agents.map((value) => (
                  <Button
                    type="button"
                    key={value.id}
                    variant="ghost"
                    size="sm"
                    aria-pressed={value.id === agentId}
                    title={value.name ?? value.id}

                    onClick={() => {
                      if (onSelectAgent) onSelectAgent(value.id);
                      else setAgentId(value.id);
                      setChoosing(false);
                    }}
                  >
                    <span className="max-w-40 truncate">{value.name ?? value.id}</span>
                  </Button>
                ))
              ) : (
                <FieldDescription className="wrap-anywhere">先创建 Agent，再在会话中使用网页工具。</FieldDescription>
              )}
            </div>
          )}
          <div className="flex min-w-0 items-center gap-1" role="group" aria-label="网页标签">
            <div
              ref={tabs}
              className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1"
              tabIndex={0}
              role="region"
              aria-label="网页标签列表"
            >
              {metadata?.tabs?.map((tab) => (
                <div key={tab.id} className="flex max-w-full shrink-0 items-center">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"

                    className="min-w-0"
                    aria-pressed={tab.selected}
                    title={[tab.title, tab.url].filter(Boolean).join(" · ")}
                    disabled={!canNavigate}
                    onClick={() => {
                      setDirty(false);
                      setBinding(undefined);
                      void client.navigate(agentId, { kind: "tabs_select", tabId: tab.id });
                    }}
                  >
                    <span className="min-w-0 max-w-48 truncate">{tab.title || tab.url || "空白页"}</span>
                    <span aria-hidden="true" className={tab.selected ? undefined : "invisible"}>
                      ✓
                    </span>
                  </Button>
                  <IconButton
                    size="icon-sm"
                    icon={<X />}
                    label={`关闭标签：${tab.title || tab.url || "空白页"}`}
                    disabled={!canNavigate}
                    onClick={() => {
                      setDirty(false);
                      setBinding(undefined);
                      void client.navigate(agentId, { kind: "tabs_close", tabId: tab.id });
                    }}
                  />
                </div>
              ))}
            </div>
            <IconButton
              size="icon-sm"
              variant="outline"
              icon={<Plus />}
              label="新建标签"
              disabled={!canNavigate}
              onClick={() => {
                setDirty(false);
                setBinding(undefined);
                void client.navigate(agentId, { kind: "tabs_create" });
              }}
            />
          </div>
          {metadata?.nativeState === "fenced" && (page?.state.phase !== "idle" || !!manual) && (
            <p role="status">原生网页已暂停，结果待核对；请核对状态，不会自动切页或重放操作。</p>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <div className="flex shrink-0 gap-1" role="group" aria-label="网页历史">
              <IconButton
                size="icon-sm"
                icon={<ArrowLeft />}
                label="后退"
                disabled={!canNavigate || !metadata?.canGoBack}
                onClick={() => void client.navigate(agentId, { kind: "back" })}
              />
              <IconButton
                size="icon-sm"
                icon={<ArrowRight />}
                label="前进"
                disabled={!canNavigate || !metadata?.canGoForward}
                onClick={() => void client.navigate(agentId, { kind: "forward" })}
              />
              <IconButton
                size="icon-sm"
                icon={<RotateCw />}
                label="刷新网页"
                disabled={!canNavigate}
                onClick={() => void client.navigate(agentId, { kind: "reload" })}
              />
            </div>
            <form
              className="flex min-w-0 flex-1 items-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                if (!composing.current && canNavigate && draft.trim())
                  void client.navigate(agentId, { kind: "url", url: draft.trim() }, binding);
              }}
            >
              <Label htmlFor="browser-url" className="sr-only">
                网页地址
              </Label>
              <Input
                id="browser-url"
                value={draft}
                readOnly={!human}
                disabled={!agentId}
                placeholder="开始手动浏览后输入网页地址"
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={() => {
                  composing.current = false;
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current)
                  )
                    event.preventDefault();
                }}
                onFocus={() => {
                  editing.current = true;
                }}
                onBlur={() => {
                  editing.current = false;
                  if (!dirty && !composing.current) setDraft(metadata?.url ?? "");
                }}
                onChange={(event) => {
                  if (!dirty) setBinding(currentBinding());
                  setDirty(true);
                  setDraft(event.target.value);
                }}
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"

                disabled={!canNavigate || !draft.trim()}
              >
                前往
              </Button>
            </form>
          </div>
          {layoutNotice && (
            <FieldDescription className="wrap-anywhere" role={layoutError ? "alert" : "status"}>
              {layoutNotice}
            </FieldDescription>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label="浏览器操作">
            {sourceResumable && (
              <Button
                type="button"
                size="sm"
                variant="outline"

                disabled={blocked || !page?.available}
                onClick={() => void client.withdrawTakeover(agentId)}
              >
                取消原任务续行
              </Button>
            )}
            {requestedTakeover && (
              <Button
                type="button"
                size="sm"
                variant="outline"

                disabled={
                  blocked ||
                  !page?.available ||
                  !!page.state.takeoverId ||
                  !["ready", "previous-lease-stopped"].includes(page.takeoverAccess ?? "")
                }
                onClick={() => void client.withdrawTakeover(agentId)}
              >
                取消接管请求
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              variant="ghost"

              disabled={state.busy || !agentId || !ready}
              onClick={() => void client.check(agentId)}
            >
              核对状态
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"

              disabled={!sourceId}
              onClick={() => {
                if (sourceId) void leave(() => onSource(sourceId));
              }}
            >
              回原任务
            </Button>
            {onPending && (
              <Button type="button" size="sm" variant="ghost" onClick={(event) => onPending(event.currentTarget)}>
                查看待处理
              </Button>
            )}
            {dirty && (
              <Button
                type="button"
                size="sm"
                variant="ghost"

                onClick={() => {
                  setDirty(false);
                  setBinding(undefined);
                  setDraft(metadata?.url ?? "");
                }}
              >
                使用当前地址
              </Button>
            )}
          </div>
          <FieldDescription role="status" className="wrap-anywhere">
            {requestedTakeover && (
              <span>
                {takeoverAccessLabels[page?.takeoverAccess ?? "host-offline"]}
                {requestedTakeover.reason}{" "}
              </span>
            )}
            {state.notice ??
              (manual
                ? manual.phase === "human"
                  ? "可直接操作网页；结束手动浏览后释放浏览器。"
                  : "手动浏览状态待核对，原操作不会自动重放。"
                : human
                  ? sourceCancelled || page?.takeoverRequest?.state === "cancelled"
                    ? "原任务已取消，完成接管后不再发送继续消息。"
                    : "人工接管期间可直接操作网页，完成后会通知原任务继续。"
                  : "自动浏览器操作期间，网页不接受人工输入。")}
          </FieldDescription>
          {page?.continuation?.state === "suppressed-cancelled" && page.continuation.details?.note && (
            <p className="min-w-0 wrap-anywhere">已保存归还备注 · {page.continuation.details.note}</p>
          )}
          {(state.error || state.readError || manual?.error || page?.state.error) && (
            <FormError>{state.error ?? state.readError ?? manual?.error ?? page?.state.error}</FormError>
          )}
          {(state.intents[agentId] || state.manualIntents[agentId] || state.navigations[agentId]) && (
            <FieldDescription className="wrap-anywhere">
              原操作结果尚未确认，已保留记录；请使用“核对状态”。
            </FieldDescription>
          )}
          {page?.humanHandoff && (
            <FieldDescription className="wrap-anywhere" role="status">
              {page.humanHandoff.state === "no-target"
                ? "浏览器已可用；该 Agent 尚无可投递会话，未创建会话或发送通知。"
                : page.humanHandoff.state === "queued"
                  ? "已向该 Agent 的冻结会话排队发送“浏览器已可用”系统通知。"
                  : page.humanHandoff.state === "pending"
                    ? "浏览器已可用；通知目标已固定，等待会话队列、群设置或 Agent 配置允许投递。"
                    : "交接目标已固定；手动浏览释放尚未确认，未发送通知。"}
            </FieldDescription>
          )}
          {continuation?.state === "suppressed-cancelled" && (
            <FieldDescription className="wrap-anywhere">原任务已取消，不再发送继续消息。</FieldDescription>
          )}
          {continuation && ["pending", "await-review", "queued"].includes(continuation.state) && (
            <FieldDescription className="wrap-anywhere">
              已记录继续任务，按原会话的队列与暂停设置处理。
            </FieldDescription>
          )}
          {(!!review?.records.length || !!reviewDraft?.request) && (
            <Confirmation role="region" aria-label="网页操作人工核对">
              <p>有网页操作结果未确认。自动浏览器操作将保持受限，原操作不会自动重放。</p>
              {!!review?.records.length && (
                <ConfirmationDisclosure>
                  <ConfirmationSummary>待核对操作（{review.records.length}）</ConfirmationSummary>
                  <ul>
                    {review.records.map((record) => (
                      <li key={`${record.executionId}:${record.attempt}:${record.requestId}`}>
                        {record.kind} · {record.requestId} · {record.state}
                      </li>
                    ))}
                  </ul>
                </ConfirmationDisclosure>
              )}
              {review?.canAcknowledge ? (
                <>
                  <FieldDescription className="wrap-anywhere">
                    原网页已关闭或不可连接。请自行核对相关网站和操作记录后确认；应用不会自动检查，也不会将原操作标记为成功或继续旧任务。
                  </FieldDescription>
                  <div className="relative flex min-w-0 items-center gap-2">
                    <Checkbox
                      id={reviewId}
                      checked={reviewDraft?.checked ?? false}
                      disabled={blocked || !!reviewDraft?.request || !!reviewDraft?.compare}
                      onCheckedChange={(checked) => client.setReviewChecked(agentId, checked === true)}
                    />
                    <Label htmlFor={reviewId}>我已人工核对这些操作记录</Label>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"

                    disabled={blocked || !reviewDraft?.checked || !!reviewDraft.request || !!reviewDraft.compare}
                    onClick={() => void client.confirmReview(agentId)}
                  >
                    已人工核对，解除限制
                  </Button>
                </>
              ) : (
                !!review?.records.length && (
                  <FieldDescription className="wrap-anywhere">
                    可以直接归还。原结果仍待核对，Agent 会先查看实际页面且不会重放原操作。
                  </FieldDescription>
                )
              )}
              {reviewDraft?.compare && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"

                  disabled={blocked}
                  onClick={() => void client.rereadReview(agentId)}
                >
                  重新读取待核对记录
                </Button>
              )}
              {reviewDraft?.request && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"

                  disabled={blocked}
                  onClick={() => void client.checkReviewReceipt(agentId)}
                >
                  查询原确认回执
                </Button>
              )}
              {reviewDraft?.error && <FormError>{reviewDraft.error}</FormError>}
            </Confirmation>
          )}
        </div>
      </div>
      <div
        ref={viewport}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
        role="region"
        aria-label="网页显示区域"
      >
        {!state.visible && (
          <EmptyState
            title={
              <h2>
                {!agentId
                  ? "选择一个 Agent"
                  : !metadata?.hasPage
                    ? "还没有网页"
                    : choosing
                      ? "选择 Agent 的网页"
                      : "网页已暂时隐藏"}
              </h2>
            }
          >
            {!agentId
              ? "先创建 Agent，再在会话中使用网页工具。"
              : !metadata?.hasPage
                ? "点击“手动浏览”打开网页，或在任务中使用网页工具。"
                : "正在核对控制与展示状态；可使用上方“核对状态”检查。"}
          </EmptyState>
        )}
      </div>
    </section>
  );
}

/** Status only: never requests native metadata, presentation, navigation or manual reconciliation. */
function ReadonlyBrowserPage({
  client,
  snapshot,
  requestedAgent,
  onSelectAgent,
  ready,
  onSource,
  onPending,
}: BrowserPageProps) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [agentId, setAgentId] = useState(requestedAgent ?? snapshot?.agents[0]?.id ?? "");
  useEffect(() => {
    if (requestedAgent) setAgentId(requestedAgent);
  }, [requestedAgent]);
  useEffect(() => {
    if (!agentId && snapshot?.agents[0]) setAgentId(snapshot.agents[0].id);
  }, [agentId, snapshot?.agents]);
  useEffect(() => {
    if (!ready) return;
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await client.refreshReadonly();
      if (active) timer = setTimeout(() => void poll(), 1200);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, ready]);
  const page = state.pages.find((value) => value.state.agentId === agentId);
  const owner = page?.state.owner ?? page?.continuation?.owner;
  const source = snapshot?.conversations.find((value) => value.id === owner?.conversationId);
  const review = page?.review;
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto" aria-label="浏览器状态">
      <PanelHeader className="flex-wrap" actions={<Badge variant="outline">只读状态</Badge>}>
        <h1>浏览器</h1>
      </PanelHeader>
      <div className="grid min-w-0 gap-3 p-3">
        <FieldDescription className="wrap-anywhere">
          网页显示与人工接管仅在提供浏览器的本机 Electron 中可用。此客户端只读取状态，不接管或继续任务。
        </FieldDescription>
        <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label="选择浏览器 Agent">
          {snapshot?.agents.map((agent) => (
            <Button
              key={agent.id}
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={agent.id === agentId}
              title={agent.name ?? agent.id}

              onClick={() => (onSelectAgent ? onSelectAgent(agent.id) : setAgentId(agent.id))}
            >
              <span className="max-w-40 truncate">{agent.name ?? agent.id}</span>
            </Button>
          ))}
        </div>
        {!snapshot?.agents.length ? (
          <FieldDescription className="wrap-anywhere">先创建 Agent，再在会话中使用网页工具。</FieldDescription>
        ) : (
          <>
            <div>
              <Badge variant="secondary">
                {page
                  ? page.humanSession
                    ? manualLabels[page.humanSession.phase]
                    : page.state.phase === "idle"
                      ? "空闲"
                      : phaseLabels[page.state.phase]
                  : ready
                    ? "正在读取"
                    : "连接已断开"}
              </Badge>
            </div>
            <p className="min-w-0 wrap-anywhere">
              {page?.humanSession
                ? "独立手动浏览"
                : owner
                  ? `原任务：${source?.title ?? owner.conversationId}`
                  : "尚无任务占用"}
            </p>
            {page?.takeoverRequest?.state === "pending" && (
              <p className="min-w-0 wrap-anywhere">
                {takeoverAccessLabels[page.takeoverAccess ?? "host-offline"]}
                {page.takeoverRequest.reason}
              </p>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"

                disabled={!ready}
                onClick={() => void client.refreshReadonly()}
              >
                刷新状态
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"

                disabled={!owner}
                onClick={() => {
                  if (owner) onSource(owner.conversationId);
                }}
              >
                回原任务
              </Button>
              {onPending && (
                <Button type="button" size="sm" variant="ghost" onClick={(event) => onPending(event.currentTarget)}>
                  查看待处理
                </Button>
              )}
            </div>
            {page && !page.available && (
              <FieldDescription className="wrap-anywhere">
                浏览器提供者当前不可用；此处不会自动连接或恢复旧租约。
              </FieldDescription>
            )}
            {page?.state.stopProof && (
              <FieldDescription className="wrap-anywhere">原浏览器已确认关闭。</FieldDescription>
            )}
            {page?.continuation?.state === "suppressed-cancelled" && (
              <FieldDescription className="wrap-anywhere">原任务已取消，不再发送继续消息。</FieldDescription>
            )}
            {!!review?.records.length && (
              <Confirmation aria-label="待核对网页操作">
                <p>
                  有网页操作结果未确认，自动操作保持受限。请在提供浏览器的本机 Electron 中核对；此处不会重放原操作。
                </p>
                <ul className="min-w-0 wrap-anywhere">
                  {review.records.map((record) => (
                    <li key={`${record.executionId}:${record.attempt}:${record.requestId}`}>
                      {record.kind} · {record.requestId} · {record.state}
                    </li>
                  ))}
                </ul>
              </Confirmation>
            )}
          </>
        )}
        {!ready && (
          <FieldDescription role="status" className="wrap-anywhere">
            连接已断开，显示最后读取的状态；重新连接后再核对。
          </FieldDescription>
        )}
        {(state.readError || page?.state.error) && <FormError>{state.readError ?? page?.state.error}</FormError>}
      </div>
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedBrowserPage(props: Omit<import("react").ComponentProps<typeof BrowserPage>, "client">) {
  const { browserClient, chromeClient } = useWorkbenchClients();
  const layout = useSyncExternalStore(chromeClient.subscribe, chromeClient.getSnapshot);
  return (
    <BrowserPage
      {...props}
      client={browserClient}
      chrome={layout.display}
      presentationReady={chromeClient.presentationReady}
      layoutError={!!layout.error}
      layoutNotice={
        layout.phase === "idle"
          ? undefined
          : (layout.error ??
            (layout.phase === "preparing" || layout.phase === "saving"
              ? "正在确认布局，完成前网页展示受限。"
              : "网页已隐藏。调整导航后点击完成，或恢复原布局。"))
      }
    />
  );
}
