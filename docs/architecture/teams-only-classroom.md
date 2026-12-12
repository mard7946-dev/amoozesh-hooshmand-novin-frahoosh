# Teams-only classroom architecture

Status: architecture baseline / not deployed
Target repository: mard7946-dev/amoozesh-hooshmand-novin-frahoosh
Base branch: main
Scope: replace the online-classroom runtime with Microsoft Teams. This document does not authorize tenant creation, purchases, production configuration, data migrations, or cutover.

## Binding product decision

All new online-classroom runtime work must target Microsoft Teams and Microsoft 365 / Microsoft Graph only.

Do not extend, wrap, or reuse the previous classroom runtime:
- LiveKit media rooms, tokens, SDK, signaling, or reconnect logic
- Jitsi meeting rooms or tokens
- the previous Cloudflare classroom board Worker / Durable Object protocol
- previous classroom-specific polling, attendance, and media orchestration

These components may remain untouched in the repository and production during the transition solely as rollback/reference material. They are not dependencies of the new Teams path. Do not delete or disable them until the Teams acceptance gates pass and a separately approved cutover plan exists.

No new custom media SFU, custom WebRTC classroom stack, or legacy-board compatibility bridge is in scope.

## Classroom topology (fixed)

There are nine independent classes and nine independent Teams meetings in each concurrent teaching period. The three groups below are administrative groupings only; they are never shared meetings.

- Core 1: 7/1, 7/2, 7/3
- Core 2: 7/4, 8/1, 8/2
- Core 3: 9/1, 9/2, 9/3

Each meeting has its own teacher/organizer assignment, class roster, join URL, session lifecycle, attendance artifact, and class-specific access decision. A participant must never be routed to another class meeting. No cross-class audio, video, chat, whiteboard, files, or attendance data.

Known school roster baseline (FRAH001): 242 students:
- 7/1 26; 7/2 25; 7/3 26
- 7/4 25; 8/1 24; 8/2 25
- 9/1 29; 9/2 30; 9/3 32

These are roster counts, not load-test evidence.

## Responsibility boundaries

### Frahoosh remains the school system of record
- Authenticate the existing Frahoosh user and resolve school, role, class, roster membership, and schedule.
- Enforce school isolation and class-level authorization before returning a meeting launch action.
- Resolve the exact Teams meeting mapped to the scheduled class session.
- Record the Frahoosh launch attempt and reconcile authoritative Teams attendance artifacts after the meeting.
- Present teacher/manager reports in the existing Persian/Shamsi experience.

### Microsoft Teams is the only classroom runtime
- Live audio/video meeting, participant controls, lobby, meeting policies, and meeting lifecycle.
- Teams Whiteboard for collaborative teaching; Teams file/PDF presentation or Whiteboard PDF import where supported.
- Teams/Graph meeting attendance reports as the source for post-meeting participant join/leave/duration evidence.

### Microsoft Graph / Entra ID
- Provision and retrieve online meetings for the correct organizer.
- Store meeting identifiers and join URLs securely, scoped to school + class + scheduled session.
- Retrieve attendance reports using the least-privilege permissions and tenant-admin consent actually supported by Microsoft.
- Prefer verified school Entra identities for students and teachers. A typed guest display name is not proof of identity.

## Identity and attendance rules

1. A Frahoosh login alone does not automatically prove that a Teams attendee is the same person unless the join is bound to a verified Microsoft identity or another Microsoft-supported verifiable identity mechanism.
2. Anonymous/guest joins may be allowed only if school policy explicitly accepts their weaker identity assurance. Such records must be marked unverified, never silently treated as verified attendance.
3. The mapping from Frahoosh user ID to Entra object/user ID must be unique, school-scoped, auditable, and protected from client-side modification.
4. Attendance must distinguish: Frahoosh launch, Teams attendee identity, join/leave intervals, verified/unverified identity, and missing/late attendance artifacts.
5. Do not claim real-time attendance from the post-meeting Graph attendance report. If real-time attendance is required, validate a supported Microsoft mechanism before designing it.

## Meeting provisioning and concurrency

- Provision one independent online meeting per class session, under a named authorized organizer.
- Never assume that one organizer account can host all nine concurrent meetings. Verify organizer licensing, simultaneous-meeting behavior, meeting policy, and tenant limits with a real pilot.
- Store organizer identity and meeting mapping server-side. Do not trust meeting IDs, class IDs, organizer IDs, or join URLs supplied by the browser.
- Meeting creation must be idempotent for a class + schedule occurrence; retries must not create uncontrolled duplicate meetings.
- Meeting lifecycle and expiry must be explicit. Reuse/recurrence is permitted only after its security and attendance implications are tested.

## Whiteboard and learning materials

