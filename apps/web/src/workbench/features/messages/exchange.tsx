import { ReplyPreviewAddresses, type PreviewAddressSource } from "./preview-addresses";
import { HistoricalKnowledgeReferences, type ReadKnowledgeReference } from "../knowledge/conversation-references";
import { MarkdownContent } from "../../components/markdown-content";
import { Button } from "../../components/ui/button";
import { HistoricalImages, type ReadConversationImage } from "../conversation-images/view";
import type { Agent, RuntimeTraceItem, StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { AgentAvatar } from "../agent-profile";
import { executionLabels } from "../execution-labels";
import { TraceDetails } from "../traces/details";
import { Terminal } from "lucide-react";
import { MessageActions } from "../traces/message-actions";
import { useCronSourceNavigation } from "../cron/source";
import "./exchange.css";

const steeringLabels: Record<StoredSteering["state"], string> = {
  sending: "正在追加…",
  accepted: "引擎已接受，按原生时机处理",
  rejected: "未追加",
  unknown: "追加结果未知，请勿自动重发",
};

/** Message content and actions only; historical configuration belongs to the trace view. */
export function ConversationExchange({
  execution,
  agent,
  tools,
  round,
  steering,
  quote,
  onTrace,
  readImage,
  previewAddresses,
  readKnowledge,
  recoverImage,
}: {
  execution: StoredExecution;
  agent?: Agent;
  tools?: RuntimeTraceItem[];
  round: number;
  steering: readonly StoredSteering[];
  quote(text: string): void;
  onTrace?(key: string): void;
  readImage?: ReadConversationImage;
  previewAddresses?: PreviewAddressSource;
  readKnowledge?: ReadKnowledgeReference;
  recoverImage?(execution: StoredExecution): void;
}) {
  const label = `第${round + 1}轮`;
  const additions = steering.filter((item) => item.executionId === execution.id);
  const continuation = execution.origin?.kind === "browser-continuation";
  const cron = execution.cronSource;
  const system = continuation || !!cron;
  const openCron = useCronSourceNavigation();
  const showAssistant =
    !!execution.output || execution.status !== "completed" || !!execution.error || additions.length > 0;
  return (
    <article className="conversation-exchange" aria-label={`${label}消息`} data-reading-round={execution.id}>
      <div
        className={`conversation-message ${system ? "conversation-system-message" : "conversation-user-message"}`}
        role="group"
        aria-label={`${label}${system ? "系统通知" : "用户消息"}`}
      >
        {system && (
          <span className="conversation-system-label">
            {cron ? (cron.kind === "bash" ? "Bash 计划通知" : "定时任务") : "系统通知"}
          </span>
        )}
        {cron && openCron && (
          <Button
            type="button"
            variant="ghost"

            size="sm"
            onClick={() => openCron(cron.runId)}
          >
            查看该次计划运行
          </Button>
        )}
        {continuation ? (
          <div className="conversation-message-text">人工接管已完成，继续原任务</div>
        ) : (
          <MessageActions
            text={execution.input}
            label={`${label}用户消息`}
            quote={quote}
            trace={onTrace ? () => onTrace(execution.id + ":input") : undefined}
          >
            {execution.input}
          </MessageActions>
        )}
        <HistoricalImages execution={execution} read={readImage} />
        {!!execution.knowledgeReferences?.length && (
          <HistoricalKnowledgeReferences paths={execution.knowledgeReferences} read={readKnowledge} />
        )}
        {recoverImage &&
          execution.status === "cancelled" &&
          execution.attempts === 0 &&
          execution.configurationConflict === "unsupported-images" && (
            <Button
              type="button"
              size="sm"
              variant="outline"

              onClick={() => recoverImage(execution)}
            >
              从历史取回图片消息
            </Button>
          )}
      </div>
      {!!tools?.length && (
        <details className="conversation-tool-summary">
          <summary>
            <Terminal size={14} aria-hidden /> {tools.length} 项工具操作
          </summary>
          <TraceDetails items={tools} />
        </details>
      )}
      {showAssistant && (
        <div
          className="conversation-message conversation-assistant-message"
          role="group"
          aria-label={`${label}助手消息`}
        >
          {agent && (
            <div className="conversation-message-byline">
              <AgentAvatar agent={agent} />
              <strong>{agent.name ?? "Agent"}</strong>
            </div>
          )}
          {execution.output && (
            <MessageActions
              text={execution.output}
              label={`${label}助手消息`}
              quote={quote}
              trace={onTrace ? () => onTrace(execution.id + ":output") : undefined}
            >
              <MarkdownContent text={execution.output} headingOffset={2} links={false} />
              <span className="conversation-reply-end" aria-hidden />
            </MessageActions>
          )}
          {execution.output && previewAddresses && execution.status !== "running" && (
            <ReplyPreviewAddresses text={execution.output} source={previewAddresses} />
          )}
          {execution.status !== "completed" && (
            <p
              className={`conversation-execution-notice execution-${execution.status}`}
              role={execution.status === "unknown" || execution.status === "failed" ? "alert" : "status"}
            >
              {executionLabels[execution.status]}
              {execution.status === "unknown" ? "，请先核对执行结果。" : ""}
            </p>
          )}
          {execution.error && (
            <p className="conversation-execution-error" role="alert">
              {execution.error}
            </p>
          )}
          {additions.map((item) => (
            <div
              className="conversation-user-message conversation-steering-message"
              role="group"
              aria-label={`${label}追加消息`}
              key={item.id}
            >
              <MessageActions
                text={item.input}
                label={`${label}追加消息`}
                quote={quote}
                trace={onTrace ? () => onTrace(`${execution.id}:steering:${item.id}`) : undefined}
              >
                {item.input}
              </MessageActions>
              <p
                className="conversation-execution-notice"
                role={item.state === "unknown" || item.state === "rejected" ? "alert" : "status"}
              >
                {steeringLabels[item.state]}
              </p>
              {item.error && (
                <p className="conversation-execution-error" role="alert">
                  {item.error}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
