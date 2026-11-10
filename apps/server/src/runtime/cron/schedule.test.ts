import { describe, expect, it } from "vitest";
import { advanceSchedule, nextOccurrence } from "./schedule.js";

describe("device-local cron cursor", () => {
  it("accepts five and six fields with an explicit server timezone", () => {
    expect(nextOccurrence("0 9 * * *", "2026-11-10T00:00:00Z", "Asia/Shanghai")).toBe("2026-11-10T01:00:00.000Z");
    expect(nextOccurrence("0 0 9 * * *", "2026-11-10T00:00:00Z", "UTC")).toBe("2026-11-10T09:00:00.000Z");
    expect(() => nextOccurrence("H * * * *", "2026-11-10T00:00:00Z", "UTC")).toThrow("H");
    for (const expression of ["H(0-10) * * * *", "H/5 * * * *"]) {
      expect(() => nextOccurrence(expression, "2026-11-10T00:00:00Z", "UTC")).toThrow("H");
    }
    for (const expression of ["0 9 * * THU", "0 9 * * MON,THU"]) {
      expect(nextOccurrence(expression, "2026-11-10T00:00:00Z", "UTC")).toBe("2026-11-12T09:00:00.000Z");
    }
    expect(() => nextOccurrence("* * *", "2026-11-10T00:00:00Z", "UTC")).toThrow("5 或 6");
  });
  it("preserves an existing future cursor, including across restart during a DST fold", () => {
    const nextDue = "2026-11-02T06:30:00.000Z";
    expect(advanceSchedule("30 1 * * *", nextDue, "2026-11-01T06:00:00Z", "America/New_York")).toEqual({
      due: false,
      nextDue,
    });
  });
  it("advances from a due first fold without inventing its second occurrence", () => {
    expect(advanceSchedule("30 1 * * *", "2026-11-01T05:30:00Z", "2026-11-01T06:00:00Z", "America/New_York")).toEqual({
      due: true,
      nextDue: "2026-11-02T06:30:00.000Z",
    });
  });
  it("coalesces a long second-level outage and advances strictly beyond now", () => {
    expect(advanceSchedule("* * * * * *", "2020-01-01T00:00:00Z", "2026-11-10T09:00:00Z", "UTC")).toEqual({
      due: true,
      nextDue: "2026-11-10T09:00:01.000Z",
    });
  });
  it("uses parser spring-forward behavior and rejects invalid times", () => {
    expect(nextOccurrence("30 2 * * *", "2026-03-08T05:00:00Z", "America/New_York")).toBe("2026-03-08T07:30:00.000Z");
    expect(() => advanceSchedule("* * * * *", "bad", "bad", "UTC")).toThrow("无效");
  });
});
