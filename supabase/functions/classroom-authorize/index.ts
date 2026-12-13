import { createClient } from "npm:@supabase/supabase-js@2";
import { getTehranClock, getClassroomBellWindow, isClassroomBellActive, tehranDateTimeToIso, isScheduleSlotActive, isActivatedOnTehranDate, isScheduleEntryEnabledForDate, isDailyActivationActive, getDailyActivationEndAt } from "../_shared/classroom-schedule.ts";
import { canEnterOnlineClass } from "../_shared/classroom-feature.ts";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown) => String(v ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const stableJitsiRoomName = async (schoolId: string, roomId: number, secret: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`frahoosh-jitsi-room:v1:${schoolId}:${roomId}`),
  ));
  let binary = "";
  for (const byte of signature) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/g, "");
  return "frahoosh-" + encoded;
};
const norm = (v: unknown) => clean(v).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).toLocaleLowerCase("fa");
const weekdays = ["شنبه", "یکشنبه", "دوشنبه", "سه‌شنبه", "چهارشنبه", "پنجشنبه", "جمعه"];
const canonicalWeekday = (value: unknown) => weekdays.find(day =>
  norm(day).replace(/\s+/g, "") === norm(value).replace(/\s+/g, "")
) ?? String(value ?? "").trim();

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return reply({ message: "برای ورود به کلاس باید ابتدا وارد سامانه شوید." }, 401);
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  let serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundleRaw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (bundleRaw) {
    try {
      const bundle = JSON.parse(bundleRaw);
      const candidate = typeof bundle === "string" ? bundle : bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) serviceKey = candidate.trim();
    } catch (_) {
      if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) serviceKey = bundleRaw;
    }
  }
  if (!url || !serviceKey) return reply({ message: "سرویس بررسی نشست موقتاً در دسترس نیست." }, 503);
  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);
    const { data: profile, error: profileError } = await admin.from("account_settings")
      .select("username,national_code,display_name,role,auth_user_id,tenant_school_id")
      .eq("auth_user_id", authData.user.id).maybeSingle();
    if (profileError || !profile) {
      console.error("classroom-authorize profile lookup failed", JSON.stringify({ code: profileError?.code ?? null, message: profileError?.message ?? null }));
      return reply({ message: "مجوز نقش این حساب تأیید نشد." }, 403);
    }

    if (!profile.tenant_school_id) return reply({ message: "حساب کاربری به مدرسه مشخصی متصل نیست." }, 403);

    const requestBody = await req.clone().json().catch(() => ({}));
    const requestedRole = norm(requestBody?.active_role);
    const mainRole = norm(profile.role);
    const deputyRoles = ["manager", "educational", "executive", "cultural", "advisor", "counselor", "deputy",
      "مدیر", "مدیریت", "معاون", "معاون آموزشی", "معاون اجرایی", "پرورشی"];
    const { data: activeMemberships, error: membershipsError } = await admin.from("school_memberships")
      .select("role").eq("school_id", profile.tenant_school_id).eq("auth_user_id", authData.user.id).eq("is_active", true);
    if (membershipsError) {
      console.error("classroom-authorize membership lookup failed", membershipsError.message);
      return reply({ message: "بررسی سمت‌های فعال حساب انجام نشد." }, 503);
    }
    const membershipRoles = new Set((activeMemberships ?? []).map((item: any) => norm(item.role)));
    const hasTeacherMembership = membershipRoles.has("teacher") || membershipRoles.has("دبیر") || membershipRoles.has("معلم");
    const isDeputyAccount = deputyRoles.some(value => mainRole === norm(value));
    let role = mainRole;
    if (requestedRole === "teacher") {
      if (!hasTeacherMembership && mainRole !== "teacher" && mainRole !== "دبیر" && mainRole !== "معلم") {
        return reply({ message: "عضویت فعال دبیر برای این حساب تأیید نشد." }, 403);
      }
      role = "teacher";
    } else if (requestedRole === "deputy") {
      if (!isDeputyAccount) return reply({ message: "سمت معاونت این حساب تأیید نشد." }, 403);
      role = mainRole;
    }
    const [classroomFlagResult, schoolClassroomResult] = await Promise.all([
      admin.from("platform_feature_flags").select("enabled")
        .eq("flag_key", "classroom_online_enabled").maybeSingle(),
      admin.from("schools").select("online_class_enabled,school_code")
        .eq("id", profile.tenant_school_id).maybeSingle(),
    ]);
    if (classroomFlagResult.error || schoolClassroomResult.error || !schoolClassroomResult.data) {
      console.error("classroom feature lookup failed", classroomFlagResult.error?.message, schoolClassroomResult.error?.message);
      return reply({ message: "وضعیت کلاس آنلاین این مدرسه بررسی نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
    }
    // Timetable and staff-register access remains available while online rooms are disabled.
    const globalClassroomEnabled = classroomFlagResult.data?.enabled === true;
    const schoolClassroomEnabled = schoolClassroomResult.data.online_class_enabled === true;
    // Schedule and staff-register data are independent from online-room availability.
    // Actual room entry is checked below, only when a room_id is requested.
    const platformAdmin = ["super_admin", "platform_admin", "مدیر کل", "مدیرکل"].includes(mainRole);
    const schoolManager = ["manager", "مدیر", "مدیریت"].includes(mainRole);
    const onlineServiceEnabled = globalClassroomEnabled && schoolClassroomEnabled;
    // Only the explicitly requested school uses manager-controlled daily activation without bell-time gating.
    const manualDailyClassroomMode = clean(schoolClassroomResult.data.school_code) === "FRAH001";

    const name = clean(profile.display_name) || clean(profile.username);
    let className = "";
    let studentDisplayName = name;
    if (role === "student") {
      if (!clean(profile.national_code)) return reply({ message: "کد ملی این حساب به پرونده دانش‌آموزی متصل نیست." }, 403);
      const { data: student, error } = await admin.from("students").select("*")
        .eq("national_code", profile.national_code)
        .eq("tenant_school_id", profile.tenant_school_id).maybeSingle();
      if (error || !student?.class_name) return reply({ message: "نام و نام خانوادگی شما با اطلاعات ثبت‌شده در فهرست کلاس همخوانی ندارد. لطفاً با معاون اجرایی مدرسه تماس بگیرید." }, 403);
      className = clean(student.class_name);
      // The public room name always comes from the official school roster, never browser input.
      const firstName = clean(student.first_name), lastName = clean(student.last_name);
      const rosterName = firstName && lastName ? firstName + " " + lastName : clean(student.full_name) || clean(student.name);
      if (!rosterName || !/\s/.test(rosterName)) return reply({ message: "نام و نام خانوادگی شما با اطلاعات ثبت‌شده در فهرست کلاس همخوانی ندارد. لطفاً با معاون اجرایی مدرسه تماس بگیرید." }, 403);
      studentDisplayName = rosterName;
    }

    const classSelect = "id,title,subject,lesson,teacher,grade,class_name,start_time,end_time,status,start_at,end_at,join_url,meeting_url,tenant_school_id";
    let rows: any[] = [];
    let scheduleRows: any[] = [];
    if (role === "teacher" || role === "student") {
      let scheduleQuery = admin.from("weekly_schedule_entries")
        .select("id,class_name,weekday,period,subject,teacher_id,teacher_name,teacher_username,online_class_id,start_time,end_time,day_enabled,activated_at,tenant_school_id");
      scheduleQuery = scheduleQuery.eq("tenant_school_id", profile.tenant_school_id);
      if (role === "student") {
        scheduleQuery = scheduleQuery.eq("class_name", className);
      }
      const { data: scheduleData, error: scheduleError } = await scheduleQuery
        .order("weekday", { ascending: true }).order("period", { ascending: true }).limit(500);
      if (scheduleError) {
        console.error("classroom-authorize schedule lookup failed", JSON.stringify({ code: scheduleError.code, message: scheduleError.message }));
        return reply({ message: "برنامه هفتگی کلاس از پایگاه داده دریافت نشد." }, 503);
      }
      scheduleRows = scheduleData ?? [];
      if (role === "teacher") {
        const { data: teacherRows, error: teacherError } = await admin.from("teachers")
          .select("id,first_name,last_name,national_code").eq("tenant_school_id", profile.tenant_school_id).limit(1000);
        if (teacherError) {
          console.error("classroom-authorize teacher identity lookup failed", teacherError.message);
          return reply({ message: "شناسه دبیر در پرونده کارکنان دریافت نشد." }, 503);
        }
        const nationalCode = norm(profile.national_code);
        const exactNameMatches = (teacherRows ?? []).filter((item: any) =>
          norm(clean(item.first_name) + " " + clean(item.last_name)) === norm(name)
        );
        const codeMatches = nationalCode
          ? (teacherRows ?? []).filter((item: any) => norm(item.national_code) === nationalCode)
          : [];
        const teacherRecord = codeMatches.length === 1 ? codeMatches[0] : exactNameMatches.length === 1 ? exactNameMatches[0] : null;
        const teacherId = Number(teacherRecord?.id ?? 0);
        const teacherUsername = norm(profile.username);
        const teacherName = norm(name);
        const nameParts = teacherName.trim().split(/\s+/).filter(Boolean);
        const surname = nameParts.length ? nameParts[nameParts.length - 1] : "";
        const surnameMatches = surname ? (teacherRows ?? []).filter((item: any) =>
          norm(item.last_name) === surname
        ) : [];
        const teacherAliases = new Set([teacherName]);
        if (surnameMatches.length === 1) {
          teacherAliases.add(norm(clean(surnameMatches[0].first_name) + " " + clean(surnameMatches[0].last_name)));
          teacherAliases.add(norm(surnameMatches[0].last_name));
        }
        scheduleRows = scheduleRows.filter((entry: any) =>
          (teacherId > 0 && Number(entry.teacher_id) === teacherId) ||
          (teacherUsername && norm(entry.teacher_username) === teacherUsername) ||
          (teacherName && norm(entry.teacher_name) === teacherName) ||
          (norm(entry.teacher_name) && teacherAliases.has(norm(entry.teacher_name)))
        );
      }
      const classIds = [...new Set(scheduleRows.map((entry: any) => Number(entry.online_class_id)).filter((id: number) => Number.isInteger(id) && id > 0))];
      if (classIds.length) {
        let scheduledClassesQuery = admin.from("online_classes").select(classSelect).in("id", classIds);
        scheduledClassesQuery = scheduledClassesQuery.eq("tenant_school_id", profile.tenant_school_id);
        const { data: scheduledClasses, error: scheduledClassesError } = await scheduledClassesQuery.limit(500);
        if (scheduledClassesError) {
          console.error("classroom-authorize scheduled rooms lookup failed", JSON.stringify({ code: scheduledClassesError.code, message: scheduledClassesError.message }));
          return reply({ message: "اطلاعات کلاس‌های برنامه هفتگی دریافت نشد." }, 503);
        }
        rows = scheduledClasses ?? [];
      }
    } else {
      if (!platformAdmin && !["manager", "educational", "executive", "cultural", "advisor", "counselor", "deputy"].includes(role)) {
        return reply({ message: "این نقش اجازهٔ ورود به کلاس آنلاین را ندارد." }, 403);
      }
      let classesQuery = admin.from("online_classes").select(classSelect).order("start_time", { ascending: true });
      classesQuery = classesQuery.eq("tenant_school_id", profile.tenant_school_id);
      const { data: allRows, error: classesError } = await classesQuery.limit(100);
      if (classesError) {
        console.error("classroom-authorize classes lookup failed", JSON.stringify({ code: classesError.code, message: classesError.message }));
        return reply({ message: "فهرست کلاس‌های آنلاین از پایگاه داده دریافت نشد." }, 503);
      }
      rows = allRows ?? [];
      // Managers and school deputies need weekday-linked schedule data
      // so the classroom entry screen can list each room by day.
      let managerScheduleQuery = admin.from("weekly_schedule_entries")
        .select("id,class_name,weekday,period,teacher_name,online_class_id,start_time,end_time,day_enabled,activated_at,tenant_school_id");
      managerScheduleQuery = managerScheduleQuery.eq("tenant_school_id", profile.tenant_school_id);
      const { data: managerSchedule, error: managerScheduleError } = await managerScheduleQuery
        .order("weekday", { ascending: true }).order("period", { ascending: true }).limit(500);
      if (managerScheduleError) {
        console.error("classroom-authorize manager schedule lookup failed", JSON.stringify({ code: managerScheduleError.code, message: managerScheduleError.message }));
        return reply({ message: "برنامه هفتگی کلاس‌ها برای حساب مدیریت دریافت نشد." }, 503);
      }
      scheduleRows = managerSchedule ?? [];
    }

    const rooms = rows.map((row: any) => ({
      id: row.id,
      title: clean(row.title) || clean(row.lesson) || clean(row.subject) || "کلاس آنلاین",
      subject: clean(row.subject) || clean(row.lesson),
      class_name: clean(row.class_name),
      teacher: clean(row.teacher),
      start_time: clean(row.start_time),
      end_time: clean(row.end_time),
      status: clean(row.status),
      join_url: clean(row.join_url) || clean(row.meeting_url),
    }));
    const roomById = new Map(rooms.map((room: any) => [Number(room.id), room]));
    const clock = getTehranClock();
    const schedule = scheduleRows.flatMap((entry: any) => {
      const room: any = roomById.get(Number(entry.online_class_id));
      const status = norm(room?.status);
      const explicitlyDisabled = ["inactive", "غیرفعال", "لغو", "لغوشده", "cancelled", "canceled", "disabled"].includes(status);
      const period = Number(entry.period);
      const bellWindow = getClassroomBellWindow(period);
      const startTime = bellWindow?.start || clean(entry.start_time) || clean(room?.start_time);
      const endTime = bellWindow?.end || clean(entry.end_time) || clean(room?.end_time);
      const weekday = canonicalWeekday(entry.weekday);
      const activatedToday = isActivatedOnTehranDate(entry.activated_at, clock.date);
      const enabledForDate = isScheduleEntryEnabledForDate(entry.day_enabled, entry.activated_at, clock.date);
      const scheduledToday = norm(weekday).replace(/\s+/g, "") === norm(clock.weekday).replace(/\s+/g, "");
      const bellActive = bellWindow ? isClassroomBellActive(period, clock) : isScheduleSlotActive(weekday, startTime, endTime, clock);
      const dailyActivationActive = isDailyActivationActive(entry.activated_at, new Date());
      const scheduledActivationActive = enabledForDate && !explicitlyDisabled && scheduledToday && bellActive;
      const active = Boolean(onlineServiceEnabled && room && (schoolManager || (manualDailyClassroomMode
        ? dailyActivationActive && !explicitlyDisabled
        : scheduledActivationActive)));
      return [{
        ...(room ?? {}),
        id: room?.id ?? null,
        title: clean(room?.title) || clean(entry.subject) || "کلاس آنلاین",
        subject: clean(entry.subject) || clean(room?.subject) || clean(room?.lesson),
        class_name: clean(entry.class_name) || clean(room?.class_name),
        teacher: clean(entry.teacher_name) || clean(room?.teacher),
        start_time: startTime,
        end_time: endTime,
        schedule_entry_id: Number(entry.id),
        weekday,
        day_of_week: weekday,
        period,
        period_label: "زنگ " + period,
        day_enabled: entry.day_enabled === true,
        activated_today: activatedToday,
        daily_activation_active: dailyActivationActive,
        is_active: active,
      }];
    });

    const requestedId = Number(requestBody?.room_id ?? 0);
    if (requestedId) {
      if (!canEnterOnlineClass(globalClassroomEnabled, schoolClassroomEnabled)) {
        return reply({ ok: false, service_disabled: true, message: "کلاس آنلاین در این مدرسه یا در سطح سامانه غیرفعال است؛ برنامه هفتگی و دفتر کلاسی همچنان قابل مشاهده است." }, 403);
      }
      const room = roomById.get(requestedId);
      if (!room) return reply({ message: "این کلاس در فهرست کلاس‌های مجاز شما نیست." }, 403);
      const requestedEntryId = Number(requestBody?.schedule_entry_id ?? 0);
      const matchingEntry = schedule.find((entry: any) =>
        Number(entry.schedule_entry_id) === requestedEntryId && Number(entry.id) === requestedId
      );
      if (!requestedEntryId || !matchingEntry) {
        return reply({ message: "برای ورود، کلاس باید از زنگ متناظر در برنامه هفتگی انتخاب شود." }, 403);
      }
      if (!matchingEntry.is_active && !schoolManager) {
        return reply({ message: "ورود فقط به زنگ برنامه‌ریزی‌شدهٔ امروز و پس از فعال‌سازی آن امکان‌پذیر است." }, 403);
      }
      const { data: rosterRows, error: rosterError } = await admin.from("students").select("*")
        .eq("tenant_school_id", profile.tenant_school_id)
        .eq("class_name", clean(matchingEntry.class_name)).limit(500);
      if (rosterError) {
        console.error("classroom-authorize roster lookup failed", JSON.stringify({ code: rosterError.code, message: rosterError.message }));
        return reply({ message: "فهرست دانش‌آموزان این کلاس دریافت نشد." }, 503);
      }
      const rosterCodes = [...new Set((rosterRows ?? []).map((student: any) => clean(student.national_code)).filter(Boolean))];
      const { data: rosterAccounts, error: rosterAccountsError } = rosterCodes.length
        ? await admin.from("account_settings").select("auth_user_id,national_code").eq("tenant_school_id", profile.tenant_school_id).in("national_code", rosterCodes)
        : { data: [], error: null };
      if (rosterAccountsError) {
        console.error("classroom-authorize roster account lookup failed", JSON.stringify({ code: rosterAccountsError.code, message: rosterAccountsError.message }));
        return reply({ message: "وضعیت حساب‌های فهرست کلاس دریافت نشد." }, 503);
      }
      const accountByNationalCode = new Map((rosterAccounts ?? []).map((account: any) => [clean(account.national_code), clean(account.auth_user_id)]));
      const classParticipants = (rosterRows ?? []).map((student: any) => ({
        user_id: accountByNationalCode.get(clean(student.national_code)) || null,
        display_name: clean([student.first_name, student.last_name].filter(Boolean).join(" "))
          || clean(student.full_name) || clean(student.name),
        role: "student",
      })).filter((person: any) => person.display_name);
      const teacherDisplayName = clean(matchingEntry.teacher_name);
      if (teacherDisplayName) {
        const { data: teacherAccount } = matchingEntry.teacher_username
          ? await admin.from("account_settings").select("auth_user_id").eq("tenant_school_id", profile.tenant_school_id).eq("username", matchingEntry.teacher_username).maybeSingle()
          : { data: null };
        classParticipants.unshift({ user_id: clean(teacherAccount?.auth_user_id) || null, display_name: teacherDisplayName, role: "teacher" });
      }
      const cloudflareMeetingId = await stableJitsiRoomName(
        String(profile.tenant_school_id),
        Number(room.id),
        serviceKey,
      );
      return reply({ ok: true, class_participants: classParticipants, profile: {
        user_id: authData.user.id, username: clean(profile.username),
        display_name: role === "student" ? studentDisplayName : name,
        role, main_role: clean(profile.role), is_school_manager: schoolManager, class_name: className,
        tenant_school_id: profile.tenant_school_id,
        active_role: role === "teacher" ? "teacher" : requestedRole || role,
      }, room: {
        ...room, class_name: clean(matchingEntry.class_name) || clean(room.class_name),
        cloudflare_meeting_id: cloudflareMeetingId, schedule_entry_id: requestedEntryId,
        weekday: matchingEntry.weekday, period: matchingEntry.period,
        start_time: matchingEntry.start_time, end_time: matchingEntry.end_time,
        bell_start_at: manualDailyClassroomMode && matchingEntry.activated_at
          ? new Date(matchingEntry.activated_at).toISOString()
          : tehranDateTimeToIso(clock.date, matchingEntry.start_time),
        bell_end_at: manualDailyClassroomMode
          ? getDailyActivationEndAt(matchingEntry.activated_at)
          : tehranDateTimeToIso(clock.date, matchingEntry.end_time),
        server_now: new Date().toISOString(),
      } });
    }
    return reply({ ok: true, profile: {
      username: clean(profile.username), display_name: name, role: clean(profile.role), class_name: className,
    }, online_service_enabled: onlineServiceEnabled, rooms: (platformAdmin || ["manager", "educational", "executive", "cultural", "advisor", "counselor", "deputy", "teacher", "student"].includes(role)) ? schedule : rooms, schedule });
  } catch (error) {
    console.error("classroom-authorize failed", String(error));
    return reply({ message: "بررسی نشست انجام نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
  }
});
