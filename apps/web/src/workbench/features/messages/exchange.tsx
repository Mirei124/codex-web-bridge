import { ReplyPreviewAddresses, type PreviewAddressSource } from "./preview-addresses";
import { HistoricalKnowledgeReferences, type ReadKnowledgeReference } from "../knowledge/conversation-references";
import Button from "@douyinfe/semi-ui/lib/es/button";
import { HistoricalImages, type ReadConversationImage } from "../conversation-images/view";
import type { StoredExecution, StoredSteering } from "@cwb/runtime-core";
import { executionLabels } from "../execution-labels";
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
  round,
  steering,
  quote,
  readImage,
  previewAddresses,
  readKnowledge,
  recoverImage,
}: {
  execution: StoredExecution;
  round: number;
  steering: readonly StoredSteering[];
  quote(text: string): void;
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
            htmlType="button"
            theme="borderless"
            type="tertiary"
            size="small"
            onClick={() => openCron(cron.runId)}
          >
            查看该次计划运行
          </Button>
        )}
        <div className="conversation-message-text">{continuation ? "人工接管已完成，继续原任务" : execution.input}</div>
        <HistoricalImages execution={execution} read={readImage} />
        {!!execution.knowledgeReferences?.length && (
          <HistoricalKnowledgeReferences paths={execution.knowledgeReferences} read={readKnowledge} />
        )}
        {recoverImage &&
          execution.status === "cancelled" &&
          execution.attempts === 0 &&
          execution.configurationConflict === "unsupported-images" && (
            <Button
              htmlType="button"
              size="small"
              theme="outline"
              type="tertiary"
              onClick={() => recoverImage(execution)}
            >
              从历史取回图片消息
            </Button>
          )}
        {!execution.origin && <MessageActions text={execution.input} label={`${label}用户消息`} quote={quote} />}
      </div>
      {showAssistant && (
        <div
          className="conversation-message conversation-assistant-message"
          role="group"
          aria-label={`${label}助手消息`}
        >
          {execution.output && (
            <div className="conversation-message-text">
              {execution.output}
              <span className="conversation-reply-end" aria-hidden />
            </div>
          )}
          {execution.output && previewAddresses && execution.status !== "running" && (
            <ReplyPreviewAddresses text={execution.output} source={previewAddresses} />
          )}
          {execution.output && <MessageActions text={execution.output} label={`${label}助手消息`} quote={quote} />}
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
              <div className="conversation-message-text">{item.input}</div>
              <MessageActions text={item.input} label={`${label}追加消息`} quote={quote} />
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
