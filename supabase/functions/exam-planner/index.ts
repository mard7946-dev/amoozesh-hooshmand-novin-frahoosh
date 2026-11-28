import { createClient } from "npm:@supabase/supabase-js@2";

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
async function getStudentsForGrade(admin: any, schoolId: string, grade: string) {
  const all: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("students").select("id,class_name")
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
      .select("auth_user_id,role,national_code,tenant_school_id").eq("auth_user_id", auth.user.id).maybeSingle();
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
    const body = await req.json().catch(() => ({}));
    const action = clean(body.action, 40);

    if (action === "student_list") {
      if (!student) return reply({ message: "این بخش فقط برای دانش‌آموزان است." }, 403);
      const nationalCode = clean(profile.national_code, 20);
      if (!nationalCode) return reply({ message: "شناسهٔ دانش‌آموزی حساب پیدا نشد." }, 403);
      const { data: pupil, error: pupilError } = await admin.from("students")
        .select("id,grade,class_name").eq("tenant_school_id", schoolId).eq("national_code", nationalCode).maybeSingle();
      if (pupilError || !pupil) return reply({ message: "پروندهٔ دانش‌آموز در این مدرسه پیدا نشد." }, 404);
      const { data: plans, error } = await admin.from("school_exam_plans").select("id,title,start_date,end_date,schedule,published_at")
        .eq("school_id", schoolId).eq("status", "published").order("published_at", { ascending: false }).limit(50);
      if (error) throw error;
      const { data: seats, error: seatError } = await admin.from("exam_seats")
        .select("exam_name,seat_no").eq("tenant_school_id", schoolId).eq("student_id", pupil.id);
      if (seatError) throw seatError;
      const seatMap = new Map((seats ?? []).map((seat: any) => [seat.exam_name, seat.seat_no]));
      const schedules = (plans ?? []).flatMap((p: any) => (Array.isArray(p.schedule) ? p.schedule : [])
        .filter((item: any) => normalize(item.grade) === normalize(pupil.grade))
        .map((item: any) => {
          const examKey = p.id + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
          return { ...item, seat_no: seatMap.get(examKey) ?? null, plan_id: p.id, plan_title: p.title, period_start: p.start_date, period_end: p.end_date };
        }));
      return reply({ ok: true, student: { grade: pupil.grade, class_name: pupil.class_name }, schedules });
    }

    if (!manager && !deputy) return reply({ message: "فقط مدیر و معاونت مجاز به مدیریت برنامهٔ امتحانات هستند." }, 403);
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
    if (action === "list") {
      const { data, error } = await admin.from("school_exam_plans")
        .select("id,title,start_date,end_date,allowed_weekdays,holidays,grade_plans,schedule,status,published_at,updated_at")
        .eq("school_id", schoolId).order("updated_at", { ascending: false }).limit(50);
      if (error) throw error;
      return reply({ ok: true, plans: data ?? [], can_publish: manager });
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
          status: "editing", updated_at: new Date().toISOString(),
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
        status: "draft", published_at: null, published_by: null, updated_at: new Date().toISOString(),
      }).eq("id", id).eq("school_id", schoolId).eq("status", "editing")
        .select("id,status").maybeSingle();
      if (reopenError) throw reopenError;
      if (!reopened) return reply({ message: "برنامه برای ویرایش موقتاً متوقف شده است؛ دوباره گزینهٔ ویرایش را بزنید تا عملیات تکمیل شود." }, 409);
      return reply({ ok: true, status: "draft" });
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
          grade_plans: body.grade_plans, schedule: body.schedule, updated_at: new Date().toISOString(),
        }).eq("id", id).eq("school_id", schoolId).eq("status", "draft")
          .select("id,title,status,updated_at").single();
        if (error) throw error;
        return reply({ ok: true, plan: data });
      }
      const { data, error } = await admin.from("school_exam_plans").insert({
        school_id: schoolId, title: validated.title, start_date: validated.start, end_date: validated.end,
        allowed_weekdays: validated.weekdays, holidays: [],
        grade_plans: body.grade_plans, schedule: body.schedule, status: "draft", created_by: auth.user.id,
      }).select("id,title,status,updated_at").single();
      if (error) throw error;
      return reply({ ok: true, plan: data });
    }
    if (action === "publish") {
      if (!manager) return reply({ message: "انتشار نهایی فقط با تأیید مدیر مدرسه انجام می‌شود." }, 403);
      const id = clean(body.id, 64);
      if (!id) return reply({ message: "شناسهٔ برنامه مشخص نیست." }, 400);
      const { data: plan, error: planError } = await admin.from("school_exam_plans")
        .select("id,title,grade_plans,schedule,status,start_date").eq("id", id).eq("school_id", schoolId).maybeSingle();
      if (planError) throw planError;
      if (!plan || plan.status !== "draft") return reply({ message: "برنامهٔ پیش‌نویس پیدا نشد یا قبلاً منتشر شده است." }, 409);
      const assignments: any[] = [];
      const previousSeatByGrade = new Map<string, Map<number, number>>();
      for (const item of (Array.isArray(plan.schedule) ? plan.schedule : [])) {
        const pupils = await getStudentsForGrade(admin, schoolId, clean(item.grade, 40));
        if (!pupils.length) throw new Error("برای پایه " + clean(item.grade, 40) + " دانش‌آموزی ثبت نشده است؛ انتشار متوقف شد.");
        const previous = previousSeatByGrade.get(clean(item.grade, 40)) ?? new Map<number, number>();
        let shuffled = [...pupils];
        const shuffle = (list: any[]) => {
          const copy = [...list];
          for (let i = copy.length - 1; i > 0; i--) {
            const bytes = new Uint32Array(1); crypto.getRandomValues(bytes);
            const j = bytes[0] % (i + 1); [copy[i], copy[j]] = [copy[j], copy[i]];
          }
          return copy;
        };
        if (previous.size) {
          let valid = false;
          for (let attempt = 0; attempt < 100 && !valid; attempt++) {
            shuffled = shuffle(pupils);
            valid = shuffled.every((pupil: any, index: number) => previous.get(pupil.id) !== index + 1);
          }
          if (!valid) {
            const ordered = [...pupils].sort((a: any, b: any) => (previous.get(a.id) ?? 0) - (previous.get(b.id) ?? 0));
            shuffled = ordered.reverse();
            if (shuffled.some((pupil: any, index: number) => previous.get(pupil.id) === index + 1)) {
              shuffled = [...pupils].sort((a: any, b: any) => a.id - b.id);
              const seats = shuffled.map((pupil: any) => ({ pupil, seat: ((previous.get(pupil.id) ?? 0) % pupils.length) + 1 }));
              seats.sort((a: any, b: any) => a.seat - b.seat);
              shuffled = seats.map((entry: any) => entry.pupil);
            }
          }
        }
        const next = new Map<number, number>();
        const examKey = plan.id + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10);
        shuffled.forEach((pupil: any, index: number) => {
          const seat = index + 1;
          next.set(pupil.id, seat);
          assignments.push({
            student_id: pupil.id, exam_name: examKey, seat_no: String(seat),
            subject: clean(item.subject, 100), exam_date: clean(item.exam_date, 10),
            class_name: clean(pupil.class_name, 80), tenant_school_id: schoolId,
          });
        });
        previousSeatByGrade.set(clean(item.grade, 40), next);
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
        status: "published", published_by: auth.user.id, published_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", id).eq("school_id", schoolId).eq("status", "draft")
        .select("id,title,status,published_at").maybeSingle();
      if (error || !data) {
        await admin.from("exam_seats").delete().eq("tenant_school_id", schoolId).like("exam_name", plan.id + "|%");
        if (error) throw error;
        return reply({ message: "انتشار برنامه انجام نشد؛ شماره‌های صندلی پاک‌سازی شدند." }, 409);
      }
      return reply({ ok: true, plan: data, allocated_seats: assignments.length });
    }
    return reply({ message: "عملیات درخواستی شناخته نشد." }, 400);
  } catch (error) {
    console.error("exam-planner failure", error);
    return reply({ message: error instanceof Error ? error.message : "عملیات برنامهٔ امتحانات ناموفق بود." }, 500);
  }
});
