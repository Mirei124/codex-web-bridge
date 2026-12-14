import { Fragment, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { Button } from "@/workbench/components/ui/button";
import { MarkdownContent } from "@/workbench/components/markdown-content";
import { ChevronRight, CircleCheck, CornerDownLeft, Paperclip, Square, Terminal, X } from "lucide-react";
import { clock, copyText, toolCode, type Chat, type Event } from "./model";
import { SidePanel } from "./shared";

export type Phase = "approval" | "question" | "running" | "failed" | "stopped";
export interface Run {
  phase: Phase;
  approval?: string;
  answer?: string;
  queue: { id: string; text: string }[];
}

interface ConversationProps {
  chat: Chat;
  paneId: string;
  agent: string;
  draft: string;
  offline?: boolean;
  setDraft: (value: string) => void;
  run: Run | undefined;
  setRun: (value: Run) => void;
  record: (kind: Event["kind"], text: string) => void;
  send: (text: string) => void;
  inspect: (event: Event) => void;
  toast: (message: string) => void;
  workspace: boolean;
  closeWorkspace: () => void;
  focusPending: number;
}

const phases: Record<Phase, string> = {
  approval: "等待审批",
  question: "等待回答",
  running: "执行中",
  failed: "执行失败",
  stopped: "已停止",
};
const pictures = new Map<string, { id: string; name: string; url: string }[]>();
const reading = new Map<string, number>();
const earlier = new Set<string>();

function Workspace({
  close,
  width,
  resize,
  limits,
}: {
  close: () => void;
  width: number;
  resize: (width: number) => void;
  limits: { min: number; max: number };
}) {
  const [tab, setTab] = useState("变更");
  const [file, setFile] = useState("routes.ts");
  return (
    <SidePanel title="文件工作区" width={width} resize={resize} limits={limits} close={close}>
      <div className="pilot-workspace">
        <div className="pilot-segment">
          {["变更", "文件", "历史"].map((view) => (
            <button type="button" key={view} aria-pressed={tab === view} onClick={() => setTab(view)}>
              {view}
            </button>
          ))}
        </div>
        <p className="pilot-muted">本机 · ~/work/docs-site</p>
        {tab === "历史" ? (
          <div className="pilot-diff">
            a27e09d · 统一文档导航
            <br />
            c26d011 · 初始化帮助入口
          </div>
        ) : (
          <>
            <details open>
              <summary>src</summary>
              {["routes.ts", "labels.ts"].map((name) => (
                <button
                  className="pilot-nav-item"
                  key={name}
                  type="button"
                  onClick={() => setFile(name)}
                  aria-current={file === name}
                >
                  {name}
                </button>
              ))}
            </details>
            <div className="pilot-file-caption">
              <strong>{file}</strong>
              <span>{file === "routes.ts" && tab === "变更" ? "+1 −1" : "只读预览"}</span>
            </div>
            <pre className="pilot-diff">
              {file !== "routes.ts" ? (
                'export const label = "帮助中心";'
              ) : tab === "变更" ? (
                <>
                  <span data-diff="minus">− redirect("/");</span>
                  <span data-diff="plus">+ {toolCode}</span>
                </>
              ) : (
                toolCode
              )}
            </pre>
          </>
        )}
      </div>
    </SidePanel>
  );
}

export function Conversation({
  chat,
  paneId,
  agent,
  draft,
  offline = false,
  setDraft,
  run,
  setRun,
  record,
  send,
  inspect,
  toast,
  workspace,
  closeWorkspace,
  focusPending,
}: ConversationProps) {
  const readingPane = useRef<HTMLDivElement>(null);
  const conversationPane = useRef<HTMLElement>(null);
  const [availableWidth, setAvailableWidth] = useState(800);
  const [preferredWidth, setPreferredWidth] = useState<number>();
  const minimum = Math.min(260, Math.floor(availableWidth * 0.3));
  const maximum = Math.max(minimum, Math.min(680, Math.floor(availableWidth * 0.55), availableWidth - 210));
  const clampWidth = (width: number) => Math.max(minimum, Math.min(maximum, width));
  const workspaceWidth = clampWidth(preferredWidth ?? Math.min(370, Math.floor(availableWidth * 0.4)));
  useLayoutEffect(() => {
    const pane = conversationPane.current;
    if (!pane) return;
    const measure = () => {
      if (pane.clientWidth) setAvailableWidth(pane.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  const input = useRef<HTMLTextAreaElement>(null);
  const pending = useRef<HTMLDivElement>(null);
  const [menuContainer, setMenuContainer] = useState<HTMLElement>();
  const selection = useRef("");
  const [showLatest, setShowLatest] = useState(false);
  const [showEarlier, setShowEarlier] = useState(earlier.has(paneId));
  const [files, setFiles] = useState(pictures.get(paneId) ?? []);
  const [model, setModel] = useState("GPT-6.2 Astra");
  const [effort, setEffort] = useState("中等推理");
  const active = run && !["failed", "stopped"].includes(run.phase);

  useLayoutEffect(() => {
    const element = readingPane.current;
    if (!element) return;
    const position = reading.get(paneId) ?? 0;
    element.scrollTop = position;
    const view = element.ownerDocument.defaultView;
    const frame = view?.requestAnimationFrame(() => {
      if (element.isConnected) element.scrollTop = position;
    });
    return () => {
      if (frame !== undefined) view?.cancelAnimationFrame(frame);
    };
  }, [paneId]);
  useLayoutEffect(() => {
    if (focusPending) pending.current?.scrollIntoView?.({ block: "center" });
  }, [focusPending]);
  const latest = () => {
    const pane = readingPane.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  };
  const updateFiles = (next: typeof files) => {
    pictures.set(paneId, next);
    setFiles(next);
  };
  const addFiles = (incoming: FileList) => {
    const uploads = Array.from(incoming).filter((file) =>
      ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type),
    );
    if (!uploads.length) return false;
    updateFiles([
      ...files,
      ...uploads.map((file) => ({ id: crypto.randomUUID(), name: file.name, url: URL.createObjectURL(file) })),
    ]);
    return true;
  };
  const submit = (append: boolean) => {
    if (offline) return;
    const text = draft.trim();
    if (!text && !files.length) return;
    const body = [text, ...files.map((file) => `[图片：${file.name}]`)].filter(Boolean).join("\n");
    if (run && active) {
      if (append) {
        record("user", body);
        toast("已追加到当前执行 · 演示");
      } else {
        setRun({ ...run, queue: [...run.queue, { id: crypto.randomUUID(), text: body }] });
        toast("已加入队列");
      }
    } else send(body);
    setDraft("");
    for (const file of files) URL.revokeObjectURL(file.url);
    updateFiles([]);
    requestAnimationFrame(latest);
  };
  const onApprove = (allowed: boolean) => {
    if (!run) return;
    const approval = allowed ? "已允许本次运行" : "已拒绝运行";
    setRun({ ...run, approval, phase: allowed ? "question" : "running" });
    record("interaction", approval);
    if (allowed) record("interaction", "Agent 提问：也需要验证默认语言吗？");
  };

  return (
    <section ref={conversationPane} className="pilot-content-split pilot-conversation" aria-label="会话内容">
      <div className="pilot-dialogue">
        <div
          ref={readingPane}
          className="pilot-reading"
          onScroll={(event) => {
            const pane = event.currentTarget;
            reading.set(paneId, pane.scrollTop);
            setShowLatest(pane.scrollHeight - pane.clientHeight - pane.scrollTop > 72);
          }}
        >
          <div className="pilot-transcript">
            {chat.events.length > 0 && !showEarlier && (
              <button
                className="pilot-earlier"
                type="button"
                onClick={() => {
                  const pane = readingPane.current;
                  const height = pane?.scrollHeight ?? 0;
                  earlier.add(paneId);
                  setShowEarlier(true);
                  requestAnimationFrame(() => {
                    if (pane) pane.scrollTop += pane.scrollHeight - height;
                  });
                }}
              >
                加载更早消息
              </button>
            )}
            {showEarlier && (
              <div className="pilot-older">
                <small>昨天 · 16:21</small>
                <p>先保留当前方案，下一轮一起核对旧入口。</p>
              </div>
            )}
            {!chat.events.length && (
              <div className="pilot-empty">
                <h2>开始一段会话</h2>
                <p>发送一条消息，预览这台设备上的会话体验。</p>
              </div>
            )}
            {chat.events.map((event, index) => {
              if (event.kind === "interaction") return null;
              if (event.kind === "tool") {
                if (chat.events[index - 1]?.kind === "tool") return null;
                const boundary = chat.events.findIndex((item, position) => position > index && item.kind !== "tool");
                const group = chat.events.slice(index, boundary < 0 ? undefined : boundary);
                return (
                  <details key={event.id} className="pilot-tool-group">
                    <summary>
                      <ChevronRight />
                      <Terminal />
                      <span>核对了 {group.length} 项工具步骤</span>
                      <small>只读 · 已完成</small>
                    </summary>
                    {group.map((tool) => (
                      <details key={tool.id} className="pilot-tool">
                        <summary>{tool.text}</summary>
                        {tool.command && <pre>{tool.command}</pre>}
                        <pre>{tool.result ?? "结果未记录"}</pre>
                      </details>
                    ))}
                  </details>
                );
              }
              return (
                <Fragment key={event.id}>
                  <ContextMenu.Root>
                    <ContextMenu.Trigger
                      asChild
                      onContextMenuCapture={(menuEvent) => {
                        const target = menuEvent.currentTarget;
                        const current = target.ownerDocument.getSelection();
                        setMenuContainer(target.ownerDocument.body);
                        selection.current =
                          current && target.contains(current.anchorNode) && target.contains(current.focusNode)
                            ? current.toString().trim()
                            : "";
                      }}
                    >
                      <article className={`pilot-message pilot-message-${event.kind}`} tabIndex={0}>
                        <div className="pilot-message-byline">
                          {event.kind === "reply" && <span className="pilot-message-avatar">代</span>}
                          <strong>{event.kind === "user" ? "你" : agent}</strong>
                          <time>{clock(event.at).slice(0, 5)}</time>
                        </div>
                        <div className="pilot-message-body">
                          <MarkdownContent text={event.text} links={false} />
                        </div>
                        {event.id === "r1" && (
                          <div className="pilot-code-block">
                            <div>
                              <span>TypeScript</span>
                              <button
                                type="button"
                                onClick={() => {
                                  void copyText(toolCode).then(
                                    () => toast("已复制代码"),
                                    () => toast("可选中代码手动复制"),
                                  );
                                }}
                              >
                                复制代码
                              </button>
                            </div>
                            <pre>{toolCode}</pre>
                          </div>
                        )}
                      </article>
                    </ContextMenu.Trigger>
                    <ContextMenu.Portal container={menuContainer}>
                      <ContextMenu.Content className="pilot-message-menu">
                        <ContextMenu.Item
                          className="pilot-message-menu-item"
                          onSelect={() => {
                            void copyText(selection.current || event.text).then(
                              () => toast("已复制"),
                              () => toast("无法访问剪贴板"),
                            );
                          }}
                        >
                          复制
                        </ContextMenu.Item>
                        <ContextMenu.Item
                          className="pilot-message-menu-item"
                          onSelect={() => {
                            const quote = (selection.current || event.text)
                              .split("\n")
                              .map((line) => "> " + line)
                              .join("\n");
                            setDraft([draft, quote].filter(Boolean).join("\n\n") + "\n\n");
                            requestAnimationFrame(() => input.current?.focus());
                          }}
                        >
                          引用
                        </ContextMenu.Item>
                        <ContextMenu.Item className="pilot-message-menu-item" onSelect={() => inspect(event)}>
                          定位到轨迹
                        </ContextMenu.Item>
                      </ContextMenu.Content>
                    </ContextMenu.Portal>
                  </ContextMenu.Root>
                  {event.id === "r1" && <div className="pilot-message-divider">后续核对</div>}
                </Fragment>
              );
            })}
            {run && (
              <div className="pilot-pending" ref={pending}>
                {(run.phase === "approval" || run.approval) && (
                  <details key={`approval-${run.phase}`} open={run.phase === "approval"} className="pilot-request">
                    <summary>运行定向测试 {run.approval && <small>· {run.approval}</small>}</summary>
                    <p>
                      <code>pnpm test routes</code> · {chat.cwd}
                    </p>
                    {!run.approval && (
                      <div className="pilot-actions">
                        <Button size="sm" onClick={() => onApprove(true)}>
                          仅本次允许
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => onApprove(false)}>
                          拒绝
                        </Button>
                      </div>
                    )}
                  </details>
                )}
                {(run.phase === "question" || run.answer) && (
                  <details key={`question-${run.phase}`} open={run.phase === "question"} className="pilot-request">
                    <summary>验证范围 {run.answer && <small>· {run.answer}</small>}</summary>
                    <p>也需要验证默认语言吗？</p>
                    {!run.answer && (
                      <div className="pilot-actions">
                        {["包含默认语言", "只验证旧链接"].map((choice) => (
                          <Button
                            key={choice}
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setRun({ ...run, phase: "running", answer: choice });
                              record("interaction", choice);
                            }}
                          >
                            {choice}
                          </Button>
                        ))}
                      </div>
                    )}
                  </details>
                )}
                {run.phase === "failed" && (
                  <p className="pilot-error" role="alert">
                    示例测试失败。退出码为 1，本轮未生成回答。
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="pilot-compose-wrap">
          {showLatest && (
            <Button className="pilot-latest" variant="outline" size="sm" onClick={latest}>
              回到最新
            </Button>
          )}
          {run && (
            <div className="pilot-run">
              <div className="pilot-title-row">
                <span className="pilot-run-status">{phases[run.phase]}</span>
                {active && (
                  <div className="pilot-actions">
                    {run.phase === "running" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setRun({ ...run, phase: "failed" });
                          record("interaction", "示例测试失败，退出码 1。");
                        }}
                      >
                        模拟失败
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setRun({
                          ...run,
                          phase: "stopped",
                          approval: run.phase === "approval" ? "已停止" : run.approval,
                          answer: run.phase === "question" ? "已停止" : run.answer,
                        });
                        record("interaction", "已停止执行");
                      }}
                    >
                      <Square />
                      停止
                    </Button>
                  </div>
                )}
              </div>
              {run.queue.length > 0 && (
                <details>
                  <summary>排队 {run.queue.length} 条</summary>
                  <ul>
                    {run.queue.map((item) => (
                      <li key={item.id}>
                        <span>{item.text}</span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRun({ ...run, queue: run.queue.filter((queued) => queued.id !== item.id) })}
                        >
                          取消排队
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          <form
            className="pilot-composer"
            onSubmit={(event) => {
              event.preventDefault();
              submit(false);
            }}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event: DragEvent) => {
              if (event.dataTransfer.files.length) {
                event.preventDefault();
                addFiles(event.dataTransfer.files);
              }
            }}
          >
            {files.length > 0 && (
              <div className="pilot-attachments">
                {files.map((file) => (
                  <figure key={file.id}>
                    <img src={file.url} alt={file.name} />
                    <button
                      type="button"
                      aria-label={`移除图片 ${file.name}`}
                      onClick={() => {
                        URL.revokeObjectURL(file.url);
                        updateFiles(files.filter((entry) => entry.id !== file.id));
                      }}
                    >
                      <X size={12} />
                    </button>
                  </figure>
                ))}
              </div>
            )}
            <textarea
              ref={input}
              aria-label="会话草稿"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder="继续这段会话…"
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229)
                  return;
                event.preventDefault();
                submit(false);
              }}
              onPaste={(event: ClipboardEvent<HTMLTextAreaElement>) => {
                if (addFiles(event.clipboardData.files)) event.preventDefault();
              }}
            />
            <div className="pilot-compose-actions">
              <label className="pilot-attach" title="添加本地图片">
                <Paperclip size={17} />
                <input
                  aria-label="添加本地图片"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  onChange={(event) => {
                    if (event.target.files) addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
              </label>
              <span className="pilot-fill" />
              <select aria-label="模型" value={model} onChange={(event) => setModel(event.target.value)}>
                <option>GPT-6.2 Astra</option>
                <option>引擎默认模型</option>
              </select>
              <select aria-label="推理等级" value={effort} onChange={(event) => setEffort(event.target.value)}>
                <option>中等推理</option>
                <option>高推理</option>
                <option>低推理</option>
              </select>
              {active && (
                <Button type="button" size="sm" variant="outline" disabled={offline} onClick={() => submit(true)}>
                  追加到当前任务
                </Button>
              )}
              <Button
                type="submit"
                size={active ? "sm" : "icon"}
                aria-label={active ? "排队发送" : "发送"}
                disabled={offline || (!draft.trim() && !files.length)}
              >
                {active ? "排队发送" : <CornerDownLeft />}
              </Button>
            </div>
          </form>
          <div className="pilot-compose-note">
            <CircleCheck size={12} />
            本机 · {agent}
            <span>演示消息仅保存在当前页面</span>
          </div>
        </div>
      </div>
      {workspace && (
        <Workspace
          width={workspaceWidth}
          limits={{ min: minimum, max: maximum }}
          resize={(width) => setPreferredWidth(clampWidth(width))}
          close={closeWorkspace}
        />
      )}
    </section>
  );
}
