# Teams launch authorization contract

Status: server-side contract and mocked tests only; not connected or deployed.

## Request contract

The future Teams launch endpoint accepts an authenticated bearer token and exactly one body field:

- `schedule_entry_id`: stable Frahoosh timetable row ID for the selected occurrence.

It rejects client-supplied `school_id`, `class_id`, `role`, `teacher_id`, `meeting_id`, `join_url`, or any other extra field. The school is taken from the authenticated account's active school membership. The occurrence, class, assigned teacher, meeting ID, and join URL are loaded by trusted server code.

## Authorization rules

- **Student:** authenticated Supabase user must resolve to one active, verified student roster link in the same school; its class ID must exactly equal the scheduled occurrence's class ID.
- **Teacher:** authenticated Supabase user must resolve to an active teacher record in the same school; its teacher ID must exactly equal the occurrence's assigned teacher ID.
- **Manager:** may receive school-scoped oversight metadata only. The manager response never includes or resolves a Teams join URL.
- All roles require an active school membership. Cross-school records fail closed.
- The meeting mapping must match the authenticated school, exact class, and exact schedule occurrence. Only an active HTTPS URL on `teams.microsoft.com` is eligible.
- Student/teacher launch is allowed only from two minutes before the scheduled start until the scheduled end. Cancelled, ended, malformed, or out-of-window sessions are denied.
- The browser never supplies a meeting ID or join URL. Graph credentials and access tokens remain server-side.

## Server adapter requirements

The dependency-injected handler in `classroom/teams/launch-authorization.ts` deliberately has no Supabase client or service-role key. A future Edge Function must provide these dependencies:

1. `authenticate(token)`: call Supabase Auth `getUser(token)`; do not decode a JWT manually or trust user-editable metadata.
2. `loadOccurrence(schoolId, scheduleEntryId)`: query by both keys and verify the scheduled date/period and school.
3. `loadStudentRosterLink(schoolId, authUserId)`: resolve the student from a trusted server-side identity link; do not match by display name or a browser-supplied national code.
4. `loadTeacherLink(schoolId, authUserId)`: resolve the teacher from a trusted identity mapping; do not guess by name.
5. `loadMeetingMapping(schoolId, classId, scheduleEntryId)`: query the exact meeting mapping with all three scope keys.

Use the authenticated user's JWT for ordinary RLS-protected reads where the schema supports it. If a privileged server client is unavoidable, keep it inside the Edge Function, derive all scope keys from verified records, and add explicit school/class predicates to every query. Never return the service-role key, Microsoft access token, or Graph credentials to the browser. Do not rely on `user_metadata` for authorization.

## Verification included

Mocked Deno tests cover student class isolation, active/verified roster binding, teacher assignment, school boundaries, manager oversight-only behavior, meeting mapping integrity, Teams URL validation, session windows, and rejection of forged client fields.

## Not yet implemented or proven

- No actual Edge Function is wired to this contract.
- No Supabase schema or migration has been changed. The current schema's canonical identity-link columns still need a read-only review before writing the adapter.
- No production query, service-role secret, Microsoft tenant, Graph call, meeting, or join URL has been used.
- These tests prove policy logic against mocks, not production RLS, real user records, tenant permissions, or Teams behavior.
