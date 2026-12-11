import { canEnterOnlineClass } from "../supabase/functions/_shared/classroom-feature.ts";
import { getTehranClock, getClassroomBellWindow, isClassroomBellActive, tehranDateTimeToIso, isActivatedOnTehranDate, isScheduleEntryEnabledForDate, isScheduleSlotActive, isDailyActivationActive, getDailyActivationEndAt } from "../supabase/functions/_shared/classroom-schedule.ts";

Deno.test("schedule slot is active at its start boundary", () => {
  if (!isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "چهارشنبه", time: "08:00" })) throw new Error("Start boundary should be active");
});
Deno.test("schedule slot allows entry two minutes before start but not earlier", () => {
  if (!isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "چهارشنبه", time: "07:58" })) throw new Error("Two-minute early access should be active");
  if (isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "چهارشنبه", time: "07:57" })) throw new Error("Access earlier than two minutes must remain inactive");
});
Deno.test("schedule slot is inactive at its end boundary", () => {
  if (isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "چهارشنبه", time: "08:45" })) throw new Error("End boundary should be inactive");
});
Deno.test("schedule slot is inactive on a different weekday", () => {
  if (isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "پنجشنبه", time: "08:15" })) throw new Error("Wrong weekday must be inactive");
});
Deno.test("normalizes half-space and ordinary-space weekday spellings", () => {
  if (!isScheduleSlotActive("سه شنبه", "08:00", "08:45", { weekday: "سه‌شنبه", time: "08:15" })) throw new Error("Equivalent weekday spellings should match");
});
Deno.test("supports Persian digits in schedule times", () => {
  if (!isScheduleSlotActive("شنبه", "۰۸:۰۰", "۰۸:۴۵", { weekday: "شنبه", time: "08:20" })) throw new Error("Persian time digits should be normalized");
});
Deno.test("Tehran clock returns a Persian weekday and HH:mm time", () => {
  const clock = getTehranClock(new Date("2026-11-04T04:30:00.000Z"));
  if (!["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"].includes(clock.weekday)) throw new Error("Unexpected Tehran weekday");
  if (!/^\d{2}:\d{2}$/.test(clock.time)) throw new Error("Unexpected Tehran time");
});

Deno.test("Tehran clock includes the local calendar date", () => {
  const clock = getTehranClock(new Date("2026-12-02T08:00:00.000Z"));
  if (clock.date !== "2026-12-02") throw new Error("Unexpected Tehran calendar date: " + clock.date);
});

Deno.test("today activation remains valid through the Tehran calendar day", () => {
  if (!isActivatedOnTehranDate("2026-12-01T21:00:00.000Z", "2026-12-02")) {
    throw new Error("UTC timestamp should be interpreted using Tehran's local date");
  }
});

Deno.test("today activation expires automatically on the next Tehran date", () => {
  if (isActivatedOnTehranDate("2026-12-02T08:00:00.000Z", "2026-12-03")) {
    throw new Error("Yesterday's activation must not remain active");
  }
});

Deno.test("invalid or missing activation timestamps are inactive", () => {
  if (isActivatedOnTehranDate(null, "2026-12-02") || isActivatedOnTehranDate("not-a-date", "2026-12-02")) {
    throw new Error("Invalid activation timestamp must be inactive");
  }
});

Deno.test("one-day activation temporarily enables a weekly-disabled slot today", () => {
  if (!isScheduleEntryEnabledForDate(false, "2026-12-01T21:00:00.000Z", "2026-12-02")) {
    throw new Error("Today's activation should temporarily enable the slot");
  }
});

Deno.test("one-day activation does not enable a weekly-disabled slot tomorrow", () => {
  if (isScheduleEntryEnabledForDate(false, "2026-12-01T21:00:00.000Z", "2026-12-03")) {
    throw new Error("Yesterday's one-day override must expire");
  }
});

