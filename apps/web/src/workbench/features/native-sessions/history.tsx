import { PanelHeader } from "../../components/ui/panel";
import { useNativeHistoryAnchor } from "./scroll-anchor";
import { useEffect, useRef, useState, type Ref, type ReactNode } from "react";
import type { NativeHistoryTurn, NativeSessionCacheTarget, NativeSessionCacheView } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Bubble, BubbleContent, Message, MessageContent } from "../../components/ui/message";
import { MessageMarkdown } from "../../components/ui/message-markdown";
import { FieldDescription } from "../../components/ui/field-description";
import { ConnectionNotice, FormError, ListStatus } from "../../components/ui/status";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { nativeOutput } from "./protocol";

export function NativeHistoryMessages({
  turns,
  region,
}: {
  turns: readonly NativeHistoryTurn[];
  region?: Ref<HTMLDivElement>;
}) {
  // Offset from the newest turn is stable when prepending older pages.
  return (
    <div ref={region} className="grid content-start gap-3 px-2 py-2" aria-label="原生会话历史">
      {!turns.length && <ListStatus loaded empty="此会话没有可显示的历史。" />}
      {turns.map((turn, index) => (
        <div key={index - turns.length} className="grid gap-2">
          {turn.items.map((item, itemIndex) =>
            item.kind === "tool" ? (
              <FieldDescription key={itemIndex}>
                {item.tool}
                {item.status ? " · " + item.status : ""}
              </FieldDescription>
            ) : (
              <Message key={itemIndex} align={item.kind === "user" ? "end" : "start"}>
                <MessageContent>
                  <Bubble variant={item.kind === "user" ? "outgoing" : "incoming"}>
                    <BubbleContent>
                      <MessageMarkdown text={item.text} truncated={item.truncated} />
                      {item.hasImage && item.text !== "〔图片〕" && <FieldDescription>〔图片〕</FieldDescription>}
                      {item.truncated && <FieldDescription>内容已截断</FieldDescription>}
                    </BubbleContent>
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

export function OpenNativeHistory({
  client,
  target,
  onBack,
  active = true,
  backLabel = "返回原生会话列表",
  actions,
}: {
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  onBack(): void;
  active?: boolean;
  backLabel?: string;
  actions?: ReactNode;
}) {
  const [view, setView] = useState<NativeSessionCacheView>();
  const [limit, setLimit] = useState(10);
  const [failure, setFailure] = useState("");
  const [reload, setReload] = useState(0);
  const header = useRef<HTMLHeadingElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const anchorHistory = useNativeHistoryAnchor(history, limit);
  useEffect(() => {
    header.current?.focus();
  }, []);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let watchId: string | undefined;
    let after = 0;
    setFailure("");
    const report = () => {
      if (live) setFailure("无法连接原生会话。已读取的历史仍可查看。");
    };
    async function poll() {
      if (!watchId || !live) return;
      try {
        const batch = await nativeOutput(client, { ...target, watchId, after }, "watch");
        if (!live) return;
        after = batch.sequence;
        if (batch.gap || batch.events.some(({ event }) => event.type === "history")) {
          const history = await nativeOutput(client, target, "history");
          if (live) setView(history);
        }
        if (live) timer = setTimeout(() => void poll(), 1200);
      } catch {
        report();
      }
    }
    void (async () => {
      try {
        if (reload) await client.connect();
        if (client.identity()?.deviceId !== target.source.deviceId) throw Error("设备身份已变化。");
        const opened = await nativeOutput(client, target, "open");
        watchId = opened.watchId;
        if (!live) {
          void nativeOutput(client, { ...target, watchId }, "close").catch(() => undefined);
          return;
        }
        setView(opened.state.history);
        timer = setTimeout(() => void poll(), 1200);
      } catch {
        report();
      }
    })();
    return () => {
      live = false;
      clearTimeout(timer);
      if (watchId) void nativeOutput(client, { ...target, watchId }, "close").catch(() => undefined);
    };
  }, [active, client, target, reload]);
  const all = view?.cache?.turns ?? [];
  return (
    <section className="flex flex-auto flex-col gap-2 overflow-auto px-2 py-2" aria-label="已关联原生会话">
      <PanelHeader
        back={{ label: backLabel, onBack }}
        actions={
          all.length > limit && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(event) => {
                anchorHistory();
                if (limit + 10 >= all.length && event.currentTarget.ownerDocument.activeElement === event.currentTarget)
                  header.current?.focus({ preventScroll: true });
                setLimit((value) => value + 10);
              }}
            >
              加载更早消息
            </Button>
          )
        }
      >
        <h2 ref={header} tabIndex={-1}>
          {view?.cache?.session.title || "原生会话历史"}
        </h2>
        {view?.cache && <FieldDescription>{view.cache.session.cwd}</FieldDescription>}
      </PanelHeader>
      {actions && <div className="px-2">{actions}</div>}
      {failure ? (
        <>
          <FormError>{failure}</FormError>
          <Button type="button" variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>
            重新读取原生历史
          </Button>
        </>
      ) : view && view.state !== "ready" ? (
        <ConnectionNotice>暂时无法核对原生历史。已读取的内容仍可查看。</ConnectionNotice>
      ) : null}
      {view?.cache ? (
        <NativeHistoryMessages turns={all.slice(-limit)} region={history} />
      ) : (
        !failure && <ListStatus loading={!view} empty="此会话没有可显示的历史。" />
      )}
    </section>
  );
}
