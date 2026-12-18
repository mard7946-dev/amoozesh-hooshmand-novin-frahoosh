-- Separate Teams meeting registry. Never reuse legacy LiveKit/Jitsi/Cloudflare meeting rows.
create table if not exists public.teams_class_meetings (
  id uuid primary key default gen_random_uuid(),
  tenant_school_id uuid not null references public.schools(id) on delete cascade,
  schedule_entry_id bigint not null references public.weekly_schedule_entries(id) on delete cascade,
  online_class_id integer not null references public.online_classes(id) on delete cascade,
  occurrence_date date not null,
  period integer not null check (period between 1 and 6),
  class_name text not null check (length(btrim(class_name)) between 1 and 80),
  external_id text not null unique check (length(btrim(external_id)) between 1 and 240),
  organizer_auth_user_id uuid references auth.users(id) on delete set null,
  organizer_entra_user_id text,
  teams_meeting_id text,
  join_url text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending','provisioned','cancelled','ended')),
  last_error_code text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teams_class_meetings_time_order check (ends_at > starts_at),
  constraint teams_class_meetings_join_url_check check (
    join_url is null or join_url ~ '^https://teams\.microsoft\.com/l/meetup-join/'
  )
);

create unique index if not exists teams_class_meetings_occurrence_uidx
  on public.teams_class_meetings (tenant_school_id, schedule_entry_id, occurrence_date);

create unique index if not exists teams_class_meetings_provider_id_uidx
  on public.teams_class_meetings (teams_meeting_id)
  where teams_meeting_id is not null;

create index if not exists teams_class_meetings_school_date_status_idx
  on public.teams_class_meetings (tenant_school_id, occurrence_date, status);

alter table public.teams_class_meetings enable row level security;
revoke all on public.teams_class_meetings from public, anon, authenticated;
grant all on public.teams_class_meetings to service_role;

create or replace function public.enforce_teams_class_meeting_scope()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  v_schedule_school uuid;
  v_schedule_class integer;
  v_schedule_name text;
  v_schedule_period integer;
  v_class_school uuid;
begin
  select w.tenant_school_id, w.online_class_id, w.class_name, w.period
    into v_schedule_school, v_schedule_class, v_schedule_name, v_schedule_period
  from public.weekly_schedule_entries w
  where w.id = new.schedule_entry_id;

  if not found
    or v_schedule_school is distinct from new.tenant_school_id
    or v_schedule_class is distinct from new.online_class_id
    or btrim(coalesce(v_schedule_name, '')) is distinct from btrim(new.class_name)
    or v_schedule_period is distinct from new.period then
    raise exception using errcode = '23514',
      message = 'Teams meeting timetable row does not match school, class, name, or period';
  end if;

  select c.tenant_school_id into v_class_school
  from public.online_classes c
  where c.id = new.online_class_id;

  if not found or v_class_school is distinct from new.tenant_school_id then
    raise exception using errcode = '23514',
      message = 'Teams meeting online class belongs to a different school';
  end if;

  return new;
end;
$function$;

revoke all on function public.enforce_teams_class_meeting_scope() from public, anon, authenticated;
grant execute on function public.enforce_teams_class_meeting_scope() to service_role;

drop trigger if exists teams_class_meetings_scope_guard on public.teams_class_meetings;
create trigger teams_class_meetings_scope_guard
before insert or update of tenant_school_id, schedule_entry_id, online_class_id, period, class_name
on public.teams_class_meetings
for each row execute function public.enforce_teams_class_meeting_scope();

comment on table public.teams_class_meetings is
  'Server-only registry for date-specific Microsoft Teams class meetings; isolated from legacy classroom providers.';
