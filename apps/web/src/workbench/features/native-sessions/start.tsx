import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  parseNativeCommand,
  type NativeSessionCacheTarget,
  type NativeSessionEngine,
  type NativeWirePending,
  type NativeWireReceipt,
  type Project,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { InputGroupAddon } from "../../components/ui/input-group";
import { ComposerSendButton, ComposerShortcutHint, MessageComposer } from "../../components/message-composer";
import { TextComposerEditor } from "../../components/text-composer-editor";
import { FormError, InlineStatus } from "../../components/ui/status";
import { PanelHeader } from "../../components/ui/panel";
import { Label } from "../../components/ui/label";
import { NativeSelect } from "../../components/ui/native-select";
import { MessageMarkdown } from "../../components/ui/message-markdown";
import { Confirmation, ConfirmationActions, ConfirmationText } from "../../components/ui/confirmation";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { randomId } from "../../random-id";
import { matchingNativeProject, nativeOutput } from "./protocol";

export type NativeStartIntent = { requestId: string; deviceId: string; text: string };
type Intent = NativeStartIntent;
const message = (value: unknown) => (value instanceof Error ? value.message : "无法核对首轮原生执行。");

export function NativeStart({
  client,
  saved,
  save,
  engine,
  cwd,
  directory,
  filters,
  projects,
  initialProjectId,
  text,
  setText,
  active,
  onBack,
  onOpen,
}: {
  client: NativeSessionsClient;
  saved?: Intent;
  save(value?: Intent): void;
  engine: NativeSessionEngine;
  cwd: string;
  directory: ReactNode;
  filters: ReactNode;
  projects: readonly Project[] | undefined;
  initialProjectId?: string;
  text: string;
  setText(text: string): void;
  active: boolean;
  onBack(): void;
  onOpen(target: NativeSessionCacheTarget): void;
}) {
  const prefix = useId();
  const [project, setProject] = useState<string>();
  const [intent, setIntent] = useState<Intent | undefined>(saved);
  const [receipt, setReceipt] = useState<NativeWireReceipt>();
  const [linked, setLinked] = useState<NativeSessionCacheTarget>();
  const [output, setOutput] = useState("");
  const [pending, setPending] = useState<NativeWirePending[]>([]);
  const [error, setError] = useState("");
  const [unknown, setUnknown] = useState(!!saved);
  const [busy, setBusy] = useState(false);
  const [confirmedTurn, setConfirmedTurn] = useState<string>();
  const [openedHere, setOpenedHere] = useState(false);
  const lock = useRef(false);
  const live = useRef(false);
  const after = useRef(0);
  const connectedRead = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const openedRef = useRef(onOpen);
  openedRef.current = onOpen;
  const defaultProject = projects?.find((item) => item.id === initialProjectId && !item.archived)?.id;
  const control = text.trim() && parseNativeCommand(text).kind !== "message";
  const running = receipt?.state === "active" || receipt?.state === "queued";
  const needCheck = unknown || receipt?.state === "unknown";

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!active || !intent || !running || needCheck) return;
    let current = true;
    let timeout: ReturnType<typeof setTimeout>;
    async function observe() {
      if (!intent) return;
      try {
        const batch = await nativeOutput(
          client,
          { engine, requestId: intent.requestId, after: after.current },
          "startEvents",
        );
        if (!current) return;
        after.current = batch.sequence;
        let target = linked;
        const released = new Set<string | number>();
        const received: NativeWirePending[] = [];
        for (const { event, requestId } of batch.events) {
          if (requestId !== intent.requestId) continue;
          if (
            event.type === "linked" &&
            event.association.deviceId === intent.deviceId &&
            event.association.engine === engine
          ) {
            const association = event.association;
            target = {
              associationId: association.id,
              source: {
                deviceId: association.deviceId,
                engine: association.engine,
                environmentId: association.environmentId,
              },
            };
            setLinked(target);
          } else if (event.type === "output") setOutput((previous) => (previous + event.delta).slice(-64_000));
          else if (event.type === "started") setConfirmedTurn(event.nativeTurnId);
          else if (event.type === "request" && event.request.executionRequestId === intent.requestId)
            received.push(event.request);
          else if (event.type === "request-resolved") released.add(event.requestId);
        }
        if (received.length || released.size)
          setPending((previous) =>
            [...previous, ...received].filter(
              (item, index, rows) =>
                !released.has(item.requestId) && rows.findIndex((row) => row.requestId === item.requestId) === index,
            ),
          );
        if (batch.gap) setOutput("");
        const latest = await nativeOutput(client, { engine, requestId: intent.requestId }, "executionReceipt");
        if (!current || !latest) return;
        if (!target && latest.associationId) {
          const directory = await nativeOutput(client, {}, "associations");
          if (!current) return;
          const entry = directory.entries.find(
            (row) => row.id === latest.associationId && row.engine === engine && row.deviceId === intent.deviceId,
          );
          if (entry) {
            target = {
              associationId: entry.id,
              source: { engine: entry.engine, deviceId: entry.deviceId, environmentId: entry.environmentId },
            };
            setLinked(target);
          }
        }
        if (
          target &&
          (batch.gap || !connectedRead.current) &&
          (latest.state === "queued" || latest.state === "active")
        ) {
          const state = await nativeOutput(client, target, "state");
          if (!current) return;
          setPending(state.pending.filter((item) => item.executionRequestId === intent.requestId));
          connectedRead.current = true;
        }
        setReceipt(latest);
        if (latest.state === "completed" && target) {
          setOpenedHere(true);
          save();
          if (activeRef.current) openedRef.current(target);
          return;
        }
        if (latest.state === "active" || latest.state === "queued") timeout = setTimeout(() => void observe(), 600);
        else if (latest.state !== "unknown" && target) save();
      } catch (failure) {
        if (current) {
          setUnknown(true);
          setError(message(failure));
        }
      }
    }
    void observe();
    return () => {
      current = false;
      clearTimeout(timeout);
    };
  }, [active, client, engine, intent, linked, needCheck, running]);

  async function submit() {
    if (lock.current || intent || !cwd.trim() || !text.trim() || control) return;
    const identity = client.identity();
    if (!identity) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const first = { requestId: randomId(), deviceId: identity.deviceId, text };
    let dispatched = false;
    try {
      const selected = await nativeOutput(client, { path: cwd.trim() }, "selectDirectory");
      if (!live.current || !activeRef.current) return;
      dispatched = true;
      save(first);
      setIntent(first);
      const response = await nativeOutput(
        client,
        {
          engine,
          directoryId: selected.directoryId,
          requestId: first.requestId,
          input: first.text,
          projectId: (project ?? defaultProject ?? matchingNativeProject(projects ?? [], selected.cwd)) || null,
        },
        "start",
      );
      if (live.current) setReceipt(response);
    } catch (failure) {
      const status = failure && typeof failure === "object" && "statusCode" in failure ? failure.statusCode : undefined;
      const outcome =
        failure && typeof failure === "object" && "nativeStatus" in failure ? failure.nativeStatus : undefined;
      const uncertain =
        dispatched &&
        !(typeof status === "number" && status >= 400 && status < 500) &&
        outcome !== "offline" &&
        outcome !== "instance-changed" &&
        outcome !== "unsupported";
      if (!uncertain) save();
      if (!live.current) return;
      if (uncertain) setUnknown(true);
      else setIntent(undefined);
      setError(message(failure));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }

  async function check() {
    if (!intent || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const capability = await client.connect();
      if (client.identity()?.deviceId !== intent.deviceId)
        throw Error("message" in capability ? capability.message : "原设备身份已变化。");
      const latest = await nativeOutput(client, { engine, requestId: intent.requestId }, "executionReceipt");
      if (!live.current) return;
      if (!latest) {
        setError("尚未读到原首发回执，请稍后再核对。");
        return;
      }
      if (latest.associationId) {
        const directory = await nativeOutput(client, {}, "associations");
        if (!live.current) return;
        const entry = directory.entries.find(
          (row) => row.id === latest.associationId && row.engine === engine && row.deviceId === intent.deviceId,
        );
        if (entry) {
          const target = {
            associationId: entry.id,
            source: { engine: entry.engine, deviceId: entry.deviceId, environmentId: entry.environmentId },
          };
          setLinked(target);
          if (latest.state === "completed" && activeRef.current) {
            save();
            openedRef.current(target);
            return;
          }
        } else if (latest.state === "completed") {
          setError("首轮已完成，尚未读取到对应关联，请再次核对。");
          return;
        }
      }
      setReceipt(latest);
      setUnknown(latest.state === "unknown");
      setError(latest.message ?? "");
      connectedRead.current = false;
    } catch (failure) {
      if (live.current) setError(message(failure));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }

  async function act(work: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (failure) {
      if (live.current) {
        setError(message(failure));
        const status =
          failure && typeof failure === "object" && "statusCode" in failure ? failure.statusCode : undefined;
        if (!(typeof status === "number" && status >= 400 && status < 500)) setUnknown(true);
      }
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }

  return (
    <section className="flex flex-auto flex-col gap-2 overflow-auto" aria-label="新建原生会话">
      <PanelHeader back={{ label: "返回导入原生会话", onBack }}>
        <h2>新建原生会话</h2>
      </PanelHeader>
      <div className="mx-auto grid w-full max-w-conversation-reading gap-2 px-3 py-2">
        {filters}
        <fieldset disabled={!!intent || busy} className="grid gap-2">
          {directory}
        </fieldset>
        <Label htmlFor={prefix + "-project"}>项目归属</Label>
        <NativeSelect
          id={prefix + "-project"}
          disabled={!!intent || busy || !projects}
          value={project ?? defaultProject ?? matchingNativeProject(projects ?? [], cwd.trim())}
          onChange={(event) => setProject(event.currentTarget.value)}
        >
          <option value="">不指定项目</option>
          {projects?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </NativeSelect>
        {error && <FormError>{error}</FormError>}
        {running && !needCheck && <InlineStatus pending>正在执行原生首轮…</InlineStatus>}
        {receipt && !running && !needCheck && (
          <InlineStatus>
            {receipt.message ??
              (receipt.state === "completed"
                ? "首轮已完成"
                : receipt.state === "cancelled"
                  ? "首轮已停止"
                  : "首轮未完成")}
          </InlineStatus>
        )}
        {output && <MessageMarkdown text={output} />}
        <div className="flex flex-wrap gap-2">
          {running && !needCheck && intent && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || (!!receipt?.associationId && !linked)}
              onClick={() =>
                void act(async () => {
                  const nativeTurnId = confirmedTurn ?? receipt?.nativeTurnId;
                  if (linked && nativeTurnId) {
                    await nativeOutput(client, linked, "state");
                    return nativeOutput(client, { ...linked, nativeTurnId, requestId: intent.requestId }, "stop");
                  }
                  return nativeOutput(client, { engine, requestId: intent.requestId, nativeTurnId }, "stopNew");
                })
              }
            >
              停止首轮
            </Button>
          )}
          {needCheck && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void check()}>
              只读核对首轮
            </Button>
          )}
          {linked && !running && !openedHere && (
            <Button size="sm" variant="outline" onClick={() => onOpen(linked)}>
              打开原生会话历史
            </Button>
          )}
          {intent && !running && !needCheck && receipt?.state !== "completed" && !linked && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                save();
                setIntent(undefined);
                setReceipt(undefined);
                setOutput("");
                setError("");
                after.current = 0;
              }}
            >
              返回首发草稿
            </Button>
          )}
        </div>
        {linked &&
          !needCheck &&
          connectedRead.current &&
          pending.map((request) => (
            <NativeFirstRequest
              key={request.requestId}
              request={request}
              busy={busy}
              onApprove={(decision) =>
                void act(() =>
                  nativeOutput(
                    client,
                    {
                      ...linked,
                      requestId: request.executionRequestId,
                      pendingRequestId: request.requestId,
                      nativeTurnId: request.nativeTurnId,
                      decision,
                    },
                    "approval",
                  ),
                )
              }
              onAnswer={(answers) =>
                void act(() =>
                  nativeOutput(
                    client,
                    {
                      ...linked,
                      requestId: request.executionRequestId,
                      pendingRequestId: request.requestId,
                      nativeTurnId: request.nativeTurnId,
                      answers,
                    },
                    "answer",
                  ),
                )
              }
            />
          ))}
      </div>
      {!intent && (
        <MessageComposer
          aria-label="发送原生首消息"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <TextComposerEditor
            label="第一条原生消息"
            text={text}
            onText={setText}
            placeholder="输入第一条消息…"
            describedBy={prefix + "-shortcut"}
          />
          {control && <FormError>请先输入普通消息。原生控制命令不能作为第一条消息发送。</FormError>}
          <InputGroupAddon align="block-end" className="justify-end">
            <ComposerShortcutHint id={prefix + "-shortcut"} />
            <ComposerSendButton
              label="发送并开始原生会话"
              disabled={busy || !projects || !cwd.trim() || !text.trim() || !!control}
            />
          </InputGroupAddon>
        </MessageComposer>
      )}
    </section>
  );
}

