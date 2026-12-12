-- Isolated PostgreSQL contract test for the school portal login RPC.
-- The workflow runs this file in a disposable database; no project data is used.
\set ON_ERROR_STOP on

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

create table public.schools (
  id uuid primary key,
  name text not null,
  school_code text,
  status text not null
);

create table public.account_settings (
  username text primary key,
  email text,
  national_code text,
  display_name text,
  role text,
  auth_user_id uuid,
  tenant_school_id uuid
);

create table public.school_memberships (
  id uuid primary key,
  school_id uuid not null,
  auth_user_id uuid not null,
  role text not null,
  is_active boolean not null
);

create table public.school_subscriptions (
  id uuid primary key,
  school_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  grace_days integer not null,
  status text not null
);

create table public.students (
  id integer primary key,
  national_code text,
  class_name text,
  tenant_school_id uuid
);

\ir ../supabase/migrations/20261212100000_aggregate_school_portal_login_lookups.sql

insert into public.schools (id, name, school_code, status) values
  ('10000000-0000-0000-0000-000000000001', 'School One', 'FRAH001', 'active'),
  ('10000000-0000-0000-0000-000000000002', 'School Two', 'FRAH‑002', 'active'),
  ('10000000-0000-0000-0000-000000000003', 'Inactive School', 'FRAH003', 'inactive');

insert into public.account_settings
  (username, email, national_code, display_name, role, auth_user_id, tenant_school_id)
values
  ('teacher01', 'teacher01@example.test', '1234567890', 'Teacher One', 'teacher',
   '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001'),
  ('teacher02', 'teacher02@example.test', '1234567891', 'Teacher Two', 'teacher',
   '20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002'),
  ('student01', 'student01@example.test', '۰۰۱۲۳۴۵۶۷۸', 'Student One', 'student',
   '20000000-0000-0000-0000-000000000003', '10000000-0000-0000-0000-000000000001');

insert into public.school_memberships (id, school_id, auth_user_id, role, is_active) values
  ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'teacher', true),
  ('30000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000003', 'student', true);

insert into public.school_subscriptions
  (id, school_id, starts_at, ends_at, grace_days, status)
values
  ('40000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001',
   now() - interval '1 day', now() + interval '1 day', 0, 'active');

insert into public.students (id, national_code, class_name, tenant_school_id)
values
  (1, '۰۰۱۲۳۴۵۶۷۸', 'هفتم الف', '10000000-0000-0000-0000-000000000001');

do $test$
declare
  v_result jsonb;
begin
  v_result := public.resolve_school_portal_login(
    'FRAH001', array['teacher01'], array['teacher'],
    null, null, 'teacher', false, null
  );
  if (v_result->>'school_count')::integer <> 1
    or v_result #>> '{school,id}' <> '10000000-0000-0000-0000-000000000001'
    or jsonb_array_length(v_result->'accounts') <> 1 then
    raise exception 'Exact school/account lookup failed: %', v_result;
  end if;

  v_result := public.resolve_school_portal_login(
    'FRAH001', array['teacher02'], array['teacher'],
    null, null, 'teacher', false, null
  );
  if jsonb_array_length(v_result->'accounts') <> 0 then
    raise exception 'Cross-school account candidate leaked: %', v_result;
  end if;

  v_result := public.resolve_school_portal_login(
    'FRAH-002', array['teacher02'], array['teacher'],
    null, null, 'teacher', false, null
  );
  if (v_result->>'school_count')::integer <> 1
    or v_result #>> '{school,id}' <> '10000000-0000-0000-0000-000000000002'
    or jsonb_array_length(v_result->'accounts') <> 1 then
    raise exception 'Normalized school-code lookup failed: %', v_result;
  end if;

  v_result := public.resolve_school_portal_login(
    null, null, array['teacher'],
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000001',
    'teacher', true, null
  );
  if v_result->>'account_authorized' <> 'true'
    or jsonb_array_length(v_result->'memberships') <> 1
    or v_result->>'subscription_active' <> 'true' then
    raise exception 'Teacher access checks failed: %', v_result;
  end if;

  v_result := public.resolve_school_portal_login(
    null, null, array['teacher'],
    '20000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    'teacher', false, null
  );
  if v_result->>'account_authorized' <> 'false'
    or jsonb_array_length(v_result->'memberships') <> 0 then
    raise exception 'Cross-school access was not rejected: %', v_result;
  end if;

  v_result := public.resolve_school_portal_login(
    null, null, array['student'],
    '20000000-0000-0000-0000-000000000003',
    '10000000-0000-0000-0000-000000000001',
    'student', false, '0012345678'
  );
  if v_result->>'account_authorized' <> 'true'
    or (v_result->>'student_match_count')::integer <> 1
    or v_result->>'student_class_name' <> 'هفتم الف' then
    raise exception 'Student roster normalization failed: %', v_result;
  end if;

  if has_function_privilege(
    'anon',
    'public.resolve_school_portal_login(text,text[],text[],uuid,uuid,text,boolean,text)',
    'EXECUTE'
  ) or has_function_privilege(
    'authenticated',
    'public.resolve_school_portal_login(text,text[],text[],uuid,uuid,text,boolean,text)',
    'EXECUTE'
  ) then
    raise exception 'Public client roles must not execute the privileged login RPC';
  end if;

  if not has_function_privilege(
    'service_role',
    'public.resolve_school_portal_login(text,text[],text[],uuid,uuid,text,boolean,text)',
    'EXECUTE'
  ) then
    raise exception 'service_role must be able to execute the login RPC';
  end if;
end;
$test$;

set role service_role;
do $service_role_test$
declare
  v_result jsonb;
begin
  v_result := public.resolve_school_portal_login(
    'FRAH001', array['teacher01'], array['teacher'],
    null, null, 'teacher', false, null
  );
  if (v_result->>'school_count')::integer <> 1 then
    raise exception 'service_role RPC execution failed: %', v_result;
  end if;
end;
$service_role_test$;
reset role;
