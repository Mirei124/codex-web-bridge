import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { DesktopBridge, RemoteTarget } from "@cwb/desktop-contracts";
import type {
  EngineDiagnosticCommand,
  EngineDiagnostics,
  EngineModelCheck,
  EngineProgram,
  EngineConfigurationSummary,
} from "@cwb/runtime-core";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Field } from "../../components/ui/field";
import { FieldDescription } from "../../components/ui/field-description";
import { PanelHeader } from "../../components/ui/panel";
import { FormError } from "../../components/ui/status";
import { Confirmation, ConfirmationActions } from "../../components/ui/confirmation";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogTrigger,
  ScrollableDialogContent,
} from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import { DetailTableRegion } from "../../components/ui/detail-split";
import { errorMessage } from "../../client";
import { randomId } from "../../random-id";
import { knownIntentRejection } from "../../store/intent-store";
import type { EngineConfigurationsClient } from "./client";

type DiagnosticBridge = Pick<DesktopBridge, "engineDiagnostics">;
function useDiagnostics(bridge: DiagnosticBridge, ready: boolean, target?: RemoteTarget) {
  const generation = useRef(0),
    inflight = useRef(false);
  const [value, setValue] = useState<EngineDiagnostics>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const hostId = target?.hostId,
    instanceId = target?.instanceId;
  const run = useCallback(
    async (command?: EngineDiagnosticCommand, rejected?: () => void, started?: () => void) => {
      if (!ready || inflight.current) return undefined;
      const current = generation.current;
      inflight.current = true;
      setBusy(true);
      setError(undefined);
      try {
        started?.();
        const result = await bridge.engineDiagnostics({
          ...(hostId && instanceId ? { target: { hostId, instanceId } } : {}),
          ...(command ? { command } : {}),
        });
        if (generation.current !== current) return undefined;
        setValue(result);
        return result;
      } catch (failure) {
        if (generation.current === current) {
          setError(errorMessage(failure, "未能读取诊断结果，请核对当前设备。"));
          if (knownIntentRejection(failure)) rejected?.();
        }
        return undefined;
      } finally {
        if (generation.current === current) {
          inflight.current = false;
          setBusy(false);
        }
      }
    },
    [bridge, ready, hostId, instanceId],
  );
  useEffect(() => {
    setValue(undefined);
    setError(undefined);
    setBusy(false);
    void run();
    return () => {
      generation.current++;
      inflight.current = false;
    };
  }, [run]);
  return { value, busy, error, run };
}

export function EnginePrograms({
  bridge,
  ready,
  target,
  onChanged,
}: {
  bridge: DiagnosticBridge & Pick<DesktopBridge, "engineConfigurations" | "remoteEngineConfigurations">;
  ready: boolean;
  target?: RemoteTarget;
  onChanged?: () => void;
}) {
  const { value, busy, error, run } = useDiagnostics(bridge, ready, target);
  const id = useId();
  const [paths, setPaths] = useState<Partial<Record<EngineProgram, string>>>({});
  const set = async (engine: EngineProgram, path?: string) => {
    if (await run({ kind: "program", engine, ...(path ? { path } : {}) })) onChanged?.();
  };
  return (
    <section className="grid min-w-0 grid-cols-1 gap-3 wrap-anywhere" aria-label="执行程序检测">
      <PanelHeader>
        <h2>执行程序检测</h2>
      </PanelHeader>
      <FieldDescription>保存的路径供后续执行使用。重启时，显式启动参数优先。</FieldDescription>
      {error && <FormError>{error}</FormError>}
      {!value && !error && (
        <FieldDescription role="status">{ready ? "正在读取程序状态…" : "设备尚未连接。"}</FieldDescription>
      )}
      {value?.programs.map((item) => (
        <form
          key={item.engine}
          className="grid min-w-0 grid-cols-1 gap-2"
          aria-label={`${item.engine === "codex" ? "Codex" : "Claude"} 程序设置`}
          onSubmit={(event) => {
            event.preventDefault();
            const path = paths[item.engine]?.trim();
            if (path?.startsWith("/")) void set(item.engine, path);
          }}
        >
          <PanelHeader>
            <h3>{item.engine === "codex" ? "Codex" : "Claude"}</h3>
          </PanelHeader>
          <dl className="grid min-w-0 grid-cols-1 gap-1 wrap-anywhere">
            <dt>程序状态</dt>
            <dd>{item.available ? "可用" : "不可用"}</dd>
            <dt>执行设备路径</dt>
            <dd>{item.path ?? "未找到"}</dd>
            <dt>CLI 版本</dt>
            <dd>{item.version ?? "未确认"}</dd>
          </dl>
          <Field>
            <Label htmlFor={`${id}-${item.engine}`}>指定绝对可执行路径</Label>
            <Input
              id={`${id}-${item.engine}`}
              value={paths[item.engine] ?? ""}
              placeholder={item.path}
              disabled={!ready || busy}
              onChange={(event) => setPaths({ ...paths, [item.engine]: event.target.value })}
            />
          </Field>
          <ConfirmationActions>
            <Button
              type="button"
              variant="outline"

              disabled={!ready || busy}
              onClick={() => void set(item.engine)}
            >
              重新检测
            </Button>
            <Button type="submit" disabled={!ready || busy || !paths[item.engine]?.trim().startsWith("/")}>
              检测并使用此路径
            </Button>
          </ConfirmationActions>
        </form>
      ))}
      <DeviceModelStatus bridge={bridge} ready={ready} target={target} checks={value?.modelChecks} />
      {error && (
        <Button
          type="button"
          variant="outline"

          disabled={!ready || busy}
          onClick={() => void run()}
        >
          读取当前状态
        </Button>
      )}
    </section>
  );
}

