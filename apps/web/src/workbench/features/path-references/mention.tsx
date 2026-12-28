import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  Attachment,
  AttachmentGroup,
  AttachmentTitle,
  AttachmentContent,
  AttachmentActions,
} from "../../components/ui/attachment";
import { IconButton } from "../../components/ui/icon-button";
import { Button } from "../../components/ui/button";
import type { PathReference } from "./paths";
import { FloatingPanelBody } from "../../components/ui/floating-panel";
import { TruncatedButton } from "../../components/ui/truncated-button";

export type PathSearch<T = PathReference> = (
  query: string,
  isCurrent: () => boolean,
) => Promise<{ entries: T[]; partial?: boolean }>;
import type { ComposerSuggestion } from "../../components/composer-editor";

export function usePathMention<T = PathReference>(search?: PathSearch<T>) {
  const [match, setMatch] = useState<ComposerSuggestion>();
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
    update(next?: ComposerSuggestion) {
      if (!search) return;
      if (next?.query !== match?.query) setState({ entries: [], loading: !!next });
      setMatch(next);
    },
    close: () => setMatch(undefined),
    focusFirst: () => list.current?.querySelector("button")?.focus(),
  };
}

export function PathMentionResults<T extends PathReference>({
  id,
  picker,
  select,
  cancel,
}: {
  id: string;
  picker: ReturnType<typeof usePathMention<T>>;
  select(reference: T, match: ComposerSuggestion): void;
  cancel(): void;
}) {
  const { match, state, list } = picker;
  if (!match) return null;
  return (
    <FloatingPanelBody
      className="shrink-0"
      id={id}
      ref={list}
      role="group"
      aria-label="工作区文件与目录"
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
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
      {state.error && <p role="status">无法读取当前工作目录的路径。</p>}
      {!state.loading && !state.error && !state.entries.length && <p role="status">没有找到匹配路径。</p>}
      {state.entries.map((entry) => (
        <PathCandidate key={entry.path} entry={entry} onClick={() => select(entry, match)} />
      ))}
      {state.partial && <p role="status">仅显示部分结果，可以输入更具体的名称。</p>}
      <Button type="button" size="sm" variant="ghost" onClick={cancel}>
        取消路径查找
      </Button>
    </FloatingPanelBody>
  );
}

export function PathReferenceBlocks({
  references,
  remove,
  disabled,
}: {
  references: readonly PathReference[];
  remove(path: string): void;
  disabled?: boolean;
}) {
  if (!references.length) return null;
  return (
    <AttachmentGroup asChild>
      <ul aria-label="消息路径引用">
        {references.map(({ kind, path }) => (
          <ReferenceAttachment
            key={path}
            label={`${kind === "directory" ? "目录" : "文件"} · ${path}`}
            removeLabel={`移除路径引用 ${path}`}
            remove={() => remove(path)}
            disabled={disabled}
          />
        ))}
      </ul>
    </AttachmentGroup>
  );
}

export function ReferenceAttachment({
  label,
  removeLabel,
  remove,
  disabled,
}: {
  label: string;
  removeLabel: string;
  remove(): void;
  disabled?: boolean;
}) {
  return (
    <Attachment asChild>
      <li>
        <AttachmentContent>
          <AttachmentTitle>{label}</AttachmentTitle>
        </AttachmentContent>
        <AttachmentActions>
          <IconButton
            size="icon-sm"
            tooltip
            label={removeLabel}
            icon={<X aria-hidden />}
            disabled={disabled}
            onClick={remove}
          />
        </AttachmentActions>
      </li>
    </Attachment>
  );
}

function PathCandidate({ entry, onClick }: { entry: PathReference; onClick(): void }) {
  const kind = entry.kind === "directory" ? "目录" : "文件";
  const filename = entry.path.split(/[\\/]/).filter(Boolean).at(-1) ?? entry.path;
  const full = `${kind} · ${entry.path}`;
  return (
    <TruncatedButton description={full} aria-label={full} onClick={onClick}>
      {kind} · {filename}
      {filename !== entry.path && ` · ${entry.path}`}
    </TruncatedButton>
  );
}
