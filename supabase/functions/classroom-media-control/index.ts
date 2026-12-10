import { createClient } from "npm:@supabase/supabase-js@2";
import {
  listLiveKitParticipants,
  setLiveKitParticipantCameraPermission,
  setLiveKitParticipantMicrophonePermission,
} from "../_shared/livekit.ts";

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
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PUBLISHABLE_KEY = "sb_publishable_esNNTGYl6aXb6FlINJxPKA_Dl6KuInP";

function serviceKeyFromEnv() {
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const raw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const candidate = typeof parsed === "string" ? parsed : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch {
      if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
    }
  }
  return key;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "فقط درخواست POST پذیرفته می‌شود." }, 405);

  const bearer = clean(req.headers.get("authorization")).replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);
  const url = clean(Deno.env.get("SUPABASE_URL"));
  const serviceKey = serviceKeyFromEnv();
  if (!url || !serviceKey) return reply({ message: "اتصال امن سرویس کلاس آنلاین تنظیم نشده است." }, 503);

  try {
    const body = await req.json().catch(() => ({}));
    const roomId = Number(body?.room_id);
    const scheduleEntryId = Number(body?.schedule_entry_id);
    const allowed = body?.allowed;
    const mediaType = clean(body?.media_type || "camera");
    const targetUserId = clean(body?.target_user_id);
    if (!Number.isSafeInteger(roomId) || roomId < 1
      || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1
      || typeof allowed !== "boolean"
      || !["camera", "microphone"].includes(mediaType)
      || (targetUserId && !uuidPattern.test(targetUserId))
      || (mediaType === "microphone" && (!targetUserId || !allowed && body?.allowed !== false))) {
      return reply({ message: "اطلاعات تغییر مجوز رسانه معتبر نیست." }, 400);
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);

    const authorizationResponse = await fetch(url + "/functions/v1/classroom-authorize", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: PUBLISHABLE_KEY,
        Authorization: "Bearer " + bearer,
      },
      body: JSON.stringify({
        room_id: roomId,
        schedule_entry_id: scheduleEntryId,
        active_role: clean(body?.active_role),
      }),
    });
    const authorization = await authorizationResponse.json().catch(() => ({}));
    if (!authorizationResponse.ok || !authorization?.ok || !authorization?.room || !authorization?.profile) {
      return reply({ message: authorization?.message || "مجوز مدیریت رسانهٔ این کلاس تأیید نشد." }, authorizationResponse.status || 403);
    }
    const profile = authorization.profile;
    if (clean(profile.user_id) !== authData.user.id
      || Number(authorization.room.id) !== roomId
      || Number(authorization.room.schedule_entry_id) !== scheduleEntryId) {
      return reply({ message: "کلاس، زنگ یا هویت مدیر رسانه با مجوز سرور همخوانی ندارد." }, 403);
    }

    const role = norm(profile.role);
    const canModerate = ["teacher", "دبیر", "معلم", "manager", "مدیر", "مدیریت"].includes(role);
    if (!canModerate) return reply({ message: "تغییر مجوز رسانه فقط برای دبیر یا مدیر همین مدرسه مجاز است." }, 403);

    const schoolId = clean(profile.tenant_school_id);
    const { data: registry, error: registryError } = await admin.from("classroom_realtime_meetings")
      .select("cloudflare_meeting_id")
      .eq("tenant_school_id", schoolId)
      .eq("online_class_id", roomId)
      .maybeSingle();
    if (registryError) throw registryError;
    const roomName = clean(registry?.cloudflare_meeting_id);
    if (!/^frahoosh-[A-Za-z0-9_-]{20,128}$/.test(roomName)) {
      return reply({ message: "اتاق امن LiveKit این کلاس پیدا نشد." }, 409);
    }

    const roster = (Array.isArray(authorization.class_participants) ? authorization.class_participants : [])
      .filter((person: any) => person?.role === "student" && uuidPattern.test(clean(person?.user_id)));
    const rosterIds = new Set(roster.map((person: any) => clean(person.user_id)));
    if (targetUserId && !rosterIds.has(targetUserId)) {
      return reply({ message: "دانش‌آموز انتخاب‌شده عضو فهرست همین کلاس نیست." }, 403);
    }

    const connected = await listLiveKitParticipants(roomName);
    const allowedIdentities = new Set([...rosterIds].map(id => "user-" + id));
    const selected = connected.filter((participant: any) =>
      allowedIdentities.has(clean(participant.identity))
      && (!targetUserId || clean(participant.identity) === "user-" + targetUserId)
    );

    if (mediaType === "microphone" && selected.length !== 1) {
      return reply({ message: "دانش‌آموز انتخاب‌شده در اتاق این کلاس متصل نیست؛ وضعیت ورود او را بررسی کنید." }, 409);
    }
    if (mediaType === "microphone") {
      const identity = "user-" + targetUserId;
      const leaseKey = {
        tenant_school_id: schoolId,
        room_id: roomId,
        schedule_entry_id: scheduleEntryId,
        student_user_id: targetUserId,
        media_type: "microphone",
      };

      if (allowed) {
        const requestedDuration = Number(body?.duration_seconds ?? 60);
        const durationSeconds = Number.isInteger(requestedDuration)
          && requestedDuration >= 15 && requestedDuration <= 90
          ? requestedDuration
          : 60;
        const expiresAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
        const { error: leaseError } = await admin.from("classroom_media_permission_leases")
          .upsert({
            ...leaseKey,
            room_name: roomName,
            granted_by: authData.user.id,
            expires_at: expiresAt,
            status: "active",
            attempt_count: 0,
            last_error: null,
            revoked_at: null,
            updated_at: new Date().toISOString(),
          }, {
            onConflict: "tenant_school_id,room_id,schedule_entry_id,student_user_id,media_type",
          });
        if (leaseError) throw leaseError;

        try {
          await setLiveKitParticipantMicrophonePermission(roomName, identity, true);
        } catch (error) {
          // Leave an immediately-due active lease so the independent expiry
          // worker retries a possible partial LiveKit permission update.
          await admin.from("classroom_media_permission_leases")
            .update({ expires_at: new Date().toISOString(), last_error: "grant_update_failed", updated_at: new Date().toISOString() })
            .match(leaseKey).eq("status", "active");
          throw error;
        }
        return reply({
          ok: true, media_type: "microphone", allowed: true, updated: 1,
          expires_at: expiresAt, duration_seconds: durationSeconds,
        });
      }

      const revokedAt = new Date().toISOString();
      const { error: shortenError } = await admin.from("classroom_media_permission_leases")
        .update({ expires_at: revokedAt, updated_at: revokedAt })
        .match(leaseKey).in("status", ["active", "revoking"]);
      // Revoke the LiveKit permission even if the lease bookkeeping update fails.
      await setLiveKitParticipantMicrophonePermission(roomName, identity, false);
      if (shortenError) throw shortenError;
      const { error: finishError } = await admin.from("classroom_media_permission_leases")
        .update({ status: "revoked", revoked_at: revokedAt, last_error: null, updated_at: revokedAt })
        .match(leaseKey).in("status", ["active", "revoking"]);
      if (finishError) throw finishError;
      return reply({ ok: true, media_type: "microphone", allowed: false, updated: 1, expires_at: null });
    }

    const results = await Promise.allSettled(selected.map((participant: any) =>
      setLiveKitParticipantCameraPermission(roomName, clean(participant.identity), allowed)
    ));
    const updated = results.filter(result => result.status === "fulfilled").length;
    const failed = results.length - updated;
    if (failed) {
      console.error("classroom media permission update partially failed", { roomId, scheduleEntryId, updated, failed });
      return reply({
        ok: false,
        allowed,
        updated,
        message: "مجوز دوربین برای بعضی از دانش‌آموزان تغییر نکرد؛ دوباره تلاش کنید.",
      }, 503);
    }
    return reply({ ok: true, media_type: "camera", allowed, updated });
  } catch (error) {
    console.error("classroom-media-control failed", String(error));
    return reply({ message: "تغییر مجوز دوربین انجام نشد؛ اتصال کلاس را بررسی کنید." }, 503);
  }
});
