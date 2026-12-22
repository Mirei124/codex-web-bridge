import { Field } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { PanelHeader } from "../../components/ui/panel";
import { FormError } from "../../components/ui/status";
import { NativeSelect } from "../../components/ui/native-select";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { Agent } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { AgentDocumentEditor } from "../agent-configuration";
import { AgentDocumentsClient } from "../agent-documents/client";
import { engineName } from "../engine-label";
/** The same per-Agent prompt file and draft authority as the Agent configuration page. */
export function AgentPromptLibrary({
  active,
  client,
  agents,
  ready,
  headingLevel = 2,
}: {
  active: boolean;
  client: AgentDocumentsClient;
  agents: readonly Agent[];
  ready: boolean;
  headingLevel?: 2 | 3;
}) {
  const prefix = useId(),
    [selected, setSelected] = useState<string>(),
    state = useSyncExternalStore(client.subscribe, client.getState);
  const agent = agents.find((item) => item.id === selected) ?? agents[0],
    Heading = headingLevel === 2 ? "h2" : "h3";
  const documents = agent ? state.documents.get(agent.id) : undefined,
    draft = agent ? client.draft(agent.id, "prompt") : undefined,
    error = agent ? state.errors.get(agent.id) : undefined,
    loading = agent ? state.loading.has(agent.id) : false;
  useEffect(() => {
    if (!ready || !agent || !active) return;
    const id = agent.id;
    void client.load(id);
    const focus = () => void client.load(id);
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, [client, agent?.id, ready, active]);
  return (
    <div hidden={!active}>
      <section className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere">
        <PanelHeader>
          <Heading>Agent 启动提示词</Heading>
        </PanelHeader>
        <FieldDescription>
          集中编辑各 Agent 自己的 prompt.md。与 Agent 配置页共用同一文件和草稿；切换工作目录不搬动，新建会话时生效。
        </FieldDescription>
        {!agents.length ? (
          <p>先创建 Agent，再编辑它的启动提示词。</p>
        ) : (
          <>
            <Field>
              <Label htmlFor={`${prefix}-agent`}>提示词所属 Agent</Label>
              <NativeSelect
                id={`${prefix}-agent`}
                name="promptAgent"
                value={agent?.id ?? ""}
                onChange={(event) => setSelected(event.target.value)}
              >
                {agents.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name ?? item.id} · {engineName(item.engine)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Button
              className="justify-self-start"
              type="button"
              variant="outline"
              disabled={!ready || loading || !agent}
              onClick={() => agent && void client.load(agent.id)}
            >
              读取最新提示词
            </Button>
            {!ready && <p role="status">当前设备不可写，已读取的提示词和草稿仍可查看。</p>}
            {error && <FormError>{error}</FormError>}
            {!documents && !error && (
              <FieldDescription role="status">{ready ? "正在读取提示词…" : "尚未读取提示词"}</FieldDescription>
            )}
            {agent && documents && draft && (
              <AgentDocumentEditor
                key={agent.id}
                client={client}
                agentId={agent.id}
                field="prompt"
                draft={draft}
                path={documents.paths.prompt}
                ready={ready}
                loading={loading}
                prefix={prefix}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}
