import { createClient } from "npm:@supabase/supabase-js@2";
import { findScheduledTeacher } from "../_shared/schedule-matching.mjs";
import { buildExamSeating, normalizeSeatingConfig } from "../_shared/exam-seating.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});
const clean = (value: unknown, max = 240) => String(value ?? "").trim().slice(0, max);
const normalize = (value: unknown) => clean(value).replace(/[\u200c\u200f\u202a-\u202e]/g, "")
  .replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").toLowerCase();
const managerRoles = new Set(["manager", "مدیر", "مدیر مدرسه", "مدیریت", "principal", "administrator", "admin"]);
const deputyRoles = new Set(["deputy", "معاون", "معاونت", "executive", "educational", "cultural",
  "executive_deputy", "educational_deputy", "pastoral_deputy", "معاون اجرایی", "معاون آموزشی",
  "معاون پرورشی", "معاونت اجرایی", "معاونت آموزشی", "معاونت پرورشی"]);
const studentRoles = new Set(["student", "دانش آموز", "دانش‌آموز", "دانشآموز"]);
function validDate(value: unknown) { const v = String(value ?? ""); if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false; const d = new Date(v + "T00:00:00Z"); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; }
function normalizeNationalCode(value: unknown) {
  const digits = String(value ?? "").replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  return digits.replace(/\D/g, "");
}
async function findSchoolStudentByNationalCode(admin: any, schoolId: string, rawCode: unknown) {
  const code = normalizeNationalCode(rawCode);
  if (!/^\d{10}$/.test(code)) throw new Error("کد ملی باید دقیقاً ۱۰ رقم باشد.");
  const matches: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("students")
      .select("id,national_code,first_name,last_name,father_name,grade,class_name,photo")
      .eq("tenant_school_id", schoolId).not("national_code", "is", null)
      .order("id", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    const batch = data ?? [];
    matches.push(...batch.filter((student: any) => normalizeNationalCode(student.national_code) === code));
    if (batch.length < 1000) break;
  }
  if (!matches.length) throw new Error("دانش‌آموزی با این کد ملی در پرونده‌های همین مدرسه پیدا نشد.");
  if (matches.length > 1) throw new Error("این کد ملی در پرونده‌های مدرسه تکراری است؛ ابتدا اطلاعات پرونده‌ها را اصلاح کنید.");
  return matches[0];
}
function decodePhoto(body: any) {
  const mime = clean(body.content_type, 80).toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) throw new Error("فقط تصویر JPG، PNG یا WEBP پذیرفته می‌شود.");
  const raw = clean(body.base64, 7_100_000).replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
  if (!raw || raw.length > 7_000_000) throw new Error("حجم عکس باید حداکثر ۵ مگابایت باشد.");
  const binary = atob(raw);
  if (binary.length > 5 * 1024 * 1024) throw new Error("حجم عکس باید حداکثر ۵ مگابایت باشد.");
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const webp = bytes.length > 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
  if (!(mime === "image/jpeg" && jpeg) && !(mime === "image/png" && png) && !(mime === "image/webp" && webp)) {
    throw new Error("محتوای فایل با قالب تصویر اعلام‌شده مطابقت ندارد.");
  }
  return { bytes, mime, extension: mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp" };
}
async function signedStudentPhoto(admin: any, schoolId: string, path: unknown) {
  const storedPath = clean(path, 500);
  if (!storedPath || !storedPath.startsWith(schoolId + "/")) return null;
  const { data, error } = await admin.storage.from("student-photos").createSignedUrl(storedPath, 3600);
  if (error) {
    console.error("student photo signed URL failed", error.message);
    return null;
  }
  return data?.signedUrl ?? null;
}

