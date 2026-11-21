import { useWorkbenchClients } from "../clients-context";
import { useEffect, useSyncExternalStore } from "react";
import { MarkdownContent } from "../components/markdown-content";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { KnowledgeClient, type KnowledgeDraft } from "./knowledge/client";
export function KnowledgePage({
  client,
  ready,
  onServiceCheck,
  deviceLabel,
  headingLevel = 1,
}: {
  deviceLabel?: string;
  headingLevel?: 1 | 2;
  client: KnowledgeClient;
  ready: boolean;
  onServiceCheck: () => void;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2",
    Subheading = headingLevel === 1 ? "h2" : "h3";
  const state = useSyncExternalStore(client.subscribe, client.getState);
  useEffect(() => {
    if (!ready) return;
    const stop = client.start();
    const focus = () => void client.refresh();
    window.addEventListener("focus", focus);
    return () => {
      window.removeEventListener("focus", focus);
      stop();
    };
  }, [client, ready]);
  const draft = state.selectedId ? state.drafts.get(state.selectedId) : undefined;
  const pendingDrafts = [...state.drafts.values()].filter(
    (item) => !item.base && !state.listing?.documents.some((document) => document.id === item.id),
  );
  return (
    <section className="knowledge-page">
      <header className="workspace-header">
        <div>
          <Heading>{deviceLabel ? `${deviceLabel}的知识库` : "知识库"}</Heading>
          <p>{deviceLabel ? "此设备独立保存的Markdown文档，不自动同步。" : "当前执行设备的全局知识库"}</p>
        </div>
        <Button type="button" disabled={!ready} onClick={() => client.createDraft()}>
          新建文档
        </Button>
      </header>
      <div className="knowledge-layout">
        <aside className="knowledge-library" aria-label="知识库文档列表">
          <search>
            <form
              className="knowledge-search"
              aria-label="搜索知识库"
              onSubmit={(event) => {
                event.preventDefault();
                client.search();
              }}
            >
              <Label htmlFor="knowledge-query">关键词</Label>
              <Input
                type="search"
                id="knowledge-query"
                name="query"
                maxLength={200}
                value={state.searchDraft}
                onChange={(event) => client.setSearchDraft(event.target.value)}
                placeholder="搜索标题和正文"
              />
              <Button type="submit" variant="outline" size="sm" disabled={!ready}>
                搜索
              </Button>
            </form>
          </search>
          <p className="field-hint">字面匹配标题和正文，忽略英文大小写。</p>
          <div className="knowledge-list-heading">
            <h2>文档</h2>
            <Button type="button" variant="ghost" size="sm" disabled={!ready} onClick={() => void client.refresh()}>
              重新读取
            </Button>
          </div>
          <p role="status" className="field-hint">
            {state.loadingList
              ? "正在读取文档…"
              : state.listing
                ? `${state.listing.matched} 篇匹配，共 ${state.listing.total} 篇可读文档`
                : ready
                  ? "准备读取知识库"
                  : "连接服务后可读取知识库"}
          </p>
          {state.error && (
            <p role="alert" className="form-error">
              {state.error}
            </p>
          )}
          <ul className="knowledge-documents">
            {pendingDrafts.map((item) => (
              <li key={item.id}>
                <Button
                  type="button"
                  variant={state.selectedId === item.id ? "secondary" : "ghost"}
                  onClick={() => client.select(item.id)}
                >
                  {item.text.trim().split("\n")[0].replace(/^#\s+/, "").slice(0, 60) || "新文档"} · 未创建
                </Button>
              </li>
            ))}
            {state.listing?.documents.map((document) => {
              const cached = state.drafts.get(document.id),
                dirty = cached?.base && cached.text !== cached.base.text;
              return (
                <li key={document.id}>
                  <button
                    type="button"
                    className={`knowledge-document-link ${state.selectedId === document.id ? "selected" : ""}`}
                    onClick={() => client.select(document.id)}
                  >
                    <strong>{document.title}</strong>
                    {dirty && <span className="knowledge-unsaved">未保存</span>}
                    <span>{document.excerpt || "空白文档"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {state.listing?.matched === 0 && !state.loadingList && (
            <p className="field-hint">{state.query ? "没有匹配的文档。" : "还没有可读文档，可以新建一篇。"}</p>
          )}
          {state.listing && (state.offset > 0 || state.listing.hasMore) && (
            <div className="knowledge-pagination">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!ready || state.offset === 0 || state.loadingList}
                onClick={() => client.page(state.offset - 20)}
              >
                上一页
              </Button>
              <span>{Math.floor(state.offset / 20) + 1}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!ready || !state.listing.hasMore || state.loadingList}
                onClick={() => client.page(state.offset + 20)}
              >
                下一页
              </Button>
            </div>
          )}
          {!!state.listing?.diagnostics.length && (
            <details className="knowledge-diagnostics">
              <summary>{state.listing.diagnostics.length} 项文件诊断</summary>
              <p className="field-hint">不可读文档不参与搜索，其他文档仍可使用。</p>
              <ul>
                {state.listing.diagnostics.map((item, index) => (
                  <li key={`${item.name}-${index}`}>
                    <strong>{item.name}</strong>
                    <p>{item.error}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </aside>
        <div className="knowledge-document-pane">
          {state.documentError && (
            <p role="alert" className="form-error">
              {state.documentError}
            </p>
          )}
          {state.loadingDocument && !draft ? (
            <p role="status">正在读取内容…</p>
          ) : draft ? (
            <KnowledgeEditor
              key={draft.id}
              client={client}
              draft={draft}
              ready={ready}
              headingLevel={headingLevel === 1 ? 2 : 3}
              loading={state.loadingDocument}
              onServiceCheck={onServiceCheck}
            />
          ) : (
            <div className="knowledge-empty">
              <Subheading>选择一篇文档</Subheading>
              <p>选择文档浏览，或新建 Markdown 文档开始记录。</p>
              <p className="muted">不自动加入 Agent 上下文，也不自动同步。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
function KnowledgeEditor({
  client,
  draft,
  ready,
  loading,
  onServiceCheck,
  headingLevel = 2,
}: {
  client: KnowledgeClient;
  headingLevel?: 2 | 3;
  draft: KnowledgeDraft;
  ready: boolean;
  loading: boolean;
  onServiceCheck: () => void;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const dirty = !draft.base || draft.text !== draft.base.text;
  return (
    <section className="knowledge-editor">
      <header className="knowledge-editor-header">
        <div>
          <Heading>{draft.base?.title ?? "新文档"}</Heading>
          <span className="field-hint">
            {draft.saving ? "正在保存…" : dirty ? (draft.base ? "有未保存的修改" : "尚未创建") : "已保存到当前设备"}
          </span>
        </div>
        <div className="knowledge-view-actions">
          <Button
            type="button"
            variant={draft.mode === "read" ? "secondary" : "ghost"}
            aria-pressed={draft.mode === "read"}
            onClick={() => client.mode("read")}
          >
            浏览
          </Button>
          <Button
            type="button"
            variant={draft.mode === "edit" ? "secondary" : "ghost"}
            aria-pressed={draft.mode === "edit"}
            onClick={() => client.mode("edit")}
          >
            编辑
          </Button>
        </div>
      </header>
      {draft.base && (
        <p className="knowledge-source">
          来源：<span>{draft.base.path}</span>
        </p>
      )}
      {loading && (
        <p role="status" className="field-hint">
          正在核对最新文件…
        </p>
      )}
      {draft.error && (
        <p role="alert" className="form-error">
          {draft.error}
        </p>
      )}
      {draft.notice && (
        <p role="status" className="field-hint">
          {draft.notice}
        </p>
      )}
      {draft.submitted && (
        <div className="knowledge-conflict" role="status">
          <p>原提交结果未确认。当前草稿已保留，核对前不会重复提交。</p>
          <Button
            type="button"
            variant="outline"
            disabled={!ready || loading || draft.saving}
            onClick={() => void client.reconcile()}
          >
            只读核对原文档
          </Button>
          <Button type="button" variant="ghost" disabled={draft.saving} onClick={() => client.abandonUnknown()}>
            放弃此编辑（不撤销原提交）
          </Button>
        </div>
      )}
      {draft.latest && (
        <div className="knowledge-conflict">
          <p role="status">文件已变化，草稿已保留。请比较后选择保存基线。</p>
          <Label htmlFor="knowledge-latest">文件中的最新内容</Label>
          <Textarea id="knowledge-latest" value={draft.latest.text} readOnly rows={6} />
          <div className="knowledge-view-actions">
            <Button type="button" variant="outline" onClick={() => client.useLatest(false)}>
              使用文件内容
            </Button>
            <Button type="button" variant="outline" onClick={() => client.useLatest(true)}>
              已比较，保留草稿
            </Button>
          </div>
        </div>
      )}
      {draft.mode === "read" ? (
        <div className="knowledge-preview" role="region" aria-label="文档预览">
          <MarkdownContent text={draft.text} headingOffset={headingLevel - 1} links={false} />
        </div>
      ) : (
        <form
          className="knowledge-edit-form"
          aria-label="编辑知识库文档"
          onSubmit={(event) => {
            event.preventDefault();
            void client.save().finally(onServiceCheck);
          }}
        >
          <Label htmlFor="knowledge-markdown">Markdown 内容</Label>
          <Textarea
            id="knowledge-markdown"
            name="text"
            value={draft.text}
            onChange={(event) => client.edit(event.target.value)}
            maxLength={1_000_000}
            rows={18}
            aria-describedby="knowledge-edit-hint"
          />
          <p id="knowledge-edit-hint" className="field-hint">
            标题取正文中的第一个一级标题。保存遇到外部修改时会保留草稿供比较。
          </p>
          <div className="knowledge-save-actions">
            <Button
              type="submit"
              disabled={!ready || draft.saving || !!draft.submitted || !!draft.latest || !dirty || loading}
            >
              {draft.saving ? "正在保存…" : draft.base ? "保存修改" : "创建文档"}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedKnowledgePage(props: Omit<import("react").ComponentProps<typeof KnowledgePage>, "client">) {
  const { knowledgeClient } = useWorkbenchClients();
  return <KnowledgePage {...props} client={knowledgeClient} />;
}
