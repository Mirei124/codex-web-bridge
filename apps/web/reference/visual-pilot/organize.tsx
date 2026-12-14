import { OpenInTab } from "./dock";
import { useState } from "react";
import { Button } from "@/workbench/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import { MarkdownContent } from "@/workbench/components/markdown-content";
import { localId } from "./catalog";
import type { Chat } from "./model";
import { SidePanel } from "./shared";

export interface Project {
  id: string;
  name: string;
  device: string;
  cwd: string;
  agent: string;
  archived: boolean;
}
export const projectFixture: Project = {
  id: "docs",
  name: "文档站改版",
  device: "本机",
  cwd: "~/work/docs-site",
  agent: "代码搭档",
  archived: false,
};
const directories = (device: string) =>
  device === "本机"
    ? ["~/work/docs-site", "~/work/docs-next", "~/work/release"]
    : ["/srv/work/service", "/srv/work/release"];

export function ProjectEditor({
  selected,
  update,
  projects,
  open,
  chats,
  selectChat,
  newChat,
  toast,
}: {
  selected?: Project;
  update: (item: Project) => void;
  projects: Project[];
  open: (id: string) => void;
  chats: Chat[];
  selectChat: (id: string) => void;
  newChat: () => void;
  toast: (text: string) => void;
}) {
  const [draft, setDraft] = useState(selected);
  if (!selected || !draft)
    return (
      <div className="pilot-feature">
        <h2 className="pilot-feature-title">已归档项目</h2>
        {!projects.some((item) => item.archived) && <p className="pilot-muted">暂无已归档项目。</p>}
        {projects
          .filter((item) => item.archived)
          .map((item) => (
            <div className="pilot-field" key={item.id}>
              <span>{item.name}</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  update({ ...item, archived: false });
                  open(item.id);
                }}
              >
                恢复
              </Button>
            </div>
          ))}
      </div>
    );
  return (
    <div className="pilot-feature-scroll">
      <form
        className="pilot-feature"
        onSubmit={(event) => {
          event.preventDefault();
          if (draft.name.trim()) {
            update({ ...draft, name: draft.name.trim() });
            toast("项目默认设置已更新");
          }
        }}
      >
        <div className="pilot-feature-heading">
          <div>
            <h2>{selected.name}</h2>
            <p>
              {selected.device} · {selected.archived ? "已归档" : "项目设置"}
            </p>
          </div>
          <Button type="button" onClick={newChat} disabled={selected.archived}>
            新建项目会话
          </Button>
        </div>
        <label className="pilot-field">
          名称
          <input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
        </label>
        <label className="pilot-field">
          默认工作目录
          <select value={draft.cwd} onChange={(event) => setDraft({ ...draft, cwd: event.target.value })}>
            {directories(selected.device).map((cwd) => (
              <option key={cwd}>{cwd}</option>
            ))}
          </select>
        </label>
        <label className="pilot-field">
          默认 Agent
          <input value={draft.agent} onChange={(event) => setDraft({ ...draft, agent: event.target.value })} />
        </label>
        <p className="pilot-muted">已有会话继续使用原目录。修改默认值只影响新会话。</p>
        <div className="pilot-actions pilot-save">
          <Button>保存项目设置</Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              update({ ...selected, archived: !selected.archived });
              open(selected.archived ? selected.id : "");
            }}
          >
            {selected.archived ? "恢复项目" : "归档项目"}
          </Button>
        </div>
        <h3 className="pilot-feature-title">已有会话</h3>
        {chats
          .filter((chat) => chat.group === selected.name)
          .map((chat) => (
            <button className="pilot-nav-item" type="button" key={chat.id} onClick={() => selectChat(chat.id)}>
              {chat.title}
              <small>{chat.cwd}</small>
            </button>
          ))}
      </form>
    </div>
  );
}

