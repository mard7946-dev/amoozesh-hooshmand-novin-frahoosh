# Teams launch authorization and Supabase integration

Status: proposed in PR #437 only; not deployed.

## Request contract
The `teams-classroom-launch` Edge Function accepts a valid Supabase bearer token and exactly one body field: numeric `schedule_entry_id`. It rejects client-supplied school, class, role, teacher, meeting ID, date, or join URL. The occurrence date is derived from the server clock in `Asia/Tehran`.

## Identity and authorization
- Supabase Auth `getUser(token)` verifies the session. Role and school are never read from editable JWT/user metadata.
- `account_settings.auth_user_id` must resolve to exactly one school-scoped profile.
- `school_memberships` must contain an active membership for the same Auth user, school, and role.
- The school must be active and have a currently valid subscription.
- Student identity resolves through the account national code to exactly one student row in the same school. The official class name must match the selected timetable row.
- Teacher identity resolves by exact `weekly_schedule_entries.teacher_username` to the authenticated teacher account username. It does not guess by teacher name. The read-only audit found 138/144 schedule rows have a matching teacher account username; six unmatched rows fail closed.
- Students and teachers are blocked when either the platform-wide classroom flag or school's `online_class_enabled` flag is off.
- Ordinary entry requires the timetable row to be enabled/activated for the current Tehran date and the scheduled time window. FRAH001's manual daily activation is respected.
- School managers retain test access to provisioned meetings in their own school even when ordinary toggles, timetable activation, or the scheduled time window are off. This does not bypass active membership, school identity, subscription, or exact Teams meeting mapping.

## Teams meeting registry
The new `teams_class_meetings` table is separate from all LiveKit/Jitsi/Cloudflare tables and legacy `join_url/meeting_url` fields. It maps one timetable row and Tehran occurrence date to one Teams meeting. It stores meeting ID and join URL, never access tokens. Direct browser roles receive no table privileges; only the service role can manage mappings. A database trigger verifies that the timetable row and online class belong to the same school.

## Live schema audit
Read-only inspection of project `gtmmllcxhdejwjjnyzrh` found:
- 242 student roster rows; all have national codes and 240 have matching student accounts.
- Teacher accounts currently lack national-code links; exact timetable `teacher_username` is the viable strict mapping.
- 138/144 timetable rows match a teacher account username; unmatched rows must be corrected before those teachers can enter.
- Existing classroom meeting registry and legacy join URL columns belong to the old runtime and are not reused.
- FRAH001 is active, online classes are enabled, and an active subscription was present at audit time.

## Not deployed or proven
No migration was applied, no Edge Function deployed, and no Microsoft tenant, Entra organizer mapping, Graph request, Teams meeting, Android client, or concurrency test has been exercised. CI and review must pass before a separately authorized deployment and pilot.
