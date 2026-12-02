import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button";
import { ResourceClient } from "./resources/client";
export function AgentResources({
  client,
  agentId,
  ready,
  onManage,
  headingLevel = 2,
}: {
  headingLevel?: 2 | 3;
  client: ResourceClient;
  agentId: string;
  ready: boolean;
  onManage: () => void;
}) {
  const prefix = useId();
  const [query, setQuery] = useState({ skill: "", mcp: "" });
  const [enabledOnly, setEnabledOnly] = useState(false);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.agents.get(agentId),
    resources = client.summaries(),
    locked = !ready || !draft?.loaded || draft.busy || draft.unknown;
  useEffect(() => {
    const reload = () => {
      if (ready) {
        void client.refresh();
        void client.loadAgent(agentId);
      }
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [client, agentId, ready]);
  return (
    <form
      className="agent-document-editor agent-resource-selection"
      aria-labelledby={`${prefix}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        void client.saveAgent(agentId);
      }}
    >
      <header>
        <Heading id={`${prefix}-title`}>启用资源</Heading>
        <Button type="button" variant="ghost" onClick={onManage}>
          管理资源库
        </Button>
      </header>
      <p className="muted">显式保存后，在这个 Agent 的下一轮生效。正在执行的任务保留原资源版本；不影响其他 Agent。</p>
      {!draft?.loaded && !draft?.error && <p role="status">正在读取启用清单…</p>}
      <fieldset disabled={locked}>
        <legend className="sr-only">此 Agent 的 Skills 与 MCP</legend>
        <label>
          <input type="checkbox" checked={enabledOnly} onChange={(event) => setEnabledOnly(event.target.checked)} />{" "}
          仅看已启用
        </label>
        {(["skill", "mcp"] as const).map((kind) => {
          const name = kind === "skill" ? "Skills" : "MCP";
          const enabled = new Set(draft?.ids);
          const matches = resources
            .filter(
              (item) =>
                item.kind === kind &&
                (!enabledOnly || enabled.has(item.id)) &&
                item.name.toLocaleLowerCase().includes(query[kind].trim().toLocaleLowerCase()),
            )
            .sort((a, b) => Number(enabled.has(b.id)) - Number(enabled.has(a.id)));
          return (
            <section key={kind} aria-label={name}>
              <label htmlFor={`${prefix}-${kind}`}>搜索 {name}</label>
              <input
                id={`${prefix}-${kind}`}
                type="search"
                name={`search-${kind}`}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
                }}
                value={query[kind]}
                onChange={(event) => setQuery((previous) => ({ ...previous, [kind]: event.target.value }))}
              />
              {matches.map((resource) => (
                <label className="agent-resource-option" key={resource.id}>
                  <input
                    type="checkbox"
                    name="resourceIds"
                    value={resource.id}
                    checked={enabled.has(resource.id)}
                    onChange={() => client.toggleAgent(agentId, resource.id)}
                  />
                  <span>
                    <strong>{resource.name}</strong>
                    <small>{resource.kind === "skill" ? "Skill · 原目录引用" : `MCP · ${resource.transport}`}</small>
                  </span>
                </label>
              ))}
              {!matches.length && (
                <p className="muted">{query[kind] || enabledOnly ? "没有符合筛选的资源。" : "资源库尚无登记。"}</p>
              )}
            </section>
          );
        })}
        {draft?.ids
          .filter((id) => !resources.some((resource) => resource.id === id))
          .map((id) => (
            <label className="agent-resource-option" key={id}>
              <input type="checkbox" checked onChange={() => client.toggleAgent(agentId, id)} />
              <span>
                未在资源库中找到的登记 <code>{id}</code>
              </span>
            </label>
          ))}
      </fieldset>
      {draft?.error && (
        <p role="alert" className="form-error">
          {draft.error}
        </p>
      )}
      {draft?.unknown && (
        <p role="status" className="resource-conflict">
          启用结果未确认。请读取当前清单核对，暂不重复发送。
        </p>
      )}
      {draft?.latest && (
        <div className="resource-conflict" role="status">
          <strong>已读取服务端版本 {draft.latest.revision}</strong>
          <p>
            当前启用：
            {draft.latest.resourceIds.map((id) => resources.find((item) => item.id === id)?.name ?? id).join("、") ||
              "无"}
            。草稿已保留。
          </p>
          {!draft.unknown && (
            <Button
              type="button"
              variant="outline"
              disabled={draft.busy}
              onClick={() => client.rebaseAgent(agentId, true)}
            >
              已比较，保留选择
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={draft.busy}
            onClick={() => client.rebaseAgent(agentId, false)}
          >
            采用已读取清单
          </Button>
        </div>
      )}
      <div className="form-actions">
        <Button type="submit" disabled={locked || !!draft?.latest}>
          {draft?.busy ? "正在保存…" : "保存启用清单"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!ready || draft?.busy}
          onClick={() => void client.loadAgent(agentId)}
        >
          重新读取清单
        </Button>
      </div>
      {draft?.notice && (
        <p role="status" className="muted">
          {draft.notice}
        </p>
      )}
    </form>
  );
}
