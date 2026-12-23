import { Checkbox } from "../../components/ui/checkbox";
import { Confirmation, ConfirmationTitle } from "../../components/ui/confirmation";
import { Field } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { FormError } from "../../components/ui/status";
import { useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge } from "@cwb/desktop-contracts";
import {
  validRemoteBootstrapTarget,
  type RemoteBootstrapTarget,
  type RemoteBootstrapChallenge,
  type RemoteBootstrapResult,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { errorMessage } from "../../client";
export function BootstrapProbe({
  bridge,
  target,
  ready,
  prepareApply,
  onBusy,
}: {
  bridge: Pick<DesktopBridge, "previewRemoteBootstrap" | "probeRemoteBootstrap">;
  target: RemoteBootstrapTarget;
  ready: boolean;
  prepareApply(): (result: RemoteBootstrapResult) => void;
  onBusy(value: boolean): void;
}) {
  const prefix = useId(),
    key = JSON.stringify(target),
    currentTarget = useRef(key),
    epoch = useRef(0);
  currentTarget.current = key;
  const [proof, setProof] = useState<RemoteBootstrapChallenge & { targetKey: string }>(),
    [checked, setChecked] = useState(false),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState<RemoteBootstrapResult>(),
    [error, setError] = useState<string>();
  useEffect(() => {
    epoch.current++;
    setProof(undefined);
    setChecked(false);
    setPassword("");
    setBusy(false);
    onBusy(false);
    setResult(undefined);
    setError(undefined);
    return () => {
      epoch.current++;
    };
  }, [key, onBusy]);
  const preview = async () => {
    if (!ready || busy) return;
    if (!validRemoteBootstrapTarget(target)) {
      setError("请先填写 SSH 主机、端口、用户名和认证方式；私钥需通过选择器授权。");
      return;
    }
    const ticket = ++epoch.current,
      captured = key;
    setBusy(true);
    onBusy(true);
    setError(undefined);
    setResult(undefined);
    setProof(undefined);
    setChecked(false);
    setPassword("");
    try {
      const value = await bridge.previewRemoteBootstrap({ ...target });
      if (ticket === epoch.current && captured === currentTarget.current) setProof({ ...value, targetKey: captured });
    } catch (failure) {
      if (ticket === epoch.current) setError(errorMessage(failure, "无法读取 SSH 指纹。"));
    } finally {
      if (ticket === epoch.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  };
  const probe = async () => {
    if (
      !ready ||
      busy ||
      !proof ||
      proof.targetKey !== currentTarget.current ||
      !checked ||
      (target.authentication === "password" && !password)
    )
      return;
    const ticket = ++epoch.current,
      captured = key,
      input = {
        challengeId: proof.challengeId,
        fingerprint: proof.fingerprint,
        ...(target.authentication === "password" ? { password } : {}),
      },
      apply = prepareApply();
    setPassword("");
    setProof(undefined);
    setChecked(false);
    setBusy(true);
    onBusy(true);
    setError(undefined);
    try {
      const value = await bridge.probeRemoteBootstrap(input);
      if (ticket === epoch.current && captured === currentTarget.current) {
        apply(value);
        setResult(value);
      }
    } catch (failure) {
      if (ticket === epoch.current) setError(errorMessage(failure, "探测未确认，请重新获取指纹后核对。"));
    } finally {
      if (ticket === epoch.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  };
  return (
    <Confirmation>
      <ConfirmationTitle>自动探测运行环境</ConfirmationTitle>
      <FieldDescription>
        只需先填写 SSH 连接信息。确认指纹后读取有限 PATH 与常见目录，不运行候选程序，不安装、启动或登记设备。
      </FieldDescription>
      <Button
        type="button"
        variant="outline"

        disabled={!ready || busy}
        onClick={() => void preview()}
      >
        {busy ? "正在核对…" : "获取探测 SSH 指纹"}
      </Button>
      {proof && proof.targetKey === key && (
        <div className="grid min-w-0 gap-2">
          {proof.changed && <p role="alert">此 SSH 主机的指纹已变化。请先通过可信途径核对新指纹。</p>}
          <p role="status">
            请核对本次探测的 SSH 指纹：<code>{proof.fingerprint}</code>
          </p>
          <div className="relative flex items-center gap-2">
            <Checkbox
              id={prefix + "-fingerprint"}
              name="bootstrapFingerprint"
              checked={checked}
              onCheckedChange={(value) => setChecked(value === true)}
              disabled={!ready || busy}
            />
            <Label htmlFor={prefix + "-fingerprint"}>已核对该指纹，允许本次探测</Label>
          </div>
          {target.authentication === "password" && (
            <Field>
              <Label htmlFor={`${prefix}-password`}>本次探测 SSH 密码</Label>
              <Input
                id={`${prefix}-password`}
                name="bootstrapPassword"
                type="password"
                autoComplete="current-password"
                aria-describedby={`${prefix}-hint`}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                disabled={!ready || busy}
              />
              <FieldDescription id={`${prefix}-hint`}>
                客户端发送后清空。认证成功后主 Server 仅在内存保留，同一目标和指纹可复用。
              </FieldDescription>
            </Field>
          )}
          <Button
            type="button"
            disabled={!ready || busy || !checked || (target.authentication === "password" && !password)}
            onClick={() => void probe()}
          >
            确认指纹并探测
          </Button>
        </div>
      )}
      {error && <FormError>{error}</FormError>}
      {result && (
        <div>
          <p role="status">
            已读取 {result.platform} / {result.architecture}；仅回填未修改的空字段，仍需单独确认设备登记。
          </p>
          {!result.supported && <FormError>当前安装目标仅支持 Linux x64；此平台不在支持范围。</FormError>}
          <dl className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2">
            <dt>远端用户目录</dt>
            <dd>{result.home}</dd>
            {(["node", "codex", "claude", "server"] as const).map((name) => (
              <div className="contents" key={name}>
                <dt>{name === "server" ? "Server" : name}</dt>
                <dd>{result.programs[name] ?? "未发现，可手动填写"}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </Confirmation>
  );
}
