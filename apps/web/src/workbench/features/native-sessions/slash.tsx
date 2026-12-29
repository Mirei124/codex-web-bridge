import { Settings } from "lucide-react";
import { Slider } from "../../components/ui/slider";
import { IconButton } from "../../components/ui/icon-button";
import type { NativeDraftAttachments } from "./attachments";
import { Input } from "../../components/ui/input";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  nativeCommandNames,
  nativePreferenceName,
  nativeReasoningEffort,
  parseNativeCommand,
  type NativeCommandName,
  type NativeCommandWireResult,
  type NativeSessionCacheTarget,
  type NativeSessionOutputs,
  type NativeSlashCommand,
} from "@cwb/runtime-core";
import type { ComposerEditorHandle } from "../../components/composer-editor";
import { ComposerFloating } from "../../components/composer-floating";
import { FloatingPanelBody } from "../../components/ui/floating-panel";
import { ItemButton, ItemContent, ItemDescription, ItemTitle } from "../../components/ui/item";
import { Button } from "../../components/ui/button";
import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import { FieldDescription } from "../../components/ui/field-description";
import { Label } from "../../components/ui/label";
import { NativeSelect } from "../../components/ui/native-select";
import type { NativeSessionsClient } from "../../native-sessions-client";
import type { NativeThread } from "./activity";
import type { NativeNextTurn } from "./thread";
import { randomId } from "../../random-id";
import { nativeOutput } from "./protocol";

const labels: Record<NativeCommandName, string> = {
  permission: "查看或选择原生权限",
  model: "查看或选择模型和推理等级",
  compact: "压缩原生历史",
  status: "查看原生会话状态",
  mcp: "查看原生 MCP",
  skills: "查看可核实的原生 Skills",
  refresh: "核对原生配置来源",
};
type Candidate = {
  key: string;
  name: string;
  via?: "native" | "cli";
  scope?: string;
  unavailable?: boolean;
  command: NativeSlashCommand;
};
function skillScope(value: string | undefined) {
  switch (value?.toLowerCase()) {
    case "repo":
    case "project":
      return "项目级";
    case "user":
      return "用户级";
    case "admin":
      return "管理员级";
    case "system":
      return "系统级";
    case "plugin":
      return "插件";
    case "managed":
      return "托管级";
    default:
      return undefined;
  }
}
type Choice = { text: string; entries: readonly Candidate[] };
type Once = NativeNextTurn & { revision: number };
const choices = new WeakMap<Window, WeakMap<object, Map<string, Once>>>();
const fullToken = /^\/([\w:-]+)(?=[ \t\r\n]|$)/;
const commandPrefix = /^\/([\w:-]*)$/;
const banner = {
  "prepare-next": "已为本窗口下一条手动消息准备原生设置。",
  confirmed: "已核实原生设置。",
  changed: "已核实原生设置。",
  "read-only": "当前原生会话只读，请在原设备检查占用。",
  unavailable: "暂时无法核对原生能力。",
  failed: "原生命令未完成，请核对原会话。",
  unconfirmed: "原生命令结果未确认。",
  unknown: "原生命令结果未知，请只读核对。",
  completed: "原生命令已完成。",
  accepted: "原生命令正在处理，等待原服务确认。",
  queued: "原生 Skill 已进入队列。",
} as const;

