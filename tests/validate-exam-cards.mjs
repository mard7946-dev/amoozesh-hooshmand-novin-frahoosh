import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const cards = readFileSync("exam-entry-cards.html", "utf8");
const cardApi = readFileSync("supabase/functions/exam-entry-cards/index.ts", "utf8");
const planner = readFileSync("exam-planner.html", "utf8");
const plannerApi = readFileSync("supabase/functions/exam-planner/index.ts", "utf8");
const publish = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");


assert.ok(cards.includes("data-select-student") && cards.includes("selectedStudentIds") && cards.includes("صدور و چاپ انتخابی"), "Users must be able to select individual students and issue only selected cards");
assert.ok(cards.includes("selectFiltered") && cards.includes("clearSelection") && cards.includes("selectedStudents()"), "Selection controls must support selecting the current filtered roster and clearing selections");
assert.ok(cards.includes("await saveMany(list)") && cards.includes("const refreshed=students.filter(s=>ids.has(String(s.id)))"), "Selective issuance must save selected cards and print the same selected student set after refresh");

assert.ok(cards.includes("i+=2") && cards.includes("grid-template-rows:132mm 132mm"), "Print layout must place exactly two cards on each A4 page");
assert.ok(cards.includes("ردیف") && cards.includes("روز") && cards.includes("نام درس") && cards.includes("تاریخ آزمون") && cards.includes("ساعت شروع") && cards.includes("ساعت پایان") && cards.includes("مدت") && cards.includes("شماره صندلی"), "Card table must show row, day, subject, date, start/end time, duration, and seat");
assert.ok(cards.includes('seatAssignments.get(String(c.student_id)+"|"+String(x.exam_key))'), "Each student must resolve a separate seat assignment for every exam");
assert.ok(cards.includes("publishedSchedules.filter(x=>String(x.grade||\"\")===String(c.grade||\"\")"), "Schedules must be filtered to the student's grade");
assert.ok(cards.includes("data-student") && cardApi.includes('.eq("tenant_school_id", schoolId)') && cardApi.includes("first_name,last_name,father_name,grade,class_name,photo"), "Card generation must use the school's actual student roster and class metadata");
assert.ok(cards.includes("photo_fallback") && cards.includes("card-photo"), "Student photo or a visible empty photo space must be rendered");
assert.ok(planner.includes('<option value="1" selected>یک کارت کامل · خوانایی بیشتر</option>'), "Readable one-card-per-A4 layout must be the default");
assert.ok(planner.includes("grid-template-rows:39mm 39mm minmax(0,1fr) 61mm 15mm") && planner.includes("font-size:22px!important"), "One-up A4 card must use a large, structured print layout");
assert.ok(planner.includes("entry-print-page.cards-1 .entry-card-table td{font-size:10px!important") && planner.includes("entry-print-page.cards-1 .entry-rules li{font-size:9px!important"), "Main card schedule and rules must use readable print typography");
assert.ok(planner.includes("entry-print-page.cards-2 .entry-card-table td{font-size:7px!important"), "Optional two-up cards must not fall back to the previous 4-6px typography");
assert.ok(planner.includes("entry-print-page.cards-1 .entry-card-table th{font-size:10px!important") && planner.includes("entry-print-page.cards-1 .entry-student-meta strong{font-size:14px!important"), "Exam headers and student identity must remain prominent");
assert.ok(planner.includes("entry-print-page.cards-1 .entry-hero{") && planner.includes("color:#10294c!important") && planner.includes("border:1.5px solid #142b4b!important"), "Card headings must remain dark and bordered if printer omits background graphics");
assert.ok(planner.includes("@media print{") && planner.includes(".entry-print-page{width:196mm!important;height:283mm!important") && planner.includes("print-color-adjust:exact!important"), "A4 print geometry and print color handling must be explicit");

assert.ok(cardApi.includes('.eq("school_id", schoolId).eq("status", "published")'), "Only published plans from the active school may be included");
assert.ok(plannerApi.includes('if (action === "set_student_card_release")') && plannerApi.includes("if (!manager) return reply") && plannerApi.includes("student_cards_released: body.released"), "Only the school manager can grant or revoke student card visibility");
assert.ok(plannerApi.includes('.eq("student_cards_released", true)'), "Students must not receive cards until the manager explicitly releases the plan");
assert.ok(plannerApi.includes('status: "editing", student_cards_released: false'), "Reopening a published plan must revoke student visibility until the manager releases it again");
assert.ok(plannerApi.includes("findSchoolStudentByNationalCode(admin, schoolId, profile.national_code)") && plannerApi.includes("const fixedNumbers = buildFixedStudentNumberMap(gradePupils)") && plannerApi.includes("student: pupil"), "Released cards must remain scoped to the student record matched to the authenticated account identity");
assert.ok(planner.includes("studentCardReleaseToggle") && planner.includes("isStudentRole") && planner.includes('$("singleCardTools").hidden=true'), "Student view must hide manager roster tools and use the explicit student-card permission flow");
assert.ok(planner.includes("فقط کارت ورود به جلسهٔ متعلق به حساب شما بارگذاری شد"), "Student UI must clearly identify that only the student's own card is shown");
assert.ok(cardApi.includes('.eq("tenant_school_id", schoolId)') && cardApi.includes('.eq("school_id", schoolId)'), "Student, card, and seat queries must be school-scoped");
assert.ok(cardApi.includes('String(selectedPlan.id) + "|"') && cardApi.includes("seatAssignments"), "Seat numbers must be linked by plan, exam, and student");
assert.ok(planner.includes("class=\"row-start\"") && planner.includes("class=\"row-end\"") && planner.includes("durationFor(row)"), "Planner must capture start/end and calculate duration per exam");
assert.ok(planner.includes("class=\"row-subject\"") && planner.includes("refreshSubjectOptions"), "Exam subjects must be selected from each grade's configured subject catalog");
assert.ok(plannerApi.includes("duration_minutes") && plannerApi.includes("Number.isInteger(duration)") && !plannerApi.includes("endMinutes - startMinutes !== duration") && planner.includes('class="row-duration"'), "Server and planner must validate independently editable duration while preserving the exam time window");
assert.ok(plannerApi.includes("fixedNumberByStudent") && plannerApi.includes('numbering: "fixed_per_grade"') && plannerApi.includes("seat_no: seatNo") && plannerApi.includes("exam_seats"), "Card generation must allocate a stable sequential number per grade and reuse it for every exam");
assert.ok(publish.includes("'exam-entry-cards.html'") && publish.includes("'exam-planner.html'"), "GitHub Pages must publish both updated pages");

for (const [name, html] of [["exam-entry-cards", cards], ["exam-planner", planner]]) {
  const scripts = html.split("<script>").slice(1).map(source => source.split("</script>")[0]).filter(source => source.trim());
  assert.ok(scripts.length, name + " must contain its application script");
  for (const script of scripts) new Function(script);
}
console.log("Entry cards, class roster binding, per-exam seat mapping, A4 layout, and manual exam timing checks passed.");