- Use Teams Whiteboard as the only collaborative whiteboard in the new classroom path.
- Evaluate teacher and student editing permissions on Android, guest/verified identities, board persistence, PDF import, page navigation, and post-meeting access.
- Use Teams-supported file sharing / presentation for PDFs where Whiteboard import is inadequate.
- Do not silently fall back to the old Cloudflare board or rebuild the old board protocol.
- If Teams Whiteboard and supported Teams file presentation fail a required school workflow, stop and report the gap for a product decision; do not smuggle the old infrastructure into the new path.

## Mobile and low-bandwidth requirements

- Validate the current supported Teams Android app join flow; do not promise browser-only mobile meetings.
- Test audio-only participation, camera disabled by default where policy permits, reconnect after network loss, app background/foreground, device permission recovery, and low-bandwidth behavior on representative Android devices.
- Test teacher controls and lobby behavior with actual student roles, not only organizer accounts.

## Security and tenant boundaries

- Every lookup and write must be scoped by school ID, class ID, scheduled session ID, and authorized role.
- A user cannot select or override another class's meeting by editing request parameters.
- Only server-side trusted code may create meetings, resolve organizers, issue launch links, or ingest Graph attendance.
- Store Microsoft credentials in the approved secret store; never commit secrets, refresh tokens, certificates, or tenant identifiers that are intended to remain private.
- Use least-privilege Graph permissions. Any application permission requiring tenant admin consent or application access policy must be documented and approved by the authorized school/Microsoft 365 administrator.
- Do not create a tenant, register an app, purchase a domain/license, or change live tenant policies as part of this branch.

## Required acceptance gates

A Teams pilot is not accepted until all gates below have evidence:

1. **Eligibility and licensing:** school A1 eligibility confirmed by Microsoft; organizer and student licensing model confirmed.
2. **Organizer/concurrency:** nine distinct meetings can run simultaneously under the actual intended organizer arrangement; test 3, then 6, then 9.
3. **Roster scale:** controlled test up to 242 participants across the nine independent meetings (not 242 in each room), with class distribution above.
4. **Isolation:** negative tests prove that a student, teacher, or manipulated client request cannot enter/read another class meeting, roster, board, files, chat, or attendance.
5. **Android:** real-device join and return-to-Frahoosh experience works without confusing second authentication or arbitrary display-name substitution.
6. **Media:** teacher/student audio, camera controls, lobby, reconnect, weak-network recovery, and no cross-room media leakage.
7. **Whiteboard/files:** teacher writing is visible to students; student permissions behave as configured; PDF presentation/import, page changes, persistence, and mobile usability pass.
8. **Attendance:** Graph artifacts are retrieved reliably; join/leave/duration are reconciled to verified identities; missing reports and anonymous users are clearly represented.
9. **Operations:** rate limits, retries, idempotency, token/secret handling, monitoring, failure alerts, and recovery are tested.
10. **Rollback/cutover:** a written cutover and rollback plan is reviewed. Old infrastructure remains untouched until explicit approval.

A successful static build or a single-user meeting is not evidence that the nine-room / 242-participant requirement has passed.

## Current implementation phase

Phase 0 — architecture and feasibility:
- Confirm Microsoft 365 A1 eligibility and tenant prerequisites with an authorized school administrator.
- Verify Graph online-meeting creation and attendance-report access with a test tenant/account.
- Verify organizer concurrency and the Android/Whiteboard workflow.
- Preserve the Teams-only target and keep all legacy classroom runtime code untouched.

Phase 0.5 — isolated launch-security prototype (PR #437; draft, not merged):
- Add a pure authorization contract and a proposed `teams-classroom-launch` Supabase Edge Function. It verifies the Supabase Auth user, active school membership, school subscription, student roster or exact teacher timetable username, and the date-specific Teams meeting mapping.
- Add a proposed `teams_class_meetings` migration. It is separate from all LiveKit/Jitsi/Cloudflare tables and legacy meeting URL columns; browser roles receive no direct table privileges.
- Preserve FRAH001's manual daily activation behavior. Ordinary student/teacher access respects platform/school toggles and the session window; the school manager retains own-school test access only when an exact provisioned Teams meeting exists.
- Read-only live schema audit found 242 student roster rows (240 with matching student accounts), and 138 of 144 timetable rows have a matching teacher account username. Six unmatched timetable rows fail closed and need school-data correction before those teachers can use the Teams path.
- CI tests the proposed migration in an isolated PostgreSQL database and type-checks/tests the launch authorization. These checks do not prove live RLS, real Supabase identity resolution, Microsoft tenant permissions, or Teams behavior.

No migration has been applied to the live Supabase project, no Edge Function has been deployed, and no production data, Cloudflare resource, GitHub Pages deployment, or Microsoft tenant configuration has been changed.
