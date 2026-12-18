/**
 * Tenant-free class-occurrence to meeting identity contract.
 *
 * A weekly timetable row repeats. Therefore the same row ID on two dates
 * MUST produce two distinct meeting external IDs.
 */
export const FRAHOOSH_SCHOOL_CODE = "FRAH001";

export const CLASS_CORE_GROUPS = {
  core1: ["7/1", "7/2", "7/3"],
  core2: ["7/4", "8/1", "8/2"],
  core3: ["9/1", "9/2", "9/3"],
} as const;

export const FRAHOOSH_CLASS_CODES = [
  ...CLASS_CORE_GROUPS.core1,
  ...CLASS_CORE_GROUPS.core2,
  ...CLASS_CORE_GROUPS.core3,
] as const;

export type FrahooshClassCode = typeof FRAHOOSH_CLASS_CODES[number];
export type FrahooshCoreId = keyof typeof CLASS_CORE_GROUPS;

export interface ScheduledClassMeeting {
  classCode: FrahooshClassCode;
  /** Stable unique ID of the recurring timetable row. */
  scheduleEventId: string;
  /** Gregorian occurrence date in YYYY-MM-DD, not the Shamsi display date. */
  occurrenceDate: string;
}

export interface PlannedClassMeeting extends ScheduledClassMeeting {
  schoolCode: typeof FRAHOOSH_SCHOOL_CODE;
  coreId: FrahooshCoreId;
  externalId: string;
}

const CORE_BY_CLASS = new Map<string, FrahooshCoreId>(
  Object.entries(CLASS_CORE_GROUPS).flatMap(([coreId, classes]) =>
    classes.map((classCode) => [classCode, coreId as FrahooshCoreId] as const)
  ),
);

function validateScheduleEventId(value: string): void {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 120 ||
    !/^[A-Za-z0-9._:-]+$/.test(value)
  ) {
    throw new TypeError("scheduleEventId must be 1-120 safe ASCII characters");
  }
}

function validateOccurrenceDate(value: string): void {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError("occurrenceDate must use Gregorian YYYY-MM-DD");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new TypeError("occurrenceDate is not a real calendar date");
  }
}

export function buildClassMeetingPlan(
  scheduledLessons: readonly ScheduledClassMeeting[],
): PlannedClassMeeting[] {
  if (!Array.isArray(scheduledLessons) || scheduledLessons.length !== FRAHOOSH_CLASS_CODES.length) {
    throw new RangeError(
      `A complete class period must contain exactly ${FRAHOOSH_CLASS_CODES.length} scheduled lessons`,
    );
  }

  const seenClasses = new Set<string>();
  const seenEventIds = new Set<string>();

  return scheduledLessons.map((lesson) => {
    if (!lesson || !CORE_BY_CLASS.has(lesson.classCode)) {
      throw new TypeError("Unknown Frahoosh class code");
    }
    if (seenClasses.has(lesson.classCode)) {
      throw new Error(`Duplicate class in period: ${lesson.classCode}`);
    }
    validateScheduleEventId(lesson.scheduleEventId);
    validateOccurrenceDate(lesson.occurrenceDate);
    if (seenEventIds.has(lesson.scheduleEventId)) {
      throw new Error("Every class meeting must have a distinct Frahoosh schedule event ID");
    }

    seenClasses.add(lesson.classCode);
    seenEventIds.add(lesson.scheduleEventId);

    const coreId = CORE_BY_CLASS.get(lesson.classCode);
    if (!coreId) throw new Error("Class core configuration is incomplete");

    return {
      classCode: lesson.classCode,
      scheduleEventId: lesson.scheduleEventId,
      occurrenceDate: lesson.occurrenceDate,
      schoolCode: FRAHOOSH_SCHOOL_CODE,
      coreId,
      externalId: `frahoosh:${FRAHOOSH_SCHOOL_CODE}:date:${lesson.occurrenceDate}:class:${lesson.classCode}:event:${lesson.scheduleEventId}`,
    };
  });
}
