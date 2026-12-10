import { useEffect, useRef, useState } from "react";
import Button from "@douyinfe/semi-ui/lib/es/button";
import type { PathReference } from "./paths";
import "./references.css";

export type PathSearch<T = PathReference> = (
  query: string,
  isCurrent: () => boolean,
) => Promise<{ entries: T[]; partial?: boolean }>;
type Match = { query: string; start: number; end: number };
const matchAt = (value: string, cursor: number): Match | undefined => {
  const match = /(?:^|\s)@([^@\n\r]{0,256})$/.exec(value.slice(0, cursor));
  if (!match) return;
  return { query: match[1]!, start: cursor - match[1]!.length - 1, end: cursor };
};

export function usePathMention<T = PathReference>(search?: PathSearch<T>) {
  const [match, setMatch] = useState<Match>();
  const [state, setState] = useState<{
    entries: T[];
    partial?: boolean;
    loading?: boolean;
    error?: boolean;
  }>({
    entries: [],
  });
  const list = useRef<HTMLDivElement>(null);
  const query = match?.query;
  useEffect(() => {
    if (!search) {
      setMatch(undefined);
      return;
    }
    if (query === undefined) return;
    let current = true;
    setState({ entries: [], loading: true });
    const timer = setTimeout(() => {
      void search(query, () => current).then(
        (result) => {
          if (current) setState(result);
        },
        () => {
          if (current) setState({ entries: [], error: true });
        },
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, query]);
  return {
    match: search ? match : undefined,
    state,
    list,
    update(value: string, cursor: number) {
      if (!search) return;
      const next = matchAt(value, cursor);
      if (next?.query !== match?.query) setState({ entries: [], loading: !!next });
      setMatch(next);
    },
    close: () => setMatch(undefined),
    focusFirst: () => list.current?.querySelector("button")?.focus(),
  };
}

export function PathMentionResults({
  id,
  picker,
  select,
  cancel,
}: {
  id: string;
  picker: ReturnType<typeof usePathMention<PathReference>>;
  select(reference: PathReference, match: Match): void;
  cancel(): void;
}) {
  const { match, state, list } = picker;
  if (!match) return null;
  return (
    <div
      className="path-reference-results"
      id={id}
      ref={list}
      role="group"
      aria-label="工作区文件与目录"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          const buttons = [...event.currentTarget.querySelectorAll("button")];
          const index = buttons.findIndex((button) => button === event.target);
          const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
          if (next) {
            event.preventDefault();
            next.focus();
          }
        }
      }}
    >
      {state.loading && <p role="status">正在查找路径…</p>}
      {state.error && <p role="status">无法读取当前会话的路径。</p>}
      {!state.loading && !state.error && !state.entries.length && <p role="status">没有找到匹配路径。</p>}
      {state.entries.map((entry) => (
        <Button
          key={entry.path}
          htmlType="button"
          size="small"
          theme="outline"
          type="tertiary"
          onClick={() => select(entry, match)}
        >
          {entry.kind === "directory" ? "目录" : "文件"} · {entry.path}
        </Button>
      ))}
      {state.partial && <p role="status">仅显示部分结果，可以输入更具体的名称。</p>}
      <Button htmlType="button" size="small" theme="borderless" type="tertiary" onClick={cancel}>
        取消路径查找
      </Button>
    </div>
  );
}

export function PathReferenceBlocks({
  references,
  remove,
}: {
  references: readonly PathReference[];
  remove(path: string): void;
}) {
  if (!references.length) return null;
  return (
    <ul className="path-reference-blocks" aria-label="消息路径引用">
      {references.map(({ kind, path }) => (
        <li key={path}>
          <span>
            {kind === "directory" ? "目录" : "文件"} · {path}
          </span>
          <Button
            htmlType="button"
            size="small"
            theme="borderless"
            type="tertiary"
            aria-label={`移除路径引用 ${path}`}
            onClick={() => remove(path)}
          >
            移除
          </Button>
        </li>
      ))}
    </ul>
  );
}
