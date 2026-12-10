import { useState } from "react";
import { sameKnowledgePins, type KnowledgePins, type KnowledgePinSelection } from "@cwb/runtime-core";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { errorMessage } from "../../client";
import type { KnowledgeClient } from "./client";

export interface KnowledgePinTargets {
  projects: readonly { id: string; name: string }[];
  agents: readonly { id: string; name?: string }[];
}

export function KnowledgePinControls({
  documentId,
  pins,
  targets,
  client,
  ready,
}: {
  documentId: string;
  pins: KnowledgePins;
  targets: KnowledgePinTargets;
  client: KnowledgeClient;
  ready: boolean;
}) {
  const [editing, setEditing] = useState<{ revision: number; selection: KnowledgePinSelection }>();
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [message, setMessage] = useState<string>();
  const selection = editing?.selection ?? pins;
  const revision = editing?.revision ?? pins.revision;
  const change = (patch: Partial<KnowledgePinSelection>) => {
    setMessage(undefined);
    setEditing({
      revision,
      selection: {
        agentIds: selection.agentIds,
        projectIds: selection.projectIds,
        global: selection.global,
        ...patch,
      },
    });
  };
  const toggle = (key: "agentIds" | "projectIds", id: string, checked: boolean) => {
    change({ [key]: checked ? [...selection[key], id] : selection[key].filter((value) => value !== id) });
  };
  const outdated = revision !== pins.revision;
  return (
    <details className="knowledge-pins">
      <summary>固定到项目、Agent 或设备全局</summary>
      <form
        aria-label="固定知识库文档"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!ready || busy || review || outdated || sameKnowledgePins(selection, pins)) return;
          setBusy(true);
          setMessage(undefined);
          try {
            const { projectIds, agentIds, global } = selection;
            await client.savePins({ id: documentId, expectedRevision: revision, projectIds, agentIds, global });
            setEditing(undefined);
            setMessage("固定范围已保存。");
          } catch (error) {
            setReview(true);
            setMessage(errorMessage(error, "固定结果待核对，请读取当前范围。"));
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={!ready || busy}>
          <legend>项目</legend>
          {targets.projects.map((project) => (
            <label key={project.id}>
              <input
                type="checkbox"
                checked={selection.projectIds.includes(project.id)}
                onChange={(event) => toggle("projectIds", project.id, event.target.checked)}
              />
              {project.name}
            </label>
          ))}
          {!targets.projects.length && <p>此设备暂无项目。</p>}
        </fieldset>
        <fieldset disabled={!ready || busy}>
          <legend>Agent</legend>
          {targets.agents.map((agent) => (
            <label key={agent.id}>
              <input
                type="checkbox"
                checked={selection.agentIds.includes(agent.id)}
                onChange={(event) => toggle("agentIds", agent.id, event.target.checked)}
              />
              {agent.name ?? agent.id}
            </label>
          ))}
          {!targets.agents.length && <p>此设备暂无 Agent。</p>}
        </fieldset>
        <label>
          <input
            type="checkbox"
            checked={selection.global}
            disabled={!ready || busy}
            onChange={(event) => change({ global: event.target.checked })}
          />
          设备全局
        </label>
        <div className="knowledge-view-actions">
          <Button
            htmlType="submit"
            size="small"
            disabled={!ready || busy || review || outdated || sameKnowledgePins(selection, pins)}
          >
            保存固定范围
          </Button>
          {(review || outdated) && (
            <Button
              htmlType="button"
              size="small"
              theme="outline"
              type="tertiary"
              disabled={!ready || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await client.readPins(documentId);
                  setEditing(undefined);
                  setReview(false);
                  setMessage("已重新读取固定范围。");
                } catch (error) {
                  setMessage(errorMessage(error, "读取未完成。"));
                } finally {
                  setBusy(false);
                }
              }}
            >
              重新读取固定范围
            </Button>
          )}
        </div>
        {outdated && <p role="status">固定范围已变化，请重新读取后编辑。</p>}
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  );
}
