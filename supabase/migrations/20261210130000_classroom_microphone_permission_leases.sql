-- Persistent, server-enforced microphone permission leases for online classes.
-- pg_cron invokes the expiry Edge Function every 15 seconds; the function revokes
-- LiveKit publishing permissions even when the teacher's browser is offline.

create extension if not exists pg_net;

create table if not exists public.classroom_media_permission_leases (
  id uuid primary key default gen_random_uuid(),
  tenant_school_id uuid not null references public.schools(id) on delete cascade,
  room_id bigint not null,
  schedule_entry_id bigint not null,
  room_name text not null,
  student_user_id uuid not null references auth.users(id) on delete cascade,
  media_type text not null default 'microphone' check (media_type = 'microphone'),
  granted_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'revoking', 'revoked')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 100000),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint classroom_media_permission_lease_room_name_check
    check (room_name ~ '^frahoosh-[A-Za-z0-9_-]{20,128}$')
);

create unique index if not exists classroom_media_permission_lease_identity_uidx
  on public.classroom_media_permission_leases
    (tenant_school_id, room_id, schedule_entry_id, student_user_id, media_type);

create index if not exists classroom_media_permission_lease_due_idx
  on public.classroom_media_permission_leases (expires_at)
  where status = 'active';

alter table public.classroom_media_permission_leases enable row level security;
revoke all on public.classroom_media_permission_leases from anon, authenticated;
grant all on public.classroom_media_permission_leases to service_role;

-- The cron credential is generated in-database and is never exposed through the
-- Data API. Only the service role can read it; pg_cron uses it for the internal call.
create table if not exists public.classroom_media_expiry_config (
  singleton boolean primary key default true check (singleton),
  cron_secret text not null,
  created_at timestamptz not null default now()
);

insert into public.classroom_media_expiry_config (singleton, cron_secret)
values (true, encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (singleton) do nothing;

alter table public.classroom_media_expiry_config enable row level security;
revoke all on public.classroom_media_expiry_config from anon, authenticated;
grant all on public.classroom_media_expiry_config to service_role;

-- Postgres 17 + pg_cron 1.6 supports sub-minute schedules. The database-side
-- secret is sent only to this verify_jwt=false function, which checks it itself.
select cron.schedule(
  'classroom-media-permission-lease-expiry',
  '15 seconds',
  $cron$
    select net.http_post(
      url := 'https://gtmmllcxhdejwjjnyzrh.supabase.co/functions/v1/classroom-media-permission-expiry',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'sb_publishable_esNNTGYl6aXb6FlINJxPKA_Dl6KuInP',
        'x-frahoosh-cron-secret',
          (select cron_secret from public.classroom_media_expiry_config where singleton = true)
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 5000
    );
  $cron$
);
