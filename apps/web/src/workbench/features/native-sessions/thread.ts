import { NativePictureUploadError, uploadNativePictures, type NativeDraftAttachments } from "./attachments";
import { useEffect, useRef, useState } from "react";
import {
  parseNativeCommand,
  type NativeSessionCacheTarget,
  type NativeSessionCacheView,
  type NativeClaudePermission,
  type NativeModelPreferences,
  type NativeWireActivity,
  type NativeWireState,
} from "@cwb/runtime-core";
import { randomId } from "../../random-id";
import type { NativeSessionsClient } from "../../native-sessions-client";
import { nativeOutput } from "./protocol";

type Uncertain = {
  requestId: string;
  operation: "enqueue" | "steer" | "cancel" | "stop" | "approval" | "answer" | "confirm" | "refresh" | "command";
  pendingRequestId?: string | number;
  text?: string;
  acceptAttachments?(): void;
};
export type NativeNextTurn = {
  preferences?: NativeModelPreferences;
  permissionMode?: NativeClaudePermission;
  confirmDangerous?: true;
};
type Draft = { text: string; uncertain?: Uncertain };
const drafts = new WeakMap<object, Map<string, Draft>>();
const errorText = (error: unknown) => (error instanceof Error ? error.message : "无法核对原生会话操作，请重新读取。");
const status = (error: unknown) =>
  error && typeof error === "object" && "nativeStatus" in error ? error.nativeStatus : undefined;
const httpCode = (error: unknown) =>
  error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;

