create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists public.password_recovery_claims (
  auth_user_id uuid primary key references auth.users(id) on delete restrict,
  school_id uuid not null references public.schools(id) on delete restrict,
  account_role text not null,
  status text not null default 'processing' check (status in ('processing','consumed')),
  claimed_at timestamptz not null default now(),
  consumed_at timestamptz
);
alter table public.password_recovery_claims enable row level security;
revoke all on public.password_recovery_claims from public, anon, authenticated;
grant all on public.password_recovery_claims to service_role;

create table if not exists public.password_recovery_audit (
  id bigint generated always as identity primary key,
  school_id uuid not null references public.schools(id) on delete restrict,
  actor_auth_user_id uuid references auth.users(id) on delete set null,
  target_auth_user_id uuid not null references auth.users(id) on delete restrict,
  action text not null check (action in ('self_recovery','manager_reset')),
  actor_role text not null,
  target_role text not null,
  created_at timestamptz not null default now(),
  outcome text not null default 'initiated' check (outcome in ('initiated','succeeded','failed'))
);
alter table public.password_recovery_audit enable row level security;
revoke all on public.password_recovery_audit from public, anon, authenticated;
grant all on public.password_recovery_audit to service_role;

create table if not exists private.password_recovery_rate_limits (
  bucket_key text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0
);
revoke all on private.password_recovery_rate_limits from public, anon, authenticated;
grant all on private.password_recovery_rate_limits to service_role;

create or replace function private.consume_password_recovery_attempt(
  p_bucket_key text,
  p_max_attempts integer default 8,
  p_window_seconds integer default 900
) returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, private
as $$
declare
  v_attempts integer;
begin
  insert into private.password_recovery_rate_limits(bucket_key, window_started_at, attempts)
  values (p_bucket_key, now(), 1)
  on conflict (bucket_key) do update
    set window_started_at = case
          when private.password_recovery_rate_limits.window_started_at
               < now() - make_interval(secs => greatest(1, p_window_seconds))
          then now()
          else private.password_recovery_rate_limits.window_started_at
        end,
        attempts = case
          when private.password_recovery_rate_limits.window_started_at
               < now() - make_interval(secs => greatest(1, p_window_seconds))
          then 1
          else private.password_recovery_rate_limits.attempts + 1
        end
  returning attempts into v_attempts;
  return v_attempts <= greatest(1, p_max_attempts);
end;
$$;
revoke all on function private.consume_password_recovery_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function private.consume_password_recovery_attempt(text, integer, integer) to service_role;

create or replace function public.consume_password_recovery_attempt(
  p_bucket_key text,
  p_max_attempts integer default 8,
  p_window_seconds integer default 900
) returns boolean
language sql
security invoker
set search_path = pg_catalog, public, private
as $$
  select private.consume_password_recovery_attempt(p_bucket_key, p_max_attempts, p_window_seconds);
$$;
revoke all on function public.consume_password_recovery_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_password_recovery_attempt(text, integer, integer) to service_role;
