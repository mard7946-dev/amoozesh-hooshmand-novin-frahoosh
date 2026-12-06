import { createClient } from "npm:@supabase/supabase-js@2";
import { createLiveKitParticipantToken, diagnoseLiveKitServer, inspectLiveKitParticipantToken } from "../_shared/livekit.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});
const clean = (value: unknown) => String(value ?? "").trim();
const norm = (value: unknown) => clean(value).toLocaleLowerCase("fa")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک");

const PUBLISHABLE_KEY = "sb_publishable_esNNTGYl6aXb6FlINJxPKA_Dl6KuInP";

function serviceClient() {
  const url = clean(Deno.env.get("SUPABASE_URL"));
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const bundleRaw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (bundleRaw) {
    try {
      const bundle = JSON.parse(bundleRaw);
      const candidate = typeof bundle === "string" ? bundle : bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch {
      if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) key = bundleRaw;
    }
  }
  if (!url || !key) throw new Error("اتصال امن پایگاه داده تنظیم نشده است.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return [...digest].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "فقط درخواست POST پذیرفته می‌شود." }, 405);

  const body = await req.json().catch(() => ({}));
  const guestToken = clean(body?.guest_token);
  if (guestToken) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(guestToken)) return reply({ message: "لینک مهمان معتبر نیست." }, 400);
    try {
      const admin = serviceClient();
      const { data: classroomFlag, error: flagError } = await admin.from("platform_feature_flags")
        .select("enabled").eq("flag_key", "classroom_online_enabled").maybeSingle();
      if (flagError) return reply({ message: "وضعیت سرویس کلاس آنلاین بررسی نشد." }, 503);
      if (classroomFlag?.enabled !== true) return reply({ message: "این سرویس از دسترس خارج است. با پشتیبان تماس بگیرید.", service_disabled: true }, 403);
      const guestName = clean(body?.guest_name).replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").slice(0, 80);
      if (guestName.length < 3 || guestName.split(" ").filter(Boolean).length < 2) {
        return reply({ message: "نام و نام خانوادگی مهمان را کامل وارد کنید." }, 400);
      }
      const tokenHash = await sha256Hex(guestToken);
      const { data: invite, error: inviteError } = await admin.from("classroom_guest_invites")
        .select("id,meeting_id,tenant_school_id,max_uses,use_count,expires_at,revoked_at")
        .eq("token_hash", tokenHash).maybeSingle();
      if (inviteError) throw inviteError;
      if (!invite || invite.revoked_at || new Date(invite.expires_at).getTime() <= Date.now()) {
        return reply({ message: "لینک مهمان نامعتبر، منقضی یا قبلاً استفاده شده است." }, 410);
      }
      const { data: meeting, error: meetingError } = await admin.from("classroom_ad_hoc_meetings")
        .select("id,title,cloudflare_meeting_id,status,expires_at,tenant_school_id")
        .eq("id", invite.meeting_id).eq("tenant_school_id", invite.tenant_school_id).maybeSingle();
      if (meetingError) throw meetingError;
      const { data: guestSchool, error: guestSchoolError } = await admin.from("schools")
        .select("online_class_enabled").eq("id", invite.tenant_school_id).maybeSingle();
      if (guestSchoolError || !guestSchool) return reply({ message: "وضعیت کلاس آنلاین مدرسه بررسی نشد." }, 503);
      if (guestSchool.online_class_enabled !== true) return reply({ message: "این سرویس از دسترس خارج است. با پشتیبان تماس بگیرید.", service_disabled: true }, 403);
      if (!meeting || meeting.status !== "active") {
        return reply({ message: "جلسه آزمایشی پایان یافته است." }, 410);
      }
      const roomName = clean(meeting.cloudflare_meeting_id);
      if (!roomName.startsWith("frahoosh-")) return reply({ message: "اتاق جلسه آماده ورود مهمان نیست." }, 409);
      const remaining = Math.floor((new Date(invite.expires_at).getTime() - Date.now()) / 1000);
      const identity = "guest-" + crypto.randomUUID();
      const credentials = await createLiveKitParticipantToken(roomName, identity, guestName, {
        host: false, screenShare: false, role: "guest", ttlSeconds: Math.min(1800, remaining),
      });
      const guestSessionId = clean(body?.guest_session_id);
      if (!/^[A-Za-z0-9_-]{20,80}$/.test(guestSessionId)) {
        return reply({ message: "شناسه نشست مهمان معتبر نیست؛ صفحه را تازه‌سازی کنید." }, 400);
      }
      const guestSessionHash = await sha256Hex(tokenHash + ":" + guestSessionId);
      const { data: claimedRows, error: claimError } = await admin.rpc("claim_classroom_guest_invite", {
        p_token_hash: tokenHash,
        p_guest_session_hash: guestSessionHash,
      });
      if (claimError) throw claimError;
      const claimed = Array.isArray(claimedRows) ? claimedRows[0] : claimedRows;
      if (!claimed || claimed.id !== invite.id) {
        return reply({ message: "ظرفیت ۱۰ مهمان مستقل این لینک تکمیل شده یا لینک منقضی شده است." }, 410);
      }
      return reply({
        ok: true, ...credentials, expires_on: credentials.expires_at,
        profile: { display_name: guestName, role: "guest" },
        room: { id: meeting.id, title: meeting.title, subject: "جلسه آزمایشی", class_name: "", teacher: "مدیریت مدرسه" },
      });
    } catch (error) {
      console.error("classroom guest token failed", String(error));
      return reply({ message: "صدور دسترسی مهمان انجام نشد؛ مدیر جلسه را مطلع کنید." }, 503);
    }
  }

  const bearer = clean(req.headers.get("authorization")).replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);

  const url = clean(Deno.env.get("SUPABASE_URL"));
  let serviceKey = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const bundleRaw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (bundleRaw) {
    try {
      const bundle = JSON.parse(bundleRaw);
      const candidate = typeof bundle === "string" ? bundle : bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) serviceKey = candidate.trim();
    } catch {
      if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) serviceKey = bundleRaw;
    }
  }
  if (!url || !serviceKey) return reply({ message: "اتصال امن پایگاه داده تنظیم نشده است." }, 503);
  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);

    const { data: classroomFlag, error: classroomFlagError } = await admin.from("platform_feature_flags")
      .select("enabled").eq("flag_key", "classroom_online_enabled").maybeSingle();
    if (classroomFlagError) return reply({ message: "وضعیت سراسری کلاس آنلاین بررسی نشد." }, 503);
    if (classroomFlag?.enabled !== true) {
      const { data: account } = await admin.from("account_settings").select("role")
        .eq("auth_user_id", authData.user.id).maybeSingle();
      const role = norm(account?.role);
      const message = role === "teacher" || role === "دبیر" || role === "معلم"
        ? "این سرویس در زمان غیرحضوری فعال خواهد شد."
        : "این سرویس با خرید سرور بیرونی فعال خواهد شد.";
      return reply({ message: "این سرویس از دسترس خارج است. با پشتیبان تماس بگیرید.", service_disabled: true }, 403);
    }

    const adHocMeetingId = clean(body?.meeting_id);
    if (adHocMeetingId) {
      const joinCode = clean(body?.join_code);
      if (!joinCode) return reply({ message: "لینک دعوت کامل نیست." }, 400);
      const { data: adHocProfile, error: adHocProfileError } = await admin.from("account_settings")
        .select("display_name,username,role,national_code,tenant_school_id")
        .eq("auth_user_id", authData.user.id).maybeSingle();
      if (adHocProfileError || !adHocProfile?.tenant_school_id) return reply({ message: "حساب کاربری به مدرسه متصل نیست." }, 403);
      const { data: adHocSchool, error: adHocSchoolError } = await admin.from("schools")
        .select("online_class_enabled").eq("id", adHocProfile.tenant_school_id).maybeSingle();
      if (adHocSchoolError || !adHocSchool) return reply({ message: "وضعیت کلاس آنلاین مدرسه بررسی نشد." }, 503);
      if (adHocSchool.online_class_enabled !== true) return reply({ message: "این سرویس از دسترس خارج است. با پشتیبان تماس بگیرید.", service_disabled: true }, 403);
      const { data: adHocMeeting, error: adHocMeetingError } = await admin.from("classroom_ad_hoc_meetings")
        .select("id,title,description,created_by,tenant_school_id,audience_type,audience_roles,join_code,cloudflare_meeting_id,status,expires_at")
        .eq("id", adHocMeetingId).eq("join_code", joinCode)
        .eq("tenant_school_id", adHocProfile.tenant_school_id).maybeSingle();
      if (adHocMeetingError) throw adHocMeetingError;
      if (!adHocMeeting) return reply({ message: "لینک جلسه معتبر نیست یا به مدرسه دیگری تعلق دارد." }, 403);
      if (adHocMeeting.status !== "active" || new Date(adHocMeeting.expires_at).getTime() <= Date.now()) {
        return reply({ message: "این جلسه پایان یافته یا مهلت ورود آن تمام شده است." }, 410);
      }
      const { data: memberships, error: membershipError } = await admin.from("school_memberships")
        .select("role").eq("school_id", adHocProfile.tenant_school_id)
        .eq("auth_user_id", authData.user.id).eq("is_active", true);
      if (membershipError) throw membershipError;
      const roleKey = (value: unknown) => {
        const role = norm(value);
        if (role === "manager" || role.includes("مدیر")) return "manager";
        if (role === "teacher" || role.includes("دبیر") || role.includes("معلم")) return "teacher";
        if (role === "student" || role.includes("دانشآموز") || role.includes("دانش آموز")) return "student";
        if (role === "parent" || role.includes("ولی") || role.includes("والد")) return "parent";
        if (role === "counselor" || role === "advisor" || role.includes("مشاور")) return "counselor";
        if (role === "deputy" || role.includes("معاون") || role.endsWith("_deputy") || ["educational","executive","cultural"].includes(role)) return "deputy";
        return role;
      };
      const activeRoles = new Set((memberships ?? []).map((item: any) => roleKey(item.role)));
      const requestedRole = roleKey(body?.active_role || adHocProfile.role);
      if (!activeRoles.has(requestedRole)) {
        return reply({ message: "سمت فعال این حساب در مدرسه تأیید نشد." }, 403);
      }
      // Only active school managers/deputies may claim one of the two host seats.
      // The database RPC serializes claims so simultaneous joins cannot create a third host.
      let isHost = false;
      const isMeetingCreator = adHocMeeting.created_by === authData.user.id;
      // The manager who created the meeting owns the first reserved seat.
      // Only a deputy may claim the second seat.
      if ((requestedRole === "manager" && isMeetingCreator) || requestedRole === "deputy") {
        const { data: hostSeat, error: hostSeatError } = await admin.rpc("claim_classroom_meeting_host_slot", {
          p_meeting_id: adHocMeeting.id,
          p_school_id: adHocProfile.tenant_school_id,
          p_auth_user_id: authData.user.id,
        });
        if (hostSeatError) throw hostSeatError;
        isHost = hostSeat === true;
      }
      const isAudienceAllowed = adHocMeeting.audience_type === "all_school"
        ? activeRoles.size > 0
        : (Array.isArray(adHocMeeting.audience_roles) && adHocMeeting.audience_roles.map(roleKey).includes(requestedRole));
      if (!isAudienceAllowed && !isHost) return reply({ message: "این جلسه برای گروه کاربری شما دعوت نشده است یا ظرفیت دو میزبان تکمیل شده است." }, 403);

      const liveKitRoomName = clean(adHocMeeting.cloudflare_meeting_id);
      if (!liveKitRoomName.startsWith("frahoosh-")) {
        return reply({ message: "این جلسه پیش از انتقال سرویس ساخته شده است؛ لطفاً مدیر جلسهٔ جدیدی ایجاد کند." }, 409);
      }
      const isStudent = requestedRole === "student";
      let displayName = clean(adHocProfile.display_name) || clean(adHocProfile.username) || "کاربر فراهوش";
      if (isStudent) {
        const { data: student, error: studentError } = await admin.from("students")
          .select("first_name,last_name").eq("national_code", clean(adHocProfile.national_code))
          .eq("tenant_school_id", adHocProfile.tenant_school_id).maybeSingle();
        if (studentError || !student) return reply({ message: "نام دانش‌آموز در پرونده مدرسه پیدا نشد." }, 403);
        displayName = [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" ") || displayName;
      }
      const remainingSeconds = Math.floor((new Date(adHocMeeting.expires_at).getTime() - Date.now()) / 1000);
      const credentials = await createLiveKitParticipantToken(
        liveKitRoomName,
        authData.user.id,
        displayName,
        { host: isHost, screenShare: isHost, role: requestedRole, ttlSeconds: Math.min(3600, remainingSeconds) },
      );
      return reply({
        ok: true,
        ...credentials,
        expires_on: credentials.expires_at,
        room: { id: adHocMeeting.id, title: adHocMeeting.title, subject: "جلسه اختصاصی", class_name: "", teacher: adHocProfile.display_name || adHocProfile.username || "مدیریت مدرسه" },
      });
    }
    const roomId = Number(body?.room_id);
    const scheduleEntryId = Number(body?.schedule_entry_id ?? 0);
    if (!Number.isInteger(roomId) || roomId < 1) return reply({ message: "شناسه کلاس معتبر نیست." }, 400);

    // Reuse the existing classroom authorization path so membership, school,
    // teacher assignment, student class and active bell are checked centrally.
    const authResponse = await fetch(`${url}/functions/v1/classroom-authorize`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": PUBLISHABLE_KEY,
        "Authorization": `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        room_id: roomId,
        ...(scheduleEntryId > 0 ? { schedule_entry_id: scheduleEntryId } : {}),
        ...(body?.active_role ? { active_role: clean(body.active_role) } : {}),
      }),
    });
    const authorization = await authResponse.json().catch(() => ({}));
    if (!authResponse.ok || !authorization?.ok || !authorization?.room) {
      return reply({
        message: authorization?.service_disabled
          ? "این سرویس از دسترس خارج است. با پشتیبان تماس بگیرید."
          : authorization?.message || "مجوز ورود به این زنگ تأیید نشد.",
        service_disabled: authorization?.service_disabled === true,
      }, authResponse.status || 403);
    }

    const { data: profile, error: profileError } = await admin.from("account_settings")
      .select("display_name,username,role,national_code,tenant_school_id")
      .eq("auth_user_id", authData.user.id).maybeSingle();
    if (profileError || !profile?.tenant_school_id) return reply({ message: "حساب کاربری به مدرسه متصل نیست." }, 403);

    const role = norm(authorization.profile?.role || profile.role);
    const isTeacher = ["teacher", "دبیر", "معلم"].includes(role);
    const isManager = ["manager", "مدیر", "مدیریت"].includes(role);
    const isStudent = ["student", "دانش‌آموز", "دانش آموز"].includes(role);
    const room = authorization.room;

    let liveKitRoomName = "";
    const { data: registry, error: registryError } = await admin.from("classroom_realtime_meetings")
      .select("cloudflare_meeting_id")
      .eq("tenant_school_id", profile.tenant_school_id)
      .eq("online_class_id", roomId).maybeSingle();
    if (registryError) throw registryError;
    liveKitRoomName = clean(registry?.cloudflare_meeting_id);

    if (!liveKitRoomName) {
      liveKitRoomName = `frahoosh-${String(profile.tenant_school_id).replace(/-/g, "")}-class-${roomId}`;
      // LiveKit creates a room automatically when the first participant joins.
      // Persist the stable room name here; do not call RoomService CreateRoom.
      const { error: insertError } = await admin.from("classroom_realtime_meetings").insert({
        tenant_school_id: profile.tenant_school_id,
        online_class_id: roomId,
        // Legacy column name retained for compatibility; it now stores an opaque LiveKit room name.
        cloudflare_meeting_id: liveKitRoomName,
        created_by: authData.user.id,
      });
      if (insertError) {
        const { data: winner, error: winnerError } = await admin.from("classroom_realtime_meetings")
          .select("cloudflare_meeting_id")
          .eq("tenant_school_id", profile.tenant_school_id)
          .eq("online_class_id", roomId).maybeSingle();
        if (winnerError || !winner?.cloudflare_meeting_id) throw insertError;
        liveKitRoomName = winner.cloudflare_meeting_id;
      }
    } else if (!liveKitRoomName.startsWith("frahoosh-")) {
      // Existing registry rows can contain legacy RealtimeKit IDs. Rotate the
      // stored room name atomically so the first post-migration join is usable.
      const previousRoomName = liveKitRoomName;
      const candidateRoomName = `frahoosh-${String(profile.tenant_school_id).replace(/-/g, "")}-${crypto.randomUUID().replace(/-/g, "")}`;
      // Replace the legacy RealtimeKit identifier with a stable LiveKit room name.
      // The room itself is created on the first successful participant join.
      const { data: updated, error: updateError } = await admin.from("classroom_realtime_meetings")
        .update({ cloudflare_meeting_id: candidateRoomName })
        .eq("tenant_school_id", profile.tenant_school_id)
        .eq("online_class_id", roomId)
        .eq("cloudflare_meeting_id", previousRoomName)
        .select("cloudflare_meeting_id").maybeSingle();
      if (updateError) throw updateError;
      if (updated?.cloudflare_meeting_id) {
        liveKitRoomName = updated.cloudflare_meeting_id;
      } else {
        const { data: winner, error: winnerError } = await admin.from("classroom_realtime_meetings")
          .select("cloudflare_meeting_id")
          .eq("tenant_school_id", profile.tenant_school_id)
          .eq("online_class_id", roomId).maybeSingle();
        if (winnerError || !winner?.cloudflare_meeting_id) {
          throw new Error("شناسه اتاق کلاس پس از انتقال قابل بازیابی نیست.");
        }
        liveKitRoomName = winner.cloudflare_meeting_id;
      }
    }

    let displayName = clean(profile.display_name) || clean(profile.username) || "کاربر فراهوش";
    if (isStudent) {
      const { data: student, error: studentError } = await admin.from("students")
        .select("first_name,last_name").eq("national_code", clean(profile.national_code))
        .eq("tenant_school_id", profile.tenant_school_id).maybeSingle();
      if (studentError || !student) return reply({ message: "نام دانش‌آموز در پرونده مدرسه پیدا نشد." }, 403);
      displayName = [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" ") || displayName;
    }
    const credentials = await createLiveKitParticipantToken(
      liveKitRoomName,
      authData.user.id,
      displayName,
      { host: isTeacher || isManager, screenShare: isTeacher || isManager, role, ttlSeconds: 3600 },
    );
    // Temporary one-request diagnostic: verify the same server URL and API credentials
    // against LiveKit's authenticated HTTP API before the browser opens its WebSocket.
    const liveKitDiagnostic = await diagnoseLiveKitServer();
    const tokenDiagnostic = inspectLiveKitParticipantToken(credentials.token, liveKitRoomName);
    console.info("LiveKit connection preflight", {
      ...liveKitDiagnostic,
      ...tokenDiagnostic,
      server_url_secure: credentials.server_url.startsWith("wss://"),
    });
    if (!tokenDiagnostic.issuer_present || !tokenDiagnostic.room_join ||
        !tokenDiagnostic.room_matches || !tokenDiagnostic.can_subscribe ||
        tokenDiagnostic.expires_in_seconds < 60) {
      throw new Error("LiveKit participant token preflight failed.");
    }

    return reply({
      ok: true,
      ...credentials,
      expires_on: credentials.expires_at,
      room: {
        id: room.id,
        title: room.title,
        subject: room.subject,
        class_name: room.class_name,
        teacher: room.teacher,
      },
    });
  } catch (error) {
    console.error("classroom-realtime-token failed", String(error));
    return reply({
      message: String(error).includes("تنظیمات امن سرویس کلاس آنلاین")
        ? "تنظیمات امن سرویس جایگزین کلاس آنلاین در سرور ثبت نشده است."
        : "اتصال امن به سرویس صوت و تصویر انجام نشد؛ تنظیمات سرور را بررسی کنید.",
    }, 503);
  }
});
