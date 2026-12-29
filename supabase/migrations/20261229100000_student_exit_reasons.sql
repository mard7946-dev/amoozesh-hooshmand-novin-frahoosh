-- Record why and when a student left while preserving the complete academic dossier.
alter table public.students
  add column if not exists exit_type text,
  add column if not exists exit_date date,
  add column if not exists destination_school text,
  add column if not exists exit_note text;

alter table public.students
  drop constraint if exists students_exit_type_check;

alter table public.students
  add constraint students_exit_type_check
  check (exit_type is null or exit_type in ('transfer', 'dropout'));

create index if not exists students_school_exit_type_date_idx
  on public.students (tenant_school_id, exit_type, exit_date)
  where archived_at is not null;
