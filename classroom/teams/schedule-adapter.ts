import {
  buildClassMeetingPlan,
  FRAHOOSH_SCHOOL_CODE,
  type FrahooshClassCode,
} from "./class-meeting-plan.ts";
import type { TeamsMeetingInput } from "./graph-client.ts";

export interface FrahooshWeeklyScheduleRow {
  id: string | number;
  tenant_school_id: string;
  class_name: string;
  weekday: string;
  period: string | number;
  subject: string;
  teacher_id: string | number | null;
  teacher_username?: string | null;
  start_time: string;
  end_time: string;
}

export interface TeamsScheduleAdapterContext {
  /** UUID of the school selected from the authenticated server-side profile. */
  tenantSchoolId: string;
  /** Must be the authoritative school code returned by the schools table. */
  schoolCode: string;
  /** Gregorian occurrence date YYYY-MM-DD. */
  occurrenceDate: string;
  period: string | number;
  /** Exact timetable class_name -> canonical code map, built from trusted school configuration. */
  classCodeByName: ReadonlyMap<string, FrahooshClassCode>;
  /** Timetable teacher_id -> approved Entra object ID. Server-side only. */
  organizerEntraIdByTeacherId: ReadonlyMap<string, string>;
}

export interface TeamsMeetingProvisioningRequest {
  schoolCode: typeof FRAHOOSH_SCHOOL_CODE;
  tenantSchoolId: string;
  classCode: FrahooshClassCode;
  scheduleEntryId: string;
  occurrenceDate: string;
  teacherId: string;
  organizerEntraObjectId: string;
  meeting: TeamsMeetingInput;
}

const clean = (value: unknown) => String(value ?? "")
  .replace(/[\u200c\u200f\u202a-\u202e]/g, "")
  .trim();

function normalizeDigits(value: string): string {
  return value
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function normalizedClassName(value: string): string {
  return normalizeDigits(clean(value)).replace(/\s+/g, "").toLocaleLowerCase("fa");
}

function normalizedWeekday(value: unknown): string {
  return normalizeDigits(clean(value)).replace(/[\u200c\s]/g, "").toLocaleLowerCase("fa");
}

function tehranWeekday(date: string): string {
  const value = new Date(`${date}T12:00:00.000Z`);
  if (!Number.isFinite(value.getTime())) throw new TypeError("Occurrence date is invalid");
  return normalizedWeekday(new Intl.DateTimeFormat("fa-IR", {
    timeZone: "Asia/Tehran",
    weekday: "long",
  }).format(value));
}

function periodNumber(value: unknown): number {
  const parsed = Number(normalizeDigits(clean(value)));
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
    throw new TypeError("Timetable period is invalid");
  }
  return parsed;
}

function parseClock(value: unknown): { hour: number; minute: number } {
  const match = normalizeDigits(clean(value)).match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) throw new TypeError("Timetable start/end time must use HH:mm");
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new TypeError("Timetable time is outside the clock range");
  return { hour, minute };
}

/** Convert a Tehran wall-clock time into an absolute UTC ISO timestamp. */
export function tehranWallTimeToIso(date: string, time: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError("Occurrence date must be YYYY-MM-DD");
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new TypeError("Occurrence date is not a real Gregorian date");
  }
  const { hour, minute } = parseClock(time);
  const wallClockAsUtc = Date.UTC(
    parsedDate.getUTCFullYear(),
    parsedDate.getUTCMonth(),
    parsedDate.getUTCDate(),
    hour,
    minute,
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(wallClockAsUtc));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const observedWallClockAsUtc = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
  const offset = observedWallClockAsUtc - wallClockAsUtc;
  const result = new Date(wallClockAsUtc - offset);
  if (!Number.isFinite(result.getTime())) throw new TypeError("Could not resolve Tehran wall-clock time");
  return result.toISOString();
}

function requiredText(value: unknown, field: string): string {
  const result = clean(value);
  if (!result) throw new TypeError(`${field} is required`);
  return result;
}

