import { randomId } from "../random-id";
import { useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import type { Agent, EngineAvailability } from "@cwb/runtime-core";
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