Deno.test("weekly-enabled slots retain normal weekly behavior after daily activation expires", () => {
  if (!isScheduleEntryEnabledForDate(true, "2026-12-01T21:00:00.000Z", "2026-12-03")) {
    throw new Error("Weekly-enabled slots must remain enabled on future scheduled days");
  }
});


Deno.test("fixed classroom bell windows match the approved Tehran timetable", () => {
  const expected = [[1, "13:30", "14:20"], [2, "14:30", "15:20"], [3, "15:30", "16:20"]];
  for (const [period, start, end] of expected) {
    const window = getClassroomBellWindow(period);
    if (!window || window.start !== start || window.end !== end) throw new Error("Incorrect bell window for period " + period);
  }
});
Deno.test("classroom bell permits late arrival but denies access at the exact end", () => {
  if (!isClassroomBellActive(1, { weekday: "دوشنبه", time: "13:40" })) throw new Error("Late arrival during bell must be allowed");
  if (isClassroomBellActive(1, { weekday: "دوشنبه", time: "14:20" })) throw new Error("Bell end must be exclusive");
});
Deno.test("fixed classroom bell allows entry two minutes early but not three minutes early", () => {
  if (!isClassroomBellActive(1, { weekday: "دوشنبه", time: "13:28" })) throw new Error("Two-minute early access should be active");
  if (isClassroomBellActive(1, { weekday: "دوشنبه", time: "13:27" })) throw new Error("Three-minute early access must remain inactive");
});
Deno.test("Tehran wall-clock bell end converts to an absolute timestamp", () => {
  const value = tehranDateTimeToIso("2026-12-07", "14:20");
  if (!value || new Date(value).toISOString() !== value) throw new Error("Expected an ISO UTC timestamp");
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tehran", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(value));
  if (parts !== "14:20") throw new Error("Timestamp must represent 14:20 in Tehran, got " + parts);
});

Deno.test("school manager cannot bypass a disabled school classroom toggle", () => {
  if (canEnterOnlineClass(true, false)) throw new Error("School managers must respect the school classroom toggle");
});
Deno.test("global emergency shutdown blocks school manager entry", () => {
  if (canEnterOnlineClass(false, true)) throw new Error("Global emergency shutdown must block managers too");
});
Deno.test("regular users remain blocked when school classroom toggle is off", () => {
  if (canEnterOnlineClass(true, false)) throw new Error("All users must respect school classroom toggle");
});
Deno.test("classroom entry requires both global and school switches", () => {
  if (!canEnterOnlineClass(true, true)) throw new Error("Both enabled switches should permit entry");
  if (canEnterOnlineClass(false, false)) throw new Error("Both disabled switches must deny entry");
});


Deno.test("manual daily activation allows entry for 50 minutes regardless of scheduled bell", () => {
  const startedAt = "2026-12-11T08:00:00.000Z";
  if (!isDailyActivationActive(startedAt, new Date("2026-12-11T08:49:59.000Z"))) throw new Error("Manual activation should remain active for 50 minutes");
  if (isDailyActivationActive(startedAt, new Date("2026-12-11T08:50:00.000Z"))) throw new Error("Manual activation must expire at 50 minutes");
});

Deno.test("manual daily activation expires on the next Tehran date", () => {
  if (isDailyActivationActive("2026-12-11T08:00:00.000Z", new Date("2026-12-12T08:00:00.000Z"))) throw new Error("Previous-day activation must not remain active");
});

Deno.test("manual daily activation rejects missing and future timestamps", () => {
  if (isDailyActivationActive(null, new Date("2026-12-11T08:00:00.000Z"))) throw new Error("Missing activation must be inactive");
  if (isDailyActivationActive("2026-12-11T09:00:00.000Z", new Date("2026-12-11T08:00:00.000Z"))) throw new Error("Future activation must be inactive");
});

Deno.test("manual daily activation deadline is exactly 50 minutes after manager activation", () => {
  const endAt = getDailyActivationEndAt("2026-12-11T08:00:00.000Z");
  if (endAt !== "2026-12-11T08:50:00.000Z") throw new Error("Unexpected manual activation deadline: " + endAt);
});
