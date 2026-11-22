import { ExecutionOptionsPopover } from "../execution-preferences/popover";
import { sameInitialExecutionPreferences } from "@cwb/runtime-core";
import { useWorkbenchClients } from "../../clients-context";
import { errorMessage } from "../../client";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import type { RuntimeSnapshot } from "@cwb/desktop-contracts";
import type { WorkbenchPreferences } from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { Label } from "../../components/ui/label";
import { QuickConversationClient, type QuickCreated } from "./client";
export function QuickConversation({
  client,
  draftKey,
  snapshot,
  ready,
  onCreated,
  onCancel,
  onConfigure,
  onReloadDefaults,
  preparePresentation,
  active = true,
}: {
  client: QuickConversationClient;
  active?: boolean;
  preparePresentation?: () => Promise<() => void>;
  draftKey: string;
  snapshot?: RuntimeSnapshot;
  ready: boolean;
  onCreated: QuickCreated;
  onCancel: () => void;
  onConfigure: (id: string) => void;
  onReloadDefaults: () => Promise<WorkbenchPreferences | undefined>;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.drafts.get(draftKey),
    prefix = useId();
  const [binding, setBinding] = useState<{ agentId: string; configurationId: string | null }>();
  const [bindingError, setBindingError] = useState<string>();
  const [bindingRead, setBindingRead] = useState(0);
  const bridge = client.bridge;
  useEffect(() => {
    let current = true;
    setBinding(undefined);
    setBindingError(undefined);
    if (ready && draft?.agentId)
      void bridge.agentEngineConfiguration(draft.agentId).then(
        (value) => {
          if (current) setBinding(value);
        },
        (error) => {
          if (current) setBindingError(errorMessage(error, "无法核对 Agent 的引擎配置，请重新核对。"));
        },
      );
    return () => {
      current = false;
    };
  }, [bridge, ready, draft?.agentId, bindingRead]);
  useEffect(() => {
    if (draft?.receipt) onCreated(draft.receipt.conversation);
  }, [draft?.receipt]);
  if (!draft) return null;
  const agent = snapshot?.agents.find((value) => value.id === draft.agentId),
    configured = binding?.agentId === agent?.id && !!binding?.configurationId;
  const available = snapshot?.engines.some((engine) => engine.id === agent?.engine && engine.available);
  const locked = draft.busy || !!draft.pending;
  return (
    <section className="creation-pane">
      <h1>新会话</h1>
      <p className="muted">
        直接发送第一条消息。Agent 创建会话后固定，工作目录已准备好；首轮回复后会独立总结名称，手动修改后不再覆盖。
      </p>
      {bindingError && (
        <div role="alert" className="form-error">
          {bindingError}
          <Button
            type="button"
            variant="outline"
            disabled={!ready}
            onClick={() => setBindingRead((value) => value + 1)}
          >
            重新核对 Agent 配置
          </Button>
        </div>
      )}
      <form
        aria-label="开始新会话"
        onSubmit={(event) => {
          event.preventDefault();
          if (configured && available) void client.submit(draftKey, agent?.engine);
        }}
      >
        <div className="field">
          <Label htmlFor={`${prefix}-message`}>第一条消息</Label>
          <Textarea
            id={`${prefix}-message`}
            name="message"
            required
            autoFocus
            value={draft.text}
            maxLength={1_000_000}
            onChange={(event) => client.change(draftKey, { text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              event.preventDefault();
              if (ready && configured && available && !locked) void client.submit(draftKey, agent?.engine);
            }}
          />
        </div>
        <details>
          <summary>Agent 和工作目录</summary>
          <div className="field">
            <Label htmlFor={`${prefix}-agent`}>Agent</Label>
            <select
              id={`${prefix}-agent`}
              name="agent"
              required
              value={draft.agentId}
              disabled={locked}
              onChange={(event) => client.change(draftKey, { agentId: event.target.value })}
            >
              <option value="">选择 Agent</option>
              {snapshot?.agents.map((value) => (
                <option key={value.id} value={value.id}>
                  {value.name ?? value.id} · {value.engine}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <Label htmlFor={`${prefix}-cwd`}>工作目录</Label>
            <Input id={`${prefix}-cwd`} readOnly value={draft.cwd ?? draft.defaultCwd} />
            <Button
              type="button"
              variant="outline"
              disabled={!ready || locked || draft.picking}
              onClick={() => void client.chooseDirectory(draftKey)}
            >
              选择其他工作目录
            </Button>
            {!draft.projectId && (
              <Button
                type="button"
                variant="ghost"
                disabled={!ready || locked}
                onClick={() =>
                  void onReloadDefaults().then((value) => {
                    if (value) client.defaults(draftKey, value);
                  })
                }
              >
                重新采用默认目录
              </Button>
            )}
          </div>
        </details>
        <p>
          {agent?.name ?? agent?.id ?? "未选择 Agent"} · {draft.cwd ?? draft.defaultCwd}
        </p>
        {!configured && (
          <p role="status">
            {bindingError
              ? "Agent 配置核对失败，暂时不能发送。"
              : binding
                ? "请先为此 Agent 选择引擎配置。"
                : "正在核对 Agent 配置。"}
            {agent && (
              <Button type="button" variant="outline" onClick={() => onConfigure(agent.id)}>
                配置此 Agent
              </Button>
            )}
          </p>
        )}
        {agent && !available && <p role="status">此 Agent 的引擎当前不可用。</p>}
        {draft.error && (
          <p role="alert" className="form-error">
            {draft.error}
          </p>
        )}
        {draft.pending && !draft.busy && (
          <div>
            <p>原首消息待核对：{draft.pending.input}</p>
            <Button type="button" variant="outline" disabled={!ready} onClick={() => void client.check(draftKey)}>
              只读核对原首消息
            </Button>
            <Button type="button" variant="ghost" onClick={() => client.abandon(draftKey)}>
              放弃此首消息并开始新草稿（不撤销原提交）
            </Button>
          </div>
        )}
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onCancel}>
            返回
          </Button>
          {preparePresentation && agent && (
            <ExecutionOptionsPopover
              active={active}
              engine={agent.engine}
              candidate={
                draft.candidateExecutionPreferences ??
                draft.initialExecutionPreferences ?? { model: null, reasoningEffort: null }
              }
              status={
                sameInitialExecutionPreferences(draft.candidateExecutionPreferences, draft.initialExecutionPreferences)
                  ? "首发设置已准备；发送时一并创建。"
                  : "候选尚未应用于首发。"
              }
              disabled={locked || !ready}
              canApply={!locked && ready}
              error={draft.error}
              preparePresentation={preparePresentation}
              onChange={(patch) => client.changeInitialCandidate(draftKey, patch)}
              onApply={() => client.applyInitial(draftKey, agent.engine)}
              details={<p>首次发送前可选择 Agent；创建后 Agent 与引擎固定。</p>}
            />
          )}
          <Button type="submit" disabled={!ready || locked || draft.picking || !configured || !available}>
            {draft.busy ? "正在提交…" : "发送并开始会话"}
          </Button>
        </div>
      </form>
      {[...state.drafts.values()]
        .filter((value) => value.originKey === draftKey)
        .map((old) => (
          <details key={old.key}>
            <summary>已放弃的首消息（仍可核对）</summary>
            <p>
              原请求 {old.id}：{old.pending?.input ?? old.receipt?.intent.input}
            </p>
            {old.error && <p role="alert">{old.error}</p>}
            {old.receipt ? (
              <Button type="button" variant="outline" onClick={() => onCreated(old.receipt!.conversation)}>
                打开原会话
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled={!ready || old.busy}
                onClick={() => void client.check(old.key)}
              >
                只读核对已放弃的首消息
              </Button>
            )}
          </details>
        ))}
    </section>
  );
}

/** Production entry; the underlying view remains independently testable. */
export function ConnectedQuickConversation(
  props: Omit<import("react").ComponentProps<typeof QuickConversation>, "client">,
) {
  const { quickClient, browserClient } = useWorkbenchClients();
  return (
    <QuickConversation {...props} client={quickClient} preparePresentation={() => browserClient.coverPresentation()} />
  );
}
