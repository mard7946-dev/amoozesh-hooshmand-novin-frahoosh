import {
  buildClassMeetingPlan,
  CLASS_CORE_GROUPS,
  FRAHOOSH_CLASS_CODES,
  FRAHOOSH_SCHOOL_CODE,
} from "../classroom/teams/class-meeting-plan.ts";

const lessons = FRAHOOSH_CLASS_CODES.map((classCode, index) => ({
  classCode,
  scheduleEventId: `period-1-class-event-${index + 1}`,
}));

Deno.test("creates nine independent meeting identities across three admin cores", () => {
  const plan = buildClassMeetingPlan(lessons);
  if (plan.length !== 9) throw new Error("Expected nine class meetings");

  const ids = new Set(plan.map((item) => item.externalId));
  if (ids.size !== 9) throw new Error("Each class must have a distinct meeting identity");

  for (const [coreId, classCodes] of Object.entries(CLASS_CORE_GROUPS)) {
    const corePlan = plan.filter((item) => item.coreId === coreId);
    if (corePlan.length !== classCodes.length) {
      throw new Error(`Unexpected meeting count in ${coreId}`);
    }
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

Deno.test("is deterministic when the same schedule event is retried", () => {
  const first = buildClassMeetingPlan(lessons);
  const retry = buildClassMeetingPlan([...lessons].reverse());
  for (const item of first) {
    const match = retry.find((candidate) => candidate.classCode === item.classCode);
    if (!match || match.externalId !== item.externalId) {
      throw new Error("Retry must preserve the meeting identity");
    }
  }
});

Deno.test("rejects incomplete or duplicate class schedules", () => {
  let incompleteRejected = false;
  try {
    buildClassMeetingPlan(lessons.slice(0, 8));
  } catch (error) {
    incompleteRejected = error instanceof RangeError;
  }
  if (!incompleteRejected) throw new Error("Incomplete period must be rejected");

  let duplicateClassRejected = false;
  try {
    buildClassMeetingPlan([
      ...lessons.slice(0, 8),
      { classCode: "7/1", scheduleEventId: "different-event" },
    ]);
  } catch {
    duplicateClassRejected = true;
  }
  if (!duplicateClassRejected) throw new Error("Duplicate class must be rejected");
});

Deno.test("rejects shared schedule event IDs and unsafe IDs", () => {
  let duplicateEventRejected = false;
  try {
    buildClassMeetingPlan(lessons.map((item) => ({
      ...item,
      scheduleEventId: "same-event",
    })));
  } catch {
    duplicateEventRejected = true;
  }
  if (!duplicateEventRejected) throw new Error("Shared event IDs must be rejected");

  let unsafeIdRejected = false;
  try {
    buildClassMeetingPlan(lessons.map((item, index) => ({
      ...item,
      scheduleEventId: index === 0 ? "../other-school" : item.scheduleEventId,
    })));
  } catch (error) {
    unsafeIdRejected = error instanceof TypeError;
  }
  if (!unsafeIdRejected) throw new Error("Unsafe event IDs must be rejected");
});
