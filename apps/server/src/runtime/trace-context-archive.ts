import {
  traceBaseInstructionLimit,
  type Conversation,
  type StoredExecution,
  type TraceContext,
  type TracePage,
} from "@cwb/runtime-core";
import { tracePrefix, type RuntimeStorage } from "@cwb/storage/runtime";
import { agentNativeHome, SecretOutput } from "./engine-configuration/launch.js";
import { readCodexBaseInstructions } from "./trace-rollout.js";
import { safeTraceDisplay, traceMaterial } from "./traces.js";

export function traceContextDisplay(text: string, secrets: string[]) {
  return safeTraceDisplay(new SecretOutput(secrets).push(text, true));
}

export class TraceContextArchive {
  private readonly viewedBaseInstructions = new Map<
    string,
    { executionId: string; threadIdentity: string; text: string; truncated: boolean }
  >();
  constructor(
    private readonly store: RuntimeStorage,
    private readonly codexHomeDirectory: () => string,
    private readonly sharedSecrets: () => string[],
    private readonly toolSecrets: (executionId: string) => string[],
  ) {}

  initialize(versions: ReadonlySet<string>): void {
    const traces = this.store.traces;
    traces.initializePreviews(() => {
      for (const execution of this.store.executions()) {
        const reference = execution.configuration;
        if (!reference || versions.has(`${reference.id}:${reference.revision}`)) continue;
        traces.savePreview("prompt", execution.conversationId, null);
        traces.savePreview("background", execution.id, null);
      }
    });
  }
  preserve(known: string[]): void {
    const traces = this.store.traces;
    const secrets = [...new Set([...known, ...this.sharedSecrets()])];
    const material = (text: string, additional: string[] = []) =>
      traceMaterial(text, (part) => new SecretOutput([...secrets, ...additional]).push(part, true));
    const executions = this.store.executions().filter(({ attempts }) => attempts > 0);
    const conversationSecrets = new Map<string, string[]>();
    for (const { conversationId, id } of executions) {
      const additional = this.toolSecrets(id);
      if (additional.length) {
        const current = conversationSecrets.get(conversationId) ?? [];
        conversationSecrets.set(conversationId, current.concat(additional));
      }
    }
    traces.preservePreviews(
      known,
      (text) => traceContextDisplay(text, secrets),
      () => {
        const previouslyArchived = new Set<string>();
        for (const conversation of this.store.conversations()) {
          const text = conversation.promptSnapshot?.text;
          if (traces.preview("prompt", conversation.id) !== undefined) {
            previouslyArchived.add(conversation.id);
            continue;
          }
          traces.savePreview(
            "prompt",
            conversation.id,
            text ? material(text, conversationSecrets.get(conversation.id)) : null,
          );
        }
        for (const preview of this.viewedBaseInstructions.values()) {
          const value = material(preview.text, this.toolSecrets(preview.executionId));
          const text = tracePrefix(value.text, traceBaseInstructionLimit);
          traces.savePreview("base", preview.threadIdentity, {
            text,
            truncated: preview.truncated || value.truncated || text !== value.text,
          });
        }
        for (const execution of executions) {
          if (traces.preview("background", execution.id) !== undefined) continue;
          const text = previouslyArchived.has(execution.conversationId)
            ? undefined
            : this.store.frozenExecutionMemory(execution.id);
          traces.savePreview("background", execution.id, text ? material(text, this.toolSecrets(execution.id)) : null);
        }
      },
    );
    this.viewedBaseInstructions.clear();
  }
  async read(
    page: TracePage,
    conversation: Conversation,
    execution: StoredExecution,
    engine: "codex" | "claude",
    attempt: number,
  ): Promise<TracePage> {
    const conversationId = conversation.id;
    const identity = this.store.traces.context(conversationId, execution.id, attempt);
    const savedAttempt = this.store.traces.attempt(execution.id, attempt);
    const terminal =
      execution.status === "completed" || execution.status === "cancelled" || execution.status === "failed";
    const attemptInfo =
      savedAttempt && ["running", "unknown"].includes(savedAttempt.state)
        ? execution.attempts !== attempt || execution.status === "unknown"
          ? { ...savedAttempt, state: "unknown" as const }
          : terminal
            ? { ...savedAttempt, state: execution.status as "completed" | "cancelled" | "failed" }
            : savedAttempt
        : savedAttempt;
    const secrets = [...this.sharedSecrets(), ...this.toolSecrets(execution.id)];
    const redactMaterial = (text: string) => new SecretOutput(secrets).push(text, true);
    const redactPreview = (preview: { text: string; truncated: boolean }) =>
      traceMaterial(preview.text, redactMaterial, preview.truncated);
    const historicPrompt = this.store.traces.preview("prompt", conversationId);
    const historicBackground = this.store.traces.preview("background", execution.id);
    const frozenMemory =
      attemptInfo?.memoryIncluded && historicBackground === undefined && historicPrompt === undefined
        ? this.store.frozenExecutionMemory(execution.id)
        : undefined;
    const prompt =
      conversation.promptSnapshot && (attemptInfo || identity)
        ? historicPrompt
          ? redactPreview(historicPrompt)
          : historicPrompt === null
            ? undefined
            : traceMaterial(conversation.promptSnapshot.text, redactMaterial)
        : undefined;
    const background =
      attemptInfo?.memoryIncluded && historicBackground
        ? redactPreview(historicBackground)
        : frozenMemory
          ? traceMaterial(frozenMemory, redactMaterial)
          : undefined;
    const context: TraceContext = {
      attempt,
      ...(attemptInfo ? { attemptInfo } : {}),
      ...(prompt ? { prompt } : {}),
      ...(background ? { background } : {}),
      ...(identity?.verifiedSkills ? { verifiedSkills: identity.verifiedSkills } : {}),
      engine,
      applicationPrompt: !!conversation.promptSnapshot?.text,
      limited:
        !!identity?.limited ||
        (!!conversation.promptSnapshot?.text && historicPrompt === null) ||
        (!!attemptInfo?.memoryIncluded && !background && (historicBackground === null || historicPrompt !== undefined)),
      ...(identity?.tools ? { tools: identity.tools } : {}),
      ...(engine === "claude" && identity?.engineRecorded ? { preset: "claude_code" } : {}),
    };
    if (engine === "codex" && identity) {
      const threadIdentity = JSON.stringify([conversationId, identity.nativeThreadId]);
      if (historicPrompt !== undefined || historicBackground !== undefined) {
        const preview = this.store.traces.preview("base", threadIdentity);
        const current = preview ? redactPreview(preview) : undefined;
        const text = current ? tracePrefix(current.text, traceBaseInstructionLimit) : undefined;
        return {
          ...page,
          context: {
            ...context,
            limited: context.limited || text === undefined,
            ...(current && text !== undefined
              ? { baseInstructions: { text, truncated: current.truncated || text !== current.text } }
              : {}),
          },
        };
      }
      try {
        const home = agentNativeHome(this.codexHomeDirectory(), execution.agentId, false);
        const raw = await readCodexBaseInstructions(home, identity.nativeThreadId);
        // A concurrent configuration change may have removed secrets while native history was read.
        if (this.store.traces.preview("prompt", conversationId) !== undefined)
          return this.read(page, conversation, execution, engine, attempt);
        if (raw) {
          const safe = traceContextDisplay(raw, [...this.sharedSecrets(), ...this.toolSecrets(execution.id)]);
          const text = tracePrefix(safe, traceBaseInstructionLimit);
          const baseInstructions = { text, truncated: text !== safe };
          this.viewedBaseInstructions.delete(threadIdentity);
          this.viewedBaseInstructions.set(threadIdentity, {
            executionId: execution.id,
            threadIdentity,
            ...baseInstructions,
          });
          if (this.viewedBaseInstructions.size > 128)
            this.viewedBaseInstructions.delete(this.viewedBaseInstructions.keys().next().value!);
          return { ...page, context: { ...context, baseInstructions } };
        }
      } catch {
        // Native history is best effort and does not change the trace page or execution.
      }
    }
    return { ...page, context };
  }
}
