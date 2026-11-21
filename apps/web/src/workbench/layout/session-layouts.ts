import { randomId } from "../random-id";
import { decodeSafeDockLayout, type SafeDockLayout } from "./safe-layout";

/** Presentation memory only. A new bridge or Server generation cannot inherit another connection's layout. */
export class SessionDockLayouts {
  readonly key = randomId();
  private generation?: string;
  private layouts = new Map<string, SafeDockLayout>();
  private selectGeneration(generation: string) {
    if (generation !== this.generation) {
      this.layouts.clear();
      this.generation = generation;
    }
  }
  read(generation: string, target: string): SafeDockLayout | undefined {
    this.selectGeneration(generation);
    const value = this.layouts.get(target);
    return value ? decodeSafeDockLayout(value) : undefined;
  }
  save(generation: string, target: string, value: SafeDockLayout) {
    this.selectGeneration(generation);
    this.layouts.set(target, decodeSafeDockLayout(value));
  }
}
const sessions = new WeakMap<object, SessionDockLayouts>();
export function sessionDockLayouts(bridge: object): SessionDockLayouts {
  let value = sessions.get(bridge);
  if (!value) sessions.set(bridge, (value = new SessionDockLayouts()));
  return value;
}
