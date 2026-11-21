import { describe, expect, it, vi } from "vitest";
import {
  IntentStore,
  archiveDraft,
  canFinishUnknown,
  casRevision,
  inspectIntent,
  intentBlocked,
  knownIntentRejection,
  retainDraft,
} from "./intent-store";

class Store extends IntentStore<{ draft: string; busy: boolean; pending?: { id: string; input: string } }> {
  protected state = { draft: "original", busy: false };
  patch = this.update.bind(this);
}

describe("shared intent infrastructure", () => {
  it("keeps stable snapshots and draft ownership after subscribers leave", () => {
    const store = new Store(),
      listener = vi.fn();
    const before = store.getState(),
      unsubscribe = store.subscribe(listener);
    expect(store.getState()).toBe(before);
    store.patch({ draft: "retained" });
    expect(store.getSnapshot()).not.toBe(before);
    expect(before.draft).toBe("original");
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    store.patch({ busy: true });
    expect(store.getState().draft).toBe("retained");
    expect(listener).toHaveBeenCalledOnce();
  });

  it("retains a lost ACK's original intent and blocks duplicate submissions before and after transport settles", async () => {
    const store = new Store(),
      write = vi.fn().mockRejectedValue(Error("lost ACK"));
    const original = { id: "first", input: store.getState().draft };
    const submit = async () => {
      const state = store.getState();
      if (intentBlocked(state.busy, state.pending)) return;
      store.patch({ busy: true, pending: original });
      try {
        await write(original);
      } catch (error) {
        if (knownIntentRejection(error)) store.patch({ pending: undefined });
      } finally {
        store.patch({ busy: false });
      }
    };
    const sending = submit();
    await submit();
    await sending;
    store.patch({ draft: "later typing" });
    await submit();
    expect(write).toHaveBeenCalledOnce();
    expect(store.getState().pending).toBe(original);
    expect(store.getState().draft).toBe("later typing");
    const read = vi.fn().mockResolvedValue({ state: "not_found" });
    await inspectIntent(store.getState().pending!, read);
    expect(read).toHaveBeenCalledWith(original);
    expect(write).toHaveBeenCalledOnce();
    expect(store.getState().pending).toBe(original);
  });

  it("archives the original request while replacing identity without mutating old snapshots", () => {
    const original = { id: "old", pending: { id: "old", input: "first" } };
    const before = retainDraft(new Map(), "current", original);
    const fresh = { id: "new", pending: undefined };
    const after = archiveDraft(before, "abandoned:old", original, "current", fresh);
    expect(before.get("current")).toBe(original);
    expect(after.get("abandoned:old")?.pending).toBe(original.pending);
    expect(after.get("current")).toBe(fresh);
    expect(after.get("current")?.id).not.toBe(original.id);
  });

  it("requires explicit read proof to finish unknowns without granting a write", () => {
    expect(canFinishUnknown(true, false, false)).toBe(false);
    expect(canFinishUnknown(true, true, true)).toBe(false);
    expect(canFinishUnknown(true, true, false, true)).toBe(false);
    expect(canFinishUnknown(undefined, true, false)).toBe(false);
    expect(canFinishUnknown({ id: "old" }, true, false)).toBe(true);
  });

  it("sends the captured CAS baseline so a concurrent revision remains a classified conflict", async () => {
    const draft = { revision: 4, text: "retained" };
    const serverRevision = 5;
    const write = vi.fn(async (input: { expectedRevision: number }) => {
      if (input.expectedRevision !== serverRevision) throw Object.assign(Error("conflict"), { statusCode: 409 });
    });
    let conflict: unknown;
    try {
      await write({ ...casRevision(draft.revision) });
    } catch (error) {
      conflict = error;
    }
    expect(write).toHaveBeenCalledWith({ expectedRevision: 4 });
    expect(knownIntentRejection(conflict)).toBe(true);
    expect(draft).toEqual({ revision: 4, text: "retained" });
    for (const error of [Error("lost"), { statusCode: 500 }, { statusCode: "409" }, undefined])
      expect(knownIntentRejection(error)).toBe(false);
  });
});
