import { useRef, useState } from "react";
import type { KnowledgeDocument } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import "./knowledge.css";
import { MarkdownContent } from "../../components/markdown-content";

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
    <div className="knowledge-message-references" role="group" aria-label="消息的知识库引用">
      <ul>
        {paths.map((path) => (
          <li key={path}>
            <Button
              htmlType="button"
              size="small"
              theme="outline"
              type="tertiary"
              disabled={!read}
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
              打开知识库引用 · {path}
            </Button>
          </li>
        ))}
      </ul>
      {current && read && (
        <section aria-label={`知识库引用 · ${current.path}`}>
          <Button htmlType="button" size="small" theme="borderless" type="tertiary" onClick={close}>
            关闭知识库引用
          </Button>
          {current.document ? (
            <MarkdownContent text={current.document.text} headingOffset={2} links={false} />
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
