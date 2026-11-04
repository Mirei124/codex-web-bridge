import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

const remoteFolders: Record<string, string[]> = {
  "/": ["home", "srv", "var"],
  "/home": ["dev"],
  "/home/dev": ["projects", "documents"],
  "/home/dev/projects": ["website", "agent-workspace"],
  "/home/dev/projects/website": ["src", "docs"],
  "/home/dev/projects/agent-workspace": ["apps", "packages"],
  "/srv": ["projects"],
  "/srv/projects": ["demo"],
  "/var": ["log"],
};
const localFolders: Record<string, string[]> = {
  "/": ["Users"],
  "/Users": ["k"],
  "/Users/k": ["Projects", "Documents"],
  "/Users/k/Projects": ["personal-site", "new-project"],
  "/Users/k/Documents": ["research"],
};
export function ProjectLocationPicker({
  device,
  directory,
  onDeviceChange,
  onDirectoryChange,
}: {
  device: string;
  directory: string;
  onDeviceChange: (value: string) => void;
  onDirectoryChange: (value: string) => void;
}) {
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [path, setPath] = useState("/");
  const [host, setHost] = useState("dev@203.0.113.10");
  const [port, setPort] = useState("22");
  const [picked, setPicked] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const remote = device === "Dev Server";
  const connect = (fail = false) => {
    clearTimeout(timer.current);
    setStatus("loading");
    setPicked(false);
    timer.current = setTimeout(() => {
      setStatus(fail ? "error" : "ready");
      if (!fail) setPath(remote ? "/home/dev/projects" : "/Users/k/Projects");
    }, 400);
  };
  const folders = (remote ? remoteFolders : localFolders)[path] ?? [];
  return (
    <div className="project-location-picker">
      <label>
        执行设备
        <select
          name="device"
          value={device}
          onChange={(event) => {
            clearTimeout(timer.current);
            onDeviceChange(event.target.value);
            onDirectoryChange("");
            setStatus("idle");
            setPicked(false);
          }}
        >
          <option>MacBook Pro</option>
          <option>Dev Server</option>
        </select>
      </label>
      {remote && (
        <div className="ssh-picker-settings">
          <div className="ssh-picker-label">
            <Icon name="terminal" size={16} />
            <strong>SSH 远端目录</strong>
            <span>演示连接</span>
          </div>
          <div className="ssh-fields">
            <label>
              SSH 主机
              <input
                value={host}
                onChange={(event) => {
                  clearTimeout(timer.current);
                  setHost(event.target.value);
                  setStatus("idle");
                  onDirectoryChange("");
                  setPicked(false);
                }}
                placeholder="user@host"
              />
            </label>
            <label>
              端口
              <input
                inputMode="numeric"
                value={port}
                onChange={(event) => {
                  clearTimeout(timer.current);
                  setPort(event.target.value);
                  setStatus("idle");
                  onDirectoryChange("");
                  setPicked(false);
                }}
              />
            </label>
          </div>
          <p className="form-note">真实版本由服务端验证 SSH 主机指纹、连接并读取目录。此处仅演示，不输入真实密码。</p>
        </div>
      )}
      <div className="directory-field">
        <label htmlFor="project-work-directory">工作目录</label>
        <div className="directory-input-row">
          <input
            id="project-work-directory"
            name="directory"
            value={directory}
            required
            placeholder={remote ? "请选择远端目录" : "/Users/k/Projects/my-project"}
            onChange={(event) => {
              onDirectoryChange(event.target.value);
              setPicked(false);
            }}
          />
          <button
            type="button"
            className="button"
            disabled={
              status === "loading" || (remote && (!host.trim() || !/^\d+$/.test(port) || +port < 1 || +port > 65535))
            }
            onClick={() => connect()}
          >
            <Icon name={remote ? "link" : "folder"} size={14} />
            {status === "loading" ? "读取中…" : remote ? "连接并浏览" : "浏览目录"}
          </button>
        </div>
      </div>
      {status === "error" && (
        <div className="directory-error" role="alert">
          <span>模拟连接失败。检查地址后重试。</span>
          <button type="button" className="button" onClick={() => connect()}>
            重试连接
          </button>
        </div>
      )}
      {status === "loading" && (
        <p className="form-note" role="status">
          正在模拟连接并获取目录列表…
        </p>
      )}
      {status === "ready" && (
        <div className="directory-browser">
          <div className="directory-browser-header">
            <button
              type="button"
              aria-label="上一级目录"
              className="icon-button"
              disabled={path === "/"}
              onClick={() => setPath(path.slice(0, path.lastIndexOf("/")) || "/")}
            >
              <Icon name="arrow" size={15} />
            </button>
            <code>{path}</code>
            <span>{remote ? "远端" : "本机"}示例</span>
          </div>
          <div className="directory-entries">
            {folders.map((folder) => {
              const target = `${path === "/" ? "" : path}/${folder}`;
              return (
                <button
                  type="button"
                  key={folder}
                  onClick={() => {
                    setPath(target);
                    setPicked(false);
                  }}
                >
                  <Icon name="folder" size={16} />
                  <span>{folder}</span>
                  <Icon name="chevron" size={13} />
                </button>
              );
            })}
            {folders.length === 0 && <p className="form-note">当前文件夹没有其他子目录。</p>}
          </div>
          <div className="directory-browser-footer">
            <span>只显示文件夹</span>
            <button
              type="button"
              className="button"
              onClick={() => {
                onDirectoryChange(path);
                setPicked(true);
              }}
            >
              <Icon name="check" size={13} />
              选择当前目录
            </button>
          </div>
        </div>
      )}
      {picked && (
        <p className="form-note" role="status">
          已选择：{directory}
        </p>
      )}
      {remote && (
        <button
          type="button"
          className="simulate-error-link"
          disabled={status === "loading"}
          onClick={() => connect(true)}
        >
          模拟连接失败
        </button>
      )}
    </div>
  );
}
