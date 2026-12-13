-- Persist the server-derived classroom group alongside attendance and teacher activity.
-- Historical rows are deliberately marked "unmapped": their group cannot be
-- safely reconstructed from mutable class labels after the fact.
alter table public.classroom_attendance
  add column if not exists classroom_group_id text not null default 'unmapped';

alter table public.classroom_teacher_activity
  add column if not exists classroom_group_id text not null default 'unmapped';

create index if not exists classroom_attendance_group_joined_idx
  on public.classroom_attendance(tenant_school_id, classroom_group_id, joined_at desc);

create index if not exists classroom_teacher_activity_group_occurred_idx
  on public.classroom_teacher_activity(tenant_school_id, classroom_group_id, occurred_at desc);

comment on column public.classroom_attendance.classroom_group_id is
  'Server-derived group-1/group-2/group-3; historical or unmapped classes use unmapped.';

comment on column public.classroom_teacher_activity.classroom_group_id is
  'Copied from the authorized attendance session; never accepted from browser input.';