function label(name: string) {
  return Object.hasOwn(labels, name) ? labels[name as NativeCommandName] : name;
}
function present(value: string | undefined) {
  return value || "暂未核实";
}
function distinguishSkills(entries: readonly Candidate[]): Candidate[] {
  return entries.map((entry) =>
    entry.command.type === "skill" &&
    entries.some(
      (other) =>
        other.key !== entry.key &&
        other.command.type === "skill" &&
        other.name === entry.name &&
        (!entry.scope || other.scope === entry.scope),
    )
      ? { ...entry, unavailable: true }
      : entry,
  );
}
function commandChoices(catalog: NativeSessionOutputs["describe"] | undefined, draft: string): Candidate[] {
  const prefix = commandPrefix.exec(draft)?.[1]?.toLowerCase();
  if (prefix === undefined) return [];
  const commands = catalog?.commands ?? nativeCommandNames.map((name) => ({ name, via: "native" as const }));
  return distinguishSkills([
    ...commands
      .filter(({ name }) => name.startsWith(prefix))
      .map(({ name, via }) => ({
        key: "control:" + name,
        name,
        via,
        command: { type: name as NativeCommandName },
      })),
    ...(catalog?.skills ?? [])
      .filter(({ name }) => name.toLowerCase().startsWith(prefix))
      .map(({ id, name, via, scope }) => ({
        key: "skill:" + id,
        name,
        via,
        scope: skillScope(scope),
        command: { type: "skill" as const, skillId: id, args: "" },
      })),
  ]);
}
function dangerous(command: NativeSlashCommand) {
  return (
    command.type === "permission" &&
    (command.choice?.kind === "claude"
      ? command.choice.mode === "bypassPermissions"
      : command.choice?.kind === "codex" &&
        "sandbox" in command.choice &&
        command.choice.sandbox === "dangerFullAccess")
  );
}
function sameTarget(left: NativeSessionCacheTarget | undefined, right: NativeSessionCacheTarget) {
  return (
    left?.associationId === right.associationId &&
    left.source.deviceId === right.source.deviceId &&
    left.source.engine === right.source.engine &&
    left.source.environmentId === right.source.environmentId
  );
}