async function getStudentsForGrade(admin: any, schoolId: string, grade: string) {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("students").select("id,first_name,last_name,father_name,national_code,grade,class_name,photo")
      .eq("tenant_school_id", schoolId).eq("grade", grade).order("id", { ascending: true }).range(from, from + 999);
    if (error) throw error;
    const batch = data ?? []; all.push(...batch);
    if (batch.length < 1000) break;
  }
  return all;
}
function validatePlan(body: any) {
  const title = clean(body.title, 160);
  if (title.length < 2) throw new Error("عنوان دوره امتحانی را وارد کنید.");
  if (!Array.isArray(body.grade_plans) || body.grade_plans.length < 1 || body.grade_plans.length > 20) {
    throw new Error("حداقل یک پایه و فهرست دروس آن را تعریف کنید.");
  }
  const grades = new Map<string, Set<string>>();
  for (const grade of body.grade_plans) {
    const name = clean(grade.grade, 40);
    if (!name || grades.has(name) || !Array.isArray(grade.subjects) || grade.subjects.length < 1 || grade.subjects.length > 80) {
      throw new Error("نام پایه‌ها باید یکتا باشد و فهرست دروس هر پایه کامل وارد شود.");
    }
    const subjects = new Set<string>();
    for (const subject of grade.subjects) {
      const label = clean(subject.subject, 100);
      if (!label || subjects.has(label)) throw new Error("نام درس‌های هر پایه باید کامل و یکتا باشد.");
      subjects.add(label);
    }
    grades.set(name, subjects);
  }
  if (!Array.isArray(body.schedule) || body.schedule.length < 1 || body.schedule.length > 500) {
    throw new Error("حداقل یک ردیف برنامه امتحانی وارد کنید.");
  }
  const seenSubjects = new Set<string>();
  const examsByGradeDate = new Map<string, any[]>();
  const dates: string[] = [];
  const weekdays = new Set<number>();
  for (const item of body.schedule) {
    const grade = clean(item.grade, 40);
    const subject = clean(item.subject, 100);
    const date = clean(item.exam_date, 10);
    const startTime = clean(item.start_time, 5);
    const endTime = clean(item.end_time, 5);
    const duration = Number(item.duration_minutes);
    const allowedSubjects = grades.get(grade);
    const day = validDate(date) ? new Date(date + "T12:00:00Z").getUTCDay() : -1;
    const suppliedDay = item.weekday === undefined || item.weekday === null || item.weekday === "" ? day : Number(item.weekday);
    const startMinutes = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(startTime) ? Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5)) : -1;
    const endMinutes = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(endTime) ? Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5)) : -1;
    const subjectKey = grade + "|" + subject;
    if (!allowedSubjects || !allowedSubjects.has(subject) || !validDate(date) ||
        !Number.isInteger(suppliedDay) || suppliedDay < 0 || suppliedDay > 6 || suppliedDay !== day ||
        seenSubjects.has(subjectKey) || startMinutes < 0 || endMinutes <= startMinutes || !Number.isInteger(duration) || duration < 1 || duration > 360) {
      throw new Error("یکی از ردیف‌ها ناقص است یا روز، تاریخ، درس و ساعت آن با هم مطابقت ندارند.");
    }
    seenSubjects.add(subjectKey);
    dates.push(date);
    weekdays.add(day);
    const dateKey = grade + "|" + date;
    const dayExams = examsByGradeDate.get(dateKey) ?? [];
    dayExams.push({ startMinutes, endMinutes, subject });
    examsByGradeDate.set(dateKey, dayExams);
  }
  for (const [key, exams] of examsByGradeDate) {
    exams.sort((a, b) => a.startMinutes - b.startMinutes);
    for (let i = 1; i < exams.length; i++) {
      if (exams[i].startMinutes < exams[i - 1].endMinutes) {
        throw new Error("ساعت آزمون‌های یک پایه در یک روز با هم تداخل دارد: " + key.split("|")[0]);
      }
    }
  }
  dates.sort();
  return { title, start: dates[0], end: dates[dates.length - 1], weekdays: [...weekdays] };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "فقط درخواست POST پذیرفته می‌شود." }, 405);
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  let serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundle = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (bundle) {
    try { const parsed = JSON.parse(bundle); const candidate = typeof parsed === "string" ? parsed : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key; if (typeof candidate === "string" && candidate.trim()) serviceKey = candidate.trim(); }
    catch { if (bundle.startsWith("sb_secret_") || bundle.startsWith("eyJ")) serviceKey = bundle; }
  }
  if (!url || !serviceKey) return reply({ message: "تنظیمات امن سرویس کامل نیست." }, 503);
  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد شوید." }, 401);
    const { data: profile, error: profileError } = await admin.from("account_settings")
      .select("auth_user_id,role,national_code,tenant_school_id,username").eq("auth_user_id", auth.user.id).maybeSingle();
    if (profileError || !profile?.tenant_school_id) return reply({ message: "حساب به مدرسهٔ مشخصی متصل نیست." }, 403);
    const schoolId = String(profile.tenant_school_id);
    const { data: memberships, error: membershipError } = await admin.from("school_memberships")
      .select("role").eq("auth_user_id", auth.user.id).eq("school_id", schoolId).eq("is_active", true);
    if (membershipError || !memberships?.length) return reply({ message: "عضویت فعال در این مدرسه تأیید نشد." }, 403);
    const roles = new Set(memberships.map((m: any) => normalize(m.role)));
    const role = normalize(profile.role);
    const manager = managerRoles.has(role) && [...roles].some(r => managerRoles.has(r));
    const deputy = deputyRoles.has(role) && [...roles].some(r => deputyRoles.has(r));
    const student = studentRoles.has(role) && [...roles].some(r => studentRoles.has(r));
    const teacher = ["teacher", "دبیر", "معلم"].includes(role) && [...roles].some(r => ["teacher", "دبیر", "معلم"].includes(r));
    const executiveDeputyRoles = new Set(["executive_deputy", "executive", "معاون اجرایی", "معاونت اجرایی"]);
    const executiveDeputy = executiveDeputyRoles.has(role) && [...roles].some(r => executiveDeputyRoles.has(r));
    const paperManager = manager || executiveDeputy;
    const body = await req.json().catch(() => ({}));
    const action = clean(body.action, 40);

    if (action === "paper_options") {
      if (!paperManager) return reply({ message: "این بخش فقط برای مدیر مدرسه و معاون اجرایی مجاز است." }, 403);
      const { data: plans, error: plansError } = await admin.from("school_exam_plans")
        .select("id,title,status,schedule").eq("school_id", schoolId).eq("status", "published")
        .order("published_at", { ascending: false }).limit(30);
      if (plansError) throw plansError;
      const assignments: any[] = [];
      for (const plan of plans ?? []) {
        const exams = Array.isArray(plan.schedule) ? plan.schedule : [];
        for (const exam of exams) {
          const grade = normalize(exam.grade), subject = clean(exam.subject, 100);
          if (!grade || !subject) continue;
          const pupils = await getStudentsForGrade(admin, schoolId, grade);
          const classes = [...new Set(pupils.map((pupil: any) => clean(pupil.class_name, 80)).filter(Boolean))];
          for (const class_name of classes) assignments.push({ class_name, subject });
        }
      }
      const uniqueAssignments = [...new Map(assignments.map(item => [item.class_name + "|" + item.subject, item])).values()];
      return reply({ ok: true, assignments: uniqueAssignments,
        plans: (plans ?? []).map((plan: any) => ({ id: plan.id, title: plan.title,
          exams: (Array.isArray(plan.schedule) ? plan.schedule : []).map((item: any) => ({
            grade: item.grade, subject: item.subject, exam_date: item.exam_date,
            start_time: item.start_time, end_time: item.end_time, duration_minutes: item.duration_minutes,
          })) })) });
    }

    if (action === "paper_exam_roster") {
      if (!paperManager) return reply({ message: "صدور برگهٔ گروهی فقط برای مدیر مدرسه و معاون اجرایی مجاز است." }, 403);
      const planId = clean(body.plan_id, 64);
      const subject = clean(body.subject, 100);
      const examDate = clean(body.exam_date, 10);
      const startTime = clean(body.start_time, 5);
      const endTime = clean(body.end_time, 5);
      if (!planId || !subject || !examDate || !startTime || !endTime) {
        return reply({ message: "برنامه، درس، تاریخ و ساعت آزمون کامل نیست." }, 400);
      }
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,schedule,status,excluded_student_ids").eq("id", planId).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "published") return reply({ message: "فقط برنامهٔ امتحانی منتشرشده قابل استفاده است." }, 409);
      const exams = (Array.isArray(plan.schedule) ? plan.schedule : []).filter((item: any) =>
        normalize(item.subject) === normalize(subject) &&
        clean(item.exam_date, 10) === examDate &&
        clean(item.start_time, 5) === startTime &&
        clean(item.end_time, 5) === endTime &&
        normalize(item.grade)
      );
      if (!exams.length) return reply({ message: "برای این درس و نوبت زمانی آزمونی در برنامه پیدا نشد." }, 404);
      const excludedIds = new Set((Array.isArray(plan.excluded_student_ids) ? plan.excluded_student_ids : []).map((value: unknown) => String(value)));
      const gradeMap = new Map<string, { exam: any; pupils: any[] }>();
      for (const exam of exams) {
        const grade = clean(exam.grade, 40);
        if (!gradeMap.has(grade)) gradeMap.set(grade, { exam, pupils: (await getStudentsForGrade(admin, schoolId, grade)).filter((pupil: any) => !excludedIds.has(String(pupil.id))) });
      }
      const roster: any[] = [];
      for (const [grade, group] of gradeMap) {
        const examKey = planId + "|" + clean(group.exam.grade, 40) + "|" + clean(group.exam.subject, 100) + "|" + clean(group.exam.exam_date, 10);
        const ids = group.pupils.map((pupil: any) => pupil.id);
        if (!ids.length) continue;
        const { data: seats, error: seatError } = await admin.from("exam_seats")
          .select("student_id,seat_no").eq("tenant_school_id", schoolId).eq("exam_name", examKey).in("student_id", ids);
        if (seatError) throw seatError;
        const seatMap = new Map((seats ?? []).map((seat: any) => [String(seat.student_id), seat.seat_no]));
        const photos = await Promise.all(group.pupils.map((pupil: any) => signedStudentPhoto(admin, schoolId, pupil.photo)));
        group.pupils.forEach((pupil: any, index: number) => {
          roster.push({
            student_id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name,
            grade: pupil.grade, class_name: pupil.class_name,
            seat_no: seatMap.get(String(pupil.id)) ?? null, photo_url: photos[index],
          });
        });
      }
      roster.sort((a: any, b: any) => Number(a.seat_no ?? Number.MAX_SAFE_INTEGER) - Number(b.seat_no ?? Number.MAX_SAFE_INTEGER));
      if (!roster.length) return reply({ message: "برای پایه‌های این آزمون دانش‌آموزی در فهرست همین مدرسه پیدا نشد." }, 404);
      return reply({
        ok: true, plan: { id: plan.id, title: plan.title },
        exam: { subject, exam_date: examDate, start_time: startTime, end_time: endTime, grades: [...gradeMap.keys()] },
        teacher_name: "", roster,
      });
    }

    if (action === "paper_roster") {
      if (!paperManager) return reply({ message: "این بخش فقط برای مدیر مدرسه و معاون اجرایی مجاز است." }, 403);
      const planId = clean(body.plan_id, 64);
      const className = clean(body.class_name, 80);
      const subject = clean(body.subject, 100);
      if (!planId || !className || !subject) return reply({ message: "برنامه، کلاس یا درس کامل نیست." }, 400);
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,schedule,status,excluded_student_ids").eq("id", planId).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "published") return reply({ message: "فقط برنامهٔ امتحانی منتشرشده قابل استفاده است." }, 409);
      const excludedIds = new Set((Array.isArray(plan.excluded_student_ids) ? plan.excluded_student_ids : []).map((value: unknown) => String(value)));
      const matchingExams = (Array.isArray(plan.schedule) ? plan.schedule : [])
        .filter((item: any) => normalize(item.grade) && normalize(item.subject) === normalize(subject));
      const gradeCandidates = [...new Set(matchingExams.map((item: any) => normalize(item.grade)))];
      const classMatches: any[][] = [];
      for (const candidateGrade of gradeCandidates) {
        const gradeStudents = (await getStudentsForGrade(admin, schoolId, candidateGrade)).filter((pupil: any) => !excludedIds.has(String(pupil.id)));
        const matches = gradeStudents.filter((pupil: any) => normalize(pupil.class_name) === normalize(className));
        if (matches.length) classMatches.push(matches);
      }
      if (!classMatches.length) return reply({ message: "دانش‌آموزی در این کلاس از فهرست همین مدرسه و پایهٔ آزمون پیدا نشد." }, 404);
      if (classMatches.length > 1) return reply({ message: "نام این کلاس در چند پایه تکرار شده است؛ برای جلوگیری از اختلاط پرونده‌ها، مدیریت باید نام کلاس‌ها را یکتا کند." }, 409);
      const classStudents = classMatches[0];
      const grade = normalize(classStudents[0].grade);
      if (classStudents.some((pupil: any) => normalize(pupil.grade) !== grade)) return reply({ message: "اطلاعات پایهٔ کلاس یکسان نیست؛ ابتدا پرونده‌ها را اصلاح کنید." }, 409);
      const exam = matchingExams.find((item: any) => normalize(item.grade) === grade);
      if (!exam) return reply({ message: "برای این درس و پایه در برنامهٔ منتشرشده آزمونی ثبت نشده است." }, 404);
      const examKey = planId + "|" + clean(exam.grade, 40) + "|" + clean(exam.subject, 100) + "|" + clean(exam.exam_date, 10);
      const ids = classStudents.map((pupil: any) => pupil.id);
      const { data: seats, error: seatError } = await admin.from("exam_seats")
        .select("student_id,seat_no").eq("tenant_school_id", schoolId).eq("exam_name", examKey).in("student_id", ids);
      if (seatError) throw seatError;
      const seatMap = new Map((seats ?? []).map((seat: any) => [String(seat.student_id), seat.seat_no]));
      const photoUrls = await Promise.all(classStudents.map((pupil: any) => signedStudentPhoto(admin, schoolId, pupil.photo)));
      const roster = classStudents.map((pupil: any, index: number) => ({
        student_id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name,
        grade: pupil.grade, class_name: pupil.class_name, seat_no: seatMap.get(String(pupil.id)) ?? null,
        photo_url: photoUrls[index],
      }));
      const { data: teacherRows, error: teacherError } = await admin.from("weekly_schedule_entries")
        .select("class_name,subject,teacher_name").eq("tenant_school_id", schoolId).limit(2000);
      if (teacherError) throw teacherError;
      const { teacherName, candidates: teacherCandidates } = findScheduledTeacher(teacherRows ?? [], className, subject);
      if (!teacherName && teacherCandidates.length > 1) {
        return reply({ message: "برای این کلاس و درس بیش از یک دبیر در برنامهٔ هفتگی پیدا شد؛ مدیریت باید دبیر مسئول آزمون را مشخص کند.", teacher_candidates: teacherCandidates }, 409);
      }
      if (!teacherName) return reply({ message: "برای این کلاس و درس، دبیر متناظر در برنامهٔ هفتگی پیدا نشد؛ نام کلاس و عنوان درس را با برنامه هفتگی تطبیق دهید." }, 409);
      return reply({ ok: true, plan: { id: plan.id, title: plan.title }, exam, teacher_name: teacherName, roster });
    }

    if (action === "student_list") {
      if (!student) return reply({ message: "این بخش فقط برای دانش‌آموزان است." }, 403);
      const nationalCode = normalizeNationalCode(profile.national_code);
      if (!nationalCode) return reply({ message: "شناسهٔ دانش‌آموزی حساب پیدا نشد." }, 403);
      let pupil: any;
      try { pupil = await findSchoolStudentByNationalCode(admin, schoolId, profile.national_code); }
      catch { return reply({ message: "پروندهٔ یکتای دانش‌آموز با کد ملی حساب در این مدرسه پیدا نشد." }, 404); }
      const { data: plans, error } = await admin.from("school_exam_plans").select("id,title,start_date,end_date,schedule,published_at,student_cards_released,excluded_student_ids")
        .eq("school_id", schoolId).eq("status", "published").eq("student_cards_released", true)
        .order("published_at", { ascending: false }).limit(50);
      if (error) throw error;
      const { data: seats, error: seatError } = await admin.from("exam_seats")
        .select("exam_name,seat_no").eq("tenant_school_id", schoolId).eq("student_id", pupil.id);
      if (seatError) throw seatError;
      const seatMap = new Map((seats ?? []).map((seat: any) => [seat.exam_name, seat.seat_no]));
      const photoUrl = await signedStudentPhoto(admin, schoolId, pupil.photo);
      const visiblePlans = (plans ?? []).filter((plan: any) => !(Array.isArray(plan.excluded_student_ids) ? plan.excluded_student_ids : []).map((value: unknown) => String(value)).includes(String(pupil.id)));
      const cards = visiblePlans.map((plan: any) => {
        const exams = (Array.isArray(plan.schedule) ? plan.schedule : [])
          .filter((item: any) => normalize(item.grade) === normalize(pupil.grade))
          .map((item: any) => {
            const examKey = plan.id + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
            return { ...item, seat_no: seatMap.get(examKey) ?? null };
          });
        return { title: plan.title, student: pupil, photo_url: photoUrl, exams };
      }).filter((card: any) => card.exams.length);
      if (cards.some((card: any) => card.exams.some((exam: any) => !exam.seat_no))) {
        return reply({ message: "شمارهٔ صندلی یکی از آزمون‌های برنامه هنوز ثبت نشده است؛ کارت کامل قابل صدور نیست." }, 409);
      }
      const safePupil = { ...pupil }; delete safePupil.photo;
      cards.forEach((card: any) => { card.student = safePupil; });
      return reply({ ok: true, cards, released: visiblePlans.length > 0 });
    }

    if (action === "school_exam_roster") {
      if (!paperManager) return reply({ message: "دریافت فهرست جامع فقط برای مدیر مدرسه و معاون اجرایی مجاز است." }, 403);
      const planId = clean(body.plan_id, 64);
      if (!planId) return reply({ message: "شناسهٔ برنامه مشخص نیست." }, 400);
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,schedule,status,excluded_student_ids").eq("id", planId).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "published") return reply({ message: "فقط برنامهٔ منتشرشده قابل دریافت است." }, 409);
      const schedule = Array.isArray(plan.schedule) ? plan.schedule : [];
      const grades = [...new Set(schedule.map((item: any) => clean(item.grade, 40)).filter(Boolean))];
      const excludedIds = new Set((Array.isArray(plan.excluded_student_ids) ? plan.excluded_student_ids : []).map((value: unknown) => String(value)));
      const pupilsByGrade = new Map<string, any[]>();
      for (const grade of grades) pupilsByGrade.set(grade, (await getStudentsForGrade(admin, schoolId, grade)).filter((pupil: any) => !excludedIds.has(String(pupil.id))));
      const examKeys = schedule.map((item: any) =>
        plan.id + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10));
      const seats: any[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin.from("exam_seats")
          .select("student_id,exam_name,seat_no").eq("tenant_school_id", schoolId)
          .in("exam_name", examKeys).range(from, from + 999);
        if (error) throw error;
        seats.push(...(data ?? []));
        if ((data ?? []).length < 1000) break;
      }
      const seatMap = new Map(seats.map((seat: any) => [String(seat.student_id) + "|" + seat.exam_name, seat.seat_no]));
      const roster = [...pupilsByGrade.entries()].flatMap(([grade, pupils]) => pupils.map((pupil: any) => {
        const exams = schedule.filter((item: any) => clean(item.grade, 40) === grade).map((item: any) => {
          const examKey = plan.id + "|" + grade + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
          return {
            subject: clean(item.subject, 100), exam_date: clean(item.exam_date, 10),
            start_time: clean(item.start_time, 5), end_time: clean(item.end_time, 5),
            seat_no: seatMap.get(String(pupil.id) + "|" + examKey) ?? null,
          };
        });
        return {
          student_id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name,
          grade: pupil.grade, class_name: pupil.class_name, exams,
        };
      })).filter((pupil: any) => pupil.exams.length)
        .sort((a: any, b: any) => clean(a.grade, 40).localeCompare(clean(b.grade, 40), "fa") ||
          clean(a.class_name, 80).localeCompare(clean(b.class_name, 80), "fa") ||
          clean(a.first_name, 80).localeCompare(clean(b.first_name, 80), "fa") ||
          clean(a.last_name, 80).localeCompare(clean(b.last_name, 80), "fa"));
      if (roster.some((pupil: any) => pupil.exams.some((exam: any) => !exam.seat_no))) {
        return reply({ message: "شمارهٔ صندلی بعضی از امتحان‌ها ثبت نشده است؛ ابتدا برنامه را دوباره بررسی و منتشر کنید." }, 409);
      }
      return reply({ ok: true, plan: { id: plan.id, title: plan.title }, roster });
    }

    if (!manager && !deputy) return reply({ message: "فقط مدیر و معاونت مجاز به مدیریت برنامهٔ امتحانات هستند." }, 403);

    if (action === "photo_upload") {
      const nationalCode = clean(body.national_code, 30);
      const pupil = await findSchoolStudentByNationalCode(admin, schoolId, nationalCode);
      const photo = decodePhoto(body);
      const path = schoolId + "/" + normalizeNationalCode(nationalCode) + "." + photo.extension;
      const { error: uploadError } = await admin.storage.from("student-photos").upload(path, photo.bytes, {
        contentType: photo.mime, cacheControl: "3600", upsert: true,
      });
      if (uploadError) throw uploadError;
      const { error: updateError } = await admin.from("students").update({ photo: path })
        .eq("id", pupil.id).eq("tenant_school_id", schoolId);
      if (updateError) throw updateError;
      return reply({ ok: true, student: { id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name, national_code: pupil.national_code }, path });
    }

    if (action === "photo_status") {
      const counts = new Map<string, { total: number; with_photo: number }>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin.from("students").select("grade,photo")
          .eq("tenant_school_id", schoolId).order("grade", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        const batch = data ?? [];
        for (const pupil of batch) {
          const grade = clean(pupil.grade, 40) || "بدون پایه";
          const entry = counts.get(grade) ?? { total: 0, with_photo: 0 };
          entry.total++;
          if (clean(pupil.photo, 500)) entry.with_photo++;
          counts.set(grade, entry);
        }
        if (batch.length < 1000) break;
      }
      return reply({ ok: true, counts: [...counts.entries()].map(([grade, value]) => ({ grade, ...value, missing: value.total - value.with_photo })) });
    }

    if (action === "entry_cards") {
      const id = clean(body.id, 64);
      if (!id) return reply({ message: "شناسهٔ برنامه مشخص نیست." }, 400);
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,grade_plans,schedule,status,excluded_student_ids").eq("id", id).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "published") return reply({ message: "کارت فقط برای برنامهٔ منتشرشده صادر می‌شود." }, 409);
      // PostgREST returns at most 1,000 rows by default. A plan with
      // 100 students and 11 exams already has 1,100 seat rows, so fetch
      // every page explicitly before validating or rendering entry cards.
      const seats: any[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data: batch, error: seatError } = await admin.from("exam_seats")
          .select("student_id,exam_name,seat_no")
          .eq("tenant_school_id", schoolId)
          .like("exam_name", id + "|%")
          .order("exam_name", { ascending: true })
          .order("student_id", { ascending: true })
          .range(offset, offset + 499);
        if (seatError) throw seatError;
        const page = batch ?? [];
        seats.push(...page);
        if (page.length < 500) break;
      }
      const seatMap = new Map(seats.map((seat: any) => [String(seat.student_id) + "|" + seat.exam_name, seat.seat_no]));
      const cards: any[] = [];
      const excludedIds = new Set((Array.isArray(plan.excluded_student_ids) ? plan.excluded_student_ids : []).map((value: unknown) => String(value)));
      const grades = Array.isArray(plan.grade_plans) ? plan.grade_plans : [];
      for (const gradePlan of grades) {
        const grade = clean(gradePlan.grade, 40);
        const pupils = (await getStudentsForGrade(admin, schoolId, grade)).filter((pupil: any) => !excludedIds.has(String(pupil.id)));
        const exams = (Array.isArray(plan.schedule) ? plan.schedule : []).filter((item: any) => normalize(item.grade) === normalize(grade));
        for (const pupil of pupils) {
          const cardExams = exams.map((item: any) => {
            const examKey = id + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
            return { ...item, seat_no: seatMap.get(String(pupil.id) + "|" + examKey) ?? null };
          });
          if (cardExams.some((exam: any) => !exam.seat_no)) throw new Error("شمارهٔ صندلی یکی از آزمون‌های پایه " + grade + " برای همهٔ دانش‌آموزان ثبت نشده است.");
          cards.push({
            student: { id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name, father_name: pupil.father_name,
              national_code: pupil.national_code, grade: pupil.grade, class_name: pupil.class_name },
            _photo_path: pupil.photo, title: plan.title, exams: cardExams,
          });
        }
      }
      const photoUrls = await Promise.all(cards.map((card: any) => signedStudentPhoto(admin, schoolId, card._photo_path)));
      cards.forEach((card: any, index: number) => { card.photo_url = photoUrls[index]; delete card._photo_path; });
      return reply({ ok: true, plan: { id: plan.id, title: plan.title }, cards, card_count: cards.length });
    }
    if (action === "grade_options") {
      const found = new Set<string>();
      const grades: string[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin.from("students").select("grade")
          .eq("tenant_school_id", schoolId).order("grade", { ascending: true }).range(from, from + 999);
        if (error) throw error;
        const batch = data ?? [];
        for (const pupil of batch) {
          const grade = clean(pupil.grade, 40);
          if (grade && !found.has(grade)) { found.add(grade); grades.push(grade); }
        }
        if (batch.length < 1000) break;
      }
      return reply({ ok: true, grades });
    }
    if (action === "grade_counts") {
      if (!Array.isArray(body.grades) || !body.grades.length || body.grades.length > 20) return reply({ message: "فهرست پایه‌ها معتبر نیست." }, 400);
      const unique: string[] = [];
      for (const rawGrade of body.grades as unknown[]) {
        const grade = clean(rawGrade, 40);
        if (!grade || unique.includes(grade)) return reply({ message: "نام پایه‌ها باید کامل و یکتا باشد." }, 400);
        unique.push(grade);
      }
      const counts = [];
      for (const grade of unique) {
        const pupils = await getStudentsForGrade(admin, schoolId, grade);
        counts.push({ grade, student_count: pupils.length, seat_from: pupils.length ? 1 : null, seat_to: pupils.length || null, class_count: new Set(pupils.map((p: any) => clean(p.class_name, 80)).filter(Boolean)).size });
      }
      return reply({ ok: true, counts });
    }
    if (action === "grade_roster") {
      if (!manager) return reply({ message: "دریافت فهرست برای تعیین غایبان فقط با تأیید مدیر مدرسه مجاز است." }, 403);
      if (!Array.isArray(body.grades) || !body.grades.length || body.grades.length > 20) {
        return reply({ message: "فهرست پایه‌ها معتبر نیست." }, 400);
      }
      const grades = [...new Set((body.grades as unknown[]).map((value: unknown) => clean(value, 40)).filter(Boolean))];
      if (!grades.length) return reply({ message: "حداقل یک پایه باید انتخاب شود." }, 400);
      const students: any[] = [];
      for (const grade of grades) {
        const pupils = await getStudentsForGrade(admin, schoolId, grade);
        pupils.forEach((pupil: any) => students.push({
          id: pupil.id, first_name: pupil.first_name, last_name: pupil.last_name,
          grade: pupil.grade, class_name: pupil.class_name,
        }));
      }
      return reply({ ok: true, students });
    }
    if (action === "list") {
      const { data, error } = await admin.from("school_exam_plans")
        .select("id,title,start_date,end_date,allowed_weekdays,holidays,grade_plans,schedule,status,published_at,updated_at,student_cards_released,seating_config")
        .eq("school_id", schoolId).order("updated_at", { ascending: false }).limit(50);
      if (error) throw error;
      return reply({ ok: true, plans: data ?? [], can_publish: manager });
    }
    if (action === "set_student_card_release") {
      if (!manager) return reply({ message: "صدور مجوز مشاهده کارت دانش‌آموزان فقط با تأیید مدیر مدرسه انجام می‌شود." }, 403);
      const id = clean(body.id, 64);
      if (!id || typeof body.released !== "boolean") return reply({ message: "برنامه یا وضعیت مجوز معتبر نیست." }, 400);
      const { data: updated, error: updateError } = await admin.from("school_exam_plans").update({
        student_cards_released: body.released, updated_at: new Date().toISOString(),
      }).eq("id", id).eq("school_id", schoolId).eq("status", "published")
        .select("id,student_cards_released").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) return reply({ message: "فقط برنامهٔ منتشرشدهٔ همین مدرسه قابل تغییر است." }, 409);
      return reply({ ok: true, student_cards_released: updated.student_cards_released });
    }
    if (action === "reopen") {
      if (!manager) return reply({ message: "بازکردن برنامهٔ منتشرشده برای ویرایش فقط با تأیید مدیر مدرسه انجام می‌شود." }, 403);
      const id = clean(body.id, 64);
      if (!id) return reply({ message: "شناسهٔ برنامه مشخص نیست." }, 400);
      const { data: existing, error: findError } = await admin.from("school_exam_plans")
        .select("id,status").eq("id", id).eq("school_id", schoolId).maybeSingle();
      if (findError) throw findError;
      if (!existing) return reply({ message: "برنامهٔ موردنظر در این مدرسه پیدا نشد." }, 404);
      if (existing.status === "draft") return reply({ ok: true, status: "draft" });
      if (existing.status === "published") {
        const { data: editing, error: lockError } = await admin.from("school_exam_plans").update({
          status: "editing", student_cards_released: false, updated_at: new Date().toISOString(),
        }).eq("id", id).eq("school_id", schoolId).eq("status", "published")
          .select("id").maybeSingle();
        if (lockError) throw lockError;
        if (!editing) return reply({ message: "وضعیت برنامه تغییر کرده است؛ فهرست را تازه‌سازی و دوباره تلاش کنید." }, 409);
      } else if (existing.status !== "editing") {
        return reply({ message: "وضعیت فعلی برنامه اجازهٔ ویرایش نمی‌دهد." }, 409);
      }
      const { error: deleteError } = await admin.from("exam_seats").delete()
        .eq("tenant_school_id", schoolId).like("exam_name", id + "|%");
      if (deleteError) throw deleteError;
      const { data: reopened, error: reopenError } = await admin.from("school_exam_plans").update({
        status: "draft", published_at: null, published_by: null, excluded_student_ids: [], updated_at: new Date().toISOString(),
      }).eq("id", id).eq("school_id", schoolId).eq("status", "editing")
        .select("id,status").maybeSingle();
      if (reopenError) throw reopenError;
      if (!reopened) return reply({ message: "برنامه برای ویرایش موقتاً متوقف شده است؛ دوباره گزینهٔ ویرایش را بزنید تا عملیات تکمیل شود." }, 409);
      return reply({ ok: true, status: "draft" });
    }
    if (action === "save_grade") {
      const title = clean(body.title, 160);
      const gradePlan = body.grade_plan;
      const grade = clean(gradePlan?.grade, 40);
      if (!title || !grade || !Array.isArray(gradePlan?.subjects) || !Array.isArray(body.schedule) || !body.schedule.length) {
        return reply({ message: "پایه، فهرست دروس و ردیف‌های برنامه برای ذخیره مستقل کامل نیست." }, 400);
      }
      const gradePayload = { title, grade_plans: [gradePlan], schedule: body.schedule };
      const validatedGrade = validatePlan(gradePayload);
      if (body.schedule.some((item: any) => clean(item.grade, 40) !== grade)) {
        return reply({ message: "همه ردیف‌های ارسالی باید متعلق به همان پایه باشند." }, 400);
      }
      const id = clean(body.id, 64);
      if (id) {
        const { data: existing, error: findError } = await admin.from("school_exam_plans")
          .select("id,status,grade_plans,schedule").eq("id", id).eq("school_id", schoolId).maybeSingle();
        if (findError) throw findError;
        if (!existing) return reply({ message: "برنامهٔ موردنظر در این مدرسه پیدا نشد." }, 404);
        if (existing.status !== "draft") return reply({ message: "فقط پیش‌نویس برنامه را می‌توان جداگانه ویرایش کرد." }, 409);
        const existingGrades = Array.isArray(existing.grade_plans) ? existing.grade_plans : [];
        const existingSchedule = Array.isArray(existing.schedule) ? existing.schedule : [];
        const mergedGrades = [...existingGrades.filter((item: any) => clean(item.grade, 40) !== grade), gradePlan];
        const mergedSchedule = [...existingSchedule.filter((item: any) => clean(item.grade, 40) !== grade), ...body.schedule];
        const validated = validatePlan({ title, grade_plans: mergedGrades, schedule: mergedSchedule });
        const { data, error } = await admin.from("school_exam_plans").update({
          title, start_date: validated.start, end_date: validated.end,
          allowed_weekdays: validated.weekdays, holidays: [],
          grade_plans: mergedGrades, schedule: mergedSchedule, seating_config: normalizeSeatingConfig(body.seating_config), updated_at: new Date().toISOString(),
        }).eq("id", id).eq("school_id", schoolId).eq("status", "draft")
          .select("id,title,status,updated_at").single();
        if (error) throw error;
        return reply({ ok: true, plan: data, saved_grade: grade });
      }
      const { data, error } = await admin.from("school_exam_plans").insert({
        school_id: schoolId, title, start_date: validatedGrade.start, end_date: validatedGrade.end,
        allowed_weekdays: validatedGrade.weekdays, holidays: [],
        grade_plans: [gradePlan], schedule: body.schedule, seating_config: normalizeSeatingConfig(body.seating_config), status: "draft", created_by: auth.user.id,
      }).select("id,title,status,updated_at").single();
      if (error) throw error;
      return reply({ ok: true, plan: data, saved_grade: grade });
    }
    if (action === "save") {
      const validated = validatePlan(body);
      const id = clean(body.id, 64);
      if (id) {
        const { data: existing, error: findError } = await admin.from("school_exam_plans")
          .select("id,status").eq("id", id).eq("school_id", schoolId).maybeSingle();
        if (findError) throw findError;
        if (!existing) return reply({ message: "برنامهٔ موردنظر در این مدرسه پیدا نشد." }, 404);
        if (existing.status !== "draft") return reply({ message: "برنامهٔ منتشرشده قفل است و بدون فرایند اصلاح مدیر تغییر نمی‌کند." }, 409);
        const { data, error } = await admin.from("school_exam_plans").update({
          title: validated.title, start_date: validated.start, end_date: validated.end,
          allowed_weekdays: validated.weekdays, holidays: [],
          grade_plans: body.grade_plans, schedule: body.schedule, seating_config: normalizeSeatingConfig(body.seating_config), updated_at: new Date().toISOString(),
        }).eq("id", id).eq("school_id", schoolId).eq("status", "draft")
          .select("id,title,status,updated_at").single();
        if (error) throw error;
        return reply({ ok: true, plan: data });
      }
      const { data, error } = await admin.from("school_exam_plans").insert({
        school_id: schoolId, title: validated.title, start_date: validated.start, end_date: validated.end,
        allowed_weekdays: validated.weekdays, holidays: [],
        grade_plans: body.grade_plans, schedule: body.schedule, seating_config: normalizeSeatingConfig(body.seating_config), status: "draft", created_by: auth.user.id,
      }).select("id,title,status,updated_at").single();
      if (error) throw error;
      return reply({ ok: true, plan: data });
    }
    if (action === "publish") {
      if (!manager) return reply({ message: "انتشار نهایی فقط با تأیید مدیر مدرسه انجام می‌شود." }, 403);
      const id = clean(body.id, 64);
      if (!id) return reply({ message: "شناسهٔ برنامه مشخص نیست." }, 400);
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,grade_plans,schedule,status,start_date,seating_config").eq("id", id).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "draft") return reply({ message: "برنامهٔ پیش‌نویس پیدا نشد یا قبلاً منتشر شده است." }, 409);

      const seatingConfig = normalizeSeatingConfig(body.seating_config ?? plan.seating_config);
      const capacity = seatingConfig.hall_count * seatingConfig.seats_per_hall;
      const pupilsByGrade = new Map<string, any[]>();
      const sessionGroups = new Map<string, any[]>();
      for (const item of (Array.isArray(plan.schedule) ? plan.schedule : [])) {
        const grade = clean(item.grade, 40);
        if (!pupilsByGrade.has(grade)) {
          const pupils = await getStudentsForGrade(admin, schoolId, grade);
          if (!pupils.length) throw new Error("برای پایه " + grade + " دانش‌آموزی ثبت نشده است؛ انتشار متوقف شد.");
          pupilsByGrade.set(grade, pupils);
        }
        const sessionKey = [clean(item.exam_date, 10), clean(item.start_time, 5), clean(item.end_time, 5)].join("|");
        const rows = sessionGroups.get(sessionKey) ?? [];
        rows.push(item);
        sessionGroups.set(sessionKey, rows);
      }

      const allPupils = [...new Map<string, any>([...pupilsByGrade.values()].flat().map((pupil: any) => [String(pupil.id), pupil] as [string, any])).values()];
      const excludedRaw = Array.isArray(body.excluded_student_ids) ? body.excluded_student_ids.map((value: unknown) => String(value)) : [];
      const excludedIds = new Set<string>(excludedRaw);
      if (excludedIds.size !== excludedRaw.length) throw new Error("فهرست غایبان نباید شناسهٔ تکراری داشته باشد.");
      const allIds = new Set<string>(allPupils.map((pupil: any) => String(pupil.id)));
      if ([...excludedIds].some(studentId => !allIds.has(studentId))) {
        throw new Error("یکی از غایبان انتخاب‌شده در فهرست پایه‌های همین برنامه وجود ندارد.");
      }
      if (allPupils.length < capacity) {
        throw new Error("تعداد دانش‌آموزان از ظرفیت " + capacity + " صندلی کمتر است؛ ظرفیت یا پایه‌های برنامه را بررسی کنید.");
      }
      const attendingCount = allPupils.length - excludedIds.size;
      if (![capacity, capacity - 2].includes(attendingCount)) {
        throw new Error("برای ظرفیت " + capacity + " صندلی، تعداد حاضرین باید " + capacity + " یا " + (capacity - 2) + " نفر باشد؛ تعداد فعلی: " + attendingCount + ".");
      }
      const secureRandom = () => {
        const bytes = new Uint32Array(1);
        crypto.getRandomValues(bytes);
        return bytes[0] / 0x100000000;
      };
      const assignments: any[] = [];
      const sessionSeatingSummaries: any[] = [];
      const orderedSessions = [...sessionGroups.entries()].sort(([a], [b]) => a.localeCompare(b));

      for (const [sessionKey, rows] of orderedSessions) {
        const participants: any[] = [];
        const seenStudents = new Set<string>();
        for (const item of rows) {
          const grade = clean(item.grade, 40);
          const examKey = plan.id + "|" + grade + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
          for (const pupil of (pupilsByGrade.get(grade) ?? []).filter((student: any) => !excludedIds.has(String(student.id)))) {
            const studentId = String(pupil.id);
            if (seenStudents.has(studentId)) {
              throw new Error("یک دانش‌آموز در بیش از یک ردیف از یک نوبت امتحانی قرار گرفته است؛ تاریخ و ساعت آزمون‌ها را بررسی کنید.");
            }
            seenStudents.add(studentId);
            participants.push({
              student_id: pupil.id, grade: pupil.grade, exam_name: examKey,
              subject: clean(item.subject, 100), exam_date: clean(item.exam_date, 10),
              class_name: clean(pupil.class_name, 80), tenant_school_id: schoolId,
            });
          }
        }
        const sessionSeating = buildExamSeating(
          participants.map((participant: any) => ({ id: participant.student_id, grade: participant.grade })),
          seatingConfig,
          secureRandom,
        );
        sessionSeatingSummaries.push({
          session_key: sessionKey,
          halls: sessionSeating.halls,
          pair_counts: sessionSeating.pair_counts,
        });
        const sessionSeatByStudent = new Map<string, string>(
          sessionSeating.assignments.map((entry: any) => [String(entry.student_id), String(entry.seat_no)] as [string, string]),
        );
        assignments.push(...participants.map((participant: any) => {
          const seatNo = sessionSeatByStudent.get(String(participant.student_id));
          if (!seatNo) throw new Error("برای یکی از دانش‌آموزان این نوبت شمارهٔ صندلی ساخته نشد.");
          const { grade: _grade, ...examSeat } = participant;
          return { ...examSeat, seat_no: seatNo };
        }));
      }

      try {
        for (let offset = 0; offset < assignments.length; offset += 500) {
          const { error: insertError } = await admin.from("exam_seats").insert(assignments.slice(offset, offset + 500));
          if (insertError) throw insertError;
        }
      } catch (allocationError) {
        await admin.from("exam_seats").delete().eq("tenant_school_id", schoolId).like("exam_name", plan.id + "|%");
        throw allocationError;
      }
      const { data, error } = await admin.from("school_exam_plans").update({
        status: "published", published_by: auth.user.id, published_at: new Date().toISOString(),
        seating_config: seatingConfig, excluded_student_ids: [...excludedIds], updated_at: new Date().toISOString(),
      }).eq("id", id).eq("school_id", schoolId).eq("status", "draft")
        .select("id,title,status,published_at").maybeSingle();
      if (error || !data) {
        await admin.from("exam_seats").delete().eq("tenant_school_id", schoolId).like("exam_name", plan.id + "|%");
        if (error) throw error;
        return reply({ message: "انتشار برنامه انجام نشد؛ شماره‌های صندلی پاک‌سازی شدند." }, 409);
      }
      return reply({
        ok: true, plan: data, allocated_seats: assignments.length,
        attending_students: attendingCount, excluded_students: excludedIds.size,
        halls: sessionSeatingSummaries[0]?.halls ?? [],
        pair_counts: sessionSeatingSummaries[0]?.pair_counts ?? {},
        session_seating: sessionSeatingSummaries,
      });
    }
    return reply({ message: "عملیات درخواستی شناخته نشد." }, 400);
  } catch (error) {
    console.error("exam-planner failure", error);
    return reply({ message: error instanceof Error ? error.message : "عملیات برنامهٔ امتحانات ناموفق بود." }, 500);
  }
});
