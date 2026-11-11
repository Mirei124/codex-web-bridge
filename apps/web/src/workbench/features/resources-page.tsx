import { useEffect, useSyncExternalStore } from "react";
import { MarkdownContent } from "../../MessageContent";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { ResourceClient } from "./resources/client";
import { ResourceEditor } from "./resources/editor";
export function ResourcesPage({ client, ready }: { client: ResourceClient; ready: boolean }) {
  const state = useSyncExternalStore(client.subscribe, client.getState),
    draft = state.selected ? state.drafts.get(state.selected) : undefined,
    summary = client.summaries().find((item) => item.id === state.selected);
  useEffect(() => {
    const reload = () => {
      if (!ready) return;
      void client.refresh();
      const selected = client.getState().selected,
        item = selected ? client.getState().drafts.get(selected) : undefined;
      if (item?.kind === "skill" && item.revision) void client.loadSource(item.id);
    };
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [client, ready]);
  return (
    <section className="resources-page">
      <header className="workspace-header">
        <div>
          <h1>资源库</h1>
          <p>当前执行设备的全局 Skills 与 MCP，供各 Agent 显式选择。</p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!ready || state.loading}
          onClick={() => void client.refresh()}
        >
          重新读取资源库
        </Button>
      </header>
      {!ready && (
        <p role="status" className="connection-banner">
          本机服务尚未就绪，当前仅查看已读取的内容。
        </p>
      )}
      {state.error && (
        <p role="alert" className="form-error resource-page-error">
          {state.error}
        </p>
      )}
      <div className="resources-layout">
        <aside className="resource-catalog" aria-label="登记资源">
          <div className="resource-create-buttons">
            <Button type="button" variant="outline" disabled={!ready} onClick={() => client.create("skill")}>
              登记 Skill
            </Button>
            <Button type="button" variant="outline" disabled={!ready} onClick={() => client.create("mcp")}>
              登记 MCP
            </Button>
          </div>
          {(["skill", "mcp"] as const).map((kind) => (
            <section key={kind}>
              <h2>{kind === "skill" ? "Skills" : "MCP"}</h2>
              <ul>
                {(kind === "skill" ? state.skills : state.mcp).map((item) => (
                  <li key={item.id}>
                    <Button
                      type="button"
                      variant={state.selected === item.id ? "secondary" : "ghost"}
                      aria-current={state.selected === item.id ? "true" : undefined}
                      onClick={() => client.open(item)}
                    >
                      <span>{item.name}</span>
                      <small>
                        {item.kind === "skill" ? "目录引用" : item.transport === "stdio" ? "stdio" : "HTTP"}
                      </small>
                    </Button>
                  </li>
                ))}
              </ul>
              {!(kind === "skill" ? state.skills : state.mcp).length && <p className="muted">尚无登记</p>}
            </section>
          ))}
          {[...state.drafts.values()].some((item) => !item.revision) && (
            <section>
              <h2>未完成草稿</h2>
              <ul>
                {[...state.drafts.values()]
                  .filter((item) => !item.revision)
                  .map((item) => (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant={state.selected === item.id ? "secondary" : "ghost"}
                        onClick={() => client.selectDraft(item.id)}
                      >
                        {item.name ||
                          `未命名 ${item.kind === "skill" ? "Skill" : `MCP · ${item.transport === "stdio" ? "stdio" : "HTTP"}`}`}
                        {item.unknown ? " · 需核对" : ""}
                      </Button>
                    </li>
                  ))}
              </ul>
            </section>
          )}
        </aside>
        <div className="resource-detail">
          {draft ? (
            <>
              <ResourceEditor key={draft.id} client={client} draft={draft} summary={summary} ready={ready} />
              {draft.kind === "skill" && draft.revision && (
                <section className="resource-source">
                  <header>
                    <div>
                      <h2>已登记来源的当前正文</h2>
                      <p className="muted">只读浏览；编辑请在原目录完成，下一轮会重新读取。</p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!ready || state.loadingSources.has(draft.id)}
                      onClick={() => void client.loadSource(draft.id)}
                    >
                      读取最新来源
                    </Button>
                  </header>
                  {state.loadingSources.has(draft.id) ? (
                    <p role="status">正在读取来源…</p>
                  ) : state.sourceErrors.get(draft.id) ? (
                    <p role="alert" className="form-error">
                      {state.sourceErrors.get(draft.id)}
                    </p>
                  ) : state.sources.get(draft.id) ? (
                    (() => {
                      const source = state.sources.get(draft.id)!;
                      return (
                        <>
                          <div className="resource-source-meta">
                            <Badge variant="outline">{source.nativeName}</Badge>
                            <span>
                              {source.files.length} 个文件 · {Math.ceil(source.bytes / 1024)} KiB
                            </span>
                          </div>
                          <p className="source-path">{source.sourceRoot}</p>
                          {source.canonicalRoot !== source.sourceRoot && (
                            <p className="muted source-path">当前指向：{source.canonicalRoot}</p>
                          )}
                          <div className="knowledge-preview resource-preview">
                            <MarkdownContent text={source.markdown} headingOffset={2} links={false} />
                          </div>
                          <details>
                            <summary>支撑文件（{source.files.length}）</summary>
                            <ul className="resource-files">
                              {source.files.map((file) => (
                                <li key={file.path}>
                                  <code>{file.path}</code>
                                  {file.executable && <span>可执行</span>}
                                </li>
                              ))}
                            </ul>
                          </details>
                        </>
                      );
                    })()
                  ) : (
                    <p className="muted">读取来源后显示正文。</p>
                  )}
                </section>
              )}
            </>
          ) : (
            <div className="resource-empty">
              <h2>登记可复用的能力</h2>
              <p>Skill 引用本地原目录；MCP 登记运行配置。登记后，到 Agent 配置中选择启用。</p>
              <p className="muted">资源不会自动加入所有 Agent，也不会创建项目或会话级覆盖。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
