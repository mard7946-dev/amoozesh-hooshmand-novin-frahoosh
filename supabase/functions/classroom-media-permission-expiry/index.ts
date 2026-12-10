import { createClient } from "npm:@supabase/supabase-js@2";
import {
  listLiveKitParticipants,
  setLiveKitParticipantMicrophonePermission,
} from "../_shared/livekit.ts";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const clean = (value: unknown) => String(value ?? "").trim();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roomPattern = /^frahoosh-[A-Za-z0-9_-]{20,128}$/;

function serviceKeyFromEnv() {
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const raw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const candidate = typeof parsed === "string" ? parsed
        : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch {
      if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
    }
  }
  return key;
}

function constantTimeEqual(left: string, right: string): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return mismatch === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ message: "فقط درخواست POST پذیرفته می‌شود." }, 405);
  const url = clean(Deno.env.get("SUPABASE_URL"));
  const serviceKey = serviceKeyFromEnv();
  if (!url || !serviceKey) return reply({ message: "تنظیمات امن پاک‌سازی مجوز رسانه آماده نیست." }, 503);

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: config, error: configError } = await admin.from("classroom_media_expiry_config")
      .select("cron_secret").eq("singleton", true).maybeSingle();
    if (configError) throw configError;
    const suppliedSecret = clean(req.headers.get("x-frahoosh-cron-secret"));
    if (!config?.cron_secret || !constantTimeEqual(suppliedSecret, clean(config.cron_secret))) {
      return reply({ message: "درخواست زمان‌بندی‌شده مجاز نیست." }, 401);
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const staleRevokingBefore = new Date(now.getTime() - 60_000).toISOString();
    const [activeDueResult, staleRevokingResult] = await Promise.all([
      admin.from("classroom_media_permission_leases")
        .select("id,tenant_school_id,room_id,schedule_entry_id,room_name,student_user_id,expires_at,status,attempt_count,updated_at")
        .eq("status", "active")
        .lte("expires_at", nowIso)
        .order("expires_at", { ascending: true })
        .limit(100),
      admin.from("classroom_media_permission_leases")
        .select("id,tenant_school_id,room_id,schedule_entry_id,room_name,student_user_id,expires_at,status,attempt_count,updated_at")
        .eq("status", "revoking")
        .lte("expires_at", nowIso)
        .lt("updated_at", staleRevokingBefore)
        .order("expires_at", { ascending: true })
        .limit(100),
    ]);
    if (activeDueResult.error) throw activeDueResult.error;
    if (staleRevokingResult.error) throw staleRevokingResult.error;
    const dueLeases = [...(activeDueResult.data ?? []), ...(staleRevokingResult.data ?? [])]
      .sort((a: any, b: any) => new Date(a.expires_at).getTime() - new Date(b.expires_at).getTime())
      .slice(0, 100);

    let revoked = 0;
    let renewed = 0;
    let failed = 0;
    let skipped = 0;

    for (const lease of dueLeases ?? []) {
      const leaseId = clean(lease.id);
      const roomName = clean(lease.room_name);
      const studentId = clean(lease.student_user_id);
      if (!uuidPattern.test(studentId) || !roomPattern.test(roomName)) {
        await admin.from("classroom_media_permission_leases")
          .update({ status: "revoked", revoked_at: nowIso, last_error: "invalid_lease_identity", updated_at: nowIso })
          .eq("id", leaseId).eq("status", "active");
        skipped++;
        continue;
      }

      // Claim only an expired active row. A concurrent teacher renewal changes
      // status/expiry, preventing this worker from revoking a fresh grant.
      const claimQuery = admin.from("classroom_media_permission_leases")
        .update({ status: "revoking", updated_at: nowIso })
        .eq("id", leaseId).lte("expires_at", nowIso);
      const { data: claimed, error: claimError } = lease.status === "revoking"
        ? await claimQuery.eq("status", "revoking").lt("updated_at", staleRevokingBefore).select("id").maybeSingle()
        : await claimQuery.eq("status", "active").select("id").maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) { skipped++; continue; }

      try {
        const identity = "user-" + studentId;
        const participants = await listLiveKitParticipants(roomName);
        const connected = participants.some((participant: any) => clean(participant.identity) === identity);
        if (connected) {
          await setLiveKitParticipantMicrophonePermission(roomName, identity, false);
        }

        // If a teacher renewed during the network call, preserve that newer
        // lease and restore its server permission instead of leaving it muted.
        const { data: latest, error: latestError } = await admin.from("classroom_media_permission_leases")
          .select("status,expires_at").eq("id", leaseId).maybeSingle();
        if (latestError) throw latestError;
        if (latest?.status === "active" && new Date(latest.expires_at).getTime() > Date.now()) {
          if (connected) await setLiveKitParticipantMicrophonePermission(roomName, identity, true);
          renewed++;
          continue;
        }

        const { error: finishError } = await admin.from("classroom_media_permission_leases")
          .update({ status: "revoked", revoked_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString() })
          .eq("id", leaseId).eq("status", "revoking");
        if (finishError) throw finishError;
        revoked++;
      } catch (error) {
        const safeError = clean(error).slice(0, 240) || "livekit_revoke_failed";
        await admin.from("classroom_media_permission_leases")
          .update({
            status: "active",
            attempt_count: Math.min(100000, Number(lease.attempt_count || 0) + 1),
            last_error: safeError,
            updated_at: new Date().toISOString(),
          })
          .eq("id", leaseId).eq("status", "revoking");
        failed++;
      }
    }

    return reply({ ok: true, scanned: dueLeases.length, revoked, renewed, failed, skipped });
  } catch (error) {
    console.error("classroom microphone lease expiry failed", String(error));
    return reply({ message: "پاک‌سازی مجوزهای منقضی‌شده انجام نشد." }, 503);
  }
});
