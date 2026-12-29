import {
  isNativeSessionIdentity,
  isNativeSessionResponse,
  nativeSessionReadOnly,
  sameNativeSessionIdentity,
  type NativeBridgeCapability,
  type NativeBridgeFailure,
  type NativeSessionRequest,
  type NativeSessionResponse,
  type NativeSessionDirectoryEntry,
} from "@cwb/runtime-core";
import { validFirstConversationPathSearch } from "@cwb/runtime-core";
import { validAttachmentFrame, type AttachmentFrame } from "../groups/attachment-files.js";
import { tracePrefix } from "@cwb/storage/runtime";
import { RemoteDeviceHistory } from "./device-history.js";
import { isDeepStrictEqual } from "node:util";
import type {
  DirectRemoteHost,
  RemoteHost,
  SshRemoteHost,
  RemoteStopPreview,
  RemoteStopReview,
} from "@cwb/runtime-core";
import { nativeGroupSteering, sameGroupSteering } from "../groups/interactions.js";
import { groupOutboxReply } from "./group-outbox-reply.js";
import { isKnowledgeHistoryRequest, isKnowledgeHistoryRead } from "@cwb/runtime-core";
import { knowledgeHistoryReply } from "./library-replies.js";
import { RemoteConversationImages } from "../conversation-images/remote-service.js";
import { RemoteConversationOptions } from "./conversation-options.js";
import { isExecutionPreferencesReceipt } from "@cwb/runtime-core";
import { projectRemoteConversationResult, redactConversationPayload, withoutConversationPrompt } from "./redaction.js";
import { ServerInstalls } from "./install-service.js";
import { bootstrapProbe } from "./bootstrap.js";
import { normalizeTrace, safeTraceDisplay, traceMaterial } from "../traces.js";
import {
  canonicalServerOrigin,
  isGroupPublication,
  type GroupPublication,
  validRemoteBootstrapTarget,
  type RemoteBootstrapTarget,
  isConversationTraceQuery,
  isTracePage,
  traceBaseInstructionLimit,
  type TraceQuery,
  isNativeResourceDiscovery,
  isNativeMcpImportReceipt,
  isNativeMcpImportRecords,
  type NativeMcpSource,
  isMcpResourceDetails,
  isKnowledgeDocumentId,
  knowledgeDocumentRoute,
  knowledgePinFilterKeys,
  type KnowledgeListInput,
} from "@cwb/runtime-core";
import { cronActions, cronActionResult, remoteCronReaders } from "./cron-actions.js";
import { sourceKind, type EngineSourceKind } from "../engine-configuration/sources.js";
import { RemoteEngineCapabilities } from "./engine-capabilities.js";
import { engineSummariesReply, engineSourceListingReply, engineReceiptReply } from "./engine-replies.js";
import { engineActions, engineActionResult } from "./engine-actions.js";
import { diagnosticsReply } from "./diagnostic-replies.js";
import { agentSetupReply } from "./agent-setup-reply.js";
import { agentDocumentsReply } from "./agent-document-replies.js";
import { libraryActions, libraryResult } from "./library-actions.js";
import {
  skillsReply,
  mcpsReply,
  sourceReply,
  selectionReply,
  documentReply,
  knowledgeReply,
} from "./library-replies.js";
import { unsupportedReadonlyGitMessage } from "../workspaces/git.js";
import type { CreateProjectInput, UpdateProjectInput, Project, ProjectMutation } from "@cwb/runtime-core";
import { projectCreateRequestHash, projectUpdateRequestHash } from "../projects/service.js";
import { conversationStartReply, preferencesReply } from "./runtime-actions.js";
import { projectReply, projectMutationReply } from "./project-replies.js";
import { workspaceReply, workspaceSuffixes, type WorkspaceReplies, type WorkspaceQuery } from "./workspace-replies.js";
import { redactRemotePayload as redact } from "./redaction.js";
import type {
  RemoteAction,
  RemoteDirectoryListing,
  RemoteDirectorySelection,
  RemoteMutationResult,
  GroupWorkerBinding,
  GroupOutboxPage,
  GroupHistoryResponse,
  GroupSteering,
  GroupMember,
  GroupPathReference,
  GroupExecutionPath,
  StoredSteering,
  GroupOutboxEntry,
  GroupWorkerDelivery,
} from "@cwb/runtime-core";
import { nativeAction, requestHash, resultRef, validNativeResult } from "./runtime-actions.js";
import { randomUUID } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { SshConnection } from "@cwb/remote-runtime";
import { ensurePrivateDirectory } from "../markdown-files.js";
import { verifyHostKey, HostKeyError, opensshSha256ToHex } from "./host-key.js";
import { RemoteHostStore } from "./store.js";
import {
  RemoteError,
  uuid,
  record,
  validHostInput,
  directOrigin,
  type RemoteHostInput,
  type RemoteRuntime,
  type RemoteState,
  type OperationInput,
} from "./types.js";

