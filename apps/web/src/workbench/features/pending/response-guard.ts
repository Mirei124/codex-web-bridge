import { useState, useSyncExternalStore } from "react";
import { knownIntentRejection } from "../../store/intent-store";

type ResponseState = "sending" | "submitted" | "unknown";
class ResponseGuard {
  private readonly states = new Map<string, ResponseState>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get(key: string) {
    return this.states.get(key);
  }

  private set(key: string, state?: ResponseState) {
    if (state) this.states.set(key, state);
    else this.states.delete(key);
    for (const listener of this.listeners) listener();
  }

  async submit(key: string, send: () => Promise<void>) {
    if (this.states.has(key)) return;
    this.set(key, "sending");
    try {
      await send();
      this.set(key, "submitted");
    } catch (error) {
      this.set(key, knownIntentRejection(error) ? undefined : "unknown");
      throw error;
    }
  }
}

const owners = new WeakMap<object, ResponseGuard>();
export function useRequestResponse(owner: object | undefined, source: string | undefined, request: string) {
  const [fallback] = useState(() => new ResponseGuard());
  let guard = owner ? owners.get(owner) : fallback;
  if (!guard) {
    guard = new ResponseGuard();
    owners.set(owner!, guard);
  }
  const key = JSON.stringify([source, request]);
  const state = useSyncExternalStore(guard.subscribe, () => guard.get(key));
  return { state, submit: (send: () => Promise<void>) => guard.submit(key, send) };
}