export function buildTeamsMeetingProvisioningBatch(
  rows: readonly FrahooshWeeklyScheduleRow[],
  context: TeamsScheduleAdapterContext,
): TeamsMeetingProvisioningRequest[] {
  if (context.schoolCode !== FRAHOOSH_SCHOOL_CODE) {
    throw new Error("Teams classroom provisioning is restricted to FRAH001 in this migration phase");
  }
  const tenantSchoolId = requiredText(context.tenantSchoolId, "tenantSchoolId");
  const occurrenceDate = requiredText(context.occurrenceDate, "occurrenceDate");
  const requestedPeriod = periodNumber(context.period);
  const expectedWeekday = tehranWeekday(occurrenceDate);
  if (!(context.classCodeByName instanceof Map) ||
      !(context.organizerEntraIdByTeacherId instanceof Map)) {
    throw new TypeError("Trusted class and organizer mappings must be provided as server-side Maps");
  }
  if (!Array.isArray(rows) || rows.length !== 9) {
    throw new RangeError("Exactly nine timetable rows are required for one concurrent school period");
  }

  const normalizedClassMap = new Map<string, FrahooshClassCode>();
  for (const [name, code] of context.classCodeByName) {
    const key = normalizedClassName(name);
    if (!key || normalizedClassMap.has(key)) throw new Error("Class-name mapping is empty or ambiguous");
    normalizedClassMap.set(key, code);
  }

  const seenEntryIds = new Set<string>();
  const mapped = rows.map((row) => {
    if (!row || typeof row !== "object") throw new TypeError("Schedule row must be an object");
    if (requiredText(row.tenant_school_id, "schedule.tenant_school_id") !== tenantSchoolId) {
      throw new Error("Cross-school timetable row rejected");
    }
    if (periodNumber(row.period) !== requestedPeriod) {
      throw new Error("Timetable row belongs to a different period");
    }
    if (normalizedWeekday(row.weekday) !== expectedWeekday) {
      throw new Error("Timetable row belongs to a different Tehran weekday");
    }
    const scheduleEntryId = requiredText(row.id, "schedule.id");
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(scheduleEntryId) || seenEntryIds.has(scheduleEntryId)) {
      throw new Error("Schedule entry ID is unsafe or duplicated");
    }
    seenEntryIds.add(scheduleEntryId);

    const classCode = normalizedClassMap.get(normalizedClassName(requiredText(row.class_name, "schedule.class_name")));
    if (!classCode) throw new Error("Timetable class is not in the approved nine-class mapping");

    const teacherId = requiredText(row.teacher_username ?? row.teacher_id, "schedule.teacher_username");
    const organizerEntraObjectId = requiredText(
      context.organizerEntraIdByTeacherId.get(teacherId),
      "approved organizer Entra ID",
    );
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(organizerEntraObjectId)) {
      throw new TypeError("Approved organizer Entra ID must be a GUID");
    }
    const subject = requiredText(row.subject, "schedule.subject");
    const startDateTime = tehranWallTimeToIso(occurrenceDate, requiredText(row.start_time, "schedule.start_time"));
    const endDateTime = tehranWallTimeToIso(occurrenceDate, requiredText(row.end_time, "schedule.end_time"));
    if (Date.parse(endDateTime) <= Date.parse(startDateTime)) {
      throw new RangeError("Class end time must be later than its start time");
    }

    return {
      classCode,
      scheduleEntryId,
      teacherId,
      organizerEntraObjectId,
      subject,
      startDateTime,
      endDateTime,
    };
  });

  const plan = buildClassMeetingPlan(mapped.map((item) => ({
    classCode: item.classCode,
    scheduleEventId: item.scheduleEntryId,
    occurrenceDate,
  })));
  const byClass = new Map(mapped.map((item) => [item.classCode, item]));

  return plan.map((planned) => {
    const source = byClass.get(planned.classCode);
    if (!source) throw new Error("Internal class-to-schedule mapping is incomplete");
    return {
      schoolCode: FRAHOOSH_SCHOOL_CODE,
      tenantSchoolId,
      classCode: planned.classCode,
      scheduleEntryId: source.scheduleEntryId,
      occurrenceDate,
      teacherId: source.teacherId,
      organizerEntraObjectId: source.organizerEntraObjectId,
      meeting: {
        externalId: planned.externalId,
        subject: `فراهوش · کلاس ${planned.classCode} · ${source.subject}`,
        startDateTime: source.startDateTime,
        endDateTime: source.endDateTime,
      },
    };
  });
}
