import { expect, it, vi } from "vitest";
import type { BrowserSnapshot } from "@cwb/runtime-core";
import { makeBridge, deferred } from "../../test-bridge";
import { BrowserClient } from "./client";
const geometry = () => ({ viewport: { width: 1000, height: 800 }, rect: { x: 246, y: 224, width: 754, height: 576 } });
function fixture(phase: "leased" | "human" | "fenced" = "leased") {
  const { bridge } = makeBridge();
  let page: BrowserSnapshot = {
    available: true,
    state: {
      agentId: "a",
      revision: 2,
      phase,
      takeoverId: phase !== "leased" ? "takeover" : undefined,
      owner: { leaseId: "lease", executionId: "execution", conversationId: "conversation", attempt: 1 },
    },
  };
  bridge.browserPages.mockImplementation(async () => [page]);
  bridge.browserPage.mockImplementation(async () => page);
  bridge.browserPageMetadata.mockImplementation(async (agentId) => ({
    agentId,
    hasPage: true,
    title: "Fixture",
    url: "https://example.com/",
    canGoBack: true,
    canGoForward: false,
  }));
  bridge.selectBrowserPanel.mockImplementation(async (input) => ({
    panelNonce: input.panelNonce,
    ticket: crypto.randomUUID(),
  }));
  bridge.layoutBrowserPanel.mockResolvedValue(true);
  bridge.cancelBrowserPanel.mockResolvedValue();
  const client = new BrowserClient(bridge);
  const enter = async () => {
    const nonce = client.enter("a", geometry);
    await vi.waitFor(() => expect(client.getSnapshot().visible).toBe(true));
    return nonce;
  };
  return {
    bridge,
    client,
    enter,
    setPage: (value: BrowserSnapshot) => {
      page = value;
    },
    page: () => page,
  };
}
it("ignores old panel cleanup and waits for cancellation ACK before replacement selection", async () => {
  const f = fixture(),
    old = await f.enter(),
    cancel = deferred<void>();
  f.bridge.cancelBrowserPanel.mockReturnValueOnce(cancel.promise);
  const next = f.client.enter("a", geometry);
  await f.client.refresh("a");
  expect(f.bridge.selectBrowserPanel).toHaveBeenCalledTimes(1);
  await f.client.leave(old);
  expect(f.bridge.cancelBrowserPanel).toHaveBeenCalledTimes(1);
  cancel.resolve();
  await vi.waitFor(() => expect(f.bridge.selectBrowserPanel).toHaveBeenCalledTimes(2));
  await f.client.leave(next);
  expect(f.client.hasPanel).toBe(false);
});
it("retains failed old nonce barriers and never presents a replacement until hidden is confirmed", async () => {
  const f = fixture();
  await f.enter();
  f.bridge.cancelBrowserPanel.mockRejectedValueOnce(Error("hide unknown"));
  f.client.enter("a", geometry);
  await vi.waitFor(() => expect(f.client.getSnapshot().error).toBe("hide unknown"));
  await f.client.refresh();
  expect(f.bridge.selectBrowserPanel).toHaveBeenCalledTimes(1);
  f.bridge.cancelBrowserPanel.mockRejectedValueOnce(Error("still unknown"));
  await expect(f.client.leave()).rejects.toThrow("still unknown");
  expect(f.client.hasPanel).toBe(true);
  await f.client.leave();
  expect(f.client.hasPanel).toBe(false);
});
it("retains unknown takeover identity and only reconciles that original action", async () => {
  const f = fixture();
  await f.enter();
  f.bridge.takeOverBrowser.mockRejectedValueOnce(Error("ack lost"));
  await f.client.takeOver("a");
  const intent = f.client.getSnapshot().intents.a!;
  expect(intent.kind).toBe("takeover");
  await f.client.takeOver("a");
  expect(f.bridge.takeOverBrowser).toHaveBeenCalledOnce();
  f.bridge.browserOperation.mockImplementation(async (id) => ({
    request: { id } as any,
    expectedRevision: 2,
    state: "unknown",
  }));
  f.bridge.reconcileBrowser.mockImplementation(async (input) => {
    expect(input.id).toBe((intent as any).input.id);
    return { ...f.page(), state: { ...f.page().state, phase: "human", takeoverId: (intent as any).input.id } };
  });
  await f.client.check("a");
  expect(f.client.getSnapshot().intents.a).toBeUndefined();
  expect(f.bridge.takeOverBrowser).toHaveBeenCalledOnce();
  await f.client.leave();
});
it("allows finishing a stopped fenced takeover and never submits continuation messages from the renderer", async () => {
  const f = fixture("fenced");
  f.setPage({
    ...f.page(),
    state: { ...f.page().state, stopProof: { hostInstanceId: "host", runtimeInstanceId: "runtime" } },
  });
  await f.client.refresh("a");
  f.bridge.finishBrowser.mockImplementation(async () => ({
    ...f.page(),
    continuation: { takeoverId: "takeover", state: "suppressed-cancelled" } as any,
  }));
  await f.client.finish("a");
  expect(f.bridge.finishBrowser).toHaveBeenCalledOnce();
  expect(f.client.getSnapshot().intents.a).toBeUndefined();
  expect(f.bridge.sendMessage).not.toHaveBeenCalled();
  expect(f.bridge.postGroupMessage).not.toHaveBeenCalled();
});
it("keeps unknown navigation for old-ticket inspect without replay and sends original draft takeover identity", async () => {
  const f = fixture("human");
  await f.enter();
  f.bridge.navigateBrowserPanel.mockResolvedValueOnce({ id: "unused", outcome: "unknown" });
  await f.client.navigate("a", { kind: "url", url: "https://example.com/new" }, { takeoverId: "older", revision: 1 });
  const request = f.bridge.navigateBrowserPanel.mock.calls[0]![0];
  expect(request).toMatchObject({ expectedTakeoverId: "older", expectedRevision: 1 });
  await f.client.navigate("a", { kind: "reload" });
  expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledOnce();
  f.bridge.inspectBrowserNavigation.mockResolvedValue({ id: request.id, outcome: "applied" });
  await f.client.check("a");
  expect(f.bridge.inspectBrowserNavigation).toHaveBeenCalledWith({
    id: request.id,
    ticket: request.ticket,
    panelNonce: request.panelNonce,
  });
  expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledOnce();
  expect(f.client.getSnapshot().navigations.a).toBeUndefined();
  await f.client.leave();
});
it("does not reconcile a known-applied prior grant just to inspect metadata", async () => {
  const f = fixture();
  f.setPage({ ...f.page(), operation: { request: { id: "grant" } as any, expectedRevision: 1, state: "applied" } });
  f.bridge.browserOperation.mockResolvedValue(f.page().operation!);
  await f.client.check("a");
  expect(f.bridge.reconcileBrowser).not.toHaveBeenCalled();
});

