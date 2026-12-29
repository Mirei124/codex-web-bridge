import type { ComposerEditorHandle } from "../../components/composer-editor";
import { NativeCommandFeedback, useNativeSlash } from "./slash";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { PanelHeader } from "../../components/ui/panel";
import { useNativeHistoryAnchor } from "./scroll-anchor";
import { useEffect, useId, useLayoutEffect, useRef, useState, type Ref, type ReactNode } from "react";
import type { NativeHistoryTurn, NativeSessionCacheTarget } from "@cwb/runtime-core";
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
import { useNativeAttachments } from "./attachments";
import { ComposerSendButton, ComposerShortcutHint, MessageComposer } from "../../components/message-composer";
import { InputGroupAddon } from "../../components/ui/input-group";
import { ToolDisclosure } from "../../components/ui/tool-disclosure";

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
              <ToolDisclosure key={itemIndex} title={item.tool}>
                <FieldDescription>{item.status || "原生记录未提供更多详情。"}</FieldDescription>
              </ToolDisclosure>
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
  const thread = useNativeThread(client, target, active);
  const prefix = useId();
  const editor = useRef<ComposerEditorHandle>(null);
  const cancelRisk = useRef<HTMLButtonElement>(null);
  const attachments = useNativeAttachments({
    client,
    draftKey: JSON.stringify(target),
    enabled: thread.online,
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
    active,
    attachments: attachments.value,
    onAcceptAttachments: () => attachments.clear(attachments.value),
  });
  const [limit, setLimit] = useState(10);
  const header = useRef<HTMLHeadingElement>(null);
  const history = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const anchorHistory = useNativeHistoryAnchor(history, limit);
  const view = thread.history;
  const all = view?.cache?.turns ?? [];
  useEffect(() => {
    header.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (scroller.current && following.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [view?.cache?.version, thread.liveOutput?.text, thread.ownTurn]);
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
  return (
    <section className="@container flex flex-auto flex-col gap-2 overflow-hidden px-2 py-2" aria-label="已关联原生会话">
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
      {thread.failure ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ConnectionNotice>已读取的历史仍可查看。{thread.failure}</ConnectionNotice>
          <Button type="button" variant="outline" size="sm" onClick={thread.reconnect}>
            重新读取原生历史
          </Button>
        </div>
      ) : !thread.activitySupported ? (
        <ConnectionNotice>执行设备需升级后才可续聊。已读取的历史仍可查看。</ConnectionNotice>
      ) : view && view.state !== "ready" ? (
        <ConnectionNotice>暂时无法核对原生历史。已读取的内容仍可查看。</ConnectionNotice>
      ) : null}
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
              <NativeHistoryMessages turns={all.slice(-limit)} region={history} />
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
          slash.submit();
        }}
      >
        <ComposerEditor
          {...attachments.editorInput}
          label="原生消息"
          onSuggestionKey={(event) => attachments.prioritize(event) || slash.prioritize(event)}
          placeholder="继续这段原生会话…"
          describedBy={prefix + "-shortcut"}
        />
        {attachments.attachments}
        <InputGroupAddon align="block-end" className="justify-end">
          {attachments.button}
          <ComposerShortcutHint id={prefix + "-shortcut"} />
          <NativeRunButtons thread={thread} client={client} target={target} onSteer={() => slash.submit(true)} />
          <ComposerSendButton
            label={thread.running ? "排队发送原生消息" : "发送原生消息"}
            disabled={
              !thread.online || thread.busy || !!thread.uncertain || (!thread.draft.trim() && !attachments.present)
            }
          />
        </InputGroupAddon>
      </MessageComposer>
      {attachments.overlay}
      {slash.render}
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
  );
}