const results = { running: "正在验证", passed: "已验证", failed: "测试失败", unknown: "结果未确认" };

function modelCheckStatus(check: EngineModelCheck | undefined, revision: number) {
  if (!check) return "尚无真实模型测试记录。";
  const previous = check.revision === revision ? "" : ` · 旧修订 ${check.revision}，当前修订尚未验证`;
  const reason = check.reason === "auxiliary-isolation-refused" ? " · 无法确认无工具隔离配置，未发起模型请求" : "";
  return `${results[check.status]} · ${new Date(check.startedAt).toLocaleString()}${reason}${previous}`;
}

function DeviceModelStatus({
  bridge,
  ready,
  target,
  checks,
}: {
  bridge: Pick<DesktopBridge, "engineConfigurations" | "remoteEngineConfigurations">;
  ready: boolean;
  target?: RemoteTarget;
  checks?: EngineModelCheck[];
}) {
  const [profiles, setProfiles] = useState<EngineConfigurationSummary[]>();
  const [error, setError] = useState<string>();
  const [reload, setReload] = useState(0);
  const hostId = target?.hostId;
  const instanceId = target?.instanceId;
  useEffect(() => {
    setProfiles(undefined);
    setError(undefined);
    if (!ready) return;
    let live = true;
    const read =
      hostId && instanceId ? bridge.remoteEngineConfigurations({ hostId, instanceId }) : bridge.engineConfigurations();
    void read.then(
      (profiles) => {
        if (live) setProfiles(profiles);
      },
      (failure) => {
        if (live) setError(errorMessage(failure, "未能读取此设备的引擎配置。"));
      },
    );
    return () => {
      live = false;
    };
  }, [bridge, ready, hostId, instanceId, reload]);

  if (!ready) return null;
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2 wrap-anywhere" aria-label="引擎配置与模型测试">
      <PanelHeader>
        <h3>引擎配置与模型测试</h3>
      </PanelHeader>
      {error ? (
        <>
          <FormError>{error}</FormError>
          <Button type="button" variant="outline" onClick={() => setReload((value) => value + 1)}>
            重新读取配置
          </Button>
        </>
      ) : !profiles ? (
        <p role="status">正在读取已保存的引擎配置…</p>
      ) : profiles.length === 0 ? (
        <p>此设备尚未保存引擎配置。</p>
      ) : (
        <dl className="grid min-w-0 grid-cols-1 gap-1 wrap-anywhere">
          {profiles.map((profile) => (
            <div key={profile.id}>
              <dt>
                {profile.name} · {profile.engine === "codex" ? "Codex" : "Claude"}
              </dt>
              <dd>
                配置已保存 · {profile.model} · 修订 {profile.revision}
              </dd>
              <dd>
                上次真实模型测试 ·{" "}
                {checks
                  ? modelCheckStatus(
                      checks.find((check) => check.configurationId === profile.id),
                      profile.revision,
                    )
                  : "尚未读取结果"}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export function EngineModelVerification({
  bridge,
  ready,
  profile,
  client,
  deviceLabel,
}: {
  bridge: DiagnosticBridge;
  ready: boolean;
  profile: EngineConfigurationSummary;
  client?: EngineConfigurationsClient;
  deviceLabel?: string;
}) {
  const { value, busy, error, run } = useDiagnostics(bridge, ready);
  const [confirmation, setConfirmation] = useState<{
    key: string;
    revision: number;
    generation?: number;
    bridge: DiagnosticBridge;
  }>();
  const cancel = useRef<HTMLButtonElement>(null);
  const key = client?.modelRequestKey(profile.id) ?? profile.id;
  const [unconfirmed, setUnconfirmed] = useState(() => client?.pendingModelRequest(key));
  const updatePending = useCallback(
    (requestId?: string) => {
      client?.rememberModelRequest(key, requestId);
      setUnconfirmed(requestId);
    },
    [client, key],
  );
  const [readMissing, setReadMissing] = useState(false);
  const last = value?.modelChecks.find(({ configurationId }) => configurationId === profile.id);
  const hasRunning = !!value?.modelChecks.some((check) => check.status === "running");
  useEffect(() => {
    if (unconfirmed && value?.modelChecks.some((check) => check.requestId === unconfirmed)) updatePending();
  }, [unconfirmed, updatePending, value]);
  const refresh = useCallback(async () => {
    const result = await run();
    if (!result || !unconfirmed) return;
    if (result.modelChecks.some((check) => check.requestId === unconfirmed)) updatePending();
    else setReadMissing(true);
  }, [run, unconfirmed, updatePending]);
  useEffect(() => {
    if (!ready || !hasRunning) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [hasRunning, ready, refresh]);
  const canStart = ready && !busy && !!value && !hasRunning && !unconfirmed;
  const open =
    canStart &&
    confirmation?.key === key &&
    confirmation.revision === profile.revision &&
    confirmation.generation === client?.sourceGeneration &&
    confirmation.bridge === bridge;
  useEffect(() => {
    if (confirmation && !open) setConfirmation(undefined);
  }, [confirmation, open]);
  const submit = async () => {
    if (!open || client?.pendingModelRequest(key)) return;
    setConfirmation(undefined);
    const requestId = randomId();
    const response = await run(
      {
        kind: "model",
        requestId,
        configurationId: profile.id,
        expectedRevision: confirmation.revision,
        confirmPaid: true,
      },
      () => updatePending(),
      () => {
        updatePending(requestId);
        setReadMissing(false);
      },
    );
    if (response?.modelChecks.some((check) => check.requestId === requestId)) updatePending();
  };
  return (
    <Confirmation aria-label="真实模型验证">
      <PanelHeader>
        <h3>真实模型验证</h3>
      </PanelHeader>
      <p>
        配置已保存 · {profile.model} · 修订 {profile.revision}
      </p>
      <p role="status">{modelCheckStatus(last, profile.revision)}</p>
      {error && <FormError>{error}</FormError>}
      {unconfirmed && <p role="status">本次提交结果未确认。请先核对原测试，避免再次计费。</p>}
      <ConfirmationActions>
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!next) setConfirmation(undefined);
            else if (canStart)
              setConfirmation({ key, revision: profile.revision, generation: client?.sourceGeneration, bridge });
          }}
        >
          <DialogTrigger asChild>
            <Button type="button" variant="outline" disabled={!canStart}>
              测试模型
            </Button>
          </DialogTrigger>
          <ScrollableDialogContent
            closeLabel="关闭测试确认"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              cancel.current?.focus({ preventScroll: true });
            }}
          >
            <DialogTitle className="shrink-0">确认测试模型</DialogTitle>
            <DialogDescription className="shrink-0">
              使用已保存的模型与认证发送一次固定短消息，供应商可能计费。等待超过 20 秒时记录为结果未确认。
            </DialogDescription>
            <DetailTableRegion aria-label="测试目标" className="shrink overflow-y-auto">
              <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2 wrap-anywhere">
                {deviceLabel && (
                  <>
                    <dt>执行设备</dt>
                    <dd>{deviceLabel}</dd>
                  </>
                )}
                <dt>配置名称</dt>
                <dd>{profile.name}</dd>
                <dt>模型</dt>
                <dd>{profile.model}</dd>
                <dt>版本</dt>
                <dd>修订 {profile.revision}</dd>
              </dl>
            </DetailTableRegion>
            <DialogFooter className="shrink-0 max-sm:gap-2">
              <DialogClose asChild>
                <Button type="button" variant="outline" ref={cancel}>
                  取消测试
                </Button>
              </DialogClose>
              <Button type="button" disabled={!open} onClick={() => void submit()}>
                确认发起真实测试
              </Button>
            </DialogFooter>
          </ScrollableDialogContent>
        </Dialog>
        {(error || unconfirmed || hasRunning) && (
          <Button
            type="button"
            variant="outline"

            disabled={!ready || busy}
            onClick={() => void refresh()}
          >
            核对测试状态
          </Button>
        )}
        {!!unconfirmed && readMissing && (
          <Button type="button" variant="ghost" onClick={() => updatePending()}>
            结束本次未确认核对
          </Button>
        )}
      </ConfirmationActions>
    </Confirmation>
  );
}