it("clears another Agent's notices and ignores late feedback after switching", async () => {
  const f = fixture();
  await f.enter();
  const pending = deferred<BrowserSnapshot>();
  f.bridge.takeOverBrowser.mockReturnValueOnce(pending.promise);
  const taking = f.client.takeOver("a");
  f.client.enter("b", geometry);
  await vi.waitFor(() => expect(f.client.getSnapshot().selected).toBe("b"));
  pending.resolve({
    ...f.page(),
    state: { ...f.page().state, phase: "human", takeoverId: f.bridge.takeOverBrowser.mock.calls[0]![0].id },
  });
  await taking;
  expect(f.client.getSnapshot().notice).toBeUndefined();
  expect(f.client.getSnapshot().error).toBeUndefined();
  await f.client.leave();
});

it("clears source-specific feedback when the same Agent starts another lease", async () => {
  const f = fixture();
  await f.enter();
  await f.client.check("a");
  expect(f.client.getSnapshot().notice).toBe("已核对浏览器状态。");
  f.setPage({
    ...f.page(),
    state: { ...f.page().state, revision: 3, owner: { ...f.page().state.owner!, executionId: "another-source" } },
  });
  await f.client.refresh("a");
  expect(f.client.getSnapshot().notice).toBeUndefined();
  await f.client.leave();
});

it("keeps manual review confirmation identity after a lost acknowledgement and only queries that receipt", async () => {
  const f = fixture("fenced"),
    fingerprint = "a".repeat(64);
  const review = {
    fingerprint,
    canAcknowledge: true,
    records: [
      {
        requestId: "original",
        executionId: "execution",
        attempt: 1,
        kind: "click" as const,
        state: "unknown" as const,
      },
    ],
  };
  f.setPage({ ...f.page(), review });
  await f.client.refresh("a");
  f.bridge.confirmBrowserReview.mockRejectedValue(Error("lost ACK"));
  f.client.setReviewChecked("a", true);
  await f.client.confirmReview("a");
  const request = f.bridge.confirmBrowserReview.mock.calls[0]![0];
  expect(f.client.getSnapshot().reviews.a?.request).toEqual(request);
  await f.client.confirmReview("a");
  expect(f.bridge.confirmBrowserReview).toHaveBeenCalledOnce();
  f.bridge.browserReviewReceipt.mockResolvedValue({ ...request, state: "applied" });
  await f.client.checkReviewReceipt("a");
  expect(f.bridge.browserReviewReceipt).toHaveBeenCalledWith(request.requestId);
  expect(f.client.getSnapshot().reviews.a?.request).toBeUndefined();
});
it("preserves the checked draft after CAS conflict and requires an explicit reread before another confirmation", async () => {
  const f = fixture("fenced");
  const review = {
    fingerprint: "a".repeat(64),
    canAcknowledge: true,
    records: [
      {
        requestId: "original",
        executionId: "execution",
        attempt: 1,
        kind: "click" as const,
        state: "unknown" as const,
      },
    ],
  };
  f.setPage({ ...f.page(), review });
  await f.client.refresh("a");
  f.bridge.confirmBrowserReview.mockRejectedValue(Object.assign(Error("changed set"), { statusCode: 409 }));
  f.client.setReviewChecked("a", true);
  await f.client.confirmReview("a");
  expect(f.client.getSnapshot().reviews.a).toMatchObject({ checked: true, compare: true });
  await f.client.confirmReview("a");
  expect(f.bridge.confirmBrowserReview).toHaveBeenCalledOnce();
  f.bridge.browserReview.mockResolvedValue({ ...review, fingerprint: "b".repeat(64) });
  await f.client.rereadReview("a");
  expect(f.client.getSnapshot().reviews.a?.basis?.fingerprint).toBe("b".repeat(64));
  expect(f.client.getSnapshot().reviews.a?.checked).toBe(false);
  expect(f.bridge.confirmBrowserReview).toHaveBeenCalledOnce();
});

