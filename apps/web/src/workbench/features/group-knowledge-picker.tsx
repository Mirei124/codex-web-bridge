import { useEffect, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import { BookOpen } from "lucide-react";
import { knowledgeReferenceLimit, type KnowledgeSummary } from "@cwb/runtime-core";
import { ComposerFloating } from "../components/composer-floating";
import { AttachmentGroup, AttachmentShelf } from "../components/ui/attachment";
import { Button } from "../components/ui/button";
import { FloatingPanelBody } from "../components/ui/floating-panel";
import { IconButton } from "../components/ui/icon-button";
import { Input } from "../components/ui/input";
import { TruncatedButton } from "../components/ui/truncated-button";
import { ReferenceAttachment } from "./path-references/mention";

export function GroupKnowledgePicker({
  bridge,
  instanceId,
  selected,
  update,
  disabled,
}: {
  bridge: DesktopBridge;
  instanceId?: string;
  selected: readonly string[];
  update(paths: string[], title: string): void;
  disabled: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<{
    query: string;
    offset: number;
    documents: KnowledgeSummary[];
    hasMore?: boolean;
    error?: boolean;
  }>();
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (!open || !instanceId) return;
    let current = true;
    const timer = setTimeout(() => {
      void (async () => {
        const before = await bridge.state();
        if (!current) return;
        if (before.status !== "ready" || before.instanceId !== instanceId) throw Error();
        const reply = await bridge.knowledgeList({ query, offset, limit: 20 });
        const after = await bridge.state();
        if (!current) return;
        if (after.status !== "ready" || after.instanceId !== instanceId) throw Error();
        setResult({ query, offset, documents: reply.documents, hasMore: reply.hasMore });
      })().catch(() => {
        if (current) setResult({ query, offset, documents: [], error: true });
      });
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bridge, instanceId, open, query, offset]);
  const shown = result?.query === query && result.offset === offset ? result : undefined;
  const close = (restore: boolean) => {
    setOpen(false);
    if (restore) button.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <IconButton
        type="button"
        size="icon-sm"
        tooltip
        label="引用知识库"
        icon={<BookOpen aria-hidden />}
        ref={button}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) close(true);
          else {
            setResult(undefined);
            setOpen(true);
          }
        }}
      />
      {open && button.current && (
        <ComposerFloating anchor={button.current} close={close} focusOnOpen heightLimit={300}>
          <FloatingPanelBody aria-label="选择主 Server 知识文档" role="group">
            <Input
              type="search"
              ref={search}
              aria-label="搜索知识文档"
              value={query}
              maxLength={200}
              onChange={(event) => {
                setQuery(event.target.value);
                setOffset(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
            {!shown && <p role="status">正在读取知识库…</p>}
            {shown?.error && <p role="status">无法读取主 Server 知识库，请重新打开后重试。</p>}
            {shown && !shown.error && !shown.documents.length && <p role="status">没有匹配的已保存文档。</p>}
            {selected.length >= knowledgeReferenceLimit && (
              <p role="status">最多引用 {knowledgeReferenceLimit} 篇知识文档。</p>
            )}
            {shown?.documents.map((entry) => {
              const path = `${entry.id}.md`;
              const chosen = selected.includes(path);
              return (
                <TruncatedButton
                  key={entry.id}
                  description={path}
                  aria-label={path}
                  disabled={chosen || selected.length >= knowledgeReferenceLimit}
                  onClick={() => {
                    if (disabled) return;
                    update([...selected, path], entry.title);
                    close(true);
                  }}
                >
                  {entry.title} · {path}
                </TruncatedButton>
              );
            })}
            {(offset > 0 || shown?.hasMore) && (
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!offset}
                  onClick={() => {
                    search.current?.focus({ preventScroll: true });
                    setOffset(offset - 20);
                  }}
                >
                  上一页
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!shown?.hasMore}
                  onClick={() => {
                    search.current?.focus({ preventScroll: true });
                    setOffset(offset + 20);
                  }}
                >
                  下一页
                </Button>
              </div>
            )}
          </FloatingPanelBody>
        </ComposerFloating>
      )}
    </>
  );
}

export function GroupKnowledgeReferences({
  paths,
  titles,
  remove,
}: {
  paths: readonly string[];
  titles?: Record<string, string>;
  remove?(path: string): void;
}) {
  if (!paths.length) return null;
  return (
    <AttachmentShelf>
      <AttachmentGroup asChild>
        <ul aria-label="私有知识库引用">
          {paths.map((path) =>
            remove ? (
              <ReferenceAttachment
                key={path}
                label={titles?.[path] || path}
                removeLabel={`移除知识库引用 ${path}`}
                remove={() => remove(path)}
              />
            ) : (
              <li key={path} title={path}>
                {titles?.[path] || path}
              </li>
            ),
          )}
        </ul>
      </AttachmentGroup>
    </AttachmentShelf>
  );
}
