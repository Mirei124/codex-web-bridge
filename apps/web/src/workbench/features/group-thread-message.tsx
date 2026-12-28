import type { Agent, GroupMessage, GroupQuote } from "@cwb/runtime-core";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Bubble,
  BubbleContent,
  Message,
  MessageContent,
  MessageHeader,
  MessageNotice,
  MessageText,
} from "../components/ui/message";
import { MessageMarkdown } from "../components/ui/message-markdown";
import { ItemButton, ItemContent, ItemTitle, ItemDescription } from "../components/ui/item";
import { AgentAvatar } from "./agent-profile";

export function groupMessageDay(createdAt: string) {
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? undefined : date.toDateString();
}

export function continuesGroupMessage(message: GroupMessage, previous?: GroupMessage) {
  if (!previous || message.author === "system" || message.author !== previous.author) return false;
  if (
    message.author === "member" &&
    (!message.memberId || message.memberId !== previous.memberId || message.authorName !== previous.authorName)
  )
    return false;
  const day = groupMessageDay(message.createdAt);
  const elapsed = Date.parse(message.createdAt) - Date.parse(previous.createdAt);
  return !!day && day === groupMessageDay(previous.createdAt) && elapsed >= 0 && elapsed < 5 * 60_000;
}

export function GroupThreadMessage({
  message,
  text,
  agent,
  authorAvatar,
  publicText,
  memberName,
  assistant,
  continuation,
  dateSeparator,
  expanded,
  onToggle,
  children,
}: {
  message: GroupMessage;
  text: string;
  agent?: Pick<Agent, "name" | "avatar">;
  authorAvatar?: ReactNode;
  publicText?: ReactNode;
  memberName?: string;
  assistant: boolean;
  continuation: boolean;
  dateSeparator: boolean;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const outgoing = message.author === "user";
  const system = message.author === "system";
  const dated = !!groupMessageDay(message.createdAt);
  const date = new Date(message.createdAt);
  const long = message.author === "member" && text.length > 250;
  const truncated = long && !expanded;
  const foldButton = useRef<HTMLButtonElement>(null);
  const bodyStart = useRef<HTMLDivElement>(null);
  const showBodyStart = useRef(false);
  useLayoutEffect(() => {
    const button = foldButton.current;
    if (expanded && showBodyStart.current && button && button.ownerDocument.activeElement === button) {
      const body = bodyStart.current;
      const viewport = body?.closest("ol");
      body?.focus({ preventScroll: true });
      if (body && viewport && body.getBoundingClientRect().bottom <= viewport.getBoundingClientRect().top)
        body.scrollIntoView?.({ block: "start" });
    }
    showBodyStart.current = false;
    if (!expanded && button && button.ownerDocument.activeElement === button)
      button.scrollIntoView?.({ block: "nearest" });
  }, [expanded]);

  return (
    <>
      {dateSeparator && dated && (
        <MessageHeader className="my-3 justify-center">
          <time dateTime={message.createdAt}>{date.toLocaleDateString()}</time>
        </MessageHeader>
      )}
      {system ? (
        <MessageHeader data-message-selection="" className="justify-center text-center">
          {text}
        </MessageHeader>
      ) : (
        <Message align={outgoing ? "end" : "start"}>
          {continuation ? (
            <div className="size-6 shrink-0" aria-hidden="true" />
          ) : authorAvatar ? (
            authorAvatar
          ) : (
            <AgentAvatar
              size="small"
              agent={outgoing ? { name: "你", avatar: "🐼" } : { name: memberName ?? "成员", avatar: agent?.avatar }}
            />
          )}
          <MessageContent>
            {!continuation && (
              <MessageHeader className="flex-wrap">
                {!outgoing && <span className="min-w-0 wrap-anywhere">{memberName}</span>}
                {assistant && (
                  <Badge variant="secondary" title="当前群助理">
                    群助理
                  </Badge>
                )}
                {dated && (
                  <time dateTime={message.createdAt}>
                    {date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </time>
                )}
              </MessageHeader>
            )}
            <Bubble variant={outgoing ? "outgoing" : "incoming"}>
              <BubbleContent>
                {children}
                {outgoing ? (
                  <MessageText data-message-selection="">{publicText ?? text}</MessageText>
                ) : (
                  <div
                    ref={bodyStart}
                    data-message-selection=""
                    role={long ? "group" : undefined}
                    aria-label={long ? "消息正文" : undefined}
                    tabIndex={long ? -1 : undefined}
                  >
                    <MessageMarkdown text={truncated ? text.slice(0, 245) : text} truncated={truncated} />
                    {truncated && <MessageText>…</MessageText>}
                  </div>
                )}
                {long && (
                  <Button
                    ref={foldButton}
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={expanded}
                    onClick={(event) => {
                      showBodyStart.current = !expanded;
                      event.currentTarget.focus({ preventScroll: true });
                      onToggle();
                    }}
                  >
                    {expanded ? "收起全文" : "展开全文"}
                  </Button>
                )}
              </BubbleContent>
            </Bubble>
          </MessageContent>
        </Message>
      )}
    </>
  );
}

export function GroupThreadAuthorDetails({
  message,
  currentName,
  departed,
}: {
  message: GroupMessage;
  currentName: string;
  departed: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-1">
      <MessageNotice>发布时署名 · {message.authorName ?? currentName}</MessageNotice>
      <MessageNotice>
        当前成员 · {currentName}
        {departed ? "（已离群）" : ""}
      </MessageNotice>
      {message.authorCwd && <MessageNotice>执行目录 · {message.authorCwd}</MessageNotice>}
    </div>
  );
}

export function GroupMessageQuote({ quote, onSelect }: { quote: GroupQuote; onSelect?: () => void }) {
  const excerpt = (
    <ItemContent>
      <ItemTitle>
        引用 #{quote.sequence} · {quote.authorName}
      </ItemTitle>
      <ItemDescription>
        <span className="line-clamp-2">
          {quote.text}
          {quote.truncated ? "…" : ""}
        </span>
      </ItemDescription>
      {!onSelect && <MessageNotice>原消息不可用</MessageNotice>}
    </ItemContent>
  );
  return onSelect ? (
    <ItemButton size="compact" onClick={onSelect}>
      {excerpt}
    </ItemButton>
  ) : (
    excerpt
  );
}
