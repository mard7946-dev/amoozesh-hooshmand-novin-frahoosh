import { createClient } from "npm:@supabase/supabase-js@2";
import { createTeamsMeetingService } from "../../../classroom/teams/meeting-service.ts";
import {
  buildTeamsMeetingProvisioningBatch,
  type FrahooshWeeklyScheduleRow,
} from "../../../classroom/teams/schedule-adapter.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const normalize = (value: unknown) => clean(value).normalize("NFKC")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/\s+/g, " ").toLocaleLowerCase("fa");
const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
const CLASS_CODES = ["7/1","7/2","7/3","7/4","8/1","8/2","9/1","9/2","9/3"] as const;

function readOrganizerMap(): Map<string, string> | null {
  const raw = clean(Deno.env.get("TEAMS_ORGANIZER_MAP_JSON"));
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const entries = Object.entries(value as Record<string, unknown>)
      .map(([key, id]) => [clean(key), clean(id)] as const);
    if (entries.some(([key, id]) => !key || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) return null;
    return new Map(entries);
  } catch {
    return null;
  }
}

function parsePeriod(value: unknown): number | null {
  const number = Number(normalize(value));
  return Number.isInteger(number) && number >= 1 && number <= 6 ? number : null;
}

function parseDate(value: unknown): string | null {
  const date = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function getServiceKey(): string {
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const raw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (!raw) return key;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") key = parsed.trim() || key;
    else if (parsed && typeof parsed === "object") {
      const item = parsed as Record<string, unknown>;
      const candidate = item.default ?? item.service_role ?? item.serviceRole ?? item.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    }
  } catch {
    if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
  }
  return key;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);

  const supabaseUrl = clean(Deno.env.get("SUPABASE_URL"));
  const serviceKey = getServiceKey();
  if (!supabaseUrl || !serviceKey) return reply({ error: "provisioning_service_unavailable" }, 503);

  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const token = authorization.replace(/^Bearer\s+/i, "").trim();
    if (!token) return reply({ error: "authentication_required" }, 401);

    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return reply({ error: "authentication_required" }, 401);

    const { data: profiles, error: profileError } = await db.from("account_settings")
      .select("role,auth_user_id,tenant_school_id")
      .eq("auth_user_id", auth.user.id).limit(2);
    if (profileError || !profiles || profiles.length !== 1 ||
        !["manager","مدیر","مدیریت","مدیر مدرسه","مدیریت مدرسه"].includes(normalize(profiles[0].role)) || !profiles[0].tenant_school_id ||
        profiles[0].auth_user_id !== auth.user.id) {
      return reply({ error: "school_manager_required" }, 403);
    }
    const schoolId = String(profiles[0].tenant_school_id);
    const [{ data: school, error: schoolError }, { data: memberships, error: membershipError }] = await Promise.all([
      db.from("schools").select("school_code,status").eq("id", schoolId).maybeSingle(),
      db.from("school_memberships").select("role,is_active")
        .eq("school_id", schoolId).eq("auth_user_id", auth.user.id).eq("is_active", true).limit(10),
    ]);
    if (schoolError || membershipError || !school || school.status !== "active" ||
        clean(school.school_code).toUpperCase() !== "FRAH001" ||
        !(memberships ?? []).some((item: any) => item.is_active === true && ["manager","مدیر","مدیریت","مدیر مدرسه","مدیریت مدرسه"].includes(normalize(item.role)))) {
      return reply({ error: "school_scope_denied" }, 403);
    }

    const body = await req.json().catch(() => null);
    const occurrenceDate = parseDate(body?.occurrenceDate);
    const period = parsePeriod(body?.period);
    if (!occurrenceDate || !period) return reply({ error: "invalid_occurrence" }, 400);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tehran" }).format(new Date());
    const dayDelta = (Date.parse(occurrenceDate + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86_400_000;
    if (dayDelta < 0 || dayDelta > 14) return reply({ error: "occurrence_outside_allowed_window" }, 400);

    const organizerMap = readOrganizerMap();
    const tenantId = clean(Deno.env.get("MICROSOFT_TENANT_ID"));
    const clientId = clean(Deno.env.get("MICROSOFT_CLIENT_ID"));
    const clientSecret = Deno.env.get("MICROSOFT_CLIENT_SECRET") ?? "";
    if (!organizerMap || !tenantId || !clientId || !clientSecret) {
      return reply({ error: "microsoft_tenant_not_configured" }, 503);
    }

    const { data: allRows, error: scheduleError } = await db.from("weekly_schedule_entries")
      .select("id,tenant_school_id,class_name,weekday,period,subject,teacher_id,teacher_username,start_time,end_time,online_class_id")
      .eq("tenant_school_id", schoolId).eq("period", period).limit(250);
    if (scheduleError || !allRows) return reply({ error: "schedule_unavailable" }, 503);

    const weekday = new Intl.DateTimeFormat("fa-IR", { timeZone: "Asia/Tehran", weekday: "long" })
      .format(new Date(occurrenceDate + "T12:00:00.000Z"));
    const normalizeWeekday = (value: unknown) => normalize(value).replace(/[\s\u200c]/g, "");
    const rows = allRows.filter((row: any) => normalizeWeekday(row.weekday) === normalizeWeekday(weekday));
    if (rows.length !== 9) return reply({ error: "nine_class_schedule_required", expected: 9, found: rows.length }, 409);

    const classCodeByName = new Map<string, typeof CLASS_CODES[number]>(
      CLASS_CODES.map(code => [code.replace("/", "/"), code]),
    );
    const batch = buildTeamsMeetingProvisioningBatch(rows as FrahooshWeeklyScheduleRow[], {
      tenantSchoolId: schoolId,
      schoolCode: "FRAH001",
      occurrenceDate,
      period,
      classCodeByName,
      organizerEntraIdByTeacherId: organizerMap,
    });
    const uniqueOrganizers = new Set(batch.map(item => item.organizerEntraObjectId.toLowerCase()));
    if (uniqueOrganizers.size !== 9) {
      return reply({ error: "each_concurrent_class_requires_a_distinct_organizer" }, 409);
    }

    const onlineClassIds = [...new Set(rows.map((row: any) => Number(row.online_class_id)))];
    if (onlineClassIds.length !== 9 || onlineClassIds.some(id => !Number.isInteger(id))) {
      return reply({ error: "class_room_mapping_invalid" }, 409);
    }
    const { data: classes, error: classError } = await db.from("online_classes")
      .select("id,tenant_school_id").eq("tenant_school_id", schoolId).in("id", onlineClassIds);
    if (classError || !classes || classes.length !== 9) return reply({ error: "class_room_mapping_invalid" }, 409);

    const service = createTeamsMeetingService({ tenantId, clientId, clientSecret });
    const results: Array<{ classCode: string; status: string }> = [];
    for (const item of batch) {
      const source = rows.find((row: any) => String(row.id) === item.scheduleEntryId);
      if (!source) return reply({ error: "schedule_mapping_inconsistent" }, 409);
      const pending = {
        tenant_school_id: schoolId,
        schedule_entry_id: Number(item.scheduleEntryId),
        online_class_id: Number(source.online_class_id),
        occurrence_date: occurrenceDate,
        period,
        class_name: String(source.class_name),
        external_id: item.meeting.externalId,
        organizer_auth_user_id: null,
        organizer_entra_user_id: item.organizerEntraObjectId,
        starts_at: item.meeting.startDateTime,
        ends_at: item.meeting.endDateTime,
        status: "pending",
        created_by: auth.user.id,
        updated_at: new Date().toISOString(),
      };
      const { error: savePendingError } = await db.from("teams_class_meetings")
        .upsert(pending, { onConflict: "tenant_school_id,schedule_entry_id,occurrence_date" });
      if (savePendingError) return reply({ error: "meeting_registry_unavailable" }, 503);

      try {
        const created = await service.createOrGetMeeting({
          organizerEntraObjectId: item.organizerEntraObjectId,
          meeting: item.meeting,
        });
        const { error: updateError } = await db.from("teams_class_meetings")
          .update({
            teams_meeting_id: created.meeting.id,
            join_url: created.meeting.joinWebUrl,
            status: "provisioned",
            last_error_code: null,
            updated_at: new Date().toISOString(),
          })
          .eq("tenant_school_id", schoolId)
          .eq("schedule_entry_id", Number(item.scheduleEntryId))
          .eq("occurrence_date", occurrenceDate);
        if (updateError) {
          results.push({ classCode: item.classCode, status: "graph_created_registry_update_failed" });
          continue;
        }
        results.push({ classCode: item.classCode, status: "provisioned" });
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error
          ? clean((error as { code?: unknown }).code).slice(0, 80)
          : "graph_request_failed";
        await db.from("teams_class_meetings").update({
          status: "pending",
          last_error_code: code || "graph_request_failed",
          updated_at: new Date().toISOString(),
        }).eq("tenant_school_id", schoolId)
          .eq("schedule_entry_id", Number(item.scheduleEntryId))
          .eq("occurrence_date", occurrenceDate);
        results.push({ classCode: item.classCode, status: "pending" });
      }
    }

    const provisioned = results.filter(item => item.status === "provisioned").length;
    return reply({
      ok: provisioned === 9,
      occurrenceDate,
      period,
      expectedMeetings: 9,
      provisionedMeetings: provisioned,
      results,
    }, provisioned === 9 ? 200 : 207);
  } catch (error) {
    console.error("teams-classroom-provision failed", String(error));
    return reply({ error: "teams_provisioning_unavailable" }, 503);
  }
});
