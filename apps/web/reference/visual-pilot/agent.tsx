import { useState } from "react";
import { Button } from "@/workbench/components/ui/button";
import { MarkdownContent } from "@/workbench/components/markdown-content";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/workbench/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/workbench/components/ui/dropdown-menu";
import { Ellipsis } from "lucide-react";
import type { Engine, Profile, Resource, ResourceKind } from "./catalog";

export const agentSections = ["基本设置", "提示词与记忆", "Skills 与 MCP"] as const;
export type AgentSection = (typeof agentSections)[number];
export interface AgentProfile {
  name: string;
  avatar: string;
  profile: string;
  engine?: Engine;
  model: string;
  effort: string;
}
export const initialAgent = { name: "代码搭档", avatar: "", profile: "团队开发", model: "跟随配置", effort: "中等" };

function TextEditor({
  title,
  summary,
  initial,
  toast,
}: {
  title: string;
  summary: string;
  initial: string;
  toast: (message: string) => void;
}) {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return (
    <section className="pilot-settings-section">
      <h3>{title}</h3>
      <p>{summary}</p>
      {preview ? (
        <div className="pilot-editor-preview">
          <MarkdownContent text={text} links={false} />
        </div>
      ) : (
        <textarea aria-label={title} value={text} onChange={(event) => setText(event.target.value)} />
      )}
      <div className="pilot-actions">
        <Button variant="outline" size="sm" onClick={() => setPreview(!preview)}>
          {preview ? "编辑" : "预览"}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setExpanded(true)}>
          放大编辑
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setSaved(text);
            toast(`已保存${title}`);
          }}
          disabled={text === saved}
        >
          保存{title}
        </Button>
      </div>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>编辑当前页面中的草稿。</DialogDescription>
          <textarea
            className="pilot-dialog-editor"
            aria-label={`放大编辑${title}`}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ResourceOptions({
  resources,
  enabled,
  setEnabled,
  setLibrary,
}: {
  resources: Resource[];
  enabled: string[];
  setEnabled: (value: string[]) => void;
  setLibrary: (kind: ResourceKind) => void;
}) {
  const [kind, setKind] = useState<ResourceKind>("Skills");
  const [queries, setQueries] = useState({ Skills: "", MCP: "" });
  const [only, setOnly] = useState({ Skills: false, MCP: false });
  const options = resources.filter(
    (item) => item.kind === kind && item.name.includes(queries[kind]) && (!only[kind] || enabled.includes(item.id)),
  );
  return (
    <section className="pilot-settings-section">
      <h3>Skills 与 MCP</h3>
      <p>启用范围是这个 Agent 的后续执行。资源登记与编辑由资源库管理。</p>
      <div className="pilot-segment">
        {(["Skills", "MCP"] as const).map((tab) => (
          <button type="button" key={tab} aria-pressed={kind === tab} onClick={() => setKind(tab)}>
            {tab}
          </button>
        ))}
      </div>
      <div className="pilot-actions">
        <input
          aria-label={`搜索 ${kind}`}
          placeholder={`搜索 ${kind}`}
          value={queries[kind]}
          onChange={(event) => setQueries({ ...queries, [kind]: event.target.value })}
        />
        <label>
          <input
            type="checkbox"
            checked={only[kind]}
            onChange={(event) => setOnly({ ...only, [kind]: event.target.checked })}
          />{" "}
          仅看已启用
        </label>
      </div>
      {!options.length && <p>没有符合条件的条目。</p>}
      {options.map((item) => (
        <label className="pilot-field" key={item.id}>
          {item.name}
          <input
            type="checkbox"
            role="switch"
            checked={enabled.includes(item.id)}
            onChange={(event) =>
              setEnabled(event.target.checked ? [...enabled, item.id] : enabled.filter((id) => id !== item.id))
            }
          />
        </label>
      ))}
      <div className="pilot-save">
        <Button variant="outline" onClick={() => setLibrary(kind)}>
          前往资源库
        </Button>
      </div>
    </section>
  );
}

