# Teams-only feasibility findings and implementation gates

Research date: 2026-12-12
Status: read-only repository review + public Microsoft documentation review
No Microsoft tenant was accessed. No credentials, licenses, domains, or production resources were created or changed.

## Confirmed Microsoft capabilities

### Meeting capacity and A1
Microsoft's current Teams limits page lists up to 300 participants per meeting for Microsoft 365 A1 and selected business/education plans. The nine Frahoosh classes currently total 242 students, with the largest single roster at 32. The 300 limit is per meeting; it is not evidence that nine meetings will perform well simultaneously.

Microsoft's current A1 education guide describes Teams scheduled meetings, mobile/web access, Whiteboard and classroom collaboration in the A1 education offering. School eligibility must still be verified by Microsoft; no eligibility conclusion can be made from the school name alone.

Sources:
- https://learn.microsoft.com/en-us/microsoftteams/limits-specifications-teams
- https://learn.microsoft.com/en-us/microsoft-365/education/guide/0-start-baseline/baseline-products-features
- https://learn.microsoft.com/en-us/microsoft-365/commerce/subscriptions/verify-academic-eligibility

### Graph meeting provisioning
The Graph v1.0 onlineMeeting create API supports delegated work/school permission OnlineMeetings.ReadWrite via POST /me/onlineMeetings, or application permission OnlineMeetings.ReadWrite.All via POST /users/{userId}/onlineMeetings. For application permission, a tenant administrator must create and grant an application access policy to authorize the app to create meetings on behalf of the specified organizer.

The createOrGet API supports a caller-supplied external ID and returns an existing meeting when that external ID already exists. This is the preferred idempotency direction for scheduled class occurrences, subject to API behavior and pilot verification.

Sources:
- https://learn.microsoft.com/en-us/graph/api/application-post-onlinemeetings?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/graph/api/onlinemeeting-createorget?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/graph/cloud-communication-online-meeting-application-access-policy

### Attendance
Graph attendance report retrieval requires OnlineMeetingArtifact.Read.All for application or work/school delegated scenarios described in the API. Application access policy is also required for app-only access on behalf of an organizer. The Teams organizer policy controls whether reports are available and whether attendees can opt out; the policy can be configured to always include attendees, but this must be reviewed by the authorized tenant administrator with school privacy requirements.

The attendance report is a post-meeting artifact. It is not a guaranteed live attendance feed.

Sources:
- https://learn.microsoft.com/en-us/graph/api/meetingattendancereport-get?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/microsoftteams/teams-analytics-and-reports/meeting-attendance-report

### Identity
Teams labels anonymous participants as Unverified when they join without signing in or email verification; one-time email code yields Email verified. Requiring email-code verification for anonymous participants is a Teams Premium capability. A typed display name is not verified identity.

For reliable school attendance, preferred direction is to provision/use verified school Entra identities for students and teachers and maintain a server-side mapping from Frahoosh auth user ID to Entra object ID. If school identity provisioning is not possible, email-verified guests are a weaker fallback and must be explicitly marked as such. Unverified guest names must never be treated as confirmed student identity.

Sources:
- https://support.microsoft.com/en-us/teams/meetings/join-a-meeting-without-an-account-in-microsoft-teams
- https://learn.microsoft.com/en-us/microsoftteams/anonymous-users-in-meetings
- https://learn.microsoft.com/en-us/microsoftteams/trust-indicators

### Android and Whiteboard
Teams meetings are not supported in mobile web browsers; Android users must join through the Teams mobile app.

Microsoft documents that Whiteboard can be shared in Teams meetings on mobile and that attendees can ink and type collaboratively. The standard Whiteboard sharing experience is available to attendees in the organizer's organization by default; external participants require additional sharing configuration. This is a material reason to prefer school-managed identities over anonymous guests.

PDF import/presentation and student permissions still require an actual Android pilot; public feature documentation alone is not sufficient acceptance evidence.

Sources:
- https://support.microsoft.com/en-us/teams/meetings/i-can-t-join-a-meeting-in-microsoft-teams
- https://support.microsoft.com/en-us/whiteboard/use-whiteboard-in-teams-meetings-on-mobile
- https://support.microsoft.com/en-us/whiteboard/use-whiteboard-in-a-teams-meeting

## Important unknowns — do not assume
1. No reviewed Microsoft public source establishes a safe guaranteed concurrency figure for nine simultaneous meetings under one organizer identity. The design must not depend on one shared organizer. Pilot with distinct teacher organizer accounts (one organizer per simultaneously running class) and confirm policy/licensing behavior.
2. A 300-person per-meeting limit does not prove nine-room performance, 242-user join bursts, or weak-network quality.
3. A1 eligibility for this specific school is unknown until Microsoft verifies it.
4. Whiteboard PDF import, guest collaboration, permissions, and persistence on the exact Android devices used by the school are not yet proven.
5. The school has not supplied/confirmed a Microsoft 365 Education tenant, verified domain, organizer accounts, or student Entra identities.

