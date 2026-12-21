import { useRef, useState } from "react";
import type { KnowledgeDocument } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { MessageMarkdown } from "../../components/ui/message-markdown";
import {
  Attachment,
  AttachmentGroup,
  AttachmentContent,
  AttachmentTitle,
  AttachmentActions,
} from "../../components/ui/attachment";

export type ReadKnowledgeReference = (path: string) => Promise<KnowledgeDocument>;

export function HistoricalKnowledgeReferences({
  paths,
  read,
}: {
  paths: readonly string[];
  read?: ReadKnowledgeReference;
}) {
  const request = useRef(0);
  const [current, select] = useState<{ path: string; document?: KnowledgeDocument; error?: boolean }>();
  if (!paths.length) return null;
  const close = () => {
    request.current++;
    select(undefined);
  };
  return (
    <div className="max-w-full min-w-0" role="group" aria-label="消息的知识库引用">
      <AttachmentGroup asChild className="flex-wrap justify-end">
        <ul>
          {paths.map((path) => (
            <Attachment asChild key={path}>
              <li>
                <AttachmentContent>
                  <AttachmentTitle>{path}</AttachmentTitle>
                </AttachmentContent>
                <AttachmentActions>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"

                    disabled={!read}
                    aria-label={`打开知识库引用 · ${path}`}
                    onClick={() => {
                      const id = ++request.current;
                      select({ path });
                      void read?.(path).then(
                        (document) => {
                          if (request.current === id)
                            select(document.id + ".md" === path ? { path, document } : { path, error: true });
                        },
                        () => {
                          if (request.current === id) select({ path, error: true });
                        },
                      );
                    }}
                  >
                    打开知识库引用
                  </Button>
                </AttachmentActions>
              </li>
            </Attachment>
          ))}
        </ul>
      </AttachmentGroup>
      {current && read && (
        <section aria-label={`知识库引用 · ${current.path}`}>
          <Button type="button" size="sm" variant="ghost" onClick={close}>
            关闭知识库引用
          </Button>
          {current.document ? (
            <MessageMarkdown text={current.document.text} />
          ) : current.error ? (
            <p role="status">当前路径没有可读取的知识库文档。</p>
          ) : (
            <p role="status">正在读取最新已保存内容…</p>
          )}
        </section>
      )}
    </div>
  );
}
