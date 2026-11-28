import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const page = readFileSync("exam-planner.html", "utf8");
const portal = readFileSync("portal.html", "utf8");
const api = readFileSync("supabase/functions/exam-planner/index.ts", "utf8");
const migration = readFileSync("supabase/migrations/20261118100000_school_exam_planner.sql", "utf8");
const seatMigration = readFileSync("supabase/migrations/20261118110000_exam_seats_id_sequence.sql", "utf8");
const publish = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");

assert.ok(portal.includes("برنامه امتحانات") && portal.includes("exam-planner.html"), "Manager, deputy, and student portals must expose the exam planner");
assert.ok(page.includes("FrahooshJalali.toISODate") && page.includes("data-jalali-date"), "Manual exam rows must use the shared Jalali calendar picker");
assert.ok(!page.includes("function generateSchedule") && !page.includes("تولید خودکار برنامه") && !page.includes("collectExamDates"), "Automatic exam scheduling must be removed");
assert.ok(page.includes('id="addScheduleRow"') && page.includes('class="row-number"') && page.includes('class="row-day"') && page.includes('class="row-date"'), "Manual rows must provide row number, weekday dropdown, and Jalali date picker");
assert.ok(page.includes('class="row-subject"') && page.includes('class="row-start"') && page.includes('class="row-end"') && page.includes('class="row-duration"') && page.includes("durationFor(row)"), "Each manual exam row must provide a subject dropdown, start/end times, and an editable duration in minutes");
assert.ok(page.includes("فهرست کامل دروس قابل امتحان") && page.includes("function addSubject") && page.includes("refreshSubjectOptions"), "Each grade must have a complete subject catalog used by the exam-row dropdown");
assert.ok(page.includes('action:"grade_options"') && api.includes('action === "grade_options"') && api.includes('.eq("tenant_school_id", schoolId)'), "Grade dropdown choices must come only from the active school's student roster");
assert.ok(page.includes("روز انتخاب‌شده با تاریخ") && page.includes("ساعت دو آزمون در یک پایه") && page.includes('$("save").disabled=false'), "Client must match weekday/date, prevent overlaps, and enable initial draft saving");
assert.ok(api.includes("item.weekday") && api.includes("Number.isInteger(duration)") && !api.includes("endMinutes - startMinutes !== duration") && api.includes("examsByGradeDate"), "Server must validate date/day consistency, independently editable duration, and overlapping exam times");
assert.ok(page.includes("تولید کارت‌ها و تخصیص شماره صندلی") && page.includes('action:"publish"'), "Manager card generation must publish the manual plan and allocate seats");
assert.ok(api.includes("crypto.getRandomValues") && api.includes("previousSeatByGrade") && api.includes("exam_seats"), "Publishing must randomly allocate and persist a separate seat assignment for each exam");
assert.ok(api.includes('action === "grade_counts"') && api.includes("getStudentsForGrade") && api.includes('.eq("tenant_school_id", schoolId).eq("grade", grade)'), "Student counts and assignments must use the active school's exact grade roster");
assert.ok(api.includes(".range(from, from + 999)"), "School rosters must be paginated");
assert.ok(api.includes("seatMap.get(examKey)") && api.includes('.eq("student_id", pupil.id)'), "Student endpoint must retrieve only that student's exam seat assignments");
assert.ok(page.includes('role==="student"') && page.includes('action:"student_list"'), "Student view must load only published grade schedules");
assert.ok(api.includes('if (!manager && !deputy)') && api.includes("انتشار نهایی فقط با تأیید مدیر"), "Only managers and deputies may manage; only manager may publish");
assert.ok(page.includes('id="editPublished"') && page.includes('action:"reopen"') && api.includes('action === "reopen"'), "Managers must be able to reopen a published plan for controlled editing");
assert.ok(api.includes('status: "editing"') && api.includes('status: "draft", published_at: null, published_by: null') && api.includes('.like("exam_name", id + "|%")'), "Reopening must hide the plan from students, clear only its school-scoped seat assignments, and return it to draft for republishing");
assert.ok(api.includes('.eq("school_id", schoolId)') && api.includes('.eq("tenant_school_id", schoolId)'), "All planner and student queries must be school-scoped");
assert.ok(api.includes('.eq("status", "published")'), "Student endpoint must return published plans only");
assert.ok(migration.includes("enable row level security") && migration.includes("revoke all on public.school_exam_plans from anon, authenticated"), "Planner table must remain protected by RLS");
assert.ok(seatMigration.includes("pg_get_serial_sequence") && seatMigration.includes("setval") && /create sequence if not exists public\.exam_seats_id_seq/.test(seatMigration) && /alter table public\.exam_seats\s+alter column id set default nextval/.test(seatMigration), "Exam seat inserts must retain identity generation");
assert.ok(publish.includes("'exam-planner.html'") && publish.includes("exam-planner.html _site/"), "GitHub Pages workflow must deploy the planner page");

const inlineScripts = page.split("<script>").slice(1).map(source => source.split("</script>")[0]).filter(source => source.trim());
assert.ok(inlineScripts.length, "Planner page must include its application script");
for (const script of inlineScripts) new Function(script);
console.log("Manual exam planner, school roster isolation, date/time validation, and script syntax checks passed.");