interface Session {
  hostId: string;
  ssh?: SshConnection;
  sshAuthenticated?: boolean;
  runtime?: RemoteRuntime;
  apiOrigin: string;
  token?: string;
  secrets: string[];
  password?: string;
  generation: string;
  instanceBound?: boolean;
  native?: {
    capability: NativeBridgeCapability;
    reconciled: Set<string>;
    directories: Set<string>;
    discoveries: Set<string>;
    executions: Set<string>;
    directoryRead: number;
    directorySaved: number;
    directoryUnsupported?: true;
  };
  unsubscribe: () => void;
}
interface Owned {
  runtime?: RemoteRuntime;
  unconfirmedStart: boolean;
}
interface CliResult {
  ok: boolean;
  runtime?: RemoteRuntime;
  address?: string;
  errorCode?: string;
}
interface RemoteOptions {
  sshFactory?: (config: ConstructorParameters<typeof SshConnection>[0]) => SshConnection;
  hostVerifier?: typeof verifyHostKey;
  clock?: () => number;
  saveNativeDirectory?: (
    hostId: string,
    deviceId: string,
    instanceId: string,
    entries: readonly NativeSessionDirectoryEntry[],
    includesActivity?: boolean,
  ) => void;
}
/** Server-side only: public state never includes SSH credentials, bearer tokens. */
export class RemoteHostService {
  readonly store: RemoteHostStore;
  private readonly deviceHistory: RemoteDeviceHistory;
  readonly conversationImages = new RemoteConversationImages((hostId, instanceId, path, transform, method, body) =>
    this.readRuntime(hostId, instanceId, path, transform, method, body, "file"),
  );
  private readonly engineCapabilities = new RemoteEngineCapabilities(() => this.now());
  private readonly bootstrapChallenges = new Map<
    string,
    { target: RemoteBootstrapTarget; fingerprint: string; expiresAt: number }
  >();
  private readonly previews = new Map<string, { host: RemoteHostInput; fingerprint: string; expiresAt: number }>();
  readonly installations: ServerInstalls;
  private readonly conversationOptions: RemoteConversationOptions;
  private readonly sshPasswords = new Map<string, string>();
  private readonly sessions = new Map<string, Session>();
  private readonly selections = new Map<
    string,
    {
      hostId: string;
      instanceId: string;
      generation: string;
      path: string;
      expiresAt: number;
      purpose: "cwd" | "skill";
    }
  >();
  private readonly owned = new Map<string, Owned>();
  private readonly states = new Map<string, RemoteState>();
  private readonly tasks = new Map<string, Promise<unknown>>();
  private sealed = false;
  private detaching = false;
  private confirmation = Promise.resolve();
  private readonly now: () => number;
  constructor(
    readonly directory: string,
    private readonly options: RemoteOptions = {},
  ) {
    this.store = new RemoteHostStore(directory);
    this.deviceHistory = new RemoteDeviceHistory(join(directory, "history"));
    this.conversationOptions = new RemoteConversationOptions({
      store: this.store,
      read: (hostId, instanceId, path, transform) =>
        this.readRuntime(hostId, instanceId, path, transform, "GET", undefined, "file"),
    });
    this.now = options.clock ?? Date.now;
    this.installations = new ServerInstalls(join(directory, "server-installs"), {
      assertOpen: () => this.assertOpen(),
      fingerprint: async (target) => (await this.previewFingerprint(target)).fingerprint,
      confirm: (target, fingerprint) => this.confirmFingerprint(target, fingerprint),
      ssh: (target, password) => this.createSsh(target, password),
      authenticated: (target, password) => this.rememberPassword(target, password),
      run: (id, action) => this.run(id, false, action),
    });
  }
  private assertOpen() {
    if (this.sealed) throw new RemoteError("本机服务正在停止，不能开始新的远端操作。", 503);
  }
  private checkKnownHosts() {
    ensurePrivateDirectory(this.directory);
    if (lstatSync(this.directory).mode & 0o077) throw new RemoteError("远端登记目录必须仅所有者可访问。", 422);
    const path = join(this.directory, "known_hosts");
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077 || info.size > 1_000_000)
        throw new RemoteError("主机指纹文件类型或权限无效。", 422);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return path;
  }
  private async previewFingerprint(input: RemoteBootstrapTarget) {
    const path = this.checkKnownHosts();
    try {
      await (this.options.hostVerifier ?? verifyHostKey)(input as unknown as Record<string, unknown>, false, true, {
        knownHostsPath: path,
      });
      throw new Error("Confirmation challenge expected");
    } catch (error) {
      if (
        !(error instanceof HostKeyError) ||
        !["HOST_KEY_UNKNOWN", "HOST_KEY_CHANGED"].includes(error.code) ||
        !record(error.details) ||
        typeof error.details.fingerprint !== "string"
      )
        throw new RemoteError("无法读取 SSH 主机指纹，请检查主机与端口。", 502);
      return {
        fingerprint: error.details.fingerprint,
        ...(error.code === "HOST_KEY_CHANGED" ? { changed: true } : {}),
      };
    }
  }
  async previewBootstrap(input: unknown) {
    this.assertOpen();
    if (!validRemoteBootstrapTarget(input))
      throw new RemoteError("SSH 探测目标无效；只接受连接信息，不接受密码或服务路径。", 400);
    const { fingerprint, changed } = await this.previewFingerprint(input);
    this.assertOpen();
    for (const [id, value] of this.bootstrapChallenges)
      if (value.expiresAt <= this.now()) this.bootstrapChallenges.delete(id);
    if (this.bootstrapChallenges.size >= 100) throw new RemoteError("SSH 探测待确认过多，请稍后再试。", 429);
    const challengeId = randomUUID(),
      expiresAt = this.now() + 60_000;
    this.bootstrapChallenges.set(challengeId, { target: structuredClone(input), fingerprint, expiresAt });
    return { challengeId, fingerprint, expiresAt: new Date(expiresAt).toISOString(), ...(changed ? { changed } : {}) };
  }
  probeBootstrap(input: unknown) {
    this.assertOpen();
    if (
      !record(input) ||
      Object.keys(input).some((key) => !["challengeId", "fingerprint", "password"].includes(key)) ||
      !uuid(input.challengeId) ||
      typeof input.fingerprint !== "string" ||
      (input.password !== undefined &&
        (typeof input.password !== "string" ||
          !input.password ||
          input.password.length > 16384 ||
          input.password.includes("\0")))
    )
      throw new RemoteError("SSH 探测确认参数无效。", 400);
    const challenge = this.bootstrapChallenges.get(input.challengeId);
    if (!challenge || challenge.expiresAt <= this.now() || challenge.fingerprint !== input.fingerprint)
      throw new RemoteError("SSH 探测确认已过期或指纹不匹配，请重新核对。", 409);
    this.bootstrapChallenges.delete(input.challengeId);
    return this.run(`bootstrap:${input.challengeId}`, false, async () => {
      await this.confirmFingerprint(challenge.target, challenge.fingerprint);
      this.assertOpen();
      const ssh = this.createSsh(
        { ...challenge.target, hostKeySha256: challenge.fingerprint },
        input.password as string | undefined,
      );
      try {
        const result = await bootstrapProbe(ssh);
        this.assertOpen();
        this.rememberPassword(
          { ...challenge.target, hostKeySha256: challenge.fingerprint },
          input.password as string | undefined,
        );
        return result;
      } finally {
        try {
          await ssh.disconnect();
        } catch {
          ssh.destroyTransport();
          throw new RemoteError("SSH 探测连接未确认关闭，请重新核对。", 502);
        }
      }
    });
  }
  async preview(input: unknown) {
    this.assertOpen();
    if (!validHostInput(input))
      throw new RemoteError(
        "远端主机配置无效；须提供明确的 API origin、1–65535 固定服务端口及绝对运行路径，预览不能提供密码。",
        400,
      );
    const { fingerprint, changed } = await this.previewFingerprint(input);
    this.assertOpen();
    for (const [id, value] of this.previews) if (value.expiresAt <= this.now()) this.previews.delete(id);
    if (this.previews.size >= 100) throw new RemoteError("待确认主机过多，请稍后重新预览。", 429);
    const previewId = randomUUID(),
      expiresAt = this.now() + 60_000;
    this.previews.set(previewId, {
      host: { ...structuredClone(input), apiOrigin: canonicalServerOrigin(input.apiOrigin) },
      fingerprint,
      expiresAt,
    });
    return { previewId, fingerprint, expiresAt: new Date(expiresAt).toISOString(), ...(changed ? { changed } : {}) };
  }
  private async confirmFingerprint(target: RemoteBootstrapTarget, fingerprint: string) {
    let release!: () => void;
    const previous = this.confirmation;
    this.confirmation = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      this.assertOpen();
      await (this.options.hostVerifier ?? verifyHostKey)({ ...target, hostKeySha256: fingerprint }, true, true, {
        knownHostsPath: this.checkKnownHosts(),
        reviewChanged: true,
      });
      this.assertOpen();
      this.checkKnownHosts();
    } catch {
      throw new RemoteError("确认期间 SSH 指纹发生变化或无法重新核对，请重新预览。", 409);
    } finally {
      release();
    }
  }
  async confirm(previewId: string, fingerprint: string, password?: string): Promise<RemoteHost> {
    this.assertOpen();
    const preview = this.previews.get(previewId);
    if (!preview || preview.expiresAt <= this.now() || fingerprint !== preview.fingerprint)
      throw new RemoteError("主机确认已过期或指纹不匹配，请重新预览。", 409);
    await this.confirmFingerprint(preview.host, fingerprint);
    if (preview.expiresAt <= this.now()) throw new RemoteError("主机预览已过期，请重新预览。", 409);
    const host: SshRemoteHost = { ...preview.host, revision: 1, hostKeySha256: fingerprint };
    const existing = this.store.hosts().find(({ id }) => id === host.id);
    if (!existing) return this.store.register(host);
    if (existing.kind !== "direct") {
      const { hostKeySha256, businessOrigin, ...configuration } = existing;
      const { hostKeySha256: _newKey, ...previewed } = host;
      if (!isDeepStrictEqual(configuration, previewed))
        throw new RemoteError("重新核对指纹时必须保留原 SSH 登记配置。", 409);
      if (hostKeySha256 === fingerprint) return existing;
      if (businessOrigin) host.businessOrigin = businessOrigin;
    }
    this.previews.delete(previewId);
    const current = this.states.get(host.id)?.runtime;
    const expected =
      existing.kind === "direct" ? existing.instanceId : current?.phase === "stopped" ? undefined : current?.instanceId;
    return this.run(host.id, false, async () => {
      const ssh = this.createSsh(host, password);
      const probe: Session = {
        hostId: host.id,
        ssh,
        apiOrigin: host.apiOrigin,
        generation: randomUUID(),
        secrets: [],
        unsubscribe() {},
      };
      try {
        await ssh.connect();
        const checked = await this.cli(probe, host, "status");
        if (
          !checked.ok ||
          (expected && (checked.runtime?.instanceId !== expected || checked.runtime.phase !== "ready")) ||
          (checked.runtime && checked.runtime.phase !== "ready")
        )
          throw new RemoteError("SSH 目标与已登记 Worker 实例不一致，未保存。", 409);
        this.assertOpen();
        if (this.sessions.get(host.id)?.ssh) {
          await this.closeSession(host.id);
          this.setState(host.id, {
            phase: "disconnected",
            runtime: checked.runtime,
            checkedAt: new Date().toISOString(),
          });
        }
        const saved = this.store.saveSsh(host);
        this.rememberPassword(host, password);
        return saved;
      } finally {
        await ssh.disconnect().catch(() => ssh.destroyTransport());
      }
    });
  }
  list() {
    return this.store.hosts();
  }
  state(hostId: string): RemoteState {
    const host = this.store.host(hostId);
    const review = this.store.pendingReview(hostId);
    const current = this.states.get(hostId);
    const ssh = host.kind === "direct" ? host.ssh : host;
    const sshPhase = !ssh
      ? "unconfigured"
      : this.sessions.get(hostId)?.sshAuthenticated
        ? "connected"
        : (current?.sshPhase ?? "disconnected");
    return structuredClone({
      ...(current ?? { hostId, phase: "disconnected" }),
      sshPhase,
      ...(review ? { review } : {}),
    });
  }
  history(hostId?: string, instanceId?: string) {
    const sources = this.store.historySources();
    if (!hostId) return { sources: sources.filter((source) => source.removedAt), records: [] };
    const source = sources.find((item) => item.hostId === hostId);
    if (!source) throw new RemoteError("设备没有历史来源。", 404);
    return {
      sources: [source],
      records: this.deviceHistory.list(hostId, instanceId),
      operations: this.store.historyOperations(hostId, instanceId),
      mutations: this.store.historyMutations(hostId, instanceId),
    };
  }
  remove(id: string) {
    this.assertOpen();
    return this.run(id, false, async () => {
      if (this.store.isRemoved(id)) return { removed: true as const };
      const registration = this.store.host(id);
      const ssh = registration.kind === "direct" ? registration.ssh : registration;
      this.store.remove(id);
      if (ssh?.authentication === "password") {
        const key = this.passwordKey(ssh);
        const shared = this.store.hosts().some((host) => {
          const configuration = host.kind === "direct" ? host.ssh : host;
          return configuration?.authentication === "password" && this.passwordKey(configuration) === key;
        });
        if (!shared) this.sshPasswords.delete(key);
      }
      try {
        await this.closeSession(id, true);
      } finally {
        this.owned.delete(id);
        this.states.delete(id);
      }
      return { removed: true as const };
    });
  }
  async previewStop(hostId: string, instanceId: string): Promise<RemoteStopPreview> {
    this.store.host(hostId);
    const runtime = this.states.get(hostId)?.runtime;
    if (!runtime || runtime.instanceId !== instanceId)
      throw new RemoteError("停止预览的目标实例已变化，请先核对。", 409);
    const result: RemoteStopPreview = { instanceId };
    try {
      const { snapshot } = await this.runtimeSnapshot(hostId, instanceId);
      const items = Array.isArray(snapshot.executions) ? snapshot.executions : [];
      const paused = new Set(
        Array.isArray(snapshot.agents)
          ? snapshot.agents.filter((agent) => record(agent) && agent.manuallyPaused === true).map((agent) => agent.id)
          : [],
      );
      result.execution = {
        pausedQueued: items.filter((item) => record(item) && item.status === "queued" && paused.has(item.agentId))
          .length,
        blocked: items.filter((item) => record(item) && item.status === "configuration-blocked").length,
        requests: Array.isArray(snapshot.pending) ? snapshot.pending.length : 0,
        running: items.filter((item) => record(item) && ["running", "retrying"].includes(String(item.status))).length,
        queued: items.filter((item) => record(item) && item.status === "queued").length,
        unknown: items.filter((item) => record(item) && item.status === "unknown").length,
      };
      result.observedAt = new Date().toISOString();
    } catch {
      // Without a verified live snapshot, counts remain unknown.
    }
    try {
      const cron = await this.runtimeCronSnapshot(hostId, instanceId);
      result.plans = {
        enabled: cron.plans.filter((plan) => plan.enabled).length,
        paused: cron.plans.filter((plan) => !plan.enabled).length,
        activeRuns: cron.runs.filter((run) => ["pending", "dispatching", "active"].includes(run.state)).length,
        unknownRuns: cron.runs.filter((run) => run.state === "unknown").length,
      };
      result.observedAt ??= new Date().toISOString();
    } catch {
      // The independent plan read can be unavailable without a verified business connection.
    }
    return result;
  }
  reviewStop(hostId: string, operationId: string, instanceId: string, password?: string): Promise<RemoteStopReview> {
    const registration = this.store.host(hostId);
    const host = registration.kind === "direct" ? registration.ssh : registration;
    if (!host) throw new RemoteError("当前设备没有 SSH 管理登记。", 409);
    return this.run(hostId, true, async () => {
      const operation = this.store.operations(hostId).find((item) => item.operationId === operationId);
      if (operation && (operation.type !== "stop" || operation.instanceId !== instanceId))
        throw new RemoteError("停止回执不属于原实例。", 409);
      if (operation?.state === "accepted") return { operation, observation: "stopped" };
      try {
        const session = this.sessions.get(hostId);
        const probe = session?.ssh ? session : this.makeSession(host, password);
        try {
          if (probe !== session) await probe.ssh!.connect();
          const checked = await this.cli(probe, host, "status");
          if (checked.runtime && checked.runtime.instanceId !== instanceId)
            return { operation, observation: "different-instance" };
          if (checked.ok && checked.runtime?.phase === "ready") return { operation, observation: "running" };
          if (checked.ok && checked.runtime?.phase === "stopped") return { operation, observation: "stopped" };
        } finally {
          if (probe !== session) await probe.ssh?.disconnect().catch(() => probe.ssh?.destroyTransport());
        }
      } catch {
        // Absent or inaccessible status never confirms the original stop.
      }
      return { operation, observation: "unknown" };
    });
  }
  operations(hostId: string) {
    return this.store.operations(hostId);
  }
  private setState(hostId: string, patch: Omit<RemoteState, "hostId">) {
    const value = { hostId, ...patch };
    this.states.set(hostId, value);
    return this.state(hostId);
  }
  private run<T>(id: string, recovery: boolean, action: () => Promise<T>): Promise<T> {
    if (this.detaching) throw new RemoteError("正在保存退出状态并释放远端连接，不能开始新的远端请求。", 503);
    if (this.sealed && (!recovery || !this.owned.has(id)))
      throw new RemoteError("本机服务正在停止，仅允许核对并停止已管理的远端。", 503);
    if (this.tasks.has(id)) throw new RemoteError("该主机已有连接或生命周期操作，请等待完成后核对。", 409);
    const task = Promise.resolve().then(action);
    this.tasks.set(id, task);
    return task.finally(() => {
      if (this.tasks.get(id) === task) this.tasks.delete(id);
    });
  }
  private checkPassword(host: SshRemoteHost, password?: string) {
    if (
      password !== undefined &&
      (host.authentication !== "password" ||
        typeof password !== "string" ||
        !password ||
        password.length > 16_384 ||
        password.includes("\0"))
    )
      throw new RemoteError("SSH 密码仅用于密码认证，且不能为空或超限。", 400);
    const active = this.sessions.get(host.id);
    if (active && password !== undefined && active.password !== password)
      throw new RemoteError("已有 SSH 连接使用不同凭据；请先断开再重新认证。", 409);
  }
  private passwordKey(host: RemoteBootstrapTarget & { hostKeySha256: string }) {
    return JSON.stringify([host.hostname, host.port, host.username, host.hostKeySha256]);
  }
  private rememberPassword(host: RemoteBootstrapTarget & { hostKeySha256: string }, password?: string) {
    if (host.authentication === "password" && password !== undefined)
      this.sshPasswords.set(this.passwordKey(host), password);
  }
  private createSsh(host: RemoteBootstrapTarget & { hostKeySha256: string }, password?: string): SshConnection {
    if (host.authentication === "password") password ??= this.sshPasswords.get(this.passwordKey(host));
    if (
      password !== undefined &&
      (host.authentication !== "password" ||
        typeof password !== "string" ||
        !password ||
        password.length > 16_384 ||
        password.includes("\0"))
    )
      throw new RemoteError("SSH 密码只可用于密码认证，且不能为空或超限。", 400);
    const config: ConstructorParameters<typeof SshConnection>[0] = {
      host: host.hostname,
      port: host.port,
      username: host.username,
      hostHash: "sha256",
      hostVerifier: (key: string) => key.toLowerCase() === opensshSha256ToHex(host.hostKeySha256),
      readyTimeout: 10_000,
      keepaliveInterval: 5_000,
      keepaliveCountMax: 2,
    };
    if (host.authentication === "password") {
      if (!password) throw new RemoteError("本次操作需要提供 SSH 密码；密码不会持久保存。", 400);
      config.password = password;
    } else if (host.authentication === "ssh-agent") {
      if (!process.env.SSH_AUTH_SOCK) throw new RemoteError("SSH agent 当前不可用。", 422);
      config.agent = process.env.SSH_AUTH_SOCK;
    } else {
      let fd: number | undefined;
      try {
        const info = lstatSync(host.identityFile!);
        if (!info.isFile() || info.isSymbolicLink() || info.mode & 0o077 || info.size > 65536) throw new Error();
        fd = openSync(host.identityFile!, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        const opened = fstatSync(fd);
        if (
          !opened.isFile() ||
          opened.mode & 0o077 ||
          opened.uid !== process.getuid?.() ||
          opened.size > 65536 ||
          opened.ino !== info.ino ||
          opened.dev !== info.dev
        )
          throw new Error();
        const bytes = Buffer.alloc(65537);
        let size = 0,
          count: number;
        while (size < bytes.length && (count = readSync(fd, bytes, size, bytes.length - size, null)) > 0) size += count;
        const after = fstatSync(fd);
        if (
          size > 65536 ||
          after.size !== opened.size ||
          after.mtimeMs !== opened.mtimeMs ||
          after.ctimeMs !== opened.ctimeMs
        )
          throw new Error();
        config.privateKey = bytes.subarray(0, size);
      } catch {
        throw new RemoteError("SSH 身份文件不可安全读取；当前不支持加密身份文件口令。", 422);
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    }
    let ssh: SshConnection;
    try {
      ssh = this.options.sshFactory?.(config) ?? new SshConnection(config);
    } catch {
      throw new RemoteError("SSH 身份配置不受支持。", 422);
    }
    return ssh;
  }
  private makeSession(host: SshRemoteHost, password?: string): Session {
    if (host.authentication === "password") password ??= this.sshPasswords.get(this.passwordKey(host));
    this.checkPassword(host, password);
    const ssh = this.createSsh(host, password);
    const session: Session = {
      ssh,
      hostId: host.id,
      apiOrigin: canonicalServerOrigin(host.apiOrigin),
      generation: randomUUID(),
      secrets: [],
      password,
      unsubscribe: () => {},
    };
    session.unsubscribe = ssh.onDisconnect(() => {
      if (this.sessions.get(host.id) !== session) return;
      if (session.instanceBound && session.token && this.states.get(host.id)?.phase === "connected") {
        session.ssh = undefined;
        session.sshAuthenticated = false;
        session.password = undefined;
        session.unsubscribe();
        this.setState(host.id, { ...this.states.get(host.id)!, sshPhase: "unknown" });
        return;
      }
      this.sessions.delete(host.id);
      this.clearSelections(host.id, session.generation);
      session.token = undefined;
      session.password = undefined;
      session.secrets = [];
      session.unsubscribe();
      this.setState(host.id, {
        phase: "unknown",
        runtime: session.runtime,
        checkedAt: this.states.get(host.id)?.checkedAt,
        error: "SSH 连接已断开；远端是否仍在运行需重新连接核对。",
      });
    });
    return session;
  }
  private async closeSession(id: string, removed = false) {
    const session = this.sessions.get(id);
    if (!session) return;
    session.unsubscribe();
    this.clearSelections(id, session.generation);
    session.token = undefined;
    session.password = undefined;
    session.secrets = [];
    try {
      await session.ssh?.disconnect();
    } catch {
      if (removed) {
        session.ssh?.destroyTransport();
        this.sessions.delete(id);
        return;
      }
      this.setState(id, { phase: "unknown", runtime: session.runtime, error: "无法确认 SSH 传输已释放。" });
      throw new RemoteError("SSH 传输释放未确认，请重新核对。", 502);
    }
    if (this.sessions.get(id) === session) this.sessions.delete(id);
  }
  private async session(host: SshRemoteHost, password?: string) {
    const existing = this.sessions.get(host.id);
    if (existing?.ssh) return existing;
    if (existing) await this.closeSession(host.id);
    const session = this.makeSession(host, password);
    this.sessions.set(host.id, session);
    try {
      await session.ssh!.connect();
      session.sshAuthenticated = true;
      this.rememberPassword(host, password);
      return session;
    } catch {
      await this.closeSession(host.id).catch(() => {});
      throw new RemoteError("无法连接 SSH 或指纹校验失败；未执行远端生命周期命令。", 502);
    }
  }
  private remoteCommand(host: SshRemoteHost, args: string[]) {
    return host.launch
      ? { program: host.launch.executable, args }
      : { program: host.node, args: [host.serverEntry, ...args] };
  }
  private async cli(
    session: Session,
    host: SshRemoteHost,
    operation: "start" | "status" | "stop",
    instanceId?: string,
  ): Promise<CliResult> {
    const args = [
      "service",
      operation,
      "--role",
      "worker",
      "--data-dir",
      host.dataDir,
      ...(operation === "start"
        ? [
            "--token-file",
            host.tokenFile,
            "--port",
            String(host.remotePort),
            "--bind",
            "0.0.0.0",
            "--public-origin",
            host.apiOrigin,
            ...(host.codex ? ["--codex", host.codex] : []),
            ...(host.claude ? ["--claude", host.claude] : []),
          ]
        : []),
      ...(instanceId ? ["--instance-id", instanceId] : []),
    ];
    const command = this.remoteCommand(host, args);
    const result = await session.ssh!.execute(command.program, command.args, {
      timeoutMs: 25_000,
      maxOutputBytes: 65_536,
    });
    let value: unknown;
    try {
      value = JSON.parse(result.stdout.trim());
    } catch {
      throw new RemoteError("远端控制回执不完整，结果未确认。", 502);
    }
    if (!record(value) || value.protocolVersion !== 1 || value.operation !== operation || typeof value.ok !== "boolean")
      throw new RemoteError("远端控制协议不匹配，结果未确认。", 502);
    if (!value.ok)
      return {
        ok: false,
        errorCode: record(value.error) && typeof value.error.code === "string" ? value.error.code : undefined,
      };
    if (result.code !== 0 || !record(value.status) || !["running", "suspended"].includes(value.status.cron as string))
      throw new RemoteError("远端服务回执无法确认，未进行自动恢复。", 502);
    if (value.status.phase === "stopped" && !value.status.instanceId) {
      if (Object.keys(value.status).sort().join(",") === "cron,phase" && value.status.cron === "suspended")
        return { ok: true };
      throw new RemoteError("远端无实例回执格式无效，未进行自动恢复。", 502);
    }
    const status = value.status;
    if (
      status.role !== "worker" ||
      !uuid(status.instanceId) ||
      !["ready", "stopping", "stop_failed", "stopped"].includes(status.phase as string) ||
      typeof status.healthy !== "boolean" ||
      typeof status.address !== "string"
    )
      throw new RemoteError("远端实例回执无效。", 502);
    let url: URL;
    try {
      url = new URL(status.address);
    } catch {
      throw new RemoteError("远端回环地址无效。", 502);
    }
    if (
      url.protocol !== "http:" ||
      url.hostname !== "127.0.0.1" ||
      Number(url.port || 80) !== host.remotePort ||
      url.origin !== status.address ||
      typeof status.publicOrigin !== "string" ||
      canonicalServerOrigin(status.publicOrigin) !== canonicalServerOrigin(host.apiOrigin) ||
      !["0.0.0.0", "127.0.0.1"].includes(status.bind as string)
    )
      throw new RemoteError("远端 API origin、固定后端端口或监听配置不匹配；未取得凭据或接管服务。", 409);
    return {
      ok: true,
      runtime: {
        role: "worker",
        instanceId: status.instanceId,
        phase: status.phase as string,
        healthy: status.healthy,
        cron: status.cron as "running" | "suspended",
      },
      address: url.origin,
    };
  }
  private async body(response: Response, requireOk = true) {
    if ((requireOk && !response.ok) || !response.body)
      throw new RemoteError("远端鉴权或只读状态请求失败，请重新连接核对。", 502);
    const reader = response.body.getReader(),
      chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > 4_194_304) throw new Error();
        chunks.push(chunk.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } catch {
      throw new RemoteError("远端状态响应无效或超限。", 502);
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  private async fetchSnapshot(session: Session) {
    if (!session.token) throw new RemoteError("远端尚未完成连接。", 409);
    const secrets = [...session.secrets];
    const response = await fetch(`${session.apiOrigin}/snapshot`, {
        redirect: "error",
        headers: { Authorization: `Bearer ${session.token}`, "x-cwb-runtime-instance": session.runtime!.instanceId },
        signal: AbortSignal.timeout(10_000),
      }),
      value = await this.body(response);
    if (
      !record(value) ||
      typeof value.healthy !== "boolean" ||
      typeof value.closing !== "boolean" ||
      !Number.isSafeInteger(value.sequence) ||
      !Array.isArray(value.conversations) ||
      !["agents", "engines", "executions", "pending", "steering"].every((key) => Array.isArray(value[key]))
    )
      throw new RemoteError("远端 snapshot 协议不兼容。", 502);
    session.instanceBound = value.instanceId === session.runtime?.instanceId;
    if ((value.instanceId !== undefined || !session.ssh) && !session.instanceBound)
      throw new RemoteError("远端 HTTP 与托管实例身份不一致。", 409);
    const sanitized = redact(
      {
        ...value,
        conversations: value.conversations.map((conversation) =>
          record(conversation) ? withoutConversationPrompt(conversation) : conversation,
        ),
      },
      secrets,
    );
    if (session.instanceBound && value.healthy && !value.closing) {
      try {
        this.deviceHistory.observe(session.hostId, session.runtime!.instanceId, sanitized);
      } catch {
        // A local history write must not take the live Worker offline.
      }
    }
    return sanitized;
  }
  connectDirect(input: unknown) {
    if (!record(input) || !uuid(input.hostId)) throw new RemoteError("设备登记 ID 无效。", 400);
    const { hostId, name, token, confirmInstanceId } = input;
    if (this.store.isRemoved(hostId)) throw new RemoteError("设备已解除登记，请使用新的登记 ID。", 409);
    return this.run(hostId, false, async () => {
      const stored = this.store.hosts().find(({ id }) => id === hostId);
      if (stored && stored.kind !== "direct") throw new RemoteError("设备登记与此次连接不一致。", 409);
      if (stored) this.setState(hostId, { phase: "connecting" });
      await this.closeSession(hostId);
      let candidateInstanceId: string | undefined;
      try {
        if (
          Object.keys(input).some(
            (key) => !["hostId", "name", "apiOrigin", "token", "confirmInstanceId"].includes(key),
          ) ||
          !directOrigin(input.apiOrigin) ||
          typeof token !== "string" ||
          !/^[A-Za-z0-9_-]{32,16384}$/.test(token) ||
          (name !== undefined &&
            (typeof name !== "string" || !name.trim() || name.length > 200 || /[\r\n\0]/.test(name))) ||
          (confirmInstanceId !== undefined && !uuid(confirmInstanceId))
        )
          throw new RemoteError("请核对设备名称、业务地址和连接凭据格式。", 400);
        const apiOrigin = canonicalServerOrigin(input.apiOrigin);
        const session: Session = {
          hostId,
          apiOrigin,
          token,
          generation: randomUUID(),
          secrets: [token],
          unsubscribe() {},
        };
        const response = await fetch(apiOrigin + "/connection/identity", {
          redirect: "error",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (response.status === 401 || response.status === 403) {
          await response.body?.cancel();
          throw new RemoteError("业务凭据验证失败，请核对连接凭据。", 422);
        }
        const identity = await this.body(response);
        if (
          !record(identity) ||
          identity.protocolVersion !== 1 ||
          !uuid(identity.instanceId) ||
          identity.role !== "worker"
        )
          throw new RemoteError("业务地址必须指向支持身份验证的 Worker。", 422);
        if (
          (confirmInstanceId !== undefined && confirmInstanceId !== identity.instanceId) ||
          (stored && stored.instanceId !== identity.instanceId && confirmInstanceId === undefined)
        ) {
          candidateInstanceId = identity.instanceId;
          throw new RemoteError("业务地址指向另一 Worker 实例，请核对并明确确认。", 409);
        }
        if (stored?.ssh && stored.instanceId !== identity.instanceId && this.owned.has(hostId))
          throw new RemoteError("此设备还有通过 SSH 启动的原 Worker，请先核对原服务管理状态。", 409);
        session.runtime = { role: "worker", instanceId: identity.instanceId, phase: "ready", healthy: true };
        const snapshot = await this.fetchSnapshot(session);
        if (!record(snapshot) || !snapshot.healthy || snapshot.closing)
          throw new RemoteError("Worker 尚未就绪，请核对后重新连接。", 422);
        const host: DirectRemoteHost = {
          kind: "direct",
          id: hostId,
          name: stored?.name ?? (typeof name === "string" ? name.trim() : new URL(apiOrigin).hostname),
          apiOrigin,
          instanceId: identity.instanceId,
          revision: 1,
          ...(stored?.ssh && stored.instanceId === identity.instanceId ? { ssh: stored.ssh } : {}),
        };
        this.store.saveDirect(host);
        this.sessions.set(hostId, session);
        return this.setState(hostId, {
          phase: "connected",
          runtime: session.runtime,
          checkedAt: new Date().toISOString(),
        });
      } catch (error) {
        const rejection =
          error instanceof RemoteError ? error : new RemoteError("业务地址不可达，请修正后重新验证。", 422);
        if (stored) this.setState(hostId, { phase: "unknown", error: rejection.message, candidateInstanceId });
        throw rejection;
      }
    });
  }
  connect(id: string, password?: string, apiOrigin?: string, confirmInstanceId?: string) {
    const registration = this.store.host(id);
    const host = registration.kind === "direct" ? registration.ssh : registration;
    if (!host) throw new RemoteError("请输入当前 Worker 的业务连接凭据。", 400);
    return this.run(id, true, async () => {
      await this.closeSession(id);
      this.setState(id, { phase: "connecting" });
      let candidateInstanceId: string | undefined;
      try {
        const session = await this.session(host, password),
          result = await this.cli(session, host, "status");
        if (!result.ok) throw new RemoteError("远端服务状态未确认；不会自动启动。", 502);
        if (!result.runtime || result.runtime.phase === "stopped") {
          await this.closeSession(id);
          this.owned.delete(id);
          this.store.resolveReview(id);
          return this.setState(id, { phase: "stopped", checkedAt: new Date().toISOString() });
        }
        if (result.runtime.phase !== "ready" || !result.runtime.healthy)
          throw new RemoteError("远端服务尚未就绪，请先核对其状态。", 409);
        if (registration.kind === "direct" && result.runtime.instanceId !== registration.instanceId)
          throw new RemoteError("SSH 实例与已登记 Worker 不一致，请先在业务连接中核对更换。", 409);
        const expected = registration.kind === "direct" ? registration.instanceId : this.store.boundInstance(id);
        if (
          registration.kind !== "direct" &&
          ((confirmInstanceId && result.runtime.instanceId !== confirmInstanceId) ||
            (expected && expected !== result.runtime.instanceId && !confirmInstanceId))
        ) {
          candidateInstanceId = result.runtime.instanceId;
          throw new RemoteError("发现另一个 Worker 实例，请明确核对后重新绑定。", 409);
        }
        session.runtime = result.runtime;
        const command = this.remoteCommand(host, [
          "service",
          "credential-read",
          "--data-dir",
          host.dataDir,
          "--role",
          "worker",
          "--instance-id",
          result.runtime.instanceId,
          "--token-file",
          host.tokenFile,
        ]);
        const token = await session.ssh!.execute(command.program, command.args, {
          timeoutMs: 10_000,
          maxOutputBytes: 20_000,
        });
        let credential: unknown;
        try {
          credential = JSON.parse(token.stdout);
        } catch {
          throw new RemoteError(
            "无法安全取得远端服务凭据。请检查私密文件权限，并确认远端 Server 已更新且支持 credential-read。",
            502,
          );
        }
        // Register a returned credential before validating any other reply field or later request.
        if (record(credential) && typeof credential.token === "string") session.secrets.push(credential.token);
        if (
          token.code !== 0 ||
          !record(credential) ||
          Object.keys(credential).sort().join(",") !== "instanceId,ok,operation,protocolVersion,role,token" ||
          credential.protocolVersion !== 1 ||
          credential.operation !== "credential-read" ||
          credential.ok !== true ||
          credential.role !== "worker" ||
          credential.instanceId !== result.runtime.instanceId ||
          typeof credential.token !== "string" ||
          !/^[A-Za-z0-9_-]{32,16384}$/.test(credential.token)
        )
          throw new RemoteError(
            "无法安全取得远端服务凭据。请检查私密文件权限，并确认远端 Server 已更新且支持 credential-read。",
            502,
          );
        session.token = credential.token;
        session.apiOrigin = apiOrigin ? canonicalServerOrigin(apiOrigin) : (host.businessOrigin ?? host.apiOrigin);
        if (apiOrigin || registration.kind === "direct") {
          const response = await fetch(session.apiOrigin + "/connection/identity", {
            redirect: "error",
            headers: { Authorization: `Bearer ${session.token}`, "x-cwb-runtime-instance": session.runtime.instanceId },
            signal: AbortSignal.timeout(10_000),
          });
          const identity = await this.body(response);
          if (
            !record(identity) ||
            identity.protocolVersion !== 1 ||
            identity.role !== "worker" ||
            identity.instanceId !== session.runtime.instanceId
          )
            throw new RemoteError("业务服务不是 SSH 核对的 Worker 实例。", 409);
        }
        const snapshot = await this.fetchSnapshot(session);
        if (
          (apiOrigin || registration.kind === "direct") &&
          (!session.instanceBound || !record(snapshot) || !snapshot.healthy || snapshot.closing)
        )
          throw new RemoteError("业务服务未就绪或与 SSH Worker 实例不一致。", 409);
        // Verify the control identity again after the direct HTTP snapshot; never bind to a replacement silently.
        const checked = await this.cli(session, host, "status");
        if (!checked.ok || checked.runtime?.instanceId !== result.runtime.instanceId)
          throw new RemoteError("连接期间远端实例已变化，请重新核对。", 409);
        if (apiOrigin && session.apiOrigin !== (host.businessOrigin ?? host.apiOrigin))
          this.store.saveSsh({ ...host, businessOrigin: session.apiOrigin });
        if (registration.kind !== "direct") {
          this.store.bindInstance(id, result.runtime.instanceId);
          this.owned.set(id, { runtime: result.runtime, unconfirmedStart: false });
        }
        return this.setState(id, { phase: "connected", runtime: result.runtime, checkedAt: new Date().toISOString() });
      } catch (error) {
        const verified = this.sessions.get(id);
        if (verified?.ssh && verified.runtime) {
          verified.token = undefined;
          verified.secrets = [];
          verified.instanceBound = false;
        } else await this.closeSession(id).catch(() => {});
        this.setState(id, {
          phase: "unknown",
          runtime: verified?.runtime ?? this.owned.get(id)?.runtime,
          candidateInstanceId,
          error: error instanceof RemoteError ? error.message : "远端连接未完成，请核对 SSH、服务状态和业务地址。",
        });
        throw error instanceof RemoteError ? error : new RemoteError("远端连接结果未确认，请重新核对。", 502);
      }
    });
  }
  disconnect(id: string) {
    this.store.host(id);
    return this.run(id, false, async () => {
      await this.closeSession(id);
      return this.setState(id, {
        phase: "disconnected",
        runtime: this.owned.get(id)?.runtime,
        checkedAt: this.states.get(id)?.checkedAt,
      });
    });
  }
  snapshot(id: string) {
    const registration = this.store.host(id);
    const host = registration.kind === "direct" ? registration.ssh : registration;
    return this.run(id, true, async () => {
      const session = this.sessions.get(id);
      if (!session || this.states.get(id)?.phase !== "connected") throw new RemoteError("请先连接远端服务。", 409);
      try {
        if (!session.ssh || !host) return { state: this.state(id), snapshot: await this.fetchSnapshot(session) };
        const result = await this.cli(session, host, "status");
        if (
          !result.ok ||
          !result.runtime ||
          result.runtime.instanceId !== session.runtime?.instanceId ||
          result.runtime.phase !== "ready"
        )
          throw new RemoteError("远端实例已变化或状态未知，请重新连接。", 409);
        const snapshot = await this.fetchSnapshot(session);
        const checked = await this.cli(session, host, "status");
        if (
          !checked.ok ||
          checked.runtime?.instanceId !== session.runtime?.instanceId ||
          checked.runtime?.phase !== "ready"
        )
          throw new RemoteError("读取期间远端实例已变化，请重新连接。", 409);
        return { state: this.state(id), snapshot };
      } catch {
        this.setState(id, { phase: "unknown", runtime: session.runtime, error: "远端状态读取失败，请重新连接核对。" });
        throw new RemoteError("远端状态读取失败，未重放执行。", 502);
      }
    });
  }
  async lifecycle(id: string, type: "start" | "stop", input: OperationInput) {
    const registration = this.store.host(id);
    const host = registration.kind === "direct" ? registration.ssh : registration;
    if (!host) throw new RemoteError("独立 Worker 由所属设备管理。", 409);
    if (
      !uuid(input.operationId) ||
      input.expectedRevision !== host.revision ||
      (type === "stop" ? !uuid(input.instanceId) : input.instanceId !== undefined)
    )
      throw new RemoteError("远端操作 ID、主机版本或目标实例无效。", 409);
    const existing = this.store.operations(id).find((op) => op.operationId === input.operationId);
    if (existing) {
      const { operation } = this.store.begin({
        operationId: input.operationId,
        hostId: id,
        hostRevision: input.expectedRevision,
        type,
        ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      });
      return Promise.resolve({ operation, state: this.state(id) });
    }
    return this.run(id, type === "stop", async () => {
      if (type === "start") this.assertOpen();
      this.checkPassword(host, input.password);
      // Validate local credentials before persisting a dispatchable intent; this never authenticates or sends a command.
      if (!this.sessions.has(id)) {
        const prepared = this.makeSession(host, input.password);
        prepared.unsubscribe();
      }
      const { operation, fresh } = this.store.begin({
        operationId: input.operationId,
        hostId: id,
        hostRevision: host.revision,
        type,
        ...(input.instanceId ? { instanceId: input.instanceId } : {}),
      });
      if (!fresh) return { operation, state: this.state(id) };
      let dispatched = false;
      try {
        const session = await this.session(host, input.password);
        if (type === "stop") {
          if (
            registration.kind === "direct" &&
            registration.instanceId !== input.instanceId &&
            this.owned.get(id)?.runtime?.instanceId !== input.instanceId
          )
            throw new RemoteError("仅可停止与该业务登记绑定的 SSH Worker。", 409);
          const checked = await this.cli(session, host, "status");
          if (!checked.ok || checked.runtime?.instanceId !== input.instanceId)
            throw new RemoteError("目标远端实例已变化或无法核对，未发送停止命令。", 409);
        }
        if (type === "start") {
          const checked = await this.cli(session, host, "status");
          if (!checked.ok || (checked.runtime && checked.runtime.phase !== "stopped"))
            throw new RemoteError("远端已有实例或角色未核对；未发送启动命令。", 409);
          this.owned.set(id, { runtime: this.owned.get(id)?.runtime, unconfirmedStart: true });
        }
        dispatched = true;
        const result = await this.cli(session, host, type, input.instanceId);
        if (!result.ok) {
          if (result.errorCode === "INSTANCE_MISMATCH") {
            dispatched = false;
            throw new RemoteError("目标实例已变化，未发送停止命令。", 409);
          }
          throw new RemoteError("远端控制未返回已确认结果。", 502);
        }
        if (type === "start") {
          if (!result.runtime || result.runtime.phase !== "ready") throw new RemoteError("远端启动回执未确认。", 502);
          session.runtime = result.runtime;
          this.owned.set(id, { runtime: result.runtime, unconfirmedStart: false });
          if (registration.kind === "direct")
            this.store.saveDirect({ ...registration, instanceId: result.runtime.instanceId });
          else this.store.bindInstance(id, result.runtime.instanceId);
          this.setState(id, { phase: "disconnected", runtime: result.runtime, checkedAt: new Date().toISOString() });
        } else {
          if (!result.runtime || result.runtime.instanceId !== input.instanceId || result.runtime.phase !== "stopped")
            throw new RemoteError("远端停止回执未确认。", 502);
          this.owned.delete(id);
          this.store.resolveReview(id);
          await this.closeSession(id);
          this.setState(id, { phase: "stopped", runtime: result.runtime, checkedAt: new Date().toISOString() });
        }
        return {
          operation: this.store.finish(input.operationId, "accepted", undefined, result.runtime),
          state: this.state(id),
        };
      } catch (error) {
        const state = dispatched ? "unknown" : "rejected",
          message = dispatched
            ? "远端操作结果未确认，请只读核对；本操作不会自动重发。"
            : "远端操作在提交前被拒绝，请核对凭据、指纹及实例。";
        if (dispatched) this.setState(id, { phase: "unknown", runtime: this.owned.get(id)?.runtime, error: message });
        return { operation: this.store.finish(input.operationId, state, message), state: this.state(id) };
      }
    });
  }

  private clearSelections(hostId: string, generation: string) {
    this.engineCapabilities.clear(hostId, generation);
    for (const [id, value] of this.selections)
      if (value.hostId === hostId && value.generation === generation) this.selections.delete(id);
  }
  private connectedSession(hostId: string, instanceId: string) {
    this.store.host(hostId);
    const session = this.sessions.get(hostId);
    if (
      !uuid(instanceId) ||
      !session ||
      this.states.get(hostId)?.phase !== "connected" ||
      session.runtime?.instanceId !== instanceId
    )
      throw new RemoteError("设备已断开或实例已变化，请重新连接核对。", 409);
    if (!session.instanceBound)
      throw new RemoteError("远端服务版本尚不支持实例绑定，请明确升级并重新启动远端服务。", 422);
    return session;
  }
  async nativeSessionCapability(
    hostId: string,
    expected?: string,
  ): Promise<NativeBridgeCapability | NativeBridgeFailure> {
    this.store.host(hostId);
    const current = this.sessions.get(hostId);
    if (!current?.runtime || this.states.get(hostId)?.phase !== "connected")
      return { state: "offline", message: "设备离线，可查看已保存的目录。" };
    const instanceId = current.runtime.instanceId;
    if (expected && expected !== instanceId)
      return { state: "instance-changed", message: "设备运行实例已变化，请重新核对原生会话。" };
    if (!current.instanceBound) return { state: "unsupported", message: "远端服务版本尚不支持原生会话，请升级。" };
    if (current.native) return current.native.capability;
    try {
      const result = await this.requestRemote(current, instanceId, "/native-sessions/capabilities");
      if (current !== this.sessions.get(hostId) || this.states.get(hostId)?.phase !== "connected")
        return { state: "instance-changed", message: "设备连接已变化，请重新核对。" };
      if (result.response.status === 404)
        return { state: "unsupported", message: "远端服务版本尚不支持原生会话，请升级。" };
      if (!result.response.ok || !isNativeSessionIdentity(result.value) || result.value.instanceId !== instanceId)
        return { state: "offline", message: "无法核对远端原生会话能力。" };
      current.native ??= {
        capability: { ...result.value, connectionId: current.generation },
        reconciled: new Set(),
        directories: new Set(),
        discoveries: new Set(),
        executions: new Set(),
        directoryRead: 0,
        directorySaved: 0,
      };
      return current.native.capability;
    } catch {
      return { state: "offline", message: "无法连接远端原生会话服务。" };
    }
  }

  async nativeSessionOperation(
    hostId: string,
    connectionId: string | undefined,
    request: NativeSessionRequest,
    directoryRefresh = false,
  ): Promise<NativeSessionResponse | NativeBridgeFailure> {
    this.store.host(hostId);
    const session = this.sessions.get(hostId);
    if (!session || this.states.get(hostId)?.phase !== "connected")
      return { state: "offline", message: "设备离线，请重连后只读核对原请求。" };
    const native = session.native;
    if (!native || connectionId !== session.generation || !sameNativeSessionIdentity(native.capability, request.target))
      return { state: "instance-changed", message: "连接或原生会话来源已变化，请重新核对。" };
    const { input } = request;
    const key =
      "associationId" in input && "source" in input
        ? JSON.stringify([input.associationId, input.source.deviceId, input.source.engine, input.source.environmentId])
        : undefined;
    const read = nativeSessionReadOnly(request);
    const directoryOperation =
      request.operation === "start" ||
      request.operation === "uploadImage" ||
      request.operation === "searchPaths" ||
      request.operation === "workspaceRead" ||
      request.operation === "traceTiming";
    if (
      ((!read || directoryOperation) && key !== undefined && !native.reconciled.has(key)) ||
      (directoryOperation &&
        "directoryId" in input &&
        !!input.directoryId &&
        !native.directories.has(input.directoryId)) ||
      (!read &&
        ((request.operation === "associate" && !native.discoveries.has(request.input.discoveryId)) ||
          (request.operation === "stopNew" && !native.executions.has(request.input.requestId))))
    )
      throw new RemoteError("请在当前连接重新核对原生会话或目录。", 409);
    const uncertain = (): NativeBridgeFailure =>
      read
        ? { state: "offline", message: "远端读取未确认，请重新连接核对。" }
        : { state: "unknown", message: "远端操作结果未知，请只读核对原请求。" };
    const directoryRead =
      ((request.operation === "associations" && native.directoryUnsupported) ||
        (request.operation === "directory" && !request.input.archived)) &&
      !request.input.source
        ? ++native.directoryRead
        : undefined;
    const result = await this.requestRemote(
      session,
      request.target.instanceId,
      "/native-sessions",
      "POST",
      request,
      directoryRefresh,
    ).catch(() => undefined);
    if (!result || session !== this.sessions.get(hostId) || this.states.get(hostId)?.phase !== "connected")
      return uncertain();
    if (!result.response.ok) {
      if (
        request.operation === "directory" &&
        !request.input.archived &&
        (result.response.status === 400 || result.response.status === 404)
      )
        native.directoryUnsupported = true;
      if (result.response.status >= 500) return uncertain();
      throw new RemoteError("远端原生会话请求被拒绝，请核对当前会话和设备状态。", result.response.status);
    }
    const safe = redact(result.value, session.secrets);
    if (!isNativeSessionResponse(safe, request) || !isNativeSessionResponse(result.value, request)) return uncertain();
    // A replaced credential must never become a selectable answer or a misleading approval preview.
    if (safe.operation === "workspaceRead" && request.operation === "workspaceRead") {
      const { read, associationId } = request.input;
      const query = read.kind === "diff" ? { ...read, kind: read.change } : { ...read, kind: undefined };
      try {
        const normalized = workspaceReply(safe.value.kind, safe.value.result, associationId, query);
        // Do not expose a projected file whose body was changed by credential redaction.
        if (safe.value.kind === "file" && JSON.stringify(safe) !== JSON.stringify(result.value)) return uncertain();
        return { ...safe, value: { kind: safe.value.kind, result: normalized } } as NativeSessionResponse;
      } catch {
        return uncertain();
      }
    }
    const pending = (response: NativeSessionResponse) => {
      switch (response.operation) {
        case "state":
          return response.value.pending;
        case "open":
          return response.value.state.pending;
        case "watch":
        case "startEvents":
          return [
            ...(response.value.activity?.pending ?? []),
            ...response.value.events.flatMap(({ event }) => (event.type === "request" ? [event.request] : [])),
          ];
        default:
          return [];
      }
    };
    if (JSON.stringify(pending(safe)) !== JSON.stringify(pending(result.value))) return uncertain();
    if (
      key &&
      (safe.operation === "state" ||
        safe.operation === "open" ||
        safe.operation === "history" ||
        safe.operation === "refreshHistory" ||
        safe.operation === "unlinkState")
    )
      native.reconciled.add(key);
    if (safe.operation === "selectDirectory") native.directories.add(safe.value.directoryId);
    if (safe.operation === "discover")
      for (const entry of safe.value.entries) native.discoveries.add(entry.discoveryId);
    if ((safe.operation === "start" || safe.operation === "executionReceipt") && safe.value)
      native.executions.add(safe.value.requestId);
    if (safe.operation === "remove" && key) native.reconciled.delete(key);
    if (
      (safe.operation === "associations" || safe.operation === "directory") &&
      directoryRead &&
      directoryRead > native.directorySaved
    ) {
      this.options.saveNativeDirectory?.(
        hostId,
        safe.identity.deviceId,
        safe.identity.instanceId,
        safe.value.entries,
        request.operation === "directory" && request.input.includeActivity === true,
      );
      native.directorySaved = directoryRead;
    }
    if (
      safe.operation === "associate" ||
      safe.operation === "move" ||
      safe.operation === "remove" ||
      (safe.operation === "associationReceipt" && safe.value !== null) ||
      ((safe.operation === "manage" || safe.operation === "managementReceipt") && safe.value?.state === "confirmed") ||
      safe.operation === "refreshHistory" ||
      (safe.operation === "start" && !!safe.value.associationId) ||
      (safe.operation === "startEvents" && safe.value.events.some(({ event }) => event.type === "linked")) ||
      (safe.operation === "executionReceipt" &&
        !!safe.value?.associationId &&
        request.operation === "executionReceipt" &&
        !request.input.association)
    ) {
      const reloadDirectory = (operation: "directory" | "associations") =>
        this.nativeSessionOperation(hostId, connectionId, { target: request.target, operation, input: {} }, true);
      if (native.directoryUnsupported) await reloadDirectory("associations").catch(() => undefined);
      else
        await reloadDirectory("directory").catch(async () => {
          if (native.directoryUnsupported) await reloadDirectory("associations").catch(() => undefined);
        });
    }
    if (session !== this.sessions.get(hostId) || this.states.get(hostId)?.phase !== "connected") return uncertain();
    return safe;
  }
  async runtimeSnapshot(hostId: string, instanceId: string) {
    this.connectedSession(hostId, instanceId);
    const value = await this.snapshot(hostId);
    if (!record(value.snapshot) || value.snapshot.instanceId !== instanceId)
      throw new RemoteError("远端 snapshot 实例不一致。", 409);
    return { hostId, instanceId, snapshot: value.snapshot };
  }
  private async requestRemote(
    session: Session,
    instanceId: string,
    path: string,
    method: "GET" | "POST" | "DELETE" = "GET",
    body?: unknown,
    directoryRefresh = false,
  ) {
    if (!session.token) throw new RemoteError("远端 API 连接尚未就绪。", 409);
    try {
      const response = await fetch(`${session.apiOrigin}${path}`, {
        method,
        redirect: "error",
        headers: {
          Authorization: `Bearer ${session.token}`,
          "x-cwb-runtime-instance": instanceId,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(directoryRefresh ? 2_000 : 30_000),
      });
      return { response, value: await this.body(response, false) };
    } catch {
      if (!directoryRefresh && this.sessions.get(session.hostId) === session)
        this.setState(session.hostId, {
          phase: "unknown",
          runtime: session.runtime,
          error: "远端连接或回执失效，请重新连接核对。",
        });
      throw new RemoteError("远端连接或响应未确认，请只读核对。", 502);
    }
  }
  private readRuntime<T>(
    hostId: string,
    instanceId: string,
    path: string,
    transform: (value: unknown, session: Session) => T,
    method: "GET" | "POST" | "DELETE" = "GET",
    body?: unknown,
    content: "output" | "file" = "output",
  ) {
    const session = this.connectedSession(hostId, instanceId),
      secrets = [...session.secrets];
    return this.run(hostId, true, async () => {
      if (this.sessions.get(hostId) !== session) throw new RemoteError("读取前连接已变化。", 409);
      const result = await this.requestRemote(
        session,
        instanceId,
        path,
        method,
        typeof body === "function" ? body() : body,
      );
      if (!result.response.ok)
        throw new RemoteError(
          path.startsWith("/workspaces/") &&
            result.response.status === 422 &&
            record(result.value) &&
            result.value.message === unsupportedReadonlyGitMessage
            ? `远端 ${unsupportedReadonlyGitMessage}`
            : "远端读取被拒绝，请核对实例、路径或服务版本。",
          result.response.status >= 500 ? 502 : result.response.status,
        );
      if (this.sessions.get(hostId) !== session)
        throw new RemoteError("读取期间连接已失效，请重新连接。", method === "GET" ? 409 : 502);
      return transform(content === "file" ? result.value : redact(result.value, secrets), session);
    });
  }
  runtimeWorkbenchPreferences(hostId: string, instanceId: string) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/workbench-preferences",
      (value) => {
        if (
          !record(value) ||
          Object.keys(value).sort().join(",") !== "nativeDefaults,preferences" ||
          !preferencesReply(value.preferences) ||
          !record(value.nativeDefaults) ||
          Object.keys(value.nativeDefaults).sort().join(",") !== "claudeConfig,codexAuth,codexConfig" ||
          !Object.values(value.nativeDefaults).every(
            (path) => typeof path === "string" && path.length <= 4096 && path.startsWith("/") && !/[\0\r\n]/.test(path),
          )
        )
          throw new RemoteError("远端默认设置无效。", 502);
        return {
          preferences: value.preferences as unknown as import("@cwb/runtime-core").WorkbenchPreferences,
          nativeDefaults: value.nativeDefaults as unknown as import("@cwb/runtime-core").NativeConfigurationDefaults,
        };
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeConversationStartReceipt(hostId: string, instanceId: string, requestId: string) {
    return this.conversationOptions.startReceipt(hostId, instanceId, requestId);
  }
  markRuntimeConversationRead(
    hostId: string,
    instanceId: string,
    position: import("@cwb/runtime-core").MarkConversationRead,
  ) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/conversation-read",
      (value) => {
        if (!record(value) || value.accepted !== true || Object.keys(value).length !== 1)
          throw new RemoteError("远端已读响应无效。", 502);
      },
      "POST",
      position,
    );
  }
  runtimeAgentSetup(hostId: string, instanceId: string, target: string | import("@cwb/runtime-core").AgentSetupInput) {
    const id = typeof target === "string" ? target : target.id;
    return this.readRuntime(
      hostId,
      instanceId,
      typeof target === "string" ? `/agent-setups/${encodeURIComponent(id)}` : "/agent-setups",
      (value) => agentSetupReply(value, id),
      typeof target === "string" ? "GET" : "POST",
      typeof target === "string" ? undefined : target,
      "file",
    );
  }
  runtimeExecutionPreferences(hostId: string, instanceId: string, conversationId: string) {
    return this.conversationOptions.preferences(hostId, instanceId, conversationId);
  }
  runtimeExecutionPreferencesReceipt(hostId: string, instanceId: string, requestId: string) {
    return this.conversationOptions.receipt(hostId, instanceId, requestId);
  }
  runtimeAgentDocuments(hostId: string, instanceId: string, agentId: string) {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(agentId)) throw new RemoteError("Agent ID无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/agents/${encodeURIComponent(agentId)}/documents`,
      (v) => agentDocumentsReply(v, agentId),
      "GET",
      undefined,
      "file",
    );
  }
  private readonly cronReads = remoteCronReaders((hostId, instanceId, path, transform, method, body) =>
    this.readRuntime(hostId, instanceId, path, transform, method, body, "file"),
  );
  readonly runtimeCronSnapshot = this.cronReads.snapshot;
  readonly runtimeCronRunDetails = this.cronReads.runDetails;
  readonly runtimeCronManualReceipt = this.cronReads.manualReceipt;
  readonly freezeGroupCron = this.cronReads.freezeGroup;
  runtimeSkills(hostId: string, instanceId: string) {
    return this.readRuntime(hostId, instanceId, "/resources/skills", skillsReply, "GET", undefined, "file");
  }
  runtimeMcp(hostId: string, instanceId: string) {
    return this.readRuntime(hostId, instanceId, "/resources/mcp", mcpsReply, "GET", undefined, "file");
  }
  runtimeMcpDetails(hostId: string, instanceId: string, id: string) {
    if (!uuid(id)) throw new RemoteError("资源ID无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/resources/mcp/${id}/details`,
      (value) => {
        if (!isMcpResourceDetails(value) || value.id !== id) throw new RemoteError("远端 MCP 详情无效。", 502);
        return structuredClone(value);
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeNativeResourceDiscovery(hostId: string, instanceId: string) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/resources/native-discovery",
      (value) => {
        if (!isNativeResourceDiscovery(value)) throw new RemoteError("远端资源发现回执无效。", 502);
        return structuredClone(value);
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeSkillSource(hostId: string, instanceId: string, id: string) {
    if (!uuid(id)) throw new RemoteError("资源ID无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/resources/skills/${id}/source`,
      sourceReply,
      "GET",
      undefined,
      "file",
    );
  }
  runtimeAgentResources(hostId: string, instanceId: string, id: string) {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(id)) throw new RemoteError("Agent ID无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/agents/${encodeURIComponent(id)}/resources`,
      (v) => selectionReply(v, id),
      "GET",
      undefined,
      "file",
    );
  }
  runtimeKnowledgeList(hostId: string, instanceId: string, query: KnowledgeListInput = {}) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined) params.set(k, String(v));
    return this.readRuntime(
      hostId,
      instanceId,
      `/knowledge/documents?${params}`,
      (value) => {
        const listing = knowledgeReply(value);
        if (knowledgePinFilterKeys.some((key) => query[key] !== listing.pinFilters?.[key]))
          throw new RemoteError("Worker 未确认知识库多选筛选，请检查设备版本。", 502);
        if (query.conversationId && listing.documents.some((document) => !document.sources?.length))
          throw new RemoteError("Worker 未返回会话知识库范围，请检查设备版本。", 502);
        if (query.scope && listing.documents.some(({ sources }) => sources?.length !== 1 || sources[0] !== query.scope))
          throw new RemoteError("Worker 未返回所选知识库固定范围，请检查设备版本。", 502);
        return listing;
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeKnowledgeHistory(hostId: string, instanceId: string, input: unknown) {
    if (!isKnowledgeHistoryRequest(input) || !isKnowledgeHistoryRead(input))
      throw new RemoteError("知识库历史读取请求无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      "/knowledge/history",
      (value) => knowledgeHistoryReply(value, input),
      "POST",
      input,
      "file",
    );
  }
  runtimeKnowledgeDocument(hostId: string, instanceId: string, id: string) {
    if (!isKnowledgeDocumentId(id)) throw new RemoteError("文档路径无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      knowledgeDocumentRoute(id),
      (v) => documentReply(v, id),
      "GET",
      undefined,
      "file",
    );
  }
  runtimeProjects(hostId: string, instanceId: string): Promise<Project[]> {
    return this.readRuntime(hostId, instanceId, "/projects", (value) => {
      if (!Array.isArray(value) || !value.every(projectReply)) throw new RemoteError("远端项目目录格式无效。", 502);
      return value;
    });
  }
  runtimeProject(hostId: string, instanceId: string, projectId: string): Promise<Project> {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(projectId)) throw new RemoteError("项目 ID 无效。", 400);
    return this.readRuntime(hostId, instanceId, `/projects/${encodeURIComponent(projectId)}`, (value) => {
      if (!projectReply(value) || value.id !== projectId) throw new RemoteError("远端项目回执不一致。", 502);
      return value;
    });
  }
  runtimeProjectOperation(hostId: string, instanceId: string, requestId: string): Promise<ProjectMutation> {
    if (!uuid(requestId)) throw new RemoteError("项目请求 ID 无效。", 400);
    const original = () => {
      const operation = this.store.runtimeOperation(requestId);
      if (
        operation &&
        (operation.hostId !== hostId ||
          operation.instanceId !== instanceId ||
          !["createProject", "updateProject"].includes(operation.action))
      )
        throw new RemoteError("原请求属于不同设备、实例或动作。", 409);
      return operation;
    };
    original();
    return this.readRuntime(hostId, instanceId, `/projects/operations/${encodeURIComponent(requestId)}`, (value) => {
      const operation = original();
      if (!projectMutationReply(value) || value.requestId !== requestId)
        throw new RemoteError("远端项目原回执无效。", 502);
      if (
        operation &&
        (operation.target !== value.projectId ||
          operation.nativeRequestHash !== value.requestHash ||
          value.kind !== (operation.action === "createProject" ? "create" : "update"))
      )
        throw new RemoteError("远端原回执与已记录意图不一致。", 409);
      if (operation)
        this.store.confirmRuntimeProject(
          requestId,
          value.requestHash,
          resultRef(value as unknown as Record<string, unknown>),
        );
      return value;
    });
  }
  private workspaceRead<K extends keyof WorkspaceReplies>(
    hostId: string,
    instanceId: string,
    conversationId: string,
    kind: K,
    query: WorkspaceQuery = {},
  ): Promise<WorkspaceReplies[K]> {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(conversationId)) throw new RemoteError("会话 ID 无效。", 400);
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    return this.readRuntime(
      hostId,
      instanceId,
      `/workspaces/${encodeURIComponent(conversationId)}${workspaceSuffixes[kind]}${params.size ? `?${params}` : ""}`,
      (value) => workspaceReply(kind, value, conversationId, query),
      "GET",
      undefined,
      kind === "file" ? "file" : "output",
    );
  }
  workspaceEvents(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "events", query);
  }
  workspaceScope(hostId: string, instanceId: string, id: string) {
    return this.workspaceRead(hostId, instanceId, id, "scope");
  }
  workspaceTree(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "tree", query);
  }
  workspaceSearchPaths(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "paths", query);
  }
  workspaceFile(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "file", query);
  }
  workspaceGitStatus(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "status", query);
  }
  workspaceGitHistory(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "history", query);
  }
  workspaceGitCommit(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "commit", query);
  }
  workspaceGitDiff(hostId: string, instanceId: string, id: string, query: WorkspaceQuery) {
    return this.workspaceRead(hostId, instanceId, id, "diff", query);
  }
  directoryList(hostId: string, instanceId: string, path?: string, cursor?: string) {
    const query = new URLSearchParams();
    if (path !== undefined) query.set("path", path);
    if (cursor !== undefined) query.set("cursor", cursor);
    return this.readRuntime(hostId, instanceId, `/directories?${query}`, (value): RemoteDirectoryListing => {
      if (
        !record(value) ||
        value.instanceId !== instanceId ||
        typeof value.path !== "string" ||
        !(value.parent === null || typeof value.parent === "string") ||
        !Array.isArray(value.entries) ||
        value.entries.length > 200 ||
        !value.entries.every(
          (entry) =>
            record(entry) &&
            typeof entry.name === "string" &&
            typeof entry.path === "string" &&
            typeof entry.symlink === "boolean",
        ) ||
        (value.cursor !== undefined && typeof value.cursor !== "string")
      )
        throw new RemoteError("远端目录协议无效。", 502);
      return {
        hostId,
        instanceId,
        path: value.path,
        parent: value.parent,
        entries: value.entries,
        ...(value.cursor ? { cursor: value.cursor } : {}),
      } as RemoteDirectoryListing;
    });
  }
  selectSkillDirectory(hostId: string, instanceId: string, path: string) {
    return this.selectDirectory(hostId, instanceId, path, "skill");
  }
  selectDirectory(hostId: string, instanceId: string, path: string, purpose: "cwd" | "skill" = "cwd") {
    return this.readRuntime(
      hostId,
      instanceId,
      "/directories/select",
      (value, session): RemoteDirectorySelection => {
        if (
          !record(value) ||
          value.instanceId !== instanceId ||
          typeof value.path !== "string" ||
          !value.path.startsWith("/")
        )
          throw new RemoteError("远端目录选择回执无效。", 502);
        for (const [id, selection] of this.selections)
          if (selection.expiresAt <= this.now()) this.selections.delete(id);
        if (this.selections.size >= 200) throw new RemoteError("目录选择过多，请稍后重试。", 429);
        const selectionId = randomUUID(),
          expiresAt = this.now() + 10 * 60_000;
        this.selections.set(selectionId, {
          hostId,
          instanceId,
          generation: session.generation,
          purpose,
          path: value.path,
          expiresAt,
        });
        return { selectionId, hostId, instanceId, path: value.path, expiresAt: new Date(expiresAt).toISOString() };
      },
      "POST",
      { path },
    );
  }
  runtimeProfiles(hostId: string, instanceId: string) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/engine-configurations",
      engineSummariesReply,
      "GET",
      undefined,
      "file",
    );
  }
  runtimeEngineDiagnostics(
    hostId: string,
    instanceId: string,
    command?: import("@cwb/runtime-core").EngineDiagnosticCommand,
  ) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/engine-diagnostics",
      (value, session) => diagnosticsReply(value, [...session.secrets]),
      command ? "POST" : "GET",
      command,
      "file",
    );
  }
  runtimeEngineSources(
    hostId: string,
    instanceId: string,
    query: { kind: EngineSourceKind; path?: string; cursor?: string },
  ) {
    const kind = sourceKind(query.kind),
      params = new URLSearchParams({ kind });
    if (query.path !== undefined) params.set("path", query.path);
    if (query.cursor !== undefined) params.set("cursor", query.cursor);
    return this.readRuntime(
      hostId,
      instanceId,
      `/engine-import-sources?${params}`,
      (v) => ({ hostId, instanceId, ...engineSourceListingReply(v, kind) }),
      "GET",
      undefined,
      "file",
    );
  }
  selectEngineSource(hostId: string, instanceId: string, kind: EngineSourceKind, path: string) {
    sourceKind(kind);
    return this.readRuntime(
      hostId,
      instanceId,
      "/engine-import-sources/select",
      (v, session) => this.engineCapabilities.select(v, { hostId, instanceId, generation: session.generation }, kind),
      "POST",
      { kind, path },
      "file",
    );
  }
  previewMcpImport(
    hostId: string,
    instanceId: string,
    input: { source: "codex" | "claude"; selectionId: string } | { source: "json"; json: string },
  ) {
    const session = this.connectedSession(hostId, instanceId),
      ctx = { hostId, instanceId, generation: session.generation };
    return this.readRuntime(
      hostId,
      instanceId,
      "/resources/mcp-imports/preview",
      (value) => this.engineCapabilities.mcpPreview(value, ctx, input.source),
      "POST",
      () =>
        input.source === "json"
          ? input
          : {
              source: input.source,
              path: this.engineCapabilities.source(
                input.selectionId,
                input.source === "codex" ? "codex-mcp" : "claude-mcp",
                ctx,
              ),
            },
      "file",
    );
  }
  runtimeMcpImportReceipt(hostId: string, instanceId: string, previewId: string) {
    if (!uuid(previewId)) throw new RemoteError("MCP 预览身份无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/resources/mcp-imports/${previewId}`,
      (value) => {
        if (!isNativeMcpImportReceipt(value) || value.previewId !== previewId)
          throw new RemoteError("远端 MCP 回执无效。", 502);
        return structuredClone(value);
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeMcpImportRecords(hostId: string, instanceId: string) {
    return this.readRuntime(
      hostId,
      instanceId,
      "/resources/mcp-imports",
      (value) => {
        if (!isNativeMcpImportRecords(value)) throw new RemoteError("远端 MCP 确认记录无效。", 502);
        return structuredClone(value);
      },
      "GET",
      undefined,
      "file",
    );
  }
  previewEngineImport(
    hostId: string,
    instanceId: string,
    input: { engine: "codex" | "claude"; configSelectionId: string; authSelectionId?: string },
  ) {
    if (
      !["codex", "claude"].includes(input.engine) ||
      (input.engine === "claude" && input.authSelectionId !== undefined)
    )
      throw new RemoteError("导入引擎或来源无效。", 400);
    const session = this.connectedSession(hostId, instanceId),
      ctx = { hostId, instanceId, generation: session.generation };
    return this.readRuntime(
      hostId,
      instanceId,
      `/engine-configurations/${input.engine}/import-preview`,
      (v) => this.engineCapabilities.preview(v, ctx, input.engine),
      "POST",
      () => ({
        configPath: this.engineCapabilities.source(
          input.configSelectionId,
          input.engine === "codex" ? "codex-config" : "claude-config",
          ctx,
        ),
        ...(input.authSelectionId === undefined
          ? {}
          : { authPath: this.engineCapabilities.source(input.authSelectionId, "codex-auth", ctx) }),
      }),
      "file",
    );
  }
  previewEngineAuthImport(
    hostId: string,
    instanceId: string,
    input: { configurationId: string; expectedRevision: number; authSelectionId: string },
  ) {
    if (!uuid(input.configurationId) || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1)
      throw new RemoteError("登录目标或版本无效。", 400);
    const session = this.connectedSession(hostId, instanceId),
      ctx = { hostId, instanceId, generation: session.generation };
    return this.readRuntime(
      hostId,
      instanceId,
      `/engine-configurations/codex/${input.configurationId}/auth-import-preview`,
      (v) => this.engineCapabilities.preview(v, ctx, "codex", input.configurationId, input.expectedRevision),
      "POST",
      () => ({
        expectedRevision: input.expectedRevision,
        authPath: this.engineCapabilities.source(input.authSelectionId, "codex-auth", ctx),
      }),
      "file",
    );
  }
  runtimeEngineImportReceipt(
    hostId: string,
    instanceId: string,
    input: { engine: "codex" | "claude"; previewId: string; configurationId?: string },
  ) {
    if (
      !["codex", "claude"].includes(input.engine) ||
      !uuid(input.previewId) ||
      (input.configurationId !== undefined && (!uuid(input.configurationId) || input.engine !== "codex"))
    )
      throw new RemoteError("导入回执目标无效。", 400);
    const path = input.configurationId
      ? `/engine-configurations/codex/${input.configurationId}/auth-import-receipts/${input.previewId}`
      : `/engine-configurations/${input.engine}/import-receipts/${input.previewId}`;
    return this.readRuntime(
      hostId,
      instanceId,
      path,
      (v) => engineReceiptReply(v, input.engine, input.previewId, input.configurationId),
      "GET",
      undefined,
      "file",
    );
  }
  runtimeBinding(hostId: string, instanceId: string, agentId: string) {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(agentId)) throw new RemoteError("Agent ID 无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/agents/${encodeURIComponent(agentId)}/engine-configuration`,
      (value) => {
        if (
          !record(value) ||
          value.agentId !== agentId ||
          !(value.configurationId === null || uuid(value.configurationId))
        )
          throw new RemoteError("远端配置绑定格式无效。", 502);
        return value;
      },
    );
  }
  runtimeConversationTraces(hostId: string, instanceId: string, conversationId: string, query: TraceQuery = {}) {
    if (!isConversationTraceQuery({ conversationId, ...query })) throw new RemoteError("轨迹读取参数无效。", 400);
    const params = new URLSearchParams(
      Object.entries(query)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, String(value)]),
    );
    return this.readRuntime(
      hostId,
      instanceId,
      `/conversations/${encodeURIComponent(conversationId)}/traces?${params}`,
      (value, session) => {
        if (
          !isTracePage(value) ||
          value.conversationId !== conversationId ||
          value.executionId !== query.executionId ||
          value.after !== (query.after ?? 0) ||
          (query.through !== undefined && value.snapshotSequence !== query.through) ||
          (value.context !== undefined && value.context.attempt !== query.contextAttempt)
        )
          throw new RemoteError("远端轨迹响应无效。", 502);
        const items = value.items.map(({ sequence, item }) => {
          const { firstObservedAt, observedAt, truncatedFields, conversationId, agentId, ...observation } = item;
          const safe = normalizeTrace(
            { ...observation, eventId: "remote-read" },
            { conversationId, agentId },
            (text) =>
              redact(text, [...session.secrets, ...(session.password ? [session.password] : [])], "text") as string,
          );
          return {
            sequence,
            item: {
              ...safe,
              firstObservedAt,
              observedAt,
              truncatedFields: [...new Set([...truncatedFields, ...safe.truncatedFields])],
            },
          };
        });
        const secrets = [...session.secrets, ...(session.password ? [session.password] : [])];
        const original = value.context;
        const tools = original?.tools?.filter(
          ({ name, server }) =>
            redact(name, secrets, "text") === name &&
            (server === undefined || redact(server, secrets, "text") === server),
        );
        const preview = original?.baseInstructions;
        const redacted = preview && safeTraceDisplay(redact(preview.text, secrets, "text") as string);
        const text = redacted === undefined ? undefined : tracePrefix(redacted, traceBaseInstructionLimit);
        const redactText = (value: string) => redact(value, secrets, "text") as string;
        const attemptInfo = original?.attemptInfo;
        const verifiedSkills = original?.verifiedSkills?.filter(
          (name) => redactText(name) === name && safeTraceDisplay(name) === name,
        );
        const context = original && {
          ...original,
          ...(attemptInfo
            ? {
                attemptInfo: {
                  ...attemptInfo,
                  cwd: tracePrefix(safeTraceDisplay(redactText(attemptInfo.cwd)), 4096),
                  ...(attemptInfo.knowledge
                    ? {
                        knowledge: traceMaterial(
                          attemptInfo.knowledge.text,
                          redactText,
                          attemptInfo.knowledge.truncated,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
          ...(original.prompt
            ? { prompt: traceMaterial(original.prompt.text, redactText, original.prompt.truncated) }
            : {}),
          ...(original.background
            ? { background: traceMaterial(original.background.text, redactText, original.background.truncated) }
            : {}),
          ...(verifiedSkills ? { verifiedSkills } : {}),
          ...(tools ? { tools } : {}),
          limited:
            original.limited ||
            original.tools?.length !== tools?.length ||
            original.verifiedSkills?.length !== verifiedSkills?.length,
          ...(preview && text !== undefined
            ? { baseInstructions: { text, truncated: preview.truncated || text !== redacted } }
            : {}),
        };
        const activity = value.activity?.map((event) =>
          event.kind === "request" && event.summary !== undefined
            ? { ...event, summary: tracePrefix(traceMaterial(event.summary, redactText).text, 4096) }
            : event,
        );
        const result = { ...value, items, ...(activity ? { activity } : {}), ...(context ? { context } : {}) };
        if (!isTracePage(result)) throw new RemoteError("远端轨迹响应超限。", 502);
        return result;
      },
      "GET",
      undefined,
      "file",
    );
  }
  runtimeExecution(hostId: string, instanceId: string, executionId: string) {
    if (!/^[-_A-Za-z0-9]{1,100}$/.test(executionId)) throw new RemoteError("执行 ID 无效。", 400);
    return this.readRuntime(hostId, instanceId, `/executions/${encodeURIComponent(executionId)}`, (value) => {
      if (!validNativeResult("reconcileExecution", executionId, value))
        throw new RemoteError("远端执行状态格式无效。", 502);
      return value;
    });
  }
  searchFirstConversationPaths(
    hostId: string,
    instanceId: string,
    selectionId: string,
    query: Record<string, unknown>,
  ) {
    const cwd = this.selectedGroupDirectory(hostId, instanceId, selectionId);
    const input = { ...query, cwd };
    if (!validFirstConversationPathSearch(input)) throw new RemoteError("首消息的路径搜索参数无效。", 400);
    return this.readRuntime(
      hostId,
      instanceId,
      `/conversation-start-paths?${new URLSearchParams({ ...input })}`,
      (value) => {
        this.selectedGroupDirectory(hostId, instanceId, selectionId);
        const result = workspaceReply("paths", value, input.conversationId, {});
        if (result.scope.cwd !== cwd) throw new RemoteError("远端目录响应不匹配。", 502);
        return result;
      },
      "GET",
      undefined,
      "file",
    );
  }
  selectedGroupDirectory(hostId: string, instanceId: string, selectionId: string): string {
    const session = this.connectedSession(hostId, instanceId),
      selected = this.selections.get(selectionId);
    if (
      !selected ||
      selected.hostId !== hostId ||
      selected.instanceId !== instanceId ||
      selected.generation !== session.generation ||
      selected.purpose !== "cwd" ||
      selected.expiresAt <= this.now()
    )
      throw new RemoteError("远端目录选择已失效。", 409);
    return selected.path;
  }
  groupBinding(
    hostId: string,
    instanceId: string,
    bindingId: string,
    coordinatorId: string,
  ): Promise<GroupWorkerBinding & { supportsGroupMentionAll?: true; supportsGroupAttachments?: true }> {
    return this.readRuntime(
      hostId,
      instanceId,
      `/group-workers/bindings/${encodeURIComponent(bindingId)}?${new URLSearchParams({ coordinatorId })}`,
      (value) => {
        if (
          !validNativeResult("createGroupBinding", bindingId, value) ||
          !record(value) ||
          value.coordinatorId !== coordinatorId
        )
          throw new RemoteError("远端群绑定回执无效。", 502);
        return value as unknown as GroupWorkerBinding & {
          supportsGroupMentionAll?: true;
          supportsGroupAttachments?: true;
        };
      },
    );
  }
  groupDelivery(
    hostId: string,
    instanceId: string,
    bindingId: string,
    deliveryId: string,
    coordinatorId: string,
  ): Promise<GroupWorkerDelivery> {
    return this.readRuntime(
      hostId,
      instanceId,
      `/group-workers/bindings/${encodeURIComponent(bindingId)}/deliveries/${encodeURIComponent(deliveryId)}?${new URLSearchParams({ coordinatorId })}`,
      (value) => {
        if (
          !validNativeResult("deliverGroup", deliveryId, value) ||
          !record(value) ||
          value.bindingId !== bindingId ||
          value.coordinatorId !== coordinatorId
        )
          throw new RemoteError("远端群投递回执无效。", 502);
        return value as unknown as GroupWorkerDelivery;
      },
    );
  }
  groupPathSearch(remote: NonNullable<GroupMember["remote"]>, conversationId: string, query: string) {
    const route = `/group-workers/bindings/${encodeURIComponent(remote.bindingId)}/path-search?${new URLSearchParams({ coordinatorId: remote.coordinatorId })}`;
    return this.readRuntime(
      remote.hostId,
      remote.instanceId!,
      route,
      (value) => workspaceReply("paths", value, conversationId, { query }),
      "POST",
      { query },
      "file",
    );
  }
  groupPathReference(
    remote: NonNullable<GroupMember["remote"]>,
    reference: GroupPathReference,
  ): Promise<GroupExecutionPath> {
    const { sourceConversationId, scopeId, path, kind } = reference;
    const body = { sourceConversationId, scopeId, path, kind };
    const route = `/group-workers/bindings/${encodeURIComponent(remote.bindingId)}/path-reference?${new URLSearchParams({ coordinatorId: remote.coordinatorId })}`;
    return this.readRuntime(
      remote.hostId,
      remote.instanceId!,
      route,
      (value) => {
        if (
          !record(value) ||
          value.kind !== body.kind ||
          typeof value.path !== "string" ||
          value.path.length > 8192 ||
          !/^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(value.path)
        )
          throw new RemoteError("Worker 返回的路径引用无效。", 502);
        return { kind: body.kind, path: value.path };
      },
      "POST",
      body,
      "file",
    );
  }
  groupSteering(
    hostId: string,
    instanceId: string,
    bindingId: string,
    coordinatorId: string,
    intent: GroupSteering,
    send = false,
  ): Promise<StoredSteering | undefined> {
    const route = `/group-workers/bindings/${encodeURIComponent(bindingId)}/deliveries/${encodeURIComponent(intent.deliveryId)}/steering`;
    const suffix = send ? "" : `/${encodeURIComponent(intent.id)}`;
    return this.readRuntime(
      hostId,
      instanceId,
      `${route}${suffix}?${new URLSearchParams({ coordinatorId })}`,
      (value) => {
        const receipt = send ? value : record(value) ? value.receipt : undefined;
        if (!send && receipt === null) return undefined;
        if (
          !record(receipt) ||
          !["sending", "accepted", "rejected", "unknown"].includes(receipt.state as string) ||
          !sameGroupSteering(intent, receipt as unknown as StoredSteering)
        )
          throw new RemoteError("原群插话回执身份不匹配，请核对。", 502);
        return receipt as unknown as StoredSteering;
      },
      send ? "POST" : "GET",
      send ? nativeGroupSteering(intent) : undefined,
    );
  }
  private async readGroupAttachmentRuntime<T>(
    hostId: string,
    instanceId: string,
    path: string,
    read: (value: unknown) => T,
    method: "GET" | "POST" | "DELETE",
    body?: unknown,
    content: "output" | "file" = "output",
  ) {
    const session = this.connectedSession(hostId, instanceId);
    for (;;) {
      if (this.sessions.get(hostId) !== session) throw new RemoteError("原附件设备连接已变化。", 409);
      const busy = this.tasks.get(hostId);
      if (!busy) return this.readRuntime(hostId, instanceId, path, read, method, body, content);
      await busy.catch(() => {});
    }
  }
  async *groupAttachmentSource(
    remote: NonNullable<import("@cwb/runtime-core").GroupMember["remote"]>,
    reference: import("@cwb/runtime-core").GroupPathReference,
  ): AsyncGenerator<AttachmentFrame> {
    const route = `/group-workers/bindings/${encodeURIComponent(remote.bindingId)}/attachment-sources`;
    const query = new URLSearchParams({ coordinatorId: remote.coordinatorId });
    const instanceId = remote.instanceId;
    if (!instanceId) throw new RemoteError("原附件设备未连接。", 409);
    const transferId = await this.readGroupAttachmentRuntime(
      remote.hostId,
      instanceId,
      `${route}?${query}`,
      (value) => {
        if (!record(value) || typeof value.id !== "string" || !/^[a-f0-9-]{36}$/.test(value.id))
          throw new RemoteError("原附件的读回身份无效。", 502);
        return value.id;
      },
      "POST",
      {
        scopeId: reference.scopeId,
        path: reference.path,
        kind: reference.kind,
        ...(reference.sourceConversationId ? { sourceConversationId: reference.sourceConversationId } : {}),
      },
    );
    const target = `${route}/${encodeURIComponent(transferId)}?${query}`;
    try {
      for (;;) {
        // Each request reads one bounded frame. A lost response abandons the transfer.
        const frame = await this.readGroupAttachmentRuntime(
          remote.hostId,
          instanceId,
          target,
          (value) => {
            if (!record(value) || !(value.frame === null || validAttachmentFrame(value.frame)))
              throw new RemoteError("原附件的传输帧无效。", 502);
            return value.frame;
          },
          "GET",
          undefined,
          "file",
        );
        if (!frame) break;
        yield frame;
      }
    } finally {
      await this.readGroupAttachmentRuntime(remote.hostId, instanceId, target, (value) => value, "DELETE").catch(
        () => {},
      );
    }
  }
  groupAttachmentResult(
    remote: NonNullable<import("@cwb/runtime-core").GroupMember["remote"]>,
    requestId: string,
    input: { attachmentId: string; frame: AttachmentFrame; sequence: number } | { state: "complete" | "unavailable" },
  ) {
    const route = `/group-workers/bindings/${encodeURIComponent(remote.bindingId)}/attachment-fetches/${encodeURIComponent(requestId)}/result?${new URLSearchParams({ coordinatorId: remote.coordinatorId })}`;
    return this.readGroupAttachmentRuntime(
      remote.hostId,
      remote.instanceId!,
      route,
      (value) => {
        if (!record(value) || value.received !== true) throw new RemoteError("取回尝试已结束。", 409);
        return true;
      },
      "POST",
      input,
    );
  }
  groupOutbox(hostId: string, instanceId: string, bindingId: string, coordinatorId: string): Promise<GroupOutboxPage> {
    return this.readRuntime(
      hostId,
      instanceId,
      `/group-workers/bindings/${encodeURIComponent(bindingId)}/outbox?${new URLSearchParams({ coordinatorId })}`,
      (value) => groupOutboxReply(value, bindingId),
    );
  }
  resolveGroupHistory(
    hostId: string,
    instanceId: string,
    bindingId: string,
    coordinatorId: string,
    requestId: string,
    result: GroupHistoryResponse,
  ) {
    return this.readRuntime(
      hostId,
      instanceId,
      `/group-workers/bindings/${encodeURIComponent(bindingId)}/history/${encodeURIComponent(requestId)}/result?${new URLSearchParams({ coordinatorId })}`,
      (value) => {
        if (!record(value) || typeof value.received !== "boolean") throw new RemoteError("远端群历史回执无效。", 502);
        return value.received;
      },
      "POST",
      result,
    );
  }
  acknowledgeGroupOutbox(
    hostId: string,
    instanceId: string,
    bindingId: string,
    coordinatorId: string,
    outboxId: string,
    publication?: GroupPublication,
  ): Promise<GroupOutboxEntry> {
    return this.readRuntime(
      hostId,
      instanceId,
      `/group-workers/bindings/${encodeURIComponent(bindingId)}/outbox/${encodeURIComponent(outboxId)}/ack?${new URLSearchParams({ coordinatorId })}`,
      (value) => {
        if (
          !record(value) ||
          value.id !== outboxId ||
          value.bindingId !== bindingId ||
          value.coordinatorId !== coordinatorId ||
          value.acknowledged !== true ||
          (publication &&
            (!isGroupPublication(value.publication) ||
              value.publication.state !== publication.state ||
              (publication.state === "rejected" &&
                value.publication.state === "rejected" &&
                value.publication.reason !== publication.reason)))
        )
          throw new RemoteError("远端群工具确认格式无效。", 502);
        return value as unknown as GroupOutboxEntry;
      },
      "POST",
      publication,
    );
  }
  runtimeOperations(hostId: string, instanceId?: string) {
    if (instanceId !== undefined && !uuid(instanceId)) throw new RemoteError("实例 ID 无效。", 400);
    return this.store.runtimeOperations(hostId, instanceId);
  }
  async mutateRuntime(
    hostId: string,
    instanceId: string,
    requestId: string,
    action: RemoteAction,
    input: unknown,
    parameter?: string,
    beforeDispatch?: () => void,
  ): Promise<RemoteMutationResult> {
    if (!uuid(instanceId) || !uuid(requestId)) throw new RemoteError("远端实例或请求 ID 无效。", 400);
    const shape = nativeAction(action, input, parameter),
      hash = requestHash({ action, parameter: parameter ?? null, input }),
      intent = {
        requestId,
        hostId,
        instanceId,
        action,
        target: shape.target,
        requestHash: hash,
        ...(action === "confirmMcpImport"
          ? {
              mcpImport: {
                source: (input as { source: NativeMcpSource }).source,
                previewId: (input as { previewId: string }).previewId,
              },
            }
          : {}),
        ...(action === "runCronPlan"
          ? {
              cronManual: {
                planId: shape.target,
                manualRequestId: (input as { manualRequestId: string }).manualRequestId,
              },
            }
          : {}),
        ...(action === "confirmEngineImport"
          ? {
              engineImport: {
                engine: (input as { engine: "codex" | "claude" }).engine,
                previewId: (input as { previewId: string }).previewId,
              },
            }
          : action === "confirmEngineAuthImport"
            ? {
                engineImport: {
                  engine: "codex" as const,
                  previewId: (input as { previewId: string }).previewId,
                  configurationId: parameter!,
                },
              }
            : {}),
      };
    if (this.store.runtimeOperation(requestId)) {
      const { operation } = this.store.beginRuntime(intent);
      return { operation, state: this.state(hostId) };
    }
    this.assertOpen();
    const session = this.connectedSession(hostId, instanceId),
      secrets = [...session.secrets];
    return this.run(hostId, false, async () => {
      this.assertOpen();
      if (this.sessions.get(hostId) !== session) throw new RemoteError("连接已变化，请重新核对。", 409);
      const native = nativeAction(action, input, parameter, (selectionId, purpose = "cwd") => {
        const selected = this.selections.get(selectionId);
        if (
          !selected ||
          selected.hostId !== hostId ||
          selected.instanceId !== instanceId ||
          selected.generation !== session.generation ||
          selected.purpose !== purpose ||
          selected.expiresAt <= this.now()
        )
          throw new RemoteError("目录选择已失效或属于其他设备，请重新选择。", 409);
        return selected.path;
      });
      if (action === "confirmEngineImport" || action === "confirmEngineAuthImport") {
        const v = input as Record<string, unknown>;
        this.engineCapabilities.authorize(
          v.previewId,
          { hostId, instanceId, generation: session.generation },
          action === "confirmEngineAuthImport" ? "codex" : (v.engine as "codex" | "claude"),
          action === "confirmEngineAuthImport" ? parameter : undefined,
        );
      }
      if (action === "confirmMcpImport")
        this.engineCapabilities.authorizeMcp(
          (input as { previewId: string }).previewId,
          { hostId, instanceId, generation: session.generation },
          (input as { source: NativeMcpSource }).source,
        );
      const projectAction = action === "createProject" || action === "updateProject";
      if (projectAction) native.body = { ...native.body, requestId };
      const nativeRequestHash = ["startConversation", "saveExecutionPreferences"].includes(action)
        ? requestHash(native.body)
        : action === "createProject"
          ? projectCreateRequestHash(native.body as unknown as CreateProjectInput)
          : action === "updateProject"
            ? projectUpdateRequestHash(native.target, native.body as unknown as UpdateProjectInput)
            : undefined;
      if (["startConversation", "saveExecutionPreferences"].includes(action) && native.target !== requestId)
        throw new RemoteError("首消息请求身份不一致。", 400);
      beforeDispatch?.();
      const { operation, fresh } = this.store.beginRuntime({
        ...intent,
        ...(nativeRequestHash ? { nativeRequestHash } : {}),
      });
      if (!fresh) return { operation, state: this.state(hostId) };
      try {
        const result = await this.requestRemote(session, instanceId, native.path, native.method ?? "POST", native.body);
        if (!result.response.ok) {
          if (record(result.value) && result.value.code === "INSTANCE_MISMATCH") {
            session.instanceBound = false;
            this.setState(hostId, {
              phase: "unknown",
              runtime: session.runtime,
              error: "远端实例已变化，请重新连接核对。",
            });
          }
          const known = result.response.status >= 400 && result.response.status < 500;
          const occupied =
            action === "knowledgeHistory" &&
            result.response.status === 409 &&
            record(result.value) &&
            result.value.code === "KNOWLEDGE_PATH_OCCUPIED";
          return {
            operation: this.store.finishRuntime(
              requestId,
              known ? "rejected" : "unknown",
              occupied
                ? "目标路径已占用，请另选路径。"
                : known
                  ? "远端请求被明确拒绝，请核对目标与输入。"
                  : "远端请求结果未确认，请读取状态核对；不会自动重发。",
              undefined,
              ([
                "startConversation",
                "saveExecutionPreferences",
                "renameConversation",
                "moveConversationProject",
                "saveWorkbenchPreferences",
              ].includes(action) ||
                projectAction ||
                libraryActions.has(action) ||
                engineActions.has(action) ||
                cronActions.has(action)) &&
                known
                ? result.response.status
                : undefined,
            ),
            state: this.state(hostId),
          };
        }
        if (
          !cronActions.has(action) &&
          !libraryActions.has(action) &&
          !engineActions.has(action) &&
          !validNativeResult(action, native.target, result.value)
        )
          throw new RemoteError("远端动作回执格式无效。", 502);
        if (
          projectAction &&
          (!projectMutationReply(result.value) ||
            result.value.requestId !== requestId ||
            result.value.requestHash !== nativeRequestHash)
        )
          throw new RemoteError("项目回执与原始映射意图不一致。", 502);
        if (
          action === "startConversation" &&
          (!conversationStartReply(result.value, requestId) || requestHash(result.value.intent) !== nativeRequestHash)
        )
          throw new RemoteError("首消息回执与原意图不一致。", 502);
        if (
          action === "saveExecutionPreferences" &&
          (!isExecutionPreferencesReceipt(result.value) ||
            result.value.intent.id !== requestId ||
            requestHash(result.value.intent) !== nativeRequestHash)
        )
          throw new RemoteError("设置回执与原意图不一致。", 502);
        if (
          action === "moveConversationProject" &&
          (!record(result.value) ||
            (result.value.projectId ?? null) !== native.body?.projectId ||
            result.value.projectRevision !== (native.body?.expectedRevision as number) + 1)
        )
          throw new RemoteError("会话项目回执与原意图不一致。", 502);
        if (
          action === "renameConversation" &&
          (!record(result.value) ||
            result.value.title !== native.body?.title ||
            result.value.titleRevision !== (native.body?.expectedRevision as number) + 1 ||
            result.value.titleSource !== "manual")
        )
          throw new RemoteError("标题回执与原意图不一致。", 502);
        if (
          action === "saveWorkbenchPreferences" &&
          (!record(result.value) ||
            result.value.revision !== (native.body?.expectedRevision as number) + 1 ||
            result.value.defaultAgentId !== native.body?.defaultAgentId ||
            result.value.defaultCwd !== native.body?.defaultCwd ||
            result.value.onboardingHandled !== native.body?.onboardingHandled)
        )
          throw new RemoteError("默认设置回执与原意图不一致。", 502);
        const value = (
            cronActions.has(action)
              ? cronActionResult(action, native.target, result.value)
              : engineActions.has(action)
                ? engineActionResult(action, native.target, input, result.value)
                : libraryActions.has(action)
                  ? libraryResult(action, native.target, result.value, input)
                  : projectRemoteConversationResult(action, result.value as Record<string, unknown>)
          ) as Record<string, unknown>,
          state =
            action === "steerMessage"
              ? value.state === "accepted"
                ? "accepted"
                : value.state === "rejected"
                  ? "rejected"
                  : "unknown"
              : "accepted";
        return {
          operation: this.store.finishRuntime(
            requestId,
            state,
            state === "accepted"
              ? undefined
              : state === "rejected"
                ? "原生引擎明确未追加这条插话。"
                : "原生插话结果未确认，请读取状态核对。",
            resultRef(value),
          ),
          result:
            action === "saveExecutionPreferences" ||
            libraryActions.has(action) ||
            engineActions.has(action) ||
            cronActions.has(action)
              ? value
              : action === "startConversation" ||
                  action === "renameConversation" ||
                  action === "moveConversationProject" ||
                  action === "sendMessage"
                ? redactConversationPayload(value, [...secrets, ...(session.password ? [session.password] : [])])
                : redact(value, secrets),
          state: this.state(hostId),
        };
      } catch {
        return {
          operation: this.store.finishRuntime(requestId, "unknown", "远端请求结果未确认，请只读核对；不会自动重发。"),
          state: this.state(hostId),
        };
      }
    });
  }

  /** Explicit offline exit: persist unresolved facts before abandoning transport, never call them stopped. */
  async detachForExit() {
    if (this.detaching) throw new RemoteError("远端连接正在断开退出。", 409);
    this.detaching = true;
    this.sealed = true;
    try {
      await Promise.allSettled([...this.tasks.values()]);
      this.store.recordReviews(
        [...this.owned].map(([hostId, value]) => ({
          hostId,
          ...(value.runtime ? { instanceId: value.runtime.instanceId } : {}),
          unconfirmedStart: value.unconfirmedStart,
          needsReview: true,
          reason: "offline-exit",
          cronPause: "unconfirmed",
          recordedAt: new Date().toISOString(),
        })),
      );
      for (const [id, session] of this.sessions) {
        session.unsubscribe();
        this.clearSelections(id, session.generation);
        session.token = undefined;
        session.password = undefined;
        session.secrets = [];
        session.ssh?.destroyTransport();
        this.sessions.delete(id);
        this.setState(id, {
          phase: "unknown",
          runtime: session.runtime,
          error: "已按确认仅断开退出；远端执行及最新暂停状态需要重新连接核对。",
        });
      }
      this.owned.clear();
    } catch (error) {
      this.detaching = false;
      throw error;
    }
  }
  /** Seal synchronously, await all in-flight receipts, then stop every still-owned target strictly. */
  async sealAndStop() {
    this.sealed = true;
    await Promise.allSettled([...this.tasks.values()]);
    const failures: unknown[] = [];
    for (const [id, owned] of this.owned) {
      if (owned.unconfirmedStart || !owned.runtime || !this.sessions.has(id)) {
        failures.push(new Error("Owned remote needs explicit reconnection/instance review"));
        continue;
      }
      try {
        const result = await this.lifecycle(id, "stop", {
          operationId: randomUUID(),
          expectedRevision: this.store.host(id).revision,
          instanceId: owned.runtime.instanceId,
        });
        if (result.operation.state !== "accepted") throw new Error("Remote stop was not confirmed");
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) throw new RemoteError("仍有远端服务未确认停止；请核对并显式停止后重试退出。", 503);
    for (const id of this.sessions.keys()) await this.closeSession(id);
    this.sshPasswords.clear();
  }
}
