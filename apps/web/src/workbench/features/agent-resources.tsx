import { RefreshCw } from "lucide-react";
import { IconButton } from "../components/ui/icon-button";
import { Switch } from "../components/ui/switch";
import { Checkbox } from "../components/ui/checkbox";
import { Label } from "../components/ui/label";
import { Input } from "../components/ui/input";
import { FieldDescription } from "../components/ui/field-description";
import { FormError, ListStatus } from "../components/ui/status";
import { PanelHeader } from "../components/ui/panel";
import { Confirmation, ConfirmationActions } from "../components/ui/confirmation";
import { ItemTitle, ItemDescription } from "../components/ui/item";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { Button } from "../components/ui/button";
import { ResourceClient } from "./resources/client";
function reloadAgentResources(client: ResourceClient, agentId: string) {
  void client.refresh();
  void client.loadAgent(agentId);
}

export function AgentResources({
  client,
  agentId,
  ready,
}: {
  client: ResourceClient;
  agentId: string;
  ready: boolean;
}) {
  const prefix = useId();
  const [query, setQuery] = useState({ skill: "", mcp: "" });
  const [enabledOnly, setEnabledOnly] = useState(false);
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.agents.get(agentId),
    resources = client.summaries(),
    locked = !ready || !draft?.loaded || draft.busy || draft.unknown;
  useEffect(() => {
    const reload = () => {
      if (ready) reloadAgentResources(client, agentId);
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [client, agentId, ready]);
  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-3 py-3"
      aria-labelledby={`${prefix}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        if (!locked && !draft?.latest) void client.saveAgent(agentId);
      }}
    >
      <PanelHeader>
        <h2 id={`${prefix}-title`}>启用资源</h2>
      </PanelHeader>
      <FieldDescription>
        清单适用于此 Agent 的所有会话。下一轮启动时读取已保存的清单，进行中的回合沿用启动时的工具，已发调用照常返回。
      </FieldDescription>
      {ready && !draft?.loaded && !draft?.readError && (
        <FieldDescription role="status">正在读取启用清单…</FieldDescription>
      )}
      <fieldset className="relative grid min-w-0 grid-cols-1 gap-3">
        <legend className="sr-only">此 Agent 的 Skills 与 MCP</legend>
        <div className="relative flex items-center gap-2">
          <Checkbox
            id={`${prefix}-enabled-only`}
            checked={enabledOnly}
            onCheckedChange={(value) => setEnabledOnly(value === true)}
          />
          <Label htmlFor={`${prefix}-enabled-only`}>仅看已启用</Label>
        </div>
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
            <section className="grid min-w-0 grid-cols-1 gap-2" key={kind} aria-label={name}>
              <Input
                aria-label={`搜索 ${name}`}
                placeholder={`搜索 ${name}`}
                type="search"
                name={`search-${kind}`}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
                }}
                value={query[kind]}
                onChange={(event) => setQuery((previous) => ({ ...previous, [kind]: event.target.value }))}
              />
              {matches.map((resource) => (
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2" key={resource.id}>
                  <Label htmlFor={`${prefix}-resource-${resource.id}`} className="min-w-0 wrap-anywhere">
                    <span className="grid min-w-0 grid-cols-1 gap-1">
                      <ItemTitle>{resource.name}</ItemTitle>
                      <ItemDescription>
                        {resource.kind === "skill" ? "Skill · 原目录引用" : `MCP · ${resource.transport}`}
                      </ItemDescription>
                    </span>
                  </Label>
                  <Switch
                    id={`${prefix}-resource-${resource.id}`}
                    checked={enabled.has(resource.id)}
                    disabled={locked}
                    onCheckedChange={() => client.toggleAgent(agentId, resource.id)}
                  />
                </div>
              ))}
              {(!matches.length || state.catalogRead[kind] === "failed") && (
                <ListStatus
                  loading={state.loading}
                  failed={state.catalogRead[kind] === "failed"}
                  loaded={state.catalogRead[kind] === "ready"}
                  ready={ready}
                  empty={query[kind].trim() || enabledOnly ? "没有符合筛选的资源。" : "资源库尚无登记。"}
                />
              )}
            </section>
          );
        })}
        {!state.loading &&
          state.catalogRead.skill === "ready" &&
          state.catalogRead.mcp === "ready" &&
          draft?.ids
            .filter((id) => !resources.some((resource) => resource.id === id))
            .map((id) => (
              <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2" key={id}>
                <Label htmlFor={`${prefix}-missing-${id}`} className="min-w-0 wrap-anywhere">
                  未在资源库中找到的登记 <code>{id}</code>
                </Label>
                <Switch
                  id={`${prefix}-missing-${id}`}
                  checked
                  disabled={locked}
                  onCheckedChange={() => client.toggleAgent(agentId, id)}
                />
              </div>
            ))}
      </fieldset>
      {draft?.readError && <FormError>{draft.readError}</FormError>}
      {draft?.error && <FormError>{draft.error}</FormError>}
      {draft?.unknown && <Confirmation role="status">启用结果未确认。请读取当前清单核对，暂不重复发送。</Confirmation>}
      {draft?.latest && (
        <Confirmation role="status">
          <strong>已读取服务端版本 {draft.latest.revision}</strong>
          <p>
            当前启用：
            {draft.latest.resourceIds.map((id) => resources.find((item) => item.id === id)?.name ?? id).join("、") ||
              "无"}
            。草稿已保留。
          </p>
          <ConfirmationActions>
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
          </ConfirmationActions>
        </Confirmation>
      )}
      <ConfirmationActions>
        <Button type="submit" disabled={locked || !!draft?.latest}>
          {draft?.busy ? "正在保存…" : "保存启用清单"}
        </Button>
      </ConfirmationActions>
      {draft?.dirty && <FieldDescription role="status">有未保存的工具选择。</FieldDescription>}
      {draft?.notice && <FieldDescription role="status">{draft.notice}</FieldDescription>}
    </form>
  );
}

export function AgentResourcesReload({
  client,
  agentId,
  ready,
}: {
  client: ResourceClient;
  agentId: string;
  ready: boolean;
}) {
  const busy = useSyncExternalStore(client.subscribe, () => {
    const state = client.getState();
    return state.loading || !!state.agents.get(agentId)?.busy;
  });
  return (
    <IconButton
      label="重新读取清单"
      icon={<RefreshCw />}
      tooltip
      disabled={!ready || busy}
      onClick={() => reloadAgentResources(client, agentId)}
    />
  );
}
