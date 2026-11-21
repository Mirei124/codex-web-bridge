import { useState } from "react";
import { Icon } from "./Icon";
import type { Agent, Project } from "./model";

export type AgentConfiguration = Pick<Agent, "prompt" | "memory" | "skills" | "mcpServers">;
export function AgentSettings({
  agents,
  projects,
  selectedId,
  onSelect,
  onSave,
  onCreate,
  onManageProviders,
}: {
  agents: Agent[];
  projects: Project[];
  selectedId: string;
  onSelect: (id: string) => void;
  onSave: (id: string, config: AgentConfiguration) => void;
  onCreate: () => void;
  onManageProviders: () => void;
}) {
  const selected = agents.find((agent) => agent.id === selectedId) ?? agents[0];
  return (
    <div className="page-scroll full-page agent-settings-page">
      <div className="page-heading">
        <div>
          <h1>Agent 管理</h1>
          <p>为每位伙伴配置人设、Skills 与 MCP。执行引擎创建后固定。</p>
        </div>
        <button className="button primary" onClick={onCreate}>
          <Icon name="plus" size={16} />
          注册 Agent
        </button>
      </div>
      <div className="agent-settings-layout">
        <nav className="agent-picker" aria-label="选择要配置的 Agent">
          {agents.map((agent) => (
            <button
              key={agent.id}
              className={selected.id === agent.id ? "selected" : ""}
              aria-current={selected.id === agent.id ? "true" : undefined}
              onClick={() => onSelect(agent.id)}
            >
              <span className={`avatar small ${agent.color}`}>
                {agent.id === "assistant" ? <Icon name="sparkle" size={16} /> : agent.initials}
              </span>
              <span>
                <strong>{agent.name}</strong>
                <small>
                  {agent.projectId === "global"
                    ? "个人助理工作区"
                    : projects.find((p) => p.id === agent.projectId)?.name}
                </small>
              </span>
              <span className="agent-engine-label">{agent.engine}</span>
            </button>
          ))}
        </nav>
        <AgentEditor
          key={selected.id}
          agent={selected}
          onSave={(config) => onSave(selected.id, config)}
          onManageProviders={onManageProviders}
        />
      </div>
    </div>
  );
}
function AgentEditor({
  agent,
  onSave,
  onManageProviders,
}: {
  agent: Agent;
  onSave: (config: AgentConfiguration) => void;
  onManageProviders: () => void;
}) {
  const [tab, setTab] = useState("profile");
  const [prompt, setPrompt] = useState(agent.prompt);
  const [memory, setMemory] = useState(agent.memory);
  const [skills, setSkills] = useState(agent.skills ?? ["agent-browser"]);
  const [mcpServers, setMcpServers] = useState(agent.mcpServers ?? ["filesystem"]);
  const toggle = (items: string[], id: string) =>
    items.includes(id) ? items.filter((item) => item !== id) : [...items, id];
  return (
    <form
      className="agent-editor"
      onSubmit={(event) => {
        event.preventDefault();
        onSave({ prompt, memory, skills, mcpServers });
      }}
    >
      <div className="agent-editor-heading">
        <span className={`avatar ${agent.color}`}>
          {agent.id === "assistant" ? <Icon name="sparkle" size={22} /> : agent.initials}
        </span>
        <div>
          <h2>{agent.name}</h2>
          <p>{agent.role}</p>
        </div>
        <span className="setting-value">{agent.engine} · 引擎固定</span>
      </div>
      <div className="tabbar">
        {[
          ["profile", "提示词"],
          ["skills", "Skills"],
          ["mcp", "MCP"],
          ["memory", "长期记忆"],
        ].map(([id, label]) => (
          <button type="button" key={id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      <div className="agent-editor-content">
        {tab === "profile" && (
          <>
            <label className="editor-field">
              人设提示词
              <textarea rows={10} value={prompt} onChange={(event) => setPrompt(event.target.value)} />
            </label>
            <div className="settings-row">
              <div>
                <strong>模型与供应商配置</strong>
                <p>由执行设备的服务端通过 cc-switch 管理。</p>
              </div>
              <button type="button" className="button" onClick={onManageProviders}>
                cc-switch 配置
              </button>
            </div>
            <p className="form-note">该 Agent 固定使用 {agent.engine}。若需要另一个引擎，请创建新的 Agent。</p>
          </>
        )}
        {tab === "skills" && (
          <>
            <p className="panel-description">为此 Agent 选择可使用的技能，独立于其他 Agent 保存。</p>
            {[
              { id: "agent-browser", name: "agent-browser", text: "浏览器导航、页面检查与网页操作。" },
              { id: "code-review", name: "code-review", text: "审阅代码变更，整理问题与验证建议。" },
              { id: "project-planning", name: "project-planning", text: "梳理目标、分工和项目约定。" },
            ].map((item) => (
              <label className="agent-capability" key={item.id}>
                <Icon name="book" size={19} />
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.text}</small>
                </span>
                <input
                  type="checkbox"
                  aria-label={`为${agent.name}启用 ${item.name}`}
                  checked={skills.includes(item.id)}
                  onChange={() => setSkills(toggle(skills, item.id))}
                />
              </label>
            ))}
          </>
        )}
        {tab === "mcp" && (
          <>
            <p className="panel-description">选择此 Agent 可访问的 MCP 服务。连接状态为演示，不建立真实服务连接。</p>
            {[
              { id: "filesystem", name: "Filesystem", text: "项目目录内文件读取 · stdio" },
              { id: "git", name: "Git", text: "提交历史与差异读取 · stdio" },
            ].map((item) => (
              <label className="agent-capability" key={item.id}>
                <Icon name={item.id === "git" ? "git" : "folder"} size={19} />
                <span>
                  <strong>{item.name}</strong>
                  <small>{item.text}</small>
                </span>
                <input
                  type="checkbox"
                  aria-label={`为${agent.name}启用 ${item.name}`}
                  checked={mcpServers.includes(item.id)}
                  onChange={() => setMcpServers(toggle(mcpServers, item.id))}
                />
              </label>
            ))}
          </>
        )}
        {tab === "memory" && (
          <>
            <label className="editor-field">
              memory.md
              <textarea
                className="memory-editor"
                rows={12}
                value={memory}
                onChange={(event) => setMemory(event.target.value)}
              />
            </label>
            <p className="form-note">暂不额外拼接或注入其他会话内容。记忆效果待实际使用后再评估。</p>
          </>
        )}
      </div>
      <div className="agent-editor-footer">
        <span>本轮仅保存到 Demo</span>
        <button className="button primary" type="submit">
          <Icon name="check" size={15} />
          保存 Agent 配置
        </button>
      </div>
    </form>
  );
}