## Existing repository integration points reviewed (main at dd718f590a613c7f9a5b84411715997551b1befd)
- classroom/realtime.html: old LiveKit client runtime. Must not be adapted into the Teams client.
- supabase/functions/classroom-authorize/index.ts: current Frahoosh school/role/schedule authorization. Reuse business rules only after isolating them into a provider-neutral authorization contract; do not retain legacy room-name derivation.
- supabase/functions/classroom-attendance/index.ts: old client heartbeat attendance. Teams attendance must instead be reconciled from Graph artifacts; do not treat browser heartbeat as authoritative Teams attendance.
- supabase/functions/classroom-meetings/index.ts: current ad-hoc meeting management with existing school/manager checks; it is not a Teams provisioning API.
- supabase/functions/classroom-reports/index.ts: current Frahoosh reporting and role authorization. Future Graph attendance ingestion should write normalized records that this UI can report, without trusting client-submitted attendee identity.
- Existing classroom_realtime_meetings table is explicitly keyed to cloudflare_meeting_id; it must not be repurposed as a Teams table.
- Existing classroom_attendance records are Frahoosh runtime sessions; do not silently mix them with Graph artifacts without a versioned source/provider field and a migration plan.

## Proposed Teams data contract (design only; no migration yet)

### teams_classroom_meetings
One row per school + class + scheduled occurrence:
- id UUID primary key
- tenant_school_id
- online_class_id
- schedule_entry_id
- session_occurrence_key (stable, unique idempotency key)
- organizer_entra_object_id
- teams_online_meeting_id
- teams_join_url (server-managed; never client-authoritative)
- external_id
- status (provisioning, scheduled, active, ended, failed, cancelled)
- created_at, updated_at

Constraints: unique (tenant_school_id, session_occurrence_key); unique (tenant_school_id, teams_online_meeting_id); server-side writes only; no direct client access. Class/school/schedule references validated from Frahoosh, never accepted as trusted from the browser.

### teams_identity_map
One row per verified school user:
- tenant_school_id
- frahoosh_auth_user_id
- entra_object_id
- identity_status (pending, verified, disabled)
- verified_at, verified_by

Constraints: unique (tenant_school_id, frahoosh_auth_user_id); unique (tenant_school_id, entra_object_id); manager/admin-only provisioning; never accept arbitrary Entra IDs from a student client.

### teams_attendance_artifacts
Normalized attendee intervals from Graph:
- tenant_school_id, online_class_id, schedule_entry_id
- teams_online_meeting_id, attendance_report_id
- entra_object_id nullable for guests
- teams_attendee_id, display_name
- identity_status (verified_school_identity, verified_external, unverified, unmatched)
- join_at, leave_at, duration_seconds
- source = graph_attendance_report
- imported_at, raw_artifact_hash

Raw Graph payloads should not be stored indefinitely by default. Keep only the minimum fields required for attendance and audit; define retention with school policy.

## Proposed server API surface (new, Teams-specific; not implemented yet)
1. teams-classroom-launch: authenticates Frahoosh bearer token; resolves profile, active school membership, role, class roster, schedule occurrence, and current school feature flag server-side; resolves exactly one meeting row; returns only the Teams join URL after authorization; never accepts organizer ID, Teams meeting ID, or arbitrary join URL from client.
2. teams-meeting-provision: admin/scheduler-only; server resolves organizer from an approved school mapping; uses Graph createOrGet with stable occurrence external ID; idempotent, rate-limited, logs Graph request IDs and safe error codes; no credentials in browser.
3. teams-attendance-sync: server-only scheduled/manual ingestion; uses Graph OnlineMeetingArtifact.Read.All under organizer access policy; reconciles attendee IDs against teams_identity_map; records unmatched/guest attendees as unverified, never auto-matching by display name alone.
4. teams-meeting-health: reports provisioning, Graph artifact delay, failed sync, and policy/permission errors without exposing credentials.

The current old classroom-* functions remain untouched until the Teams path is proven and a separate migration is approved.

## Pilot sequence
### Gate 0 — authorized Microsoft prerequisites
An authorized school administrator confirms school A1 eligibility and tenant ownership; at least nine licensed/authorized organizer accounts for the nine simultaneous classes (or another Microsoft-supported organizer arrangement proven in testing); school student identity strategy (prefer school Entra identities); admin consent and application access policy for meeting creation and attendance artifact access; privacy/retention policy for attendance.

