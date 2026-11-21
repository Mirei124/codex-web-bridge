/** Stable external-store snapshots. Views subscribe; clients retain drafts and intent ownership. */
export abstract class IntentStore<State extends object> {
  protected abstract state: State;
  private listeners = new Set<() => void>();

  getState = () => this.state;
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  protected update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

/** Only classified client rejections prove a write did not become an unknown result. */
export const knownIntentRejection = (error: unknown) =>
  !!error &&
  typeof error === "object" &&
  "statusCode" in error &&
  typeof error.statusCode === "number" &&
  error.statusCode >= 400 &&
  error.statusCode < 500;

/** Busy and unresolved intent are separate gates: losing an ACK releases only busy. */
export const intentBlocked = (busy: boolean, ...pending: unknown[]) => busy || pending.some(Boolean);

/** Capture the editing baseline, never substitute the latest read's revision. */
export const casRevision = (revision: number) => ({ expectedRevision: revision });

/** Explicit acknowledgement is allowed only after a completed read, never during an operation. */
export const canFinishUnknown = (pending: unknown, checked: boolean, busy: boolean, loading = false) =>
  !!pending && checked && !busy && !loading;

/** Receipt inspection receives only the retained intent; it never invokes a write or retries. */
export function inspectIntent<Intent, Receipt>(intent: Intent, read: (original: Intent) => Promise<Receipt>) {
  return read(intent);
}

export function retainDraft<Key, Draft>(drafts: ReadonlyMap<Key, Draft>, key: Key, draft: Draft): Map<Key, Draft> {
  return new Map(drafts).set(key, draft);
}

/** Optional explicit abandonment. Identity allocation and content policy belong to the feature. */
export function archiveDraft<Key, Draft>(
  drafts: ReadonlyMap<Key, Draft>,
  archivedKey: Key,
  archived: Draft,
  currentKey: Key,
  replacement: Draft,
): Map<Key, Draft> {
  return retainDraft(retainDraft(drafts, archivedKey, archived), currentKey, replacement);
}