export function Agent({
  section,
  profile,
  resources,
  enabled,
  profiles,
  setEnabled,
  setLibrary,
  onSave,
  toast,
}: {
  section: AgentSection;
  profile: AgentProfile;
  resources: Resource[];
  profiles: Profile[];
  enabled: string[];
  setEnabled: (value: string[]) => void;
  setLibrary: (kind: ResourceKind) => void;
  onSave: (profile: AgentProfile) => void;
  toast: (message: string) => void;
}) {
  const [current, setCurrent] = useState(profile);
  const engine = profile.engine || "Codex";
  const [paused, setPaused] = useState(false);
  const [archived, setArchived] = useState(false);
  const patch = <K extends keyof AgentProfile>(key: K, value: AgentProfile[K]) =>
    setCurrent({ ...current, [key]: value });
  return (
    <div className="pilot-settings">
      <header className="pilot-agent-heading">
        <div className="pilot-avatar">
          {current.avatar.startsWith("blob:") ? (
            <img src={current.avatar} alt="" />
          ) : (
            current.avatar || current.name[0] || "A"
          )}
        </div>
        <div>
          <h2>{profile.name}</h2>
          <p>{archived ? "已归档" : paused ? "已暂停" : "本机 · " + engine}</p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm">
              <Ellipsis />
              更多操作
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onSelect={() => setPaused(!paused)}>
              {paused ? "恢复 Agent" : "暂停 Agent"}
            </DropdownMenuItem>
            <DropdownMenuItem className="pilot-archive" onSelect={() => setArchived(!archived)}>
              {archived ? "取消归档" : "归档 Agent"}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <form
        hidden={section !== "基本设置"}
        onSubmit={(event) => {
          event.preventDefault();
          if (!current.name.trim()) return;
          onSave({ ...current, name: current.name.trim() });
          toast("已保存 Agent 设置");
        }}
      >
        <label className="pilot-field">
          名称
          <input required value={current.name} onChange={(event) => patch("name", event.target.value)} />
        </label>
        <div className="pilot-field">
          <span>头像</span>
          <div className="pilot-avatar-options">
            {["🐱", "🐶", "🦊", "🐼", "🐰", "🐨", "🐯", "🐧"].map((avatar) => (
              <button
                type="button"
                aria-label={`选择头像 ${avatar}`}
                aria-pressed={current.avatar === avatar}
                key={avatar}
                onClick={() => patch("avatar", avatar)}
              >
                {avatar}
              </button>
            ))}
            <label className="pilot-upload">
              上传
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) patch("avatar", URL.createObjectURL(file));
                }}
              />
            </label>
            <button type="button" className="pilot-inline" onClick={() => patch("avatar", "")}>
              恢复首字
            </button>
          </div>
        </div>
        <div className="pilot-field">
          <span>执行引擎</span>
          <span>
            {engine} <small>创建后固定</small>
          </span>
        </div>
        <label className="pilot-field">
          引擎配置
          <select value={current.profile} onChange={(event) => patch("profile", event.target.value)}>
            {[
              ...new Set([
                current.profile,
                ...profiles.filter((item) => item.engine === engine).map((item) => item.name),
              ]),
            ].map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <label className="pilot-field">
          默认模型
          <select value={current.model} onChange={(event) => patch("model", event.target.value)}>
            <option>跟随配置</option>
            <option>GPT-6.2 Astra</option>
          </select>
        </label>
        <label className="pilot-field">
          推理等级
          <select value={current.effort} onChange={(event) => patch("effort", event.target.value)}>
            <option>引擎默认</option>
            <option>低</option>
            <option>中等</option>
            <option>高</option>
          </select>
        </label>
        <div className="pilot-save">
          <Button type="submit">保存更改</Button>
        </div>
      </form>
      <div hidden={section !== "提示词与记忆"}>
        <TextEditor
          title="启动提示词"
          summary="保存后用于新会话。"
          initial="先说明验证范围，再提交结果。"
          toast={toast}
        />
        <label className="pilot-field">
          启用长期记忆
          <input type="checkbox" role="switch" />
        </label>
        <label className="pilot-field">
          使用同项目、同目录的近期私聊摘录
          <input type="checkbox" role="switch" />
        </label>
        <TextEditor
          title="长期记忆"
          summary="关闭记忆时仍可保留与编辑 Markdown。"
          initial="# 测试偏好\n- 修改路由后运行定向测试。"
          toast={toast}
        />
      </div>
      <div hidden={section !== "Skills 与 MCP"}>
        <ResourceOptions resources={resources} enabled={enabled} setEnabled={setEnabled} setLibrary={setLibrary} />
      </div>
    </div>
  );
}
