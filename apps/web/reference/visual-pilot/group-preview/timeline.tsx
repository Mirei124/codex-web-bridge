import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MarkdownContent } from "@/workbench/components/markdown-content";
import { useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, Copy, Ellipsis, Info, Quote, Reply, Route } from "lucide-react";
import { AgentAvatar } from "@/workbench/features/agent-profile";
import { copyMessage } from "@/workbench/components/clipboard";
import {
  Message,
  MessageContent,
  MessageHeader,
  Bubble,
  BubbleContent,
  MessageText,
} from "@/workbench/components/ui/message";
import { MessageMarkdown } from "@/workbench/components/ui/message-markdown";
import { Button } from "@/workbench/components/ui/button";
import { ItemButton } from "@/workbench/components/ui/item";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/workbench/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/workbench/components/ui/dropdown-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/workbench/components/ui/context-menu";
import { toast } from "@/workbench/components/ui/sonner";
import { clock, personFor, type ChatMessage, type Group } from "./fixtures";

const day = (at: number) => new Date(at).toDateString();
const dayLabel = (at: number) =>
  new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "short" }).format(at);

export function MessageQuote({ quote, jump }: { quote: NonNullable<ChatMessage["quote"]>; jump(id: string): void }) {
  return (
    <ItemButton size="compact" aria-label={`定位引用：${quote.author}`} onClick={() => jump(quote.id)}>
      <Quote className="size-4 shrink-0" />
      <span className="min-w-0 line-clamp-2 text-xs">
        {quote.author}：{quote.text}
      </span>
    </ItemButton>
  );
}

export type MessageInteraction = {
  quote(message: ChatMessage, withMention: boolean): void;
  details(message: ChatMessage, execution: boolean, invoker?: HTMLElement): void;
  jump(id: string): void;
};

