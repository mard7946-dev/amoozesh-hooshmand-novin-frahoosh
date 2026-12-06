-- Durable per-participant attendance for scheduled online classes.
-- Attendance is historical/audit data: referenced schools and auth users must
-- not be hard-deleted while attendance rows still refer to them.
create table if not exists public.classroom_attendance (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null unique,
  tenant_school_id uuid not null references public.schools(id) on delete restrict,
  room_id bigint not null,
  schedule_entry_id bigint not null,
  auth_user_id uuid not null references auth.users(id) on delete restrict,
  participant_name text not null,
  participant_role text not null,
  class_name text not null default '',
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists classroom_attendance_school_joined_idx
  on public.classroom_attendance(tenant_school_id, joined_at desc);
create index if not exists classroom_attendance_room_joined_idx
  on public.classroom_attendance(tenant_school_id, room_id, joined_at desc);
alter table public.classroom_attendance enable row level security;
revoke all on public.classroom_attendance from anon, authenticated;
grant all on public.classroom_attendance to service_role;
