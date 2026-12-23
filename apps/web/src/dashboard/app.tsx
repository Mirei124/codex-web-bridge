import { colorClasses } from "../workbench/components/ui/color-classes";
import { Eye, EyeOff } from "lucide-react";
import { Card, CardContent } from "../workbench/components/ui/card";
import { PanelHeader } from "../workbench/components/ui/panel";
import { Label } from "../workbench/components/ui/label";
import { FieldDescription } from "../workbench/components/ui/field-description";
import { FormError } from "../workbench/components/ui/status";
import { useEffect, useRef, useState } from "react";
import { Workbench } from "../workbench/Workbench";
import { connectDesktopBridge } from "../workbench/desktop-bridge";
import { IconButton } from "../workbench/components/ui/icon-button";
import { Button } from "../workbench/components/ui/button";
import { Input } from "../workbench/components/ui/input";
import { DashboardTransport } from "./bridge";
type Session = { csrfToken: string; expiresAt: number };
const session = (value: unknown): Session => {
  if (!value || typeof value !== "object") throw Error();
  const v = value as Session;
  if (typeof v.csrfToken !== "string" || !/^[A-Za-z0-9_-]{32,100}$/.test(v.csrfToken) || !Number.isFinite(v.expiresAt))
    throw Error();
  return v;
};
export function DashboardApp() {
  const passwordInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const [current, setCurrent] = useState<Session>(),
    [checking, setChecking] = useState(true),
    [password, setPassword] = useState(""),
    [showPassword, setShowPassword] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    void fetch("/api/session", { credentials: "same-origin", cache: "no-store", signal: abort.signal })
      .then(async (response) => {
        if (response.ok) {
          const current = session(await response.json());
          if (!abort.signal.aborted) setCurrent(current);
        } else if (response.status !== 401) throw Error();
      })
      .catch(() => {
        if (!abort.signal.aborted) setError("无法读取登录状态，请检查 Dashboard 连接。");
      })
      .finally(() => {
        if (!abort.signal.aborted) setChecking(false);
      });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    if (error && !busy && !checking) passwordInput.current?.focus();
  }, [error, busy, checking]);
  if (current)
    return (
      <Authenticated
        key={current.csrfToken}
        current={current}
        expired={(reason) => {
          setCurrent(undefined);
          setPassword("");
          setShowPassword(false);
          setError(reason === "expired" ? "当前会话已过期，请输入启动终端中的临时口令。" : undefined);
        }}
      />
    );
  return (
    <main className={`flex min-h-dvh items-center justify-center p-3 ${colorClasses.muted}`}>
      <Card className="w-full max-w-sm" role="region" aria-labelledby="dashboard-login-heading">
        <PanelHeader>
          <h1 id="dashboard-login-heading">登录工作台</h1>
        </PanelHeader>
        <CardContent className="grid gap-3">
          <FieldDescription>输入 Dashboard 启动终端显示的临时口令。工作记录和执行由主 Server 管理。</FieldDescription>
          <form
            className="grid min-w-0 gap-3"
            aria-label="Dashboard 登录"
            onSubmit={(event) => {
              event.preventDefault();
              if (submitting.current || checking) return;
              submitting.current = true;
              setBusy(true);
              setError(undefined);
              void fetch("/api/login", {
                method: "POST",
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password }),
                signal: AbortSignal.timeout(30000),
              })
                .then(async (response) => {
                  if (!response.ok) {
                    setError(response.status === 429 ? "登录尝试过多，请稍后重试。" : "临时口令不正确或服务不可用。");
                    return;
                  }
                  setCurrent(session(await response.json()));
                  setPassword("");
                  setShowPassword(false);
                })
                .catch(() => setError("登录未完成，请重试。"))
                .finally(() => {
                  submitting.current = false;
                  setBusy(false);
                });
            }}
          >
            <Label htmlFor="dashboard-password">临时口令</Label>
            <div className="flex min-w-0 items-center gap-1">
              <Input
                key={checking ? "checking" : "ready"}
                autoFocus
                ref={passwordInput}
                id="dashboard-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                maxLength={200}
                value={password}
                disabled={busy || checking}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={!!error || undefined}
                aria-describedby={error ? "dashboard-error" : undefined}
              />
              <IconButton
                label={showPassword ? "隐藏临时口令" : "显示临时口令"}
                icon={showPassword ? <EyeOff /> : <Eye />}
                disabled={busy || checking}
                className="shrink-0"
                onClick={() => setShowPassword(!showPassword)}
                aria-pressed={showPassword}
              />
            </div>
            {error && <FormError id="dashboard-error">{error}</FormError>}
            <Button type="submit" variant="default" disabled={busy || checking}>
              {checking ? "正在检查登录…" : busy ? "正在登录…" : "登录"}
            </Button>
          </form>
          <FieldDescription>退出登录仅关闭当前会话，主 Server 的任务和计划仍会继续。</FieldDescription>
        </CardContent>
      </Card>
    </main>
  );
}
function Authenticated({ current, expired }: { current: Session; expired(reason: "expired" | "logout"): void }) {
  const [connection, setConnection] = useState<{ bridge: ReturnType<typeof connectDesktopBridge> }>();
  useEffect(() => {
    const transport = new DashboardTransport(current.csrfToken, expired);
    setConnection({ bridge: connectDesktopBridge(transport.wire, "dashboard") });
    const timer = setTimeout(
      () => {
        transport.expire();
      },
      Math.max(0, current.expiresAt - Date.now()),
    );
    return () => {
      clearTimeout(timer);
      transport.close();
    };
  }, [current.csrfToken, current.expiresAt]);
  return connection ? (
    <Workbench bridge={connection.bridge} clientKind="dashboard" />
  ) : (
    <main className="flex min-h-dvh items-center justify-center p-3">
      <FieldDescription role="status">正在连接工作台…</FieldDescription>
    </main>
  );
}
