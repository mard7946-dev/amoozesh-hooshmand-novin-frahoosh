-- Extend the existing attendance ledger with heartbeat-based connection state
-- and auditable teacher activity evidence for online-class evaluation.
alter table public.classroom_attendance
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists disconnect_reason text;

update public.classroom_attendance
set last_seen_at = coalesce(left_at, joined_at)
where last_seen_at is null;

create table if not exists public.classroom_teacher_activity (
  id uuid primary key default gen_random_uuid(),
  attendance_session_id uuid not null references public.classroom_attendance(session_id) on delete cascade,
  tenant_school_id uuid not null references public.schools(id) on delete restrict,
  room_id bigint not null,
  schedule_entry_id bigint not null,
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  teacher_name text not null,
  class_name text not null default '',
  event_type text not null check (event_type in (
    'board_connected','board_action','audio_speaking',
    'file_upload','file_open','file_download','chat_message','screen_share'
  )),
  duration_seconds integer not null default 0 check (duration_seconds between 0 and 60),
  event_count integer not null default 1 check (event_count between 1 and 100),
  details jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);

create index if not exists classroom_attendance_session_last_seen_idx
  on public.classroom_attendance(tenant_school_id, last_seen_at desc);
create index if not exists classroom_teacher_activity_school_occurred_idx
  on public.classroom_teacher_activity(tenant_school_id, occurred_at desc);
create index if not exists classroom_teacher_activity_session_idx
  on public.classroom_teacher_activity(attendance_session_id, event_type);
alter table public.classroom_teacher_activity enable row level security;
revoke all on public.classroom_teacher_activity from anon, authenticated;
grant all on public.classroom_teacher_activity to service_role;
