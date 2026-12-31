import { findScheduledTeacher, normalizeClassMatch, normalizeSubjectMatch, normalizeTimetableMatch } from "../supabase/functions/_shared/schedule-matching.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("personalized-exam-papers.html", "utf8");
const planner = readFileSync("exam-planner.html", "utf8");
const portal = readFileSync("portal.html", "utf8");
const api = readFileSync("supabase/functions/exam-planner/index.ts", "utf8");
const workflow = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");

assert.ok(portal.includes("تولید برگه اختصاصی امتحان") && portal.includes("personalized-exam-papers.html"), "Manager and executive deputy portals must expose the dedicated module");
assert.ok(!portal.includes("بارگذاری یک‌باره PDF سؤال و صدور نسخه اختصاصی برای دانش‌آموزان کلاس"), "Teacher menu must not expose the dedicated module");
assert.ok(portal.includes("r.id==='manager'") && portal.includes("executive_deputy"), "Menu visibility must be limited to manager and executive deputy");
assert.ok(portal.includes("sessionStorage.setItem('frahoosh_novin_profile_role',portalAuthProfileRole)"), "The actual deputy profile role must persist across page navigation");
assert.ok(workflow.includes("'personalized-exam-papers.html'"), "GitHub Pages workflow must publish the new page");
assert.ok(api.includes('action === "paper_options"') && api.includes('action === "paper_roster"') && api.includes('action === "paper_exam_roster"'), "Edge function must expose management options, class roster and combined exam roster actions");
assert.ok(api.includes("const paperManager = manager || executiveDeputy"), "Backend must authorize only manager and executive deputy");
assert.ok(api.includes("if (!paperManager)") && api.includes("این بخش فقط برای مدیر مدرسه و معاون اجرایی مجاز است"), "Both paper endpoints must reject all other roles");
assert.ok(api.includes("const executiveDeputy = executiveDeputyRoles.has(role)"), "Executive deputy must be checked as an explicit role");
assert.ok(api.includes('.eq("tenant_school_id", schoolId)') && api.includes('.eq("school_id", schoolId)'), "All roster, schedule, plan and seat reads must remain school-scoped");
assert.ok(api.includes('signedStudentPhoto(admin, schoolId, pupil.photo)') && api.includes('fixedNumbers.get(String(pupil.id))'), "Roster must use real private student photos and per-student exam seat assignments");
assert.ok(page.includes('id="sourceGrade7"') && page.includes('id="sourceGrade8"') && page.includes('id="sourceGrade9"') && page.includes("renderGradePdf") && page.includes("pdfjsLib.getDocument"), "Manager or executive deputy must upload separate grade-specific PDFs and preserve each PDF's pages");
assert.ok(page.includes('if(!requiredSlots.includes(slot))continue;'), "Only grade PDFs needed by the selected exam roster should be processed");
assert.ok(page.includes('function gradeSlot(grade)') && page.includes('pdfPagesByGrade[gradeSlot(student.grade)]') && page.includes("امتحانات نوبت اول درس '+esc(exam.subject)+'</strong><strong>پایه '+esc(student.grade)"), "Each student must receive the PDF matching their entry-card grade, with the correct grade and subject in the header");
const gradeSlotLine = page.split("\n").find(line => line.startsWith("function gradeSlot(grade)"));
assert.ok(gradeSlotLine, "Grade labels must map to one of the three fixed upload slots");
const gradeSlot = new Function(gradeSlotLine + "; return gradeSlot;")();
assert.equal(gradeSlot("پایه هفتم"), "seventh");
assert.equal(gradeSlot("هشتم"), "eighth");
assert.equal(gradeSlot("۹"), "ninth");
assert.equal(gradeSlot("پایه دهم"), "");
assert.ok(page.includes('role==="manager"') && page.includes("profileRole"), "Direct page access must be blocked for teachers and non-executive deputies");
assert.ok(page.includes("pupil.photo_available") && page.includes("filter(p=>!p.seat_no)") && page.includes("بدون عکس"), "Missing or invalid photos must not block generation; missing seat numbers must still block");
assert.ok(page.includes('page.className="paper-page"+(pageIndex?" no-header":"")'), "Only the first source page may carry the student header");
assert.ok(page.includes("individualStudent") && page.includes("printOne") && page.includes('window.print()'), "Both individual and batch print-to-PDF flows must be available");
assert.ok(!page.includes("studentPages.length%2===1") && !page.includes("paper-page no-header blank"), "Student copies must contain only the actual pages in the uploaded question PDF, without duplex-padding blank pages");
assert.ok(page.includes("بازگشت به پنل مدیریت") && page.includes('returnRole=role==="manager"?"manager":"deputy"'), "Back navigation must return to the authenticated manager or deputy portal, never the teacher panel");
assert.ok(page.includes("انتخاب درس (بدون تفکیک پایه)") && page.includes("paper_exam_roster") && !page.includes("کلاس مجاز شما"), "Management UI must select one subject across all grades");
assert.ok(page.includes("new Option(e.subject,String(i))") && page.includes("const key=String(e.subject||\"\").trim()") && page.includes("Promise.all([...sessionMap.values()]"), "Subject selector must show each lesson once and merge every matching grade/time session");
assert.ok(page.includes('<select id="plan" multiple') && page.includes("function selectedPlans()"), "Management must be able to select multiple published grade plans");
assert.ok(page.includes("e.plan_id,e.exam_date,e.start_time,e.end_time") && page.includes("timeByDate") && page.includes("یک نوبت مشترک"), "Cross-plan merging must preserve plan identity and reject different exam times on the same date");
assert.ok(page.includes("duplicateSeats") && page.includes("شمارهٔ صندلی تکراری"), "PDF generation must stop when independently published plans still contain duplicate seat numbers");
assert.ok(page.includes("در حال بررسی دسترسی مدیریت") && page.includes("دسترسی مدیریت تأیید شد"), "Status text must identify management access");
assert.ok(api.includes('action === "paper_exam_roster"') && api.includes('clean(item.start_time, 5) === startTime') && api.includes('clean(item.end_time, 5) === endTime'), "Combined roster must match the exact exam date and time across grades");
assert.ok(api.includes('Number(a.seat_no ?? Number.MAX_SAFE_INTEGER)') && api.includes('signedStudentPhoto(admin, schoolId, pupil.photo)'), "Combined roster must be numerically sorted by global seat and use school-scoped signed photos");
assert.ok(page.includes('rosterData.roster.sort((a,b)=>Number(a.seat_no||Number.MAX_SAFE_INTEGER)-Number(b.seat_no||Number.MAX_SAFE_INTEGER))') && page.includes("esc(student.class_name)") && page.includes("esc(student.grade)"), "Combined print order and each student grade/class must be reflected in the generated paper");
assert.ok(!page.includes("p.room_no=") && page.includes("نام دبیر") && page.includes("student.teacher_name") && page.includes("شماره صندلی سراسری") && page.includes("<th>نام دبیر</th>"), "Personalized papers and roster rows must show the responsible teacher instead of a derived room number");
assert.ok(api.includes('teacher_name: findScheduledTeacher(examTeacherRows ?? [], pupil.class_name, subject).teacherName || "ثبت نشده"'), "Each student must receive the teacher matched to their own class and exam subject");
const inline = [...page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(x => x[1]).filter(x => x.trim()).at(-1);
assert.doesNotThrow(() => new Function(inline), "Page JavaScript must parse");



assert.equal(normalizeClassMatch("۷/۱"), normalizeClassMatch("7 / 1"), "Persian digits and spacing in class labels must normalize");
assert.notEqual(normalizeClassMatch("۷/۱"), normalizeClassMatch("71"), "Class matching must preserve separators to avoid collisions");
assert.equal(normalizeSubjectMatch("املاء فارسی"), normalizeSubjectMatch("املای فارسی"), "Common Arabic/Persian spelling variants of dictation must normalize");
assert.equal(normalizeSubjectMatch("دینی ( از من تا خدا )"), normalizeSubjectMatch("دینی"), "Exam display title for the religion course must match its short weekly-schedule title");
assert.equal(normalizeSubjectMatch("دینی و پیام آسمانی ( از من تا خدا )"), normalizeSubjectMatch("دینی"), "Legacy full religion course title must match its short weekly-schedule title");
for (const [examTitle, weeklyTitle] of [
  ["ریاضیات", "ریاضی"],
  ["علوم تجربی", "علوم"],
  ["مطالعات اجتماعی", "مطالعات"],
  ["زبان انگلیسی", "زبان"],
  ["تفکر و سبک زندگی", "تفکر"],
  ["آمادگی دفاعی", "دفاعی"],
  ["املای فارسی", "املا/انشا"],
  ["نگارش و انشای فارسی", "املا/انشا"],
]) {
  assert.equal(
    normalizeSubjectMatch(examTitle),
    normalizeSubjectMatch(weeklyTitle),
    `Exam subject "${examTitle}" must resolve its weekly timetable label "${weeklyTitle}"`
  );
}
assert.deepEqual(
  findScheduledTeacher([{ class_name: "۹/۱", subject: "علوم", teacher_name: "دبیر علوم" }], "۹/۱", "علوم تجربی"),
  { teacherName: "دبیر علوم", candidates: ["دبیر علوم"] },
  "Formal science exam title must resolve the weekly schedule teacher"
);

assert.deepEqual(
  findScheduledTeacher([{ class_name: "۷/۱", subject: "دینی", teacher_name: "منصور باقری" }], "۷/۱", "دینی ( از من تا خدا )"),
  { teacherName: "منصور باقری", candidates: ["منصور باقری"] },
  "Expanded religion exam title must resolve the actual weekly schedule teacher"
);
assert.equal(normalizeTimetableMatch("ي ک"), normalizeTimetableMatch("ی‌ک"), "Arabic Yeh/Kaf and ZWNJ must normalize");
const scheduleRows = [
  { class_name: "۷/۱", subject: "املاء فارسی", teacher_name: "دبیر اول" },
  { class_name: "۷/۱", subject: "املای فارسی", teacher_name: "دبیر اول " },
  { class_name: "۷/۲", subject: "املاء فارسی", teacher_name: "دبیر دیگر" },
];
assert.deepEqual(findScheduledTeacher(scheduleRows, "7 / 1", "املای فارسی"), { teacherName: "دبیر اول", candidates: ["دبیر اول"] }, "Matching must tolerate formatting differences but stay within the exact class");
assert.deepEqual(findScheduledTeacher(scheduleRows, "۷/۱", "ریاضی"), { teacherName: "", candidates: [] }, "Unrelated subjects must not match");
const ambiguous = findScheduledTeacher([
  ...scheduleRows,
  { class_name: "۷/۱", subject: "املای فارسی", teacher_name: "دبیر دوم" },
], "۷/۱", "املاء فارسی");
assert.deepEqual(ambiguous, { teacherName: "", candidates: ["دبیر اول", "دبیر دوم"] }, "Conflicting teacher assignments must be reported as ambiguous, never silently selected");
assert.ok(api.includes('import { findScheduledTeacher } from "../_shared/schedule-matching.mjs"') && api.includes('teacherCandidates.length > 1'), "Paper roster must use normalized schedule matching and reject ambiguous assignments");
assert.ok(api.includes('.select("class_name,subject,teacher_name").eq("tenant_school_id", schoolId)'), "Teacher lookup must remain restricted to the active school");


assert.ok(api.includes('action === "grade_roster"') && api.includes("excluded_student_ids") && api.includes("fixedNumberByStudent"), "Manager must explicitly exclude non-attendees and assign a fixed sequential number within each grade");
assert.ok(api.includes("attending_students: allPupils.length - excludedIds.size") && api.includes('numbering: "fixed_per_grade"'), "Published plans must report attendee totals and fixed per-grade numbering without requiring a hall layout");
assert.ok(planner.includes('id="openEntryCards"') && planner.includes('id="openExamHeaders"'), "The planner must expose dedicated entry-card and printable exam roster actions");
assert.ok(planner.includes('id="openEntryCards"') && planner.includes('id="openExamHeaders"'), "The planner must expose fixed-number entry cards and printable grade rosters");
assert.ok(api.includes('excludedIds.has(String(pupil.id))') && api.includes("visiblePlans"), "Excluded students must not receive cards or appear in internal exam rosters");
assert.ok(planner.includes("شمارهٔ ثابت در تمام امتحان‌های این برنامه یکسان است") || planner.includes("شماره هر دانش‌آموز در تمام امتحان‌های این برنامه ثابت است"), "The planner must confirm that each student keeps the same number throughout the exam plan");
assert.ok(planner.includes("شماره ثابت دانش‌آموزی") && planner.includes("کارت ورود به جلسه"), "The planner must show fixed student numbers and provide entry cards instead of hall allocation");

assert.ok(page.includes("اداره آموزش و پرورش شهرستان‌های تهران") && page.includes("مدیریت آموزش و پرورش شهرستان قدس") && page.includes("مدرسه مشارکتی سردارشهید حاجی زاده ۲"), "The integrated header must preserve the administration and exact school identity lines");
assert.ok(page.includes("grid-template-columns:24mm 1fr 22mm") && page.includes("paper-logo-frame") && page.includes("paper-photo-placeholder"), "The header must reserve matching framed logo and optional student-photo positions");
assert.ok(page.includes("امتحانات نوبت اول درس") && page.includes("سال تحصیلی ۱۴۰۶ - ۱۴۰۵"), "The integrated header must show the selected subject, grade and academic year");
for (const field of ["نام و نام خانوادگی", "شماره صندلی", "کلاس", "نام دبیر", "تاریخ", "ساعت شروع", "تعداد صفحات", "مدت", "شماره صفحه"]) {
  assert.ok(page.includes(field), `The integrated header must include the ${field} field`);
}
assert.ok(page.includes("examSessionForStudent(exam,student)") && page.includes("studentPages.length") && page.includes("examDurationMinutes(session)"), "Each student's header must use the matching grade session, actual PDF page count and calculated exam duration");
const faLine = page.split("\n").find(line => line.startsWith("function fa(v)"));
const latinDigitsLine = page.split("\n").find(line => line.startsWith("function latinDigits(value)"));
const formatTimeLine = page.split("\n").find(line => line.startsWith("function formatExamTime(value)"));
const durationLine = page.split("\n").find(line => line.startsWith("function examDurationMinutes(session)"));
const faDigits = new Function(faLine + "; return fa;")();
const latinDigits = new Function(latinDigitsLine + "; return latinDigits;")();
const formatTime = new Function("fa", "latinDigits", formatTimeLine + "; return formatExamTime;")(faDigits, latinDigits);
const durationMinutes = new Function("latinDigits", durationLine + "; return examDurationMinutes;")(latinDigits);
assert.equal(formatTime("14:30:00"), "۱۴:۳۰", "Exam time must be displayed in Persian digits without seconds");
assert.equal(formatTime("۱۴:۳۰"), "۱۴:۳۰", "Persian exam time must remain valid");
assert.equal(durationMinutes({ start_time: "14:30", end_time: "16:00" }), 90, "Exam duration must be calculated from the published start and end times");
assert.equal(durationMinutes({ start_time: "23:30", end_time: "00:15" }), 45, "Exam duration calculation must support a midnight boundary");
assert.equal(durationMinutes({ start_time: "", end_time: "" }), "—", "Missing exam times must not produce a misleading duration");

console.log("Combined personalized exam paper, secure seating and normalized schedule matching checks passed.");

assert.ok(page.includes("paper-student{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))") && page.includes("font-size:9pt;font-weight:900") && page.includes("paper-meta-line"), "Student identity, seat, class, teacher and exam metadata must appear in four compact, readable columns");
assert.ok(page.includes("paper-brand") && page.includes(".paper-content{flex:1;min-height:0;width:100%;margin:0") && page.includes("border-top:0"), "The question sheet must attach directly beneath the complete framed header without an artificial gap");
assert.ok(page.includes("trimTopWhitespace(pages[index],index===0)") && page.includes("renderGradePdf(file,gradeLabel)"), "The first source page must have its original header removed and every page must be cleaned before output");
assert.ok(page.includes('id="outputExamDate"') && page.includes('id="outputStartTime"') && page.includes('id="outputEndTime"'), "Exam date, start time and end time must be editable for the generated papers");
assert.ok(page.includes("function jalaliDateFromGregorian(value)") && page.includes("function normalizeJalaliDate(value)") && page.includes('exam_date:normalizeJalaliDate($("outputExamDate").value)'), "The output date must default to Jalali and validate a manually editable Jalali date");
assert.ok(page.includes("removeOriginalHeader=false") && page.includes("boundary+5") && page.includes("r>150&&g>175&&b>190&&b-r>18"), "The original first-page header must be cropped and the blue footer watermark area must be removed from every page");

assert.ok(page.includes(".paper-header{flex:0 0 auto;width:100%;margin:0") && page.includes(".paper-content{flex:1;min-height:0;width:100%;margin:0") && page.includes("border-top:0"), "Header and question image must share identical outer width and meet without a separator gap");
assert.ok(page.includes("counts[x]>=minHits") && page.includes("cropWidth=right-left+1"), "First question page must be cropped to detected table side borders when present");

assert.ok(page.includes(".paper-header{flex:0 0 auto;width:100%;margin:0") && page.includes("border:1.6px solid #000;background:#fff") && page.includes("paper-logo-frame"), "Header and logo must each have a clean, complete black frame");
assert.ok(page.includes(".paper-student{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))") && page.includes("border-top:1.6px solid #000") && page.includes("border-left:1.4px solid #000"), "Header metadata must use one horizontal separator and clear black vertical dividers without nested outer boxes");
assert.ok(page.includes(".paper-content{flex:1;min-height:0;width:100%;margin:0") && page.includes("border:1.6px solid #000;border-top:0"), "Question table outer frame must use thick black lines and meet header edge");
