import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync("personalized-exam-papers.html", "utf8");
const portal = readFileSync("portal.html", "utf8");
const api = readFileSync("supabase/functions/exam-planner/index.ts", "utf8");
const workflow = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");

assert.ok(portal.includes("تولید برگه اختصاصی امتحان") && portal.includes("personalized-exam-papers.html"), "Teacher portal must expose the dedicated module");
assert.ok(workflow.includes("'personalized-exam-papers.html'"), "GitHub Pages workflow must publish the new page");
assert.ok(api.includes('action === "paper_options"') && api.includes('action === "paper_roster"'), "Edge function must expose teacher options and class roster actions");
assert.ok(api.includes('weekly_schedule_entries') && api.includes('normalize(item.teacher_username) === normalize(username)'), "Teacher access must be checked against the assigned weekly schedule");
assert.ok(api.includes('.eq("tenant_school_id", schoolId)') && api.includes('.eq("school_id", schoolId)'), "All roster, schedule, plan and seat reads must remain school-scoped");
assert.ok(api.includes('signedStudentPhoto(admin, schoolId, pupil.photo)') && api.includes('seatMap.get(String(pupil.id))'), "Roster must use real private student photos and per-student exam seat assignments");
assert.ok(page.includes('accept="application/pdf,.pdf,image/jpeg,image/png,image/webp"') && page.includes("pdfjsLib.getDocument") && page.includes("image/webp"), "Teacher must upload one source PDF and preserve its pages");
assert.ok(page.includes("pupil.photo_valid") && page.includes("!p.seat_no"), "Generation must stop for missing/invalid photos or seat numbers");
assert.ok(page.includes('page.className="paper-page"+(pageIndex?" no-header":"")'), "Only the first source page may carry the student header");
assert.ok(page.includes("individualStudent") && page.includes("printOne") && page.includes('window.print()'), "Both individual and batch print-to-PDF flows must be available");
assert.ok(page.includes("pdfPages.length%2===1") && page.includes("paper-page no-header blank"), "Odd page counts must be padded so every student copy starts on a new duplex front side");
const inline = [...page.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(x => x[1]).filter(x => x.trim()).at(-1);
assert.doesNotThrow(() => new Function(inline), "Page JavaScript must parse");
console.log("Personalized exam paper checks passed.");
