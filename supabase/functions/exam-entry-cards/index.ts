import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, max = 160) => String(v ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim().slice(0, max);
const allowedRoles = new Set(["executive", "manager"]);

function classRosterNumber(value: unknown): number | null {
 const normalized=String(value??"").trim().replace(/[۰-۹]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
 const match=normalized.match(/(?:^|\/)\s*(\d+)\s*$/)??normalized.match(/(\d+)\s*$/);
 return match?Number(match[1]):null;
}
function sortPupilsByClassRoster(pupils: any[]) {
 return [...pupils].map((pupil,rosterIndex)=>({pupil,rosterIndex})).sort((left,right)=>{
  const leftClass=String(left.pupil.class_name??"").trim(),rightClass=String(right.pupil.class_name??"").trim();
  const leftNumber=classRosterNumber(leftClass),rightNumber=classRosterNumber(rightClass);
  if(leftNumber!==null&&rightNumber!==null&&leftNumber!==rightNumber)return leftNumber-rightNumber;
  return leftClass.localeCompare(rightClass,"fa",{numeric:true,sensitivity:"base"})||left.rosterIndex-right.rosterIndex;
 }).map(entry=>entry.pupil);
}
function buildFixedStudentNumberMap(pupils: any[]): Map<string, string> {
 return new Map(sortPupilsByClassRoster(pupils).map((pupil,index)=>[String(pupil.id),String(index+1)]));
}
async function signedStudentPhoto(admin: any, schoolId: string, path: unknown) {
  const storedPath = clean(path, 500);
  if (!storedPath || !storedPath.startsWith(schoolId + "/")) return null;
  const { data, error } = await admin.storage.from("student-photos").createSignedUrl(storedPath, 3600);
  if (error) {
    console.error("exam entry card photo signed URL failed", error.message);
    return null;
  }
  return data?.signedUrl ?? null;
}



Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return reply({ message: "نشست ورود معتبر نیست؛ دوباره وارد شوید." }, 401);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  if (!url || !serviceKey || !anonKey) return reply({ message: "سرویس کارت آزمون موقتاً در دسترس نیست." }, 503);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !authData.user) return reply({ message: "نشست ورود منقضی یا نامعتبر است." }, 401);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const userId = authData.user.id;
  const { data: profile, error: profileError } = await admin.from("account_settings")
    .select("tenant_school_id,role").eq("auth_user_id", userId).maybeSingle();
  if (profileError || !profile?.tenant_school_id) return reply({ message: "اتصال حساب به مدرسه تأیید نشد." }, 403);

  const { data: memberships, error: membershipError } = await admin.from("school_memberships")
    .select("role").eq("school_id", profile.tenant_school_id).eq("auth_user_id", userId).eq("is_active", true);
  if (membershipError) return reply({ message: "بررسی سمت سازمانی انجام نشد." }, 503);
  const roles = new Set((memberships ?? []).map((m: any) => String(m.role ?? "").trim().toLowerCase()));
  if (![...roles].some(r => allowedRoles.has(r))) {
    return reply({ message: "عضویت فعال با سمت معاون اجرایی یا مدیر مدرسه برای این عملیات تأیید نشد." }, 403);
  }

  const body = await req.json().catch(() => ({}));
  const action = clean(body?.action, 30);
  const schoolId = profile.tenant_school_id;
  const period = clean(body?.exam_period || "نوبت اول", 160) || "نوبت اول";

  try {
    if (action === "bootstrap") {
      const { data: students, error: studentsError } = await admin.from("students")
        .select("id,first_name,last_name,father_name,grade,class_name,photo")
        .eq("tenant_school_id", schoolId)
        .order("id", { ascending: true });
      if (studentsError) throw studentsError;
      const studentsByGrade = new Map<string, any[]>();
      for (const student of students ?? []) {
        const grade = clean(student.grade, 40);
        const group = studentsByGrade.get(grade) ?? [];
        group.push(student);
        studentsByGrade.set(grade, group);
      }
      const fixedNumberByStudent = new Map<string, string>();
      for (const group of studentsByGrade.values()) {
        for (const [studentId, studentNo] of buildFixedStudentNumberMap(group)) fixedNumberByStudent.set(studentId, studentNo);
      }
      const numberedStudents = await Promise.all((students ?? []).map(async (student: any) => ({
        ...student,
        student_no: fixedNumberByStudent.get(String(student.id)) ?? null,
        photo_url: await signedStudentPhoto(admin, schoolId, student.photo),
      })));
      const { data: plans, error: plansError } = await admin.from("school_exam_plans")
        .select("id,title,schedule,published_at").eq("school_id", schoolId).eq("status", "published")
        .order("published_at", { ascending: false }).limit(30);
      if (plansError) throw plansError;
      const selectedPlan = (plans ?? []).find((p: any) => clean(p.title, 160) === period) ?? (plans ?? [])[0] ?? null;
      const cardPeriod = clean(selectedPlan?.title || period, 50);
      const { data: cards, error: cardsError } = await admin.from("exam_entry_cards")
        .select("id,student_id,exam_period,first_name,last_name,father_name,grade,class_name,seat_number,photo_data,updated_at")
        .eq("school_id", schoolId).eq("exam_period", cardPeriod);
      if (cardsError) throw cardsError;
      const schedule = selectedPlan && Array.isArray(selectedPlan.schedule) ? selectedPlan.schedule : [];
      const allSeats: any[] = [];
      if (selectedPlan) {
        for (let from = 0; ; from += 1000) {
          const { data: batch, error: seatsError } = await admin.from("exam_seats")
            .select("student_id,exam_name,seat_no").eq("tenant_school_id", schoolId)
            .like("exam_name", String(selectedPlan.id) + "|%").order("id", { ascending: true }).range(from, from + 999);
          if (seatsError) throw seatsError;
          allSeats.push(...(batch ?? []));
          if ((batch ?? []).length < 1000) break;
        }
      }
      const seatAssignments = allSeats.map((s: any) => [String(s.student_id) + "|" + String(s.exam_name), String(s.seat_no ?? "")]);
      const schedules = schedule.map((item: any) => ({
        ...item,
        exam_key: String(selectedPlan.id) + "|" + clean(item.grade, 40) + "|" + clean(item.subject, 100) + "|" + clean(item.exam_date, 10),
        plan_title: selectedPlan.title,
      }));
      return reply({ ok: true, students: numberedStudents, cards: cards ?? [], schedules, seat_assignments: seatAssignments,
        plan_title: selectedPlan?.title ?? "", exam_period: cardPeriod });
    }

    if (action === "save") {
      const c = body?.card ?? {};
      const studentId = Number(c.student_id);
      if (!Number.isInteger(studentId) || studentId <= 0) return reply({ message: "دانش‌آموز انتخاب‌شده معتبر نیست." }, 400);
      const { data: student, error: studentError } = await admin.from("students")
        .select("id").eq("id", studentId).eq("tenant_school_id", schoolId).maybeSingle();
      if (studentError || !student) return reply({ message: "این دانش‌آموز به مدرسه شما تعلق ندارد." }, 403);

      const firstName = clean(c.first_name, 80), lastName = clean(c.last_name, 100);
      const fatherName = clean(c.father_name, 100), grade = clean(c.grade, 40);
      const className = clean(c.class_name, 60), seatNumber = clean(c.seat_number, 20);
      const photoData = typeof c.photo_data === "string" ? c.photo_data : null;
      if (!firstName || !lastName || !grade || !className) {
        return reply({ message: "نام، نام خانوادگی، پایه و کلاس الزامی است." }, 400);
      }
      if (photoData && (photoData.length > 500000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photoData))) {
        return reply({ message: "عکس باید JPG، PNG یا WebP و حداکثر ۳۵۰ کیلوبایت باشد." }, 400);
      }
      const payload = {
        school_id: schoolId, student_id: studentId, exam_period: period,
        first_name: firstName, last_name: lastName, father_name: fatherName,
        grade, class_name: className, seat_number: seatNumber, photo_data: photoData,
        created_by: userId, updated_at: new Date().toISOString(),
      };
      const { data: saved, error: saveError } = await admin.from("exam_entry_cards")
        .upsert(payload, { onConflict: "school_id,student_id,exam_period" })
        .select("id,student_id,exam_period,first_name,last_name,father_name,grade,class_name,seat_number,photo_data,updated_at")
        .single();
      if (saveError) {
        if (saveError.code === "23505") return reply({ message: "شماره صندلی برای دانش‌آموز دیگری ثبت شده است." }, 409);
        throw saveError;
      }
      return reply({ ok: true, card: saved, message: "مشخصات کارت ذخیره شد." });
    }

    if (action === "save_many") {
      const items = Array.isArray(body?.cards) ? body.cards : [];
      if (!items.length || items.length > 300) return reply({ message: "فهرست کلاس خالی یا بیش از حد مجاز است." }, 400);
      const ids = items.map((c: any) => Number(c.student_id)).filter((n: number) => Number.isInteger(n) && n > 0);
      if (ids.length !== items.length || new Set(ids).size !== ids.length) return reply({ message: "فهرست دانش‌آموزان معتبر نیست." }, 400);
      const { data: students, error: studentError } = await admin.from("students").select("id")
        .eq("tenant_school_id", schoolId).in("id", ids);
      if (studentError) throw studentError;
      if ((students ?? []).length !== ids.length) return reply({ message: "حداقل یک دانش‌آموز به این مدرسه تعلق ندارد." }, 403);
      const rows = items.map((c: any) => ({
        school_id: schoolId, student_id: Number(c.student_id), exam_period: period,
        first_name: clean(c.first_name, 80), last_name: clean(c.last_name, 100),
        father_name: clean(c.father_name, 100), grade: clean(c.grade, 40),
        class_name: clean(c.class_name, 60), seat_number: clean(c.seat_number, 20),
        photo_data: typeof c.photo_data === "string" ? c.photo_data : null,
        created_by: userId, updated_at: new Date().toISOString(),
      }));
      if (rows.some((r: any) => !r.first_name || !r.last_name || !r.grade || !r.class_name)) {
        return reply({ message: "برای همه دانش‌آموزان نام، نام خانوادگی، پایه و کلاس را کامل کنید." }, 400);
      }
      if (rows.some((r: any) => r.photo_data && (r.photo_data.length > 500000 || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(r.photo_data)))) {
        return reply({ message: "یکی از عکس‌ها معتبر نیست یا از حد مجاز بزرگ‌تر است." }, 400);
      }
      const { error: saveError } = await admin.from("exam_entry_cards")
        .upsert(rows, { onConflict: "school_id,student_id,exam_period" });
      if (saveError) {
        if (saveError.code === "23505") return reply({ message: "یکی از شماره‌های صندلی قبلاً برای دانش‌آموز دیگری ثبت شده است." }, 409);
        throw saveError;
      }
      return reply({ ok: true, saved_count: rows.length, message: "کارت‌های این فهرست ذخیره شدند." });
    }

    return reply({ message: "عملیات ناشناخته است." }, 400);
  } catch (error) {
    console.error("exam-entry-cards error", String(error));
    return reply({ message: "ذخیره یا دریافت کارت‌ها انجام نشد؛ دوباره تلاش کنید." }, 500);
  }
});