function renderMentions(text: string, group: Group, recipients?: string[]) {
  if (!recipients?.length) return text;
  const labels = recipients.map((id) => (id === "all" ? "所有人" : personFor(group, id)?.name)).filter(Boolean);
  const parts = text.split(/(@[^\s＠，。！？、]+)/u);
  return parts.map((part, index) =>
    part.startsWith("@") && labels.includes(part.slice(1)) ? (
      <span className="font-medium text-primary" key={index}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function plainMarkdown(text: string): string {
  // Render the same safe Markdown as the conversation, including content that is folded on screen.
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    flushSync(() => root.render(<MarkdownContent text={text} links={false} />));
    return Array.from(container.firstElementChild?.children ?? [], plainBlock).join("\n\n");
  } finally {
    root.unmount();
  }
}

function plainBlock(block: Element): string {
  const rows = block.querySelectorAll("tr");
  if (rows.length) {
    return Array.from(rows, (row) => Array.from(row.children, plainInline).join("\t")).join("\n");
  }
  if (block.matches("ul, ol")) {
    return Array.from(block.children, (item) => "- " + plainInline(item)).join("\n");
  }
  return plainInline(block);
}

function plainInline(node: Node): string {
  if (node.nodeName === "BR") return "\n";
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  return Array.from(node.childNodes, plainInline).join("");
}

export function GroupMessage({
  group,
  message,
  continuation,
  hasNext,
  highlighted,
  actions,
}: {
  group: Group;
  message: ChatMessage;
  continuation: boolean;
  hasNext: boolean;
  highlighted: boolean;
  actions: MessageInteraction;
}) {
  const author = personFor(group, message.from);
  const outgoing = author?.kind === "person";
  const hasDeliveryStatus = message.deliveries?.some(({ status }) => status !== "完成");
  const [expanded, setExpanded] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const article = useRef<HTMLElement>(null);
  const long = !outgoing && message.text.length > 250;
  const movingFocus = useRef(false);
  const afterMenu = (event: Event) => {
    if (movingFocus.current) event.preventDefault();
    movingFocus.current = false;
  };
  const moveFocus = (run: () => void) => {
    movingFocus.current = true;
    run();
  };
  const copy = (value: string) => {
    void copyMessage(value).then(
      () => toast.success("已复制消息。"),
      () => toast.error("无法复制消息。"),
    );
  };
  const markdown = author?.kind === "agent" && !message.recipients?.length;
  const items = [
    {
      name: "复制文字",
      icon: Copy,
      run: () => {
        if (!markdown) return copy(message.text);
        copy(plainMarkdown(message.text));
      },
    },
    { name: "引用", icon: Quote, run: () => moveFocus(() => actions.quote(message, false)) },
    ...(author?.kind === "agent"
      ? [{ name: "回复", icon: Reply, run: () => moveFocus(() => actions.quote(message, true)) }]
      : []),
    ...(markdown ? [{ name: "复制 Markdown", icon: Copy, run: () => copy(message.text) }] : []),
    {
      name: "消息详情",
      icon: Info,
      run: () => moveFocus(() => actions.details(message, false, article.current ?? undefined)),
    },
    ...(message.deliveries?.length || author?.kind === "agent"
      ? [
          {
            name: "执行详情",
            icon: Route,
            run: () => moveFocus(() => actions.details(message, true, article.current ?? undefined)),
          },
        ]
      : []),
  ];
  const contextItems = items.map(({ name, icon: Icon, run }) => (
    <ContextMenuItem key={name} onSelect={run}>
      <Icon className="size-4" />
      {name}
    </ContextMenuItem>
  ));
  if (!author)
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <p
            ref={(element) => {
              article.current = element;
            }}
            data-group-message={message.id}
            tabIndex={0}
            className="py-2 text-center text-xs text-muted-foreground"
          >
            {message.text}
          </p>
        </ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={afterMenu}>{contextItems}</ContextMenuContent>
      </ContextMenu>
    );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          ref={article}
          data-group-message={message.id}
          tabIndex={-1}
          aria-label={`${author.name} ${clock(message.at)} 的消息`}
          data-highlighted={highlighted || undefined}
          className={`group/entry relative min-w-0 rounded-md outline-none data-[highlighted]:bg-accent focus-visible:ring-2 focus-visible:ring-ring ${continuation ? "mt-1" : "mt-4"} ${hasNext ? "[@media(pointer:fine)]:hover:pb-8 [@media(pointer:fine)]:focus-within:pb-8" : "[@media(pointer:fine)]:pb-8"}`}
        >
          <Message align={outgoing ? "end" : "start"}>
            <div className="w-8 shrink-0">{!continuation && <AgentAvatar agent={author} />}</div>
            <MessageContent className="gap-1.5">
              {!continuation && (
                <MessageHeader className={outgoing ? "justify-end" : undefined}>
                  {!outgoing && <span className="truncate">{author.name}</span>}
                  {author.assistant && <span className="text-primary">群助理</span>}
                  <time dateTime={new Date(message.at).toISOString()} className="font-normal text-muted-foreground">
                    {clock(message.at)}
                  </time>
                </MessageHeader>
              )}
              <div className="relative flex w-full min-w-0 flex-col">
                <Bubble
                  className={outgoing ? "max-w-[76%] self-end" : "max-w-[91%] self-start"}
                  data-align={outgoing ? "end" : "start"}
                >
                  <BubbleContent className={outgoing ? "self-end" : "self-start"}>
                    {message.quote && <MessageQuote quote={message.quote} jump={actions.jump} />}
                    {outgoing || message.recipients?.length ? (
                      <MessageText>{renderMentions(message.text, group, message.recipients)}</MessageText>
                    ) : (
                      <MessageMarkdown text={long && !expanded ? message.text.slice(0, 245) + "…" : message.text} />
                    )}
                    {long && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-expanded={expanded}
                        className="mt-1"
                        onClick={() => setExpanded(!expanded)}
                      >
                        {expanded ? "收起全文" : "展开全文"}
                      </Button>
                    )}
                    {message.attachments?.map((entry) => (
                      <p key={entry} className="mt-1 text-xs text-muted-foreground">
                        附件 · {entry}
                      </p>
                    ))}
                    {message.knowledge?.map((entry) => (
                      <div key={entry} className="mt-1 text-xs text-muted-foreground">
                        知识库 · {entry}
                      </div>
                    ))}
                  </BubbleContent>
                </Bubble>
                {hasDeliveryStatus && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="mt-1.5 self-start"
                    onClick={() => actions.details(message, true, article.current ?? undefined)}
                  >
                    {message.deliveries
                      ?.filter(({ status }) => status !== "完成")
                      .map(({ status }) => status)
                      .join(" · ")}
                  </Button>
                )}
                <div
                  role="group"
                  aria-label="消息操作"
                  className={`pointer-events-none absolute top-full z-1 flex gap-0.5 rounded-md border border-border bg-popover px-0.5 opacity-0 group-hover/entry:pointer-events-auto group-hover/entry:opacity-100 group-focus-within/entry:pointer-events-auto group-focus-within/entry:opacity-100 [@media(pointer:coarse)]:pointer-events-auto [@media(pointer:coarse)]:static [@media(pointer:coarse)]:opacity-100 ${outgoing ? "end-0 self-end" : "start-0 self-start"}`}
                >
                  {items.slice(0, 3).map(({ name, icon: Icon, run }) => (
                    <Tooltip key={name}>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={name}
                          className="[@media(pointer:coarse)]:hidden"
                          onClick={() => {
                            run();
                            movingFocus.current = false;
                          }}
                        >
                          <Icon />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{name}</TooltipContent>
                    </Tooltip>
                  ))}
                  <DropdownMenu>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <DropdownMenuTrigger asChild>
                          <Button ref={menu} type="button" variant="ghost" size="icon-sm" aria-label="消息更多操作">
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">消息更多操作</TooltipContent>
                    </Tooltip>
                    <DropdownMenuContent align={outgoing ? "end" : "start"} onCloseAutoFocus={afterMenu}>
                      {items.map(({ name, icon: Icon, run }) => (
                        <DropdownMenuItem key={name} onSelect={run}>
                          <Icon />
                          {name}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            </MessageContent>
          </Message>
        </article>
      </ContextMenuTrigger>
      <ContextMenuContent restoreFocus={() => menu.current} onCloseAutoFocus={afterMenu}>
        {contextItems}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export type ReadingPosition = { top: number; following: boolean; seen: number };

export function Timeline({
  group,
  jumpId,
  position,
  actions,
}: {
  group: Group;
  jumpId?: { id: string };
  position: ReadingPosition;
  actions: MessageInteraction;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [unread, setUnread] = useState(0);
  const lastMessageHasActions = !!personFor(group, group.messages.at(-1)?.from);
  const dimensions = useRef<{ height: number; contentHeight: number } | undefined>(undefined);
  const latest = () => {
    const node = scroll.current;
    if (node) node.scrollTop = node.scrollHeight;
    position.following = true;
    position.seen = group.messages.length;
    setUnread(0);
  };
  useLayoutEffect(() => {
    if (position.following) latest();
    else if (scroll.current) scroll.current.scrollTop = position.top;
  }, [position]);
  useLayoutEffect(() => {
    if (position.following) latest();
    else setUnread(Math.max(0, group.messages.length - position.seen));
  }, [group.messages.length, position]);
  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const syncDimensions = (entries?: ResizeObserverEntry[]) => {
      dimensions.current = { height: viewport.clientHeight, contentHeight: viewport.scrollHeight };
      // Making room for one active menu should leave that message under the pointer.
      const activeMenu = viewport.querySelector("[data-group-message]:is(:hover,:focus-within)");
      if (position.following && (!activeMenu || !entries || entries.some(({ target }) => target === viewport))) {
        viewport.scrollTop = viewport.scrollHeight;
      }
    };
    syncDimensions();
    const observer = new ResizeObserver(syncDimensions);
    observer.observe(viewport);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [position]);
  useLayoutEffect(() => {
    if (!jumpId) return;
    const target = Array.from(scroll.current?.querySelectorAll<HTMLElement>("[data-group-message]") ?? []).find(
      (item) => item.dataset.groupMessage === jumpId.id,
    );
    if (target) {
      position.following = false;
      target.scrollIntoView?.({ block: "center", inline: "nearest" });
      target.focus({ preventScroll: true });
    }
  }, [jumpId, position]);
  return (
    <TooltipProvider>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref={scroll}
          role="region"
          aria-label="群消息"
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-2 pb-4 @min-[36rem]/groups:px-5"
          onScroll={(event) => {
            const node = event.currentTarget;
            if (!node.clientHeight) return;
            const previous = dimensions.current;
            if (
              position.following &&
              previous &&
              (previous.height !== node.clientHeight || previous.contentHeight !== node.scrollHeight)
            )
              return;
            position.top = node.scrollTop;
            position.following = node.scrollHeight - node.scrollTop - node.clientHeight < 42;
            if (position.following) {
              position.seen = group.messages.length;
              setUnread(0);
            }
          }}
        >
          <div
            ref={content}
            className={`mx-auto flex min-h-full max-w-3xl flex-col ${lastMessageHasActions ? "[@media(pointer:fine)]:pb-4" : group.messages.length ? "[@media(pointer:fine)]:pb-12" : ""}`}
          >
            {!group.messages.length && (
              <div className="m-auto grid justify-items-center gap-2 py-5 text-center">
                <AgentAvatar agent={group.members[0]} size="large" />
                <h3 className="font-medium">{group.name}</h3>
                <p className="text-xs text-muted-foreground">{group.members.map((member) => member.name).join("、")}</p>
                <h4 className="font-medium">还没有消息</h4>
                <p className="mt-1 text-sm text-muted-foreground">发送一条消息，开始群聊。</p>
              </div>
            )}
            {group.messages.map((message, index) => {
              const previous = group.messages[index - 1];
              const sameDay = previous && day(previous.at) === day(message.at);
              const continuation = !!(
                sameDay &&
                message.from &&
                previous.from === message.from &&
                message.at - previous.at < 5 * 60_000
              );
              return (
                <div key={message.id}>
                  {!sameDay && (
                    <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
                      <span aria-hidden="true" className="h-px flex-1 bg-border" />
                      <time dateTime={new Date(message.at).toISOString()}>{dayLabel(message.at)}</time>
                      <span aria-hidden="true" className="h-px flex-1 bg-border" />
                    </div>
                  )}
                  <GroupMessage
                    group={group}
                    message={message}
                    continuation={continuation}
                    hasNext={index + 1 < group.messages.length}
                    highlighted={jumpId?.id === message.id}
                    actions={actions}
                  />
                </div>
              );
            })}
          </div>
        </div>
        {!!unread && (
          <Button type="button" variant="outline" className="absolute end-3 bottom-3" onClick={latest}>
            <ArrowDown />
            {unread} 条新消息
          </Button>
        )}
      </div>
    </TooltipProvider>
  );
}
