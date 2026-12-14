import { useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Plus, RotateCw, Sparkles } from "lucide-react";
import { Button } from "@/workbench/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import { IconButton, SidePanel } from "./shared";
import { localId } from "./catalog";

type Device = {
  id: string;
  name: string;
  system: string;
  address: string;
  status: string;
  management: "本机" | "SSH" | "直连";
  engines: string;
  jobs: string;
};
const fixtureDevices: Device[] = [
  {
    id: "local",
    name: "本机",
    system: "Linux",
    address: "http://127.0.0.1:4310",
    status: "在线",
    management: "本机",
    engines: "Codex、Claude",
    jobs: "1",
  },
  {
    id: "build",
    name: "构建设备",
    system: "Ubuntu",
    address: "https://build.example.invalid:8443",
    status: "在线",
    management: "SSH",
    engines: "Codex",
    jobs: "2",
  },
  {
    id: "test",
    name: "测试设备",
    system: "macOS",
    address: "https://test.example.invalid",
    status: "离线",
    management: "直连",
    engines: "Claude",
    jobs: "未知",
  },
];
export function Devices({ dashboard, toast }: { dashboard: boolean; toast: (text: string) => void }) {
  const [devices, setDevices] = useState(fixtureDevices);
  const [selected, select] = useState("");
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("概览");
  const [edit, setEdit] = useState<"add" | "edit">();
  const [mode, setMode] = useState<"直连" | "SSH">("直连");
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [sshDirectory, setSshDirectory] = useState("/srv/cwb");
  const [port, setPort] = useState(8443);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<"stop" | "remove">();
  const current = devices.find((item) => item.id === selected);
  const update = (part: Partial<Device>) =>
    setDevices((previous) => previous.map((item) => (item.id === selected ? { ...item, ...part } : item)));
  const open = (form: "add" | "edit") => {
    setEdit(form);
    setStep(0);
    setCode("");
    setNotice("");
    setName(form === "edit" ? current!.name : "");
    setAddress(form === "edit" ? current!.address : "");
  };
  const close = () => {
    if (edit) setEdit(undefined);
    else select("");
    setCode("");
    setNotice("");
  };
  const save = () => {
    setCode("");
    setNotice("");
    if (edit === "add" && mode === "SSH" && step < 3) {
      setStep(step + 1);
      return;
    }
    let endpoint: URL;
    try {
      endpoint = new URL(edit === "add" && mode === "SSH" ? "https://deploy.example.invalid:" + port : address);
      if (!["https:", "http:"].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw Error();
    } catch {
      setNotice("请输入不含凭据的 HTTP(S) 业务地址。");
      return;
    }
    if (edit === "edit") update({ name: name.trim() || endpoint.hostname, address: endpoint.origin });
    else {
      const id = localId();
      setDevices([
        ...devices,
        {
          id,
          name: name.trim() || endpoint.hostname,
          system: "示例 Linux",
          address: endpoint.origin,
          status: "在线",
          management: mode,
          engines: "待检测",
          jobs: "0",
        },
      ]);
      select(id);
    }
    setEdit(undefined);
    toast("设备已登记 · 不连接真实服务");
  };
  return (
    <div className="pilot-content-split">
      <div className="pilot-feature-scroll pilot-panel-list">
        <div className="pilot-feature">
          <div className="pilot-feature-heading">
            <input
              className="pilot-nav-input"
              aria-label="搜索设备"
              placeholder="搜索设备名称或地址"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <Button onClick={() => open("add")}>添加设备</Button>
          </div>
          <div className="pilot-table-wrap">
            <table className="pilot-feature-table">
              <thead>
                <tr>
                  <th>设备</th>
                  <th>系统</th>
                  <th>业务地址</th>
                  <th>状态</th>
                  <th>引擎</th>
                  <th>运行任务</th>
                </tr>
              </thead>
              <tbody>
                {devices
                  .filter((item) => (item.name + item.address).includes(query))
                  .map((item) => (
                    <tr key={item.id} data-selected={item.id === selected || undefined}>
                      <td>
                        <button
                          onClick={() => {
                            select(item.id);
                            setEdit(undefined);
                            setCode("");
                            setNotice("");
                            setSection("概览");
                          }}
                        >
                          {item.name}
                        </button>
                      </td>
                      <td>{item.system}</td>
                      <td>{item.address}</td>
                      <td>{item.status}</td>
                      <td>{item.engines}</td>
                      <td>{item.jobs}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!devices.some((item) => (item.name + item.address).includes(query)) && (
              <p className="pilot-empty">没有匹配设备。</p>
            )}
          </div>
        </div>
      </div>
      {(edit || current) && (
        <SidePanel title={edit ? (edit === "add" ? "添加设备" : "修改配置") : current!.name} close={close}>
          <div className="pilot-feature">
            {edit ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  save();
                }}
              >
                <p className="pilot-feedback">离线示例，请勿输入真实凭据。</p>
                {edit === "add" && (
                  <div className="pilot-segment">
                    {(["直连", "SSH"] as const).map((item) => (
                      <button
                        type="button"
                        key={item}
                        aria-pressed={mode === item}
                        onClick={() => {
                          setMode(item);
                          setStep(0);
                          setCode("");
                        }}
                      >
                        {item === "直连" ? "连接已有服务" : "SSH 部署"}
                      </button>
                    ))}
                  </div>
                )}
                {edit === "edit" || mode === "直连" ? (
                  <>
                    <label className="pilot-field">
                      设备名称
                      <input value={name} onChange={(event) => setName(event.target.value)} />
                    </label>
                    <label className="pilot-field">
                      业务地址
                      <input required value={address} onChange={(event) => setAddress(event.target.value)} />
                    </label>
                    {edit === "add" && (
                      <label className="pilot-field">
                        示例凭据
                        <input
                          type="password"
                          autoComplete="off"
                          value={code}
                          onChange={(event) => setCode(event.target.value)}
                        />
                      </label>
                    )}
                  </>
                ) : (
                  <>
                    <h3 className="pilot-feature-title">
                      {["SSH 登录", "核对主机指纹", "安装设置", "部署预览"][step]}
                    </h3>
                    {step === 0 && (
                      <>
                        <p>deploy.example.invalid · demo</p>
                        <label className="pilot-field">
                          示例 SSH 密码
                          <input
                            type="password"
                            autoComplete="off"
                            value={code}
                            onChange={(event) => setCode(event.target.value)}
                          />
                        </label>
                      </>
                    )}
                    {step === 1 && <p className="pilot-feedback">deploy.example.invalid · SHA256:demoFingerprint</p>}
                    {step === 2 && (
                      <>
                        <label className="pilot-field">
                          安装目录
                          <input
                            value={sshDirectory}
                            onChange={(event) => setSshDirectory(event.target.value)}
                            required
                          />
                        </label>
                        <label className="pilot-field">
                          服务端口
                          <input
                            type="number"
                            value={port}
                            onChange={(event) => setPort(Number(event.target.value))}
                            min="1"
                            max="65535"
                            required
                          />
                        </label>
                      </>
                    )}
                    {step === 3 && (
                      <p className="pilot-feedback">
                        模拟安装到 {sshDirectory}。业务地址 https://deploy.example.invalid:{port} 直连，SSH
                        不转发业务端口。
                      </p>
                    )}
                  </>
                )}
                {notice && (
                  <p className="pilot-error" role="alert">
                    {notice}
                  </p>
                )}
                <div className="pilot-actions pilot-save">
                  <Button type="button" variant="outline" onClick={close}>
                    取消
                  </Button>
                  <Button>
                    {edit === "edit" || mode === "直连"
                      ? "保存登记"
                      : ["查看指纹", "确认指纹", "预览部署", "确认部署"][step]}
                  </Button>
                </div>
              </form>
            ) : (
              current && (
                <>
                  <div className="pilot-segment">
                    {["概览", "引擎", "服务管理"].map((item) => (
                      <button
                        key={item}
                        aria-pressed={section === item}
                        onClick={() => {
                          setSection(item);
                          setNotice("");
                        }}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                  {section === "概览" && (
                    <>
                      <dl className="pilot-record">
                        <dt>状态</dt>
                        <dd>{current.status}</dd>
                        <dt>地址</dt>
                        <dd>{current.address}</dd>
                        <dt>管理方式</dt>
                        <dd>{current.management}</dd>
                      </dl>
                      <div className="pilot-actions">
                        <Button
                          variant="outline"
                          onClick={() =>
                            setNotice(current.status === "在线" ? "模拟连接测试通过。" : "此设备当前不可达。")
                          }
                        >
                          测试连接
                        </Button>
                        {current.id !== "local" && (
                          <>
                            <Button
                              variant="outline"
                              onClick={() => {
                                update({ status: "在线" });
                                setNotice("模拟重连成功。");
                              }}
                            >
                              重连
                            </Button>
                            <Button variant="ghost" onClick={() => open("edit")}>
                              修改配置
                            </Button>
                          </>
                        )}
                      </div>
                    </>
                  )}
                  {section === "引擎" && <p className="pilot-feedback">{current.engines}</p>}
                  {section === "服务管理" && (
                    <>
                      <p>
                        {current.management === "直连"
                          ? "未配置 SSH 管理，需在设备上操作服务。"
                          : current.id === "local" && dashboard
                            ? "本机服务由桌面端管理。"
                            : "此处仅模拟进程状态。"}
                      </p>
                      <div className="pilot-actions">
                        {(current.management === "SSH" || (current.management === "本机" && !dashboard)) &&
                          (current.status === "已停止" ? (
                            <Button variant="outline" onClick={() => update({ status: "在线" })}>
                              启动服务
                            </Button>
                          ) : (
                            <Button variant="outline" onClick={() => setConfirm("stop")}>
                              停止服务
                            </Button>
                          ))}
                        {current.management !== "本机" && (
                          <Button variant="destructive" onClick={() => setConfirm("remove")}>
                            移除登记
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                  {notice && (
                    <p className="pilot-feedback" role="status">
                      {notice}
                    </p>
                  )}
                </>
              )
            )}
          </div>
        </SidePanel>
      )}
      <Dialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open) setConfirm(undefined);
        }}
      >
        <DialogContent>
          <DialogTitle>{confirm === "stop" ? "停止服务" : "移除登记"}</DialogTitle>
          <DialogDescription>
            {current?.name}：
            {confirm === "stop" ? "影响该设备的运行任务，保留登记。" : "仅从工作台移除登记，设备数据和执行保留。"}
          </DialogDescription>
          <div className="pilot-actions">
            <Button variant="outline" onClick={() => setConfirm(undefined)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (confirm === "stop") update({ status: "已停止", jobs: "0" });
                else {
                  setDevices(devices.filter((item) => item.id !== selected));
                  select("");
                }
                setConfirm(undefined);
              }}
            >
              确认
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const browserAgents = ["代码搭档", "发布助手"];
type WebTab = { history: string[]; index: number };
type WebSession = { tabs: WebTab[]; active: number; control: "Agent 操作中" | "空闲" | "人工操作" };
const makeTab = (address: string): WebTab => ({ history: [address], index: 0 });
const addressOf = (tab: WebTab) => tab.history[tab.index];
const webFixture: Record<string, WebSession> = {
  代码搭档: {
    tabs: ["https://docs.example.invalid/help", "https://docs.example.invalid/releases"].map(makeTab),
    active: 0,
    control: "Agent 操作中",
  },
  发布助手: { tabs: [makeTab("https://docs.example.invalid/releases")], active: 0, control: "空闲" },
};
const pageTitle = (url: string) =>
  url.endsWith("/releases") ? "发布记录" : url.endsWith("/help") ? "帮助中心" : "文档站";

export function BrowserPreview({ dashboard, toast }: { dashboard: boolean; toast: (text: string) => void }) {
  const [agent, setAgent] = useState(browserAgents[0]);
  const [sessions, setSessions] = useState(webFixture);
  const [readOnly, setReadOnly] = useState(false);
  const [input, setInput] = useState<string>();
  const [handoff, setHandoff] = useState(false);
  const [note, setNote] = useState("");
  const current = sessions[agent];
  const tab = current.tabs[current.active];
  const url = addressOf(tab);
  const edit = (patch: Partial<WebSession>) => setSessions({ ...sessions, [agent]: { ...current, ...patch } });
  const updateTab = (value: WebTab) => {
    edit({ tabs: current.tabs.map((item, index) => (index === current.active ? value : item)) });
    setInput(undefined);
  };
  const browse = (address: string) => {
    if (current.control !== "人工操作") return;
    if (address !== url)
      updateTab({ history: [...tab.history.slice(0, tab.index + 1), address], index: tab.index + 1 });
    else setInput(undefined);
  };
  const closeHandoff = () => {
    setHandoff(false);
    setNote("");
  };
  return (
    <div className="pilot-feature-scroll">
      <div className="pilot-feature pilot-browser-feature" data-readonly={dashboard || readOnly || undefined}>
        {!dashboard && (
          <label className="pilot-actions">
            <input type="checkbox" checked={readOnly} onChange={(event) => setReadOnly(event.target.checked)} />
            查看只读端
          </label>
        )}
        {dashboard || readOnly ? (
          <>
            <h2 className="pilot-feature-title">只读浏览器状态</h2>
            <p className="pilot-muted">网页操作请在本机 Electron 完成。</p>
            {browserAgents.map((name) => (
              <div key={name} className="pilot-field">
                <strong>{name}</strong>
                <span>
                  {pageTitle(addressOf(sessions[name].tabs[sessions[name].active]))} · {sessions[name].control}
                </span>
              </div>
            ))}
          </>
        ) : (
          <>
            <div className="pilot-feature-heading">
              <label>
                Agent{" "}
                <select
                  value={agent}
                  onChange={(event) => {
                    setAgent(event.target.value);
                    setInput(undefined);
                  }}
                >
                  {browserAgents.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
              <div className="pilot-actions">
                <span>{current.control}</span>
                {current.control === "人工操作" ? (
                  <>
                    <Button variant="outline" onClick={() => edit({ control: "空闲" })}>
                      结束手动浏览
                    </Button>
                    <Button onClick={() => setHandoff(true)}>交给 Agent</Button>
                  </>
                ) : (
                  <Button onClick={() => edit({ control: "人工操作" })}>
                    {current.control === "空闲" ? "手动浏览" : "接管网页"}
                  </Button>
                )}
              </div>
            </div>
            <div className="pilot-actions pilot-browser-tabs">
              {current.tabs.map((address, index) => (
                <div key={index} className="pilot-segment">
                  <button
                    type="button"
                    aria-pressed={current.active === index}
                    onClick={() => {
                      edit({ active: index });
                      setInput(undefined);
                    }}
                  >
                    {pageTitle(addressOf(address))}
                  </button>
                  <button
                    type="button"
                    aria-label={"关闭网页标签 " + (index + 1)}
                    disabled={current.tabs.length === 1 || current.control !== "人工操作"}
                    onClick={() => {
                      edit({
                        tabs: current.tabs.filter((_, item) => item !== index),
                        active: Math.min(current.tabs.length - 2, current.active - Number(index < current.active)),
                      });
                      setInput(undefined);
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
              <IconButton
                icon={Plus}
                label="添加网页标签"
                disabled={current.control !== "人工操作"}
                onClick={() => {
                  edit({
                    tabs: [...current.tabs, makeTab("https://docs.example.invalid/")],
                    active: current.tabs.length,
                  });
                  setInput(undefined);
                }}
              />
            </div>
            <form
              className="pilot-actions pilot-browser-address"
              onSubmit={(event) => {
                event.preventDefault();
                if (input?.trim()) browse(input.trim());
              }}
            >
              <IconButton
                icon={ArrowLeft}
                label="后退"
                disabled={tab.index === 0 || current.control !== "人工操作"}
                onClick={() => updateTab({ ...tab, index: tab.index - 1 })}
              />
              <IconButton
                icon={ArrowRight}
                label="前进"
                disabled={tab.index === tab.history.length - 1 || current.control !== "人工操作"}
                onClick={() => updateTab({ ...tab, index: tab.index + 1 })}
              />
              <IconButton
                icon={RotateCw}
                label="刷新示例"
                disabled={current.control !== "人工操作"}
                onClick={() => toast("已刷新离线示例")}
              />
              <input
                aria-label="模拟网页地址"
                value={input ?? url}
                onChange={(event) => setInput(event.target.value)}
                readOnly={current.control !== "人工操作"}
              />
              <Button size="sm" disabled={current.control !== "人工操作"}>
                前往
              </Button>
            </form>
            <div className="pilot-mock-web">
              <small>文档站 · 离线示例</small>
              <h2>{pageTitle(url)}</h2>
              <p>查看导航、常见问题和发布记录。</p>
              <div className="pilot-actions">
                {["帮助中心", "发布记录"].map((label, index) => (
                  <Button
                    key={label}
                    variant="outline"
                    disabled={current.control !== "人工操作"}
                    onClick={() =>
                      browse(index ? "https://docs.example.invalid/releases" : "https://docs.example.invalid/help")
                    }
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </div>
          </>
        )}
        <Dialog
          open={handoff && !dashboard && !readOnly}
          onOpenChange={(open) => {
            if (open) setHandoff(true);
            else closeHandoff();
          }}
        >
          <DialogContent>
            <DialogTitle>交给 Agent</DialogTitle>
            <DialogDescription>归还当前标签给 {agent}。原会话保留。</DialogDescription>
            <textarea
              className="pilot-feature-text"
              aria-label="归还备注"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <div className="pilot-actions">
              <Button variant="outline" onClick={closeHandoff}>
                取消
              </Button>
              <Button
                onClick={() => {
                  edit({ control: "Agent 操作中" });
                  closeHandoff();
                  toast("已交还示例标签");
                }}
              >
                确认归还
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}

export type GlobalSection = "通用设置" | "外观" | "本机服务" | "关于";
export const globalSections: GlobalSection[] = ["通用设置", "外观", "本机服务", "关于"];
export function GlobalSettings({
  section,
  dashboard,
  directory,
  setDirectory,
  defaultAgent,
  setDefaultAgent,
  activeAgent,
  scale,
  setScale,
  theme,
  setTheme,
  logout,
  toast,
}: {
  section: GlobalSection;
  dashboard: boolean;
  directory: string;
  setDirectory: (value: string) => void;
  defaultAgent: string;
  setDefaultAgent: (value: string) => void;
  activeAgent: string;
  scale: string;
  setScale: (value: string) => void;
  theme: string;
  setTheme: (value: string) => void;
  logout: () => void;
  toast: (message: string) => void;
}) {
  const [running, setRunning] = useState(true);
  const page = dashboard && section === "本机服务" ? "通用设置" : section;
  return (
    <div className="pilot-feature-scroll">
      <div className="pilot-feature">
        <h2 className="pilot-feature-title">{page}</h2>
        <div hidden={page !== "通用设置"}>
          <label className="pilot-field">
            默认 Agent
            <select value={defaultAgent} onChange={(event) => setDefaultAgent(event.target.value)}>
              <option value="">{activeAgent}（当前）</option>
              {["文档助手", "发布助手"]
                .filter((name) => name !== activeAgent)
                .map((name) => (
                  <option key={name}>{name}</option>
                ))}
            </select>
          </label>
          <label className="pilot-field">
            默认工作目录
            <select value={directory} onChange={(event) => setDirectory(event.target.value)}>
              <option>~/work/docs-site</option>
              <option>~/work/release</option>
            </select>
          </label>
          {!dashboard && (
            <>
              <label className="pilot-field">
                开机启动
                <input type="checkbox" role="switch" />
              </label>
              <label className="pilot-field">
                关闭窗口时
                <select>
                  <option>后台保留服务</option>
                  <option>退出应用</option>
                </select>
              </label>
            </>
          )}
          <label className="pilot-field">
            桌面通知
            <input type="checkbox" role="switch" defaultChecked={!dashboard} />
          </label>
        </div>
        <div hidden={page !== "外观"}>
          <label className="pilot-field">
            主题
            <select value={theme} onChange={(event) => setTheme(event.target.value)}>
              <option>跟随系统</option>
              <option>浅色</option>
              <option>深色</option>
            </select>
          </label>
          <label className="pilot-field">
            界面缩放
            <select value={scale} onChange={(event) => setScale(event.target.value)}>
              {[90, 100, 110, 125].map((value) => (
                <option key={value} value={value}>
                  {value}%
                </option>
              ))}
            </select>
          </label>
          <label className="pilot-field">
            聊天字号
            <select
              defaultValue="14"
              onChange={(event) =>
                document.documentElement.style.setProperty("--pilot-chat-size", event.target.value + "px")
              }
            >
              <option>13</option>
              <option>14</option>
              <option>17</option>
            </select>
          </label>
          <p className="pilot-feedback pilot-message-body">预览 · 已核对帮助中心入口。</p>
        </div>
        {!dashboard && page === "本机服务" && (
          <>
            <dl className="pilot-record">
              <dt>状态</dt>
              <dd>{running ? "运行中" : "已停止"}</dd>
              <dt>监听</dt>
              <dd>http://127.0.0.1:4310</dd>
              <dt>数据目录</dt>
              <dd>~/.config/cwb_workbench</dd>
            </dl>
            <div className="pilot-actions">
              <Button variant="outline" onClick={() => setRunning(!running)}>
                {running ? "停止服务" : "启动服务"}
              </Button>
              <Button variant="outline" disabled={!running} onClick={() => toast("已重启示例服务")}>
                重启服务
              </Button>
            </div>
            <details className="pilot-feedback">
              <summary>查看示例日志</summary>10:43:02 · 本机服务开始监听。
            </details>
          </>
        )}
        {page === "关于" && (
          <>
            <p>CWB 工作台 · React 视觉试点</p>
            <details className="pilot-feedback">
              <summary>开源许可</summary>试点组件使用 shadcn/ui、Radix 和 Lucide。
            </details>
            <Button variant="outline" onClick={() => toast("离线示例不会检查更新")}>
              检查更新
            </Button>
          </>
        )}
        {dashboard && (
          <div className="pilot-settings-section">
            <p>退出仅结束本页会话，已提交的任务仍在执行。</p>
            <Button variant="outline" onClick={logout}>
              退出登录
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function DashboardLogin({
  expired,
  login,
  desktop,
}: {
  expired: boolean;
  login: () => void;
  desktop: () => void;
}) {
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState(false);
  return (
    <div className="pilot-dashboard-login">
      <form
        className="pilot-dashboard-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (value !== "cwb-demo") {
            setError(true);
            setValue("");
            return;
          }
          login();
        }}
      >
        <div className="pilot-mark">
          <Sparkles size={18} />
        </div>
        <h1>CWB 工作台</h1>
        <p>
          正式使用时请从 Dashboard 启动终端获取临时口令。此处仅用 <code>cwb-demo</code> 演示。
        </p>
        {expired && <p role="status">登录已过期，请重新输入示例口令。</p>}
        {error && (
          <p className="pilot-error" role="alert">
            请输入正确的演示口令。
          </p>
        )}
        <div className="pilot-actions">
          <input
            autoFocus
            aria-label="临时口令"
            type={visible ? "text" : "password"}
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <IconButton
            icon={visible ? EyeOff : Eye}
            label={visible ? "隐藏口令" : "显示口令"}
            onClick={() => setVisible(!visible)}
          />
        </div>
        <div className="pilot-actions">
          <Button type="submit">登录</Button>
          <Button type="button" variant="ghost" onClick={desktop}>
            回桌面试点
          </Button>
        </div>
      </form>
    </div>
  );
}
