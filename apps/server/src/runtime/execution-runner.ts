import {
  EngineFailure,
  EngineOutcomeUnknown,
  type TraceAttemptInfo,
  BeforeStartConfigurationConflict,
  type EngineStartRequest,
  type NativeAdapter,
  type RuntimeEventEnvelope,
} from "@cwb/runtime-core";
import type { AgentMemory } from "./agent-memory.js";
import { withKnowledgeReferences } from "./knowledge-execution.js";
import type { KnowledgeTools } from "./knowledge/tools.js";
import type { KnowledgeService } from "./knowledge-service.js";
import type { RuntimeStorage } from "@cwb/storage/runtime";
import type { ResourceService } from "./resources/service.js";
import type { GroupTools } from "./groups/tools.js";
import type { BrowserTools } from "./browser/tools.js";
import type { BrowserService } from "./browser/service.js";
import type { ConversationTitles } from "./conversation-titles.js";
import type { EngineConfigurationService } from "./engine-configuration/service.js";
import { EngineConfigurationError, type EngineConfiguration } from "./engine-configuration/types.js";
import { RuntimeServiceError } from "./service-errors.js";
import { ResourceError } from "./resources/mcp-definition.js";
import { reimportChatgptMessage } from "./engine-configuration/chatgpt-auth.js";
import { SecretOutput, configurationSecrets, redact } from "./engine-configuration/launch.js";
import { traceMaterial, safeTraceDisplay } from "./traces.js";
import { effectiveConfiguration, freezeEffectivePreferences } from "./execution-preferences/effective.js";
interface ExecutionContext {
  store: RuntimeStorage;
  resources: ResourceService;
  groupTools: GroupTools;
  browserTools: BrowserTools;
  browsers: BrowserService;
  titles: ConversationTitles;
  knowledge: KnowledgeService;
  knowledgeTools: KnowledgeTools;
  memory: AgentMemory;
  engineConfigurations: EngineConfigurationService;
  assertHealthy(): void;
  executionConfiguration(id: string): EngineConfiguration;
  commit(work: () => RuntimeEventEnvelope | undefined): void;
  safeFailure(id: string, error: unknown): Error;
  persistFailure(id: string, error: unknown): void;
  trackNativeCompletion<T>(id: string, attempt: number, completion: Promise<T>): Promise<T>;
}
export function startDurable(context: ExecutionContext, request: EngineStartRequest, adapter: NativeAdapter) {
  const tools = [context.groupTools, context.browserTools, context.knowledgeTools];
  const releaseTools = () => {
    for (const tool of tools) tool.release(request.execution.id, request.execution.attempts);
  };
  context.assertHealthy();
  if (context.store.hasUnknown(request.execution.agentId)) throw new RuntimeServiceError("Agent requires review");
  let profile: EngineConfiguration;
  let effectivePreferences: import("@cwb/runtime-core").EffectiveExecutionPreferences;
  let resources: ReturnType<ResourceService["freeze"]>;
  try {
    profile = context.executionConfiguration(request.execution.id);
    if (
      profile.authentication.kind === "chatgpt" &&
      (profile.authentication.expiresAt <= Date.now() ||
        context.engineConfigurations.store.invalidated(profile.id, profile.revision))
    )
      throw new EngineConfigurationError(reimportChatgptMessage, 422);
    resources = context.resources.freeze(
      request.execution.agentId,
      context.store.execution(request.execution.id)?.resources,
      request.execution.id,
    );
    for (const tool of tools) tool.prepare(request);
    // No await/publication after this final read and before the durable starting snapshot.
    const current = context.store.execution(request.execution.id)!;
    profile = context.executionConfiguration(request.execution.id);
    effectivePreferences = freezeEffectivePreferences(
      profile,
      current,
      context.store.conversations().find((value) => value.id === current.conversationId)!,
      context.store.agents().find((value) => value.id === current.agentId)?.executionPreferences,
    );
    profile = effectiveConfiguration(profile, { ...current, effectivePreferences });
    if (
      profile.authentication.kind === "chatgpt" &&
      (profile.authentication.expiresAt <= Date.now() ||
        context.engineConfigurations.store.invalidated(profile.id, profile.revision))
    )
      throw new EngineConfigurationError(reimportChatgptMessage, 422);
  } catch (error) {
    releaseTools();
    if (request.execution.attempts === 1 && error instanceof EngineConfigurationError) {
      const current = context.store.execution(request.execution.id)!;
      context.commit(() =>
        context.store.saveExecution({ ...current, status: "configuration-blocked", attempts: 0, error: error.message }),
      );
      throw new BeforeStartConfigurationConflict(error.message);
    }
    const failure = new EngineFailure(
      error instanceof ResourceError || error instanceof EngineConfigurationError
        ? error.message
        : "应用引擎或资源配置不可用，尚未启动原生执行。",
      false,
    );
    context.commit(() =>
      context.store.saveExecution({
        ...context.store.execution(request.execution.id)!,
        status: "failed",
        error: failure.message,
      }),
    );
    throw failure;
  }
  const resourceSecrets = [
    ...context.resources.secrets(resources),
    ...tools.flatMap((tool) => tool.secrets(request.execution.id)),
  ];
  const output = new SecretOutput([...configurationSecrets(profile), ...resourceSecrets]);
  const attemptStartedAt = new Date().toISOString();
  context.commit(() =>
    context.store.saveExecution({
      ...context.store.execution(request.execution.id)!,
      configuration: { id: profile.id, revision: profile.revision },
      effectivePreferences,
      resources,
      status: "running",
      attempts: request.execution.attempts,
      attemptStartedAt,
      error: undefined,
    }),
  );
  const attempt = request.execution.attempts;
  const executionId = request.execution.id;
  const redactMaterial = (text: string) =>
    new SecretOutput([
      ...configurationSecrets(profile),
      ...resourceSecrets,
      ...context.engineConfigurations.store.secretValues(),
      ...context.resources.secrets(),
    ]).push(text, true);
  let attemptInfo: TraceAttemptInfo = {
    cwd: "",
    startedAt: attemptStartedAt,
    state: "running",
    nativeStarted: false,
    memoryIncluded: false,
  };
  const saveAttempt = (update: Partial<TraceAttemptInfo> = {}) => {
    try {
      attemptInfo = { ...attemptInfo, ...context.store.traces.attempt(executionId, attempt), ...update };
      context.store.traces.saveAttempt(executionId, attempt, attemptInfo);
    } catch {
      // Optional trace context cannot prevent the execution.
    }
  };
  const finishAttempt = (state: TraceAttemptInfo["state"]) =>
    saveAttempt({
      state,
      ...(state === "unknown"
        ? {}
        : { finishedAt: new Date(Math.max(Date.parse(attemptInfo.startedAt), Date.now())).toISOString() }),
    });
  try {
    saveAttempt({ cwd: safeTraceDisplay(redactMaterial(request.conversation.cwd)) });
  } catch {
    // Directory projection failure cannot affect the native execution.
  }
  let handle;
  try {
    const withAttachments = context.groupTools.withLocalAttachments(request);
    const withMemory = context.memory.withBackground(withAttachments);
    const withKnowledge = withKnowledgeReferences(withMemory, context.knowledge, (material) => {
      try {
        saveAttempt({ knowledge: traceMaterial(material, redactMaterial) });
      } catch {
        // Optional trace context cannot change model input.
      }
    });
    saveAttempt({ memoryIncluded: withMemory.input !== withAttachments.input });
    handle = adapter.start({
      ...request,
      execution: withKnowledge,
      emitOutput: (text) => {
        output.addKeys(context.groupTools.secrets(executionId));
        const safe = output.push(text);
        if (safe) {
          context.commit(() => context.store.appendOutput(request.execution.id, safe));
          request.emitOutput(safe);
        }
      },
    });
  } catch (error) {
    const safe = context.safeFailure(request.execution.id, error);
    finishAttempt(safe instanceof EngineOutcomeUnknown ? "unknown" : "failed");
    context.persistFailure(request.execution.id, safe);
    releaseTools();
    throw safe;
  }
  let browserSettledEarly = false;
  let normalCompletion = false;
  return {
    cancel: async () => {
      context.groupTools.revoke(request.execution.id);
      context.knowledgeTools.revoke(request.execution.id);
      let revocationError: unknown;
      try {
        context.browserTools.revoke(request.execution.id);
      } catch (error) {
        revocationError = error;
      }
      const stopped = await Promise.allSettled([Promise.resolve().then(() => handle.cancel())]);
      if (revocationError || stopped[0]?.status === "rejected")
        throw new RuntimeServiceError("原生执行或浏览器取消收尾尚未确认。", 503);
    },
    completion: context.trackNativeCompletion(
      request.execution.id,
      request.execution.attempts,
      handle.completion
        .then(
          async (result) => {
            finishAttempt(result.cancelled ? "cancelled" : "completed");
            normalCompletion = !result.cancelled;
            output.addKeys(context.groupTools.secrets(executionId));
            const tail = output.push("", true);
            if (tail) {
              context.commit(() => context.store.appendOutput(request.execution.id, tail));
              request.emitOutput(tail);
            }
            const safeResult = {
              ...result,
              ...(result.output !== undefined
                ? {
                    output: redact(result.output, profile, [
                      ...resourceSecrets,
                      ...context.groupTools.secrets(executionId),
                    ]),
                  }
                : {}),
            };
            if (
              !result.cancelled &&
              context.titles.shouldGenerate(context.store.execution(request.execution.id)!, safeResult.output ?? "")
            ) {
              releaseTools();
              await context.browsers.executionEnded(request.execution.id, request.execution.attempts);
              browserSettledEarly = true;
              context.commit(() =>
                context.store.saveExecution({
                  ...context.store.execution(request.execution.id)!,
                  output: safeResult.output,
                }),
              );
              await context.titles.generate(
                context.store.execution(request.execution.id)!,
                profile,
                safeResult.output ?? "",
                [
                  ...resourceSecrets,
                  ...context.engineConfigurations.store.secretValues(),
                  ...context.resources.secrets(),
                ],
              );
            }
            context.commit(() =>
              context.store.saveExecution({
                ...context.store.execution(request.execution.id)!,
                status: result.cancelled ? "cancelled" : "completed",
                output: safeResult.output,
                error: undefined,
              }),
            );
            releaseTools();
            return safeResult;
          },
          (error) => {
            output.addKeys(context.groupTools.secrets(executionId));
            const tail = output.push("", true);
            if (tail) {
              context.commit(() => context.store.appendOutput(request.execution.id, tail));
              request.emitOutput(tail);
            }
            const current = context.store.execution(request.execution.id)!;
            if (error instanceof BeforeStartConfigurationConflict && current.attempts === 1 && !current.nativeTurnId) {
              try {
                context.store.traces.discardAttempt(executionId, attempt);
              } catch {}
              const { configuration, effectivePreferences, resources, resolvedReasoningEffort, ...unstarted } = current;
              context.commit(() =>
                context.store.saveExecution({
                  ...unstarted,
                  status: "configuration-blocked",
                  attempts: 0,
                  error: error.message,
                  configurationConflict: error.reason,
                }),
              );
              releaseTools();
              throw error;
            }
            const safe = context.safeFailure(request.execution.id, error);
            finishAttempt(safe instanceof EngineOutcomeUnknown ? "unknown" : "failed");
            context.persistFailure(request.execution.id, safe);
            releaseTools();
            throw safe;
          },
        )
        .finally(() =>
          browserSettledEarly
            ? undefined
            : context.browsers.executionEnded(request.execution.id, request.execution.attempts, normalCompletion),
        ),
    ),
  };
}
