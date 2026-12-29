import { CodexClient, CodexRpcError, type RpcNotification } from "@cwb/codex-client";
import {
  nativeCodexApproval,
  nativeCodexSandbox,
  nativePreferenceName,
  nativeProviderName,
  nativeReasoningEffort,
  type NativeCodexSettings,
} from "@cwb/runtime-core";

const row = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function codexNativeSettings(value: unknown): NativeCodexSettings {
  const fields = row(value);
  return {
    model: nativePreferenceName(fields.model),
    provider: nativeProviderName(fields.modelProvider ?? fields.model_provider),
    effort: nativeReasoningEffort("codex", fields.effort ?? fields.reasoningEffort ?? fields.model_reasoning_effort),
    approvalPolicy: nativeCodexApproval(fields.approvalPolicy),
    sandbox: nativeCodexSandbox(row(fields.sandboxPolicy ?? fields.sandbox).type),
  };
}

export interface CodexNativeUpdate {
  readonly model?: string;
  readonly effort?: string;
  readonly approvalPolicy?: NativeCodexSettings["approvalPolicy"];
  readonly sandbox?: "readOnly" | "workspaceWrite" | "dangerFullAccess";
}

export type CodexNativeUpdateResult =
  { state: "confirmed" | "restricted"; actual: NativeCodexSettings } | { state: "rejected" | "unconfirmed" };

export async function updateCodexNativeSettings(
  client: CodexClient,
  threadId: string,
  change: CodexNativeUpdate,
): Promise<CodexNativeUpdateResult> {
  let receive!: (settings?: NativeCodexSettings) => void;
  const updated = new Promise<NativeCodexSettings | undefined>((resolve) => (receive = resolve));
  const matches = (actual: NativeCodexSettings) =>
    Object.entries(change).every(([key, value]) => actual[key as keyof CodexNativeUpdate] === value);
  let observed: NativeCodexSettings | undefined;
  const onSettings = ({ method, params }: RpcNotification) => {
    const value = row(params);
    if (method === "thread/settings/updated" && value.threadId === threadId) {
      const actual = codexNativeSettings(value.threadSettings);
      if (!Object.keys(change).some((key) => actual[key as keyof CodexNativeUpdate] !== undefined)) return;
      observed = actual;
      if (matches(actual)) receive(actual);
    }
  };
  client.on("notification", onSettings);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { sandbox, ...fields } = change;
    await client.request("thread/settings/update", {
      threadId,
      ...fields,
      ...(sandbox
        ? {
            sandboxPolicy: sandbox === "dangerFullAccess" ? { type: sandbox } : { type: sandbox, networkAccess: false },
          }
        : {}),
    });
    timer = setTimeout(() => receive(observed), 1200);
    const actual = await updated;
    if (!actual) return { state: "unconfirmed" };
    return { state: matches(actual) ? "confirmed" : "restricted", actual };
  } catch (error) {
    return { state: error instanceof CodexRpcError ? "rejected" : "unconfirmed" };
  } finally {
    clearTimeout(timer);
    client.off("notification", onSettings);
  }
}
