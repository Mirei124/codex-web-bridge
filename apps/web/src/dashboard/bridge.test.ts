import { afterEach, it, expect, vi } from "vitest";
import { DashboardTransport } from "./bridge";
class Source extends EventTarget {
  static all: Source[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    super();
    Source.all.push(this);
  }
  close() {
    this.closed = true;
  }
  send(type: string, value: unknown) {
    this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(value) }));
  }
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  Source.all = [];
});
const setup = () => {
  vi.stubGlobal("EventSource", Source);
  const expired = vi.fn(),
    transport = new DashboardTransport("csrf_private_ephemeral_123456789012345", expired);
  return { expired, transport };
};
it("does not retry unknown writes and keeps login active after an unconfirmed logout", async () => {
  const { transport, expired } = setup();
  try {
    const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(Error("ACK lost"));
    const result = await transport.wire.sendMessage({ id: "e", conversationId: "c", input: "once" });
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("statusCode");
    expect(fetcher).toHaveBeenCalledOnce();
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ message: "failed" }), { status: 503 }));
    expect((await transport.wire.requestQuit()).ok).toBe(false);
    expect(expired).not.toHaveBeenCalled();
    const init = fetcher.mock.calls[1]![1]!;
    expect(init.headers).not.toHaveProperty("Content-Type");
    expect(init.body).toBeUndefined();
  } finally {
    transport.close();
  }
});
it("uses the last runtime cursor for read-only reconnect and ends an expired session", async () => {
  vi.useFakeTimers();
  const { transport, expired } = setup();
  try {
    const runtime = vi.fn();
    transport.wire.onRuntimeEvent(runtime);
    const source = Source.all[0]!;
    source.send("runtime", { sequence: 4, event: { type: "agent.created", agent: { id: "a" } } });
    expect(runtime).toHaveBeenCalledOnce();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ csrfToken: "x" }), { status: 200 }));
    source.onerror!();
    await vi.advanceTimersByTimeAsync(501);
    expect(Source.all[1]!.url).toBe("/api/events?after=4");
    expect(source.closed).toBe(true);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(JSON.stringify({ message: "expired" }), { status: 401 }));
    Source.all[1]!.onerror!();
    await vi.advanceTimersByTimeAsync(1);
    expect(expired).toHaveBeenCalledOnce();
    expect(Source.all[1]!.closed).toBe(true);
  } finally {
    transport.close();
  }
});
it("re-reads only a snapshot whose response predates an overflow reset, preserving newer state", async () => {
  const { transport } = setup();
  let release: (response: Response) => void = () => {};
  try {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, value: { sequence: 10 } })));
    transport.wire.onState(vi.fn());
    const pending = transport.wire.snapshot();
    Source.all[0]!.send("reset", { sequence: 10, reason: "snapshot-required" });
    release(new Response(JSON.stringify({ ok: true, value: { sequence: 0 } })));
    expect(await pending).toEqual({ ok: true, value: { sequence: 10 } });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([, init]) => JSON.parse(init!.body as string).operation === "snapshot")).toBe(
      true,
    );
  } finally {
    transport.close();
  }
});
it("uses the scoped creation RPC for initial Agent documents and the ordinary read-only RPC for the receipt", async () => {
  const { transport } = setup();
  try {
    const fetcher = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(JSON.stringify({ ok: true, value: { state: "not_found" } })));
    const input = {
      id: "request",
      agentId: "agent",
      engine: "codex" as const,
      name: "Agent",
      configurationId: null,
      setDefault: false,
      initialPrompt: "draft",
    };
    await transport.wire.setupAgent(input);
    await transport.wire.agentSetupReceipt(input.id);
    const [creation, receipt] = fetcher.mock.calls;
    expect(creation?.[0]).toBe("/api/rpc/setup-agent");
    expect(JSON.parse(creation?.[1]?.body as string)).toEqual({ operation: "setup-agent", input });
    expect(receipt?.[0]).toBe("/api/rpc");
    expect(JSON.parse(receipt?.[1]?.body as string)).toEqual({ operation: "agent-setup-receipt", input: input.id });
  } finally {
    transport.close();
  }
});

