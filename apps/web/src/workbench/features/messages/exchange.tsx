import { ReplyPreviewAddresses, type PreviewAddressSource } from "./preview-addresses";
import { HistoricalKnowledgeReferences, type ReadKnowledgeReference } from "../knowledge/conversation-references";
import { MessageMarkdown } from "../../components/ui/message-markdown";
import {
  Message,
  MessageContent,
  MessageHeader,
  Bubble,
  MessageText,
  MessageNotice,
  MessageSource,
  MessageReplyEnd,
} from "../../components/ui/message";
import { Badge } from "../../components/ui/badge";
import { ToolDisclosure } from "../../components/ui/tool-disclosure";
import { Button } from "../../components/ui/button";
import { HistoricalImages, type ReadConversationImage } from "../conversation-images/view";
import type { Agent, RuntimeTraceItem, StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { AgentAvatar } from "../agent-profile";
import { executionLabels } from "../execution-labels";
import { TraceDetails } from "../traces/details";
import { MessageActions } from "../traces/message-actions";
import { useCronSourceNavigation } from "../cron/source";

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
  active = true,
  preparePresentation,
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
  active?: boolean;
  preparePresentation?: () => Promise<() => void>;
}) {
  const label = `第${round + 1}轮`;
  const additions = steering.filter((item) => item.executionId === execution.id);
  const continuation = execution.origin?.kind === "browser-continuation";
  const cron = execution.cronSource;
  const system = continuation || !!cron;
  const openCron = useCronSourceNavigation();
  const showAssistant =
    !!execution.output || execution.status !== "completed" || !!execution.error || additions.length > 0;
  const input = continuation ? (
    <MessageText>人工接管已完成，继续原任务</MessageText>
  ) : (
    <MessageActions
      text={execution.input}
      label={`${label}用户消息`}
      quote={quote}
      trace={onTrace ? () => onTrace(execution.id + ":input") : undefined}
      bubble={!system}
      active={active}
      preparePresentation={preparePresentation}
    >
      {execution.input}
    </MessageActions>
  );
  return (
    <article
      className="conversation-exchange mb-4 flex min-w-0 flex-col gap-4"
      aria-label={`${label}消息`}
      data-reading-round={execution.id}
    >
      <Message
        className={`conversation-message ${system ? "conversation-system-message" : "conversation-user-message"}`}
        align={system ? "start" : "end"}
        role="group"
        aria-label={`${label}${system ? "系统通知" : "用户消息"}`}
      >
        <MessageContent>
          {system ? (
            <MessageSource>
              <MessageHeader>
                <Badge variant="outline">
                  {cron ? (cron.kind === "bash" ? "Bash 计划通知" : "定时任务") : "系统通知"}
                </Badge>
                {cron && openCron && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => openCron(cron.runId)}>
                    查看该次计划运行
                  </Button>
                )}
              </MessageHeader>
              {input}
            </MessageSource>
          ) : (
            <Bubble>{input}</Bubble>
          )}
          <HistoricalImages execution={execution} read={readImage} />
          {!!execution.knowledgeReferences?.length && (
            <HistoricalKnowledgeReferences paths={execution.knowledgeReferences} read={readKnowledge} />
          )}
          {recoverImage &&
            execution.status === "cancelled" &&
            execution.attempts === 0 &&
            execution.configurationConflict === "unsupported-images" && (
              <Button type="button" size="sm" variant="outline" onClick={() => recoverImage(execution)}>
                从历史取回图片消息
              </Button>
            )}
        </MessageContent>
      </Message>
      {!!tools?.length && (
        <ToolDisclosure title={`${tools.length} 项工具操作`}>
          <TraceDetails items={tools} />
        </ToolDisclosure>
      )}
      {showAssistant && (
        <Message
          className="conversation-message conversation-assistant-message"
          role="group"
          aria-label={`${label}助手消息`}
        >
          <MessageContent>
            {agent && (
              <MessageHeader>
                <AgentAvatar agent={agent} />
                <strong>{agent.name ?? "Agent"}</strong>
              </MessageHeader>
            )}
            {execution.output && (
              <MessageActions
                text={execution.output}
                label={`${label}助手消息`}
                quote={quote}
                trace={onTrace ? () => onTrace(execution.id + ":output") : undefined}
                active={active}
                preparePresentation={preparePresentation}
              >
                <MessageMarkdown text={execution.output} />
                <MessageReplyEnd />
              </MessageActions>
            )}
            {execution.output && previewAddresses && execution.status !== "running" && (
              <ReplyPreviewAddresses text={execution.output} source={previewAddresses} />
            )}
            {execution.status !== "completed" && (
              <div>
                <Badge
                  className={`execution-${execution.status}`}
                  variant={execution.status === "unknown" || execution.status === "failed" ? "destructive" : "outline"}
                  role={execution.status === "unknown" || execution.status === "failed" ? "alert" : "status"}
                >
                  {executionLabels[execution.status]}
                  {execution.status === "unknown" ? "，请先核对执行结果。" : ""}
                </Badge>
              </div>
            )}
            {execution.error && <MessageNotice role="alert">{execution.error}</MessageNotice>}
            {additions.map((item) => (
              <Message
                className="conversation-user-message conversation-steering-message"
                align="end"
                role="group"
                aria-label={`${label}追加消息`}
                key={item.id}
              >
                <MessageContent>
                  <Bubble>
                    <MessageActions
                      text={item.input}
                      label={`${label}追加消息`}
                      quote={quote}
                      trace={onTrace ? () => onTrace(`${execution.id}:steering:${item.id}`) : undefined}
                      bubble
                      active={active}
                      preparePresentation={preparePresentation}
                    >
                      {item.input}
                    </MessageActions>
                  </Bubble>
                  <Badge
                    variant={item.state === "unknown" || item.state === "rejected" ? "destructive" : "outline"}
                    role={item.state === "unknown" || item.state === "rejected" ? "alert" : "status"}
                  >
                    {steeringLabels[item.state]}
                  </Badge>
                  {item.error && <MessageNotice role="alert">{item.error}</MessageNotice>}
                </MessageContent>
              </Message>
            ))}
          </MessageContent>
        </Message>
      )}
    </article>
  );
}
