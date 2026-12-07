# Cloudflare Realtime SFU adapter (prototype)

This is the first isolated implementation slice for the Frahoosh classroom migration.

## Implemented
- Server-only Cloudflare Realtime SFU API adapter for session creation, track publish/subscribe negotiation requests, track closure, and renegotiation.
- Bounded upstream requests, server-side-only bearer credential use, input validation, retry classification, and provider-error redaction.
- Node test coverage for credentials, session creation, track negotiation, cleanup, and rate-limit handling.

## Not yet connected
This adapter is not yet a complete classroom and is not deployed. The Worker/Durable Object room coordinator, Supabase classroom-authorize bridge, teacher/student publication policy, whiteboard/chat integration, and classroom UI are still pending. Do not configure production or switch the live classroom to this prototype.

## Secrets
Set REALTIME_SFU_APP_ID and REALTIME_SFU_BEARER_TOKEN only as Worker secrets. Never put the bearer token in HTML, browser JavaScript, Git, or chat. Any Cloudflare billing/overage authorization must be reviewed by the adult account owner before enabling the service.

## Test
Run npm test from this directory.
