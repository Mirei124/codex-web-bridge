import { useState } from "react";
import { ArrowLeft, Bot, KeyRound } from "lucide-react";
import { Button } from "@/workbench/components/ui/button";
import { chatgptAddress, engineDefaults, engines, localId, profileDraft, type Engine, type Profile } from "./catalog";

export function FirstUse({
  ready,
  offline = false,
  name,
  directory,
  draft,
  setDraft,
  create,
  send,
}: {
  ready: boolean;
  offline?: boolean;
  name: string;
  directory: string;
  draft: string;
  setDraft: (value: string) => void;
  create: () => void;
  send: () => void;
}) {
  return (
    <div className="pilot-onboarding">
      <div className="pilot-onboarding-message">
        <div className="pilot-mark">
          <Bot size={18} />
        </div>
        <h2>{ready ? "想让 Agent 做什么？" : "开始你的第一段会话"}</h2>
        <p>{ready ? name + " · 本机 · " + directory : "创建一个 Agent，绑定引擎配置。你也可以先在下方写下消息。"}</p>
        {!ready && <Button onClick={create}>创建 Agent 并绑定</Button>}
      </div>
      <form
        className="pilot-composer pilot-onboarding-draft"
        onSubmit={(event) => {
          event.preventDefault();
          if (!offline && ready && draft.trim()) send();
        }}
      >
        <textarea
          aria-label="首条消息"
          value={draft}
          placeholder="写下一点想法…"
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="pilot-title-row">
          <small>
            {offline
              ? "已断线 · 草稿只在当前页，无法发送"
              : ready
                ? "首条消息发送后固定使用此 Agent 和目录。"
                : "未绑定配置 · 可以先编辑草稿"}
          </small>
          <Button size="sm" disabled={offline || !ready || !draft.trim()}>
            发送
          </Button>
        </div>
      </form>
    </div>
  );
}

export type CreateDraft = { name: string; engine: Engine; profileId: string; directory: string };
export function CreateAgent({
  draft,
  setDraft,
  profiles,
  enginesPage,
  back,
  submit,
}: {
  draft: CreateDraft;
  setDraft: (value: CreateDraft) => void;
  profiles: Profile[];
  enginesPage: () => void;
  back: () => void;
  submit: () => void;
}) {
  const matching = profiles.filter((profile) => profile.engine === draft.engine && profile.status === "可用");
  return (
    <form
      className="pilot-settings"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.name.trim() && matching.some((profile) => profile.id === draft.profileId)) submit();
      }}
    >
      <Button variant="ghost" type="button" size="sm" onClick={back}>
        <ArrowLeft />
        返回首次使用
      </Button>
      <h2 className="pilot-feature-title">新 Agent</h2>
      <p className="pilot-muted">创建后执行引擎固定，可以从设置更换同引擎的配置。</p>
      <label className="pilot-field">
        名称
        <input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label className="pilot-field">
        执行引擎
        <select
          value={draft.engine}
          onChange={(event) => setDraft({ ...draft, engine: event.target.value as Engine, profileId: "" })}
        >
          {engines.map((engine) => (
            <option key={engine}>{engine}</option>
          ))}
        </select>
      </label>
      <div className="pilot-field">
        <span>引擎配置</span>
        {matching.length ? (
          <select
            aria-label="引擎配置"
            required
            value={draft.profileId}
            onChange={(event) => setDraft({ ...draft, profileId: event.target.value })}
          >
            <option value="">选择配置</option>
            {matching.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={enginesPage}>
            暂无可用配置 · 前往配置
          </Button>
        )}
      </div>
      {matching.length > 0 && (
        <Button type="button" variant="outline" size="sm" onClick={enginesPage}>
          管理引擎配置
        </Button>
      )}
      <details className="pilot-settings-section">
        <summary>更多设置</summary>
        <label className="pilot-field">
          默认工作目录
          <select value={draft.directory} onChange={(event) => setDraft({ ...draft, directory: event.target.value })}>
            <option>~/work/docs-site</option>
            <option>~/work/release</option>
          </select>
        </label>
      </details>
      <div className="pilot-save">
        <Button type="submit" disabled={!matching.some((profile) => profile.id === draft.profileId)}>
          创建 Agent
        </Button>
      </div>
    </form>
  );
}

