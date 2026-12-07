# Frahoosh Cloudflare Realtime SFU gateway (prototype)

This is an isolated, not-yet-deployed implementation slice. It does not replace the live classroom.

## Implemented in this branch
- Server-only Cloudflare Realtime SFU adapter: create sessions, add local/remote tracks, close tracks, renegotiate.
- Two independent SFU sessions per participant (producer and consumer), matching Cloudflare's reference WebRTC flow.
- Worker gateway endpoints: `POST /api/join`, `POST /api/tracks/new`, `POST /api/tracks/close`, `POST /api/renegotiate`, `POST /api/room-state`, `POST /api/leave`.
- One Durable Object identity per school + online class + schedule entry; participant and published-track state is persisted.
- Every join and media operation calls the existing Supabase `classroom-authorize` Edge Function using the caller's Supabase bearer token. No role, school, class, or schedule claim from the browser is trusted.
- The authorization response includes the authenticated user's own `tenant_school_id` only when a specific room is authorized. This scopes the room namespace and prevents same-numbered classes in different schools from sharing state.
- Teacher-only local track publishing; student local publishing is denied. Remote subscription requests are limited to tracks registered by the teacher.
- 40-participant per-room guard, expiry cleanup, identity-bound session ownership, CORS allowlist, and bounded SFU upstream calls.

## Worker configuration
Configure these as Worker secrets/variables outside source control:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (the Supabase publishable/anon key)
- `REALTIME_SFU_APP_ID`
- `REALTIME_SFU_BEARER_TOKEN` (secret; never expose to a browser)

`APP_ORIGIN` is set in wrangler.jsonc for the GitHub Pages origin. Update only if the approved production origin changes.

## Client request contract
All `/api/*` requests require `Authorization: Bearer <Supabase access token>`.
- Join body: `{ "room_id": number, "schedule_entry_id": number, "active_role": "teacher" | "student" }`.
- Join returns `participant_id`, `producer_session_id`, `consumer_session_id`, `room_key`, room metadata, participant list, and published tracks.
- Publish uses `session_kind: "producer"`, the producer session ID, an SDP offer, and local tracks named `teacher-audio`, `teacher-camera`, or `teacher-screen`.
- Subscribe uses `session_kind: "consumer"`, the consumer session ID, and remote track references containing both `trackName` and the registered `sessionId` of the teacher publisher. The SFU offer is answered through `/api/renegotiate`.
- Close/leave operations identify the session kind; leaving closes both producer and consumer tracks. The current Supabase bearer token is revalidated against the exact room and schedule on each operation.

## Not yet complete
- A browser WebRTC client module now handles separate producer/consumer PeerConnections, teacher audio publication, optional camera/screen publication, and remote subscription negotiation.
- The browser module is not yet wired into the live classroom route; callers must periodically invoke `refreshSubscriptions()` to discover newly published teacher tracks.
- No chat, collaborative whiteboard, teacher mute controls, student mic grant/revoke, screen-share UX, reconnect UI, or teacher/student classroom integration yet.
- No 9-room / 250-participant load test has been performed.
- No Worker deployment, SFU app creation, billing activation, or production secret setup has been performed.
- The test suite is included; CI status must be green before treating this slice as verified.

## Browser client
Import `src/client.mjs`, construct `FrahooshRealtimeClassClient` with the deployed gateway URL and a callback that returns the current Supabase access token, then call `join({ roomId, scheduleEntryId, activeRole })`. Teachers can call `startTeacherAudio()` (audio-only default), `publishCamera()` or `publishScreen()`. Students call `refreshSubscriptions()` to receive teacher tracks. Attach received tracks to the classroom's media elements via `onRemoteTrack`. Call `leave()` on exit.

## Test
Run `npm test` from this directory with Node 22.12+.