function NativeFirstRequest({
  request,
  busy,
  onApprove,
  onAnswer,
}: {
  request: NativeWirePending;
  busy: boolean;
  onApprove(decision: "accept" | "decline" | "cancel"): void;
  onAnswer(answers: Record<string, string[]>): void;
}) {
  const prefix = useId();
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  return (
    <Confirmation>
      <strong>{request.title}</strong>
      {[request.approval?.command, request.approval?.path, request.approval?.host, request.approval?.reason]
        .filter(Boolean)
        .map((item, index) => (
          <ConfirmationText key={index}>{item}</ConfirmationText>
        ))}
      <ConfirmationActions>
        {request.approval?.decisions.map((decision) => (
          <Button key={decision} variant="outline" size="sm" disabled={busy} onClick={() => onApprove(decision)}>
            {decision === "accept" ? "允许本次" : decision === "decline" ? "拒绝" : "取消请求"}
          </Button>
        ))}
      </ConfirmationActions>
      {request.questions?.map((question, index) => (
        <fieldset key={question.id}>
          <legend>{question.question}</legend>
          {!question.options.length && (
            <Input
              aria-label={question.question}
              disabled={busy}
              value={answers[question.id]?.[0] ?? ""}
              onChange={(event) => setAnswers({ ...answers, [question.id]: [event.currentTarget.value] })}
            />
          )}
          {question.options.length > 0 &&
            (question.multiSelect ? (
              question.options.map((option, optionIndex) => {
                const id = `${prefix}-${index}-${optionIndex}`;
                const selected = answers[question.id] ?? [];
                return (
                  <div key={optionIndex} className="flex items-center gap-2">
                    <Checkbox
                      id={id}
                      checked={selected.includes(option)}
                      disabled={busy}
                      onCheckedChange={(checked) =>
                        setAnswers({
                          ...answers,
                          [question.id]:
                            checked === true ? [...selected, option] : selected.filter((value) => value !== option),
                        })
                      }
                    />
                    <Label htmlFor={id}>{option}</Label>
                  </div>
                );
              })
            ) : (
              <NativeSelect
                aria-label={question.question}
                value={answers[question.id]?.[0] ?? ""}
                disabled={busy}
                onChange={(event) => setAnswers({ ...answers, [question.id]: [event.currentTarget.value] })}
              >
                <option value="">请选择</option>
                {question.options.map((option, index) => (
                  <option key={index} value={option}>
                    {option}
                  </option>
                ))}
              </NativeSelect>
            ))}
        </fieldset>
      ))}
      {request.questions?.length ? (
        <Button
          size="sm"
          disabled={busy || !request.questions.every((q) => answers[q.id]?.some((answer) => answer.trim()))}
          onClick={() => onAnswer(answers)}
        >
          提交原生回答
        </Button>
      ) : null}
    </Confirmation>
  );
}
