import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/workbench/components/ui/button";
import { MarkdownContent } from "@/workbench/components/markdown-content";
import { localId, parseMcp, type Resource, type ResourceKind } from "./catalog";

export function Library({
  kind,
  createRequested,
  consumeRequest,
  resources,
  update,
  selected,
  select,
  enabled,
  agent,
  back,
  toast,
}: {
  kind: ResourceKind;
  createRequested: boolean;
  consumeRequest: () => void;
  resources: Resource[];
  update: (value: Resource[]) => void;
  selected: string;
  select: (value: string) => void;
  enabled: string[];
  agent: string;
  back?: () => void;
  toast: (value: string) => void;
}) {
  const current =
    resources.find((item) => item.id === selected && item.kind === kind) ??
    resources.find((item) => item.kind === kind);
  const [edit, setEdit] = useState<Resource>();
  const [raw, setRaw] = useState("");
  const [mode, setMode] = useState<"form" | "json" | "batch">("form");
  const [preview, setPreview] = useState<[string, Record<string, unknown>][]>();
  const [error, setError] = useState("");
  const [test, setTest] = useState<Record<string, boolean>>({});
  const open = (item?: Resource, batch = false) => {
    const draft = item
      ? { ...item }
      : { id: "", kind, name: "", detail: "", path: "", config: { command: "example-mcp" } };
    setEdit(draft);
    setMode(batch ? "batch" : "form");
    setError("");
    setPreview(undefined);
    setRaw(
      batch
        ? JSON.stringify(
            {
              mcpServers: {
                文档索引: { command: "duplicate" },
                构建索引: { url: "https://build.example.invalid/mcp" },
              },
            },
            null,
            2,
          )
        : "",
    );
  };
  useEffect(() => {
    if (createRequested) {
      open();
      consumeRequest();
    }
  }, [createRequested]);
  const collision = (name: string) =>
    resources.some((item) => item.kind === kind && item.name === name && item.id !== edit?.id);
  const failure = (reason: unknown) => setError(reason instanceof Error ? reason.message : "配置无法识别。");
  const switchMode = () => {
    if (!edit) return;
    setError("");
    if (mode === "form") {
      setRaw(JSON.stringify({ mcpServers: { [edit.name || "新 MCP"]: edit.config } }, null, 2));
      setMode("json");
    } else
      try {
        const entries = parseMcp(raw);
        if (entries.length !== 1) throw new Error("多项配置请使用批量导入。");
        const [[name, config]] = entries;
        setEdit({ ...edit, name, config });
        setMode("form");
      } catch (error) {
        failure(error);
      }
  };
  const save = () => {
    if (!edit) return;
    try {
      setError("");
      if (mode === "batch") {
        if (!preview) return setPreview(parseMcp(raw));
        const entries = preview.filter(([name]) => !collision(name));
        update([
          ...resources,
          ...entries.map(([name, config]) => ({ id: localId(), name, config, kind, detail: "从示例 JSON 登记" })),
        ]);
        setEdit(undefined);
        toast("已确认批量导入，保留同名原配置。");
        return;
      }
      const parsed = mode === "json" ? parseMcp(raw) : undefined;
      if (parsed && parsed.length !== 1) throw new Error("多项配置请使用批量导入。");
      const [name, config] = parsed?.[0] ?? [edit.name.trim(), edit.config];
      if (!name || (kind === "Skills" && !edit.path?.trim())) throw new Error("请填写名称和示例目录。");
      if (collision(name)) throw new Error("同名配置已登记，请打开已有条目编辑。");
      if (kind === "MCP" && !config?.command && !config?.url) throw new Error("请填写命令或服务地址。");
      const id = edit.id || localId();
      update([...resources.filter((item) => item.id !== id), { ...edit, id, name, config }]);
      select(id);
      setEdit(undefined);
      toast("已保存登记");
    } catch (error) {
      failure(error);
    }
  };
  return (
    <div className="pilot-feature-scroll">
      <div className="pilot-feature">
        {back && (
          <Button variant="ghost" size="sm" onClick={back}>
            <ArrowLeft />
            返回 Agent 工具设置
          </Button>
        )}
        <div className="pilot-feature-heading">
          <div>
            <h2>
              {edit
                ? mode === "batch"
                  ? "批量导入"
                  : edit.id
                    ? "编辑登记"
                    : "登记资源"
                : current?.name || "尚未登记资源"}
            </h2>
            <p>本机 · 离线示例</p>
          </div>
          {!edit && (
            <div className="pilot-actions">
              {kind === "MCP" && (
                <Button variant="outline" onClick={() => open(undefined, true)}>
                  批量导入
                </Button>
              )}
            </div>
          )}
        </div>
        {edit ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            {kind === "MCP" && mode !== "batch" && (
              <Button type="button" size="sm" variant="outline" onClick={switchMode}>
                {mode === "form" ? "编辑 JSON" : "手动填写"}
              </Button>
            )}
            {mode === "form" ? (
              <>
                <label className="pilot-field">
                  名称
                  <input
                    required
                    value={edit.name}
                    onChange={(event) => setEdit({ ...edit, name: event.target.value })}
                  />
                </label>
                <label className="pilot-field">
                  简介
                  <input value={edit.detail} onChange={(event) => setEdit({ ...edit, detail: event.target.value })} />
                </label>
                {kind === "Skills" ? (
                  <label className="pilot-field">
                    所在目录
                    <input
                      required
                      value={edit.path}
                      onChange={(event) => setEdit({ ...edit, path: event.target.value })}
                    />
                  </label>
                ) : (
                  <>
                    <label className="pilot-field">
                      连接方式
                      <select
                        value={edit.config?.url !== undefined ? "HTTP" : "stdio"}
                        onChange={(event) => {
                          const { command, url, ...fields } = edit.config || {};
                          setEdit({
                            ...edit,
                            config: event.target.value === "HTTP" ? { ...fields, url: "" } : { ...fields, command: "" },
                          });
                        }}
                      >
                        <option>stdio</option>
                        <option>HTTP</option>
                      </select>
                    </label>
                    <label className="pilot-field">
                      {edit.config?.url !== undefined ? "服务地址" : "命令"}
                      <input
                        value={String(edit.config?.url ?? edit.config?.command ?? "")}
                        onChange={(event) =>
                          setEdit({
                            ...edit,
                            config: {
                              ...edit.config,
                              [edit.config?.url !== undefined ? "url" : "command"]: event.target.value,
                            },
                          })
                        }
                      />
                    </label>
                  </>
                )}
              </>
            ) : (
              <>
                <p className="pilot-muted">请勿输入真实密钥。不会连接服务。</p>
                <textarea
                  className="pilot-feature-text"
                  aria-label="MCP JSON"
                  value={raw}
                  onChange={(event) => {
                    setRaw(event.target.value);
                    setPreview(undefined);
                  }}
                />
              </>
            )}
            {preview && (
              <ul className="pilot-feedback">
                {preview.map(([name]) => (
                  <li key={name}>
                    {name} · {collision(name) ? "同名跳过，保留已登记配置" : "可登记"}
                  </li>
                ))}
              </ul>
            )}
            {error && (
              <p className="pilot-error" role="alert">
                {error}
              </p>
            )}
            <div className="pilot-actions">
              <Button type="button" variant="outline" onClick={() => setEdit(undefined)}>
                取消
              </Button>
              <Button type="submit">{mode === "batch" ? (preview ? "确认导入" : "预览导入") : "保存登记"}</Button>
            </div>
          </form>
        ) : (
          current && (
            <>
              <dl className="pilot-record">
                <dt>简介</dt>
                <dd>{current.detail || "暂无简介"}</dd>
                <dt>已启用的 Agent</dt>
                <dd>{enabled.includes(current.id) ? agent : "未启用"}</dd>
                {kind === "Skills" && (
                  <>
                    <dt>原始目录</dt>
                    <dd>{current.path}</dd>
                  </>
                )}
              </dl>
              {kind === "Skills" ? (
                <div className="pilot-diff">
                  <MarkdownContent
                    links={false}
                    text={
                      "# " +
                      current.name +
                      "\n\n" +
                      current.detail +
                      "\n\n## 执行步骤\n- 核对路径与工作目录。\n- 记录验证范围和结果。"
                    }
                  />
                </div>
              ) : (
                <pre className="pilot-diff">
                  {JSON.stringify(
                    current.config,
                    (key, value: unknown) => (/key|token|secret|password|authorization/i.test(key) ? "已遮蔽" : value),
                    2,
                  )}
                </pre>
              )}
              <div className="pilot-actions pilot-save">
                {kind === "Skills" ? (
                  <>
                    <Button variant="outline" onClick={() => toast("示例目录：" + current.path)}>
                      打开文件夹
                    </Button>
                    <Button variant="outline" onClick={() => toast("已重新读取示例 Skill")}>
                      重新读取
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" onClick={() => open(current)}>
                      编辑
                    </Button>
                    <Button variant="outline" onClick={() => setTest({ ...test, [current.id]: true })}>
                      测试连接
                    </Button>
                  </>
                )}
                <Button
                  variant="ghost"
                  onClick={() => {
                    update(resources.filter((item) => item.id !== current.id));
                    toast("仅移除了登记");
                  }}
                >
                  移除登记
                </Button>
              </div>
              {test[current.id] && (
                <p className="pilot-feedback" role="status">
                  模拟连接通过，列出 2 项示例工具。测试未改变 Agent 绑定。
                </p>
              )}
            </>
          )
        )}
      </div>
    </div>
  );
}
