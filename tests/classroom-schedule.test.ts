import { getTehranClock, isActivatedOnTehranDate, isScheduleEntryEnabledForDate, isScheduleSlotActive } from "../supabase/functions/_shared/classroom-schedule.ts";

Deno.test("schedule slot is active at its start boundary", () => {
  if (!isScheduleSlotActive("چهارشنبه", "08:00", "08:45", { weekday: "چهارشنبه", time: "08:00" })) throw new Error("Start boundary should be active");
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
