import { expect, it } from "vitest";
import { RuntimeStorage } from "./runtime.js";
import type { NativeSessionDirectoryEntry } from "@cwb/runtime-core";

const entry = {
  id: "association",
  engine: "claude",
  environmentId: "environment",
  deviceId: "device",
  nativeId: "original",
  cwd: "/workspace",
  projectId: null,
  revision: 0,
} satisfies NativeSessionDirectoryEntry;

it("adds verified activity to the opt-in native directory and clears it when absent", () => {
  const storage = new RuntimeStorage(":memory:");
  const ledger = storage.nativeSessions;
  try {
    ledger.insert(entry);
    const session = { nativeId: entry.nativeId, cwd: entry.cwd, title: "Title", firstPrompt: "Seed", archived: false };
    expect(ledger.directory([entry], true)).toEqual([entry]);
    ledger.reconcileDirectoryTitle(entry.id, { ...session, updatedAt: 1700000000000 });
    expect(ledger.directory([entry])).toEqual([{ ...entry, title: "Title" }]);
    expect(ledger.directory([entry], true)).toEqual([{ ...entry, title: "Title", updatedAt: 1700000000000 }]);
    ledger.reconcileDirectoryTitle(entry.id, session);
    expect(ledger.directory([entry], true)).toEqual([{ ...entry, title: "Title" }]);
  } finally {
    storage.close();
  }
});

it("retains verified offline activity across old reads for the same source and clears it on authoritative reads", () => {
  const storage = new RuntimeStorage(":memory:");
  const ledger = storage.nativeSessions;
  try {
    const read = (device = entry.deviceId, host = "host", instance = "instance") =>
      ledger.remoteNativeDirectory(host, device, instance);
    ledger.saveRemoteNativeDirectory(
      "host",
      entry.deviceId,
      "instance",
      [{ ...entry, title: "首句隐私", titleFromPrompt: true, updatedAt: 123 }],
      true,
    );
    expect(read()).toEqual([{ ...entry, updatedAt: 123 }]);
    ledger.saveRemoteNativeDirectory("host", entry.deviceId, "instance", [entry]);
    expect(read()).toEqual([{ ...entry, updatedAt: 123 }]);
    const otherDevice = { ...entry, deviceId: "different-device" };
    ledger.saveRemoteNativeDirectory("host", otherDevice.deviceId, "instance", [otherDevice]);
    ledger.saveRemoteNativeDirectory("another-host", entry.deviceId, "instance", [entry]);
    expect(read(otherDevice.deviceId)).toEqual([otherDevice]);
    expect(read(entry.deviceId, "another-host")).toEqual([entry]);
    ledger.saveRemoteNativeDirectory("host", entry.deviceId, "instance", [entry], true);
    expect(read()).toEqual([entry]);
  } finally {
    storage.close();
  }
});
