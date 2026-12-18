import { useEffect, useId, useState } from "react";
import type { RuntimeTraceItem, StoredExecution, TraceContext, TraceMaterial } from "@cwb/runtime-core";
import type { TraceClient } from "./client";
import { traceDuration } from "./details";
import { errorMessage } from "../../client";

export function TraceRoundContext(props: Parameters<typeof RoundContextDetails>[0]) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="trace-round-context" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>本轮引擎信息</summary>
      {expanded && <RoundContextDetails {...props} />}
    </details>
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
    <section aria-label="本轮引擎信息">
      {execution.attempts > 1 && (
        <label htmlFor={id}>
          执行尝试{" "}
          <input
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
        </label>
      )}
      {result?.loading && <p role="status">正在读取引擎公开信息…</p>}
      {result?.error && <p role="alert">{result.error}</p>}
      <h5>基本信息</h5>
      {context?.attemptInfo ? (
        <div className="trace-attempt-info">
          <p>工作目录：{context.attemptInfo.cwd}</p>
          <p>
            状态：
            {
              { running: "执行中", completed: "已完成", cancelled: "已取消", failed: "失败", unknown: "结果未知" }[
                context.attemptInfo.state
              ]
            }
          </p>
          <p>开始：{new Date(context.attemptInfo.startedAt).toLocaleString()}</p>
          <p>
            结束：
            {context.attemptInfo.finishedAt ? new Date(context.attemptInfo.finishedAt).toLocaleString() : "未记录"}
          </p>
          <p>
            {context.attemptInfo.finishedAt
              ? `主回合总耗时：${traceDuration(Date.parse(context.attemptInfo.finishedAt) - Date.parse(context.attemptInfo.startedAt))}`
              : "主回合总耗时未记录"}
          </p>
          <p>{context.attemptInfo.nativeStarted ? "原生回合已登记" : "未确认原生回合开始，以下为准备材料"}</p>
        </div>
      ) : (
        <p>主回合总耗时未记录，执行目录和起止时间不可用。</p>
      )}
      <h5>提示与上下文</h5>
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
      <h5>引擎基础提示</h5>
      {context?.baseInstructions ? (
        <details>
          <summary>查看 Codex 原生会话基础提示</summary>
          <pre tabIndex={0}>{context.baseInstructions.text}</pre>
          {context.baseInstructions.truncated && <p>内容已截断。</p>}
        </details>
      ) : context?.preset ? (
        <p>
          Claude 预设 <code>{context.preset}</code>，引擎未公开正文。
        </p>
      ) : (
        <p>基础提示不可用。</p>
      )}
      {context?.applicationPrompt && !context.prompt && <p>此会话另有应用 Agent 启动提示，正文未记录。</p>}
      <h5>可用能力</h5>
      <h6>引擎核实 Skills</h6>
      {context?.verifiedSkills ? (
        context.verifiedSkills.length ? (
          <ul>
            {context.verifiedSkills.map((name, index) => (
              <li key={index}>
                <code>{name}</code> · 引擎发现核对
              </li>
            ))}
          </ul>
        ) : (
          <p>本轮未启用 Skill。</p>
        )
      ) : (
        <p>本轮 Skill 核实信息不可用。</p>
      )}
      <h5>引擎公开工具</h5>
      {context?.tools ? (
        <>
          <p>
            部分可见。
            {context.engine === "codex"
              ? "Codex 仅公开 MCP 状态中的工具名称，内置工具清单未记录。"
              : "来源为 Claude 本轮初始化消息。"}
            {context.limited && " 部分名称已省略。"}
          </p>
          {context.tools.length > 0 ? (
            <ul>
              {context.tools.map(({ name, source, server }) => (
                <li key={JSON.stringify([source, server, name])}>
                  <code>{name}</code> ·{" "}
                  {server ? `MCP / ${server}` : name.startsWith("mcp__") ? "MCP · Claude 初始化" : "Claude 初始化"}
                </li>
              ))}
            </ul>
          ) : (
            <p>本轮未公开工具名称。</p>
          )}
        </>
      ) : (
        <p>当时的引擎公开工具清单不可用。</p>
      )}
      <h5>实际执行与输出</h5>
      <h6>已调用工具</h6>
      {called.length ? (
        <ul>
          {called.map((item) => (
            <li key={JSON.stringify([item.nativeTurnId, item.itemId])}>{item.name ?? item.toolKind ?? "工具"}</li>
          ))}
        </ul>
      ) : (
        <p>此尝试暂无已读取的工具调用记录。</p>
      )}
    </section>
  );
}

function Material({ title, value, empty = "未记录。" }: { title: string; value?: TraceMaterial; empty?: string }) {
  return value ? (
    <details>
      <summary>{title}</summary>
      <pre tabIndex={0}>{value.text || "空正文"}</pre>
      {value.truncated && <p>显示内容已截断。</p>}
    </details>
  ) : (
    <p>
      {title}：{empty}
    </p>
  );
}
