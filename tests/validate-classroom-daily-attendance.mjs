import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("classroom/attendance.html", "utf8");
const classroom = readFileSync("classroom/index.html", "utf8");
const attendanceFunction = readFileSync("supabase/functions/classroom-attendance/index.ts", "utf8");
const workflow = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");

assert.match(classroom, /managerAttendanceLink/, "Managers need a daily attendance link inside the online-class entry page");
assert.match(classroom, /normalizedProfileRole/, "The daily report link must be restricted to manager role");
const liveClassroom = readFileSync("classroom/realtime.html", "utf8");
assert.match(liveClassroom, /dailyAttendanceReport/, "Managers must be able to open the full daily report from inside a live classroom");
assert.match(page, /classroom-authorize/, "Daily reports must load the school's authorized timetable");
assert.match(page, /action:"report"/, "Daily reports must use the authenticated attendance endpoint");
assert.match(page, /غایب/, "The report must include students absent from a scheduled online class");
assert.match(page, /weekdayForDate/, "Daily report must include only classes scheduled for the selected Tehran weekday");
assert.match(page, /u-ca-persian/, "The report date picker must use the Persian calendar");
assert.match(page, /jalaliCalendar/, "The report must provide an interactive Jalali calendar");
assert.match(page, /selectedDateISO/, "The selected Jalali date must be converted to a Gregorian API date");
assert.match(page, /jalaliLabel\\(reportDate\\)/, "Report metadata must display the selected date in Jalali format");
assert.doesNotMatch(page, /id="date" type="date"/, "The Gregorian native date picker must be removed");
assert.match(page, /navigator\.share/, "The report must support sharing the CSV file with a group");
assert.match(page, /window\.print\(\)/, "The report must support print or save as PDF");
assert.match(attendanceFunction, /from\("students"\)/, "The report endpoint must load the school-scoped class roster");
assert.match(attendanceFunction, /from\("account_settings"\)/, "Attendance sessions must be matched to student accounts");
assert.match(workflow, /classroom\/attendance\.html/, "GitHub Pages deployment must include the attendance report page");

const scripts = [...page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).filter(script => script.trim());
assert.equal(scripts.length, 1, "Expected one inline attendance report script");
for (const script of scripts) new Function(script);

console.log("Daily online attendance report checks passed.");
