import { useEffect, useId, useRef, useState } from "react";
import type { KnowledgeList, KnowledgeListInput, KnowledgePinSource } from "@cwb/runtime-core";
import { BookOpen } from "lucide-react";
import { IconButton } from "../../components/ui/icon-button";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
import { ComposerFloating } from "../../components/composer-floating";
import { usePresentationMenu } from "../../components/use-presentation-menu";
import { FloatingPanelBody } from "../../components/ui/floating-panel";
import { TruncatedButton } from "../../components/ui/truncated-button";

export type ReadPinnedKnowledge = (
  query: Pick<KnowledgeListInput, "query" | "offset" | "limit">,
) => Promise<KnowledgeList>;
const pageSize = 20;
const sourceNames: Record<KnowledgePinSource, string> = {
  project: "当前项目",
  agent: "当前 Agent",
  global: "设备全局",
};

export function PinnedKnowledgePicker({
  read,
  add,
  preparePresentation,
  active = true,
}: {
  read: ReadPinnedKnowledge;
  add(path: string): boolean;
  preparePresentation?: () => Promise<() => void>;
  active?: boolean;
}) {
  const searchId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = usePresentationMenu({ preparePresentation, active, failureMessage: "无法确认网页隐藏，请重试引用。" });
  const { open } = menu;
  const close = (restore: boolean) => {
    menu.close();
    if (restore) trigger.current?.focus({ preventScroll: true });
  };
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
        ref={trigger}
        size="icon-sm"
        tooltip
        label="引用已固定知识"
        icon={<BookOpen />}
        aria-expanded={open}
        disabled={menu.opening}
        onClick={() => void menu.changeOpen(!open)}
      />
      {menu.error && <span role="alert">{menu.error}</span>}
      {open && trigger.current && (
        <ComposerFloating anchor={trigger.current} close={close} focusOnOpen heightLimit={380}>
          <FloatingPanelBody asChild>
            <section
              aria-label="此会话可引用的固定知识"
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
                  return;
                event.preventDefault();
                close(true);
              }}
            >
              <div role="search" aria-label="搜索固定知识" className="flex shrink-0 flex-wrap items-center gap-2">
                <Label htmlFor={searchId}>搜索固定知识</Label>
                <Input
                  id={searchId}
                  type="search"
                  className="flex-1 min-w-0"
                  maxLength={200}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
                      return;
                    event.preventDefault();
                    event.stopPropagation();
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
                <ul className="min-h-0 overflow-y-auto">
                  {listing.documents.map((document) => {
                    const sources = document.sources!.map((source) => sourceNames[source]).join(" · ");
                    const excerpt = request.query && document.excerpt;
                    const description = [document.title, sources, `${document.id}.md`, excerpt]
                      .filter(Boolean)
                      .join("\n");
                    return (
                      <li key={document.id}>
                        <TruncatedButton
                          description={description}
                          onClick={() => {
                            if (add(`${document.id}.md`)) close(true);
                            else setError("未能添加引用，请核对当前草稿的引用数量。");
                          }}
                        >
                          <strong>{document.title}</strong>
                          {" · "}
                          <span>{sources}</span>
                          {" · "}
                          <span>{document.id}.md</span>
                          {excerpt && (
                            <>
                              {" · "}
                              <span>{excerpt}</span>
                            </>
                          )}
                        </TruncatedButton>
                      </li>
                    );
                  })}
                </ul>
              )}
              {(request.offset > 0 || listing?.hasMore) && (
                <div className="flex shrink-0 flex-wrap gap-2">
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
          </FloatingPanelBody>
        </ComposerFloating>
      )}
    </div>
  );
}
