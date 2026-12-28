import type { GroupDelivery, GroupSteeringInput } from "@cwb/runtime-core";
import { errorMessage } from "../client";

export const deliveryControlKey = (instanceId: string | undefined, delivery: GroupDelivery) =>
  JSON.stringify([instanceId, delivery.groupId, delivery.id, delivery.executionId]);

interface DeliveryControlState {
  input: string;
  busy?: boolean;
  error?: string;
  notice?: string;
  unknown?: GroupSteeringInput;
  stopReceipt?: "unknown" | "confirmed";
  withdrawReceipt?: "unknown" | "confirmed";
}

const empty: DeliveryControlState = { input: "" };

/** Same original delivery may appear in the thread, activity and details, or be remounted after navigation. */
export class GroupDeliveryControls {
  private readonly entries = new Map<string, DeliveryControlState>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  getVersion = () => this.version;

  get = (key: string) => this.entries.get(key) ?? empty;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  update(key: string, patch: Partial<DeliveryControlState>) {
    this.entries.set(key, { ...this.get(key), ...patch });
    this.version++;
    for (const listener of this.listeners) listener();
  }
  async run(key: string, action: () => Promise<void>) {
    if (this.get(key).busy) return;
    this.update(key, { busy: true, error: undefined });
    try {
      await action();
    } catch (error) {
      this.update(key, { error: errorMessage(error, "操作失败，请重试") });
    } finally {
      this.update(key, { busy: false });
    }
  }
}