export function useNativeThread(
  client: NativeSessionsClient,
  target: NativeSessionCacheTarget,
  active: boolean,
  onReopened?: () => void,
) {
  const onReopenedRef = useRef(onReopened);
  onReopenedRef.current = onReopened;
  const scope = client.localScope(target);
  const windowDrafts = drafts.get(scope.owner) ?? new Map<string, Draft>();
  if (!drafts.has(scope.owner)) drafts.set(scope.owner, windowDrafts);
  const saved = windowDrafts.get(scope.key);
  const [draft, showDraft] = useState(saved?.text ?? "");
  const draftRef = useRef(draft);
  const [uncertain, showUncertain] = useState(saved?.uncertain);
  const uncertainRef = useRef(uncertain);
  const [history, setHistory] = useState<NativeSessionCacheView>();
  const [activity, setActivity] = useState<NativeWireActivity>();
  const [liveOutput, setLiveOutput] = useState<{ requestId: string; text: string }>();
  const [ownTurn, setOwnTurn] = useState<{ requestId: string; text: string; version?: string }>();
  const [connected, setConnected] = useState(false);
  const [activitySupported, setActivitySupported] = useState(true);
  const [failure, setFailure] = useState("");
  const [issue, setIssue] = useState("");
  const [pictureIssue, setPictureIssue] = useState<NativePictureUploadError>();
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<NativeWireState>();
  const [risk, setRisk] = useState(false);
  const [sourceReady, setSourceReady] = useState(false);
  const [confirmation, setConfirmation] = useState<{ token: string; revision: number }>();
  const buttonLock = useRef(false);
  const visibility = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  function remember(text: string, outcome?: Uncertain) {
    if (text || outcome) windowDrafts.set(scope.key, { text, uncertain: outcome });
    else windowDrafts.delete(scope.key);
  }
  function setDraft(value: string) {
    draftRef.current = value;
    remember(value, uncertainRef.current);
    showDraft(value);
  }
  function setUncertain(value?: Uncertain) {
    uncertainRef.current = value;
    remember(draftRef.current, value);
    showUncertain(value);
  }

  useEffect(() => {
    const epoch = ++visibility.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lease: string | undefined;
    let after = 0;
    let extended = true;
    let pendingHistory = false;
    const current = () => active && visibility.current === epoch;
    setConnected(false);
    setBusy(buttonLock.current);
    setSourceReady(false);
    setReview(undefined);
    setConfirmation(undefined);
    setRisk(false);
    if (!active) return;
    async function sendWatch() {
      if (!lease) return;
      try {
        const result = await nativeOutput(
          client,
          { ...target, watchId: lease, after, ...(extended ? { includeActivity: true as const } : {}) },
          "watch",
        ).catch(async (error: unknown) => {
          if (!extended || httpCode(error) !== 400 || !lease || !current()) throw error;
          extended = false;
          setActivitySupported(false);
          return nativeOutput(client, { ...target, watchId: lease, after }, "watch");
        });
        if (!current() || !result) return;
        after = result.sequence;
        if (result.activity) {
          setActivity(result.activity);
          setLiveOutput((previous) =>
            previous &&
            result.activity!.queue.some((item) => item.state === "active" && item.requestId === previous.requestId)
              ? previous
              : undefined,
          );
        }
        if (result.gap) setLiveOutput(undefined);
        pendingHistory ||= result.gap;
        for (const { requestId, event } of result.events) {
          if (event.type === "history") pendingHistory = true;
          if (
            event.type === "output" &&
            requestId &&
            (!result.activity ||
              result.activity.queue.some((item) => item.state === "active" && item.requestId === requestId))
          ) {
            const delta = event.delta;
            setLiveOutput((previous) => ({
              requestId,
              text: (previous?.requestId === requestId ? previous.text + delta : delta).slice(-64_000),
            }));
          }
        }
        if (pendingHistory && !buttonLock.current) {
          const latest = await nativeOutput(client, target, "history").catch((error: unknown) => {
            if (status(error) === "offline" && buttonLock.current) return undefined;
            throw error;
          });
          if (latest) pendingHistory = false;
          if (latest && current()) {
            setReview((previous) =>
              previous?.history.cache?.version === latest.cache?.version && latest.state === "ready"
                ? previous
                : undefined,
            );
            setHistory((previous) =>
              latest.cache || !previous?.cache ? latest : { ...latest, cache: previous.cache },
            );
          }
        }
        if (current()) timer = setTimeout(() => void sendWatch(), 850);
      } catch (error) {
        if (current()) {
          setConnected(false);
          setFailure(errorText(error));
        }
      }
    }
    void (async () => {
      try {
        if (reload) {
          const result = await client.connect();
          if (!client.identity()) throw Error("message" in result ? result.message : "设备尚未连接。");
        }
        if (client.identity()?.deviceId !== target.source.deviceId) throw Error("执行设备身份已变化。");
        const opened = await nativeOutput(client, target, "open");
        lease = opened.watchId;
        if (!current()) {
          void nativeOutput(client, { ...target, watchId: lease }, "close").catch(() => {});
          return;
        }
        setHistory((previous) =>
          opened.state.history.cache || !previous?.cache
            ? opened.state.history
            : { ...opened.state.history, cache: previous.cache },
        );
        setActivity(opened.state);
        setFailure("");
        setActivitySupported(true);
        setConnected(true);
        if (reload) onReopenedRef.current?.();
        timer = setTimeout(() => void sendWatch(), 850);
      } catch (error) {
        if (current()) setFailure(errorText(error));
      }
    })();
    return () => {
      visibility.current++;
      clearTimeout(timer);
      if (lease) void nativeOutput(client, { ...target, watchId: lease }, "close").catch(() => {});
    };
  }, [active, client, target, reload]);

  async function apply(action: () => Promise<void>, attempted?: Uncertain) {
    if (buttonLock.current || !activeRef.current) return;
    buttonLock.current = true;
    const epoch = visibility.current;
    const current = () => activeRef.current && visibility.current === epoch;
    setBusy(true);
    setIssue("");
    setPictureIssue(undefined);
    try {
      await action();
    } catch (error) {
      const code = httpCode(error);
      if (
        attempted &&
        !(typeof code === "number" && code >= 400 && code < 500) &&
        !["offline", "instance-changed", "unsupported"].includes(String(status(error)))
      )
        setUncertain(attempted);
      if (current()) {
        if (error instanceof NativePictureUploadError) setPictureIssue(error);
        else setIssue(errorText(error));
        if (status(error) === "offline" || status(error) === "instance-changed") {
          setConnected(false);
          setFailure(errorText(error));
        }
      }
    } finally {
      buttonLock.current = false;
      setBusy(false);
    }
  }

  function readBack(fresh: NativeWireState) {
    setActivity(fresh);
    setHistory((previous) =>
      fresh.history.cache || !previous?.cache ? fresh.history : { ...fresh.history, cache: previous.cache },
    );
  }

  const running = activity?.queue.find((entry) => entry.state === "active");
  const head = activity?.queue.find((entry) => entry.state === "queued" || entry.state === "unknown");
  const online = active && connected && activitySupported;
  const canSend = online && !uncertain && !busy && history?.state === "ready" && !activity?.pause;

  function submit(
    steer = false,
    next?: NativeNextTurn,
    attachments?: NativeDraftAttachments,
    acceptAttachments?: () => void,
  ) {
    if (!canSend || (!draft.trim() && !attachments?.images.length && !attachments?.paths) || buttonLock.current)
      return false;
    if (steer && (attachments?.images.length || attachments?.paths)) {
      setIssue("插话不能携带图片或路径引用。请移除附件，或排队发送。");
      return false;
    }
    const text = draft;
    if (parseNativeCommand(text).kind !== "message") {
      setIssue("此输入是原生控制命令，未作为消息发送。");
      return false;
    }
    const requestId = randomId();
    const turnId = running?.nativeTurnId;
    if (steer && (target.source.engine !== "codex" || !turnId || !running || !!activity?.pending.length)) return false;
    const epoch = visibility.current;
    const attempted = { requestId, operation: steer ? "steer" : "enqueue", text, acceptAttachments } as const;
    // Freeze the identity before dispatch. Leaving the view cannot make the same draft dispatchable again.
    void apply(async () => {
      const imageIds = attachments?.images.length
        ? await uploadNativePictures(
            client,
            target,
            requestId,
            attachments.images,
            () => activeRef.current && visibility.current === epoch,
          )
        : undefined;
      if (!activeRef.current || visibility.current !== epoch) return;
      setUncertain(attempted);
      try {
        const receipt =
          steer && running && turnId
            ? await nativeOutput(
                client,
                { ...target, requestId: running.requestId, nativeTurnId: turnId, operationId: requestId, input: text },
                "steer",
              )
            : await nativeOutput(
                client,
                {
                  ...target,
                  requestId,
                  input: attachments?.input ?? text,
                  ...next,
                  ...(imageIds ? { imageIds } : {}),
                  ...(attachments?.paths ? { paths: attachments.paths } : {}),
                },
                "enqueue",
              );
        if (receipt.state === "unknown") return;
        if (receipt.state === "queued" || receipt.state === "active" || receipt.state === "completed") {
          if (draftRef.current === text) setDraft("");
          acceptAttachments?.();
          if (visibility.current === epoch && !steer) {
            setOwnTurn({ requestId, text, version: history?.cache?.version });
            if (receipt.state === "queued" || receipt.state === "active")
              setActivity((previous) =>
                previous && previous.queue.some((row) => row.requestId === requestId)
                  ? previous
                  : previous && { ...previous, queue: [...previous.queue, { ...receipt, input: text }] },
              );
          }
        } else if (visibility.current === epoch) setIssue(receipt.message ?? "原生消息未接受。");
        setUncertain(undefined);
      } catch (error) {
        const code = httpCode(error);
        if (
          (typeof code === "number" && code >= 400 && code < 500) ||
          ["offline", "instance-changed", "unsupported"].includes(String(status(error)))
        )
          setUncertain(undefined);
        throw error;
      }
    });
    return true;
  }

  function checkReceipt() {
    if (!online || !uncertain) return;
    void apply(async () => {
      const { operation, requestId, pendingRequestId } = uncertain;
      const fresh = await nativeOutput(client, target, "state");
      readBack(fresh);
      if (operation === "refresh") {
        setIssue("请在更新前重新读取原生配置。");
        setUncertain(undefined);
        return;
      }
      if (operation === "confirm") {
        if (!fresh.pause) setUncertain(undefined);
        else setIssue("尚未确认继续操作，请核对最新历史。");
        return;
      }
      if (operation === "command") {
        const command = await nativeOutput(client, { ...target, requestId }, "commandReceipt");
        if (!command || ["accepted", "unknown", "unconfirmed", "active"].includes(command.state))
          setIssue(command?.state === "accepted" ? "原生命令仍在处理。" : "尚未核实原生命令的结果。");
        else {
          setIssue(
            command.reason ??
              (command.state === "completed" || command.state === "confirmed"
                ? "原生命令已确认。"
                : "原生命令未完成。"),
          );
          setUncertain(undefined);
        }
        return;
      }
      const found = await nativeOutput(
        client,
        { association: target, engine: target.source.engine, requestId },
        "executionReceipt",
      );
      if (!found) {
        setIssue("未找到原请求回执，尚不能确认本次操作。");
        return;
      }
      if (
        (operation === "stop" && found.state === "active") ||
        (operation === "cancel" && found.state === "queued") ||
        ((operation === "approval" || operation === "answer") &&
          fresh.pending.some((row) => row.executionRequestId === requestId && row.requestId === pendingRequestId))
      ) {
        setIssue("原操作仍未确认，请稍后重新核对。");
        return;
      }
      if (
        (operation === "enqueue" || operation === "steer") &&
        ["queued", "active", "completed", "unknown"].includes(found.state)
      ) {
        if (draftRef.current === uncertain.text) setDraft("");
        uncertain.acceptAttachments?.();
      } else if (found.message) setIssue(found.message);
      setUncertain(undefined);
    });
  }

  function inspectHistory() {
    if (!online || uncertain) return;
    setReview(undefined);
    setRisk(false);
    void apply(async () => {
      const fresh = await nativeOutput(client, target, "state");
      readBack(fresh);
      if (fresh.history.state === "ready" && fresh.historyVersion) setReview(fresh);
      else setIssue("暂时无法核对最新历史。");
    });
  }

  function continueQueue(permission?: Pick<NativeNextTurn, "permissionMode" | "confirmDangerous">) {
    if (
      !online ||
      !head ||
      !review?.historyVersion ||
      uncertain ||
      (activity?.pause === "risk" && !risk) ||
      (activity?.pause === "configuration" && !sourceReady)
    )
      return;
    const previousHead = review.queue.find((row) => row.state === "queued" || row.state === "unknown");
    if (
      previousHead?.requestId !== head.requestId ||
      review.revision !== activity?.revision ||
      review.pause !== activity?.pause
    ) {
      setReview(undefined);
      setIssue("队列已变化，请重新核对历史。");
      return;
    }
    const version = review.historyVersion;
    setReview(undefined);
    void apply(
      async () => {
        await nativeOutput(
          client,
          {
            ...target,
            requestId: head.requestId,
            revision: review.revision,
            historyVersion: version,
            ...(risk ? { acknowledgeRisk: true } : {}),
            ...(activity.pause === "permission" ? permission : undefined),
          },
          "confirm",
        );
      },
      { operation: "confirm", requestId: head.requestId },
    );
  }

  function refreshSource(confirm = false) {
    if (!online || !activity || uncertain) return;
    const requestId = randomId();
    const revision = activity.revision;
    const token = confirm ? confirmation : undefined;
    if (confirm && (!token || token.revision !== revision)) {
      setConfirmation(undefined);
      setIssue("原生关联已变化，请重新读取配置。");
      return;
    }
    setConfirmation(undefined);
    setReview(undefined);
    void apply(
      async () => {
        const result = await nativeOutput(
          client,
          {
            ...target,
            revision,
            requestId,
            command: {
              type: "refresh",
              ...(token ? { confirmation: token.token } : {}),
            },
          },
          "command",
        );
        if (result.state === "confirm-source" && result.confirmation) {
          setConfirmation({ token: result.confirmation, revision });
        } else if (result.state === "refreshed") {
          setSourceReady(true);
          setIssue("原生配置已读取。继续队列前请核对最新历史。");
        } else setIssue(result.reason ?? "原生配置未确认。");
      },
      { operation: "refresh", requestId },
    );
  }

  return {
    draft,
    setDraft,
    history,
    activity,
    liveOutput,
    ownTurn,
    running,
    head,
    online,
    connected,
    activitySupported,
    failure,
    issue,
    pictureIssue,
    busy,
    canSend,
    uncertain,
    review,
    risk,
    setRisk,
    confirmation,
    sourceReady,
    reconnect: () => setReload((value) => value + 1),
    submit,
    setIssue,
    setUncertain,
    checkReceipt,
    inspectHistory,
    continueQueue,
    refreshSource,
    cancelSource: () => setConfirmation(undefined),
    apply,
  };
}
