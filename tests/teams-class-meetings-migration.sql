\set ON_ERROR_STOP on
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (id uuid primary key);
CREATE TABLE public.schools (id uuid primary key);
CREATE TABLE public.online_classes (id integer primary key, tenant_school_id uuid not null references public.schools(id));
CREATE TABLE public.weekly_schedule_entries (
  id bigint primary key, tenant_school_id uuid not null references public.schools(id),
  online_class_id integer not null references public.online_classes(id),
  class_name text not null, period integer not null
);
\ir ../supabase/migrations/20261212120000_create_teams_class_meetings.sql

INSERT INTO public.schools(id) VALUES
 ('00000000-0000-0000-0000-000000000001'),
 ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.online_classes(id,tenant_school_id) VALUES
 (701,'00000000-0000-0000-0000-000000000001'),
 (702,'00000000-0000-0000-0000-000000000002');
INSERT INTO public.weekly_schedule_entries(id,tenant_school_id,online_class_id,class_name,period) VALUES
 (4351,'00000000-0000-0000-0000-000000000001',701,'7/1',1),
 (4352,'00000000-0000-0000-0000-000000000002',702,'7/2',1);

INSERT INTO public.teams_class_meetings(
 tenant_school_id,schedule_entry_id,online_class_id,occurrence_date,period,class_name,
 external_id,teams_meeting_id,join_url,starts_at,ends_at,status
) VALUES (
 '00000000-0000-0000-0000-000000000001',4351,701,'2026-12-12',1,'7/1',
 'frahoosh:FRAH001:date:2026-12-12:class:7-1:event:4351','teams-701',
 'https://teams.microsoft.com/l/meetup-join/test','2026-12-12 10:00:00+00','2026-12-12 10:50:00+00','provisioned'
);

DO $$ BEGIN
  BEGIN
    INSERT INTO public.teams_class_meetings(
      tenant_school_id,schedule_entry_id,online_class_id,occurrence_date,period,class_name,
      external_id,starts_at,ends_at
    ) VALUES (
      '00000000-0000-0000-0000-000000000001',4352,702,'2026-12-12',1,'7/2',
      'cross-school-test','2026-12-12 10:00:00+00','2026-12-12 10:50:00+00'
    );
    RAISE EXCEPTION 'cross-school mapping unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO public.teams_class_meetings(
      tenant_school_id,schedule_entry_id,online_class_id,occurrence_date,period,class_name,
      external_id,join_url,starts_at,ends_at
    ) VALUES (
      '00000000-0000-0000-0000-000000000001',4351,701,'2026-12-13',1,'7/1',
      'bad-url-test','https://example.com/not-teams','2026-12-13 10:00:00+00','2026-12-13 10:50:00+00'
    );
    RAISE EXCEPTION 'non-Teams URL unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

DO $$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.teams_class_meetings'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled';
  END IF;
  IF has_table_privilege('authenticated','public.teams_class_meetings','SELECT') THEN
    RAISE EXCEPTION 'authenticated must not read Teams meeting URLs directly';
  END IF;
  IF NOT has_table_privilege('service_role','public.teams_class_meetings','SELECT') THEN
    RAISE EXCEPTION 'service_role must be able to read Teams meeting mappings';
  END IF;
END $$;
