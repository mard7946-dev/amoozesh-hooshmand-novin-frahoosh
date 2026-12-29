import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const cards = readFileSync("exam-entry-cards.html", "utf8");
const cardApi = readFileSync("supabase/functions/exam-entry-cards/index.ts", "utf8");
const planner = readFileSync("exam-planner.html", "utf8");
const plannerApi = readFileSync("supabase/functions/exam-planner/index.ts", "utf8");
const publish = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");

assert.ok(cards.includes("data-select-student") && cards.includes("selectedStudentIds") && cards.includes("صدور و چاپ انتخابی"), "Users must be able to select individual students and issue only selected cards");
assert.ok(cards.includes("selectFiltered") && cards.includes("clearSelection") && cards.includes("selectedStudents()"), "Selection controls must support selecting the current filtered roster and clearing selections");
assert.ok(cards.includes('$("saveSelected").onclick=async()=>') && cards.includes("await saveMany(list)"), "Explicit save action must persist selected cards");
assert.ok(cards.includes('$("printSelected").onclick=()=>') && cards.includes('$("printClass").onclick=()=>') && cards.includes('el.querySelector("[data-print]").onclick=()=>'), "Single, class, and selected print actions must work without a server save round trip");
assert.ok(cards.includes("await Promise.all(images.map(img=>img.decode().catch(()=>undefined)))") && cards.includes("window.print()"), "Printing must wait for available card photos before opening the browser print dialog");
assert.ok(cards.includes("i+=6") && cards.includes("grid-template-columns:repeat(2,minmax(0,1fr))") && cards.includes("grid-template-rows:repeat(3,minmax(0,1fr))"), "Print layout must place exactly six cards in two columns and three rows on each A4 page");
assert.ok(cards.includes("width:196mm;height:283mm") && cards.includes("@page{size:A4 portrait;margin:7mm}"), "Six-up print geometry must fit the printable A4 area");
assert.ok(cards.includes('function seatFor(c){return String(c.student_no||"");}') && cards.includes("شماره صندلی سراسری · مطابق سربرگ امتحان") && cards.includes("if(!ensureSeats(list))return"), "Printed cards must use exactly the same per-grade fixed number shown in the personalized exam paper header");
assert.ok(cards.includes("function ensureSeats(list)") && cards.includes("شمارهٔ متناظر با سربرگ برگهٔ امتحان ندارند"), "Card issuance must stop when a student has no number matching the exam paper header");
assert.ok(cards.includes('class="card-photo"') && cards.includes('class="photo-empty"'), "Student photo must remain visible with a clear fallback when unavailable");
assert.ok(cards.includes("کارت ورود به جلسه") && cards.includes("نام پدر") && cards.includes("card-photo"), "Compact entry cards must retain the official identity fields and student photo");
assert.ok(cardApi.includes('is("archived_at", null)') && plannerApi.includes('is("archived_at", null)'), "Archived students must be excluded from entry cards and every exam-header roster before fixed numbering");
assert.ok(cardApi.includes("function buildFixedStudentNumberMap") && cardApi.includes("student_no: fixedNumberByStudent.get(String(student.id))") && cardApi.includes('.order("id", { ascending: true })'), "Card API must calculate the same fixed per-grade number from the school's roster order");
assert.ok(cardApi.includes("async function signedStudentPhoto") && cardApi.includes('admin.storage.from("student-photos").createSignedUrl') && cardApi.includes("photo_url: await signedStudentPhoto(admin, schoolId, student.photo)") && cards.includes("safeImage(student.photo_url)"), "Private student photos must be signed by the school-scoped API and rendered on entry cards");
assert.ok(plannerApi.includes("function buildFixedStudentNumberMap") && plannerApi.includes("function sortPupilsByClassRoster") && plannerApi.includes("const gradeNumbers = buildFixedStudentNumberMap(gradePupils)"), "The entry-card numbering helper must match the exam planner's fixed-numbering algorithm");
assert.ok(cardApi.includes('.eq("tenant_school_id", schoolId)') && cardApi.includes('.eq("school_id", schoolId)'), "All card and student data must remain scoped to the active school");
assert.ok(cardApi.includes('.eq("school_id", schoolId).eq("status", "published")'), "Only published plans from the active school may be included");
assert.ok(planner.includes("studentCardReleaseToggle") && planner.includes("isStudentRole"), "Existing student release controls must remain unchanged");
assert.ok(publish.includes("'exam-entry-cards.html'") && publish.includes("'exam-planner.html'"), "GitHub Pages must continue publishing both exam pages");

for (const [name, html] of [["exam-entry-cards", cards], ["exam-planner", planner]]) {
  const scripts = html.split("<script>").slice(1).map(source => source.split("</script>")[0]).filter(source => source.trim());
  assert.ok(scripts.length, name + " must contain its application script");
  for (const script of scripts) new Function(script);
}
console.log("Six-up A4 entry cards, fixed per-grade number parity, school isolation, and script syntax checks passed.");
