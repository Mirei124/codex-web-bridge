import { useMemo, useState, type Ref } from "react";
import type { GroupMessage } from "@cwb/runtime-core";
import { Input } from "../components/ui/input";
import { ItemButton, ItemContent, ItemTitle } from "../components/ui/item";

export function GroupMessageSearch({
  active,
  messages,
  input,
  onSelect,
}: {
  active: boolean;
  messages: readonly GroupMessage[];
  input: Ref<HTMLInputElement>;
  onSelect(id: string): void;
}) {
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase();
  const matches = useMemo(() => {
    if (!active || !term) return [];
    return messages
      .flatMap(({ id, text }) => {
        const index = text.toLocaleLowerCase().indexOf(term);
        if (index < 0) return [];
        const start = Math.max(0, index - 8);
        const end = Math.min(text.length, index + Math.max(1, term.length) + 100);
        const excerpt = `${start ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
        return [{ id, excerpt }];
      })
      .reverse();
  }, [active, messages, term]);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <Input
        ref={input}
        type="search"
        aria-label="搜索群消息正文"
        placeholder="搜索消息正文"
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      {!active ? null : !term ? (
        <p>输入关键词，搜索当前群聊。</p>
      ) : !matches.length ? (
        <p role="status">没有匹配的群消息。</p>
      ) : (
        <ul aria-label="搜索结果" className="grid min-w-0 grid-cols-1 gap-1">
          {matches.map(({ id, excerpt }) => (
            <li key={id} className="min-w-0">
              <ItemButton size="compact" onClick={() => onSelect(id)}>
                <ItemContent>
                  <ItemTitle title={excerpt}>{excerpt}</ItemTitle>
                </ItemContent>
              </ItemButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
