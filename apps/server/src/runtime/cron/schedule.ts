import { CronExpressionParser } from "cron-parser";

/** The executing device owns the timezone; renderer and plan payloads cannot override it. */
export function deviceTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function parse(expression: string, currentDate: Date, timezone: string) {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) throw new Error("Cron 表达式必须包含 5 或 6 个字段");
  if (/\bH\b/i.test(expression)) throw new Error("当前不支持随机 H 字段");
  if (!Number.isFinite(currentDate.getTime())) throw new Error("无效的计划时间");
  return CronExpressionParser.parse(expression, { currentDate, tz: timezone });
}

export function nextOccurrence(expression: string, after: string, timezone: string): string {
  return parse(expression, new Date(after), timezone).next().toISOString()!;
}

/**
 * A durable future cursor is returned unchanged. Missed occurrences are represented
 * by one catch-up, never by replaying each missed tick. Start from the old occurrence
 * before fast-forwarding: reparsing arbitrary wall-clock time in a DST fold can
 * otherwise return a second occurrence that continuous iteration would skip.
 */
export function advanceSchedule(
  expression: string,
  nextDue: string,
  now: string,
  timezone: string,
): { readonly due: boolean; readonly nextDue: string } {
  const dueTime = new Date(nextDue).getTime(),
    nowTime = new Date(now).getTime();
  if (!Number.isFinite(dueTime) || !Number.isFinite(nowTime)) throw new Error("无效的计划时间");
  if (dueTime > nowTime) return { due: false, nextDue };
  let next = nextOccurrence(expression, nextDue, timezone);
  if (new Date(next).getTime() <= nowTime) {
    const recent = parse(expression, new Date(nowTime + 1), timezone)
      .prev()
      .toISOString()!;
    next = nextOccurrence(expression, recent, timezone);
    for (let corrections = 0; new Date(next).getTime() <= nowTime; corrections++) {
      if (corrections >= 8) throw new Error("无法推进计划时间，请检查设备时间与表达式");
      next = nextOccurrence(expression, next, timezone);
    }
  }
  return { due: true, nextDue: next };
}
