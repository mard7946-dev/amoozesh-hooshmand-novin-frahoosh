const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const digits = (value: string) => value
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

function tehranDateKey(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) => parts.find(item => item.type === type)?.value ?? "";
  return part("year") + "-" + part("month") + "-" + part("day");
}

export function getTehranClock(now: Date = new Date()): { weekday: string; time: string; date: string } {
  return {
    weekday: clean(new Intl.DateTimeFormat("fa-IR", {
      timeZone: "Asia/Tehran",
      weekday: "long",
    }).format(now)),
    time: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Tehran",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(now),
    date: tehranDateKey(now),
  };
}

export function isActivatedOnTehranDate(activatedAt: unknown, date: string): boolean {
  if (typeof activatedAt !== "string" || !activatedAt.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const timestamp = new Date(activatedAt);
  if (!Number.isFinite(timestamp.getTime())) return false;
  return tehranDateKey(timestamp) === date;
}

export function isScheduleEntryEnabledForDate(dayEnabled: unknown, activatedAt: unknown, date: string): boolean {
  return dayEnabled === true || isActivatedOnTehranDate(activatedAt, date);
}

function minutes(value: unknown): number | null {
  const normalized = digits(clean(value));
  const match = normalized.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hour = Number(match[1]), minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function isScheduleSlotActive(
  weekday: unknown,
  startTime: unknown,
  endTime: unknown,
  clock: { weekday: string; time: string } = getTehranClock(),
): boolean {
  const dayKey = (value: unknown) => clean(value).replace(/\s+/g, "");
  if (dayKey(weekday) !== dayKey(clock.weekday)) return false;
  const start = minutes(startTime), end = minutes(endTime), current = minutes(clock.time);
  if (start === null || end === null || current === null || end <= start) return false;
  return current >= start && current < end;
}
