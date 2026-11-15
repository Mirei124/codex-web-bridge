import { randomId } from "../random-id";
import { useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, Conversation, EngineAvailability } from "@cwb/runtime-core";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useAction } from "../use-workbench";

export function CreateAgent({
  bridge,
  onCreated,
  onCancel,
  engines,
}: {
  bridge: DesktopBridge;
  engines: readonly EngineAvailability[];
  onCreated: (agent: Agent) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [id] = useState(() => randomId());
  const [engine, setEngine] = useState<"codex" | "claude" | "">(() =>
    engines.some((value) => value.id === "codex" && value.available)
      ? "codex"
      : engines.some((value) => value.id === "claude" && value.available)
        ? "claude"
        : "",
  );
  const available = engines.some((value) => value.id === engine && value.available);
  const { run, busy, error, isMounted } = useAction();
  return (
    <section className="creation-pane">
      <h1 id="agent-form-title">新建 Agent</h1>
      <p className="muted">为新的工作伙伴取一个名字。</p>
      <form
        aria-labelledby="agent-form-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || !engine || !available) return;
          void run(async () => {
            const agent = await bridge.createAgent({ id, engine, name: name.trim() });
            if (isMounted()) onCreated(agent);
          });
        }}
      >
        <div className="field">
          <Label htmlFor="agent-name">名称</Label>
          <Input
            id="agent-name"
            name="agent-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            required
            autoFocus
            autoComplete="off"
          />
        </div>
        <div className="field">
          <Label htmlFor="agent-engine">执行引擎</Label>
          <select
            id="agent-engine"
            value={engine}
            required
            disabled={busy}
            aria-describedby="engine-hint"
            onChange={(event) => setEngine(event.target.value as "codex" | "claude")}
          >
            {!engine && (
              <option value="" disabled>
                选择已安装的引擎
              </option>
            )}
            {(["codex", "claude"] as const).map((value) => (
              <option key={value} value={value} disabled={!engines.some((item) => item.id === value && item.available)}>
                {value === "claude" ? "Claude" : "Codex"}
                {engines.some((item) => item.id === value && item.available) ? "" : "（未安装）"}
              </option>
            ))}
          </select>
          <p id="engine-hint" className="field-hint">
            创建后固定使用此引擎。
          </p>
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onCancel}>
            返回
          </Button>
          <Button type="submit" disabled={busy || !available}>
            {busy ? "正在创建…" : "创建 Agent"}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function CreateConversation({
  bridge,
  agent,
  onCreated,
  onCancel,
}: {
  bridge: DesktopBridge;
  agent: Agent;
  onCreated: (conversation: Conversation) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [cwd, setCwd] = useState("");
  const [picking, setPicking] = useState(false);
  const { run, busy, error, isMounted } = useAction();
  return (
    <section className="creation-pane">
      <h1 id="conversation-form-title">新建会话</h1>
      <p className="muted">与 {agent.name ?? agent.id} 开始一段工作。</p>
      <form
        aria-labelledby="conversation-form-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (!cwd) return;
          void run(async () => {
            const conversation = await bridge.createConversation({
              id: randomId(),
              agentId: agent.id,
              cwd,
              title: title.trim() || "新会话",
            });
            if (isMounted()) onCreated(conversation);
          });
        }}
      >
        <div className="field">
          <Label htmlFor="conversation-title">会话名称</Label>
          <Input
            id="conversation-title"
            name="conversation-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="例如：整理项目思路"
            maxLength={100}
            autoFocus
          />
        </div>
        <div className="field">
          <Label htmlFor="conversation-agent">Agent</Label>
          <Input id="conversation-agent" value={agent.name ?? agent.id} readOnly aria-describedby="agent-hint" />
          <p id="agent-hint" className="field-hint">
            此会话的 Agent 创建后不能更换。
          </p>
        </div>
        <div className="field">
          <Label htmlFor="conversation-directory">工作目录</Label>
          <div className="directory-picker">
            <Input
              id="conversation-directory"
              name="conversation-directory"
              value={cwd}
              readOnly
              required
              placeholder="选择本机文件夹"
              aria-describedby="directory-hint"
            />
            <Button
              type="button"
              variant="outline"
              disabled={picking || busy}
              onClick={() => {
                setPicking(true);
                void run(async () => {
                  try {
                    const directory = await bridge.chooseDirectory();
                    if (directory) setCwd(directory);
                  } finally {
                    setPicking(false);
                  }
                });
              }}
            >
              {picking ? "正在选择…" : "选择文件夹"}
            </Button>
          </div>
          <p id="directory-hint" className="field-hint">
            Agent 将在这个目录中执行工作。
          </p>
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button type="button" variant="ghost" onClick={onCancel}>
            返回
          </Button>
          <Button type="submit" disabled={busy || !cwd}>
            {busy && !picking ? "正在创建…" : "创建会话"}
          </Button>
        </div>
      </form>
    </section>
  );
}