export function useNativeSlash({
  client,
  target,
  thread,
  editor,
  active,
  attachments,
  onAcceptAttachments,
}: {
  client: NativeSessionsClient;
  target: NativeSessionCacheTarget;
  thread: NativeThread;
  editor: RefObject<ComposerEditorHandle | null>;
  active: boolean;
  attachments?: NativeDraftAttachments;
  onAcceptAttachments?(): void;
}) {
  const [catalog, setCatalog] = useState<NativeSessionOutputs["describe"]>();
  const [choice, setChoice] = useState<Choice>();
  const [dismissed, setDismissed] = useState<string>();
  const [result, setResult] = useState<NativeCommandWireResult>();
  const [compact, setCompact] = useState<string>();
  const [risk, setRisk] = useState<{ command: NativeSlashCommand; revision: number; text?: string }>();
  const [prepared, setPrepared] = useState<Once>();
  const list = useRef<HTMLDivElement>(null);
  const resolving = useRef(false);
  const epoch = useRef(0);
  const latest = useRef(thread);
  latest.current = thread;
  const owner = editor.current?.element()?.ownerDocument.defaultView;
  const scope = client.localScope(target);
  const key = JSON.stringify([scope.key, client.identity()?.instanceId]);
  const revision = thread.activity?.revision;
  const online = thread.online;

  function save(value?: Once) {
    const documentWindow = editor.current?.element()?.ownerDocument.defaultView;
    if (documentWindow) {
      const sessions = choices.get(documentWindow) ?? new WeakMap();
      choices.set(documentWindow, sessions);
      const recorded = sessions.get(scope.owner) ?? new Map<string, Once>();
      sessions.set(scope.owner, recorded);
      if (value) recorded.set(key, value);
      else recorded.delete(key);
    }
    setPrepared(value);
  }
  useEffect(() => {
    const current = ++epoch.current;
    setChoice(undefined);
    setRisk(undefined);
    const choice = owner && choices.get(owner)?.get(scope.owner)?.get(key);
    setPrepared(choice?.revision === revision ? choice || undefined : undefined);
    if (!active || !online || revision === undefined) return;
    void nativeOutput(client, target, "describe")
      .then((value) => {
        if (current === epoch.current && value.revision === revision) setCatalog(value);
      })
      .catch(() => {});
    return () => {
      epoch.current++;
    };
  }, [active, online, revision, key, client, target, owner, scope.owner]);

  useEffect(() => {
    if (!compact || !active || !online) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    function read() {
      void nativeOutput(client, { ...target, requestId: compact! }, "commandReceipt")
        .then((value) => {
          if (!live) return;
          if (value?.state === "accepted" || value?.state === "active") {
            timer = setTimeout(read, 1000);
            return;
          }
          setCompact(undefined);
          if (!value) return;
          setResult(value);
          if (value.state !== "unknown" && value.state !== "unconfirmed") {
            latest.current.setUncertain(undefined);
          }
        })
        .catch(() => {
          if (live) setCompact(undefined);
        });
    }
    timer = setTimeout(read, 1000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [active, client, compact, online, target]);

  function nextChoice() {
    const value = owner && choices.get(owner)?.get(scope.owner)?.get(key);
    if (!value || value.revision !== revision) return;
    const { revision: _, ...next } = value;
    return next;
  }
  function clearText(text?: string) {
    if (text !== undefined && latest.current.draft === text) latest.current.setDraft("");
  }
  function execute(command: NativeSlashCommand, text?: string, authorized = false) {
    if (text !== undefined && (attachments?.images.length || attachments?.paths)) {
      thread.setIssue("请先移除附件，再执行原生命令或 Skill。");
      return;
    }
    if (!online || revision === undefined || thread.busy || thread.uncertain) return;
    if (dangerous(command) && !authorized) {
      setChoice(undefined);
      setDismissed(thread.draft);
      setRisk({ command, revision, text });
      return;
    }
    setRisk(undefined);
    setChoice(undefined);
    setDismissed(thread.draft);
    if (command.type === "refresh") {
      thread.refreshSource();
      clearText(text);
      return;
    }
    const current = epoch.current;
    const requestId = randomId();
    const next = command.type === "skill" ? nextChoice() : undefined;
    if (next) save();
    const write =
      command.type === "skill" ||
      (command.type === "compact" && target.source.engine === "codex") ||
      ((command.type === "model" || command.type === "permission") && !!command.choice);
    const attempted = write
      ? { requestId, operation: command.type === "skill" ? ("enqueue" as const) : ("command" as const), text }
      : undefined;
    void thread.apply(async () => {
      const activeTurn = latest.current.running;
      const result = await nativeOutput(
        client,
        {
          ...target,
          revision,
          requestId,
          command,
          ...(command.type === "permission" && activeTurn?.nativeTurnId
            ? { active: { requestId: activeTurn.requestId, nativeTurnId: activeTurn.nativeTurnId } }
            : {}),
          ...(next ? { nextTurn: { preferences: next.preferences, permissionMode: next.permissionMode } } : {}),
          ...(authorized || next?.confirmDangerous ? { confirmDangerous: true } : {}),
        },
        "command",
      );
      if (current !== epoch.current) return;
      if (result.state === "prepare-next" && sameTarget(result.target, target) && result.revision === revision) {
        save({
          ...nextChoice(),
          revision,
          ...(result.preferences ? { preferences: result.preferences } : {}),
          ...(result.permissionMode ? { permissionMode: result.permissionMode } : {}),
          ...(result.confirmDangerous === true ? { confirmDangerous: true } : {}),
        });
      }
      if (command.type === "skills" && result.skills && catalog) setCatalog({ ...catalog, skills: result.skills });
      if (attempted && ["accepted", "unknown", "unconfirmed"].includes(result.state)) thread.setUncertain(attempted);
      if (command.type === "compact" && result.state === "accepted") setCompact(requestId);
      setResult(result.state === "prepare-next" ? undefined : result);
      clearText(text);
    }, attempted);
  }

  function ordinary(steer = false) {
    const next = steer ? undefined : nextChoice();
    if (thread.submit(steer, next, attachments, onAcceptAttachments) && next) save();
  }

  function bucket(text: string, parsed: Awaited<ReturnType<typeof nativeOutput<"resolveInput">>>, observed = catalog) {
    switch (parsed.kind) {
      case "message":
        ordinary();
        break;
      case "invalid":
        thread.setIssue("原生命令参数无效。请修改命令参数。");
        break;
      case "control":
        execute(parsed.command, text);
        break;
      case "skill":
        execute({ type: "skill", skillId: parsed.skillId, args: parsed.args }, text);
        break;
      case "choice": {
        setDismissed(undefined);
        const entries: Candidate[] = parsed.entries.map((entry) => {
          if (entry.type === "control")
            return { key: "control:" + entry.name, name: entry.name, command: { type: entry.name } };
          const skill = observed?.skills.find((item) => item.id === entry.skillId && item.name === entry.name);
          return {
            key: "skill:" + entry.skillId,
            name: entry.name,
            via: skill?.via,
            scope: skillScope(skill?.scope),
            command: { type: "skill", skillId: entry.skillId, args: parsed.args },
          };
        });
        setChoice({ text, entries: distinguishSkills(entries) });
        break;
      }
    }
  }

  const suggestions = choice?.text === thread.draft ? choice.entries : commandChoices(catalog, thread.draft);
  const visible = online && !thread.uncertain && dismissed !== thread.draft && suggestions.length > 0;
  function submit(steer = false) {
    if (
      !online ||
      thread.busy ||
      thread.uncertain ||
      resolving.current ||
      (!thread.draft.trim() && !attachments?.images.length && !attachments?.paths)
    )
      return;
    const text = thread.draft;
    if (choice?.text === text) {
      setDismissed(undefined);
      thread.setIssue("请选择控制命令或原生 Skill。");
      return;
    }
    const token = fullToken.exec(text)?.[1];
    if (!token) {
      ordinary(steer);
      return;
    }
    const current = epoch.current;
    resolving.current = true;
    void nativeOutput(client, { ...target, text }, "resolveInput")
      .then(
        async (parsed) => {
          if (current !== epoch.current || latest.current.draft !== text) return;
          if (steer) {
            if (parsed.kind === "message") ordinary(true);
            else thread.setIssue("原生命令或 Skill 不能作为插话发送。");
          } else if (
            parsed.kind === "choice" &&
            parsed.entries.some(
              (entry) =>
                entry.type === "skill" &&
                !catalog?.skills.some(
                  (item) => item.id === entry.skillId && item.name === entry.name && skillScope(item.scope),
                ),
            )
          ) {
            // Explicit resolution just populated the observed catalogue. Describing it never probes the engine.
            const observed = await nativeOutput(client, target, "describe").catch(() => undefined);
            if (current !== epoch.current || latest.current.draft !== text) return;
            if (observed && observed.revision === revision) {
              setCatalog(observed);
              bucket(text, parsed, observed);
            } else bucket(text, parsed);
          } else bucket(text, parsed);
        },
        () => {
          if (current === epoch.current && latest.current.draft === text)
            thread.setIssue("暂时无法核实此前缀是否为原生命令。");
        },
      )
      .finally(() => {
        resolving.current = false;
      });
  }

  function pick(candidate: Candidate) {
    if (candidate.unavailable) return;
    if (candidate.via === "cli" && candidate.command.type === "skill") {
      setDismissed(thread.draft);
      thread.setIssue("请在原设备 CLI 调用此原生 Skill。");
      return;
    }
    if (choice?.text === thread.draft && candidate.key.startsWith("control:")) {
      const parsed = parseNativeCommand(choice.text);
      if (parsed.kind !== "control") {
        thread.setIssue("原生命令参数无效。");
        return;
      }
      execute(parsed.command, choice.text);
      return;
    }
    if (choice?.text === thread.draft && candidate.command.type === "skill") {
      execute(candidate.command, choice.text);
      return;
    }
    execute(candidate.command, thread.draft);
  }

  const anchor = editor.current?.element();
  function close(restore: boolean) {
    setDismissed(thread.draft);
    if (restore) editor.current?.focus();
  }
  function prioritize(event: KeyboardEvent) {
    if (!visible || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
      return true;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return false;
    const items = list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)");
    if (!items?.length) return false;
    event.preventDefault();
    items[event.key === "ArrowDown" ? 0 : items.length - 1]?.focus();
    return true;
  }

  return {
    submit,
    prioritize,
    prepared,
    result,
    risk,
    render:
      anchor && visible ? (
        <ComposerFloating anchor={anchor} close={close}>
          <FloatingPanelBody
            ref={list}
            role="group"
            aria-label="原生命令候选"
            onKeyDown={(event) => {
              if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
              const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
              const index = buttons.findIndex((button) => button === event.target);
              if (!buttons.length || index < 0) return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? buttons.length - 1
                    : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
              buttons[next]?.focus();
            }}
          >
            {suggestions.some((candidate) => candidate.unavailable) && (
              <FieldDescription>无法区分同名 Skill 的来源，请在原设备 CLI 选择。</FieldDescription>
            )}
            {suggestions.map((candidate) => (
              <ItemButton
                key={candidate.key}
                size="compact"
                disabled={candidate.unavailable}
                onClick={() => pick(candidate)}
              >
                <ItemContent>
                  <ItemTitle>
                    /{candidate.name} · {candidate.key.startsWith("control:") ? "控制命令" : "原生 Skill"}
                  </ItemTitle>
                  <ItemDescription>
                    {candidate.key.startsWith("control:")
                      ? label(candidate.name)
                      : candidate.scope || "已核实原生 Skill"}
                    {candidate.via === "cli" ? " · 在 CLI 中执行" : ""}
                  </ItemDescription>
                </ItemContent>
              </ItemButton>
            ))}
          </FloatingPanelBody>
        </ComposerFloating>
      ) : null,
    confirm: () => {
      if (risk && risk.revision === revision && (risk.text === undefined || risk.text === thread.draft))
        execute(risk.command, risk.text, true);
      else setRisk(undefined);
    },
    cancel: () => {
      setRisk(undefined);
      editor.current?.focus();
    },
    execute,
    inspectSettings: () =>
      revision === undefined
        ? Promise.resolve(undefined)
        : nativeOutput(
            client,
            {
              ...target,
              revision,
              requestId: randomId(),
              command: { type: "permission" },
            },
            "command",
          ),
    clearPrepared: () => save(),
    dismissResult: () => setResult(undefined),
  };
}

export function NativeCommandFeedback({
  slash,
  engine,
  actualPermission,
  prefix,
}: {
  slash: ReturnType<typeof useNativeSlash>;
  engine: NativeSessionCacheTarget["source"]["engine"];
  actualPermission?: string;
  prefix: string;
}) {
  const result = slash.result;
  const prepared = slash.prepared;
  const latest = result?.settings?.session;
  const defaults = result?.settings?.defaults;
  const actual = result?.actual;
  const details = typeof actual === "object" ? actual : latest;
  const mode = actualPermission ?? result?.activeMode ?? (typeof actual === "string" ? actual : undefined);
  return (
    <div className="grid gap-2">
      {prepared && (
        <Confirmation>
          <ConfirmationText>
            下条手动消息 ·{" "}
            {[prepared.preferences?.model, prepared.preferences?.effort, prepared.permissionMode]
              .filter(Boolean)
              .join(" · ")}
          </ConfirmationText>
          <ConfirmationActions>
            <Button type="button" variant="outline" size="sm" onClick={slash.clearPrepared}>
              取消本次设置
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
      {result && (
        <Confirmation>
          {result.reason ? <ConfirmationText>{result.reason}</ConfirmationText> : null}
          {Object.hasOwn(banner, result.state) && (
            <ConfirmationText>{banner[result.state as keyof typeof banner]}</ConfirmationText>
          )}
          {result.settings || details ? (
            <dl className="grid gap-1">
              <dt>会话模型</dt>
              <dd>{present(details?.model)}</dd>
              <dt>会话推理等级</dt>
              <dd>{present(details?.effort)}</dd>
              <dt>会话 Provider</dt>
              <dd>{present(details?.provider)}</dd>
              {result.settings && (
                <>
                  <dt>默认模型和推理等级</dt>
                  <dd>
                    {result.settings.defaultsStatus === "confirmed"
                      ? [defaults?.model, defaults?.effort].filter(Boolean).join(" · ") || "暂未核实"
                      : "暂未核实"}
                  </dd>
                </>
              )}
              {engine === "codex" && (
                <>
                  <dt>Codex 权限</dt>
                  <dd>{[details?.sandbox, details?.approvalPolicy].filter(Boolean).join(" · ") || "暂未核实"}</dd>
                </>
              )}
            </dl>
          ) : null}
          {mode && <FieldDescription>当前进程确认的权限 · {mode}</FieldDescription>}
          {result.execution && (
            <FieldDescription>
              等待 {result.execution.queued} · 执行 {result.execution.active} · 待处理 {result.execution.pending} ·
              待核对 {result.execution.unknown}
            </FieldDescription>
          )}
          {result.skills &&
            (result.skills.length ? (
              <ul>
                {result.skills.map((item) => (
                  <li key={item.id}>
                    /{item.name}
                    {item.scope ? " · " + item.scope : ""}
                    {item.via === "cli" ? " · 请在 CLI 调用" : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <FieldDescription>没有可核实的原生 Skill。</FieldDescription>
            ))}
          {result.servers &&
            (result.servers.length ? (
              <ul>
                {result.servers.map((item, index) => (
                  <li key={index}>
                    {item.name} · {item.status}
                  </li>
                ))}
              </ul>
            ) : (
              <FieldDescription>没有可核实的原生 MCP 记录。</FieldDescription>
            ))}
          {result.state === "model" && (
            <NativeModelChoice
              key={JSON.stringify([engine, details?.model, details?.effort])}
              prefix={prefix}
              engine={engine}
              apply={slash.execute}
            />
          )}
          {result.state === "permission" && (
            <NativePermissionChoice prefix={prefix} engine={engine} apply={slash.execute} />
          )}
          <ConfirmationActions>
            <Button type="button" variant="outline" size="sm" onClick={slash.dismissResult}>
              收起命令结果
            </Button>
          </ConfirmationActions>
        </Confirmation>
      )}
    </div>
  );
}

function NativePermissionChoice({
  prefix,
  engine,
  apply,
  staged = false,
}: {
  prefix: string;
  engine: NativeSessionCacheTarget["source"]["engine"];
  apply(command: NativeSlashCommand): void;
  staged?: boolean;
}) {
  const [value, setValue] = useState("");
  const submit = (selected: string) => {
    const parsed = parseNativeCommand(`/permission ${selected}`);
    if (parsed.kind === "control") apply(parsed.command);
  };
  return (
    <div className="grid gap-2">
      <Label htmlFor={prefix + "-permission"}>选择原生权限</Label>
      <NativeSelect
        id={prefix + "-permission"}
        value={staged ? value : ""}
        onChange={(event) => {
          const selected = event.currentTarget.value;
          if (!selected) return;
          if (staged) setValue(selected);
          else submit(selected);
        }}
      >
        <option value="">选择模式</option>
        {engine === "codex" ? (
          <>
            <option value="read-only">只读</option>
            <option value="workspace-write">工作区写入</option>
            <option value="full-access">完全访问</option>
            <option value="on-request">审批 · 按要求</option>
            <option value="never">审批 · 从不</option>
          </>
        ) : (
          <>
            <option value="default">默认权限</option>
            <option value="plan">规划</option>
            <option value="acceptEdits">接受编辑</option>
            <option value="dontAsk">不询问</option>
            <option value="bypassPermissions">跳过权限检查</option>
          </>
        )}
      </NativeSelect>
      {staged && (
        <Button type="button" size="sm" disabled={!value} onClick={() => submit(value)}>
          应用权限
        </Button>
      )}
    </div>
  );
}

export function NativeComposerSettings({
  engine,
  slash,
  disabled,
  prefix,
}: {
  engine: NativeSessionCacheTarget["source"]["engine"];
  slash: ReturnType<typeof useNativeSlash>;
  disabled: boolean;
  prefix: string;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>();
  const [reset, setReset] = useState(0);
  useEffect(() => {
    if (disabled) setAnchor(undefined);
  }, [disabled]);
  const [settings, setSettings] = useState<NativeCommandWireResult>();
  const read = useRef(slash.inspectSettings);
  read.current = slash.inspectSettings;
  useEffect(() => {
    if (!anchor || disabled) return;
    let live = true;
    setSettings(undefined);
    void read
      .current()
      .then((result) => {
        if (live) setSettings(result);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [anchor, disabled]);
  const latest = settings?.settings?.session;
  const apply = (command: NativeSlashCommand) => {
    setAnchor(undefined);
    slash.execute(command);
  };
  return (
    <>
      <IconButton
        label="原生会话设置"
        icon={<Settings aria-hidden />}
        variant="ghost"
        size="icon-sm"
        disabled={disabled}
        aria-expanded={!!anchor}
        onClick={(event) => {
          if (anchor) setAnchor(undefined);
          else setAnchor(event.currentTarget);
        }}
      />
      {anchor && !disabled && (
        <ComposerFloating anchor={anchor} close={() => setAnchor(undefined)}>
          <FloatingPanelBody role="group" aria-label="原生会话设置">
            {latest?.model && (
              <FieldDescription>
                当前模型 · {latest.model}
                {latest.effort ? ` · ${latest.effort}` : ""}
              </FieldDescription>
            )}
            <FieldDescription>
              当前权限 ·{" "}
              {[settings?.activeMode, latest?.sandbox, latest?.approvalPolicy].filter(Boolean).join(" · ") ||
                "暂未核实"}
            </FieldDescription>
            <NativeModelChoice key={reset} prefix={prefix} engine={engine} apply={apply} slider />
            <NativePermissionChoice key={`permission-${reset}`} prefix={prefix} engine={engine} apply={apply} staged />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setReset((value) => value + 1);
              }}
            >
              重置本次选择
            </Button>
            {slash.prepared && (
              <Button type="button" size="sm" variant="outline" onClick={slash.clearPrepared}>
                取消下条消息设置
              </Button>
            )}
          </FloatingPanelBody>
        </ComposerFloating>
      )}
    </>
  );
}

function NativeModelChoice({
  prefix,
  engine,
  apply,
  slider,
}: {
  prefix: string;
  engine: NativeSessionCacheTarget["source"]["engine"];
  apply(command: NativeSlashCommand): void;
  slider?: boolean;
}) {
  const [model, setModel] = useState("");
  const [effort, setEffort] = useState("");
  const name = model.trim();
  const efforts = [
    "",
    ...["none", "minimal", "low", "medium", "high", "xhigh", "max"].filter((value) =>
      nativeReasoningEffort(engine, value),
    ),
  ];
  const allowed = !name || !!nativePreferenceName(name);
  return (
    <div className="grid gap-2">
      <Label htmlFor={prefix + "-model"}>原生模型 ID</Label>
      <Input
        id={prefix + "-model"}
        value={model}
        placeholder="沿用当前模型"
        onChange={(event) => setModel(event.currentTarget.value)}
      />
      <Label htmlFor={prefix + "-effort"}>原生推理等级</Label>
      {slider ? (
        <>
          <FieldDescription>{effort || "沿用当前等级"}</FieldDescription>
          <Slider
            label="原生推理等级"
            valueText={effort || "沿用当前等级"}
            value={[Math.max(0, efforts.indexOf(effort))]}
            min={0}
            max={efforts.length - 1}
            step={1}
            onValueChange={([index]) => setEffort(efforts[index] ?? "")}
          />
        </>
      ) : (
        <NativeSelect id={prefix + "-effort"} value={effort} onChange={(event) => setEffort(event.currentTarget.value)}>
          {efforts.map((value) => (
            <option key={value} value={value}>
              {value || "沿用当前等级"}
            </option>
          ))}
        </NativeSelect>
      )}
      {!allowed && <FieldDescription>模型 ID 格式无效。</FieldDescription>}
      <ConfirmationActions>
        <Button
          type="button"
          size="sm"
          disabled={!allowed || (!name && !effort)}
          onClick={() =>
            apply({ type: "model", choice: { ...(name ? { model: name } : {}), ...(effort ? { effort } : {}) } })
          }
        >
          {engine === "claude" ? "应用到下条消息" : "应用到当前会话"}
        </Button>
      </ConfirmationActions>
    </div>
  );
}
