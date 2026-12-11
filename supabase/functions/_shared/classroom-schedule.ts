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
  // Allow both teachers and students to enter up to two minutes before the scheduled bell.
  return current >= Math.max(0, start - 2) && current < end;
}


export const CLASSROOM_BELL_WINDOWS: Record<number, { start: string; end: string }> = {
  1: { start: "13:30", end: "14:20" },
  2: { start: "14:30", end: "15:20" },
  3: { start: "15:30", end: "16:20" },
};

export function getClassroomBellWindow(period: unknown): { start: string; end: string } | null {
  const value = Number(digits(clean(period)));
  return CLASSROOM_BELL_WINDOWS[value] ?? null;
}

export function isClassroomBellActive(
  period: unknown,
  clock: { weekday: string; time: string } = getTehranClock(),
): boolean {
  const window = getClassroomBellWindow(period);
  const current = minutes(clock.time);
  if (!window || current === null) return false;
  const start = minutes(window.start), end = minutes(window.end);
  // Keep the same two-minute early-entry grace period for fixed bell windows.
  return start !== null && end !== null && current >= Math.max(0, start - 2) && current < end;
}

export function tehranDateTimeToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const match = digits(clean(time)).match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const [year, month, day] = date.split("-").map(Number);
  const hour = Number(match[1]), minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(wallClockAsUtc));
  const part = (type: string) => Number(parts.find(item => item.type === type)?.value ?? 0);
  const observedWallClockAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  const offset = observedWallClockAsUtc - wallClockAsUtc;
  const result = new Date(wallClockAsUtc - offset);
  return Number.isFinite(result.getTime()) ? result.toISOString() : null;
}


export function getDailyActivationEndAt(
  activatedAt: unknown,
  durationMinutes = 50,
): string | null {
  if (typeof activatedAt !== "string" || !activatedAt.trim()) return null;
  const startedAt = Date.parse(activatedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return null;
  return new Date(startedAt + durationMinutes * 60_000).toISOString();
}

export function isDailyActivationActive(
  activatedAt: unknown,
  now: Date = new Date(),
  durationMinutes = 50,
): boolean {
  if (typeof activatedAt !== "string" || !activatedAt.trim()) return false;
  const startedAt = Date.parse(activatedAt);
  if (!Number.isFinite(startedAt) || !Number.isFinite(now.getTime()) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) return false;
  const today = getTehranClock(now).date;
  return isActivatedOnTehranDate(activatedAt, today)
    && now.getTime() >= startedAt
    && now.getTime() < startedAt + durationMinutes * 60_000;
}
