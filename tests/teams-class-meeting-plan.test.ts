import {
  buildClassMeetingPlan,
  CLASS_CORE_GROUPS,
  FRAHOOSH_CLASS_CODES,
  FRAHOOSH_SCHOOL_CODE,
} from "../classroom/teams/class-meeting-plan.ts";

const lessons = FRAHOOSH_CLASS_CODES.map((classCode, index) => ({
  classCode,
  scheduleEventId: `period-1-class-event-${index + 1}`,
  occurrenceDate: "2026-12-12",
}));

Deno.test("creates nine independent occurrence identities across three admin cores", () => {
  const plan = buildClassMeetingPlan(lessons);
  if (plan.length !== 9) throw new Error("Expected nine class meetings");
  if (new Set(plan.map((item) => item.externalId)).size !== 9) {
    throw new Error("Each class must have a distinct meeting identity");
  }

  for (const [coreId, classCodes] of Object.entries(CLASS_CORE_GROUPS)) {
    const corePlan = plan.filter((item) => item.coreId === coreId);
    if (corePlan.length !== classCodes.length) throw new Error(`Unexpected meeting count in ${coreId}`);
    for (const classCode of classCodes) {
      if (!corePlan.some((item) => item.classCode === classCode)) {
        throw new Error(`Missing ${classCode} from ${coreId}`);
      }
    }
  }
  if (plan.some((item) => item.schoolCode !== FRAHOOSH_SCHOOL_CODE)) {
    throw new Error("School code must be scoped to FRAH001");
  }
});

Deno.test("same timetable rows on different dates produce different meeting identities", () => {
  const first = buildClassMeetingPlan(lessons);
  const nextDate = buildClassMeetingPlan(lessons.map((item) => ({
    ...item,
    occurrenceDate: "2026-12-13",
  })));
  for (const item of first) {
    const next = nextDate.find((candidate) => candidate.classCode === item.classCode);
    if (!next || next.externalId === item.externalId) {
      throw new Error("Weekly recurrence must create a distinct daily meeting identity");
    }
  }
});

Deno.test("is deterministic when the same schedule occurrence is retried", () => {
  const first = buildClassMeetingPlan(lessons);
  const retry = buildClassMeetingPlan([...lessons].reverse());
  for (const item of first) {
    const match = retry.find((candidate) => candidate.classCode === item.classCode);
    if (!match || match.externalId !== item.externalId) {
      throw new Error("Retry must preserve the occurrence identity");
    }
  }
});

Deno.test("rejects incomplete or duplicate class schedules", () => {
  let incompleteRejected = false;
  try { buildClassMeetingPlan(lessons.slice(0, 8)); } catch (error) {
    incompleteRejected = error instanceof RangeError;
  }
  if (!incompleteRejected) throw new Error("Incomplete period must be rejected");

  let duplicateClassRejected = false;
  try {
    buildClassMeetingPlan([
      ...lessons.slice(0, 8),
      { classCode: "7/1", scheduleEventId: "different-event", occurrenceDate: "2026-12-12" },
    ]);
  } catch { duplicateClassRejected = true; }
  if (!duplicateClassRejected) throw new Error("Duplicate class must be rejected");
});

Deno.test("rejects shared schedule event IDs, unsafe IDs, and invalid dates", () => {
  let duplicateEventRejected = false;
  try {
    buildClassMeetingPlan(lessons.map((item) => ({ ...item, scheduleEventId: "same-event" })));
  } catch { duplicateEventRejected = true; }
  if (!duplicateEventRejected) throw new Error("Shared event IDs must be rejected");

  let unsafeIdRejected = false;
  try {
    buildClassMeetingPlan(lessons.map((item, index) => ({
      ...item, scheduleEventId: index === 0 ? "../other-school" : item.scheduleEventId,
    })));
  } catch (error) { unsafeIdRejected = error instanceof TypeError; }
  if (!unsafeIdRejected) throw new Error("Unsafe event IDs must be rejected");

  let invalidDateRejected = false;
  try {
    buildClassMeetingPlan(lessons.map((item, index) => ({
      ...item, occurrenceDate: index === 0 ? "2026-02-30" : item.occurrenceDate,
    })));
  } catch (error) { invalidDateRejected = error instanceof TypeError; }
  if (!invalidDateRejected) throw new Error("Invalid occurrence dates must be rejected");
});