it("starts independent manual browsing, navigates without a takeover owner, and ends without continuation", async () => {
  const f = fixture();
  f.setPage({ available: true, state: { agentId: "a", revision: 0, phase: "idle" } });
  await f.enter();
  f.bridge.controlBrowserHumanSession.mockImplementation(async (input) => {
    const session = {
      id: input.sessionId,
      agentId: "a",
      revision: input.action === "open" ? 2 : 4,
      browserRevision: 0,
      phase: input.action === "open" ? ("human" as const) : ("closed" as const),
      request: {
        id: input.sessionId,
        sessionId: input.sessionId,
        agentId: "a",
        kind: "open" as const,
        expectedRevision: 0,
        hostInstanceId: "host",
        runtimeInstanceId: "runtime",
      },
    };
    f.setPage({ ...f.page(), humanSession: session.phase === "closed" ? undefined : session });
    return session;
  });
  await f.client.manual("a", "open");
  expect(f.client.getSnapshot().manualIntents.a).toBeUndefined();
  const session = f.page().humanSession!;
  f.bridge.navigateBrowserPanel.mockImplementation(async (input) => ({ id: input.id, outcome: "applied" }));
  await f.client.navigate("a", { kind: "reload" });
  expect(f.bridge.navigateBrowserPanel).toHaveBeenCalledWith(
    expect.objectContaining({ expectedHumanSessionId: session.id, expectedRevision: 2 }),
  );
  expect(f.bridge.navigateBrowserPanel.mock.calls[0]![0]).not.toHaveProperty("expectedTakeoverId");
  await f.client.manual("a", "close");
  expect(f.bridge.controlBrowserHumanSession.mock.calls.at(-1)![0]).toMatchObject({
    action: "close",
    sessionId: session.id,
    expectedRevision: 2,
  });
  expect(f.bridge.finishBrowser).not.toHaveBeenCalled();
  expect(f.bridge.takeOverBrowser).not.toHaveBeenCalled();
});
it("retains an unknown manual intent and reconciles its session without repeating open", async () => {
  const f = fixture();
  f.setPage({ available: true, state: { agentId: "a", revision: 0, phase: "idle" } });
  await f.enter();
  f.bridge.controlBrowserHumanSession.mockRejectedValue(Error("lost reply"));
  await f.client.manual("a", "open");
  const original = f.client.getSnapshot().manualIntents.a!;
  await f.client.manual("a", "open");
  expect(f.bridge.controlBrowserHumanSession).toHaveBeenCalledOnce();
  await f.client.check("a");
  expect(f.bridge.controlBrowserHumanSession.mock.calls.at(-1)![0]).toEqual({
    action: "inspect",
    agentId: "a",
    sessionId: original.sessionId,
  });
  expect(f.client.getSnapshot().manualIntents.a).toEqual(original);
});

it("preserves an uncertain handoff identity and only inspects, without repeating close", async () => {
  const f = fixture();
  const session = {
    id: "manual",
    agentId: "a",
    revision: 2,
    browserRevision: 0,
    phase: "human" as const,
    request: {
      id: "manual",
      sessionId: "manual",
      agentId: "a",
      kind: "open" as const,
      expectedRevision: 0,
      hostInstanceId: "host",
      runtimeInstanceId: "runtime",
    },
  };
  f.setPage({ available: true, state: { agentId: "a", revision: 0, phase: "idle" }, humanSession: session });
  await f.client.refresh("a");
  f.bridge.controlBrowserHumanSession.mockRejectedValueOnce(Error("lost handoff receipt"));
  await f.client.manual("a", "handoff");
  const input = f.client.getSnapshot().manualIntents.a;
  expect(input).toMatchObject({ action: "close", handoff: true, sessionId: "manual" });
  await f.client.manual("a", "handoff");
  expect(f.bridge.controlBrowserHumanSession).toHaveBeenCalledTimes(1);
  f.bridge.controlBrowserHumanSession.mockResolvedValue({ ...session, phase: "unknown" });
  await f.client.check("a");
  expect(f.bridge.controlBrowserHumanSession).toHaveBeenLastCalledWith({
    action: "inspect",
    agentId: "a",
    sessionId: "manual",
  });
  expect(f.client.getSnapshot().manualIntents.a).toEqual(input);
});
