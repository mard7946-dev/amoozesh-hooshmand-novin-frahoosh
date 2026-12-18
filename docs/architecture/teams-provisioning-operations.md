# Teams provisioning operations — FRAH001

This is a staged, server-only integration. It does not replace the LiveKit classroom until a school administrator completes tenant setup and the pilot gates are passed.

## Provisioning endpoint

`POST /functions/v1/teams-classroom-provision`

Requires a valid Supabase user JWT and an active manager membership in school `FRAH001`. The request body contains only:

```json
{ "occurrenceDate": "YYYY-MM-DD", "period": 1 }
```

The function loads the authoritative timetable from Supabase, requires exactly nine classes for that Tehran weekday and period, maps the nine approved class codes, checks that each class has a separate organizer, and creates/reuses nine separate Microsoft Graph online meetings. Meeting IDs and join URLs are stored only in the server-only `teams_class_meetings` registry. The existing launch endpoint independently checks the authenticated student's class roster or the assigned teacher before returning a URL.

The endpoint is intentionally limited to the next 14 days and periods 1–6. It is not a public meeting-creation API.

## Required server secrets

Set these as Supabase Edge Function secrets only after an authorized adult school administrator has created/approved the Microsoft Entra tenant and app registration:

- `MICROSOFT_TENANT_ID`
- `MICROSOFT_CLIENT_ID`
- `MICROSOFT_CLIENT_SECRET`
- `TEAMS_ORGANIZER_MAP_JSON`

`TEAMS_ORGANIZER_MAP_JSON` is a JSON object whose keys are the exact `weekly_schedule_entries.teacher_username` values and whose values are the corresponding Entra user object IDs (GUIDs). For a concurrent nine-class period, all nine values must be distinct. Do not put credentials, tokens, or Entra IDs in frontend code, GitHub commits, or chat messages.

Example shape only (not real credentials):

```json
{
  "teacher_username_1": "00000000-0000-4000-8000-000000000001",
  "teacher_username_2": "00000000-0000-4000-8000-000000000002"
}
```

The map must include every teacher assigned to the nine classes being provisioned. It is deliberately configured by the tenant administrator, not accepted from the browser or a student/teacher request.

## Microsoft tenant prerequisites

The Entra app needs Microsoft Graph application permission `OnlineMeetings.ReadWrite.All` with tenant-admin consent. A tenant administrator must also create and apply an application access policy that authorizes the app to create meetings for the mapped organizer accounts. Verify policy propagation and each organizer's Teams license/policy before pilot use.

Attendance import is a separate stage and requires the appropriate Graph attendance-report permission and application access policy. This provisioning endpoint does not claim that attendance reporting is connected.

## Operational safeguards / remaining gates

- The Teams meeting registry migration must be applied to the correct Supabase project before deploying the function.
- Deploy this Edge Function and `teams-classroom-launch` only after review, migration reconciliation, and tenant approval.
- Test one class, then 3, 6, and 9 simultaneous meetings. A successful mocked CI test is not a live Microsoft tenant test or a capacity guarantee.
- Verify Android Teams app join, teacher/roster identity, whiteboard/PDF workflows, attendance reports, and weak-network behavior.
- Keep LiveKit available as rollback until all pilot gates pass. Do not delete its code, secrets, or project during the pilot.
