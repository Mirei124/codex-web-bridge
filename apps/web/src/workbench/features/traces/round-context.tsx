import {
  TraceBody,
  TraceDisclosure,
  TraceDisclosureTrigger,
  TraceDescription,
  TraceHeading,
  TraceTextBlock,
} from "../../components/ui/trace";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { MessageNotice } from "../../components/ui/message";
import { useEffect, useId, useState } from "react";
import type { RuntimeTraceItem, StoredExecution, TraceContext, TraceMaterial } from "@cwb/runtime-core";
import type { TraceClient } from "./client";
import { traceDuration } from "./details";
import { errorMessage } from "../../client";

export function TraceRoundContext(props: Parameters<typeof RoundContextDetails>[0]) {
  const [expanded, setExpanded] = useState(false);
  return (
    <TraceDisclosure onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <TraceDisclosureTrigger>本轮引擎信息</TraceDisclosureTrigger>
      {expanded && <RoundContextDetails {...props} />}
    </TraceDisclosure>
  );
}

function RoundContextDetails({
  execution,
  items,
  read,
  refresh,
  initialAttempt,
}: {
  execution: StoredExecution;
  items: readonly RuntimeTraceItem[];
  read?: TraceClient["readContext"];
  refresh: number;
  initialAttempt?: number;
}) {
  const id = useId();
  const [selected, setSelected] = useState<number>();
  const attempt = selected ?? initialAttempt ?? execution.attempts;
  const [state, setState] = useState<{ attempt: number; loading?: boolean; value?: TraceContext; error?: string }>();
  useEffect(() => {
    if (!read || attempt < 1) return;
    let active = true;
    setState({ attempt, loading: true });
    void read(execution.id, attempt).then(
      (value) => {
        if (active) setState({ attempt, value });
      },
      (failure) => {
        if (active) setState({ attempt, error: errorMessage(failure, "无法读取引擎公开信息。") });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, execution.id, execution.status, read, refresh]);
  const result = read && state?.attempt === attempt ? state : undefined;
  const context = result?.value;
  const called = items.filter((item) => item.kind === "tool" && item.attempt === attempt);
  return (
    <TraceBody role="region" aria-label="本轮引擎信息" className="mt-2">
      {execution.attempts > 1 && (
        <div className="flex items-center gap-2">
          <Label htmlFor={id}>执行尝试</Label>
          <div className="w-20 min-w-0">
            <Input
              id={id}
              type="number"
              min={1}
              max={execution.attempts}
              value={attempt}
              onChange={(event) => {
                const value = event.currentTarget.valueAsNumber;
                if (Number.isSafeInteger(value) && value >= 1 && value <= execution.attempts) setSelected(value);
              }}
            />
          </div>
        </div>
      )}
      {result?.loading && <TraceDescription role="status">正在读取引擎公开信息…</TraceDescription>}
      {result?.error && <MessageNotice role="alert">{result.error}</MessageNotice>}
      <TraceHeading as="h5">基本信息</TraceHeading>
      {context?.attemptInfo ? (
        <div>
          <TraceDescription>工作目录：{context.attemptInfo.cwd}</TraceDescription>
          <TraceDescription>
            状态：
            {
              { running: "执行中", completed: "已完成", cancelled: "已取消", failed: "失败", unknown: "结果未知" }[
                context.attemptInfo.state
              ]
            }
          </TraceDescription>
          <TraceDescription>开始：{new Date(context.attemptInfo.startedAt).toLocaleString()}</TraceDescription>
          <TraceDescription>
            结束：
            {context.attemptInfo.finishedAt ? new Date(context.attemptInfo.finishedAt).toLocaleString() : "未记录"}
          </TraceDescription>
          <TraceDescription>
            {context.attemptInfo.finishedAt
              ? `主回合总耗时：${traceDuration(Date.parse(context.attemptInfo.finishedAt) - Date.parse(context.attemptInfo.startedAt))}`
              : "主回合总耗时未记录"}
          </TraceDescription>
          <TraceDescription>
            {context.attemptInfo.nativeStarted ? "原生回合已登记" : "未确认原生回合开始，以下为准备材料"}
          </TraceDescription>
        </div>
      ) : (
        <TraceDescription>主回合总耗时未记录，执行目录和起止时间不可用。</TraceDescription>
      )}
      <TraceHeading as="h5">提示与上下文</TraceHeading>
      <Material title="Agent 启动提示" value={context?.prompt} />
      <Material
        title="冻结记忆与近期对话背景"
        value={context?.background}
        empty={
          context?.attemptInfo && !context.attemptInfo.memoryIncluded ? "本次没有已记录的记忆或近期背景。" : undefined
        }
      />
      <Material
        title="知识库引用正文（路径、不可读及截断信息）"
        value={context?.attemptInfo?.knowledge}
        empty={context?.attemptInfo ? "本次没有已记录的知识库引用正文。" : undefined}
      />
      <TraceHeading as="h5">引擎基础提示</TraceHeading>
      {context?.baseInstructions ? (
        <TraceDisclosure>
          <TraceDisclosureTrigger>查看 Codex 原生会话基础提示</TraceDisclosureTrigger>
          <TraceTextBlock>{context.baseInstructions.text}</TraceTextBlock>
          {context.baseInstructions.truncated && <TraceDescription>内容已截断。</TraceDescription>}
        </TraceDisclosure>
      ) : context?.preset ? (
        <TraceDescription>
          Claude 预设 <code>{context.preset}</code>，引擎未公开正文。
        </TraceDescription>
      ) : (
        <TraceDescription>基础提示不可用。</TraceDescription>
      )}
      {context?.applicationPrompt && !context.prompt && (
        <TraceDescription>此会话另有应用 Agent 启动提示，正文未记录。</TraceDescription>
      )}
      <TraceHeading as="h5">可用能力</TraceHeading>
      <TraceHeading as="h6">引擎核实 Skills</TraceHeading>
      {context?.verifiedSkills ? (
        context.verifiedSkills.length ? (
          <ul className="list-disc ps-5">
            {context.verifiedSkills.map((name, index) => (
              <li key={index}>
                <code>{name}</code> · 引擎发现核对
              </li>
            ))}
          </ul>
        ) : (
          <TraceDescription>本轮未启用 Skill。</TraceDescription>
        )
      ) : (
        <TraceDescription>本轮 Skill 核实信息不可用。</TraceDescription>
      )}
      <TraceHeading as="h5">引擎公开工具</TraceHeading>
      {context?.tools ? (
        <>
          <TraceDescription>
            部分可见。
            {context.engine === "codex"
              ? "Codex 仅公开 MCP 状态中的工具名称，内置工具清单未记录。"
              : "来源为 Claude 本轮初始化消息。"}
            {context.limited && " 部分名称已省略。"}
          </TraceDescription>
          {context.tools.length > 0 ? (
            <ul className="list-disc ps-5">
              {context.tools.map(({ name, source, server }) => (
                <li key={JSON.stringify([source, server, name])}>
                  <code>{name}</code> ·{" "}
                  {server ? `MCP / ${server}` : name.startsWith("mcp__") ? "MCP · Claude 初始化" : "Claude 初始化"}
                </li>
              ))}
            </ul>
          ) : (
            <TraceDescription>本轮未公开工具名称。</TraceDescription>
          )}
        </>
      ) : (
        <TraceDescription>当时的引擎公开工具清单不可用。</TraceDescription>
      )}
      <TraceHeading as="h5">实际执行与输出</TraceHeading>
      <TraceHeading as="h6">已调用工具</TraceHeading>
      {called.length ? (
        <ul className="list-disc ps-5">
          {called.map((item) => (
            <li key={JSON.stringify([item.nativeTurnId, item.itemId])}>{item.name ?? item.toolKind ?? "工具"}</li>
          ))}
        </ul>
      ) : (
        <TraceDescription>此尝试暂无已读取的工具调用记录。</TraceDescription>
      )}
    </TraceBody>
  );
}

function Material({ title, value, empty = "未记录。" }: { title: string; value?: TraceMaterial; empty?: string }) {
  return value ? (
    <TraceDisclosure>
      <TraceDisclosureTrigger>{title}</TraceDisclosureTrigger>
      <TraceTextBlock>{value.text || "空正文"}</TraceTextBlock>
      {value.truncated && <TraceDescription>显示内容已截断。</TraceDescription>}
    </TraceDisclosure>
  ) : (
    <TraceDescription>
      {title}：{empty}
    </TraceDescription>
  );
}
