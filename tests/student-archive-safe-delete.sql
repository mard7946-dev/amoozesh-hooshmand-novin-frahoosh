-- Isolated contract test for student archive and guarded deletion.
-- Runs only against a disposable PostgreSQL database in GitHub Actions.
\set ON_ERROR_STOP on

do $roles$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin bypassrls;
  end if;
end;
$roles$;

create table public.students (
  id uuid primary key,
  tenant_school_id uuid not null,
  first_name text not null,
  last_name text not null
);

create table public.exam_cards (
  id uuid primary key,
  student_id uuid not null references public.students(id),
  exam_name text not null
);

\ir ../supabase/migrations/20261228090000_student_archive_safe_delete.sql

insert into public.students (id, tenant_school_id, first_name, last_name) values
  ('10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Student', 'WithHistory'),
  ('10000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Student', 'WithoutHistory'),
  ('10000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 'Other', 'School');

insert into public.exam_cards (id, student_id, exam_name)
values ('30000000-0000-0000-0000-000000000001',
        '10000000-0000-0000-0000-000000000001', 'Math');

do $test$
declare
  v_result jsonb;
  v_archived timestamptz;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'students' and column_name = 'archived_at'
  ) then
    raise exception 'students.archived_at was not created';
  end if;

  if to_regclass('public.students_tenant_archived_idx') is null then
    raise exception 'student archive index was not created';
  end if;

  update public.students set archived_at = now()
  where id = '10000000-0000-0000-0000-000000000001';
  select archived_at into v_archived from public.students
  where id = '10000000-0000-0000-0000-000000000001';
  if v_archived is null or not exists (
    select 1 from public.exam_cards
    where student_id = '10000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'Archiving must preserve the student and exam history';
  end if;

  v_result := public.admin_delete_student_if_unreferenced(
    '10000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001'
  );
  if coalesce((v_result->>'ok')::boolean, true) or v_result->>'blocked_by' <> 'public.exam_cards' then
    raise exception 'Deletion with exam history was not blocked: %', v_result;
  end if;
  if not exists (select 1 from public.students where id = '10000000-0000-0000-0000-000000000001') then
    raise exception 'Student with exam history was deleted';
  end if;

  v_result := public.admin_delete_student_if_unreferenced(
    '10000000-0000-0000-0000-000000000003',
    '20000000-0000-0000-0000-000000000001'
  );
  if coalesce((v_result->>'ok')::boolean, true) then
    raise exception 'Cross-school deletion was not blocked: %', v_result;
  end if;
  if not exists (select 1 from public.students where id = '10000000-0000-0000-0000-000000000003') then
    raise exception 'Cross-school student was deleted';
  end if;

  v_result := public.admin_delete_student_if_unreferenced(
    '10000000-0000-0000-0000-000000000002',
    '20000000-0000-0000-0000-000000000001'
  );
  if v_result->>'ok' <> 'true' then
    raise exception 'Deletion of an unreferenced student should succeed: %', v_result;
  end if;
  if exists (select 1 from public.students where id = '10000000-0000-0000-0000-000000000002') then
    raise exception 'Unreferenced student was not deleted';
  end if;

  if has_function_privilege(
    'anon',
    'public.admin_delete_student_if_unreferenced(text,text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.admin_delete_student_if_unreferenced(text,text)',
    'EXECUTE'
  ) then
    raise exception 'Client roles must not execute the privileged delete function';
  end if;

  if not has_function_privilege(
    'service_role',
    'public.admin_delete_student_if_unreferenced(text,text)',
    'EXECUTE'
  ) then
    raise exception 'service_role must execute the guarded delete function';
  end if;
end;
$test$;

set role service_role;
do $service_role_test$
declare
  v_result jsonb;
begin
  v_result := public.admin_delete_student_if_unreferenced(
    '10000000-0000-0000-0000-000000000001',
    '20000000-0000-0000-0000-000000000001'
  );
  if coalesce((v_result->>'ok')::boolean, true) then
    raise exception 'service_role deletion guard failed to block referenced student';
  end if;
end;
$service_role_test$;
reset role;
