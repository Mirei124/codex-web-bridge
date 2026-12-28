import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { GroupMessage, GroupMember } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Field } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../components/ui/item";
import { Label } from "../components/ui/label";
import { NativeSelect } from "../components/ui/native-select";
import { FieldDescription } from "../components/ui/field-description";
import { FormError } from "../components/ui/status";
import { TextHighlight } from "../components/ui/text-highlight";
import {
  groupSearchMatch,
  literalGroupSearch,
  searchableGroupBody,
  type GroupSearchLocation,
} from "./group-search-text";

type DateMode = "all" | "day" | "range";
const pageSize = 40;
const senderKey = (message: GroupMessage) =>
  message.author === "member" ? `member:${message.memberId ?? ""}` : message.author;
const localDay = (date: Date) =>
  Number.isFinite(date.getTime())
    ? `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
    : "";
const authorLabel = (message: GroupMessage) =>
  message.author === "user" ? "真人" : message.author === "system" ? "系统" : (message.authorName ?? "群成员");

export function GroupMessageSearch({
  active,
  groupId,
  messages,
  formerMembers,
  input,
  failed,
  ready,
  onRetry,
  onSelect,
}: {
  active: boolean;
  groupId: string;
  messages: readonly GroupMessage[];
  formerMembers?: readonly GroupMember[];
  input: RefObject<HTMLInputElement | null>;
  failed: boolean;
  ready: boolean;
  onRetry(): Promise<unknown>;
  onSelect(id: string, location?: GroupSearchLocation): void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [sender, setSender] = useState("");
  const [mode, setMode] = useState<DateMode>("all");
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [loading, setLoading] = useState(false);
  const retryFocus = useRef<HTMLButtonElement | undefined>(undefined);
  const moreFocus = useRef<{ source: HTMLButtonElement; index: number } | undefined>(undefined);
  const resultList = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (failed || !retryFocus.current) return;
    const source = retryFocus.current;
    retryFocus.current = undefined;
    const owner = source.ownerDocument;
    if (active && (owner.activeElement === source || owner.activeElement === owner.body)) input.current?.focus();
  }, [active, failed, input]);
  useLayoutEffect(() => {
    const request = moreFocus.current;
    moreFocus.current = undefined;
    if (!request || !active) return;
    const owner = request.source.ownerDocument;
    if (owner.activeElement !== request.source && owner.activeElement !== owner.body) return;
    resultList.current?.querySelectorAll("button")[request.index]?.focus();
  }, [active, limit]);
  const term = query.trim();
  const fromDay = mode === "day" ? day : mode === "range" ? from : "";
  const throughDay = mode === "day" ? day : mode === "range" ? through : "";
  const invalid = !!(fromDay && throughDay && fromDay > throughDay);
  const filtered = !!(term || sender || fromDay || throughDay);
  const scoped = useMemo(
    () =>
      active ? messages.filter((message) => message.groupId === groupId).sort((a, b) => b.sequence - a.sequence) : [],
    [active, groupId, messages],
  );
  const senders = useMemo(() => {
    const departed = new Set(formerMembers?.map(({ id }) => id));
    const seen = new Map([
      ["user", "真人"],
      ["system", "系统"],
    ]);
    for (const message of scoped) {
      const key = senderKey(message);
      if (!seen.has(key))
        seen.set(key, authorLabel(message) + (departed.has(message.memberId ?? "") ? "（已离群）" : ""));
    }
    const labels = new Map<string, number>();
    return [...seen].map(([value, label]) => {
      const serial = (labels.get(label) ?? 0) + 1;
      labels.set(label, serial);
      return { value, label: serial > 1 ? `${label}（${serial}）` : label };
    });
  }, [scoped, formerMembers]);
  const matches = useMemo(() => {
    if (!filtered || invalid) return [];
    const needle = term && literalGroupSearch(term);
    return scoped.flatMap((message) => {
      if (sender && senderKey(message) !== sender) return [];
      const date = new Date(message.createdAt);
      const key = localDay(date);
      if ((fromDay || throughDay) && (!key || (fromDay && key < fromDay) || (throughDay && key > throughDay)))
        return [];
      const hit = needle ? groupSearchMatch(message, needle, term) : undefined;
      if (needle && !hit) return [];
      return [{ message, date, validDate: !!key, hit }];
    });
  }, [filtered, invalid, term, sender, fromDay, throughDay, scoped]);
  const change = (update: () => void) => {
    update();
    setLimit(pageSize);
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <Input
        ref={input}
        type="search"
        aria-label="搜索群消息正文"
        placeholder="搜索消息正文"
        value={query}
        onChange={(event) => change(() => setQuery(event.target.value))}
      />
      <div className="grid min-w-0 gap-2">
        <Field>
          <Label htmlFor={`${id}-sender`}>发送者</Label>
          <NativeSelect
            id={`${id}-sender`}
            value={sender}
            onChange={(event) => change(() => setSender(event.target.value))}
          >
            <option value="">全部发送者</option>
            {senders.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <Label htmlFor={`${id}-date`}>日期</Label>
          <NativeSelect
            id={`${id}-date`}
            value={mode}
            onChange={(event) => change(() => setMode(event.target.value as DateMode))}
          >
            <option value="all">不限日期</option>
            <option value="day">单日</option>
            <option value="range">日期范围</option>
          </NativeSelect>
        </Field>
        {mode === "day" && (
          <Field>
            <Label htmlFor={`${id}-day`}>选择日期</Label>
            <Input
              id={`${id}-day`}
              type="date"
              value={day}
              onChange={(event) => change(() => setDay(event.target.value))}
            />
          </Field>
        )}
        {mode === "range" && (
          <>
            <Field>
              <Label htmlFor={`${id}-from`}>开始日期</Label>
              <Input
                id={`${id}-from`}
                type="date"
                value={from}
                onChange={(event) => change(() => setFrom(event.target.value))}
              />
            </Field>
            <Field>
              <Label htmlFor={`${id}-through`}>结束日期</Label>
              <Input
                id={`${id}-through`}
                type="date"
                value={through}
                onChange={(event) => change(() => setThrough(event.target.value))}
              />
            </Field>
          </>
        )}
      </div>
      {(filtered || mode !== "all") && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="justify-self-start"
          onClick={() => {
            change(() => {
              setQuery("");
              setSender("");
              setMode("all");
              setDay("");
              setFrom("");
              setThrough("");
            });
            input.current?.focus();
          }}
        >
          清除搜索条件
        </Button>
      )}
      {failed && (
        <div className="grid min-w-0 gap-2">
          <FormError>无法读取当前群消息。请检查主服务后重新读取。</FormError>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!ready || loading}
            className="justify-self-start"
            onClick={(event) => {
              if (loading) return;
              const source = event.currentTarget;
              if (source.ownerDocument.activeElement === source) retryFocus.current = source;
              setLoading(true);
              void onRetry()
                .catch(() => {})
                .finally(() => setLoading(false));
            }}
            onBlur={(event) => {
              if (
                event.relatedTarget &&
                event.relatedTarget !== event.currentTarget &&
                event.relatedTarget !== event.currentTarget.ownerDocument.body
              )
                retryFocus.current = undefined;
            }}
          >
            重新读取群消息
          </Button>
        </div>
      )}
      {!active ? null : invalid ? (
        <FormError>结束日期应在开始日期当天或之后。</FormError>
      ) : !filtered ? (
        <FieldDescription>输入关键词或选择发送者、日期，搜索当前群聊。</FieldDescription>
      ) : !matches.length ? (
        !failed && <FieldDescription role="status">没有匹配的群消息。</FieldDescription>
      ) : (
        <>
          <ul ref={resultList} aria-label="搜索结果" className="grid min-w-0 grid-cols-1 gap-1">
            {matches.slice(0, limit).map(({ message, date, validDate, hit }) => {
              const text = hit?.text ?? searchableGroupBody(message);
              const index = hit?.index ?? 0;
              const start = Math.max(0, index - 6);
              const end = Math.min(text.length, index + (hit?.length ?? 0) + 100);
              const before = `${start ? "…" : ""}${text.slice(start, index)}`;
              const exact = hit && text.slice(index, index + hit.length);
              const after = `${text.slice(index + (hit?.length ?? 0), end)}${end < text.length ? "…" : ""}`;
              const excerpt = `${before}${exact ?? ""}${after}`.trim() || "无正文";
              const author = authorLabel(message);
              const dateLabel = validDate ? date.toLocaleString() : "";
              const name = [excerpt, author, dateLabel, hit?.location.sourceOnly ? "原文匹配" : ""]
                .filter(Boolean)
                .join(" · ");
              return (
                <li key={message.id} className="min-w-0">
                  <ItemButton size="compact" aria-label={name} onClick={() => onSelect(message.id, hit?.location)}>
                    <ItemContent>
                      <ItemTitle title={excerpt}>
                        {before}
                        {exact && <TextHighlight>{exact}</TextHighlight>}
                        {after || (!exact && "无正文")}
                      </ItemTitle>
                      <ItemDescription className="min-w-0 flex-wrap">
                        <span>{author}</span>
                        {validDate && <time dateTime={message.createdAt}>{dateLabel}</time>}
                        {hit?.location.sourceOnly && <span>原文匹配</span>}
                      </ItemDescription>
                    </ItemContent>
                  </ItemButton>
                </li>
              );
            })}
          </ul>
          {matches.length > limit && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="justify-self-start"
              onClick={(event) => {
                const source = event.currentTarget;
                if (source.ownerDocument.activeElement === source) moreFocus.current = { source, index: limit };
                setLimit((value) => value + pageSize);
              }}
            >
              显示更早结果
            </Button>
          )}
        </>
      )}
    </div>
  );
}