### Gate 1 — one-room technical spike
Using a non-production pilot tenant and test accounts: create/retrieve one meeting with stable external ID; verify lobby, presenters, participant mic/camera policy, anonymous join policy, attendance report Always; join from actual Android app as organizer, verified student, and (if allowed) guest; verify Whiteboard writing visibility, student edit permissions, PDF workflow, and persistence; fetch Graph attendance report and match verified identities.

### Gate 2 — concurrency and scale
3 simultaneous independent class meetings; then 6; then 9. Run a controlled 242-participant load across the nine rooms, distributed by actual roster counts. Test join bursts, weak-network reconnect, app background/foreground, and organizer disconnect.

### Gate 3 — isolation and failure tests
Wrong-class student, wrong-school account, manipulated request IDs, expired/cancelled meeting, duplicate provisioning, Graph throttling, delayed attendance report, organizer outage, and guest identity mismatch. Prove no cross-room media, board, files, chat, roster, or attendance visibility.

### Gate 4 — production cutover
Only after all gates pass, submit a separate migration/cutover PR and obtain explicit approval before changing production. Keep old code and infrastructure available until the rollback window closes.

## Current conclusion
Teams is a plausible replacement for the classroom runtime and has sufficient per-meeting nominal capacity for the current class rosters. It is not yet proven for nine concurrent rooms, verified school identity, or the school's Android/PDF workflow. The next valid engineering deliverable is a tenant-free mocked Graph adapter contract and tests, followed by a real one-room pilot only after an authorized school administrator provides a test tenant and approved app/organizer setup.

## Attendance normalization contract added in the Teams-only branch

A tenant-free normalizer now converts Graph attendance report records into one Frahoosh-scoped row per attendee interval. It follows the documented Graph `attendanceRecord` and `attendanceInterval` fields:
- Graph report collection input may be `attendanceRecords` (expanded report) or `value` (list attendanceRecords response).
- Multiple join/leave intervals remain separate rows; null Graph timestamps remain null and are never fabricated.
- Invalid timestamps, negative/non-integer durations, and leave-before-join intervals are rejected.
- School, class, schedule occurrence, meeting, and report scope come from trusted server context, not the Graph attendee payload.
- Identity is matched only by Graph `identity.id` against a server-supplied verified identity map. Email and display name are not matching keys.
- Unknown identity IDs are `unmatched`; records without an identity ID are `unverified`. Neither is silently counted as a verified Frahoosh student.
- The normalizer deliberately omits attendee email and display name from its normalized output to reduce retained personal data.

Implementation: `classroom/teams/attendance-normalizer.ts`
Tests: `tests/teams-attendance-normalizer.test.ts`

This remains a pure, mocked contract. It does not call Graph, persist attendance, schedule ingestion, prove organizer permissions, or connect to Frahoosh reporting. The Graph attendance records API requires the documented `OnlineMeetingArtifact.Read.All` permission and (for app-only access) an application access policy granted by an authorized tenant administrator.

Official references:
- https://learn.microsoft.com/en-us/graph/api/resources/attendancerecord?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/graph/api/resources/attendanceinterval?view=graph-rest-1.0
- https://learn.microsoft.com/en-us/graph/api/attendancerecord-list?view=graph-rest-1.0


## Timetable-to-Teams provisioning adapter added

A pure server-side adapter now maps the shape of the existing `weekly_schedule_entries` rows into Graph `onlineMeeting/createOrGet` request objects. It does not call Graph or query the database itself.

Inputs must come from trusted server-side queries and approved school configuration:
- schedule rows are scoped to the authenticated school's `tenant_school_id`;
- the selected period and Tehran weekday must match the requested Gregorian occurrence date;
- class names are resolved through an explicit trusted class-name-to-code map (no fuzzy class inference);
- each timetable `teacher_id` must resolve through an approved server-side teacher-to-Entra-organizer map; missing organizers block the entire period;
- exactly nine distinct class rows are required; incomplete periods, duplicate schedule IDs, unknown classes, cross-school rows, wrong periods/weekdays, invalid dates/times, and invalid time ranges are rejected;
- Tehran local bell times are converted to absolute ISO timestamps before being sent to Graph;
- the meeting `externalId` includes the school, canonical class, recurring timetable row ID, and Gregorian occurrence date. Repeating weekly rows therefore create separate meeting identities for separate dates while retries for the same date remain deterministic.

Implementation: `classroom/teams/schedule-adapter.ts`
Tests: `tests/teams-schedule-adapter.test.ts`

This is still a mapping contract, not a live provisioning integration. No database lookup, Entra identity map, organizer assignment, Graph call, or join URL persistence is active. The real timetable's class-name aliases and teacher organizer assignments must be reviewed by the school administrator before any meeting creation is enabled.