it("reports catalog transport failures as read failures and preserves unknown write semantics", async () => {
  const { transport, expired } = setup();
  try {
    const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("connection lost"));
    expect(await transport.wire.engineConfigurations()).toEqual({
      ok: false,
      message: "无法完成读取，请检查连接并重试。",
    });
    expect(await transport.wire.workbenchPreferences()).toEqual({
      ok: false,
      message: "无法完成读取，请检查连接并重试。",
    });
    expect(await transport.wire.sendMessage({ id: "e", conversationId: "c", input: "once" })).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(expired).not.toHaveBeenCalled();
  } finally {
    transport.close();
  }
});

it("classifies only project reads as retryable reads and retains the original write and login semantics", async () => {
  const { transport, expired } = setup();
  const target = { hostId: "worker", instanceId: "instance" };
  const reads = [
    () => transport.wire.projects(),
    () => transport.wire.project("p"),
    () => transport.wire.projectOperation("request"),
    () => transport.wire.remoteProjects(target),
    () => transport.wire.remoteProject({ ...target, projectId: "p" }),
    () => transport.wire.remoteProjectOperation({ ...target, requestId: "request" }),
  ];
  try {
    const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("connection lost"));
    for (const read of reads) {
      expect(await read()).toEqual({ ok: false, message: "无法完成读取，请检查连接并重试。" });
    }
    expect(fetcher).toHaveBeenCalledTimes(reads.length);
    expect(
      await transport.wire.createProject({ requestId: "request", id: "p", name: "Project", cwd: "/work" }),
    ).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    expect(
      await transport.wire.updateRemoteProject({
        ...target,
        requestId: "request",
        projectId: "p",
        patch: { expectedRevision: 1, name: "Edited" },
      }),
    ).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    expect(fetcher).toHaveBeenCalledTimes(reads.length + 2);
    expect(expired).not.toHaveBeenCalled();

    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, value: [] })));
    expect(await transport.wire.projects()).toEqual({ ok: true, value: [] });
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, value: [] })));
    expect(await transport.wire.remoteProjects(target)).toEqual({ ok: true, value: [] });
    expect(fetcher).toHaveBeenCalledTimes(reads.length + 4);

    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ message: "expired" }), { status: 401 }));
    expect(await transport.wire.remoteProjects(target)).toEqual({
      ok: false,
      statusCode: 401,
      message: "登录已过期，请重新登录。",
    });
    expect(expired).toHaveBeenCalledOnce();
  } finally {
    transport.close();
  }
});