type EditorMode = "edit" | "import" | "new";
export function EngineManager({
  profiles,
  setProfiles,
  selectedId,
  select,
  agent,
  back,
  backLabel = "返回创建 Agent",
}: {
  profiles: Profile[];
  setProfiles: (value: Profile[]) => void;
  selectedId: string;
  select: (value: string) => void;
  agent: { name: string; profile: string };
  back?: () => void;
  backLabel?: string;
}) {
  const current = profiles.find((profile) => profile.id === selectedId) ?? profiles[0];
  const [edit, setEdit] = useState<{ mode: EditorMode; profile: Profile }>();
  const [key, setKey] = useState("");
  const [tests, setTests] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);
  const open = (mode: EditorMode, item?: Profile) => {
    setKey("");
    setConfirmDelete(false);
    setEdit({ mode, profile: item ? { ...item } : profileDraft(current?.engine || "Codex") });
  };
  const patch = (part: Partial<Profile>) => edit && setEdit({ ...edit, profile: { ...edit.profile, ...part } });
  const test = () => {
    if (!current) return;
    const message =
      current.status === "登录过期"
        ? "请在原生 Codex 重新登录，再导入 auth.json。"
        : current.status === "配置异常"
          ? "示例测试失败。请核对服务地址与模型。"
          : "示例测试通过。未连接真实服务。";
    setTests({ ...tests, [current.id]: message });
    if (current.status === "未验证")
      setProfiles(profiles.map((profile) => (profile.id === current.id ? { ...profile, status: "可用" } : profile)));
  };
  return (
    <div className="pilot-feature-scroll">
      <div className="pilot-feature">
        {back && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setKey("");
              back();
            }}
          >
            <ArrowLeft />
            返回创建 Agent
          </Button>
        )}
        {!edit && (
          <>
            <div className="pilot-feature-heading">
              <div>
                <h2>{current?.name || "暂无引擎配置"}</h2>
                <p>离线示例，不读取配置文件或连接服务。</p>
              </div>
              <div className="pilot-actions">
                <Button variant="outline" onClick={() => open("import")}>
                  导入示例配置
                </Button>
                <Button onClick={() => open("new")}>新建配置</Button>
              </div>
            </div>
            {current && (
              <>
                <dl className="pilot-record">
                  <dt>引擎</dt>
                  <dd>
                    {current.engine} · {current.status}
                  </dd>
                  <dt>模型</dt>
                  <dd>{current.model}</dd>
                  {current.engine === "Codex" && (
                    <>
                      <dt>推理等级</dt>
                      <dd>{current.effort}</dd>
                    </>
                  )}
                  <dt>服务地址</dt>
                  <dd>{current.address}</dd>
                  <dt>认证方式</dt>
                  <dd>
                    {current.auth}
                    {current.keyConfigured && current.auth === "API Key" ? " · 已设置（示例）" : ""}
                  </dd>
                  <dt>使用此配置</dt>
                  <dd>{agent.profile === current.name ? agent.name : "暂无 Agent"}</dd>
                </dl>
                <div className="pilot-actions">
                  <Button variant="outline" onClick={test}>
                    测试连接
                  </Button>
                  <Button variant="outline" onClick={() => open("edit", current)}>
                    编辑配置
                  </Button>
                  <Button variant="ghost" onClick={() => open("import", current)}>
                    重新导入
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmDelete(true)}>
                    删除配置
                  </Button>
                </div>
                {tests[current.id] && (
                  <p className="pilot-feedback" role="status">
                    {tests[current.id]}
                  </p>
                )}
                {confirmDelete && (
                  <p className="pilot-error">
                    移除 {current.name} 的示例登记？{" "}
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => {
                        setProfiles(profiles.filter((item) => item.id !== current.id));
                        setConfirmDelete(false);
                      }}
                    >
                      确认删除
                    </Button>{" "}
                    <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                      取消
                    </Button>
                  </p>
                )}
              </>
            )}
          </>
        )}
        {edit && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const item = {
                ...edit.profile,
                name: edit.profile.name.trim(),
                id: edit.profile.id || localId(),
                keyConfigured: edit.profile.auth === "API Key" && (edit.profile.keyConfigured || Boolean(key.trim())),
                status: edit.mode === "import" ? ("可用" as const) : ("未验证" as const),
              };
              if (!item.name) return;
              setProfiles([...profiles.filter((profile) => profile.id !== item.id), item]);
              select(item.id);
              setKey("");
              setEdit(undefined);
            }}
          >
            <h2 className="pilot-feature-title">
              {edit.mode === "import" ? "预览导入配置" : edit.mode === "new" ? "新建配置" : "编辑配置"}
            </h2>
            {edit.mode === "import" && (
              <p className="pilot-feedback">
                {edit.profile.engine === "Codex" ? "模拟来源：config.toml 和可选 auth.json" : "模拟来源：settings.json"}
                。不会读取文件。
              </p>
            )}
            <label className="pilot-field">
              执行引擎
              <select
                value={edit.profile.engine}
                disabled={Boolean(edit.profile.id)}
                onChange={(event) => {
                  setEdit({
                    ...edit,
                    profile: { ...profileDraft(event.target.value as Engine), name: edit.profile.name },
                  });
                  setKey("");
                }}
              >
                {engines.map((engine) => (
                  <option key={engine}>{engine}</option>
                ))}
              </select>
            </label>
            <label className="pilot-field">
              配置名称
              <input required value={edit.profile.name} onChange={(event) => patch({ name: event.target.value })} />
            </label>
            <label className="pilot-field">
              模型
              <input required value={edit.profile.model} onChange={(event) => patch({ model: event.target.value })} />
            </label>
            {edit.profile.engine === "Codex" && (
              <label className="pilot-field">
                推理等级
                <select value={edit.profile.effort} onChange={(event) => patch({ effort: event.target.value })}>
                  {["引擎默认", "低", "中等", "高"].map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="pilot-field">
              {edit.profile.engine === "Codex" ? "Responses 地址" : "Messages 地址"}
              <input
                required
                readOnly={edit.profile.auth === "ChatGPT 登录"}
                value={edit.profile.address}
                onChange={(event) => patch({ address: event.target.value })}
              />
            </label>
            <label className="pilot-field">
              认证方式
              <select
                value={edit.profile.auth}
                onChange={(event) => {
                  const auth = event.target.value;
                  patch({
                    auth,
                    keyConfigured: false,
                    address:
                      auth === "ChatGPT 登录"
                        ? chatgptAddress
                        : edit.profile.auth === "ChatGPT 登录"
                          ? engineDefaults[edit.profile.engine].address
                          : edit.profile.address,
                  });
                  setKey("");
                }}
              >
                {engineDefaults[edit.profile.engine].auth.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            {edit.profile.auth === "API Key" && (
              <>
                <label className="pilot-field">
                  <span>
                    API Key <KeyRound size={13} />
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(event) => setKey(event.target.value)}
                    placeholder={edit.profile.keyConfigured ? "已配置（示例）" : "模拟输入"}
                  />
                </label>
                <p className="pilot-muted">请勿输入真实密钥。示例仅保存设置状态。</p>
              </>
            )}
            <div className="pilot-sticky-actions">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setKey("");
                  setEdit(undefined);
                }}
              >
                取消
              </Button>
              <Button type="submit">{edit.mode === "import" ? "确认导入" : "保存配置"}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
