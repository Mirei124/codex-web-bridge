import { expect, it } from "vitest";
import { sessionDockLayouts } from "./session-layouts";
import type { SafeDockLayout } from "./safe-layout";
const empty: SafeDockLayout = { version: 1, groups: [{ id: "left", weight: 100, selected: null, panels: [] }] };
it("isolates same-ID targets across bridges and never revives a previous Server generation", () => {
  const a = sessionDockLayouts({}),
    b = sessionDockLayouts({});
  a.save("generation-a", "primary:same-id", empty);
  expect(b.read("generation-a", "primary:same-id")).toBeUndefined();
  expect(a.read("generation-a", "primary:same-id")).toEqual(empty);
  expect(a.read("generation-b", "primary:same-id")).toBeUndefined();
  expect(a.read("generation-a", "primary:same-id")).toBeUndefined();
});
it("retains an explicitly empty workspace without restoring closed tabs or leaking mutable references", () => {
  const session = sessionDockLayouts({});
  session.save("one", "target", empty);
  const restored = session.read("one", "target")!;
  restored.groups[0]!.weight = 1;
  expect(session.read("one", "target")).toEqual(empty);
});
