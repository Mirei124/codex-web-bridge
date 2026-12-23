import { useId, useState } from "react";
import { sameKnowledgePins, type KnowledgePins, type KnowledgePinSelection } from "@cwb/runtime-core";
import { Checkbox } from "../../components/ui/checkbox";
import { Label } from "../../components/ui/label";
import { FieldDescription } from "../../components/ui/field-description";
import {
  Confirmation,
  ConfirmationActions,
  ConfirmationDisclosure,
  ConfirmationSummary,
} from "../../components/ui/confirmation";
import { Button } from "../../components/ui/button";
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
  const prefix = useId();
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
    <ConfirmationDisclosure>
      <ConfirmationSummary>固定到项目、Agent 或设备全局</ConfirmationSummary>
      <Confirmation>
        <form
          className="grid min-w-0 grid-cols-1 gap-3"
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
          <fieldset className="relative grid min-w-0 grid-cols-1 gap-2" disabled={!ready || busy}>
            <legend>项目</legend>
            {targets.projects.map((project, index) => (
              <div key={project.id} className="relative flex min-w-0 items-center gap-2">
                <Checkbox
                  id={`${prefix}-project-${index}`}
                  checked={selection.projectIds.includes(project.id)}
                  disabled={!ready || busy}
                  onCheckedChange={(checked) => toggle("projectIds", project.id, checked === true)}
                />
                <Label htmlFor={`${prefix}-project-${index}`} className="min-w-0 wrap-anywhere">
                  {project.name}
                </Label>
              </div>
            ))}
            {!targets.projects.length && <p>此设备暂无项目。</p>}
          </fieldset>
          <fieldset className="relative grid min-w-0 grid-cols-1 gap-2" disabled={!ready || busy}>
            <legend>Agent</legend>
            {targets.agents.map((agent, index) => (
              <div key={agent.id} className="relative flex min-w-0 items-center gap-2">
                <Checkbox
                  id={`${prefix}-agent-${index}`}
                  checked={selection.agentIds.includes(agent.id)}
                  disabled={!ready || busy}
                  onCheckedChange={(checked) => toggle("agentIds", agent.id, checked === true)}
                />
                <Label htmlFor={`${prefix}-agent-${index}`} className="min-w-0 wrap-anywhere">
                  {agent.name ?? agent.id}
                </Label>
              </div>
            ))}
            {!targets.agents.length && <p>此设备暂无 Agent。</p>}
          </fieldset>
          <div className="relative flex items-center gap-2">
            <Checkbox
              id={prefix + "-global"}
              checked={selection.global}
              disabled={!ready || busy}
              onCheckedChange={(checked) => change({ global: checked === true })}
            />
            <Label htmlFor={prefix + "-global"}>设备全局</Label>
          </div>
          <ConfirmationActions>
            <Button
              type="submit"
              size="sm"
              disabled={!ready || busy || review || outdated || sameKnowledgePins(selection, pins)}
            >
              保存固定范围
            </Button>
            {(review || outdated) && (
              <Button
                type="button"
                size="sm"
                variant="outline"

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
          </ConfirmationActions>
          {outdated && <FieldDescription role="status">固定范围已变化，请重新读取后编辑。</FieldDescription>}
          {message && <FieldDescription role="status">{message}</FieldDescription>}
        </form>
      </Confirmation>
    </ConfirmationDisclosure>
  );
}
