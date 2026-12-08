import {
  IntentStore,
  knownIntentRejection as known,
  intentBlocked,
  casRevision,
  inspectIntent,
} from "../../store/intent-store";
import { randomId } from "../../random-id";
import type {
  BrowserLayout,
  BrowserPageMetadata,
  BrowserPanelIdentity,
  DesktopBridge,
  BrowserHumanNavigation,
} from "@cwb/desktop-contracts";
import type {
  BrowserSnapshot,
  BrowserOperation,
  BrowserReviewSummary,
  BrowserHumanReturnInput,
} from "@cwb/runtime-core";
import { errorMessage } from "../../client";
type Takeover = Parameters<DesktopBridge["takeOverBrowser"]>[0];
type Finish = Parameters<DesktopBridge["finishBrowser"]>[0];
type Navigation = Parameters<DesktopBridge["navigateBrowserPanel"]>[0];
export type BrowserIntent = { kind: "takeover"; input: Takeover } | { kind: "finish"; input: Finish };
interface ReviewDraft {
  checked: boolean;
  basis?: BrowserReviewSummary;
  request?: { agentId: string; requestId: string; fingerprint: string };
  compare?: boolean;
  error?: string;
}
interface State {
  manualIntents: Record<string, Parameters<DesktopBridge["controlBrowserHumanSession"]>[0] | undefined>;
  reviews: Record<string, ReviewDraft | undefined>;
  pages: BrowserSnapshot[];
  metadata: Record<string, BrowserPageMetadata>;
  busy: boolean;
  visible: boolean;
  selected?: string;
  error?: string;
  readError?: string;
  notice?: string;
  intents: Record<string, BrowserIntent | undefined>;
  navigations: Record<string, Navigation | undefined>;
}
type Geometry = Pick<BrowserLayout, "viewport" | "rect">;
/** Renderer projection and intent identity only. Scheduling/continuation remain on the service. */
export class BrowserClient extends IntentStore<State> {
  protected state: State = {
    manualIntents: {},
    reviews: {},
    pages: [],
    metadata: {},
    busy: false,
    visible: false,
    intents: {},
    navigations: {},
  };
  private chromeGeneration?: number;
  setChromeGeneration(generation: number | undefined) {
    if (this.chromeGeneration === generation) return;
    this.chromeGeneration = generation;
    const panel = this.panel;
    if (panel) {
      this.pendingCancels.add(panel.presentationNonce);
      panel.presentationNonce = randomId();
      panel.ticket = undefined;
      panel.sequence = 0;
    }
    this.update({ visible: false });
  }
  private panel?: {
    agentId: string;
    nonce: string;
    presentationNonce: string;
    ticket?: BrowserPanelIdentity;
    sequence: number;
    active: boolean;
    ready: boolean;
    measure: () => Geometry;
    presenting?: Promise<void>;
    revision?: string;
  };
  private readSequence = 0;
  private presentationCovers = new Set<symbol>();
  private pendingCancels = new Set<string>();
  private async cancelPending(): Promise<void> {
    for (const nonce of [...this.pendingCancels]) {
      await this.bridge.cancelBrowserPanel(nonce);
      this.pendingCancels.delete(nonce);
    }
  }
  constructor(readonly bridge: DesktopBridge) {
    super();
  }
  private feedback(agentId: string, patch: Pick<Partial<State>, "notice" | "error">) {
    if (this.state.selected === agentId) this.update(patch);
  }
  get hasPanel(): boolean {
    return !!this.panel || this.pendingCancels.size > 0;
  }
  page(agentId: string): BrowserSnapshot | undefined {
    return this.state.pages.find((value) => value.state.agentId === agentId);
  }
  private savePage(page: BrowserSnapshot) {
    this.update({ pages: [...this.state.pages.filter((value) => value.state.agentId !== page.state.agentId), page] });
  }
  async refreshReadonly(): Promise<void> {
    return this.refresh(undefined, false);
  }
  async refresh(agentId = this.state.selected, native = true): Promise<void> {
    const sequence = ++this.readSequence;
    try {
      const [pages, metadata] = await Promise.all([
        this.bridge.browserPages(),
        native && agentId ? this.bridge.browserPageMetadata(agentId) : undefined,
      ]);
      if (sequence !== this.readSequence) return;
      const selected = this.state.selected;
      const previousOwner = selected ? this.page(selected)?.state.owner : undefined;
      const nextOwner = pages.find((value) => value.state.agentId === selected)?.state.owner;
      const sourceChanged =
        !!nextOwner &&
        (previousOwner?.executionId !== nextOwner.executionId ||
          previousOwner?.attempt !== nextOwner.attempt ||
          previousOwner?.leaseId !== nextOwner.leaseId);
      this.update({
        pages,
        ...(!native ? { metadata: {} } : {}),
        ...(sourceChanged ? { notice: undefined } : {}),
        ...(metadata ? { metadata: { ...this.state.metadata, [metadata.agentId]: metadata } } : {}),
        readError: undefined,
      });
      const panel = this.panel;
      if (native && panel?.active) {
        const snapshot = this.page(panel.agentId);
        const revision = `${snapshot?.state.revision}:${snapshot?.humanSession?.id ?? ""}:${snapshot?.humanSession?.revision ?? ""}`;
        if (panel.revision !== revision) {
          panel.ticket = undefined;
          panel.revision = revision;
        }
        await this.present(panel);
      }
    } catch (error) {
      if (sequence === this.readSequence) this.update({ readError: errorMessage(error, "无法核对浏览器状态。") });
    }
  }
  enter(agentId: string, measure: () => Geometry): string {
    const previous = this.panel;
    if (previous) {
      previous.active = false;
      this.pendingCancels.add(previous.presentationNonce);
    }
    const nonce = randomId();
    const panel: NonNullable<BrowserClient["panel"]> = (this.panel = {
      agentId,
      nonce,
      presentationNonce: nonce,
      sequence: 0,
      active: true,
      ready: false,
      measure,
    });
    this.update({ selected: agentId, visible: false, error: undefined, notice: undefined, readError: undefined });
    void (async () => {
      try {
        await this.cancelPending();
        if (this.panel !== panel || !panel.active) return;
        panel.ready = true;
        await this.refresh(agentId);
      } catch (error) {
        if (this.panel === panel) this.update({ error: errorMessage(error, "原网页尚未确认隐藏，请核对后重试。") });
      }
    })();
    return panel.nonce;
  }
  /** Must resolve before a renderer modal, route change or replacement panel becomes visible. */
  async leave(nonce = this.panel?.nonce): Promise<void> {
    const panel = this.panel;
    if (!panel || panel.nonce !== nonce) return;
    panel.active = false;
    this.update({ visible: false });
    this.pendingCancels.add(panel.presentationNonce);
    try {
      await this.cancelPending();
      if (this.panel === panel) this.panel = undefined;
    } catch (error) {
      this.update({ error: errorMessage(error, "原网页尚未确认隐藏，暂时不能切换页面。") });
      throw error;
    }
  }
  async relayout(): Promise<void> {
    const panel = this.panel;
    if (!panel?.active) return;
    // A cover may have fenced an in-flight native generation. Wait for it, then
    // measure/present the current generation instead of losing the release to coalescing.
    if (panel.presenting) await panel.presenting;
    if (this.panel === panel && panel.active && !this.presentationCovers.size) await this.present(panel);
  }
  /** Cover only the native presentation; the mounted page keeps its original ownership nonce. */
  async coverPresentation(): Promise<() => void> {
    const cover = Symbol();
    this.presentationCovers.add(cover);
    const panel = this.panel;
    this.update({ visible: false });
    if (panel) {
      panel.ticket = undefined;
      this.pendingCancels.add(panel.presentationNonce);
    }
    try {
      await this.cancelPending();
    } catch (error) {
      if (this.panel === panel && panel) panel.active = false;
      this.presentationCovers.delete(cover);
      this.update({ error: errorMessage(error, "原网页尚未确认隐藏，暂时不能打开弹层。") });
      throw error;
    }
    if (this.panel === panel && panel) {
      // Native cancellation permanently fences that presentation nonce, not the React page owner.
      panel.presentationNonce = randomId();
      panel.sequence = 0;
    }
    return () => {
      if (!this.presentationCovers.delete(cover) || this.presentationCovers.size || !this.panel?.active) return;
      // present handles classified native failures; report any unexpected layout failure too.
      void this.relayout().catch((error) =>
        this.update({ error: errorMessage(error, "网页展示结果待核对，请核对后重试。") }),
      );
    };
  }
  private present(panel: NonNullable<BrowserClient["panel"]>): Promise<void> {
    return (panel.presenting ??= this.performPresent(panel).finally(() => {
      panel.presenting = undefined;
    }));
  }
  private async performPresent(panel: NonNullable<BrowserClient["panel"]>): Promise<void> {
    const page = this.page(panel.agentId),
      metadata = this.state.metadata[panel.agentId];
    if (
      this.presentationCovers.size ||
      this.panel !== panel ||
      !panel.active ||
      !panel.ready ||
      !this.chromeGeneration ||
      !metadata?.hasPage ||
      !page?.available
    )
      return;
    const presentationNonce = panel.presentationNonce;
    const chromeGeneration = this.chromeGeneration;
    try {
      await this.cancelPending();
      if (
        this.presentationCovers.size ||
        this.panel !== panel ||
        !panel.active ||
        panel.presentationNonce !== presentationNonce ||
        this.chromeGeneration !== chromeGeneration
      )
        return;
      if (!panel.ticket) {
        const ticket = await this.bridge.selectBrowserPanel({
          agentId: panel.agentId,
          panelNonce: presentationNonce,
          chromeGeneration,
        });
        if (
          this.presentationCovers.size ||
          this.panel !== panel ||
          !panel.active ||
          panel.presentationNonce !== presentationNonce ||
          this.chromeGeneration !== chromeGeneration
        ) {
          await this.bridge.cancelBrowserPanel(presentationNonce);
          return;
        }
        panel.ticket = ticket;
        panel.sequence = 0;
      }
      if (
        this.presentationCovers.size ||
        this.panel !== panel ||
        !panel.active ||
        panel.presentationNonce !== presentationNonce ||
        this.chromeGeneration !== chromeGeneration
      )
        return;
      const visible = await this.bridge.layoutBrowserPanel({
        ...panel.ticket,
        sequence: ++panel.sequence,
        chromeGeneration,
        ...panel.measure(),
      });
      if (
        !this.presentationCovers.size &&
        this.panel === panel &&
        panel.active &&
        panel.presentationNonce === presentationNonce
      )
        this.update({ visible });
    } catch (error) {
      if (
        this.presentationCovers.size ||
        this.panel !== panel ||
        !panel.active ||
        panel.presentationNonce !== presentationNonce
      )
        return;
      panel.ticket = undefined;
      this.update({ visible: false, ...(known(error) ? {} : { error: errorMessage(error, "网页展示结果待核对。") }) });
      // Next measurement/read may select fresh presentation. Never replay business/navigation here.
    }
  }
  async manual(
    agentId: string,
    action: "open" | "close" | "handoff",
    handoff?: BrowserHumanReturnInput,
  ): Promise<void> {
    const page = this.page(agentId);
    if (
      intentBlocked(
        this.state.busy,
        this.state.manualIntents[agentId],
        this.state.intents[agentId],
        this.state.navigations[agentId],
      ) ||
      !page?.available
    )
      return;
    if (action === "open" && (page.state.phase !== "idle" || page.humanSession)) return;
    if (action !== "open" && page.humanSession?.phase !== "human") return;
    const input: Parameters<DesktopBridge["controlBrowserHumanSession"]>[0] =
      action === "open"
        ? { action, agentId, sessionId: randomId(), ...casRevision(page.state.revision) }
        : {
            action: "close",
            ...(action === "handoff" ? { handoff: true, ...handoff } : {}),
            agentId,
            sessionId: page.humanSession!.id,
            requestId: randomId(),
            ...casRevision(page.humanSession!.revision),
          };
    this.update({
      manualIntents: { ...this.state.manualIntents, [agentId]: input },
      busy: true,
      error: undefined,
      notice: undefined,
    });
    const panel = this.panel;
    if (panel?.agentId === agentId) {
      panel.ticket = undefined;
      this.update({ visible: false });
    }
    try {
      const result = await this.bridge.controlBrowserHumanSession(input);
      if (result.id !== input.sessionId || result.agentId !== agentId) throw Error("手动浏览回执身份不匹配。");
      if (!["unknown", "opening", "closing"].includes(result.phase))
        this.update({ manualIntents: { ...this.state.manualIntents, [agentId]: undefined } });
      this.feedback(agentId, {
        notice:
          result.phase === "human"
            ? "可直接操作网页；结束手动浏览后释放浏览器。"
            : result.phase === "closed"
              ? "手动浏览已结束。"
              : "手动浏览结果待核对，不会自动重试。",
      });
    } catch (error) {
      if (known(error)) this.update({ manualIntents: { ...this.state.manualIntents, [agentId]: undefined } });
      this.feedback(agentId, { error: errorMessage(error, "手动浏览结果待核对，请核对原请求。") });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  async takeOver(agentId: string): Promise<void> {
    const page = this.page(agentId);
    if (
      intentBlocked(this.state.busy, this.state.intents[agentId]) ||
      !page?.state.owner ||
      !page.available ||
      (page.takeoverRequest?.state === "pending" && page.takeoverAccess !== "ready") ||
      !this.state.metadata[agentId]?.hasPage ||
      !!page.state.stopProof ||
      !(
        page.state.phase === "leased" ||
        (page.state.phase === "fenced" && (!!page.review?.records.length || page.takeoverRequest?.state === "pending"))
      )
    )
      return;
    const input: Takeover = {
      agentId,
      id: randomId(),
      ...casRevision(page.state.revision),
      expectedLeaseId: page.state.owner.leaseId,
    };
    await this.control(agentId, { kind: "takeover", input });
  }
  async withdrawTakeover(agentId: string): Promise<void> {
    const page = this.page(agentId);
    const request = page?.takeoverRequest;
    if (
      this.state.busy ||
      !page?.available ||
      !request ||
      request.state === "cancelled" ||
      (request.state === "pending" ? !!page.state.takeoverId : page.state.phase !== "human" || !page.state.takeoverId)
    )
      return;
    this.update({ busy: true, notice: undefined });
    try {
      await this.bridge.takeOverBrowser({
        agentId,
        id: randomId(),
        expectedRevision: page.state.revision,
        expectedLeaseId: request.owner.leaseId,
        cancelRequestId: request.id,
      });
    } catch (error) {
      this.update({ notice: errorMessage(error, "未确认接管请求是否已取消。") });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  private reviewDraft(agentId: string, patch: Partial<ReviewDraft>) {
    this.update({
      reviews: { ...this.state.reviews, [agentId]: { checked: false, ...this.state.reviews[agentId], ...patch } },
    });
  }
  setReviewChecked(agentId: string, checked: boolean) {
    const draft = this.state.reviews[agentId];
    if (this.state.busy || draft?.request || draft?.compare) return;
    this.reviewDraft(agentId, { checked, basis: checked ? this.page(agentId)?.review : undefined, error: undefined });
  }
  async rereadReview(agentId: string): Promise<void> {
    if (this.state.busy || this.state.reviews[agentId]?.request) return;
    this.update({ busy: true });
    try {
      const basis = await this.bridge.browserReview(agentId);
      this.reviewDraft(agentId, { basis, checked: false, compare: false, error: undefined });
      await this.refresh(agentId);
    } catch (error) {
      this.reviewDraft(agentId, { error: errorMessage(error, "无法读取待核对记录。") });
    } finally {
      this.update({ busy: false });
    }
  }
  async confirmReview(agentId: string): Promise<void> {
    const draft = this.state.reviews[agentId];
    if (this.state.busy || !draft?.checked || !draft.basis?.canAcknowledge || draft.compare || draft.request) return;
    const request = { agentId, requestId: randomId(), fingerprint: draft.basis.fingerprint };
    this.reviewDraft(agentId, { request, error: undefined });
    this.update({ busy: true });
    try {
      const receipt = await this.bridge.confirmBrowserReview(request);
      if (
        receipt.state !== "applied" ||
        receipt.requestId !== request.requestId ||
        receipt.agentId !== agentId ||
        receipt.fingerprint !== request.fingerprint
      )
        throw Error("核对回执不匹配。");
      this.reviewDraft(agentId, { checked: false, basis: undefined, request: undefined, error: undefined });
      this.feedback(agentId, { notice: "已记录人工核对；不会重放原操作或自动继续旧任务。" });
    } catch (error) {
      if (known(error))
        this.reviewDraft(agentId, {
          request: undefined,
          compare: true,
          error: errorMessage(error, "待核对记录已变化，请重新读取。"),
        });
      else this.reviewDraft(agentId, { error: "确认结果未知，请查询原确认回执，不要重复提交。" });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  async checkReviewReceipt(agentId: string): Promise<void> {
    const request = this.state.reviews[agentId]?.request;
    if (this.state.busy || !request) return;
    this.update({ busy: true });
    try {
      const receipt = await inspectIntent(request, (original) => this.bridge.browserReviewReceipt(original.requestId));
      if (
        receipt.state !== "applied" ||
        receipt.requestId !== request.requestId ||
        receipt.agentId !== agentId ||
        receipt.fingerprint !== request.fingerprint
      )
        throw Error("核对回执不匹配。");
      this.reviewDraft(agentId, { checked: false, basis: undefined, request: undefined, error: undefined });
      this.feedback(agentId, { notice: "原人工核对已确认；不会重放原操作或自动继续旧任务。" });
    } catch {
      this.reviewDraft(agentId, { error: "原确认回执仍未核实，已保留原请求，不能重复提交。" });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  async finish(agentId: string, note?: string): Promise<void> {
    const page = this.page(agentId);
    if (
      intentBlocked(this.state.busy, this.state.intents[agentId]) ||
      !(page?.state.phase === "human" || (page?.state.phase === "fenced" && !!page.state.stopProof)) ||
      !page.state.takeoverId
    )
      return;
    const input: Finish = {
      agentId,
      takeoverId: page.state.takeoverId,
      ...(note?.trim() ? { details: { note: note.trim() } } : {}),
      requestId: randomId(),
      ...casRevision(page.state.revision),
    };
    await this.control(agentId, { kind: "finish", input });
  }
  private async control(agentId: string, intent: BrowserIntent): Promise<void> {
    this.update({
      busy: true,
      intents: { ...this.state.intents, [agentId]: intent },
      error: undefined,
      notice: undefined,
    });
    try {
      const panel = this.panel;
      if (panel?.agentId === agentId) {
        panel.ticket = undefined;
        this.update({ visible: false });
      }
      const value =
        intent.kind === "takeover"
          ? await this.bridge.takeOverBrowser(intent.input)
          : await this.bridge.finishBrowser(intent.input);
      this.savePage(value);
      const confirmed =
        intent.kind === "takeover"
          ? value.state.takeoverId === intent.input.id && value.state.phase === "human"
          : value.continuation?.takeoverId === intent.input.takeoverId && value.continuation.state !== "await-host";
      if (
        confirmed ||
        (intent.kind === "takeover" &&
          value.operation?.request.id === intent.input.id &&
          value.operation.state === "not-applied")
      )
        this.clearIntent(agentId);
      this.feedback(agentId, {
        notice: confirmed
          ? intent.kind === "takeover"
            ? "已接管网页，自动浏览器操作已暂停。"
            : "接管已完成，继续任务由本机服务处理。"
          : "操作结果待核对，请核对原操作。",
      });
    } catch (error) {
      if (known(error)) this.clearIntent(agentId);
      this.feedback(agentId, { error: errorMessage(error, "浏览器控制结果待核对，请勿重复提交。") });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  private clearIntent(agentId: string) {
    this.update({ intents: { ...this.state.intents, [agentId]: undefined } });
  }
  // Browser inspection keeps its operation/lease proofs; there is no generic abandon or replay path.
  async check(agentId: string): Promise<void> {
    if (this.state.busy) return;
    this.update({ busy: true, error: undefined });
    try {
      let page = await this.bridge.browserPage(agentId);
      const manual = this.state.manualIntents[agentId],
        sessionId = manual?.sessionId ?? page.humanSession?.id;
      if (sessionId) {
        const result = await this.bridge.controlBrowserHumanSession({ action: "inspect", agentId, sessionId });
        if (result.id !== sessionId || result.agentId !== agentId) throw Error("手动浏览核对身份不匹配。");
        if (!["unknown", "opening", "closing"].includes(result.phase))
          this.update({ manualIntents: { ...this.state.manualIntents, [agentId]: undefined } });
        page = await this.bridge.browserPage(agentId);
      }
      const intent = this.state.intents[agentId];
      const actionId =
        intent?.kind === "takeover"
          ? intent.input.id
          : intent?.kind === "finish" && page.continuation?.takeoverId === intent.input.takeoverId
            ? page.continuation.hostActionId
            : page.operation?.request.id;
      let operation: BrowserOperation | undefined;
      if (actionId) {
        operation = await this.bridge.browserOperation(actionId);
        if (["pending", "unknown"].includes(operation.state))
          page = await this.bridge.reconcileBrowser({ agentId, id: actionId });
      }
      this.savePage(page);
      if (
        intent?.kind === "takeover" &&
        ((page.state.phase === "human" && page.state.takeoverId === intent.input.id) ||
          (page.operation?.request.id === intent.input.id && page.operation.state === "not-applied") ||
          (operation?.request.id === intent.input.id && ["applied", "not-applied"].includes(operation.state)))
      )
        this.clearIntent(agentId);
      if (
        intent?.kind === "finish" &&
        page.continuation?.takeoverId === intent.input.takeoverId &&
        page.continuation.state !== "await-host"
      )
        this.clearIntent(agentId);
      const nav = this.state.navigations[agentId];
      if (nav) {
        const result = await this.bridge.inspectBrowserNavigation({
          panelNonce: nav.panelNonce,
          ticket: nav.ticket,
          id: nav.id,
        });
        if (result.outcome === "applied")
          this.update({ navigations: { ...this.state.navigations, [agentId]: undefined } });
      }
      this.feedback(agentId, {
        notice:
          this.state.intents[agentId] ||
          this.state.manualIntents[agentId] ||
          page.humanSession?.phase === "unknown" ||
          this.state.navigations[agentId]
            ? "原操作仍未确认，已保留原记录。"
            : "已核对浏览器状态。",
      });
    } catch (error) {
      this.feedback(agentId, { error: errorMessage(error, "无法核对原操作，请稍后再检查。") });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
  async navigate(
    agentId: string,
    navigation: BrowserHumanNavigation,
    expected?: { takeoverId?: string; humanSessionId?: string; revision: number },
  ): Promise<void> {
    const page = this.page(agentId),
      panel = this.panel;
    if (
      intentBlocked(
        this.state.busy,
        this.state.navigations[agentId],
        this.state.manualIntents[agentId],
        this.state.intents[agentId],
      ) ||
      !panel?.active ||
      panel.agentId !== agentId ||
      !panel.ticket ||
      !(page?.humanSession?.phase === "human" || (page?.state.phase === "human" && !!page.state.takeoverId))
    )
      return;
    const input: Navigation = {
      ...panel.ticket,
      id: randomId(),
      ...(expected
        ? expected.humanSessionId
          ? { expectedHumanSessionId: expected.humanSessionId }
          : { expectedTakeoverId: expected.takeoverId }
        : page!.humanSession
          ? { expectedHumanSessionId: page!.humanSession.id }
          : { expectedTakeoverId: page!.state.takeoverId }),
      ...casRevision(expected?.revision ?? page!.humanSession?.revision ?? page!.state.revision),
      navigation,
    };
    this.update({ busy: true, navigations: { ...this.state.navigations, [agentId]: input }, error: undefined });
    try {
      // Native tab mutation revokes the old presentation even if the RPC result is lost.
      if (navigation.kind.startsWith("tabs_")) {
        panel.ticket = undefined;
        this.update({ visible: false });
      }
      const result = await this.bridge.navigateBrowserPanel(input);
      if (result.outcome === "applied") {
        this.update({ navigations: { ...this.state.navigations, [agentId]: undefined } });
        this.feedback(agentId, { notice: "网页操作已确认。" });
      } else this.feedback(agentId, { notice: "网页操作结果待核对，不会重复执行。" });
    } catch (error) {
      if (known(error)) this.update({ navigations: { ...this.state.navigations, [agentId]: undefined } });
      this.feedback(agentId, { error: errorMessage(error, "网页导航结果待核对。") });
    } finally {
      this.update({ busy: false });
      await this.refresh(agentId);
    }
  }
}
