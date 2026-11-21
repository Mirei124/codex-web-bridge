import { expect, it } from "vitest";
import {
  decodeSafeDockLayout,
  encodeSafeDockLayout,
  resolveDockPanelTargets,
  type SafeDockLayout,
} from "./safe-layout";
const fixture = (): SafeDockLayout => ({
  version: 1,
  groups: [
    {
      id: "left",
      weight: 100,
      selected: "files-a",
      panels: [{ id: "files-a", kind: "files", target: { deviceId: "primary", conversationId: "a" } }],
    },
  ],
});
it("roundtrips stable device/conversation IDs without runtime generations or library config", () => {
  const saved = encodeSafeDockLayout(fixture());
  expect(decodeSafeDockLayout(saved)).toEqual(fixture());
  expect(saved).not.toMatch(/instanceId|generation|config|token|socket|descriptor|cwd|draft/);
});
it.each([
  (x: any) => {
    x.token = "private";
  },
  (x: any) => {
    x.groups[0].panels[0].config = { draft: "not layout state" };
  },
  (x: any) => {
    x.groups[0].panels[0].target.instanceId = "restart-instance";
  },
  (x: any) => {
    x.groups.push({ ...x.groups[0], id: "right", panels: [], selected: null });
    x.groups.push({ ...x.groups[0] });
  },
  (x: any) => {
    x.groups.push({ ...x.groups[0], panels: [], selected: null });
  },
  (x: any) => {
    x.groups[0].weight = Infinity;
  },
  (x: any) => {
    x.groups[0].selected = "not-a-panel";
  },
  (x: any) => {
    x.groups[0].panels.push({ ...x.groups[0].panels[0] });
  },
  (x: any) => {
    x.groups[0].panels.push({ ...x.groups[0].panels[0], id: "another-id-same-resource" });
  },
  (x: any) => {
    x.groups[0].panels[0].kind = "browser";
  },
])("rejects malformed or private persisted layout case %# before restoration", (change) => {
  const input = fixture();
  change(input);
  expect(() => decodeSafeDockLayout(input)).toThrow("工作区布局无效");
});
it("keeps a restoring target waiting until its stable catalog has actually loaded", () => {
  const layout = fixture();
  let loaded = false,
    present = false;
  const resolve = () => (!loaded ? ("waiting" as const) : present ? ("available" as const) : ("missing" as const));
  expect(resolveDockPanelTargets(layout, resolve).get("files-a")).toBe("waiting");
  loaded = true;
  expect(resolveDockPanelTargets(layout, resolve).get("files-a")).toBe("missing");
  present = true;
  expect(resolveDockPanelTargets(layout, resolve).get("files-a")).toBe("available");
  // Projection does not discard or create a target when a Server generation changes.
  expect(layout).toEqual(fixture());
});
it("rejects oversized serialized input, unsupported versions and missing selection", () => {
  expect(() => decodeSafeDockLayout(" ".repeat(131073))).toThrow();
  expect(() => decodeSafeDockLayout({ ...fixture(), version: 2 })).toThrow();
  const x = fixture();
  x.groups[0]!.selected = null;
  expect(() => decodeSafeDockLayout(x)).toThrow();
});