it("classifies main and Worker workspace and knowledge reads while preserving mixed history mutations", async () => {
  const { transport, expired } = setup();
  const remote = { hostId: "worker", instanceId: "instance" };
  const key = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const reads = [undefined, remote].flatMap((remote) => {
    const target = { conversationId: "c", remote };
    const scoped = { ...target, scopeId: "scope" };
    return [
      () => transport.wire.workspaceScope(target),
      () => transport.wire.workspaceEvents({ ...scoped, after: 0 }),
      () => transport.wire.workspaceTree(scoped),
      () => transport.wire.workspaceSearchPaths({ ...scoped, query: "text" }),
      () => transport.wire.workspaceFile({ ...scoped, path: "file.md" }),
      () => transport.wire.workspaceGitStatus(scoped),
      () => transport.wire.workspaceGitHistory(scoped),
      () => transport.wire.workspaceGitCommit({ ...scoped, commit: "a".repeat(40) }),
      () => transport.wire.workspaceGitDiff({ ...scoped, path: "file.md", kind: "working" }),
    ];
  });
  const knowledgeReads = [
    () => transport.wire.state(),
    () => transport.wire.snapshot(),
    () => transport.wire.remoteSnapshot(remote),
    () => transport.wire.knowledgeList(),
    () => transport.wire.knowledgeDocument(key),
    () => transport.wire.knowledgeHistory({ action: "history", key }),
    () => transport.wire.knowledgeHistory({ action: "version", key, version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }),
    () => transport.wire.knowledgeHistory({ action: "trash" }),
    () => transport.wire.remoteKnowledgeList(remote),
    () => transport.wire.remoteKnowledgeDocument({ ...remote, documentId: key }),
    () => transport.wire.remoteKnowledgeHistory({ ...remote, command: { action: "history", key } }),
    () =>
      transport.wire.remoteKnowledgeHistory({
        ...remote,
        command: { action: "version", key, version: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
      }),
    () => transport.wire.remoteKnowledgeHistory({ ...remote, command: { action: "trash" } }),
  ];
  const mutation = { action: "delete" as const, key, expectedVersion: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  try {
    const fetcher = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("connection lost"));
    for (const read of [...reads, ...knowledgeReads])
      expect(await read()).toEqual({ ok: false, message: "无法完成读取，请检查连接并重试。" });
    expect(await transport.wire.knowledgeHistory(mutation)).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    expect(
      await transport.wire.mutateRemoteKnowledgeHistory({ ...remote, requestId: "request", command: mutation }),
    ).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    expect(fetcher).toHaveBeenCalledTimes(reads.length + knowledgeReads.length + 2);
    expect(expired).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, value: [] })));
    expect(await transport.wire.remoteKnowledgeList(remote)).toEqual({ ok: true, value: [] });
    fetcher.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    expect(await transport.wire.knowledgeList()).toEqual({ ok: false, message: "无法完成读取，请检查连接并重试。" });
    fetcher.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    expect(await transport.wire.knowledgeHistory(mutation)).toEqual({
      ok: false,
      message: "原操作结果未知，请只读核对；不会自动重发。",
    });
    fetcher.mockResolvedValueOnce(new Response("conflict", { status: 409 }));
    expect(await transport.wire.knowledgeHistory(mutation)).toEqual({
      ok: false,
      statusCode: 409,
      message: "Dashboard 请求未完成，请核对状态。",
    });
    fetcher.mockResolvedValueOnce(new Response("expired", { status: 401 }));
    expect(await transport.wire.remoteKnowledgeDocument({ ...remote, documentId: key })).toEqual({
      ok: false,
      statusCode: 401,
      message: "登录已过期，请重新登录。",
    });
    expect(expired).toHaveBeenCalledOnce();
  } finally {
    transport.close();
  }
});

it("uses confirmed explicit logout even if an in-flight read observes the invalidated session first", async () => {
  const { transport, expired } = setup();
  let reply!: (response: Response) => void;
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  try {
    transport.wire.onState(vi.fn());
    const quit = transport.wire.requestQuit();
    fetcher.mockResolvedValueOnce(new Response("", { status: 401 }));
    Source.all[0]!.onerror!();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(expired).not.toHaveBeenCalled();
    reply(new Response(JSON.stringify({ loggedOut: true })));
    expect(await quit).toEqual({ ok: true, value: undefined });
    expect(expired).toHaveBeenCalledExactlyOnceWith("logout");
  } finally {
    transport.close();
  }
});

it("ends an invalidated session when logout fails without confirmed acknowledgement", async () => {
  const { transport, expired } = setup();
  let reply!: (response: Response) => void;
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  try {
    const quit = transport.wire.requestQuit();
    fetcher.mockResolvedValueOnce(new Response("", { status: 401 }));
    await transport.wire.knowledgeList();
    expect(expired).not.toHaveBeenCalled();
    reply(new Response("unavailable", { status: 503 }));
    expect((await quit).ok).toBe(false);
    expect(expired).toHaveBeenCalledExactlyOnceWith("expired");
  } finally {
    transport.close();
  }
});
