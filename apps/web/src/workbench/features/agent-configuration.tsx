import { useEffect, useRef, useState } from "react";
import type { AgentDocuments, DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, AgentDocument, AgentDocumentField } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { engineName } from "./engine-label";
import { errorMessage } from "../client";
import { useAction } from "../use-workbench";

export type AgentDrafts = Map<string, { baseline: AgentDocument; draft: string; latest?: AgentDocument }>;

export function AgentConfiguration({
  bridge,
  agent,
  drafts,
  connection,
}: {
  bridge: DesktopBridge;
  agent: Agent;
  drafts: AgentDrafts;
  connection?: React.ReactNode;
}) {
  const [documents, setDocuments] = useState<AgentDocuments>();
  const [error, setError] = useState<string>();
  const generation = useRef(0);
  const reload = async () => {
    const current = ++generation.current;
    try {
      const value = await bridge.agentDocuments(agent.id);
      if (current === generation.current) {
        setDocuments(value);
        setError(undefined);
      }
    } catch (failure) {
      if (current === generation.current) setError(errorMessage(failure, "无法读取 Agent 配置"));
    }
  };
  useEffect(() => {
    void reload();
    const focused = () => void reload();
    window.addEventListener("focus", focused);
    return () => {
      generation.current++;
      window.removeEventListener("focus", focused);
    };
  }, [bridge, agent.id]);
  return (
    <section className="agent-configuration">
      <header className="workspace-header">
        <div>
          <h1>{agent.name ?? "Agent"} 的配置</h1>
          <p>{engineName(agent.engine)} · 引擎固定</p>
        </div>
        <Button type="button" variant="outline" onClick={() => void reload()}>
          读取最新文件
        </Button>
      </header>
      <div className="agent-configuration-content">
        {connection}
        <p className="muted">文件独立保存在这个 Agent 下，切换工作目录不会搬动。外部修改会在重新读取时显示。</p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {!documents && !error && <p role="status">正在读取配置…</p>}
        {documents?.writes.some((item) => item.state === "pending" || item.state === "conflict") && (
          <p role="status">有未确认或冲突的保存记录，请比较最新文件内容后继续。</p>
        )}
        {documents &&
          (["prompt", "memory"] as const).map((field) => (
            <DocumentEditor
              key={field}
              bridge={bridge}
              agentId={agent.id}
              drafts={drafts}
              path={documents.paths[field]}
              document={documents[field]}
              onReload={() => void reload()}
            />
          ))}
      </div>
    </section>
  );
}
function DocumentEditor({
  bridge,
  agentId,
  document,
  onReload,
  drafts,
  path,
}: {
  bridge: DesktopBridge;
  agentId: string;
  document: AgentDocument;
  onReload: () => void;
  drafts: AgentDrafts;
  path: string;
}) {
  const key = `${agentId}:${document.field}`;
  const previous = drafts.get(key);
  const [baseline, setBaseline] = useState(previous?.baseline ?? document);
  const [draft, setDraft] = useState(previous?.draft ?? document.text);
  const [latest, setLatest] = useState<AgentDocument | undefined>(previous?.latest);
  useEffect(() => {
    drafts.set(key, { baseline, draft, latest });
  }, [baseline, draft, latest]);
  const [saved, setSaved] = useState(false);
  const action = useAction();
  const field: AgentDocumentField = document.field;
  const label = field === "prompt" ? "提示词" : "Memory";
  useEffect(() => {
    if (document.hash === baseline.hash) return;
    // Re-reading never discards an unsaved local draft.
    if (draft === baseline.text) {
      setBaseline(document);
      setDraft(document.text);
      setLatest(undefined);
    } else setLatest(document);
  }, [document]);
  return (
    <form
      className="agent-document-editor"
      aria-label={`${label}编辑`}
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(false);
        void action.run(async () => {
          const submitted = draft;
          try {
            const value = await bridge.saveAgentDocument({
              agentId,
              field,
              expectedHash: baseline.hash,
              text: submitted,
            });
            if (!action.isMounted()) return;
            setBaseline(value);
            setDraft((current) => (current === submitted ? value.text : current));
            setLatest(undefined);
            setSaved(true);
          } catch (failure) {
            onReload();
            throw failure;
          }
        });
      }}
    >
      <Label htmlFor={`agent-${field}`}>{label}</Label>
      <p className="agent-document-path">{path}</p>
      <p id={`agent-${field}-hint`} className="muted">
        {field === "prompt"
          ? "仅在新建会话时生效；已有会话继续使用创建时的提示词。"
          : "仅编辑保存，不会自动加入模型上下文。"}
      </p>
      <Textarea
        id={`agent-${field}`}
        name={field}
        value={draft}
        onChange={(event) => {
          setDraft(event.target.value);
          setSaved(false);
        }}
        aria-describedby={`agent-${field}-hint`}
        maxLength={1_000_000}
        rows={field === "prompt" ? 8 : 6}
      />
      {latest && (
        <div className="agent-file-conflict">
          <p role="status">文件已变化，草稿已保留。请先比较最新内容。</p>
          <Label htmlFor={`latest-${field}`}>文件中的最新{label}</Label>
          <Textarea id={`latest-${field}`} value={latest.text} readOnly rows={5} />
          <div className="agent-document-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setBaseline(latest);
                setDraft(latest.text);
                setLatest(undefined);
              }}
            >
              使用文件内容
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setBaseline(latest);
                setLatest(undefined);
              }}
            >
              已比较，保留草稿
            </Button>
          </div>
        </div>
      )}
      {action.error && (
        <p role="alert" className="form-error">
          {action.error}
        </p>
      )}
      <div className="agent-document-actions">
        <span role="status">{saved ? "已保存" : draft !== baseline.text ? "有未保存的修改" : ""}</span>
        <Button type="submit" disabled={action.busy || !!latest || draft === baseline.text}>
          {action.busy ? "正在保存…" : `保存${label}`}
        </Button>
      </div>
    </form>
  );
}