export function ProjectCreate({
  open,
  setOpen,
  create,
}: {
  open: boolean;
  setOpen: (value: boolean) => void;
  create: (item: Project) => void;
}) {
  const [device, setDevice] = useState("本机");
  const [dir, setDir] = useState(directories(device)[0]);
  const [name, setName] = useState("");
  const [agent, setAgent] = useState("代码搭档");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogTitle>新建项目</DialogTitle>
        <DialogDescription>选择执行设备及其示例目录。</DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            create({
              id: localId(),
              name: name.trim() || dir.split("/").at(-1)!,
              cwd: dir,
              device,
              agent,
              archived: false,
            });
            setOpen(false);
            setName("");
          }}
        >
          <label className="pilot-field">
            执行设备
            <select
              value={device}
              onChange={(event) => {
                setDevice(event.target.value);
                setDir(directories(event.target.value)[0]);
                setAgent(event.target.value === "本机" ? "代码搭档" : "构建助手");
                setName("");
              }}
            >
              <option>本机</option>
              <option>构建设备</option>
            </select>
          </label>
          <label className="pilot-field">
            示例目录
            <select value={dir} onChange={(event) => setDir(event.target.value)}>
              {directories(device).map((cwd) => (
                <option key={cwd}>{cwd}</option>
              ))}
            </select>
          </label>
          <label className="pilot-field">
            项目名称
            <input value={name} placeholder={dir.split("/").at(-1)} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="pilot-field">
            默认 Agent
            <select value={agent} onChange={(event) => setAgent(event.target.value)}>
              {(device === "本机" ? ["代码搭档", "文档助手"] : ["构建助手", "远端部署助手"]).map((name) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <Button type="submit">创建项目</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Doc = { id: string; title: string; text: string; pins: string[]; versions: string[]; deleted?: boolean };
export const initialDocs: Doc[] = [
  {
    id: "release",
    title: "发布前检查",
    text: "## 检查清单\n- 核对版本和摘要。\n- 在隔离目录测试升级。\n- 汇总阻塞项。",
    pins: ["全局", "项目", "Agent"],
    versions: ["## 初版\n- 核对包版本。"],
  },
  {
    id: "terms",
    title: "导航文案约定",
    text: "统一使用 **帮助中心**，保留旧入口的语言参数。",
    pins: ["项目"],
    versions: [],
  },
  { id: "old", title: "旧版发布流程", text: "历史流程，仅用于恢复演示。", pins: [], versions: [], deleted: true },
];

export function Knowledge({
  chats,
  attach,
  toast,
  docs,
  setDocs,
  entity,
  openTab,
  onFocus,
}: {
  docs: Doc[];
  setDocs: React.Dispatch<React.SetStateAction<Doc[]>>;
  entity: string;
  openTab: (id: string, title: string) => void;
  onFocus: (id: string) => void;
  chats: Chat[];
  attach: (chatId: string, title: string) => void;
  toast: (text: string) => void;
}) {
  const [selected, select] = useState(entity || "release");
  const [scope, setScope] = useState(docs.find((doc) => doc.id === entity)?.deleted ? "回收站" : "全部");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("阅读");
  const [drafts, setDrafts] = useState<Record<string, { title: string; text: string }>>({});
  const [detail, setDetail] = useState<"pins" | "versions" | "attach">();
  const [version, setVersion] = useState("");
  const [expanded, setExpanded] = useState(false);
  const matches = docs.filter(
    (doc) =>
      Boolean(doc.deleted) === (scope === "回收站") &&
      (["全部", "回收站"].includes(scope) || doc.pins.includes(scope)) &&
      (doc.title + doc.text).includes(query),
  );
  const current = matches.find((doc) => doc.id === selected) ?? matches[0];
  const draft = current && (drafts[current.id] ?? current);
  const change = (part: Partial<Doc>) =>
    current && setDocs((latest) => latest.map((doc) => (doc.id === current.id ? { ...doc, ...part } : doc)));
  const edit = (part: Partial<Pick<Doc, "title" | "text">>) =>
    current && draft && setDrafts({ ...drafts, [current.id]: { title: draft.title, text: draft.text, ...part } });
  const resetView = () => {
    setMode("阅读");
    setDetail(undefined);
    setVersion("");
  };
  return (
    <div className="pilot-feature-split" data-expanded={expanded || undefined}>
      <nav className="pilot-feature-nav" aria-label="文档导航">
        <input
          className="pilot-nav-input"
          aria-label="搜索知识库"
          value={query}
          placeholder="搜索标题或正文"
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            const id = localId();
            setDocs([...docs, { id, title: "未命名文档", text: "", pins: [], versions: [] }]);
            select(id);
            setScope("全部");
            setQuery("");
            setMode("编辑");
          }}
        >
          新建文档
        </Button>
        <div className="pilot-nav-label">范围</div>
        {["全部", "全局", "项目", "Agent", "回收站"].map((value) => (
          <button
            className="pilot-nav-item"
            aria-current={scope === value}
            key={value}
            onClick={() => {
              setScope(value);
              resetView();
            }}
          >
            {value}
          </button>
        ))}
        <h3 className="pilot-nav-label pilot-section-divider">文档列表</h3>
        {matches.map((doc) => (
          <OpenInTab key={doc.id} open={() => openTab(doc.id, doc.title)}>
            <button
              className="pilot-nav-item"
              aria-current={current?.id === doc.id}
              key={doc.id}
              onClick={() => {
                select(doc.id);
                onFocus(doc.id);
                resetView();
              }}
            >
              {doc.title}
            </button>
          </OpenInTab>
        ))}
        {!matches.length && <p className="pilot-nav-empty">暂无匹配文档。</p>}
      </nav>
      <section className="pilot-feature-scroll">
        <div className="pilot-feature">
          {!current || !draft ? (
            <p className="pilot-empty">选择一篇文档开始阅读。</p>
          ) : (
            <>
              <div className="pilot-feature-heading">
                <div>
                  <h2>{current.title}</h2>
                  <p>
                    {current.pins.join(" / ") || "未固定"} · {drafts[current.id] ? "有未保存修改" : "已保存"}
                  </p>
                </div>
                <div className="pilot-actions">
                  {current.deleted ? (
                    <Button
                      onClick={() => {
                        change({ deleted: false });
                        setScope("全部");
                        toast("已从回收站恢复");
                      }}
                    >
                      恢复文档
                    </Button>
                  ) : (
                    <>
                      <Button
                        onClick={() => {
                          setMode(mode === "阅读" ? "编辑" : "阅读");
                          setExpanded(false);
                        }}
                      >
                        {mode === "阅读" ? "编辑文档" : "返回阅读"}
                      </Button>
                      <Button variant="outline" onClick={() => setDetail(detail === "pins" ? undefined : "pins")}>
                        固定范围
                      </Button>
                      <Button variant="outline" onClick={() => setDetail(detail === "attach" ? undefined : "attach")}>
                        引用到会话
                      </Button>
                      <Button variant="ghost" onClick={() => setDetail(detail === "versions" ? undefined : "versions")}>
                        历史版本
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {detail === "pins" && (
                <div className="pilot-feedback">
                  {["全局", "项目", "Agent"].map((pin) => (
                    <label className="pilot-field" key={pin}>
                      {pin}
                      <input
                        type="checkbox"
                        checked={current.pins.includes(pin)}
                        onChange={(event) =>
                          change({
                            pins: event.target.checked
                              ? [...current.pins, pin]
                              : current.pins.filter((item) => item !== pin),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
              {detail === "versions" && (
                <div className="pilot-feedback">
                  {current.versions.length
                    ? current.versions.map((text, index) => (
                        <Button key={index} variant="ghost" size="sm" onClick={() => setVersion(text)}>
                          版本 {index + 1}
                        </Button>
                      ))
                    : "暂无历史版本。"}
                  {version && <MarkdownContent text={version} links={false} />}
                </div>
              )}
              {detail === "attach" && (
                <div className="pilot-feedback">
                  {chats.map((chat) => (
                    <Button key={chat.id} variant="ghost" size="sm" onClick={() => attach(chat.id, current.title)}>
                      {chat.title}
                    </Button>
                  ))}
                </div>
              )}
              {mode === "阅读" ? (
                <div className="pilot-doc-reading">
                  <MarkdownContent text={current.text || "暂无内容。"} links={false} />
                </div>
              ) : (
                <>
                  <div className="pilot-actions">
                    {["编辑", "预览", "分屏"].map((choice) => (
                      <Button
                        key={choice}
                        variant={choice === mode ? "default" : "outline"}
                        size="sm"
                        onClick={() => setMode(choice)}
                      >
                        {choice}
                      </Button>
                    ))}
                    <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
                      {expanded ? "退出全屏" : "全屏编辑"}
                    </Button>
                    <Button
                      onClick={() => {
                        if (!draft.title.trim()) return;
                        change({ title: draft.title, text: draft.text, versions: [...current.versions, current.text] });
                        const next = { ...drafts };
                        delete next[current.id];
                        setDrafts(next);
                        toast("文档已保存");
                      }}
                    >
                      保存文档
                    </Button>
                  </div>
                  <input
                    className="pilot-nav-input"
                    aria-label="文档标题"
                    value={draft.title}
                    onChange={(event) => edit({ title: event.target.value })}
                  />
                  <div className="pilot-doc-editor" data-split={mode === "分屏" || undefined}>
                    {mode !== "预览" && (
                      <textarea
                        className="pilot-feature-text"
                        aria-label="Markdown 正文"
                        value={draft.text}
                        onChange={(event) => edit({ text: event.target.value })}
                      />
                    )}
                    {mode !== "编辑" && (
                      <div className="pilot-doc-reading">
                        <MarkdownContent text={draft.text} links={false} />
                      </div>
                    )}
                  </div>
                </>
              )}
              {!current.deleted && (
                <details className="pilot-settings-section">
                  <summary>更多操作</summary>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      change({ deleted: true });
                      resetView();
                      toast("文档已移入回收站");
                    }}
                  >
                    移到回收站
                  </Button>
                </details>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

type Plan = {
  id: string;
  title: string;
  chatId: string;
  enabled: boolean;
  mode: string;
  schedule: string;
  action: string;
  content: string;
  notification?: string;
  failure?: string;
};
const initialPlans: Plan[] = [
  {
    id: "daily",
    title: "每天核对发布清单",
    chatId: "release",
    enabled: true,
    mode: "周期",
    schedule: "0 9 * * *",
    action: "发送消息",
    content: "核对构建摘要和回归记录。",
  },
  {
    id: "weekly",
    title: "每周归档构建摘要",
    chatId: "release",
    enabled: false,
    mode: "周期",
    schedule: "30 17 * * 5",
    action: "Bash",
    content: "printf 'build-summary\\n'",
  },
];

export function Plans({
  chats,
  jump,
  toast,
}: {
  chats: Chat[];
  jump: (id: string) => void;
  toast: (text: string) => void;
}) {
  const [plans, setPlans] = useState(initialPlans);
  const [selected, select] = useState("");
  const [edit, setEdit] = useState<Plan>();
  const [filter, setFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const current = plans.find((item) => item.id === selected);
  const shown = plans.filter(
    (item) => item.title.includes(query) && (filter === "全部" || item.enabled === (filter === "已启用")),
  );
  const update = (item: Plan) =>
    setPlans((previous) =>
      previous.some((plan) => plan.id === item.id)
        ? previous.map((plan) => (plan.id === item.id ? item : plan))
        : [...previous, item],
    );
  return (
    <section className="pilot-content-split">
      <div className="pilot-feature-scroll pilot-panel-list">
        <div className="pilot-feature">
          <div className="pilot-feature-heading">
            <div className="pilot-actions">
              <input
                aria-label="搜索计划"
                placeholder="搜索计划"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <select aria-label="计划状态" value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option>全部</option>
                <option>已启用</option>
                <option>已暂停</option>
              </select>
            </div>
            <Button
              onClick={() =>
                setEdit({
                  id: localId(),
                  title: "",
                  chatId: chats[0]?.id || "",
                  enabled: true,
                  mode: "周期",
                  schedule: "0 9 * * *",
                  action: "发送消息",
                  content: "",
                })
              }
            >
              新建计划
            </Button>
          </div>
          <div className="pilot-table-wrap">
            <table className="pilot-feature-table">
              <thead>
                <tr>
                  <th>计划名称</th>
                  <th>Agent</th>
                  <th>绑定会话</th>
                  <th>周期</th>
                  <th>下次执行</th>
                  <th>最近结果</th>
                  <th>启用</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((plan) => (
                  <tr key={plan.id} data-selected={selected === plan.id || undefined}>
                    <td>
                      <button
                        onClick={() => {
                          select(plan.id);
                          setEdit(undefined);
                        }}
                      >
                        {plan.title}
                      </button>
                    </td>
                    <td>代码搭档</td>
                    <td>{chats.find((chat) => chat.id === plan.chatId)?.title}</td>
                    <td>{plan.schedule}</td>
                    <td>{plan.enabled ? "示例 · 明天" : "—"}</td>
                    <td>{plan.id === "daily" ? "已投递" : plan.id === "weekly" ? "模拟失败" : "暂无记录"}</td>
                    <td>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={"启用 " + plan.title}
                        checked={plan.enabled}
                        onChange={(event) => update({ ...plan, enabled: event.target.checked })}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shown.length && <p className="pilot-empty">没有匹配的计划。</p>}
          </div>
        </div>
      </div>
      {(edit || current) && (
        <SidePanel
          title={edit ? (edit.title ? "编辑计划" : "新建计划") : current!.title}
          close={() => (edit ? setEdit(undefined) : select(""))}
        >
          <div className="pilot-feature">
            {edit ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (edit.title.trim()) {
                    update(edit);
                    select(edit.id);
                    setEdit(undefined);
                    toast("计划已保存 · 不会执行");
                  }
                }}
              >
                <label className="pilot-field">
                  名称
                  <input
                    required
                    value={edit.title}
                    onChange={(event) => setEdit({ ...edit, title: event.target.value })}
                  />
                </label>
                <label className="pilot-field">
                  绑定会话
                  <select value={edit.chatId} onChange={(event) => setEdit({ ...edit, chatId: event.target.value })}>
                    {chats.map((chat) => (
                      <option value={chat.id} key={chat.id}>
                        {chat.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="pilot-field">
                  触发方式
                  <select
                    value={edit.mode}
                    onChange={(event) =>
                      setEdit({
                        ...edit,
                        mode: event.target.value,
                        schedule: event.target.value === "周期" ? "0 9 * * *" : "",
                      })
                    }
                  >
                    <option>周期</option>
                    <option>一次性</option>
                  </select>
                </label>
                <label className="pilot-field">
                  {edit.mode === "周期" ? "Cron 表达式" : "触发时间"}
                  <input
                    required
                    type={edit.mode === "周期" ? "text" : "datetime-local"}
                    value={edit.schedule}
                    onChange={(event) => setEdit({ ...edit, schedule: event.target.value })}
                  />
                </label>
                <p className="pilot-muted">
                  Asia/Hong_Kong ·{" "}
                  {edit.mode === "周期" && edit.schedule === "0 9 * * *"
                    ? "示例：接下来三天 09:00"
                    : "此配置在原型中未计算触发时间"}
                </p>
                <label className="pilot-field">
                  动作
                  <select value={edit.action} onChange={(event) => setEdit({ ...edit, action: event.target.value })}>
                    <option>发送消息</option>
                    <option>Bash</option>
                  </select>
                </label>
                <textarea
                  className="pilot-feature-text"
                  aria-label="动作内容"
                  required
                  value={edit.content}
                  onChange={(event) => setEdit({ ...edit, content: event.target.value })}
                />
                {edit.action === "Bash" && (
                  <>
                    <label className="pilot-field">
                      结果通知
                      <select
                        value={edit.notification ?? "仅失败时通知"}
                        onChange={(event) => setEdit({ ...edit, notification: event.target.value })}
                      >
                        <option>始终通知</option>
                        <option>仅失败时通知</option>
                        <option>不通知</option>
                      </select>
                    </label>
                    <label className="pilot-field">
                      失败策略
                      <select
                        value={edit.failure ?? "暂停计划"}
                        onChange={(event) => setEdit({ ...edit, failure: event.target.value })}
                      >
                        <option>暂停计划</option>
                        <option>下次照常</option>
                      </select>
                    </label>
                  </>
                )}
                <Button>保存计划</Button>
              </form>
            ) : (
              current && (
                <>
                  <Button variant="outline" onClick={() => setEdit(current)}>
                    编辑计划
                  </Button>
                  <dl className="pilot-record">
                    <dt>触发</dt>
                    <dd>
                      {current.mode} · {current.schedule}
                    </dd>
                    <dt>动作</dt>
                    <dd>{current.action}</dd>
                    <dt>状态</dt>
                    <dd>{current.enabled ? "已启用" : "仅暂停后续分派"}</dd>
                  </dl>
                  {current.id === "daily" || current.id === "weekly" ? (
                    <details>
                      <summary>12-13 09:00 · {current.id === "daily" ? "已投递" : "模拟失败"}</summary>
                      <p>
                        {current.id === "weekly"
                          ? "耗时 1 秒 · 示例文件缺失（退出码 1）"
                          : "耗时 1 秒 · 已加入会话队列"}
                      </p>
                      <p>{current.content}</p>
                      <Button size="sm" variant="outline" onClick={() => jump(current.chatId)}>
                        打开对应会话
                      </Button>
                    </details>
                  ) : (
                    <p className="pilot-muted">暂无运行记录。</p>
                  )}
                </>
              )
            )}
          </div>
        </SidePanel>
      )}
    </section>
  );
}
