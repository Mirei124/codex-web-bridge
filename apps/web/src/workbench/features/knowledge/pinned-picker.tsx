import { useEffect, useId, useState } from "react";
import type { KnowledgeList, KnowledgeListInput, KnowledgePinSource } from "@cwb/runtime-core";
import { BookOpen } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import "./knowledge.css";

export type ReadPinnedKnowledge = (
  query: Pick<KnowledgeListInput, "query" | "offset" | "limit">,
) => Promise<KnowledgeList>;
const pageSize = 20;
const sourceNames: Record<KnowledgePinSource, string> = {
  project: "当前项目",
  agent: "当前 Agent",
  global: "设备全局",
};

export function PinnedKnowledgePicker({ read, add }: { read: ReadPinnedKnowledge; add(path: string): boolean }) {
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [request, setRequest] = useState({ query: "", offset: 0 });
  const [listing, setListing] = useState<KnowledgeList>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    setError(undefined);
    setListing(undefined);
    void read({ ...request, limit: pageSize }).then(
      (result) => {
        if (!current) return;
        setLoading(false);
        if (result.documents.some((item) => !item.sources?.length)) {
          setError("服务未返回会话范围的固定文档。");
          return;
        }
        setListing(result);
      },
      (error) => {
        if (!current) return;
        setLoading(false);
        setError(errorMessage(error, "无法读取此会话的固定文档。"));
      },
    );
    return () => {
      current = false;
    };
  }, [open, read, request]);
  return (
    <div className="knowledge-pinned-picker">
      <IconButton
        className="composer-icon"
        label="引用已固定知识"
        icon={<BookOpen />}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <section aria-label="此会话可引用的固定知识">
          <div role="search" aria-label="搜索固定知识">
            <Label htmlFor={searchId}>搜索固定知识</Label>
            <Input
              id={searchId}
              type="search"
              maxLength={200}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                setRequest({ query: search.trim(), offset: 0 });
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setRequest({ query: search.trim(), offset: 0 })}
            >
              搜索
            </Button>
          </div>
          {loading && <p role="status">正在读取固定文档…</p>}
          {error && <p role="alert">{error}</p>}
          {listing?.documents.length === 0 && <p role="status">此会话没有匹配的固定文档。</p>}
          {!!listing?.documents.length && (
            <ul>
              {listing.documents.map((document) => (
                <li key={document.id}>
                  <button
                    type="button"
                    className="knowledge-document-link"
                    onClick={() => {
                      if (add(`${document.id}.md`)) setOpen(false);
                      else setError("未能添加引用，请核对当前草稿的引用数量。");
                    }}
                  >
                    <strong>{document.title}</strong>
                    <span>{document.sources!.map((source) => sourceNames[source]).join(" · ")}</span>
                    <span>{document.id}.md</span>
                    {request.query && document.excerpt && <span>{document.excerpt}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {(request.offset > 0 || listing?.hasMore) && (
            <div className="knowledge-view-actions">
              <Button
                type="button"
                variant="outline"

                size="sm"
                disabled={loading || !request.offset}
                onClick={() => setRequest({ ...request, offset: Math.max(0, request.offset - pageSize) })}
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"

                size="sm"
                disabled={loading || !listing?.hasMore}
                onClick={() => setRequest({ ...request, offset: request.offset + pageSize })}
              >
                下一页
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
