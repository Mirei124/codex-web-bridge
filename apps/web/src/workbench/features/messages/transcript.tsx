import type { PreviewAddressSource } from "./preview-addresses";
import type { ReadKnowledgeReference } from "../knowledge/conversation-references";
import { type ReadConversationImage } from "../conversation-images/view";
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Agent, ConversationReading, RuntimeTraceItem, StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { ConversationExchange } from "./exchange";
import { useVisibleReply } from "./reply-visibility";

const pageSize = 40;
const followDistance = 24;

interface ReadingPosition {
  top: number;
  anchor?: { id: string; offset: number };
}

function recordPosition(scroller: HTMLElement): ReadingPosition {
  const top = scroller.getBoundingClientRect().top;
  for (const round of scroller.querySelectorAll<HTMLElement>("[data-reading-round]")) {
    const box = round.getBoundingClientRect();
    if (box.bottom > top && round.dataset.readingRound)
      return { top: scroller.scrollTop, anchor: { id: round.dataset.readingRound, offset: box.top - top } };
  }
  return { top: scroller.scrollTop };
}

export function ConversationTranscript({
  active,
  agent,
  shown,
  label,
  tabId,
  executions,
  traceItems,
  steering,
  quote,
  onTrace,
  readImage,
  previewAddresses,
  readKnowledge,
  recoverImage,
  preparePresentation,
  children,
  reading,
  markRead,
}: {
  active: boolean;
  agent?: Agent;
  shown: boolean;
  label: string;
  tabId?: string;
  executions: readonly StoredExecution[];
  traceItems?: readonly { item: RuntimeTraceItem }[];
  steering: readonly StoredSteering[];
  quote?(text: string): void;
  onTrace?(key: string): void;
  readImage?: ReadConversationImage;
  previewAddresses?: PreviewAddressSource;
  readKnowledge?: ReadKnowledgeReference;
  recoverImage?(execution: StoredExecution): void;
  preparePresentation?: () => Promise<() => void>;
  children?: ReactNode;
  reading?: ConversationReading;
  markRead?(through: number): Promise<void>;
}) {
  const toolRows = useMemo(() => {
    const byExecution = new Map<string, RuntimeTraceItem[]>();
    for (const { item } of traceItems ?? []) {
      if (item.kind !== "tool") continue;
      const list = byExecution.get(item.executionId);
      if (list) list.push(item);
      else byExecution.set(item.executionId, [item]);
    }
    return byExecution;
  }, [traceItems]);
  const [startId, setStartId] = useState<string>();
  const initialRead = useRef(reading?.firstUnreadExecutionId);
  const positioned = useRef(false);
  const unreadIndex = initialRead.current
    ? executions.findIndex((execution) => execution.id === initialRead.current)
    : -1;
  const latestStart = Math.max(0, executions.length - pageSize);
  const initialStart = unreadIndex >= 0 ? Math.min(latestStart, unreadIndex) : latestStart;
  const retainedStart = startId ? executions.findIndex((item) => item.id === startId) : -1;
  const start = retainedStart >= 0 ? retainedStart : initialStart;
  const firstId = executions[start]?.id;

  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const position = useRef<ReadingPosition | undefined>(undefined);
  const scriptedTop = useRef<number | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  useVisibleReply(scroller, active && shown && !!markRead, firstId, reading, markRead);

  const align = useCallback(() => {
    const element = scroller.current;
    if (!executions.length || !active || !shown || !element || element.clientHeight === 0) return;
    const anchor = position.current?.anchor;
    const round =
      anchor &&
      [...element.querySelectorAll<HTMLElement>("[data-reading-round]")].find(
        (item) => item.dataset.readingRound === anchor.id,
      );
    const nextTop = round
      ? element.scrollTop + round.getBoundingClientRect().top - element.getBoundingClientRect().top - anchor.offset
      : (position.current?.top ?? element.scrollHeight);
    const previous = element.scrollTop;
    element.scrollTop = nextTop;
    if (previous !== element.scrollTop) scriptedTop.current = element.scrollTop;
  }, [active, shown, executions.length]);

  useLayoutEffect(() => {
    if (startId !== firstId) setStartId(firstId);
    const element = scroller.current;
    if (!positioned.current && element && active && shown && element.clientHeight > 0) {
      positioned.current = true;
      const unread =
        initialRead.current &&
        [...element.querySelectorAll<HTMLElement>("[data-reading-round]")].find(
          (round) => round.dataset.readingRound === initialRead.current,
        );
      if (unread) {
        position.current = { top: element.scrollTop, anchor: { id: unread.dataset.readingRound!, offset: 0 } };
        setFollowing(false);
      }
    }
    align();
  });

  useLayoutEffect(() => {
    const element = scroller.current;
    const messages = content.current;
    if (!active || !shown || !element || !messages || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(align);
    observer.observe(element);
    observer.observe(messages);
    return () => observer.disconnect();
  }, [active, shown, align]);

  const loadEarlier = () => {
    const element = scroller.current;
    if (!element || start === 0) return;
    position.current = recordPosition(element);
    scriptedTop.current = undefined;
    setFollowing(false);
    const nextStart = Math.max(0, start - pageSize);
    if (nextStart === 0) element.focus({ preventScroll: true });
    setStartId(executions[nextStart]?.id);
  };

  if (!shown) return null;
  return (
    <div className="conversation-message-panel relative" role={tabId ? "tabpanel" : undefined} aria-labelledby={tabId}>
      <div
        className={`message-scroll conversation-transcript [overflow-anchor:none] ${executions.length && !following ? "scroll-pb-11" : ""}`}
        role="region"
        tabIndex={0}
        ref={scroller}
        aria-label={label}
        onScroll={(event) => {
          const element = event.currentTarget;
          if (!executions.length || !active || element.clientHeight === 0) return;
          if (element.scrollTop === scriptedTop.current) {
            scriptedTop.current = undefined;
            return;
          }
          scriptedTop.current = undefined;
          const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight <= followDistance;
          position.current = atBottom ? undefined : recordPosition(element);
          setFollowing(atBottom);
        }}
      >
        <div className="conversation-reading" ref={content}>
          {start > 0 && (
            <div className="conversation-history-control flex justify-center pb-3">
              <Button type="button" variant="outline" size="sm" onClick={loadEarlier}>
                加载更早消息
              </Button>
            </div>
          )}
          {children}
          {executions.slice(start).map((execution, index) => (
            <ConversationExchange
              key={execution.id}
              execution={execution}
              agent={agent}
              tools={toolRows.get(execution.id)}
              round={start + index}
              steering={steering}
              quote={quote ?? (() => {})}
              onTrace={onTrace}
              readImage={active ? readImage : undefined}
              previewAddresses={previewAddresses}
              readKnowledge={active ? readKnowledge : undefined}
              recoverImage={recoverImage}
              active={active}
              preparePresentation={preparePresentation}
            />
          ))}
        </div>
      </div>
      {!!executions.length && !following && (
        <div className="conversation-latest-control absolute end-3 bottom-2.5">
          <Button
            type="button"
            variant="outline"

            size="sm"
            onClick={() => {
              position.current = undefined;
              setFollowing(true);
              align();
              scroller.current?.focus({ preventScroll: true });
            }}
          >
            回到最新
          </Button>
        </div>
      )}
    </div>
  );
}
